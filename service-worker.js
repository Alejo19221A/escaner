// =====================================================================
// service-worker.js – Escáner sin internet (PWA)
// IMPORTANTE: en cada versión nueva, cambia VERSION (el mismo número de app.js).
// Si no se cambia, los celulares NO reciben la versión nueva.
// LIBRERIAS solo se cambia si se reemplaza o se agrega una librería en libs/.
// =====================================================================
const VERSION = '2.14';
const LIBRERIAS = '1';
const CACHE_APP = `escaner-app-${VERSION}`;
const CACHE_LIBS = `escaner-libs-${LIBRERIAS}`;
const CACHE_RECIBIDOS = 'recibidos'; // 2.6: archivos que llegan desde Compartir (se borran al leerlos)

// Archivos de la app (se descargan de nuevo en cada versión)
const ARCHIVOS_APP = [
  'index.html',
  'estilos.css',
  'app.js',
  'historial.js',
  'escaneo-worker.js',
  'manifest.json',
  'iconos/icono-192.png',
  'iconos/icono-512.png',
  'iconos/icono-maskable-512.png',
  'iconos/favicon-32.png'
];

// Librerías (se descargan una sola vez: pesan unos 15 MB)
const ARCHIVOS_LIBS = [
  'libs/jspdf.umd.min.js',
  'libs/jszip.min.js',
  'libs/opencv.js',
  'libs/pdfjs/pdf.min.js',
  'libs/pdfjs/pdf.worker.min.js',
  'libs/tesseract/tesseract.min.js',
  'libs/tesseract/worker.min.js',
  'libs/tesseract/tesseract-core-lstm.wasm.js',
  'libs/tesseract/tesseract-core-simd-lstm.wasm.js',
  'libs/tesseract/spa.traineddata.gz',
  'libs/pdf-lib.min.js',
  'libs/ia/ort.wasm.min.js',
  'libs/ia/ort-wasm-simd-threaded.mjs',
  'libs/ia/ort-wasm-simd-threaded.wasm',
  'libs/ia/doccornernet_lean.ort'
];

// Instalar: guardar todo en el celular
self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const libs = await caches.open(CACHE_LIBS);
    for (const ruta of ARCHIVOS_LIBS) {
      if (await libs.match(ruta)) continue; // ya estaba guardada
      const respuesta = await fetch(new Request(ruta, { cache: 'reload' }));
      if (!respuesta.ok) throw new Error(`No se pudo guardar ${ruta}`);
      await libs.put(ruta, respuesta);
    }
    const app = await caches.open(CACHE_APP);
    await app.addAll(ARCHIVOS_APP.map(ruta => new Request(ruta, { cache: 'reload' })));
  })());
});

// Activar: borrar las copias de versiones anteriores
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const nombres = await caches.keys();
    await Promise.all(nombres
      .filter(n => n.startsWith('escaner-') && n !== CACHE_APP && n !== CACHE_LIBS)
      .map(n => caches.delete(n)));
  })());
});

// La app pide actualizarse cuando la persona toca "Actualizar"
self.addEventListener('message', e => {
  if (e.data === 'actualizar') self.skipWaiting();
});

// 2.6: recibe los archivos que llegan desde "Compartir" de otra app (WhatsApp, correo...)
// Los guarda un instante y abre la app con ?recibir=1; la app los recoge y los borra
// 2.6: recibe los archivos que llegan desde "Compartir" de otra app (WhatsApp, correo...)
// Los guarda un instante y abre la app con ?recibir=N (N = cuántos llegaron)
// 2.10.1: si algo falla, deja una nota en "diagnostico" para que la app avise en qué paso
async function recibirCompartidos(pedido) {
  let resultado = '0';
  let detalle = '';
  try {
    const datos = await pedido.formData();
    const archivos = datos.getAll('archivos').filter(f => f && typeof f === 'object' && f.size);
    await caches.delete(CACHE_RECIBIDOS); // por si quedó algo de una vez anterior
    const caja = await caches.open(CACHE_RECIBIDOS);
    for (let i = 0; i < archivos.length; i++) {
      const a = archivos[i];
      await caja.put(new Request(`recibido/${String(i).padStart(3, '0')}`), new Response(a, {
        headers: { 'Content-Type': a.type || '', 'X-Nombre': encodeURIComponent(a.name || 'archivo') }
      }));
    }
    resultado = String(archivos.length);
    if (!archivos.length) {
      detalle = `campos recibidos: ${[...new Set(datos.keys())].join(', ') || 'ninguno'}`;
      await caja.put(new Request('diagnostico'), new Response(detalle));
    }
  } catch (err) {
    resultado = 'error';
    detalle = String((err && err.message) || err).slice(0, 200);
    try {
      const caja = await caches.open(CACHE_RECIBIDOS);
      await caja.put(new Request('diagnostico'), new Response(detalle));
    } catch { /* sin espacio: la app igual avisa que hubo error */ }
  }
  return Response.redirect(new URL(`./?recibir=${resultado}`, self.registration.scope).href, 303);
}

// Cada archivo que pide la app: primero la copia del celular; si no está, internet
self.addEventListener('fetch', e => {
  const pedido = e.request;

  // 2.6: archivos compartidos desde otra app
  if (pedido.method === 'POST' && new URL(pedido.url).pathname.endsWith('/recibir')) {
    e.respondWith(recibirCompartidos(pedido));
    return;
  }
  // 2.10.1: si el celular abre /recibir sin enviar el archivo (pedido GET), avisarlo
  if (pedido.mode === 'navigate' && new URL(pedido.url).pathname.endsWith('/recibir')) {
    e.respondWith(Response.redirect(new URL('./?recibir=get', self.registration.scope).href, 303));
    return;
  }

  if (pedido.method !== 'GET' || !pedido.url.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const app = await caches.open(CACHE_APP);
    if (pedido.mode === 'navigate') { // abrir la app (con o sin ?r=1 o ?recibir=1)
      return (await app.match('index.html')) || fetch(pedido);
    }
    const opciones = { ignoreSearch: true }; // estilos.css?v=2.4 = estilos.css
    const guardado = (await app.match(pedido, opciones)) ||
      (await (await caches.open(CACHE_LIBS)).match(pedido, opciones));
    return guardado || fetch(pedido);
  })());
});