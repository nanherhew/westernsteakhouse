import { $,badge,button,dialogForm,empty,esc,field,formMarkup,head,metric,money,numeric,panel,parsed,percent,showDialog,submit,table } from './ui.js';

export const units=[['kg','Kilogramo'],['g','Gramo'],['l','Litro'],['ml','Mililitro'],['piece','Pieza'],['box','Caja'],['pack','Paquete'],['portion','Porción']];
const waste=[['none','Sin merma'],['cleaning','Limpieza'],['thawing','Descongelación'],['cooking','Cocción'],['waste','Desperdicio'],['expired','Caducidad'],['other','Otro']];
const basis=[['net','Peso aprovechable'],['gross','Peso bruto']];
const classification=[['food','Alimento'],['other','Empaque / complemento']];
const num=(name,title,value='',step='any',min=0,max)=>field(name,title,value,{type:'number',required:true,min,max,step});
const cash=(name,title,value=0)=>num(name,title,value/100,.01);
const pct=(name,title,value=0)=>num(name,title,value/100,.01,0,99.99);
const selection=(name,title,value,list)=>field(name,title,value,{list,required:true});
const percentBody=(data,names)=>{for(const key of names) data[key]=Math.round(data[key]*100);return data;};
const formResult = items => '<div class="result-grid">'+items.map(([key,value])=>metric(key,value)).join('')+'</div>';
const formatTime=value=>value?.slice(0,16).replace(' ',' ') || '—';
const draftNumber=(key,title,value,step='any',min=0,max)=>field(key,title,value??'',{type:'number',min,max,step});
const draftMoney=(key,title,value)=>draftNumber(key,title,value==null?'':value/100,.01);
const draftPercent=(key,title,value,min=0)=>draftNumber(key,title,value==null?'':value/100,.01,min,99.99);
const draftSelect=(key,title,value,list)=>field(key,title,value??'',{list:[['','Por definir'],...list]});
const draftValue=(value,scale=1)=>value===''?null:scale===100?Math.round(Number(value)*100):Number(value);
const draftHelp='<p class="full form-help">Puedes dejar campos por definir. Al guardar verás cuáles faltan para los cálculos.</p>';
const warningList=warnings=>warnings?.length?'<div class="full" role="status"><strong>Datos por completar</strong><ul>'+
  warnings.map(message=>'<li>'+esc(message)+'</li>').join('')+'</ul></div>':'';
function draftFormData(form,{ numbers=[],scaled=[],nullable=[] }={}) {
  const data=parsed(form);
  for (const key of numbers) data[key]=draftValue(data[key]);
  for (const key of scaled) data[key]=draftValue(data[key],100);
  for (const key of nullable) if (data[key]==='') data[key]=null;
  return data;
}

