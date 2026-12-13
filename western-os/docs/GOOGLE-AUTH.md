# Inicio de sesión de Google

1. En [Google Cloud Console](https://console.cloud.google.com/) crea o selecciona un proyecto para Western OS.
2. En **Google Auth Platform**, abre **Branding** y configura el nombre de la aplicación, correo de soporte y contacto del desarrollador.
3. En **Audience**, elige el público adecuado para tu organización. Si utilizas público externo y la consola solicita usuarios de prueba, agrega las cuentas que usarás en las comprobaciones.
4. En **Clients**, selecciona **Create Client** y **Web application**. Añade `http://localhost:3000` a **Authorized JavaScript origins**. Para un Codespace o servidor agrega su origen HTTPS exacto, con esquema y puerto cuando corresponda y sin ruta. El botón usa un callback JavaScript, por lo que este flujo prescinde de un URI de redirección OAuth.
5. Copia el **Client ID** a `GOOGLE_CLIENT_ID` en tu archivo local `.env` o en el administrador de variables del servidor. Coloca tu cuenta real en `OWNER_EMAIL`. Conserva el secreto generado por `npm run setup`. Este flujo solicita acceso de identidad, sin acceso a Gmail, Drive o Calendar.
6. Ejecuta `npm run migrate`, reinicia Western OS y abre `/login`. Selecciona la cuenta de propietario. Luego comprueba que una cuenta no autorizada recibe el aviso de acceso restringido y que una cuenta de cocina carece de acceso a finanzas.
7. Para producción usa un origen HTTPS estable, configura los dominios autorizados que solicite la consola y repite las comprobaciones desde el dispositivo que operará el sistema.

Para el primer propietario, usa preferentemente Gmail o un correo corporativo de Google Workspace cuyo dominio coincida con la reclamación `hd`. Para un correo externo, verifica la identidad y el `sub` por un canal de administración de la organización antes de asignar `OWNER_GOOGLE_SUB`. Usa un identificador que hayas verificado de forma independiente. Después del primer acceso el sistema conserva el `sub` de cada cuenta.

Si aparece `origin_mismatch`, comprueba el puerto, protocolo y host del origen autorizado. Si el navegador bloquea la ventana de Google, revisa la configuración de ventanas emergentes. Una credencial de identidad emitida para otro Client ID se rechaza.

Consulta las guías oficiales [Obtener un Client ID](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid) y [Verificar un ID token](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token).
