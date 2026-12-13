# Despliegue

GitHub conserva el código y ejecuta pruebas. GitHub Pages sirve HTML, CSS y JavaScript estáticos. Western OS requiere un servidor Node.js, almacenamiento persistente y HTTPS.

- **Desarrollo.** Ejecuta `npm start` desde `western-os/`. El origen por defecto es `http://localhost:3000`.
- **Codespaces.** Abre el repositorio en un Codespace de tu cuenta. Instala las dependencias allí y ejecuta el servidor. Mantén el puerto reenviado privado. Usa la URL HTTPS del puerto como `APP_URL` y como origen JavaScript de Google. El entorno de desarrollo se puede pausar y está sujeto a las cuotas y costos de tu cuenta.
- **Red del restaurante.** Ejecuta una sola instancia central con un dominio HTTPS accesible desde las tablets. Los dispositivos acceden por navegador, sujetos al alcance del certificado y al origen autorizado en Google. Conserva el archivo SQLite y el volumen en el servidor.
- **Nube.** Ejecuta una instancia Node.js 24 con un volumen persistente para SQLite, un dominio HTTPS, variables en el administrador de secretos y copias independientes y verificadas. Ajusta `TRUST_PROXY_HOPS` al proxy real. Usa PostgreSQL y revisa el aislamiento antes de habilitar múltiples instancias o sucursales. El dominio, almacenamiento, respaldos y disponibilidad continua pueden tener costo.

Antes de activar la operación comercial, valida Google con las cuentas reales, comprueba permisos y restauración, define la publicación del catálogo y verifica flujo de caja, privacidad y compatibilidad en los dispositivos de la sucursal.

En iPhone o iPad puedes abrir el panel en Safari y usar **Compartir → Añadir a pantalla de inicio**. En Android o escritorio, utiliza **Instalar aplicación** cuando el navegador lo ofrezca. Una sesión vigente permite operar mientras el servidor y la conexión al servidor estén disponibles. Una caída que impida llegar al servidor muestra un estado sin conexión. Los datos administrativos y las respuestas de API quedan fuera de la caché del service worker.
