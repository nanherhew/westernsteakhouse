import { $,badge,button,dialogForm,empty,esc,field,formMarkup,head,labelState,metric,money,mxDay,notify,numeric,panel,parsed,showDialog,submit,table,toCents } from './ui.js';
import { listAll,units } from './costs.js';
import { receiptDialog } from './ocr.js';
import { orderPicker,readOrderLines } from './order-picker.js';
import { deliveryMapUrl } from '../order-location.js';
import { dinerLabel,groupOrderItems } from '../order-diners.js';

const methods=[['cash','Efectivo'],['card','Tarjeta'],['transfer','Transferencia']];
const channels=[['pickup','Para recoger'],['delivery','Domicilio'],['dine-in','En restaurante'],['event','Evento']];
const pointPrintLabels={
  pending:'Comanda en espera de impresión.',
  printed:'Comanda impresa.',
  failed:'No se confirmó la impresión de toda la comanda. Revisa la Point antes de volver a imprimir.',
  cancelled:'La impresión de la comanda se canceló.'
};
const noStockMessage='Inventario pendiente por datos incompletos en la receta.';
const manualStockMessage='Esta partida requiere registrar el consumo en inventario manualmente.';
const stockMessage=item=>item.manual_stock || item.wing_options?.manual_stock ? manualStockMessage : item.stock_ready===0 ? noStockMessage : '';
const change=(api,path,method,data)=>api(path,{method,data});
const post=(api,path,data)=>change(api,path,'POST',data);
const patch=(api,path,data)=>change(api,path,'PATCH',data);
const int=(key,title,val='',min=1)=>field(key,title,val,{type:'number',step:1,min,required:true});
const decimal=(key,title,val='',min=0)=>field(key,title,val,{type:'number',step:'any',min,required:true});
const cash=(key,title,val=0)=>field(key,title,val/100,{type:'number',step:.01,min:0,required:true});
const select=(key,title,val,list,required=true)=>field(key,title,val,{list,required});
const named=(key,title,val)=>field(key,title,val,{required:true});
const date=(key,title,val=mxDay())=>field(key,title,val,{type:'date',required:true});
const note=(key,title,val='')=>field(key,title,val,{type:'textarea',full:true});
const optionalNumber=(key,title,val='',step=1)=>field(key,title,val,{type:'number',min:0,step});
const optionalCents=value=>value===''?null:toCents(value);
const stateBadge=key=>badge(labelState(key),['closed','ready','confirmed','delivered','reviewed'].includes(key)?'good':['cancelled','declined'].includes(key)?'bad':'warning');
const nameList=items=>items.map(item=>[item.id,item.name]);
const fmtTime=value=>value?value.slice(0,16):'—';
const on=(scope,selector,callback)=>scope.querySelectorAll(selector).forEach(control=>control.onclick=()=>Promise.resolve().then(()=>callback(control)).catch(error=>showDialog('No se completó la acción','<p>'+esc(error.message)+'</p>')));
const openNew=(ctx,callback)=>{
  if(!ctx.query.has('new')) return;
  history.replaceState(null,'','#'+ctx.key);
  return callback();
};
const action=(title,key,id)=>button(title,'data-'+key+'="'+id+'"','small');
function findRow(rows,control,key){return rows.find(row=>row.id===Number(control.dataset[key]));}

function multiDialog(title,formFields,itemFields,save,done,initial=[{}]) {
  const line=(row={})=>'<div class="input-line">'+(typeof itemFields==='function'?itemFields(row):itemFields)+button('Quitar partida','data-delete','danger')+'</div>';
  const host=showDialog(title,formMarkup(formFields+'<div class="line-editor"><h3>Partidas</h3><div data-lines>'+initial.map(line).join('')+'</div>'+button('Agregar partida','data-add','','plus')+'</div>'));
  const container=host.querySelector('[data-lines]');
  host.querySelector('[data-add]').onclick=()=>container.insertAdjacentHTML('beforeend',line());
  container.onclick=event=>{const element=event.target.closest('[data-delete]'); if(element) element.closest('.input-line').remove();};
  submit(host.querySelector('form'),form=>{
    const common=Object.fromEntries([...form.elements].filter(control=>control.name&&!control.closest('.input-line')).map(control=>[control.name,control.value]));
    const rows=[...container.children].map(row=>Object.fromEntries([...row.querySelectorAll('input,select,textarea')].map(control=>[control.name,control.value])));
    if(!rows.length) throw new Error('Agrega al menos una partida.');
    return save(common,rows);
  },async result=>{$('#dialog').close();await done(result);});
  return host;
}

