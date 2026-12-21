import assert from 'node:assert/strict';
import test from 'node:test';
import { harness } from './harness.js';

const localAddress={country_code:'mx',state:'Tabasco',neighbourhood:'Col. Pueblo Nuevo',road:'Calle del Parque',house_number:'21'};
const mappedPlace={lat:'17.992159',lon:'-93.383321',name:'Calle del Parque',display_name:'Calle del Parque 21, Cárdenas',address:localAddress};

test('el buscador encuentra colonias locales y descarta resultados de ciudades homónimas',async t=>{
  const requests=[];
  const app=await harness({}, {fetchAddress:async url=>{
    requests.push(url);
    return Response.json([
      {...mappedPlace,lat:'25.6774',lon:'-100.2597',display_name:'Guadalupe, Nuevo León',address:{country_code:'mx',state:'Nuevo León'}},
      {...mappedPlace,display_name:'Otra ciudad',address:{country_code:'mx',state:'Nuevo León'}},
      mappedPlace
    ]);
  }});
  t.after(app.close);
  assert.equal((await app.request('/api/delivery-map/search?q=Pueblo+Nuevo')).status,401);
  const {call}=await app.login();
  const pueblo=(await call('/delivery-map/search?q=Pueblo+Nuevo')).body.results;
  assert.equal(pueblo.length,1);
  assert.match(pueblo[0].label,/Pueblo Nuevo, Cárdenas/);
  assert.ok(pueblo[0].zone_id);
  assert.equal(pueblo[0].approximate,true);
  assert.match((await call('/delivery-map/search?q=Guadalupe')).body.results[0].label,/Guadalupe, Cárdenas/);
  assert.equal(requests.length,0);
  const remote=(await call('/delivery-map/search?q=Calle+del+Parque+21')).body.results;
  assert.equal(remote.length,1);
  assert.equal(remote[0].address,'Calle del Parque 21');
  assert.equal(remote[0].zone_id,pueblo[0].zone_id);
  assert.equal(requests[0].hostname,'nominatim.openstreetmap.org');
  assert.equal(requests[0].searchParams.get('bounded'),'1');
  assert.equal(requests[0].searchParams.get('countrycodes'),'mx');
  assert.equal(requests[0].searchParams.get('q'),'Calle del Parque 21, Cárdenas, Tabasco');
  await call('/delivery-map/search?q=Calle+del+Parque+21');
  assert.equal(requests.length,1);
});

test('el pin propone calle y número cercano, y permite seguir si falta el número o el proveedor',async t=>{
  let mode='close';
  const app=await harness({}, {fetchAddress:async()=>{
    if(mode==='unavailable') return Response.json({}, {status:503});
    return Response.json(mode==='close'?mappedPlace:{...mappedPlace,lat:'17.992650'});
  }});
  t.after(app.close);
  const {call}=await app.login();
  const reverse='/delivery-map/reverse?';
  assert.equal((await call(reverse+'lat=25.6774&lng=-100.2597')).status,422);
  const close=(await call(reverse+'lat=17.992159&lng=-93.383321')).body.place;
  assert.equal(close.address,'Calle del Parque 21');
  assert.equal(close.approximate,false);
  mode='far';
  const partial=(await call(reverse+'lat=17.992160&lng=-93.383330')).body.place;
  assert.equal(partial.address,'Calle del Parque');
  assert.equal(partial.approximate,true);
  mode='unavailable';
  const fallback=(await call(reverse+'lat=17.992200&lng=-93.383441')).body.place;
  assert.equal(fallback.address,'Pueblo Nuevo');
  assert.equal(fallback.zone_id,close.zone_id);
});
