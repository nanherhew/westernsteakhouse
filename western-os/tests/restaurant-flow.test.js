import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {localDay} from '../server/core.js';
import {migrate} from '../server/db.js';
import {importWesternMenu} from '../server/western-menu.js';
import {harness,ingredient,recipe} from './harness.js';
import {dishes} from '../../assets/carta/datos.mjs';

async function fixture(t){
  const app=await harness({MERCADO_PAGO_POINT_ACCESS_TOKEN:'mock-point-credential',MERCADO_PAGO_POINT_TERMINAL_SUFFIX:'1421'});
  t.after(app.close);
  const {call}=await app.login();
  const {db}=app;
  importWesternMenu(db);
  const products=(await call('/products')).body;
  const rib=products.find(p=>p.name==='Rib Eye');
  const make=(data={})=>call('/orders','POST',{request_id:randomUUID(),channel:'pickup',method:'cash',
    items:[{product_id:rib.id,quantity:1}],...data});
  const get=async id=>(await call('/orders/'+id)).body;
  const step=async(id,state,extra={})=>call('/orders/'+id+'/state','PATCH',{version:(await get(id)).version,state,...extra});
  return {call,app,db,products,rib,make,get,step};
}

test('la carta de WhatsApp excluye zonas, tarifario, precios reservados y altas de pedidos',async t=>{
  const {app,db}=await fixture(t);
  const publicMenu=(await app.request('/api/public/menu')).body;
  assert.equal(publicMenu.channel,'whatsapp');
  assert.equal(publicMenu.groups.length,12);
  assert.ok(!publicMenu.zones);
  for(const [, , ,rows] of publicMenu.groups.filter(([id])=>['cortes','papas','refrescos','aguas','cervezas'].includes(id)))
    for(const row of rows)assert.equal(row[1],null);
  for(const path of ['/menu','/pedido','/menu/'])assert.match((await app.request(path)).body,/carta\.mjs/);
  const futureMonday=new Date(localDay(app.config.zone,new Date(Date.now()+8*86400000))+'T00:00:00Z');
  futureMonday.setUTCDate(futureMonday.getUTCDate()+(8-futureMonday.getUTCDay())%7);
  const data={name:'Cliente de prueba',phone:'9931112222',guests:3};
  const scheduleCases=[
    [0,'13:59',422],[0,'14:00',201],[2,'22:59',201],[2,'23:00',422],
    [3,'00:30',422],[3,'23:30',201],[4,'00:59',201],[4,'01:00',422],
    [5,'12:59',422],[5,'13:00',201],[6,'00:59',201],[6,'13:00',201],[6,'23:00',422]
  ];
  for(const [offset,time,status] of scheduleCases){
    const booked_on=new Date(futureMonday.getTime()+offset*86400000).toISOString().slice(0,10);
    const response=await app.request('/api/public/reservations',{method:'POST',data:{...data,booked_on,booked_time:time}});
    assert.equal(response.status,status,booked_on+' '+time);
  }
  assert.equal((await app.request('/api/public/orders',{method:'POST',data:{}})).status,410);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n,0);
});

test('migración actualiza los cinco precios, respeta ajustes posteriores y conserva ventas anteriores',async t=>{
  const {db,products,make,get}=await fixture(t);
  const burger=products.find(p=>p.name==='Hamburguesas');
  const double=burger.variants.find(v=>v.name==='Doble Western');
  db.prepare('UPDATE product_variants SET price_cents=19000 WHERE id=?').run(double.id);
  const {body:old}=await make({items:[{product_id:burger.id,variant_id:double.id,quantity:1}]});
  db.exec("UPDATE product_variants SET price_cents=24500 WHERE name LIKE '500 g%'; DELETE FROM migrations WHERE name='020_carta_2027.sql'");
  migrate(db);
  assert.equal((await get(old.id)).total_cents,19000);
  for(const d of dishes.filter(d=>d.group==='hamburguesas')){
    const saved=db.prepare('SELECT price_cents FROM product_variants WHERE product_id=? AND name=?').get(burger.id,d.name==='Clásica'?'La clásica':d.name);
    assert.equal(saved.price_cents,d.price*100);
  }
  assert.equal(db.prepare("SELECT COUNT(*) n FROM product_variants WHERE name LIKE '500 g%' AND price_cents=25000").get().n,4);
  db.prepare('UPDATE product_variants SET price_cents=18100 WHERE id=?').run(double.id);
  migrate(db);
  assert.equal(db.prepare('SELECT price_cents FROM product_variants WHERE id=?').get(double.id).price_cents,18100);
});

