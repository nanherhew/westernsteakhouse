import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { processPointPrint } from '../server/point-printing.js';
import {ticketImage} from '../server/ticket-image.js';
import { importWesternMenu } from '../server/western-menu.js';
import { harness,ingredient,recipe } from './harness.js';

const printerConfig = {
  MERCADO_PAGO_POINT_ACCESS_TOKEN:'simulated-access-token',
  MERCADO_PAGO_POINT_TERMINAL_SUFFIX:'1421'
};
const pointId = 'NEWLAND_N950__TEST1421';
const reply = (data,status=200) => Response.json(data,{ status });
const terminalList = () => reply({ data:{ terminals:[{ id:pointId,operating_mode:'PDV' }] } });

async function orderFixture(app,overrides={}) {
  const owner = await app.login();
  const product = (await owner.call('/products','POST',{
    name:'Taco de bistec',category:'Tacos',price_cents:2600,available:true,published:true
  })).body;
  const table = (await owner.call('/tables','POST',{ name:'Terraza 4',area:'Terraza',seats:4 })).body;
  const order = await owner.call('/orders','POST',{
    request_id:randomUUID(),channel:'dine-in',table_id:table.id,method:'cash',
    contact_name:'Cliente de prueba',phone:'9931112222',address:'Calle de prueba 4',notes:'Separar para servir',
    items:[{ product_id:product.id,quantity:2,notes:'Uno sin cebolla {qr}' }],...overrides
  });
  assert.equal(order.status,201);
  const path = '/orders/' + order.body.id;
  return {
    id:order.body.id,productId:product.id,
    detail:() => owner.call(path),
    transition:(state,version=1,reason='') => owner.call(path+'/state','PATCH',{ state,version,reason }),
    print:(requestId=randomUUID(),kind='comanda') => owner.call(path+'/print','POST',{ request_id:requestId,kind }),
    anotherOrder:items => owner.call('/orders','POST',{ request_id:randomUUID(),channel:'pickup',method:'cash',items })
  };
}

test('aceptar genera una comanda, y una respuesta perdida se recupera sin una segunda impresión',async t => {
  const app = await harness(printerConfig);
  t.after(app.close);
  const order = await orderFixture(app);
  assert.equal((await order.detail()).body.point_print,null);
  const accept = await Promise.all([order.transition('accepted'),order.transition('accepted')]);
  assert.deepEqual(accept.map(result => result.status).sort(),[200,409]);
  assert.equal((await order.detail()).body.point_print,'pending');
  const queued = app.db.prepare('SELECT content FROM point_print_jobs').all();
  assert.equal(queued.length,1);
  assert.doesNotMatch(queued[0].content,/Cliente de prueba|9931112222|Calle de prueba/);
  const requests = new Map();
  let attempts = 0;
  const fetchPoint = async (url,options) => {
    assert.equal(options.headers.Authorization,'Bearer ' + printerConfig.MERCADO_PAGO_POINT_ACCESS_TOKEN);
    if (url.includes('/list?')) return terminalList();
    if (url.endsWith('/actions/action-1')) return reply({ status:'processed' });
    assert.equal(url,'https://api.mercadopago.com/terminals/v1/actions');
    assert.equal(options.method,'POST');
    const key = options.headers['X-Idempotency-Key'];
    assert.match(key,/^[\da-f-]{36}$/);
    const action = JSON.parse(options.body);
    assert.equal(action.type,'print');
    assert.equal(action.config.point.terminal_id,pointId);
    const [title,folio,channel,accepted,...lines] = action.content.split('{br}');
    assert.equal(title,'{center}{b}WESTERN STEAK HOUSE{/b}{/center}');
    assert.equal(folio,'{center}{w}Comanda #' + order.id + '{/w}{/center}');
    assert.equal(channel,'{center}{b}En restaurante{/b}{/center}');
    assert.match(accepted,/^Aceptado a las (?:[01]\d|2[0-3]):[0-5]\d \/ Propietario de prueba$/);
    assert.deepEqual(lines,[
      '--------------------------------',
      '{b}PLATILLOS{/b}',
      '{b}NOTA GENERAL{/b}', 'Separar para servir',
      '{b}2 x Taco de bistec{/b}',
      '  Nota: Uno sin cebolla (qr)',
      '--------------------------------',
      '{b}DATOS DEL CLIENTE{/b}',
      'A nombre de: Cliente de prueba',
      'Teléfono: 9931112222',
      'Dirección: Calle de prueba 4',
      ''
    ]);
    assert.doesNotMatch(action.external_reference,/Cliente de prueba|9931112222|Calle de prueba/);
    attempts++;
    if (!requests.has(key)) {
      requests.set(key,action);
      throw new Error('Se perdió la respuesta después de crear la impresión.');
    }
    assert.deepEqual(requests.get(key),action);
    return reply({ id:'action-1',status:'created' },201);
  };
  const now = Date.now();
  const tick = (time=now) => processPointPrint(app.db,app.config.pointPrinter,{ now:time,fetchPoint });
  await Promise.all([tick(),tick()]);
  assert.equal(attempts,1);
  assert.equal((await order.detail()).body.state,'accepted');
  await tick(now+5_000);
  assert.equal(attempts,2);
  assert.equal(requests.size,1);
  assert.equal((await order.detail()).body.point_print,'pending');
  await tick(now+7_000);
  assert.equal((await order.detail()).body.point_print,'printed');
  assert.equal((await order.transition('preparing',2)).status,200);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS total FROM point_print_jobs').get().total,1);
});

