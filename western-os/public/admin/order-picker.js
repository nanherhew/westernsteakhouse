import { button,esc,field,money } from './ui.js';
import { dinerLabel,maxDiners } from '../order-diners.js';

const portionTypes = new Map([
  ['alitas',['Piezas',/^\d+\s*(?:piezas?|pzas?)$/i]],
  ['boneless',['Gramos',/^\d+\s*(?:g|gr|kg)$/i]]
]);
const choose=['','Seleccionar…'];
const namedSelect=(name,label,value,list)=>field(name,label,value,{list:[choose,...list],required:true});
const hidden=(name,value='')=>'<input type="hidden" name="'+name+'" value="'+esc(value)+'">';
const price=cents=>'<p class="secondary order-line-price" data-line-price>'+esc(money(cents))+'</p>';

export function orderPicker(products, original=[]) {
  const catalog=new Map(products.map(product=>[String(product.id),product]));
  const originals=new Map(original.map(item=>[String(item.id),item]));
  const active=products.filter(product=>product.available &&
    (!product.variants?.length || product.variants.some(variant=>variant.available)));
  const productOptions=active.map(product=>[product.id,product.name]);
  let separate=original.some(item=>item.diner_number!=null);
  let dinerCount=Math.max(2,...original.map(item=>item.diner_number??0));
  const dinerOptions=()=>[['',dinerLabel(null)],...Array.from({length:dinerCount},(_,index)=>[index+1,dinerLabel(index+1)])];
  const dinerField=value=>separate?field('diner_number','Asignar a',value,{list:dinerOptions(),full:true}):'';

  function dinerControls() {
    return '<div class="full diner-controls"><label class="field check"><input type="checkbox" data-separate-diners'+
      (separate?' checked':'')+'><span>Separar platillos por cliente</span></label>'+
      '<div class="tools" data-diner-tools'+(separate?'':' hidden')+'>'+
      button('Agregar cliente','data-add-diner')+'<span class="secondary" data-diner-count role="status"></span></div></div>';
  }

  function choices(productId, prior, selection={}) {
    if (!productId) return '';
    const product=catalog.get(String(productId));
    const same=String(prior?.product_id)===String(productId);
    const selected=String(selection.variant ?? (same ? prior.variant_id ?? 'base' : ''));
    const nameKey=product?.name.toLowerCase().trim();
    const variants=(product?.available ? product.variants ?? [] : []).filter(variant=>variant.available);
    if (same && prior.variant_id && !variants.some(variant=>variant.id===prior.variant_id)) {
      variants.push({id:prior.variant_id,name:prior.name.split(' · ').slice(1).join(' · ')||prior.name,price_cents:prior.price_cents});
    }
    const unitPrice=id=>same && String(prior.variant_id ?? 'base')===String(id)
      ? prior.price_cents : variants.find(row=>String(row.id)===String(id))?.price_cents ?? product?.price_cents;
    if (!variants.length) return hidden('variant_id')+price(unitPrice('base'));

    const portionType=portionTypes.get(nameKey);
    const pairs=variants.map(variant=>{
      const [portion,sauce,...extra]=variant.name.split(/\s*·\s*/);
      return {id:variant.id,portion,sauce,extra};
    });
    const legacyBase=same && !prior.variant_id;
    if (!legacyBase && portionType && pairs.every(pair=>portionType[1].test(pair.portion) && pair.sauce && !pair.extra.length)) {
      const chosen=pairs.find(pair=>String(pair.id)===selected);
      const portion=selection.portion ?? chosen?.portion ?? '';
      const withPortion=pairs.filter(pair=>pair.portion===portion);
      const pick=withPortion.find(pair=>pair.sauce===chosen?.sauce);
      const amounts=[...new Set(pairs.map(pair=>pair.portion))].map(amount=>[amount,amount]);
      const sauces=withPortion.map(pair=>[pair.id,pair.sauce]);
      return '<div class="order-portion">'+namedSelect('portion',portionType[0],portion,amounts)+
        namedSelect('variant_id','Salsa',pick?.id,sauces)+(pick?price(unitPrice(pick.id)):price())+'</div>';
    }
    const label=nameKey==='tacos'?'Tipo de taco':'Variante';
    const options=variants.map(variant=>[variant.id,variant.name+' · '+money(unitPrice(variant.id))]);
    if (legacyBase) options.unshift(['base','Sin variante (pedido original)']);
    return namedSelect('variant_id',label,selected,options);
  }

  function render(item) {
    const productOptionsForRow=[...productOptions];
    if (item.product_id && !active.some(product=>product.id===item.product_id)) {
      productOptionsForRow.push([item.product_id,catalog.get(String(item.product_id))?.name ?? item.name.split(' · ')[0]]);
    }
    return hidden('line_id',item.id)+
      '<div class="full">'+namedSelect('product_id','Platillo',item.product_id,productOptionsForRow)+'</div>'+
      '<div class="full order-choices" data-order-choices>'+choices(item.product_id,item)+'</div>'+
      '<div class="full diner-choice" data-diner-choice>'+dinerField(item.diner_number)+'</div>'+
      field('quantity','Cantidad',item.quantity??1,{type:'number',step:1,min:1,required:true})+
      field('notes','Nota de la partida',item.notes);
  }

  function wire(host) {
    const lines=host.querySelector('[data-lines]');
    const mode=host.querySelector('[data-separate-diners]');
    const dinerTools=host.querySelector('[data-diner-tools]');
    const addDiner=host.querySelector('[data-add-diner]');
    function refreshDiners() {
      dinerTools.hidden=!separate;
      addDiner.disabled=dinerCount>=maxDiners;
      host.querySelector('[data-diner-count]').textContent=dinerCount+' clientes';
      for (const area of lines.querySelectorAll('[data-diner-choice]')) {
        const current=area.querySelector('select');
        const selected=current?.value??area.dataset.previousDiner;
        area.dataset.previousDiner=selected??'';
        area.innerHTML=dinerField(selected);
      }
    }
    mode.onchange=()=>{
      separate=mode.checked;
      refreshDiners();
    };
    addDiner.onclick=()=>{
      dinerCount++;
      refreshDiners();
    };
    refreshDiners();
    const settle=area=>{
      const portion=area.querySelector('[name=portion]');
      if (portion) area.querySelector('[name=variant_id]').disabled=!portion.value;
    };
    lines.querySelectorAll('[data-order-choices]').forEach(settle);
    lines.onchange=({target})=>{
      if (!['product_id','portion','variant_id'].includes(target.name)) return;
      const line=target.closest('.input-line');
      const area=line.querySelector('[data-order-choices]');
      const prior=originals.get(line.querySelector('[name=line_id]').value);
      const product=line.querySelector('[name=product_id]').value;
      if (target.name==='product_id') {
        area.innerHTML=choices(product,prior);
      } else if (target.name==='portion' || area.querySelector('[name=portion]')) {
        const portion=area.querySelector('[name=portion]').value;
        const variant=area.querySelector('[name=variant_id]').value;
        area.innerHTML=choices(product,prior,{portion,variant});
        if (portion || target.name==='portion') area.querySelector('[name='+target.name+']').focus();
      }
      settle(area);
    };
  }
  return {available:active.length>0,render,dinerControls,wire};
}

export const readOrderLines=rows=>rows.map(row=>({
  line_id:Number(row.line_id)||undefined,
  product_id:Number(row.product_id),variant_id:Number(row.variant_id)||null,
  quantity:Number(row.quantity),notes:row.notes,diner_number:Number(row.diner_number)||null
}));
