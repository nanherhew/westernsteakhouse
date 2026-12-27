import { createHmac } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { audit, transaction } from './db.js';
import { D, createCostReader, rounded } from './costs.js';
import { cents, changed, digest, found, HttpError, id, label, localDay, pathId, requirePermission, text, versioned } from './core.js';
import { accrueLoyalty } from './customers.js';
import { decideOrderClose, orderCloseReviews } from './daily-order-close.js';
import { paidFor, paymentMethods, recordOrderPayment } from './order-payments.js';
import { recordReturn } from './returns.js';
import { moveStock, stockBalance } from './supply.js';
import { enqueuePointPrint, hasPointPrinter, pointPrintStatus, printKinds } from './point-printing.js';
import { isGoogleMapsLink } from '../public/order-location.js';
import { dinerLabel, maxDiners } from '../public/order-diners.js';
import { wingSelectionKey, wingType, wingVariant } from '../public/wing-options.js';
import { floorColumns, floorRows } from '../public/table-floor.js';

const methods = z.enum(paymentMethods);
const variant = z.object({ id:id.optional(), name:label(80), price_cents:cents.nullable().default(null),
  recipe_id:id.nullable().default(null), available:z.boolean().default(true) });
const product = z.object({ name:label(), category:label(70), description:text(500), price_cents:cents,
  recipe_id:id.nullable().default(null), available:z.boolean(), published:z.boolean(),
  variants:z.array(variant).max(50).optional() });
const optionalId = id.nullish().transform(value => value ?? undefined);
const wingOptions = z.object({
  sauce_variant_ids:z.array(id).min(1).max(50),
  amount_cents:cents.min(1).optional(),
  serving_quantity:z.number().int().min(1).max(100_000).optional()
});
const orderLine = z.object({
  product_id:id, quantity:z.number().int().min(1).max(100), notes:text(200), variant_id:optionalId,
  diner_number:z.number().int().min(1).max(maxDiners).nullish(),wing_options:wingOptions.nullish()
});
const deliveryDetails = {
  delivery_reference:z.string().trim().max(200).optional(),
  delivery_map_url:z.string().trim().max(500).refine(value=>!value || isGoogleMapsLink(value),'Pega un enlace compartido de Google Maps.').optional()
};
const orderInput = z.object({
  request_id:z.uuid(), channel:z.enum(['pickup','delivery','dine-in','event']), table_id:id.nullable().default(null),
  contact_name:text(120), phone:text(30), address:text(350), notes:text(500), method:methods,
  delivery_zone_id:id.nullable().default(null), items:z.array(orderLine).min(1).max(50), attendant_id:optionalId,
  delivery_fee_adjustment_cents:z.number().int().min(-100_000_000).max(100_000_000).optional(),
  expected_delivery_fee_cents:cents.optional(),expected_total_cents:cents.optional(),
  ...deliveryDetails
});
const editOrderInput = z.object({
  ...versioned, reason:label(300), items:z.array(orderLine.extend({ line_id:id.optional() })).min(1).max(50),
  contact_name:z.string().trim().max(120).optional(), phone:z.string().trim().max(30).optional(),
  address:z.string().trim().max(350).optional(), notes:z.string().trim().max(500).optional(),
  attendant_id:id.nullable().optional(), delivery_zone_id:id.optional(),expected_delivery_fee_cents:cents.optional(),
  delivery_fee_adjustment_cents:z.number().int().min(-100_000_000).max(100_000_000).optional(), ...deliveryDetails
});
const editableOrderStates = ['pending','accepted','preparing','ready'];
const printableOrder = order => !['pending','cancelled'].includes(order.state);
const printableTicket = order => ['ready','delivered','closed'].includes(order.state);
const staffInput = z.object({ name:label(), position:label(70), serves_orders:z.boolean(), active:z.boolean().default(true) });
const tableInput = z.object({
  name:label(70),area:label(70),seats:z.number().int().min(1).max(100),
  plan_column:z.number().int().min(1).max(floorColumns).nullish(),
  plan_row:z.number().int().min(1).max(floorRows).nullish()
});
const zoneInput = z.object({ name:label(100), fee_cents:cents.nullable().default(null),
  distance_m:z.number().int().min(0).max(1000000).nullable().default(null),
  postal_code:z.string().trim().regex(/^(?:\d{5})?$/).default(''), active:z.boolean().default(true) });
const slidingDays = 14 * 86400000;
const trackKey = (secret, value) => createHmac('sha256', secret).update('tracking:' + value).digest('base64url');
const orderFor = (db,branch,id) => found(db.prepare(`SELECT o.*,z.name AS delivery_zone_name,z.postal_code AS delivery_postal_code
  FROM orders o LEFT JOIN delivery_zones z ON z.id=o.delivery_zone_id AND z.branch_id=o.branch_id
  WHERE o.id=? AND o.branch_id=?`).get(id,branch));
const attendantFor = (db,branch,staffId) => staffId ? found(db.prepare(
  'SELECT id,name FROM staff WHERE id=? AND branch_id=? AND active=1 AND serves_orders=1 AND removed_at IS NULL').get(staffId,branch)) : null;

function withVariants(db,branch,products,canEdit=false) {
  const grouped = Map.groupBy(db.prepare(`SELECT v.id,v.product_id,v.name,v.price_cents,v.recipe_id,v.available
    FROM product_variants v JOIN products p ON p.id=v.product_id WHERE p.branch_id=? AND v.active=1 ORDER BY v.id`).all(branch),row => row.product_id);
  return products.map(product => {
    const variants = grouped.get(product.id);
    if (!variants) return product;
    return { ...product,variants:variants.map(({ product_id,recipe_id,...row }) => canEdit ? { ...row,recipe_id } : row) };
  });
}

