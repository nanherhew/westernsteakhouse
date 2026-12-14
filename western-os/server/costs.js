import { Router } from 'express';
import Decimal from 'decimal.js';
import { z } from 'zod';
import { audit, transaction } from './db.js';
import { body, bps, cents, changed, day, found, HttpError, id, label, pageQuery, pathId, quantity, requirePermission, text, versioned } from './core.js';

export const D = Decimal.clone({ precision: 32, rounding: Decimal.ROUND_HALF_UP });
const units = { kg:['mass',1000], g:['mass',1], l:['volume',1000], ml:['volume',1], piece:['count',1], box:['pack',1], pack:['pack',1], portion:['portion',1] };
const unit = z.enum(Object.keys(units));
export const rounded = value => new D(value).toDecimalPlaces(0).toNumber();

export function convert(amount, from, to, factor = null) {
  const value = new D(amount);
  if (!units[from] || !units[to]) throw new HttpError(422,'Completa las unidades para calcular la conversión.');
  if (from === to) return value;
  if (units[from]?.[0] === units[to]?.[0] && units[from][0] !== 'pack') return value.times(units[from][1]).div(units[to][1]);
  if (!factor) throw new HttpError(422, 'Estas unidades necesitan un factor explícito de conversión.');
  return value.times(factor);
}

const ingredientSchema = z.object({
  name: label(), category: label(60), brand: text(80), supplier: text(120), barcode: text(50), presentation: text(100),
  purchase_cents: cents, purchase_quantity: quantity, purchase_unit: unit, unit,
  conversion_factor: quantity.nullable().default(null), waste_bps: bps.default(0),
  waste_reason: z.enum(['none','cleaning','thawing','cooking','waste','expired','other']).default('none'),
  tax_bps: bps.default(0), purchased_on: day, min_stock: z.number().min(0).max(1_000_000).default(0), notes: text(1000)
});
const calculatorSchema = ingredientSchema.pick({purchase_cents:true,purchase_quantity:true,purchase_unit:true,unit:true,conversion_factor:true,waste_bps:true}).extend({
  used: quantity, used_unit: unit, basis: z.enum(['net','gross']).default('net'), extras_cents: cents.default(0)
});
const blank = schema => schema.nullable().default(null);
const ingredientInput = ingredientSchema.extend({
  category:text(60), purchase_cents:blank(cents), purchase_quantity:blank(quantity), purchase_unit:blank(unit), unit:blank(unit),
  waste_bps:bps.nullable().default(0), tax_bps:bps.nullable().default(0), purchased_on:blank(day),
  min_stock:z.number().min(0).max(1_000_000).nullable().default(0)
});
const itemSchema = z.object({
  ingredient_id: id.nullable().default(null), child_recipe_id: id.nullable().default(null),
  quantity:blank(quantity), unit:blank(unit), basis:blank(z.enum(['net','gross'])), classification:blank(z.enum(['food','other']))
}).refine(item => !(item.ingredient_id && item.child_recipe_id), 'Selecciona un insumo o una subreceta.');
const recipeSchema = z.object({
  name: label(), category: text(60), kind: z.enum(['product','prep']).default('product'), description: text(500),
  instructions: text(5000), notes: text(1000), portions: blank(quantity), sale_cents: blank(cents), tax_bps: bps.nullable().default(0),
  extras_cents: cents.nullable().default(0), variable_cents: cents.nullable().default(0), target_bps: blank(bps),
  food_target_bps: blank(bps.min(1)), items:z.array(itemSchema).max(80).default([])
});
const keysIngredient = Object.keys(ingredientSchema.shape);
const keysRecipe = Object.keys(recipeSchema.shape).filter(key => key !== 'items');
const priceKeys = ['purchase_cents','purchase_quantity','purchase_unit','unit','conversion_factor','waste_bps','tax_bps','purchased_on'];
const ingredientFields = {
  purchase_cents:'costo de compra',purchase_quantity:'cantidad comprada',purchase_unit:'unidad de compra',
  unit:'unidad de consumo',waste_bps:'merma',purchased_on:'fecha de compra',tax_bps:'impuesto de referencia',
  min_stock:'existencia mínima'
};
const recipeFields = {
  portions:'rendimiento en porciones',sale_cents:'precio de referencia',tax_bps:'impuesto de venta',extras_cents:'costo complementario',
  variable_cents:'otros costos variables',target_bps:'margen objetivo',food_target_bps:'food cost objetivo'
};
const missingFields = (row,labels) => Object.entries(labels).filter(([key])=>row[key]===null).map(([,label])=>label);
const missingWarning = fields => fields.length ? ['Falta indicar '+fields.join(', ')+'.'] : [];
const purchaseFields = ['purchase_cents','purchase_quantity','purchase_unit','unit'];

