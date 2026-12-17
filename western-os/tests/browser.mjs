import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright-core';
import { processPointPrint } from '../server/point-printing.js';
import { importWesternMenu } from '../server/western-menu.js';
import { harness } from './harness.js';

const app=await harness({
  MERCADO_PAGO_POINT_ACCESS_TOKEN:'simulated-access-token',
  MERCADO_PAGO_POINT_TERMINAL_SUFFIX:'1421'
});
const output=process.env.WESTERN_SCREENSHOTS || 'test-results';
let browser;
try{
  browser=await chromium.launch({ executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',headless:true,args:['--no-sandbox'] });
  mkdirSync(output,{recursive:true});
  const publicContext=await browser.newContext({reducedMotion:'reduce'});
  const page=await publicContext.newPage();
  const failures=[];
  page.on('pageerror',error=>failures.push(error.message));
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
    await page.getByRole('heading',{name:'Menú y pedidos',exact:true}).waitFor();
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
  await admin.getByRole('searchbox',{name:'Buscar colonia o código postal'}).fill('el encanto');
  await admin.locator('tr').filter({hasText:'El Encanto'}).getByRole('button',{name:'Editar'}).click();
  await dialog.getByRole('spinbutton',{name:'Tarifa (MXN)'}).fill('10');
  await dialog.getByRole('button',{name:'Guardar'}).click();
  await admin.locator('tr').filter({hasText:'El Encanto'}).getByText('$10.00',{exact:true}).waitFor();

  await admin.goto(app.origin+'/admin#menu');
  await admin.getByRole('button',{name:'Nuevo platillo'}).click();
  await dialog.getByRole('textbox',{name:'Nombre',exact:true}).fill('Tacos de prueba');
  await dialog.getByRole('textbox',{name:'Categoría',exact:true}).fill('Pruebas');
  await dialog.getByRole('spinbutton',{name:'Precio público (MXN)'}).fill('99.50');
  await dialog.getByRole('checkbox',{name:'Publicar en el sitio'}).check();
  await dialog.getByRole('checkbox',{name:'Tiene variantes'}).check();
  await dialog.getByRole('textbox',{name:'Nombre de la variante'}).fill('Pastor');
  await dialog.getByRole('button',{name:'Agregar variante'}).click();
  await dialog.getByRole('textbox',{name:'Nombre de la variante'}).nth(1).fill('Bistec');
  await dialog.getByRole('spinbutton',{name:'Precio propio (MXN)'}).nth(1).fill('109.50');
  assert.ok(await dialog.evaluate(element=>element.scrollWidth<=element.clientWidth+1),'Editor de variantes desborda en teléfono');
  await dialog.getByRole('button',{name:'Guardar'}).click();
  await admin.getByText('Pastor, Bistec',{exact:true}).waitFor();
  await page.goto(app.origin+'/menu');
  await page.getByRole('combobox',{name:'Variante de Tacos de prueba'}).selectOption({label:'Bistec · $109.50'});
  await page.getByRole('button',{name:'Agregar'}).click();
  await page.getByText('Tacos de prueba · Bistec',{exact:true}).waitFor();
  await page.getByRole('combobox',{name:'Entrega'}).selectOption('delivery');
  await page.getByRole('combobox',{name:'Zona de entrega'}).selectOption({label:'El Encanto · $10.00'});
  await page.getByRole('textbox',{name:'Nombre',exact:true}).fill('Cliente de prueba');
  await page.getByRole('textbox',{name:'Teléfono',exact:true}).fill('993 111 2222');
  await page.getByRole('textbox',{name:'Calle y número'}).fill('Calle de prueba 4');
  await page.getByRole('textbox',{name:'Referencias de entrega'}).fill('Portón negro');
  await page.getByRole('button',{name:'Enviar pedido'}).click();
  await page.getByRole('link',{name:'Consultar estado'}).click();
  await page.getByText('Estado actual').waitFor();
  await admin.goto(app.origin+'/admin#pos');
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
      assert.ok(content.includes('{qr}'+mapUrl+'{/qr}'));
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
  await dialog.getByRole('button',{name:'Imprimir ticket',exact:true}).click();
  await dialog.getByRole('status').filter({hasText:'Comanda en espera de impresión'}).waitFor();
  assert.ok(await dialog.getByRole('button',{name:'Imprimir ticket',exact:true}).isDisabled());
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
  await admin.goto(app.origin+'/admin#pos');
  await admin.getByRole('button',{name:'Nuevo pedido'}).click();
  const product=dialog.getByRole('combobox',{name:'Platillo'});
  const sauces=dialog.getByRole('group',{name:'Salsas'});
  assert.equal(await sauces.count(),0);
  for (const cut of ['Porterhouse','Rib Eye','Cowboy','New York']) {
    await product.selectOption({label:cut});
    assert.equal(await dialog.getByRole('combobox',{name:'Variante'}).count(),0);
  }
  await product.selectOption({label:'Tacos'});
  await dialog.getByRole('combobox',{name:'Tipo de taco'}).selectOption({label:'Asada · $19.00'});
  await product.selectOption({label:'Boneless'});
  assert.equal(await sauces.count(),0);
  await dialog.getByRole('combobox',{name:'Gramos'}).selectOption({label:'250 g'});
  await sauces.getByRole('checkbox',{name:'Mango habanero'}).check();
  await product.selectOption({label:'Alitas'});
  assert.equal(await sauces.count(),0);
  await dialog.getByRole('combobox',{name:'Piezas'}).selectOption({label:'20 piezas'});
  await sauces.getByRole('checkbox',{name:'Buffalo'}).check();
  await dialog.getByText('$330.00',{exact:true}).waitFor();
  await dialog.getByRole('checkbox',{name:'Separar platillos por cliente'}).check();
  await dialog.getByRole('combobox',{name:'Asignar a'}).selectOption({label:'Cliente 2'});
  await dialog.getByRole('button',{name:'Agregar cliente'}).click();
  await dialog.getByRole('button',{name:'Agregar partida'}).click();
  await product.nth(1).selectOption({label:'Rib Eye'});
  await dialog.getByRole('combobox',{name:'Asignar a'}).nth(1).selectOption({label:'Cliente 3'});
  await dialog.getByRole('button',{name:'Agregar partida'}).click();
  await product.nth(2).selectOption({label:'Tacos'});
  await dialog.getByRole('combobox',{name:'Tipo de taco'}).selectOption({label:'Asada · $19.00'});
  await dialog.getByRole('combobox',{name:'Asignar a'}).nth(2).selectOption({label:'Cliente 1'});
  await dialog.getByRole('button',{name:'Agregar partida'}).click();
  await product.nth(3).selectOption({label:'Boneless'});
  await dialog.getByRole('combobox',{name:'Forma de pedir'}).nth(1).selectOption({label:'Por importe'});
  await dialog.getByRole('spinbutton',{name:'Importe (MXN)'}).fill('500');
  await dialog.getByRole('spinbutton',{name:'Gramos para Cocina (opcional)'}).fill('1200');
  await sauces.nth(1).getByRole('checkbox',{name:'BBQ',exact:true}).check();
  await sauces.nth(1).getByRole('checkbox',{name:'Mango habanero'}).check();
  assert.equal(await dialog.getByRole('img').count(),0);
  assert.ok(await dialog.evaluate(element=>element.scrollWidth<=element.clientWidth+1),'Selector desborda en teléfono');
  await dialog.getByRole('button',{name:'Guardar'}).click();
  await dialog.waitFor({state:'hidden'});
  await admin.locator('tr').filter({hasText:'#2'}).getByRole('button',{name:'Abrir',exact:true}).click();
  await dialog.getByText('Alitas · 20 piezas · Buffalo',{exact:true}).waitFor();
  for(const [diner,dish] of [['Cliente 1','Tacos · Asada'],['Cliente 2','Alitas · 20 piezas · Buffalo'],['Cliente 3','Rib Eye']]){
    await dialog.locator('.diner-group').filter({has:admin.getByRole('heading',{name:diner,exact:true})}).getByText(dish,{exact:true}).waitFor();
  }
  await dialog.getByText('Boneless · $500.00 · 1200 g · BBQ + Mango habanero',{exact:true}).waitFor();
  await dialog.getByRole('button',{name:'Editar pedido'}).click();
  assert.deepEqual(await dialog.getByRole('combobox',{name:'Asignar a'}).evaluateAll(elements=>elements.map(select=>select.value)),['2','3','1','']);
  assert.equal(await dialog.getByRole('spinbutton',{name:'Importe (MXN)'}).inputValue(),'500');
  assert.ok(await sauces.nth(1).getByRole('checkbox',{name:'BBQ',exact:true}).isChecked());
  assert.ok(await sauces.nth(1).getByRole('checkbox',{name:'Mango habanero'}).isChecked());
  console.log('Costos incompletos, personal, tarifas, variantes, pedido público, seguimiento, impresión y reservación verificados en Chromium.');
  console.log('Edición de comandas, aviso de Cocina, reimpresión y asignación de platillos a tres clientes verificadas en teléfono.');
  console.log('Captura de $500 de boneless, varias salsas y recuperación de la selección verificadas en teléfono.');
  assert.deepEqual(failures,[]);
}finally{
  await browser?.close();
  await app.close();
}