function saveVariants(db,productId,branch,variants) {
  const ids = variants.flatMap(row => row.id ? [row.id] : []);
  if (new Set(ids).size !== ids.length || new Set(variants.map(row=>row.name.toLocaleLowerCase('es-MX'))).size !== variants.length) {
    throw new HttpError(422,'Cada variante debe tener un nombre diferente.');
  }
  const current = new Set(db.prepare('SELECT id FROM product_variants WHERE product_id=? AND active=1').all(productId).map(row => row.id));
  if (ids.some(id => !current.has(id))) throw new HttpError(422,'Una variante no pertenece al platillo.');
  if (current.size) db.prepare('UPDATE product_variants SET active=0 WHERE product_id=? AND active=1').run(productId);
  const findRecipe = db.prepare("SELECT id FROM recipes WHERE id=? AND branch_id=? AND kind='product'");
  const update = db.prepare('UPDATE product_variants SET name=?,price_cents=?,recipe_id=?,available=?,active=1 WHERE id=?');
  const insert = db.prepare('INSERT INTO product_variants(name,price_cents,recipe_id,available,product_id) VALUES (?,?,?,?,?)');
  for (const row of variants) {
    if (row.recipe_id) found(findRecipe.get(row.recipe_id,branch));
    const args = [row.name,row.price_cents,row.recipe_id,Number(row.available)];
    if (row.id) update.run(...args,row.id);
    else insert.run(...args,productId);
  }
}

export function publishedMenu(db) {
  const products = db.prepare('SELECT id,name,category,description,price_cents,available FROM products WHERE branch_id=1 AND published=1 ORDER BY category,name LIMIT 500').all();
  const zones = db.prepare('SELECT id,name,fee_cents FROM delivery_zones WHERE branch_id=1 AND active=1 AND fee_configured=1 ORDER BY name LIMIT 150').all();
  return { products:withVariants(db,1,products),zones };
}

function orderLineReader(db,branch,online=false) {
  const findProduct = db.prepare(`SELECT p.id,p.name,p.recipe_id,p.price_cents,p.available,p.published, EXISTS(
    SELECT 1 FROM product_variants v WHERE v.product_id=p.id AND v.active=1
  ) AS has_variants FROM products p WHERE p.id=? AND p.branch_id=?`);
  const findVariant = db.prepare('SELECT id,name,price_cents,recipe_id FROM product_variants WHERE id=? AND product_id=? AND active=1 AND available=1');
  return item => {
    const product = findProduct.get(item.product_id,branch);
    if (!product?.available || (online && !product.published)) throw new HttpError(409,'Un producto dejó de estar disponible. Actualiza el menú.');
    if (item.wing_options) return readWingLine(product,item,findVariant);
    const selected = item.variant_id ? findVariant.get(item.variant_id,product.id) : null;
    if ((product.has_variants || item.variant_id) && !selected) {
      throw new HttpError(409,'Selecciona una variante disponible de '+product.name+'.');
    }
    return {
      product_id:product.id,variant_id:selected?.id??null,quantity:item.quantity,notes:item.notes,diner_number:item.diner_number??null,
      name:selected?product.name+' · '+selected.name:product.name,
      price_cents:selected?.price_cents??product.price_cents,
      recipe_id:selected?.recipe_id??product.recipe_id,
      variant_recipe_id:selected ? selected.recipe_id??product.recipe_id : null
    };
  };
}

const wingMoney = new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'});
const readLineOptions = row => ({ ...row,wing_options:row.wing_options?JSON.parse(row.wing_options):null });

function readWingLine(product,item,findVariant) {
  const type = wingType(product.name);
  const options = item.wing_options;
  const amount = options.amount_cents;
  const size = options.serving_quantity;
  const ids = [...new Set(options.sauce_variant_ids)].sort((a,b)=>a-b);
  const choices = ids.map(id=>{
    const variant = findVariant.get(id,product.id);
    return variant && wingVariant(type,variant);
  });
  if (!type || choices.some(choice=>!choice) || new Set(choices.map(choice=>choice.sauce.toLowerCase())).size!==choices.length) {
    throw new HttpError(422,'Elige salsas disponibles de Alitas o Boneless.');
  }
  if (amount===undefined && (size!==undefined || new Set(choices.map(choice=>choice.portion)).size!==1)) {
    throw new HttpError(422,'Elige las salsas de la misma presentación.');
  }
  if (amount!==undefined && (item.quantity!==1 || item.variant_id)) {
    throw new HttpError(422,'Cada partida por importe se registra con cantidad 1.');
  }
  const portion = amount===undefined ? choices[0].portion : null;
  const sauces = choices.map(choice=>choice.sauce);
  const recipes = new Set(choices.map(choice=>choice.recipe_id??product.recipe_id));
  const manualStock = amount!==undefined || recipes.size>1;
  const recipeId = manualStock?null:recipes.values().next().value;
  const description = amount===undefined ? portion : wingMoney.format(amount/100);
  const name = [product.name,description,size===undefined?'':size+' '+type.unit,sauces.join(' + ')].filter(Boolean).join(' · ');
  return {
    product_id:product.id,variant_id:portion?ids[0]:null,quantity:item.quantity,notes:item.notes,diner_number:item.diner_number??null,
    name,price_cents:amount??Math.max(...choices.map(choice=>choice.price_cents??product.price_cents)),
    recipe_id:recipeId,variant_recipe_id:recipeId,
    wing_options:{sauce_variant_ids:ids,sauces,portion,amount_cents:amount,serving_quantity:size,manual_stock:manualStock}
  };
}

function lineArguments(line) {
  return [line.product_id,line.name,line.quantity,line.price_cents,line.notes,line.variant_id,line.variant_recipe_id,
    line.cost_cents??null,line.recipe_snapshot??null,line.diner_number??null,line.wing_options?JSON.stringify(line.wing_options):null];
}

