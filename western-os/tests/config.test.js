import assert from 'node:assert/strict';
import test from 'node:test';
import { codespaceOrigin, configFromEnv } from '../server/config.js';
import { harness } from './harness.js';

const codespace = {
  CODESPACES: 'true',
  CODESPACE_NAME: 'western-test',
  GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: 'app.github.dev'
};

test('Codespaces usa el origen HTTPS del puerto reenviado si no hay uno explícito', () => {
  const conf = configFromEnv(codespace);
  assert.equal(conf.origin, 'https://western-test-3000.app.github.dev');
  assert.equal(conf.secure, true);
  assert.equal(conf.host, '0.0.0.0');
  assert.equal(conf.useCodespaceProxyAddress, true);
  assert.equal(codespaceOrigin({ ...codespace, PORT: '4000' }), 'https://western-test-4000.app.github.dev');
});

test('el origen explícito tiene prioridad y el desarrollo local conserva localhost', () => {
  const conf = configFromEnv({ ...codespace, APP_URL: 'https://western.example.com' });
  assert.equal(conf.origin, 'https://western.example.com');
  assert.equal(conf.useCodespaceProxyAddress, false);
  assert.equal(configFromEnv({ ...codespace, NODE_ENV: 'production' }).useCodespaceProxyAddress, false);
  assert.equal(configFromEnv({ ...codespace, TRUST_PROXY_HOPS: '1' }).useCodespaceProxyAddress, false);
  assert.equal(configFromEnv({}).origin, 'http://localhost:3000');
  assert.equal(codespaceOrigin({ ...codespace, GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: 'app.github.dev/a' }), null);
});

test('el reenvío de Codespaces conserva el límite de acceso por conexión', async t => {
  const app = await harness({ ...codespace, APP_URL: codespaceOrigin(codespace) });
  t.after(app.close);
  const loggedError = t.mock.method(console, 'error', () => {});
  const withForwardedAddress = { headers: { 'X-Forwarded-For': '192.0.2.10' } };
  assert.equal((await fetch(app.origin + '/api/public/menu', withForwardedAddress)).status, 200);
  for (let attempt = 0; attempt < 35; attempt++) {
    const reply = await fetch(app.origin + '/api/auth/challenge', withForwardedAddress);
    assert.equal(reply.status, 200);
    await reply.json();
  }
  const last = await fetch(app.origin + '/api/auth/challenge', withForwardedAddress);
  assert.equal(last.status, 429);
  assert.equal(loggedError.mock.callCount(), 0);
});

test('el acceso distingue un origen ausente, una dirección diferente y un formato incorrecto', async t => {
  const app = await harness();
  t.after(app.close);
  const send = async headers => {
    const response = await fetch(app.origin + '/api/auth/google', { method: 'POST', headers, body: '{}' });
    return { status: response.status, body: await response.json() };
  };
  const json = { 'Content-Type': 'application/json' };
  const missing = await send(json);
  assert.equal(missing.status, 403);
  assert.match(missing.body.error, /no recibió el origen/);
  const mismatch = await send({ ...json, Origin: 'https://other.example.com' });
  assert.equal(mismatch.status, 403);
  assert.match(mismatch.body.error, /no coincide con APP_URL/);
  const wrongFormat = await send({ Origin: app.origin, 'Content-Type': 'text/plain' });
  assert.equal(wrongFormat.status, 403);
  assert.match(wrongFormat.body.error, /sin el formato JSON/);
  assert.equal((await send({ ...json, Origin: app.origin })).status, 422);
});

test('en Codespaces solo el navegador del propio sitio puede suplir el origen de un proxy', async t => {
  const origin = codespaceOrigin(codespace);
  const app = await harness({ ...codespace, APP_URL: origin });
  const production = await harness({ ...codespace, APP_URL: origin, NODE_ENV: 'production' });
  t.after(app.close);
  t.after(production.close);

  const accepted = { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin', 'X-Western-Origin': origin };
  const send = (runtime, headers) => fetch(runtime.origin + '/api/auth/google', { method: 'POST', headers, body: '{}' });
  const rewritten = { ...accepted, Origin: 'http://127.0.0.1:3000' };
  assert.equal((await send(app, rewritten)).status, 422);
  assert.equal((await send(app, accepted)).status, 422);
  assert.equal((await send(app, { ...accepted, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await send(app, { ...accepted, 'Sec-Fetch-Site': 'same-site' })).status, 403);
  assert.equal((await send(app, { ...accepted, 'X-Western-Origin': 'https://other.example.com' })).status, 403);
  assert.equal((await send(app, { ...accepted, 'Content-Type': 'text/plain' })).status, 403);
  assert.equal((await send(app, { 'Content-Type': 'application/json', 'X-Western-Origin': origin })).status, 422);
  assert.equal((await send(app, { 'Content-Type': 'application/json' })).status, 403);
  assert.equal((await send(production, rewritten)).status, 403);

  const externalPreflight = await fetch(app.origin + '/api/auth/google', {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://other.example.com',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type,x-western-origin'
    }
  });
  assert.equal(externalPreflight.headers.get('access-control-allow-origin'), null);
});
