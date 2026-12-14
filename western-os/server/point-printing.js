import { randomUUID } from 'node:crypto';

const api = 'https://api.mercadopago.com/terminals/v1';
const channels = { pickup:'Para recoger', delivery:'Domicilio', 'dine-in':'En restaurante', event:'Evento' };
const printWindow = 10 * 60_000;
const leaseLength = 30_000;
const retryDelay = 5_000;
const pollDelay = 2_000;
const lineBreak = '{br}';
const contactPlaceholder = '{contact}';

function printable(value) {
  return String(value ?? '').replaceAll('{','(').replaceAll('}',')').replace(/[\s\p{Cc}]+/gu,' ').trim();
}

function contactLines(order) {
  const name = printable(order.contact_name);
  const phone = printable(order.phone);
  const address = printable(order.address);
  return [
    name && 'A nombre de: ' + name,
    phone && 'Teléfono: ' + phone,
    address && 'Dirección: ' + address
  ].filter(Boolean).map(line => line + lineBreak).join('');
}

function ticketParts(db,order,user,zone,now) {
  const time = new Intl.DateTimeFormat('es-MX',{ hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:zone }).format(now);
  const acceptedBy = printable(user.name);
  const attendant = printable(order.attendant_name);
  const header = [
    '{center}{b}WESTERN STEAK HOUSE{/b}{/center}',
    '{b}Comanda #' + order.id + '{/b}',
    channels[order.channel],
    'Aceptado a las ' + time + (acceptedBy ? ' / ' + acceptedBy : ''),
    attendant && attendant!==acceptedBy ? 'Mesero: ' + attendant : ''
  ].filter(Boolean).join(lineBreak) + lineBreak;
  const textBlocks = db.prepare('SELECT name,quantity,notes FROM order_items WHERE order_id=? ORDER BY id').all(order.id)
    .map(item => '{b}' + item.quantity + ' x ' + printable(item.name) + '{/b}' + lineBreak +
      (item.notes ? '  Nota: ' + printable(item.notes) + lineBreak : ''));

  const parts = [];
  let body = '';
  // Leave room for the part label in long orders.
  const bodyLimit = 4096 - header.length - 32;
  for (const block of textBlocks) {
    if (body && body.length + block.length > bodyLimit) {
      parts.push(body);
      body = '';
    }
    body += block;
  }
  const contact = contactLines(order);
  if (body.length + contact.length > bodyLimit) {
    parts.push(body);
    body = '';
  }
  // Keep contact information in the order record and read it before sending the last part.
  parts.push(body + (contact ? contactPlaceholder : ''));
  return parts.map((part,index) => header +
    (parts.length > 1 ? 'Parte ' + (index + 1) + '/' + parts.length + lineBreak : '') +
    part);
}

export function enqueuePointPrint(db,config,order,user,now=Date.now()) {
  if (!config.pointPrinter || order.branch_id !== 1) return;
  const save = db.prepare(`INSERT INTO point_print_jobs(order_id,part,printer_suffix,content,request_key,next_attempt_at,expires_at)
    VALUES (?,?,?,?,?,?,?)`);
  ticketParts(db,order,user,config.zone,now).forEach((content,index) => {
    save.run(order.id,index+1,config.pointPrinter.suffix,content,randomUUID(),now,now+printWindow);
  });
}

export function pointPrintStatus(db,orderId) {
  const states = db.prepare('SELECT state,expires_at FROM point_print_jobs WHERE order_id=?').all(orderId);
  if (!states.length) return null;
  if (states.every(job => job.state === 'printed')) return 'printed';
  const now = Date.now();
  if (states.some(job => ['queued','sent'].includes(job.state) && job.expires_at > now)) return 'pending';
  return states.every(job => job.state === 'cancelled') ? 'cancelled' : 'failed';
}

