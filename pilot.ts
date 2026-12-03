import { randomUUID, randomInt } from 'node:crypto';

export class Problem extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export function requireThat(value: unknown, message: string, status = 400): asserts value {
  if (!value) throw new Problem(status, message);
}
export const today = () => new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Kolkata', dateStyle:'short'}).format(new Date());
export const now = () => new Date().toISOString();
const id = () => randomUUID();
const defaultSettings={timezone:'Asia/Kolkata', opens:'09:00', closes:'19:00', slots:['10:00','14:00','17:00'],
  closedDates:[], zones:['600001','600002'], capacity:8, minimum:0, stockMaxAgeMinutes:1440, stockBuffer:0};
export const settingsView = (s:any) => s.settings || defaultSettings;
export const nextDate = () => new Date(Date.now()+86400_000).toLocaleDateString('sv-SE',{timeZone:'Asia/Kolkata'});
export const fulfillmentView = (s:any) => {
  const settings=settingsView(s), date=nextDate();
  return {date, timezone:settings.timezone, opens:settings.opens, closes:settings.closes,
    slots:settings.closedDates.includes(date)?[]:settings.slots, zones:settings.zones, minimum:settings.minimum};
};
const catalog = [
  {sku:'RICE-1', pos:'PK101', barcode:'8900000001010', name:'Ponni rice', category:'Grains', pack:'1 kg', price:7800},
  {sku:'DAL-500', pos:'PK102', barcode:'8900000001027', name:'Toor dal', category:'Pulses', pack:'500 g', price:9600},
  {sku:'OIL-1', pos:'PK103', barcode:'8900000001034', name:'Sunflower oil', category:'Cooking', pack:'1 L', price:13900},
  {sku:'TEA-250', pos:'PK104', barcode:'8900000001041', name:'Black tea', category:'Beverages', pack:'250 g', price:12500},
  {sku:'RICE-BROWN-1', pos:'PK105', barcode:'8900000001058', name:'Brown rice', category:'Grains', pack:'1 kg', price:9200},
];
export function seed() {
  return {
    catalog:catalog.map(p=>({...p,sellable:true})), settings:defaultSettings,
    staff: [
      {id:'manager', name:'Demo manager', role:'manager', active:true},
      {id:'cashier', name:'Demo cashier', role:'cashier', active:true},
      {id:'picker', name:'Demo picker', role:'picker', active:true},
      {id:'driver', name:'Demo driver', role:'driver', active:true},
    ],
    stock: {at:now(), error:null, rows:catalog.map(({sku}, i) => ({sku, onHand:i === 3 ? 3 : 30, reflected:0})), movements:null},
    billing: {at:null, error:null},
    orders:[], invoices:[], adjustments:[], shifts:[], entries:[], exceptions:[], returns:[], notices:[],
  };
}
export type State = ReturnType<typeof seed>;
const modes = ['pickup','delivery'];
const roles = ['manager','cashier','picker','driver'];
const open = ['placed','confirmed','picking','packed','out'];
const cash = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;
const reason = (value: unknown) => typeof value === 'string' && value.trim().length >= 3 && value.length <= 300;
const ref = (value: unknown) => typeof value === 'string' && /^[a-zA-Z0-9_.:/-]{1,100}$/.test(value);
const lookup = (rows:any[], value:string) => rows.find(row => row.id === value);
const total = (lines:any[]) => lines.reduce((sum, line) => sum + line.qty * line.price, 0);
const freshness = (feed:any, limit=1440) => ({...feed, ageMinutes:feed.at ? Math.floor((Date.now()-Date.parse(feed.at))/60000) : null,
  health:!feed.at ? 'unavailable' : feed.error || Date.now()-Date.parse(feed.at)>limit*60000 ? 'stale' : 'current'});
