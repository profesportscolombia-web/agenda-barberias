// Service worker de «Filo» (nombre provisional): guarda la "cáscara" de la app (páginas, estilo, scripts e iconos)
// para que abra rápido y también sin internet.
// REGLAS:
//  - NUNCA se guarda nada que venga de otro sitio (en especial script.google.com, donde están las citas y los datos).
//  - admin.html (administración del proveedor) tampoco se guarda.
//  - Cada vez que cambies archivos de la app, sube el número de VERSION para que los aparatos se actualicen.
const VERSION = 'filo-v8';
const ARCHIVOS = [
  './', './index.html', './barbero.html', './clientes.html', './registro.html',
  './estilo.css', './config.js', './comun.js', './api.js', './demo.js', './pwa.js',
  './manifest-barbero.webmanifest', './manifest-clientes.webmanifest',
  './iconos/agenda-192.png', './iconos/agenda-512.png', './iconos/agenda-maskable-512.png', './iconos/agenda-apple-touch.png',
  './iconos/reservas-192.png', './iconos/reservas-512.png', './iconos/reservas-maskable-512.png', './iconos/reservas-apple-touch.png'
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(VERSION)
      .then(c => c.addAll(ARCHIVOS.map(u => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

// Al activarse, borra las versiones viejas del caché.
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k.indexOf('filo-') === 0 && k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Primero internet (así siempre ves la versión más nueva); si no hay internet, lo guardado.
self.addEventListener('fetch', e => {
  const pedido = e.request;
  if (pedido.method !== 'GET') return;
  const url = new URL(pedido.url);
  if (url.origin !== self.location.origin) return;       // Google y cualquier otro sitio: directo a internet, nunca se guarda
  if (/\/admin\.html$/.test(url.pathname)) return;        // administración: nunca se guarda
  const clave = url.origin + url.pathname;                 // sin el ?b=código: una sola copia de cada página
  e.respondWith(
    fetch(pedido).then(r => {
      if (r && r.ok && r.type === 'basic') {
        const copia = r.clone();
        caches.open(VERSION).then(c => c.put(clave, copia));
      }
      return r;
    }).catch(() =>
      caches.match(clave, { ignoreSearch: true }).then(g => g || caches.match(pedido, { ignoreSearch: true })).then(g => {
        if (g) return g;
        if (pedido.mode === 'navigate') return caches.match('./index.html');
        return Response.error();
      })
    )
  );
});
