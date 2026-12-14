const $ = selector => document.querySelector(selector);
export { $ };
export const esc = (value='') => String(value ?? '').replace(/[&<>"']/g,character=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[character]);
export const icon = name => '<svg class="icon" aria-hidden="true"><use href="/vendor/icons.svg#'+esc(name)+'"></use></svg>';
const currency = new Intl.NumberFormat('es-MX',{ style:'currency',currency:'MXN' });
const numberFormat=new Intl.NumberFormat('es-MX',{maximumFractionDigits:6});
export const money = cents => cents===null || cents===undefined ? '—' : currency.format(cents/100);
export const numeric = value => value===null || value===undefined ? '—' : numberFormat.format(value);
export const percent = value => value===null || value===undefined ? '—' : numeric(value)+' %';
export const mxDay = ()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Mexico_City'}).format(new Date());
export const toCents = value => Math.round(Number(value)*100);
export const menuPhoto = row => row.photo_path ?
  '<img class="menu-photo" src="'+esc(row.photo_path)+'" alt="Foto representativa de '+esc(row.photo_name??row.name)+'" loading="lazy" decoding="async">' : '';
export function saleOptions(product) {
  if (!product.available) return [];
  if (!product.variants?.length) return [{
    key:String(product.id), product_id:product.id, name:product.name, price_cents:product.price_cents,photo_path:product.photo_path
  }];
  return product.variants.filter(row=>row.available).map(row=>({
    key:product.id+':'+row.id, product_id:product.id, variant_id:row.id, variant_name:row.name,
    name:product.name+' · '+row.name, price_cents:row.price_cents??product.price_cents,
    photo_path:row.photo_path??product.photo_path,photo_name:row.photo_path?product.name+' · '+row.name:product.name
  }));
}
export const stateText = {
  pending:'Pendiente',accepted:'Aceptado',preparing:'En preparación',ready:'Listo',delivered:'Entregado',closed:'Cerrado',
  cancelled:'Cancelado',confirmed:'Confirmada',declined:'Rechazada',reviewed:'Revisada',
  cash:'Efectivo',card:'Tarjeta',transfer:'Transferencia',other:'Otro',pickup:'Para recoger',delivery:'Domicilio',
  'dine-in':'En restaurante',event:'Evento',income:'Ingreso',expense:'Egreso',purchase:'Compra',sale:'Consumo por venta',count:'Conteo'
};
export const labelState = key => stateText[key] || key;
export const badge = (value,tone='') => '<span class="badge '+esc(tone)+'">'+esc(value)+'</span>';
export const button = (title,attributes='',look='',name='') => '<button type="button" class="btn '+look+'" '+attributes+'>'+ (name?icon(name):'')+esc(title)+'</button>';
export const link = (title,href,name,look='') => '<a class="btn '+look+'" href="'+esc(href)+'">'+(name?icon(name):'')+esc(title)+'</a>';
export const empty = (title,body='',name='inbox') => '<div class="empty"><div>'+icon(name)+'<strong>'+esc(title)+'</strong>'+esc(body)+'</div></div>';
export const head = (title,desc='',tools='',section='') => '<div class="page-head"><div>'+(section?'<p class="eyebrow">'+esc(section)+'</p>':'')+'<h1>'+esc(title)+'</h1>'+(desc?'<p>'+esc(desc)+'</p>':'')+'</div><div class="tools">'+tools+'</div></div>';
export const panel = (title,body,subtitle='') => '<section class="panel">'+(title?'<div class="panel-title"><div><h2>'+esc(title)+'</h2>'+(subtitle?'<p>'+esc(subtitle)+'</p>':'')+'</div></div>':'')+body+'</section>';
export const metric = (title,value,note='',name='') => '<article class="metric"><div class="metric-top">'+esc(title)+(name?icon(name):'')+'</div><strong>'+esc(value)+'</strong>'+(note?'<p>'+esc(note)+'</p>':'')+'</article>';
export function table(columns,rows,emptyTitle='Sin registros') {
  if (!rows.length) return empty(emptyTitle);
  return '<div class="table-wrap"><table class="table" data-mobile="cards"><thead><tr>'+columns.map(column=>'<th scope="col">'+esc(column)+'</th>').join('')+'</tr></thead><tbody>'+
    rows.map(row=>'<tr>'+row.map((cell,index)=>'<td data-label="'+esc(columns[index])+'">'+cell+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
}
export function options(list, selected) {
  return list.map(([value,caption])=>'<option value="'+esc(value)+'"'+(String(value)===String(selected ?? '')?' selected':'')+'>'+esc(caption)+'</option>').join('');
}
export function field(name,caption,value='',settings={}) {
  const { type='text',required=false, full=false,list, min,max,step,placeholder='' }=settings;
  const attributes=' name="'+esc(name)+'"'+(required?' required':'')+(min!==undefined?' min="'+min+'"':'')+(max!==undefined?' max="'+max+'"':'')+
    (step!==undefined?' step="'+step+'"':'')+(placeholder?' placeholder="'+esc(placeholder)+'"':'');
  let control;
  if (list) control='<select '+attributes+'>'+options(list,value)+'</select>';
  else if (type==='textarea') control='<textarea '+attributes+'>'+esc(value)+'</textarea>';
  else if (type==='checkbox') control='<input type="checkbox" '+attributes+(value?' checked':'')+'>';
  else control='<input type="'+esc(type)+'" value="'+esc(value)+'" '+attributes+'>';
  if (type==='checkbox') return '<label class="field check '+(full?'full':'')+'">'+control+'<span>'+esc(caption)+'</span></label>';
  return '<label class="field '+(full?'full':'')+'"><span>'+esc(caption)+'</span>'+control+'</label>';
}
export const formMarkup=(fields,action='Guardar')=>'<form class="form"><div class="form-grid">'+fields+'</div><p class="form-error" role="alert"></p><div class="form-actions"><button class="btn primary" type="submit">'+esc(action)+'</button></div></form>';
export function parsed(form,{number=[],cash=[],bool=[],nullable=[],map={}}={}) {
  const values=Object.fromEntries(new FormData(form));
  for (const key of number) if (key in values) values[key]=Number(values[key]);
  for (const key of cash) if (key in values) values[key]=toCents(values[key]);
  for (const key of bool) values[key]=Boolean(values[key]);
  for (const key of nullable) values[key]=values[key]==='' || values[key]===0 || values[key]===undefined?null:values[key];
  for (const [from,to] of Object.entries(map)) {
    values[to]=values[from];
    delete values[from];
  }
  return values;
}
let toastTimer;
export function notify(message) {
  const toast=$('#toast');
  toast.textContent=message;
  toast.hidden=false;
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>{toast.hidden=true;},3500);
}
export function showDialog(title,content) {
  const dialog=$('#dialog');
  $('#dialog-title').textContent=title;
  $('#dialog-content').innerHTML=content;
  if (!dialog.open) dialog.showModal();
  return $('#dialog-content');
}
export function submit(form,save,done) {
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    const control=form.querySelector('[type=submit]');
    const error=form.querySelector('.form-error');
    control.disabled=true;
    error.textContent='';
    try {
      const result=await save(form);
      if (done) await done(result);
    } catch(exception) {
      error.textContent=exception.message || 'La operación no se completó.';
    } finally { control.disabled=false; }
  });
}
export function dialogForm(title,fields,save,done,action='Guardar') {
  const host=showDialog(title,formMarkup(fields,action));
  const form=host.querySelector('form');
  submit(form,save,async result=>{
    $('#dialog').close();
    notify('Cambios guardados');
    if (done) await done(result);
  });
  return form;
}
export function tableFilter(host,callback,placeholder='Buscar por nombre…') {
  const input=host.querySelector('[data-filter]');
  if (!input) return;
  input.placeholder=placeholder;
  let timer;
  input.addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(()=>callback(input.value),220);});
}
