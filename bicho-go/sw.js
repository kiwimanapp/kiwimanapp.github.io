const version = 'bicho-go-campo-v2';
const assets = [
  './', './app.js', './recognition.js', './style.css', './manifest.webmanifest',
  './assets/icon.svg', './assets/emperador.jpg', './assets/catalogo.csv',
  'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js', 'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-tflite@0.0.1-alpha.10/dist/tf-tflite.min.js', 'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-tflite@0.0.1-alpha.10/wasm/tflite_web_api_cc.js',
  'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-tflite@0.0.1-alpha.10/wasm/tflite_web_api_cc.wasm', 'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-tflite@0.0.1-alpha.10/wasm/tflite_web_api_cc_simd.js',
  'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-tflite@0.0.1-alpha.10/wasm/tflite_web_api_cc_simd.wasm',
];
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(version).then(async (cache) => {
    await cache.addAll(assets);
    await cache.add('./assets/model.tflite').catch(() => {});
  }));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys
    .filter((key) => key.startsWith('bicho-go-campo-') && key !== version)
    .map((key) => caches.delete(key)))));
});
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== self.location.origin && !assets.includes(event.request.url)) return;
  event.respondWith(caches.match(event.request).then((response) => response || fetch(event.request)));
});

