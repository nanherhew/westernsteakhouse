import {publishedMenu} from '../server/orders.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { importWesternMenu } from '../server/western-menu.js';
import { harness } from './harness.js';

test('carga la carta una sola vez, guarda los cuatro cortes por separado y aplica el precio elegido', async t => {
  const app = await harness();
  t.after(app.close);
  const { call } = await app.login();
  const before = await call('/products','POST',{
    name:'Tacos',category:'Tacos de la casa',description:'Descripción propia',price_cents:2500,available:true,published:false,
    variants:[{ name:'Asada',price_cents:2500 }]
  });
  assert.equal(before.status,201);
  const existingVariant = app.db.prepare('SELECT id FROM product_variants WHERE product_id=?').get(before.body.id).id;
  const imported = importWesternMenu(app.db);
  assert.equal(imported.added,13);
  assert.equal(imported.updated,1);
  assert.equal(imported.variantsAdded,78);
  assert.equal(imported.variantsUpdated,1);
  assert.deepEqual(importWesternMenu(app.db),{ added:0,updated:0,variantsAdded:0,variantsUpdated:0 });

  const { body:products } = await call('/products');
  assert.equal(products.length,14);
  const byName = Object.fromEntries(products.map(row=>[row.name,row]));
  const steaks = products.filter(row=>row.category==='Cortes');
  assert.deepEqual(Object.fromEntries(steaks.map(row=>[row.name,row.price_cents])),{
    Cowboy:74900,'New York':45900,Porterhouse:63900,'Rib Eye':45900
  });
  assert.ok(steaks.every(row=>!row.variants && !('photo_path' in row)));

  const potato = byName['Papa preparada'];
  assert.deepEqual(Object.fromEntries(potato.variants.map(row=>[row.name,row.price_cents])),{
    Chistorra:17500,Asada:18000,'Chorizo argentino':17500,Tripa:17500,Arrachera:20000,Pastor:16000
  });
  assert.equal(byName.Alitas.variants.length,16);
  assert.equal(byName.Boneless.variants.find(row=>row.name==='250 g · Mango habanero').price_cents,14000);
  assert.equal(byName.Tacos.id,before.body.id);
  assert.equal(byName.Tacos.variants.find(row=>row.name==='Asada').id,existingVariant);
  assert.equal(byName.Tacos.description,'Descripción propia');
  assert.equal(byName.Cervezas.variants.length,7);
  assert.equal(({body:publishedMenu(app.db)}).body.products.length,0);
  assert.equal((await call('/products/'+potato.id,'PATCH',{
    name:potato.name,category:potato.category,price_cents:potato.price_cents,available:true,published:true,version:potato.version
  })).status,200);
  const publicPotato = ({body:publishedMenu(app.db)}).body.products[0];
  assert.equal(publicPotato.id,potato.id);
  assert.ok(!('photo_path' in publicPotato));

  const wings = byName.Alitas.variants.find(row=>row.name==='20 piezas · Buffalo');
  const order = await call('/orders','POST',{
    request_id:randomUUID(),channel:'pickup',method:'cash',
    items:[{ product_id:byName.Alitas.id,variant_id:wings.id,quantity:2 }]
  });
  assert.equal(order.status,201);
  assert.equal(order.body.total_cents,66000);
  assert.equal((await call('/orders/'+order.body.id)).body.items[0].name,'Alitas · 20 piezas · Buffalo');
});

test('la actualización de precios reutiliza nombres anteriores y conserva precios ajenos al ajuste', async t=>{
  const app=await harness();
  t.after(app.close);
  const {call}=await app.login();
  const {body:product}=await call('/products','POST',{
    name:'Refrescos',category:'Bebidas',price_cents:3500,available:true,published:true,
    variants:[{name:'Manzanita Sol',price_cents:3500,available:false},{name:'7Up',price_cents:3500},
      {name:'Topo Chico',price_cents:4000},{name:'Coca-Cola',price_cents:5250}]
  });
  const prior=(await call('/products')).body.find(row=>row.id===product.id);
  const priorIds=Object.fromEntries(prior.variants.map(row=>[row.name,row.id]));
  const {body:order}=await call('/orders','POST',{request_id:randomUUID(),channel:'pickup',method:'cash',
    items:[{product_id:product.id,variant_id:priorIds['7Up'],quantity:2}]});
  importWesternMenu(app.db,{pricesOnly:true});
  assert.deepEqual(importWesternMenu(app.db,{pricesOnly:true}),{added:0,updated:0,variantsAdded:0,variantsUpdated:0});
  const drinks=({body:publishedMenu(app.db)}).body.products.find(row=>row.id===product.id);
  const options=Object.fromEntries(drinks.variants.map(row=>[row.name,row]));
  assert.equal(drinks.price_cents,2500);
  assert.equal(options['Manzanita 355 ml'].id,priorIds['Manzanita Sol']);
  assert.equal(options['Manzanita 355 ml'].available,0);
  assert.equal(options['Seven Up 355 ml'].id,priorIds['7Up']);
  assert.equal(options['Seven Up 355 ml'].price_cents,3800);
  assert.equal(options['Topo Chico mineral'].price_cents,4500);
  assert.equal(options['Topo Chico naranja'].price_cents,4500);
  assert.equal(options['Coca-Cola'].price_cents,5250);
  assert.equal(options.Pepsi,undefined);
  const {body:historical}=await call('/orders/'+order.id);
  assert.equal(historical.total_cents,7000);
  assert.equal(historical.items[0].name,'Refrescos · 7Up');
});
