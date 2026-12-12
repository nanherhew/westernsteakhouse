import { Router } from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { audit, transaction } from './db.js';
import { changed, day, digest, found, HttpError, id, label, localDay, pathId, requirePermission, text, token, versioned } from './core.js';

const phone = z.string().trim().regex(/^[+\d\s().-]{8,25}$/);
function normalizedPhone(value) {
  const digits=value.replace(/\D/g,'');
  if (digits.length===12 && digits.startsWith('52')) return digits.slice(2);
  if (digits.length>=8 && digits.length<=15) return digits;
  throw new HttpError(422,'Escribe un teléfono válido.');
}
const customerInput=z.object({
  name:label(), phone, email:z.union([z.email().max(180),z.literal('')]).default(''),
  channel:z.enum(['pos','website','reservation','manual']).default('manual'),
  address:text(400), notes:text(600), preferences:text(600), tags:text(150),
  marketing_consent:z.boolean().default(false)
});
const limits=z.number().int().positive().max(100_000_000);
const ruleInput=z.object({ spend_cents:limits,points:z.number().int().min(1).max(10000),starts_on:day,ends_on:day.nullable(),enabled:z.boolean() })
  .refine(value=>!value.ends_on || value.ends_on>=value.starts_on,'El fin debe ser igual o posterior al inicio.');
const rewardInput=z.object({name:label(),description:text(500),points:limits,available:z.boolean(),starts_on:day,ends_on:day.nullable(),max_per_account:z.number().int().min(1).max(1000)})
  .refine(value=>!value.ends_on || value.ends_on>=value.starts_on,'El fin debe ser igual o posterior al inicio.');
const privateToken=z.string().regex(/^[\w-]{43}$/);
const balance=(db,account)=>db.prepare('SELECT COALESCE(SUM(points),0) AS balance FROM loyalty_entries WHERE account_id=?').get(account).balance;
const getCustomer=(db,branch,key)=>found(db.prepare('SELECT * FROM customers WHERE branch_id=? AND id=? AND anonymized_at IS NULL').get(branch,key));
const getAccount=(db,customer)=>db.prepare('SELECT id,active FROM loyalty_accounts WHERE customer_id=?').get(customer);
const eligibleRewards=(db,branch,date)=>db.prepare(`SELECT id,name,description,points,max_per_account FROM loyalty_rewards
  WHERE branch_id=? AND available=1 AND starts_on<=? AND (ends_on IS NULL OR ends_on>=?) ORDER BY points,name`).all(branch,date,date);

export function accrueLoyalty(db,config,user,order) {
  if (!order.customer_id || order.state!=='closed' || order.total_cents<=order.fee_cents) return;
  const account=getAccount(db,order.customer_id);
  if (!account?.active) return;
  const today=localDay(config.zone);
  const rule=db.prepare(`SELECT points,spend_cents FROM loyalty_rules WHERE branch_id=? AND enabled=1 AND starts_on<=?
    AND (ends_on IS NULL OR ends_on>=?)`).get(user.branch_id,today,today);
  if(!rule)return;
  const points=Math.floor((order.total_cents-order.fee_cents)/rule.spend_cents)*rule.points;
  if(points===0)return;
  const inserted=db.prepare(`INSERT INTO loyalty_entries(account_id,order_id,points,type,detail,user_id) VALUES (?,?,?,'earned',?,?)
    ON CONFLICT(order_id) DO NOTHING`).run(account.id,order.id,points,rule.points+' punto(s) por '+rule.spend_cents+' centavos elegibles',user.id);
  if(inserted.changes)audit(db,user,'earn','loyalty-account',account.id,{ order_id:order.id,points });
}

export function publicCard(db,config,value) {
  const key=privateToken.parse(value);
  const account=found(db.prepare(`SELECT a.id,c.branch_id,c.name FROM loyalty_accounts a JOIN customers c ON c.id=a.customer_id
    WHERE a.lookup_hash=? AND a.active=1 AND c.anonymized_at IS NULL`).get(digest(key)));
  return { name:account.name,points:balance(db,account.id),rewards:eligibleRewards(db,account.branch_id,localDay(config.zone)),
    history:db.prepare('SELECT points,type,created_at FROM loyalty_entries WHERE account_id=? ORDER BY id DESC LIMIT 25').all(account.id) };
}

