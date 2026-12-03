import React, {useEffect, useRef, useState} from 'react';
import {Platform, Pressable, SafeAreaView, ScrollView, Text, TextInput, View, useWindowDimensions} from 'react-native';
import {File, Paths} from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import {styles as s, palette} from './storefront-styles';
import {ProductArt} from './ProductArt';

const base=process.env.EXPO_PUBLIC_API_URL || (Platform.OS==='android'?'http://10.0.2.2:3000':'http://localhost:3000');
const rupees=(amount:number)=>'₹'+new Intl.NumberFormat('en-IN',{maximumFractionDigits:2}).format(amount/100);
const key=()=>Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
const tabs=[['Shop','⌂'],['Cart','▤'],['Orders','◷'],['Account','○']] as const;
type Tab=(typeof tabs)[number][0];
type Product={sku:string;name:string;pack:string;category:string;price:number;photo?:string};
const icons:Record<string,string>={All:'✦',Grains:'🍚',Pulses:'🥣',Cooking:'🌻',Beverages:'🍵'};
const statusText:Record<string,string>={placed:'Order placed',confirmed:'Confirmed',picking:'Picking your items',packed:'Packed',out:'Out for delivery',complete:'Completed',cancelled:'Cancelled',rejected:'Declined',noShow:'Pickup missed',failed:'Delivery unsuccessful'};
const modes=[['pickup','Store pickup','Pay at the store'],['delivery','Home delivery','Cash on delivery']] as const;
const dateLabel=(date?:string)=>date ? new Intl.DateTimeFormat('en-IN',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(date+'T00:00:00Z')) : '';
function Action({title,onPress,variant='solid',disabled=false}:{title:string;onPress:()=>void;variant?:'solid'|'outline'|'link';disabled?:boolean}){
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
    style={({pressed})=>[s.button,variant==='outline'?s.outline:variant==='link'?s.link:s.solid,(pressed||disabled)&&s.dim]}>
    <Text style={[s.buttonText,variant!=='solid'&&s.ink]}>{title}</Text>
  </Pressable>;
}
export default function App(){
  const [token,setToken]=useState('');
  const [account,setAccount]=useState('');
  const [catalog,setCatalog]=useState<Product[]>([]);
  const [schedule,setSchedule]=useState<any>(null);
  const [orders,setOrders]=useState<any[]>([]);
  const [tab,setTab]=useState<Tab>('Shop');
  const [selected,setSelected]=useState<Product|null>(null);
  const [order,setOrder]=useState<any>(null);
  const [cart,setCart]=useState<Record<string,number>>({});
  const [query,setQuery]=useState('');
  const [category,setCategory]=useState('All');
  const [mode,setMode]=useState<'pickup'|'delivery'>('pickup');
  const [slot,setSlot]=useState('');
  const [contact,setContact]=useState('');
  const [zone,setZone]=useState('');
  const [address,setAddress]=useState('');
  const [preview,setPreview]=useState<any>(null);
  const [invoice,setInvoice]=useState('');
  const [requestKey,setRequestKey]=useState(key);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const [substitution,setSubstitution]=useState('omit');
  const [dietary,setDietary]=useState('');
  const [fulfillmentOpen,setFulfillmentOpen]=useState(false);
  const scroll=useRef<ScrollView>(null);
  const {width}=useWindowDimensions();
  const columns=width>=960?5:width>=620?4:width>=440?3:2;
  const items=Object.entries(cart).filter(([,qty])=>qty>0).map(([sku,qty])=>({sku,qty}));
  const basket=catalog.filter(p=>cart[p.sku]>0);
  const count=items.reduce((total,l)=>total+l.qty,0);
  const subtotal=basket.reduce((total,p)=>total+p.price*cart[p.sku],0);
  const categories=['All',...new Set(catalog.map(p=>p.category))];
  const matching=catalog.filter(p=>(category==='All'||category===p.category)&&
    [p.name,p.category,p.pack].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const fields={mode,slot,contact,zone,address,substitution,dietary,items};
  const date=dateLabel(schedule?.date);

  async function request(path:string,body?:unknown,auth=token){
    const res=await fetch(base+path,{headers:{...(auth?{Authorization:'Bearer '+auth}:{}),...(body?{'Content-Type':'application/json'}:{})},
      ...(body?{method:'POST',body:JSON.stringify(body)}:{})});
    const result=await (res.headers.get('content-type')?.includes('json')?res.json():res.text());
    if(!res.ok)throw Error(result.error || 'Request failed');
    return result;
  }
  async function loadStore(){
    setLoading(true);setError('');
    try{
      const [products,availability]=await Promise.all([request('/catalog'),request('/fulfillment')]);
      setCatalog(products);setSchedule(availability);setSlot(current=>availability.slots.includes(current)?current:availability.slots[0] || '');
    }catch(e){setError((e as Error).message);}
    finally{setLoading(false);}
  }
  useEffect(()=>{void loadStore();},[]);
  useEffect(()=>{scroll.current?.scrollTo({y:0,animated:false});},[tab,selected?.sku,order?.id]);

  async function run(fn:()=>Promise<void>){
    if(busy)return;
    setBusy(true);setError('');
    try{await fn();}catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  function edit(){setPreview(null);setRequestKey(key());}
  function quantity(sku:string,delta:number){
    setCart(previous=>({...previous,[sku]:Math.max(0,(previous[sku] || 0)+delta)}));
    edit();
  }
  function navigate(next:Tab){
    setTab(next);setSelected(null);setOrder(null);setInvoice('');setError('');
    if(next==='Shop')void loadStore();
    if(next==='Orders'&&token)void run(async()=>setOrders(await request('/orders')));
  }
  function signIn(id:string){
    void run(async()=>{
      const login=await request('/login',{id});
      setToken(login.token);setAccount(id);
      if(tab==='Orders')setOrders(await request('/orders',undefined,login.token));
    });
  }
  const open=(id:string)=>run(async()=>{setInvoice('');setOrder(await request('/order/'+id));});
  const saveInvoice=(download:boolean)=>run(async()=>{
    const response=await fetch(base+'/order/'+order.id+'/invoice'+(download?'?download':''),{headers:{Authorization:'Bearer '+token}});
    if(!response.ok)throw Error((await response.json()).error);
    const pdf=response.headers.get('content-type')?.includes('application/pdf');
    if(!pdf && !download){setInvoice(await response.text());return;}
    const name='invoice-'+order.id+(pdf?'.pdf':'.txt');
    if(Platform.OS==='web'){
      const url=URL.createObjectURL(await response.blob());
      const anchor=document.createElement('a');anchor.href=url;
      if(download)anchor.download=name;
      else {anchor.target='_blank';anchor.rel='noopener';}
      anchor.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
    }else{
      const file=new File(Paths.cache,name);
      file.create({overwrite:true});
      try{
        file.write(new Uint8Array(await response.arrayBuffer()));
        if(!await Sharing.isAvailableAsync())throw Error('File sharing is unavailable on this device');
        await Sharing.shareAsync(file.uri,{mimeType:pdf?'application/pdf':'text/plain'});
      }finally{file.delete();}
    }
  });
  async function checkout(){
    if(!preview){setPreview(await request('/quote',fields));return;}
    const result=await request('/action',{action:'checkout',...fields,key:requestKey,accepted:JSON.stringify(preview.quote),expires:preview.expires,proof:preview.proof});
    if(result.revised){
      setPreview({quote:result.revised,expires:result.expires,proof:result.proof});setError('The total changed. Review it before placing your order.');return;
    }
    setCart({});edit();setTab('Orders');setOrder(result);setOrders(await request('/orders'));
  }

  const signInPanel=(title:string)=><View style={s.panel}>
    <Text style={s.sectionTitle}>{title}</Text>
    <Text style={s.muted}>Choose a local demo account.</Text>
    <View style={s.wrap}>{['customer-a','customer-b'].map(id=><Action key={id} title={id} variant="outline" disabled={busy} onPress={()=>signIn(id)}/>)}</View>
  </View>;
  const stepper=(p:Product)=>{
    const qty=cart[p.sku] || 0;
    return qty?<View style={s.stepper}>
      <Pressable accessibilityRole="button" accessibilityLabel={'Remove one '+p.name} style={s.step} onPress={()=>quantity(p.sku,-1)}><Text style={s.stepText}>−</Text></Pressable>
      <Text style={s.stepCount}>{qty}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={'Add one '+p.name} style={s.step} onPress={()=>quantity(p.sku,1)}><Text style={s.stepText}>+</Text></Pressable>
    </View>:<Pressable accessibilityRole="button" accessibilityLabel={'Add '+p.name} style={({pressed})=>[s.add,pressed&&s.dim]} onPress={()=>quantity(p.sku,1)}>
      <Text style={s.addText}>Add</Text><Text style={s.addText}>+</Text>
    </Pressable>;
  };
  const fulfillmentChoices=<>
    <View style={s.segments}>{modes.map(([value,label,subtitle])=><Pressable key={value} accessibilityRole="button" accessibilityState={{selected:mode===value}}
      onPress={()=>{setMode(value);edit();}} style={[s.segment,mode===value&&s.segmentSelected]}>
      <Text style={s.bold}>{label}</Text><Text style={s.muted}>{subtitle}</Text>
    </Pressable>)}</View>
    <Text style={s.label}>{date ? date+' · Select a slot (IST)' : 'Schedule'}</Text>
    <View style={s.wrap}>{schedule?.slots.map((v:string)=><Pressable key={v} accessibilityRole="button" accessibilityState={{selected:slot===v}}
      style={[s.pill,slot===v&&s.pillSelected]} onPress={()=>{setSlot(v);edit();}}>
      <Text style={slot===v?s.white:s.bold}>{v}</Text>
    </Pressable>)}</View>
    {!schedule?.slots.length&&<Text style={s.muted}>No slots available.</Text>}
  </>;

  return <SafeAreaView style={s.safe}><View style={s.shell}>
    <View style={s.header}><View style={s.inner}>
      <View style={s.topRow}>
        <Pressable accessibilityRole="button" accessibilityLabel="Raja storefront" onPress={()=>navigate('Shop')} style={s.wordmark}>
          <View style={s.mark}><Text style={s.markText}>R</Text></View><Text style={s.brand}>raja<Text style={s.brandAccent}>.</Text></Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Change pickup or delivery slot" onPress={()=>setFulfillmentOpen(v=>!v)} style={s.location}>
          <Text style={s.locationText} numberOfLines={1}>{mode==='pickup'?'Store pickup':'Home delivery'} <Text style={s.brandAccent}>⌄</Text></Text>
          {date&&<Text style={s.headerMuted}>{date}{slot?' · '+slot+' IST':''}</Text>}
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Account" onPress={()=>navigate('Account')} style={s.avatar}><Text style={s.white}>{account?account.at(-1)?.toUpperCase():'○'}</Text></Pressable>
      </View>
      {fulfillmentOpen&&<View style={[s.panel,s.fulfillmentPanel]}>{fulfillmentChoices}<Action title="Done" onPress={()=>setFulfillmentOpen(false)}/></View>}
      {tab==='Shop'&&!selected&&<View style={s.search}>
        <Text style={s.searchIcon}>⌕</Text><TextInput accessibilityLabel="Search groceries" placeholder="Search for rice, oil, tea…" placeholderTextColor={palette.muted}
          value={query} onChangeText={setQuery} style={s.searchInput} returnKeyType="search"/>
        {query.length>0&&<Pressable accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={10} onPress={()=>setQuery('')}><Text style={s.clear}>×</Text></Pressable>}
      </View>}
    </View></View>

    <ScrollView ref={scroll} style={s.scroll} contentContainerStyle={s.scrollContent} keyboardShouldPersistTaps="handled">
      <View style={s.inner}>
        {error&&<Text accessibilityRole="alert" style={s.error}>{error}</Text>}
        {tab==='Shop'&&(selected?<View style={s.page}>
          <Action title="‹  Back to groceries" variant="link" onPress={()=>setSelected(null)}/>
          <View style={s.panel}><View style={s.detailArt}><ProductArt product={selected} api={base}/></View>
            <Text style={s.pageTitle}>{selected.name}</Text><Text style={s.muted}>{selected.pack} · {selected.category}</Text>
            <View style={s.between}><Text style={s.price}>{rupees(selected.price)}</Text>{stepper(selected)}</View>
          </View>
        </View>:<View style={s.page}>
          {!query.trim()&&category==='All'&&<View style={s.hero}>
            <View style={s.heroCopy}><Text style={s.heroTitle}>The everyday grocery shop.</Text>
              <Text style={s.heroText}>Pantry staples for your next pickup or delivery.</Text>
              <Pressable accessibilityRole="button" onPress={()=>{setCategory('Grains');setQuery('');}} style={s.heroButton}>
                <Text style={s.heroButtonText}>Shop staples  →</Text>
              </Pressable>
            </View>
            <View style={s.heroArt}>{catalog[0]&&<ProductArt product={catalog[0]} api={base} hero/>}</View>
          </View>}
          <View style={s.section}><Text style={s.sectionTitle}>Shop by category</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.categories} keyboardShouldPersistTaps="handled">
              {categories.map(value=><Pressable key={value} accessibilityRole="button" accessibilityState={{selected:category===value}}
                onPress={()=>setCategory(value)} style={s.category}><View style={[s.categoryIcon,category===value&&s.categorySelected]}>
                  <Text style={s.categoryGlyph}>{icons[value] || '✦'}</Text></View>
                <Text style={[s.categoryLabel,category===value&&s.accent]}>{value}</Text></Pressable>)}
            </ScrollView>
          </View>
          <View style={s.section}>
            <View style={s.between}><Text style={s.sectionTitle}>{query.trim()?'Search results':category==='All'?'Everyday essentials':category}</Text>
              {!!matching.length&&<Text style={s.muted}>{matching.length} items</Text>}</View>
            {loading?<Text style={s.muted}>Loading groceries…</Text>:matching.length?<View style={s.grid}>
              {matching.map(p=><View key={p.sku} style={[s.product,{width:(100/columns)+'%' as `${number}%`}]}>
                <View style={s.productCard}>
                  <Pressable accessibilityRole="button" accessibilityLabel={'View '+p.name} onPress={()=>setSelected(p)}>
                    <View style={s.productArt}><ProductArt product={p} api={base}/></View>
                    <View style={s.productInfo}><Text style={s.productName} numberOfLines={2}>{p.name}</Text><Text style={s.muted}>{p.pack}</Text></View>
                  </Pressable>
                  <View style={s.productFooter}><Text style={s.price}>{rupees(p.price)}</Text>{stepper(p)}</View>
                </View>
              </View>)}
            </View>:<View style={s.panel}><Text style={s.bold}>{error?'Groceries are unavailable':'No matching groceries'}</Text>
              <Action title={error?'Retry':'Clear filters'} variant="outline" onPress={()=>error?void loadStore():(setCategory('All'),setQuery(''))}/></View>}
          </View>
        </View>)}

        {tab==='Cart'&&<View style={s.page}><Text style={s.pageTitle}>Your cart</Text>
          {!count?<View style={s.panel}><Text style={s.bold}>Your cart is empty</Text><Action title="Browse groceries" onPress={()=>navigate('Shop')}/></View>:<>
            <View style={s.panel}><Text style={s.sectionTitle}>Basket</Text>
              {basket.map(p=><View key={p.sku} style={s.line}>
                <View style={s.thumb}><ProductArt product={p} api={base}/></View>
                <View style={s.flex}><Text style={s.bold}>{p.name}</Text><Text style={s.muted}>{p.pack} · {rupees(p.price)}</Text></View>
                {stepper(p)}
              </View>)}
              <View style={s.between}><Text style={s.bold}>Items subtotal</Text><Text style={s.price}>{rupees(subtotal)}</Text></View>
            </View>
            <View style={s.panel}><Text style={s.sectionTitle}>Pickup or delivery</Text>{fulfillmentChoices}
              <Text style={s.label}>Contact</Text><TextInput accessibilityLabel="Contact" placeholder="Name or phone" style={s.input} value={contact} onChangeText={v=>{setContact(v);edit();}}/>
              {mode==='delivery'&&<><TextInput accessibilityLabel="PIN code" placeholder={'PIN code'+(schedule?.zones.length?' · '+schedule.zones.join(', '):'')}
                keyboardType="number-pad" style={s.input} value={zone} onChangeText={v=>{setZone(v);edit();}}/>
                <TextInput accessibilityLabel="Delivery address" placeholder="Delivery address" style={s.input} value={address} onChangeText={v=>{setAddress(v);edit();}}/></>}
              <Text style={s.label}>If an item is unavailable</Text>
              <View style={s.wrap}>{[['omit','Omit item'],['propose','Ask before replacing']].map(([value,label])=>
                <Pressable key={value} accessibilityRole="button" accessibilityState={{selected:substitution===value}}
                  style={[s.pill,substitution===value&&s.pillSelected]} onPress={()=>{setSubstitution(value);edit();}}>
                  <Text style={substitution===value?s.white:s.bold}>{label}</Text></Pressable>)}</View>
              {substitution==='propose'&&<TextInput accessibilityLabel="Dietary restrictions" placeholder="Dietary or allergen restrictions" maxLength={240}
                style={s.input} value={dietary} onChangeText={v=>{setDietary(v);edit();}}/>}
            </View>
            {!token?signInPanel('Sign in to place your order'):<View style={s.panel}>
              {preview&&<>
                <Text style={s.sectionTitle}>Order total</Text>
                <View style={s.between}><Text style={s.muted}>Fulfillment</Text><Text style={s.bold}>{rupees(preview.quote.fee)}</Text></View>
                <View style={s.between}><Text style={s.bold}>{mode==='pickup'?'Pay on pickup':'Cash on delivery'}</Text><Text style={s.price}>{rupees(preview.quote.amount)}</Text></View>
              </>}
              <Action title={busy?'Working…':preview?'Place order':'Review total'} disabled={busy||!slot} onPress={()=>void run(checkout)}/>
            </View>}
          </>}
        </View>}

        {tab==='Orders'&&<View style={s.page}>
          <View style={s.between}><Text style={s.pageTitle}>{order?'Order details':'Your orders'}</Text>
            {token&&<Action title="Refresh" variant="outline" disabled={busy} onPress={()=>order?void open(order.id):void run(async()=>setOrders(await request('/orders')))}/>}</View>
          {!token?signInPanel('Sign in to see your orders'):order?<View style={s.panel}>
            <Text style={s.status}>{statusText[order.status] || order.status}</Text>
            <Text style={s.sectionTitle}>{order.mode==='pickup'?'Store pickup':'Home delivery'}</Text>
            <Text style={s.muted}>{dateLabel(order.date)} · {order.slot} IST</Text>
            <Text selectable style={s.muted}>Order {order.id}</Text>
            {order.pickupCode&&<View style={s.pickup}><Text style={s.bold}>Pickup code</Text><Text style={s.pickupCode}>{order.pickupCode}</Text></View>}
            {order.lines.map((line:any)=><View key={line.sku} style={s.between}><Text style={[s.bold,s.flex]}>{line.name} × {line.qty}</Text><Text style={s.bold}>{rupees(line.qty*line.price)}</Text></View>)}
            <View style={s.between}><Text style={s.bold}>Order total</Text><Text style={s.price}>{rupees(order.total)}</Text></View>
            {order.status==='picking'&&order.proposal?.status==='pending'&&order.proposal.expires>Date.now()&&<>
              <Text style={s.bold}>Replacement · {order.proposal.line.name} × {order.proposal.line.qty}</Text><Text>New total {rupees(order.proposal.newTotal)}</Text>
              <View style={s.wrap}>{[true,false].map(accept=><Action key={String(accept)} title={accept?'Accept replacement':'Decline'} disabled={busy}
                variant={accept?'solid':'outline'} onPress={()=>void run(async()=>{
                  setOrder(await request('/action',{action:'answerSubstitution',orderId:order.id,proposal:order.proposal.id,accept}));
                })}/>)}</View>
            </>}
            {order.timeline?.map((event:any,i:number)=><View key={i} style={s.between}><Text style={s.bold}>{statusText[event.status] || event.status}</Text><Text style={s.muted}>{new Date(event.at).toLocaleString('en-IN')}</Text></View>)}
            {order.invoice&&<View style={s.wrap}><Action title="View invoice" variant="outline" onPress={()=>void saveInvoice(false)}/>
              <Action title={Platform.OS==='web'?'Download invoice':'Save or share invoice'} variant="outline" onPress={()=>void saveInvoice(true)}/></View>}
            {!!invoice&&<Text style={s.invoice} selectable>{invoice}</Text>}
            {order.status==='placed'&&<Action title="Cancel order" variant="outline" disabled={busy} onPress={()=>void run(async()=>{
              setOrder(await request('/action',{action:'cancelOrder',orderId:order.id}));setOrders(await request('/orders'));
            })}/>}
            <Action title="‹  Back to orders" variant="link" onPress={()=>{setOrder(null);setInvoice('');}}/>
          </View>:orders.length?[...orders].reverse().map(o=><Pressable key={o.id} accessibilityRole="button" onPress={()=>void open(o.id)} style={s.panel}>
            <View style={s.between}><Text style={s.sectionTitle}>{o.mode==='pickup'?'Store pickup':'Home delivery'}</Text><Text style={s.price}>{rupees(o.total)}  ›</Text></View>
            <Text style={s.muted}>{dateLabel(o.date)} · {statusText[o.status] || o.status}</Text>
          </Pressable>):<View style={s.panel}><Text style={s.bold}>No orders yet</Text><Action title="Shop groceries" onPress={()=>navigate('Shop')}/></View>}
        </View>}

        {tab==='Account'&&<View style={s.page}><Text style={s.pageTitle}>Account</Text>
          {token?<View style={s.panel}><Text style={s.sectionTitle}>{account}</Text>
            <Action title="Sign out" variant="outline" onPress={()=>{
              setToken('');setAccount('');setCart({});setOrders([]);setContact('');setAddress('');setZone('');setDietary('');setSubstitution('omit');edit();navigate('Shop');
            }}/></View>:signInPanel('Customer sign in')}
        </View>}
      </View>
    </ScrollView>

    <View style={s.bottom}><View style={s.inner}>
      {tab==='Shop'&&count>0&&<Pressable accessibilityRole="button" accessibilityLabel="View cart" style={s.cartBar} onPress={()=>navigate('Cart')}>
        <View><Text style={s.white}>{count} {count===1?'item':'items'}</Text><Text style={s.cartAmount}>{rupees(subtotal)}</Text></View>
        <Text style={s.cartAmount}>View cart  →</Text>
      </Pressable>}
      <View style={s.nav}>{tabs.map(([name,icon])=><Pressable key={name} accessibilityRole="tab" accessibilityState={{selected:tab===name}} style={s.navItem} onPress={()=>navigate(name)}>
        <Text style={[s.navIcon,tab===name&&s.navActive]}>{icon}{name==='Cart'&&count>0?<Text style={s.navCount}> {count}</Text>:null}</Text>
        <Text style={[s.navLabel,tab===name&&s.navActive]}>{name}</Text>
      </Pressable>)}</View>
    </View></View>
  </View></SafeAreaView>;
}
