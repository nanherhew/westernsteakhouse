import { execFile } from 'node:child_process';
import { Router, json } from 'express';
import { rateLimit } from 'express-rate-limit';
import { imageSize } from 'image-size';
import { z } from 'zod';
import { HttpError, requirePermission } from './core.js';

let running=0;
function recognize(buffer,language) {
  return new Promise((resolve,reject)=>{
    const child=execFile('tesseract',['stdin','stdout','-l',language,'--psm','6','tsv'],
      { timeout:18000,maxBuffer:2_000_000,windowsHide:true,env:{ PATH:process.env.PATH,OMP_THREAD_LIMIT:'2' } },(error,stdout)=>{
        if(error) return reject(new HttpError(error.code==='ENOENT'?503:422,
          error.code==='ENOENT'?'Tesseract no está instalado en el servidor.':'No se pudo leer este ticket. Mejora la imagen o captura los datos manualmente.'));
        resolve(stdout);
      });
    child.stdin.on('error',()=>{});
    child.stdin.end(buffer);
  });
}
function toMoney(value) {
  const cleaned=value.replace(/[^\d.,]/g,'');
  const [integers,fraction]=cleaned.replace(/([.,])(\d\d)$/,'|$2').split('|');
  if(fraction===undefined)return null;
  const whole=integers.replace(/\D/g,'');
  const number=Number(whole+fraction);
  return Number.isSafeInteger(number)&&number<=100000000?number:null;
}
export function receiptPreview(tsv,ingredients) {
  let totalConfidence=0;
  let words=0;
  const groups=new Map();
  for(const row of tsv.split(/\r?\n/).slice(1)){
    const columns=row.split('\t');
    const content=columns.slice(11).join(' ').trim();
    const confidence=Number(columns[10]);
    if(columns[0]!=='5'||!content||confidence<0)continue;
    words+=1;
    totalConfidence+=confidence;
    const key=columns.slice(1,5).join(':');
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(content);
  }
  const lines=[...groups.values()].map(row=>row.join(' '));
  let total=null;
  let folio='';
  const normalize = value => value.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();
  const matches=[];
  for(const line of lines){
    const amount=line.match(/([\d][\d,.]*[.,]\d\d)\s*$/)?.[1];
    const lineTotal=amount?toMoney(amount):null;
    if(/^\s*total\b/i.test(line)&&lineTotal!==null)total=lineTotal;
    const id=line.match(/\b(?:folio|ticket)\s*[:#-]?\s*([A-Z0-9-]{4,24})\b/i)?.[1];
    if(id&&!folio)folio=id;
    if(lineTotal!==null&&!/^\s*(?:total|subtotal|iva|cambio|efectivo|pago)\b/i.test(line)){
      const match=ingredients.find(item=>item.name.length>=3 && normalize(line).includes(normalize(item.name)));
      if(match&&!matches.some(item=>item.id===match.id))matches.push({id:match.id,name:match.name,unit:match.purchase_unit,line:line.slice(0,200),price_cents:lineTotal});
    }
  }
  return { text:lines.join('\n').slice(0,16000),confidence:words?Math.round(totalConfidence/words):0,folio,total_cents:total,matches:matches.slice(0,20) };
}

export function ocrRouter(db,config) {
  const router=Router();
  const limit=rateLimit({ windowMs:60000,limit:6,keyGenerator:req=>String(req.user.id),
    standardHeaders:'draft-8',legacyHeaders:false,message:{error:'Espera un minuto antes de leer más tickets.'} });
  router.post('/purchases/ocr',requirePermission('supply.manage'),limit,json({limit:'2900kb'}),async(req,res)=>{
    if(!config.ocrEnabled)throw new HttpError(503,'El OCR local está pendiente de configuración. Puedes capturar la compra manualmente.');
    if(running>=2)throw new HttpError(429,'El lector está ocupado. Intenta nuevamente en unos segundos.');
    const {image}=z.object({image:z.string().min(32).max(2_800_000).regex(/^[A-Za-z0-9+/]+={0,2}$/)}).parse(req.body);
    const bytes=Buffer.from(image,'base64');
    let header;
    try{header=imageSize(bytes);}catch{throw new HttpError(422,'Usa una imagen PNG o JPEG válida.');}
    if(!['jpg','png'].includes(header.type)||header.width<40||header.height<40||header.width*header.height>5_000_000){
      throw new HttpError(422,'La imagen debe ser PNG o JPEG y tener un máximo de cinco megapíxeles.');
    }
    running+=1;
    try{
      const result=await recognize(bytes,config.ocrLanguage);
      const ingredients=db.prepare('SELECT id,name,purchase_unit FROM ingredients WHERE branch_id=? ORDER BY length(name) DESC LIMIT 500').all(req.user.branch_id);
      res.json(receiptPreview(result,ingredients));
    }finally{running-=1;}
  });
  return router;
}