class PointError extends Error {
  constructor(retryable) {
    super('Mercado Pago Point no completó la solicitud.');
    this.retryable = retryable;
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
    throw new PointError(true);
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const conflict = 'idempotency_key_already_used';
    const keyUsed = data?.code === conflict ||
      (Array.isArray(data?.errors) && data.errors.some(error => error?.code === conflict));
    throw new PointError(response.status >= 500 || [408,429].includes(response.status) || (response.status === 409 && !keyUsed));
  }
  return data;
}

export async function processPointPrint(db,printer,{ fetchPoint=fetch, now=Date.now() }={}) {
  const lease = now + leaseLength;
  // An atomic claim and a stable key cover restarts and concurrent workers.
  const job = db.prepare(`UPDATE point_print_jobs SET next_attempt_at=?
    WHERE id=(SELECT id FROM point_print_jobs WHERE printer_suffix=? AND state IN ('queued','sent') ORDER BY id LIMIT 1)
      AND next_attempt_at<=? RETURNING *`).get(lease,printer.suffix,now);
  if (!job) return;

  const change = (state,delay=0,action=job.action_id) => db.prepare(`UPDATE point_print_jobs
    SET state=?,next_attempt_at=?,action_id=? WHERE id=? AND next_attempt_at=?`).run(state,now+delay,action,job.id,lease);
  const wasCancelled = () => db.prepare("SELECT state='cancelled' AS cancelled FROM orders WHERE id=?").get(job.order_id).cancelled;
  const expired = now >= job.expires_at;
  try {
    if (job.action_id) {
      const path = '/actions/' + encodeURIComponent(job.action_id);
      const action = await pointRequest(fetchPoint,printer,path);
      const state = action?.status;
      if (state === 'processed') return change('printed');
      if (state === 'failed' || state === 'canceled') return change(state === 'canceled' && wasCancelled() ? 'cancelled' : 'failed');
      if (state === 'created' && (expired || wasCancelled())) {
        await pointRequest(fetchPoint,printer,path+'/cancel',{
          method:'POST',
          headers:{ 'X-Idempotency-Key':'cancel-' + job.request_key }
        });
        return change(wasCancelled() ? 'cancelled' : 'failed');
      }
      return expired ? change('failed') : change('sent',pollDelay);
    }
    if (wasCancelled()) return change('cancelled');
    if (expired) return change('failed');

    let terminalId = job.terminal_id;
    if (!terminalId) {
      const result = await pointRequest(fetchPoint,printer,'/list?limit=50&offset=0');
      const terminals = result?.data?.terminals;
      if (!Array.isArray(terminals)) throw new PointError(true);
      const matching = terminals.filter(terminal => typeof terminal?.id === 'string' && terminal.id.toUpperCase().endsWith(printer.suffix));
      if (matching.length !== 1 || matching[0].operating_mode !== 'PDV') throw new PointError(true);
      terminalId = matching[0].id;
      const saved = db.prepare('UPDATE point_print_jobs SET terminal_id=? WHERE id=? AND next_attempt_at=?')
        .run(terminalId,job.id,lease);
      if (!saved.changes) return;
    }
    if (wasCancelled()) return change('cancelled');
    let content = job.content;
    if (content.endsWith(contactPlaceholder)) {
      const order = db.prepare('SELECT contact_name,phone,address FROM orders WHERE id=?').get(job.order_id);
      content = content.slice(0,-contactPlaceholder.length) + contactLines(order);
    }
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
    if (typeof action?.id !== 'string' || !action.id) throw new PointError(true);
    change('sent',pollDelay,action.id);
  } catch (error) {
    if (!(error instanceof PointError)) throw error;
    if (error.retryable && !expired) change(job.action_id ? 'sent' : 'queued',retryDelay);
    else change('failed');
  }
}

export function startPointPrinter(db,printer) {
  let running;
  const timer = setInterval(() => {
    if (running) return;
    running = processPointPrint(db,printer)
      .catch(() => console.error('No se pudo procesar la cola de impresión de Point.'))
      .finally(() => { running = null; });
  },1000);
  return async () => {
    clearInterval(timer);
    await running;
  };
}
