import { parseQr } from '../shared.js';
import { h, clear, api, toast, oops, pickFile } from '../ui.js';
import { byId, go } from '../app.js';
import { sampleDetail } from '../sampleui.js';

let jsqrLoading;
const loadJsQR = () => (jsqrLoading ??= new Promise((res, rej) => {
  if (window.jsQR) return res(window.jsQR);
  const s = document.createElement('script');
  s.src = '/vendor/jsqr/jsQR.js';
  s.onload = () => res(window.jsQR); s.onerror = () => { jsqrLoading = null; rej(new Error('Could not load the QR reader.')); };
  document.head.append(s);
}));

// Navigate to whatever a MinusAT code points at. Returns false when the text is not understood.
export async function openCode(text) {
  const t = String(text || '').trim();
  const q = parseQr(t);
  if (!q) {
    if (!t) return false;
    const { samples } = await api('GET', `/samples?q=${encodeURIComponent(t)}&limit=5`);
    const exact = samples.filter((s) => s.sample_id.toLowerCase() === t.toLowerCase());
    if (exact.length === 1) { sampleDetail(exact[0].id); return true; }
    if (samples.length) { go(`#/samples?q=${encodeURIComponent(t)}`); return true; }
    return false;
  }
  if (q.entity === 'sample') { await api('GET', `/samples/${q.id}`); sampleDetail(q.id); return true; }
  if (q.entity === 'box' || q.entity === 'bag') {
    if (!byId(q.entity === 'box' ? 'boxes' : 'bags', q.id)) throw new Error(`That ${q.entity} no longer exists.`);
    go(`#/${q.entity}/${q.id}`); return true;
  }
  if (q.entity === 'equipment') {
    if (!byId('equipment', q.id)) throw new Error('That freezer no longer exists.');
    go(`#/room?eq=${q.id}`); return true;
  }
  if (q.entity === 'rack') {
    const r = byId('racks', q.id);
    if (!r) throw new Error('That rack no longer exists.');
    go(`#/room?eq=${r.equipment_id}&rack=${r.id}&drawer=1`); return true;
  }
  return false;
}

export async function render(main) {
  let stream = null, raf = 0, busy = false, alive = true;
  const video = h('video', { playsInline: true, muted: true, 'aria-label': 'Camera preview' });
  const status = h('p', { class: 'muted small', role: 'status', style: { margin: '8px 0' } });
  const camBtn = h('button', { class: 'btn primary', onclick: () => (stream ? stop() : start()) }, '📷 Start camera');
  const canvas = document.createElement('canvas');
  const manual = h('input', { type: 'text', placeholder: 'Sample ID or code, e.g. MAT:box:12', 'aria-label': 'Sample ID or code', autocomplete: 'off', style: { flex: '1', minWidth: 0 } });

  async function found(text) {
    if (busy) return;
    busy = true;
    try {
      if (await openCode(text)) { status.textContent = `Found: ${text}`; if (navigator.vibrate) navigator.vibrate(60); } else status.textContent = `"${text}" is not a MinusAT label or a known sample ID.`;
    } catch (e) { status.textContent = e.message; }
    setTimeout(() => { busy = false; }, 1500);
  }
  function stop() {
    cancelAnimationFrame(raf);
    stream?.getTracks().forEach((t) => t.stop());
    stream = null; video.srcObject = null;
    video.classList.add('hidden');
    camBtn.textContent = '📷 Start camera';
  }
  async function start() {
    if (!navigator.mediaDevices?.getUserMedia) {
      status.textContent = location.protocol === 'https:' ? 'This browser has no camera access. Use "Scan a photo" instead.'
        : 'Live camera needs the secure (https://) address of MinusAT. Use "Scan a photo" instead, or open the https address shown when the server starts.';
      return;
    }
    try {
      const jsQR = await loadJsQR();
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      if (!alive) return stop();
      video.srcObject = stream; video.classList.remove('hidden');
      await video.play();
      camBtn.textContent = '■ Stop camera';
      status.textContent = 'Point the camera at a MinusAT QR label.';
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      let n = 0;
      const tick = () => {
        if (!stream) return;
        raf = requestAnimationFrame(tick);
        if (busy || n++ % 4 || video.readyState < 2 || !video.videoWidth) return;
        const scale = Math.min(1, 640 / video.videoWidth);
        canvas.width = Math.round(video.videoWidth * scale); canvas.height = Math.round(video.videoHeight * scale);
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
        if (code?.data) found(code.data);
      };
      tick();
    } catch (e) {
      stop();
      status.textContent = e.name === 'NotAllowedError' ? 'Camera permission was denied. Allow it in the browser settings, or use "Scan a photo".' : `Could not start the camera (${e.message}). Use "Scan a photo" instead.`;
    }
  }
  async function fromPhoto() {
    const file = await pickFile('image/*', 'environment');
    if (!file) return;
    try {
      const jsQR = await loadJsQR();
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, 1400 / Math.max(bmp.width, bmp.height));
      canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(img.data, img.width, img.height);
      if (code?.data) found(code.data); else status.textContent = 'No QR code found in that photo. Try again closer and with less glare.';
    } catch (e) { oops(e); }
  }
  video.classList.add('hidden');
  main.append(h('div', { class: 'page' }, h('div', { class: 'scanbox' },
    h('h1', { style: { fontSize: '20px', marginBottom: '6px' } }, 'Scan a label'),
    h('p', { class: 'muted', style: { marginBottom: '10px' } }, 'Scan the QR label on a freezer, rack, box, bag or vial to jump straight to it.'),
    h('div', { class: 'card' },
      video,
      h('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap', marginTop: '8px' } }, camBtn, h('button', { class: 'btn', onclick: fromPhoto }, '🖼 Scan a photo')),
      status),
    h('form', { class: 'card', onsubmit: (e) => { e.preventDefault(); if (manual.value.trim()) found(manual.value); } },
      h('label', { class: 'field' }, h('span', {}, 'Or type a sample ID / code'),
        h('div', { class: 'row', style: { gap: '8px' } }, manual, h('button', { class: 'btn primary', type: 'submit' }, 'Find'))))))); 
  return () => { alive = false; stop(); };
}
