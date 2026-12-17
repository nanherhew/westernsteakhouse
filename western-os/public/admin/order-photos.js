const photographs=new Map([
  ['alitas','alitas'],['boneless','boneless'],['cowboy','cowboy'],['hamburguesas','hamburguesas'],
  ['hamburguesa','hamburguesas'],['newyork','new-york'],['papapreparada','papa-preparada'],
  ['papaspreparadas','papa-preparada'],['pizzas','pizzas'],['pizza','pizzas'],['laspizzas','pizzas'],
  ['porterhouse','porterhouse'],['lasquesas','quesas'],['quesas','quesas'],['refrescos','refrescos'],
  ['refresco','refrescos'],['ribeye','rib-eye'],['tacos','tacos'],['takonmadre','tako-nmadre'],
  ['cervezas','cervezas'],['cerveza','cervezas']
]);
const photoKey = name=>name.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g,'');

export const orderPhoto = product => '/menu-photos/'+
  (photographs.get(photoKey(product.name))??photographs.get(photoKey(product.category))??'restaurante')+'.webp';
