import { h, clear, api, toast, oops, confirmBox, formModal } from '../ui.js';
import { S, refresh } from '../app.js';

const NS = 'http://www.w3.org/2000/svg';
function s(tag, attrs, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) el.setAttribute(k, v);
  el.append(...kids.flat().filter((k) => k != null));
  return el;
}
const snap = (v, g = 10) => Math.round(v / g) * g;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export async function render(main) {
  let plan = structuredClone(S.data.plan);
  plan.walls ||= []; plan.doors ||= []; plan.windows ||= []; plan.boards ||= [];
  let eqs = S.data.equipment.map((e) => ({ ...e }));
  let tool = 'select';
  let sel = null; // {type:'eq'|'wall'|'door'|'window'|'board', ref}
  let drag = null;
  let saving = 0;

  const status = h('span', { class: 'muted small', role: 'status' }, 'All changes are saved automatically');
  const bar = h('div', { class: 'planbar', 'data-tut': 'planbar' });
  const svg = s('svg', { role: 'img', 'aria-label': 'Floor plan editor' });
  const stage = h('div', { class: 'planstage' }, svg);
  const hint = h('div', { class: 'planbar small muted', style: { borderBottom: '0', borderTop: '1px solid var(--line)' } });
  main.append(h('div', { style: { display: 'flex', flexDirection: 'column' } }, bar, stage, hint));

  const setStatus = (t) => { status.textContent = t; };
  async function run(fn) {
    saving++; setStatus('Saving…');
    try { await fn(); } catch (e) { oops(e); } finally { if (!--saving) setStatus('Saved ✓'); }
  }
  const savePlan = () => run(async () => { await api('PUT', '/floorplan', plan); S.data.plan = structuredClone(plan); });
  const saveEq = (e) => run(async () => {
    await api('PUT', `/equipment/${e.id}`, { x: e.x, z: e.z, rot: e.rot });
    const live = S.data.equipment.find((x) => x.id === e.id); if (live) Object.assign(live, { x: e.x, z: e.z, rot: e.rot });
  });

  // footprint half-extents of equipment along room axes
  const half = (e) => (e.rot % 180 === 0 ? [e.w / 2, e.d / 2] : [e.d / 2, e.w / 2]);
  function clampEq(e) {
    const [hx, hz] = half(e);
    e.x = clamp(e.x, hx, Math.max(hx, plan.w - hx)); e.z = clamp(e.z, hz, Math.max(hz, plan.d - hz));
  }
  // doors and windows snap onto the nearest outer wall when close to it
  function snapOpening(o) {
    const dist = [[o.z, 0, 'top'], [plan.d - o.z, 0, 'bottom'], [o.x, 90, 'left'], [plan.w - o.x, 90, 'right']].sort((a, b) => a[0] - b[0])[0];
    if (dist[0] < 40) {
      o.rot = dist[1];
      if (dist[2] === 'top') o.z = 0; else if (dist[2] === 'bottom') o.z = plan.d; else if (dist[2] === 'left') o.x = 0; else o.x = plan.w;
    }
    o.x = clamp(o.x, 0, plan.w); o.z = clamp(o.z, 0, plan.d);
  }

  function point(ev) {
    const m = svg.getScreenCTM();
    if (!m) return { x: 0, z: 0 };
    const p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(m.inverse());
    return { x: p.x, z: p.y };
  }

  function drawBar() {
    clear(bar);
    const tbtn = (id, label, title) => h('button', { class: `btn sm${tool === id ? ' on' : ''}`, 'aria-pressed': String(tool === id), title, onclick: () => { tool = id; sel = null; drawBar(); draw(); } }, label);
    const preset = h('select', { 'aria-label': 'Freezer model to add', style: { maxWidth: '230px' } },
      S.data.presets.map((p) => h('option', { value: p.key }, p.model || p.key)));
    const wIn = h('input', { type: 'number', min: 200, max: 5000, step: 10, value: plan.w, 'aria-label': 'Room width in cm', style: { width: '84px' } });
    const dIn = h('input', { type: 'number', min: 200, max: 5000, step: 10, value: plan.d, 'aria-label': 'Room depth in cm', style: { width: '84px' } });
    const resize = async () => {
      plan.w = clamp(Number(wIn.value) || plan.w, 200, 5000); plan.d = clamp(Number(dIn.value) || plan.d, 200, 5000);
      wIn.value = plan.w; dIn.value = plan.d;
      for (const o of [...plan.doors, ...plan.windows, ...plan.boards]) snapOpening(o);
      for (const w of plan.walls) { w.x1 = clamp(w.x1, 0, plan.w); w.x2 = clamp(w.x2, 0, plan.w); w.z1 = clamp(w.z1, 0, plan.d); w.z2 = clamp(w.z2, 0, plan.d); }
      draw(); await savePlan();
      for (const e of eqs) { const b = [e.x, e.z]; clampEq(e); if (b[0] !== e.x || b[1] !== e.z) await saveEq(e); }
      draw();
    };
    wIn.onchange = resize; dIn.onchange = resize;
    bar.append(
      h('a', { class: 'btn sm', href: '#/room' }, '← 3D room'),
      tbtn('select', '☝ Select / move', 'Select and drag items'), tbtn('wall', '▬ Wall', 'Drag to draw an inner wall'),
      tbtn('door', '🚪 Door', 'Click to place a door'), tbtn('window', '▭ Window', 'Click to place a window'),
      tbtn('board', '📌 Notice board', 'Click to hang a notice board on a wall'),
      h('span', { class: 'row', style: { gap: '4px' } }, preset, h('button', { class: 'btn sm primary', 'data-tut': 'add-eq', onclick: () => addEq(preset.value) }, '+ Add freezer')),
      h('span', { class: 'row small', style: { gap: '4px' } }, 'Room', wIn, '×', dIn, 'cm'),
      h('span', { class: 'grow' }), status);
    drawHint();
  }

  function drawHint() {
    clear(hint);
    if (!sel) {
      hint.append({ select: 'Tap an item to select it, drag to move it. Freezer fronts are marked with a blue edge, the door hinge with a dot.', wall: 'Drag on the plan to draw an inner wall.', door: 'Tap the plan to place a door (it snaps to the nearest outer wall).', window: 'Tap the plan to place a window (it snaps to the nearest outer wall).', board: 'Tap the plan near a wall to hang a notice board. Everyone can then leave notes on it in the 3D room.' }[tool]);
      return;
    }
    const r = sel.ref;
    const label = sel.type === 'eq' ? r.name : sel.type === 'board' ? `📌 ${r.title || 'Notice board'}` : sel.type[0].toUpperCase() + sel.type.slice(1);
    hint.append(h('b', { style: { color: 'var(--text)' } }, label));
    if (sel.type !== 'wall') hint.append(h('button', { class: 'btn sm', onclick: rotateSel }, '⟳ Rotate 90°'));
    if (sel.type === 'eq') {
      const table = h('select', { 'aria-label': 'Side table', 'data-act': 'side-table', onchange: () => setEq(r, { side_table: table.value || null }) },
        [['', 'No table'], ['left', 'Table on the left'], ['right', 'Table on the right']].map(([v, t]) => h('option', { value: v, selected: (r.side_table ?? '') === v }, t)));
      hint.append(h('button', { class: 'btn sm', onclick: () => renameEq(r) }, '✎ Rename'),
        h('button', { class: 'btn sm', 'data-act': 'swap-hinge', title: 'Hinge the door on the other side', onclick: () => setEq(r, { hinge: r.hinge === 'right' ? 'left' : 'right' }) }, `⇄ Swap hinge (now ${r.hinge === 'right' ? 'right' : 'left'})`),
        table, h('a', { class: 'btn sm', href: `#/room?eq=${r.id}` }, 'Open in 3D'));
    }
    if (sel.type === 'door' || sel.type === 'window') {
      const w = h('input', { type: 'number', min: 40, max: 400, step: 5, value: r.w, 'aria-label': 'Width in cm', style: { width: '80px' }, onchange: () => { r.w = clamp(Number(w.value) || r.w, 40, 400); w.value = r.w; draw(); savePlan(); } });
      hint.append(h('span', { class: 'row', style: { gap: '4px' } }, 'Width', w, 'cm'));
    }
    if (sel.type === 'board') {
      const num = (key, label, min, max) => {
        const i = h('input', { type: 'number', min, max, step: 5, value: r[key], 'aria-label': `${label} in cm`, style: { width: '74px' },
          onchange: () => { r[key] = clamp(Number(i.value) || r[key], min, max); i.value = r[key]; draw(); savePlan(); } });
        return h('span', { class: 'row', style: { gap: '4px' } }, label, i, 'cm');
      };
      hint.append(num('w', 'Width', 30, 400), num('h', 'Height', 30, 200), num('y', 'Centre above floor', 40, 240),
        h('button', { class: 'btn sm', onclick: () => renameBoard(r) }, '✎ Rename'),
        h('button', { class: 'btn sm', title: 'Show the board on the other side of its wall', onclick: () => { r.flip = !r.flip; draw(); savePlan(); } }, '⇄ Flip side'));
    }
    hint.append(h('button', { class: 'btn sm danger', onclick: deleteSel }, '🗑 Delete'));
  }

  async function addEq(key) {
    const p = S.data.presets.find((x) => x.key === key);
    if (!p) return;
    const n = eqs.filter((e) => e.kind === p.kind).length + 1;
    const e = { name: `${p.kind === 'm20' ? 'M20' : 'ULT'}-${String(n).padStart(2, '0')}`, kind: p.kind, model: p.model, w: p.w, d: p.d, h: p.h, temp: p.temp, tiers: p.tiers, slots: p.slots, rot: 0, x: plan.w / 2, z: plan.d / 2 };
    // first free spot along the back wall, otherwise the room centre
    const gap = 15;
    for (let x = p.w / 2 + gap; x <= plan.w - p.w / 2; x += 10) {
      const z = p.d / 2 + 10;
      if (!eqs.some((o) => { const [hx, hz] = half(o); return Math.abs(o.x - x) < hx + p.w / 2 + gap / 2 && Math.abs(o.z - z) < hz + p.d / 2; })) { e.x = x; e.z = z; break; }
    }
    clampEq(e);
    await run(async () => {
      const { id } = await api('POST', '/equipment', e);
      await refresh();
      eqs = S.data.equipment.map((x) => ({ ...x }));
      sel = { type: 'eq', ref: eqs.find((x) => x.id === id) };
      tool = 'select'; drawBar(); draw();
      toast(`${e.name} added — drag it into place`);
    });
  }

  async function setEq(e, patch) {
    try {
      await api('PUT', `/equipment/${e.id}`, patch);
      Object.assign(e, patch);
      const live = S.data.equipment.find((x) => x.id === e.id); if (live) Object.assign(live, patch);
      setStatus('Saved ✓');
    } catch (err) { oops(err); }
    draw(); drawHint();
  }

  function renameEq(e) {
    formModal({ title: 'Rename freezer', fields: [{ key: 'name', label: 'Name', value: e.name, full: true, attrs: { required: true, maxLength: 60 } }],
      submit: async (v) => { await api('PUT', `/equipment/${e.id}`, { name: v.name }); e.name = v.name; await refresh(); draw(); drawHint(); } });
  }

  function renameBoard(b) {
    formModal({ title: 'Rename notice board', fields: [{ key: 'title', label: 'Title', value: b.title || '', full: true, attrs: { required: true, maxLength: 40 } }],
      submit: async (v) => { b.title = v.title; await savePlan(); draw(); drawHint(); } });
  }

  function rotateSel() {
    if (!sel) return;
    const r = sel.ref;
    if (sel.type === 'eq') { r.rot = (r.rot + 90) % 360; clampEq(r); draw(); saveEq(r); } else { r.rot = r.rot === 0 ? 90 : 0; draw(); savePlan(); }
  }

  async function deleteSel() {
    if (!sel) return;
    const { type, ref } = sel;
    if (type === 'eq') {
      if (!await confirmBox(`Delete "${ref.name}"?`, { ok: 'Delete', danger: true })) return;
      try { await api('DELETE', `/equipment/${ref.id}`); } catch (err) {
        if (err.status !== 409) return oops(err);
        if (!await confirmBox(`${err.message} Delete the freezer together with everything stored in it? This cannot be undone.`, { ok: 'Delete everything', danger: true })) return;
        try { await api('DELETE', `/equipment/${ref.id}?force=1`); } catch (e2) { return oops(e2); }
      }
      await refresh(); eqs = S.data.equipment.map((x) => ({ ...x })); toast('Freezer deleted');
    } else {
      if (type === 'board') {
        const n = (S.data.notices || []).filter((x) => x.board_id === ref.id).length;
        if (n && !await confirmBox(`Delete "${ref.title || 'Notice board'}" and its ${n} note${n === 1 ? '' : 's'}?`, { ok: 'Delete', danger: true })) return;
        S.data.notices = (S.data.notices || []).filter((x) => x.board_id !== ref.id);
      }
      const list = plan[`${type}s`]; list.splice(list.indexOf(ref), 1); savePlan();
    }
    sel = null; draw(); drawHint();
  }

  function draw() {
    clear(svg);
    const pad = Math.max(60, Math.max(plan.w, plan.d) * 0.06);
    svg.setAttribute('viewBox', `${-pad} ${-pad} ${plan.w + pad * 2} ${plan.d + pad * 2}`);
    const fs = Math.max(14, Math.max(plan.w, plan.d) / 45);
    const is = (type, ref) => sel && sel.type === type && sel.ref === ref;
    svg.append(s('defs', {}, s('pattern', { id: 'grid', width: 100, height: 100, patternUnits: 'userSpaceOnUse' },
      s('path', { d: 'M100 0H0V100', fill: 'none', stroke: 'var(--line)', 'stroke-width': 1.5 }))));
    svg.append(s('rect', { x: 0, y: 0, width: plan.w, height: plan.d, fill: 'var(--panel)' }),
      s('rect', { x: 0, y: 0, width: plan.w, height: plan.d, fill: 'url(#grid)' }),
      s('rect', { x: 0, y: 0, width: plan.w, height: plan.d, fill: 'none', stroke: 'var(--text)', 'stroke-width': 12, 'stroke-linejoin': 'round' }),
      s('text', { x: plan.w / 2, y: -pad / 3, 'text-anchor': 'middle', 'font-size': fs, fill: 'var(--muted)' }, `${plan.w} cm`),
      s('text', { x: -pad / 3, y: plan.d / 2, 'text-anchor': 'middle', 'font-size': fs, fill: 'var(--muted)', transform: `rotate(-90 ${-pad / 3} ${plan.d / 2})` }, `${plan.d} cm`),
      s('text', { x: plan.w / 2, y: plan.d + pad * 0.7, 'text-anchor': 'middle', 'font-size': fs, fill: 'var(--muted)' }, 'grid squares = 1 m · bottom edge = default 3D viewpoint'));

    for (const w of plan.walls) {
      const el = s('line', { x1: w.x1, y1: w.z1, x2: w.x2, y2: w.z2, stroke: is('wall', w) ? 'var(--accent)' : 'var(--text)', 'stroke-width': 12, 'stroke-linecap': 'round', style: 'cursor:move' });
      el._hit = { type: 'wall', ref: w }; svg.append(el);
    }
    for (const type of ['window', 'door']) {
      for (const o of plan[`${type}s`]) {
        const g = s('g', { transform: `translate(${o.x} ${o.z}) rotate(${o.rot})`, style: 'cursor:move' },
          s('rect', { x: -o.w / 2, y: -9, width: o.w, height: 18, rx: 3, fill: type === 'door' ? 'var(--warn)' : 'var(--cyan)', stroke: is(type, o) ? 'var(--accent)' : 'var(--text)', 'stroke-width': is(type, o) ? 6 : 2 }),
          s('text', { x: 0, y: -16, 'text-anchor': 'middle', 'font-size': fs * 0.8, fill: 'var(--muted)' }, type));
        g._hit = { type, ref: o }; svg.append(g);
      }
    }
    for (const o of plan.boards) {
      const g = s('g', { transform: `translate(${o.x} ${o.z}) rotate(${o.rot})`, style: 'cursor:move' },
        s('rect', { x: -o.w / 2, y: -8, width: o.w, height: 16, rx: 3, fill: '#c9955c', stroke: is('board', o) ? 'var(--accent)' : 'var(--text)', 'stroke-width': is('board', o) ? 6 : 2 }),
        s('text', { x: 0, y: 26 + fs * 0.4, 'text-anchor': 'middle', 'font-size': fs * 0.8, fill: 'var(--muted)' }, `📌 ${o.title || 'Notice board'}`));
      g._hit = { type: 'board', ref: o }; svg.append(g);
    }
    for (const e of eqs) {
      const on = is('eq', e);
      const hx = (e.hinge === 'right' ? 1 : -1) * (e.w / 2 - 6), td = clamp(e.d, 50, 75), ts = e.side_table === 'left' ? -1 : 1;
      const g = s('g', { transform: `translate(${e.x} ${e.z}) rotate(${e.rot})`, style: 'cursor:move' },
        e.side_table ? s('rect', { class: 'plan-table', x: ts * (e.w / 2 + 6 + 30) - 30, y: -td / 2, width: 60, height: td, rx: 4, fill: 'var(--panel2)', stroke: 'var(--muted)', 'stroke-width': 3, 'stroke-dasharray': '10 7' }) : null,
        s('rect', { x: -e.w / 2, y: -e.d / 2, width: e.w, height: e.d, rx: 6, fill: e.kind === 'm20' ? 'var(--panel2)' : 'var(--bg)', stroke: on ? 'var(--accent)' : 'var(--text)', 'stroke-width': on ? 7 : 3 }),
        s('line', { x1: -e.w / 2 + 6, y1: e.d / 2 - 4, x2: e.w / 2 - 6, y2: e.d / 2 - 4, stroke: 'var(--accent)', 'stroke-width': 8, 'stroke-linecap': 'round' }),
        s('circle', { class: 'plan-hinge', cx: hx, cy: e.d / 2 - 4, r: 9, fill: 'var(--warn)', stroke: 'var(--text)', 'stroke-width': 2 }),
        s('text', { x: 0, y: 0, 'text-anchor': 'middle', 'dominant-baseline': 'middle', 'font-size': fs, 'font-weight': 700, fill: 'var(--text)', transform: `rotate(${-e.rot})` }, e.name));
      g._hit = { type: 'eq', ref: e }; svg.append(g);
    }
    if (drag?.type === 'newwall') svg.append(s('line', { x1: drag.x1, y1: drag.z1, x2: drag.x2, y2: drag.z2, stroke: 'var(--accent)', 'stroke-width': 12, 'stroke-linecap': 'round', 'stroke-dasharray': '20 16' }));
  }

  const hitOf = (el) => { while (el && el !== svg) { if (el._hit) return el._hit; el = el.parentNode; } return null; };

  svg.addEventListener('pointerdown', (ev) => {
    if (ev.button > 0) return;
    const p = point(ev);
    svg.setPointerCapture(ev.pointerId);
    if (tool === 'wall') {
      const x = clamp(snap(p.x), 0, plan.w), z = clamp(snap(p.z), 0, plan.d);
      drag = { type: 'newwall', x1: x, z1: z, x2: x, z2: z };
    } else if (tool === 'door' || tool === 'window') {
      const o = { x: snap(p.x), z: snap(p.z), rot: 0, w: tool === 'door' ? 90 : 120 };
      snapOpening(o); plan[`${tool}s`].push(o);
      sel = { type: tool, ref: o }; tool = 'select'; drawBar(); draw(); savePlan();
    } else if (tool === 'board') {
      const id = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('');
      const o = { id, x: snap(p.x), z: snap(p.z), rot: 0, flip: false, w: 120, h: 90, y: 150, title: 'Notice board' };
      snapOpening(o); plan.boards.push(o);
      sel = { type: 'board', ref: o }; tool = 'select'; drawBar(); draw(); savePlan();
    } else {
      const hit = hitOf(ev.target);
      sel = hit;
      if (hit) {
        const r = hit.ref;
        drag = { type: 'move', hit, p0: p, moved: false, o: hit.type === 'wall' ? { ...r } : { x: r.x, z: r.z } };
      }
      draw(); drawHint();
    }
  });
  svg.addEventListener('pointermove', (ev) => {
    if (!drag) return;
    const p = point(ev);
    if (drag.type === 'newwall') {
      let x = clamp(snap(p.x), 0, plan.w), z = clamp(snap(p.z), 0, plan.d);
      if (Math.abs(x - drag.x1) < 25) x = drag.x1; else if (Math.abs(z - drag.z1) < 25) z = drag.z1;
      drag.x2 = x; drag.z2 = z; draw(); return;
    }
    const dx = p.x - drag.p0.x, dz = p.z - drag.p0.z;
    if (!drag.moved && Math.hypot(dx, dz) < 6) return;
    drag.moved = true;
    const r = drag.hit.ref, o = drag.o;
    if (drag.hit.type === 'wall') {
      const mx = clamp(snap(dx), -Math.min(o.x1, o.x2), plan.w - Math.max(o.x1, o.x2));
      const mz = clamp(snap(dz), -Math.min(o.z1, o.z2), plan.d - Math.max(o.z1, o.z2));
      Object.assign(r, { x1: o.x1 + mx, x2: o.x2 + mx, z1: o.z1 + mz, z2: o.z2 + mz });
    } else if (drag.hit.type === 'eq') {
      r.x = snap(o.x + dx, 5); r.z = snap(o.z + dz, 5); clampEq(r);
    } else {
      r.x = snap(o.x + dx); r.z = snap(o.z + dz); snapOpening(r);
    }
    draw();
  });
  const up = (ev) => {
    if (!drag) return;
    const d = drag; drag = null;
    if (d.type === 'newwall') {
      if (Math.hypot(d.x2 - d.x1, d.z2 - d.z1) >= 30) {
        const w = { x1: d.x1, z1: d.z1, x2: d.x2, z2: d.z2 };
        plan.walls.push(w); sel = { type: 'wall', ref: w }; savePlan();
      }
      draw(); drawHint(); return;
    }
    if (d.moved && ev.type === 'pointerup') { if (d.hit.type === 'eq') saveEq(d.hit.ref); else savePlan(); }
  };
  svg.addEventListener('pointerup', up);
  svg.addEventListener('pointercancel', up);

  const onKey = (ev) => {
    if (!sel || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || '') || document.querySelector('#overlays .backdrop')) return;
    if (ev.key === 'Delete') deleteSel();
    else if (ev.key.toLowerCase() === 'r') rotateSel();
  };
  document.addEventListener('keydown', onKey);

  drawBar(); draw();
  return () => document.removeEventListener('keydown', onKey);
}
