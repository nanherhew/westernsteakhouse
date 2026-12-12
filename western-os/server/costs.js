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
const itemSchema = z.object({
  ingredient_id: id.nullable().default(null), child_recipe_id: id.nullable().default(null),
  quantity, unit, basis: z.enum(['net','gross']), classification: z.enum(['food','other'])
}).refine(item => Number(Boolean(item.ingredient_id)) + Number(Boolean(item.child_recipe_id)) === 1, 'Selecciona un insumo o una subreceta.');
const recipeSchema = z.object({
  name: label(), category: label(60), kind: z.enum(['product','prep']), description: text(500),
  instructions: text(5000), notes: text(1000), portions: quantity, sale_cents: cents, tax_bps: bps.default(0),
  extras_cents: cents.default(0), variable_cents: cents.default(0), target_bps: bps,
  food_target_bps: bps.min(1), items:z.array(itemSchema).min(1).max(80)
});
const keysIngredient = Object.keys(ingredientSchema.shape);
const keysRecipe = Object.keys(recipeSchema.shape).filter(key => key !== 'items');
const priceKeys = ['purchase_cents','purchase_quantity','purchase_unit','unit','conversion_factor','waste_bps','tax_bps','purchased_on'];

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

function metrics(recipe, direct, food) {
  const net = new D(recipe.sale_cents).div(new D(1).plus(new D(recipe.tax_bps).div(10000)));
  const grossProfit = net.minus(direct);
  const variable = new D(recipe.variable_cents);
  const ratio = value => net.isZero() ? null : value.div(net).times(100).toDecimalPlaces(2).toNumber();
  return {
    sale_cents: recipe.sale_cents, net_cents: rounded(net), tax_cents: rounded(new D(recipe.sale_cents).minus(net)),
    direct_cents: rounded(direct), food_cents: rounded(food), gross_profit_cents: rounded(grossProfit),
    gross_margin_pct: ratio(grossProfit), food_cost_pct: ratio(food),
    markup_pct: direct.isZero() ? null : grossProfit.div(direct).times(100).toDecimalPlaces(2).toNumber(),
    contribution_cents: rounded(grossProfit.minus(variable)), contribution_pct: ratio(grossProfit.minus(variable)),
    suggested_by_food_cents: Math.ceil(food.times(10000).div(recipe.food_target_bps).toNumber()),
    suggested_by_margin_cents: Math.ceil(direct.plus(variable).times(10000).div(10000 - recipe.target_bps).toNumber()),
    below_target: net.gt(0) && grossProfit.div(net).times(10000).lt(recipe.target_bps)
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
    const recipe = found(getRecipe.get(recipeId,branchId));
    const requirements = new Map();
    let food = new D(0);
    let direct = new D(recipe.extras_cents);
    const addRequirement = (ingredientId, amount) => {
      requirements.set(ingredientId, (requirements.get(ingredientId) || new D(0)).plus(amount));
    };
    const items = getItems.all(recipeId).map(item => {
      let cost;
      let foodCost;
      let name;
      if (item.ingredient_id) {
        const ingredient = found(getIngredient.get(item.ingredient_id,branchId));
        const computed = ingredientCost(ingredient,item.quantity,item.unit,item.basis);
        cost = computed.cost;
        foodCost = cost;
        name = ingredient.name;
        addRequirement(ingredient.id,computed.grossUsed);
      } else {
        if (item.unit !== 'portion' || item.basis !== 'net') throw new HttpError(422,'Usa porciones aprovechables para las subrecetas.');
        const sub = read(item.child_recipe_id,[...ancestors,recipeId]);
        if (sub.recipe.kind !== 'prep') throw new HttpError(422,'Solo se pueden agregar preparaciones como subrecetas.');
        cost = sub.direct.times(item.quantity);
        foodCost = sub.food.times(item.quantity);
        name = sub.recipe.name;
        for (const [ingredientId, amount] of sub.requirements) addRequirement(ingredientId,amount.times(item.quantity));
      }
      direct = direct.plus(cost);
      if (item.classification === 'food') food = food.plus(foodCost);
      return { ...item, name, cost_cents: rounded(cost) };
    });
    const result = {
      recipe, items, food: food.div(recipe.portions), direct: direct.div(recipe.portions),
      requirements:new Map([...requirements].map(([key,value]) => [key,value.div(recipe.portions)]))
    };
    cache.set(recipeId,result);
    return result;
  }
  return read;
}