async function menu(ctx) {
  const rows=await ctx.api('/products');
  if(!ctx.active())return;
  ctx.host.innerHTML=head('Menú público','Publica platillos y precios en el menú digital.',button('Nuevo platillo','data-add','primary','plus'))+
    panel('Catálogo',table(['Platillo','Categoría','Precio','Disponibilidad','Publicación','Acciones'],rows.map(row=>[
      esc(row.name)+(row.variants?.length?'<br><span class="secondary">'+esc(row.variants.map(variant=>variant.name).join(', '))+'</span>':''),
      esc(row.category),money(row.price_cents),badge(row.available?'Disponible':'Agotado',row.available?'good':'warning'),
      badge(row.published?'Publicado':'Borrador'),action('Editar','edit',row.id)
    ]),'Todavía no hay platillos publicados'));
  async function form(row={}) {
    const recipes=ctx.can('costs.read')?(await listAll(ctx,'/costs/recipes')).filter(item=>item.kind==='product'):[];
    const recipeOptions=[['','Sin receta'],...nameList(recipes)];
    if(row.recipe_id && !recipes.some(recipe=>recipe.id===row.recipe_id))recipeOptions.push([row.recipe_id,'Receta vinculada']);
    const variantLine=(entry={})=>{
      const possible=[['','Usar receta del platillo'],...nameList(recipes)];
      if(entry.recipe_id && !recipes.some(recipe=>recipe.id===entry.recipe_id)) possible.push([entry.recipe_id,'Receta vinculada']);
      return '<div class="input-line" data-variant-id="'+(entry.id??'')+'">'+
        named('variant_name','Nombre de la variante',entry.name)+
        optionalNumber('variant_price','Precio propio (MXN)',entry.price_cents==null?'':entry.price_cents/100,.01)+
        select('variant_recipe','Receta de la variante',entry.recipe_id,possible,false)+
        field('variant_available','Disponible',entry.available??true,{type:'checkbox'})+
        button('Quitar variante','data-remove-variant','danger')+'</div>';
    };
    const host=showDialog(row.id?'Editar platillo':'Nuevo platillo',formMarkup(named('name','Nombre',row.name)+named('category','Categoría',row.category)+
      cash('price_cents','Precio público (MXN)',row.price_cents)+select('recipe_id','Receta de inventario',row.recipe_id,recipeOptions,false)+
      note('description','Descripción pública',row.description)+
      field('available','Disponible para ordenar',row.available??true,{type:'checkbox'})+field('published','Publicar en el sitio',row.published??false,{type:'checkbox'})+
      field('has_variants','Tiene variantes',Boolean(row.variants?.length),{type:'checkbox',full:true})+
      '<fieldset class="full line-editor" data-variant-editor><legend>Variantes</legend><p class="form-help">Si dejas el precio vacío, se usa el precio del platillo.</p>'+
      '<div data-variants>'+(row.variants??[]).map(variantLine).join('')+'</div>'+button('Agregar variante','data-add-variant','','plus')+'</fieldset>'));
    const element=host.querySelector('form');
    const editor=element.querySelector('[data-variant-editor]');
    const lines=editor.querySelector('[data-variants]');
    function showVariants() {
      editor.hidden=editor.disabled=!element.elements.has_variants.checked;
      if(!editor.hidden && !lines.children.length) lines.insertAdjacentHTML('beforeend',variantLine());
    }
    element.elements.has_variants.onchange=showVariants;
    showVariants();
    editor.querySelector('[data-add-variant]').onclick=()=>{
      lines.insertAdjacentHTML('beforeend',variantLine());
      lines.lastElementChild.querySelector('input').focus();
    };
    lines.onclick=event=>event.target.closest('[data-remove-variant]')?.closest('[data-variant-id]').remove();
    submit(element,form=>{
      const data=parsed(form,{cash:['price_cents'],number:['recipe_id'],bool:['available','published'],nullable:['recipe_id']});
      data.variants=form.elements.has_variants.checked?[...lines.children].map(line=>({
        id:Number(line.dataset.variantId)||undefined,
        name:line.querySelector('[name=variant_name]').value,
        price_cents:optionalCents(line.querySelector('[name=variant_price]').value),
        recipe_id:Number(line.querySelector('[name=variant_recipe]').value)||null,
        available:line.querySelector('[name=variant_available]').checked
      })):[];
      if(form.elements.has_variants.checked && !data.variants.length) throw new Error('Agrega al menos una variante.');
      return row.id?patch(ctx.api,'/products/'+row.id,{...data,version:row.version}):post(ctx.api,'/products',data);
    },()=>{$('#dialog').close();return ctx.reload();});
  }
  on(ctx.host,'[data-add]',()=>form());
  on(ctx.host,'[data-edit]',control=>form(findRow(rows,control,'edit')));
}

