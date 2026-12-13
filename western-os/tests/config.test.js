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