export function customersRouter(db,config) {
  const router=Router();
  const crm=requirePermission('customers.manage');
  const loyalty=requirePermission('loyalty.manage');
  const find=(req)=>getCustomer(db,req.user.branch_id,pathId.parse(req.params.id));
  router.get('/customers/lookup',requirePermission('orders.manage'),(req,res)=>{
    const digits=normalizedPhone(phone.parse(req.query.phone));
    const row=db.prepare('SELECT id,name FROM customers WHERE branch_id=? AND phone_key=? AND anonymized_at IS NULL').get(req.user.branch_id,digits);
    res.json(row??null);
  });
  router.get('/customers',crm,(req,res)=>{
    const q=text(100).parse(req.query.q);
    const searchDigits=q.replace(/\D/g,'');
    const rows=db.prepare(`SELECT c.id,c.name,c.phone,c.email,c.tags,c.marketing_consent,
      (SELECT COUNT(*) FROM orders o WHERE o.customer_id=c.id AND o.state='closed') AS visits,
      (SELECT COALESCE(SUM(total_cents),0) FROM orders o WHERE o.customer_id=c.id AND o.state='closed') AS spent_cents,
      (SELECT MAX(created_at) FROM orders o WHERE o.customer_id=c.id AND o.state='closed') AS last_order
      FROM customers c WHERE branch_id=? AND anonymized_at IS NULL AND (instr(lower(name),lower(?))>0 OR (?<>'' AND instr(phone_key,?)>0))
      ORDER BY name LIMIT 200`).all(req.user.branch_id,q,searchDigits,searchDigits);
    res.json(rows);
  });
  router.get('/customers/:id',crm,(req,res)=>{
    const row=find(req);
    const orders=db.prepare('SELECT id,state,total_cents,created_at FROM orders WHERE customer_id=? ORDER BY id DESC LIMIT 100').all(row.id);
    const reservations=db.prepare('SELECT id,booked_on,booked_time,state,guests FROM reservations WHERE customer_id=? ORDER BY id DESC LIMIT 100').all(row.id);
    const account=getAccount(db,row.id);
    res.json({ ...row,orders,reservations,account:account?{ ...account,points:balance(db,account.id) }:null });
  });
  function save(req,res) {
    const editing=req.method==='PATCH';
    const value=(editing?customerInput.extend(versioned):customerInput).parse(req.body);
    const user=req.user;
    const result=transaction(db,()=>{
      const args=[value.name,value.phone,normalizedPhone(value.phone),value.email,value.channel,value.address,value.notes,value.preferences,value.tags,Number(value.marketing_consent)];
      const now=value.marketing_consent?new Date().toISOString():null;
      let saved;
      if(editing){
        const row=find(req);
        const consent=Boolean(row.marketing_consent)===value.marketing_consent?row.consent_at:now;
        changed(db.prepare(`UPDATE customers SET name=?,phone=?,phone_key=?,email=?,channel=?,address=?,notes=?,preferences=?,tags=?,marketing_consent=?,
          consent_at=?,version=version+1 WHERE id=? AND version=?`).run(...args,consent,row.id,value.version));
        saved=row.id;
      }else{
        saved=db.prepare(`INSERT INTO customers(name,phone,phone_key,email,channel,address,notes,preferences,tags,marketing_consent,consent_at,branch_id)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(...args,now,user.branch_id).lastInsertRowid;
      }
      audit(db,user,editing?'update':'create','customer',saved,{marketing_consent:value.marketing_consent});
      return saved;
    });
    res.status(editing?200:201).json({id:result});
  }
  router.post('/customers',crm,save);
  router.patch('/customers/:id',crm,save);
  router.post('/customers/:id/anonymize',crm,(req,res)=>{
    const {reason,version}=z.object({reason:label(250),...versioned}).parse(req.body);
    transaction(db,()=>{
      const customer=find(req);
      if(db.prepare("SELECT 1 FROM orders WHERE customer_id=? AND state NOT IN ('closed','cancelled')").get(customer.id)) {
        throw new HttpError(409,'Cierra los pedidos activos antes de anonimizar este perfil.');
      }
      changed(db.prepare(`UPDATE customers SET name='Cliente anonimizado',phone='',phone_key='',email='',address='',notes='',preferences='',tags='',
        marketing_consent=0,consent_at=NULL,anonymized_at=CURRENT_TIMESTAMP,version=version+1 WHERE id=? AND version=?`).run(customer.id,version));
      db.prepare("UPDATE orders SET contact_name='',phone='',address='',notes='',tracking_hash=NULL,tracking_expires=NULL WHERE customer_id=?").run(customer.id);
      db.prepare("UPDATE reservations SET name='Cliente anonimizado',phone='',notes='' WHERE customer_id=?").run(customer.id);
      db.prepare('UPDATE loyalty_accounts SET active=0 WHERE customer_id=?').run(customer.id);
      audit(db,req.user,'anonymize','customer',customer.id,{reason});
    });
    res.sendStatus(204);
  });
  router.post('/orders/:id/customer',requirePermission('orders.manage'),(req,res)=>{
    const {customer_id,version}=z.object({customer_id:id,...versioned}).parse(req.body);
    const orderId=pathId.parse(req.params.id);
    transaction(db,()=>{
      getCustomer(db,req.user.branch_id,customer_id);
      const row=found(db.prepare('SELECT id,state FROM orders WHERE id=? AND branch_id=?').get(orderId,req.user.branch_id));
      if(['closed','cancelled'].includes(row.state))throw new HttpError(409,'Vincula el cliente antes de cerrar el pedido.');
      changed(db.prepare('UPDATE orders SET customer_id=?,version=version+1 WHERE id=? AND version=?').run(customer_id,orderId,version));
      audit(db,req.user,'link','order',orderId,{customer_id});
    });
    res.sendStatus(204);
  });
  router.get('/loyalty',loyalty,(req,res)=>{
    const branch=req.user.branch_id;
    res.json({
      rule:db.prepare('SELECT * FROM loyalty_rules WHERE branch_id=?').get(branch)??null,
      rewards:db.prepare('SELECT * FROM loyalty_rewards WHERE branch_id=? ORDER BY name').all(branch)
    });
  });
  router.post('/loyalty/rule',requirePermission('loyalty.configure'),(req,res)=>{
    const value=ruleInput.parse(req.body);
    transaction(db,()=>{
      db.prepare(`INSERT INTO loyalty_rules(branch_id,spend_cents,points,starts_on,ends_on,enabled) VALUES (?,?,?,?,?,?)
        ON CONFLICT(branch_id) DO UPDATE SET spend_cents=excluded.spend_cents,points=excluded.points,starts_on=excluded.starts_on,ends_on=excluded.ends_on,enabled=excluded.enabled`)
        .run(req.user.branch_id,value.spend_cents,value.points,value.starts_on,value.ends_on,Number(value.enabled));
      audit(db,req.user,'configure','loyalty-rule',req.user.branch_id,{points:value.points,spend_cents:value.spend_cents,enabled:value.enabled});
    });
    res.sendStatus(204);
  });
  router.post('/loyalty/rewards',requirePermission('loyalty.configure'),(req,res)=>{
    const value=rewardInput.parse(req.body);
    const saved=transaction(db,()=>{
      const row=db.prepare('INSERT INTO loyalty_rewards(branch_id,name,description,points,available,starts_on,ends_on,max_per_account) VALUES (?,?,?,?,?,?,?,?)')
        .run(req.user.branch_id,value.name,value.description,value.points,Number(value.available),value.starts_on,value.ends_on,value.max_per_account);
      audit(db,req.user,'create','loyalty-reward',row.lastInsertRowid,{points:value.points});
      return row.lastInsertRowid;
    });
    res.status(201).json({id:saved});
  });
  router.post('/customers/:id/loyalty-card',loyalty,async(req,res)=>{
    const qr=token();
    const key=token();
    const image=await QRCode.toDataURL('WESTERN:'+qr,{ errorCorrectionLevel:'M',width:220,margin:2 });
    const row=transaction(db,()=>{
      const customer=find(req);
      const current=getAccount(db,customer.id);
      if(current){
        db.prepare('UPDATE loyalty_accounts SET qr_id_hash=?,lookup_hash=?,active=1 WHERE id=?').run(digest(qr),digest(key),current.id);
      }else{
        db.prepare('INSERT INTO loyalty_accounts(customer_id,qr_id_hash,lookup_hash) VALUES (?,?,?)').run(customer.id,digest(qr),digest(key));
      }
      const account=getAccount(db,customer.id);
      audit(db,req.user,current?'rotate':'issue','loyalty-account',account.id);
      return {id:account.id,points:balance(db,account.id),key,image,identifier:'WESTERN:'+qr};
    });
    res.status(201).json(row);
  });
  router.post('/customers/:id/loyalty-revoke',loyalty,(req,res)=>{
    transaction(db,()=>{
      const account=found(getAccount(db,find(req).id));
      db.prepare('UPDATE loyalty_accounts SET active=0 WHERE id=?').run(account.id);
      audit(db,req.user,'revoke','loyalty-account',account.id);
    });
    res.sendStatus(204);
  });
  router.post('/loyalty/identify',loyalty,(req,res)=>{
    const {identifier}=z.object({identifier:z.string().regex(/^WESTERN:[\w-]{43}$/)}).parse(req.body);
    const row=found(db.prepare(`SELECT c.id,c.name FROM loyalty_accounts a JOIN customers c ON c.id=a.customer_id WHERE a.qr_id_hash=?
      AND a.active=1 AND c.branch_id=? AND c.anonymized_at IS NULL`).get(digest(identifier.slice(8)),req.user.branch_id));
    res.json(row);
  });
  router.post('/customers/:id/loyalty-redeem',loyalty,(req,res)=>{
    const {reward_id,request_id}=z.object({reward_id:id,request_id:z.uuid()}).parse(req.body);
    const branch=req.user.branch_id;
    const result=transaction(db,()=>{
      const account=found(getAccount(db,find(req).id));
      if(!account.active)throw new HttpError(409,'La tarjeta está revocada.');
      const previous=db.prepare('SELECT reward_id,account_id FROM loyalty_redemptions WHERE request_id=?').get(request_id);
      if(previous){
        if(previous.reward_id!==reward_id || previous.account_id!==account.id)throw new HttpError(409,'Este identificador ya corresponde a otro canje.');
        return {balance:balance(db,account.id)};
      }
      const reward=found(eligibleRewards(db,branch,localDay(config.zone)).find(row=>row.id===reward_id));
      if(balance(db,account.id)<reward.points)throw new HttpError(422,'El saldo no cubre esta recompensa.');
      const used=db.prepare('SELECT COUNT(*) AS n FROM loyalty_redemptions WHERE account_id=? AND reward_id=?').get(account.id,reward.id).n;
      if(used>=reward.max_per_account)throw new HttpError(409,'Este cliente alcanzó el límite de canjes.');
      const entry=db.prepare("INSERT INTO loyalty_entries(account_id,points,type,detail,user_id) VALUES (?,?,'redeemed',?,?)")
        .run(account.id,-reward.points,reward.name,req.user.id);
      db.prepare('INSERT INTO loyalty_redemptions(entry_id,reward_id,account_id,request_id) VALUES (?,?,?,?)').run(entry.lastInsertRowid,reward.id,account.id,request_id);
      audit(db,req.user,'redeem','loyalty-account',account.id,{reward_id,points:-reward.points});
      return {balance:balance(db,account.id)};
    });
    res.status(201).json(result);
  });
  return router;
}