test('editar una comanda en preparación conserva el precio, ajusta existencias y reemplaza la impresión pendiente',async t=>{
  const app=await harness(printerConfig);
  t.after(app.close);
  const {call}=await app.login();
  const {body:supply}=await call('/costs/ingredients','POST',ingredient);
  const {body:dish}=await call('/costs/recipes','POST',recipe(supply.id));
  const product={name:'Corte de prueba',category:'Cortes',price_cents:5500,recipe_id:dish.id,available:true,published:true};
  const {body:saved}=await call('/products','POST',product);
  const {body:order}=await call('/orders','POST',{request_id:randomUUID(),channel:'pickup',method:'cash',
    contact_name:'Cliente de prueba',items:[{product_id:saved.id,quantity:2}]});
  const path='/orders/'+order.id;
  assert.equal((await call('/inventory/'+supply.id+'/adjust','POST',{quantity:700,expected:0,reason:'Conteo inicial'})).status,204);
  assert.equal((await call(path+'/state','PATCH',{version:1,state:'accepted'})).status,200);
  assert.equal((await call('/kitchen/'+order.id+'/state','PATCH',{version:2,state:'preparing'})).status,200);
  assert.equal((await call('/inventory')).body[0].stock,400);
  assert.equal((await call('/products/'+saved.id,'PATCH',{...product,price_cents:8500,version:1})).status,200);
  const {body:before}=await call(path);
  const line={line_id:before.items[0].id,product_id:saved.id,quantity:3,notes:'Una porción sin sal'};
  const change={version:before.version,reason:'Pidieron otra porción',items:[line]};
  assert.equal((await call(path,'PATCH',{...change,reason:' '})).status,422);
  const results=await Promise.all([call(path,'PATCH',change),call(path,'PATCH',change)]);
  assert.deepEqual(results.map(result=>result.status).sort(),[200,409]);
  const {body:updated}=await call(path);
  assert.equal(updated.items[0].id,line.line_id);
  assert.equal(updated.total_cents,16500);
  assert.equal(updated.state,'preparing');
  assert.equal((await call('/inventory')).body[0].stock,250);
  assert.equal(updated.edits.length,1);
  const {body:[kitchen]}=await call('/kitchen');
  assert.ok(kitchen.edits[0].edited_at);
  assert.equal(kitchen.edits[0].editor_name,'Propietario de prueba');
  assert.equal(kitchen.edits[0].reason,'Pidieron otra porción');
  assert.deepEqual(kitchen.edits[0].changes,['Corte de prueba: 2 → 3','Cambió la nota de Corte de prueba']);
  assert.equal(kitchen.contact_name,undefined);

  const now=Date.now();
  const sent=[];
  const fetchPoint=async (url,options)=>{
    if(url.includes('/list?')) return terminalList();
    if(url.endsWith('/actions')){
      sent.push(JSON.parse(options.body).content);
      return reply({id:'action-edit',status:'created'},201);
    }
    return reply({status:'processed'});
  };
  for(const delay of [0,1000,3000]) await processPointPrint(app.db,app.config.pointPrinter,{now:now+delay,fetchPoint});
  assert.equal(sent.length,1);
  assert.match(sent[0],/COMANDA ACTUALIZADA.*Aceptado a las .*Cambio a las .*Propietario de prueba.*Motivo: Pidieron otra porción.*3 x Corte de prueba.*Una porción sin sal/);
  assert.equal((await call(path)).body.point_print,'printed');
  assert.equal(app.db.prepare('SELECT state FROM point_print_jobs WHERE revision=0').get().state,'cancelled');

  assert.equal((await call('/cash-sessions','POST',{opening_cents:0})).status,201);
  assert.equal((await call(path+'/payments','POST',{request_id:randomUUID(),method:'cash',cents:16500})).status,201);
  assert.equal((await call(path,'PATCH',{...change,version:updated.version,items:[{...line,quantity:1}]})).status,409);
  assert.equal((await call('/inventory')).body[0].stock,250);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS count FROM point_print_jobs').get().count,2);
});