async function purchases(ctx) {
  const [rows,suppliers]=await Promise.all([ctx.api('/purchases'),ctx.api('/suppliers')]);
  if(!ctx.active())return;
  ctx.host.innerHTML=head('Compras','Registra entradas que actualizan existencias y costos.',button('Proveedor','data-supplier','','plus')+button('Leer ticket','data-ocr','','receipt')+button('Registrar compra','data-new','primary','plus'))+
    panel('Compras recientes',table(['Folio','Fecha','Proveedor','Partidas','Total','Pago'],rows.map(row=>[
      esc(row.folio),esc(row.purchased_on),esc(row.supplier),row.items,money(row.total_cents),badge(row.balance_cents>0?'Pendiente '+money(row.balance_cents):row.method?labelState(row.method):'Liquidada')
    ]),'Aún no hay compras'))+
    panel('Proveedores',table(['Nombre','Contacto','Teléfono','Correo','Condiciones'],suppliers.map(row=>[esc(row.name),esc(row.contact),esc(row.phone),esc(row.email),esc(row.terms)]),'Aún no hay proveedores'));
  const supplier=()=>dialogForm('Nuevo proveedor',named('name','Nombre comercial')+field('contact','Contacto')+field('phone','Teléfono','',{type:'tel'})+
    field('email','Correo','',{type:'email'})+field('address','Dirección')+field('terms','Condiciones de pago')+note('notes','Notas'),
    form=>post(ctx.api,'/suppliers',parsed(form)),ctx.reload);
  async function purchase(ticket={}){
    if(!suppliers.length)return supplier();
    const ingredients=ctx.can('costs.read')?await listAll(ctx,'/costs/ingredients'):await ctx.api('/inventory');
    if(!ingredients.length)return showDialog('Registrar compra',empty('Primero registra un ingrediente','Ve a Costos y recetas para crear un insumo.'));
    multiDialog('Registrar compra',select('supplier_id','Proveedor',suppliers[0].id,nameList(suppliers))+named('folio','Folio',ticket.folio)+
      date('purchased_on','Fecha')+select('method','Método de pago','',[['','Pendiente'],...methods],false)+field('due_on','Vencimiento si es a crédito','',{type:'date'}),
      (row={})=>select('ingredient_id','Ingrediente',row.id??'',[['','Seleccionar…'],...nameList(ingredients)])+decimal('quantity','Cantidad','','.000001')+
      select('unit','Unidad de compra',row.unit??'kg',units)+cash('price_cents','Total de partida antes de impuestos (MXN)',row.price_cents??0)+
      cash('discount_cents','Descuento (MXN)')+cash('tax_cents','Impuesto (MXN)')+field('lot','Lote')+field('expires_on','Caducidad','',{type:'date'}),
      (common,items)=>post(ctx.api,'/purchases',{...common,supplier_id:Number(common.supplier_id),method:common.method||null,due_on:common.due_on||null,items:items.map(item=>({
        ...item,ingredient_id:Number(item.ingredient_id),quantity:Number(item.quantity),price_cents:Math.round(Number(item.price_cents)*100),
        discount_cents:Math.round(Number(item.discount_cents)*100),tax_cents:Math.round(Number(item.tax_cents)*100),expires_on:item.expires_on||null
      }))}),ctx.reload,ticket.matches?.length?ticket.matches:[{}]);
  }
  on(ctx.host,'[data-supplier]',supplier);
  on(ctx.host,'[data-new]',()=>purchase());
  on(ctx.host,'[data-ocr]',()=>receiptDialog(ctx,purchase));
  await openNew(ctx,purchase);
}
async function inventory(ctx) {
  const rows=await ctx.api('/inventory');
  if(!ctx.active())return;
  ctx.host.innerHTML=head('Inventario','Existencias al día y conteos por ingrediente.')+panel('Existencias',table(['Insumo','Categoría','Existencia','Mínimo','Acciones'],rows.map(row=>[
    esc(row.name),esc(row.category),badge(numeric(row.stock)+' '+row.unit,row.stock<row.min_stock?'warning':''),numeric(row.min_stock)+' '+esc(row.unit),
    action('Movimientos','mov',row.id)+(ctx.can('inventory.adjust')?action('Conteo','count',row.id):'')
  ]),'Todavía no hay insumos en inventario'));
  on(ctx.host,'[data-mov]',async control=>{
    const row=findRow(rows,control,'mov');
    const movements=await ctx.api('/inventory/'+row.id+'/movements');
    showDialog('Movimientos de '+row.name,table(['Fecha','Tipo','Cantidad','Motivo'],movements.map(value=>[
      esc(fmtTime(value.created_at)),esc(labelState(value.type)),numeric(value.quantity),esc(value.detail)
    ]),'Sin movimientos'));
  });
  on(ctx.host,'[data-count]',control=>{
    const row=findRow(rows,control,'count');
    return dialogForm('Conteo de '+row.name,decimal('quantity','Existencia física ('+row.unit+')',row.stock)+
      named('reason','Motivo del ajuste'),form=>post(ctx.api,'/inventory/'+row.id+'/adjust',{ ...parsed(form,{number:['quantity']}),expected:row.stock }),ctx.reload);
  });
}

