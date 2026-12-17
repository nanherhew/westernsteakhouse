const center = [17.985819,-93.3890702];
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

export function deliveryPin(host,point,onPick) {
  const target=host.querySelector('[data-delivery-map]');
  const status=host.querySelector('[data-map-status]');
  const centerButton=host.querySelector('[data-map-center]');
  let map;
  let disposed=false;
  loadLeaflet().then(L=>{
    if (disposed||!target.isConnected) return;
    map=L.map(target,{scrollWheelZoom:false,zoomControl:false}).setView(point??center,16);
    L.control.zoom({zoomInTitle:'Acercar',zoomOutTitle:'Alejar'}).addTo(map);
    const tiles=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{
      maxZoom:19,referrerPolicy:'strict-origin-when-cross-origin',
      attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    }).addTo(map);
    tiles.once('tileerror',()=>{
      status.textContent='Parte del mapa no cargó. También puedes capturar la dirección manualmente.';
    });
    const marker=L.marker(point??center,{
      draggable:true,title:'Pin de entrega',alt:'Pin de entrega',
      icon:L.divIcon({className:'delivery-pin-marker',iconSize:[32,40],iconAnchor:[16,36]})
    }).addTo(map);
    function pick(position) {
      const {lat,lng}=position.wrap();
      marker.setLatLng([lat,lng]);
      onPick([lat,lng]);
      status.textContent='Ubicación marcada · '+lat.toFixed(5)+', '+lng.toFixed(5);
    }
    map.on('click',event=>pick(event.latlng));
    marker.on('dragend',()=>pick(marker.getLatLng()));
    centerButton.disabled=false;
    centerButton.onclick=()=>pick(map.getCenter());
    if (point) pick(marker.getLatLng());
  }).catch(error=>{
    if (!disposed) status.textContent=error.message;
  });
  return ()=>{
    disposed=true;
    map?.remove();
  };
}
