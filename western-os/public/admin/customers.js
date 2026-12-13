import { $,badge,button,dialogForm,empty,esc,field,formMarkup,head,link,money,mxDay,notify,panel,parsed,showDialog,submit,table } from './ui.js';

const channels=[['manual','Manual'],['pos','Punto de venta'],['website','Sitio web'],['reservation','Reservación']];
const name=(key,caption,value)=>field(key,caption,value,{required:true});
const int=(key,caption,value)=>field(key,caption,value,{type:'number',min:1,step:1,required:true});
const date=(key,caption,value,required)=>field(key,caption,value,{type:'date',required});
const post=(ctx,path,data)=>ctx.api(path,{method:'POST',data});
const amount=(key,caption,value)=>field(key,caption,value/100,{type:'number',min:.01,step:.01,required:true});
const by=(items,key)=>items.find(row=>row.id===Number(key));
const action=(title,type,id)=>button(title,'data-'+type+'="'+id+'"','small');
const onclick=(root,selector,handler)=>root.querySelectorAll(selector).forEach(element=>element.onclick=()=>Promise.resolve().then(()=>handler(element)).catch(error=>showDialog('No se completó la acción','<p>'+esc(error.message)+'</p>')));

function customerEdit(ctx,row={}) {
  const title=row.id?'Editar cliente':'Nuevo cliente';
  const markup=name('name','Nombre',row.name)+field('phone','Teléfono',row.phone,{type:'tel',required:true})+
    field('email','Correo',row.email,{type:'email'})+field('channel','Canal',row.channel||'manual',{list:channels})+
    field('address','Dirección',row.address,{full:true})+field('tags','Etiquetas',row.tags)+field('preferences','Preferencias voluntarias',row.preferences)+
    field('notes','Notas autorizadas',row.notes,{type:'textarea',full:true})+
    field('marketing_consent','Consentimiento publicitario registrado',Boolean(row.marketing_consent),{type:'checkbox',full:true});
  dialogForm(title,markup,form=>{
    const data=parsed(form,{ bool:['marketing_consent'] });
    if(row.id)data.version=row.version;
    return ctx.api('/customers'+(row.id?'/'+row.id:''),{method:row.id?'PATCH':'POST',data});
  },ctx.reload);
}
async function detail(ctx,customer,rewards) {
  const row=await ctx.api('/customers/'+customer.id);
  const loyalty=ctx.can('loyalty.manage');
  const usableRewards=rewards.filter(reward=>reward.available&&reward.starts_on<=mxDay()&&(!reward.ends_on||reward.ends_on>=mxDay()));
  const host=showDialog(row.name,'<p>'+esc(row.phone)+(row.email?' · '+esc(row.email):'')+'</p>'+
    (row.tags?'<p>'+esc(row.tags)+'</p>':'')+'<div class="tools">'+button('Editar perfil','data-edit')+
    (loyalty?button(row.account?'Renovar tarjeta':'Emitir tarjeta','data-issue','primary','plus'):'')+
    (loyalty&&row.account?.active?button('Revocar tarjeta','data-revoke','danger'):'')+
    button('Anonimizar','data-anonymize','danger')+'</div>'+
    (row.account?panel('Lealtad','<p>'+row.account.points+' puntos · '+(row.account.active?'Tarjeta activa':'Tarjeta revocada')+'</p>'+
       (loyalty&&row.account.active&&usableRewards.length?button('Registrar canje','data-redeem','','tags'):'')):'')+
    panel('Pedidos',table(['Folio','Estado','Importe'],row.orders.map(order=>['#'+order.id,esc(order.state),money(order.total_cents)]),'Sin pedidos vinculados'))+
    panel('Reservaciones',table(['Fecha','Hora','Personas'],row.reservations.map(reservation=>[
      esc(reservation.booked_on),esc(reservation.booked_time),reservation.guests
    ]),'Sin reservaciones vinculadas')));
  onclick(host,'[data-edit]',()=>customerEdit(ctx,row));
  onclick(host,'[data-issue]',()=>dialogForm(row.account?'Renovar tarjeta':'Emitir tarjeta',
    '<p class="full">Guarda el código de identificación y entrega al cliente el enlace privado. Una tarjeta nueva revoca los accesos anteriores.</p>',
    ()=>post(ctx,'/customers/'+row.id+'/loyalty-card',{}),value=>{
      const card=new URL('/recompensas#'+value.key,location.origin).href;
      const target=showDialog('Tarjeta de '+row.name,'<p>Identificación para uso en el restaurante</p><img width="220" height="220" src="'+esc(value.image)+'" alt="Código QR de identificación">'+
        '<p>'+esc(value.identifier)+'</p><div class="tools">'+link('Abrir tarjeta privada',card,'external-link','primary')+
        button('Copiar enlace','data-copy')+'</div>');
      onclick(target,'[data-copy]',()=>navigator.clipboard.writeText(card).then(()=>notify('Enlace copiado')));
    },'Confirmar emisión'));
  onclick(host,'[data-revoke]',()=>dialogForm('Revocar tarjeta','<p class="full">El enlace de consulta y el código QR dejarán de funcionar.</p>',
    ()=>post(ctx,'/customers/'+row.id+'/loyalty-revoke',{}),ctx.reload,'Revocar'));
  onclick(host,'[data-anonymize]',()=>dialogForm('Anonimizar perfil','<p class="full">La información personal del perfil y los registros vinculados se eliminará de forma permanente.</p>'+
    name('reason','Motivo'),form=>post(ctx,'/customers/'+row.id+'/anonymize',{version:row.version,reason:form.elements.reason.value}),ctx.reload,'Confirmar anonimización'));
  onclick(host,'[data-redeem]',()=>{
    const requestId=crypto.randomUUID();
    return dialogForm('Registrar canje',field('reward_id','Recompensa',usableRewards[0].id,{list:usableRewards.map(reward=>[reward.id,reward.name+' · '+reward.points+' puntos'])}),
      form=>post(ctx,'/customers/'+row.id+'/loyalty-redeem',{ ...parsed(form,{number:['reward_id']}),request_id:requestId }),ctx.reload,'Aplicar canje');
  });
}

