import { createServer } from 'node:http';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { access, change, fulfillmentView, orderView, quote, report, requireThat, seed, settingsView, stockView, Problem } from './pilot.ts';

export async function start(connectionString: string, port = 3000) {
  if (process.env.NODE_ENV === 'production') throw new Error('Pilot authentication is disabled in production');
  const pool = new pg.Pool({connectionString});
  await pool.query(await readFile(new URL('./schema.sql',import.meta.url),'utf8'));
  await pool.query('INSERT INTO pilot_state VALUES(1,$1) ON CONFLICT DO NOTHING',[seed()]);
  const secret=randomBytes(32);
  const signature=(id:string)=>createHmac('sha256',secret).update(id).digest('hex');
  const csv=(rows:any[])=>{
    const keys=[...new Set(rows.flatMap(row=>Object.keys(row)))];
    const field=(value:any)=>{
      const raw=value==null?'':typeof value==='object'?JSON.stringify(value):String(value);
      return '"'+(typeof value==='string' && /^[\s]*[=+@-]/.test(raw)?"'":"")+raw.replaceAll('"','""')+'"';
    };
    return [keys.map(field).join(','),...rows.map(row=>keys.map(key=>field(row[key])).join(','))].join('\r\n');
  };
  const server=createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    const origin=req.headers.origin;
    if(origin && ['http://localhost:5173','http://127.0.0.1:5173','http://localhost:8081','http://127.0.0.1:8081'].includes(origin)){
      res.setHeader('Access-Control-Allow-Origin',origin);
      res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');
    }
    if(req.method==='OPTIONS') {res.writeHead(204).end();return;}
    const send=(value:any,status=200,type='application/json')=>{
      res.writeHead(status,{'Content-Type':type+'; charset=utf-8'});
      res.end(type==='application/json'?JSON.stringify(value):value);
    };
    let db;
    try {
      const url=new URL(req.url!,'http://local');
      const path=url.pathname;
      const writing=req.method==='POST' && path==='/action';
      let b:any={};
      if(req.method==='POST') {
        let data='';
        for await(const chunk of req) {
          data+=chunk;
          requireThat(data.length<=1_000_000,'Request too large',413);
        }
        try { b=JSON.parse(data); } catch { throw new Problem(400,'Invalid JSON'); }
        requireThat(b && typeof b==='object' && !Array.isArray(b),'Expected an object');
      }
      db=await pool.connect();
      if(writing) await db.query('BEGIN');
      const result=await db.query('SELECT data FROM pilot_state WHERE id=1'+(writing?' FOR UPDATE':''));
      const s=result.rows[0].data;
      if(path==='/login' && req.method==='POST') {
        requireThat(typeof b.id==='string' && (['customer-a','customer-b'].includes(b.id) ||
          s.staff.some((e:any)=>e.id===b.id && e.active)),'Unknown local demo account',401);
        return send({token:b.id+'.'+signature(b.id)});
      }
      if(req.method==='GET' && path==='/fulfillment') return send(fulfillmentView(s));
      if(req.method==='GET' && path==='/catalog') return send(s.catalog.filter((p:any)=>p.sellable!==false)
        .map(({sku,name,category,pack,price}:any)=>({sku,name,category,pack,price,
          photo:s.productPhotos && Object.hasOwn(s.productPhotos,sku) ? '/product-photo/'+s.productPhotos[sku].id : undefined})));
      if(req.method==='GET' && path.startsWith('/product-photo/')){
        const photoId=path.slice('/product-photo/'.length);
        const photo=Object.entries(s.productPhotos || {}).find(([sku,record]:any)=>
          record.id===photoId && s.catalog.some((p:any)=>p.sku===sku && p.sellable!==false))?.[1] as any;
        requireThat(photo,'Product photo unavailable',404);
        return send(Buffer.from(photo.data,'base64'),200,photo.type);
      }
      const [id, token]=String(req.headers.authorization || '').replace(/^Bearer /,'').split('.');
      requireThat(token && /^[0-9a-f]{64}$/.test(token) &&
        timingSafeEqual(Buffer.from(token),Buffer.from(signature(id))),'Sign in',401);
      const actor=['customer-a','customer-b'].includes(id)?{id,role:'customer'}:s.staff.find((e:any)=>e.id===id && e.active);
      requireThat(actor,'Access revoked',403);
      const manager=()=>requireThat(actor.role==='manager','Manager permission required',403);
      const accounts=()=>requireThat(['manager','cashier'].includes(actor.role),'Accounts permission required',403);
      if(writing){
        const proof=(accepted:string,expires:number)=>signature(JSON.stringify([actor.id,accepted,expires]));
        if(b.action==='checkout' && b.proof!==proof(b.accepted,b.expires)) b.expires=0;
        const logs:any[]=[];
        const result=change(s,actor,b,(action,record,reason,changes)=>{
          const clean=reason.replace(/\b\d{6}\b/g,'[redacted]').replace(/\bBearer\s+\S+/gi,'[redacted]');
          logs.push([actor.id,action,record,clean,changes]);
        });
        if(result.revised) result.proof=proof(JSON.stringify(result.revised),result.expires);
        await db.query('UPDATE pilot_state SET data=$1 WHERE id=1',[s]);
        for(const row of logs) await db.query('INSERT INTO pilot_audit(actor,action,record,reason,changes) VALUES($1,$2,$3,$4,$5)',row);
        await db.query('COMMIT');
        return send(result,typeof result.status==='number'?result.status:200);
      }
      if(path==='/quote' && req.method==='POST'){
        requireThat(actor.role==='customer','Customer only',403);
        const priced=quote(s,b), expires=Date.now()+300000;
        return send({quote:priced,expires,proof:signature(JSON.stringify([actor.id,JSON.stringify(priced),expires]))});
      }
      requireThat(req.method==='GET','Unsupported method',405);
      if(path==='/session') return send(actor);
      if(path==='/catalog/mappings') {manager(); return send(s.catalog);}
      if(path==='/settings') {
        manager();
        return send({...settingsView(s),products:s.catalog.map(({sku,name,sellable}:any)=>({
          sku,name,sellable:sellable!==false,hasPhoto:!!s.productPhotos && Object.hasOwn(s.productPhotos,sku),
        }))});
      }
      if(path==='/orders') return send(s.orders.filter((o:any)=>actor.role==='customer'?o.owner===id:
        ['manager','cashier'].includes(actor.role) || o.assigned===id).map((o:any)=>orderView(o,actor)));
      if(path.startsWith('/order/')){
        const [, , orderId, view]=path.split('/');
        const o=s.orders.find((o:any)=>o.id===orderId);
        access(s,actor,o);
        const invoice=s.invoices.find((i:any)=>i.orderId===o.id);
        if(view==='draft'){
          accounts();
          requireThat(['packed','out','complete'].includes(o.status),'Pack order before preview',409);
          return send({label:'Draft preview',lines:o.lines,fee:o.fee,amount:o.total});
        }
        if(view==='invoice'){
          requireThat(['manager','cashier','customer'].includes(actor.role),'Invoice permission required',403);
          requireThat(invoice,'Invoice unavailable',404);
          const sourceDocument=s.invoiceDocuments?.[invoice.id];
          if(sourceDocument){
            res.setHeader('Content-Disposition',(url.searchParams.has('download')?'attachment':'inline')+'; filename="invoice-'+invoice.id+'.pdf"');
            return send(Buffer.from(sourceDocument,'base64'),200,'application/pdf');
          }
          const label=invoice.kind==='mock'?'LOCAL SAMPLE - NOT A PRODUCTION INVOICE':'Billing software invoice reference';
          const lines=invoice.lines?.map((l:any)=>[l.name,l.qty,(l.price/100).toFixed(2)].join('  ')).join('\n') || '';
          const document=[label,invoice.external,'Order '+o.id,lines,
            invoice.fee!==undefined?'Fulfillment INR '+(invoice.fee/100).toFixed(2):'', 'Total INR '+(invoice.amount/100).toFixed(2)].filter(Boolean).join('\n');
          if(url.searchParams.has('download')) res.setHeader('Content-Disposition','attachment; filename="invoice-'+invoice.id+'.txt"');
          return send(document,200,'text/plain');
        }
        const details=orderView(o,actor);
        return send({...details, timeline:s.notices.filter((n:any)=>n.orderId===o.id).map(({at,status}:any)=>({at,status})),
          invoice:['driver','picker'].includes(actor.role)?null:invoice && {
          external:invoice.external,kind:invoice.kind,amount:invoice.amount,pdf:!!s.invoiceDocuments?.[invoice.id]},
          corrections:['driver','picker'].includes(actor.role)?[]:(s.invoiceCorrections || []).filter((c:any)=>c.orderId===o.id)
            .map(({kind,reference,amount}:any)=>({kind,reference,amount})),
          returns:['driver','picker'].includes(actor.role)?[]:s.returns.filter((r:any)=>r.orderId===o.id).map((r:any)=>{
            const outcomes=(s.returnOutcomes || []).filter((x:any)=>x.returnId===r.id);
            if(actor.role==='customer') return {sku:r.sku,qty:r.qty,refund:r.refund,billing:r.billing,inventory:r.inventory,
              outcomes:outcomes.map(({kind,reference}:any)=>({kind,reference}))};
            return {...r,outcomes};
          })});
      }
      if(path==='/overview'){
        manager();
        const data=report(s,url.searchParams);
        if(url.searchParams.has('csv')) return send(csv(data.invoices),200,'text/csv');
        return send(data);
      }
      if(path==='/stock'){
        requireThat(['manager','cashier','picker'].includes(actor.role),'Stock permission required',403);
        return send({stock:stockView(s), feed:report(s,url.searchParams).stock, adjustments:s.adjustments});
      }
      if(path==='/employees'){
        requireThat(actor.role!=='customer','Staff permission required',403);
        return send({staff:['manager','cashier'].includes(actor.role)?s.staff:s.staff.filter((e:any)=>e.id===id),
          shifts:s.shifts.filter((x:any)=>actor.role==='manager' || x.employee===id)});
      }
      if(path==='/accounts'){
        accounts();
        const data=report(s,url.searchParams);
        if(url.searchParams.has('csv')) {
          if(url.searchParams.get('csv')==='summary'){
            const dates=[...new Set([...data.orderDates,...[...data.entries,...data.invoices].map((r:any)=>r.date)])];
            return send(csv(dates.sort().map(date=>({date,...report(s,new URLSearchParams({from:String(date),to:String(date),channel:url.searchParams.get('channel') || 'all'})).amounts}))),200,'text/csv');
          }
          return send(csv(data.entries),200,'text/csv');
        }
        return send({amounts:data.amounts,entries:data.entries,exceptions:data.exceptions});
      }
      if(path==='/audit'){
        manager();
        const search=url.searchParams.get('q') || '';
        const {rows}=await db.query("SELECT * FROM pilot_audit WHERE strpos(lower(concat_ws(' ',actor,action,record,reason)),lower($1))>0 OR $1='' ORDER BY id DESC",[search]);
        return url.searchParams.has('csv')?send(csv(rows),200,'text/csv'):send(rows);
      }
      throw new Problem(404,'Route missing');
    } catch(error){
      if(db && req.method==='POST') await db.query('ROLLBACK');
      if(!(error instanceof Problem)) console.error(error);
      send({error:error instanceof Problem?error.message:'Server error'},error instanceof Problem?error.status:500);
    } finally { db?.release(); }
  });
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(port,process.env.BIND_HOST || '127.0.0.1',resolve);});
  return {server,port:(server.address() as any).port,close:async()=>{await new Promise<void>(resolve=>server.close(()=>resolve()));await pool.end();}};
}
if(process.argv[1]?.replaceAll('\\','/').endsWith('/server.ts')){
  requireThat(process.env.DATABASE_URL,'Set DATABASE_URL');
  const api=await start(process.env.DATABASE_URL, Number(process.env.PORT || 3000));
  console.log('Pilot API listening on port',api.port);
}
