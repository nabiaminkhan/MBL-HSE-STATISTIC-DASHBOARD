/* Offline support for the phone app only (scope /app/).
   App files are kept as one matching set; raise V on every release.
   Published data is never cached here: the app keeps its own copy. */
const V = 'mbl-app-v6';
const FILES = ['/app/', '/app/app.css', '/app/app.js', '/app/icons.js', '/app/mark-wide.png', '/app/manifest.json', '/hero-ppe.jpg',
  '/app/fonts/barlow-latin-400-normal.woff2', '/app/fonts/barlow-latin-500-normal.woff2', '/app/fonts/barlow-latin-600-normal.woff2',
  '/app/fonts/barlow-semi-condensed-latin-600-normal.woff2', '/app/fonts/barlow-semi-condensed-latin-700-normal.woff2'];
self.addEventListener('install', function(e){
  e.waitUntil(caches.open(V).then(function(c){ return c.addAll(FILES.map(function(f){ return new Request(f, {cache: 'reload'}); })); }).then(function(){ return self.skipWaiting(); }));
});
self.addEventListener('activate', function(e){
  var old = [];
  e.waitUntil(caches.keys().then(function(ks){
    old = ks.filter(function(k){ return k.indexOf('mbl-app-') === 0 && k !== V; });
    return Promise.all(old.map(function(k){ return caches.delete(k); }));
  }).then(function(){ return self.clients.claim(); }).then(function(){
    // An older version is on screen: show the new one now, not at the next opening
    return old.length ? self.clients.matchAll({type: 'window'}) : [];
  }).then(function(list){
    list.forEach(function(c){ var u = new URL(c.url); if(u.pathname.indexOf('/app') === 0){ u.search = '?v=' + V; c.navigate(u.href).catch(function(){}); } });
  }));
});
self.addEventListener('fetch', function(e){
  var u = new URL(e.request.url);
  if(e.request.method !== 'GET' || u.origin !== location.origin || (u.pathname.indexOf('/app') !== 0 && u.pathname !== '/hero-ppe.jpg')) return;
  var key = e.request.mode === 'navigate' ? '/app/' : u.pathname;
  e.respondWith(caches.open(V).then(function(c){ return c.match(key).then(function(hit){
    return hit || fetch(e.request).then(function(r){ if(r.ok && FILES.indexOf(key) >= 0) c.put(key, r.clone()); return r; });
  }); }));
});
