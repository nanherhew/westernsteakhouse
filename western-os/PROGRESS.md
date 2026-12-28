# Avance de Western OS

Actualización del 14 de diciembre de 2026. Rama de trabajo `western-os/codespaces`, basada en el estado de `main` de `nanherhew/westernsteakhouse` en `8b34671` e integrada con `western-os/fundacion`.

| Fase | Estado |
| --- | --- |
| 0 · Auditoría y respaldo | Archivos adjuntos respaldados. Fuente y recursos originales recuperados del repositorio. El sitio original sigue en la raíz. |
| 1 · Infraestructura | Migraciones, SQLite, sesiones, Google Identity Services, cuentas autorizadas, roles, permisos y auditoría implementados. Pendiente configurar un cliente OAuth real y comprobar un acceso con la cuenta propietaria. |
| 2 · Interfaz | Panel de operaciones, tema claro y oscuro, navegación móvil, buscador y alertas de datos existentes. |
| 3 · Costos | Ingredientes y recetas con captura parcial y avisos, unidades, mermas, subrecetas, versiones, fichas imprimibles, simuladores de gramaje, descuentos, buffet y eventos. |
| 4 · Compras e inventario | Proveedores, compras, historial de precios, existencias, ajustes y registro de lote/caducidad en partidas. OCR local con vista previa editable, coincidencias y confirmación humana. Pendientes órdenes de compra, comparación avanzada y balances por lote con FEFO. |
| 5 · POS y cocina | Catálogo con variantes, mesas básicas, pedidos con mesero asignable, comandas con actualización periódica, impresión automática opcional en Mercado Pago Point, consumo transaccional, pagos parciales y mixtos por registro, ticket del navegador y corte básico. Pendientes transferir/dividir mesas, descuentos autorizados, devoluciones y movimientos de caja. |
| 6 · Finanzas | Flujo de caja, ingresos, egresos y resumen por periodo. Incluye cuentas por pagar de compras con vencimiento y abonos idempotentes. Pendientes cuentas por cobrar, deudas, presupuestos, proyecciones y punto de equilibrio. |
| 7 · Web pública | Menú digital con variantes, carrito, seguimiento, reservaciones pendientes y contacto. Pendientes publicación de fotos y promociones del catálogo y una revisión de avisos antes de operación real. |
| 8 · Clientes y lealtad | Directorio, consentimiento, búsqueda por teléfono, vinculación a pedidos, tarjeta revocable y QR de identificación separado, regla configurable, recompensas y canje. Pendientes niveles, vinculación de reservaciones y reglas avanzadas o reversión de puntos. |
| 9–10 · Expansión | Registro operativo de personal, reservaciones y tarifas editables por zona. Pendientes marketing, gestión avanzada de eventos y asignación a repartidores. |
| 11 · Automatización y reportes | Reglas de inventario y rentabilidad, historial operativo, ficha imprimible, CSV de finanzas y copias manuales. Pendientes motor de automatizaciones, tareas de respaldo programadas y exportaciones empresariales. |
| 12 · Cierre de producción | Manifest y caché limitada de recursos públicos. Pendientes validaciones en dispositivos físicos, verificación real de Google, configuración de hosting y revisión de producción con el negocio. |

## Decisiones

- Mantener la web pública en la raíz y colocar la app en `western-os/`. GitHub Actions integra pruebas sin publicar despliegues.
- Guardar dinero en centavos. Usar el último costo de adquisición sin impuestos separado del precio público. Capturar peso bruto equivalente y merma para calcular cantidades aprovechables.
- Registrar el consumo al pasar a preparación. Conservar el costo y la versión de receta capturados en esa transición. Rechazar una transición si el inventario es insuficiente. Una cancelación posterior a la preparación conserva el consumo.
- Usar SQLite para una sola instancia del servidor. El inventario combina movimientos en lugar de modificar saldos manualmente.

## Comprobaciones

`npm test` utiliza una base de datos independiente y un verificador inyectado de identidades de prueba. Prueba protección de rutas, permisos, revocación, cálculo de porciones, ciclos, versiones, compras, existencias, pedidos, seguimiento privado, pagos idempotentes, corte, reservaciones, lealtad, exportación CSV y abonos de compras a crédito. La lectura OCR se comprobó con una imagen de ticket sintético en Tesseract, sin registrar una compra. La firma de Google requiere validación con una cuenta real. `npm run test:browser` comprueba el panel y el sitio público con Chromium de escritorio en ocho tamaños emulados.

