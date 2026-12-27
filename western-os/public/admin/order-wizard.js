import { $,button,empty,esc,field,formMarkup,icon,money,notify,options,parsed,saleOptions,showDialog,submit,toCents } from './ui.js';
import { dinerLabel,groupOrderItems,maxDiners } from '../order-diners.js';
import { googleMapsPin } from '../order-location.js';
import { wingType,wingVariant } from '../wing-options.js';
import { deliveryPin } from './delivery-pin.js';
import { orderPhoto,orderPhotoFallback } from './order-photos.js';
import { orderPicker,readOrderLines } from './order-picker.js';
import { orderTablePlan,tableAreas,tablesInArea } from './table-plan.js';

const channels = [
  ['dine-in','Restaurante','restaurante','Elige la mesa','utensils'],
  ['delivery','Domicilio','domicilio','Ubica la entrega','truck'],
  ['pickup','Recoger','recoger','Prepara para llevar','package']
];
const methods=[['cash','Efectivo'],['card','Tarjeta'],['transfer','Transferencia']];
const choose=[['','Seleccionar…']];
const searchKey=value=>value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
const photo=url=>'<img src="'+esc(url)+'" alt="" decoding="async">';
const shownAdjustment=value=>value>0?'+'+money(value):'−'+money(-value);
const readDelivery=form=>parsed(form,{number:['delivery_zone_id'],cash:['delivery_fee_adjustment_cents']});
const emptyLocation=()=>({point:null,selection:null,autoAddress:'',autoZone:null,message:''});

function watchPhotos(host) {
  for (const image of host.querySelectorAll('img')) {
    const fallback = ()=>{
      if (image.getAttribute('src')!==orderPhotoFallback) image.src=orderPhotoFallback;
    };
    image.addEventListener('error',fallback);
    if (image.complete && !image.naturalWidth) fallback();
  }
}

function draftLine(product,fields) {
  const [item]=readOrderLines([fields]);
  const variant=product.variants?.find(row=>row.id===item.variant_id);
  const custom=item.wing_options;
  if (!custom) return {
    item, name:variant?product.name+' · '+variant.name:product.name,price_cents:variant?.price_cents??product.price_cents
  };
  const type=wingType(product.name);
  const choices=custom.sauce_variant_ids.map(id=>wingVariant(type,product.variants.find(row=>row.id===id)));
  const [first]=choices;
  const sauces=choices.map(row=>row.sauce);
  const amount=custom.amount_cents;
  const portion=amount===undefined?first.portion:null;
  const serving=custom.serving_quantity?custom.serving_quantity+' '+type.unit:'';
  return {
    item,name:[product.name,portion??money(amount),serving,sauces.join(' + ')].filter(Boolean).join(' · '),
    price_cents:amount??Math.max(...choices.map(row=>row.price_cents??product.price_cents)),
    wing_options:{...custom,portion,sauces}
  };
}