function ingredientDialog(ctx,row={}) {
  const settings=field('name','Nombre',row.name,{required:true})+field('category','Categoría',row.category)+
    field('brand','Marca',row.brand)+field('supplier','Proveedor de referencia',row.supplier)+field('barcode','Código de barras',row.barcode)+
    field('presentation','Presentación comercial',row.presentation)+draftMoney('purchase_cents','Costo de compra antes de impuestos (MXN)',row.purchase_cents)+
    draftNumber('purchase_quantity','Cantidad comprada',row.purchase_quantity,'any',.000001)+
    draftSelect('purchase_unit','Unidad de compra',row.purchase_unit,units)+draftSelect('unit','Unidad de consumo',row.unit,units)+
    field('conversion_factor','Factor explícito, si aplica',row.conversion_factor ?? '',{type:'number',min:.000001,step:'any'})+
    draftPercent('waste_bps','Merma (%)',row.id?row.waste_bps:0)+selection('waste_reason','Motivo de merma',row.waste_reason || 'none',waste)+
    draftPercent('tax_bps','Impuesto de referencia (%)',row.id?row.tax_bps:0)+draftNumber('min_stock','Existencia mínima',row.id?row.min_stock:0)+
    field('purchased_on','Fecha de compra',row.purchased_on,{type:'date'})+
    field('notes','Notas',row.notes,{type:'textarea',full:true})+draftHelp+warningList(row.warnings);
  dialogForm(row.id?'Editar ingrediente':'Nuevo ingrediente',settings,form=>{
    const data=draftFormData(form,{numbers:['purchase_quantity','conversion_factor','min_stock'],
      scaled:['purchase_cents','waste_bps','tax_bps'],nullable:['unit','purchase_unit','purchased_on']});
    if (row.id) data.version=row.version;
    return ctx.api('/costs/ingredients'+(row.id?'/'+row.id:''),{method:row.id?'PATCH':'POST',data});
  },ctx.reload);
}
async function ingredientHistory(ctx,row) {
  const prices=await ctx.api('/costs/ingredients/'+row.id+'/prices');
  showDialog('Historial de '+row.name,table(['Compra','Cantidad','Costo','Merma','Origen'],
    prices.map(price=>[esc(price.purchased_on),numeric(price.purchase_quantity)+' '+esc(price.purchase_unit),money(price.purchase_cents),percent(price.waste_bps===null?null:price.waste_bps/100),
      esc({purchase:'Compra registrada',initial:'Alta inicial','manual-update':'Ajuste manual'}[price.source] || price.source)])));
}

async function listAll(ctx,path) {
  const first=await ctx.api(path+'?limit=100');
  const data=[...first.data];
  for(let page=2;data.length<first.total;page+=1) {
    const following=await ctx.api(path+'?limit=100&page='+page);
    if(!following.data.length) break;
    data.push(...following.data);
  }
  return data;
}
export { listAll };

function lineEditor(title,rows,render) {
  return '<div class="line-editor"><h3>'+esc(title)+'</h3><div data-lines>'+rows.map(render).join('')+'</div>'+
    button('Agregar partida','data-add','','plus')+'</div>';
}
function wireLines(host,render) {
  const container=host.querySelector('[data-lines]');
  host.querySelector('[data-add]').onclick=()=>{
    container.insertAdjacentHTML('beforeend',render({}));
    container.lastElementChild.querySelector('input,select')?.focus();
  };
  container.addEventListener('click',event=>{
    const control=event.target.closest('[data-remove]');
    if (control) control.closest('.input-line').remove();
  });
}
function lineValues(form) {
  return [...form.querySelectorAll('.input-line')].map(line=>Object.fromEntries([...line.querySelectorAll('input,select')].map(control=>[control.name,control.value])));
}

