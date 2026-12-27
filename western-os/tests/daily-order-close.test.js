import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { closePastOrders, decideOrderClose, orderCloseReviews } from '../server/daily-order-close.js';
import { recordOrderPayment } from '../server/order-payments.js';
import { harness } from './harness.js';

function orderFixture(db,createdAt,{state='preparing',source='pos',method='cash',tableId=null,total=10000}={}) {
  return db.prepare(`INSERT INTO orders(branch_id,source,channel,state,table_id,contact_name,phone,address,notes,method,fee_cents,total_cents,
    request_id,request_hash,created_at) VALUES (1,?,'pickup',?,?,'','','','',?,0,?,?,'',?)`)
    .run(source,state,tableId,method,total,randomUUID(),createdAt).lastInsertRowid;
}

const stateFor = (db,id) => db.prepare('SELECT state FROM orders WHERE id=?').get(id).state;
const noErrors = (message,error) => assert.fail(message+' '+error.stack);

test('cierra a medianoche y recupera pedidos atrasados sin volver a cobrar abonos ni alterar cortes previos',async t=>{
  const app = await harness();
  t.after(app.close);
  const { db,config } = app;
  const { call,me } = await app.login();
  const cashier = { id:me.id,branch_id:1 };
  const table = await call('/tables','POST',{name:'Mesa de cierre',area:'Comedor',seats:4});
  assert.equal(table.status,201);
  const oldCut = db.prepare(`INSERT INTO cash_sessions(branch_id,open_by,opening_cents,opened_at,close_by,closed_at,counted_cents,expected_cents)
    VALUES (1,?,0,'2026-12-10 18:00:00',?,'2026-12-11 05:00:00',3500,3500)`).run(me.id,me.id).lastInsertRowid;
  const active = db.prepare("INSERT INTO cash_sessions(branch_id,open_by,opening_cents,opened_at) VALUES (1,?,1000,'2026-12-15 19:00:00')")
    .run(me.id).lastInsertRowid;
  const older = orderFixture(db,'2026-12-10 23:59:00',{tableId:table.body.id});
  const paid = orderFixture(db,'2026-12-11 01:01:00',{state:'delivered',method:'card',total:3500});
  const sameDay = orderFixture(db,'2026-12-11 02:00:00',{method:'transfer',total:2300});
  const partial = orderFixture(db,'2026-12-16 04:29:59');
  const late = orderFixture(db,'2026-12-16 04:30:00');
  const today = orderFixture(db,'2026-12-16 06:00:01');
  const cancelled = orderFixture(db,'2026-12-10 22:00:00',{state:'cancelled'});
  const pay = (id,session,cents,method,day)=>recordOrderPayment(db,cashier,id,session,{
    method,cents,tip_cents:0,reference:'',request_id:randomUUID()
  },day);
  pay(paid,oldCut,3500,'card','2026-12-10');
  pay(partial,active,2500,'cash','2026-12-15');

  closePastOrders(db,config,new Date('2026-12-16T05:59:59Z'),noErrors);
  assert.equal(stateFor(db,older),'preparing');
  assert.equal(stateFor(db,partial),'preparing');
  assert.equal(stateFor(db,late),'preparing');
  const midnight = new Date('2026-12-16T06:00:01Z');
  for (let i=0;i<2;i++) closePastOrders(db,config,midnight,noErrors);
  assert.deepEqual([older,paid,sameDay,partial,late,today,cancelled].map(id=>stateFor(db,id)),[
    'preparing','closed','preparing','preparing','preparing','preparing','cancelled'
  ]);
  assert.equal((await call('/tables')).body.find(row=>row.id===table.body.id).order_id,older);
  const entries = db.prepare(`SELECT order_id,p.cents,p.method,f.booked_on,p.cash_session_id FROM payments p
    JOIN financial_transactions f ON f.order_payment_id=p.id ORDER BY p.id`).all();
  assert.deepEqual(entries.map(row=>Object.values(row)),[
    [paid,3500,'card','2026-12-10',oldCut],[partial,2500,'cash','2026-12-15',active]
  ]);
  const reviews=orderCloseReviews(db,config,1,midnight);
  assert.equal(reviews.find(r=>r.id===partial).due,7500);
  assert.ok(reviews.find(r=>r.id===late).reasons.includes('late'));
  assert.ok(!reviews.find(r=>r.id===partial).reasons.includes('late'));
  const sessions = (await call('/cash-sessions')).body;
  assert.equal(sessions.find(row=>row.id===oldCut).expected_cents,3500);
  assert.equal(sessions.find(row=>row.id===active).expected_cents,3500);
  const actor = db.prepare('SELECT id,name FROM users WHERE system_account=1').get();
  assert.equal(actor.name,'Cierre automático');
  assert.equal((await call('/access/users')).body.some(row=>row.id===actor.id),false);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM order_history WHERE user_id=? AND state='closed'").get(actor.id).count,1);
});