export function newOrderWizard(ctx,{products,tables,zones,staff,tableId}) {
  const draft={channel:tableId?'dine-in':'',table:tables.find(row=>row.id===tableId),delivery:{},pickup:{},
    locations:{delivery:emptyLocation(),pickup:emptyLocation()},general:{method:'cash'},items:[],diners:0};
  let area=draft.table?.area??tableAreas(tables)[0]??'';
  let search='';
  let category='';
  let requestId=crypto.randomUUID();
  let lastPayload;
  let stopMap;
  const dialog=$('#dialog');
  dialog.addEventListener('close',()=>{
    stopMap?.();
    stopMap=undefined;
  },{once:true});

  function show(title,content,back) {
    stopMap?.();
    stopMap=undefined;
    const context=title==='Tipo de pedido'?[]:[channels.find(row=>row[0]===draft.channel)?.[1],draft.table?.name].filter(Boolean).map(esc);
    const heading=context.length?'<p class="wizard-context">'+context.join(' / ')+'</p>':'';
    const nav=back?'<div class="wizard-step-head">'+button('Atrás','data-back','','chevron-left')+heading+'</div>':'';
    const host=showDialog(title,'<div class="order-wizard">'+nav+content+'</div>');
    dialog.scrollTop=0;
    const headline=$('#dialog-title');
    headline.tabIndex=-1;
    headline.focus({preventScroll:true});
    if (back) host.querySelector('[data-back]').onclick=back;
    return host;
  }

  function showTypes() {
    const host=show('Tipo de pedido','<div class="order-type-grid">'+channels.map(([id,title,image,description,glyph])=>
      '<button type="button" class="order-type" data-channel="'+id+'">'+photo('/menu-photos/'+image+'.webp')+
      '<span class="order-type-text">'+icon(glyph)+'<strong>'+title+'</strong><small>'+description+'</small></span></button>').join('')+'</div>');
    watchPhotos(host);
    host.querySelectorAll('[data-channel]').forEach(control=>control.onclick=()=>{
      draft.channel=control.dataset.channel;
      if (draft.channel!=='dine-in') draft.table=null;
      if (draft.channel==='dine-in') showTables();
      else if (draft.channel==='delivery') showMap();
      else showCatalog();
    });
  }

  function showTables() {
    const areas=tableAreas(tables);
    const host=show('Selecciona una mesa',areas.length?
      '<div class="tools order-areas">'+areas.map(name=>button(name,'data-area="'+esc(name)+'" aria-pressed="'+(name===area)+'"',name===area?'primary':'')).join('')+
        '</div><p class="secondary floor-legend"><span>Disponible</span><span>Ocupada</span></p>'+
        orderTablePlan(tablesInArea(tables,area)):
      empty('No hay mesas configuradas','Agrega las mesas en Configuración para verlas en el plano.','layout-dashboard'),showTypes);
    host.querySelectorAll('[data-area]').forEach(control=>control.onclick=()=>{
      area=control.dataset.area;showTables();
    });
    host.querySelectorAll('[data-pick-table]').forEach(control=>control.onclick=()=>{
      draft.table=tables.find(table=>table.id===Number(control.dataset.pickTable));
      showCatalog();
    });
  }

  function showMap(fromReview=false) {
    const delivery=draft.channel==='delivery';
    const location=draft.locations[draft.channel];
    const data=delivery?draft.delivery:draft.pickup;
    let point=location.point;
    let selection=location.selection;
    let pending;
    const details=()=>delivery?showDelivery(fromReview):showPickupAddress();
    const back=fromReview?(delivery?details:showReview):showTypes;
    const host=show(delivery?'Ubicación de entrega':'Ubicación de recogida',
      '<form class="delivery-map-search" role="search" data-map-search>'+
      field('q','Buscar colonia o calle en Cárdenas','',{type:'search',required:true,placeholder:'Ej. Pueblo Nuevo'})+
      '<button class="btn" type="submit" disabled>Buscar</button></form>'+
      '<p class="secondary wizard-instruction delivery-search-status" data-search-status role="status"></p>'+
      '<ul class="delivery-search-results" data-search-results aria-label="Ubicaciones encontradas"></ul>'+
      '<p class="secondary wizard-instruction">Toca el mapa o arrastra el pin al punto exacto.</p>'+
      '<div class="delivery-map" data-delivery-map aria-label="Mapa para marcar la ubicación"></div>'+
      '<p class="form-help" data-map-status role="status"></p>'+
      '<div class="tools wizard-tools">'+button('Usar centro del mapa','data-map-center disabled')+
      button('No, capturar dirección manual','data-map-skip')+
      button('Usar esta ubicación','data-map-next'+(point?'':' disabled'),'primary')+'</div>',back);
    const next=host.querySelector('[data-map-next]');
    next.onclick=async()=>{
      const chosen=point;
      const selectedResult=selection;
      const controller=new AbortController();
      pending=controller;
      next.disabled=true;
      next.textContent='Buscando dirección…';
      let suggestion=selectedResult;
      if(!suggestion?.address || suggestion.approximate) {
        try {
          const query=new URLSearchParams({lat:chosen[0],lng:chosen[1]});
          const { place }=await ctx.api('/delivery-map/reverse?'+query,{signal:controller.signal});
          if(place?.address) suggestion=place;
        } catch { /* A confirmed pin can still be used with a manually entered address. */ }
      }
      if(controller.signal.aborted) return;
      pending=undefined;
      next.disabled=false;
      next.textContent='Usar esta ubicación';
      if(chosen!==point) return;
      const keepAddress=data.address && data.address!==location.autoAddress;
      if(!keepAddress) {
        data.address=suggestion?.address??'';
        location.autoAddress=data.address;
      }
      if(delivery && (!data.delivery_zone_id || data.delivery_zone_id===location.autoZone)) {
        const zone=zones.find(row=>row.id===suggestion?.zone_id)??zones.find(row=>row.id===selectedResult?.zone_id);
        data.delivery_zone_id=zone?.id;
        location.autoZone=zone?.id;
      }
      location.point=chosen;
      location.selection=selectedResult;
      location.message=keepAddress?'':suggestion?.address?
        (suggestion.approximate?'Dirección aproximada. Revisa la calle y completa el número.':'Revisa la dirección sugerida antes de guardar.'):
        'El mapa guardó el pin. Captura la calle y el número para completar la dirección.';
      details();
    };
    host.querySelector('[data-map-skip]').onclick=()=>{
      location.point=null;
      location.selection=null;
      location.message='';
      details();
    };
    const dispose=deliveryPin(host,{point,
      lookup:(query,signal)=>ctx.api('/delivery-map/search?'+new URLSearchParams({q:query}),{signal}),
      onPick:(position,place)=>{
        point=position;
        selection=place;
        next.disabled=Boolean(pending);
      }
    });
    stopMap=()=>{pending?.abort();dispose();};
  }

  function pinLink(point) {
    return point?'<p class="full"><a href="'+esc(googleMapsPin(...point))+'" target="_blank" rel="noopener noreferrer">Abrir el pin en Google Maps</a></p>':'';
  }

  function addressHint(location) {
    return location.message?'<p class="full secondary wizard-instruction">'+esc(location.message)+'</p>':'';
  }

  function showPickupAddress() {
    const location=draft.locations.pickup;
    const fields=field('address','Dirección de recogida',draft.pickup.address,{full:true})+addressHint(location)+pinLink(location.point);
    const host=show('Dirección de recogida',formMarkup(fields,'Guardar ubicación'),showReview);
    submit(host.querySelector('form'),form=>{
      draft.pickup=parsed(form);
    },showReview);
  }

  function showDelivery(fromReview=false) {
    const data=draft.delivery;
    const location=draft.locations.delivery;
    const fields=field('delivery_zone_id','Zona de entrega',data.delivery_zone_id,{required:true,full:true,list:[
      ...choose,...zones.map(row=>[row.id,row.name+' · '+money(row.fee_cents)])
    ]})+
      field('delivery_fee_adjustment_cents','Ajuste de envío (MXN)',data.delivery_fee_adjustment_cents===undefined?'':data.delivery_fee_adjustment_cents/100,
        {type:'number',step:.01,max:1_000_000,full:true,placeholder:'0.00'})+
      '<p class="full secondary wizard-instruction">Usa un importe positivo para sumar o negativo para restar.</p>'+
      '<p class="full secondary wizard-instruction" data-fee-preview aria-live="polite"></p>'+
      field('address','Calle y número',data.address,{required:true,full:true})+addressHint(location)+
      field('contact_name','Nombre del cliente',data.contact_name,{required:true})+field('phone','Teléfono',data.phone,{type:'tel',required:true})+
      field('delivery_reference','Referencias de entrega',data.delivery_reference,{full:true,placeholder:'Entre calles, portón o número interior'})+
      (location.point?pinLink(location.point):field('delivery_map_url','Enlace de Google Maps (opcional)',data.delivery_map_url,{type:'url',full:true}))+
      (fromReview?'<div class="full">'+button('Cambiar punto en el mapa','data-open-map')+'</div>':'');
    const host=show('Datos de entrega',(!zones.length?'<p class="wizard-instruction">Configura una zona de entrega con tarifa para guardar el pedido.</p>':'')+
      formMarkup(fields,'Ver platillos'),()=>{
        if (fromReview) showReview();
        else {
          draft.delivery={...data,...readDelivery(host.querySelector('form'))};
          showMap();
        }
      });
    const form=host.querySelector('form');
    const openMap=host.querySelector('[data-open-map]');
    if(openMap) openMap.onclick=()=>{draft.delivery={...data,...readDelivery(form)};showMap(true);};
    const controls=form.elements;
    const zoneControl=controls.delivery_zone_id;
    const adjustment=controls.delivery_fee_adjustment_cents;
    function previewFee() {
      const zone=zones.find(row=>row.id===Number(zoneControl.value));
      adjustment.min=zone ? -zone.fee_cents/100 : '';
      adjustment.max=zone ? (100_000_000-zone.fee_cents)/100 : 1_000_000;
      const preview=host.querySelector('[data-fee-preview]');
      const fee=(zone?.fee_cents??0)+toCents(adjustment.value);
      preview.textContent=zone && fee>=0 ? 'Tarifa de colonia '+money(zone.fee_cents)+' · Envío del pedido '+money(fee) : '';
    }
    zoneControl.addEventListener('change',previewFee);
    adjustment.addEventListener('input',previewFee);
    previewFee();
    submit(form,readDelivery,values=>{
      draft.delivery={...data,...values};
      if (fromReview) showReview();
      else showCatalog();
    });
  }

  function beforeCatalog() {
    if (draft.channel==='dine-in') return showTables();
    if (draft.channel==='delivery') return showDelivery();
    return showTypes();
  }

  function showCatalog(fromReview=false,assigned=0) {
    const categories=[...new Set(products.map(row=>row.category))];
    const host=show(assigned?'Platillos para '+dinerLabel(assigned):'Elige un platillo',
      '<div class="wizard-catalog-tools">'+field('dish_search','Buscar platillo',search,{type:'search',placeholder:'Nombre del platillo'})+
      '<label class="field"><span>Categoría</span><select data-pick-category>'+options([['','Todas'],...categories.map(value=>[value,value])],category)+'</select></label></div>'+
      '<div data-dish-catalog></div>'+(draft.items.length?'<div class="tools wizard-tools">'+button('Revisar pedido','data-review','primary','receipt')+'</div>':''),
      fromReview?showReview:beforeCatalog);
    const catalog=host.querySelector('[data-dish-catalog]');
    function draw() {
      const filtered=products.filter(row=>(!category||row.category===category)&&searchKey(row.name).includes(searchKey(search.trim())));
      catalog.innerHTML=filtered.length?'<div class="dish-card-grid">'+filtered.map(row=>{
        const available=saleOptions(row).length;
        return '<button type="button" class="dish-card" data-dish="'+row.id+'"'+(available?'':' disabled')+'>'+
          photo(orderPhoto(row))+'<span><strong>'+esc(row.name)+'</strong>'+(available?'':'<small>Agotado</small>')+'</span></button>';
      }).join('')+'</div>':empty('No encontramos platillos','Prueba con otra categoría o nombre.','search');
      watchPhotos(catalog);
    }
    host.querySelector('[name=dish_search]').oninput=event=>{search=event.target.value;draw();};
    host.querySelector('[data-pick-category]').onchange=event=>{category=event.target.value;draw();};
    catalog.onclick=event=>{
      const control=event.target.closest('[data-dish]');
      if (control&&!control.disabled) showDish(products.find(row=>row.id===Number(control.dataset.dish)),{fromReview,assigned});
    };
    const review=host.querySelector('[data-review]');
    if (review) review.onclick=showReview;
    draw();
  }

  function showDish(product,{fromReview=false,assigned=0,index}={}) {
    const old=draft.items[index];
    const restored=old?{...old.item,id:'draft-partida',name:old.name,price_cents:old.price_cents,wing_options:old.wing_options}:null;
    const picker=orderPicker([product],restored?[restored]:[]);
    const diners=Math.max(draft.diners,assigned);
    const dinerOptions=[['',dinerLabel(null)],...Array.from({length:diners},(_,position)=>[position+1,dinerLabel(position+1)])];
    const initialVariant=product.variants?.find(row=>row.id===restored?.variant_id);
    const fields='<div class="full wizard-dish-frame">'+photo(orderPhoto(product,initialVariant))+'</div>'+
      '<div class="full wizard-dish-fields" data-lines><div class="input-line">'+
      picker.render(restored??{product_id:product.id},{fixedProduct:true})+'</div></div>'+
      (diners?field('diner_number','Asignar a',old?.item.diner_number??assigned,{list:dinerOptions,full:true}):'');
    const host=show(product.name,formMarkup(fields,old?'Actualizar platillo':'Agregar al pedido'),
      old?showReview:()=>showCatalog(fromReview,assigned));
    picker.wire(host);
    watchPhotos(host);
    const variant=host.querySelector('select[name="variant_id"]');
    if (variant) {
      const image=host.querySelector('.wizard-dish-frame img');
      variant.addEventListener('change',()=>{
        image.src=orderPhoto(product,product.variants.find(row=>row.id===Number(variant.value)));
      });
    }
    submit(host.querySelector('form'),form=>{
      const values=parsed(form);
      const line=draftLine(product,values);
      if (line.item.diner_number>1&&!draft.diners) {
        for (const entry of draft.items) entry.item.diner_number=1;
      }
      draft.diners=Math.max(draft.diners,line.item.diner_number??0);
      if (old) draft.items[index]=line;
      else draft.items.push(line);
    },showReview);
  }

  function showReview() {
    const zone=draft.channel==='delivery'?zones.find(row=>row.id===draft.delivery.delivery_zone_id):null;
    const adjustment=zone?(draft.delivery.delivery_fee_adjustment_cents??0):0;
    const fee=(zone?.fee_cents??0)+adjustment;
    const total=draft.items.reduce((sum,row)=>sum+row.price_cents*row.item.quantity,fee);
    const beforeReview=()=>showCatalog();
    const grouped=groupOrderItems(draft.items.map((row,index)=>({...row,index,diner_number:row.item.diner_number})));
    const list=grouped.map(([diner,items])=>'<section class="wizard-review-group">'+
      (draft.diners?'<h3>'+esc(dinerLabel(diner))+'</h3>':'')+items.map(row=>
        '<div class="wizard-review-row"><div><strong>'+row.item.quantity+' × '+esc(row.name)+'</strong>'+
        (row.item.notes?'<p class="secondary">'+esc(row.item.notes)+'</p>':'')+'</div>'+
        '<b>'+money(row.item.quantity*row.price_cents)+'</b><div class="wizard-row-actions">'+
        button('Editar','data-edit-line="'+row.index+'"','small')+
        button('Quitar','data-remove-line="'+row.index+'"','small')+'</div></div>').join('')+'</section>').join('');
    const customer=draft.channel==='delivery'?'<div class="full wizard-delivery-summary">'+
      '<div><strong>'+esc(draft.delivery.address)+'</strong><p class="secondary">'+
      esc(zone?.name??'')+(draft.delivery.contact_name?' · '+esc(draft.delivery.contact_name):'')+'</p></div>'+
      button('Editar entrega','data-edit-delivery','small')+'</div>':
      field('contact_name','Nombre del cliente (opcional)',draft.general.contact_name)+field('phone','Teléfono (opcional)',draft.general.phone,{type:'tel'});
    const pickup=draft.channel==='pickup'?'<div class="full wizard-delivery-summary">'+
      '<div>'+esc(draft.pickup.address||'Ubicación de recogida opcional')+'</div>'+
      button(draft.locations.pickup.point||draft.pickup.address?'Cambiar ubicación':'Añadir ubicación','data-pickup-map','small')+'</div>':'';
    const fields='<div class="full">'+(list||empty('El pedido está vacío','Agrega al menos un platillo.','utensils'))+
        '<div class="tools wizard-review-tools">'+button('Agregar algo más','data-more','','plus')+
        (draft.items.length&&draft.diners<maxDiners?button('Agregar para otro cliente','data-other','','users'):'')+'</div>'+
        '<div class="wizard-total">'+(zone?'<span>Envío '+money(fee)+(adjustment?' ('+shownAdjustment(adjustment)+')':'')+'</span>':'')+
        '<strong>Total estimado '+money(total)+'</strong></div></div>'+customer+pickup+
      field('method','Método previsto',draft.general.method,{list:methods,required:true})+
      field('attendant_id','Mesero',draft.general.attendant_id,{list:[['','Sin asignar'],...staff.map(row=>[row.id,row.name])]})+
      field('notes','Notas del pedido',draft.general.notes,{type:'textarea',full:true});
    const host=show('Confirmar pedido',formMarkup(fields,'Guardar pedido'),()=>{
      saveReviewDraft();beforeReview();
    });
    const form=host.querySelector('form');
    form.querySelector('[type=submit]').disabled=!draft.items.length;
    function saveReviewDraft() {
      draft.general={...draft.general,...parsed(form,{number:['attendant_id'],nullable:['attendant_id']})};
    }
    function changeStep(button,action) {
      if (button) button.onclick=()=>{saveReviewDraft();action(button);};
    }
    for (const control of host.querySelectorAll('[data-edit-line]')) changeStep(control,element=>{
      const index=Number(element.dataset.editLine);
      const product=products.find(row=>row.id===draft.items[index].item.product_id);
      showDish(product,{index});
    });
    for (const control of host.querySelectorAll('[data-remove-line]')) changeStep(control,element=>{
      draft.items.splice(Number(element.dataset.removeLine),1);
      showReview();
    });
    changeStep(host.querySelector('[data-more]'),()=>showCatalog(true));
    changeStep(host.querySelector('[data-other]'),()=>showCatalog(true,Math.max(2,draft.diners+1)));
    changeStep(host.querySelector('[data-edit-delivery]'),()=>showDelivery(true));
    changeStep(host.querySelector('[data-pickup-map]'),()=>showMap(true));
    submit(form,async()=>{
      saveReviewDraft();
      const location=draft.locations[draft.channel];
      const address=location?draft[draft.channel]:{};
      const payload={...draft.general,...address,channel:draft.channel,table_id:draft.table?.id??null,
        expected_delivery_fee_cents:zone?.fee_cents,expected_total_cents:total,
        delivery_map_url:location?.point?googleMapsPin(...location.point):address.delivery_map_url,
        items:draft.items.map(row=>row.item)};
      const key=JSON.stringify(payload);
      if (lastPayload&&lastPayload!==key) requestId=crypto.randomUUID();
      lastPayload=key;
      return ctx.api('/orders',{method:'POST',data:{...payload,request_id:requestId}});
    },result=>{
      dialog.close();
      notify('Pedido #'+result.id+' guardado');
      return ctx.reload();
    });
  }

  if (draft.table) showCatalog();
  else showTypes();
}
