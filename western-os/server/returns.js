import {z} from 'zod';
import {audit,transaction} from './db.js';
import {cents,found,HttpError,id,label,localDay,pathId,versioned} from './core.js';

const input=z.object({...versioned,request_id:z.uuid(),payment_id:id,cents:cents.min(1),reason:label(240),
  expected_balance:cents,confirmed:z.literal(true)});

// Records a return already made by the manager. Never sends a financial action to Point.
export function recordReturn(db,config,user,orderId,payload){
  const value=input.parse(payload);
  return transaction(db,()=>{
    const payment=found(db.prepare(`SELECT p.*,o.state,o.version FROM payments p JOIN orders o ON p.order_id=o.id
      WHERE p.id=? AND o.id=? AND o.branch_id=?`).get(value.payment_id,pathId.parse(orderId),user.branch_id));
    const prior=db.prepare('SELECT * FROM payment_returns WHERE request_id=?').get(value.request_id);
    if(prior){
      if(prior.payment_id!==payment.id || prior.cents!==value.cents || prior.reason!==value.reason)
        throw new HttpError(409,'La devolución ya se registró con otros datos.');
      return {id:prior.id};
    }
    if(!['accepted','preparing','ready','delivered'].includes(payment.state)||value.version!==payment.version)
      throw new HttpError(409,'Vuelve a consultar la cuenta abierta.');
    const remaining=db.prepare('SELECT SUM(cents) AS amount FROM cash_entries WHERE payment_id=?').get(payment.id).amount;
    if(remaining!==value.expected_balance||value.cents>remaining)throw new HttpError(409,'Revisa el saldo de ese pago.');
    const session=db.prepare('SELECT id FROM cash_sessions WHERE branch_id=? AND closed_at IS NULL').get(user.branch_id);
    if(!session)throw new HttpError(409,'Abre la caja en la que se efectuó la devolución.');
    const tip=value.cents===remaining?payment.tip_cents:0;
    const key=db.prepare(`INSERT INTO payment_returns(payment_id,cash_session_id,user_id,cents,tip_cents,reason,request_id)
      VALUES(?,?,?,?,?,?,?)`).run(payment.id,session.id,user.id,value.cents,tip,value.reason,value.request_id).lastInsertRowid;
    db.prepare(`INSERT INTO financial_transactions(branch_id,type,category,description,cents,booked_on,method,user_id,return_id)
      VALUES(?,'expense','Devolución',?,?,?,?,?,?)`).run(user.branch_id,'Pedido '+payment.order_id+' · '+value.reason,
        value.cents,localDay(config.zone),payment.method,user.id,key);
    db.prepare('UPDATE orders SET version=version+1 WHERE id=?').run(payment.order_id);
    audit(db,user,'return','payment',payment.id,{order_id:payment.order_id,return_id:key,cents:value.cents,tip,reason:value.reason});
    return {id:key};
  });
}