test('cambiar la colonia requiere confirmar la tarifa actual y conserva el ajuste solo si se pide',async t=>{
  const {make,call,rib,get}=await fixture(t);
  const zones=(await call('/delivery-zones')).body;
  const zone=name=>zones.find(z=>z.name===name);
  const data={channel:'delivery',address:'Calle de prueba',delivery_zone_id:zone('Pueblo Nuevo').id,contact_name:'Prueba',phone:'9931112222'};
  assert.equal((await make({...data,phone:''})).status,422);
  assert.equal((await make({...data,expected_total_cents:50000})).status,409);
  const {body}=await make({...data,expected_total_cents:49400});
  const path='/orders/'+body.id;
  const original=await get(body.id);
  const patch={version:original.version,reason:'Cambio de domicilio',address:'Otra calle 23',items:[{product_id:rib.id,quantity:1,line_id:original.items[0].id}]};
  assert.equal((await call(path,'PATCH',patch)).status,422);
  patch.delivery_zone_id=zone('El Encanto').id;
  assert.equal((await call(path,'PATCH',{...patch,expected_delivery_fee_cents:3500})).status,409);
  assert.equal((await call(path,'PATCH',{...patch,expected_delivery_fee_cents:0,delivery_fee_adjustment_cents:500})).status,200);
  const after=await get(body.id);
  assert.equal(after.delivery_zone_name,'El Encanto');assert.equal(after.total_cents,46400);
});

test('una adición a un pedido listo regresa a cocina y aplaza el ticket sin exponer el pin',async t=>{
  const {make,step,call,get,db,rib}=await fixture(t);
  const {body:{id}}=await make({notes:'Salsa aparte https://maps.app.goo.gl/test'});
  for(const state of ['accepted','preparing','ready'])assert.equal((await step(id,state)).status,200);
  const comanda=db.prepare("SELECT content FROM point_print_jobs WHERE document_kind='comanda'").get().content;
  assert.match(comanda,/Salsa aparte/);assert.doesNotMatch(comanda,/goo.gl/);
  const prev=await get(id);
  const saved=await call('/orders/'+id,'PATCH',{version:prev.version,reason:'Uno más',items:[
    {line_id:prev.items[0].id,product_id:rib.id,quantity:2}]});
  assert.equal(saved.status,200);
  assert.equal((await get(id)).state,'preparing');
  assert.equal(db.prepare("SELECT state FROM point_print_jobs WHERE document_kind='ticket'").get().state,'cancelled');
  assert.equal((await step(id,'delivered')).status,409);
  assert.equal((await step(id,'ready')).status,200);
  assert.match(db.prepare("SELECT content FROM point_print_jobs WHERE document_kind='ticket' AND state='queued'").get().content,/918\.00/);
});

test('abonos y devoluciones se concilian en caja y finanzas con permiso y sin duplicarse',async t=>{
  const {app,make,step,call,get,db}=await fixture(t);
  const {body:{id}}=await make();
  await step(id,'accepted');
  await call('/cash-sessions','POST',{opening_cents:10000});
  const pay=await call('/orders/'+id+'/payments','POST',{request_id:randomUUID(),method:'cash',cents:15000,tip_cents:500});
  assert.equal(pay.status,201);
  const path='/orders/'+id+'/returns';
  const data={version:(await get(id)).version,payment_id:pay.body.id,expected_balance:15000,cents:5000,reason:'Cambio',confirmed:true,request_id:randomUUID()};
  const email='cashier.qa@gmail.com';
  await call('/access/users','POST',{email,roles:['cashier']});
  const cashier=await app.login({sub:'333333333333333333333',email,email_verified:true,name:'Caja'});
  assert.equal((await cashier.call(path,'POST',data)).status,403);
  assert.equal((await call(path,'POST',{...data,cents:15001})).status,409);
  for(let i=0;i<2;i++)assert.equal((await call(path,'POST',data)).status,201);
  assert.equal((await get(id)).paid_cents,10000);
  assert.equal((await call('/cash-sessions')).body[0].expected_cents,20500);
  assert.equal((await step(id,'cancelled',{reason:'Prueba'})).status,409);
  const remainder={...data,version:(await get(id)).version,cents:10000,expected_balance:10000,request_id:randomUUID()};
  assert.equal((await call(path,'POST',remainder)).status,201);
  assert.equal((await call('/cash-sessions')).body[0].expected_cents,10000);
  assert.equal((await step(id,'cancelled',{reason:'Prueba'})).status,200);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM payment_returns').get().n,2);
  assert.equal((await call('/dashboard')).body.financial.today,0);
});

