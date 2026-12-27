import {ticketSettings} from './ticket-settings.js';

import { randomUUID } from 'node:crypto';
import { isGoogleMapsLink } from '../public/order-location.js';
import { dinerLabel, groupOrderItems } from '../public/order-diners.js';

const api = 'https://api.mercadopago.com/terminals/v1';
const channels = { pickup:'Para recoger', delivery:'Domicilio', 'dine-in':'En restaurante', event:'Evento' };
const printWindow = 10 * 60_000;
const leaseLength = 30_000;
const retryDelay = 5_000;
const pollDelay = 2_000;
const lineBreak = '{br}';
const receiptWidth = 32;
const receiptQuantityWidth = 6;
const printRule = '-'.repeat(receiptWidth);
const legacyContactPlaceholder = '{contact}';
const contactPlaceholder = '{contact-details}';
const section = label => printRule+lineBreak+'{b}'+label+'{/b}'+lineBreak;
const currency = new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'});
const money = cents => currency.format(cents/100);
const center = line => '{center}' + line + '{/center}';
export const printKinds = ['comanda','ticket'];

function printable(value) {
  return String(value ?? '').replaceAll('{','(').replaceAll('}',')').replace(/[\s\p{Cc}]+/gu,' ').trim();
}

function deliveryText(value) {
  return printable(String(value ?? '').replace(/https?:\/\/[^\s{}<>"']+/giu,match=>{
    const url=match.replace(/[),.;\]]+$/u,'');
    return isGoogleMapsLink(url.replace(/^http:/i,'https:')) ? match.slice(url.length) : match;
  }));
}

function contactLines(order,legacy=false) {
  const name = printable(order.contact_name);
  const phone = printable(order.phone);
  const address = order.channel==='delivery' ? deliveryText(order.address) : printable(order.address);
  const details = [
    name && 'A nombre de: ' + name,
    phone && 'Teléfono: ' + phone,
    address && 'Dirección: ' + address
  ];
  if (!legacy && order.channel==='delivery') {
    const zoneName = printable(order.delivery_zone_name);
    const zip = printable(order.delivery_postal_code);
    const reference = deliveryText(order.delivery_reference);
    details.push(zoneName && 'Colonia / zona: '+zoneName,zip && 'C.P. '+zip,reference && 'Referencias: '+reference);
  }
  const lines = details.filter(Boolean).map(line => line + lineBreak).join('');
  return lines && !legacy ? section(order.channel==='delivery'?'ENTREGA':'DATOS DEL CLIENTE')+lines : lines;
}

function receiptHeader(db,order,zone,attendant) {
  const ready = db.prepare("SELECT created_at FROM order_history WHERE order_id=? AND state='ready' ORDER BY id DESC LIMIT 1").get(order.id);
  const date = new Date((ready?.created_at ?? order.created_at).replace(' ','T')+'Z');
  const calendar = new Intl.DateTimeFormat('es-MX',{ day:'2-digit',month:'2-digit',year:'numeric',timeZone:zone });
  const clock = new Intl.DateTimeFormat('es-MX',{ hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:zone });
  const table = order.table_id ? db.prepare('SELECT name FROM restaurant_tables WHERE id=? AND branch_id=?')
    .get(order.table_id,order.branch_id) : null;
  const label = order.channel==='dine-in' ? 'Cuenta de mesa' : channels[order.channel];
  return [
    center('Folio: ' + order.id),
    center(clock.format(date) + ', ' + calendar.format(date)),
    attendant && center('Atendió: ' + attendant),
    table && center('Mesa: ' + printable(table.name)),
    center('{b}'+label+'{/b}')
  ];
}

function wrapReceiptLine(text,width,continuedWidth=width) {
  const lines = [];
  let characters = [...text];
  while (characters.length>width) {
    const space = characters.slice(0,width+1).lastIndexOf(' ');
    const end = space>0 ? space : width;
    lines.push(characters.slice(0,end).join(''));
    characters = characters.slice(end+(space>0 ? 1 : 0));
    width = continuedWidth;
  }
  return [...lines,characters.join('')];
}

