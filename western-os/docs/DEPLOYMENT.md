# Despliegue

GitHub conserva el código y ejecuta pruebas. GitHub Pages sirve HTML, CSS y JavaScript estáticos. Western OS requiere un servidor Node.js, almacenamiento persistente y HTTPS.

- **Desarrollo.** Ejecuta `npm start` desde `western-os/`. El origen por defecto es `http://localhost:3000`.
- **Codespaces.** Abre un Codespace en la rama con `.devcontainer/devcontainer.json`. La configuración instala Node.js 24 y prepara la app y SQLite. Para iniciar, ejecuta `npm --prefix western-os start` desde la raíz. Usa el enlace HTTPS del puerto **Western OS** en la pestaña **Puertos**. Dentro del Codespace el servidor usa HTTP en 3000. GitHub entrega el enlace externo mediante HTTPS. Conserva la visibilidad privada para la prueba. Si `.env` se crea en Codespaces, toma el origen HTTPS automáticamente. Si ya existía, comprueba que el `APP_URL` guardado corresponde al enlace actual. Registra ese mismo origen en Google. El Codespace se puede pausar y está sujeto a las cuotas y costos de tu cuenta.
- **Red del restaurante.** Ejecuta una sola instancia central con un dominio HTTPS accesible desde las tablets. Los dispositivos acceden por navegador, sujetos al alcance del certificado y al origen autorizado en Google. Conserva el archivo SQLite y el volumen en el servidor.
- **Nube.** Ejecuta una instancia Node.js 24 con un volumen persistente para SQLite, un dominio HTTPS, variables en el administrador de secretos y copias independientes y verificadas. Ajusta `TRUST_PROXY_HOPS` al proxy real. Usa PostgreSQL y revisa el aislamiento antes de habilitar múltiples instancias o sucursales. El dominio, almacenamiento, respaldos y disponibilidad continua pueden tener costo.

Antes de activar la operación comercial, valida Google con las cuentas reales, comprueba permisos y restauración, define la publicación del catálogo y verifica flujo de caja, privacidad y compatibilidad en los dispositivos de la sucursal.

En iPhone o iPad puedes abrir el panel en Safari y usar **Compartir → Añadir a pantalla de inicio**. En Android o escritorio, utiliza **Instalar aplicación** cuando el navegador lo ofrezca. Una sesión vigente permite operar mientras el servidor y la conexión al servidor estén disponibles. Una caída que impida llegar al servidor muestra un estado sin conexión. Los datos administrativos y las respuestas de API quedan fuera de la caché del service worker.


### Comprobar el puerto

Con el servidor corriendo, ejecuta `curl -i http://127.0.0.1:3000/healthz` en otra terminal del Codespace. Debe responder HTTP 200 con `{"status":"ok"}`. Comprueba también `curl -I http://127.0.0.1:3000/`. Si ambos están disponibles dentro del Codespace, abre la dirección de **Puertos → Western OS** con la misma sesión de GitHub que creó el Codespace. Para el puerto 3000 el protocolo de reenvío interno es **HTTP**.

Con el reenvío privado de desarrollo y `TRUST_PROXY_HOPS=0`, los límites de acceso se aplican a la dirección de la conexión que recibe Express. Pueden compartirse entre peticiones del mismo proxy. En un servidor de producción, revisa la configuración del proxy y del límite antes de recibir tráfico del restaurante.
