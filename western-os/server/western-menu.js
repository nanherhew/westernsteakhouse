import { audit, transaction } from './db.js';

const sauces = ['BBQ','BBQ Hot','Mango habanero','Buffalo'];
const portionsWithSauces = portions => portions.flatMap(([size,price]) =>
  sauces.map(sauce => [size+' · '+sauce,price]));

const menu = [
  { name:'Alitas', category:'Alitas y boneless', photo:'alitas',
    description:'Alitas de pollo en la salsa de tu elección.',
    variants:portionsWithSauces([['8 piezas',120],['15 piezas',230],['20 piezas',310],['25 piezas',360]]) },
  { name:'Boneless', category:'Alitas y boneless', photo:'boneless',
    description:'Boneless de pollo en la salsa de tu elección.',
    variants:portionsWithSauces([['250 g',130],['500 g',230],['750 g',310],['1 kg',360]]) },
  { name:'Tacos', category:'Tacos y quesas', photo:'tacos', description:'Tacos con doble tortilla.',
    variants:[['Asada',18],['Arrachera',20],['Tripa',18],['Chistorra',18],['Pastor',20],['Chorizo',18]] },
  { name:'Las quesas', aliases:['Quesas'], category:'Tacos y quesas', photo:'quesas',
    description:'Quesatacos con el relleno de tu elección.',
    variants:[['Al pastor',55],['Al gusto',65],['Quesa-burguer',120]] },
  { name:"Tako’Nmadre", category:'Tacos y quesas', photo:'tako-nmadre',
    description:'Platillo de la casa con pan pita, carne y queso al estilo árabe.',
    variants:[['Clásico',85],['Al gusto',100]] },
  { name:'Porterhouse', category:'Cortes', photo:'porterhouse', price:599 },
  { name:'Rib Eye', category:'Cortes', photo:'rib-eye', price:429 },
  { name:'Cowboy', category:'Cortes', photo:'cowboy', price:699 },
  { name:'New York', category:'Cortes', photo:'new-york', price:429 },
  { name:'Hamburguesas', aliases:['Hamburguesa'], category:'Hamburguesas', photo:'hamburguesas',
    variants:[['La clásica',110],['Tocino',130],['Doble Western',175],['Con boneless',165],['Hawaiana',145],['Chistorra',145],['Chorizo',145]] },
  { name:'Papa preparada', aliases:['Papas preparadas'], category:'Papas', photo:'papa-preparada',
    variants:[['Chistorra',180],['Asada',190],['Chorizo',180],['Tripa',180],['Arrachera',190],['Pastor',180]] },
  { name:'Pizzas', aliases:['Las pizzas','Pizza'], category:'Pizzas', photo:'pizzas',
    description:'Masa dorada, salsa de tomate y queso.',
    variants:[['Hawaiana',195],['Pepperoni',180],['Pastor',210],['Boneless',210]] },
  { name:'Refrescos', aliases:['Refresco'], category:'Bebidas', photo:'refrescos',
    variants:[['Coca-Cola',35],['Coca-Cola Light',35],['Sprite',35],['7Up',35],['Manzanita Sol',35],['Pepsi',35],['Topo Chico',35]] },
  { name:'Cervezas', aliases:['Cerveza'], category:'Bebidas',
    variants:[['Indio Agave',60],['Bohemia Nochebuena',60],['Modelo Especial',60],['Tecate',60],['Michelob Ultra',60]] }
];

const nameKey = name => name.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g,'');
const steakDescription = 'Corte cocinado a la parrilla sobre brasas, al punto de tu elección.';

export function importWesternMenu(db) {
  return transaction(db, () => {
    const branch = 1;
    const existing = db.prepare('SELECT id,name FROM products WHERE branch_id=?').all(branch);
    const products = new Map(existing.map(row=>[nameKey(row.name),row.id]));
    const addProduct = db.prepare(`INSERT INTO products(branch_id,name,category,description,price_cents,available,published,photo_key)
      VALUES (?,?,?,?,?,1,0,?)`);
    const updateProduct = db.prepare(`UPDATE products SET price_cents=?,photo_key=COALESCE(?,photo_key),version=version+1
      WHERE id=? AND (price_cents<>? OR photo_key<>COALESCE(?,photo_key))`);
    const getVariants = db.prepare('SELECT id,name FROM product_variants WHERE product_id=? AND active=1');
    const addVariant = db.prepare('INSERT INTO product_variants(product_id,name,price_cents,available,photo_key) VALUES (?,?,?,1,?)');
    const updateVariant = db.prepare(`UPDATE product_variants SET price_cents=?,photo_key=COALESCE(?,photo_key)
      WHERE id=? AND (price_cents IS NOT ? OR photo_key<>COALESCE(?,photo_key))`);
    const bumpVersion = db.prepare('UPDATE products SET version=version+1 WHERE id=?');
    const counts = { added:0,updated:0,variantsAdded:0,variantsUpdated:0 };

    for (const item of menu) {
      const variants = item.variants ?? [];
      const price = (item.price ?? Math.min(...variants.map(([,price])=>price))) * 100;
      const photo = item.photo ?? null;
      const names = [item.name,...(item.aliases ?? [])];
      let productId = names.map(name=>products.get(nameKey(name))).find(Boolean);
      const existed = Boolean(productId);
      let changed = false;
      if (existed) {
        changed = Boolean(updateProduct.run(price,photo,productId,price,photo).changes);
      } else {
        const description = item.description ?? (item.category==='Cortes'?steakDescription:'');
        productId = addProduct.run(branch,item.name,item.category,description,price,photo??'').lastInsertRowid;
        counts.added++;
      }

      let variantsChanged = false;
      const prior = new Map(getVariants.all(productId).map(row=>[nameKey(row.name),row.id]));
      for (const [name,price,image] of variants) {
        const cents = price * 100;
        const currentId = prior.get(nameKey(name));
        if (currentId) {
          const result = updateVariant.run(cents,image??null,currentId,cents,image??null);
          counts.variantsUpdated += result.changes;
          variantsChanged ||= Boolean(result.changes);
        } else {
          addVariant.run(productId,name,cents,image??'');
          counts.variantsAdded++;
          variantsChanged = true;
        }
      }
      if (existed && variantsChanged && !changed) bumpVersion.run(productId);
      if (existed && (changed || variantsChanged)) counts.updated++;
    }

    if (counts.added || counts.updated) audit(db,null,'import','catalog',null,counts);
    return counts;
  });
}