export const stockView = (s:any) => s.stock.rows.map((row:any) => {
  const reserved = s.orders.filter((o:any) => open.includes(o.status))
    .flatMap((o:any) => o.lines).filter((l:any) => l.sku === row.sku).reduce((sum:number,l:any) => sum + l.qty,0);
  const fulfilledSinceSnapshot = s.orders.filter((o:any)=>o.completedAt && o.completedAt>s.stock.at)
    .flatMap((o:any)=>o.lines).filter((l:any)=>l.sku===row.sku).reduce((sum:number,l:any)=>sum+l.qty,0);
  return {...row, reserved, fulfilledSinceSnapshot,
    available:Math.max(0,row.onHand-Math.max(0,reserved+fulfilledSinceSnapshot-row.reflected)-settingsView(s).stockBuffer),
    name:s.catalog.find((item:any) => item.sku === row.sku).name};
});
export function quote(s:any, b:any) {
  const settings=settingsView(s), schedule=fulfillmentView(s);
  requireThat(modes.includes(b.mode) && schedule.slots.includes(b.slot), 'Select a fulfillment slot');
  requireThat(b.mode !== 'delivery' || settings.zones.includes(b.zone), 'Delivery zone unavailable');
  requireThat(Array.isArray(b.items) && b.items.length > 0 && b.items.length <= s.catalog.length, 'Select items');
  const stock = stockView(s);
  const seen = new Set();
  const lines = b.items.map((line:any) => {
    const item = s.catalog.find((p:any) => p.sku === line.sku && p.sellable!==false);
    requireThat(item && !seen.has(line.sku) && Number.isInteger(line.qty) && line.qty > 0 && line.qty <= 30,'Invalid basket');
    seen.add(line.sku);
    requireThat(line.qty <= stock.find((row:any) => row.sku === line.sku).available,'Stock quantity unavailable',409);
    return {...item, qty:line.qty};
  });
  const date = schedule.date;
  requireThat(total(lines)>=settings.minimum,'Basket is below the store minimum');
  requireThat(s.orders.filter((o:any) => o.mode===b.mode && o.date===date && o.slot===b.slot && !['cancelled','rejected'].includes(o.status)).length < settings.capacity,'Slot full',409);
  const fee = b.mode === 'delivery' ? 3000 : 0;
  return {lines, fee, amount:total(lines)+fee, date, slot:b.slot, mode:b.mode, currency:'INR'};
}
export function access(s:any, actor:any, o:any) {
  requireThat(o,'Order missing',404);
  requireThat(actor.role === 'customer' ? o.owner === actor.id : ['manager','cashier'].includes(actor.role) || o.assigned === actor.id,
    'Order access denied',403);
}
export function orderView(o:any, actor:any) {
  const {code, attempts, request, key, ...details} = o;
  if (actor.role === 'customer') {
    const {assigned, owner, ...customer} = details;
    return {...customer, pickupCode:open.includes(o.status) ? code : undefined};
  }
  if (actor.role === 'driver') {
    return {id:o.id, mode:o.mode, status:o.status, date:o.date, slot:o.slot, contact:o.contact,
      address:o.address, total:o.total, lines:o.lines, assigned:o.assigned};
  }
  return details;
}
export function report(s:any, params:URLSearchParams) {
  const channel = params.get('channel') || 'all';
  const acceptsDate = (date:string) => (!params.get('from') || date >= params.get('from')!) &&
    (!params.get('to') || date <= params.get('to')!);
  const accepts = (value:string) => channel === 'all' || channel === value;
  const invoices = s.invoices.filter((i:any) => acceptsDate(i.date) &&
    accepts(i.orderId ? 'online' : i.channel));
  const orders = s.orders.filter((o:any) => accepts('online') && acceptsDate(o.placedDate));
  const entries = s.entries.filter((e:any) => acceptsDate(e.date) && accepts(e.match?.channel || e.channel));
  return {
    amounts:{ordered:orders.reduce((sum:number,o:any)=>sum+o.ordered,0),
      invoiced:invoices.reduce((sum:number,i:any)=>sum+i.amount,0),
      collected:entries.filter((e:any)=>['collection','cashCorrection','counterCollection'].includes(e.kind)).reduce((sum:number,e:any)=>sum+e.amount,0),
      refunded:entries.filter((e:any)=>e.kind==='refund').reduce((sum:number,e:any)=>sum+e.amount,0),
      settled:entries.filter((e:any)=>e.kind==='settlement').reduce((sum:number,e:any)=>sum+e.amount,0)},
    fulfillment:Object.fromEntries([...new Set(orders.map((o:any)=>o.status))].map(status=>[status,orders.filter((o:any)=>o.status===status).length])),
    invoices, entries, orderDates:[...new Set(orders.map((o:any)=>o.placedDate))],
    lowStock:stockView(s).filter((row:any)=>row.available<=5),
    exceptions:s.exceptions.filter((e:any)=>!e.resolved), billing:freshness(s.billing),
    stock:freshness(s.stock,settingsView(s).stockMaxAgeMinutes),
  };
}

