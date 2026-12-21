# API de Western OS

Todas las rutas API responden JSON y utilizan la sucursal de la sesión. Para mutaciones manda JSON desde el origen configurado. Las rutas privadas requieren la cookie de sesión. Incluye el encabezado `X-CSRF-Token` que devuelve `GET /api/auth/me` en mutaciones privadas. Los precios se representan en centavos MXN, los porcentajes configurables en puntos base y las fechas civiles con `AAAA-MM-DD`.

| Método con ruta | Acceso y efecto |
| --- | --- |
| `GET /api/auth/challenge`, `POST /api/auth/google` | Solicitud y verificación de identidad Google. El POST espera `credential`. |
| `GET /api/auth/me`, `POST /api/auth/logout` | Perfil, permisos, token CSRF y revocación de la sesión vigente. |
| `GET/POST /api/access/users`; `PATCH /api/access/users/:id`; `DELETE /api/access/users/:id` | El propietario lista, autoriza, actualiza o elimina un acceso. Eliminarlo retira la cuenta del listado, elimina la identidad de inicio de sesión y sus roles, e invalida todas sus sesiones. |
| `POST /api/access/users/:id/revoke-sessions`; `GET/POST /api/access/roles` | Revocación y roles personalizados. |
| `GET /api/dashboard?from=&to=`; `GET /api/search?q=` | Panel y búsqueda con datos filtrados por permiso. |
| `GET/POST /api/costs/ingredients`; `PATCH /api/costs/ingredients/:id`; `GET /api/costs/ingredients/:id/prices` | Ingredientes, costos y precios anteriores. |
| `GET/POST /api/costs/recipes`; `GET/PATCH /api/costs/recipes/:id`; `GET /api/costs/recipes/:id/versions` | Recetas, subrecetas e historial. |
| `POST /api/costs/calculator`, `/promotions`, `/buffet`, `/event-estimate` | Cálculos sin escritura en la base. Cada ruta lleva prefijo `/api/costs`. |
| `POST /api/purchases/ocr` | Lectura asistida de una imagen PNG o JPEG enviada en Base64. Devuelve texto, confianza y candidatos; la compra se registra por su ruta habitual. |
| `GET/POST /api/suppliers`; `GET/POST /api/purchases` | Compras y proveedores. El precio de partida es su total antes de impuestos. |
| `GET /api/inventory`; `GET /api/inventory/:id/movements`; `POST /api/inventory/:id/adjust` | Existencias, historial y conteo con valor esperado. |
| `GET/POST /api/products`; `PATCH /api/products/:id` | Catálogo, precio, publicación y variantes con precio o receta propios. |
| `GET/POST /api/tables`; `PATCH /api/tables/:id` | Mesas y plano. Las posiciones usan `plan_column` y `plan_row` en el área de la mesa. Los dos valores pueden quedar vacíos para colocarla automáticamente. Las ediciones requieren la versión actual. |
| `GET/POST /api/delivery-zones`; `PATCH /api/delivery-zones/:id` | Código postal, distancia en metros, tarifa y disponibilidad por zona. La consulta puede incluir `distance_reference_m` para una aproximación sin punto confirmado. |
| `GET /api/delivery-map/search?q=`; `GET /api/delivery-map/reverse?lat=&lng=` | Usuarios con permiso de pedidos pueden buscar direcciones en el área de Cárdenas o consultar el pin para sugerir calle, número y zona. |
| `GET/POST /api/staff`; `PATCH/DELETE /api/staff/:id`; `PATCH /api/orders/:id/attendant` | Alta, edición y baja del personal y asignación de mesero. La baja retira a la persona del directorio y de las asignaciones nuevas. Los pedidos guardan el nombre registrado al asignarla. |
| `GET/POST /api/orders`; `GET/PATCH /api/orders/:id`; `PATCH /api/orders/:id/state` | Las altas exigen un UUID en `request_id`. La edición admite pedidos pendientes, aceptados, en preparación y listos. Requiere versión, motivo y partidas. Las partidas existentes se identifican por `line_id`. Cada partida puede llevar un `diner_number` entre 1 y 50, o `null` para compartir. Para entregas se admiten `delivery_reference` y `delivery_map_url`. |
| `POST /api/orders/:id/print` | Envía a la Point `kind: comanda` desde Aceptado o `kind: ticket` desde Listo. Requiere un UUID en `request_id`. La respuesta incluye `point_print` y `ticket_print`. Si ese documento tiene una copia en espera, devuelve 409. |
| `GET /api/kitchen`; `PATCH /api/kitchen/:id/state` | Comandas sin saldos ni pagos, transiciones de preparación e historial de cambios con motivo, fecha y autor. |
| `POST /api/orders/:id/payments`; `GET/POST /api/cash-sessions`; `POST /api/cash-sessions/:id/close` | Pagos idempotentes, apertura y cierre de caja. |
| `GET /api/cash-sessions/order-review`; `PATCH /api/cash-sessions/order-review/:id` | Caja lista pedidos de días anteriores que requieren revisión. Envía `decision` con `close` o `leave-open`, `version`, `expected_due_cents` y `method` cuando se elija el método de pago. |
| `GET/POST /api/customers`; `GET/PATCH /api/customers/:id`; `POST /api/customers/:id/anonymize` | Directorio, consentimiento e historial de cliente. |
| `GET /api/customers/lookup`; `POST /api/orders/:id/customer` | Búsqueda por teléfono y vinculación explícita con el pedido. |
| `GET /api/loyalty`; `POST /api/loyalty/rule`, `/api/loyalty/rewards`, `/api/loyalty/identify` | Reglas, recompensas e identificación del QR. |
| `POST /api/customers/:id/loyalty-card`, `/loyalty-revoke`, `/loyalty-redeem`; `POST /api/public/rewards` | Emisión, revocación, canje con UUID y consulta privada del cliente. |
| `GET /api/payables`; `GET /api/payables/:id`; `POST /api/payables/:id/payments` | Compras pendientes, vencimientos y abonos idempotentes con UUID. |
| `GET /api/reports/finance.csv` | Exportación de movimientos del periodo con permiso de finanzas. |
| `GET/POST /api/finance` | Movimientos, ingresos y egresos del periodo. |
| `GET /api/reservations`; `GET /api/reservation-tables`; `PATCH /api/reservations/:id` | Solicitudes y confirmación con capacidad de mesa. |
| `GET /api/contact-requests`; `PATCH /api/contact-requests/:id`; `GET /api/audit` | Consultas y auditoría interna. |
| `GET /api/public/menu`; `POST /api/public/orders`; `POST /api/public/order-status` | Carta digital, alta de pedido y seguimiento con enlace privado. |
| `POST /api/public/reservations`; `POST /api/public/contact` | Captura pública validada y limitada por IP. |

Las listas de ingredientes y recetas admiten `q`, `page` y `limit`. Las actualizaciones de ingredientes, recetas, productos, pedidos y reservaciones exigen `version`. Los estados habituales de error son 401 para sesión ausente, 403 para acceso restringido, 404 para un registro ausente, 409 para versión o estado incompatible, 422 para entradas inválidas y 429 para límite de solicitudes. Los esquemas de Zod especifican los campos exactos en `server/`.

Para crear un pedido a domicilio en el POS, envía `delivery_fee_adjustment_cents` con la diferencia a sumar o restar a la tarifa de la colonia. Si envías `expected_delivery_fee_cents`, el servidor comprueba que coincide con la tarifa vigente. El importe final se guarda en `fee_cents` junto con el ajuste. La carta pública usa la tarifa de la colonia.

Las partidas de Alitas o Boneless aceptan `wing_options.sauce_variant_ids`. Para una presentación fija, el importe unitario corresponde al mayor precio de las salsas seleccionadas para esa presentación. En el punto de venta, `wing_options.amount_cents` fija el importe de la partida con cantidad 1. `wing_options.serving_quantity` permite indicar la cantidad acordada en piezas o gramos, respectivamente. Los pedidos por importe requieren registro manual de su consumo de inventario.
