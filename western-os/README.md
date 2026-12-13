# Western OS

Sistema de operaciones para Western Steakhouse en Cárdenas, Tabasco. Este directorio contiene la aplicación Node.js. La raíz del repositorio contiene el sitio original y su carpeta `assets/`. El servidor reutiliza esos archivos para integrar el menú y el acceso administrativo.

## Trabajar en GitHub

Puedes revisar y editar el código en GitHub. La acción **Western OS CI** ejecuta las pruebas de servidor al abrir un pull request o subir cambios al directorio de la aplicación. GitHub Pages publica la página original y excluye `western-os/` con Jekyll. Para ejecutar Western OS desde el navegador de GitHub, abre un Codespace en la rama con `.devcontainer/` y ejecuta `npm --prefix western-os start` desde la raíz. Abre el puerto **Western OS** cuando el servidor esté listo. [Configuración y comprobación del puerto](docs/DEPLOYMENT.md)

Para instalar en una computadora, descarga o clona el repositorio completo. Instala [Node.js 24 LTS](https://nodejs.org/es/download). Los comandos se ejecutan desde la raíz del repositorio en una terminal Bash o PowerShell. Comprueba que `node --version` muestra `v24` y que `npm --version` responde.

```bash
cd western-os
node --version
npm --version
npm ci
npm run setup
npm run migrate
npm test
npm start
```

Abre `http://localhost:3000/`. El enlace **Iniciar sesión** abre `/login`. La app mostrará un aviso si falta configurar Google. La instalación comienza con una base de datos sin ventas, mesas, usuarios de muestra ni productos de ejemplo. Para detener el servidor usa Ctrl+C. Con `npm run dev` se reinicia al guardar cambios del servidor.

## Configuración

`npm run setup` crea `.env` con un secreto nuevo y ejecuta las migraciones. Mantén el archivo fuera de Git. Edita `.env` localmente o configura variables en el administrador de secretos de tu alojamiento.

| Variable | Uso |
| --- | --- |
| `APP_URL` | Origen exacto de la app. En desarrollo local, `http://localhost:3000`. En Codespaces o en producción, la URL HTTPS del servicio sin ruta. |
| `HOST`, `PORT` | Interfaz y puerto del servidor. |
| `OWNER_EMAIL` | Cuenta autorizada para el primer propietario. |
| `OWNER_GOOGLE_SUB` | Identificador de Google ya verificado si se usa un correo externo a Gmail o Google Workspace. |
| `GOOGLE_CLIENT_ID` | Client ID de la aplicación web. |
| `SESSION_SECRET` | Secreto de al menos 32 caracteres. Su rotación invalida las sesiones y los enlaces de seguimiento activos. |
| `DATABASE_PATH` | Archivo SQLite fuera del sitio servido. Monta un volumen persistente en producción. |
| `BRANCH_TIME_ZONE` | Zona horaria de los informes y reservaciones. El valor inicial es `America/Mexico_City`. |
| `TRUST_PROXY_HOPS` | Saltos del proxy inverso bajo tu control. Por defecto, cero. |
| `OCR_ENABLED`, `OCR_LANGUAGE` | Activa el lector de tickets con `OCR_ENABLED=1`. Instala Tesseract 5 en el servidor y el paquete de idioma `spa`, o configura `eng` si ese es el idioma disponible. |
| `NODE_ENV` | Usa `production` con un origen HTTPS. |

[Configurar acceso de Google](docs/GOOGLE-AUTH.md) · [Código y API](docs/API.md) · [Despliegue](docs/DEPLOYMENT.md) · [Avance](PROGRESS.md)

## Pruebas y copias

`npm test` ejecuta pruebas HTTP y de base de datos aisladas. Con Chromium disponible, ejecuta `npm run test:browser`. El script utiliza `/usr/bin/chromium` de manera predeterminada, o usa la ruta absoluta que indiques en la variable `CHROMIUM_PATH`. Las capturas de la prueba se guardan en `test-results/`.

```bash
npm run backup
```

El comando genera y verifica un archivo SQLite en `database/backups/`. Cierra la app antes de restaurar. Sustituye el nombre por el del respaldo real.

```bash
npm run restore -- database/backups/western-FECHA.sqlite --server-stopped
npm start
```

La restauración valida el archivo y crea un respaldo de la base activa antes de reemplazarla. Invalida las sesiones anteriores. [Respaldo y recuperación](docs/BACKUPS.md)

## Solución de errores

| Síntoma | Comprobación |
| --- | --- |
| Error de versión o falta `node:sqlite` | Instala Node.js 24 LTS y vuelve a ejecutar `npm ci`. |
| Puerto ocupado | Configura un puerto libre y actualiza `APP_URL` con el mismo origen. |
| El sitio carga y el acceso de Google está pendiente | Completa `GOOGLE_CLIENT_ID`, `OWNER_EMAIL` y `SESSION_SECRET`, ejecuta `npm run migrate` y reinicia. |
| Google muestra un error de origen | Añade el origen exacto de `APP_URL` a los orígenes JavaScript autorizados. |
| El servidor rechaza un formulario al abrir un túnel | Ajusta `APP_URL` a la URL con la que accede el navegador y reinicia. |
| Faltan imágenes o el servidor devuelve un error al abrir la raíz | Comprueba que estás ejecutando el proyecto desde la carpeta `western-os/` del repositorio completo. |
| La vista de cocina rechaza comenzar | Revisa los ingredientes y cantidades en inventario. El sistema confirma el consumo en la misma transacción que el estado de preparación. |
