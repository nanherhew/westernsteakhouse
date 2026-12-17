import { esc,field,money } from './ui.js';

const orderIds = ids => ids.sort((a,b)=>a-b);

export function renderWingChoices(type,pairs,prior,selection={}) {
  const previous = prior?.wing_options;
  const previousIds = previous?.sauce_variant_ids ?? (prior?.variant_id?[prior.variant_id]:[]);
  const historical = (previous?.sauces??[]).map((sauce,index)=>({
    id:previousIds[index],sauce,portion:previous.portion,price_cents:prior.price_cents
  })).filter(pair=>!pairs.some(candidate=>candidate.id===pair.id));
  const all = [...pairs,...historical];
  const mode = selection.mode ?? (previous?.amount_cents!==undefined?'amount':'portion');
  const amountMode = mode==='amount';
  const portion = selection.portion ?? previous?.portion ?? all.find(pair=>previousIds.includes(pair.id))?.portion ?? '';
  const amount = selection.amount ?? (previous?.amount_cents===undefined?'':previous.amount_cents/100);
  const serving = selection.serving ?? previous?.serving_quantity ?? '';
  const portions = [...new Set(all.map(pair=>pair.portion).filter(Boolean))];
  const choices = amountMode ? all : all.filter(pair=>pair.portion===portion);
  const bySauce = new Map();
  for (const pair of choices) {
    if (!bySauce.has(pair.sauce) || previousIds.includes(pair.id)) bySauce.set(pair.sauce,pair);
  }
  const sauces = bySauce.size ? '<fieldset class="order-sauces"><legend>Salsas</legend><div class="order-sauce-options">'+
    [...bySauce.values()].map(pair=>{
      const selected = selection.sauces ? selection.sauces.includes(pair.sauce) : previousIds.includes(pair.id);
      return '<label class="field check"><input type="checkbox" data-sauce-id="'+pair.id+'" data-sauce-name="'+esc(pair.sauce)+
        '" data-sauce-price="'+pair.price_cents+'"'+(selected?' checked':'')+'><span>'+esc(pair.sauce)+'</span></label>';
    }).join('')+'</div></fieldset>' : '';
  return '<div class="order-portion" data-wing-picker'+(prior&&previous?.amount_cents===undefined?
    ' data-saved-ids="'+orderIds([...previousIds]).join(',')+'" data-saved-price="'+prior.price_cents+'"':'')+'>'+
    field('wing_mode','Forma de pedir',mode,{list:[['portion','Por presentación'],['amount','Por importe']],full:true})+
    (amountMode ?
      field('wing_amount','Importe (MXN)',amount,{type:'number',min:0.01,max:1000000,step:.01,required:true})+
      field('wing_serving',type.label+' para Cocina (opcional)',serving,{type:'number',min:1,max:100000,step:1}) :
      field('portion',type.label,portion,{list:[['','Seleccionar…'],...portions.map(label=>[label,label])],required:true,full:true}))+
    sauces+'<input type="hidden" name="variant_id"><input type="hidden" name="wing_selection">'+
    '<p class="secondary order-line-price" data-line-price></p></div>';
}

export function wingPickerValues(area) {
  return {
    mode:area.querySelector('[name=wing_mode]').value,
    portion:area.querySelector('[name=portion]')?.value,
    amount:area.querySelector('[name=wing_amount]')?.value,
    serving:area.querySelector('[name=wing_serving]')?.value,
    sauces:[...area.querySelectorAll('[data-sauce-id]:checked')].map(control=>control.dataset.sauceName)
  };
}

export function updateWingPicker(area) {
  const picker = area.querySelector('[data-wing-picker]');
  const line = area.closest('.input-line');
  const quantity = line.querySelector('[name=quantity]');
  const amountMode = picker?.querySelector('[name=wing_mode]').value==='amount';
  quantity.readOnly=amountMode;
  if (amountMode) {
    line.dataset.portionQuantity ??= quantity.value;
    quantity.value=1;
  } else if (line.dataset.portionQuantity!==undefined) {
    quantity.value=line.dataset.portionQuantity;
    delete line.dataset.portionQuantity;
  }
  if (!picker) return;
  const inputs = [...picker.querySelectorAll('[data-sauce-id]')];
  const checked = inputs.filter(control=>control.checked);
  inputs[0]?.setCustomValidity(checked.length?'':'Elige al menos una salsa.');
  const ids = orderIds(checked.map(control=>Number(control.dataset.sauceId)));
  const amount = picker.querySelector('[name=wing_amount]')?.value;
  const serving = picker.querySelector('[name=wing_serving]')?.value;
  const hasDetails = amountMode||ids.length>1;
  const value = {sauce_variant_ids:ids,amount_cents:amountMode?Math.round(Number(amount)*100):undefined,
    serving_quantity:serving?Number(serving):undefined};
  picker.querySelector('[name=variant_id]').value=amountMode?'':ids[0]??'';
  picker.querySelector('[name=wing_selection]').value=hasDetails?JSON.stringify(value):'';
  const saved = picker.dataset.savedIds===ids.join(',') && ids.length>0;
  let cents;
  if (amountMode) cents=value.amount_cents||undefined;
  else if (saved) cents=Number(picker.dataset.savedPrice);
  else if (checked.length) cents=Math.max(...checked.map(control=>Number(control.dataset.saucePrice)));
  picker.querySelector('[data-line-price]').textContent=money(cents);
}
