ALTER TABLE restaurant_tables ADD COLUMN plan_column INTEGER CHECK(plan_column BETWEEN 1 AND 6);
ALTER TABLE restaurant_tables ADD COLUMN plan_row INTEGER CHECK(plan_row BETWEEN 1 AND 40);
ALTER TABLE restaurant_tables ADD COLUMN version INTEGER NOT NULL DEFAULT 1;

CREATE UNIQUE INDEX table_plan_position ON restaurant_tables(branch_id,area COLLATE NOCASE,plan_column,plan_row)
  WHERE plan_column IS NOT NULL AND plan_row IS NOT NULL;