## Archivos principales

La aplicación agregó `western-os/{server,database,public,private,scripts,tests,docs}`, documentación en la raíz de la app, configuración Jekyll para excluir la app y el flujo de pruebas de GitHub Actions. Los archivos originales `index.html`, `style.css`, `script.js` y `assets/` del repositorio conservan los archivos de la revisión de partida.

## Próximo hito

Completar autorización OAuth, introducir un catálogo probado con el restaurante y desarrollar la siguiente fase operativa priorizada con datos de prueba.

## Arranque en Codespaces

La configuración de desarrollo utiliza Node.js 24 y reenvía el puerto 3000 por HTTP dentro del Codespace. GitHub usa HTTPS para la dirección externa. La instalación inicial usa ese origen al crear `.env`. El servidor verifica que tiene los archivos públicos y privados requeridos antes de comenzar a escuchar.

Pasaron ocho pruebas de API y configuración, la instalación limpia con variables de Codespaces simuladas y los recorridos funcionales en Chromium en ocho tamaños de pantalla. La conexión al Codespace personal y la autenticación OAuth con una cuenta real quedan pendientes.

El reenvío de Codespaces en desarrollo conserva los límites por dirección de la conexión. Se verificó que el aviso esperado del proxy desaparece y que el límite de inicio de sesión sigue devolviendo HTTP 429 tras 35 solicitudes. Pasaron nueve pruebas de API y configuración y los recorridos de Chromium.

La pantalla de acceso ahora comprueba el origen configurado antes de cargar Google y el servidor distingue un origen ausente, una dirección diferente y una solicitud que llegó sin JSON. Pasaron diez pruebas automatizadas y las comprobaciones de Chromium. Las validaciones de origen y credenciales se mantienen.

La prueba en el Codespace personal pasó al llamar al servidor por localhost y fue rechazada al pasar por el puerto reenviado con la misma dirección y formato. Se añadió una comprobación de procedencia para las solicitudes del navegador en Codespaces de desarrollo. Once pruebas automatizadas y Chromium comprobaron el bloqueo fuera del sitio, el caso de un proxy que modifica el origen y la conservación de los controles de producción. El inicio de sesión real se confirma desde el Codespace actualizado.

El arranque ahora informa cuando el puerto ya está ocupado y conserva el motivo de otros errores de escucha. Se reprodujo el fallo anterior con un puerto ocupado y se verificaron tanto el mensaje corregido como la respuesta de salud al usar un puerto libre. Pasaron doce pruebas automatizadas.

## Impresión de comandas en Point

Aceptar un pedido guarda su comanda en SQLite para la Point configurada. El envío usa una clave de idempotencia por impresión y se realiza en segundo plano. El detalle del pedido muestra el estado reportado por Mercado Pago. Los pedidos largos conservan las notas por platillo en varias partes numeradas.

Pasaron catorce pruebas automatizadas, incluida la recuperación tras perder una respuesta de Mercado Pago y la cancelación de una acción pendiente. Chromium verificó la aceptación desde la vista móvil y el estado de impresión con Mercado Pago simulado. Se comprobó el arranque y apagado con la impresión habilitada y una base de datos aislada. El usuario confirmó que **Aceptar pedido** imprimió una comanda en la Point del negocio.

Se verificó con datos ficticios el nuevo orden de la comanda. Imprime el encabezado **WESTERN STEAK HOUSE**, folio, tipo de pedido, hora y nombre de quien lo aceptó, platillos con sus notas y, al final, los datos de contacto capturados en el pedido. La cola lee esos datos del pedido al enviar la última parte, sin guardar otra copia.

## Costos, variantes, personal y zonas de entrega

Los ingredientes y las recetas se pueden guardar con el nombre y con campos pendientes. El panel identifica los datos faltantes y reserva los cálculos que los requieren. Cocina puede iniciar la preparación y muestra un aviso cuando una receta pendiente impide calcular el consumo de inventario.

Cada variante puede usar el precio y la receta del platillo o definir los suyos. Se puede elegir desde el menú público y el punto de venta. Las comandas conservan la variante y el precio capturados. El personal se registra en Configuración. Quienes pueden atender comandas aparecen al asignar mesero. La Point incluye el mesero asignado si es distinto de quien aceptó el pedido.

