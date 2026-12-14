import { esc,field,money } from './ui.js';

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
      field('quantity','Cantidad',item.quantity??1,{type:'number',step:1,min:1,required:true})+
      field('notes','Nota de la partida',item.notes);
  }

  function wire(host) {
    const lines=host.querySelector('[data-lines]');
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
  return {available:active.length>0,render,wire};
}

export const readOrderLines=rows=>rows.map(row=>({
  line_id:Number(row.line_id)||undefined,
  product_id:Number(row.product_id),variant_id:Number(row.variant_id)||null,
  quantity:Number(row.quantity),notes:row.notes
}));