test('Imprimir comanda envía una copia a la Point sin duplicar una solicitud',async t=>{
  const app=await harness(printerConfig);
  t.after(app.close);
  const {call}=await app.login();
  const {body:zone}=await call('/delivery-zones','POST',{name:'Colonia de prueba',postal_code:'86500',fee_cents:3500});
  const map='https://maps.app.goo.gl/PedidoPrueba';
  const order=await orderFixture(app,{channel:'delivery',table_id:null,delivery_zone_id:zone.id,
    address:'Calle de prueba 4',delivery_reference:'Portón negro, junto al parque',delivery_map_url:map});
  assert.equal((await order.detail()).body.can_point_print,false);
  assert.equal((await order.print()).status,409);
  assert.equal((await order.transition('accepted')).status,200);
  assert.equal((await order.print()).status,409);

  const sent=[];
  let tickAt=Date.now();
  const fetchPoint=async (url,options)=>{
    if(url.includes('/list?')) return terminalList();
    if(url.endsWith('/actions')){
      sent.push({content:JSON.parse(options.body).content,key:options.headers['X-Idempotency-Key']});
      return reply({id:'action-'+sent.length,status:'created'},201);
    }
    return reply({status:'processed'});
  };
  const printAndConfirm=async()=>{
    tickAt=Math.max(tickAt,Date.now());
    await processPointPrint(app.db,app.config.pointPrinter,{now:tickAt,fetchPoint});
    tickAt+=2000;
    await processPointPrint(app.db,app.config.pointPrinter,{now:tickAt,fetchPoint});
  };
  await printAndConfirm();
  const requestId=randomUUID();
  const responses=await Promise.all([order.print(requestId),order.print(requestId)]);
  assert.deepEqual(responses.map(result=>result.status).sort(),[200,202]);
  assert.equal((await order.print()).status,409);
  assert.equal((await order.detail()).body.point_print,'pending');
  await printAndConfirm();
  assert.equal((await order.print(requestId)).body.point_print,'printed');
  assert.equal(sent.length,2);
  assert.notEqual(sent[0].key,sent[1].key);
  assert.equal(sent[1].key,requestId);
  assert.equal(sent[1].content.replace('{b}REIMPRESIÓN{/b}{br}',''),sent[0].content);
  assert.match(sent[1].content,/\{b\}ENTREGA\{\/b\}.*Dirección: Calle de prueba 4.*Colonia \/ zona: Colonia de prueba.*C\.P\. 86500.*Referencias: Portón negro, junto al parque/);
  for(const {content} of sent) assert.doesNotMatch(content,/\{qr\}|GOOGLE MAPS|maps\.app\.goo\.gl|PedidoPrueba/);
  for(const row of app.db.prepare('SELECT content FROM point_print_jobs').all()){
    assert.doesNotMatch(row.content,/Calle de prueba|Portón negro|PedidoPrueba/);
  }
  const detail=(await order.detail()).body;
  assert.equal(detail.delivery_map_url,map);
  assert.equal(detail.state,'accepted');
  assert.equal(detail.version,2);
  assert.equal(app.db.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action='reprint'").get().count,1);
});

test('Listo imprime el ticket de venta con importes y mantiene independiente la comanda',async t=>{
  const app=await harness(printerConfig);
  t.after(app.close);
  const {call}=await app.login();
  const {body:zone}=await call('/delivery-zones','POST',{name:'Zona para ticket',fee_cents:3500});
  const map='https://www.google.com/maps/search/?api=1&query=17.985819%2C-93.389070';
  const order=await orderFixture(app,{channel:'delivery',table_id:null,delivery_zone_id:zone.id,delivery_fee_adjustment_cents:-500,
    delivery_map_url:map,delivery_reference:'Portón rojo '+map});
  assert.equal((await order.transition('accepted')).status,200);
  assert.equal((await order.print(undefined,'ticket')).status,409);
  const kitchen='/kitchen/'+order.id+'/state';
  assert.equal((await call(kitchen,'PATCH',{version:2,state:'preparing'})).status,200);
  const ready=await Promise.all([call(kitchen,'PATCH',{version:3,state:'ready'}),order.transition('ready',3)]);
  assert.deepEqual(ready.map(result=>result.status).sort(),[200,409]);
  const pending=await order.detail();
  assert.equal(pending.body.point_print,'pending');
  assert.equal(pending.body.ticket_print,'pending');
  assert.equal(pending.body.can_ticket_print,true);
  assert.deepEqual(app.db.prepare('SELECT document_kind,revision FROM point_print_jobs ORDER BY id').all().map(row=>Object.values(row)),[
    ['comanda',0],['ticket',0]
  ]);
  const sent=[];
  const fetchPoint=async(url,options)=>{
    if (url.includes('/list?')) return terminalList();
    if (url.endsWith('/actions')) {
      sent.push(JSON.parse(options.body).content);
      return reply({id:'sale-'+sent.length,status:'created'},201);
    }
    return reply({status:'processed'});
  };
  const now=Date.now();
  for (const offset of [0,2000,2050,4050]) await processPointPrint(app.db,app.config.pointPrinter,{now:now+offset,fetchPoint});
  assert.equal(sent.length,2);
  assert.match(sent[0],/Comanda #\d+.*2 x Taco de bistec/);
  assert.doesNotMatch(sent[0],/\$26\.00|TOTAL/);
  const stored=app.db.prepare("SELECT content FROM point_print_jobs WHERE order_id=? AND document_kind='ticket'").get(order.id).content;
  assert.match(stored,/Folio: \d+.*Domicilio.*Cant\. +Descripción +Importe.*2 +Taco de bistec +\$52\.00.*\$26\.00 c\/u/);
  assert.match(stored,/Subtotal: +\$52\.00.*Envío: +\$30\.00.*\{w\}\{b\}TOTAL: \$82\.00\{\/b\}\{\/w\}/);
  const delivered=stored.replace('{contact-details}','--------------------------------{br}{b}ENTREGA{/b}{br}A nombre de: Cliente de prueba{br}Teléfono: 9931112222{br}Dirección: Calle de prueba 4{br}Colonia / zona: Zona para ticket{br}Referencias: Portón rojo{br}');
  assert.equal(sent[1],await ticketImage(delivered));
  for(const content of sent) assert.doesNotMatch(content,/\{(?:qr|barcode)\b|GOOGLE MAPS|google\.com\/maps|17\.985819/i);
  assert.equal((await order.detail()).body.ticket_print,'printed');
  const request=randomUUID();
  assert.equal((await order.print(request,'ticket')).status,202);
  assert.equal((await order.print(request,'ticket')).status,200);
  assert.equal((await order.print(request,'comanda')).status,409);
  assert.equal((await order.detail()).body.point_print,'printed');
});

test('el ticket de mesa alinea importes y conserva las descripciones largas',async t=>{
  const app=await harness(printerConfig);
  t.after(app.close);
  const {call}=await app.login();
  const {body:staff}=await call('/staff','POST',{name:'Ana Pérez',position:'Mesera',active:true,serves_orders:true});
  const {body:product}=await call('/products','POST',{
    name:'Hamburguesa doble Western con tocino',category:'Hamburguesas',price_cents:60250,available:true,published:true
  });
  const order=await orderFixture(app,{
    attendant_id:staff.id,contact_name:'',phone:'',address:'',
    items:[{product_id:product.id,quantity:2,notes:'Sin cebolla y con salsa aparte'}]
  });
  assert.equal((await order.transition('accepted')).status,200);
  assert.equal((await order.transition('preparing',2)).status,200);
  assert.equal((await order.transition('ready',3)).status,200);

  const {content}=app.db.prepare("SELECT content FROM point_print_jobs WHERE order_id=? AND document_kind='ticket'").get(order.id);
  const lines=content.split('{br}');
  assert.deepEqual(lines.slice(0,2),[
    '{center}{b}WESTERN STEAK HOUSE{/b}{/center}',
    '{center}Folio: '+order.id+'{/center}'
  ]);
  assert.match(lines[2],/^\{center\}\d{2}:\d{2}, \d{2}\/\d{2}\/\d{4}\{\/center\}$/);
  assert.deepEqual(lines.slice(3,6),[
    '{center}Atendió: Ana Pérez{/center}',
    '{center}Mesa: Terraza 4{/center}',
    '{center}{b}Cuenta de mesa{/b}{/center}'
  ]);
  const plain=lines.map(line=>line.replace(/\{[^}]+\}/g,''));
  const heading=plain.find(line=>line.startsWith('Cant.'));
  const item=plain.find(line=>line.startsWith('2 '));
  assert.match(heading,/^Cant\. +Descripción +Importe$/);
  assert.match(item,/^2 +Hamburguesa +\$1,205\.00$/);
  assert.equal(heading.length,32);
  assert.equal(item.length,32);
  assert.ok(plain.includes('      doble Western con tocino'));
  assert.ok(plain.includes('      Nota: Sin cebolla y con'));
  assert.ok(plain.includes('      salsa aparte'));
  assert.deepEqual(lines.slice(-2),['{center}{w}{b}TOTAL: $1,205.00{/b}{/w}{/center}','']);
  assert.doesNotMatch(content,/\{(?:qr|barcode)\b/i);
});

test('los clientes de un mismo folio se conservan al editar y se distinguen en Cocina y en la Point',async t=>{
  const app=await harness(printerConfig);
  t.after(app.close);
  const {call}=await app.login();
  const order=await orderFixture(app);
  const lines=[{product_id:order.productId,quantity:1,diner_number:2,notes:'Sin cebolla'},
    {product_id:order.productId,quantity:2,diner_number:1,notes:'Con salsa'},
    {product_id:order.productId,quantity:1,notes:'Al centro'}];
  const created=await order.anotherOrder(lines);
  assert.equal(created.status,201);
  assert.equal((await order.anotherOrder([{...lines[0],diner_number:51}])).status,422);
  const path='/orders/'+created.body.id;
  assert.equal((await call(path+'/state','PATCH',{version:1,state:'accepted'})).status,200);
  const {body:detail}=await call(path);
  assert.deepEqual(detail.items.map(item=>item.diner_number),[2,1,null]);
  assert.equal(detail.total_cents,10400);
  const items=detail.items.map(({id,product_id,quantity,notes})=>({line_id:id,product_id,quantity,notes}));
  items[0].diner_number=3;
  const edit=await call(path,'PATCH',{version:detail.version,reason:'La partida va al cliente 3',items});
  assert.equal(edit.status,200);
  assert.equal(edit.body.total_cents,detail.total_cents);
  const {body:kitchen}=await call('/kitchen');
  const row=kitchen.find(item=>item.id===created.body.id);
  assert.deepEqual(row.items.map(item=>item.diner_number),[3,1,null]);
  assert.match(row.edits[0].changes[0],/Cliente 2.*Cliente 3/);
  const job=app.db.prepare('SELECT content FROM point_print_jobs WHERE order_id=? ORDER BY part DESC LIMIT 1').get(row.id);
  assert.match(job.content,/CLIENTE 1.*Con salsa.*CLIENTE 3.*Sin cebolla.*PARA COMPARTIR.*Al centro/);
});

test('captura boneless por importe y varias salsas sin recalcular la cantidad de cocina',async t=>{
  const app=await harness(printerConfig);
  t.after(app.close);
  const {call}=await app.login();
  importWesternMenu(app.db);
  const {body:meat}=await call('/costs/ingredients','POST',ingredient);
  const {body:prepared}=await call('/costs/recipes','POST',recipe(meat.id));
  const adjusted=await call('/inventory/'+meat.id+'/adjust','POST',{quantity:1000,expected:0,reason:'Conteo inicial'});
  assert.equal(adjusted.status,204);
  const {body:products}=await call('/products');
  const boneless=products.find(product=>product.name==='Boneless');
  app.db.prepare('UPDATE products SET recipe_id=?,published=1 WHERE id=?').run(prepared.id,boneless.id);
  const sauces=(portion,names)=>names.map(name=>boneless.variants.find(row=>row.name===portion+' · '+name).id);
  const standard={product_id:boneless.id,quantity:2,wing_options:{sauce_variant_ids:sauces('250 g',['BBQ','Buffalo'])}};
  const custom={product_id:boneless.id,quantity:1,notes:'Salsas aparte',wing_options:{
    sauce_variant_ids:sauces('250 g',['BBQ','Mango habanero']),amount_cents:50000,serving_quantity:1200}};
  const payload={request_id:randomUUID(),channel:'pickup',method:'cash',contact_name:'Persona de prueba',phone:'9931112222',items:[standard,custom]};
  assert.equal((await app.request('/api/public/orders',{method:'POST',data:payload})).status,410);
  const mismatched={...standard,wing_options:{sauce_variant_ids:[...sauces('250 g',['BBQ']),...sauces('500 g',['Buffalo'])]}};
  assert.equal((await call('/orders','POST',{...payload,items:[mismatched]})).status,422);
  assert.equal((await call('/orders','POST',{...payload,items:[{...custom,quantity:2}]})).status,422);
  const created=await call('/orders','POST',payload);
  assert.equal(created.status,201,JSON.stringify(created.body));
  assert.equal(created.body.total_cents,78000);
  assert.equal((await call('/orders','POST',payload)).body.id,created.body.id);
  const path='/orders/'+created.body.id;
  assert.equal((await call(path+'/state','PATCH',{version:1,state:'accepted'})).status,200);
  const ticket=app.db.prepare('SELECT content FROM point_print_jobs WHERE order_id=?').get(created.body.id);
  assert.match(ticket.content,/Boneless · 250 g · BBQ \+ Buffalo.*Boneless · \$500\.00 · 1200 g · BBQ \+ Mango habanero.*Salsas aparte/);
  assert.equal((await call(path+'/state','PATCH',{version:2,state:'preparing'})).status,200);
  const {body:inventory}=await call('/inventory');
  assert.equal(inventory[0].stock,700);
  const {body:detail}=await call(path);
  assert.deepEqual(detail.items.map(item=>item.stock_ready),[1,0]);
  const {body:[kitchen]}=await call('/kitchen');
  assert.equal(kitchen.items[1].manual_stock,1);
  const changed={...custom,wing_options:{...custom.wing_options,amount_cents:52500,serving_quantity:1250}};
  const updated=await call(path,'PATCH',{version:3,reason:'Ajuste del importe',items:[
    {...standard,line_id:detail.items[0].id,variant_id:detail.items[0].variant_id},{...changed,line_id:detail.items[1].id}
  ]});
  assert.equal(updated.status,200,JSON.stringify(updated.body));
  assert.equal(updated.body.total_cents,80500);
  assert.equal((await call('/inventory')).body[0].stock,700);
  const latest=app.db.prepare('SELECT content FROM point_print_jobs WHERE order_id=? ORDER BY part DESC LIMIT 1').get(created.body.id);
  assert.match(latest.content,/COMANDA ACTUALIZADA.*Boneless · \$525\.00 · 1250 g · BBQ \+ Mango habanero/);
});

test('conserva las notas en pedidos largos y cancela una impresión que la Point todavía no recogió',async t => {
  const app = await harness(printerConfig);
  t.after(app.close);
  const order = await orderFixture(app);
  const lines = Array.from({ length:50 },(_,index) => ({
    product_id:order.productId,quantity:1,diner_number:index<40?2:3,notes:`Nota especial ${index+1} · `+'a'.repeat(170)
  }));
  const large = await order.anotherOrder(lines);
  assert.equal(large.status,201);
  const path = '/orders/' + large.body.id;
  const owner = await app.login();
  assert.equal((await owner.call(path+'/state','PATCH',{ version:1,state:'accepted' })).status,200);
  const parts = app.db.prepare('SELECT content FROM point_print_jobs WHERE order_id=? ORDER BY part').all(large.body.id);
  assert.ok(parts.length>1);
  for (const [index,{ content }] of parts.entries()) {
    assert.ok(content.length>=100 && content.length<=4096);
    assert.ok(content.includes(`Parte ${index+1}/${parts.length}`));
  }
  const allText = parts.map(part => part.content).join('');
  for (let line=1;line<=50;line++) assert.ok(allText.includes(`Nota especial ${line} ·`));
  for (const {content} of parts) {
    if (/Nota especial (?:[1-9]|[1-3]\d|40) ·/.test(content)) assert.ok(content.includes('{b}CLIENTE 2{/b}'));
    if (/Nota especial (?:4[1-9]|50) ·/.test(content)) assert.ok(content.includes('{b}CLIENTE 3{/b}'));
  }

  let sent = 0;
  let cancelled = 0;
  const fetchPoint = async (url,options) => {
    if (url.includes('/list?')) return terminalList();
    if (url.endsWith('/actions')) {
      sent++;
      return reply({ id:'action-1',status:'created' },201);
    }
    if (url.endsWith('/cancel')) {
      assert.ok(options.headers['X-Idempotency-Key'].startsWith('cancel-'));
      cancelled++;
      return new Response(null,{ status:200 });
    }
    return reply({ status:'created' });
  };
  const now = Date.now();
  const tick = time => processPointPrint(app.db,app.config.pointPrinter,{ now:time,fetchPoint });
  await tick(now);
  assert.equal((await owner.call(path+'/state','PATCH',{ version:2,state:'cancelled',reason:'Prueba de cancelación' })).status,200);
  for (let n=0;n<parts.length;n++) await tick(now+2_000);
  assert.equal(sent,1);
  assert.equal(cancelled,1);
  assert.equal((await owner.call(path)).body.point_print,'cancelled');
});