Se precargaron 76 zonas, 72 distancias aproximadas y ocho tarifas proporcionadas por el restaurante. La tarifa y la distancia pueden editarse. Las zonas sin tarifa figuran en Configuración hasta que se les asigne un precio. [Catálogo de zonas y fuentes](docs/DELIVERY-ZONES.md)

Pasaron 16 pruebas de Node.js y los recorridos de Chromium en ocho tamaños. Las pruebas abarcaron guardar costos incompletos desde el teléfono, seleccionar variantes, editar tarifas, asignar personal y revisar el texto enviado a una Point simulada. Una migración sobre registros de la versión anterior conservó el costo, la composición y la tarifa existente del caso de prueba. La actualización se probó con bases aisladas.

## Carga de la carta del restaurante

`npm run menu:import` carga 14 platillos o familias y 79 variantes en la sucursal principal. Es repetible y conserva los identificadores, recetas vinculadas y publicación de registros existentes. Los productos nuevos quedan disponibles en el punto de venta y se pueden publicar desde el catálogo.

Porterhouse, Rib Eye, Cowboy y New York son cuatro platillos individuales con su propio precio. Las cinco cervezas se pueden pedir por nombre.

## Captura por platillo y cambios de comandas

El punto de venta muestra primero el nombre del platillo. Alitas habilita piezas y después salsa. Boneless habilita gramos y después salsa. Tacos habilita el tipo de taco. El resto de los platillos del catálogo muestran sus variantes cuando corresponde. El menú digital y el panel ya no muestran fotos de platillos.

Los pedidos pendientes, aceptados, en preparación y listos se pueden editar desde el punto de venta. El motivo, la hora y el usuario quedan registrados. Cocina muestra el cambio y la comanda actual. Para pedidos aceptados, la Point recibe una comanda actualizada. Si ya comenzó la preparación, el sistema aplica al inventario la diferencia entre las partidas anteriores y las nuevas.

Pasaron 18 pruebas de Node.js y los recorridos de Chromium en ocho tamaños, incluyendo la edición móvil, el aviso de Cocina y la reimpresión con la Point simulada. Una migración sobre una base aislada con registros de la versión anterior conservó el catálogo, la comanda y el estado de impresión.

## Reimpresión manual y ubicación de entrega

**Imprimir ticket** envía otra copia a la Point del restaurante. La cola evita solicitudes duplicadas y el pedido conserva su estado. El ticket usa folio grande, secciones para las partidas y el contacto, y una marca de reimpresión.

Los pedidos a domicilio guardan calle y número, referencias y un enlace opcional de Google Maps. El ticket incluye colonia, código postal cuando figura en la zona y un QR que abre el pin compartido o busca la dirección capturada. Los datos de contacto y la ubicación se leen al enviar la última parte.

Pasaron 19 pruebas de Node.js y el recorrido de Chromium en ocho resoluciones. Se verificaron la reimpresión manual, el QR, la cola sin duplicados y la migración con un pedido anterior. La verificación de impresión usó una Point simulada.

## Precios de diciembre de 2026 y comandas por cliente

`npm run menu:import -- --precios` aplica los importes reportados el 15 de diciembre de 2026. Las alitas y boneless conservan sus opciones de salsa con el precio de cada presentación. La carga reconoce nombres previos de bebidas y conserva los importes guardados en pedidos anteriores.

**Separar platillos por cliente** permite asignar partidas a clientes numerados o registrarlas para compartir. El detalle del pedido, Cocina y la Point muestran los grupos con un solo folio. Los cambios de asignación quedan en el historial.

Pasaron 21 pruebas de Node.js y los recorridos de Chromium en ocho resoluciones. Se comprobó la captura móvil de tres clientes, la edición, la cola de impresión simulada y la repetición del comando de precios en una base aislada.

## Alitas y boneless por importe y con varias salsas

En el Punto de venta, **Forma de pedir** ofrece una presentación del menú o un importe en pesos. Cuando ya se acordó cuánto preparar, se pueden anotar piezas para Alitas o gramos para Boneless. La comanda conserva las salsas elegidas y muestra el importe cuando la partida se capturó por precio.

El inventario se registra manualmente para las partidas por importe y para las mezclas de salsas con recetas distintas. Una presentación con varias salsas que usan la misma receta consume una sola preparación por unidad.

