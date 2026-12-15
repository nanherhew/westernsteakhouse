import { loadEnvFile } from 'node:process';
import { existsSync } from 'node:fs';
import { configFromEnv } from '../server/config.js';
import { migrate, openDatabase } from '../server/db.js';
import { importWesternMenu } from '../server/western-menu.js';

if (existsSync('.env')) loadEnvFile();
const db = openDatabase(configFromEnv().databasePath);
try {
  migrate(db);
  const result = importWesternMenu(db,{ pricesOnly:process.argv.includes('--precios') });
  console.log(`Carta Western cargada. Platillos nuevos: ${result.added}. Actualizados: ${result.updated}. Opciones nuevas: ${result.variantsAdded}. Actualizadas: ${result.variantsUpdated}.`);
} finally {
  db.close();
}
