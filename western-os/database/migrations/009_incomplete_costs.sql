ALTER TABLE ingredients ADD COLUMN missing_fields TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(missing_fields));
ALTER TABLE recipes ADD COLUMN missing_fields TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(missing_fields));
ALTER TABLE ingredient_prices ADD COLUMN missing_fields TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(missing_fields));

ALTER TABLE recipe_items RENAME TO complete_recipe_items;
CREATE TABLE recipe_items (
  id INTEGER PRIMARY KEY, recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  ingredient_id INTEGER REFERENCES ingredients(id), child_recipe_id INTEGER REFERENCES recipes(id),
  quantity REAL CHECK(quantity > 0), unit TEXT, basis TEXT CHECK(basis IN ('net','gross')),
  classification TEXT CHECK(classification IN ('food','other')),
  CHECK (ingredient_id IS NULL OR child_recipe_id IS NULL)
);
INSERT INTO recipe_items(id,recipe_id,ingredient_id,child_recipe_id,quantity,unit,basis,classification)
SELECT id,recipe_id,ingredient_id,child_recipe_id,quantity,unit,basis,classification FROM complete_recipe_items;
DROP TABLE complete_recipe_items;
CREATE INDEX recipe_item_recipe ON recipe_items(recipe_id);
