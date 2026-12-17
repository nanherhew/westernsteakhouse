const photographs=new Map([
  ['alitas','alitas'],['boneless','boneless'],['cowboy','cowboy'],['hamburguesas','hamburguesas'],
  ['hamburguesa','hamburguesas'],['newyork','new-york'],['papapreparada','papa-preparada'],
  ['papaspreparadas','papa-preparada'],['pizzas','pizzas'],['pizza','pizzas'],['laspizzas','pizzas'],
  ['porterhouse','porterhouse'],['lasquesas','quesas'],['quesas','quesas'],['refrescos','refrescos'],
  ['refresco','refrescos'],['ribeye','rib-eye'],['tacos','tacos'],['takonmadre','tako-nmadre'],
  ['cervezas','cervezas'],['cerveza','cervezas'],['cortes','cortes'],['corte','cortes'],
  ['aguasfrescas','aguas-frescas'],['aguasnaturales','aguas-frescas'],['papasfritas','papas-fritas'],
  ['papasalafrancesa','papas-fritas']
]);
const photoKey = name=>name.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g,'');

const drinkPhotos = new Map([
  ['cocacolalight','coca-cola-light'],['cocacola','coca-cola'],['sprite','sprite'],['pepsi','pepsi'],
  ['manzanitasol','manzanita-sol'],['manzanita','manzanita-sol'],['fresca','fresca'],['mirinda','mirinda'],
  ['sevenup','seven-up'],['7up','seven-up'],['topochicomineral','topo-chico-mineral'],['topochico','topo-chico-mineral'],
  ['aguamineraltopochico','topo-chico-mineral'],['topochiconaranja','topo-chico-naranja'],['topochiconaranjada','topo-chico-naranja'],
  ['aguanatural','agua-natural'],['jugokids','jugo-kids'],['victoria','victoria'],['coronita','coronita'],
  ['tecateoriginal','tecate-original'],['tecate','tecate-original'],['indioagave','indio-agave'],
  ['bohemianochebuena','noche-buena'],['nochebuena','noche-buena'],['michelobultra','michelob-ultra'],
  ['modeloespecial','modelo-especial'],['modelo','modelo-especial'],['senzao','senzao'],['fanta','fanta'],
  ['fantanaranja','fanta'],['ameyal','ameyal']
]);
const drinkKey = name=>photoKey(name).replace(/\d+ml$/,'');
const drinkGroups = new Set(['refrescos','refresco','cervezas','cerveza','bebidas']);

export function orderPhoto(product,variant) {
  const name = photoKey(product.name);
  const category = photoKey(product.category);
  const selectedDrink = variant && (drinkGroups.has(name) || drinkGroups.has(category)) && drinkPhotos.get(drinkKey(variant.name));
  const drink = selectedDrink || drinkPhotos.get(drinkKey(product.name));
  if (drink) return '/menu-photos/bebidas/'+drink+'.webp';
  const variantPhoto = ['quesas','lasquesas'].includes(name) && variant && photoKey(variant.name)==='quesaburguer' ? 'quesa-burguer' : null;
  return '/menu-photos/'+(variantPhoto??photographs.get(name)??photographs.get(category)??'restaurante')+'.webp';
}