// Keep the original column constraints while exposing missing inputs as null.
function valuesForDraft(input,keys) {
  const missing = keys.filter(key=>input[key]===null && key!=='conversion_factor');
  const defaults = { purchase_unit:'',unit:'',purchased_on:'',purchase_quantity:1,portions:1,food_target_bps:1 };
  return [...keys.map(key=>missing.includes(key)?defaults[key]??0:input[key]),JSON.stringify(missing)];
}

export function readCostFields(row) {
  const { missing_fields='[]',...result } = row;
  for (const key of JSON.parse(missing_fields)) if (key in result) result[key]=null;
  return result;
}

export function grossQuantity(input) {
  return convert(input.purchase_quantity,input.purchase_unit,input.unit,input.conversion_factor);
}
function recipeAmount(row, amount, from) {
  // A custom factor describes the purchase presentation only.
  return convert(amount,from,row.unit,from === row.purchase_unit ? row.conversion_factor : null);
}
export function ingredientCost(input, amount, from, basis) {
  const gross = grossQuantity(input);
  const yieldRatio = new D(1).minus(new D(input.waste_bps).div(10000));
  const grossUsed = recipeAmount(input,amount,from).div(basis === 'net' ? yieldRatio : 1);
  return { gross, usable: gross.times(yieldRatio), grossUsed, cost: new D(input.purchase_cents).times(grossUsed).div(gross) };
}

function ingredientView(row) {
  const ingredient = readCostFields(row);
  const warnings = missingWarning(missingFields(ingredient,ingredientFields));
  let cost = null;
  if (purchaseFields.every(key=>ingredient[key]!==null) && ingredient.waste_bps!==null) {
    try {
      cost = ingredientCost(ingredient,1,ingredient.unit,'net').cost.toDecimalPlaces(6).toNumber();
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      warnings.push('Falta un factor de conversión entre la unidad de compra y la de consumo.');
    }
  }
  if (ingredient.waste_bps>0 && ingredient.waste_reason==='none') warnings.push('Falta indicar el motivo de la merma.');
  return { ...ingredient,net_unit_cents:cost,yield_pct:ingredient.waste_bps===null?null:100-ingredient.waste_bps/100,warnings };
}

function metrics(recipe, direct, food) {
  const net = recipe.sale_cents===null || recipe.tax_bps===null ? null : new D(recipe.sale_cents).div(new D(1).plus(new D(recipe.tax_bps).div(10000)));
  const grossProfit = net && direct ? net.minus(direct) : null;
  const variable = recipe.variable_cents===null ? null : new D(recipe.variable_cents);
  const contribution = grossProfit && variable ? grossProfit.minus(variable) : null;
  const ratio = value => value && net && !net.isZero() ? value.div(net).times(100).toDecimalPlaces(2).toNumber() : null;
  const amount = value => value===null?null:rounded(value);
  return {
    sale_cents: recipe.sale_cents, net_cents: amount(net), tax_cents: net?rounded(new D(recipe.sale_cents).minus(net)):null,
    direct_cents: amount(direct), food_cents: amount(food), gross_profit_cents: amount(grossProfit),
    gross_margin_pct: ratio(grossProfit), food_cost_pct: ratio(food),
    markup_pct: direct && grossProfit && !direct.isZero()?grossProfit.div(direct).times(100).toDecimalPlaces(2).toNumber():null,
    contribution_cents: amount(contribution), contribution_pct: ratio(contribution),
    suggested_by_food_cents: food && recipe.food_target_bps!==null?Math.ceil(food.times(10000).div(recipe.food_target_bps).toNumber()):null,
    suggested_by_margin_cents: direct && variable && recipe.target_bps!==null?Math.ceil(direct.plus(variable).times(10000).div(10000-recipe.target_bps).toNumber()):null,
    below_target: Boolean(grossProfit && net.gt(0) && recipe.target_bps!==null && grossProfit.div(net).times(10000).lt(recipe.target_bps))
  };
}

