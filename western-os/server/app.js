import express from 'express';
import compression from 'compression';
import helmet from 'helmet';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative, resolve } from 'node:path';
import { ZodError } from 'zod';
import { accessRouter, authRouter, protectWrite, sameOrigin, sessionMiddleware } from './auth.js';
import { HttpError } from './core.js';
import { customersRouter } from './customers.js';
import { costRouter } from './costs.js';
import { supplyRouter } from './supply.js';
import { ocrRouter } from './ocr.js';
import { ordersRouter } from './orders.js';
import { deliveryMapRouter } from './delivery-map.js';
import { payablesRouter } from './payables.js';
import { publicRouter, serviceRouter } from './service.js';

export function createApp(db, config, { verifyGoogle, sourceArchive, panelCapture, fetchAddress } = {}) {
  const app=express();
  const appRoot=fileURLToPath(new URL('../', import.meta.url));
  const siteRoot=resolve(appRoot,'..');
  const publicRoot=join(appRoot,'public');
  const siteFiles = ['index.html','style.css','script.js','assets/logo-western.png'].map(path => join(siteRoot,path));
  const appFiles = [join(publicRoot,'login.html'),join(appRoot,'private','dashboard.html')];
  const missing = [...siteFiles,...appFiles].filter(path => !existsSync(path)).map(path => relative(siteRoot,path));
  if (missing.length) {
    throw new Error('Copia incompleta del repositorio. Faltan estos archivos: ' + missing.join(', '));
  }
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', config.trustProxy);
  app.use(compression());
  app.use(helmet({
    strictTransportSecurity:config.secure?undefined:false,
    crossOriginOpenerPolicy:{ policy:'same-origin-allow-popups' },
    contentSecurityPolicy:{ directives:{
      defaultSrc:["'self'"], scriptSrc:["'self'",'https://accounts.google.com/gsi/client'],
      styleSrc:["'self'",'https://fonts.googleapis.com','https://accounts.google.com/gsi/style'],
      // Chart.js calculates canvas dimensions through style properties.
      styleSrcAttr:["'unsafe-inline'"],
      fontSrc:["'self'",'https://fonts.gstatic.com'], imgSrc:["'self'",'data:','https://images.unsplash.com','https://lh3.googleusercontent.com','https://tile.openstreetmap.org'],
      frameSrc:['https://accounts.google.com/gsi/','https://www.google.com'],
      connectSrc:["'self'",'https://accounts.google.com/gsi/'], mediaSrc:["'self'"],
      objectSrc:["'none'"], frameAncestors:["'none'"], upgradeInsecureRequests:config.secure?[]:null
    } }
  }));
  const parseJSON=express.json({ limit:'64kb' });
  app.use((req,res,next)=>req.path==='/api/purchases/ocr'&&req.method==='POST'?next():parseJSON(req,res,next));
  app.use('/api',(_,res,next)=>{res.set('Cache-Control','no-store');next();},sameOrigin(config));
  app.use(sessionMiddleware(db,config));
  app.get('/healthz',(_req,res)=>{db.prepare('SELECT 1').get();res.json({status:'ok'});});
  app.get('/',(_req,res) => {
    const original=readFileSync(join(siteRoot,'index.html'),'utf8');
    const html=original
      .replace('<a href="#visitanos">Cómo llegar</a>','<a href="#visitanos">Cómo llegar</a><a class="staff-link" href="/login">Iniciar sesión</a>')
      .replace('</head>','  <link rel="stylesheet" href="/website-bridge.css">\n</head>')
      .replace('</main>',`<section class="western-online" aria-label="Servicios en línea"><a href="/menu">Carta y pedidos por WhatsApp</a><a href="/reservar">Solicitar una reservación</a><a href="/contacto">Enviar una consulta</a></section></main>`)
      .replace('Tu pedido se prepara','Los formularios de reservación y contacto guardan los datos para tramitar tu solicitud. Tu pedido se prepara')
      .replace('Este sitio no usa formularios ni herramientas propias de publicidad o analítica.','Este sitio no usa herramientas propias de publicidad o analítica.');
    res.type('html').send(html);
  });
  for (const filename of ['style.css','script.js']) app.get('/'+filename,(_req,res)=>res.sendFile(join(siteRoot,filename)));
  app.use('/assets/carta',express.static(join(siteRoot,'assets/carta'),{maxAge:0}));
  app.use('/assets',express.static(join(siteRoot,'assets'),{index:false,dotfiles:'deny',maxAge:'1d'}));
  app.get(['/menu','/pedido'],(_req,res)=>res.sendFile(join(siteRoot,'menu/index.html')));
  for (const page of ['/reservar','/contacto','/seguimiento','/recompensas']) {
    app.get(page,(_req,res)=>res.sendFile(join(publicRoot,'customer.html')));
  }
  app.get('/login',(req,res)=>{
    res.set('Cache-Control','no-store');
    return req.user?res.redirect('/admin'):res.sendFile(join(publicRoot,'login.html'));
  });
  app.get(['/admin','/kitchen'],(req,res)=>{
    res.set('Cache-Control','no-store');
    if (!req.user) return res.redirect('/login');
    if (req.path==='/kitchen' && !req.user.permissions.includes('kitchen.manage')) {
      return res.status(403).type('text').send('Tu cuenta no tiene acceso a cocina.');
    }
    res.sendFile(join(appRoot,'private','dashboard.html'));
  });
  app.use('/api/auth',authRouter(db,config,verifyGoogle));
  app.use('/api/public',publicRouter(db,config));
  app.use('/api', (req,res,next) => req.user?next():next(new HttpError(401,'Inicia sesión para continuar.')),protectWrite);
  app.use('/api/access',accessRouter(db));
  app.use('/api/costs',costRouter(db));
  app.use('/api',deliveryMapRouter(db,fetchAddress));
  app.use('/api',customersRouter(db,config),supplyRouter(db,config),ocrRouter(db,config),ordersRouter(db,config),payablesRouter(db,config),serviceRouter(db,config));
  // Exact vendor paths keep the source tree and node_modules outside the web root.
  app.get('/vendor/chart.js',(_req,res)=>res.sendFile(join(appRoot,'node_modules/chart.js/dist/chart.umd.min.js')));
  app.get('/vendor/icons.svg',(_req,res)=>res.sendFile(join(publicRoot,'admin/icons.svg')));
  if (sourceArchive) app.get('/descargar',(_req,res)=>res.download(sourceArchive,'western-os-fundacion.zip'));
  if (panelCapture) app.get('/captura-panel',(_req,res)=>res.sendFile(panelCapture));
  app.use(express.static(publicRoot,{index:false,dotfiles:'deny',maxAge:0}));
  app.use((req,res,next)=>next(new HttpError(404,'La página solicitada no existe.')));
  app.use((error,req,res,next)=>{
    if (res.headersSent) return next(error);
    if (error instanceof ZodError) {
      const issues=error.issues.map(issue=>({ field:issue.path.join('.'),message:issue.message }));
      return res.status(422).json({error:'Revisa los campos de la solicitud.',issues});
    }
    const duplicate=String(error.message).startsWith('UNIQUE constraint failed:');
    const invalidJSON=error.type==='entity.parse.failed';
    const tooLarge=error.type==='entity.too.large';
    const status=error instanceof HttpError?error.status:duplicate?409:invalidJSON?400:tooLarge?413:500;
    if (status===500) console.error('Error de solicitud',req.method,req.route?.path || 'ruta desconocida',error.code || error.name);
    const message=error instanceof HttpError?error.message:duplicate?'Ya existe un registro con esos datos.':invalidJSON?'La solicitud JSON es inválida.':tooLarge?'La solicitud supera el tamaño permitido.':'Ocurrió un error interno.';
    if (req.path.startsWith('/api/')) return res.status(status).json({error:message});
    return res.status(status).type('text').send(message);
  });
  return app;
}
