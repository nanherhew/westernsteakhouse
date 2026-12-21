import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { harness } from './harness.js';

test('guarda costos incompletos, conserva los campos al editar y calcula al completarlos',async t=>{
  const app=await harness();
  t.after(app.close);
  const { call }=await app.login();
  const ingredient=await call('/costs/ingredients','POST',{name:'Ingrediente por cotizar',unit:'g'});
  assert.equal(ingredient.status,201);
  assert.equal(ingredient.body.purchase_cents,null);
  assert.equal(ingredient.body.net_unit_cents,null);
  assert.match(ingredient.body.warnings.join(' '),/costo de compra/);
  assert.equal((await call('/costs/ingredients/'+ingredient.body.id+'/prices')).body.length,0);

  const detail={name:'Plato por completar',sale_cents:12000,portions:2,
    items:[{ingredient_id:ingredient.body.id,unit:'g',basis:'net',classification:'food',quantity:null}]};
  const draft=await call('/costs/recipes','POST',detail);
  assert.equal(draft.status,201);
  assert.equal(draft.body.items[0].quantity,null);
  assert.equal(draft.body.metrics.direct_cents,null);
  assert.match(draft.body.warnings.join(' '),/cantidad/);
  const empty=await call('/costs/recipes','POST',{name:'Otra receta'});
  assert.equal(empty.status,201);
  assert.equal(empty.body.portions,null);
  assert.match(empty.body.warnings.join(' '),/partidas/);

  const plate=await call('/products','POST',{
    name:'Plato de prueba',category:'Pruebas',recipe_id:draft.body.id,price_cents:12000,available:true,published:false
  });
  const order=await call('/orders','POST',{
    request_id:randomUUID(),channel:'pickup',method:'cash',items:[{product_id:plate.body.id,quantity:1}]
  });
  const orderPath='/orders/'+order.body.id;
  assert.equal((await call(orderPath+'/state','PATCH',{version:1,state:'accepted'})).status,200);
  const preparing=await call(orderPath+'/state','PATCH',{version:2,state:'preparing'});
  assert.equal(preparing.status,200);
  assert.deepEqual(preparing.body.inventory_skipped,['Plato de prueba']);
  assert.equal((await call(orderPath)).body.items[0].stock_ready,0);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS count FROM inventory_movements').get().count,0);

  const done=await call('/costs/ingredients/'+ingredient.body.id,'PATCH',{
    name:'Ingrediente por cotizar',unit:'g',purchase_unit:'kg',purchase_quantity:1,purchase_cents:6500,
    purchased_on:'2025-12-01',version:1
  });
  assert.equal(done.status,200);
  const saved=await call('/costs/recipes/'+draft.body.id,'PATCH',{
    ...detail,items:[{...detail.items[0],quantity:200}],version:1
  });
  assert.equal(saved.status,200);
  assert.equal(saved.body.metrics.direct_cents,650);
  assert.equal(saved.body.gross_requirements[0].quantity,100);
});

