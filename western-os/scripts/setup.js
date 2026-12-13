import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { codespaceOrigin, configFromEnv } from '../server/config.js';
import { migrate, openDatabase } from '../server/db.js';
import { seedIdentity } from '../server/auth.js';

if (!existsSync('.env')) {
  const origin = process.env.APP_URL || codespaceOrigin() || 'http://localhost:3000';
  const settings = readFileSync('.env.example','utf8')
    .replace(/^APP_URL=.*$/m, () => 'APP_URL=' + origin)
    .replace(/^SESSION_SECRET=$/m, 'SESSION_SECRET=' + randomBytes(48).toString('base64url'));
  writeFileSync('.env',settings,{ mode:0o600,flag:'wx' });
  console.log('Archivo .env creado con un secreto de sesión nuevo.');
}
loadEnvFile();
const config=configFromEnv();
const db=openDatabase(config.databasePath);
migrate(db);
seedIdentity(db,config);
db.close();
console.log('Base de datos inicializada. Edita .env para configurar el acceso de Google.');
