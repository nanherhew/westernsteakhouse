const status = document.querySelector('#login-message');
const button = document.querySelector('#google-button');
const scriptUrl = 'https://accounts.google.com/gsi/client';
function loadGoogle() {
  return new Promise((resolve,reject) => {
    const script=document.createElement('script');
    script.src=scriptUrl;
    script.async=true;
    script.onload=resolve;
    script.onerror=reject;
    document.head.append(script);
  });
}
async function configure() {
  status.textContent='Comprobando el acceso de Google…';
  button.replaceChildren();
  const result=await fetch('/api/auth/challenge');
  if (!result.ok) throw new Error('El acceso está temporalmente ocupado. Inténtalo en unos minutos.');
  const info=await result.json();
  if (!info.configured) {
    status.textContent='El acceso con Google está pendiente de configuración.';
    return;
  }
  if (info.origin && info.origin !== location.origin) {
    throw new Error('Esta página se abrió en ' + location.origin + ', pero APP_URL está configurado como ' + info.origin + '. Abre la dirección configurada para continuar.');
  }
  if (!globalThis.google?.accounts?.id) await loadGoogle();
  status.textContent='';
  google.accounts.id.initialize({ client_id:info.clientId,nonce:info.nonce,callback:async response => {
    status.textContent='Verificando tu cuenta…';
    try {
      const result=await fetch('/api/auth/google',{
        method:'POST',
        headers:{'Content-Type':'application/json','X-Western-Origin':location.origin},
        body:JSON.stringify({credential:response.credential})
      });
      const data=await result.json();
      if (!result.ok) throw new Error(data.error);
      location.replace(data.redirect);
    } catch(error) {
      await configure().catch(()=>{});
      status.textContent=error.message || 'No fue posible iniciar sesión.';
    }
  } });
  const width=Math.min(button.parentElement.clientWidth,350);
  google.accounts.id.renderButton(button,{ type:'standard',size:'large',theme:'outline',text:'signin_with',locale:'es',width });
}
configure().catch(error=>{status.textContent=error.message || 'No se pudo conectar con Google. Actualiza para intentar de nuevo.';});