function receiptRow(quantity,description,amount,width) {
  const descriptionWidth = receiptWidth - receiptQuantityWidth - 1 - width;
  return String(quantity).padEnd(receiptQuantityWidth) + description
    + ' '.repeat(descriptionWidth-[...description].length+1) + amount.padStart(width);
}

function receiptItem(item,amount,width) {
  const indent = ' '.repeat(receiptQuantityWidth);
  const continuedWidth = receiptWidth - receiptQuantityWidth;
  const [description,...continued] = wrapReceiptLine(printable(item.name),continuedWidth-1-width,continuedWidth);
  const notes = deliveryText(item.notes);
  return [
    receiptRow(item.quantity,description,amount,width),
    ...continued.map(line => indent+line),
    ...(item.quantity>1 ? [indent+money(item.price_cents)+' c/u'] : []),
    ...(notes ? wrapReceiptLine('Nota: '+notes,continuedWidth).map(line=>indent+line) : [])
  ].join(lineBreak)+lineBreak;
}

function receiptTotals(order,subtotal) {
  const amountLine = (label,cents) => {
    const amount = money(cents);
    return label.padEnd(receiptWidth-amount.length) + amount;
  };
  const amount = money(order.total_cents);
  const total = 'TOTAL: ' + amount;
  const large = text => center('{w}{b}'+text+'{/b}{/w}');
  let highlighted = large(total);
  if (total.length>receiptWidth/2) {
    const formatted = amount.length<=receiptWidth/2 ? large(amount) : center('{b}'+amount+'{/b}');
    highlighted = center('{b}TOTAL{/b}')+lineBreak+formatted;
  }
  return [
    printRule,
    amountLine('Subtotal:',subtotal),
    order.channel==='delivery' && amountLine('Envío:',order.fee_cents),
    highlighted
  ].filter(Boolean).join(lineBreak)+lineBreak;
}

