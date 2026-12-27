import { createHmac, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { OAuth2Client } from 'google-auth-library';
import { z } from 'zod';
import { audit, transaction } from './db.js';
import { digest, found, HttpError, pathId, requirePermission, token } from './core.js';
import { createIpRateLimiter } from './rate-limit.js';

const catalog = {
  'dashboard.read': 'Panel general', 'costs.read': 'Consultar costos', 'costs.write': 'Editar ingredientes y recetas',
  'supply.manage': 'Registrar compras y proveedores', 'inventory.read': 'Consultar inventario',
  'inventory.adjust': 'Ajustar inventario', 'menu.manage': 'Publicar menú y precios',
  'orders.manage': 'Administrar pedidos', 'orders.pay': 'Cobrar y cerrar caja', 'orders.refund':'Registrar devoluciones', 'kitchen.manage': 'Gestionar cocina',
  'finance.manage': 'Administrar finanzas', 'events.manage': 'Gestionar reservaciones',
  'contact.manage': 'Gestionar consultas', 'settings.manage': 'Configurar sucursal',
  'customers.manage': 'Gestionar clientes', 'loyalty.manage': 'Operar tarjetas de lealtad', 'loyalty.configure': 'Configurar reglas y recompensas',
  'users.manage': 'Administrar accesos', 'audit.read': 'Consultar auditoría'
};
const roles = {
  owner: ['Propietario', Object.keys(catalog)],
  manager: ['Gerente', ['dashboard.read','costs.read','supply.manage','inventory.read','inventory.adjust','menu.manage','orders.manage','orders.pay','orders.refund','kitchen.manage','events.manage','contact.manage','settings.manage','customers.manage','loyalty.manage']],
  cashier: ['Cajero', ['dashboard.read','orders.manage','orders.pay']],
  waiter: ['Mesero', ['dashboard.read','orders.manage']],
  kitchen: ['Cocina', ['dashboard.read','kitchen.manage']],
  supply: ['Compras e inventario', ['dashboard.read','supply.manage','inventory.read','inventory.adjust','costs.read']],
  finance: ['Finanzas', ['dashboard.read','finance.manage','audit.read']],
  marketing: ['Marketing', ['dashboard.read','menu.manage','contact.manage']],
  people: ['Recursos humanos', ['dashboard.read']],
  driver: ['Repartidor', ['dashboard.read']]
};
const emailSchema = z.email().max(254).transform(email => email.toLowerCase());
const externalSub = z.string().regex(/^\d{10,40}$/);
const halfDay = 12 * 60 * 60 * 1000;
const challengeLife = 5 * 60 * 1000;

export function seedIdentity(db, config) {
  transaction(db, () => {
    const addRole = db.prepare('INSERT OR IGNORE INTO roles(id,name,builtin) VALUES (?,?,1)');
    const addPermission = db.prepare('INSERT OR IGNORE INTO role_permissions VALUES (?,?)');
    for (const [key, [name, permissions]] of Object.entries(roles)) {
      addRole.run(key, name);
      for (const permission of permissions) addPermission.run(key, permission);
    }
    if (!config.ownerEmail) return;
    const email = emailSchema.parse(config.ownerEmail);
    const sub = config.ownerSub ? externalSub.parse(config.ownerSub) : null;
    // Bootstrap only when the database has never had a proprietor.
    if (db.prepare("SELECT 1 FROM user_roles WHERE role_id='owner'").get()) return;
    const result = db.prepare('INSERT INTO users(email,expected_sub,branch_id) VALUES (?,?,1)').run(email, sub);
    db.prepare("INSERT INTO user_roles VALUES (?,'owner')").run(result.lastInsertRowid);
    audit(db, null, 'bootstrap', 'user', result.lastInsertRowid);
  });
}

function cookieName(config, suffix) {
  return (config.secure ? '__Host-' : '') + 'western_' + suffix;
}
const cookieOptions = config => ({ httpOnly: true, secure: config.secure, sameSite: 'lax', path: '/' });
function equal(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}
function seal(config, value) {
  return value + '.' + createHmac('sha256', config.secret).update(value).digest('base64url');
}
function readCookie(req, config, suffix) {
  if (!config.secret) return null;
  const name = cookieName(config, suffix) + '=';
  const raw = (req.get('cookie') || '').split(';').map(part => part.trim()).find(part => part.startsWith(name))?.slice(name.length);
  const value = raw?.split('.')[0];
  return value && /^[\w-]{43}$/.test(value) && equal(raw, seal(config, value)) ? value : null;
}
function putCookie(res, config, suffix, value, maxAge) {
  res.cookie(cookieName(config, suffix), seal(config, value), { ...cookieOptions(config), maxAge });
}
function userRoles(db, userId) {
  return db.prepare('SELECT role_id FROM user_roles WHERE user_id=? ORDER BY role_id').all(userId).map(row => row.role_id);
}

export function sessionMiddleware(db, config) {
  const load = db.prepare(`SELECT u.id,u.email,u.name,u.branch_id,s.csrf FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.token_hash=? AND s.expires_at>? AND u.active=1 AND u.removed_at IS NULL`);
  const permissions = db.prepare(`SELECT DISTINCT p.permission FROM user_roles r JOIN role_permissions p ON p.role_id=r.role_id WHERE r.user_id=?`);
  return (req, res, next) => {
    const value = readCookie(req, config, 'session');
    if (value) {
      req.sessionHash = digest(value);
      const user = load.get(req.sessionHash, Date.now());
      if (user) {
        req.user = { ...user, roles: userRoles(db, user.id), permissions: permissions.all(user.id).map(row => row.permission) };
      }
    }
    next();
  };
}

export function sameOrigin(config) {
  return (req, res, next) => {
    if (['GET','HEAD','OPTIONS'].includes(req.method)) return next();
    const origin = req.get('origin');
    // A Codespaces proxy can change Origin. Cross-origin browser requests
    // cannot supply this app header without a CORS preflight.
    const fetchSite = req.get('sec-fetch-site');
    const fromCodespaceBrowser = config.useCodespaceProxyAddress &&
      (!fetchSite || fetchSite === 'same-origin') &&
      req.get('x-western-origin') === config.origin;
    if (origin !== config.origin && !fromCodespaceBrowser) {
      if (!origin || origin === 'null') {
        return next(new HttpError(403, 'El servidor no recibió el origen del navegador. Abre el enlace de Western OS en una pestaña normal.'));
      }
      return next(new HttpError(403, 'El origen de la solicitud no coincide con APP_URL. La dirección configurada es ' + config.origin + '.'));
    }
    if (!req.is('application/json')) {
      return next(new HttpError(403, 'La solicitud llegó sin el formato JSON esperado. Recarga la página e inténtalo de nuevo.'));
    }
    next();
  };
}
export function protectWrite(req, res, next) {
  if (['GET','HEAD','OPTIONS'].includes(req.method)) return next();
  if (!req.user) return next(new HttpError(401, 'Inicia sesión para continuar.'));
  if (!equal(req.get('x-csrf-token'), req.user.csrf)) return next(new HttpError(403, 'La sesión de este formulario cambió. Actualiza la página.'));
  next();
}

function publicUser(user) {
  return { id: user.id, email: user.email, name: user.name, branchId: user.branch_id, csrf: user.csrf, roles: user.roles, permissions: user.permissions };
}

export function authRouter(db, config, verify) {
  const router = Router();
  const client = new OAuth2Client(config.googleId);
  const verifyToken = verify || (async credential => {
    const ticket = await client.verifyIdToken({ idToken: credential, audience: config.googleId });
    return ticket.getPayload();
  });
  const loginLimit = createIpRateLimiter(config, {
    windowMs: 10 * 60 * 1000,
    limit: 35,
    message: { error: 'Demasiados intentos. Vuelve a intentar en unos minutos.' }
  });
  router.get('/challenge', loginLimit, (req, res) => {
    if (!config.googleId) return res.json({ configured: false });
    if (req.get('sec-fetch-site') === 'cross-site') throw new HttpError(403, 'Solicitud de acceso no válida.');
    const challenge = token();
    const nonce = token();
    db.prepare('DELETE FROM login_challenges WHERE expires_at<=?').run(Date.now());
    db.prepare('INSERT INTO login_challenges VALUES (?,?,?)').run(digest(challenge), nonce, Date.now() + challengeLife);
    putCookie(res, config, 'challenge', challenge, challengeLife);
    res.json({ configured: true, clientId: config.googleId, nonce, origin: config.origin });
  });
  router.post('/google', loginLimit, async (req, res) => {
    if (!config.googleId) throw new HttpError(503, 'El acceso de Google está pendiente de configuración.');
    const { credential } = z.object({ credential: z.string().min(12).max(12000) }).parse(req.body);
    const challenge = readCookie(req, config, 'challenge');
    if (!challenge) throw new HttpError(401, 'La solicitud de acceso venció. Actualiza la página.');
    const attempt = db.prepare('DELETE FROM login_challenges WHERE token_hash=? AND expires_at>? RETURNING nonce').get(digest(challenge), Date.now());
    res.clearCookie(cookieName(config, 'challenge'), cookieOptions(config));
    if (!attempt) throw new HttpError(401, 'La solicitud de acceso venció. Actualiza la página.');
    let identity;
    try {
      identity = await verifyToken(credential);
    } catch {
      audit(db, null, 'google-sign-in', 'session', null, null, 'invalid-token');
      throw new HttpError(401, 'Google no pudo validar este acceso. Vuelve a intentar.');
    }
    const normalized = emailSchema.safeParse(identity?.email);
    const subject = externalSub.safeParse(identity?.sub);
    if (!equal(identity?.nonce, attempt.nonce) || identity?.email_verified !== true || !normalized.success || !subject.success) {
      audit(db, null, 'google-sign-in', 'session', null, null, 'invalid-identity');
      throw new HttpError(401, 'No fue posible verificar esta identidad.');
    }
    const current = token();
    const now = Date.now();
    const result = transaction(db, () => {
      const user = db.prepare('SELECT * FROM users WHERE email=? AND removed_at IS NULL').get(normalized.data);
      const authoritativeEmail = normalized.data.endsWith('@gmail.com') ||
        (typeof identity.hd === 'string' && identity.hd.toLowerCase() === normalized.data.split('@').at(-1));
      if (!user?.active || (user.google_sub && user.google_sub !== subject.data) ||
          (user.expected_sub && user.expected_sub !== subject.data) ||
          (!user.google_sub && !user.expected_sub && !authoritativeEmail) ||
          db.prepare('SELECT 1 FROM users WHERE id<>? AND (google_sub=? OR expected_sub=?)').get(user?.id ?? 0, subject.data, subject.data)) {
        audit(db, null, 'google-sign-in', 'session', null, null, 'denied');
        return false;
      }
      db.prepare('UPDATE users SET google_sub=?, name=?, last_login=CURRENT_TIMESTAMP WHERE id=?')
        .run(subject.data, typeof identity.name === 'string' ? identity.name.slice(0,120) : '', user.id);
      db.prepare('DELETE FROM sessions WHERE expires_at<=? OR token_hash=?').run(now, req.sessionHash ?? '');
      db.prepare('INSERT INTO sessions VALUES (?,?,?,?)').run(digest(current), user.id, token(), now + halfDay);
      audit(db, user, 'google-sign-in', 'session');
      return true;
    });
    if (!result) throw new HttpError(403, 'Acceso restringido. Usa una cuenta autorizada por Western Steakhouse.');
    putCookie(res, config, 'session', current, halfDay);
    res.json({ redirect: '/admin' });
  });
  router.get('/me', (req, res) => {
    if (!req.user) throw new HttpError(401, 'Tu sesión ha terminado. Vuelve a iniciar sesión.');
    res.json(publicUser(req.user));
  });
  router.post('/logout', protectWrite, (req, res) => {
    transaction(db, () => {
      db.prepare('DELETE FROM sessions WHERE token_hash=?').run(req.sessionHash);
      audit(db, req.user, 'logout', 'session');
    });
    res.clearCookie(cookieName(config, 'session'), cookieOptions(config)).sendStatus(204);
  });
  return router;
}

const roleId = z.string().regex(/^[a-z][a-z0-9-]{1,39}$/);
const assignment = z.array(roleId).min(1).max(12).refine(values => new Set(values).size === values.length);
const account = z.object({ email: emailSchema, roles: assignment, expectedSub: externalSub.nullable().default(null) });

export function accessRouter(db) {
  const router = Router();
  router.use(requirePermission('users.manage'), (req, res, next) => {
    if (!req.user.roles.includes('owner')) throw new HttpError(403, 'Esta operación pertenece al propietario.');
    next();
  });
  const getRoles = () => db.prepare('SELECT * FROM roles ORDER BY builtin DESC,name').all().map(role => ({
    ...role, permissions: db.prepare('SELECT permission FROM role_permissions WHERE role_id=? ORDER BY permission').all(role.id).map(row => row.permission)
  }));
  const updateRoles = (userId, newRoles) => {
    for (const role of newRoles) {
      if (!db.prepare('SELECT 1 FROM roles WHERE id=?').get(role)) throw new HttpError(422,'Selecciona roles válidos.');
    }
    db.prepare('DELETE FROM user_roles WHERE user_id=?').run(userId);
    const insert = db.prepare('INSERT INTO user_roles VALUES (?,?)');
    for (const role of newRoles) insert.run(userId, role);
  };
  const findAccount = db.prepare('SELECT id,active,removed_at FROM users WHERE id=? AND branch_id=? AND system_account=0');
  const accountFor = (branch,userId)=>{
    const target = findAccount.get(userId,branch);
    return found(target?.removed_at===null ? target : null);
  };
  function keepAnOwner(branch,target) {
    if (!target.active || !userRoles(db,target.id).includes('owner')) return;
    const another = db.prepare(`SELECT 1 FROM users u JOIN user_roles r ON r.user_id=u.id
      WHERE u.active=1 AND u.google_sub IS NOT NULL AND r.role_id='owner' AND u.id<>? AND u.branch_id=?`).get(target.id,branch);
    if (!another) throw new HttpError(409,'Debe permanecer activo al menos un propietario con identidad vinculada.');
  }
  router.get('/users', (req,res) => {
    const rows = db.prepare(`SELECT id,email,name,active,google_sub IS NOT NULL AS linked,last_login,created_at FROM users
      WHERE branch_id=? AND system_account=0 AND removed_at IS NULL ORDER BY email`).all(req.user.branch_id);
    res.json(rows.map(row => ({ ...row, roles: userRoles(db, row.id) })));
  });
  router.get('/roles', (_req,res) => res.json({ roles: getRoles(), permissions: catalog }));
  router.post('/roles', (req,res) => {
    const role = z.object({ id: roleId, name: z.string().trim().min(2).max(80),
      permissions: z.array(z.enum(Object.keys(catalog).filter(key => key !== 'users.manage'))).min(1).max(20)
    }).parse(req.body);
    transaction(db, () => {
      db.prepare('INSERT INTO roles(id,name) VALUES (?,?)').run(role.id, role.name);
      for (const permission of new Set(role.permissions)) db.prepare('INSERT INTO role_permissions VALUES (?,?)').run(role.id,permission);
      audit(db,req.user,'create','role',role.id,{ permissions: role.permissions });
    });
    res.status(201).json(role);
  });
  router.post('/users', (req,res) => {
    const value = account.parse(req.body);
    const userId = transaction(db, () => {
      const result = db.prepare('INSERT INTO users(email,expected_sub,branch_id) VALUES (?,?,?)').run(value.email,value.expectedSub,req.user.branch_id);
      updateRoles(result.lastInsertRowid, value.roles);
      audit(db,req.user,'authorize','user',result.lastInsertRowid,{ roles: value.roles });
      return result.lastInsertRowid;
    });
    res.status(201).json({ id: userId });
  });
  router.patch('/users/:id', (req,res) => {
    const userId = pathId.parse(req.params.id);
    const value = z.object({ roles: assignment, active: z.boolean() }).parse(req.body);
    transaction(db, () => {
      const target = accountFor(req.user.branch_id,userId);
      if (!value.active || !value.roles.includes('owner')) keepAnOwner(req.user.branch_id,target);
      updateRoles(userId,value.roles);
      db.prepare('UPDATE users SET active=? WHERE id=?').run(Number(value.active),userId);
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(userId);
      audit(db,req.user,'update','user',userId,{ active:value.active, roles:value.roles });
    });
    res.sendStatus(204);
  });
  router.delete('/users/:id',(req,res)=>{
    const userId=pathId.parse(req.params.id);
    transaction(db,()=>{
      const target=found(findAccount.get(userId,req.user.branch_id));
      if (target.removed_at) return;
      keepAnOwner(req.user.branch_id,target);
      // Historical transactions still reference this ID. Remove the sign-in identity and permissions.
      db.prepare(`UPDATE users SET active=0,removed_at=CURRENT_TIMESTAMP,name='Cuenta eliminada',
        email=lower(hex(randomblob(16)))||'@cuenta-eliminada.western.invalid',google_sub=NULL,expected_sub=NULL,last_login=NULL WHERE id=?`).run(userId);
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(userId);
      db.prepare('DELETE FROM user_roles WHERE user_id=?').run(userId);
      audit(db,req.user,'remove-authorization','user',userId);
    });
    res.sendStatus(204);
  });
  router.post('/users/:id/revoke-sessions', (req,res) => {
    const userId = pathId.parse(req.params.id);
    transaction(db, () => {
      accountFor(req.user.branch_id,userId);
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(userId);
      audit(db,req.user,'revoke-sessions','user',userId);
    });
    res.sendStatus(204);
  });
  return router;
}
