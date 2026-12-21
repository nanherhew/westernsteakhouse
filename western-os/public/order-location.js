export function isGoogleMapsLink(value) {
  if (/[{}\s]/u.test(value)) return false;
  const url = URL.parse(value);
  if (!url || url.protocol!=='https:' || url.username || url.password || url.port) return false;
  const { hostname,pathname } = url;
  if (hostname==='maps.app.goo.gl') return /^\/[\w-]+\/?$/.test(pathname);
  if (hostname==='goo.gl') return /^\/maps\/[\w-]+\/?$/.test(pathname);
  const mapsPath = /^\/maps(?:\/|$)/.test(pathname);
  return hostname==='maps.google.com' && (pathname==='/' || mapsPath) ||
    ['google.com','www.google.com'].includes(hostname) && mapsPath;
}

export function deliveryMapUrl(order) {
  if (!['delivery','pickup'].includes(order.channel)) return '';
  if (isGoogleMapsLink(order.delivery_map_url ?? '')) return order.delivery_map_url;
  if (order.channel!=='delivery' || !order.address) return '';
  const query=[order.address,order.delivery_zone_name,order.delivery_postal_code,'Cárdenas, Tabasco, México'].filter(Boolean).join(', ');
  return 'https://www.google.com/maps/search/?'+new URLSearchParams({api:'1',query});
}

export function googleMapsPin(latitude,longitude) {
  const query=latitude.toFixed(6)+','+longitude.toFixed(6);
  return 'https://www.google.com/maps/search/?'+new URLSearchParams({api:'1',query});
}