export function createCostReader(db, branchId) {
  const getRecipe = db.prepare('SELECT * FROM recipes WHERE id=? AND branch_id=?');
  const getIngredient = db.prepare('SELECT * FROM ingredients WHERE id=? AND branch_id=?');
  const getItems = db.prepare('SELECT * FROM recipe_items WHERE recipe_id=? ORDER BY id');
  const cache = new Map();

  function read(recipeId, ancestors = []) {
    if (ancestors.includes(recipeId)) throw new HttpError(422,'Las subrecetas forman una dependencia circular.');
    if (ancestors.length >= 24) throw new HttpError(422,'La receta supera el límite de niveles de subrecetas.');
    if (cache.has(recipeId)) return cache.get(recipeId);
    const recipe = readCostFields(found(getRecipe.get(recipeId,branchId)));
    const requirements = new Map();
    const warnings = missingWarning(missingFields(recipe,recipeFields));
    let stockReady = recipe.portions!==null;
    let costReady = stockReady && recipe.extras_cents!==null;
    let foodReady = stockReady;
    let food = new D(0);
    let direct = new D(recipe.extras_cents ?? 0);
    const addRequirement = (ingredientId, amount) => {
      requirements.set(ingredientId, (requirements.get(ingredientId) || new D(0)).plus(amount));
    };
    const items = getItems.all(recipeId).map((item,index) => {
      const missing = missingFields(item,{ quantity:'cantidad',unit:'unidad',basis:'base de peso',classification:'tipo de costo' });
      if (!item.ingredient_id && !item.child_recipe_id) missing.unshift('ingrediente o subreceta');
      const itemWarnings = missingWarning(missing);
      const hasMeasure = item.quantity!==null && item.unit!==null && item.basis!==null;
      let cost = null;
      let foodCost = null;
      let name = 'Partida '+(index+1);
      let stockKnown = false;
      if (item.ingredient_id) {
        const ingredient = readCostFields(found(getIngredient.get(item.ingredient_id,branchId)));
        name = ingredient.name;
        const required = [...purchaseFields];
        if (item.basis==='net') required.push('waste_bps');
        itemWarnings.push(...missingWarning(required.filter(key=>ingredient[key]===null).map(key=>ingredientFields[key])));
        if (hasMeasure && ingredient.unit && (item.basis==='gross' || ingredient.waste_bps!==null)) {
          try {
            const yieldRatio = item.basis==='gross'?1:new D(1).minus(new D(ingredient.waste_bps).div(10000));
            const grossUsed = recipeAmount(ingredient,item.quantity,item.unit).div(yieldRatio);
            addRequirement(ingredient.id,grossUsed);
            stockKnown = true;
            if (required.every(key=>ingredient[key]!==null)) {
              cost = new D(ingredient.purchase_cents).times(grossUsed).div(grossQuantity(ingredient));
              foodCost = cost;
            }
          } catch (error) {
            if (!(error instanceof HttpError)) throw error;
            itemWarnings.push('Falta una conversión entre las unidades de la partida y del ingrediente.');
          }
        }
      } else if (item.child_recipe_id) {
        if (item.unit!==null && item.unit!=='portion' || item.basis!==null && item.basis!=='net') {
          throw new HttpError(422,'Usa porciones aprovechables para las subrecetas.');
        }
        const sub = read(item.child_recipe_id,[...ancestors,recipeId]);
        if (sub.recipe.kind !== 'prep') throw new HttpError(422,'Solo se pueden agregar preparaciones como subrecetas.');
        name = sub.recipe.name;
        itemWarnings.push(...sub.warnings);
        if (hasMeasure) {
          cost = sub.direct?.times(item.quantity) ?? null;
          foodCost = sub.food?.times(item.quantity) ?? null;
          stockKnown = sub.stockReady;
          if (stockKnown) for (const [ingredientId, amount] of sub.requirements) addRequirement(ingredientId,amount.times(item.quantity));
        }
      }
      if (cost) direct = direct.plus(cost);
      else costReady = false;
      if (item.classification === 'food' && foodCost) food = food.plus(foodCost);
      if (!item.classification || item.classification==='food' && !foodCost) foodReady = false;
      if (!stockKnown) stockReady = false;
      warnings.push(...itemWarnings.map(warning=>name+': '+warning));
      return { ...item, name, cost_cents:cost?rounded(cost):null };
    });
    if (!items.length) warnings.push('Falta agregar partidas a la receta.');
    const result = {
      recipe,items,warnings:[...new Set(warnings)],stockReady:stockReady && items.length>0,
      food:foodReady && items.length?food.div(recipe.portions):null,
      direct:costReady && items.length?direct.div(recipe.portions):null,
      requirements:stockReady && items.length?new Map([...requirements].map(([key,value]) => [key,value.div(recipe.portions)])):new Map()
    };
    cache.set(recipeId,result);
    return result;
  }
  return read;
}

