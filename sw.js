self.addEventListener('fetch',e=>{e.respondWith(fetch(e.request).catch(()=>caches.match('/')))});
self.addEventListener('install',e=>{e.waitUntil(caches.open('bd-v11').then(c=>c.addAll(['/','/logo.jpg'])))});
