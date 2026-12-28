import { groups,dishes,sauces } from './datos.mjs';
const $ = q=>document.querySelector(q);
const esc = s=>String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const money = n=>n==null?'Por confirmar':'$'+n.toLocaleString('es-MX');
const norm = s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const dialog=$('#sheet'), content=$('#content'), nav=$('#categories');
const expiry=2*60*60*1000, key='western:lista:2027';
const base='https://wa.me/529935145606';
let basket=[],details={},timer,active='todo',pin='';
const product=line=>dishes.find(d=>d.key===line.key);
const unit=line=>product(line).options?.find(o=>o[0]===line.option)?.[1]??product(line).price;
const total=()=>basket.reduce((sum,l)=>sum+(unit(l)||0)*l.qty,0);
const partial=()=>basket.some(l=>unit(l)==null);
const label=line=>{
  const d=product(line);
  return [d.wing||d.group==='cortes'?d.name:d.category+' · '+d.name,line.option,line.sauces.join(' + ')].filter(Boolean).join(' · ');
};
function save(){
  try{sessionStorage.setItem(key,JSON.stringify({at:Date.now(),basket,details}));}catch{/* Storage may be disabled. */}
}
try{
  const draft=JSON.parse(sessionStorage.getItem(key));
  if(draft && Date.now()-draft.at<expiry){
    basket=draft.basket.filter(l=>product(l)&&Number.isInteger(l.qty)&&l.qty>0&&l.qty<=99&&Array.isArray(l.sauces)&&
      (!product(l).options||product(l).options.some(o=>o[0]===l.option)));
    details=draft.details||{};
  }else sessionStorage.removeItem(key);
}catch{basket=[];}
const way=()=>document.querySelector('[name=channel]:checked').value;
const pickup=()=>way()==='pickup';
if(details.channel==='pickup') $('[value=pickup]').checked=true;
const initialDistrict=$('#districtStart');
function syncDistrict(){
  initialDistrict.value=details.district||'';
  $('#where').hidden=pickup();
  $('#where summary').textContent=initialDistrict.value.trim()?'✓ Colonia':'+ Colonia';
}
initialDistrict.oninput=()=>{
  details.district=initialDistrict.value;pin='';save();
  $('#where summary').textContent=initialDistrict.value.trim()?'✓ Colonia':'+ Colonia';
};
syncDistrict();
document.querySelectorAll('[name=channel]').forEach(el=>el.onchange=()=>{details.channel=way();pin='';syncDistrict();save();});
function list(){
  const term=norm($('#search').value.trim());
  content.innerHTML=groups.filter(([key])=>active==='todo'||active===key).map(([id,name,desc])=>{
    const rows=dishes.filter(d=>d.group===id&&norm([d.name,d.category,d.description,desc,d.options,d.wing?sauces:''].join(' ')).includes(term));
    if(!rows.length)return '';
    return `<section class="block"><div class="section-title"><h2>${name}</h2><span aria-hidden="true">✦</span></div>
      ${desc?'<p class="hint">'+desc+'</p>':''}<div class="grid">`+rows.map(d=>{
      const options=d.wing?d.options.map(([n,p])=>'<span>'+n+' <strong>'+money(p)+'</strong></span>').join(''):d.description;
      return `<button class="row ${d.wing?'wing':''}" data-key="${esc(d.key)}" aria-label="Elegir ${esc(d.category+' '+d.name+(d.price?' '+money(d.price):''))}"><span class="copy"><b>${d.wing?'Elegir porción y salsas':d.name}</b>
        ${options?'<small>'+options+'</small>':''}</span>${d.price?'<span class="price">'+money(d.price)+'</span>':''}<span class="plus" aria-hidden="true">+</span></button>`;
    }).join('')+'</div></section>';
  }).join('')||'<p class="block">No encontramos ese antojo. <button id="clear">Ver toda la carta</button></p>';
  for(const el of nav.children)el.setAttribute('aria-pressed',String(el.dataset.id===active));
  if($('#clear'))$('#clear').onclick=()=>select('todo');
  if(nav.getBoundingClientRect().top<=1&&document.activeElement!==$('#search'))window.scrollTo(0,scrollY+$('.ways').getBoundingClientRect().top);
}
function select(id){
  active=id;$('#search').value='';list();
  const btn=nav.querySelector('[aria-pressed=true]');
  nav.scrollLeft+=btn.getBoundingClientRect().left-nav.getBoundingClientRect().left-10;
}
nav.innerHTML=[['todo','Todo'],...groups].map(([id,n])=>'<button data-id="'+id+'">'+n+'</button>').join('');
nav.onclick=e=>{if(e.target.dataset.id)select(e.target.dataset.id);};
const arrows=()=>{
  $('#less').hidden=nav.scrollLeft<2;
  $('#more').hidden=nav.scrollWidth-nav.clientWidth-nav.scrollLeft<2;
};
nav.onscroll=arrows;
window.addEventListener('resize',arrows);
document.fonts?.ready.then(arrows);
$('#more').onclick=()=>{nav.scrollLeft+=nav.clientWidth*.75;};
$('#less').onclick=()=>{nav.scrollLeft-=nav.clientWidth*.75;};
$('#search').oninput=()=>{active='todo';nav.scrollLeft=0;list();};
content.onclick=e=>{const b=e.target.closest('[data-key]');if(b)choose(dishes.find(d=>d.key===b.dataset.key));};
function paint(){
  $('.dock').hidden=!basket.length;
  $('#cart').innerHTML='<span>Ver pedido ('+basket.reduce((n,l)=>n+l.qty,0)+')</span><span>'+(partial()?'Revisar':money(total()))+' →</span>';
  $('#status').textContent='';save();
}
function sheet(title,sub,body){
  dialog.innerHTML=`<div class="top"><div><p class="kicker">${esc(sub)}</p><h3 id="title" tabindex="-1">${esc(title)}</h3></div><button aria-label="Cerrar" id="close">×</button></div>`+body;
  $('#close').onclick=()=>dialog.close();
  if(!dialog.open)dialog.showModal();
  dialog.scrollTop=0;$('#title').focus({preventScroll:true});
}
function picks(name,caption,rows,chosen=[],multiple=false){
  return '<fieldset class="pick"><legend>'+caption+'</legend>'+rows.map(([n,p])=>`<label><input type="${multiple?'checkbox':'radio'}" name="${name}" value="${esc(n)}" ${chosen.includes(n)?'checked':''} ${multiple?'':'required'}>${esc(n)}${p?' · '+money(p):''}</label>`).join('')+'</fieldset>';
}
function choose(d,index=-1){
  const prior=basket[index];let qty=prior?.qty||1;
  sheet(d.name,d.category+(d.price?' / '+money(d.price):''),'<form id="pick">'+
    (d.options?picks('portion',d.wing?'Porción':'Proteína',d.options,[prior?.option]):'')+
    (d.wing?picks('sauce','Salsas · elige una o varias',sauces.map(n=>[n]),prior?.sauces,true):'')+
    (d.group==='cortes'?picks('term','Término',[['Rojo'],['Medio'],['Tres cuartos'],['Bien cocido'],['Por confirmar']],[prior?.option]):'')+
    '<label>Notas del platillo (opcional)<textarea name="note" rows="2" maxlength="180" placeholder="Ej. salsa aparte">'+esc(prior?.note)+'</textarea></label>'+
    '<div class="qty"><b>Cantidad</b><button type="button" id="minus" aria-label="Quitar uno">−</button><output>'+qty+'</output><button type="button" id="plus" aria-label="Sumar uno">+</button></div>'+
    '<p role="alert"></p><button class="cta">'+(prior?'Guardar cambios':'Agregar al pedido')+'</button></form>');
  const form=$('#pick');
  $('#minus').onclick=()=>{$('output').value=qty=Math.max(1,qty-1);};
  $('#plus').onclick=()=>{$('output').value=qty=Math.min(99,qty+1);};
  form.onsubmit=e=>{
    e.preventDefault();const data=new FormData(form);
    const line={key:d.key,option:data.get('portion')||data.get('term')||'',sauces:data.getAll('sauce'),qty,note:data.get('note').trim()};
    if(d.wing&&!line.sauces.length){$('[role=alert]').textContent='Elige al menos una salsa.';$('[name=sauce]').focus();return;}
    if(prior){basket[index]=line;paint();review();return;}
    basket.push(line);paint();dialog.close();clearTimeout(timer);
    $('#status').innerHTML='Agregaste '+qty+' × '+esc(d.name)+' <button>Deshacer</button>';
    $('#status button').onclick=()=>{basket=basket.filter(l=>l!==line);paint();};
    timer=setTimeout(()=>{$('#status').textContent='';},4500);
  };
}
function wirePin(form){
  const button=form.querySelector('#pin'),status=form.querySelector('#pinStatus');
  if(!button)return;
  function refresh(){
    button.textContent=pin?'Quitar ubicación':'Adjuntar mi ubicación actual';
    status.textContent=pin?'Se incluirá un enlace de Maps en el mensaje.':'Opcional. Úsala solo si estás en el lugar de entrega.';
  }
  refresh();
  button.onclick=()=>{
    if(pin){pin='';refresh();return;}
    if(!navigator.geolocation){status.textContent='Puedes continuar con tu dirección escrita.';return;}
    const address=[form.elements.street.value,form.elements.district.value].join('|');
    button.disabled=true;status.textContent='Buscando tu ubicación…';
    navigator.geolocation.getCurrentPosition(({coords})=>{
      if(!button.isConnected||!dialog.open)return;
      button.disabled=false;
      if([form.elements.street.value,form.elements.district.value].join('|')===address)
        pin='https://www.google.com/maps/search/?api=1&query='+coords.latitude.toFixed(6)+','+coords.longitude.toFixed(6);
      refresh();
    },()=>{button.disabled=false;status.textContent='No se pudo obtener tu ubicación. Continúa con la dirección escrita.';},{timeout:8000,enableHighAccuracy:true});
  };
  for(const name of ['district','street'])form.elements[name].oninput=()=>{pin='';refresh();};
}
function review(){
  if(!basket.length){dialog.close();return;}
  const html=basket.map((l,i)=>`<div class="line"><div><b>${l.qty} × ${esc(label(l))}</b>${l.note?'<span class="muted">'+esc(l.note)+'</span>':''}
    ${unit(l)&&l.qty>1?'<span class="muted">'+money(unit(l))+' c/u</span>':''}</div><strong>${money(unit(l)&&unit(l)*l.qty)}</strong></div>
    <div class="tools"><button type="button" data-edit="${i}">Editar</button><button type="button" data-delete="${i}">Quitar</button></div>`).join('');
  sheet('Tu pedido',pickup()?'Para recoger':'A domicilio','<form id="review">'+html+
    (total()?'<div class="sum"><span>'+(partial()?'Subtotal con precio':'Subtotal de carta')+'</span><span>'+money(total())+'</span></div>':'')+
    '<p class="hint">El restaurante confirma el total y los extras por WhatsApp. <a href="../#horario">Consulta el horario de cocina y reparto.</a></p><button type="button" class="secondary" id="back">+ Agregar algo más</button>'+
    '<button type="button" class="secondary" id="mode">Cambiar a '+(pickup()?'domicilio':'recoger')+'</button>'+
    '<label>Tu nombre (opcional)<input name="name" autocomplete="given-name" maxlength="60"></label>'+
    (!pickup()?'<label>Colonia<input name="district" autocomplete="address-level3" maxlength="90" required pattern=".*\\S.*"></label><label>Calle y número<input name="street" maxlength="180" autocomplete="address-line1" required pattern=".*\\S.*"></label><label>Referencias (opcional)<input name="refs" maxlength="150"></label><button type="button" id="pin" class="secondary">Adjuntar mi ubicación actual</button><p id="pinStatus" role="status"></p>':'<p>Recoge en Faisanes 101, El Encanto, Cárdenas.</p>')+
    '<label>Notas generales (opcional)<textarea name="notes" rows="2" maxlength="250"></textarea></label><p class="hint">Guardamos un borrador temporal en esta pestaña. Tú decides cuándo enviar el mensaje.</p>'+
    '<button class="cta">Revisar mensaje →</button><button type="button" class="secondary" id="empty">Borrar pedido y datos</button></form>');
  const form=$('#review');
  for(const el of form.querySelectorAll('[name]'))el.value=details[el.name]||'';
  wirePin(form);
  function capture(){Object.assign(details,Object.fromEntries(new FormData(form)));syncDistrict();save();}
  form.oninput=capture;form.onsubmit=e=>{e.preventDefault();capture();preview();};
  $('#back').onclick=()=>dialog.close();
  $('#mode').onclick=()=>{capture();$(pickup()?'[value=delivery]':'[value=pickup]').click();review();};
  $('#empty').onclick=()=>{if(confirm('¿Borrar todo el pedido y tus datos de esta pestaña?')){basket=[];details={};pin='';syncDistrict();paint();dialog.close();}};
  form.onclick=e=>{
    const {edit,delete:del}=e.target.dataset;capture();
    if(edit!==undefined)choose(product(basket[edit]),Number(edit));
    if(del!==undefined){basket.splice(Number(del),1);if(!basket.length){pin='';details={channel:way()};syncDistrict();}paint();review();}
  };
}
function preview(){
  const msg=['¡Hola, Western! Quiero pedir '+(pickup()?'para recoger':'a domicilio')+'.',details.name&&'Nombre: '+details.name,
    ...basket.map(l=>l.qty+' × '+label(l)+(unit(l)?' — '+money(unit(l)*l.qty):'')+(l.note?'\n   Nota: '+l.note:'')),
    total()&&(partial()?'Subtotal con precio: ':'Subtotal de carta: ')+money(total()),
    !pickup()&&'Dirección: '+details.street+', '+details.district,!pickup()&&details.refs&&'Referencias: '+details.refs,!pickup()&&pin&&'Ubicación: '+pin,
    details.notes&&'Notas: '+details.notes,'¿Me confirman disponibilidad y total con extras'+(pickup()?'':' y envío')+'?'].filter(Boolean).join('\n');
  const href=base+'?text='+encodeURIComponent(msg),long=href.length>1950;
  sheet('Mensaje para Western','Último paso','<div class="inner"><p>'+(long?'Tu pedido es largo. Copia el texto por si WhatsApp recorta el mensaje.':'Abre WhatsApp y pulsa Enviar. El restaurante te responderá para confirmar.')+
    '</p><label>Tu mensaje<textarea id="message" readonly></textarea></label><button class="secondary" id="copy">Copiar mensaje</button><p role="status" id="copied"></p>'+
    '<a class="cta" target="_blank" rel="noreferrer" id="wa">Abrir WhatsApp ↗</a><button id="change" class="secondary">Volver a editar</button></div>');
  $('#message').value=msg;$('#wa').href=href;$('#change').onclick=review;
  $('#copy').onclick=async()=>{try{await navigator.clipboard.writeText(msg);$('#copied').textContent='Mensaje copiado.';}catch{$('#message').select();$('#copied').textContent='Mantén pulsado el mensaje para copiarlo.';}};
}
$('#cart').onclick=review;
window.addEventListener('pageshow',event=>{
  if(!event.persisted)return;
  try{
    const data=JSON.parse(sessionStorage.getItem(key));
    if(!data||Date.now()-data.at>=expiry){dialog.close();basket=[];details={};pin='';syncDistrict();paint();}
  }catch{/* Use the current page if the browser disables storage. */}
});
const category=location.hash.slice(1);
select(groups.some(g=>g[0]===category)?category:'todo');paint();
