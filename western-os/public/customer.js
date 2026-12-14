import { $,badge,button,empty,esc,field,formMarkup,labelState,link,menuPhoto,money,mxDay,panel,parsed,saleOptions,submit,table } from './admin/ui.js';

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
const methodList=[['cash','Efectivo'],['card','Tarjeta'],['transfer','Transferencia']];
const linkBack=link('Volver al menú','/menu','arrow-right');
function notice(message,extra='') {
  return panel('Solicitud recibida','<p class="customer-status" role="status">'+esc(message)+'</p>'+extra);
}
async function renderMenu() {
  const {products,zones}=await api('/menu');
  const choicesByProduct=new Map(products.map(product=>[product.id,saleOptions(product)]));
  const byId=new Map([...choicesByProduct.values()].flat().map(choice=>[choice.key,choice]));
  const categories=Object.groupBy(products,product=>product.category);
  const items=Object.entries(categories).map(([category,rows])=>panel(category,'<div class="customer-items">'+rows.map(row=>{
    const choices=choicesByProduct.get(row.id);
    const variants=row.variants?.length && choices.length;
    const select=variants?field('variant_'+row.id,'Variante de '+row.name,choices[0].key,{
      list:choices.map(choice=>[choice.key,choice.variant_name+' · '+money(choice.price_cents)])
    }):'';
    return '<article class="customer-item"><div class="customer-dish"><div data-dish-photo>'+menuPhoto(choices[0]?.photo_path?choices[0]:row)+'</div>'+
      '<h3>'+esc(row.name)+'</h3>'+(row.description?'<p>'+esc(row.description)+'</p>':'')+select+
      '</div><div class="item-controls"><strong data-choice-price>'+money(choices[0]?.price_cents??row.price_cents)+'</strong>'+
      (choices.length?button('Agregar','data-add="'+row.id+'"','small primary'):badge('Agotado','warning'))+'</div></article>';
  }).join('')+'</div>')).join('');
  const photoCredits=products.some(row=>row.photo_path || row.variants?.some(variant=>variant.photo_path)) ?
    '<p class="menu-photo-credits"><a href="/menu-photos/creditos.txt">Créditos de las fotos</a></p>' : '';
  main.innerHTML=title('Menú y pedidos','Haz tu pedido para recoger o consulta las zonas de entrega.')+
    '<div class="customer-grid"><div>'+(items||panel('Menú digital',empty('El catálogo digital aún no está publicado','Puedes consultar la carta original del restaurante.','utensils')+link('Ver carta del restaurante','/#carta','book-open')))+
    photoCredits+'</div><aside><section class="panel"><h2>Tu pedido</h2><div id="cart"></div></section></aside></div>';
  const cart=new Map();
  const cartHost=$('#cart');
  let requestId=crypto.randomUUID();
  let lastPayload='';
  function drawCart() {
    if(!cart.size){cartHost.innerHTML=empty('Tu carrito está vacío','Agrega los platillos que se te antojen.','shopping-cart');return;}
    const quantities='<ul class="cart-list">'+[...cart].map(([id,quantity])=>'<li class="cart-line"><span>'+esc(byId.get(id).name)+'</span>'+
      '<input type="number" aria-label="Cantidad de '+esc(byId.get(id).name)+'" min="0" max="100" step="1" data-quantity="'+id+'" value="'+quantity+'"></li>').join('')+'</ul>';
    const delivery=zones.length?[['pickup','Para recoger'],['delivery','Servicio a domicilio']]:[['pickup','Para recoger']];
    const form=field('channel','Entrega','pickup',{list:delivery,full:true})+required('contact_name','Nombre')+required('phone','Teléfono','tel')+
      '<div class="full" data-delivery hidden>'+field('delivery_zone_id','Zona de entrega','',{list:[['','Seleccionar…'],...zones.map(zone=>[zone.id,zone.name+' · '+money(zone.fee_cents)])]})+
      field('address','Dirección y referencias')+'</div>'+
      field('method','Método de pago','cash',{list:methodList,full:true})+field('notes','Notas del pedido','',{type:'textarea',full:true})+honey+legal+
      '<div class="full customer-total"><span>Total estimado</span><span id="total"></span></div>';
    const previous=cartHost.querySelector('form');
    const saved=previous?parsed(previous):null;
    cartHost.innerHTML=quantities+formMarkup(form,'Enviar pedido');
    const element=cartHost.querySelector('form');
    if(saved)for(const [key,value] of Object.entries(saved))if(element.elements[key])element.elements[key].value=value;
    const update=()=>{
      const isDelivery=element.elements.channel.value==='delivery';
      element.querySelector('[data-delivery]').hidden=!isDelivery;
      element.elements.delivery_zone_id.required=isDelivery;
      element.elements.address.required=isDelivery;
      const fee=isDelivery?(zones.find(zone=>zone.id===Number(element.elements.delivery_zone_id.value))?.fee_cents || 0):0;
      $('#total').textContent=money([...cart].reduce((sum,[id,quantity])=>sum+byId.get(id).price_cents*quantity,fee));
    };
    const send=async form=>{
      const data=parsed(form,{number:['delivery_zone_id'],nullable:['delivery_zone_id']});
      if(data.channel!=='delivery'){data.delivery_zone_id=null;data.address='';}
      data.items=[...cart].map(([key,quantity])=>{
        const {product_id,variant_id}=byId.get(key);
        return {product_id,variant_id,quantity};
      });
      const current=JSON.stringify(data);
      if(lastPayload && current!==lastPayload)requestId=crypto.randomUUID();
      lastPayload=current;
      return api('/orders',{...data,request_id:requestId});
    };
    element.elements.channel.onchange=update;
    element.elements.delivery_zone_id.onchange=update;
    cartHost.querySelectorAll('[data-quantity]').forEach(control=>control.onchange=()=>{
      const quantity=Math.max(0,Math.min(100,Math.floor(Number(control.value))||0));
      const id=control.dataset.quantity;
      if(quantity)cart.set(id,quantity);else cart.delete(id);
      drawCart();
    });
    submit(element,send,result=>{
      main.innerHTML=title('Pedido #'+result.id,'El restaurante revisará disponibilidad y confirmará el estado.')+
        notice('Importe registrado '+money(result.total_cents)+'. Guarda el enlace para consultar el estado del pedido.',
          link('Consultar estado','/seguimiento#'+result.tracking,'arrow-right','primary')+' '+linkBack);
      main.querySelector('a').focus();
    });
    update();
  }
  main.querySelectorAll('[data-add]').forEach(control=>{
    const card=control.closest('article');
    const select=card.querySelector('select');
    if(select) select.onchange=()=>{
      const choice=byId.get(select.value);
      card.querySelector('[data-choice-price]').textContent=money(choice.price_cents);
      card.querySelector('[data-dish-photo]').innerHTML=menuPhoto(choice);
    };
    control.onclick=()=>{
      const id=select?.value??control.dataset.add;
      cart.set(id,Math.min(100,(cart.get(id)||0)+1));
      drawCart();
    };
  });
  drawCart();
}
function customerForm(name,description,fields,action,submitTo,done) {
  main.innerHTML=title(name,description)+'<section class="panel customer-form">'+formMarkup(fields+honey+legal,action)+'</section>';
  submit(main.querySelector('form'),submitTo,result=>{
    main.innerHTML=title(name,description)+done(result);
    main.querySelector('a')?.focus();
  });
}
function reserve() {
  customerForm('Solicita una reservación','El equipo confirmará tu mesa después de revisar la disponibilidad.',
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
  const update=async()=>{
    const result=await api('/order-status',{key});
    host.innerHTML=panel('Pedido #'+result.id,'<p>Estado actual '+stateBadge(result.state)+'</p><p>Total '+money(result.total_cents)+'</p>'+
      '<ol>'+result.history.map(row=>'<li>'+esc(labelState(row.state))+'</li>').join('')+'</ol>'+button('Actualizar','data-refresh','','clock'));
    host.querySelector('button').onclick=()=>update().catch(error=>{host.textContent=error.message;});
  };
  await update();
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
Promise.resolve().then(()=>route==='/reservar'?reserve():route==='/contacto'?contact():route==='/seguimiento'?tracking():route==='/recompensas'?rewards():renderMenu())
  .catch(error=>{main.innerHTML=title('Servicio temporalmente no disponible',error.message)+link('Volver al inicio','/','arrow-right');});