test('entrega, variante y mesero atraviesan el pedido, la comanda y la impresión',async t=>{
  const app=await harness({MERCADO_PAGO_POINT_ACCESS_TOKEN:'fake-point-token',MERCADO_PAGO_POINT_TERMINAL_SUFFIX:'1421'});
  t.after(app.close);
  const { call }=await app.login();
  const staff=await call('/staff','POST',{name:'Ana de prueba',position:'Mesera',serves_orders:true});
  assert.equal(staff.status,201);
  const cook=await call('/staff','POST',{name:'Luis de prueba',position:'Cocina',serves_orders:false});
  assert.equal(cook.status,201);
  assert.deepEqual((await call('/staff?available=1')).body,[{id:staff.body.id,name:'Ana de prueba'}]);
  const meat=(await call('/costs/ingredients','POST',{
    name:'Carne',unit:'g',purchase_unit:'kg',purchase_quantity:1,purchase_cents:10000,purchased_on:'2025-12-01'
  })).body;
  const recipe=(await call('/costs/recipes','POST',{
    name:'Bistec',portions:1,items:[{ingredient_id:meat.id,unit:'g',quantity:50,basis:'net',classification:'food'}]
  })).body;
  assert.equal((await call('/inventory/'+meat.id+'/adjust','POST',{quantity:300,expected:0,reason:'Inventario de prueba'})).status,204);
  const base={name:'Tacos',category:'Tacos',price_cents:3500,available:true,published:true};
  const product=await call('/products','POST',{...base,variants:[{name:'Bistec',price_cents:4100,recipe_id:recipe.id},{name:'Pastor'}]});
  assert.equal(product.status,201);
  const menu=await app.request('/api/public/menu');
  const { variants }=menu.body.products[0];
  assert.equal(variants.length,2);
  assert.equal(variants[1].price_cents,null);
  const zones=(await call('/delivery-zones')).body;
  assert.equal(zones.length,76);
  assert.equal(zones.filter(row=>row.distance_m!==null).length,72);
  const free=zones.find(row=>row.name==='El Encanto');
  const estimated=zones.find(row=>row.name==='Valle Azul');
  assert.equal(free.fee_cents,0);
  assert.equal(estimated.distance_m,null);
  assert.equal(estimated.distance_reference_m,5900);
  assert.equal(estimated.fee_cents,5500);
  assert.equal(zones.find(row=>row.name==='General Francisco Villa').fee_cents,15500);
  assert.ok(zones.every(row=>row.active && row.fee_cents!==null));
  assert.equal(menu.body.zones.length,76);
  assert.ok(menu.body.zones.some(row=>row.id===free.id));
  assert.ok(menu.body.zones.some(row=>row.id===estimated.id));
  const input={request_id:randomUUID(),channel:'delivery',delivery_zone_id:free.id,address:'Domicilio ficticio',
    contact_name:'Cliente de prueba',phone:'993 111 2222',method:'cash',
    items:[{product_id:product.body.id,variant_id:variants[0].id,quantity:2}]};
  const publicOrder=data=>app.request('/api/public/orders',{method:'POST',data});
  assert.equal((await publicOrder({...input,items:[{product_id:product.body.id,quantity:2}]})).status,409);
  assert.equal((await publicOrder({...input,delivery_fee_adjustment_cents:100})).status,422);
  assert.equal((await publicOrder({...input,attendant_id:staff.body.id})).status,422);
  const order=await publicOrder(input);
  assert.equal(order.status,201);
  assert.equal(order.body.total_cents,8200);
  const path='/orders/'+order.body.id;
  assert.equal((await call(path+'/attendant','PATCH',{version:1,attendant_id:cook.body.id})).status,404);
  assert.equal((await call(path+'/attendant','PATCH',{version:1,attendant_id:staff.body.id})).status,204);
  assert.equal((await call(path+'/state','PATCH',{version:2,state:'accepted'})).status,200);
  const kitchen=(await call('/kitchen')).body[0];
  assert.equal(kitchen.attendant_name,'Ana de prueba');
  assert.equal(kitchen.items[0].name,'Tacos · Bistec');
  const ticket=app.db.prepare('SELECT content FROM point_print_jobs WHERE order_id=?').get(order.body.id).content;
  assert.match(ticket,/Mesero: Ana de prueba.*Tacos · Bistec/);
  assert.equal((await call('/delivery-zones/'+free.id,'PATCH',{
    version:free.version,name:free.name,fee_cents:2500,distance_m:free.distance_m,postal_code:free.postal_code,active:true
  })).status,200);
  assert.equal((await call(path)).body.total_cents,8200);
  const repriced=await publicOrder({...input,request_id:randomUUID()});
  assert.equal(repriced.body.total_cents,10700);
  const pos={...input,request_id:randomUUID(),expected_delivery_fee_cents:2500};
  assert.equal((await call('/orders','POST',{...pos,expected_delivery_fee_cents:0})).status,409);
  assert.equal((await call('/orders','POST',{...pos,delivery_fee_adjustment_cents:-2501})).status,422);
  const reduced=await call('/orders','POST',{...pos,delivery_fee_adjustment_cents:-2500});
  assert.equal(reduced.status,201);
  assert.equal(reduced.body.total_cents,8200);
  const adjusted=await call('/orders','POST',{...pos,request_id:randomUUID(),delivery_fee_adjustment_cents:800});
  assert.equal(adjusted.body.total_cents,11500);
  const adjustedDetail=await call('/orders/'+adjusted.body.id);
  assert.equal(adjustedDetail.body.delivery_fee_adjustment_cents,800);
  assert.equal(adjustedDetail.body.fee_cents,3300);
  assert.equal((await call('/delivery-zones')).body.find(row=>row.id===free.id).fee_cents,2500);
  assert.equal((await call('/products/'+product.body.id,'PATCH',{...base,variants:[],version:1})).status,200);
  assert.equal((await call('/kitchen/'+order.body.id+'/state','PATCH',{version:3,state:'preparing'})).status,200);
  assert.equal((await call('/inventory')).body[0].stock,200);
  assert.equal((await call(path)).body.items[0].name,'Tacos · Bistec');
  const member=(await call('/staff')).body.find(row=>row.id===staff.body.id);
  const renamed={name:'Ana carrera',position:'Servicio',serves_orders:true,active:true,version:member.version};
  const staffPath='/staff/'+member.id;
  assert.equal((await call(staffPath,'PATCH',renamed)).status,200);
  assert.ok((await call('/staff?available=1')).body.some(row=>row.id===member.id && row.name===renamed.name));
  assert.equal((await call(staffPath,'DELETE',{})).status,204);
  assert.ok((await call('/staff')).body.every(row=>row.id!==member.id));
  assert.ok((await call('/staff?available=1')).body.every(row=>row.id!==member.id));
  assert.equal((await call(staffPath,'PATCH',{...renamed,version:member.version+2})).status,409);
  assert.equal((await call('/orders','POST',{...pos,request_id:randomUUID(),attendant_id:member.id})).status,404);
  assert.equal((await call(path)).body.attendant_name,'Ana de prueba');
  const fresh=await call('/staff','POST',renamed);
  assert.equal(fresh.status,201);
  assert.notEqual(fresh.body.id,member.id);
  assert.equal((await call(staffPath,'DELETE',{})).status,204);
  assert.deepEqual(app.db.prepare('PRAGMA foreign_key_check').all(),[]);
});