Pasaron 22 pruebas de Node.js y la revisión en Chromium de ocho resoluciones. Se verificaron la captura de $500 de boneless, la selección y edición de varias salsas, el cálculo del saldo, el inventario y el texto que recibe la cola de la Point.

## Captura guiada de pedidos

**Nuevo pedido** abre tres tarjetas con foto para Restaurante, Domicilio y Recoger. Las mesas se eligen en un plano por área. En **Configuración → Mesas** se puede asignar una posición a cada mesa y las mesas sin posición se ubican automáticamente.

La carta del punto de venta presenta cada platillo como una tarjeta con nombre y foto. Al abrir una tarjeta aparece la configuración de cantidad y variantes. En la revisión se pueden editar o quitar partidas y agregar platillos para otro cliente con el mismo folio. Se recuperaron fotos de la carta y se añadieron imágenes ilustrativas para los tipos de pedido y cervezas.

El mapa de domicilio usa OpenStreetMap y permite arrastrar el pin, tocar el mapa o usar su centro. Las coordenadas se guardan como enlace de Google Maps y se verificó el QR exacto enviado a una Point simulada. La entrega también se puede registrar con los datos manuales.

Se verificaron 22 pruebas de Node.js, el recorrido de los tres canales, el cambio de posición de una mesa, la confirmación de varios clientes y la captura móvil con Chromium en ocho resoluciones.

## Cierre de pedidos al terminar el día

El servidor revisa los pedidos abiertos al arrancar y cada minuto. Después de medianoche en la zona configurada, cierra los pedidos pendientes de días anteriores antes de las 10:30 p. m. y registra solo el saldo faltante con el método previsto. Si el turno de caja del pedido ya terminó, muestra el saldo en **Regularizaciones de pedidos**, con la fecha original. El ajuste se registra en Western OS y no envía un cobro a la terminal.

Al abrir **Caja**, los pedidos desde las 10:30 p. m. y los casos dudosos solicitan revisión. Se puede confirmar su cierre, corregir el método de pago o dejarlos abiertos. Los pedidos aplazados siguen disponibles en **Revisar cierres** y se vuelven a preguntar al día siguiente si continúan abiertos. Las solicitudes en línea sin aceptar, los saldos con método desconocido y los importes cobrados que superan el total se muestran como casos dudosos.

Pasaron 24 pruebas de Node.js y el recorrido en Chromium de ocho resoluciones. Se verificaron el corte por hora local, los abonos sin duplicados, la regularización de días anteriores, la separación del corte físico y la confirmación desde el teléfono. Las pruebas usaron una base aislada.

## Carta 2027 y fotos en el Punto de venta

La sección **La Carta** de la página principal muestra las dos láminas del tríptico 2027 con opción de ampliarlas y abrirlas a tamaño completo. Se publicaron las láminas originales en WebP. Los importes del Punto de venta conservan su configuración en el catálogo.

Las tarjetas de platillos usan las imágenes compartidas por Western Steak House. Cada tipo de refresco y cerveza del catálogo tiene una foto de producto con fondo blanco que aparece al elegir su variante. Se mantuvieron las cuatro fotos de los cortes individuales. Los enlaces de las fotografías de catálogo están en `public/menu-photos/creditos.txt`.

Pasaron 24 pruebas de Node.js y el recorrido en Chromium de ocho resoluciones. Se comprobó la ampliación del tríptico, las 19 rutas de fotos de las bebidas y el cambio de imagen al elegir una variante y editarla desde el resumen del pedido.

## Fotografías en la portada pública

Las tarjetas de **¿Qué te trajo al oeste?** muestran un corte New York, una hamburguesa doble y alitas. La sección **No lo pienses demasiado** incluye una foto de pizza junto al enlace de WhatsApp. Las cuatro imágenes parten de fotografías de la carta anterior y se retocaron con IA para recuperar detalle y extender sus fondos. Se sirvieron en WebP desde `assets/`.

Se verificó que las cuatro fotos cargan y que los enlaces a la carta y WhatsApp siguen disponibles en seis anchos, de 320 a 1366 píxeles. Pasó el recorrido general de Chromium en ocho resoluciones.

## Tarifas de entrega y documentos de Point

La migración activa las 76 zonas del catálogo, conserva las tarifas configuradas y llena las pendientes según distancia. Las cuatro referencias aproximadas y los importes iniciales quedan en `docs/DELIVERY-ZONES.md`. Al crear un pedido a domicilio, el POS admite un ajuste positivo o negativo y muestra su efecto en el total. Solo ese pedido guarda la diferencia.