function printParts(db,order,zone,{ kind,updated,reprint }) {
  const receipt = kind==='ticket';
  const settings=ticketSettings(db,order.branch_id);
  const clock = new Intl.DateTimeFormat('es-MX',{ hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:zone });
  const time = value => clock.format(new Date(value.replace(' ','T')+'Z'));
  const acceptance = db.prepare(`SELECT h.created_at,u.name FROM order_history h LEFT JOIN users u ON u.id=h.user_id
    WHERE h.order_id=? AND h.state='accepted' ORDER BY h.id LIMIT 1`).get(order.id);
  const edit = updated || reprint ? db.prepare(`SELECT edited_at,editor_name,reason FROM order_edits
    WHERE order_id=? ORDER BY order_version DESC LIMIT 1`).get(order.id) : null;
  const acceptedBy = printable(acceptance?.name);
  const attendant = printable(order.attendant_name);
  const editor = printable(edit?.editor_name);
  const header = [
    '{center}{b}'+(receipt?deliveryText(settings.heading):'WESTERN STEAK HOUSE')+'{/b}{/center}',
    ...(receipt ? receiptHeader(db,order,zone,attendant || acceptedBy) : [
      '{center}{w}Comanda #' + order.id + '{/w}{/center}',
      '{center}{b}'+channels[order.channel]+'{/b}{/center}'
    ]),
    reprint ? '{b}REIMPRESIÓN{/b}' : '',
    edit ? (receipt?'{b}TICKET ACTUALIZADO{/b}':'{b}COMANDA ACTUALIZADA{/b}') : '',
    !receipt && acceptance ? 'Aceptado a las ' + time(acceptance.created_at) + (acceptedBy ? ' / ' + acceptedBy : '') : '',
    edit ? 'Cambio a las ' + time(edit.edited_at) + (editor ? ' / ' + editor : '') : '',
    edit ? 'Motivo: ' + deliveryText(edit.reason) : '',
    !receipt && attendant && attendant!==acceptedBy ? 'Mesero: ' + attendant : ''
  ].filter(Boolean).join(lineBreak) + lineBreak;
  const items = db.prepare('SELECT name,quantity,price_cents,notes,diner_number FROM order_items WHERE order_id=? ORDER BY id').all(order.id);
  const separated = items.some(item=>item.diner_number!==null);

  const parts = [];
  const note=deliveryText(order.notes);
  let body = !receipt && note ? '{b}NOTA GENERAL{/b}'+lineBreak+note+lineBreak : '';
  // Leave room for the part label in long orders.
  const amountWidth = receipt ? Math.max(9,...items.map(item=>money(item.quantity*item.price_cents).length)) : 0;
  const itemsHeading = receipt
    ? lineBreak+'{b}'+receiptRow('Cant.','Descripción','Importe',amountWidth)+'{/b}'+lineBreak+printRule+lineBreak
    : section('PLATILLOS');
  const bodyLimit = 4096 - header.length - itemsHeading.length - 32;
  let subtotal = 0;
  for (const [number,group] of groupOrderItems(items)) {
    const heading = separated ? '{b}'+dinerLabel(number).toUpperCase()+'{/b}'+lineBreak : '';
    let prefix = heading;
    for (const item of group) {
      const lineTotal = item.quantity*item.price_cents;
      subtotal += lineTotal;
      const block = receipt ? receiptItem(settings.show_notes?item:{...item,notes:''},money(lineTotal),amountWidth) :
        '{b}' + item.quantity + ' x ' + printable(item.name) + '{/b}' + lineBreak +
        (item.notes ? '  Nota: ' + deliveryText(item.notes) + lineBreak : '');
      if (body && body.length + prefix.length + block.length > bodyLimit) {
        parts.push({ items:body,footer:'' });
        body = '';
        prefix = heading;
      }
      body += prefix + block;
      prefix = '';
    }
  }
  const amounts = receipt ? receiptTotals(order,subtotal) : '';
  const contact = receipt&&!settings.show_contact?'':contactLines(order);
  const message=receipt&&settings.message?center(deliveryText(settings.message))+lineBreak:'';
  if (body && body.length + amounts.length + contact.length + message.length > bodyLimit) {
    parts.push({ items:body,footer:'' });
    body = '';
  }
  // Keep contact information in the order record and read it before sending the last part.
  parts.push({ items:body,footer:amounts + message + (contact ? contactPlaceholder : '') });
  return parts.map(({items,footer},index) => header +
    (parts.length > 1 ? 'Parte ' + (index + 1) + '/' + parts.length + lineBreak : '') +
    (items?itemsHeading:'') + items + footer);
}

export const hasPointPrinter = (config,order) => Boolean(config.pointPrinter && order.branch_id===1);

export function enqueuePointPrint(db,config,order,{ kind='comanda',updated=false,requestId }={}) {
  if (!hasPointPrinter(config,order)) return;
  const now = Date.now();
  const { last_part,revision } = db.prepare(`SELECT COALESCE(MAX(part),0) AS last_part,
    COALESCE(MAX(CASE WHEN document_kind=? THEN revision END),-1)+1 AS revision FROM point_print_jobs WHERE order_id=?`).get(kind,order.id);
  const save = db.prepare(`INSERT INTO point_print_jobs(order_id,part,printer_suffix,content,request_key,next_attempt_at,expires_at,revision,document_kind)
    VALUES (?,?,?,?,?,?,?,?,?)`);
  printParts(db,order,config.zone,{ kind,updated,reprint:Boolean(requestId) }).forEach((content,index) => {
    const key = index===0 && requestId ? requestId : randomUUID();
    save.run(order.id,last_part+index+1,config.pointPrinter.suffix,content,key,now,now+printWindow,revision,kind);
  });
}