test('Caja revisa pedidos tardíos y dudosos, permite dejarlos abiertos y valida el saldo antes de confirmar',async t=>{
  const app = await harness();
  t.after(app.close);
  const { db,config } = app;
  const { call,me } = await app.login();
  const late = orderFixture(db,'2024-12-16 04:30:00',{method:'transfer'});
  const web = orderFixture(db,'2024-12-15 22:00:00',{source:'web',state:'pending'});
  const missing = orderFixture(db,'2024-12-15 23:00:00',{method:'other'});
  const reviewPath = '/cash-sessions/order-review';
  const now = new Date('2024-12-16T06:00:00Z');
  closePastOrders(db,config,now,noErrors);
  const reviews = await call(reviewPath);
  assert.deepEqual(reviews.body.map(row=>[row.id,row.reasons]),[[web,['web_pending','not_delivered','unpaid']],[missing,['not_delivered','unpaid','method_missing']],[late,['late','not_delivered','unpaid']]]);
  const kitchenEmail = 'cocina.pruebas@gmail.com';
  assert.equal((await call('/access/users','POST',{email:kitchenEmail,roles:['kitchen']})).status,201);
  const kitchen = await app.login({sub:'333333333333333333333',email:kitchenEmail,email_verified:true,name:'Cocina'});
  assert.equal(kitchen.status,200);
  assert.equal((await kitchen.call(reviewPath)).status,403);
  const result = (decision,due=10000,values={})=>({version:1,decision,expected_due_cents:due,...values});
  assert.equal((await call(reviewPath+'/'+late,'PATCH',result('close',9000))).status,409);
  const cashier={id:me.id,branch_id:1};
  assert.equal(decideOrderClose(db,config,cashier,late,result('leave-open'),now).state,'preparing');
  assert.equal(orderCloseReviews(db,config,1,now).find(row=>row.id===late).deferred,true);
  const tomorrow = new Date('2024-12-17T06:00:00Z');
  closePastOrders(db,config,tomorrow,noErrors);
  assert.equal(orderCloseReviews(db,config,1,tomorrow).find(row=>row.id===late).deferred,false);
  assert.equal((await call(reviewPath+'/'+missing,'PATCH',result('close'))).status,422);
  assert.equal((await call(reviewPath+'/'+missing,'PATCH',result('close',10000,{method:'card',confirmed:true}))).status,422);
  assert.equal((await call(reviewPath+'/'+missing,'PATCH',result('close',10000,{method:'card',confirmed:true,paid_on:'2024-12-14'}))).status,422);
  assert.equal((await call(reviewPath+'/'+missing,'PATCH',result('close',10000,{method:'card',confirmed:true,paid_on:'2024-12-16'}))).status,200);
  assert.equal(db.prepare('SELECT booked_on FROM financial_transactions WHERE order_payment_id IS NOT NULL').get().booked_on,'2024-12-16');
  assert.equal((await call(reviewPath+'/'+late,'PATCH',result('close'))).status,422);
  assert.equal((await call(reviewPath+'/'+late,'PATCH',result('close',10000,{method:'transfer',confirmed:true,paid_on:'2024-12-15'}))).status,200);
  assert.equal((await call(reviewPath+'/'+late,'PATCH',result('close'))).status,404);
  assert.equal(stateFor(db,web),'pending');
  assert.deepEqual(db.prepare('SELECT order_id,method,user_id FROM payments ORDER BY id').all().map(row=>Object.values(row)),[
    [missing,'card',me.id],[late,'transfer',me.id]
  ]);
});