const nextOrder={
  pending:['accepted','Aceptar pedido'],accepted:['preparing','Iniciar preparación'],preparing:['ready','Marcar listo'],
  ready:['delivered','Marcar entregado'],delivered:['closed','Cerrar pedido']
};
function patchOrder(ctx,path,row,state,reason=''){return patch(ctx.api,path+'/'+row.id+'/state',{version:row.version,state,reason});}
const editTime=new Intl.DateTimeFormat('es-MX',{dateStyle:'short',timeStyle:'short',timeZone:'America/Mexico_City'});
function orderEdits(edits) {
  if (!edits?.length) return '';
  return '<div class="order-changes"><strong>Cambios del pedido</strong>'+edits.map(edit=>
    '<div class="order-change"><p>'+esc(editTime.format(new Date(edit.edited_at.replace(' ','T')+'Z')))+' · '+esc(edit.editor_name)+'</p>'+
    '<p><strong>Motivo</strong> · '+esc(edit.reason)+'</p><ul>'+
    edit.changes.map(change=>'<li>'+esc(change)+'</li>').join('')+'</ul></div>').join('')+'</div>';
}
function attendantChoices(staff,row={}) {
  const choices=[['','Sin asignar'],...nameList(staff)];
  if (row.attendant_id && !staff.some(person=>person.id===row.attendant_id)) choices.push([row.attendant_id,row.attendant_name]);
  return choices;
}
function deliveryLocationFields(row={}) {
  return field('delivery_reference','Referencias de entrega',row.delivery_reference,{full:true,placeholder:'Entre calles, portón o número interior'})+
    field('delivery_map_url','Enlace de Google Maps (opcional)',row.delivery_map_url,{type:'url',full:true});
}
function orderGroups(items,render) {
  if (!items.some(item=>item.diner_number!=null)) return render(items);
  return groupOrderItems(items).map(([number,group])=>
    '<section class="diner-group"><h3>'+esc(dinerLabel(number))+'</h3>'+render(group)+'</section>').join('');
}
async function pos(ctx) {
  const [orders,tables]=await Promise.all([ctx.api('/orders'),ctx.api('/tables')]);
  if(!ctx.active())return;
  const canPay=ctx.can('orders.pay');
  ctx.host.innerHTML=head('Punto de venta','Comandas, pedidos de la web y cobros registrados.',
    (canPay?button('Caja','data-cash','','wallet'):'')+button('Nuevo pedido','data-new','primary','plus'))+
    (tables.length?panel('Mesas','<div class="tools">'+tables.map(row=>action(row.name+' · '+(row.order_id?'Ocupada':'Disponible'),'table',row.id)).join('')+'</div>'):'')+
    panel('Pedidos recientes',table(['Folio','Origen','Canal','Estado','Total','Pagado','Acciones'],orders.map(row=>[
      '#'+row.id,row.source==='web'?'Web':'POS',esc(row.table_name || labelState(row.channel))+(row.attendant_name?'<br><span class="secondary">'+esc(row.attendant_name)+'</span>':''),
      stateBadge(row.state),money(row.total_cents),money(row.paid_cents),action('Abrir','order',row.id)
    ]),'No hay pedidos todavía'));
  async function newOrder(tableId=''){
    const [products,zones,staff]=await Promise.all([ctx.api('/products'),ctx.api('/delivery-zones?available=1'),ctx.api('/staff?available=1')]);
    const picker=orderPicker(products);
    if(!picker.available)return showDialog('Nuevo pedido',empty('No hay platillos disponibles','Activa un platillo en el catálogo para empezar.'));
    const requestId=crypto.randomUUID();
    const host=multiDialog('Nuevo pedido',select('channel','Canal',tableId?'dine-in':'pickup',channels)+
      select('method','Método previsto','cash',methods)+select('table_id','Mesa',tableId,[['','Ninguna'],...nameList(tables.filter(row=>!row.order_id))],false)+
      select('attendant_id','Mesero','',attendantChoices(staff),false)+
      select('delivery_zone_id','Zona de entrega','',[['','Ninguna'],...zones.map(zone=>[zone.id,zone.name+' · '+money(zone.fee_cents)])],false)+
      field('contact_name','Cliente')+field('phone','Teléfono','',{type:'tel'})+
      field('address','Calle y número','',{full:true})+'<div class="full" data-delivery-location hidden>'+deliveryLocationFields()+'</div>'+
      note('notes','Notas')+picker.dinerControls(),
      picker.render,
      (common,items)=>post(ctx.api,'/orders',{...common,request_id:requestId,table_id:Number(common.table_id)||null,
        delivery_zone_id:Number(common.delivery_zone_id)||null,attendant_id:Number(common.attendant_id)||null,
        delivery_reference:common.channel==='delivery'?common.delivery_reference:undefined,
        delivery_map_url:common.channel==='delivery'?common.delivery_map_url:undefined,
        items:readOrderLines(items)}),ctx.reload);
    const form=host.querySelector('form');
    function updateDelivery() {
      const isDelivery=form.elements.channel.value==='delivery';
      form.elements.address.required=isDelivery;
      form.elements.delivery_zone_id.required=isDelivery;
      form.querySelector('[data-delivery-location]').hidden=!isDelivery;
      form.elements.delivery_map_url.disabled=!isDelivery;
    }
    form.elements.channel.onchange=updateDelivery;
    updateDelivery();
    picker.wire(host);
  }
  async function edit(row){
    const [products,staff]=await Promise.all([ctx.api('/products'),ctx.api('/staff?available=1')]);
    const picker=orderPicker(products,row.items);
    const host=multiDialog('Editar pedido #'+row.id,field('contact_name','Cliente',row.contact_name)+
      field('phone','Teléfono',row.phone,{type:'tel'})+field('address','Calle y número',row.address,{full:true,required:row.channel==='delivery'})+
      (row.channel==='delivery'?deliveryLocationFields(row):'')+
      select('attendant_id','Mesero',row.attendant_id,attendantChoices(staff,row),false)+note('notes','Notas',row.notes)+
      field('reason','Motivo del cambio','',{type:'textarea',full:true,required:true})+picker.dinerControls(),
      picker.render,(common,items)=>patch(ctx.api,'/orders/'+row.id,{...common,version:row.version,
        attendant_id:Number(common.attendant_id)||null,items:readOrderLines(items,{editing:true})}),()=>{
        notify('Cambios guardados');
        return ctx.reload();
      },row.items);
    picker.wire(host);
  }
  async function detail(id){
    const row=await ctx.api('/orders/'+id);
    const step=nextOrder[row.state];
    const unpaid=row.total_cents-row.paid_cents;
    const mapUrl=deliveryMapUrl(row);
    const location=[row.delivery_zone_name,row.delivery_postal_code && 'C.P. '+row.delivery_postal_code].filter(Boolean).join(' · ');
    const controls=(row.can_edit?button('Editar pedido','data-edit-order'):'')+
      (!['closed','cancelled'].includes(row.state)?button(row.customer_id?'Cambiar cliente vinculado':'Vincular cliente','data-link-customer','','users'):'')+
      (row.state==='pending'?button(row.attendant_id?'Cambiar mesero':'Asignar mesero','data-assign-attendant'):'')+
      (step&&(row.state!=='delivered'||canPay&&unpaid===0)?button(step[1],'data-progress','primary'):'')+
      (canPay&&unpaid>0&&!['pending','cancelled','closed'].includes(row.state)?button('Registrar pago','data-pay','','banknote'):'')+
      (['pending','accepted','preparing','ready'].includes(row.state)&&row.paid_cents===0?button('Cancelar','data-cancel','danger'):'')+
      (row.can_point_print?button('Imprimir ticket','data-print'+(row.point_print==='pending'?' disabled':''),'','receipt'):'');
    const host=showDialog('Pedido #'+id,'<p>'+esc(row.contact_name)+' '+esc(row.phone)+'</p><p>'+esc(row.address)+'</p>'+
      (location?'<p>'+esc(location)+'</p>':'')+
      (row.delivery_reference?'<p><strong>Referencias</strong> · '+esc(row.delivery_reference)+'</p>':'')+
      (mapUrl?'<p><a href="'+esc(mapUrl)+'" target="_blank" rel="noopener noreferrer">Abrir en Google Maps</a></p>':'')+
      '<p>'+esc(row.notes)+'</p>'+
      (row.attendant_name?'<p><strong>Mesero</strong> · '+esc(row.attendant_name)+'</p>':'')+
      '<div class="result-grid">'+metric('Estado',labelState(row.state))+metric('Total',money(row.total_cents))+metric('Saldo',money(unpaid))+'</div>'+
      panel('Comanda',orderGroups(row.items,items=>table(['Platillo','Cantidad','Precio','Nota'],items.map(item=>[
        esc(item.name),item.quantity,money(item.price_cents),esc(item.notes)+(stockMessage(item)?'<p>'+esc(stockMessage(item))+'</p>':'')
      ]))))+orderEdits(row.edits)+
      (row.point_print?'<p role="status"><strong>Point</strong> · '+esc(pointPrintLabels[row.point_print])+'</p>':'')+
      (row.payments.length?panel('Pagos',table(['Método','Importe','Propina'],row.payments.map(payment=>[esc(labelState(payment.method)),money(payment.cents),money(payment.tip_cents)]))):'')+
      '<div class="tools">'+controls+
      (row.point_print==='pending'?button('Actualizar impresión','data-refresh-print'):'')+'</div>');
    const finish=()=>{$('#dialog').close();return ctx.reload();};
    on(host,'[data-edit-order]',()=>edit(row));
    on(host,'[data-progress]',()=>patchOrder(ctx,'/orders',row,step[0]).then(finish));
    on(host,'[data-cancel]',()=>dialogForm('Cancelar pedido',named('reason','Motivo'),form=>patchOrder(ctx,'/orders',row,'cancelled',parsed(form).reason),ctx.reload,'Confirmar cancelación'));
    on(host,'[data-print]',async control=>{
      control.disabled=true;
      await post(ctx.api,'/orders/'+id+'/print',{request_id:crypto.randomUUID()});
      notify('Ticket enviado a la cola de la Point');
      if ($('#dialog').open && control.isConnected) await detail(id);
    });
    on(host,'[data-refresh-print]',()=>detail(id));
    on(host,'[data-assign-attendant]',async()=>{
      const staff=await ctx.api('/staff?available=1');
      dialogForm('Mesero del pedido',select('attendant','Mesero',row.attendant_id,attendantChoices(staff,row),false),form=>{
        const selected=Number(form.elements.attendant.value)||null;
        if(selected!==row.attendant_id) return patch(ctx.api,'/orders/'+id+'/attendant',{version:row.version,attendant_id:selected});
      },()=>detail(id));
    });
    on(host,'[data-link-customer]',()=>{
      const finder=showDialog('Vincular cliente',formMarkup(field('phone','Teléfono registrado',row.phone,{type:'tel',required:true}),'Buscar cliente'));
      const form=finder.querySelector('form');
      submit(form,control=>ctx.api('/customers/lookup?phone='+encodeURIComponent(control.elements.phone.value)),customer=>{
        if(!customer){form.querySelector('.form-error').textContent='No hay un cliente registrado con ese teléfono.';return;}
        dialogForm('Vincular cliente','<p class="full">Asociar el pedido #'+id+' con '+esc(customer.name)+'.</p>',
          ()=>post(ctx.api,'/orders/'+id+'/customer',{customer_id:customer.id,version:row.version}),ctx.reload,'Confirmar vínculo');
      });
    });
    on(host,'[data-pay]',()=>{
      const requestId=crypto.randomUUID();
      return dialogForm('Registrar pago',select('method','Método',row.method,methods)+cash('cents','Importe (MXN)',unpaid)+
        cash('tip_cents','Propina (MXN)')+field('reference','Referencia opcional'),form=>post(ctx.api,'/orders/'+id+'/payments',{
        ...parsed(form,{cash:['cents','tip_cents']}),request_id:requestId }),ctx.reload);
    });
  }
  async function cashBox(){
    const sessions=await ctx.api('/cash-sessions');
    const active=sessions.find(row=>!row.closed_at);
    const host=showDialog('Caja',panel(active?'Caja abierta':'Caja cerrada',active?
      '<div class="result-grid">'+metric('Fondo',money(active.opening_cents))+metric('Efectivo esperado',money(active.expected_cents))+'</div>':'<p>Abre caja antes de registrar pagos.</p>')+
      (active?button('Corte de caja','data-close','primary'):button('Abrir caja','data-open','primary'))+
      panel('Cortes anteriores',table(['Fecha','Esperado','Contado','Diferencia'],sessions.filter(row=>row.closed_at).map(row=>[
        esc(fmtTime(row.closed_at)),money(row.expected_cents),money(row.counted_cents),money(row.difference_cents)
      ]),'Aún no hay cortes')));
    on(host,'[data-close]',()=>dialogForm('Cerrar caja',cash('counted_cents','Efectivo contado (MXN)')+note('notes','Observaciones'),
      form=>post(ctx.api,'/cash-sessions/'+active.id+'/close',parsed(form,{cash:['counted_cents']})),ctx.reload,'Cerrar caja'));
    on(host,'[data-open]',()=>dialogForm('Abrir caja',cash('opening_cents','Fondo inicial (MXN)'),
      form=>post(ctx.api,'/cash-sessions',parsed(form,{cash:['opening_cents']})),ctx.reload));
  }
  on(ctx.host,'[data-new]',()=>newOrder());
  on(ctx.host,'[data-order]',control=>detail(Number(control.dataset.order)));
  on(ctx.host,'[data-table]',control=>{
    const row=findRow(tables,control,'table');
    return row.order_id?detail(row.order_id):newOrder(row.id);
  });
  on(ctx.host,'[data-cash]',cashBox);
  await openNew(ctx,()=>newOrder());
}