export function pointPrintStatus(db,orderId,kind='comanda') {
  const states = db.prepare(`SELECT state,expires_at FROM point_print_jobs WHERE order_id=? AND document_kind=?
    AND revision=(SELECT MAX(revision) FROM point_print_jobs WHERE order_id=? AND document_kind=?)`).all(orderId,kind,orderId,kind);
  if (!states.length) return null;
  if (states.every(job => job.state === 'printed')) return 'printed';
  const now = Date.now();
  if (states.some(job => ['queued','sent'].includes(job.state) && job.expires_at > now)) return 'pending';
  return states.every(job => job.state === 'cancelled') ? 'cancelled' : 'failed';
}

class PointError extends Error {
  constructor(retryable,diagnostic) {
    super('Mercado Pago Point no completó la solicitud.');
    this.retryable = retryable;
    this.diagnostic = diagnostic;
  }
}

async function pointRequest(fetchPoint,printer,path,options={}) {
  let response;
  try {
    response = await fetchPoint(api+path,{
      ...options,
      headers:{ Authorization:'Bearer '+printer.accessToken,...options.headers },
      redirect:'error',
      signal:AbortSignal.timeout(5_000)
    });
  } catch {
    throw new PointError(true,'sin respuesta de la API');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const conflict = 'idempotency_key_already_used';
    const keyUsed = data?.code === conflict ||
      (Array.isArray(data?.errors) && data.errors.some(error => error?.code === conflict));
    throw new PointError(response.status >= 500 || [408,429].includes(response.status) || (response.status === 409 && !keyUsed),`API HTTP ${response.status}`);
  }
  return data;
}

