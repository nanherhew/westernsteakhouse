const version='western-public-v1';
const safe=new Set(['/offline.html','/admin/theme.css','/admin/icon-192.png','/admin/icon-512.png','/admin/icon-maskable.png']);
self.addEventListener('install',event=>{event.waitUntil(caches.open(version).then(cache=>cache.addAll([...safe])));});
self.addEventListener('activate',event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('western-public-')&&key!==version).map(key=>caches.delete(key)))).then(()=>self.clients.claim()));
});
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if(event.request.method!=='GET'||url.origin!==self.location.origin)return;
  if(event.request.mode==='navigate') {
    event.respondWith(fetch(event.request).catch(()=>caches.match('/offline.html')));
  }else if(safe.has(url.pathname)&&!url.search){
    event.respondWith(caches.match(event.request).then(result=>result||fetch(event.request)));
  }
});
