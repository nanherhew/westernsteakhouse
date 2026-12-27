import { $,badge,button,empty,esc,field,head,icon,link,metric,money,notify,panel,showDialog,table } from './ui.js';

const views={
  inicio:{ label:'Centro de control',mobile:'Inicio',icon:'layout-dashboard',permissions:['dashboard.read'],group:'General',load:async()=>({render:dashboard}) },
  pos:{ label:'Punto de venta',mobile:'Ventas',icon:'shopping-cart',permissions:['orders.manage'],group:'Operación',load:()=>import('./operations.js') },
  cocina:{ label:'Cocina',mobile:'Cocina',icon:'cooking-pot',permissions:['kitchen.manage'],group:'Operación',load:()=>import('./operations.js') },
  reservas:{ label:'Reservaciones',mobile:'Reservas',icon:'calendar-days',permissions:['events.manage'],group:'Operación',load:()=>import('./operations.js') },
  menu:{ label:'Catálogo del POS',icon:'utensils',permissions:['menu.manage'],group:'Operación',load:()=>import('./operations.js') },
  costos:{ label:'Costos y recetas',mobile:'Costos',icon:'calculator',permissions:['costs.read'],group:'Administración',load:()=>import('./costs.js') },
  compras:{ label:'Compras',icon:'package',permissions:['supply.manage'],group:'Administración',load:()=>import('./operations.js') },
  inventario:{ label:'Inventario',icon:'box',permissions:['inventory.read'],group:'Administración',load:()=>import('./operations.js') },
  finanzas:{ label:'Finanzas',icon:'wallet',permissions:['finance.manage'],group:'Administración',load:()=>import('./operations.js') },
  consultas:{ label:'Consultas',icon:'inbox',permissions:['contact.manage'],group:'Administración',load:()=>import('./operations.js') },
  clientes:{ label:'Clientes y lealtad',icon:'users',permissions:['customers.manage','loyalty.manage'],group:'Administración',load:()=>import('./customers.js') },
  ajustes:{ label:'Configuración',icon:'settings',permissions:['settings.manage','users.manage','audit.read'],group:'Sistema',load:()=>import('./operations.js') }
};
const state={ user:null,view:null,controller:null,seq:0,cleanup:null,alerts:[],theme:'dark',range:'week',custom:{},branch:'Cárdenas' };
const main=$('#main');
const permitted=(...keys)=>keys.some(key=>state.user?.permissions.includes(key));
async function api(path,{method='GET',data,signal}={}) {
  let response;
  try {
    response=await fetch('/api'+path,{
      method,signal,
      headers:method==='GET'?{}:{
        'Content-Type':'application/json','X-CSRF-Token':state.user?.csrf || '','X-Western-Origin':location.origin
      },
      body:data===undefined?undefined:JSON.stringify(data)
    });
  } catch(error) {
    if (error.name!=='AbortError') $('#connection').hidden=false;
    throw error;
  }
  $('#connection').hidden=true;
  if (response.status===401) { location.replace('/login'); throw new Error('Vuelve a iniciar sesión.'); }
  if (response.status===204) return null;
  const value=await response.json();
  if (!response.ok) {
    const details=value.issues?.map(issue=>issue.field==='delivery_map_url'?'Pega un enlace de Google Maps válido':issue.field).filter(Boolean).slice(0,3).join(', ');
    throw new Error((value.error || 'No se completó la solicitud.')+(details?' ('+details+')':''));
  }
  return value;
}
function setNav(open) {
  $('#sidebar').classList.toggle('open',open);
  $('#nav-scrim').hidden=!open;
  const mobile=matchMedia('(max-width:790px)').matches;
  $('#menu-trigger').setAttribute('aria-expanded',String(mobile?open:!document.body.classList.contains('sidebar-compact')));
  $('#menu-trigger').setAttribute('aria-label',mobile?(open?'Cerrar menú':'Abrir menú'):(document.body.classList.contains('sidebar-compact')?'Expandir menú':'Colapsar menú'));
  if (open) $('#nav-main a')?.focus();
}
function drawNav(view) {
  const items=Object.entries(views).filter(([,value])=>permitted(...value.permissions));
  const navLink=([key,value],mobile=false)=>'<a class="nav-link" href="#'+key+'" title="'+esc(value.label)+'"'+(key===view?' aria-current="page"':'')+'>'+icon(value.icon)+'<span>'+esc(mobile?(value.mobile||value.label):value.label)+'</span></a>';
  $('#nav-main').innerHTML=[...new Set(items.map(([,value])=>value.group))].map(group=>'<div class="nav-group"><p class="nav-heading">'+group+'</p>'+items.filter(([,value])=>value.group===group).map(item=>navLink(item)).join('')+'</div>').join('');
  $('#nav-mobile').innerHTML=items.filter(([,value])=>value.mobile).slice(0,4).map(item=>navLink(item,true)).join('')+
    '<button type="button" class="nav-link" id="more">'+icon('menu')+'Más</button>';
  $('#more').onclick=()=>setNav(true);
}
async function loadView({ focus=true }={}) {
  const raw=location.hash.slice(1).split('?')[0];
  const view=raw || (location.pathname==='/kitchen'?'cocina':'inicio');
  if (!Object.hasOwn(views,view) || !permitted(...views[view].permissions)) {
    if (raw!=='inicio') { location.hash='inicio'; return; }
    main.innerHTML=empty('Acceso limitado','Tu cuenta todavía no tiene acceso a los módulos disponibles.');
    return;
  }
  state.seq+=1;
  const stamp=state.seq;
  state.controller?.abort();
  state.cleanup?.();
  state.cleanup=null;
  state.controller=new AbortController();
  state.view=view;
  drawNav(view);
  setNav(false);
  $('#breadcrumb').textContent=views[view].label;
  if (focus) main.focus({preventScroll:true});
  main.innerHTML='<div class="skeleton" role="status">Cargando '+esc(views[view].label.toLowerCase())+'…</div>';
  try {
    const out=await views[view].load();
    if (stamp!==state.seq) return;
    const signal=state.controller.signal;
    const cleanup=await out.render({
      key:view,host:main,can:permitted,api:(path,options={})=>api(path,{...options,signal:options.signal ?? (options.method ? undefined : signal)}),
      reload:()=>loadView({focus:false}),query:new URLSearchParams(location.hash.split('?')[1]),active:()=>stamp===state.seq
    });
    if (stamp===state.seq) state.cleanup=cleanup;
    else cleanup?.();
  } catch(error) {
    if (error.name==='AbortError' || stamp!==state.seq) return;
    main.innerHTML='<div class="error-block" role="alert"><p>'+esc(error.message)+'</p>'+button('Reintentar','id="retry"')+'</div>';
    $('#retry').onclick=()=>loadView({focus:false});
  }
}
function dateShift(date,offset) {
  const value=new Date(date+'T00:00:00Z');
  value.setUTCDate(value.getUTCDate()+offset);
  return value.toISOString().slice(0,10);
}
const todayLocal=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Mexico_City'}).format(new Date());
function dateFilter() {
  const date=todayLocal();
  if (state.range==='custom') return state.custom;
  if (state.range==='today') return {from:date,to:date};
  if (state.range==='yesterday') return {from:dateShift(date,-1),to:dateShift(date,-1)};
  if (state.range==='month') return {from:date.slice(0,8)+'01',to:date};
  if (state.range==='prev') {
    const last=dateShift(date.slice(0,8)+'01',-1);
    return {from:last.slice(0,8)+'01',to:last};
  }
  const weekday=(new Date(date+'T00:00:00Z').getUTCDay()+6)%7;
  return {from:dateShift(date,-weekday),to:date};
}
const periodList=[['today','Hoy'],['yesterday','Ayer'],['week','Semana actual'],['month','Mes actual'],['prev','Mes anterior'],['custom','Personalizado']];
const pendingTitles={pending:'Pedidos pendientes',accepted:'Comandas aceptadas',preparing:'En preparación',ready:'Pedidos listos',reservations:'Reservaciones pendientes',inventory:'Insumos por debajo del mínimo'};
function alertRows(items) {
  if (!items.length) return empty('Todo al día','No hay alertas de inventario o margen para tu cuenta.','bell');
  return '<div class="alert-list">'+items.map(item=>'<a href="#'+esc(item.module)+'" class="queue-row"><div><span class="status-dot"></span>'+esc(item.title)+'<p class="secondary">'+esc(item.description)+'</p></div>'+icon('arrow-right')+'</a>').join('')+'</div>';
}
async function dashboard({ host,api:request,active,reload }) {
  const dates=dateFilter();
  const params=new URLSearchParams(dates);
  const data=await request('/dashboard?'+params);
  if (!active()) return;
  state.alerts=data.alerts;
  state.branch=data.branch||state.branch;
  $('.branch span:last-child').textContent='Sucursal '+state.branch;
  const financial=data.financial;
  const cards=financial
    ? [metric('Ventas de hoy',money(financial.today),'Pagos comerciales registrados','wallet'),metric('Ventas de la semana',money(financial.week),'Semana actual','trending-up'),
      metric('Ventas del mes',money(financial.month),'Mes actual','chart-column'),metric(financial.flow===undefined?'Pedidos pendientes':'Flujo del periodo',
        financial.flow===undefined?data.counts.pending ?? '—':money(financial.flow),financial.flow===undefined?'En revisión':'Ingresos menos egresos','clock')]
    : Object.entries(data.counts).slice(0,4).map(([key,value])=>metric(pendingTitles[key],value,'Periodo seleccionado','clipboard-list'));
  const periods='<form id="period" class="tools">'+field('period','Periodo',state.range,{list:periodList})+
    (state.range==='custom'?field('from','Desde',dates.from,{type:'date',required:true})+field('to','Hasta',dates.to,{type:'date',required:true})+'<button type="submit" class="btn">Aplicar</button>':'')+'</form>';
  const actions=[
    ['orders.manage','Nuevo pedido','#pos?new=1','shopping-cart'],['costs.write','Nuevo ingrediente','#costos?new=1','plus'],
    ['supply.manage','Registrar compra','#compras?new=1','package'],['finance.manage','Registrar gasto','#finanzas?new=1','wallet'],
    ['events.manage','Reservaciones','#reservas','calendar-days'],['inventory.read','Inventario','#inventario','box']
  ].filter(action=>permitted(action[0]));
  const hasSales=data.chart.some(row=>row.sales!==0 || row.income || row.expense);
  const queues=Object.entries(data.counts).map(([key,value])=>'<div class="queue-row"><span>'+esc(pendingTitles[key])+'</span>'+badge(value,value?'warning':'')+'</div>').join('');
  host.innerHTML=head('Centro de control','Operación de '+state.branch,periods,'WESTERN COMMAND CENTER')+
    (cards.length?'<div class="metric-grid">'+cards.join('')+'</div>':'')+
    '<div class="dashboard-grid"><div>'+
    (financial?panel('Ventas del periodo',hasSales?'<div class="chart"><canvas id="sales-chart" aria-label="Ventas del periodo" role="img"></canvas></div>':
      empty('Aún no hay ventas registradas','Los datos aparecerán conforme registres pagos e ingresos.','chart-line'),dates.from+' a '+dates.to):'')+
    panel('Alertas operativas',alertRows(data.alerts))+'</div><div>'+
    (actions.length?panel('Acciones rápidas','<div class="quick-grid">'+actions.map(action=>link(action[1],action[2],action[3],'quick')).join('')+'</div>'):'')+
    panel('Pendientes',queues?'<div class="queues">'+queues+'</div>':empty('Sin pendientes para mostrar'))+'</div></div>';
  const filter=$('#period');
  filter.elements.period.onchange=()=>{
    state.range=filter.elements.period.value;
    if (state.range==='custom') state.custom={ from:dates.from,to:dates.to };
    reload();
  };
  filter.onsubmit=event=>{
    event.preventDefault();
    state.custom={from:filter.elements.from.value,to:filter.elements.to.value};
    reload();
  };
  if (!hasSales || !globalThis.Chart) return;
  const css=getComputedStyle(document.documentElement);
  const chart=new Chart($('#sales-chart'),{type:'line',data:{ labels:data.chart.map(row=>row.day.slice(5)), datasets:[
    {label:'Ventas',data:data.chart.map(row=>row.sales/100),borderColor:css.getPropertyValue('--brand'),borderWidth:2,tension:.25}
  ]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false}},scales:{x:{ticks:{color:css.getPropertyValue('--muted'),maxTicksLimit:7},grid:{display:false}},y:{ticks:{color:css.getPropertyValue('--muted')},grid:{color:css.getPropertyValue('--line')}}}}});
  return ()=>chart.destroy();
}
function applyTheme() {
  document.documentElement.classList.toggle('light',state.theme==='light');
  $('#theme-toggle').innerHTML=icon(state.theme==='light'?'moon':'sun');
}
function searchDialog() {
  const body=showDialog('Buscar',field('search','Productos, recetas, ingredientes y proveedores')+'<div id="search-results"></div>');
  const input=body.querySelector('input');
  input.focus();
  let timer,controller;
  input.oninput=()=>{
    clearTimeout(timer);
    controller?.abort();
    const query=input.value.trim();
    if (query.length<2) { $('#search-results').replaceChildren(); return; }
    timer=setTimeout(async()=>{
      controller=new AbortController();
      try{
        const results=await api('/search?q='+encodeURIComponent(query),{signal:controller.signal});
        if (!$('#dialog').open || !$('#search-results')) return;
        $('#search-results').innerHTML=table(['Coincidencia','Módulo'],results.map(row=>[
          '<a href="#'+esc(row.module)+'" class="search-result">'+esc(row.title)+'</a>',esc(views[row.module].label)
        ]),'Sin coincidencias');
        $('#search-results').querySelectorAll('a').forEach(link=>link.onclick=()=>$('#dialog').close());
      }catch(error){ if(error.name!=='AbortError' && $('#search-results')) $('#search-results').textContent=error.message; }
    },250);
  };
}
async function start() {
  state.user=await api('/auth/me');
  try { state.theme=localStorage.getItem('western-theme')==='light'?'light':'dark'; } catch {}
  applyTheme();
  $('.search-icon').innerHTML=icon('search');
  $('#alert-open').innerHTML=icon('bell');
  $('#menu-trigger').innerHTML=icon('menu');
  $('#dialog-close').innerHTML=icon('x');
  $('#profile').textContent=(state.user.name || state.user.email).split(/[\s@]/).slice(0,2).map(part=>part[0]?.toUpperCase()).join('');
  $('#menu-trigger').onclick=()=>{
    if(matchMedia('(max-width:790px)').matches){setNav(!$('#sidebar').classList.contains('open'));return;}
    const compact=document.body.classList.toggle('sidebar-compact');
    $('#menu-trigger').setAttribute('aria-label',compact?'Expandir menú':'Colapsar menú');
    $('#menu-trigger').setAttribute('aria-expanded',String(!compact));
  };
  $('#nav-scrim').onclick=()=>{setNav(false);$('#menu-trigger').focus();};
  $('#dialog-close').onclick=()=>$('#dialog').close();
  $('#search-open').onclick=searchDialog;
  $('#alert-open').onclick=()=>showDialog('Alertas operativas',alertRows(state.alerts));
  $('#dialog-content').addEventListener('click',event=>{if(event.target.closest('a[href^="#"]')) $('#dialog').close();});
  $('#theme-toggle').onclick=()=>{
    state.theme=state.theme==='dark'?'light':'dark';
    try { localStorage.setItem('western-theme',state.theme); } catch {}
    applyTheme();
    if (state.view==='inicio') loadView({focus:false});
  };
  $('#profile').onclick=()=>showDialog('Perfil','<p>'+esc(state.user.name)+'</p><p>'+esc(state.user.email)+'</p>');
  $('#signout').onclick=async()=>{
    try{await api('/auth/logout',{method:'POST',data:{}});location.replace('/login');}catch(error){notify(error.message);}
  };
  window.addEventListener('keydown',event=>{
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase()==='k'){event.preventDefault();searchDialog();}
    if (event.key==='Escape' && $('#sidebar').classList.contains('open')) setNav(false);
  });
  window.addEventListener('offline',()=>{$('#connection').hidden=false;});
  window.addEventListener('online',()=>fetch('/healthz',{ cache:'no-store' }).then(result=>{$('#connection').hidden=result.ok;}).catch(()=>{}));
  window.addEventListener('hashchange',()=>loadView());
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/service-worker.js').catch(()=>{});
  await loadView({focus:false});
}
start().catch(error=>{main.textContent=error.message;});