export async function processPointPrint(db,printer,{ fetchPoint=fetch, now=Date.now(),testPrint=false }={}) {
  const queue=testPrint?'point_test_jobs':'point_print_jobs';
  const lease = now + leaseLength;
  // An atomic claim and a stable key cover restarts and concurrent workers.
  const job = db.prepare(`UPDATE ${queue} SET next_attempt_at=?
    WHERE id=(SELECT id FROM ${queue} WHERE printer_suffix=? AND state IN ('queued','sent') ORDER BY id LIMIT 1)
      AND next_attempt_at<=? RETURNING *`).get(lease,printer.suffix,now);
  if (!job) return;

  const change = (state,delay=0,action=job.action_id) => db.prepare(`UPDATE ${queue}
    SET state=?,next_attempt_at=?,action_id=? WHERE id=? AND next_attempt_at=?`).run(state,now+delay,action,job.id,lease);
  const fail = (reason) => {
    const result = change('failed');
    if (result.changes) console.warn(`[Point] ${testPrint?'prueba':job.document_kind} #${testPrint?job.id:job.order_id}: ${reason}`);
    return result;
  };
  const wasCancelled = () => testPrint ? false : db.prepare(`SELECT state='cancelled' OR (?='ticket' AND state='preparing') OR EXISTS (
    SELECT 1 FROM point_print_jobs WHERE order_id=? AND document_kind=? AND revision>?
  ) AS cancelled FROM orders WHERE id=?`).get(job.document_kind,job.order_id,job.document_kind,job.revision,job.order_id).cancelled;
  const expired = now >= job.expires_at;
  try {
    if (job.action_id) {
      const path = '/actions/' + encodeURIComponent(job.action_id);
      const action = await pointRequest(fetchPoint,printer,path);
      const state = action?.status;
      if (state === 'processed') return change('printed');
      if (state === 'expired' || state === 'failed' || state === 'canceled') {
        return state === 'canceled' && wasCancelled() ? change('cancelled') : fail(`Point reportó ${state}`);
      }
      if (state === 'created' && (expired || wasCancelled())) {
        await pointRequest(fetchPoint,printer,path+'/cancel',{
          method:'POST',
          headers:{ 'X-Idempotency-Key':'cancel-' + job.request_key }
        });
        return wasCancelled() ? change('cancelled') : fail('venció el plazo sin confirmación de Point');
      }
      return expired ? fail('venció el plazo sin confirmación de Point') : change('sent',pollDelay);
    }
    if (wasCancelled()) return change('cancelled');
    if (expired) return fail('venció en la cola antes de obtener confirmación de envío');

    let terminalId = job.terminal_id;
    if (!terminalId) {
      const result = await pointRequest(fetchPoint,printer,'/list?limit=50&offset=0');
      const terminals = result?.data?.terminals;
      if (!Array.isArray(terminals)) throw new PointError(true,'la API no devolvió una lista de terminales');
      const matching = terminals.filter(terminal => typeof terminal?.id === 'string' && terminal.id.toUpperCase().endsWith(printer.suffix));
      if (matching.length !== 1) throw new PointError(true,'no hay una terminal única para el sufijo configurado');
      if (matching[0].operating_mode !== 'PDV') throw new PointError(true,'la terminal configurada no está en modo PDV');
      terminalId = matching[0].id;
      const saved = db.prepare(`UPDATE ${queue} SET terminal_id=? WHERE id=? AND next_attempt_at=?`)
        .run(terminalId,job.id,lease);
      if (!saved.changes) return;
    }
    if (wasCancelled()) return change('cancelled');
    let content = job.content;
    const placeholder = [contactPlaceholder,legacyContactPlaceholder].find(value=>content.endsWith(value));
    if (placeholder) {
      const order = db.prepare(`SELECT o.channel,o.contact_name,o.phone,o.address,o.delivery_reference,
        z.name AS delivery_zone_name,z.postal_code AS delivery_postal_code FROM orders o
        LEFT JOIN delivery_zones z ON z.id=o.delivery_zone_id AND z.branch_id=o.branch_id WHERE o.id=?`).get(job.order_id);
      content = content.slice(0,-placeholder.length) + contactLines(order,placeholder===legacyContactPlaceholder);
    }
    if(wasCancelled()) return change('cancelled');
    const action = await pointRequest(fetchPoint,printer,'/actions',{
      method:'POST',
      headers:{ 'Content-Type':'application/json','X-Idempotency-Key':job.request_key },
      body:JSON.stringify({
        type:'print',
        external_reference:'western-' + job.request_key,
        config:{ point:{ terminal_id:terminalId,subtype:'custom' } },
        content
      })
    });
    if (typeof action?.id !== 'string' || !action.id) throw new PointError(true,'la API no devolvió un identificador de impresión');
    change('sent',pollDelay,action.id);
  } catch (error) {
    if (!(error instanceof PointError)) throw error;
    if (error.retryable && !expired) change(job.action_id ? 'sent' : 'queued',retryDelay);
    else fail(error.diagnostic);
  }
}

export function startPointPrinter(db,printer) {
  let running;
  const timer = setInterval(() => {
    if (running) return;
    running = processPointPrint(db,printer)
      .then(()=>processPointPrint(db,printer,{testPrint:true}))
      .catch(() => console.error('No se pudo procesar la cola de impresión de Point.'))
      .finally(() => { running = null; });
  },1000);
  return async () => {
    clearInterval(timer);
    await running;
  };
}

export function sampleTicket(settings,zone,number) {
  const time=new Intl.DateTimeFormat('es-MX',{timeZone:zone,dateStyle:'short',timeStyle:'short'}).format(new Date());
  const item={name:'Boneless 500 g · BBQ',quantity:1,price_cents:25000,notes:settings.show_notes?'Salsa aparte':'',diner_number:null};
  return [center('{b}PRUEBA · PEDIDO FICTICIO{/b}'),center(deliveryText(settings.heading)),
    'Prueba #'+number,time,'Atendió: Mesero de prueba','Para recoger',printRule,
    receiptRow('Cant.','Descripción','Importe',9),receiptItem(item,money(25000),9),
    receiptTotals({channel:'pickup',total_cents:25000},25000),center(deliveryText(settings.message)),
    settings.show_contact?'Cliente: Ejemplo de impresión':'',center('PRUEBA · SIN VALOR DE VENTA')].filter(Boolean).join(lineBreak);
}
