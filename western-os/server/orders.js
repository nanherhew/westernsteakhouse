import { createHmac } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { audit, transaction } from './db.js';
import { D, createCostReader, rounded } from './costs.js';
import { cents, changed, digest, found, HttpError, id, label, localDay, pathId, requirePermission, text, versioned } from './core.js';
import { accrueLoyalty } from './customers.js';
import { moveStock } from './supply.js';
import { enqueuePointPrint, pointPrintStatus } from './point-printing.js';

const methods = z.enum(['cash','card','transfer']);
const product = z.object({ name:label(), category:label(70), description:text(500), price_cents:cents,
  recipe_id:id.nullable().default(null), available:z.boolean(), published:z.boolean() });
const orderInput = z.object({
  request_id:z.uuid(), channel:z.enum(['pickup','delivery','dine-in','event']), table_id:id.nullable().default(null),
  contact_name:text(120), phone:text(30), address:text(350), notes:text(500), method:methods,
  delivery_zone_id:id.nullable().default(null), items:z.array(z.object({
    product_id:id, quantity:z.number().int().min(1).max(100), notes:text(200)
  })).min(1).max(50)
});
const slidingDays = 14 * 86400000;
const trackKey = (secret, value) => createHmac('sha256', secret).update('tracking:' + value).digest('base64url');
const orderFor = (db,branch,id) => found(db.prepare('SELECT * FROM orders WHERE id=? AND branch_id=?').get(id,branch));
const paidFor = (db,id) => db.prepare('SELECT COALESCE(SUM(cents),0) AS paid FROM payments WHERE order_id=?').get(id).paid;

export function publishedMenu(db) {
  const products = db.prepare('SELECT id,name,category,description,price_cents,available FROM products WHERE branch_id=1 AND published=1 ORDER BY category,name LIMIT 500').all();
  const zones = db.prepare('SELECT id,name,fee_cents FROM delivery_zones WHERE branch_id=1 AND active=1 ORDER BY name LIMIT 150').all();
  return { products,zones };
}