async function recipeDialog(ctx,row={}) {
  const [ingredients,recipes]=await Promise.all([listAll(ctx,'/costs/ingredients'),listAll(ctx,'/costs/recipes')]);
  const components=[['','Seleccionar…'],...ingredients.map(item=>['i:'+item.id,item.name+(item.unit?' · '+item.unit:'')]),
    ...recipes.filter(item=>item.kind==='prep' && item.id!==row.id).map(item=>['r:'+item.id,item.name+' · subreceta'])];
  const renderLine=entry=>'<div class="input-line">'+field('component','Ingrediente o subreceta',
    entry.ingredient_id?'i:'+entry.ingredient_id:entry.child_recipe_id?'r:'+entry.child_recipe_id:'',{list:components})+
    draftNumber('quantity','Cantidad',entry.quantity,'any',.000001)+draftSelect('unit','Unidad',entry.unit,units)+
    draftSelect('basis','Base',entry.basis===undefined?'net':entry.basis,basis)+
    draftSelect('classification','Tipo de costo',entry.classification===undefined?'food':entry.classification,classification)+
    button('Quitar partida','data-remove','danger')+'</div>';
  const markup=field('name','Nombre',row.name,{required:true})+field('category','Categoría',row.category)+
    selection('kind','Tipo',row.kind || 'product',[['product','Platillo'],['prep','Subreceta']])+draftNumber('portions','Rendimiento en porciones',row.portions,'any',.000001)+
    draftMoney('sale_cents','Precio de referencia con impuestos (MXN)',row.sale_cents)+draftPercent('tax_bps','Impuesto de venta (%)',row.id?row.tax_bps:0)+
    draftMoney('extras_cents','Complementarios por lote (MXN)',row.id?row.extras_cents:0)+draftMoney('variable_cents','Otros variables por porción (MXN)',row.id?row.variable_cents:0)+
    draftPercent('target_bps','Margen objetivo (%)',row.id?row.target_bps:3000)+draftPercent('food_target_bps','Food cost objetivo (%)',row.id?row.food_target_bps:3000,.01)+
    field('description','Descripción',row.description,{full:true})+field('instructions','Preparación',row.instructions,{type:'textarea',full:true})+
    field('notes','Notas internas',row.notes,{type:'textarea',full:true})+
    draftHelp+warningList(row.warnings)+lineEditor('Partidas',row.items?.length?row.items:[{}],renderLine);
  const host=showDialog(row.id?'Editar receta':'Nueva receta',formMarkup(markup));
  const form=host.querySelector('form');
  wireLines(host,renderLine);
  host.addEventListener('change',event=>{
    if(event.target.name!=='component') return;
    const line=event.target.closest('.input-line');
    const [kind,value]=event.target.value.split(':');
    if(kind==='r'){line.querySelector('[name=unit]').value='portion';line.querySelector('[name=basis]').value='net';}
    if(kind==='i') line.querySelector('[name=unit]').value=ingredients.find(item=>item.id===Number(value))?.unit || '';
  });
  submit(form,formElement=>{
    const data=draftFormData(formElement,{numbers:['portions'],
      scaled:['sale_cents','extras_cents','variable_cents','tax_bps','target_bps','food_target_bps']});
    for (const key of ['component','quantity','unit','basis','classification']) delete data[key];
    data.items=lineValues(formElement).filter(entry=>entry.component||entry.quantity||entry.unit).map(entry=>{
      const [kind,value]=entry.component.split(':');
      return { ingredient_id:kind==='i'?Number(value):null,child_recipe_id:kind==='r'?Number(value):null,
        unit:entry.unit||null,basis:entry.basis||null,classification:entry.classification||null,quantity:draftValue(entry.quantity) };
    });
    if(row.id) data.version=row.version;
    return ctx.api('/costs/recipes'+(row.id?'/'+row.id:''),{method:row.id?'PATCH':'POST',data});
  },()=>{$('#dialog').close();return ctx.reload();});
}

function recipeDetail(ctx,row) {
  const m=row.metrics;
  const body=warningList(row.warnings)+formResult([['Precio de referencia',money(m.sale_cents)],['Ingreso sin impuesto',money(m.net_cents)],['Costo directo',money(m.direct_cents)],
    ['Utilidad bruta',money(m.gross_profit_cents)],['Margen bruto',percent(m.gross_margin_pct)],['Food cost',percent(m.food_cost_pct)],
    ['Markup',percent(m.markup_pct)],['Contribución',money(m.contribution_cents)],['Margen de contribución',percent(m.contribution_pct)],
    ['Precio neto por food cost',money(m.suggested_by_food_cents)],['Precio neto por margen',money(m.suggested_by_margin_cents)]])+
    panel('Composición del lote',table(['Partida','Cantidad','Costo'],row.items.map(item=>[esc(item.name),numeric(item.quantity)+' '+esc(item.unit),money(item.cost_cents)])))+
    (row.instructions?panel('Preparación','<p>'+esc(row.instructions)+'</p>'):'')+
    '<div class="tools">'+button('Ver versiones','data-versions')+button('Imprimir ficha','data-print','','file-text')+'</div>';
  const host=showDialog(row.name,body);
  host.querySelector('[data-print]').onclick=()=>window.print();
  host.querySelector('[data-versions]').onclick=async()=>{
    try{
      const versions=await ctx.api('/costs/recipes/'+row.id+'/versions');
      showDialog('Versiones de '+row.name,table(['Versión','Fecha','Costo al guardar','Margen al guardar'],
        versions.map(version=>[version.version,esc(formatTime(version.created_at)),money(version.snapshot.metrics.direct_cents),percent(version.snapshot.metrics.gross_margin_pct)])));
    }catch(error){host.textContent=error.message;}
  };
}

