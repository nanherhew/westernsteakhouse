ALTER TABLE delivery_zones ADD COLUMN distance_reference_m INTEGER CHECK (distance_reference_m >= 0);
ALTER TABLE orders ADD COLUMN delivery_fee_adjustment_cents INTEGER NOT NULL DEFAULT 0
  CHECK (fee_cents - delivery_fee_adjustment_cents >= 0);

-- Approximate estimates, kept separately from the route distances in the catalog.
UPDATE delivery_zones SET distance_reference_m=CASE name
  WHEN 'Río Seco' THEN 3300
  WHEN 'Valle Azul' THEN 5900
  WHEN 'Lázaro Cárdenas del Río (Agua Sol)' THEN 5900
  WHEN 'El Manantial' THEN 3700 END,version=version+1
WHERE branch_id=1 AND distance_m IS NULL AND name IN ('Río Seco','Valle Azul','Lázaro Cárdenas del Río (Agua Sol)','El Manantial');

WITH zone_distance AS (
  SELECT id,COALESCE(distance_m,distance_reference_m) AS meters FROM delivery_zones WHERE branch_id=1
)
UPDATE delivery_zones AS zone SET active=1,fee_configured=1,version=version+1,
  fee_cents=CASE WHEN zone.fee_configured=1 THEN zone.fee_cents ELSE CASE
    WHEN zone_distance.meters IS NULL THEN 5000
    WHEN zone_distance.meters <= 2500 THEN 3500
    WHEN zone_distance.meters <= 3500 THEN 4000
    WHEN zone_distance.meters <= 4500 THEN 5000
    WHEN zone_distance.meters <= 6000 THEN 5500
    ELSE 5500 + 1000 * ((zone_distance.meters - 6000 + 999) / 1000) END END
FROM zone_distance WHERE zone.id=zone_distance.id AND (zone.active<>1 OR zone.fee_configured=0);
