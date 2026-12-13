import { resolve } from 'node:path';

export function codespaceOrigin(env = process.env, port = Number(env.PORT || 3000)) {
  const name = env.CODESPACE_NAME || '';
  const domain = env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN || '';
  if (env.CODESPACES !== 'true' || !/^[a-z0-9-]+$/i.test(name) ||
      !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(domain) || !Number.isInteger(port) || port < 1 || port > 65535) {
    return null;
  }
  return `https://${name}-${port}.${domain}`;
}

export function configFromEnv(env = process.env) {
  const forwardedOrigin = codespaceOrigin(env);
  const appURL = new URL(env.APP_URL || forwardedOrigin || 'http://localhost:3000');
  const production = env.NODE_ENV === 'production';
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(appURL.hostname);
  if (appURL.username || appURL.password || appURL.pathname !== '/' || appURL.search || appURL.hash ||
      !['http:', 'https:'].includes(appURL.protocol) || (appURL.protocol === 'http:' && (!local || production))) {
    throw new Error('APP_URL debe ser un origen HTTPS o localhost para desarrollo.');
  }
  const secret = env.SESSION_SECRET || '';
  const googleId = env.GOOGLE_CLIENT_ID || '';
  if (secret && secret.length < 32) throw new Error('SESSION_SECRET debe tener al menos 32 caracteres.');
  if (googleId && (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(googleId) || !secret)) {
    throw new Error('Configura GOOGLE_CLIENT_ID y un SESSION_SECRET válido.');
  }
  const databasePath = env.DATABASE_PATH || './database/western.sqlite';
  const publicPaths = [resolve('public'), resolve('private')];
  if (publicPaths.some(path => resolve(databasePath) === path || resolve(databasePath).startsWith(path + '/'))) {
    throw new Error('DATABASE_PATH debe estar fuera de los archivos servidos.');
  }
  const zone = env.BRANCH_TIME_ZONE || 'America/Mexico_City';
  new Intl.DateTimeFormat('es-MX', { timeZone: zone });
  const trustProxy = Number(env.TRUST_PROXY_HOPS || 0);
  if (!Number.isInteger(trustProxy) || trustProxy < 0 || trustProxy > 10) throw new Error('TRUST_PROXY_HOPS inválido.');
  const pointToken = (env.MERCADO_PAGO_POINT_ACCESS_TOKEN || '').trim();
  const pointSuffix = (env.MERCADO_PAGO_POINT_TERMINAL_SUFFIX || '').trim().toUpperCase();
  if (pointSuffix && !/^[A-Z0-9]{4,32}$/.test(pointSuffix)) {
    throw new Error('MERCADO_PAGO_POINT_TERMINAL_SUFFIX debe contener al menos cuatro letras o números del número de serie.');
  }
  return {
    origin: appURL.origin, port: Number(env.PORT || 3000), host: env.HOST || '0.0.0.0',
    secure: appURL.protocol === 'https:', production, secret, googleId, trustProxy,
    useCodespaceProxyAddress: !production && trustProxy === 0 && appURL.origin === forwardedOrigin,
    ownerEmail: (env.OWNER_EMAIL || '').trim().toLowerCase(),
    ownerSub: (env.OWNER_GOOGLE_SUB || '').trim(),
    databasePath, zone, ocrEnabled: env.OCR_ENABLED === '1', ocrLanguage: env.OCR_LANGUAGE === 'spa' ? 'spa' : 'eng',
    pointPrinter: pointToken && pointSuffix ? { accessToken:pointToken,suffix:pointSuffix } : null
  };
}
