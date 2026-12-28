import {sampleTicket} from './point-printing.js';
import {ticketDefaults,ticketSchema,ticketSettings} from './ticket-settings.js';
import { Router } from 'express';
import { z } from 'zod';
import { publicCard } from './customers.js';
import { audit, transaction } from './db.js';
import { createCostReader, recipeView } from './costs.js';
import { groups } from "../../assets/carta/datos.mjs";
import { trackOrder } from './orders.js';
import { cents, changed, day, found, HttpError, id, label, localDay, pathId, requirePermission, text, versioned } from './core.js';
import { createIpRateLimiter } from './rate-limit.js';

const reserve = z.object({ name:label(),phone:z.string().trim().regex(/^[+\d\s()-]{8,25}$/).refine(value=>value.replace(/\D/g,'').length>=8),
  booked_on:day,booked_time:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),guests:z.number().int().min(1).max(100),notes:text(500),website:text(80) });
const contact = z.object({ name:label(),contact:label(150),subject:label(120),message:label(2000),website:text(80) });
function checkHoneypot(input) {
  if (input.website) throw new HttpError(422,'No fue posible recibir la solicitud.');
}
function dateAt(base,offset) {
  const date = new Date(base + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate()+offset);
  return date.toISOString().slice(0,10);
}

export function publicRouter(db,config) {
  const router = Router();
  const publicLimit = (limit, minutes) => createIpRateLimiter(config, {
    windowMs: minutes * 60000,
    limit,
    message: { error: 'Recibimos demasiadas solicitudes. Inténtalo de nuevo en unos minutos.' }
  });
  const createLimit = publicLimit(20,15);
  router.get('/menu',publicLimit(100,5),(_req,res)=>res.json({groups,channel:'whatsapp'}));
  router.post('/orders',(_req,res)=>res.status(410).json({error:'Abre la carta actual y confirma tu pedido por WhatsApp.',menu:'/menu'}));
  router.post('/order-status',publicLimit(60,5),(req,res) => {
    const { key } = z.object({ key:z.string().regex(/^[\w-]{43}$/) }).parse(req.body);
    res.json(trackOrder(db,key));
  });
  router.post('/rewards',publicLimit(30,5),(req,res) => res.json(publicCard(db,config,req.body?.key)));
  router.post('/reservations',createLimit,(req,res) => {
    const value = reserve.parse(req.body);
    checkHoneypot(value);
    const today = localDay(config.zone);
    const now = new Intl.DateTimeFormat('en-GB',{ timeZone:config.zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23' }).format();
    const weekday = new Date(value.booked_on+'T00:00:00Z').getUTCDay();
    const opening = weekday===0 || weekday===6 ? '13:00' : '14:00';
    const closing = weekday>=4 ? '24:00' : '23:00';
    // Friday, Saturday and Sunday inherit the previous evening until 01:00.
    const afterMidnight = [0,5,6].includes(weekday) && value.booked_time<'01:00';
    if (!afterMidnight && (value.booked_time<opening || value.booked_time>=closing)) {
      throw new HttpError(422,'Elige una hora dentro del horario del restaurante para esa fecha.');
    }
    if (value.booked_on<today || (value.booked_on===today && value.booked_time<=now) || value.booked_on>dateAt(today,365)) {
      throw new HttpError(422,'Selecciona una fecha y hora futuras dentro de los próximos doce meses.');
    }
    const result=db.prepare('INSERT INTO reservations(branch_id,name,phone,booked_on,booked_time,guests,notes) VALUES (1,?,?,?,?,?,?)')
      .run(value.name,value.phone,value.booked_on,value.booked_time,value.guests,value.notes);
    res.status(201).json({ id:result.lastInsertRowid,state:'pending' });
  });
  router.post('/contact',createLimit,(req,res) => {
    const value = contact.parse(req.body);
    checkHoneypot(value);
    const result=db.prepare('INSERT INTO contact_requests(branch_id,name,contact,subject,message) VALUES (1,?,?,?,?)')
      .run(value.name,value.contact,value.subject,value.message);
    res.status(201).json({ id:result.lastInsertRowid });
  });
  return router;
}

function filters(req,zone) {
  const today = localDay(zone);
  const base=z.object({from:day.optional(),to:day.optional()}).parse(req.query);
  const from=base.from || dateAt(today,-6);
  const to=base.to || today;
  if (from>to || dateAt(from,366)<to) throw new HttpError(422,'Usa un periodo válido de hasta un año.');
  return { from,to,today };
}
const financialSQL = `SELECT booked_on AS day,
  SUM(CASE WHEN type='income' THEN cents ELSE 0 END) AS income,
  SUM(CASE WHEN type='expense' THEN cents ELSE 0 END) AS expense,
  SUM(CASE WHEN category='Venta' AND order_payment_id IS NOT NULL THEN cents WHEN return_id IS NOT NULL THEN -cents ELSE 0 END) AS sales
  FROM financial_transactions WHERE branch_id=? AND booked_on BETWEEN ? AND ? GROUP BY booked_on ORDER BY booked_on`;

function csvCell(value) {
  const cell=String(value ?? '');
  const safe=typeof value==='string' && /^[\s]*[=+@-]|^[\t\r\n]/u.test(cell) ? "'" + cell : cell;
  return '"' + safe.replaceAll('"','""') + '"';
}

export function serviceRouter(db,config) {
  const router = Router();
  router.post('/ticket-settings/print-test',requirePermission('settings.manage'),(req,res)=>{
    const value=z.object({request_id:z.uuid(),settings:ticketSchema}).parse(req.body);
    if(!config.pointPrinter || req.user.branch_id!==1)throw new HttpError(409,'Configura la Point para imprimir la prueba.');
    const result=transaction(db,()=>{
      const previous=db.prepare('SELECT id,branch_id FROM point_test_jobs WHERE request_key=?').get(value.request_id);
      if(previous){if(previous.branch_id!==req.user.branch_id)throw new HttpError(409,'Identificador de prueba ocupado.');return {id:previous.id};}
      const recent=db.prepare('SELECT id FROM point_test_jobs WHERE branch_id=? AND expires_at>?').get(req.user.branch_id,Date.now()+590000);
      if(recent)throw new HttpError(429,'Espera diez segundos antes de imprimir otra prueba.');
      const number=Number(db.prepare('SELECT coalesce(max(id),0)+1 AS n FROM point_test_jobs').get().n);
      const now=Date.now();
      const id=db.prepare(`INSERT INTO point_test_jobs(branch_id,user_id,part,printer_suffix,content,request_key,next_attempt_at,expires_at)
        VALUES(?,?,1,?,?,?,?,?)`).run(req.user.branch_id,req.user.id,config.pointPrinter.suffix,sampleTicket(value.settings,config.zone,number),value.request_id,now,now+600000).lastInsertRowid;
      audit(db,req.user,'print-test','ticket',id);return {id};
    });res.status(201).json(result);
  });
  router.get('/ticket-settings/print-test/:id',requirePermission('settings.manage'),(req,res)=>{
    const row=found(db.prepare('SELECT id,state,expires_at FROM point_test_jobs WHERE id=? AND branch_id=?').get(pathId.parse(req.params.id),req.user.branch_id));
    if(['queued','sent'].includes(row.state)&&Date.now()>=row.expires_at)row.state='failed';res.json(row);
  });
  router.get('/ticket-settings',requirePermission('settings.manage'),(req,res)=>res.json({values:ticketSettings(db,req.user.branch_id),defaults:ticketDefaults}));
  router.put('/ticket-settings',requirePermission('settings.manage'),(req,res)=>{
    const value=ticketSchema.parse(req.body);
    transaction(db,()=>{
      db.prepare("INSERT INTO settings(branch_id,key,value) VALUES (?,'ticket',?) ON CONFLICT(branch_id,key) DO UPDATE SET value=excluded.value").run(req.user.branch_id,JSON.stringify(value));
      audit(db,req.user,'update','ticket-settings',null,value);
    });
    res.json(value);
  });
  const finance = requirePermission('finance.manage');
  const event = requirePermission('events.manage');
  const contacts = requirePermission('contact.manage');
  router.get('/dashboard',requirePermission('dashboard.read'),(req,res) => {
    const branch=req.user.branch_id;
    const {from,to,today}=filters(req,config.zone);
    const allows = (...permissions) => permissions.some(key => req.user.permissions.includes(key));
    const counts={};
    let financial=null;
    let chart=[];
    const alerts=[];
    if (allows('orders.manage','kitchen.manage')) {
      const states = allows('orders.manage') ? ['pending','accepted','preparing','ready'] : ['accepted','preparing','ready'];
      const since = dateAt(from,-1);
      const orders=db.prepare("SELECT state,created_at FROM orders WHERE branch_id=? AND created_at>=? AND created_at<?")
        .all(branch,since,dateAt(to,2)).filter(row => {
          const local=localDay(config.zone,new Date(row.created_at.replace(' ','T')+'Z'));
          return local>=from && local<=to;
        });
      for (const state of states) counts[state]=orders.filter(row=>row.state===state).length;
    }
    if (allows('events.manage')) counts.reservations=db.prepare("SELECT COUNT(*) AS count FROM reservations WHERE branch_id=? AND state='pending'").get(branch).count;
    if (allows('inventory.read')) {
      const low=db.prepare(`SELECT i.name, i.min_stock, COALESCE(SUM(m.quantity),0) AS available FROM ingredients i
        LEFT JOIN inventory_movements m ON m.ingredient_id=i.id WHERE i.branch_id=? AND i.min_stock>0 GROUP BY i.id HAVING available < i.min_stock ORDER BY i.name LIMIT 25`).all(branch);
      counts.inventory=low.length;
      for (const row of low) alerts.push({ module:'inventario',title:row.name,description:'Existencia por debajo del mínimo.' });
    }
    if (allows('costs.read')) {
      const compute=createCostReader(db,branch);
      for (const row of db.prepare("SELECT id,name FROM recipes WHERE branch_id=? AND kind='product' ORDER BY name").all(branch)) {
        if (recipeView(compute(row.id)).metrics.below_target) alerts.push({module:'costos',title:row.name,description:'Margen bruto inferior al objetivo.'});
        if (alerts.length>=40) break;
      }
    }
    if (allows('finance.manage','orders.pay')) {
      const rows=db.prepare(financialSQL).all(branch,from,to);
      const byDay=new Map(rows.map(row=>[row.day,row]));
      chart=[];
      for (let cursor=from;cursor<=to;cursor=dateAt(cursor,1)) {
        const value=byDay.get(cursor) ?? {sales:0,income:0,expense:0};
        chart.push(allows('finance.manage')?{ day:cursor,sales:value.sales,income:value.income,expense:value.expense }:{ day:cursor,sales:value.sales });
      }
      const salesRange=(first,last)=>db.prepare(`SELECT COALESCE(SUM(CASE WHEN return_id IS NULL THEN cents ELSE -cents END),0) AS total FROM financial_transactions WHERE branch_id=? AND (order_payment_id IS NOT NULL OR return_id IS NOT NULL) AND booked_on BETWEEN ? AND ?`).get(branch,first,last).total;
      const weekDay=(new Date(today+'T00:00:00Z').getUTCDay()+6)%7;
      financial={ today:salesRange(today,today),week:salesRange(dateAt(today,-weekDay),today),month:salesRange(today.slice(0,8)+'01',today),
        period:rows.reduce((sum,row)=>sum+row.sales,0) };
      if (allows('finance.manage')) {
        financial.income=rows.reduce((sum,row)=>sum+row.income,0);
        financial.expense=rows.reduce((sum,row)=>sum+row.expense,0);
        financial.flow=financial.income-financial.expense;
      }
    }
    res.json({ branch:db.prepare('SELECT name FROM branches WHERE id=?').get(branch)?.name,period:{from,to,today},counts,financial,chart,alerts:alerts.slice(0,40) });
  });
  router.get('/search',requirePermission('dashboard.read'),(req,res) => {
    const q=label(80).parse(req.query.q);
    const find=(table,field,module)=>db.prepare(`SELECT id,${field} AS title FROM ${table} WHERE branch_id=? AND instr(lower(${field}),lower(?))>0 ORDER BY ${field} LIMIT 5`)
      .all(req.user.branch_id,q).map(row=>({...row,module}));
    const results=[];
    if (req.user.permissions.includes('costs.read')) results.push(...find('recipes','name','costos'),...find('ingredients','name','costos'));
    if (req.user.permissions.includes('menu.manage')) results.push(...find('products','name','menu'));
    if (req.user.permissions.includes('supply.manage')) results.push(...find('suppliers','name','compras'));
    res.json(results);
  });
  router.get('/finance',finance,(req,res) => {
    const {from,to}=filters(req,config.zone);
    const rows=db.prepare('SELECT id,type,category,description,cents,booked_on,method FROM financial_transactions WHERE branch_id=? AND booked_on BETWEEN ? AND ? ORDER BY booked_on DESC,id DESC LIMIT 300')
      .all(req.user.branch_id,from,to);
    const chart=db.prepare(financialSQL).all(req.user.branch_id,from,to);
    res.json({rows,chart});
  });
  router.get('/reports/finance.csv',finance,(req,res)=>{
    const {from,to}=filters(req,config.zone);
    const rows=db.prepare(`SELECT booked_on,type,category,description,method,cents FROM financial_transactions
      WHERE branch_id=? AND booked_on BETWEEN ? AND ? ORDER BY booked_on,id`).iterate(req.user.branch_id,from,to);
    res.attachment('western-finanzas-'+from+'-'+to+'.csv').type('text/csv; charset=utf-8');
    res.write('\uFEFF' + ['Fecha','Tipo','Categoría','Concepto','Método','Importe MXN'].map(csvCell).join(',')+'\r\n');
    for(const row of rows){
      const amount=(row.cents/100).toFixed(2);
      res.write([row.booked_on,row.type,row.category,row.description,row.method,amount].map(csvCell).join(',')+'\r\n');
    }
    res.end();
  });
  router.post('/finance',finance,(req,res) => {
    const value=z.object({type:z.enum(['income','expense']),category:label(60),description:label(250),cents:cents.min(1),booked_on:day,method:z.enum(['cash','card','transfer','other'])}).parse(req.body);
    if (value.booked_on>localDay(config.zone)) throw new HttpError(422,'La fecha no puede ser futura.');
    const saved=transaction(db,()=>{
      const row=db.prepare('INSERT INTO financial_transactions(branch_id,type,category,description,cents,booked_on,method,user_id) VALUES (?,?,?,?,?,?,?,?)')
        .run(req.user.branch_id,value.type,value.category,value.description,value.cents,value.booked_on,value.method,req.user.id);
      audit(db,req.user,'record','financial-transaction',row.lastInsertRowid,{ type:value.type,cents:value.cents });
      return row.lastInsertRowid;
    });
    res.status(201).json({id:saved});
  });
  router.get('/reservations',event,(req,res) => res.json(db.prepare(`SELECT r.*,t.name AS table_name FROM reservations r LEFT JOIN restaurant_tables t ON t.id=r.table_id
    WHERE r.branch_id=? ORDER BY CASE WHEN r.state='pending' THEN 0 ELSE 1 END,r.booked_on,r.booked_time LIMIT 250`).all(req.user.branch_id)));
  router.get('/reservation-tables',event,(req,res) => res.json(db.prepare('SELECT id,name,seats FROM restaurant_tables WHERE branch_id=? ORDER BY name').all(req.user.branch_id)));
  router.patch('/reservations/:id',event,(req,res) => {
    const value=z.object({ ...versioned,state:z.enum(['confirmed','declined','cancelled']),table_id:id.nullable().default(null) }).parse(req.body);
    const key=pathId.parse(req.params.id);
    const user=req.user;
    transaction(db,()=>{
      const row=found(db.prepare('SELECT * FROM reservations WHERE id=? AND branch_id=?').get(key,user.branch_id));
      if (row.version!==value.version) throw new HttpError(409,'La reservación cambió.');
      if (!((row.state==='pending' && ['confirmed','declined'].includes(value.state)) || (row.state==='confirmed' && value.state==='cancelled'))) throw new HttpError(409,'Estado de reservación inválido.');
      if (value.state==='confirmed') {
        if (!value.table_id) throw new HttpError(422,'Selecciona una mesa con capacidad suficiente.');
        const table=found(db.prepare('SELECT seats FROM restaurant_tables WHERE id=? AND branch_id=?').get(value.table_id,user.branch_id));
        if (table.seats<row.guests) throw new HttpError(422,'La mesa no tiene capacidad suficiente.');
        const clash=db.prepare(`SELECT 1 FROM reservations WHERE id<>? AND table_id=? AND state='confirmed'
          AND ABS((julianday(booked_on || ' ' || booked_time)-julianday(?))*1440)<120.00001`).get(key,value.table_id,row.booked_on+' '+row.booked_time);
        if (clash) throw new HttpError(409,'La mesa ya está reservada dentro del bloque de dos horas.');
      }
      changed(db.prepare('UPDATE reservations SET state=?,table_id=?,version=version+1 WHERE id=? AND version=?')
        .run(value.state,value.state==='confirmed'?value.table_id:row.table_id,key,value.version));
      audit(db,user,'change-state','reservation',key,{state:value.state});
    });
    res.sendStatus(204);
  });
  router.get('/contact-requests',contacts,(req,res) => res.json(db.prepare('SELECT * FROM contact_requests WHERE branch_id=? ORDER BY id DESC LIMIT 100').all(req.user.branch_id)));
  router.patch('/contact-requests/:id',contacts,(req,res) => {
    const key=pathId.parse(req.params.id);
    transaction(db,()=>{
      changed(db.prepare("UPDATE contact_requests SET state='reviewed' WHERE branch_id=? AND id=? AND state='pending'").run(req.user.branch_id,key));
      audit(db,req.user,'review','contact-request',key);
    });
    res.sendStatus(204);
  });
  router.get('/audit',requirePermission('audit.read'),(req,res) => res.json(db.prepare(`SELECT a.id,
    CASE WHEN u.removed_at IS NULL THEN u.email ELSE 'Cuenta eliminada' END AS email,a.action,a.entity,a.entity_id,a.outcome,a.created_at
    FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id WHERE u.branch_id=? OR (a.user_id IS NULL AND ?=1) ORDER BY a.id DESC LIMIT 100`)
    .all(req.user.branch_id,Number(req.user.roles.includes('owner')))));
  return router;
}
