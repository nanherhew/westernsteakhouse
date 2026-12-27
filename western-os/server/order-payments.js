import { audit } from './db.js';

export const paymentMethods = ['cash','card','transfer'];
export const paidFor = (db,orderId) => db.prepare('SELECT COALESCE(SUM(cents),0) AS paid FROM cash_entries WHERE order_id=?').get(orderId).paid;

export function recordOrderPayment(db,user,orderId,sessionId,value,day,description='Pedido '+orderId) {
  const paymentId = db.prepare('INSERT INTO payments(order_id,cash_session_id,method,cents,tip_cents,reference,request_id,user_id) VALUES (?,?,?,?,?,?,?,?)')
    .run(orderId,sessionId,value.method,value.cents,value.tip_cents,value.reference,value.request_id,user.id).lastInsertRowid;
  db.prepare(`INSERT INTO financial_transactions(branch_id,type,category,description,cents,booked_on,method,order_payment_id,user_id)
    VALUES (?,'income','Venta',?,?,?,?,?,?)`).run(user.branch_id,description,value.cents,day,value.method,paymentId,user.id);
  audit(db,user,'register','payment',paymentId,{ order_id:orderId,method:value.method,cents:value.cents });
  return paymentId;
}
