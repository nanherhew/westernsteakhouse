import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {harness} from './harness.js';
import {processPointPrint} from '../server/point-printing.js';
import {ticketImage} from '../server/ticket-image.js';
test('prueba ficticia idempotente llega a Point sin crear ventas ni pagos',async t=>{
 const app=await harness({MERCADO_PAGO_POINT_ACCESS_TOKEN:'mock-token',MERCADO_PAGO_POINT_TERMINAL_SUFFIX:'1421'});t.after(app.close);
 const {call}=await app.login();const settings=(await call('/ticket-settings')).body.values;
 const data={request_id:randomUUID(),settings:{...settings,heading:'ENCABEZADO DE PRUEBA'}};
 const first=await call('/ticket-settings/print-test','POST',data);assert.equal(first.status,201);
 assert.equal((await call('/ticket-settings/print-test','POST',data)).body.id,first.body.id);
 assert.equal((await call('/ticket-settings/print-test','POST',{...data,request_id:randomUUID()})).status,429);
 const queued=app.db.prepare('SELECT content FROM point_test_jobs WHERE id=?').get(first.body.id).content;
 assert.match(queued,/PEDIDO FICTICIO.*ENCABEZADO DE PRUEBA.*TOTAL:.*SIN VALOR DE VENTA/);
 const expectedImage=await ticketImage(queued);
 let calls=0;
 const fetchPoint=async(url,options)=>{
  if(url.includes('/list?'))return Response.json({data:{terminals:[{id:'terminal-1421',operating_mode:'PDV'}]}});
  if(options.method==='POST'){
   calls++;const body=JSON.parse(options.body);assert.equal(body.content,expectedImage);assert.equal(body.config.point.subtype,'image');assert.equal(body.type,'print');
   assert.equal(options.headers['X-Idempotency-Key'],data.request_id);
   if(calls===1)throw new Error('Respuesta perdida después de aceptar la impresión');
   return Response.json({id:'action-test'});
  }
  return Response.json({status:'processed'});
 };
 const now=Date.now();await processPointPrint(app.db,app.config.pointPrinter,{testPrint:true,fetchPoint,now});
 await processPointPrint(app.db,app.config.pointPrinter,{testPrint:true,fetchPoint,now:now+6000});
 await processPointPrint(app.db,app.config.pointPrinter,{testPrint:true,fetchPoint,now:now+10000});
 assert.equal(calls,2);assert.equal((await call('/ticket-settings/print-test/'+first.body.id)).body.state,'printed');
 for(const table of ['orders','payments','financial_transactions','inventory_movements'])assert.equal(app.db.prepare('SELECT COUNT(*) n FROM '+table).get().n,0);
 assert.equal((await call('/ticket-settings')).body.values.heading,settings.heading);
});