test('dos comandas no pueden prometer los mismos ingredientes y la cancelación exige decidir qué se consumió',async t=>{
  const {call,make,step}=await fixture(t);
  const meat=(await call('/costs/ingredients','POST',ingredient)).body;
  const food=(await call('/costs/recipes','POST',recipe(meat.id))).body;
  const dish=(await call('/products','POST',{name:'Prueba',category:'Corte',recipe_id:food.id,price_cents:17000,available:true,published:false})).body;
  await call('/inventory/'+meat.id+'/adjust','POST',{quantity:150,expected:0,reason:'Inicial'});
  const data={items:[{product_id:dish.id,quantity:1}]};
  const a=(await make(data)).body.id,b=(await make(data)).body.id;
  assert.equal((await step(a,'accepted')).status,200);
  assert.equal((await step(b,'accepted')).status,409);
  await step(a,'preparing');
  assert.equal((await step(a,'cancelled',{reason:'Error'})).status,422);
  assert.equal((await step(a,'cancelled',{reason:'Error',stock_action:'restore'})).status,200);
  assert.equal((await step(b,'accepted')).status,200);
  await step(b,'preparing');
  assert.equal((await step(b,'cancelled',{reason:'Preparado',stock_action:'consumed'})).status,200);
  assert.equal((await call('/inventory')).body[0].stock,0);
});

test('al cancelar dos platos se puede reintegrar uno sin duplicarlo ni usar otra partida',async t=>{
  const {call,make,get,step}=await fixture(t);
  const meat=(await call('/costs/ingredients','POST',ingredient)).body;
  const food=(await call('/costs/recipes','POST',recipe(meat.id))).body;
  const dish=(await call('/products','POST',{name:'Corte de prueba',category:'Corte',recipe_id:food.id,price_cents:17000,available:true,published:false})).body;
  await call('/inventory/'+meat.id+'/adjust','POST',{quantity:700,expected:0,reason:'Inicial'});
  const order=(await make({items:[{product_id:dish.id,quantity:2}]})).body.id;
  await step(order,'accepted');
  await step(order,'preparing');
  const [item]=(await get(order)).items;
  assert.equal(item.can_restore,1);
  const unused={item_id:item.id,quantity:1};
  const cancel=rows=>step(order,'cancelled',{reason:'Solo se usó un corte',stock_action:'partial',unused:rows});
  for(const invalid of [[],[unused,unused],[{...unused,quantity:3}],[{...unused,item_id:item.id+1}]])
    assert.equal((await cancel(invalid)).status,422);
  assert.equal((await call('/inventory')).body[0].stock,400);
  assert.equal((await cancel([unused])).status,200);
  assert.equal((await call('/inventory')).body[0].stock,550);
});

test('151 órdenes activas siguen localizables en Ventas y Cocina',async t=>{
  const {make,step,call}=await fixture(t);
  for(let i=0;i<151;i++){
    const {body:{id}}=await make();
    assert.equal((await step(id,'accepted')).status,200);
  }
  assert.equal((await call('/kitchen')).body.length,151);
  const page=(await call('/orders?page=4&state=accepted')).body;
  assert.equal(page.total,151);assert.equal(page.items.at(-1).id,1);
  assert.equal((await call('/orders?page=1&folio=151')).body.items[0].id,151);
});