async function kitchen(ctx) {
  ctx.host.innerHTML=head('Cocina','Comandas recibidas y estado de preparación.',button('Actualizar','data-refresh','','clock'))+
    '<div role="status" class="order-changes" data-kitchen-status hidden></div><div id="kitchen-body"></div>';
  const body=$('#kitchen-body');
  const status=ctx.host.querySelector('[data-kitchen-status]');
  let lastEdit=new Map();
  let view='';
  let busy=false;
  async function draw(){
    if(busy||!ctx.active())return;
    busy=true;
    try{
      const rows=await ctx.api('/kitchen');
      if(!ctx.active())return;
      const nextView=JSON.stringify(rows);
      if (nextView===view) return;
      const updated=[];
      const current=new Map(rows.map(row=>[row.id,row.edits?.[0]?.version]));
      for (const [id,version] of current) {
        if (view && version && lastEdit.get(id)!==version) updated.push('#'+id);
      }
      lastEdit=current;
      view=nextView;
      if (updated.length) {
        status.hidden=false;
        status.textContent='Cambios en cocina · '+updated.join(', ');
      }
      body.innerHTML=rows.length?'<div class="kitchen-grid">'+rows.map(row=>'<article class="kitchen-card"><div class="panel-title"><div><h2>Comanda #'+row.id+
        '</h2><p>'+esc(row.table_name || labelState(row.channel))+' · '+esc(fmtTime(row.created_at))+'</p></div>'+stateBadge(row.state)+'</div>'+
        (row.attendant_name?'<p><strong>Mesero</strong> · '+esc(row.attendant_name)+'</p>':'')+
        orderGroups(row.items,items=>'<ul>'+items.map(item=>'<li><strong>'+item.quantity+' × '+esc(item.name)+'</strong>'+
          (item.notes?'<p>'+esc(item.notes)+'</p>':'')+(stockMessage(item)?'<p>'+esc(stockMessage(item))+'</p>':'')+'</li>').join('')+'</ul>')+
        (row.notes?'<p>'+esc(row.notes)+'</p>':'')+orderEdits(row.edits)+
        (row.state!=='ready'?action(nextOrder[row.state][1],'kitchen',row.id):'')+'</article>').join('')+'</div>':
        empty('Cocina al día','Las comandas aparecen al aceptar un pedido desde el punto de venta.','cooking-pot');
      on(body,'[data-kitchen]',async control=>{const row=findRow(rows,control,'kitchen');await patchOrder(ctx,'/kitchen',row,nextOrder[row.state][0]);await draw();});
    } finally{busy=false;}
  }
  await draw();
  on(ctx.host,'[data-refresh]',draw);
  const timer=setInterval(()=>{if(!document.hidden && !$('#dialog').open) draw().catch(()=>{});},5000);
  return ()=>clearInterval(timer);
}

