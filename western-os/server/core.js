import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const token = () => randomBytes(32).toString('base64url');
export const digest = value => createHash('sha256').update(value).digest('hex');
export const label = (max = 120) => z.string().trim().min(1).max(max);
export const text = (max = 500) => z.string().trim().max(max).default('');
export const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const pathId = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const cents = z.number().int().min(0).max(100_000_000);
export const quantity = z.number().positive().max(1_000_000);
export const bps = z.number().int().min(0).max(9999);
export const day = z.iso.date();
export const versioned = { version: id };
export const pageQuery = z.object({
  q: z.string().trim().max(100).default(''),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25)
});
export function localDay(zone, date = new Date()) {
  const parts = new Intl.DateTimeFormat('en', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const find = kind => parts.find(part => part.type === kind).value;
  return [find('year'), find('month'), find('day')].join('-');
}
export function found(value) {
  if (!value) throw new HttpError(404, 'Registro no encontrado.');
  return value;
}
export function changed(result) {
  if (result.changes !== 1) throw new HttpError(409, 'El registro cambió. Actualiza la vista e inténtalo de nuevo.');
}
export function body(schema, req) {
  return schema.parse(req.body);
}
export function requirePermission(permission) {
  return (req, res, next) => {
    if (!req.user) return next(new HttpError(401, 'Inicia sesión para continuar.'));
    if (!req.user.permissions.includes(permission)) return next(new HttpError(403, 'Tu cuenta no tiene permiso para realizar esta acción.'));
    next();
  };
}
