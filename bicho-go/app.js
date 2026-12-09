import { classify, readCatalog, precaution } from './recognition.js';

const $ = (id) => document.getElementById(id);
const canvas = $('preview');
const catalog = readCatalog();
const database = new Promise((resolve, reject) => {
  const request = indexedDB.open('bicho-go-campo', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('photos', { keyPath: 'id' });
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
let active;
let bitmap;
let analysisId = 0;
let center = { x: .5, y: .5 };
let visibleGuideCount = 24;
$('voice').checked = localStorage.getItem('bicho-voice') !== 'off';

async function photos(operation, mode = 'readonly') {
  const db = await database;
  return new Promise((resolve, reject) => {
    const tx = db.transaction('photos', mode);
    const request = operation(tx.objectStore('photos'));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
}

function node(tag, label, parent, className) {
  const element = document.createElement(tag);
  if (label) element.textContent = label;
  if (className) element.className = className;
  parent?.append(element);
  return element;
}

function title(taxon) { return taxon.common || taxon.scientific; }

function say(text, manual = false) {
  if (!text || (!manual && !$('voice').checked)) return;
  if (window.BichoSpeech) {
    window.BichoSpeech.speak(text);
  } else if ('speechSynthesis' in window) {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'es-ES';
    speechSynthesis.cancel();
    speechSynthesis.speak(utterance);
  }
}

function announce(result, manual = false) {
  if (result?.status !== 'match') {
    say(result?.message, manual);
    return;
  }
  const { taxon } = result;
  const common = taxon.common ? taxon.common + '. Nombre científico: ' : '';
  say('Posible identificación: ' + common + taxon.scientific + '. ' + precaution(taxon).text, manual);
}

function renderResult() {
  const target = $('result');
  target.replaceChildren();
  const result = active?.result;
  $('speak').hidden = !result;
  $('save').hidden = result?.status !== 'match';
  $('rerun').disabled = Boolean(active?.busy);
  if (active?.busy) {
    node('h2', 'Analizando fotografía…', target);
    return;
  }
  if (result?.status === 'match') {
    const { taxon } = result;
    node('h2', title(taxon), target);
    if (taxon.common) node('p', 'Nombre científico: ' + taxon.scientific, target);
    node('p', 'Posible identificación · ' + result.source, target, 'quiet');
    const risk = precaution(taxon);
    node('p', risk.text, target, 'warning' + (risk.sting ? ' sting' : ''));
    return;
  }
  if (result?.status === 'ambiguous') {
    node('h2', 'Identificación sin confirmar', target);
    const list = node('ul', '', target);
    for (const taxon of result.candidates) {
      node('li', taxon.common ? taxon.common + ' · ' + taxon.scientific : taxon.scientific, list);
    }
    node('p', result.message, target, 'warning');
    return;
  }
  node('h2', result?.status === 'error' ? 'Análisis no disponible' : 'Identificación sin confirmar', target);
  node('p', result?.message || 'Puedes repetir el análisis con otra zona de la foto.', target);
}

function cropBox() {
  const size = Math.round(Math.min(bitmap.width, bitmap.height) * Number($('zoom').value) / 100);
  return {
    size,
    x: Math.round(Math.max(0, Math.min(bitmap.width - size, center.x * bitmap.width - size / 2))),
    y: Math.round(Math.max(0, Math.min(bitmap.height - size, center.y * bitmap.height - size / 2))),
  };
}

function redraw() {
  const scale = Math.min(1, 900 / Math.max(bitmap.width, bitmap.height));
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const { x, y, size } = cropBox();
  ctx.strokeStyle = '#e9ffad';
  ctx.lineWidth = Math.max(2, canvas.width / 185);
  ctx.setLineDash([12, 8]);
  ctx.strokeRect(x * scale, y * scale, size * scale, size * scale);
}

async function openPhoto(photo) {
  const decoded = await createImageBitmap(photo.image);
  bitmap?.close();
  bitmap = decoded;
  active = photo;
  center = { x: .5, y: .5 };
  $('zoom').value = 70;
  location.hash = 'explorar';
  $('review').hidden = false;
  $('feedback').textContent = '';
  redraw();
  renderResult();
  requestAnimationFrame(() => $('review').scrollIntoView());
}

async function runAnalysis(selected) {
  if (!active || active.busy) return;
  const request = ++analysisId;
  const photo = active;
  photo.busy = true;
  photo.result = null;
  renderResult();
  $('feedback').textContent = '';
  try {
    photo.result = await classify(bitmap, selected ? cropBox() : null, await catalog);
  } catch (error) {
    console.error(error);
    photo.result = { status: 'error', message: 'No se pudo ejecutar el modelo en este dispositivo. La foto queda en Pendientes.' };
  }
  photo.busy = false;
  try {
    await photos((store) => store.put(photo), 'readwrite');
  } catch (error) {
    if (request === analysisId) $('feedback').textContent = 'No se pudo guardar la foto en este dispositivo.';
  }
  if (request !== analysisId || active !== photo) return;
  renderResult();
  announce(photo.result);
}

async function addPhoto(file) {
  if (!file) return;
  try {
    const decoded = await createImageBitmap(file);
    const scale = Math.min(1, 1400 / Math.max(decoded.width, decoded.height));
    const resized = document.createElement('canvas');
    resized.width = Math.max(1, Math.round(decoded.width * scale));
    resized.height = Math.max(1, Math.round(decoded.height * scale));
    resized.getContext('2d').drawImage(decoded, 0, 0, resized.width, resized.height);
    decoded.close();
    const image = await new Promise((resolve) => resized.toBlob(resolve, 'image/jpeg', .88));
    if (!image) throw new Error('Empty image');
    analysisId++;
    await openPhoto({ id: crypto.randomUUID(), image, time: Date.now() });
    await runAnalysis(false);
  } catch (error) {
    console.error(error);
    window.alert('No se pudo abrir la fotografía. Prueba con otra imagen.');
  }
}

async function renderPhotos(saved, view) {
  const records = (await photos((store) => store.getAll())).filter((p) => Boolean(p.saved) === saved);
  view.querySelectorAll('img').forEach((img) => URL.revokeObjectURL(img.src));
  view.replaceChildren();
  if (!records.length) {
    node('p', saved ? 'Aún no has guardado ninguna especie.' : 'No tienes fotos pendientes.', view);
  }
  for (const photo of records.sort((a, b) => b.time - a.time)) {
    const card = node('article', '', view, 'card');
    const img = node('img', '', card);
    img.src = URL.createObjectURL(photo.image);
    img.alt = 'Fotografía de campo';
    node('h3', photo.result?.taxon ? title(photo.result.taxon) : 'Identificación pendiente', card);
    const controls = node('div', '', card, 'actions');
    node('button', 'Abrir', controls, 'primary').onclick = () => openPhoto(photo).then(() => announce(photo.result));
    node('button', saved ? 'Quitar de la colección' : 'Eliminar foto', controls, 'secondary').onclick = async () => {
      if (!confirm('¿Quieres quitar esta foto de Bicho Go?')) return;
      await photos((store) => store.delete(photo.id), 'readwrite');
      renderPhotos(saved, view);
    };
  }
}

const normalized = (name) => name.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');
async function renderGuide() {
  const taxa = await catalog;
  const filter = normalized($('search').value.trim());
  const matches = taxa.filter((taxon) => normalized(taxon.scientific + ' ' + taxon.common).includes(filter));
  const list = $('guide-list');
  list.replaceChildren();
  $('guide-count').textContent = matches.length.toLocaleString('es-ES') + ' entradas';
  for (const taxon of matches.slice(0, visibleGuideCount)) {
    const card = node('article', '', list, 'card');
    node('h3', title(taxon), card);
    if (taxon.common) node('p', taxon.scientific, card, 'quiet');
    if (taxon.reference?.startsWith('https://commons.wikimedia.org/')) {
      const link = node('a', 'Foto de referencia', card);
      link.href = taxon.reference;
      link.target = '_blank';
      link.rel = 'noopener';
    }
  }
  $('more').hidden = visibleGuideCount >= matches.length;
}

async function route() {
  const selected = location.hash.slice(1);
  const current = ['explorar', 'pendientes', 'coleccion', 'guia'].includes(selected) ? selected : 'explorar';
  document.querySelectorAll('.view').forEach((panel) => { panel.hidden = panel.id !== current; });
  document.querySelectorAll('nav a').forEach((link) => {
    if (link.hash === '#' + current) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  if (current === 'pendientes') await renderPhotos(false, $('pending-list'));
  if (current === 'coleccion') await renderPhotos(true, $('collection-list'));
  if (current === 'guia') await renderGuide();
}

function reportReadError(error) {
  console.error(error);
  const panel = document.querySelector('.view:not([hidden])');
  node('p', 'No se pudieron leer los datos locales.', panel, 'warning');
}

$('take').onclick = () => $('camera').click();
$('pick').onclick = () => $('gallery').click();
for (const id of ['camera', 'gallery']) {
  $(id).onchange = (event) => {
    addPhoto(event.target.files[0]);
    event.target.value = '';
  };
}
$('zoom').oninput = redraw;
canvas.onclick = (event) => {
  const box = canvas.getBoundingClientRect();
  center = { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height };
  redraw();
};
$('rerun').onclick = () => runAnalysis(true);
$('speak').onclick = () => announce(active.result, true);
$('voice').onchange = () => localStorage.setItem('bicho-voice', $('voice').checked ? 'on' : 'off');
$('save').onclick = async () => {
  try {
    const photo = active;
    const records = await photos((store) => store.getAll());
    if (records.some((record) => record.saved && record.result?.taxon?.id === photo.result.taxon.id)) {
      $('feedback').textContent = 'Esta especie ya está en tu colección.';
      return;
    }
    await photos((store) => store.put({ ...photo, saved: true }), 'readwrite');
    photo.saved = true;
    $('feedback').textContent = 'Guardada en mi colección.';
  } catch (error) {
    $('feedback').textContent = 'No se pudo guardar en la colección.';
  }
};
$('search').oninput = () => { visibleGuideCount = 24; renderGuide().catch(reportReadError); };
$('more').onclick = () => { visibleGuideCount += 24; renderGuide().catch(reportReadError); };
window.addEventListener('hashchange', () => route().catch(reportReadError));
route().catch(reportReadError);
if ('serviceWorker' in navigator && !window.BichoSpeech) {
  navigator.serviceWorker.register('./sw.js').catch(console.error);
}

