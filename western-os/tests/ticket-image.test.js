import test from 'node:test';
import assert from 'node:assert/strict';
import {ticketImage,ticketSvg} from '../server/ticket-image.js';
import {sampleTicket} from '../server/point-printing.js';

test('ticket PNG incluye logo, texto escapado y columnas dentro de los 384 píxeles',async()=>{
  const content=sampleTicket({heading:'WESTERN <&>',message:'Gracias',show_notes:true,show_contact:true},'America/Mexico_City',1);
  const svg=ticketSvg(content);
  assert.match(svg,/<image .*data:image\/png;base64,/);
  assert.match(svg,/&lt;/);assert.match(svg,/&amp;/);assert.doesNotMatch(svg,/<&>/);
  for(const match of svg.matchAll(/<text x="([\d.]+)"/g)) assert.ok(Number(match[1])>=0&&Number(match[1])<384);
  const png=Buffer.from(await ticketImage(content),'base64');
  assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  assert.equal(png.readUInt32BE(16),384);
  assert.ok(png.readUInt32BE(20)>400);
  assert.ok(png.length<750000);
  assert.equal(await ticketImage(content),png.toString('base64'));
  const long=ticketSvg('{center}'+'Dirección larga '.repeat(40)+'{/center}{br}TOTAL: $1,000.00');
  assert.ok(Number(long.match(/height="(\d+)"/)[1])>500);
  assert.throws(()=>ticketSvg('x'.repeat(16385)));
});