Al aceptar se envía la comanda a la Point. Al marcar Listo se envía el ticket con cantidad, precio unitario, importe por partida, subtotal, envío y total. El detalle del pedido permite imprimir ambos documentos por separado y muestra el estado de cada uno. El selector carga las fotos locales de forma directa y reconoce nombres como «Tacos de bistec».

Pasaron 25 pruebas de Node.js y el recorrido de Chromium en ocho resoluciones. La impresión se verificó con una Point simulada. Las 43 imágenes del selector coincidieron byte por byte con las servidas por AWS.

## Configuración plegable, mapa y acceso del personal

**Zonas de entrega** y **Auditoría reciente** se abren plegadas. Al editar una zona se conserva el filtro activo. **Quitar autorización** suspende la cuenta, termina todas sus sesiones y conserva su historial. La operación protege al último propietario vinculado.

El mapa del POS admite búsqueda local por colonia o calle. Una referencia aproximada se puede afinar moviendo el pin. El siguiente paso sugiere la dirección y la colonia de entrega si están disponibles y conserva la dirección capturada a mano. Los pedidos para recoger ofrecen el mismo mapa de forma opcional en el resumen.

Pasaron 27 pruebas de Node.js y Chromium en ocho resoluciones. Se verificó el bloqueo fuera de Cárdenas, el relleno de la dirección en ambos tipos de pedido y el cierre de sesiones al quitar autorización. Se probó una consulta real de OpenStreetMap en Avenida Paseo del Encanto.

## Baja de cuentas y personal

**Quitar autorización** elimina la cuenta del listado, borra su identidad de inicio de sesión y sus roles, y termina sus sesiones. Se mantiene una referencia anónima para los movimientos históricos. Autorizar el mismo correo crea una cuenta nueva. La operación protege al último propietario vinculado.

En **Personal**, se puede editar o quitar a una persona. La baja retira su ficha y la excluye de las asignaciones nuevas. Las comandas conservan el nombre registrado al asignarlas.

Se verificaron la migración sobre una base previa, 28 pruebas de Node.js y el recorrido de Chromium en ocho resoluciones, incluida la eliminación de las filas en ambas secciones.

## Ubicación privada en entregas

La Point imprime la dirección escrita, colonia, código postal y referencias de entrega. El pin de Google Maps se consulta en el detalle del pedido. Se retiró el QR de las comandas y tickets y se filtran los enlaces de Google Maps pegados en los campos de dirección y referencia al imprimir.

## Formato del ticket de venta

El ticket de la Point muestra folio, fecha y hora de Listo, quién atendió y la mesa si corresponde. Las columnas muestran cantidad, descripción e importe. Los nombres largos continúan en la línea siguiente y el total se destaca al pie. El ticket no incluye códigos QR ni de barras.

Pasaron 29 pruebas de Node.js y el recorrido de Chromium en ocho resoluciones. Se verificó el contenido que recibe una Point simulada para los tickets de mesa y domicilio. Queda por comprobar la impresión en papel en la terminal del restaurante.

## Carta por WhatsApp y correcciones operativas

Carta ligera por categorías, porciones, varias salsas, notas y revisión del mensaje. Los precios públicos siguen el tríptico. La migración 020 actualiza cinco diferencias en variantes del POS. Caja requiere confirmar entrega, pago, método y fecha real. Las modificaciones de comida devuelven pedidos listos a preparación. Ventas consulta pendientes y fallos de impresión. Se validan existencias reservadas, devoluciones de pagos y reintegros completos o parciales de insumos. Ventas y Cocina permiten consultar más de 150 pedidos.

Pasaron 37 pruebas de Node y Chromium en ocho tamaños. Se probaron WhatsApp, recarga del borrador, pin opcional y navegación publicada de GitHub Pages. Point se verificó con simulador. El despliegue en AWS requiere acceso al servidor. Ejecutar scripts/actualizar-carta.sh desde la instalación actualizada crea respaldo, migra y reinicia el servicio. La carta pública usa el catálogo aprobado del tríptico y requiere actualizar sus datos para reflejar cambios posteriores del POS.

## Logo proporcionado por el restaurante