function orderLineWriter(db) {
  return db.prepare(`INSERT INTO order_items(order_id,product_id,name,quantity,price_cents,notes,variant_id,variant_recipe_id,cost_cents,recipe_snapshot,diner_number,wing_options)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
}

function checkDelivery(row) {
  if(row.channel==='delivery' && (!row.contact_name || !/^[+\d ()-]{8,25}$/.test(row.phone) || row.phone.replace(/\D/g,'').length<8))
    throw new HttpError(422,'Escribe el nombre y el teléfono de contacto para la entrega.');
}
export function createOrder(db, config, input, user = null) {
  const data = orderInput.parse(input);
  const branch = user?.branch_id ?? 1;
  const online = !user;
  if (online && !config.secret) throw new HttpError(503,'Los pedidos en línea están pendientes de configuración.');
  if (online && data.items.some(item=>item.wing_options?.amount_cents!==undefined)) {
    throw new HttpError(422,'Los pedidos por importe se registran desde el punto de venta.');
  }
  if (online && data.attendant_id) throw new HttpError(422,'La asignación de personal se hace desde el punto de venta.');
  if ((data.delivery_fee_adjustment_cents!==undefined || data.expected_delivery_fee_cents!==undefined) && (online || data.channel!=='delivery')) {
    throw new HttpError(422,'El ajuste de envío solo aplica a pedidos a domicilio del punto de venta.');
  }
  if (online && (!['pickup','delivery'].includes(data.channel) || !data.contact_name || !/^[+\d\s()-]{8,25}$/.test(data.phone) || data.phone.replace(/\D/g,'').length<8)) {
    throw new HttpError(422,'Indica cómo deseas recibir tu pedido, tu nombre y un número de teléfono válido.');
  }
  checkDelivery(data);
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
    if (table && db.prepare("SELECT id FROM orders WHERE table_id=? AND state NOT IN ('closed','cancelled')").get(table.id)) {
      throw new HttpError(409,'La mesa ya tiene un pedido abierto. Sal al Punto de venta para consultar el folio.');
    }
    const zone = data.delivery_zone_id ? found(db.prepare('SELECT id,fee_cents FROM delivery_zones WHERE id=? AND branch_id=? AND active=1 AND fee_configured=1').get(data.delivery_zone_id,branch)) : null;
    const baseFee = zone?.fee_cents ?? 0;
    if (data.expected_delivery_fee_cents!==undefined && data.expected_delivery_fee_cents!==baseFee) {
      throw new HttpError(409,'La tarifa de la colonia cambió. Consulta la nueva tarifa antes de guardar.');
    }
    const adjustment = data.delivery_fee_adjustment_cents ?? 0;
    const fee = baseFee+adjustment;
    if (!cents.safeParse(fee).success) throw new HttpError(422,'Escribe un ajuste que deje la tarifa de envío entre cero y el importe permitido.');
    const attendant = attendantFor(db,branch,data.attendant_id);
    const lines = data.items.map(orderLineReader(db,branch,online));
    const total = lines.reduce((sum,item) => sum + item.quantity * item.price_cents,fee);
    if(data.expected_total_cents!==undefined&&data.expected_total_cents!==total)throw new HttpError(409,'Los precios cambiaron. Revisa la carta antes de guardar.');
    if (online && total===0) throw new HttpError(422,'El pedido en línea debe tener un importe mayor a cero.');
    const saved = db.prepare(`INSERT INTO orders(branch_id,source,channel,state,table_id,contact_name,phone,address,notes,method,delivery_zone_id,fee_cents,total_cents,
      tracking_hash,tracking_expires,request_id,request_hash,attendant_id,attendant_name,delivery_reference,delivery_map_url,delivery_fee_adjustment_cents)
      VALUES (?,?,?,'pending',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(branch,online?'web':'pos',data.channel,table?.id??null,data.contact_name,data.phone,data.address,data.notes,data.method,zone?.id??null,
        fee,total,tracking?digest(tracking):null,tracking?Date.now()+slidingDays:null,data.request_id,payloadHash,
        attendant?.id??null,attendant?.name??'',data.delivery_reference??'',data.delivery_map_url??'',adjustment);
    const orderId = saved.lastInsertRowid;
    const insertLine = orderLineWriter(db);
    for (const line of lines) insertLine.run(orderId,...lineArguments(line));
    db.prepare("INSERT INTO order_history(order_id,state,user_id,reason) VALUES (?,'pending',?,'')").run(orderId,user?.id??null);
    audit(db,user,'create','order',orderId,{ source:online?'web':'pos',...(adjustment?{ delivery_fee_adjustment_cents:adjustment,base_fee_cents:baseFee }:{}) });
    return { id:orderId,total_cents:total,state:'pending',tracking };
  });
}

export function trackOrder(db,key) {
  const order = found(db.prepare('SELECT id,state,channel,total_cents,created_at FROM orders WHERE tracking_hash=? AND tracking_expires>?').get(digest(key),Date.now()));
  return { ...order, items:db.prepare('SELECT name,quantity FROM order_items WHERE order_id=? ORDER BY id').all(order.id),
    history:db.prepare('SELECT state,created_at FROM order_history WHERE order_id=? ORDER BY id').all(order.id) };
}

const transitions = {
  pending:['accepted','cancelled'], accepted:['preparing','cancelled'], preparing:['ready','cancelled'],
  ready:['delivered','cancelled'], delivered:['closed'], cancelled:[], closed:[]
};
const kitchenTransitions = { accepted:'preparing', preparing:'ready' };

function preparedLine(readRecipe,line) {
  if (line.wing_options?.manual_stock) {
    return { ...line,cost_cents:null,recipe_snapshot:JSON.stringify({stock_ready:false,requirements:[]}) };
  }
  if (!line.recipe_id) return line;
  const view = readRecipe(line.recipe_id);
  const unitCost = view.direct?.toString() ?? null;
  return {
    ...line, cost_cents:unitCost===null?null:rounded(new D(unitCost).times(line.quantity)),
    recipe_snapshot:JSON.stringify({
      id:view.recipe.id,version:view.recipe.version,stock_ready:view.stockReady,unit_cost_cents:unitCost,
      requirements:[...view.requirements].map(([ingredient,qty])=>[ingredient,qty.toString()])
    })
  };
}

function stockByIngredient(lines) {
  const totals = new Map();
  for (const line of lines) {
    if (!line.recipe_snapshot) continue;
    const { requirements } = JSON.parse(line.recipe_snapshot);
    for (const [ingredient,quantity] of requirements) {
      const amount = new D(quantity).times(line.quantity);
      totals.set(ingredient,(totals.get(ingredient) ?? new D(0)).plus(amount));
    }
  }
  return totals;
}

function applyOrderStock(db,user,orderId,previous,saved,detail) {
  const before = stockByIngredient(previous);
  const after = stockByIngredient(saved);
  const count = (totals,id) => (totals.get(id) ?? new D(0)).toDecimalPlaces(9);
  for (const ingredient of new Set([...before.keys(),...after.keys()])) {
    const delta = count(before,ingredient).minus(count(after,ingredient)).toNumber();
    if (delta) moveStock(db,user,ingredient,delta,'sale',detail,null,orderId);
  }
}

