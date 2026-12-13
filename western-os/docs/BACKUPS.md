# Respaldos

`npm run backup` hace una copia consistente de SQLite mediante su API de respaldo. Verifica la integridad y las llaves foráneas. Guarda el archivo en `database/backups/` con permisos limitados. Copia el resultado a un almacenamiento privado independiente del servidor según la política del restaurante. Mantén `.env` y sus secretos en un almacén separado.

Antes de restaurar, detén el servidor. Ejecuta `npm run restore -- ruta/al/respaldo.sqlite --server-stopped` desde el directorio de la aplicación. La restauración comprueba integridad, aplica migraciones, invalida sesiones y respalda la base activa antes de instalar el archivo restaurado. Reinicia y verifica las cuentas, los conteos y los últimos folios presentes en la copia.

La herramienta es manual. Configura un programador del alojamiento cuando se establezca la política de retención. Los respaldos contienen datos privados del negocio y sus clientes.