Se conserva el PNG original de LOGO COLOR.zip en la marca de portada, pie, carta, acceso, panel, páginas de clientes e icono de instalación. La carta usa fondo oscuro tras el logo para conservar contraste. El contenido de impresión Point actual es texto y requiere otra integración para imprimir imágenes. Se elimina la validación sudo -v que pedía contraseña al actualizar.

## Edición del ticket desde Configuración

Gerencia y propietario pueden editar encabezado, mensaje final, datos de contacto y notas de partidas en Ticket de venta. Vista previa ilustrativa, restablecimiento de valores y guardado persistente por sucursal con auditoría. Se conserva la comanda operativa y se aplican los cambios al generar próximos tickets o reimpresiones. Los textos se escapan antes de enviar a Point. Pasaron las 37 pruebas existentes, una prueba adicional de configuración y autorización, el recorrido Chromium en ocho tamaños y una comprobación del editor móvil con guardado. La vista previa es ilustrativa y la impresión física sigue pendiente.

## Impresión de prueba del ticket

El editor incluye Imprimir prueba en Point. Usa el borrador del editor, genera un identificador de prueba y un pedido ficticio marcado PRUEBA. Guarda trabajos en una cola independiente de ventas, pagos e inventario. Comparte el transporte Point con las impresiones normales, con idempotencia, seguimiento y vencimiento de diez minutos. Acceso con settings.manage y límite de una prueba nueva cada diez segundos. Se verificó el transporte con Point simulada, reintento sin duplicación, ausencia de ventas y conservación de la configuración guardada. El botón móvil se verificó contra la cola local. La impresión en papel debe comprobarse en el restaurante.

## Logo en el ticket y prueba diferenciada de cocina

Los tickets de venta y de prueba se convierten a PNG de 384 píxeles con el logo original integrado, texto negro y fondo blanco. Logo y contenido viajan juntos en una sola acción por parte; las comandas conservan el transporte de texto existente. La conversión usa resvg y fuentes DejaVu incluidas como dependencias, sin depender de fuentes instaladas en AWS. El botón del editor dice «Imprimir TICKET de prueba en Point», tiene type=button y no guarda el formulario al imprimir. La vista previa muestra el logo; continúa siendo ilustrativa.

La API de Terminals documenta el subtipo image con contenido Base64: https://www.mercadopago.com.mx/developers/es/docs/mp-point/configure-printings . Se conserva la cola, estados, cancelación e idempotencia. No se añaden migraciones. El actualizador instala las dependencias fijadas mediante npm ci antes de cargar la aplicación.

Validación local: 40 pruebas Node aprobadas, recorrido Chromium en ocho tamaños y prueba del botón móvil con Point simulada. Se comprobó PNG válido con logo, alineación, contenido escapado, importes y entrega, reintento con igual imagen y clave, y ausencia de ventas, pagos y movimientos de inventario para la prueba. Se revisó visualmente una imagen de ejemplo. No se publicó ni desplegó; queda pendiente verificar tamaño y contraste del papel en la Point física.

## Expiración remota de impresiones

Una consulta real reportó status expired en Point antes de vencer el plazo local. El procesador ahora marca esa acción fallida inmediatamente y permite avanzar la cola, sin reenviar la acción vencida ni marcarla impresa. Pasaron 41 pruebas Node, incluida la reproducción con una segunda impresión en espera. La causa de expiración en la terminal y la impresión física del logo siguen pendientes de verificar.

## Retirada temporal del logo de impresión

Por fallo reportado en la terminal física, tickets de venta y pruebas vuelven a enviarse como texto custom, con precios y total, sin conversión a imagen ni logo. Se retira el logo de la vista previa y su indicación en el editor. Las comandas y el manejo de expired se conservan. No se reenvían automáticamente trabajos fallidos ni se modifica SQLite manualmente. Pasaron 41 pruebas Node. El renderizador de imagen queda sin uso en el transporte para una investigación posterior.

## Diagnóstico de fallos en Point

El servicio registra el folio o número de prueba y una causa acotada cuando marca un trabajo como fallido. Distingue estados remotos, vencimiento local y errores HTTP. Los registros excluyen credenciales, respuestas completas de la API y contenido del ticket. La confirmación física sigue pendiente.

## Horario semanal del restaurante

Se actualizó el horario de cocina y reparto en la portada y la carta. Las nuevas reservaciones se validan con la fecha local de Cárdenas y contemplan la última hora de los turnos de jueves, viernes y sábado en el día calendario siguiente. Se mantienen las reservaciones existentes.