// Consider other accepted orders before promising inventory. Actual stock moves only on preparation.
function checkAvailability(db,branch,orderId) {
  const read=createCostReader(db,branch);
  const held=db.prepare(`SELECT i.order_id,i.quantity,i.wing_options,
    CASE WHEN i.variant_id IS NULL THEN p.recipe_id ELSE i.variant_recipe_id END AS recipe_id
    FROM order_items i JOIN products p ON p.id=i.product_id JOIN orders o ON o.id=i.order_id
    WHERE o.branch_id=? AND (o.id=? OR o.state='accepted')`).all(branch,orderId);
  const needs=new Map();
  for(const row of held.map(readLineOptions)){
    if(!row.recipe_id||row.wing_options?.manual_stock)continue;
    for(const [id,qty] of read(row.recipe_id).requirements){
      const n=(needs.get(id)??{qty:new D(0),here:false});
      n.qty=n.qty.plus(new D(qty).times(row.quantity));
      n.here ||= row.order_id===orderId;
      needs.set(id,n);
    }
  }
  for(const [id,n] of needs)if(n.here && n.qty.toDecimalPlaces(9).gt(stockBalance(db,branch,id)))
    throw new HttpError(409,'Existencias insuficientes para éste y los pedidos aceptados. Revisa ingredientes o cambia el platillo.');
}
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
    if(input.state==='accepted')checkAvailability(db,branch,orderId);
    if(input.state==='cancelled' && ['preparing','ready'].includes(order.state)){
      if(!input.stock_action)throw new HttpError(422,'Indica si se consumieron los insumos.');
      const restore=input.stock_action!=='consumed';
      let unused=[];
      if(restore){
        if(!user.permissions.includes('inventory.adjust'))throw new HttpError(403,'Solo gerencia puede reintegrar inventario al cancelar.');
        const lines=db.prepare('SELECT id,quantity,recipe_snapshot FROM order_items WHERE order_id=?').all(orderId);
        let recoverable=lines;
        if(input.stock_action==='partial'){
          if(!input.unused?.length)throw new HttpError(422,'Indica cuántas unidades quedaron sin preparar.');
          const byId=new Map(lines.map(line=>[line.id,line]));
          recoverable=input.unused.map(({item_id,quantity})=>{
            const line=byId.get(item_id);
            if(!line || quantity>line.quantity || !line.recipe_snapshot || !JSON.parse(line.recipe_snapshot).requirements.length)
              throw new HttpError(422,'Revisa las unidades sin utilizar. Solo se reintegran insumos descontados del pedido.');
            byId.delete(item_id);
            return {...line,quantity};
          });
        }
        applyOrderStock(db,user,orderId,recoverable,[],'Insumos sin usar · cancelación #'+orderId);
        unused=recoverable.map(({id,quantity})=>({item_id:id,quantity}));
      }
      audit(db,user,restore?'restore-stock':'cancel-consumed','order',orderId,{reason:input.reason,action:input.stock_action,unused});
    }
    const inventorySkipped = [];
    if (input.state==='preparing') {
      const readRecipe = createCostReader(db,branch);
      const rows = db.prepare(`SELECT i.id,i.name,i.quantity,i.wing_options,CASE WHEN i.variant_id IS NULL THEN p.recipe_id ELSE i.variant_recipe_id END AS recipe_id
        FROM order_items i JOIN products p ON p.id=i.product_id WHERE i.order_id=?`).all(orderId);
      const prepared = [];
      for (const row of rows.map(readLineOptions)) {
        const line = preparedLine(readRecipe,row);
        if (!line.recipe_snapshot) continue;
        if (!JSON.parse(line.recipe_snapshot).stock_ready) inventorySkipped.push(row.name);
        prepared.push(line);
        db.prepare('UPDATE order_items SET cost_cents=?,recipe_snapshot=? WHERE id=?')
          .run(line.cost_cents,line.recipe_snapshot,row.id);
      }
      applyOrderStock(db,user,orderId,[],prepared,'Pedido '+orderId);
    }
    changed(db.prepare('UPDATE orders SET state=?,version=version+1 WHERE id=? AND version=?').run(input.state,orderId,input.version));
    db.prepare('INSERT INTO order_history(order_id,state,user_id,reason) VALUES (?,?,?,?)').run(orderId,input.state,user.id,input.reason);
    if (input.state==='accepted') enqueuePointPrint(db,config,order);
    if (input.state==='ready') enqueuePointPrint(db,config,order,{ kind:'ticket' });
    if (input.state==='closed') accrueLoyalty(db,config,user,{...order,state:'closed'});
    audit(db,user,'change-state','order',orderId,{ from:order.state,to:input.state });
    return { state:input.state,version:input.version+1,...(inventorySkipped.length?{ inventory_skipped:inventorySkipped }:{}) };
  });
}
const transitionInput = z.object({ ...versioned, state:z.enum(Object.keys(transitions)), reason:text(300),stock_action:z.enum(['consumed','restore','partial']).optional(),
  unused:z.array(z.object({item_id:id,quantity:z.number().int().min(1).max(100)})).max(200).optional() });
const paymentInput = z.object({ request_id:z.uuid(), method:methods, cents:cents.min(1), tip_cents:cents.default(0), reference:text(80) });

function retainLine(previous,item) {
  const line = { ...previous,quantity:item.quantity,notes:item.notes,diner_number:item.diner_number };
  if (line.quantity!==previous.quantity && previous.recipe_snapshot && previous.cost_cents!==null) {
    const snapshot = JSON.parse(previous.recipe_snapshot);
    const unitCost = snapshot.unit_cost_cents ?? new D(previous.cost_cents).div(previous.quantity).toString();
    line.recipe_snapshot = JSON.stringify({ ...snapshot,unit_cost_cents:unitCost });
    line.cost_cents = rounded(new D(unitCost).times(line.quantity));
  }
  return line;
}

function orderEditLog(db) {
  return db.prepare(`SELECT order_version AS version,editor_name,reason,changes,edited_at
    FROM order_edits WHERE order_id=? ORDER BY order_version DESC LIMIT 10`);
}

function editLogRows(statement,orderId) {
  return statement.all(orderId).map(row=>({ ...row,changes:JSON.parse(row.changes) }));
}

