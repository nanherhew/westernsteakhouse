import { createApp } from './app.js';
import { seedIdentity } from './auth.js';
import { configFromEnv } from './config.js';
import { startDailyOrderClose } from './daily-order-close.js';
import { migrate, openDatabase } from './db.js';
import { startPointPrinter } from './point-printing.js';

const config=configFromEnv();
const db=openDatabase(config.databasePath);
migrate(db);
seedIdentity(db,config);
const sourceArchive=!config.production && process.env.PREVIEW_SOURCE_ARCHIVE || undefined;
const panelCapture=!config.production && process.env.PREVIEW_PANEL_CAPTURE || undefined;
const server=createApp(db,config,{sourceArchive,panelCapture}).listen(config.port,config.host,error=>{
  if (error) {
    if (error.code==='EADDRINUSE') {
      console.error('El puerto ' + config.port + ' ya está ocupado. Si Western OS sigue abierto en otra terminal, detén esa instancia antes de volver a iniciar.');
    } else {
      console.error('No se pudo iniciar Western OS. ' + error.message);
    }
    db.close();
    process.exitCode=1;
    return;
  }
  console.log('Western OS listo en el puerto ' + server.address().port);
  const stopClosing = startDailyOrderClose(db,config);
  const stopPrinting = config.pointPrinter ? startPointPrinter(db,config.pointPrinter) : null;
  if (stopPrinting) console.log('Impresión de comandas habilitada para la Point terminada en ' + config.pointPrinter.suffix.slice(-4));
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>{
    if (!server.listening) return;
    stopClosing();
    const printingStopped = stopPrinting?.();
    server.close(async()=>{
      await printingStopped;
      db.close();
    });
  });
});
