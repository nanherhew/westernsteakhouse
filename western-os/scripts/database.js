import { existsSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { configFromEnv } from '../server/config.js';
import { seedIdentity } from '../server/auth.js';
import { copyDatabase, migrate, openDatabase } from '../server/db.js';

if (existsSync('.env'))loadEnvFile();
const config=configFromEnv();
const command=process.argv[2];
const parameters=process.argv.slice(3);
const stamp=new Date().toISOString().replace(/[:.]/g,'-');
function check(db) {
  const results=db.prepare('PRAGMA quick_check').all();
  if(results.some(row=>Object.values(row)[0]!=='ok') || db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('El archivo SQLite tiene errores de integridad.');
}
if(command==='migrate'){
  const db=openDatabase(config.databasePath);
  migrate(db);seedIdentity(db,config);check(db);db.close();
  console.log('Migraciones y verificación de integridad completadas.');
}else if(command==='backup'){
  if(!existsSync(config.databasePath))throw new Error('Inicializa la base de datos antes de respaldarla.');
  const filename=resolve('database/backups','western-'+stamp+'.sqlite');
  const db=openDatabase(config.databasePath);
  try{await copyDatabase(db,filename);}finally{db.close();}
  const copy=openDatabase(filename);
  try{check(copy);}finally{copy.close();}
  console.log('Respaldo verificado en '+filename);
}else if(command==='restore'){
  const [source,verification]=parameters;
  if(!source||!existsSync(source)||verification!=='--server-stopped')throw new Error('Detén Western OS y usa npm run restore -- archivo.sqlite --server-stopped');
  if(resolve(source)===resolve(config.databasePath))throw new Error('Selecciona un archivo de respaldo independiente.');
  const target=resolve(config.databasePath);
  const folder=mkdtempSync(join(dirname(target),'.restore-'));
  try{
    const candidate=join(folder,'candidate.sqlite');
    const db=openDatabase(source);
    try{check(db);await copyDatabase(db,candidate);}finally{db.close();}
    const restored=openDatabase(candidate);
    try{migrate(restored);check(restored);restored.exec('DELETE FROM sessions; DELETE FROM login_challenges;');}finally{restored.close();}
    if(existsSync(target)){
      const current=openDatabase(target);
      try{await copyDatabase(current,resolve('database/backups',basename(target,'.sqlite')+'-before-restore-'+stamp+'.sqlite'));}
      finally{current.close();}
    }
    for(const suffix of ['-wal','-shm'])rmSync(target+suffix,{force:true});
    renameSync(candidate,target);
    console.log('Base de datos restaurada. Las sesiones anteriores se invalidaron.');
  }finally{rmSync(folder,{recursive:true,force:true});}
}else throw new Error('Usa migrate, backup o restore.');