function editOrder(db,config,user,orderId,data) {
  return transaction(db,()=>{
    const branch = user.branch_id;
    const order = orderFor(db,branch,orderId);
    if (!editableOrderStates.includes(order.state)) throw new HttpError(409,'El pedido ya se entregó, cerró o canceló.');
    if (order.version!==data.version) throw new HttpError(409,'El pedido cambió. Vuelve a abrirlo para editar la versión actual.');
    const deliveryFields = ['contact_name','phone','address','delivery_reference','delivery_map_url'];
    const edited = { ...order };
    for (const key of [...deliveryFields,'notes']) if (data[key]!==undefined) edited[key]=data[key];
    if (order.channel==='delivery' && !edited.address) throw new HttpError(422,'Escribe la dirección de entrega.');
    checkDelivery(edited);
    const moved=order.channel==='delivery' && (order.address!==edited.address||order.delivery_map_url!==edited.delivery_map_url);
    if(moved && data.delivery_zone_id===undefined) throw new HttpError(422,'Confirma la colonia y el envío al cambiar la ubicación.');
    if(data.delivery_zone_id!==undefined){
      if(order.channel!=='delivery')throw new HttpError(422,'La zona solo aplica a domicilio.');
      const zone=found(db.prepare('SELECT id,fee_cents,name,postal_code FROM delivery_zones WHERE id=? AND branch_id=? AND active=1 AND fee_configured=1').get(data.delivery_zone_id,branch));
      if(zone.fee_cents!==data.expected_delivery_fee_cents)throw new HttpError(409,'La tarifa cambió. Vuelve a abrir la edición.');
      const adjustment=data.delivery_fee_adjustment_cents??0;
      Object.assign(edited,{delivery_zone_id:zone.id,delivery_zone_name:zone.name,delivery_postal_code:zone.postal_code,
        delivery_fee_adjustment_cents:adjustment,fee_cents:cents.parse(zone.fee_cents+adjustment)});
    }
    if (data.attendant_id!==undefined && data.attendant_id!==order.attendant_id) {
      const attendant = attendantFor(db,branch,data.attendant_id);
      edited.attendant_id = attendant?.id ?? null;
      edited.attendant_name = attendant?.name ?? '';
    }

    const previous = db.prepare('SELECT * FROM order_items WHERE order_id=? ORDER BY id').all(orderId).map(readLineOptions);
    const byId = new Map(previous.map(line=>[line.id,line]));
    const ids = data.items.flatMap(row=>row.line_id?[row.line_id]:[]);
    if (new Set(ids).size!==ids.length || ids.some(id=>!byId.has(id))) throw new HttpError(422,'Una partida no pertenece al pedido.');
    const idsToKeep = new Set(ids);
    const readLine = orderLineReader(db,branch);
    const hasPrepared = ['preparing','ready'].includes(order.state);
    const readRecipe = hasPrepared ? createCostReader(db,branch) : null;
    const describeLine = line => line.quantity+' × '+line.name+(line.diner_number?' ('+dinerLabel(line.diner_number)+')':'');
    const changes = previous.filter(line=>!idsToKeep.has(line.id)).map(line=>'Quitó '+describeLine(line));
    const lines = data.items.map(item=>{
      const prior = byId.get(item.line_id);
      const diner = item.diner_number===undefined ? prior?.diner_number??null : item.diner_number;
      const sameVariant = prior?.product_id===item.product_id && prior?.variant_id===(item.variant_id??null);
      const options = item.wing_options===undefined && sameVariant ? prior.wing_options : item.wing_options;
      const selection = { ...item,diner_number:diner,wing_options:options };
      const sameProduct = sameVariant && wingSelectionKey(prior.wing_options)===wingSelectionKey(options);
      if (options?.amount_cents!==undefined && item.quantity!==1) throw new HttpError(422,'Registra una partida por cada importe.');
      if (sameProduct) {
        if (prior.quantity!==item.quantity) changes.push(prior.name+': '+prior.quantity+' → '+item.quantity);
        if (prior.notes!==item.notes) changes.push('Cambió la nota de '+prior.name);
        if (prior.diner_number!==diner) changes.push('Reasignó '+describeLine(prior)+' a '+dinerLabel(diner));
        return retainLine(prior,selection);
      }
      const line = readLine(selection);
      changes.push(prior?'Cambió '+describeLine(prior)+' por '+describeLine(line):'Agregó '+describeLine(line));
      return { ...(hasPrepared?preparedLine(readRecipe,line):line),id:item.line_id };
    });
    const backToKitchen=order.state==='ready' && (changes.length>0 || edited.notes!==order.notes);
    if(edited.delivery_zone_id!==order.delivery_zone_id || edited.fee_cents!==order.fee_cents || edited.delivery_fee_adjustment_cents!==order.delivery_fee_adjustment_cents)
      changes.push('Actualizó la zona o el envío.');
    if (deliveryFields.some(key=>edited[key]!==order[key])) changes.push('Actualizó los datos del pedido.');
    if (edited.notes!==order.notes) changes.push('Cambió las notas generales.');
    if (edited.attendant_id!==order.attendant_id) changes.push('Cambió el mesero asignado.');
    if (!changes.length) throw new HttpError(422,'Haz al menos un cambio en el pedido.');

    const total = lines.reduce((sum,line)=>sum+line.quantity*line.price_cents,edited.fee_cents);
    if (total<paidFor(db,orderId)) throw new HttpError(409,'El importe nuevo queda por debajo de lo ya cobrado.');
    if (hasPrepared) applyOrderStock(db,user,orderId,previous,lines,'Edición de pedido '+orderId);
    const updateLine = db.prepare(`UPDATE order_items SET product_id=?,name=?,quantity=?,price_cents=?,notes=?,variant_id=?,variant_recipe_id=?,
      cost_cents=?,recipe_snapshot=?,diner_number=?,wing_options=? WHERE id=? AND order_id=?`);
    const insert = orderLineWriter(db);
    const remove = db.prepare('DELETE FROM order_items WHERE id=? AND order_id=?');
    for (const line of previous) if (!idsToKeep.has(line.id)) remove.run(line.id,orderId);
    for (const line of lines) {
      if (line.id) updateLine.run(...lineArguments(line),line.id,orderId);
      else insert.run(orderId,...lineArguments(line));
    }

    if(order.state==='accepted')checkAvailability(db,branch,orderId);
    if(backToKitchen){
      edited.state='preparing';
      db.prepare("INSERT INTO order_history(order_id,state,user_id,reason) VALUES (?,'preparing',?,?)").run(orderId,user.id,data.reason);
      db.prepare("UPDATE point_print_jobs SET state='cancelled' WHERE order_id=? AND document_kind='ticket' AND state='queued' AND action_id IS NULL").run(orderId);
    }
    const version = order.version+1;
    changed(db.prepare(`UPDATE orders SET contact_name=?,phone=?,address=?,notes=?,attendant_id=?,attendant_name=?,total_cents=?,version=?,
      delivery_reference=?,delivery_map_url=?,state=?,delivery_zone_id=?,fee_cents=?,delivery_fee_adjustment_cents=? WHERE id=? AND branch_id=? AND version=?`)
      .run(edited.contact_name,edited.phone,edited.address,edited.notes,edited.attendant_id,edited.attendant_name,
        total,version,edited.delivery_reference,edited.delivery_map_url,edited.state,edited.delivery_zone_id,edited.fee_cents,edited.delivery_fee_adjustment_cents,orderId,branch,order.version));
    const editorName = user.name || user.email;
    db.prepare('INSERT INTO order_edits(order_id,order_version,editor_id,editor_name,reason,changes) VALUES (?,?,?,?,?,?)')
      .run(orderId,version,user.id,editorName,data.reason,JSON.stringify(changes));
    if (order.state!=='pending') enqueuePointPrint(db,config,edited,{ updated:true });
    if (edited.state==='ready') enqueuePointPrint(db,config,{ ...edited,total_cents:total },{ kind:'ticket',updated:true });
    audit(db,user,'edit','order',orderId,{ reason:data.reason,version,total_cents:total });
    return { id:orderId,version,total_cents:total };
  });
}