export function createOrder(db, config, input, user = null) {
  const data = orderInput.parse(input);
  const branch = user?.branch_id ?? 1;
  const online = !user;
  if (online && !config.secret) throw new HttpError(503,'Los pedidos en línea están pendientes de configuración.');
  if (online && (!['pickup','delivery'].includes(data.channel) || !data.contact_name || !/^[+\d\s()-]{8,25}$/.test(data.phone) || data.phone.replace(/\D/g,'').length<8)) {
    throw new HttpError(422,'Indica cómo deseas recibir tu pedido, tu nombre y un número de teléfono válido.');
  }
  if (data.channel === 'delivery' && (!data.delivery_zone_id || !data.address)) throw new HttpError(422,'Selecciona una zona y escribe una dirección de entrega.');
  if (data.channel !== 'delivery' && data.delivery_zone_id) throw new HttpError(422,'La zona solo aplica a entregas.');
  if ((data.channel === 'dine-in') !== Boolean(data.table_id)) throw new HttpError(422,'Selecciona una mesa únicamente para consumo en restaurante.');
  return transaction(db, () => {
    const payloadHash = digest(JSON.stringify(data));
    const existing = db.prepare('SELECT id,source,request_hash,total_cents,state FROM orders WHERE branch_id=? AND request_id=?').get(branch,data.request_id);
    const tracking = online ? trackKey(config.secret,data.request_id) : null;
    if (existing) {
      if (existing.request_hash !== payloadHash || (existing.source === 'web') !== online) throw new HttpError(409,'La solicitud ya se utilizó con otros datos.');
      return { id:existing.id,total_cents:existing.total_cents,state:existing.state,tracking };
    }
    const table = data.table_id ? found(db.prepare('SELECT id FROM restaurant_tables WHERE id=? AND branch_id=?').get(data.table_id,branch)) : null;
    const zone = data.delivery_zone_id ? found(db.prepare('SELECT id,fee_cents FROM delivery_zones WHERE id=? AND branch_id=? AND active=1').get(data.delivery_zone_id,branch)) : null;
    const findProduct = db.prepare('SELECT id,name,price_cents,published,available FROM products WHERE id=? AND branch_id=?');
    const lines = data.items.map(item => {
      const product = findProduct.get(item.product_id,branch);
      if (!product?.available || (online && !product.published)) throw new HttpError(409,'Un producto dejó de estar disponible. Actualiza el menú.');
      return { ...item,...product };
    });
    const total = lines.reduce((sum,item) => sum + item.quantity * item.price_cents,zone?.fee_cents ?? 0);
    if (online && total===0) throw new HttpError(422,'El pedido en línea debe tener un importe mayor a cero.');
    const saved = db.prepare(`INSERT INTO orders(branch_id,source,channel,state,table_id,contact_name,phone,address,notes,method,delivery_zone_id,fee_cents,total_cents,
      tracking_hash,tracking_expires,request_id,request_hash) VALUES (?,?,?,'pending',?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(branch,online?'web':'pos',data.channel,table?.id??null,data.contact_name,data.phone,data.address,data.notes,data.method,zone?.id??null,
        zone?.fee_cents??0,total,tracking?digest(tracking):null,tracking?Date.now()+slidingDays:null,data.request_id,payloadHash);
    const orderId = saved.lastInsertRowid;
    const insertLine = db.prepare('INSERT INTO order_items(order_id,product_id,name,quantity,price_cents,notes) VALUES (?,?,?,?,?,?)');
    for (const line of lines) insertLine.run(orderId,line.id,line.name,line.quantity,line.price_cents,line.notes);
    db.prepare("INSERT INTO order_history(order_id,state,user_id,reason) VALUES (?,'pending',?,'')").run(orderId,user?.id??null);
    audit(db,user,'create','order',orderId,{ source:online?'web':'pos' });
    return { id:orderId,total_cents:total,state:'pending',tracking };
  });
}

export function trackOrder(db,key) {
  const order = found(db.prepare('SELECT id,state,channel,total_cents,created_at FROM orders WHERE tracking_hash=? AND tracking_expires>?').get(digest(key),Date.now()));
  return { ...order, history:db.prepare('SELECT state,created_at FROM order_history WHERE order_id=? ORDER BY id').all(order.id) };
}

const transitions = {
  pending:['accepted','cancelled'], accepted:['preparing','cancelled'], preparing:['ready','cancelled'],
  ready:['delivered','cancelled'], delivered:['closed'], cancelled:[], closed:[]
};
const kitchenTransitions = { accepted:'preparing', preparing:'ready' };

function transition(db,config,user,orderId,input,mode) {
  const branch = user.branch_id;
  return transaction(db, () => {
    const order = orderFor(db,branch,orderId);
    if (order.version !== input.version) throw new HttpError(409,'El pedido cambió. Actualiza la pantalla.');
    if (!transitions[order.state].includes(input.state)) throw new HttpError(409,'Ese cambio no está permitido desde el estado actual.');
    if (mode==='kitchen' && kitchenTransitions[order.state] !== input.state) throw new HttpError(403,'Cocina solo puede iniciar o terminar la preparación.');
    if (input.state==='closed' && (!user.permissions.includes('orders.pay') || paidFor(db,orderId) !== order.total_cents)) {
      throw new HttpError(409,'Liquida el saldo con una cuenta de caja antes de cerrar el pedido.');
    }
    if (input.state==='cancelled' && (!input.reason || paidFor(db,orderId)>0)) {
      throw new HttpError(409,'Escribe un motivo. Los pedidos con pagos requieren una reversión financiera y no se pueden cancelar desde aquí.');
    }
    if (input.state==='preparing') {
      const readRecipe = createCostReader(db,branch);
      const rows = db.prepare('SELECT i.id,i.quantity,p.recipe_id FROM order_items i JOIN products p ON p.id=i.product_id WHERE i.order_id=?').all(orderId);
      const stockNeeded = new Map();
      for (const row of rows) {
        if (!row.recipe_id) continue;
        const view = readRecipe(row.recipe_id);
        const requirements = [...view.requirements].map(([ingredient,qty]) => [ingredient,qty.toString()]);
        for (const [ingredient,amount] of view.requirements) {
          stockNeeded.set(ingredient,(stockNeeded.get(ingredient) || new D(0)).plus(amount.times(row.quantity)));
        }
        db.prepare('UPDATE order_items SET cost_cents=?,recipe_snapshot=? WHERE id=?')
          .run(rounded(view.direct.times(row.quantity)),JSON.stringify({ id:view.recipe.id,version:view.recipe.version,requirements }),row.id);
      }
      for (const [ingredient,amount] of stockNeeded) {
        moveStock(db,user,ingredient,amount.negated().toDecimalPlaces(9).toNumber(),'sale','Pedido '+orderId,null,orderId);
      }
    }
    changed(db.prepare('UPDATE orders SET state=?,version=version+1 WHERE id=? AND version=?').run(input.state,orderId,input.version));
    db.prepare('INSERT INTO order_history(order_id,state,user_id,reason) VALUES (?,?,?,?)').run(orderId,input.state,user.id,input.reason);
    if (input.state==='accepted') enqueuePointPrint(db,config,order,user);
    if (input.state==='closed') accrueLoyalty(db,config,user,{...order,state:'closed'});
    audit(db,user,'change-state','order',orderId,{ from:order.state,to:input.state });
    return { state:input.state,version:input.version+1 };
  });
}
const transitionInput = z.object({ ...versioned, state:z.enum(Object.keys(transitions)), reason:text(300) });
const paymentInput = z.object({ request_id:z.uuid(), method:methods, cents:cents.min(1), tip_cents:cents.default(0), reference:text(80) });

function cashSummary(db,row) {
  const result = db.prepare(`SELECT method,COALESCE(SUM(cents),0) AS sales_cents,COALESCE(SUM(tip_cents),0) AS tips_cents
    FROM payments WHERE cash_session_id=? GROUP BY method`).all(row.id);
  const cash = result.find(item => item.method==='cash');
  const expected = row.expected_cents ?? row.opening_cents+(cash?.sales_cents??0)+(cash?.tips_cents??0);
  return { ...row, methods:result, expected_cents:expected, difference_cents:row.counted_cents===null?null:row.counted_cents-expected };
}

export function ordersRouter(db,config) {
  const router = Router();
  const orders = requirePermission('orders.manage');
  const menu = requirePermission('menu.manage');
  const cash = requirePermission('orders.pay');
  const kitchen = requirePermission('kitchen.manage');
  const settings = requirePermission('settings.manage');
  router.get('/products',(req,res,next) => {
    if (!req.user?.permissions.some(permission => ['orders.manage','menu.manage'].includes(permission))) return next(new HttpError(403,'Acceso restringido.'));
    const rows = db.prepare('SELECT * FROM products WHERE branch_id=? ORDER BY category,name LIMIT 500').all(req.user.branch_id);
    res.json(rows.map(({ recipe_id,...row }) => req.user.permissions.includes('menu.manage')?{ ...row,recipe_id }:row));
  });
  function saveProduct(req,res) {
    const editing = req.method==='PATCH';
    const value = (editing ? product.extend(versioned) : product).parse(req.body);
    const user = req.user;
    const output = transaction(db,() => {
      if (value.recipe_id) found(db.prepare("SELECT id FROM recipes WHERE id=? AND branch_id=? AND kind='product'").get(value.recipe_id,user.branch_id));
      const args = [value.name,value.category,value.description,value.price_cents,value.recipe_id,Number(value.available),Number(value.published)];
      let savedId;
      if (editing) {
        savedId = pathId.parse(req.params.id);
        changed(db.prepare(`UPDATE products SET name=?,category=?,description=?,price_cents=?,recipe_id=?,available=?,published=?,version=version+1 WHERE id=? AND branch_id=? AND version=?`)
          .run(...args,savedId,user.branch_id,value.version));
      } else {
        savedId = db.prepare('INSERT INTO products(name,category,description,price_cents,recipe_id,available,published,branch_id) VALUES (?,?,?,?,?,?,?,?)')
          .run(...args,user.branch_id).lastInsertRowid;
      }
      audit(db,user,editing?'update':'create','product',savedId,{ price_cents:value.price_cents,published:value.published,available:value.available });
      return { id:savedId };
    });
    res.status(editing?200:201).json(output);
  }
  router.post('/products',menu,saveProduct);
  router.patch('/products/:id',menu,saveProduct);
  router.get('/orders',orders,(req,res) => {
    const rows = db.prepare(`SELECT o.id,o.source,o.channel,o.state,o.version,o.contact_name,o.total_cents,o.created_at,t.name AS table_name
      FROM orders o LEFT JOIN restaurant_tables t ON t.id=o.table_id WHERE o.branch_id=? ORDER BY CASE WHEN o.state IN ('closed','cancelled') THEN 1 ELSE 0 END,o.id DESC LIMIT 150`).all(req.user.branch_id);
    res.json(rows.map(row => ({ ...row,paid_cents:paidFor(db,row.id) })));
  });
  router.get('/orders/:id',orders,(req,res) => {
    const row = orderFor(db,req.user.branch_id,pathId.parse(req.params.id));
    const { tracking_hash,tracking_expires,request_hash,request_id,...output } = row;
    const items = db.prepare('SELECT name,quantity,price_cents,notes FROM order_items WHERE order_id=? ORDER BY id').all(row.id);
    const payments = db.prepare('SELECT method,cents,tip_cents,created_at FROM payments WHERE order_id=? ORDER BY id').all(row.id);
    res.json({ ...output,items,payments,paid_cents:paidFor(db,row.id),point_print:pointPrintStatus(db,row.id) });
  });
  router.post('/orders',orders,(req,res) => res.status(201).json(createOrder(db,config,req.body,req.user)));
  router.patch('/orders/:id/state',orders,(req,res) => res.json(transition(db,config,req.user,pathId.parse(req.params.id),transitionInput.parse(req.body),'pos')));
  router.get('/kitchen',kitchen,(req,res) => {
    const rows = db.prepare(`SELECT o.id,o.channel,o.state,o.notes,o.version,o.created_at,t.name AS table_name
      FROM orders o LEFT JOIN restaurant_tables t ON t.id=o.table_id WHERE o.branch_id=? AND o.state IN ('accepted','preparing','ready') ORDER BY o.id LIMIT 150`).all(req.user.branch_id);
    const items = db.prepare('SELECT name,quantity,notes FROM order_items WHERE order_id=? ORDER BY id');
    res.json(rows.map(row => ({ ...row,items:items.all(row.id) })));
  });
  router.patch('/kitchen/:id/state',kitchen,(req,res) => res.json(transition(db,config,req.user,pathId.parse(req.params.id),transitionInput.parse(req.body),'kitchen')));
  router.post('/orders/:id/payments',cash,(req,res) => {
    const value = paymentInput.parse(req.body);
    const user = req.user;
    const result = transaction(db,() => {
      const order = orderFor(db,user.branch_id,pathId.parse(req.params.id));
      const prior = db.prepare('SELECT id,order_id,method,cents,tip_cents,reference FROM payments WHERE request_id=?').get(value.request_id);
      if (prior) {
        if (prior.order_id!==order.id || ['method','cents','tip_cents','reference'].some(key => prior[key]!==value[key])) throw new HttpError(409,'Este identificador ya se usó con otro pago.');
        return { id:prior.id,paid_cents:paidFor(db,order.id) };
      }
      if (['pending','cancelled','closed'].includes(order.state)) throw new HttpError(409,'Acepta el pedido antes de registrar pagos.');
      if (paidFor(db,order.id)+value.cents>order.total_cents) throw new HttpError(422,'El importe supera el saldo pendiente.');
      const session = db.prepare('SELECT id FROM cash_sessions WHERE branch_id=? AND closed_at IS NULL').get(user.branch_id);
      if (!session) throw new HttpError(409,'Abre una caja para registrar pagos.');
      const record = db.prepare('INSERT INTO payments(order_id,cash_session_id,method,cents,tip_cents,reference,request_id,user_id) VALUES (?,?,?,?,?,?,?,?)')
        .run(order.id,session.id,value.method,value.cents,value.tip_cents,value.reference,value.request_id,user.id);
      db.prepare(`INSERT INTO financial_transactions(branch_id,type,category,description,cents,booked_on,method,order_payment_id,user_id)
        VALUES (?,'income','Venta',?,?,?,?,?,?)`).run(user.branch_id,'Pedido '+order.id,value.cents,localDay(config.zone),value.method,record.lastInsertRowid,user.id);
      audit(db,user,'register','payment',record.lastInsertRowid,{ order_id:order.id,method:value.method,cents:value.cents });
      return { id:record.lastInsertRowid,paid_cents:paidFor(db,order.id) };
    });
    res.status(201).json(result);
  });
  router.get('/cash-sessions',cash,(req,res) => res.json(db.prepare('SELECT * FROM cash_sessions WHERE branch_id=? ORDER BY id DESC LIMIT 30')
    .all(req.user.branch_id).map(row => cashSummary(db,row))));
  router.post('/cash-sessions',cash,(req,res) => {
    const { opening_cents } = z.object({ opening_cents:cents }).parse(req.body);
    const savedId = transaction(db,() => {
      const row = db.prepare('INSERT INTO cash_sessions(branch_id,open_by,opening_cents) VALUES (?,?,?)').run(req.user.branch_id,req.user.id,opening_cents);
      audit(db,req.user,'open','cash-session',row.lastInsertRowid,{ opening_cents });
      return row.lastInsertRowid;
    });
    res.status(201).json({ id:savedId });
  });
  router.post('/cash-sessions/:id/close',cash,(req,res) => {
    const input = z.object({ counted_cents:cents,notes:text(500) }).parse(req.body);
    const row = transaction(db,() => {
      const row = found(db.prepare('SELECT * FROM cash_sessions WHERE id=? AND branch_id=? AND closed_at IS NULL').get(pathId.parse(req.params.id),req.user.branch_id));
      const summary = cashSummary(db,row);
      db.prepare('UPDATE cash_sessions SET close_by=?,closed_at=CURRENT_TIMESTAMP,counted_cents=?,expected_cents=?,notes=? WHERE id=?')
        .run(req.user.id,input.counted_cents,summary.expected_cents,input.notes,row.id);
      audit(db,req.user,'close','cash-session',row.id,{ expected_cents:summary.expected_cents,counted_cents:input.counted_cents });
      return cashSummary(db,db.prepare('SELECT * FROM cash_sessions WHERE id=?').get(row.id));
    });
    res.json(row);
  });
  router.get('/tables',orders,(req,res) => res.json(db.prepare(`SELECT t.id,t.name,t.area,t.seats,o.id AS order_id
    FROM restaurant_tables t LEFT JOIN orders o ON o.table_id=t.id AND o.state NOT IN ('closed','cancelled') WHERE t.branch_id=? ORDER BY t.area,t.name`).all(req.user.branch_id)));
  router.post('/tables',settings,(req,res) => {
    const value = z.object({ name:label(70), area:label(70), seats:z.number().int().min(1).max(100) }).parse(req.body);
    const savedId = transaction(db,() => {
      const row=db.prepare('INSERT INTO restaurant_tables(branch_id,name,area,seats) VALUES (?,?,?,?)').run(req.user.branch_id,value.name,value.area,value.seats);
      audit(db,req.user,'create','table',row.lastInsertRowid);
      return row.lastInsertRowid;
    });
    res.status(201).json({ id:savedId });
  });
  router.get('/delivery-zones',(req,res,next) => {
    if (!req.user?.permissions.some(permission => ['orders.manage','settings.manage'].includes(permission))) return next(new HttpError(403,'Acceso restringido.'));
    res.json(db.prepare('SELECT id,name,fee_cents,active FROM delivery_zones WHERE branch_id=? ORDER BY name').all(req.user.branch_id));
  });
  router.post('/delivery-zones',settings,(req,res) => {
    const value = z.object({ name:label(70), fee_cents:cents }).parse(req.body);
    const savedId=transaction(db,() => {
      const row=db.prepare('INSERT INTO delivery_zones(branch_id,name,fee_cents) VALUES (?,?,?)').run(req.user.branch_id,value.name,value.fee_cents);
      audit(db,req.user,'create','delivery-zone',row.lastInsertRowid);
      return row.lastInsertRowid;
    });
    res.status(201).json({ id:savedId });
  });
  return router;
}
