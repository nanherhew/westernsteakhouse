import { audit, transaction } from './db.js';

const sauces = ['BBQ','BBQ Hot','Mango habanero','Buffalo'];
const portionsWithSauces = portions => portions.flatMap(([size,price]) =>
  sauces.map(sauce => [size+' · '+sauce,price]));

const menu = [
  { name:'Alitas', category:'Alitas y boneless',
    description:'Alitas de pollo en la salsa de tu elección.',
    variants:portionsWithSauces([['8 piezas',135],['15 piezas',245],['20 piezas',330],['25 piezas',390]]) },
  { name:'Boneless', category:'Alitas y boneless',
    description:'Boneless de pollo en la salsa de tu elección.',
    variants:portionsWithSauces([['250 g',140],['500 g',245],['750 g',330],['1 kg',390]]) },
  { name:'Tacos', category:'Tacos y quesas', description:'Tacos con doble tortilla.',
    variants:[['Asada',19],['Arrachera',22],['Tripa',20],['Chistorra',20],['Pastor',22],['Chorizo',20]] },
  { name:'Las quesas', aliases:['Quesas'], category:'Tacos y quesas',
    description:'Quesatacos con el relleno de tu elección.',
    variants:[['Al pastor',60,['Quesa al pastor']],['Al gusto',70,['Quesa al gusto']],['Quesa-burguer',130]] },
  { name:"Tako’Nmadre", aliases:['Takonmadre'], category:'Tacos y quesas',
    description:'Platillo de la casa con pan pita, carne y queso al estilo árabe.',
    variants:[['Clásico',90,['Takonmadre clásico']],['Al gusto',110,['Takonmadre al gusto']]] },
  { name:'Porterhouse', category:'Cortes', price:639 },
  { name:'Rib Eye', category:'Cortes', price:459 },
  { name:'Cowboy', category:'Cortes', price:749 },
  { name:'New York', category:'Cortes', price:459 },
  { name:'Hamburguesas', aliases:['Hamburguesa'], category:'Hamburguesas',
    variants:[['La clásica',115],['Tocino',140],['Doble Western',190],['Con boneless',175],['Hawaiana',155],['Chistorra',155],['Chorizo',155]] },
  { name:'Papa preparada', aliases:['Papas preparadas'], category:'Papas',
    variants:[['Chistorra',175,['Papa de chistorra']],['Asada',180,['Papa de asada']],
      ['Chorizo argentino',175,['Chorizo','Papa de chorizo argentino']],['Tripa',175,['Papa de tripa']],
      ['Arrachera',200,['Papa de arrachera']],['Pastor',160,['Papa de pastor']]] },
  { name:'Pizzas', aliases:['Las pizzas','Pizza'], category:'Pizzas',
    description:'Masa dorada, salsa de tomate y queso.',
    variants:[['Hawaiana',205],['Pepperoni',195],['Pastor',225],['Boneless',225]] },
  { name:'Refrescos', aliases:['Refresco'], category:'Bebidas',
    defaults:[['Coca-Cola',35],['Coca-Cola Light',35],['Sprite',35],['Pepsi',35]],
    variants:[['Manzanita 355 ml',38,['Manzanita','Manzanita Sol','Manzanita Sol 355 ml']],['Fresca 355 ml',38,['Fresca']],
      ['Mirinda 355 ml',38,['Mirinda']],['Seven Up 355 ml',38,['7Up','7Up 355 ml','Seven Up']],
      ['Topo Chico mineral',45,['Topo Chico','Agua mineral Topo Chico']],['Topo Chico naranja',45],
      ['Agua natural',25],['Jugo Kids 300 ml',25,['Jugo Kids']]] },
  { name:'Cervezas', aliases:['Cerveza'], category:'Bebidas',
    variants:[['Victoria 210 ml',38,['Victoria']],['Coronita 250 ml',38,['Coronita']],
      ['Tecate Original',60,['Tecate']],['Indio Agave 355 ml',60,['Indio Agave']],['Bohemia Noche Buena',60],
      ['Michelob Ultra 355 ml',60,['Michelob Ultra']],['Modelo Especial',70]] }
];

const nameKey = name => name.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g,'');
const steakDescription = 'Corte cocinado a la parrilla sobre brasas, al punto de tu elección.';
const lowestPrice = variants => Math.min(...variants.map(row=>row.price_cents));
const derivedBase = (product,variants) => !variants.length ||
  variants.every(row=>row.price_cents!==null) && product.price_cents===lowestPrice(variants);

export function importWesternMenu(db,{ pricesOnly=false }={}) {
  return transaction(db, () => {
    const branch = 1;
    const existing = db.prepare('SELECT id,name,price_cents FROM products WHERE branch_id=?').all(branch);
    const products = new Map(existing.map(row=>[nameKey(row.name),row]));
    const addProduct = db.prepare(`INSERT INTO products(branch_id,name,category,description,price_cents,available,published)
      VALUES (?,?,?,?,?,1,0)`);
    const updateProduct = db.prepare('UPDATE products SET price_cents=?,version=version+1 WHERE id=? AND price_cents<>?');
    const getVariants = db.prepare('SELECT id,name,price_cents FROM product_variants WHERE product_id=? AND active=1 ORDER BY id');
    const addVariant = db.prepare('INSERT INTO product_variants(product_id,name,price_cents,available) VALUES (?,?,?,1)');
    const updateVariant = db.prepare('UPDATE product_variants SET name=?,price_cents=? WHERE id=? AND (name IS NOT ? OR price_cents IS NOT ?)');
    const bumpVersion = db.prepare('UPDATE products SET version=version+1 WHERE id=?');
    const counts = { added:0,updated:0,variantsAdded:0,variantsUpdated:0 };

    for (const item of menu) {
      const variants = [...(pricesOnly?[]:item.defaults??[]),...(item.variants??[])];
      const price = (item.price ?? Math.min(...variants.map(([,price])=>price))) * 100;
      const names = [item.name,...(item.aliases ?? [])];
      const product = names.map(name=>products.get(nameKey(name))).find(Boolean);
      let productId = product?.id;
      if (!product) {
        const description = item.description ?? (item.category==='Cortes'?steakDescription:'');
        productId = addProduct.run(branch,item.name,item.category,description,price).lastInsertRowid;
        counts.added++;
      }

      let variantsChanged = false;
      const before = getVariants.all(productId);
      const byName = new Map(before.map(row=>[nameKey(row.name),row.id]));
      const exactNames = new Map(before.map(row=>[row.name.toLowerCase(),row.id]));
      for (const [name,price,aliases=[]] of variants) {
        const cents = price * 100;
        const currentId = exactNames.get(name.toLowerCase()) ??
          [name,...aliases].map(alias=>byName.get(nameKey(alias))).find(Boolean);
        if (currentId) {
          const result = updateVariant.run(name,cents,currentId,name,cents);
          counts.variantsUpdated += result.changes;
          variantsChanged ||= Boolean(result.changes);
        } else {
          addVariant.run(productId,name,cents);
          counts.variantsAdded++;
          variantsChanged = true;
        }
      }
      if (product) {
        let base = price;
        if (pricesOnly && item.variants) base = derivedBase(product,before) ?
          lowestPrice(getVariants.all(productId)) : product.price_cents;
        const changed = Boolean(updateProduct.run(base,productId,base).changes);
        if (variantsChanged && !changed) bumpVersion.run(productId);
        if (changed || variantsChanged) counts.updated++;
      }
    }

    if (counts.added || counts.updated) audit(db,null,'import','catalog',null,counts);
    return counts;
  });
}