async function reservations(ctx) {
  const [rows,tables]=await Promise.all([ctx.api('/reservations'),ctx.api('/reservation-tables')]);
  if(!ctx.active())return;
  ctx.host.innerHTML=head('Reservaciones','Solicitudes recibidas desde el sitio web.')+
    panel('Solicitudes',table(['Cliente','Fecha','Personas','Estado','Mesa','Acciones'],rows.map(row=>[
      esc(row.name)+'<br><span class="secondary">'+esc(row.phone)+'</span>',esc(row.booked_on+' '+row.booked_time),row.guests,stateBadge(row.state),esc(row.table_name || '—'),
      action('Revisar','reservation',row.id)
    ]),'Aún no hay reservaciones'));
  on(ctx.host,'[data-reservation]',control=>{
    const row=findRow(rows,control,'reservation');
    if(!['pending','confirmed'].includes(row.state))return showDialog('Reservación #'+row.id,'<p>'+esc(row.notes || labelState(row.state))+'</p>');
    const state=row.state==='pending'?[['confirmed','Confirmar'],['declined','Rechazar']]:[['cancelled','Cancelar']];
    return dialogForm('Reservación de '+row.name,(row.notes?'<p class="full">'+esc(row.notes)+'</p>':'')+select('state','Acción',state[0][0],state)+
      (row.state==='pending'?select('table_id','Mesa con capacidad','',[['','Seleccionar…'],...tables.filter(table=>table.seats>=row.guests).map(table=>[table.id,table.name+' · '+table.seats+' personas'])],false):''),
      form=>patch(ctx.api,'/reservations/'+row.id,{...parsed(form,{number:['table_id'],nullable:['table_id']}),version:row.version}),ctx.reload);
  });
}

