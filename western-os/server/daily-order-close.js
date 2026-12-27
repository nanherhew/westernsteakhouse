import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { changed, found, HttpError, versioned } from './core.js';
import { accrueLoyalty } from './customers.js';
import { audit, transaction } from './db.js';
import { paymentMethods, recordOrderPayment } from './order-payments.js';

const openOrders = `SELECT o.id,o.branch_id,o.state,o.source,o.channel,o.version,o.method,o.created_at,o.total_cents,o.customer_id,o.fee_cents,
  t.name AS table_name,d.deferred_on,COALESCE((SELECT SUM(p.cents) FROM cash_entries p WHERE p.order_id=o.id),0) AS paid_cents
  FROM orders o LEFT JOIN restaurant_tables t ON t.id=o.table_id LEFT JOIN order_close_deferrals d ON d.order_id=o.id
  WHERE o.state NOT IN ('cancelled','closed')`;

const utcDate = value => new Date(value.replace(' ','T')+(value.length===19?'Z':''));

function closeCalendar(zone,now) {
  const dateFormat = new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'});
  const clock = new Intl.DateTimeFormat('en-GB',{ timeZone:zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23' });
  const today = dateFormat.format(now);
  return { today, classify(order) {
    const date = utcDate(order.created_at);
    const day = dateFormat.format(date);
    if (day>=today) return null;
    const time = clock.format(date);
    const due = order.total_cents-order.paid_cents;
    const reasons = [];
    if (time>='22:30') reasons.push('late');
    if (order.source==='web' && order.state==='pending') reasons.push('web_pending');
    if (order.state!=='delivered') reasons.push('not_delivered');
    if (due>0) reasons.push('unpaid');
    if (due<0) reasons.push('overpaid');
    if (due>0 && !paymentMethods.includes(order.method)) reasons.push('method_missing');
    return { day,time,due,reasons,deferred:order.deferred_on===today };
  } };
}

function systemActor(db,branch) {
  db.prepare(`INSERT INTO users(email,name,active,branch_id,system_account)
    VALUES (lower(hex(randomblob(16)))||'@cierre.western.invalid','Cierre automático',0,?,1)
    ON CONFLICT(branch_id) WHERE system_account=1 DO NOTHING`).run(branch);
  return db.prepare('SELECT id,branch_id FROM users WHERE branch_id=? AND system_account=1').get(branch);
}

function sessionFor(db,user,order,day,today) {
  const active = db.prepare('SELECT id,opened_at FROM cash_sessions WHERE branch_id=? AND closed_at IS NULL').get(order.branch_id);
  if (active && (day===today || utcDate(active.opened_at)<=utcDate(order.created_at))) return active.id;
  if (day===today) throw new HttpError(409,'Abre la caja de hoy antes de registrar el cobro.');
  const prior = db.prepare('SELECT id FROM cash_sessions WHERE branch_id=? AND regularization_day=?').get(order.branch_id,day);
  if (prior) return prior.id;
  const session = db.prepare(`INSERT INTO cash_sessions(branch_id,open_by,opening_cents,close_by,closed_at,regularization_day,notes)
    VALUES (?,?,0,?,CURRENT_TIMESTAMP,?,'Saldos de pedidos cerrados fuera de su turno de caja')`).run(order.branch_id,user.id,user.id,day);
  return session.lastInsertRowid;
}

function finishOrder(db,config,user,order,review,method,automatic,paidOn,today) {
  const reason = automatic ? 'Cierre automático de fin de día' : 'Cierre confirmado en Caja';
  if (review.due>0) {
    if(automatic)throw new Error('No se permite registrar pagos automáticos.');
    if (!paymentMethods.includes(method)) throw new HttpError(422,'Selecciona el método con el que se liquidó el saldo.');
    if(!paidOn || paidOn<review.day || paidOn>today)throw new HttpError(422,'Indica la fecha real del cobro, desde el día del pedido hasta hoy.');
    const sessionId = sessionFor(db,user,order,paidOn,today);
    recordOrderPayment(db,user,order.id,sessionId,{
      method,cents:review.due,tip_cents:0,reference:reason,request_id:randomUUID()
    },paidOn,'Pedido '+order.id+' · '+reason);
  }
  changed(db.prepare("UPDATE orders SET state='closed',version=version+1 WHERE id=? AND version=?").run(order.id,order.version));
  db.prepare("INSERT INTO order_history(order_id,state,user_id,reason) VALUES (?,'closed',?,?)").run(order.id,user.id,reason);
  db.prepare('DELETE FROM order_close_deferrals WHERE order_id=?').run(order.id);
  accrueLoyalty(db,config,user,{ ...order,state:'closed' },review.day);
  audit(db,user,automatic?'close-at-day-end':'confirm-day-end-close','order',order.id,{
    from:order.state,order_day:review.day,booked_on:review.due?paidOn:null,registered_cents:review.due,review:review.reasons
  });
}

export function closePastOrders(db,config,now=new Date(),onError=console.error) {
  const calendar = closeCalendar(config.zone,now);
  const candidates = db.prepare(`${openOrders} ORDER BY o.id`).iterate();
  const ids = [];
  for (const row of candidates) {
    const review = calendar.classify(row);
    if (review && !review.deferred && review.reasons.length===0) ids.push(row.id);
  }
  const current = db.prepare(`${openOrders} AND o.id=?`);
  for (const id of ids) {
    try {
      transaction(db,()=>{
        const row = current.get(id);
        const review = row && calendar.classify(row);
        if (!review || review.deferred || review.reasons.length) return;
        finishOrder(db,config,systemActor(db,row.branch_id),row,review,row.method,true);
      });
    } catch (error) {
      onError('No se pudo aplicar el cierre de fin de día al pedido #'+id+'.',error);
    }
  }
}

export function startDailyOrderClose(db,config) {
  const run = () => {
    try { closePastOrders(db,config); }
    catch (error) { console.error('No se pudo revisar el cierre de fin de día.',error); }
  };
  run();
  const timer = setInterval(run,60_000);
  return ()=>clearInterval(timer);
}

export function orderCloseReviews(db,config,branch,now=new Date()) {
  const calendar = closeCalendar(config.zone,now);
  const rows = db.prepare(`${openOrders} AND o.branch_id=? ORDER BY o.created_at,o.id`).all(branch);
  return rows.flatMap(row=>{
    const review = calendar.classify(row);
    if (!review || (!review.deferred && review.reasons.length===0)) return [];
    const { id,state,version,channel,method,table_name } = row;
    return [{ id,state,version,channel,method,table_name,today:calendar.today,...review }];
  });
}

const decisionInput = z.object({ ...versioned,decision:z.enum(['close','leave-open']),
  expected_due_cents:z.number().int(),method:z.enum(paymentMethods).optional(),confirmed:z.boolean().optional(),paid_on:z.iso.date().optional() });

export function decideOrderClose(db,config,user,id,input,now=new Date()) {
  const value = decisionInput.parse(input);
  const calendar = closeCalendar(config.zone,now);
  return transaction(db,()=>{
    const order = found(db.prepare(`${openOrders} AND o.branch_id=? AND o.id=?`).get(user.branch_id,id));
    const review = calendar.classify(order);
    if (!review || (!review.deferred && review.reasons.length===0) || order.version!==value.version || review.due!==value.expected_due_cents) {
      throw new HttpError(409,'El pedido o su saldo cambió. Actualiza la revisión de Caja.');
    }
    if (value.decision==='close') {
      if (review.due<0) throw new HttpError(409,'El cobro registrado supera el total del pedido.');
      if (!value.confirmed || (review.due>0 && !value.method)) throw new HttpError(422,'Confirma la entrega y el pago recibido.');
      if (order.state==='pending') throw new HttpError(409,'Resuelve el pedido pendiente en Ventas antes de cerrar.');
      finishOrder(db,config,user,order,review,value.method,false,value.paid_on,calendar.today);
      return { state:'closed' };
    }
    db.prepare(`INSERT INTO order_close_deferrals(order_id,deferred_on) VALUES (?,?)
      ON CONFLICT(order_id) DO UPDATE SET deferred_on=excluded.deferred_on`).run(id,calendar.today);
    audit(db,user,'defer-day-end-close','order',id,{ review_on:calendar.today });
    return { state:order.state };
  });
}