export function change(s:any, actor:any, b:any, audit:(action:string, record:string, reason:string, changes:any)=>void) {
  requireThat(b.reason===undefined || typeof b.reason==='string' && b.reason.length<=300,'Invalid reason');
  const manager = () => requireThat(actor.role==='manager','Manager permission required',403);
  const cashier = () => requireThat(['manager','cashier'].includes(actor.role),'Cashier permission required',403);
  const staff = () => requireThat(actor.role!=='customer','Staff permission required',403);
  const explain = () => requireThat(reason(b.reason),'Provide a reason');
  const track = (record:string, changes:any) => audit(b.action,record,b.reason || '',changes);
  const dated = () => ({id:id(), actor:actor.id, at:now(), date:today()});
  const order = () => {
    const o = lookup(s.orders,b.orderId);
    access(s,actor,o);
    return o;
  };
  const exception = (kind:string, record:string, amount?:number) => {
    const e = {...dated(), kind, record, amount, resolved:false};
    s.exceptions.push(e);
    return e;
  };
  const entry = (kind:string, amount:number, link:string, reference?:string, channel='online') => {
    const e = {...dated(), kind, amount, link, reference, channel, reason:b.reason || ''};
    s.entries.push(e);
    return e;
  };
  const move = (o:any, status:string) => {
    const before=o.status;
    o.status=status;
    if(status==='complete') o.completedAt=now();
    s.notices.push({orderId:o.id,status,at:now()});
    track(o.id,{before,status});
    return orderView(o,actor);
  };
  switch (b.action) {
    case 'settings': {
      manager(); explain();
      const previous=settingsView(s);
      const clock=(value:any)=>typeof value==='string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
      const settings={...previous,opens:b.opens,closes:b.closes,slots:b.slots,zones:b.zones,closedDates:b.closedDates,
        capacity:b.capacity,minimum:b.minimum,stockMaxAgeMinutes:b.stockMaxAgeMinutes,stockBuffer:b.stockBuffer};
      requireThat(clock(settings.opens) && clock(settings.closes) && settings.opens<settings.closes &&
        Array.isArray(settings.slots) && settings.slots.length<=24 && new Set(settings.slots).size===settings.slots.length &&
        settings.slots.every((slot:any)=>clock(slot) && slot>=settings.opens && slot<settings.closes) &&
        Array.isArray(settings.zones) && settings.zones.every((zone:any)=>typeof zone==='string' && /^\d{6}$/.test(zone)) &&
        Array.isArray(settings.closedDates) && settings.closedDates.every((date:any)=>typeof date==='string' && /^\d{4}-\d\d-\d\d$/.test(date)) &&
        cash(settings.capacity) && cash(settings.minimum) && cash(settings.stockMaxAgeMinutes) && cash(settings.stockBuffer),
        'Invalid store settings');
      s.settings=settings;
      track('store',{before:previous,after:settings});
      return settings;
    }
    case 'catalogImport': {
      manager(); explain();
      requireThat(Array.isArray(b.rows) && b.rows.length>0 && b.rows.length<=200,'Expected mapped catalog rows');
      const rows=structuredClone(s.catalog);
      for(const row of b.rows){
        requireThat(row && ref(row.sku) && ref(row.pos) && typeof row.barcode==='string' && /^\d{8,14}$/.test(row.barcode) &&
          ['name','category','pack'].every(k=>typeof row[k]==='string' && row[k].trim().length>0 && row[k].length<=100) &&
          cash(row.price) && row.price<=1_000_000 && (row.sellable===undefined || typeof row.sellable==='boolean'),'Invalid fixed-pack mapping');
        const existing=rows.find((p:any)=>p.sku===row.sku);
        requireThat(!rows.some((p:any)=>p.sku!==row.sku && (p.pos===row.pos || p.barcode===row.barcode)) &&
          (!existing || existing.pos===row.pos),'Duplicate or changed POS mapping',409);
        const updated={sku:row.sku,pos:row.pos,barcode:row.barcode,name:row.name,category:row.category,pack:row.pack,
          price:row.price,sellable:row.sellable!==false};
        if(existing) Object.assign(existing,updated);
        else {
          rows.push(updated);
          s.stock.rows.push({sku:row.sku,onHand:0,reflected:0});
          s.stock.error='New SKU requires a stock snapshot';
        }
        track(row.sku,{pos:row.pos,price:row.price,sellable:updated.sellable});
      }
      s.catalog=rows;
      return rows;
    }
    case 'productPhoto': {
      manager();
      requireThat(s.catalog.some((p:any)=>p.sku===b.sku),'Product unavailable',404);
      requireThat(typeof b.photo==='string' && b.photo.length<=900000 && /^[A-Za-z0-9+/]+={0,2}$/.test(b.photo),
        'Choose a JPEG, PNG or WebP image up to 675 KB');
      const bytes=Buffer.from(b.photo,'base64');
      const png=bytes.length>=33 && bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a';
      const jpeg=bytes.length>=16 && bytes.subarray(0,3).toString('hex')==='ffd8ff' && bytes.subarray(-2).toString('hex')==='ffd9';
      const webp=bytes.length>=20 && bytes.subarray(0,4).toString()==='RIFF' && bytes.subarray(8,12).toString()==='WEBP';
      requireThat(png || jpeg || webp,'Choose a JPEG, PNG or WebP image');
      const photo={id:id(),type:png?'image/png':jpeg?'image/jpeg':'image/webp',data:b.photo};
      s.productPhotos={...s.productPhotos,[b.sku]:photo};
      track(b.sku,{photoId:photo.id,type:photo.type});
      return {sku:b.sku,photoId:photo.id};
    }
    case 'checkout': {
      requireThat(actor.role==='customer','Customer only',403);
      requireThat(ref(b.key) && typeof b.contact==='string' && b.contact.trim().length>=3 && b.contact.length<=100 &&
        (b.dietary===undefined || typeof b.dietary==='string' && b.dietary.length<=240) &&
        (b.mode!=='delivery' || typeof b.address==='string' && b.address.trim().length>=5 && b.address.length<=300),'Enter contact and fulfillment details');
      const request=JSON.stringify([b.mode,b.slot,b.zone,b.items,b.contact,b.address,b.substitution,b.dietary]);
      const previous=s.orders.find((o:any)=>o.owner===actor.id && o.key===b.key);
      if(previous) {
        requireThat(previous.request===request,'Checkout key already used for another basket',409);
        return orderView(previous,actor);
      }
      const priced=quote(s,b);
      if (b.accepted!==JSON.stringify(priced) || !Number.isFinite(b.expires) || b.expires<Date.now()) {
        return {revised:priced, expires:Date.now()+300000};
      }
      const o={...priced,id:id(),key:b.key,request,owner:actor.id,contact:b.contact,address:b.address,zone:b.zone,
        status:'placed',placedDate:today(),ordered:priced.amount,total:priced.amount,code:b.mode==='pickup'?String(randomInt(100000,1000000)):undefined,
        attempts:0,substitution:b.substitution==='propose'?'propose':'omit',dietary:b.dietary?.trim(),originalLines:priced.lines};
      s.orders.push(o);
      return move(o,'placed');
    }
    case 'proposeSubstitution': {
      staff(); explain();
      const o=order();
      requireThat(actor.role!=='driver' && o.status==='picking' && o.substitution==='propose' &&
        !o.dietary && (!o.proposal || o.proposal.status!=='pending' || o.proposal.expires<Date.now()),
        'Replacement is unavailable for this order',409);
      const original=o.lines.find((l:any)=>l.sku===b.sku);
      const replacement=s.catalog.find((l:any)=>l.sku===b.replacement && l.sellable!==false);
      requireThat(original && replacement && replacement.category===original.category &&
        !o.lines.some((l:any)=>l.sku===replacement.sku) && original.qty<=stockView(s).find(r=>r.sku===replacement.sku)?.available,
        'Select an available same-category pack');
      o.proposal={id:id(),sku:b.sku,line:{...replacement,qty:original.qty},expires:Date.now()+15*60000,
        status:'pending',newTotal:o.total+(replacement.price-original.price)*original.qty};
      s.notices.push({orderId:o.id,status:'Replacement proposed',at:now()});
      track(o.id,{proposal:o.proposal.id,sku:b.sku,replacement:b.replacement});
      return orderView(o,actor);
    }
    case 'answerSubstitution': {
      requireThat(actor.role==='customer','Order owner only',403);
      const o=order(), p=o.proposal;
      requireThat(o.status==='picking' && p?.id===b.proposal && p.status==='pending' && p.expires>=Date.now() &&
        typeof b.accept==='boolean','Replacement is no longer pending',409);
      if(b.accept){
        requireThat(p.line.qty<=stockView(s).find(r=>r.sku===p.line.sku)?.available,'Replacement stock unavailable',409);
        o.lines=o.lines.map((l:any)=>l.sku===p.sku?p.line:l);
        o.total=total(o.lines)+o.fee;
      }
      p.status=b.accept?'accepted':'declined';
      s.notices.push({orderId:o.id,status:'Replacement '+p.status,at:now()});
      track(o.id,{proposal:p.id,status:p.status});
      return orderView(o,actor);
    }
    case 'assign': {
      cashier();
      const o=order(), employee=lookup(s.staff,b.employee);
      requireThat(open.includes(o.status) && employee?.active &&
        (['packed','out'].includes(o.status) ? o.mode==='delivery' && employee.role==='driver' : employee.role==='picker'),'Invalid assignment');
      const previous=o.assigned;
      o.assigned=employee.id;
      track(o.id,{previous,assigned:employee.id});
      return orderView(o,actor);
    }
    case 'transition': {
      staff();
      const o=order();
      if (['cancelled','rejected','noShow','failed'].includes(b.status)) {
        explain();
        const cancellable=['cancelled','rejected'].includes(b.status) && open.includes(o.status) && o.status!=='out';
        const noShow=b.status==='noShow' && o.mode==='pickup' && o.status==='packed';
        const failed=b.status==='failed' && o.mode==='delivery' && o.status==='out';
        if (!failed) cashier();
        requireThat(cancellable || noShow || failed,'Invalid order transition',409);
        if(s.invoices.some((i:any)=>i.orderId===o.id)) exception('Billing correction required',o.id);
        return move(o,b.status);
      }
      const next:any={placed:'confirmed',confirmed:'picking',picking:'packed',packed:'out'};
      requireThat(next[o.status]===b.status,'Invalid order transition',409);
      if (b.status==='confirmed') cashier();
      if(b.status==='packed') {
        requireThat(actor.role!=='driver','Picking permission required',403);
        if(o.proposal?.status==='pending'){
          requireThat(o.proposal.expires<Date.now(),'Wait for the customer response or approval deadline',409);
          o.proposal.status='expired';
        }
        requireThat(Array.isArray(b.quantities) && b.quantities.length===o.lines.length &&
          b.quantities.every((q:any,i:number)=>Number.isInteger(q) && q>=0 && q<=o.lines[i].qty) &&
          b.quantities.some((q:number)=>q>0),'Enter final picked quantities');
        if(['expired','declined'].includes(o.proposal?.status)) {
          const index=o.lines.findIndex((l:any)=>l.sku===o.proposal.sku);
          requireThat(index<0 || b.quantities[index]===0,'Omit the unavailable item after a declined or expired replacement');
        }
        if (b.quantities.some((q:number,i:number)=>q!==o.lines[i].qty)) explain();
        o.lines=o.lines.map((l:any,i:number)=>({...l,qty:b.quantities[i]}));
        o.pickingReason=b.reason || '';
        o.total=total(o.lines)+o.fee;
      }
      if(b.status==='out') requireThat(o.mode==='delivery' && lookup(s.staff,o.assigned)?.role==='driver' &&
        lookup(s.staff,o.assigned)?.active,'Assign an active delivery driver');
      if (b.status==='confirmed' && freshness(s.stock,settingsView(s).stockMaxAgeMinutes).health!=='current') {
        explain();
        audit('confirmStaleStock',o.id,b.reason,{feedAt:s.stock.at});
      }
      return move(o,b.status);
    }
    case 'cancelOrder': {
      requireThat(actor.role==='customer','Order owner only',403);
      const o=order();
      requireThat(o.status==='placed','Contact the store to cancel a confirmed order',409);
      return move(o,'cancelled');
    }
    case 'handover': {
      staff();
      const o=order();
      requireThat((o.mode==='pickup' && o.status==='packed') || (o.mode==='delivery' && o.status==='out'),'Order not ready for handover',409);
      requireThat(cash(b.amount),'Enter cash collected');
      if(o.mode==='pickup') {
        cashier();
        if(b.override) { manager(); explain(); audit('handoverOverride',o.id,b.reason,{}); }
        else if(o.attempts>=5 || b.code!==o.code) {
          o.attempts++;
          return {error:'Invalid pickup code or attempt limit reached',status:409};
        }
      }
      const shift=o.mode==='pickup' && s.shifts.find((x:any)=>x.employee===actor.id && !x.closed);
      const collected=entry('collection',b.amount,o.id,shift ? shift.id : undefined);
      const due=s.invoices.find((i:any)=>i.orderId===o.id)?.amount ?? o.total;
      collected.expected=due;
      if (b.amount!==due) exception('Delivery or pickup cash variance',collected.id,due-b.amount);
      if (!s.invoices.some((i:any)=>i.orderId===o.id)) exception('Invoice required',o.id);
      return move(o,'complete');
    }
    case 'invoice': {
      cashier();
      const o=order();
      requireThat(!b.reference || ref(b.reference) && cash(b.amount),'Enter a valid invoice reference and amount');
      requireThat(!b.document || (b.reference && typeof b.document==='string' && b.document.length<=900000 &&
        /^[A-Za-z0-9+/]+={0,2}$/.test(b.document) && Buffer.from(b.document,'base64').subarray(0,5).toString()==='%PDF-'),
        'Attach a source PDF no larger than 675 KB');
      const previous=s.invoices.find((i:any)=>i.orderId===o.id);
      if(previous) {
        requireThat(!b.reference || previous.external===b.reference && previous.amount===b.amount,'Order already linked to another invoice or amount',409);
        const document=s.invoiceDocuments?.[previous.id];
        requireThat(!b.document || previous.kind!=='mock' && (!document || document===b.document),'An issued document cannot be replaced',409);
        if(b.document && !document){
          s.invoiceDocuments ??= {};
          s.invoiceDocuments[previous.id]=b.document;
          audit('attachSourceInvoice',previous.id,'',{orderId:o.id,external:previous.external});
        }
        return previous;
      }
      requireThat(['packed','out','complete'].includes(o.status),'Pack order before issuing',409);
      const external=b.reference || 'SAMPLE-'+o.id;
      let invoice=s.invoices.find((i:any)=>i.external===external);
      requireThat(!invoice?.orderId || invoice.orderId===o.id,'Invoice belongs to another order',409);
      if(invoice) {
        requireThat(invoice.amount===b.amount,'Reference amount differs from imported invoice',409);
        Object.assign(invoice,{orderId:o.id, observedCounter:invoice.channel==='counter'});
      } else {
        invoice={...dated(),external,orderId:o.id,channel:'online',amount:b.reference?b.amount:o.total,
          kind:b.reference?'manual':'mock', lines:b.reference?undefined:o.lines,fee:b.reference?undefined:o.fee};
        s.invoices.push(invoice);
      }
      if(b.document){
        s.invoiceDocuments ??= {};
        requireThat(!s.invoiceDocuments[invoice.id] || s.invoiceDocuments[invoice.id]===b.document,'An issued document cannot be replaced',409);
        s.invoiceDocuments[invoice.id]=b.document;
      }
      if (invoice.amount!==o.total) exception('Invoice variance',invoice.id,invoice.amount-o.total);
      for(const e of s.exceptions) if(e.kind==='Invoice required' && e.record===o.id) e.resolved=true;
      track(invoice.id,{external,orderId:o.id,kind:invoice.kind,amount:invoice.amount,documentAttached:!!b.document});
      return b.timeout && !b.reference ? {error:'Simulated response timeout. Retry using the same order.',status:504} : invoice;
    }
    case 'salesImport': {
      manager();
      if(b.failed) {
        explain();
        s.billing.error='Billing feed unavailable. Prior records retained.';
        track('billing',{failed:true});
        return s.billing;
      }
      requireThat(Array.isArray(b.rows),'Expected billing records');
      for(const row of b.rows) {
        requireThat(row && ref(row.external) && cash(row.amount) && typeof row.date==='string' && /^\d{4}-\d\d-\d\d$/.test(row.date) &&
          ['online','counter'].includes(row.channel) && (!row.orderId || lookup(s.orders,row.orderId)),'Invalid billing record');
        const previous=s.invoices.find((i:any)=>i.external===row.external);
        const linked=row.orderId && s.invoices.find((i:any)=>i.orderId===row.orderId);
        if ((linked && linked.external!==row.external) || (previous && (previous.amount!==row.amount ||
          row.orderId && previous.orderId && previous.orderId!==row.orderId))) {
          exception('Mismatched billing import',row.external);
          continue;
        }
        if (previous) {
          if (row.orderId && previous.orderId!==row.orderId) {
            previous.orderId=row.orderId;
            track(previous.id,{external:row.external,orderId:row.orderId});
          }
          if (row.channel==='counter') previous.observedCounter=true;
          continue;
        }
        s.invoices.push({...dated(),date:row.date,external:row.external,amount:row.amount,channel:row.channel,
          orderId:row.orderId,kind:'imported',observedCounter:row.channel==='counter'});
      }
      s.billing={at:now(),error:null};
      track('billing',{rows:b.rows.length});
      return s.billing;
    }
    case 'stockImport': {
      manager();
      const suppliedAt=typeof b.asOf==='string'?Date.parse(b.asOf):NaN;
      const validTime=b.asOf===undefined || Number.isFinite(suppliedAt) &&
        suppliedAt<=Date.now() && (s.stock.origin!=='import' || suppliedAt>=Date.parse(s.stock.at));
      const valid=Array.isArray(b.rows) && b.rows.length===s.catalog.length && s.catalog.every((item:any)=>
        b.rows.filter((row:any)=>row?.sku===item.sku && cash(row.onHand) && cash(row.reflected)).length===1);
      const movementKinds=['receiving','damage','expiry','adjustment'];
      const validMovements=b.movements==null || Array.isArray(b.movements) && b.movements.every((m:any)=>
        m && movementKinds.includes(m.kind) && ref(m.reference) && Number.isSafeInteger(m.quantity)
        && s.catalog.some((item:any)=>item.sku===m.sku));
      const validKinds=b.movementKinds==null || Array.isArray(b.movementKinds) && b.movementKinds.every((kind:any)=>movementKinds.includes(kind));
      if(b.failed || !valid || !validMovements || !validKinds || !validTime) {
        s.stock.error='Import failed. Last valid snapshot retained.';
        track('stock',{failed:true});
        return {error:s.stock.error,status:422};
      }
      s.stock={at:b.asOf?new Date(suppliedAt).toISOString():now(),syncedAt:now(),origin:'import',error:null,
        rows:b.rows.map(({sku,onHand,reflected}:any)=>({sku,onHand,reflected})),movements:b.movements ?? null,
        movementKinds:b.movements ? [...new Set([...(b.movementKinds || []),...b.movements.map((m:any)=>m.kind)])] : []};
      for(const adj of s.adjustments.filter((a:any)=>['posted','mismatch'].includes(a.status))) {
        const movement=s.stock.movements?.find((m:any)=>m.reference===adj.reference && m.sku===adj.sku && m.kind==='adjustment');
        if(movement) {
          const previous=adj.status;
          adj.status=movement.quantity===adj.delta?'matched':'mismatch';
          if(previous!==adj.status) track(adj.id,{status:adj.status,reference:adj.reference,reportedDelta:movement.quantity});
        }
      }
      track('stock',{rows:b.rows.length});
      return s.stock;
    }
    case 'count': {
      staff();
      requireThat(actor.role!=='driver','Stock permission required',403);
      explain();
      const row=s.stock.rows.find((r:any)=>r.sku===b.sku);
      requireThat(row && cash(b.count),'Enter SKU and verified count');
      const adj={...dated(),sku:b.sku,count:b.count,reported:row.onHand,delta:b.count-row.onHand,status:'pending',reason:b.reason};
      s.adjustments.push(adj);
      track(adj.id,{sku:b.sku,count:b.count,delta:adj.delta});
      return adj;
    }
    case 'approveCount':
    case 'postCount': {
      manager(); explain();
      const adj=lookup(s.adjustments,b.id);
      const posting=b.action==='postCount';
      requireThat(adj?.status===(posting?'approved':'pending'),'Invalid adjustment state',409);
      if(posting) {
        requireThat(ref(b.reference) && !s.adjustments.some((a:any)=>a.reference===b.reference),'Enter unique POS posting reference');
        adj.reference=b.reference;
      }
      adj.status=posting?'posted':b.reject?'rejected':'approved';
      track(adj.id,{status:adj.status,reference:adj.reference});
      return adj;
    }
    case 'employee': {
      manager(); explain();
      requireThat(typeof b.id==='string' && /^[a-z][a-z0-9-]{0,49}$/.test(b.id) && !['customer-a','customer-b'].includes(b.id) &&
        typeof b.name==='string' && b.name.trim().length>0 && b.name.length<=100 &&
        roles.includes(b.role) && typeof b.active==='boolean','Invalid profile');
      requireThat(b.id!==actor.id,'Manager cannot change their own access',409);
      const employee=lookup(s.staff,b.id);
      const previous=employee && {...employee};
      const values={id:b.id,name:b.name,role:b.role,active:b.active};
      if(employee) Object.assign(employee,values);
      else s.staff.push(values);
      track(b.id,{before:previous,after:values});
      return values;
    }
    case 'openShift':
    case 'closeShift': {
      staff();
      const shift=s.shifts.find((x:any)=>x.employee===actor.id && !x.closed);
      requireThat(cash(b.amount),'Enter counted cash');
      if(b.action==='openShift') {
        requireThat(!shift,'Shift already open',409);
        const opened={...dated(),employee:actor.id,opening:b.amount};
        s.shifts.push(opened);
        track(opened.id,{opening:b.amount});
        return opened;
      }
      requireThat(shift,'Open a shift first',409);
      shift.closed=now(); shift.actual=b.amount;
      shift.expected=shift.opening+s.entries.filter((e:any)=>e.reference===shift.id || e.shiftId===shift.id)
        .reduce((sum:number,e:any)=>sum+(e.kind==='refund'?-e.amount:e.amount),0);
      if(shift.expected!==shift.actual) exception('Shift cash variance',shift.id,shift.expected-shift.actual);
      track(shift.id,{actual:shift.actual,expected:shift.expected});
      return shift;
    }
    case 'handoverCash': {
      cashier(); explain();
      const o=order();
      const collection=s.entries.find((e:any)=>e.kind==='collection' && e.link===o.id);
      const shift=s.shifts.find((x:any)=>x.employee===actor.id && !x.closed);
      requireThat(o.mode==='delivery' && o.status==='complete' && collection && shift && cash(b.amount),'Complete delivery and open cashier shift');
      requireThat(!s.entries.some((e:any)=>e.kind==='handover' && e.link===collection.id),'Cash already handed over',409);
      const result=entry('handover',b.amount,collection.id,shift.id);
      result.expected=collection.amount;
      if(collection.amount!==b.amount) exception('Driver handover variance',result.id,collection.amount-b.amount);
      track(result.id,{orderId:o.id,driver:collection.actor,amount:b.amount});
      return result;
    }
    case 'settlement':
    case 'counterCollection': {
      cashier(); explain();
      requireThat(cash(b.amount) && ref(b.reference),'Enter amount and source reference');
      if(s.entries.some((e:any)=>e.kind===b.action && e.sourceReference===b.reference)) {
        return exception('Duplicate transaction',b.reference);
      }
      const invoice=s.invoices.find((i:any)=>i.external===b.invoice);
      const channel=invoice?.orderId?'online':invoice?.channel || 'unmatched';
      requireThat(b.action!=='counterCollection' || channel!=='online','Online cash is recorded during order handover',409);
      const shift=b.action==='counterCollection' && s.shifts.find((x:any)=>x.employee===actor.id && !x.closed);
      if(b.action==='counterCollection') requireThat(shift,'Open a cashier shift first');
      const result=entry(b.action,b.amount,invoice?.id || '',shift?shift.id:b.reference,channel);
      result.sourceReference=b.reference;
      if(!invoice) exception('Unmatched transaction',result.id,b.amount);
      if(b.late) exception('Late settlement',result.id,b.amount);
      track(result.id,{amount:b.amount,reference:b.reference});
      return result;
    }
    case 'correct': {
      manager(); explain();
      const issue=lookup(s.exceptions,b.id);
      requireThat(issue && !issue.resolved && ref(b.reference),'Open exception and correction reference required');
      requireThat(!['Return billing pending','Return inventory pending','Billing correction required'].includes(issue.kind),
        'Record the source outcome on the order');
      const original=lookup(s.entries,issue.record);
      if(original?.kind==='collection') requireThat(b.amount!==undefined,'Enter the recovered or excess cash amount');
      if(b.amount!==undefined) {
        requireThat(original?.kind==='collection' && Number.isSafeInteger(b.amount) &&
          b.amount===issue.amount,'Collection correction must equal the outstanding variance');
      }
      const correction=entry(b.amount===undefined?'resolution':'cashCorrection',b.amount ?? 0,issue.id,b.reference,original?.channel);
      if(b.amount!==undefined) correction.shiftId=s.shifts.find((shift:any)=>shift.employee===actor.id && !shift.closed)?.id;
      issue.resolved=true; issue.correction=correction.id;
      track(issue.id,{correction:correction.id,amount:b.amount,reference:b.reference});
      return issue;
    }
    case 'matchTransaction': {
      cashier(); explain();
      const transaction=lookup(s.entries,b.id);
      const invoice=s.invoices.find((i:any)=>i.external===b.invoice);
      requireThat(transaction?.channel==='unmatched' && !transaction.match && invoice &&
        (transaction.kind!=='counterCollection' || !invoice.orderId),'Select an unmatched transaction and compatible invoice');
      const match=entry('transactionMatch',0,transaction.id,invoice.external,invoice.orderId?'online':invoice.channel);
      transaction.match={entryId:match.id,invoiceId:invoice.id,channel:match.channel};
      const issue=s.exceptions.find((e:any)=>e.kind==='Unmatched transaction' && e.record===transaction.id && !e.resolved);
      if(issue) {issue.resolved=true;issue.correction=match.id;}
      track(transaction.id,{invoiceId:invoice.id,match:match.id});
      return match;
    }
    case 'return': {
      cashier(); explain();
      const o=order();
      const invoice=s.invoices.find((i:any)=>i.orderId===o.id);
      const line=o.lines.find((l:any)=>l.sku===b.sku);
      const returned=s.returns.filter((r:any)=>r.orderId===o.id && r.sku===b.sku).reduce((sum:number,r:any)=>sum+r.qty,0);
      const prior=s.returns.filter((r:any)=>r.orderId===o.id).reduce((sum:number,r:any)=>sum+r.refund,0);
      const collected=s.entries.filter((e:any)=>e.kind==='collection' && e.link===o.id).reduce((sum:number,e:any)=>sum+e.amount,0);
      requireThat(o.status==='complete' && invoice && line && Number.isInteger(b.qty) && b.qty>0 && b.qty+returned<=line.qty &&
        cash(b.amount) && b.amount<=b.qty*line.price && prior+b.amount<=collected &&
        (!b.billing || ref(b.billing)) && (!b.inventory || ref(b.inventory)),'Invalid return quantities, refund or references');
      const result={...dated(),orderId:o.id,invoiceId:invoice.id,sku:b.sku,qty:b.qty,refund:b.amount,
        billing:b.billing || 'pending',inventory:b.inventory || 'pending',reason:b.reason};
      s.returns.push(result);
      const refund=entry('refund',b.amount,result.id);
      refund.shiftId=s.shifts.find((shift:any)=>shift.employee===actor.id && !shift.closed)?.id;
      if(!b.billing) exception('Return billing pending',result.id);
      if(!b.inventory) exception('Return inventory pending',result.id);
      track(result.id,{invoiceId:invoice.id,qty:b.qty,sku:b.sku,refund:b.amount,billing:result.billing,inventory:result.inventory});
      return result;
    }
    case 'correctReturn': {
      cashier(); explain();
      const returned=lookup(s.returns,b.id);
      requireThat(returned && ['billing','inventory'].includes(b.outcome) && ref(b.reference),'Enter return and source reference');
      requireThat(returned[b.outcome]==='pending','Outcome already recorded',409);
      s.returnOutcomes ??= [];
      const outcome={...dated(),returnId:returned.id,kind:b.outcome,reference:b.reference,reason:b.reason};
      requireThat(!s.returnOutcomes.some((r:any)=>r.returnId===returned.id && r.kind===outcome.kind),'Outcome already recorded',409);
      s.returnOutcomes.push(outcome);
      const issue=s.exceptions.find((e:any)=>e.kind==='Return '+b.outcome+' pending' && e.record===returned.id && !e.resolved);
      if(issue){issue.resolved=true;issue.correction=outcome.id;}
      track(returned.id,{kind:b.outcome,reference:b.reference});
      return outcome;
    }
    case 'reprint': {
      cashier();
      const o=order(), invoice=s.invoices.find((i:any)=>i.orderId===o.id);
      requireThat(invoice,'Invoice unavailable',404);
      track(invoice.id,{orderId:o.id});
      return invoice;
    }
    case 'invoiceCorrection': {
      cashier(); explain();
      const o=order(), invoice=s.invoices.find((i:any)=>i.orderId===o.id);
      requireThat(invoice && ref(b.reference) && b.reference!==invoice.external && ['credit','void','rebill'].includes(b.kind) &&
        cash(b.amount),'Enter correction type, source reference and amount');
      s.invoiceCorrections ??= [];
      const prior=s.invoiceCorrections.find((c:any)=>c.reference===b.reference);
      if(prior) {
        requireThat(prior.invoiceId===invoice.id && prior.kind===b.kind && prior.amount===b.amount,'Correction reference already used',409);
        return prior;
      }
      const correction={...dated(),orderId:o.id,invoiceId:invoice.id,kind:b.kind,reference:b.reference,amount:b.amount,reason:b.reason};
      s.invoiceCorrections.push(correction);
      const issue=s.exceptions.find((e:any)=>e.record===o.id && e.kind==='Billing correction required' && !e.resolved);
      if(issue) {issue.resolved=true;issue.correction=correction.id;}
      track(invoice.id,{correction:correction.id,kind:b.kind,reference:b.reference,amount:b.amount});
      return correction;
    }
    default: throw new Problem(400,'Unknown action');
  }
}
