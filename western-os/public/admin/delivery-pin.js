import { cardenasBounds,cardenasCenter,inCardenas } from '../cardenas-map.js';
import { button } from './ui.js';

let leaflet;

function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (leaflet) return leaflet;
  leaflet=new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src='/vendor/leaflet/leaflet.js';
    script.onload=()=>resolve(window.L);
    script.onerror=()=>{
      script.remove();
      leaflet=undefined;
      reject(new Error('El mapa no cargó. Puedes capturar la dirección manualmente.'));
    };
    document.head.append(script);
  });
  return leaflet;
}

export function deliveryPin(host,{point,lookup,onPick}) {
  const target=host.querySelector('[data-delivery-map]');
  const status=host.querySelector('[data-map-status]');
  const centerButton=host.querySelector('[data-map-center]');
  const search=host.querySelector('[data-map-search]');
  const searchButton=search.querySelector('[type=submit]');
  const searchStatus=host.querySelector('[data-search-status]');
  const results=host.querySelector('[data-search-results]');
  let request;
  let map;
  let disposed=false;
  loadLeaflet().then(L=>{
    if (disposed||!target.isConnected) return;
    map=L.map(target,{scrollWheelZoom:false,zoomControl:false,maxBounds:cardenasBounds,maxBoundsViscosity:1,minZoom:11})
      .setView(point??cardenasCenter,16);
    L.control.zoom({zoomInTitle:'Acercar',zoomOutTitle:'Alejar'}).addTo(map);
    const tiles=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{
      maxZoom:19,referrerPolicy:'strict-origin-when-cross-origin',
      attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    }).addTo(map);
    tiles.once('tileerror',()=>{
      status.textContent='Parte del mapa no cargó. También puedes capturar la dirección manualmente.';
    });
    const marker=L.marker(point??cardenasCenter,{
      draggable:true,title:'Pin de ubicación',alt:'Pin de ubicación',
      icon:L.divIcon({className:'delivery-pin-marker',iconSize:[32,40],iconAnchor:[16,36]})
    }).addTo(map);
    function pick(position,place=null) {
      const {lat,lng}=position.wrap();
      if (!inCardenas([lat,lng])) {
        marker.setLatLng(point??cardenasCenter);
        status.textContent='Marca un punto en Cárdenas o sus alrededores.';
        return;
      }
      point=[lat,lng];
      marker.setLatLng([lat,lng]);
      onPick(point,place);
      status.textContent='Ubicación marcada · '+(place?.label??(lat.toFixed(5)+', '+lng.toFixed(5)));
    }
    map.on('click',event=>pick(event.latlng));
    marker.on('dragend',()=>pick(marker.getLatLng()));
    centerButton.disabled=false;
    centerButton.onclick=()=>pick(map.getCenter());
    searchButton.disabled=false;
    if (point) status.textContent='Ubicación marcada · '+point.map(value=>value.toFixed(5)).join(', ');

    function showPlace(place) {
      if (!inCardenas(place.point)) return;
      map.setView(place.point,place.approximate?16:18);
      pick(L.latLng(place.point),place);
      results.replaceChildren();
      searchStatus.textContent=place.approximate?'Ubicación aproximada. Mueve el pin si conoces el punto exacto.':'';
      target.focus({preventScroll:true});
    }

    search.onsubmit=async event=>{
      event.preventDefault();
      const query=search.elements.q.value.trim();
      if(query.length<2) return;
      request?.abort();
      const controller=new AbortController();
      request=controller;
      results.replaceChildren();
      searchStatus.textContent='Buscando en Cárdenas…';
      try {
        const reply=await lookup(query,controller.signal);
        if(disposed || request!==controller) return;
        const matches=reply.results.filter(place=>inCardenas(place.point));
        if(matches.length===1) return showPlace(matches[0]);
        if(!matches.length) {
          searchStatus.textContent=reply.available?'Sin resultados en Cárdenas y alrededores.':'El buscador no está disponible. Puedes mover el pin o capturar la dirección.';
          return;
        }
        searchStatus.textContent='Selecciona una ubicación.';
        results.innerHTML=matches.map((place,index)=>'<li>'+button(place.label,'data-map-result="'+index+'"')+
          (place.approximate?'<small class="secondary">Referencia aproximada</small>':'')+'</li>').join('');
        for(const control of results.querySelectorAll('[data-map-result]')) {
          control.onclick=()=>showPlace(matches[Number(control.dataset.mapResult)]);
        }
      } catch {
        if(!disposed && request===controller) searchStatus.textContent='No se pudo buscar. Puedes mover el pin o capturar la dirección.';
      }
    };
  }).catch(error=>{
    if (!disposed) status.textContent=error.message;
  });
  return ()=>{
    disposed=true;
    request?.abort();
    map?.remove();
  };
}