async function finance(ctx) {
  const [{rows,chart},payables]=await Promise.all([ctx.api('/finance'),ctx.api('/payables')]);
  if(!ctx.active())return;
  const totals=chart.reduce((sum,row)=>[sum[0]+row.income,sum[1]+row.expense],[0,0]);
  ctx.host.innerHTML=head('Finanzas','Ingresos y egresos registrados en los últimos siete días.',button('Registrar movimiento','data-new','primary','plus'))+
    '<div class="metric-grid">'+metric('Ingresos',money(totals[0]))+metric('Egresos',money(totals[1]))+metric('Flujo neto',money(totals[0]-totals[1]))+'</div>'+
    panel('Movimientos','<p><a class="btn small" href="/api/reports/finance.csv">Descargar CSV</a></p>'+table(['Fecha','Tipo','Categoría','Concepto','Método','Importe'],rows.map(row=>[
      esc(row.booked_on),stateBadge(row.type),esc(row.category),esc(row.description),esc(labelState(row.method)),money(row.cents)
    ]),'Aún no hay movimientos financieros'))+
    panel('Cuentas por pagar',table(['Proveedor','Folio','Vencimiento','Importe','Saldo','Acciones'],payables.accounts.map(row=>[
      esc(row.supplier),esc(row.folio),badge(row.due_on||'Sin fecha',row.due_on&&row.due_on<payables.today&&row.balance_cents>0?'warning':''),
      money(row.total_cents),money(row.balance_cents),action('Abrir','payable',row.id)
    ]),'No hay compras a crédito registradas'));
  on(ctx.host,'[data-payable]',async control=>{
    const row=await ctx.api('/payables/'+control.dataset.payable);
    const content=showDialog('Cuenta '+row.folio,'<p>'+esc(row.supplier)+' · Saldo '+money(row.balance_cents)+'</p>'+
      panel('Pagos',table(['Fecha','Importe','Método','Referencia'],row.payments.map(pay=>[
        esc(pay.paid_on),money(pay.cents),esc(labelState(pay.method)),esc(pay.reference)
      ]),'Sin pagos'))+(row.balance_cents>0?button('Registrar abono','data-settle','primary','banknote'):''));
    on(content,'[data-settle]',()=>{
      const requestId=crypto.randomUUID();
      return dialogForm('Registrar abono',cash('cents','Importe (MXN)',row.balance_cents)+date('paid_on','Fecha de pago')+
        select('method','Método','transfer',methods)+field('reference','Referencia'),
        form=>post(ctx.api,'/payables/'+row.id+'/payments',{...parsed(form,{cash:['cents']}),request_id:requestId}),ctx.reload);
    });
  });
  const create=()=>dialogForm('Registrar movimiento',select('type','Tipo','expense',[['expense','Egreso'],['income','Ingreso']])+
    date('booked_on','Fecha')+named('category','Categoría')+named('description','Concepto')+cash('cents','Importe (MXN)')+
    select('method','Método','cash',[...methods,['other','Otro']]),form=>post(ctx.api,'/finance',parsed(form,{cash:['cents']})),ctx.reload);
  on(ctx.host,'[data-new]',create);
  await openNew(ctx,create);
}

async function contact(ctx) {
  const rows=await ctx.api('/contact-requests');
  if(!ctx.active())return;
  ctx.host.innerHTML=head('Consultas','Mensajes recibidos desde el formulario de contacto.')+
    panel('Solicitudes',table(['Nombre','Asunto','Fecha','Estado','Acciones'],rows.map(row=>[
      esc(row.name),esc(row.subject),esc(fmtTime(row.created_at)),stateBadge(row.state),action('Leer','read',row.id)
    ]),'Aún no hay consultas'));
  on(ctx.host,'[data-read]',control=>{
    const row=findRow(rows,control,'read');
    const host=showDialog(row.subject,'<p>'+esc(row.name)+' · '+esc(row.contact)+'</p><p>'+esc(row.message)+'</p>'+
      (row.state==='pending'?button('Marcar revisada','data-reviewed','primary'):''));
    on(host,'[data-reviewed]',async()=>{await patch(ctx.api,'/contact-requests/'+row.id,{});$('#dialog').close();await ctx.reload();});
  });
}

