import { Router } from 'express';
import { z } from 'zod';
import { audit, transaction } from './db.js';
import { cents, day, found, HttpError, localDay, pathId, requirePermission, text } from './core.js';

const payment=z.object({
  request_id:z.uuid(), cents:cents.min(1), method:z.enum(['cash','card','transfer']), paid_on:day, reference:text(120)
});
const remainingSQL=`SELECT p.id,p.folio,p.purchased_on,p.due_on,p.total_cents,s.name AS supplier,p.method,
  CASE WHEN p.method IS NULL THEN p.total_cents-COALESCE((SELECT SUM(cents) FROM purchase_payments WHERE purchase_id=p.id),0)
  ELSE 0 END AS balance_cents FROM purchases p JOIN suppliers s ON s.id=p.supplier_id`;

export function payablesRouter(db,config) {
  const router=Router();
  router.use('/payables',requirePermission('finance.manage'));
  router.get('/payables',(req,res)=>{
    const branch=req.user.branch_id;
    const rows=db.prepare(remainingSQL+` WHERE p.branch_id=? AND p.method IS NULL ORDER BY CASE WHEN balance_cents>0 THEN 0 ELSE 1 END,
      p.due_on IS NULL,p.due_on,p.id DESC LIMIT 250`).all(branch);
    res.json({today:localDay(config.zone),accounts:rows});
  });
  router.get('/payables/:id',(req,res)=>{
    const payableId=pathId.parse(req.params.id);
    const row=found(db.prepare(remainingSQL+' WHERE p.branch_id=? AND p.id=? AND p.method IS NULL').get(req.user.branch_id,payableId));
    res.json({...row,payments:db.prepare('SELECT cents,method,paid_on,reference FROM purchase_payments WHERE purchase_id=? ORDER BY id DESC').all(payableId)});
  });
  router.post('/payables/:id/payments',(req,res)=>{
    const payableId=pathId.parse(req.params.id);
    const value=payment.parse(req.body);
    const user=req.user;
    if(value.paid_on>localDay(config.zone))throw new HttpError(422,'La fecha de pago no puede ser futura.');
    const result=transaction(db,()=>{
      const row=found(db.prepare(remainingSQL+' WHERE p.branch_id=? AND p.id=? AND p.method IS NULL').get(user.branch_id,payableId));
      if(value.paid_on<row.purchased_on)throw new HttpError(422,'La fecha de pago es anterior a la compra.');
      const existing=db.prepare('SELECT id,purchase_id,cents,method,paid_on,reference FROM purchase_payments WHERE request_id=?').get(value.request_id);
      if(existing){
        if(existing.purchase_id!==payableId||['cents','method','paid_on','reference'].some(key=>existing[key]!==value[key])){
          throw new HttpError(409,'Identificador de pago en uso.');
        }
        return { id:existing.id,balance_cents:row.balance_cents };
      }
      if(value.cents>row.balance_cents)throw new HttpError(422,'El importe supera el saldo pendiente.');
      const record=db.prepare('INSERT INTO purchase_payments(purchase_id,cents,method,paid_on,reference,request_id,user_id) VALUES (?,?,?,?,?,?,?)')
        .run(payableId,value.cents,value.method,value.paid_on,value.reference,value.request_id,user.id);
      db.prepare(`INSERT INTO financial_transactions(branch_id,type,category,description,cents,booked_on,method,purchase_payment_id,user_id)
        VALUES (?,'expense','Compra',?,?,?,?,?,?)`).run(user.branch_id,row.folio,value.cents,value.paid_on,value.method,record.lastInsertRowid,user.id);
      audit(db,user,'register','purchase-payment',record.lastInsertRowid,{purchase_id:payableId,cents:value.cents,method:value.method});
      return { id:record.lastInsertRowid,balance_cents:row.balance_cents-value.cents };
    });
    res.status(201).json(result);
  });
  return router;
}