export function recipeView(result) {
  return {
    ...result.recipe, items: result.items, warnings:result.warnings, metrics: metrics(result.recipe,result.direct,result.food),
    gross_requirements: [...result.requirements].map(([id,amount]) => ({ ingredient_id:id, quantity:amount.toDecimalPlaces(9).toNumber() }))
  };
}

export function addIngredientPrice(db, user, ingredientId, current, source) {
  db.prepare(`INSERT INTO ingredient_prices(ingredient_id,${priceKeys.join(',')},missing_fields,source,user_id)
    VALUES (${Array(priceKeys.length+4).fill('?').join(',')})`)
    .run(ingredientId,...valuesForDraft(current,priceKeys),source,user.id);
}

function paginate(db, table, branch, query) {
  const filters = 'branch_id=? AND (instr(lower(name),lower(?))>0 OR instr(lower(category),lower(?))>0)';
  const args = [branch,query.q,query.q];
  const data = db.prepare(`SELECT * FROM ${table} WHERE ${filters} ORDER BY name COLLATE NOCASE,id LIMIT ? OFFSET ?`).all(...args,query.limit,(query.page-1)*query.limit);
  return { data, total:db.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE ${filters}`).get(...args).count, page:query.page, limit:query.limit };
}

const promo = z.object({
  recipe_id:id, quantity:z.number().int().min(1).max(1000), pay_quantity:z.number().int().min(0).max(1000),
  discount_bps:bps.default(0), discount_cents:cents.default(0), extras_cents:cents.default(0)
}).refine(value => value.pay_quantity <= value.quantity, 'Las unidades cobradas deben ser menores o iguales a las servidas.');
const buffet = z.object({
  guests:z.number().int().min(1).max(10000), price_cents:cents, target_bps:bps, fixed_cents:cents,
  consumption:z.tuple([quantity,quantity,quantity]).refine(([low,medium,high]) => low <= medium && medium <= high,'Ordena los escenarios de menor a mayor.'),
  rounds:z.number().int().min(1).max(30),
  components:z.array(z.object({name:label(), price_cents:cents, gross_grams:quantity, served_grams:quantity,waste_bps:bps})).min(1).max(40)
});
const eventQuote = z.object({
  guests:z.number().int().min(1).max(10000), price_cents:cents, fixed_cents:cents, deposit_cents:cents,
  rows:z.array(z.object({ name:label(), cost_cents:cents, amount:quantity })).min(1).max(60)
});

export function costRouter(db) {
  const router = Router();
  const read = requirePermission('costs.read');
  const write = requirePermission('costs.write');
  const getIngredient = (branch,id) => found(db.prepare('SELECT * FROM ingredients WHERE id=? AND branch_id=?').get(id,branch));
  router.get('/ingredients',read,(req,res) => {
    const page = paginate(db,'ingredients',req.user.branch_id,pageQuery.parse(req.query));
    page.data = page.data.map(ingredientView);
    res.json(page);
  });
  router.get('/ingredients/:id/prices',read,(req,res) => {
    const ingredient = getIngredient(req.user.branch_id,pathId.parse(req.params.id));
    res.json(db.prepare('SELECT * FROM ingredient_prices WHERE ingredient_id=? ORDER BY id DESC LIMIT 100').all(ingredient.id).map(readCostFields));
  });
  function saveIngredient(req,res) {
    const editing = req.method === 'PATCH';
    const input = body(editing ? ingredientInput.extend(versioned) : ingredientInput,req);
    const branch = req.user.branch_id;
    const ingredientId = transaction(db, () => {
      let savedId = editing ? pathId.parse(req.params.id) : null;
      const source = editing ? 'manual-update' : 'initial';
      const fields = [...keysIngredient,'missing_fields'];
      const values = valuesForDraft(input,keysIngredient);
      const previous = editing ? readCostFields(getIngredient(branch,savedId)) : null;
      if (editing) {
        if (previous.unit !== input.unit) {
          const used = db.prepare('SELECT 1 FROM inventory_movements WHERE ingredient_id=? LIMIT 1').get(savedId);
          const inRecipe = previous.unit && input.unit && db.prepare('SELECT 1 FROM recipe_items WHERE ingredient_id=? LIMIT 1').get(savedId);
          if (used || inRecipe) throw new HttpError(409,'La unidad de consumo ya se usa en recetas o inventario.');
        }
        changed(db.prepare(`UPDATE ingredients SET ${fields.map(key => key+'=?').join(',')},version=version+1,
          updated_at=CURRENT_TIMESTAMP WHERE id=? AND branch_id=? AND version=?`).run(...values,savedId,branch,input.version));
        const reader = createCostReader(db,branch);
        for (const row of db.prepare('SELECT id FROM recipes WHERE branch_id=?').all(branch)) reader(row.id);
      } else {
        savedId = db.prepare(`INSERT INTO ingredients(branch_id,${fields.join(',')})
          VALUES (${Array(values.length+1).fill('?').join(',')})`).run(branch,...values).lastInsertRowid;
      }
      const priced = priceKeys.every(key=>key==='conversion_factor'||input[key]!==null) && ingredientView(getIngredient(branch,savedId)).net_unit_cents!==null;
      if (priced && (!previous || priceKeys.some(key => previous[key] !== input[key]))) addIngredientPrice(db,req.user,savedId,input,source);
      audit(db,req.user,source,'ingredient',savedId,{ purchase_cents:input.purchase_cents, purchase_unit:input.purchase_unit });
      return savedId;
    });
    res.status(editing ? 200 : 201).json(ingredientView(getIngredient(branch,ingredientId)));
  }
  router.post('/ingredients',write,saveIngredient);
  router.patch('/ingredients/:id',write,saveIngredient);
  router.get('/recipes',read,(req,res) => {
    const page = paginate(db,'recipes',req.user.branch_id,pageQuery.parse(req.query));
    const compute = createCostReader(db,req.user.branch_id);
    page.data = page.data.map(row => recipeView(compute(row.id)));
    res.json(page);
  });
  router.get('/recipes/:id',read,(req,res) => res.json(recipeView(createCostReader(db,req.user.branch_id)(pathId.parse(req.params.id)))));
  router.get('/recipes/:id/versions',read,(req,res) => {
    const recipeId = pathId.parse(req.params.id);
    found(db.prepare('SELECT id FROM recipes WHERE id=? AND branch_id=?').get(recipeId,req.user.branch_id));
    res.json(db.prepare('SELECT version,snapshot,created_at FROM recipe_versions WHERE recipe_id=? ORDER BY version DESC LIMIT 50')
      .all(recipeId).map(row => ({ ...row, snapshot:JSON.parse(row.snapshot) })));
  });
  function saveRecipe(req,res) {
    const editing = req.method === 'PATCH';
    const input = body(editing ? recipeSchema.extend(versioned) : recipeSchema,req);
    const branch = req.user.branch_id;
    const output = transaction(db, () => {
      const fields = [...keysRecipe,'missing_fields'];
      const values = valuesForDraft(input,keysRecipe);
      let savedId;
      if (editing) {
        savedId = pathId.parse(req.params.id);
        changed(db.prepare(`UPDATE recipes SET ${fields.map(key => key+'=?').join(',')},version=version+1,
          updated_at=CURRENT_TIMESTAMP WHERE id=? AND branch_id=? AND version=?`).run(...values,savedId,branch,input.version));
        db.prepare('DELETE FROM recipe_items WHERE recipe_id=?').run(savedId);
      } else {
        savedId = db.prepare(`INSERT INTO recipes(branch_id,${fields.join(',')})
          VALUES (${Array(values.length+1).fill('?').join(',')})`).run(branch,...values).lastInsertRowid;
      }
      const insert = db.prepare('INSERT INTO recipe_items(recipe_id,ingredient_id,child_recipe_id,quantity,unit,basis,classification) VALUES (?,?,?,?,?,?,?)');
      for (const item of input.items) {
        if (item.ingredient_id) getIngredient(branch,item.ingredient_id);
        if (item.child_recipe_id) found(db.prepare('SELECT id FROM recipes WHERE id=? AND branch_id=?').get(item.child_recipe_id,branch));
        insert.run(savedId,item.ingredient_id,item.child_recipe_id,item.quantity,item.unit,item.basis,item.classification);
      }
      const compute = createCostReader(db,branch);
      const view = recipeView(compute(savedId));
      for (const row of db.prepare('SELECT id FROM recipes WHERE branch_id=?').all(branch)) compute(row.id);
      db.prepare('INSERT INTO recipe_versions(recipe_id,version,snapshot,user_id) VALUES (?,?,?,?)')
        .run(savedId,view.version,JSON.stringify(view),req.user.id);
      audit(db,req.user,editing?'update':'create','recipe',savedId,{ version:view.version });
      return view;
    });
    res.status(editing?200:201).json(output);
  }
  router.post('/recipes',write,saveRecipe);
  router.patch('/recipes/:id',write,saveRecipe);
  router.post('/calculator',read,(req,res) => {
    const input = body(calculatorSchema,req);
    const result = ingredientCost(input,input.used,input.used_unit,input.basis);
    res.json({ gross:result.gross.toNumber(), usable:result.usable.toNumber(), gross_used:result.grossUsed.toNumber(),
      unit_cents:new D(input.purchase_cents).div(result.usable).toDecimalPlaces(8).toNumber(),
      ingredient_cents:rounded(result.cost), total_cents:rounded(result.cost.plus(input.extras_cents)) });
  });
  router.post('/promotions',read,(req,res) => {
    const value = body(promo,req);
    const result = createCostReader(db,req.user.branch_id)(value.recipe_id);
    if (!result.direct || result.recipe.sale_cents===null || result.recipe.tax_bps===null) {
      throw new HttpError(422,'Completa el costo, precio y el impuesto de la receta antes de calcular la promoción.');
    }
    const regular = new D(result.recipe.sale_cents).times(value.quantity);
    const discount = new D(1).minus(new D(value.discount_bps).div(10000));
    const promoPrice = new D(result.recipe.sale_cents).times(value.pay_quantity).times(discount).minus(value.discount_cents);
    if (promoPrice.lt(0)) throw new HttpError(422,'El descuento excede el precio.');
    const net = promoPrice.div(new D(1).plus(new D(result.recipe.tax_bps).div(10000)));
    const cost = result.direct.times(value.quantity).plus(value.extras_cents);
    const profit = net.minus(cost);
    res.json({ normal_cents:rounded(regular), promotion_cents:rounded(promoPrice), net_cents:rounded(net),
      cost_cents:rounded(cost), profit_cents:rounded(profit), margin_pct:net.gt(0)?profit.div(net).times(100).toDecimalPlaces(2).toNumber():null,
      difference_cents:rounded(promoPrice.minus(regular)), loss:profit.lt(0) });
  });
  router.post('/buffet',read,(req,res) => {
    const value = body(buffet,req);
    const revenue = new D(value.guests).times(value.price_cents);
    const list = value.components.map(row => {
      const grams = new D(row.served_grams).div(new D(1).minus(new D(row.waste_bps).div(10000)));
      return { name:row.name, grams, cost:grams.times(row.price_cents).div(row.gross_grams) };
    });
    const portion = list.reduce((sum,row) => sum.plus(row.cost),new D(0));
    const outcomes = value.consumption.map(portions => {
      const quantity = new D(portions).times(value.guests).times(value.rounds);
      const cost = portion.times(quantity).plus(value.fixed_cents);
      return { portions, cost_cents:rounded(cost), cost_per_guest_cents:rounded(cost.div(value.guests)), revenue_cents:rounded(revenue),
        profit_cents:rounded(revenue.minus(cost)), margin_pct:revenue.gt(0)?revenue.minus(cost).div(revenue).times(100).toDecimalPlaces(2).toNumber():null,
        components:list.map(row => ({ name:row.name, grams:row.grams.times(quantity).toDecimalPlaces(2).toNumber(), cost_cents:rounded(row.cost.times(quantity)) })) };
    });
    const budget = revenue.times(new D(1).minus(new D(value.target_bps).div(10000))).minus(value.fixed_cents);
    const max = portion.gt(0) ? Math.max(0,budget.div(portion).div(value.guests*value.rounds).toDecimalPlaces(2,D.ROUND_DOWN).toNumber()) : null;
    res.json({ outcomes, maximum_portions_per_guest_per_round:max });
  });
  router.post('/event-estimate',read,(req,res) => {
    const value = body(eventQuote,req);
    const total = new D(value.guests).times(value.price_cents);
    if (value.deposit_cents > total.toNumber()) throw new HttpError(422,'El anticipo no puede superar el total.');
    const cost = value.rows.reduce((sum,row) => sum.plus(new D(row.cost_cents).times(row.amount)), new D(value.fixed_cents));
    const profit = total.minus(cost);
    res.json({ total_cents:rounded(total), cost_cents:rounded(cost), remaining_cents:rounded(total.minus(value.deposit_cents)),
      cost_per_guest_cents:rounded(cost.div(value.guests)), profit_cents:rounded(profit),
      margin_pct:total.gt(0)?profit.div(total).times(100).toDecimalPlaces(2).toNumber():null });
  });
  return router;
}
