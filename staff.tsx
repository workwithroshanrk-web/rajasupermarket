import React,{useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import './staff.css';

const api=import.meta.env.VITE_API_URL || 'http://127.0.0.1:3000';
const currency=(n:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(n/100);
const label=(s:string)=>s.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/^./,c=>c.toUpperCase());
const pages:Record<string,[string,string]>={overview:['Overview','◫'],orders:['Order queue','▤'],stock:['Inventory','▦'],
  catalog:['Product photos','▧'],employees:['Employees & shifts','◎'],accounts:['Accounts','₹'],audit:['Audit log','◷'],settings:['Settings','⚙']};
const money=new Set(['amount','total','price','refund','fee','expected','actual','opening']);
const statusFields=new Set(['status','mode','channel','kind']);
const tones:Record<string,string>={current:'good',complete:'good',matched:'good',stale:'warn',pending:'warn',packed:'warn',
  unavailable:'bad',failed:'bad',cancelled:'bad',mismatch:'bad',rejected:'bad'};
function Badge({value}:{value:string}){return <span className={'badge '+(tones[value] || 'neutral')}>{label(value)}</span>;}
function Brand(){return <div className="wordmark"><span className="brand-mark" aria-hidden="true">R</span>
  <div><strong>raja<span>.</span></strong><small>Store operations</small></div></div>;}
type Dict=Record<string,any>;
type Field=[key:string,title:string,type?:string,initial?:string,choices?:{value:string;label:string}[]];
function Form({title,fields,submit}:{title:string,fields:Field[],submit:(b:Dict)=>void}){
  return <details><summary>{title}</summary><form onSubmit={async e=>{
    e.preventDefault();
    const data=new FormData(e.currentTarget);
    const body:Dict={};
    for(const [key,,type] of fields){
      const item=data.get(key);
      if(type==='file'||type==='photo'){
        if(item instanceof File && item.size){
          if(item.size>675000){alert(type==='photo'?'Choose a photo up to 675 KB':'Attach a source PDF no larger than 675 KB');return;}
          const bytes=new Uint8Array(await item.arrayBuffer());
          let binary='';
          for(const byte of bytes) binary+=String.fromCharCode(byte);
          body[key]=btoa(binary);
        }
        continue;
      }
      const value=item?.toString();
      if(type==='bool') body[key]=value==='on';
      else if(value) {
        try {body[key]=type==='num'?Number(value):type==='json'?JSON.parse(value):value;}
        catch {e.currentTarget.querySelector('textarea')?.reportValidity(); alert('Enter valid JSON');return;}
      }
    }
    submit(body);
  }}>{fields.map(([key,title,type,initial,choices])=><label key={key}>{title}
    {type==='json'?<textarea name={key} defaultValue={initial}/>:type==='select'?<select name={key} defaultValue="" required>
      <option value="" disabled>Choose a product</option>
      {choices?.map(choice=><option key={choice.value} value={choice.value}>{choice.label}</option>)}
    </select>:<input name={key} accept={type==='file'?'application/pdf':type==='photo'?'image/jpeg,image/png,image/webp':undefined}
      required={type==='photo'} type={type==='bool'?'checkbox':type==='num'?'number':type==='photo'?'file':type || 'text'}
      defaultChecked={type==='bool' && initial==='true'} defaultValue={type==='bool'?undefined:initial}/>}
  </label>)}<button>Save</button></form></details>;
}
function Rows({rows,keys,onSelect}:{rows:Dict[],keys?:string[],onSelect?:(row:Dict)=>void}){
  const cols=keys || [...new Set(rows.flatMap(Object.keys))];
  if(!rows.length)return <p className="muted">No records</p>;
  return <div className="scroll"><table><thead><tr>{cols.map(key=><th key={key}>{label(key)}</th>)}{onSelect&&<th>Details</th>}</tr></thead>
    <tbody>{rows.map((row,i)=><tr key={row.id ?? row.sku ?? i}>{cols.map(key=><td key={key} className={money.has(key)?'money':undefined}>
      {row[key]==null?'—':statusFields.has(key)?<Badge value={String(row[key])}/>:money.has(key)&&typeof row[key]==='number'
        ?currency(row[key]):typeof row[key]==='object'?JSON.stringify(row[key]):String(row[key])}</td>)}
    {onSelect&&<td><button className="secondary" onClick={()=>onSelect(row)}>Open</button></td>}</tr>)}</tbody></table></div>;
}
function App(){
  const [token,setToken]=useState(sessionStorage.getItem('pilotToken')||'');
  const [role,setRole]=useState('');
  const [employee,setEmployee]=useState('');
  const [tab,setTab]=useState('orders');
  const [data,setData]=useState<any>(null);
  const [record,setRecord]=useState<any>(null);
  const [draft,setDraft]=useState<any>(null);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [filter,setFilter]=useState({from:'',to:'',channel:'all',q:''});
  const [refresh,setRefresh]=useState(0);
  const query=new URLSearchParams(filter).toString();
  async function request(path:string,body?:Dict){
    const response=await fetch(api+path,{headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},
      ...(body?{method:'POST',body:JSON.stringify(body)}:{})});
    const result=await (response.headers.get('content-type')?.includes('json')?response.json():response.text());
    if(!response.ok)throw Error(result.error || 'Request failed');
    return result;
  }
  function run(fn:()=>Promise<unknown>){setError('');setNotice('');void fn().catch(e=>setError(e.message));}
  function openOrder(id:string){setDraft(null);run(async()=>setRecord(await request('/order/'+id)));}
  function save(action:string,fields:Dict){run(async()=>{
    try {
      await request('/action',{...fields,action});
      setNotice('Saved');
    } finally {
      setRefresh(n=>n+1);
      if(record?.id && tab==='orders')setRecord(await request('/order/'+record.id));
    }
  });}
  function download(path:string,file:string){run(async()=>{
    const response=await fetch(api+path,{headers:{Authorization:'Bearer '+token}});
    if(!response.ok)throw Error((await response.json()).error);
    const blob=await response.blob(),url=URL.createObjectURL(blob);
    const anchor=document.createElement('a');anchor.href=url;anchor.download=blob.type==='application/pdf'?'invoice.pdf':file;
    anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  });}
  function reprint(id:string){
    const win=window.open('about:blank','_blank');
    if(!win){setError('Allow popups to reprint this document');return;}
    run(async()=>{
      try {
        await request('/action',{action:'reprint',orderId:id});
        const response=await fetch(api+'/order/'+id+'/invoice',{headers:{Authorization:'Bearer '+token}});
        if(!response.ok)throw Error('Invoice unavailable');
        if(response.headers.get('content-type')?.includes('application/pdf')){
          const url=URL.createObjectURL(await response.blob());
          win.location.href=url;
          setTimeout(()=>URL.revokeObjectURL(url),60000);
        } else {
          const pre=win.document.createElement('pre');
          pre.textContent=await response.text();win.document.body.append(pre);win.print();
        }
      } catch(e){win.close();throw e;}
    });
  }
  useEffect(()=>{
    if(!token)return;
    request('/session').then(a=>{
      if(a.role==='customer')throw Error('Use a staff account to sign in.');
      setEmployee(a.name || a.id);setTab(a.role==='manager'?'overview':'orders');setRole(a.role);
    }).catch(e=>{setError(e.message);setToken('');sessionStorage.removeItem('pilotToken');});
  },[token]);
  useEffect(()=>{
    if(!token||!role)return;
    let current=true;
    request('/'+(tab==='catalog'?'settings':tab)+'?'+query).then(value=>{if(current)setData(value);}).catch(e=>{if(current)setError(e.message);});
    return ()=>{current=false;};
  },[tab,query,refresh,role,token]);
  function nav(value:string){if(tab===value)return;setTab(value);setData(null);setRecord(null);setDraft(null);setError('');setNotice('');}
  const form=(title:string,action:string,fields:Field[],extra:Dict={})=><Form key={title} title={title} fields={fields} submit={values=>save(action,{...extra,...values})}/>;
  const reason:Field=['reason','Reason'];
  const amount:Field=['amount','Amount (paise)','num'];
  const reference:Field=['reference','Source reference'];
  const tabs=role==='manager'?Object.keys(pages):role==='cashier'?['orders','stock','employees','accounts']:role==='picker'?['orders','stock','employees']:role==='driver'?['orders','employees']:[];
  if(!token)return <div className="login-shell"><main className="login"><div className="login-brand"><Brand/></div>
    <div className="login-body"><h1>Staff sign in</h1><p className="muted">Choose a local pilot account.</p>
    {error&&<p role="alert">{error}</p>}
    <div className="role-grid">{['manager','cashier','picker','driver'].map(id=><button className="secondary" key={id} onClick={()=>run(async()=>{
      const result=await request('/login',{id});sessionStorage.setItem('pilotToken',result.token);setToken(result.token);
    })}>{label(id)} <span aria-hidden="true">↗</span></button>)}</div>
    <Form title="Sign in by employee ID" fields={[[ 'id','Employee ID' ]]} submit={b=>run(async()=>{
      const result=await request('/login',b);sessionStorage.setItem('pilotToken',result.token);setToken(result.token);
    })}/></div></main></div>;
  return <div className="layout"><aside className="sidebar"><Brand/>
    <nav aria-label="Staff modules">{tabs.map(value=><button className={tab===value?'active':''} aria-current={tab===value?'page':undefined} key={value} onClick={()=>nav(value)}>
      <span className="nav-icon" aria-hidden="true">{pages[value][1]}</span>{pages[value][0]}</button>)}</nav>
    <div className="staff-profile"><div className="profile-mark" aria-hidden="true">{employee[0]?.toUpperCase()}</div>
      <div><strong>{employee}</strong><small>{label(role)}</small></div></div>
    <button className="sign-out" onClick={()=>{sessionStorage.removeItem('pilotToken');setToken('');setRole('');setEmployee('');setData(null);setRecord(null);setTab('orders');}}>Sign out</button>
  </aside><main className="workspace"><header className="page-header"><div><p className="store-label"><span/> Store 01 · Local pilot</p><h1>{pages[tab][0]}</h1></div>
    <button className="secondary" onClick={()=>setRefresh(n=>n+1)}>↻&nbsp; Refresh</button></header>
    {error&&<p className="alert" role="alert">{error}</p>}{notice&&<p className="notice" role="status">{notice}</p>}
    {!data&&!error&&<p className="loading" role="status">Loading {pages[tab][0].toLowerCase()}…</p>}
    {['overview','accounts','audit'].includes(tab)&&<section className="filters">
      {tab==='audit'?<label>Search <input value={filter.q} onChange={e=>setFilter({...filter,q:e.target.value})}/></label>:<>
        {(['from','to'] as const).map(k=><label key={k}>{label(k)} <input type="date" value={filter[k]} onChange={e=>setFilter({...filter,[k]:e.target.value})}/></label>)}
        <label>Channel <select value={filter.channel} onChange={e=>setFilter({...filter,channel:e.target.value})}>{['all','counter','online','unmatched'].map(c=><option key={c}>{c}</option>)}</select></label></>}
      <button onClick={()=>download('/'+tab+'?'+query+'&csv=lines',tab+'.csv')}>Export CSV</button>
      {tab==='accounts'&&<button onClick={()=>download('/accounts?'+query+'&csv=summary','daily.csv')}>Daily summary</button>}
    </section>}
    {data?.amounts&&<div className="metrics">{Object.entries(data.amounts).map(([key,value])=><section key={key}><p>{label(key)}</p><strong>{currency(Number(value))}</strong></section>)}</div>}
    {tab==='overview'&&data&&<>
      <div className="overview-grid"><section><h2>Source freshness</h2>
        <div className="feed-row"><strong>Billing</strong><Badge value={data.billing.health}/><small>{data.billing.ageMinutes==null?'No sync':data.billing.ageMinutes+' min ago'}</small></div>
        <div className="feed-row"><strong>Stock</strong><Badge value={data.stock.health}/><small>{data.stock.ageMinutes==null?'No sync':data.stock.ageMinutes+' min ago'}</small></div>
        {form('Import billing rows','salesImport',[['rows','Billing rows (JSON)','json','[]']])}
        {form('Record billing feed failure','salesImport',[reason],{failed:true})}</section>
      <section><h2>Online fulfillment</h2><Rows rows={Object.entries(data.fulfillment).map(([status,count])=>({status,count}))}/></section></div>
      <section><h2>Invoice sales</h2><Rows rows={data.invoices} keys={['external','date','channel','orderId','kind','amount']} onSelect={setRecord}/>
        {record&&<article><h3>{record.external}</h3><p>{label(record.kind)} · {currency(record.amount)}</p>
          <p>{record.orderId?'Order '+record.orderId:'Counter or unlinked record'}</p>
          {record.lines&&<Rows rows={record.lines} keys={['sku','name','qty','price']}/>}
          {record.orderId&&<button onClick={()=>download('/order/'+record.orderId+'/invoice?download','invoice.txt')}>Download invoice record</button>}</article>}</section>
      <section><h2>Low stock</h2><Rows rows={data.lowStock}/></section>
      <section><h2>Unresolved exceptions</h2><Rows rows={data.exceptions}/></section>
    </>}
    {tab==='orders'&&Array.isArray(data)&&<>
      <section><Rows rows={data} keys={['id','mode','date','slot','status','total','assigned']} onSelect={o=>openOrder(o.id)}/></section>
      {record&&<section key={record.id}><h2>{label(record.mode)} order</h2><p>{record.id} · {record.status} · {currency(record.total)}</p>
        <p>{record.contact} {record.address}</p><Rows rows={record.lines} keys={['sku','name','qty','price']}/>
        {['manager','cashier'].includes(role)&&form('Assign employee','assign',[['employee','Employee ID']],{orderId:record.id})}
        {record.status==='placed'&&['manager','cashier'].includes(role)&&
          form('Confirm order','transition',[[ 'reason','Physical availability confirmation if stock feed is stale' ]],{orderId:record.id,status:'confirmed'})}
        {record.status==='confirmed'&&role!=='driver'&&<button onClick={()=>save('transition',{orderId:record.id,status:'picking'})}>Start picking</button>}
        {record.status==='picking'&&role!=='driver'&&form('Pack final basket','transition',[['quantities','Picked quantities in line order (JSON)','json',JSON.stringify(record.lines.map((l:Dict)=>l.qty))],reason],{orderId:record.id,status:'packed'})}
        {record.status==='picking'&&role!=='driver'&&record.substitution==='propose'&&<>
          {record.proposal&&<p>Replacement {record.proposal.line.name} · {record.proposal.status} · {new Date(record.proposal.expires).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST</p>}
          {!record.dietary&&form('Propose replacement','proposeSubstitution',[['sku','Unavailable SKU'],['replacement','Replacement SKU'],reason],{orderId:record.id})}
        </>}
        {['manager','cashier'].includes(role)&&['packed','out','complete'].includes(record.status)&&<>
          <div className="actions"><button onClick={()=>run(async()=>setDraft(await request('/order/'+record.id+'/draft')))}>Draft preview</button>
          {!record.invoice&&<button onClick={()=>save('invoice',{orderId:record.id})}>Issue local sample</button>}</div>
          {draft&&<article><h3>{draft.label}</h3><Rows rows={draft.lines} keys={['sku','name','qty','price']}/>
            <p>Fulfillment {currency(draft.fee)} · Total {currency(draft.amount)}</p></article>}
          {!record.invoice&&form('Link manual invoice','invoice',[reference,amount,['document','Source PDF (optional)','file']],{orderId:record.id})}</>}
        {record.invoice&&<div className="actions"><span>{record.invoice.external}</span><button onClick={()=>download('/order/'+record.id+'/invoice?download','invoice.txt')}>Download</button>
        <button onClick={()=>reprint(record.id)}>Reprint</button></div>}
        {record.invoice&&['manager','cashier'].includes(role)&&<>
          {record.invoice.kind!=='mock'&&!record.invoice.pdf&&form('Attach original POS PDF','invoice',[['document','Source PDF','file']],
            {orderId:record.id,reference:record.invoice.external,amount:record.invoice.amount})}
          {form('Link billing correction','invoiceCorrection',[['kind','Type (credit, void or rebill)'],reference,amount,reason],{orderId:record.id})}
          {(record.corrections || []).length>0&&<Rows rows={record.corrections}/>}
        </>}
        {record.status==='packed'&&record.mode==='delivery'&&role!=='picker'&&<button onClick={()=>save('transition',{orderId:record.id,status:'out'})}>Dispatch</button>}
        {((record.status==='packed'&&record.mode==='pickup'&&['manager','cashier'].includes(role)) || record.status==='out')&&
          form('Complete handover','handover',[amount,...(record.mode==='pickup'?[['code','Pickup code'] as Field,...(role==='manager'?[['override','Manager override','bool'] as Field,reason]:[])]:[])],{orderId:record.id})}
        {['manager','cashier'].includes(role)&&['placed','confirmed','picking','packed'].includes(record.status)&&
          form('Cancel or reject','transition',[['status','Outcome (cancelled, rejected or pickup noShow)'],reason],{orderId:record.id})}
        {record.status==='out'&&form('Failed delivery','transition',[reason],{orderId:record.id,status:'failed'})}
        {record.status==='complete'&&['manager','cashier'].includes(role)&&<>
          {record.mode==='delivery'&&form('Receive driver cash','handoverCash',[amount,reason],{orderId:record.id})}
          {form('Record item return','return',[['sku','SKU'],['qty','Quantity','num'],amount,['billing','Billing correction reference'],['inventory','Inventory posting reference'],reason],{orderId:record.id})}
          <Rows rows={record.returns || []}/>
          {(record.returns || []).length>0 && form('Record return outcome','correctReturn',[['id','Return ID'],['outcome','Outcome (billing or inventory)'],reference,reason])}</>}
      </section>}
    </>}
    {tab==='stock'&&data&&<>
      <section><h2>Available stock</h2><p>{data.feed.health} · {data.feed.ageMinutes??'—'} min · {data.feed.error}</p>
        <Rows rows={data.stock} keys={['sku','name','onHand','reserved','reflected','fulfilledSinceSnapshot','available']}/>
        {form('Submit physical count','count',[['sku','SKU'],['count','Physical count','num'],reason])}
        {role==='manager'&&form('Import stock snapshot','stockImport',[['rows','Stock rows (JSON)','json'],['asOf','Snapshot timestamp (ISO 8601, optional)'],['movements','Movements (JSON)','json'],['movementKinds','Movement types supplied (JSON)','json'],['failed','Record feed failure','bool']])}</section>
      <section><h2>Stock movements</h2>{['receiving','damage','expiry','adjustment'].map(k=><p key={k}>{label(k)} · {data.feed.movementKinds?.includes(k)?'Available':'Unavailable'}</p>)}
        {data.feed.movements&&<Rows rows={data.feed.movements}/>}</section>
      <section><h2>Adjustments</h2><Rows rows={data.adjustments}/>
        {role==='manager'&&<>{form('Approve or reject count','approveCount',[['id','Adjustment ID'],['reject','Reject','bool'],reason])}
          {form('Record POS posting','postCount',[['id','Adjustment ID'],reference,reason])}</>}</section>
    </>}
    {tab==='employees'&&data&&<>
      <section><h2>Employee profiles</h2><Rows rows={data.staff}/>
      {role==='manager'&&form('Save profile','employee',[['id','Employee ID'],['name','Name'],['role','Role (manager, cashier, picker or driver)'],['active','Active','bool','true'],reason])}</section>
      <section><h2>Cashier shifts</h2><Rows rows={data.shifts}/>
      {form('Open shift','openShift',[['amount','Opening cash (paise)','num']])}
      {form('Close shift','closeShift',[['amount','Counted cash (paise)','num']])}</section>
    </>}
    {tab==='accounts'&&data&&<>
      <section><h2>Transactions</h2><Rows rows={data.entries}/>
        {form('Record settlement','settlement',[amount,reference,['invoice','Invoice reference'],['late','Late settlement','bool'],reason])}
        {form('Record counter cash','counterCollection',[amount,reference,['invoice','Invoice reference'],reason])}
        {form('Match transaction to invoice','matchTransaction',[['id','Transaction ID'],['invoice','Billing invoice reference'],reason])}</section>
      <section><h2>Unresolved cash and billing exceptions</h2><Rows rows={data.exceptions}/>
        {role==='manager'&&form('Record correction','correct',[['id','Exception ID'],['amount','Variance recovered (paise, optional)','num'],reference,reason])}</section>
    </>}
    {tab==='audit'&&Array.isArray(data)&&<section><Rows rows={data} keys={['at','actor','action','record','reason','changes']}/></section>}
    {tab==='settings'&&data&&<section><h2>Fulfillment and stock</h2><p>{data.timezone}</p>
      {form('Edit store settings','settings',[
        ['opens','Open','time',data.opens],['closes','Close','time',data.closes],
        ['slots','Slots (JSON)','json',JSON.stringify(data.slots)],['zones','Delivery PIN codes (JSON)','json',JSON.stringify(data.zones)],
        ['closedDates','Closures (JSON)','json',JSON.stringify(data.closedDates)],['capacity','Capacity per mode and slot','num',data.capacity],
        ['minimum','Minimum basket (paise)','num',data.minimum],['stockMaxAgeMinutes','Maximum stock age (minutes)','num',data.stockMaxAgeMinutes],
        ['stockBuffer','Stock buffer per SKU','num',data.stockBuffer],reason])}
      {form('Import mapped fixed-price catalog','catalogImport',[['rows','Catalog rows (JSON)','json'],reason])}
      <button className="secondary" onClick={()=>nav('catalog')}>Manage product photos →</button></section>}
    {tab==='catalog'&&data&&<>
      <section><h2>Upload a storefront photo</h2>
      <p className="muted">Choose a product to publish or replace its photo in the customer app.</p>
      {form('Select or replace a product photo','productPhoto',[
        ['sku','Product','select',undefined,data.products.map((p:Dict)=>({value:p.sku,label:p.name+' · '+p.sku+(p.hasPhoto?' · Photo set':'')}))],
        ['photo','Choose JPEG, PNG or WebP (up to 675 KB)','photo'],
      ])}</section>
      <section><h2>Photo status by product</h2><Rows rows={data.products.map((p:Dict)=>({
        sku:p.sku,name:p.name,status:p.hasPhoto?'photo set':'default image',visibility:p.sellable?'Visible':'Hidden',
      }))} keys={['sku','name','status','visibility']}/></section>
    </>}
  </main></div>;
}
createRoot(document.getElementById('root')!).render(<App/>);