async function settings(ctx) {
  const manage=ctx.can('users.manage');
  const setup=ctx.can('settings.manage');
  const [users,roles,audit,tables,zones,staff]=await Promise.all([
    manage?ctx.api('/access/users'):[],manage?ctx.api('/access/roles'):null,ctx.can('audit.read')?ctx.api('/audit'):[],
    setup&&ctx.can('orders.manage')?ctx.api('/tables'):[],setup?ctx.api('/delivery-zones'):[],setup?ctx.api('/staff'):[]
  ]);
  if(!ctx.active())return;
  ctx.host.innerHTML=head('Configuración','Administra la sucursal y el acceso del personal.')+
    (setup?panel('Mesas',button('Nueva mesa','data-table','','plus')+table(['Nombre','Área','Capacidad'],tables.map(row=>[esc(row.name),esc(row.area),row.seats]),'Sin mesas configuradas'))+
      panel('Personal',button('Añadir persona','data-staff','','plus')+table(['Nombre','Puesto','Atiende pedidos','Estado','Acciones'],staff.map(row=>[
        esc(row.name),esc(row.position),row.serves_orders?'Sí':'—',badge(row.active?'Activo':'Inactivo'),action('Editar','staff-edit',row.id)
      ]),'Sin personal registrado'))+
      panel('Zonas de entrega',button('Nueva zona','data-zone','','plus')+field('zone_filter','Buscar colonia o código postal','',{type:'search'})+
        '<div data-zones></div>','Distancias estimadas por carretera desde el restaurante.'):'')+
    (manage?panel('Cuentas autorizadas',button('Autorizar cuenta','data-user','primary','plus')+table(['Correo','Roles','Cuenta','Último acceso','Acciones'],
      users.map(row=>[esc(row.email),esc(row.roles.map(key=>roles.roles.find(role=>role.id===key)?.name || key).join(', ')),badge(row.active?(row.linked?'Vinculada':'Autorizada'):'Suspendida'),esc(fmtTime(row.last_login)),action('Editar','user-edit',row.id)+action('Revocar sesiones','user-revoke',row.id)])))+
      panel('Roles',button('Crear rol','data-role','','plus')+table(['Rol','Permisos'],roles.roles.map(row=>[esc(row.name),row.permissions.length]))):'')+
    (ctx.can('audit.read')?panel('Auditoría reciente',table(['Fecha','Cuenta','Acción','Entidad','Resultado'],audit.map(row=>[
      esc(fmtTime(row.created_at)),esc(row.email || 'Sistema'),esc(row.action),esc(row.entity),esc(row.outcome)
    ]),'Sin eventos de auditoría')):'');
  on(ctx.host,'[data-table]',()=>dialogForm('Nueva mesa',named('name','Nombre')+named('area','Área')+int('seats','Capacidad'),
    form=>post(ctx.api,'/tables',parsed(form,{number:['seats']})),ctx.reload));
  function zoneForm(row={}) {
    return dialogForm(row.id?'Editar zona':'Nueva zona',named('name','Zona',row.name)+field('postal_code','Código postal',row.postal_code)+
      optionalNumber('distance_m','Distancia estimada (m)',row.distance_m??'')+
      optionalNumber('fee_cents','Tarifa (MXN)',row.fee_cents==null?'':row.fee_cents/100,.01)+
      field('active','Disponible en pedidos',row.active??true,{type:'checkbox'})+
      '<p class="full form-help">Usa 0 para envío gratis. Deja la tarifa vacía si todavía está por definir.</p>',form=>{
      const data=parsed(form,{bool:['active']});
      data.distance_m=data.distance_m===''?null:Number(data.distance_m);
      data.fee_cents=optionalCents(data.fee_cents);
      return row.id?patch(ctx.api,'/delivery-zones/'+row.id,{...data,version:row.version}):post(ctx.api,'/delivery-zones',data);
    },ctx.reload);
  }
  if(setup) {
    const host=ctx.host.querySelector('[data-zones]');
    const filter=ctx.host.querySelector('[name=zone_filter]');
    const searchKey=name=>name.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();
    function drawZones() {
      const query=searchKey(filter.value.trim());
      host.innerHTML=table(['Zona','C. P.','Distancia','Tarifa','Estado','Acciones'],zones.filter(row=>searchKey(row.name+' '+row.postal_code).includes(query)).map(row=>[
        esc(row.name),esc(row.postal_code),row.distance_m===null?'Por confirmar':numeric(row.distance_m)+' m',
        row.fee_cents===null?'Por definir':money(row.fee_cents),
        badge(row.active?(row.fee_cents===null?'Pendiente de tarifa':'Activa'):'Inactiva'),action('Editar','zone-edit',row.id)
      ]),'Sin zonas que coincidan');
      on(host,'[data-zone-edit]',control=>zoneForm(findRow(zones,control,'zoneEdit')));
    }
    filter.oninput=drawZones;
    drawZones();
  }
  on(ctx.host,'[data-zone]',()=>zoneForm());
  function staffForm(row={}) {
    return dialogForm(row.id?'Editar persona':'Añadir persona',named('name','Nombre',row.name)+named('position','Puesto (ej. Mesero o Cocinera)',row.position)+
      field('serves_orders','Puede atender comandas',row.serves_orders??false,{type:'checkbox'})+
      field('active','Activo',row.active??true,{type:'checkbox'}),form=>{
      const data=parsed(form,{bool:['serves_orders','active']});
      return row.id?patch(ctx.api,'/staff/'+row.id,{...data,version:row.version}):post(ctx.api,'/staff',data);
    },ctx.reload);
  }
  on(ctx.host,'[data-staff]',()=>staffForm());
  on(ctx.host,'[data-staff-edit]',control=>staffForm(findRow(staff,control,'staffEdit')));
  const roleFields=(selected=[])=>roles.roles.map(row=>field('role_'+row.id,row.name,selected.includes(row.id),{type:'checkbox'})).join('');
  const roleValues=form=>roles.roles.filter(row=>form.elements['role_'+row.id]?.checked).map(row=>row.id);
  on(ctx.host,'[data-user]',()=>dialogForm('Autorizar cuenta',field('email','Correo de Google','',{type:'email',required:true})+
    field('expectedSub','Identificador verificado para correos externos')+roleFields(),form=>post(ctx.api,'/access/users',{
    email:form.elements.email.value,expectedSub:form.elements.expectedSub.value||null,roles:roleValues(form) }),ctx.reload));
  on(ctx.host,'[data-user-edit]',control=>{
    const row=findRow(users,control,'userEdit');
    return dialogForm('Editar '+row.email,field('active','Cuenta activa',row.active,{type:'checkbox',full:true})+roleFields(row.roles),
      form=>patch(ctx.api,'/access/users/'+row.id,{active:form.elements.active.checked,roles:roleValues(form)}),ctx.reload);
  });
  on(ctx.host,'[data-user-revoke]',control=>{
    const row=findRow(users,control,'userRevoke');
    return dialogForm('Revocar sesiones','<p class="full">'+esc(row.email)+' deberá volver a iniciar sesión.</p>',
      ()=>post(ctx.api,'/access/users/'+row.id+'/revoke-sessions',{}),ctx.reload,'Revocar sesiones');
  });
  on(ctx.host,'[data-role]',()=>dialogForm('Crear rol',named('id','Clave corta (ej. cocina-turno)')+named('name','Nombre')+
    Object.entries(roles.permissions).filter(([key])=>key!=='users.manage').map(([key,value])=>field('permission_'+key,value,false,{type:'checkbox'})).join(''),
    form=>post(ctx.api,'/access/roles',{id:form.elements.id.value,name:form.elements.name.value,
      permissions:Object.keys(roles.permissions).filter(key=>form.elements['permission_'+key]?.checked)}),ctx.reload));
}
const handlers={menu,compras:purchases,inventario:inventory,pos,cocina:kitchen,reservas:reservations,finanzas:finance,consultas:contact,ajustes:settings};
export function render(ctx){return handlers[ctx.key](ctx);}
