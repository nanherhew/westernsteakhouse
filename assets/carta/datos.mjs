// La carta gráfica de Western. null indica que la casa confirma el precio.
export const sauces = ['BBQ','BBQ Hot','Mango habanero','Buffalo'];
const meats = ['Asada','Arrachera','Chistorra','Chorizo','Tripa','Pastor'];
export const groups = [
  ['hamburguesas','Hamburguesas','Carne de sirloin a la parrilla',[
    ['Clásica',115,'El sabor de la casa con jugosa carne de sirloin.'],
    ['Tocino',140,'Con crujiente tocino ahumado.'],
    ['Doble Western',180,'Doble carne para los grandes apetitos.'],
    ['Con boneless',165,'Sirloin y bocados crujientes de pollo.'],
    ['Hawaiana',150,'Una combinación de sabores dulces y salados.'],
    ['Chistorra',155,'Sirloin con el sabor especiado de la chistorra.'],
    ['Chorizo',150,'Con el sazón inconfundible del chorizo.']
  ]],
  ['boneless','Boneless','Bocados crujientes de pollo. Elige una o varias salsas.',[['Boneless',null,'',[[ '250 g',140 ],['500 g',250],['750 g',330],['1 kg',390]]]]],
  ['alitas','Alitas','Elige cuántas piezas y tus salsas favoritas.',[['Alitas',null,'',[['8 piezas',135],['15 piezas',245],['20 piezas',330],['25 piezas',390]]]]],
  ['cortes','Cortes','Sobre brasas, al término que tú elijas.',[
    ['New York',null,'De textura firme y sabor intenso.'],
    ['Rib Eye',null,'Su marmoleo le aporta suavidad y jugosidad.'],
    ['Cowboy',null,'Un imponente rib eye con hueso y sabor al carbón.'],
    ['Porterhouse',null,'La suavidad del filete y el carácter del New York.']
  ]],
  ['pizzas','Pizzas','Masa dorada, salsa de tomate y abundante queso fundido.',[
    ['Pepperoni',195,'Generosas rebanadas de pepperoni sobre queso fundido.'],
    ['Hawaiana',205,'La clásica combinación de jamón y piña.'],
    ['Pastor',225,'Todo el sabor de nuestros tacos al pastor.'],
    ['Boneless',225,'Bocados de pollo sobre una cama de queso.']
  ]],
  ['tacos','Tacos','Doble tortilla y el sazón de la casa. Precio por taco.',meats.map((name,i)=>[name,[19,22,20,20,20,22][i]])],
  ['quesas','Las quesas','Tortilla y abundante queso fundido.',[
    ['Al pastor',60],['Proteína a elección',70,'Elige tu carne.',meats.map(name=>[name,70])],
    ['Quesa-burguer',130,'Hamburguesa y queso en una sola mordida.']
  ]],
  ['takonmadre','Takon’madre','El de la casa, con pan pita.',[
    ['De la casa',90],['Proteína a elección',110,'Elige tu carne.',meats.map(name=>[name,110])]
  ]],
  ['papas','Papa preparada','Elige tu proteína.', ['Chistorra','Asada','Chorizo','Pastor','Arrachera'].map(name=>[name,null])],
  ['refrescos','Refrescos','', ['Coca-Cola','Coca-Cola Light','Topo Chico mineral','Topo Chico naranja','Senzao','Fanta','Ameyal','Agua natural'].map(name=>[name,null])],
  ['aguas','Aguas frescas','', ['Jamaica','Horchata','Maracuyá'].map(name=>[name,null])],
  ['cervezas','Cervezas','Solo para mayores de edad.', ['Indio Agave','Modelo','Coronita','Victoria','Michelob Ultra'].map(name=>[name,null])]
];
export const dishes = groups.flatMap(([group,category,,rows])=>rows.map(([name,price,description='',options])=>({
  group,category,name,price,description,options,
  key:group+'/'+name, wing:['alitas','boneless'].includes(group)
})));