function cashSummary(db,row) {
  const result = db.prepare(`SELECT method,COALESCE(SUM(cents),0) AS sales_cents,COALESCE(SUM(tip_cents),0) AS tips_cents
    FROM cash_entries WHERE cash_session_id=? GROUP BY method`).all(row.id);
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
    const canEdit = req.user.permissions.includes('menu.manage');
    res.json(withVariants(db,req.user.branch_id,rows.map(({ recipe_id,...row }) => canEdit?{ ...row,recipe_id }:row),canEdit));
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
      if (value.variants) saveVariants(db,savedId,user.branch_id,value.variants);
      audit(db,user,editing?'update':'create','product',savedId,{ price_cents:value.price_cents,published:value.published,available:value.available });
      return { id:savedId };
    });
    res.status(editing?200:201).json(output);
  }
  router.post('/products',menu,saveProduct);
  router.patch('/products/:id',menu,saveProduct);
  router.get('/orders',orders,(req,res) => {
    const page=z.coerce.number().int().min(1).max(100000).parse(req.query.page??1);
    const size=40;
    const state=z.enum([...Object.keys(transitions),'']).parse(req.query.state??'');
    const q=z.string().trim().max(16).regex(/^\d*$/).parse(req.query.folio??'');
    const filter="o.branch_id=? AND (?='' OR o.state=?) AND (?='' OR o.id=?)";
    const args=[req.user.branch_id,state,state,q,q];
    const rows = db.prepare(`SELECT o.id,o.source,o.channel,o.state,o.version,o.contact_name,o.total_cents,o.created_at,o.attendant_name,t.name AS table_name
      FROM orders o LEFT JOIN restaurant_tables t ON t.id=o.table_id WHERE ${filter} ORDER BY CASE WHEN o.state IN ('closed','cancelled') THEN 1 ELSE 0 END,o.id DESC LIMIT ? OFFSET ?`)
      .all(...args,req.query.page?size:-1,(page-1)*size);
    const items=rows.map(row=>({...row,paid_cents:paidFor(db,row.id)}));
    if(!req.query.page)return res.json(items);
    const total=db.prepare('SELECT COUNT(*) n FROM orders o WHERE '+filter).get(...args).n;
    const pending=db.prepare("SELECT id FROM orders WHERE branch_id=? AND state='pending' ORDER BY id").all(req.user.branch_id).map(r=>r.id);
    const failures=db.prepare(`SELECT DISTINCT o.id,j.document_kind FROM point_print_jobs j JOIN orders o ON o.id=j.order_id
      WHERE o.branch_id=? AND o.state NOT IN ('closed','cancelled') AND (j.state='failed' OR (j.state IN ('queued','sent') AND j.expires_at<=?))
      AND j.revision=(SELECT MAX(revision) FROM point_print_jobs WHERE order_id=o.id AND document_kind=j.document_kind)`).all(req.user.branch_id,Date.now());
    res.json({items,total,pending,failures,pages:Math.max(1,Math.ceil(total/size))});
  });
  router.get('/orders/:id',orders,(req,res) => {
    const row = orderFor(db,req.user.branch_id,pathId.parse(req.params.id));
    const { tracking_hash,tracking_expires,request_hash,request_id,...output } = row;
    const items = db.prepare(`SELECT id,product_id,variant_id,name,quantity,price_cents,notes,diner_number,wing_options,
      coalesce(json_array_length(recipe_snapshot,'$.requirements'),0)>0 AS can_restore,
      CASE WHEN recipe_snapshot IS NULL AND variant_recipe_id IS NULL AND (SELECT recipe_id FROM products WHERE id=product_id) IS NULL THEN NULL ELSE COALESCE(json_extract(recipe_snapshot,'$.stock_ready'),1) END AS stock_ready
      FROM order_items WHERE order_id=? ORDER BY id`).all(row.id).map(readLineOptions);
    const payments = db.prepare(`SELECT p.id,p.method,p.cents,p.tip_cents,p.created_at,
      p.cents-COALESCE((SELECT SUM(cents) FROM payment_returns WHERE payment_id=p.id),0) AS remaining
      FROM payments p WHERE p.order_id=? ORDER BY p.id`).all(row.id);
    res.json({ ...output,items,payments,can_edit:editableOrderStates.includes(row.state),edits:editLogRows(orderEditLog(db),row.id),
      paid_cents:paidFor(db,row.id),point_print:pointPrintStatus(db,row.id),ticket_print:pointPrintStatus(db,row.id,'ticket'),
      can_point_print:hasPointPrinter(config,row) && printableOrder(row),can_ticket_print:hasPointPrinter(config,row) && printableTicket(row) });
  });
  router.post('/orders',orders,(req,res) => res.status(201).json(createOrder(db,config,req.body,req.user)));
  router.patch('/orders/:id',orders,(req,res) => res.json(
    editOrder(db,config,req.user,pathId.parse(req.params.id),editOrderInput.parse(req.body))));
  router.post('/orders/:id/print',orders,(req,res) => {
    const orderId = pathId.parse(req.params.id);
    const { request_id:requestId,kind } = z.object({ request_id:z.uuid(),kind:z.enum(printKinds).default('comanda') }).parse(req.body);
    const user = req.user;
    const queued = transaction(db,() => {
      const order = orderFor(db,user.branch_id,orderId);
      const previous = db.prepare('SELECT order_id,document_kind FROM point_print_jobs WHERE request_key=?').get(requestId);
      if (previous) {
        if (previous.order_id!==order.id || previous.document_kind!==kind) throw new HttpError(409,'La solicitud de impresión ya se usó para otro documento.');
        return false;
      }
      if (!printableOrder(order)) throw new HttpError(409,'Solo puedes imprimir comandas de pedidos aceptados y vigentes.');
      if (kind==='ticket' && !printableTicket(order)) throw new HttpError(409,'Marca el pedido como listo para imprimir su ticket.');
      if (!hasPointPrinter(config,order)) throw new HttpError(409,'La Point no está configurada para esta sucursal.');
      if (pointPrintStatus(db,order.id,kind)==='pending') throw new HttpError(409,'Ya hay una copia de ese documento en espera.');
      enqueuePointPrint(db,config,order,{ requestId,kind });
      audit(db,user,'reprint','order',orderId,{ kind });
      return true;
    });
    res.status(queued?202:200).json({ point_print:pointPrintStatus(db,orderId),ticket_print:pointPrintStatus(db,orderId,'ticket') });
  });
  router.patch('/orders/:id/state',orders,(req,res) => res.json(transition(db,config,req.user,pathId.parse(req.params.id),transitionInput.parse(req.body),'pos')));
  router.patch('/orders/:id/attendant',orders,(req,res) => {
    const input = z.object({ ...versioned,attendant_id:id.nullable() }).parse(req.body);
    const user = req.user;
    transaction(db,() => {
      const order = orderFor(db,user.branch_id,pathId.parse(req.params.id));
      if (order.state!=='pending') throw new HttpError(409,'Usa Editar pedido para cambiar el mesero de una comanda aceptada.');
      const attendant = attendantFor(db,user.branch_id,input.attendant_id);
      changed(db.prepare('UPDATE orders SET attendant_id=?,attendant_name=?,version=version+1 WHERE id=? AND version=?')
        .run(attendant?.id??null,attendant?.name??'',order.id,input.version));
      audit(db,user,'assign-attendant','order',order.id,{ attendant_id:attendant?.id??null });
    });
    res.sendStatus(204);
  });
  router.get('/kitchen',kitchen,(req,res) => {
    const rows = db.prepare(`SELECT o.id,o.channel,o.state,o.notes,o.version,o.created_at,o.attendant_name,t.name AS table_name
      FROM orders o LEFT JOIN restaurant_tables t ON t.id=o.table_id WHERE o.branch_id=? AND o.state IN ('accepted','preparing','ready') ORDER BY o.id`).all(req.user.branch_id);
    const items = db.prepare(`SELECT name,quantity,notes,diner_number,json_extract(wing_options,'$.manual_stock') AS manual_stock,
      CASE WHEN recipe_snapshot IS NULL AND variant_recipe_id IS NULL AND (SELECT recipe_id FROM products WHERE id=product_id) IS NULL THEN NULL ELSE COALESCE(json_extract(recipe_snapshot,'$.stock_ready'),1) END AS stock_ready
      FROM order_items WHERE order_id=? ORDER BY id`);
    const edits = orderEditLog(db);
    res.json(rows.map(row => ({ ...row,items:items.all(row.id),edits:editLogRows(edits,row.id) })));
  });
  router.patch('/kitchen/:id/state',kitchen,(req,res) => res.json(transition(db,config,req.user,pathId.parse(req.params.id),transitionInput.parse(req.body),'kitchen')));
  router.post('/orders/:id/returns',cash,requirePermission('orders.refund'),(req,res)=>
    res.status(201).json(recordReturn(db,config,req.user,req.params.id,req.body)));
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
      const id = recordOrderPayment(db,user,order.id,session.id,value,localDay(config.zone));
      return { id,paid_cents:paidFor(db,order.id) };
    });
    res.status(201).json(result);
  });
  router.get('/cash-sessions',cash,(req,res) => {
    const branch = req.user.branch_id;
    const sessions = db.prepare('SELECT * FROM cash_sessions WHERE branch_id=? AND regularization_day IS NULL ORDER BY closed_at IS NULL DESC,id DESC LIMIT 30').all(branch);
    const regularizations = db.prepare('SELECT * FROM cash_sessions WHERE branch_id=? AND regularization_day IS NOT NULL ORDER BY regularization_day DESC LIMIT 30').all(branch);
    res.json([...sessions,...regularizations].map(row=>cashSummary(db,row)));
  });
  router.get('/cash-sessions/order-review',cash,(req,res) => res.json(orderCloseReviews(db,config,req.user.branch_id)));
  router.patch('/cash-sessions/order-review/:id',cash,(req,res) => res.json(
    decideOrderClose(db,config,req.user,pathId.parse(req.params.id),req.body)));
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
  router.get('/tables',(req,res,next) => {
    if (!req.user?.permissions.some(permission=>['orders.manage','settings.manage'].includes(permission))) return next(new HttpError(403,'Acceso restringido.'));
    res.json(db.prepare(`SELECT t.id,t.name,t.area,t.seats,t.plan_column,t.plan_row,t.version,o.id AS order_id
      FROM restaurant_tables t LEFT JOIN orders o ON o.table_id=t.id AND o.state NOT IN ('closed','cancelled')
      WHERE t.branch_id=? ORDER BY t.area COLLATE NOCASE,t.name COLLATE NOCASE`).all(req.user.branch_id));
  });
  function saveTable(req,res) {
    const editing = req.method==='PATCH';
    const value = (editing?tableInput.extend(versioned):tableInput).parse(req.body);
    if ((value.plan_column==null)!==(value.plan_row==null)) throw new HttpError(422,'Selecciona una fila y una columna para la mesa.');
    const branch = req.user.branch_id;
    const args = [value.name,value.area,value.seats,value.plan_column??null,value.plan_row??null];
    const tableId = editing ? pathId.parse(req.params.id) : null;
    const savedId = transaction(db,()=>{
      const conflict = db.prepare(`SELECT id FROM restaurant_tables WHERE branch_id=? AND area=? COLLATE NOCASE
        AND plan_column=? AND plan_row=? AND id IS NOT ?`).get(branch,value.area,...args.slice(3),tableId);
      if (conflict) throw new HttpError(409,'Ya hay una mesa en esa posición.');
      if (editing) {
        changed(db.prepare(`UPDATE restaurant_tables SET name=?,area=?,seats=?,plan_column=?,plan_row=?,version=version+1
          WHERE id=? AND branch_id=? AND version=?`).run(...args,tableId,branch,value.version));
        audit(db,req.user,'update','table',tableId);
        return tableId;
      }
      const row=db.prepare('INSERT INTO restaurant_tables(name,area,seats,plan_column,plan_row,branch_id) VALUES (?,?,?,?,?,?)')
        .run(...args,branch);
      audit(db,req.user,'create','table',row.lastInsertRowid);
      return row.lastInsertRowid;
    });
    res.status(editing?200:201).json({id:savedId});
  }
  router.post('/tables',settings,saveTable);
  router.patch('/tables/:id',settings,saveTable);
  router.get('/delivery-zones',(req,res,next) => {
    if (!req.user?.permissions.some(permission => ['orders.manage','settings.manage'].includes(permission))) return next(new HttpError(403,'Acceso restringido.'));
    const rows = db.prepare('SELECT * FROM delivery_zones WHERE branch_id=? ORDER BY name COLLATE NOCASE').all(req.user.branch_id);
    const canEdit = req.user.permissions.includes('settings.manage') && req.query.available !== '1';
    res.json(rows.filter(row=>canEdit || row.active && row.fee_configured)
      .map(({ fee_configured,...row }) => ({ ...row,fee_cents:fee_configured?row.fee_cents:null })));
  });
  function saveZone(req,res) {
    const editing = req.method==='PATCH';
    const value = (editing?zoneInput.extend(versioned):zoneInput).parse(req.body);
    const savedId = transaction(db,() => {
      const args = [value.name,value.fee_cents??0,value.distance_m,value.postal_code,Number(value.fee_cents!==null),Number(value.active)];
      const branch = req.user.branch_id;
      const savedId = editing ? pathId.parse(req.params.id) : db.prepare(`INSERT INTO
        delivery_zones(name,fee_cents,distance_m,postal_code,fee_configured,active,branch_id) VALUES (?,?,?,?,?,?,?)`).run(...args,branch).lastInsertRowid;
      if (editing) changed(db.prepare(`UPDATE delivery_zones SET name=?,fee_cents=?,distance_m=?,postal_code=?,fee_configured=?,active=?,
        version=version+1 WHERE id=? AND branch_id=? AND version=?`).run(...args,savedId,branch,value.version));
      audit(db,req.user,editing?'update':'create','delivery-zone',savedId,{ fee_cents:value.fee_cents,distance_m:value.distance_m });
      return savedId;
    });
    res.status(editing?200:201).json({ id:savedId });
  }
  router.post('/delivery-zones',settings,saveZone);
  router.patch('/delivery-zones/:id',settings,saveZone);
  router.get('/staff',(req,res,next) => {
    const canEdit = req.user.permissions.includes('settings.manage') && req.query.available !== '1';
    if (!canEdit && !req.user.permissions.includes('orders.manage')) return next(new HttpError(403,'Acceso restringido.'));
    const rows = db.prepare('SELECT id,branch_id,name,position,active,serves_orders,version FROM staff WHERE branch_id=? AND removed_at IS NULL ORDER BY name COLLATE NOCASE').all(req.user.branch_id);
    res.json(canEdit?rows:rows.filter(row=>row.active && row.serves_orders).map(({ id,name })=>({ id,name })));
  });
  function saveStaff(req,res) {
    const editing = req.method==='PATCH';
    const value = (editing?staffInput.extend(versioned):staffInput).parse(req.body);
    const savedId = transaction(db,() => {
      const args = [value.name,value.position,Number(value.serves_orders),Number(value.active)];
      const branch = req.user.branch_id;
      const savedId = editing ? pathId.parse(req.params.id) : db.prepare('INSERT INTO staff(name,position,serves_orders,active,branch_id) VALUES (?,?,?,?,?)')
        .run(...args,branch).lastInsertRowid;
      if (editing) changed(db.prepare(`UPDATE staff SET name=?,position=?,serves_orders=?,active=?,version=version+1
        WHERE id=? AND branch_id=? AND version=? AND removed_at IS NULL`).run(...args,savedId,branch,value.version));
      audit(db,req.user,editing?'update':'create','staff',savedId,{ position:value.position,active:value.active });
      return savedId;
    });
    res.status(editing?200:201).json({ id:savedId });
  }
  router.post('/staff',settings,saveStaff);
  router.patch('/staff/:id',settings,saveStaff);
  router.delete('/staff/:id',settings,(req,res)=>{
    const staffId=pathId.parse(req.params.id);
    const branch=req.user.branch_id;
    transaction(db,()=>{
      const member=found(db.prepare('SELECT removed_at FROM staff WHERE id=? AND branch_id=?').get(staffId,branch));
      if (member.removed_at) return;
      // Orders already store the attendant's name as it appeared when assigned.
      db.prepare(`UPDATE staff SET name='Personal retirado #'||id,position='',active=0,serves_orders=0,
        removed_at=CURRENT_TIMESTAMP,version=version+1 WHERE id=? AND branch_id=?`).run(staffId,branch);
      audit(db,req.user,'remove','staff',staffId);
    });
    res.sendStatus(204);
  });
  return router;
}
