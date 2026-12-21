import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { createApp } from '../server/app.js';
import { seedIdentity } from '../server/auth.js';
import { configFromEnv } from '../server/config.js';
import { migrate, openDatabase } from '../server/db.js';

export async function harness(configOverrides = {}, {fetchAddress} = {}) {
  const server=createServer();
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const config=configFromEnv({
    APP_URL:origin,SESSION_SECRET:randomBytes(36).toString('hex'),
    GOOGLE_CLIENT_ID:'western-automated.apps.googleusercontent.com',OWNER_EMAIL:'owner.test@example.com',OWNER_GOOGLE_SUB:'111111111111111111111',
    ...configOverrides
  });
  const db=openDatabase(':memory:');
  migrate(db);
  seedIdentity(db,config);
  const credentials=new Map();
  const app=createApp(db,config,{fetchAddress,verifyGoogle:async credential=>{
    if(!credentials.has(credential))throw new Error('Credencial de prueba desconocida.');
    return credentials.get(credential);
  }});
  server.on('request',app);
  async function request(path,{method='GET',data,cookie,csrf,customOrigin}={}) {
    const headers={};
    if(method!=='GET'){headers.Origin=customOrigin||origin;headers['Content-Type']='application/json';}
    if(cookie)headers.Cookie=cookie;
    if(csrf)headers['X-CSRF-Token']=csrf;
    const response=await fetch(origin+path,{method,headers,body:data===undefined?undefined:JSON.stringify(data),redirect:'manual'});
    const type=response.headers.get('Content-Type');
    const body=type?.includes('json')?await response.json():await response.text();
    return {status:response.status,body,headers:response.headers};
  }
  async function login(identity={sub:'111111111111111111111',email:'owner.test@example.com',name:'Propietario de prueba',email_verified:true}) {
    const challenge=await request('/api/auth/challenge');
    const credential=randomBytes(30).toString('hex');
    credentials.set(credential,{nonce:challenge.body.nonce,...identity});
    const attempt=await request('/api/auth/google',{method:'POST',data:{credential},cookie:challenge.headers.getSetCookie()[0].split(';')[0]});
    const cookie=attempt.headers.getSetCookie().find(value=>value.startsWith('western_session='))?.split(';')[0];
    if(!cookie)return attempt;
    const me=await request('/api/auth/me',{cookie});
    return { status:attempt.status,cookie,me:me.body,
      call:(path,method='GET',data)=>request('/api'+path,{method,data,cookie,csrf:me.body.csrf}) };
  }
  async function close(){
    await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    db.close();
  }
  return {db,config,origin,request,login,close};
}

export const ingredient={
  name:'Carne de prueba',category:'Carnes',purchase_cents:45000,purchase_quantity:2.5,purchase_unit:'kg',unit:'g',purchased_on:'2025-12-02'
};
export const recipe=ingredientId=>({
  name:'Corte de prueba',category:'Cortes',kind:'product',portions:1,sale_cents:10000,target_bps:4000,food_target_bps:3000,
  items:[{ingredient_id:ingredientId,quantity:150,unit:'g',basis:'net',classification:'food'}]
});
