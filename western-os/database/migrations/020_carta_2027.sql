-- Only the visible prices for these named variants. Never reprice existing tickets.
CREATE TEMP TABLE carta_precios(id INTEGER PRIMARY KEY, product_id INTEGER, nuevo INTEGER);
INSERT INTO carta_precios
SELECT v.id,p.id,CASE
 WHEN lower(p.name)='boneless' THEN 25000
 WHEN lower(trim(v.name))='doble western' THEN 18000
 WHEN lower(trim(v.name)) IN ('boneless','con boneless') THEN 16500
 ELSE 15000 END
FROM products p JOIN product_variants v ON v.product_id=p.id
WHERE p.branch_id=1 AND v.active=1 AND (
 (lower(p.name) IN ('hamburguesa','hamburguesas') AND lower(trim(v.name)) IN ('doble western','con boneless','boneless','hawaiana','chorizo'))
 OR (lower(p.name)='boneless' AND lower(trim(v.name)) IN ('500 g','500 g · bbq','500 g · bbq hot','500 g · buffalo','500 g · mango habanero')));
DELETE FROM carta_precios WHERE id IN (SELECT v.id FROM product_variants v JOIN carta_precios c ON v.id=c.id WHERE v.price_cents=c.nuevo);
UPDATE product_variants SET price_cents=(SELECT nuevo FROM carta_precios c WHERE c.id=product_variants.id) WHERE id IN (SELECT id FROM carta_precios);
UPDATE products SET version=version+1 WHERE id IN (SELECT product_id FROM carta_precios);
DROP TABLE carta_precios;
