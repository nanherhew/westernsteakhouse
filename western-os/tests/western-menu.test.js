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
  assert.equal(imported.variantsAdded,71);
  assert.equal(imported.variantsUpdated,1);
  assert.deepEqual(importWesternMenu(app.db),{ added:0,updated:0,variantsAdded:0,variantsUpdated:0 });

  const { body:products } = await call('/products');
  assert.equal(products.length,14);
  const byName = Object.fromEntries(products.map(row=>[row.name,row]));
  const steaks = products.filter(row=>row.category==='Cortes');
  assert.deepEqual(Object.fromEntries(steaks.map(row=>[row.name,row.price_cents])),{
    Cowboy:69900,'New York':42900,Porterhouse:59900,'Rib Eye':42900
  });
  assert.ok(steaks.every(row=>!row.variants && row.photo_path));
  assert.equal(new Set(steaks.map(row=>row.photo_path)).size,4);

  const potato = byName['Papa preparada'];
  assert.deepEqual(Object.fromEntries(potato.variants.map(row=>[row.name,row.price_cents])),{
    Chistorra:18000,Asada:19000,Chorizo:18000,Tripa:18000,Arrachera:19000,Pastor:18000
  });
  assert.equal(byName.Alitas.variants.length,16);
  assert.equal(byName.Boneless.variants.find(row=>row.name==='250 g · Mango habanero').price_cents,13000);
  assert.equal(byName.Tacos.id,before.body.id);
  assert.equal(byName.Tacos.variants.find(row=>row.name==='Asada').id,existingVariant);
  assert.equal(byName.Tacos.description,'Descripción propia');
  assert.equal(byName.Cervezas.variants.length,5);
  assert.equal((await app.request('/api/public/menu')).body.products.length,0);
  assert.equal((await app.request(potato.photo_path)).headers.get('Content-Type'),'image/webp');
  assert.equal((await call('/products/'+potato.id,'PATCH',{
    name:potato.name,category:potato.category,price_cents:potato.price_cents,available:true,published:true,version:potato.version
  })).status,200);
  const publicPotato = (await app.request('/api/public/menu')).body.products[0];
  assert.equal(publicPotato.photo_path,potato.photo_path);

  const wings = byName.Alitas.variants.find(row=>row.name==='20 piezas · Buffalo');
  const order = await call('/orders','POST',{
    request_id:randomUUID(),channel:'pickup',method:'cash',
    items:[{ product_id:byName.Alitas.id,variant_id:wings.id,quantity:2 }]
  });
  assert.equal(order.status,201);
  assert.equal(order.body.total_cents,62000);
  assert.equal((await call('/orders/'+order.body.id)).body.items[0].name,'Alitas · 20 piezas · Buffalo');
});