export function recipeView(result) {
  return {
    ...result.recipe, items: result.items, metrics: metrics(result.recipe,result.direct,result.food),
    gross_requirements: [...result.requirements].map(([id,amount]) => ({ ingredient_id:id, quantity:amount.toDecimalPlaces(9).toNumber() }))
  };
}

export function addIngredientPrice(db, user, ingredientId, current, source) {
  db.prepare(`INSERT INTO ingredient_prices(ingredient_id,${priceKeys.join(',')},source,user_id)
    VALUES (${Array(priceKeys.length+3).fill('?').join(',')})`)
    .run(ingredientId,...priceKeys.map(key => current[key]),source,user.id);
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
    page.data = page.data.map(row => ({ ...row, yield_pct:100-row.waste_bps/100,
      net_unit_cents:ingredientCost(row,1,row.unit,'net').cost.toDecimalPlaces(6).toNumber() }));
    res.json(page);
  });
  router.get('/ingredients/:id/prices',read,(req,res) => {
    const ingredient = getIngredient(req.user.branch_id,pathId.parse(req.params.id));
    res.json(db.prepare('SELECT * FROM ingredient_prices WHERE ingredient_id=? ORDER BY id DESC LIMIT 100').all(ingredient.id));
  });
  function saveIngredient(req,res) {
    const editing = req.method === 'PATCH';
    const input = body(editing ? ingredientSchema.extend(versioned) : ingredientSchema,req);
    grossQuantity(input);
    if (input.waste_bps > 0 && input.waste_reason === 'none') throw new HttpError(422,'Indica el motivo de la merma.');
    const branch = req.user.branch_id;
    const ingredientId = transaction(db, () => {
      let savedId = editing ? pathId.parse(req.params.id) : null;
      const source = editing ? 'manual-update' : 'initial';
      const values = keysIngredient.map(key => input[key]);
      const previous = editing ? getIngredient(branch,savedId) : null;
      if (editing) {
        if (previous.unit !== input.unit) {
          const used = db.prepare(`SELECT 1 FROM recipe_items WHERE ingredient_id=?
            UNION ALL SELECT 1 FROM inventory_movements WHERE ingredient_id=? LIMIT 1`).get(savedId,savedId);
          if (used) throw new HttpError(409,'La unidad de consumo ya se usa en recetas o inventario.');
        }
        changed(db.prepare(`UPDATE ingredients SET ${keysIngredient.map(key => key+'=?').join(',')},version=version+1,
          updated_at=CURRENT_TIMESTAMP WHERE id=? AND branch_id=? AND version=?`).run(...values,savedId,branch,input.version));
        const reader = createCostReader(db,branch);
        for (const row of db.prepare('SELECT id FROM recipes WHERE branch_id=?').all(branch)) reader(row.id);
      } else {
        savedId = db.prepare(`INSERT INTO ingredients(branch_id,${keysIngredient.join(',')})
          VALUES (${Array(values.length+1).fill('?').join(',')})`).run(branch,...values).lastInsertRowid;
      }
      if (!previous || priceKeys.some(key => previous[key] !== input[key])) addIngredientPrice(db,req.user,savedId,input,source);
      audit(db,req.user,source,'ingredient',savedId,{ purchase_cents:input.purchase_cents, purchase_unit:input.purchase_unit });
      return savedId;
    });
    res.status(editing ? 200 : 201).json(getIngredient(branch,ingredientId));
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
      const values = keysRecipe.map(key => input[key]);
      let savedId;
      if (editing) {
        savedId = pathId.parse(req.params.id);
        changed(db.prepare(`UPDATE recipes SET ${keysRecipe.map(key => key+'=?').join(',')},version=version+1,
          updated_at=CURRENT_TIMESTAMP WHERE id=? AND branch_id=? AND version=?`).run(...values,savedId,branch,input.version));
        db.prepare('DELETE FROM recipe_items WHERE recipe_id=?').run(savedId);
      } else {
        savedId = db.prepare(`INSERT INTO recipes(branch_id,${keysRecipe.join(',')})
          VALUES (${Array(values.length+1).fill('?').join(',')})`).run(branch,...values).lastInsertRowid;
      }
      const insert = db.prepare('INSERT INTO recipe_items(recipe_id,ingredient_id,child_recipe_id,quantity,unit,basis,classification) VALUES (?,?,?,?,?,?,?)');
      for (const item of input.items) {
        if (item.ingredient_id) getIngredient(branch,item.ingredient_id);
        else found(db.prepare('SELECT id FROM recipes WHERE id=? AND branch_id=?').get(item.child_recipe_id,branch));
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
