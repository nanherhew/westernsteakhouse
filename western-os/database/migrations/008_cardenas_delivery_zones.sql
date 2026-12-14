CREATE TEMP TABLE cardenas_delivery_seed (
  name TEXT NOT NULL, alias TEXT NOT NULL, postal_code TEXT NOT NULL, distance_m INTEGER, fee_cents INTEGER
);
INSERT INTO cardenas_delivery_seed(name,alias,postal_code,distance_m,fee_cents) VALUES
  ('Cárdenas Centro','Centro','86500',2300,3500),
  ('El Gringo','','86500',2500,NULL),
  ('Alameda','','86520',5000,NULL),
  ('Melchor Ocampo 2a Secc','','86520',4400,NULL),
  ('Los Cañales','','86523',5700,NULL),
  ('Río Seco','','86524',NULL,NULL),
  ('El Suspiro','','86527',3400,NULL),
  ('Santa Rita INFONAVIT','','86528',3200,NULL),
  ('Nuevo Progreso','','86529',4100,NULL),
  ('Carlos Pellicer Cámara (SAHOP)','','86530',2700,NULL),
  ('Bajío Loma Bonita INFONAVIT','','86530',2600,NULL),
  ('Sahop','','86530',2400,NULL),
  ('INFONAVIT Loma Bonita','','86530',2700,NULL),
  ('El Toloque','','86533',2900,NULL),
  ('Tabscoob','','86534',6800,NULL),
  ('Vereda','','86534',5600,NULL),
  ('Guadalupe','','86535',4400,NULL),
  ('San Antonio','','86540',5700,NULL),
  ('Puerto Rico','','86540',4500,NULL),
  ('Los Morales','','86540',6200,NULL),
  ('Calzada','','86540',5800,NULL),
  ('Valle Azul','','86545',NULL,NULL),
  ('Melchor Ocampo','','86545',4800,NULL),
  ('Roger Falconi Vera','','86545',6400,NULL),
  ('Nueva Esperanza','','86545',5900,NULL),
  ('Lázaro Cárdenas del Río (Agua Sol)','','86545',NULL,NULL),
  ('Empleados del CSAT','','86550',2000,NULL),
  ('Campamento SARH','','86550',1100,NULL),
  ('Ceiba','','86550',1300,NULL),
  ('7 de Octubre','','86550',1400,NULL),
  ('Deportiva INFONAVIT','','86553',2700,NULL),
  ('Jacinto López','','86553',3700,NULL),
  ('Santa María Periférico','','86553',2400,NULL),
  ('Pueblo Nuevo','','86560',2000,NULL),
  ('El Palmar','','86564',2000,NULL),
  ('Los Reyes Loma Alta','Los Reyes','86570',1800,3500),
  ('Santa Catalina','','86573',3200,NULL),
  ('Emiliano Zapata','','86573',2700,NULL),
  ('Santa Cruz','','86574',2300,NULL),
  ('Villa Esmeralda','','86574',2800,NULL),
  ('San Pedro de los Cedros','','86574',2700,NULL),
  ('El Encanto','','86576',200,0),
  ('S.A.R.H.','','86596',2900,NULL),
  ('Prados de Cárdenas','','86596',2500,NULL),
  ('Zolia E. Peña Falcón','','86597',4100,NULL),
  ('Paso y Playa Invitab','','86597',4100,NULL),
  ('Petrolera','','86597',3200,NULL),
  ('El Manantial','','86598',NULL,NULL),
  ('José Eduardo de Cárdenas','','86598',3300,NULL),
  ('Obrera','','86598',4000,5000),
  ('El Bajío 1ra. Sección','Bajío','86598',3700,5500),
  ('Sección 40','','86599',3900,NULL),
  ('Fovissste','','86599',3900,NULL),
  ('El Embudo Fovissste','','86599',4000,NULL),
  ('Jardines de Tabasco','','86599',3600,NULL),
  ('Calzada 1ra. Sección Norte A','','86543',7900,NULL),
  ('Carlos Alberto Wilson Gómez','','86544',12200,NULL),
  ('La Alianza','','86546',14900,NULL),
  ('Habanero 2da. Sección (El Castaño)','','86546',13300,NULL),
  ('Cárdenas 2da. Sección','','86546',15200,NULL),
  ('5 de Mayo','','86547',13800,NULL),
  ('La Esperanza','','86547',14200,NULL),
  ('Calzada 2da. Sección','','86547',11600,NULL),
  ('Sección 10 de Azucareros','','86555',6600,NULL),
  ('Nueva Zelandia (El Ingenio)','','86555',7100,NULL),
  ('La Península','','86556',6500,NULL),
  ('Benito Juárez (La Playita)','Benito Juárez','86556',9000,5000),
  ('Paso y Playa','','86556',4900,NULL),
  ('Arroyo Hondo Abejonal','Arroyo Hondo','86577',3300,4000),
  ('Habanero 1ra. Sección (Venustiano Carranza)','','86580',8700,NULL),
  ('Habanero 1ra. Sección','','86583',12600,NULL),
  ('General Francisco Villa','','86584',15900,NULL),
  ('El Bajío 2da. Sección','','86590',5000,NULL),
  ('Ejido Cárdenas','','86544',10300,NULL),
  ('Pomoca Bicentenario','','',2100,NULL),
  ('Degollado','Santos Degollado','',6400,5000);

UPDATE delivery_zones AS zone
SET distance_m=COALESCE(zone.distance_m,(
  SELECT seed.distance_m FROM cardenas_delivery_seed seed
  WHERE zone.name COLLATE NOCASE IN (seed.name, NULLIF(seed.alias,''))
)),
postal_code=CASE WHEN zone.postal_code<>'' THEN zone.postal_code ELSE COALESCE((
  SELECT seed.postal_code FROM cardenas_delivery_seed seed
  WHERE zone.name COLLATE NOCASE IN (seed.name, NULLIF(seed.alias,''))
),'') END
WHERE zone.branch_id=1;

INSERT INTO delivery_zones(branch_id,name,fee_cents,distance_m,postal_code,fee_configured)
SELECT 1,seed.name,COALESCE(seed.fee_cents,0),seed.distance_m,seed.postal_code,seed.fee_cents IS NOT NULL
FROM cardenas_delivery_seed seed
WHERE EXISTS (SELECT 1 FROM branches WHERE id=1) AND NOT EXISTS (
  SELECT 1 FROM delivery_zones zone
  WHERE zone.branch_id=1 AND zone.name COLLATE NOCASE IN (seed.name, NULLIF(seed.alias,''))
);
DROP TABLE cardenas_delivery_seed;
