import { Router } from 'express';
import { z } from 'zod';
import { addIngredientPrice, convert, createCostReader, D, readCostFields } from './costs.js';
import { audit, transaction } from './db.js';
import { cents, day, found, HttpError, id, label, localDay, pathId, quantity, requirePermission, text } from './core.js';

const supplier = z.object({ name:label(), contact:text(120), phone:text(40), email:z.union([z.email(),z.literal('')]).default(''),
  address:text(), terms:text(), notes:text(1000) });
const paymentMethod = z.enum(['cash','card','transfer']);
const purchase = z.object({ supplier_id:id, folio:label(80), purchased_on:day, method:paymentMethod.nullable(), due_on:day.nullable().default(null),
  items:z.array(z.object({ ingredient_id:id, quantity, unit:z.enum(['kg','g','l','ml','piece','box','pack','portion']),
    price_cents:cents, discount_cents:cents.default(0), tax_cents:cents.default(0), lot:text(70), expires_on:day.nullable().default(null)
  })).min(1).max(100)
}).refine(value => new Set(value.items.map(item => item.ingredient_id)).size === value.items.length,'Cada ingrediente debe aparecer una sola vez por compra.');
const itemSelect = 'SELECT * FROM ingredients WHERE id=? AND branch_id=?';

export function stockBalance(db, branch, ingredient) {
  return db.prepare('SELECT COALESCE(SUM(quantity),0) AS balance FROM inventory_movements WHERE branch_id=? AND ingredient_id=?').get(branch,ingredient).balance;
}
export function moveStock(db,user,ingredient,delta,type,detail,purchaseId=null,orderId=null) {
  const minimum = new D(stockBalance(db,user.branch_id,ingredient)).plus(delta).toDecimalPlaces(9);
  if (minimum.lt(0)) throw new HttpError(409,'Existencias insuficientes. Revisa las cantidades del inventario.');
  if (delta === 0) return;
  db.prepare('INSERT INTO inventory_movements(branch_id,ingredient_id,quantity,type,detail,purchase_id,order_id,user_id) VALUES (?,?,?,?,?,?,?,?)')
    .run(user.branch_id,ingredient,delta,type,detail,purchaseId,orderId,user.id);
}

