import test from 'node:test';
import assert from 'node:assert/strict';
import {harness} from './harness.js';
import {ticketSettings} from '../server/ticket-settings.js';
test('solo configuración autorizada guarda el diseño del ticket y valida sus campos',async t=>{
 const app=await harness();t.after(app.close);
 const {call}=await app.login();
 const before=await call('/ticket-settings');assert.equal(before.status,200);
 const values={...before.body.values,heading:'WESTERN',message:'Gracias por tu visita',show_contact:false};
 assert.equal((await call('/ticket-settings','PUT',values)).status,200);
 assert.deepEqual(ticketSettings(app.db,1),values);
 assert.equal((await call('/ticket-settings','PUT',{...values,heading:''})).status,422);
 assert.equal((await call('/ticket-settings','PUT',{...values,message:'a'.repeat(181)})).status,422);
 assert.deepEqual(ticketSettings(app.db,1),values);
 assert.equal((await app.request('/api/ticket-settings',{method:'PUT',data:values})).status,401);
});
