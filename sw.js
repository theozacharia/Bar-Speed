// Serves the app from cache so it opens offline, and refreshes the cache in the background.
const NAME='barspeed-v1',FILES=['./','index.html','core.js','manifest.webmanifest','icons/192.png','icons/512.png','icons/180.png',...['barlow-latin-400','barlow-latin-500','barlow-latin-600','barlow-condensed-latin-600','barlow-condensed-latin-700'].map(f=>`fonts/${f}-normal.woff2`)];
addEventListener('install',e=>e.waitUntil(caches.open(NAME).then(c=>c.addAll(FILES)).then(()=>skipWaiting())));
addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>n.startsWith('barspeed-')&&n!==NAME).map(n=>caches.delete(n)))).then(()=>clients.claim())));
addEventListener('fetch',e=>{const q=e.request;if(q.method!=='GET'||!q.url.startsWith(registration.scope))return;
 const net=caches.open(NAME).then(c=>fetch(q,{cache:'no-cache'}).then(r=>{if(r.ok)return c.put(q,r.clone()).then(()=>r);return r}));
 e.waitUntil(net.catch(()=>{}));e.respondWith(caches.open(NAME).then(c=>c.match(q,{ignoreSearch:true})).then(r=>r||net))});