function simulator(host,fields,request,render) {
  host.innerHTML=formMarkup(fields,'Calcular')+'<div data-results aria-live="polite"></div>';
  submit(host.querySelector('form'),request,result=>{host.querySelector('[data-results]').innerHTML=render(result);});
}
function calculator(ctx,host) {
  simulator(host,cash('purchase_cents','Costo de compra (MXN)',45000)+num('purchase_quantity','Cantidad comprada',2.5,'any',.000001)+
    selection('purchase_unit','Unidad de compra','kg',units)+selection('unit','Unidad de referencia','g',units)+
    field('conversion_factor','Factor explícito, si aplica','',{type:'number',min:.000001,step:'any'})+
    pct('waste_bps','Merma (%)')+num('used','Cantidad utilizada',150,'any',.000001)+selection('used_unit','Unidad utilizada','g',units)+
    selection('basis','Base de la porción','net',basis)+cash('extras_cents','Complementarios (MXN)'),
  form=>ctx.api('/costs/calculator',{method:'POST',data:percentBody(parsed(form,{number:['purchase_quantity','conversion_factor','waste_bps','used'],
    cash:['purchase_cents','extras_cents'],nullable:['conversion_factor']}),['waste_bps'])}),
  row=>formResult([['Cantidad bruta',numeric(row.gross)],['Cantidad aprovechable',numeric(row.usable)],
    ['Costo unitario aprovechable','$'+numeric(row.unit_cents/100)],['Costo ingrediente',money(row.ingredient_cents)],['Costo total',money(row.total_cents)]]));
}
async function promotions(ctx,host) {
  const recipes=(await listAll(ctx,'/costs/recipes')).filter(row=>row.kind==='product');
  if(!recipes.length){host.innerHTML=empty('Crea un platillo primero','El simulador utiliza el precio y costo vigentes de una receta.');return;}
  simulator(host,selection('recipe_id','Platillo',recipes[0].id,recipes.map(row=>[row.id,row.name]))+
    num('quantity','Unidades servidas',2,1,1)+num('pay_quantity','Unidades cobradas',1,1)+pct('discount_bps','Descuento (%)')+
    cash('discount_cents','Descuento adicional (MXN)')+cash('extras_cents','Costo extra (MXN)'),
  form=>ctx.api('/costs/promotions',{method:'POST',data:percentBody(parsed(form,{
    number:['recipe_id','quantity','pay_quantity','discount_bps'],cash:['discount_cents','extras_cents']}),['discount_bps'])}),
  row=>formResult([['Precio regular',money(row.normal_cents)],['Precio promocional',money(row.promotion_cents)],['Costo directo',money(row.cost_cents)],
    ['Utilidad',money(row.profit_cents)],['Margen',percent(row.margin_pct)],['Diferencia',money(row.difference_cents)]])+
    (row.loss?'<p class="form-error">La promoción genera una pérdida con estos parámetros.</p>':''));
}
function estimate(ctx,host,isBuffet) {
  const line=isBuffet?()=>'<div class="input-line">'+field('component','Componente','',{required:true})+
    cash('component_cost','Precio de compra (MXN)')+num('gross_grams','Gramos comprados','','any',.000001)+num('served_grams','Gramos por servicio','','any',.000001)+pct('waste_bps','Merma (%)')+button('Quitar','data-remove','danger')+'</div>':
    ()=>'<div class="input-line">'+field('component','Componente','',{required:true})+cash('component_cost','Costo unitario (MXN)')+
      num('amount','Cantidad',1,'any',.000001)+button('Quitar','data-remove','danger')+'</div>';
  const common=num('guests','Comensales',1,1,1)+cash('price_cents','Precio por persona (MXN)')+cash('fixed_cents','Costos fijos (MXN)');
  const specific=isBuffet?num('rounds','Rondas',1,1,1)+pct('target_bps','Margen objetivo (%)',3000)+
    num('low','Consumo bajo por ronda',2,'any',.000001)+num('medium','Consumo medio por ronda',3,'any',.000001)+num('high','Consumo alto por ronda',4,'any',.000001):
    cash('deposit_cents','Anticipo (MXN)');
  simulator(host,common+specific+lineEditor('Componentes',[{}],line),form=>{
    const parts=lineValues(form);
    const data=parsed(form,{number:['guests','target_bps','rounds','low','medium','high'],cash:['price_cents','fixed_cents','deposit_cents']});
    if(isBuffet){
      data.target_bps=Math.round(data.target_bps*100);
      data.consumption=[data.low,data.medium,data.high];
      data.components=parts.map(row=>({name:row.component,price_cents:Math.round(Number(row.component_cost)*100),gross_grams:Number(row.gross_grams),
        served_grams:Number(row.served_grams),waste_bps:Math.round(Number(row.waste_bps)*100)}));
    }else{
      data.rows=parts.map(row=>({name:row.component,cost_cents:Math.round(Number(row.component_cost)*100),amount:Number(row.amount)}));
    }
    return ctx.api('/costs/'+(isBuffet?'buffet':'event-estimate'),{method:'POST',data});
  },result=>isBuffet?formResult([['Consumo máximo por ronda',numeric(result.maximum_portions_per_guest_per_round)]])+
    table(['Escenario','Costo','Costo por persona','Ingreso','Utilidad','Margen','Componentes'],result.outcomes.map((outcome,index)=>[
      ['Bajo','Medio','Alto'][index],money(outcome.cost_cents),money(outcome.cost_per_guest_cents),money(outcome.revenue_cents),money(outcome.profit_cents),percent(outcome.margin_pct),outcome.components.map(row=>esc(row.name)+' '+numeric(row.grams)+' g').join('<br>')])):
    formResult([['Venta estimada',money(result.total_cents)],['Costo',money(result.cost_cents)],['Costo por persona',money(result.cost_per_guest_cents)],
      ['Saldo',money(result.remaining_cents)],['Utilidad',money(result.profit_cents)],['Margen',percent(result.margin_pct)]]));
  wireLines(host,line);
}
const tabs=[['ingredients','Ingredientes'],['recipes','Recetas'],['calc','Gramaje'],['promo','Promociones'],['buffet','Buffet'],['event','Paquetes y eventos']];
let current='ingredients';
let filter='';
export async function render(ctx) {
  if(ctx.query.has('new')) current='ingredients';
  const write=ctx.can('costs.write');
  ctx.host.innerHTML=head('Costos y recetas','Controla insumos, rendimiento y precios de referencia.',
    write && (current==='ingredients'||current==='recipes')?button(current==='ingredients'?'Nuevo ingrediente':'Nueva receta','id="new-cost"','primary','plus'):'','WESTERN COST MANAGER')+
    '<div class="tabs" role="tablist" aria-label="Costos">'+tabs.map(([key,label])=>'<button type="button" role="tab" aria-controls="cost-panel" id="cost-tab-'+key+'" aria-selected="'+(current===key)+'" tabindex="'+(current===key?0:-1)+'" data-tab="'+key+'">'+label+'</button>').join('')+
    '</div><section class="panel" id="cost-panel" role="tabpanel" aria-labelledby="cost-tab-'+current+'"></section>';
  const container=$('#cost-panel');
  const controls=[...ctx.host.querySelectorAll('[data-tab]')];
  for(const [index,control] of controls.entries()){
    control.onclick=()=>{current=control.dataset.tab;filter='';ctx.reload();};
    control.onkeydown=event=>{
      const next={ ArrowRight:(index+1)%controls.length,ArrowLeft:(index+controls.length-1)%controls.length,Home:0,End:controls.length-1 }[event.key];
      if(next===undefined)return;
      event.preventDefault();
      controls[next].focus();
    };
  }
  const add=$('#new-cost');
  if(add) add.onclick=()=>current==='ingredients'?ingredientDialog(ctx):recipeDialog(ctx).catch(error=>showDialog('Recetas',esc(error.message)));
  if(current==='calc') return calculator(ctx,container);
  if(current==='promo') return promotions(ctx,container);
  if(current==='buffet'||current==='event') return estimate(ctx,container,current==='buffet');
  const kind=current;
  container.innerHTML='<div class="tools">'+field('filter','Filtrar por nombre o categoría',filter,{type:'search'})+'</div><div data-cost-list></div>';
  const list=container.querySelector('[data-cost-list]');
  let seq=0,timer;
  async function draw(page=1) {
    const stamp=++seq;
    const value=await ctx.api('/costs/'+kind+'?'+new URLSearchParams({q:filter,page,limit:15}));
    if(!ctx.active()||seq!==stamp) return;
    const edit=row=>write?button('Editar','data-edit="'+row.id+'"','small'):'';
    list.innerHTML=(kind==='ingredients'
      ?table(['Ingrediente','Categoría','Compra','Costo aprovechable','Rendimiento','Acciones'],value.data.map(row=>[
          esc(row.name)+warningList(row.warnings),esc(row.category),money(row.purchase_cents)+'<br><span class="secondary">'+numeric(row.purchase_quantity)+' '+esc(row.purchase_unit)+'</span>',
          row.net_unit_cents===null?'—':'$'+numeric(row.net_unit_cents/100)+' / '+esc(row.unit),percent(row.yield_pct),
          button('Historial','data-detail="'+row.id+'"','small')+edit(row)
        ]),'Todavía no hay ingredientes')
      :table(['Receta','Tipo','Costo directo','Precio','Margen bruto','Acciones'],value.data.map(row=>[
          esc(row.name)+(row.warnings?.length?'<br>'+badge('Datos por completar','warning'):''),badge(row.kind==='prep'?'Subreceta':'Platillo'),money(row.metrics.direct_cents),money(row.sale_cents),
          badge(percent(row.metrics.gross_margin_pct),row.metrics.below_target?'warning':''),button('Ficha','data-detail="'+row.id+'"','small')+edit(row)
        ]),'Todavía no hay recetas'))+
      '<div class="tools"><span class="secondary">'+value.total+' registros</span>'+
      (page>1?button('Anterior','data-page="'+(page-1)+'"','small'):'')+
      (page*value.limit<value.total?button('Siguiente','data-page="'+(page+1)+'"','small'):'')+'</div>';
    list.onclick=event=>{
      const control=event.target.closest('button'); if(!control)return;
      const row=value.data.find(record=>record.id===Number(control.dataset.edit || control.dataset.detail));
      if(control.dataset.page) draw(Number(control.dataset.page)).catch(error=>{if(ctx.active()) list.textContent=error.message;});
      else if(control.dataset.edit && row) kind==='ingredients'?ingredientDialog(ctx,row):recipeDialog(ctx,row).catch(error=>showDialog('Receta',esc(error.message)));
      else if(row) kind==='ingredients'?ingredientHistory(ctx,row).catch(error=>showDialog('Historial',esc(error.message))):recipeDetail(ctx,row);
    };
  }
  container.querySelector('input').oninput=event=>{
    filter=event.target.value;
    clearTimeout(timer);
    timer=setTimeout(()=>draw().catch(error=>{if(ctx.active()) list.textContent=error.message;}),220);
  };
  await draw();
  if(ctx.query.has('new') && write && ctx.active()) {
    history.replaceState(null,'','#costos');
    ingredientDialog(ctx);
  }
  return ()=>clearTimeout(timer);
}
