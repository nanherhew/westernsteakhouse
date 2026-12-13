import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import test from 'node:test';
import { promisify } from 'node:util';

const run = promisify(execFile);

test('el arranque informa si el puerto pertenece a otro proceso', async t => {
  const occupied = createServer().listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => occupied.close(resolve)));
  await once(occupied, 'listening');
  const port = occupied.address().port;

  await assert.rejects(run(process.execPath, ['server/index.js'], {
    cwd: new URL('../', import.meta.url),
    timeout: 5000,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      HOST: '127.0.0.1',
      PORT: String(port),
      APP_URL: 'http://127.0.0.1:' + port,
      DATABASE_PATH: ':memory:',
      GOOGLE_CLIENT_ID: '',
      SESSION_SECRET: '',
      OWNER_EMAIL: ''
    }
  }), error => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, new RegExp('El puerto ' + port + ' ya está ocupado'));
    assert.doesNotMatch(error.stdout, /Western OS listo/);
    return true;
  });
});
