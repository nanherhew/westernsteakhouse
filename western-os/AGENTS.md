# Western OS

Western Steakhouse es un restaurante de Cárdenas, Tabasco. Western OS reúne sus operaciones en una aplicación privada. La raíz del repositorio contiene la página publicada por GitHub Pages. Conserva sus archivos, recursos, accesibilidad y enlaces al cambiar la integración.

## Estructura y ejecución

El proyecto Node.js vive en `western-os/`. Ejecuta `npm ci`, `npm run setup`, `npm test` y `npm start` desde esa carpeta. Usa Node.js 24 LTS, Express, SQLite, módulos ES, HTML y CSS. Define las rutas públicas en el servidor y protege las vistas de `private/`. Usa el almacén central para información operativa y mantén los archivos fuente originales en su ubicación.

## Cambios

Revisa `PROGRESS.md` antes de ampliar el proyecto. Trabaja en una rama de Git, separa cambios coherentes y preserva los archivos que ya sirven GitHub Pages. Añade migraciones SQL nuevas. Conserva las migraciones aplicadas. Mantén las operaciones relacionadas en transacciones y valida concurrencia e idempotencia. Los importes se guardan en centavos y los cálculos unitarios usan aritmética decimal.

## Seguridad y privacidad

Verifica Google en el servidor. Requiere autorización, sesión persistente y permiso por recurso. Mantén las consultas parametrizadas, comprueba sucursal, protege mutaciones con origen y CSRF, escapa HTML, registra cambios sensibles y entrega el mínimo de datos a cada rol. Mantén secretos, datos privados, fotografías de expedientes y SQLite fuera de recursos web y de Git. Cambia las políticas de credenciales y retención en coordinación con la persona responsable del negocio.

Se excluyen bots, modelos de lenguaje, mensajería externa integrada, análisis por IA y cobros electrónicos automáticos. Se preservan los enlaces históricos del sitio. Las nuevas automatizaciones se basan en eventos y reglas deterministas. El OCR puede asistir en tickets de compra con confirmación humana.

## Interfaz y verificación

Mantén el panel en español, con controles táctiles, teclado, contraste, reducción de movimiento y navegación de teléfono. Verifica los perfiles de permisos y las ocho resoluciones del documento de alcance. Ejecuta `npm run test:browser` con Chromium instalado. Usa una base aislada en las pruebas. Anota en `PROGRESS.md` las comprobaciones reales y las limitaciones.
