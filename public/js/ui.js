import { COLORS, GROUP_PATTERNS } from './shared.js';

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list' && k !== 'form') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  add(el, kids);
  return el;
}
function add(el, kids) {
  for (const k of kids) {
    if (k == null || k === false) continue;
    if (Array.isArray(k)) add(el, k);
    else el.append(k.nodeType ? k : document.createTextNode(String(k)));
  }
}
export const clear = (el) => { el.replaceChildren(); return el; };

export async function api(method, url, body) {
  let res;
  try {
    res = await fetch(`/api${url}`, {
      method, credentials: 'same-origin',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch { throw new Error('Cannot reach the MinusAT server.'); }
  const type = res.headers.get('content-type') || '';
  if (!res.ok) {
    const info = type.includes('json') ? await res.json() : {};
    const err = new Error(info.error || `Request failed (${res.status}).`);
    err.status = res.status;
    if (res.status === 401 && !url.startsWith('/login')) window.dispatchEvent(new Event('mat-signed-out'));
    throw err;
  }
  return type.includes('json') ? res.json() : res.blob();
}

let toastBox;
export function toast(msg, isErr = false) {
  if (!toastBox) { toastBox = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' }); document.body.append(toastBox); }
  const t = h('div', { class: `toast${isErr ? ' err' : ''}` }, msg);
  toastBox.append(t);
  setTimeout(() => t.remove(), isErr ? 5000 : 2600);
}
export const oops = (e) => { console.warn(e); toast(e.message || String(e), true); };

export function modal({ title, body, buttons = [], wide = false, onClose }) {
  const root = document.getElementById('overlays');
  const footer = h('footer', {}, buttons);
  const box = h('div', { class: `modal${wide ? ' wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('header', {}, h('h2', {}, title), h('button', { class: 'btn icon sm', 'aria-label': 'Close', onclick: () => close() }, '✕')),
    h('div', { class: 'body' }, body), buttons.length ? footer : null);
  const back = h('div', { class: 'backdrop' }, box);
  let down = null;
  back.addEventListener('pointerdown', (e) => { down = e.target; });
  back.addEventListener('click', (e) => { if (e.target === back && down === back) close(); });
  const onKey = (e) => { if (e.key === 'Escape' && root.lastElementChild === back) close(); };
  document.addEventListener('keydown', onKey);
  function close(result) {
    if (!back.isConnected) return;
    back.remove(); document.removeEventListener('keydown', onKey); onClose?.(result);
  }
  root.append(back);
  setTimeout(() => (box.querySelector('.body input, .body select, .body textarea, .body button') || box).focus?.(), 30);
  return { close, el: box, body: box.querySelector('.body') };
}

export function confirmBox(message, { ok = 'OK', danger = false, title = 'Please confirm' } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    const m = modal({
      title, body: h('p', {}, message), onClose: () => { if (!answered) resolve(false); },
      buttons: [h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'),
        h('button', { class: `btn ${danger ? 'danger' : 'primary'}`, onclick: () => { answered = true; resolve(true); m.close(); } }, ok)],
    });
  });
}

// Confirmation with an extra "don't ask again" tick box. Resolves { ok, skip }.
export function confirmCheck(message, { ok = 'OK', title = 'Please confirm', check = "Don't ask again" } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    const box = h('input', { type: 'checkbox' });
    const m = modal({
      title, onClose: () => { if (!answered) resolve({ ok: false, skip: false }); },
      body: h('div', {}, h('p', {}, message), h('label', { class: 'check-row' }, box, h('span', {}, check))),
      buttons: [h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'),
        h('button', { class: 'btn primary', onclick: () => { answered = true; resolve({ ok: true, skip: box.checked }); m.close(); } }, ok)],
    });
  });
}

// CSS background for a research-group logo: a colour plus one of GROUP_PATTERNS.
export function logoBackground(color, pattern) {
  const c = /^#[0-9a-f]{6}$/i.test(color || '') ? color : '#8a94ad';
  const n = parseInt(c.slice(1), 16);
  const light = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) > 150;
  const o = light ? 'rgba(0,0,0,.55)' : 'rgba(255,255,255,.8)';
  switch (GROUP_PATTERNS.includes(pattern) ? pattern : 'solid') {
    case 'stripes': return `repeating-linear-gradient(0deg, ${c} 0 20%, ${o} 20% 40%), ${c}`;
    case 'diagonal': return `repeating-linear-gradient(45deg, ${c} 0 18%, ${o} 18% 36%), ${c}`;
    case 'dots': return `radial-gradient(circle, ${o} 0 24%, transparent 28%) 0 0 / 50% 50%, ${c}`;
    case 'checks': return `conic-gradient(${o} 25%, transparent 0 50%, ${o} 0 75%, transparent 0) 0 0 / 50% 50%, ${c}`;
    case 'split': return `linear-gradient(135deg, transparent 50%, ${o} 50%), ${c}`;
    case 'cross': return `linear-gradient(${o}, ${o}) center / 26% 100% no-repeat, linear-gradient(${o}, ${o}) center / 100% 26% no-repeat, ${c}`;
    case 'ring': return `radial-gradient(circle, transparent 0 30%, ${o} 34% 56%, transparent 60%), ${c}`;
    default: return c;
  }
}
export function groupLogo(g, cls = '') {
  return h('i', { class: `glogo${g?.emoji ? ' emo' : ''}${cls ? ` ${cls}` : ''}`, 'aria-hidden': 'true', style: { background: logoBackground(g?.color, g?.pattern) } }, g?.emoji || null);
}

export function colorPicker(value, onChange) {
  let cur = value || COLORS[0];
  const wrap = h('div', { class: 'swatches' });
  const custom = h('input', { type: 'color', value: cur, 'aria-label': 'Custom colour', oninput: () => set(custom.value) });
  function set(c) { cur = c; draw(); onChange?.(c); }
  function draw() {
    clear(wrap);
    for (const c of COLORS) {
      wrap.append(h('button', { type: 'button', class: `swatch${c.toLowerCase() === cur.toLowerCase() ? ' on' : ''}`, style: { background: c },
        'aria-label': `Colour ${c}`, onclick: () => set(c) }));
    }
    custom.value = cur; wrap.append(custom);
  }
  draw();
  wrap.getValue = () => cur;
  return wrap;
}

// type 'custom' takes a ready-made element in f.input that has a getValue() method.
// fields: [{key,label,type:'text'|'number'|'date'|'password'|'textarea'|'select'|'color'|'checkbox'|'custom', options:[[value,label]], value, full, hint, attrs}]
export function buildForm(fields) {
  const inputs = {};
  const grid = h('div', { class: 'fields' });
  for (const f of fields) {
    if (!f) continue;
    let input;
    const v = f.value ?? '';
    if (f.type === 'select') {
      input = h('select', f.attrs, f.options.map(([val, label]) => h('option', { value: val ?? '', selected: String(val ?? '') === String(v) }, label)));
    } else if (f.type === 'textarea') input = h('textarea', { ...f.attrs, value: v });
    else if (f.type === 'color') input = colorPicker(v, f.onChange);
    else if (f.type === 'custom') input = f.input;
    else if (f.type === 'checkbox') input = h('input', { type: 'checkbox', checked: !!f.value });
    else input = h('input', { type: f.type || 'text', value: v, ...f.attrs });
    inputs[f.key] = input;
    grid.append(h(f.type === 'custom' ? 'div' : 'label', { class: `field${f.full || f.type === 'textarea' || f.type === 'color' ? ' full' : ''}` },
      h('span', {}, f.label), input, f.hint ? h('div', { class: 'hint' }, f.hint) : null));
  }
  grid.values = () => {
    const out = {};
    for (const f of fields) {
      if (!f) continue;
      const i = inputs[f.key];
      if (f.type === 'color' || f.type === 'custom') out[f.key] = i.getValue();
      else if (f.type === 'checkbox') out[f.key] = i.checked;
      else if (f.type === 'number') out[f.key] = i.value === '' ? null : Number(i.value);
      else out[f.key] = i.value === '' ? null : i.value;
    }
    return out;
  };
  grid.inputs = inputs;
  return grid;
}

export function formModal({ title, fields, submit, ok = 'Save', intro, extraButtons = [], wide }) {
  const form = buildForm(fields);
  const error = h('div', { class: 'error', role: 'alert' });
  const okBtn = h('button', { class: 'btn primary', type: 'submit' }, ok);
  const formEl = h('form', { onsubmit: async (e) => {
    e.preventDefault(); error.textContent = ''; okBtn.disabled = true;
    try { await submit(form.values(), m); m.close(); } catch (err) { error.textContent = err.message; } finally { okBtn.disabled = false; }
  } }, intro ? h('p', { class: 'muted' }, intro) : null, form, error, h('button', { type: 'submit', class: 'hidden' }));
  const m = modal({ title, body: formEl, wide,
    buttons: [...extraButtons, h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, 'Cancel'), okBtn] });
  okBtn.addEventListener('click', () => formEl.requestSubmit());
  m.form = form;
  return m;
}

export function download(blob, filename) {
  const a = h('a', { href: URL.createObjectURL(blob), download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
export function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(new Error('Could not read the file.'));
    r.readAsDataURL(file);
  });
}
export function pickFile(accept, capture) {
  return new Promise((resolve) => {
    const i = h('input', { type: 'file', accept, class: 'hidden' });
    if (capture) i.setAttribute('capture', 'environment');
    i.addEventListener('change', () => { resolve(i.files[0] || null); i.remove(); });
    i.addEventListener('cancel', () => { resolve(null); i.remove(); });
    document.body.append(i); i.click();
  });
}
async function shrinkImage(file, max = 1600) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((ok, bad) => { img.onload = ok; img.onerror = () => bad(new Error('That file is not a readable image.')); img.src = url; });
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = h('canvas', { width: Math.round(img.naturalWidth * k), height: Math.round(img.naturalHeight * k) });
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.82);
  } finally { URL.revokeObjectURL(url); }
}

// Photo strip for a freezer, rack, box, bag or sample. The camera opens directly on phones.
export function photoStrip(entity, id, canEdit) {
  const strip = h('div', { class: 'photos' });
  const wrap = h('div', {}, strip);
  async function load() {
    const list = await api('GET', `/photos?entity=${entity}&entity_id=${id}`);
    clear(strip);
    for (const p of list) {
      const src = `/api/photos/${p.id}`;
      strip.append(h('figure', {},
        h('img', { src, alt: `Photo taken ${p.created_at.slice(0, 10)}`, loading: 'lazy',
          onclick: () => modal({ title: 'Photo', wide: true, body: h('img', { src, alt: '', style: { width: '100%', borderRadius: '10px' } }) }) }),
        canEdit ? h('button', { class: 'btn icon sm danger', 'aria-label': 'Delete photo', onclick: async () => {
          if (!await confirmBox('Delete this photo?', { ok: 'Delete', danger: true })) return;
          try { await api('DELETE', `/photos/${p.id}`); load(); } catch (e) { oops(e); }
        } }, '✕') : null));
    }
    if (!list.length) strip.append(h('span', { class: 'muted small' }, 'No photos yet.'));
  }
  async function addPhoto(capture) {
    const file = await pickFile('image/*', capture);
    if (!file) return;
    try {
      await api('POST', '/photos', { entity, entity_id: id, dataUrl: await shrinkImage(file) });
      toast('Photo saved'); load();
    } catch (e) { oops(e); }
  }
  if (canEdit) {
    wrap.append(h('div', { class: 'row', style: { marginTop: '8px' } },
      h('button', { class: 'btn sm', onclick: () => addPhoto(true) }, '📷 Take photo'),
      h('button', { class: 'btn sm', onclick: () => addPhoto(false) }, 'Choose image')));
  }
  load().catch(oops);
  return wrap;
}

// items: [{text, title, lines:[...]}] — opens a printable sheet of QR labels.
export function printLabels(items) {
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const html = `<!doctype html><meta charset="utf-8"><title>MinusAT labels</title><style>
    body{font:11px system-ui,sans-serif;margin:8mm;color:#000}
    .l{display:inline-flex;gap:2mm;align-items:center;width:62mm;height:27mm;border:1px dashed #999;border-radius:2mm;padding:1.5mm;margin:1mm;overflow:hidden;vertical-align:top;break-inside:avoid}
    .l img{width:23mm;height:23mm;flex:none}.l b{display:block;font-size:12px;overflow-wrap:anywhere}.l span{display:block;color:#333}
    .bar{margin-bottom:6mm}@media print{.bar{display:none}}</style>
    <div class="bar"><button onclick="print()">Print labels</button> ${items.length} label(s) · 62 × 27 mm</div>
    ${items.map((i) => `<div class="l"><img src="/api/qr?text=${encodeURIComponent(i.text)}" alt=""><div><b>${esc(i.title)}</b>${(i.lines || []).filter(Boolean).map((l) => `<span>${esc(l)}</span>`).join('')}</div></div>`).join('')}`;
  const w = window.open('', '_blank');
  if (!w) { toast('Allow pop-ups to print labels.', true); return; }
  w.document.write(html); w.document.close();
}

export const fmtDate = (s) => (s ? String(s).slice(0, 10) : '—');
export const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