export function supplyRouter(db,config) {
  const router = Router();
  const supply = requirePermission('supply.manage');
  router.get('/suppliers',supply,(req,res) => res.json(db.prepare('SELECT * FROM suppliers WHERE branch_id=? ORDER BY name LIMIT 250').all(req.user.branch_id)));
  router.post('/suppliers',supply,(req,res) => {
    const value = supplier.parse(req.body);
    const result = transaction(db,() => {
      const record = db.prepare('INSERT INTO suppliers(branch_id,name,contact,phone,email,address,terms,notes) VALUES (?,?,?,?,?,?,?,?)')
        .run(req.user.branch_id,value.name,value.contact,value.phone,value.email,value.address,value.terms,value.notes);
      audit(db,req.user,'create','supplier',record.lastInsertRowid);
      return record.lastInsertRowid;
    });
    res.status(201).json({ id:result });
  });
  router.get('/purchases',supply,(req,res) => res.json(db.prepare(`SELECT p.id,p.folio,p.purchased_on,p.total_cents,p.method,p.due_on,s.name AS supplier,
    CASE WHEN p.method IS NULL THEN p.total_cents-COALESCE((SELECT SUM(cents) FROM purchase_payments WHERE purchase_id=p.id),0) ELSE 0 END AS balance_cents,
    (SELECT COUNT(*) FROM purchase_items WHERE purchase_id=p.id) AS items FROM purchases p JOIN suppliers s ON p.supplier_id=s.id WHERE p.branch_id=? ORDER BY p.id DESC LIMIT 100`).all(req.user.branch_id)));
  router.post('/purchases',supply,(req,res) => {
    const value = purchase.parse(req.body);
    const user = req.user;
    if (value.due_on && (value.method || value.due_on < value.purchased_on)) throw new HttpError(422,'Usa una fecha de vencimiento posterior o igual a la compra para una cuenta pendiente.');
    if (value.purchased_on > localDay(config.zone)) throw new HttpError(422,'La fecha de compra no puede ser futura.');
    const result = transaction(db,() => {
      found(db.prepare('SELECT id FROM suppliers WHERE id=? AND branch_id=?').get(value.supplier_id,user.branch_id));
      const sum = value.items.reduce((total,row) => total + row.price_cents+row.tax_cents-row.discount_cents,0);
      const record = db.prepare('INSERT INTO purchases(branch_id,supplier_id,folio,purchased_on,total_cents,method,user_id,due_on) VALUES (?,?,?,?,?,?,?,?)')
        .run(user.branch_id,value.supplier_id,value.folio,value.purchased_on,sum,value.method,user.id,value.due_on);
      const insert = db.prepare('INSERT INTO purchase_items(purchase_id,ingredient_id,quantity,price_cents,tax_cents,discount_cents,unit,lot,expires_on) VALUES (?,?,?,?,?,?,?,?,?)');
      const latest = db.prepare('SELECT MAX(purchased_on) AS latest FROM ingredient_prices WHERE ingredient_id=?');
      for (const row of value.items) {
        if (row.expires_on && row.expires_on < value.purchased_on) throw new HttpError(422,'La caducidad es anterior a la compra.');
        if (row.discount_cents > row.price_cents) throw new HttpError(422,'El descuento supera el valor de una partida.');
        const rawIngredient = found(db.prepare(itemSelect).get(row.ingredient_id,user.branch_id));
        const ingredient = readCostFields(rawIngredient);
        if (!ingredient.unit) throw new HttpError(422,'Indica la unidad de consumo de '+ingredient.name+' antes de registrar existencias.');
        const stock = convert(row.quantity,row.unit,ingredient.unit,row.unit===ingredient.purchase_unit?ingredient.conversion_factor:null).toDecimalPlaces(9).toNumber();
        if (stock===0) throw new HttpError(422,'La cantidad convertida es inferior a la precisión de inventario.');
        insert.run(record.lastInsertRowid,ingredient.id,row.quantity,row.price_cents,row.tax_cents,row.discount_cents,row.unit,row.lot,row.expires_on);
        moveStock(db,user,ingredient.id,stock,'purchase',value.folio,record.lastInsertRowid);
        const current = { ...ingredient, purchase_cents:row.price_cents-row.discount_cents,
          purchase_quantity:stock, purchase_unit:ingredient.unit, conversion_factor:null, purchased_on:value.purchased_on };
        if (value.purchased_on >= (latest.get(ingredient.id).latest || '')) {
          // Keep the commercial conversion available to recipes using the previous purchase unit.
          if (ingredient.purchase_unit) {
            try {
              current.purchase_quantity = convert(stock,ingredient.unit,ingredient.purchase_unit,
                ingredient.conversion_factor ? new D(1).div(ingredient.conversion_factor) : null).toNumber();
              current.purchase_unit = ingredient.purchase_unit;
              current.conversion_factor = ingredient.conversion_factor;
            } catch (error) {
              if (!(error instanceof HttpError)) throw error;
              // The actual receipt still supplies a valid purchase in the inventory unit.
            }
          }
          const complete = ['purchase_cents','purchase_quantity','purchase_unit','purchased_on'];
          const missing = JSON.parse(rawIngredient.missing_fields).filter(key=>!complete.includes(key));
          db.prepare(`UPDATE ingredients SET purchase_cents=?,purchase_quantity=?,purchase_unit=?,conversion_factor=?,purchased_on=?,
            missing_fields=?,version=version+1,updated_at=CURRENT_TIMESTAMP WHERE id=?`)
            .run(current.purchase_cents,current.purchase_quantity,current.purchase_unit,current.conversion_factor,
              current.purchased_on,JSON.stringify(missing),ingredient.id);
        }
        addIngredientPrice(db,user,ingredient.id,current,'purchase');
      }
      if (sum>0 && value.method) db.prepare(`INSERT INTO financial_transactions(branch_id,type,category,description,cents,booked_on,method,purchase_id,user_id)
        VALUES (?,'expense','Compra',?,?,?,?,?,?)`).run(user.branch_id,value.folio,sum,value.purchased_on,value.method,record.lastInsertRowid,user.id);
      const compute = createCostReader(db,user.branch_id);
      for (const row of db.prepare('SELECT id FROM recipes WHERE branch_id=?').all(user.branch_id)) compute(row.id);
      audit(db,user,'record','purchase',record.lastInsertRowid,{ total_cents:sum, items:value.items.length });
      return { id:record.lastInsertRowid,total_cents:sum };
    });
    res.status(201).json(result);
  });
  router.get('/inventory',requirePermission('inventory.read'),(req,res) => res.json(db.prepare(`SELECT i.id,i.name,i.category,i.unit,i.min_stock,i.missing_fields,
    ROUND(COALESCE(SUM(m.quantity),0),9) AS stock FROM ingredients i LEFT JOIN inventory_movements m
    ON m.ingredient_id=i.id AND m.branch_id=i.branch_id WHERE i.branch_id=? GROUP BY i.id ORDER BY i.name LIMIT 300`).all(req.user.branch_id).map(readCostFields)));
  router.get('/inventory/:id/movements',requirePermission('inventory.read'),(req,res) => {
    const ingredient = found(db.prepare(itemSelect).get(pathId.parse(req.params.id),req.user.branch_id));
    res.json(db.prepare('SELECT id,quantity,type,detail,created_at FROM inventory_movements WHERE branch_id=? AND ingredient_id=? ORDER BY id DESC LIMIT 100')
      .all(req.user.branch_id,ingredient.id));
  });
  router.post('/inventory/:id/adjust',requirePermission('inventory.adjust'),(req,res) => {
    const input = z.object({ quantity:z.number().min(0).max(1_000_000), expected:z.number(), reason:label(300) }).parse(req.body);
    const user = req.user;
    const ingredient = readCostFields(found(db.prepare(itemSelect).get(pathId.parse(req.params.id),user.branch_id)));
    if (!ingredient.unit) throw new HttpError(422,'Indica la unidad de consumo antes de ajustar existencias.');
    transaction(db,() => {
      const stock = new D(stockBalance(db,user.branch_id,ingredient.id)).toDecimalPlaces(9);
      if (!stock.equals(input.expected)) throw new HttpError(409,'El inventario cambió. Actualiza el conteo.');
      const delta = new D(input.quantity).minus(stock).toDecimalPlaces(9).toNumber();
      moveStock(db,user,ingredient.id,delta,'count',input.reason);
      audit(db,user,'count','inventory',ingredient.id,{ previous:stock.toNumber(),counted:input.quantity,reason:input.reason });
    });
    res.sendStatus(204);
  });
  return router;
}
