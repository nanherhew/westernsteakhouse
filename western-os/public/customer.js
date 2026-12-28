import { $,badge,button,esc,field,formMarkup,labelState,link,money,mxDay,panel,parsed,submit,table } from './admin/ui.js';

const main=$('#content');
const route=location.pathname;
$('nav').querySelectorAll('a').forEach(anchor=>{if(anchor.pathname===route)anchor.setAttribute('aria-current','page');});
const title=(name,description)=>{
  document.title=name+' · Western Steakhouse';
  return '<header class="customer-title"><h1>'+esc(name)+'</h1><p>'+esc(description)+'</p></header>';
};
async function api(path,data) {
  const response=await fetch('/api/public'+path,data===undefined?undefined:{
    method:'POST',
    headers:{'Content-Type':'application/json','X-Western-Origin':location.origin},
    body:JSON.stringify(data)
  });
  const result=await response.json();
  if(!response.ok)throw new Error(result.error+(result.issues?.length?' Revisa '+result.issues.map(issue=>issue.field).join(', ')+'.':''));
  return result;
}
const required=(name,label,type='text')=>field(name,label,'',{type,required:true});
const honey='<div class="honey" aria-hidden="true"><label>Deja este campo en blanco<input name="website" tabindex="-1" autocomplete="off"></label></div>';
const legal='<p class="full form-help">Los datos se utilizan para tramitar tu solicitud. <a href="/#informacion-legal">Consulta el aviso de privacidad.</a></p>';
const linkBack=link('Volver al menú','/menu','arrow-right');
function notice(message,extra='') {
  return panel('Solicitud recibida','<p class="customer-status" role="status">'+esc(message)+'</p>'+extra);
}
function customerForm(name,description,fields,action,submitTo,done) {
  main.innerHTML=title(name,description)+'<section class="panel customer-form">'+formMarkup(fields+honey+legal,action)+'</section>';
  submit(main.querySelector('form'),submitTo,result=>{
    main.innerHTML=title(name,description)+done(result);
    main.querySelector('a')?.focus();
  });
}
function reserve() {
  customerForm('Solicita una reservación','El equipo confirmará tu mesa después de revisar la disponibilidad. Consulta el horario del restaurante antes de elegir la fecha y hora.',
    required('name','Nombre')+required('phone','Teléfono','tel')+field('booked_on','Fecha',mxDay(),{type:'date',required:true})+required('booked_time','Hora','time')+
    field('guests','Número de personas','',{type:'number',min:1,max:100,step:1,required:true})+field('notes','Comentarios','',{type:'textarea',full:true}),
    'Enviar solicitud',form=>api('/reservations',parsed(form,{number:['guests']})),result=>
      notice('Recibimos la solicitud #'+result.id+'. Está pendiente de confirmación.',linkBack));
}
function contact() {
  customerForm('Contacto','Envíanos tu consulta y deja un medio para responderte.',
    required('name','Nombre')+required('contact','Teléfono o correo')+field('subject','Asunto','',{required:true,full:true})+
    field('message','Consulta','',{type:'textarea',full:true,required:true}),
    'Enviar consulta',form=>api('/contact',parsed(form)),result=>notice('Recibimos la consulta #'+result.id+'.',linkBack));
}
async function tracking(){
  const key=location.hash.slice(1);
  if(!/^[\w-]{43}$/.test(key)){
    main.innerHTML=title('Estado del pedido','Abre el enlace privado que recibiste al enviar tu pedido.')+linkBack;return;
  }
  main.innerHTML=title('Estado del pedido','Consulta las actualizaciones de tu pedido.')+'<div id="tracking"></div>';
  const host=$('#tracking');
  const time=new Intl.DateTimeFormat('es-MX',{timeZone:'America/Mexico_City',hour:'2-digit',minute:'2-digit'});
  const update=async()=>{
    const result=await api('/order-status',{key});
    host.innerHTML=panel('Pedido #'+result.id,'<p>Estado actual '+stateBadge(result.state)+'</p><p>Total '+money(result.total_cents)+'</p>'+
      '<ul>'+result.items.map(item=>'<li>'+item.quantity+' × '+esc(item.name)+'</li>').join('')+'</ul>'+
      '<ol>'+result.history.map(row=>'<li>'+esc(labelState(row.state))+' · '+time.format(new Date(row.created_at.replace(' ','T')+'Z'))+'</li>').join('')+'</ol>'+button('Actualizar','data-refresh','','clock')+link('Preguntar por WhatsApp','https://wa.me/529935145606?text='+encodeURIComponent('Hola, ¿me ayudan con mi pedido #'+result.id+'?'),'arrow-right'));
    host.querySelector('button').onclick=()=>update().catch(error=>{host.textContent=error.message;});
  };
  await update();
  let busy=false;
  const refresh=async()=>{
    if(document.hidden||busy)return;
    busy=true;
    try{await update();}catch{host.textContent='Reconectando con el restaurante…';}
    finally{busy=false;}
  };
  document.addEventListener('visibilitychange',refresh);
  setInterval(refresh,15000);
}
async function rewards(){
  const key=location.hash.slice(1);
  main.innerHTML=title('Western Rewards','Consulta tu saldo y las recompensas disponibles.');
  if(!/^[\w-]{43}$/.test(key)){main.innerHTML+=panel('Tarjeta digital','<p>Abre el enlace individual que te entregó el restaurante.</p>');return;}
  const result=await api('/rewards',{key});
  const movement={earned:'Acumulación',adjusted:'Ajuste',redeemed:'Canje'};
  main.innerHTML+=panel(result.name,'<p class="customer-status"><strong>'+result.points+'</strong> puntos disponibles</p>')+
    panel('Recompensas',table(['Recompensa','Puntos'],result.rewards.map(row=>[esc(row.name)+'<br>'+esc(row.description),row.points]),'Todavía no hay recompensas'))+
    panel('Historial',table(['Fecha','Movimiento','Puntos'],result.history.map(row=>[esc(row.created_at.slice(0,10)),esc(movement[row.type]||row.type),row.points]),'Todavía no hay movimientos'));
}
const stateBadge=status=>badge(labelState(status),['ready','delivered','closed'].includes(status)?'good':'warning');
Promise.resolve().then(()=>route==='/reservar'?reserve():route==='/contacto'?contact():route==='/seguimiento'?tracking():route==='/recompensas'?rewards():location.replace('/menu'))
  .catch(error=>{main.innerHTML=title('Servicio temporalmente no disponible',error.message)+link('Volver al inicio','/','arrow-right');});
