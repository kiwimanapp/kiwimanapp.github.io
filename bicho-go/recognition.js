function csvRow(line) {
  return Array.from(line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g), (match) => match[1].replaceAll('""', '"'));
}

export async function readCatalog() {
  const response = await fetch(new URL('./assets/catalogo.csv', import.meta.url));
  if (!response.ok) throw new Error('No se pudo leer el catálogo.');
  return (await response.text()).trim().split(/\r?\n/).slice(1).map(csvRow)
    .filter((cells) => cells.length >= 6)
    .map(([id, scientific, common, , , reference]) => ({ id: Number(id), scientific, common, reference }));
}

const hosted = document.documentElement.dataset.runtime === 'cdn';
const tensorflow = 'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js';
const tflitePackage = 'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-tflite@0.0.1-alpha.10/';

function script(name) {
  return new Promise((resolve, reject) => {
    const tag = document.createElement('script');
    tag.src = hosted
      ? (name === 'tf.min.js' ? tensorflow : tflitePackage + 'dist/' + name)
      : new URL('./runtime/' + name, import.meta.url);
    if (hosted) tag.crossOrigin = 'anonymous';
    tag.onload = resolve;
    tag.onerror = () => { tag.remove(); reject(new Error('No se cargó el motor local.')); };
    document.head.append(tag);
  });
}

let modelPromise;
const officialModel = 'https://storage.googleapis.com/visionkit/aiy/classifier/natural_world_insects_V1/2/quantized_input_uint8/85018f9a4c0110bd69f70be107f7d2207124c301-model-with-metadata.tflite';
const officialIntegrity = 'sha256-9M+Sfoqr1Accz9p8J5rImii081ycIO7nMda+HBTBZf4=';

async function modelBytes() {
  const bundled = hosted ? null : await fetch(new URL('./assets/model.tflite', import.meta.url)).catch(() => null);
  if (bundled?.ok) return bundled.arrayBuffer();
  const cache = 'caches' in globalThis ? await caches.open('bicho-model-google-v3').catch(() => null) : null;
  const cached = await cache?.match(officialModel);
  if (cached) return cached.arrayBuffer();
  const response = await fetch(officialModel, { integrity: officialIntegrity, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error('No se pudo descargar el modelo oficial.');
  await cache?.put(officialModel, response.clone()).catch(() => {});
  return response.arrayBuffer();
}

async function loadModel() {
  if (!globalThis.tf) await script('tf.min.js');
  if (!globalThis.tflite) await script('tf-tflite.min.js');
  await tf.setBackend('cpu');
  await tf.ready();
  tflite.setWasmPath(hosted ? tflitePackage + 'wasm/' : new URL('./runtime/', import.meta.url).href);
  return tflite.loadTFLiteModel(await modelBytes(), { numThreads: 1 });
}

function predict(model, image, crop) {
  const input = document.createElement('canvas');
  const [, height, width] = model.inputs[0].shape;
  input.width = width;
  input.height = height;
  const cx = input.getContext('2d', { willReadFrequently: true });
  if (crop) cx.drawImage(image, crop.x, crop.y, crop.size, crop.size, 0, 0, width, height);
  else cx.drawImage(image, 0, 0, width, height);
  return tf.tidy(() => {
    const tensor = tf.browser.fromPixels(input, 3).expandDims(0);
    const scores = model.predict(tensor).dataSync();
    let best = -1;
    let score = -Infinity;
    let second = -Infinity;
    for (let id = 0; id < scores.length; id++) {
      const value = scores[id] / 256;
      if (value > score) { second = score; score = value; best = id; }
      else if (value > second) second = value;
    }
    return { id: best, score, margin: score - second };
  });
}

const stinging = new Set(['vespa', 'vespula', 'dolichovespula', 'apis', 'bombus', 'polistes']);
export function precaution(taxon) {
  const sting = stinging.has(taxon.scientific.split(' ')[0].toLowerCase());
  return { sting, text: sting
    ? 'Podría picar. Mantén la distancia y avisa a un adulto.'
    : 'Riesgo sin confirmar. Observa a distancia y evita tocar al animal.' };
}

export function selectPrediction(full, crop, catalog, selected) {
  const acceptable = ({ id, score, margin }) => id >= 0 && id < 1021 && score >= .5 && margin >= .15;
  const byId = new Map(catalog.map((taxon) => [taxon.id, taxon]));
  const fullTaxon = acceptable(full) ? byId.get(full.id) : null;
  const cropTaxon = acceptable(crop) ? byId.get(crop.id) : null;
  if (fullTaxon && cropTaxon && fullTaxon.id !== cropTaxon.id) {
    const sting = [fullTaxon, cropTaxon].some((taxon) => precaution(taxon).sting);
    return { status: 'ambiguous', candidates: [fullTaxon, cropTaxon],
      message: sting ? 'Una de las opciones podría picar. Mantén la distancia y avisa a un adulto.'
        : 'La foto y el recorte dieron respuestas distintas. Prueba otra foto y observa a distancia.' };
  }
  if (fullTaxon) return { status: 'match', taxon: fullTaxon, source: cropTaxon ? 'Foto y recorte coinciden' : 'Foto completa' };
  if (cropTaxon && (selected || (crop.score >= .7 && crop.margin >= .25))) {
    return { status: 'match', taxon: cropTaxon, source: selected ? 'Recorte seleccionado' : 'Recorte central' };
  }
  return { status: 'unknown', message: 'Prueba con otra foto o encuadra mejor al insecto. Obsérvalo a distancia.' };
}

export async function classify(image, selectedCrop, catalog) {
  modelPromise ??= loadModel().catch((error) => { modelPromise = null; throw error; });
  const model = await modelPromise;
  const size = Math.round(Math.min(image.width, image.height) * .70);
  const crop = selectedCrop ?? { x: (image.width - size) / 2, y: (image.height - size) / 2, size };
  return selectPrediction(predict(model, image, null), predict(model, image, crop), catalog, Boolean(selectedCrop));
}

