import { createApp } from './app.js';
import { seedIdentity } from './auth.js';
import { configFromEnv } from './config.js';
import { migrate, openDatabase } from './db.js';

const config=configFromEnv();
const db=openDatabase(config.databasePath);
migrate(db);
seedIdentity(db,config);
const sourceArchive=!config.production && process.env.PREVIEW_SOURCE_ARCHIVE || undefined;
const panelCapture=!config.production && process.env.PREVIEW_PANEL_CAPTURE || undefined;
const server=createApp(db,config,{sourceArchive,panelCapture}).listen(config.port,config.host,()=>{
  console.log('Western OS listo en el puerto ' + server.address().port);
});
for (const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>server.close(()=>db.close()));
