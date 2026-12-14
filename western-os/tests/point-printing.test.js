import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { processPointPrint } from '../server/point-printing.js';
import { harness } from './harness.js';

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
    assert.equal(folio,'{b}Comanda #' + order.id + '{/b}');
    assert.equal(channel,'En restaurante');
    assert.match(accepted,/^Aceptado a las (?:[01]\d|2[0-3]):[0-5]\d \/ Propietario de prueba$/);
    assert.deepEqual(lines,[
      '{b}2 x Taco de bistec{/b}',
      '  Nota: Uno sin cebolla (qr)',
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

test('conserva las notas en pedidos largos y cancela una impresión que la Point todavía no recogió',async t => {
  const app = await harness(printerConfig);
  t.after(app.close);
  const order = await orderFixture(app);
  const lines = Array.from({ length:50 },(_,index) => ({
    product_id:order.productId,quantity:1,notes:`Nota especial ${index+1} · `+'a'.repeat(170)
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
