import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { Router } from 'express';
import { z } from 'zod';
import { cardenasBounds,inCardenas } from '../public/cardenas-map.js';
import { HttpError,requirePermission } from './core.js';

const references=Object.entries(JSON.parse(readFileSync(new URL('../database/reference/cardenas-delivery-points.json',import.meta.url),'utf8')));
const searchQuery=z.string().trim().min(2).max(120);
const coordinate=z.coerce.number().finite();
const normalized=value=>String(value??'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const zoneKey=value=>normalized(value).replace(/^(col|colonia|fracc|fraccionamiento|barrio) /,'');
const text=(value,max=350)=>typeof value==='string'?value.trim().slice(0,max):'';

function meters([lat,lng],[otherLat,otherLng]) {
  return Math.hypot((lat-otherLat)*111_000,(lng-otherLng)*105_500);
}

function osmLookup(fetchAddress) {
  const cache=new Map();
  const pending=new Map();
  let nextSlot=0;
  return async (path,parameters)=>{
    const url=new URL('https://nominatim.openstreetmap.org/'+path);
    url.search=new URLSearchParams({format:'jsonv2',addressdetails:1,'accept-language':'es-MX',...parameters});
    const key=url.href;
    const now=Date.now();
    const hit=cache.get(key);
    if(hit?.expires>now) return hit.value;
    if(pending.has(key)) return pending.get(key);
    const wait=Math.max(0,nextSlot-now);
    // Keep the shared provider below one request per second, without an unbounded queue.
    if(wait>2200) return null;
    nextSlot=now+wait+1100;
    const task=(async()=>{
      if(wait) await delay(wait);
      try {
        const response=await fetchAddress(url,{
          headers:{Accept:'application/json','User-Agent':'WesternOS/0.4 (+https://westernsteak.duckdns.org/)'},
          signal:AbortSignal.timeout(4000),redirect:'error'
        });
        if(!response.ok) return null;
        const value=await response.json();
        if(cache.size>=256) cache.delete(cache.keys().next().value);
        cache.set(key,{value,expires:Date.now()+3600_000});
        return value;
      } catch { return null; }
    })();
    pending.set(key,task);
    try { return await task; }
    finally { pending.delete(key); }
  };
}

function asLocalPlace(row,zoneFor,point) {
  const info=row?.address;
  if (!info || info.country_code!=='mx' || (info['ISO3166-2-lvl4']!=='MX-TAB' && normalized(info.state)!=='tabasco')) return null;
  const location=[Number(row.lat),Number(row.lon)];
  if (!inCardenas(location)) return null;
  const place=text(info.neighbourhood||info.suburb||info.quarter||info.hamlet||info.village||info.locality||info.city_district);
  const street=text(info.road||info.pedestrian||info.residential);
  const distance=point?meters(point,location):0;
  if (distance>1000) return null;
  const number=distance<=35?text(info.house_number,25):'';
  const streetAddress=distance<=180?[street,street&&number].filter(Boolean).join(' '):'';
  const label=text(row.display_name)||place||street;
  if (!label) return null;
  return { label, point:location, address:text(streetAddress||place), zone_id:zoneFor(place)??zoneFor(row.name), approximate:!streetAddress || !number };
}

export function deliveryMapRouter(db,fetchAddress=fetch) {
  const router=Router();
  const allow=requirePermission('orders.manage');
  const lookup=osmLookup(fetchAddress);
  const geoZones=db.prepare('SELECT id,name FROM delivery_zones WHERE branch_id=? AND active=1 AND fee_configured=1');
  const zoneLookup=branch=>{
    const ids=new Map(geoZones.all(branch).map(row=>[zoneKey(row.name),row.id]));
    return value=>ids.get(zoneKey(value))??null;
  };
  const referencePlace=([name,point],zoneFor)=>({
    label:name+', Cárdenas, Tabasco',point,address:name,zone_id:zoneFor(name),approximate:true
  });

  router.get('/delivery-map/search',allow,async(req,res)=>{
    const query=searchQuery.parse(req.query.q);
    const key=zoneKey(query);
    if (!key) return res.json({results:[],available:true});
    const zoneFor=zoneLookup(req.user.branch_id);
    const matches=references.filter(([name])=>zoneKey(name).includes(key));
    const exact=matches.find(([name])=>zoneKey(name)===key);
    if(exact) return res.json({results:[referencePlace(exact,zoneFor)],available:true});
    const [[south,west],[north,east]]=cardenasBounds;
    const remote=await lookup('search',{
      q:query+', Cárdenas, Tabasco',countrycodes:'mx',viewbox:[west,north,east,south].join(','),bounded:1,limit:5
    });
    const mapped=Array.isArray(remote)?remote.map(row=>asLocalPlace(row,zoneFor)).filter(Boolean):[];
    const local=matches.map(row=>referencePlace(row,zoneFor)).filter(place=>
      !mapped.some(other=>place.zone_id && place.zone_id===other.zone_id && other.approximate));
    res.json({results:[...mapped,...local].slice(0,6),available:Array.isArray(remote)});
  });

  router.get('/delivery-map/reverse',allow,async(req,res)=>{
    const input=z.object({lat:coordinate,lng:coordinate}).parse(req.query);
    const point=[input.lat,input.lng];
    if(!inCardenas(point)) throw new HttpError(422,'El pin debe estar en Cárdenas o sus alrededores.');
    const zoneFor=zoneLookup(req.user.branch_id);
    const result=await lookup('reverse',{lat:point[0].toFixed(5),lon:point[1].toFixed(5),zoom:18});
    const place=asLocalPlace(result,zoneFor,point);
    if(place?.address) return res.json({place});
    const nearby=references.map(row=>[meters(point,row[1]),row]).sort((a,b)=>a[0]-b[0])[0];
    res.json({place:nearby[0]<=250?referencePlace(nearby[1],zoneFor):null});
  });
  return router;
}