export async function render(ctx) {
  const crm=ctx.can('customers.manage');
  const loyalty=ctx.can('loyalty.manage');
  const configure=ctx.can('loyalty.configure');
  const program=loyalty?await ctx.api('/loyalty'):{rule:null,rewards:[]};
  if(!ctx.active())return;
  const rule=program.rule;
  ctx.host.innerHTML=head('Clientes y lealtad','Perfiles, tarjetas y recompensas del restaurante.',
    crm?button('Nuevo cliente','data-new','primary','plus'):'')+
    (crm?panel('Directorio',field('q','Buscar por nombre o teléfono','',{type:'search'})+'<div data-customers></div>'):'')+
    (loyalty?panel('Programa de puntos',(rule?'<p>'+rule.points+' punto(s) por cada '+money(rule.spend_cents)+' elegibles · '+(rule.enabled?'Activo':'Pausado')+'</p>':
      '<p>El propietario puede definir la primera regla de acumulación.</p>')+'<div class="tools">'+
      (configure?button('Editar regla','data-rule','','sliders-horizontal'):'')+button('Identificar tarjeta','data-identify','','search')+'</div>')+
      panel('Recompensas',(configure?button('Nueva recompensa','data-reward','','plus'):'')+
      table(['Recompensa','Puntos','Límite por cuenta','Estado'],program.rewards.map(row=>[esc(row.name),row.points,row.max_per_account,badge(row.available?'Disponible':'Inactiva')]),'Sin recompensas')):'');
  onclick(ctx.host,'[data-new]',()=>customerEdit(ctx));
  onclick(ctx.host,'[data-rule]',()=>dialogForm('Regla de acumulación',amount('spend_cents','Importe elegible por bloque (MXN)',rule?.spend_cents??1000)+
    int('points','Puntos por bloque',rule?.points??1)+date('starts_on','Inicio',rule?.starts_on??mxDay(),true)+date('ends_on','Fin opcional',rule?.ends_on??'',false)+
    field('enabled','Acumulación activa',rule?.enabled??false,{type:'checkbox',full:true}),
    form=>post(ctx,'/loyalty/rule',parsed(form,{cash:['spend_cents'],number:['points'],bool:['enabled'],nullable:['ends_on']})),ctx.reload));
  onclick(ctx.host,'[data-reward]',()=>dialogForm('Nueva recompensa',name('name','Nombre')+int('points','Puntos requeridos',100)+
    int('max_per_account','Límite por cuenta',1)+date('starts_on','Inicio',mxDay(),true)+date('ends_on','Fin opcional','',false)+
    field('description','Descripción','',{type:'textarea',full:true})+field('available','Disponible',true,{type:'checkbox'}),
    form=>post(ctx,'/loyalty/rewards',parsed(form,{number:['points','max_per_account'],bool:['available'],nullable:['ends_on']})),ctx.reload));
  onclick(ctx.host,'[data-identify]',()=>{
    const host=showDialog('Identificar tarjeta',formMarkup(name('identifier','Código de identificación WESTERN:'),'Buscar cliente'));
    submit(host.querySelector('form'),form=>post(ctx,'/loyalty/identify',parsed(form)),row=>{
      if(crm)return detail(ctx,row,program.rewards);
      showDialog('Tarjeta identificada','<p>'+esc(row.name)+'</p>');
    });
  });
  if(!crm)return;
  const host=ctx.host.querySelector('[data-customers]');
  const query=ctx.host.querySelector('[name=q]');
  let timer;
  let serial=0;
  async function load(){
    const current=++serial;
    const customers=await ctx.api('/customers?q='+encodeURIComponent(query.value));
    if(current!==serial||!ctx.active())return;
    host.innerHTML=table(['Cliente','Teléfono','Visitas','Consumo','Consentimiento','Acciones'],customers.map(row=>[
      esc(row.name),esc(row.phone),row.visits,money(row.spent_cents),badge(row.marketing_consent?'Registrado':'Sin consentimiento'),
      action('Abrir','customer',row.id)
    ]),'Aún no hay clientes');
    onclick(host,'[data-customer]',element=>detail(ctx,by(customers,element.dataset.customer),program.rewards));
  }
  query.oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>load().catch(error=>{if(ctx.active())host.textContent=error.message;}),250);};
  await load();
  return ()=>clearTimeout(timer);
}
