import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright-core';
import { closePastOrders } from '../server/daily-order-close.js';
import { processPointPrint } from '../server/point-printing.js';
import { importWesternMenu } from '../server/western-menu.js';
import { harness } from './harness.js';

const app=await harness({
  MERCADO_PAGO_POINT_ACCESS_TOKEN:'simulated-access-token',
  MERCADO_PAGO_POINT_TERMINAL_SUFFIX:'1421'
},{fetchAddress:async url=>{
  if(url.pathname!=='/reverse') return Response.json([]);
  const lat=url.searchParams.get('lat');
  const lon=url.searchParams.get('lon');
  const guadalupe=Number(lat)>17.9945;
  const street=guadalupe?'Calle de Guadalupe':'Calle del Parque';
  return Response.json({lat,lon,display_name:street+', Cárdenas',address:{
    country_code:'mx',state:'Tabasco',road:street,house_number:'21',neighbourhood:guadalupe?'Col. Guadalupe':'Col. Pueblo Nuevo'
  }});
}});
const output=process.env.WESTERN_SCREENSHOTS || 'test-results';
let browser;
try{
  browser=await chromium.launch({ executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',headless:true,args:['--no-sandbox'] });
  mkdirSync(output,{recursive:true});
  const publicContext=await browser.newContext({reducedMotion:'reduce'});
  const page=await publicContext.newPage();
  const failures=[];
  page.on('pageerror',error=>failures.push(error.message));
  await page.route('**/*',r=>r.request().url().startsWith(app.origin+'/')?r.continue():r.abort());
  await page.route('https://accounts.google.com/gsi/client',route=>route.fulfill({
    contentType:'application/javascript',
    body:`window.google={accounts:{id:{
      initialize(options){this.callback=options.callback;},
      renderButton(target,options){
        target.dataset.requestedWidth=String(options.width);
        const button=document.createElement('button');
        button.textContent='Acceder con Google';
        button.onclick=()=>this.callback({credential:'browser-test-credential'});
        target.append(button);
      }
    }}};`
  }));
  const loaded=await page.goto(app.origin+'/');
  assert.equal(loaded.status(),200);
  await page.locator('h1').waitFor();
  assert.equal(await page.locator('.brand img').evaluate(img=>img.complete&&img.naturalWidth>0),true);
  await page.setViewportSize({width:390,height:844});
  await page.locator('.hero-ctas a').first().click();
  await page.locator('[data-id=boneless]').waitFor();
  assert.equal(await page.locator('img[src*="carta-western"]').count(),0);
  await page.goto(app.origin+'/admin');
  assert.equal(new URL(page.url()).pathname,'/login');
  assert.match(await page.locator('h1').textContent(),/Iniciar sesión/);
  const preferredOrigin=app.config.origin;
  app.config.origin='https://western-test-3000.app.github.dev';
  try {
    await page.reload();
    await page.getByRole('status').filter({hasText:'APP_URL está configurado'}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Acceder con Google'}).count(),0);
  } finally {
    app.config.origin=preferredOrigin;
  }
  for(const width of [320,1280]){
    await page.setViewportSize({width,height:800});
    await page.reload();
    await page.getByRole('button',{name:'Acceder con Google'}).waitFor();
    const requestedWidth=Number(await page.locator('#google-button').getAttribute('data-requested-width'));
    assert.ok(requestedWidth>=200&&requestedWidth<=350,'Ancho incorrecto del botón de Google: '+requestedWidth);
  }
  await page.screenshot({path:output+'/login.png'});
  const googleReplyPromise=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/auth/google');
  await page.getByRole('button',{name:'Acceder con Google'}).click();
  const googleReply=await googleReplyPromise;
  assert.equal(googleReply.status(),401);
  const googleHeaders=await googleReply.request().allHeaders();
  assert.equal(googleHeaders['x-western-origin'],app.origin);
  await page.getByRole('status').filter({hasText:'Google no pudo validar este acceso'}).waitFor();
  const owner=await app.login();
  const context=await browser.newContext({reducedMotion:'reduce'});
  await context.addCookies([{ name:'western_session',value:owner.cookie.split('=')[1],url:app.origin }]);
  const admin=await context.newPage();
  admin.on('pageerror',error=>failures.push(error.message));
  await admin.goto(app.origin+'/login');
  assert.equal(new URL(admin.url()).pathname,'/admin');
  const viewportSizes=[[320,568],[360,800],[390,844],[430,932],[768,1024],[1024,768],[1366,768],[1920,1080]];
  for(const [width,height] of viewportSizes){
    await admin.setViewportSize({width,height});
    await admin.goto(app.origin+'/admin#inicio');
    await admin.getByRole('heading',{name:'Centro de control'}).waitFor();
    assert.ok(await admin.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1), 'Panel desborda en '+width);
    await page.setViewportSize({width,height});
    await page.goto(app.origin+'/menu');
    await page.getByRole('heading',{name:/LA CARTA/i}).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1), 'Menú desborda en '+width);
    if(width===390||width===1366){
      await admin.evaluate(()=>document.fonts.ready);
      await admin.screenshot({path:output+'/panel-'+width+'.png',fullPage:width===390});
    }
    console.log('Vista pública y privada sin desbordamiento en '+width+' × '+height);
  }
  await admin.setViewportSize({width:390,height:844});
  await admin.getByRole('button',{name:'Más',exact:true}).click();
  await admin.locator('#nav-main').getByRole('link',{name:'Costos y recetas'}).click();
  await admin.getByRole('tab',{name:'Gramaje',exact:true}).click();
  await admin.getByRole('button',{name:'Calcular',exact:true}).click();
  await admin.getByText('$27.00',{exact:true}).first().waitFor();
  await admin.getByRole('tab',{name:'Ingredientes',exact:true}).click();
  await admin.getByRole('button',{name:'Nuevo ingrediente'}).click();
  const dialog=admin.getByRole('dialog');
  await dialog.getByRole('textbox',{name:'Nombre',exact:true}).fill('Ingrediente sin cotizar');
  await dialog.getByRole('button',{name:'Guardar'}).click();
  await admin.getByText('Falta indicar costo de compra',{exact:false}).waitFor();
  await admin.getByRole('tab',{name:'Recetas',exact:true}).click();
  await admin.getByRole('button',{name:'Nueva receta'}).click();
  await dialog.getByRole('textbox',{name:'Nombre',exact:true}).fill('Receta sin costear');
  await dialog.getByRole('button',{name:'Guardar'}).click();
  await admin.getByText('Datos por completar',{exact:true}).waitFor();

  await admin.goto(app.origin+'/admin#ajustes');
  await admin.getByRole('button',{name:'Añadir persona'}).click();
  await dialog.getByRole('textbox',{name:'Nombre',exact:true}).fill('Ana');
  await dialog.getByRole('textbox',{name:/^Puesto/}).fill('Mesera');
  await dialog.getByRole('checkbox',{name:'Puede atender comandas'}).check();
  await dialog.getByRole('button',{name:'Guardar'}).click();
  await admin.getByText('Ana',{exact:true}).waitFor();
  const zonesPanel=admin.locator('details[data-settings-zones]');
  const zonesFilter=admin.getByRole('searchbox',{name:'Buscar colonia o código postal'});
  assert.equal(await zonesPanel.evaluate(element=>element.open),false);
  assert.equal(await zonesFilter.isVisible(),false);
  await zonesPanel.locator('summary').click();
  await zonesFilter.fill('el encanto');
  await admin.locator('tr').filter({hasText:'El Encanto'}).getByRole('button',{name:'Editar'}).click();
  await dialog.getByRole('spinbutton',{name:'Tarifa (MXN)'}).fill('10');
  await dialog.getByRole('button',{name:'Guardar'}).click();
  await admin.locator('tr').filter({hasText:'El Encanto'}).getByText('$10.00',{exact:true}).waitFor();
  assert.equal(await zonesFilter.inputValue(),'el encanto');
  const staffEmail='quitar.prueba@gmail.com';
  assert.equal((await owner.call('/access/users','POST',{email:staffEmail,roles:['kitchen']})).status,201);
  assert.equal((await owner.call('/staff','POST',{name:'Persona de prueba',position:'Cocina',serves_orders:false})).status,201);
  await admin.reload();
  await admin.getByRole('row').filter({hasText:'Persona de prueba'}).getByRole('button',{name:'Editar'}).click();
  await dialog.getByRole('textbox',{name:'Nombre',exact:true}).fill('Persona editada');
  await dialog.getByRole('button',{name:'Guardar'}).click();
  const staffRow=admin.getByRole('row').filter({hasText:'Persona editada'});
  await staffRow.getByRole('button',{name:'Quitar',exact:true}).click();
  await dialog.getByRole('button',{name:'Quitar del personal',exact:true}).click();
  await staffRow.waitFor({state:'detached'});
  const accountRow=admin.getByRole('row').filter({hasText:staffEmail});
  await accountRow.getByRole('button',{name:'Quitar autorización'}).click();
  await dialog.getByRole('button',{name:'Quitar autorización'}).click();
  await accountRow.waitFor({state:'detached'});
  await admin.getByRole('heading',{name:'Cuentas autorizadas'}).waitFor();
  assert.equal(await accountRow.count(),0);
  assert.equal(await staffRow.count(),0);

  await admin.goto(app.origin+'/admin#menu');
  await admin.getByRole('button',{name:'Nuevo platillo'}).click();
  await dialog.getByRole('textbox',{name:'Nombre',exact:true}).fill('Tacos de prueba');
  await dialog.getByRole('textbox',{name:'Categoría',exact:true}).fill('Pruebas');
  await dialog.getByRole('spinbutton',{name:'Precio público (MXN)'}).fill('99.50');
  await dialog.getByRole('checkbox',{name:'Tiene variantes'}).check();
  await dialog.getByRole('textbox',{name:'Nombre de la variante'}).fill('Pastor');
  await dialog.getByRole('button',{name:'Agregar variante'}).click();
  await dialog.getByRole('textbox',{name:'Nombre de la variante'}).nth(1).fill('Bistec');
  await dialog.getByRole('spinbutton',{name:'Precio propio (MXN)'}).nth(1).fill('109.50');
  assert.ok(await dialog.evaluate(element=>element.scrollWidth<=element.clientWidth+1),'Editor de variantes desborda en teléfono');
  await dialog.getByRole('button',{name:'Guardar'}).click();
  await admin.getByText('Pastor, Bistec',{exact:true}).waitFor();
  await page.goto(app.origin+'/menu');
  await page.locator('#where summary').click();
  await page.locator('#districtStart').fill('Pueblo Nuevo');
  await page.locator('[data-id=boneless]').click();
  await page.locator('.row').click();
  await page.getByText('500 g · $250').click();
  await page.getByText('BBQ',{exact:true}).click();
  await page.getByText('Buffalo',{exact:true}).click();
  await page.locator('[name=note]').fill('Salsa aparte');
  await page.locator('#pick .cta').click();
  await page.reload();
  await page.locator('#cart').click();
  assert.equal(await page.locator('[name=district]').inputValue(),'Pueblo Nuevo');
  await publicContext.grantPermissions(['geolocation'],{origin:app.origin});
  await publicContext.setGeolocation({latitude:17.99,longitude:-93.37});
  await page.locator('#pin').click();
  await page.getByText('Quitar ubicación').waitFor();
  await page.locator('[name=street]').fill('Calle de prueba 4');
  await page.getByText('Adjuntar mi ubicación actual').waitFor();
  await page.locator('#pin').click();
  await page.getByText('Quitar ubicación').waitFor();
  await page.locator('#review .cta').click();
  const link=new URL(await page.locator('#wa').getAttribute('href'));
  assert.match(link.searchParams.get('text'),/query=17\.990000,-93\.370000/);
  assert.equal(link.origin+link.pathname,'https://wa.me/529935145606');
  assert.match(link.searchParams.get('text'),/500 g · BBQ \+ Buffalo.*\$250.*\n.*Salsa aparte.*\n.*\n.*Pueblo Nuevo/);
  assert.equal((await owner.call('/orders')).body.length,0);
  await admin.goto(app.origin+'/admin#pos');
  await admin.locator('[data-new]').waitFor();
  const testDish=(await owner.call('/products')).body.find(d=>d.name==='Tacos de prueba');
  const district=(await owner.call('/delivery-zones')).body.find(z=>z.name==='El Encanto');
  const firstOrder=await owner.call('/orders','POST',{channel:'delivery',request_id:randomUUID(),method:'cash',delivery_zone_id:district.id,
    contact_name:'Cliente de prueba',phone:'993 111 2222',address:'Calle de prueba 4',delivery_reference:'Portón negro',
    items:[{product_id:testDish.id,variant_id:testDish.variants[1].id,quantity:1}]});
  assert.equal(firstOrder.status,201);
  await admin.bringToFront();
  await admin.getByText('Por aceptar (1)',{exact:false}).waitFor({timeout:10000});
  await admin.getByRole('button',{name:'Abrir',exact:true}).click();
  await dialog.getByRole('button',{name:'Asignar mesero'}).click();
  await dialog.getByRole('combobox',{name:'Mesero'}).selectOption({label:'Ana'});
  await dialog.getByRole('button',{name:'Guardar'}).click();
  await dialog.getByText('Mesero · Ana',{exact:true}).waitFor();
  await admin.getByRole('button',{name:'Aceptar pedido'}).click();
  await admin.getByRole('table').getByText('Aceptado',{exact:true}).waitFor();
  await admin.getByRole('button',{name:'Abrir',exact:true}).click();
  await admin.getByRole('status').filter({ hasText:'Comanda en espera de impresión' }).waitFor();
  const mapUrl=await dialog.getByRole('link',{name:'Abrir en Google Maps'}).getAttribute('href');
  assert.match(new URL(mapUrl).searchParams.get('query'),/Calle de prueba 4, El Encanto.*Cárdenas/);

  const now=Date.now();
  const fetchPoint=async (url,options)=>{
    if(url.includes('/list?')) return Response.json({ data:{ terminals:[{ id:'NEWLAND_N950__TEST1421',operating_mode:'PDV' }] } });
    if(url.endsWith('/actions')) {
      const content=JSON.parse(options.body).content;
      assert.match(content,/Mesero: Ana.*PLATILLOS.*Tacos de prueba · Bistec.*ENTREGA.*Referencias: Portón negro/);
      assert.doesNotMatch(content,/\{qr\}|GOOGLE MAPS|google\.com\/maps/);
      return Response.json({ id:'action-browser',status:'created' },{ status:201 });
    }
    return Response.json({ status:'processed' });
  };
  await processPointPrint(app.db,app.config.pointPrinter,{ now,fetchPoint });
  await processPointPrint(app.db,app.config.pointPrinter,{ now:now+2000,fetchPoint });
  await admin.getByRole('button',{name:'Actualizar impresión'}).click();
  await admin.getByRole('status').filter({ hasText:'Comanda impresa' }).waitFor();
  const kitchen=await admin.context().newPage();
  await kitchen.goto(app.origin+'/admin#cocina');
  await kitchen.getByRole('heading',{name:'Comanda #1',exact:true}).waitFor();
  await admin.bringToFront();
  await dialog.getByRole('button',{name:'Editar pedido'}).click();
  await dialog.getByRole('spinbutton',{name:'Cantidad',exact:true}).fill('2');
  await dialog.getByRole('textbox',{name:'Nota de la partida'}).fill('Uno sin cebolla');
  await dialog.getByRole('textbox',{name:'Motivo del cambio'}).fill('Cliente pidió otra pieza');
  await dialog.getByRole('button',{name:'Guardar'}).click();
  await dialog.waitFor({state:'hidden'});
  await admin.getByRole('button',{name:'Abrir',exact:true}).click();
  await dialog.getByText('Cambios del pedido',{exact:true}).waitFor();
  await admin.getByRole('status').filter({ hasText:'Comanda en espera de impresión' }).waitFor();
  await kitchen.bringToFront();
  await kitchen.getByRole('status').filter({hasText:'Cambios en cocina · #1'}).waitFor({timeout:15000});
  await kitchen.getByText('Cliente pidió otra pieza',{exact:false}).waitFor();
  await kitchen.getByText('2 × Tacos de prueba · Bistec',{exact:true}).waitFor();
  const nowEdit=Date.now();
  const fetchEdit=async (url,options)=>{
    if(url.includes('/list?')) return fetchPoint(url,options);
    if(url.endsWith('/actions')) {
      const content=JSON.parse(options.body).content;
      assert.match(content,/COMANDA ACTUALIZADA.*Cambio a las .*Motivo: Cliente pidió otra pieza.*2 x Tacos de prueba · Bistec.*Uno sin cebolla/);
      return Response.json({id:'action-browser-edit',status:'created'},{status:201});
    }
    return Response.json({status:'processed'});
  };
  await processPointPrint(app.db,app.config.pointPrinter,{now:nowEdit,fetchPoint:fetchEdit});
  await processPointPrint(app.db,app.config.pointPrinter,{now:nowEdit+2000,fetchPoint:fetchEdit});
  await kitchen.close();
  await admin.bringToFront();
  await admin.getByRole('button',{name:'Actualizar impresión'}).click();
  await admin.getByRole('status').filter({hasText:'Comanda impresa'}).waitFor();

  await admin.evaluate(()=>{window.print=()=>{throw new Error('La comanda abrió la impresión del navegador.');};});
  await dialog.getByRole('button',{name:'Imprimir comanda',exact:true}).click();
  await dialog.getByRole('status').filter({hasText:'Comanda en espera de impresión'}).waitFor();
  assert.ok(await dialog.getByRole('button',{name:'Imprimir comanda',exact:true}).isDisabled());
  const reprintAt=Date.now();
  let printedCopy=false;
  const fetchCopy=async (url,options)=>{
    if(url.endsWith('/actions')){
      const content=JSON.parse(options.body).content;
      assert.match(content,/REIMPRESIÓN.*COMANDA ACTUALIZADA.*Motivo: Cliente pidió otra pieza.*2 x Tacos de prueba · Bistec/);
      printedCopy=true;
      return Response.json({id:'action-browser-copy',status:'created'},{status:201});
    }
    return fetchEdit(url,options);
  };
  await processPointPrint(app.db,app.config.pointPrinter,{now:reprintAt,fetchPoint:fetchCopy});
  await processPointPrint(app.db,app.config.pointPrinter,{now:reprintAt+2000,fetchPoint:fetchCopy});
  assert.ok(printedCopy);
  await dialog.getByRole('button',{name:'Actualizar impresión'}).click();
  await dialog.getByRole('status').filter({hasText:'Comanda impresa'}).waitFor();
  await dialog.getByRole('button',{name:'Iniciar preparación',exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  await admin.getByRole('button',{name:'Abrir',exact:true}).click();
  await dialog.getByRole('button',{name:'Marcar listo',exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  await admin.getByRole('button',{name:'Abrir',exact:true}).click();
  await dialog.getByRole('status').filter({hasText:'Ticket en espera de impresión'}).waitFor();
  assert.ok(await dialog.getByRole('button',{name:'Imprimir ticket',exact:true}).isDisabled());
  assert.ok(await dialog.getByRole('button',{name:'Imprimir comanda',exact:true}).isEnabled());
  const receiptAt=Date.now();
  const fetchReceipt=async(url,options)=>{
    if(url.endsWith('/actions')){
      const payload=JSON.parse(options.body);
      assert.equal(payload.config.point.subtype,'image');
      assert.equal(Buffer.from(payload.content,'base64').subarray(0,8).toString('hex'),'89504e470d0a1a0a');
      const content=app.db.prepare("SELECT content FROM point_print_jobs WHERE order_id=1 AND document_kind='ticket' ORDER BY id DESC LIMIT 1").get().content;
      assert.match(content,/Folio: 1.*Cant\. +Descripción +Importe.*2 +Tacos de prueba +\$219\.00.*\$109\.50 c\/u.*Envío: +\$10\.00.*TOTAL: \$229\.00/);
      return Response.json({id:'action-browser-receipt',status:'created'},{status:201});
    }
    return fetchEdit(url,options);
  };
  await processPointPrint(app.db,app.config.pointPrinter,{now:receiptAt,fetchPoint:fetchReceipt});
  await processPointPrint(app.db,app.config.pointPrinter,{now:receiptAt+2000,fetchPoint:fetchReceipt});
  await dialog.getByRole('button',{name:'Actualizar impresión'}).click();
  await dialog.getByRole('status').filter({hasText:'Ticket impreso'}).waitFor();

  await page.goto(app.origin+'/reservar');
  const future=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Mexico_City'}).format(new Date(Date.now()+7*86400000));
  await page.getByRole('textbox',{name:'Nombre',exact:true}).fill('Cliente prueba');
  await page.getByRole('textbox',{name:'Teléfono',exact:true}).fill('993 111 2222');
  await page.locator('[name=booked_on]').fill(future);
  await page.locator('[name=booked_time]').fill('17:00');
  await page.getByRole('spinbutton',{name:'Número de personas'}).fill('2');
  await page.getByRole('button',{name:'Enviar solicitud'}).click();
  await page.getByText('Está pendiente de confirmación.',{exact:false}).waitFor();
  await admin.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  importWesternMenu(app.db);
  await admin.goto(app.origin+'/admin#ajustes');
  await admin.getByRole('button',{name:'Nueva mesa'}).click();
  await dialog.getByRole('textbox',{name:'Nombre',exact:true}).fill('Mesa 4');
  await dialog.getByRole('textbox',{name:'Área',exact:true}).fill('Terraza');
  await dialog.getByRole('spinbutton',{name:'Capacidad'}).fill('6');
  await dialog.getByRole('button',{name:'Columna 4, fila 2',exact:true}).click();
  await dialog.getByRole('button',{name:'Guardar',exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  await admin.getByText('Fila 2 · Columna 4',{exact:true}).waitFor();
  await admin.getByRole('row').filter({hasText:'Mesa 4'}).getByRole('button',{name:'Editar',exact:true}).click();
  await dialog.getByRole('button',{name:'Columna 2, fila 3',exact:true}).click();
  await dialog.getByRole('button',{name:'Guardar',exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  await admin.getByText('Fila 3 · Columna 2',{exact:true}).waitFor();

  await admin.goto(app.origin+'/admin#pos');
  const startOrder=()=>admin.getByRole('button',{name:'Nuevo pedido',exact:true}).click();
  const addDish=()=>dialog.getByRole('button',{name:'Agregar al pedido',exact:true}).click();
  const pickDish=name=>dialog.getByRole('button',{name,exact:true}).click();
  const chooseSauce=name=>dialog.getByRole('group',{name:'Salsas'}).getByRole('checkbox',{name,exact:true}).check();
  await startOrder();
  await dialog.getByRole('heading',{name:'Tipo de pedido'}).waitFor();
  const typePhotos=dialog.locator('.order-type img');
  assert.equal(await typePhotos.count(),3);
  assert.ok(await typePhotos.evaluateAll(async images=>{await Promise.all(images.map(img=>img.decode()));return images.every(img=>img.naturalWidth>0);}));
  await admin.screenshot({path:output+'/tipos-pedido-390.png'});

  await dialog.getByRole('button',{name:/^Restaurante/}).click();
  const mesa=dialog.getByRole('button',{name:/^Mesa 4/});
  assert.equal(await mesa.evaluate(element=>element.style.gridColumn),'2');
  assert.equal(await mesa.evaluate(element=>element.style.gridRow),'3');
  await mesa.click();
  await dialog.getByRole('heading',{name:'Elige un platillo'}).waitFor();
  assert.equal(await dialog.locator('.dish-card').count(),15);
  assert.equal(await dialog.getByRole('combobox',{name:'Tipo de taco'}).count(),0);
  await dialog.getByRole('searchbox',{name:'Buscar platillo'}).fill('tacos');
  assert.equal(await dialog.locator('.dish-card').count(),2);
  const legacyPhoto=dialog.getByRole('button',{name:'Tacos de prueba',exact:true}).locator('img');
  assert.equal(await legacyPhoto.getAttribute('src'),'/menu-photos/tacos.webp');
  assert.ok(await legacyPhoto.evaluate(async img=>{await img.decode();return img.naturalWidth>0;}));
  await pickDish('Tacos');
  await dialog.getByRole('combobox',{name:'Tipo de taco'}).selectOption({label:'Asada · $19.00'});
  await addDish();
  await dialog.getByRole('heading',{name:'Confirmar pedido'}).waitFor();

  await dialog.getByRole('button',{name:'Agregar para otro cliente'}).click();
  await dialog.getByRole('searchbox',{name:'Buscar platillo'}).fill('');
  await pickDish('Alitas');
  await dialog.getByRole('combobox',{name:'Piezas'}).selectOption({label:'20 piezas'});
  await chooseSauce('Buffalo');
  await dialog.getByText('$330.00',{exact:true}).waitFor();
  await addDish();
  await dialog.getByRole('button',{name:'Agregar para otro cliente'}).click();
  await pickDish('Rib Eye');
  await addDish();

  await dialog.getByRole('button',{name:'Agregar algo más'}).click();
  await pickDish('Boneless');
  await dialog.getByRole('combobox',{name:'Forma de pedir'}).selectOption({label:'Por importe'});
  await dialog.getByRole('spinbutton',{name:'Importe (MXN)'}).fill('500');
  await dialog.getByRole('spinbutton',{name:'Gramos para Cocina (opcional)'}).fill('1200');
  await chooseSauce('BBQ');
  await chooseSauce('Mango habanero');
  assert.ok(await dialog.evaluate(element=>element.scrollWidth<=element.clientWidth+1),'Partida desborda en teléfono');
  await addDish();

  for(const [diner,dish] of [['Cliente 1','Tacos · Asada'],['Cliente 2','Alitas · 20 piezas · Buffalo'],['Cliente 3','Rib Eye'],['Para compartir','Boneless · $500.00 · 1200 g · BBQ + Mango habanero']]){
    await dialog.locator('.wizard-review-group').filter({has:admin.getByRole('heading',{name:diner,exact:true})}).getByText(dish,{exact:false}).waitFor();
  }
  await dialog.getByRole('button',{name:'Guardar pedido',exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  const second=admin.locator('tr').filter({hasText:'#2'});
  await second.getByRole('button',{name:'Abrir',exact:true}).click();
  await dialog.getByText('Alitas · 20 piezas · Buffalo',{exact:true}).waitFor();
  await dialog.getByRole('button',{name:'Editar pedido'}).click();
  await dialog.getByRole('combobox',{name:'Asignar a'}).first().waitFor();
  assert.deepEqual(await dialog.getByRole('combobox',{name:'Asignar a'}).evaluateAll(elements=>elements.map(select=>select.value)),['1','2','3','']);
  assert.equal(await dialog.getByRole('spinbutton',{name:'Importe (MXN)'}).inputValue(),'500');
  await admin.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});

  await startOrder();
  await dialog.getByRole('button',{name:/^Recoger/}).click();
  await dialog.getByRole('heading',{name:'Elige un platillo'}).waitFor();
  await dialog.getByRole('button',{name:'Atrás',exact:true}).click();
  await dialog.getByRole('heading',{name:'Tipo de pedido'}).waitFor();
  await admin.route('https://tile.openstreetmap.org/**',route=>route.fulfill({
    contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ikAAAAASUVORK5CYII=','base64')
  }));
  await dialog.getByRole('button',{name:/^Domicilio/}).click();
  const mapSearch=dialog.getByRole('searchbox',{name:'Buscar colonia o calle en Cárdenas'});
  await mapSearch.fill('Pueblo Nuevo');
  await dialog.getByRole('button',{name:'Buscar',exact:true}).click();
  await dialog.getByText('Ubicación marcada · Pueblo Nuevo, Cárdenas, Tabasco',{exact:true}).waitFor();
  await dialog.getByRole('button',{name:'Usar esta ubicación'}).click();
  assert.equal(await dialog.getByRole('textbox',{name:'Calle y número'}).inputValue(),'Calle del Parque 21');
  assert.match(await dialog.getByRole('combobox',{name:'Zona de entrega'}).locator('option:checked').textContent(),/^Pueblo Nuevo/);
  await dialog.getByRole('textbox',{name:'Calle y número'}).fill('Calle del mapa 12');
  await dialog.getByRole('button',{name:'Atrás',exact:true}).click();
  const map=dialog.locator('.delivery-map');
  await map.locator('.delivery-pin-marker').waitFor();
  const marker=map.locator('.delivery-pin-marker');
  const from=await marker.boundingBox();
  await admin.mouse.move(from.x+from.width/2,from.y+from.height/2);
  await admin.mouse.down();
  await admin.mouse.move(from.x+from.width/2+42,from.y+from.height/2-28,{steps:8});
  await admin.mouse.up();
  await dialog.getByText('Ubicación marcada',{exact:false}).waitFor();
  await dialog.getByRole('button',{name:'Usar esta ubicación'}).click();
  const pin=await dialog.getByRole('link',{name:'Abrir el pin en Google Maps'}).getAttribute('href');
  const pinQuery=new URL(pin).searchParams.get('query');
  assert.match(pinQuery,/^\d+\.\d{6},-\d+\.\d{6}$/);
  assert.notEqual(pinQuery,'17.985819,-93.389070');
  assert.equal(await dialog.getByRole('textbox',{name:'Calle y número'}).inputValue(),'Calle del mapa 12');
  await dialog.getByRole('combobox',{name:'Zona de entrega'}).selectOption({label:'El Encanto · $10.00'});
  await dialog.getByRole('spinbutton',{name:'Ajuste de envío (MXN)'}).fill('-4');
  await dialog.getByText('Tarifa de colonia $10.00 · Envío del pedido $6.00').waitFor();
  await dialog.getByRole('textbox',{name:'Nombre del cliente'}).fill('Cliente mapa');
  await dialog.getByRole('textbox',{name:'Teléfono'}).fill('993 123 4567');
  await dialog.getByRole('textbox',{name:'Referencias de entrega'}).fill('Portón rojo');
  await dialog.getByRole('button',{name:'Ver platillos',exact:true}).click();
  await pickDish('Porterhouse');
  await addDish();
  await dialog.getByText('Envío $6.00 (−$4.00)',{exact:true}).waitFor();
  await dialog.getByRole('button',{name:'Guardar pedido',exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  const third=admin.locator('tr').filter({hasText:'#3'});
  assert.equal((await owner.call('/orders/3')).body.fee_cents,600);
  await third.getByRole('button',{name:'Abrir',exact:true}).click();
  assert.equal(await dialog.getByRole('link',{name:'Abrir en Google Maps'}).getAttribute('href'),pin);
  await dialog.getByRole('button',{name:'Aceptar pedido',exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  const capture=Date.now();
  let deliveredTicket;
  const fetchMapTicket=async(url,options)=>{
    if(url.includes('/list?')) return Response.json({data:{terminals:[{id:'NEWLAND_N950__TEST1421',operating_mode:'PDV'}]}});
    if(options.method==='POST') deliveredTicket=JSON.parse(options.body).content;
    return Response.json({id:'map-ticket',status:'created'},{status:201});
  };
  await processPointPrint(app.db,app.config.pointPrinter,{now:capture,fetchPoint:fetchMapTicket});
  assert.match(deliveredTicket,/ENTREGA.*Dirección: Calle del mapa 12.*Referencias: Portón rojo/);
  assert.doesNotMatch(deliveredTicket,/\{qr\}|GOOGLE MAPS|google\.com\/maps/);
  console.log('Captura móvil y envío a Point con la dirección escrita y el pin reservado al panel.');

  app.db.prepare("UPDATE orders SET created_at='2024-12-16 04:45:00' WHERE id=2").run();
  app.db.prepare("UPDATE orders SET created_at='2024-12-16 04:15:00' WHERE id=3").run();
  const order2=(await owner.call('/orders/2')).body;
  assert.equal((await owner.call('/orders/2/state','PATCH',{version:order2.version,state:'accepted'})).status,200);
  closePastOrders(app.db,app.config);
  await admin.reload();
  const openCash=()=>admin.getByRole('button',{name:'Caja',exact:true}).click();
  await openCash();
  await dialog.getByRole('heading',{name:'Revisar pedidos de días anteriores'}).waitFor();
  await dialog.getByRole('heading',{name:'Pedido #2',exact:true}).waitFor();
  assert.ok(await dialog.evaluate(element=>element.scrollWidth<=element.clientWidth+1),'Revisión de Caja desborda en teléfono');
  await dialog.getByRole('button',{name:'Dejar abierto',exact:true}).first().click();
  await dialog.locator('[data-review-order="3"]').waitFor({state:'detached'});
  await dialog.getByRole('button',{name:'Dejar abierto',exact:true}).click();
  await dialog.getByRole('heading',{name:'Caja cerrada'}).waitFor();
  await dialog.getByRole('button',{name:'Abrir caja',exact:true}).click();
  await dialog.getByRole('spinbutton',{name:'Fondo inicial (MXN)'}).fill('300');
  await dialog.getByRole('button',{name:'Abrir caja',exact:true}).click();
  await dialog.getByRole('heading',{name:'Caja abierta'}).waitFor();
  await dialog.getByRole('button',{name:'Revisar cierres (2)'}).click();
  const close2=dialog.locator('[data-review-order="2"]');
  await close2.locator('[name=confirmed]').check();
  await close2.getByRole('combobox',{name:'Método de pago'}).selectOption('card');
  const paidOn=close2.locator('[name=paid_on]');
  await paidOn.fill(await paidOn.getAttribute('min'));
  await close2.getByRole('button',{name:/Cerrar y registrar/}).click();
  await dialog.locator('[data-review-order="2"]').waitFor({state:'detached'});
  await dialog.getByRole('button',{name:'Volver a Caja'}).click();
  await dialog.getByRole('heading',{name:'Caja abierta'}).waitFor();
  assert.ok(await dialog.getByRole('table').getByText('$1,308.00',{exact:true}).isVisible());
  assert.equal((await owner.call('/orders/2')).body.state,'closed');
  await admin.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  console.log('Caja revisa pedidos atrasados en teléfono y permite dejarlos abiertos o confirmar su cierre.');

  await startOrder();
  await dialog.getByRole('button',{name:/^Recoger/}).click();
  await pickDish('Refrescos');
  const dishImage=dialog.locator('.wizard-dish-frame img');
  const chooseDrink=label=>dialog.getByRole('combobox',{name:'Variante'}).selectOption({label});
  await chooseDrink('Coca-Cola Light · $35.00');
  assert.equal(await dishImage.getAttribute('src'),'/menu-photos/bebidas/coca-cola-light.webp');
  assert.ok(await dishImage.evaluate(async img=>{await img.decode();return img.naturalWidth>0;}));
  await chooseDrink('Topo Chico naranja · $45.00');
  assert.equal(await dishImage.getAttribute('src'),'/menu-photos/bebidas/topo-chico-naranja.webp');
  await addDish();
  await dialog.getByRole('button',{name:'Agregar algo más'}).click();
  await pickDish('Cervezas');
  await chooseDrink('Indio Agave 355 ml · $60.00');
  assert.equal(await dishImage.getAttribute('src'),'/menu-photos/bebidas/indio-agave.webp');
  assert.ok(await dishImage.evaluate(async img=>{await img.decode();return img.naturalWidth>0;}));
  await addDish();
  await dialog.getByText('Total estimado $105.00',{exact:true}).waitFor();
  await dialog.getByRole('button',{name:'Editar',exact:true}).last().click();
  assert.equal(await dishImage.getAttribute('src'),'/menu-photos/bebidas/indio-agave.webp');
  await dialog.getByRole('button',{name:'Actualizar platillo',exact:true}).click();
  await dialog.getByRole('button',{name:'Añadir ubicación',exact:true}).click();
  await mapSearch.fill('Guadalupe');
  await dialog.getByRole('button',{name:'Buscar',exact:true}).click();
  await dialog.getByText('Ubicación marcada · Guadalupe, Cárdenas, Tabasco',{exact:true}).waitFor();
  await dialog.getByRole('button',{name:'Usar esta ubicación'}).click();
  assert.equal(await dialog.getByRole('textbox',{name:'Dirección de recogida'}).inputValue(),'Calle de Guadalupe 21');
  await dialog.getByRole('button',{name:'Guardar ubicación',exact:true}).click();
  await dialog.getByRole('button',{name:'Guardar pedido',exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  const pickupOrder=(await owner.call('/orders/4')).body;
  assert.equal(pickupOrder.address,'Calle de Guadalupe 21');
  assert.equal(pickupOrder.fee_cents,0);
  assert.equal(new URL(pickupOrder.delivery_map_url).searchParams.get('query'),'17.994715,-93.369325');
  console.log('Secciones plegables, revocación y búsqueda local con dirección sugerida verificadas en Chromium.');
  console.log('Carta de WhatsApp y fotos por variante de refresco y cerveza verificados en Chromium.');
  await admin.goto(app.origin+'/admin#ajustes');
  await admin.getByText('Ticket de venta',{exact:true}).click();
  await admin.getByRole('button',{name:'Editar ticket',exact:true}).click();
  const previewLogo=dialog.getByRole('img',{name:'Western Steak House',exact:true});
  assert.ok(await previewLogo.evaluate(img=>img.complete&&img.naturalWidth>0));
  const counts=()=>JSON.stringify(['orders','payments','financial_transactions','inventory_movements'].map(table=>app.db.prepare('SELECT COUNT(*) n FROM '+table).get().n));
  const beforeTest=counts();
  await dialog.getByRole('button',{name:'Imprimir TICKET de prueba en Point',exact:true}).click();
  await dialog.locator('[data-test-status]').filter({hasText:'En cola'}).waitFor();
  assert.ok(await dialog.isVisible());
  const fetchTest=async(url,options)=>{
    if(url.includes('/list?')) return Response.json({data:{terminals:[{id:'NEWLAND_N950__TEST1421',operating_mode:'PDV'}]}});
    if(options.method==='POST') {
      assert.equal(JSON.parse(options.body).config.point.subtype,'image');
      return Response.json({id:'ticket-test-logo'});
    }
    return Response.json({status:'processed'});
  };
  const testAt=Date.now();
  await processPointPrint(app.db,app.config.pointPrinter,{testPrint:true,fetchPoint:fetchTest,now:testAt});
  await processPointPrint(app.db,app.config.pointPrinter,{testPrint:true,fetchPoint:fetchTest,now:testAt+4000});
  await dialog.locator('[data-test-status]').filter({hasText:'Impresión confirmada por Point'}).waitFor();
  assert.equal(counts(),beforeTest);
  assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  console.log('Ticket de prueba con logo desde el editor móvil; comanda separada y sin movimientos de venta.');
  assert.deepEqual(failures,[]);
}finally{
  await browser?.close();
  await app.close();
}
