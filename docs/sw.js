/*
 * Service worker: guarda la app (no los datos) para que abra rápido y sin conexión.
 * Estrategia: muestra lo guardado y actualiza en segundo plano (la versión nueva se ve al siguiente arranque).
 * Al publicar cambios grandes, sube el número de CACHE.
 */
const CACHE = 'gastos-hogar-v1';
const SHELL = [
  './', 'index.html', 'styles.css', 'logic.js', 'chart.js', 'api.js', 'app.js', 'manifest.webmanifest',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // nunca intercepta el API de Google

  const network = fetch(req).then(res => {
    if (res.ok) {
      const copy = res.clone(); // clonar antes de que se consuma el cuerpo
      caches.open(CACHE).then(c => c.put(req, copy)).catch(err => console.error('No se pudo guardar en caché', err));
    }
    return res;
  });
  event.waitUntil(network.then(() => undefined, () => undefined));
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(cached => cached || network.catch(() =>
      new Response('Sin conexión y sin copia guardada de la app.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }))),
  );
});
