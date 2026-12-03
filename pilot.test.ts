import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { start } from './server.ts';

const database=process.env.TEST_DATABASE_URL;
assert.ok(database,'Set TEST_DATABASE_URL to a disposable PostgreSQL database');
const schema='test_'+randomUUID().replaceAll('-','');
let admin:any, app:any, url:string;
const tokens=new Map<string,string>();
before(async()=>{
  admin=new pg.Pool({connectionString:database});
  await admin.query('CREATE SCHEMA '+schema);
  const scoped=new URL(database);
  scoped.searchParams.set('options','-c search_path='+schema);
  app=await start(scoped.href,0);
  url='http://127.0.0.1:'+app.port;
  for(const id of ['manager','cashier','picker','driver','customer-a','customer-b']){
    const result=await req(id,'/login',{id});
    assert.equal(result.status,200);
    tokens.set(id,result.data.token);
  }
});
after(async()=>{
  if(app) await app.close();
  if(admin){await admin.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');await admin.end();}
});
async function req(actor:string,path:string,body?:any){
  const r=await fetch(url+path,{headers:{Authorization:'Bearer '+tokens.get(actor),'Content-Type':'application/json'},
    ...(body?{method:'POST',body:JSON.stringify(body)}:{})});
  return {status:r.status,data:await (r.headers.get('content-type')?.includes('application/json')?r.json():r.text())};
}
async function action(actor:string,action:string,args:any={}){
  return req(actor,'/action',{action,...args});
}
async function ok(actor:string,name:string,b:any={}){
  const r=await action(actor,name,b);
  assert.equal(r.status,200,JSON.stringify(r.data));
  return r.data;
}
const basket=(mode:string,slot='10:00',sku='RICE-1',qty=2)=>({
  mode,slot,zone:'600001',address:'11 Demo Street',contact:'Demo only',items:[{sku,qty}],
});
async function prepare(actor:string,fields:any){
  const r=await req(actor,'/quote',fields);
  assert.equal(r.status,200,JSON.stringify(r.data));
  return {...fields,key:randomUUID(),accepted:JSON.stringify(r.data.quote),expires:r.data.expires,proof:r.data.proof};
}
async function pick(o:any,qty:number){
  await ok('manager','transition',{orderId:o.id,status:'confirmed'});
  await ok('manager','assign',{orderId:o.id,employee:'picker'});
  await ok('picker','transition',{orderId:o.id,status:'picking'});
  return ok('picker','transition',{orderId:o.id,status:'packed',quantities:[qty],reason:'Shelf shortage'});
}
let pickup:any, delivery:any, invoice:any;
test('pickup checkout retry, picking shortage, concurrent invoice issuance and code replay',async()=>{
  const prepared=await prepare('customer-a',basket('pickup'));
  [pickup]=await Promise.all([ok('customer-a','checkout',prepared),ok('customer-a','checkout',prepared)]).then(r=>{
    assert.equal(r[0].id,r[1].id);return r;
  });
  assert.equal((await action('customer-a','checkout',{...prepared,contact:'Different person'})).status,409);
  assert.equal((await req('picker','/order/'+pickup.id)).status,403);
  assert.equal((await action('manager','transition',{orderId:pickup.id,status:'packed'})).status,409);
  const packed=await pick(pickup,1);
  assert.equal(packed.total,7800);
  const [a,b]=await Promise.all([
    action('cashier','invoice',{orderId:pickup.id}),
    action('manager','invoice',{orderId:pickup.id}),
  ]);
  assert.equal(a.status,200);
  assert.equal(b.status,200);
  assert.equal(a.data.id,b.data.id);
  invoice=await ok('cashier','invoice',{orderId:pickup.id});
  assert.equal(invoice.id,b.data.id);
  await ok('cashier','openShift',{amount:10000});
  assert.equal((await action('cashier','handover',{orderId:pickup.id,amount:7800,code:'wrong'})).status,409);
  await ok('cashier','handover',{orderId:pickup.id,amount:7800,code:pickup.pickupCode});
  assert.equal((await action('cashier','handover',{orderId:pickup.id,amount:7800,code:pickup.pickupCode})).status,409);
  assert.match((await req('customer-a','/order/'+pickup.id+'/invoice?download')).data,/LOCAL SAMPLE/);
  assert.equal((await req('customer-b','/order/'+pickup.id+'/invoice?download')).status,403);
  const audit=await req('manager','/audit?q=invoice');
  assert.equal(audit.data.filter((row:any)=>row.action==='invoice').length,1);
  assert.ok(!JSON.stringify((await req('manager','/audit')).data).includes('Demo only'));
});
test('delivery with insufficient cash, manual invoice, handover and partial return',async()=>{
  delivery=await ok('customer-b','checkout',await prepare('customer-b',basket('delivery')));
  await pick(delivery,2);
  await ok('manager','invoice',{orderId:delivery.id,reference:'POS-100',amount:18600});
  await ok('manager','assign',{orderId:delivery.id,employee:'driver'});
  await ok('manager','transition',{orderId:delivery.id,status:'out'});
  await ok('driver','handover',{orderId:delivery.id,amount:18000});
  await ok('cashier','handoverCash',{orderId:delivery.id,amount:18000,reason:'Cash counted'});
  assert.match((await req('customer-b','/order/'+delivery.id+'/invoice')).data,/POS-100/);
  const list=await req('manager','/accounts');
  const shortage=list.data.exceptions.find((e:any)=>e.amount===600);
  assert.ok(shortage);
  assert.equal((await action('manager','correct',{id:shortage.id,reference:'C-1',reason:'Recovered funds'})).status,400);
  await ok('manager','correct',{id:shortage.id,amount:600,reference:'C-1',reason:'Recovered funds'});
  assert.ok(!(await req('manager','/accounts')).data.exceptions.some((e:any)=>e.id===shortage.id));
  const returned=await ok('cashier','return',{orderId:delivery.id,sku:'RICE-1',qty:1,amount:7000,reason:'Customer returned one pack'});
  await ok('cashier','correctReturn',{id:returned.id,outcome:'billing',reference:'CN-100',reason:'Credit note posted'});
  const original=await ok('manager','reprint',{orderId:delivery.id});
  assert.equal(original.amount,18600);
  assert.equal(original.external,'POS-100');
  const detail=(await req('manager','/order/'+delivery.id)).data;
  assert.equal(detail.returns[0].inventory,'pending');
  assert.equal(detail.returns[0].refund,7000);
  assert.equal(detail.returns[0].outcomes[0].reference,'CN-100');
  assert.equal((await req('manager','/accounts')).data.amounts.refunded,7000);
  const shift=await ok('cashier','closeShift',{amount:28800});
  assert.equal(shift.expected,28800);
});
test('combined sales deduplicate imported invoice, stock failures retain valid snapshot, approvals are scoped',async()=>{
  const day=(await req('manager','/overview')).data.invoices.find((i:any)=>i.external==='POS-100').date;
  await ok('manager','salesImport',{rows:[
    {external:'POS-100',amount:18600,date:day,channel:'counter',orderId:delivery.id},
    {external:'POS-101',amount:6200,date:day,channel:'counter'},
  ]});
  const report=(await req('manager','/overview?from='+day+'&to='+day)).data;
  assert.equal(report.invoices.filter((i:any)=>i.external==='POS-100').length,1);
  assert.equal(report.amounts.invoiced,18600+6200+invoice.amount);
  assert.equal((await req('manager','/overview?channel=counter')).data.amounts.invoiced,6200);
  assert.equal((await req('picker','/overview')).status,403);
  assert.equal((await req('driver','/accounts')).status,403);
  const snapshot=(await req('manager','/stock')).data;
  const count=await ok('picker','count',{sku:'RICE-1',count:20,reason:'Physical cycle count'});
  assert.equal((await action('picker','approveCount',{id:count.id,reason:'Attempt approval'})).status,403);
  assert.deepEqual((await req('manager','/stock')).data.stock,snapshot.stock);
  assert.equal((await action('manager','stockImport',{failed:true})).status,422);
  const failed=(await req('manager','/stock')).data;
  assert.deepEqual(failed.stock,snapshot.stock);
  assert.equal(failed.feed.health,'stale');
  assert.equal(failed.feed.at,snapshot.feed.at);
  await ok('manager','approveCount',{id:count.id,reason:'Verified recount'});
  await ok('manager','postCount',{id:count.id,reference:'ADJ-1',reason:'Posted in billing UI'});
  await ok('manager','stockImport',{rows:snapshot.stock.map(({sku,onHand,reflected}:any)=>({sku,onHand,reflected})),
    movements:[{sku:'RICE-1',kind:'adjustment',quantity:-9,reference:'ADJ-1'}]});
  assert.equal((await req('manager','/stock')).data.adjustments[0].status,'mismatch');
  assert.match((await req('manager','/accounts?csv=summary')).data,/invoiced.*collected.*refunded/);
  assert.match((await req('manager','/audit?csv=1')).data,/approveCount/);
});
test('concurrent last unit and last slot, and employee revocation',async()=>{
  const [a,b]=await Promise.all(['customer-a','customer-b'].map(actor=>prepare(actor,basket('pickup','14:00','TEA-250',3))));
  const results=await Promise.all([action('customer-a','checkout',a),action('customer-b','checkout',b)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  for(let i=0;i<7;i++)await ok('customer-a','checkout',await prepare('customer-a',basket('pickup','17:00','OIL-1',1)));
  const [c,d]=await Promise.all(['customer-a','customer-b'].map(actor=>prepare(actor,basket('pickup','17:00','OIL-1',1))));
  const slots=await Promise.all([action('customer-a','checkout',c),action('customer-b','checkout',d)]);
  assert.deepEqual(slots.map(r=>r.status).sort(),[200,409]);
  await ok('manager','employee',{id:'driver',name:'Demo driver',role:'driver',active:false,reason:'Access removed'});
  assert.equal((await req('driver','/orders')).status,403);
  assert.ok((await req('manager','/audit?q=driver')).data.some((r:any)=>r.actor==='driver'));
});
test('signed quotes, pending replacements, cancellation race and failed delivery',async()=>{
  const fields={...basket('pickup','14:00','RICE-1',1),substitution:'propose'};
  const original=await prepare('customer-b',fields);
  const revised=await ok('customer-b','checkout',{...original,expires:0});
  assert.ok(revised.revised);
  const order=await ok('customer-b','checkout',{...original,accepted:JSON.stringify(revised.revised),expires:revised.expires,proof:revised.proof});
  await ok('manager','transition',{orderId:order.id,status:'confirmed'});
  await ok('manager','assign',{orderId:order.id,employee:'picker'});
  await ok('picker','transition',{orderId:order.id,status:'picking'});
  const proposed=await ok('picker','proposeSubstitution',{orderId:order.id,sku:'RICE-1',replacement:'RICE-BROWN-1',reason:'Original pack unavailable'});
  assert.equal(proposed.proposal.newTotal,9200);
  assert.equal((await action('picker','transition',{orderId:order.id,status:'packed',quantities:[1]})).status,409);
  assert.equal((await action('customer-a','answerSubstitution',{orderId:order.id,proposal:proposed.proposal.id,accept:true})).status,403);
  await ok('customer-b','answerSubstitution',{orderId:order.id,proposal:proposed.proposal.id,accept:true});
  const packed=await ok('picker','transition',{orderId:order.id,status:'packed',quantities:[1]});
  assert.equal(packed.total,9200);
  const [cancel,handover]=await Promise.all([
    action('manager','transition',{orderId:order.id,status:'cancelled',reason:'Customer requested cancellation'}),
    action('manager','handover',{orderId:order.id,amount:9200,code:order.pickupCode}),
  ]);
  assert.deepEqual([cancel.status,handover.status].sort(),[200,409]);
  await ok('manager','employee',{id:'driver',name:'Demo driver',role:'driver',active:true,reason:'Restore test access'});
  const delivery=await ok('customer-b','checkout',await prepare('customer-b',basket('delivery','14:00','OIL-1',1)));
  await pick(delivery,1);
  assert.equal((await action('cashier','invoice',{orderId:delivery.id,timeout:true})).status,504);
  const issued=await ok('cashier','invoice',{orderId:delivery.id});
  assert.equal(issued.external,'SAMPLE-'+delivery.id);
  assert.equal((await req('manager','/audit?q='+issued.id)).data.filter((r:any)=>r.action==='invoice').length,1);
  await ok('manager','assign',{orderId:delivery.id,employee:'driver'});
  await ok('manager','transition',{orderId:delivery.id,status:'out'});
  await ok('driver','transition',{orderId:delivery.id,status:'failed',reason:'Customer unavailable'});
  assert.equal((await action('driver','handover',{orderId:delivery.id,amount:16900})).status,409);
  assert.ok((await req('manager','/accounts')).data.exceptions.some((issue:any)=>issue.record===delivery.id));
});
test('manual PDF is retained byte for byte and audit rows cannot be edited',async()=>{
  const o=await ok('customer-a','checkout',await prepare('customer-a',basket('pickup','14:00','OIL-1',1)));
  await pick(o,1);
  const pdf=Buffer.from('%PDF-1.4\n% local fixture\n%%EOF');
  const date=(await req('manager','/overview')).data.invoices[0].date;
  await ok('manager','salesImport',{rows:[{external:'POS-PDF-1',amount:13900,date,channel:'counter',orderId:o.id}]});
  await ok('cashier','invoice',{orderId:o.id,reference:'POS-PDF-1',amount:13900,document:pdf.toString('base64')});
  const response=await fetch(url+'/order/'+o.id+'/invoice?download',{headers:{Authorization:'Bearer '+tokens.get('customer-a')}});
  assert.match(response.headers.get('content-type') || '',/^application\/pdf/);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),pdf);
  assert.equal((await req('customer-b','/order/'+o.id+'/invoice')).status,403);
  await ok('cashier','invoiceCorrection',{orderId:o.id,reference:'CREDIT-1',kind:'credit',amount:300,reason:'Billing credit posted'});
  const detail=(await req('customer-a','/order/'+o.id)).data;
  assert.equal(detail.invoice.amount,13900);
  assert.equal(detail.corrections[0].reference,'CREDIT-1');
  await assert.rejects(admin.query('DELETE FROM '+schema+'.pilot_audit'),/append-only/);
});

test('price changes require new acceptance and reflected stock is not subtracted twice',async()=>{
  const fields=basket('pickup','10:00','RICE-1',2);
  const saved=await prepare('customer-a',fields);
  const rice=(await req('manager','/catalog/mappings')).data.find((p:any)=>p.sku==='RICE-1');
  await ok('manager','catalogImport',{rows:[{...rice,price:8000}],reason:'Updated shelf price'});
  const revised=await ok('customer-a','checkout',saved);
  assert.equal(revised.revised.amount,16000);
  const order=await ok('customer-a','checkout',{...saved,accepted:JSON.stringify(revised.revised),expires:revised.expires,proof:revised.proof});
  const snapshot=(await req('manager','/stock')).data.stock;
  const rows=snapshot.map(({sku,onHand,reserved}:any)=>({sku,onHand,reflected:sku==='RICE-1'?reserved:0}));
  await ok('manager','stockImport',{rows});
  const riceStock=(await req('manager','/stock')).data.stock.find((p:any)=>p.sku==='RICE-1');
  assert.ok(riceStock.reserved>=2);
  assert.equal(riceStock.available,riceStock.onHand);
  assert.equal(order.total,16000);
});
test('only managers can publish a product photo, which becomes public in the storefront',async()=>{
  const photo='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/m2sAAAAASUVORK5CYII=';
  const input={sku:'RICE-1',photo};
  assert.equal((await action('cashier','productPhoto',input)).status,403);
  assert.equal((await action('customer-a','productPhoto',input)).status,403);
  assert.equal((await action('manager','productPhoto',{...input,photo:Buffer.from('<svg/>').toString('base64')})).status,400);
  const first=await ok('manager','productPhoto',input);
  const path=(await req('guest','/catalog')).data.find((p:any)=>p.sku===input.sku).photo;
  assert.equal(path,'/product-photo/'+first.photoId);
  const response=await fetch(url+path);
  assert.equal(response.headers.get('content-type')?.split(';')[0],'image/png');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),Buffer.from(photo,'base64'));
  await ok('manager','productPhoto',input);
  assert.equal((await fetch(url+path)).status,404);
  assert.equal((await req('manager','/audit?q=productPhoto')).data.length,2);
});
