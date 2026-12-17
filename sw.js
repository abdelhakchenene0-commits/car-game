const V = 'tdoc-v1';
const CDN = ['https://unpkg.com/three@0.169.0/build/three.module.js', 'https://unpkg.com/three@0.169.0/examples/jsm/environments/RoomEnvironment.js', 'https://unpkg.com/three@0.169.0/examples/jsm/loaders/GLTFLoader.js', 'https://unpkg.com/three@0.169.0/examples/jsm/utils/BufferGeometryUtils.js', 'https://unpkg.com/cannon-es@0.20.0/dist/cannon-es.js'];
const CORE = ['./', './index.html', './manifest.webmanifest', './icon.svg'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => Promise.all([...CORE, ...CDN].map(u => c.add(new Request(u, { mode: u.startsWith('http') ? 'cors' : 'same-origin' })).catch(() => {})))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== V).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || r.headers.has('range') || !(u.origin === location.origin || u.hostname === 'unpkg.com')) return;
  e.respondWith(caches.match(r).then(hit => {
    const net = fetch(r).then(res => { if (res && res.ok) { const cp = res.clone(); caches.open(V).then(c => c.put(r, cp)); } return res; }).catch(() => hit);
    return hit || net;
  }));
});
