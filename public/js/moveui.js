// Shared "move to…" and "duplicate" dialogs, plus the move confirmation used by drag and drop.
import { BOX_KINDS, capacity, posLabel } from './shared.js';
import { h, clear, api, toast, modal, confirmCheck, formModal } from './ui.js';
import { S, canEdit } from './app.js';

// ---------- move confirmation ----------
let bypass = false;
export function resetMoveBypass() { bypass = false; }
export async function confirmMove(message) {
  if (bypass) return true;
  const r = await confirmCheck(message, { ok: 'Move', title: 'Confirm move', check: "Don't ask again until I exit this freezer" });
  if (r.ok && r.skip) bypass = true;
  return r.ok;
}

// ---------- helpers on the cached storage tree ----------
const D = () => S.data;
const eqOf = (id) => D().equipment.find((e) => e.id === Number(id));
const rackOf = (id) => D().racks.find((r) => r.id === Number(id));
const boxOf = (id) => D().boxes.find((b) => b.id === Number(id));
const racksOn = (eqId, tier) => D().racks.filter((r) => r.equipment_id === Number(eqId) && r.tier === Number(tier)).sort((a, b) => a.slot - b.slot);
const bagsOn = (eqId, tier) => D().bags.filter((b) => b.equipment_id === Number(eqId) && b.tier === Number(tier));
const boxesIn = (rackId, drawer) => D().boxes.filter((b) => b.rack_id === Number(rackId) && (drawer == null || b.drawer === Number(drawer)));
const shelfName = (eq, t) => `Shelf ${t}${t === 1 ? ' (top)' : t === eq.tiers ? ' (bottom)' : ''}`;
const range = (n) => Array.from({ length: n }, (_, i) => i + 1);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : (/(x|s)$/.test(word) ? 'es' : 's')}`;

export function countText(c = {}) {
  const parts = [];
  if (c.racks) parts.push(plural(c.racks, 'rack'));
  if (c.boxes) parts.push(plural(c.boxes, 'box'));
  if (c.bags) parts.push(plural(c.bags, 'bag'));
  if (c.samples) parts.push(plural(c.samples, 'sample'));
  return parts.join(', ');
}

// ---------- cascading location picker ----------
// steps: [{ key, label, show?(v), options(v) -> [[value, label, disabled]] (may be async) }]
function pickLocation({ title, intro, steps, start = {}, ok = 'Move here', checks = [], submit }) {
  const v = { ...start };
  const grid = h('div', { class: 'fields' });
  const error = h('div', { class: 'error', role: 'alert' });
  const okBtn = h('button', { class: 'btn primary', type: 'button' }, ok);
  const boxes = checks.map((c) => ({ ...c, input: h('input', { type: 'checkbox', checked: c.value !== false }) }));
  const rows = steps.map((s) => {
    const select = h('select', { 'data-key': s.key });
    const row = h('label', { class: 'field full' }, h('span', {}, s.label), select);
    select.addEventListener('change', () => { v[s.key] = select.value; build(steps.indexOf(s) + 1); });
    grid.append(row);
    return { s, select, row };
  });
  let token = 0;
  async function build(from) {
    const mine = ++token;
    okBtn.disabled = true;
    error.textContent = '';
    for (let i = from; i < rows.length; i++) {
      const { s, select, row } = rows[i];
      const shown = !s.show || s.show(v);
      row.classList.toggle('hidden', !shown);
      if (!shown) { delete v[s.key]; continue; }
      let opts;
      try { opts = await s.options(v); } catch (e) { opts = []; error.textContent = e.message; }
      if (mine !== token) return;
      clear(select);
      const usable = opts.filter((o) => !o[2]);
      const keep = usable.find((o) => String(o[0]) === String(v[s.key]));
      const chosen = keep ?? usable[0];
      if (!opts.length) select.append(h('option', { value: '', disabled: true, selected: true }, '— nothing available —'));
      else if (!chosen) select.append(h('option', { value: '', disabled: true, selected: true }, '— no free place here —'));
      for (const [val, label, off] of opts) select.append(h('option', { value: String(val), disabled: !!off, selected: !!chosen && String(chosen[0]) === String(val) }, label));
      if (chosen) v[s.key] = String(chosen[0]); else delete v[s.key];
    }
    okBtn.disabled = rows.some(({ s }) => (!s.show || s.show(v)) && v[s.key] == null);
  }
  const m = modal({
    title,
    body: h('div', {}, intro ? h('p', { class: 'muted' }, intro) : null, grid,
      boxes.map((c) => h('label', { class: 'check-row' }, c.input, h('span', {}, c.label))), error),
    buttons: [h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, 'Cancel'), okBtn],
  });
  okBtn.addEventListener('click', async () => {
    okBtn.disabled = true; error.textContent = '';
    const flags = Object.fromEntries(boxes.map((c) => [c.key, c.input.checked]));
    try { await submit({ ...v }, flags); m.close(); } catch (e) { error.textContent = e.message; okBtn.disabled = false; }
  });
  build(0);
  return m;
}

// Which level the user is choosing decides what counts as a usable shelf, rack or drawer.
// level: 'shelf' (an empty shelf) | 'slot' (a free rack place) | 'drawer' (an empty drawer) | 'place' (a free box place) | 'box' (an existing box)
function drawerOk(level, rack, n, self) {
  const here = boxesIn(rack.id, n);
  if (level === 'drawer') return !here.length;
  if (level === 'place') return here.filter((b) => b.id !== self).length < rack.depth;
  return here.length > 0;
}
const rackOk = (level, rack, self) => range(rack.drawers).some((n) => drawerOk(level, rack, n, self));
function tierOk(level, eq, t, self) {
  const racks = racksOn(eq.id, t), bags = bagsOn(eq.id, t);
  if (level === 'shelf') return !racks.length && !bags.length;
  if (level === 'slot') { const n = racks.filter((r) => r.id !== self).length; return n < eq.slots - (bags.length ? 1 : 0); }
  return racks.some((r) => rackOk(level, r, self));
}
function chain(level, self) {
  const steps = [
    { key: 'eq', label: 'Freezer', options: () => D().equipment.map((e) => [e.id, `${e.name}${e.model ? ` · ${e.model}` : ''}`, !range(e.tiers).some((t) => tierOk(level, e, t, self))]) },
    { key: 'tier', label: 'Shelf', options: (v) => { const e = eqOf(v.eq); return range(e.tiers).map((t) => {
      const nr = racksOn(e.id, t).length, nb = bagsOn(e.id, t).length;
      return [t, `${shelfName(e, t)} · ${[nr ? plural(nr, 'rack') : '', nb ? plural(nb, 'bag') : ''].filter(Boolean).join(', ') || 'empty'}`, !tierOk(level, e, t, self)];
    }); } },
  ];
  if (level === 'shelf') return steps;
  if (level === 'slot') {
    steps.push({ key: 'slot', label: 'Place on shelf', options: (v) => { const e = eqOf(v.eq); return range(e.slots).map((s) => {
      const r = racksOn(e.id, v.tier).find((x) => x.slot === s);
      return [s, `Place ${s}${r ? ` · ${r.id === self ? 'this rack' : r.name}` : ' · free'}`, !!r];
    }); } });
    return steps;
  }
  steps.push({ key: 'rack', label: 'Rack', options: (v) => racksOn(v.eq, v.tier).map((r) => [r.id, `${r.name} · place ${r.slot}`, !rackOk(level, r, self)]) },
    { key: 'drawer', label: 'Drawer', options: (v) => { const r = rackOf(v.rack); return range(r.drawers).map((n) =>
      [n, `Drawer ${n} · ${boxesIn(r.id, n).length}/${r.depth} boxes`, !drawerOk(level, r, n, self)]); } });
  if (level === 'place') {
    steps.push({ key: 'place', label: 'Place in drawer', options: (v) => { const r = rackOf(v.rack); return range(r.depth).map((p) => {
      const b = boxesIn(r.id, v.drawer).find((x) => x.pos === p);
      return [p, `Place ${p}${p === 1 ? ' (front)' : ''}${b ? ` · ${b.id === self ? 'this box' : b.name}` : ' · free'}`, !!b];
    }); } });
  }
  return steps;
}
const startOfRack = (r, extra = {}) => (r ? { eq: r.equipment_id, tier: r.tier, rack: r.id, ...extra } : {});
const tables = () => D().equipment.filter((e) => e.side_table);
const tableStep = (show) => ({ key: 'table', label: 'Table', show, options: () => tables().map((e) => [e.id, `Table next to ${e.name}`]) });

// ---------- samples ----------
export function moveSample(s, after) {
  const box = s.box_id != null ? boxOf(s.box_id) : null;
  const rack = box ? rackOf(box.rack_id) : null;
  const bags = D().bags.filter((b) => canEdit(b.group_id));
  const inRack = (v) => v.dest === 'box', onTable = (v) => v.dest === 'tbox', inBox = (v) => inRack(v) || onTable(v);
  const tableBoxes = (eqId) => D().boxes.filter((b) => b.table_eq_id != null && (eqId == null || b.table_eq_id === Number(eqId)));
  const steps = [
    { key: 'dest', label: 'Move into', options: () => [['box', 'A box in a freezer'], ['tbox', 'A box on a side table', !tableBoxes().length], ['bag', 'A sample bag', !bags.length]] },
    ...chain('box').map((st) => ({ ...st, show: inRack })),
    { key: 'table', label: 'Table', show: onTable, options: () => tables().map((e) => [e.id, `Table next to ${e.name}`, !tableBoxes(e.id).length]) },
    { key: 'box', label: 'Box', show: inBox, options: (v) => (onTable(v) ? tableBoxes(v.table) : boxesIn(v.rack, v.drawer).sort((a, b) => a.pos - b.pos)).map((b) => {
      const cap = capacity(b.kind);
      return [b.id, `${b.name} · ${BOX_KINDS[b.kind]?.short ?? b.kind}${cap ? ` · ${cap - b.n} free` : ''}`, !canEdit(b.group_id)];
    }) },
    { key: 'pos', label: 'Position in box', show: (v) => inBox(v) && v.box != null && capacity(boxOf(v.box)?.kind) > 0, options: async (v) => {
      const b = boxOf(v.box);
      const { samples } = await api('GET', `/samples?box_id=${b.id}&limit=1000`);
      const taken = new Map(samples.filter((x) => x.id !== s.id).map((x) => [x.pos, x.sample_id]));
      return Array.from({ length: capacity(b.kind) }, (_, i) => [i, `${posLabel(b.kind, i)}${taken.has(i) ? ` · ${taken.get(i)}` : ''}`, taken.has(i)]);
    } },
    { key: 'bag', label: 'Bag', show: (v) => v.dest === 'bag', options: () => bags.map((b) => {
      const e = b.equipment_id != null ? eqOf(b.equipment_id) : null, t = b.table_eq_id != null ? eqOf(b.table_eq_id) : null;
      return [b.id, `${b.name} · ${t ? `table next to ${t.name}` : e ? `${e.name}, shelf ${b.tier}` : 'outside freezers'}`];
    }) },
  ];
  const start = { dest: s.bag_id != null ? 'bag' : box?.table_eq_id != null ? 'tbox' : 'box', table: box?.table_eq_id, bag: s.bag_id, box: s.box_id, pos: s.pos };
  if (rack) Object.assign(start, startOfRack(rack, { drawer: box.drawer }));
  return pickLocation({
    title: `Move sample ${s.sample_id}`, steps, start,
    intro: 'Choose the new freezer, shelf, rack, drawer, box and position.',
    submit: async (v) => {
      if (v.dest === 'bag') await api('PUT', `/samples/${s.id}`, { bag_id: Number(v.bag) });
      else await api('PUT', `/samples/${s.id}`, v.pos != null ? { box_id: Number(v.box), pos: Number(v.pos) } : { box_id: Number(v.box) });
      toast('Sample moved');
      await after?.();
    },
  });
}

export function duplicateSample(s, after) {
  return formModal({
    title: `Duplicate sample ${s.sample_id}`, ok: 'Duplicate',
    intro: 'Each copy gets the next number in brackets after its sample ID, for example "ID (1)", "ID (2)". In a gridded box the copies fill the next free positions.',
    fields: [{ key: 'count', label: 'Number of copies', type: 'number', value: 1, attrs: { min: 1, max: 100, step: 1, required: true } }],
    submit: async (v) => {
      const r = await api('POST', `/samples/${s.id}/duplicate`, { count: v.count });
      toast(`${plural(r.ids?.length ?? v.count, 'copy').replace('copys', 'copies')} created`);
      await after?.(r);
    },
  });
}

// ---------- boxes ----------
export function moveBox(box, after) {
  const rack = rackOf(box.rack_id);
  return pickLocation({
    title: `Move box ${box.name}`,
    steps: [
      { key: 'dest', label: 'Move to', options: () => [['rack', 'A rack drawer in a freezer'], ['table', 'A side table', !tables().length]] },
      ...chain('place', box.id).map((st) => ({ ...st, show: (v) => v.dest === 'rack' })),
      tableStep((v) => v.dest === 'table'),
    ],
    start: { dest: box.table_eq_id != null ? 'table' : 'rack', table: box.table_eq_id, ...startOfRack(rack, { drawer: box.drawer, place: box.pos }) },
    intro: 'Choose the new freezer, shelf, rack, drawer and place, or park the box on a side table. The samples stay in the box.',
    submit: async (v) => {
      if (v.dest === 'table') await api('PUT', `/boxes/${box.id}`, { table_eq_id: Number(v.table) });
      else await api('PUT', `/boxes/${box.id}`, { rack_id: Number(v.rack), drawer: Number(v.drawer), pos: Number(v.place) });
      toast(v.dest === 'table' ? 'Box placed on the table' : 'Box moved');
      await after?.();
    },
  });
}
const withSamples = { key: 'with_samples', label: 'Copy the samples too (each copied sample ID gets a number in brackets)', value: true };

export function duplicateBox(box, after) {
  const rack = rackOf(box.rack_id);
  return pickLocation({
    title: `Duplicate box ${box.name}`, ok: 'Duplicate', steps: chain('place'), checks: [withSamples],
    start: startOfRack(rack, { drawer: box.drawer }), intro: 'Choose where the copy goes.',
    submit: async (v, f) => {
      const r = await api('POST', `/boxes/${box.id}/duplicate`, { rack_id: Number(v.rack), drawer: Number(v.drawer), pos: Number(v.place), with_samples: f.with_samples });
      toast(`Box duplicated${r.counts?.samples ? ` with ${plural(r.counts.samples, 'sample')}` : ''}`);
      await after?.(r);
    },
  });
}

// ---------- drawers ----------
export function moveDrawer(rack, drawer, after) {
  return pickLocation({
    title: `Move drawer ${drawer} of ${rack.name}`, steps: chain('drawer'), start: startOfRack(rack),
    intro: 'All boxes of this drawer move to an empty drawer and keep their places.',
    submit: async (v) => {
      const r = await api('POST', `/racks/${rack.id}/drawers/${drawer}/move`, { to_rack_id: Number(v.rack), to_drawer: Number(v.drawer) });
      toast(`Drawer moved (${countText(r.counts) || 'done'})`);
      await after?.(r);
    },
  });
}
export function duplicateDrawer(rack, drawer, after) {
  return pickLocation({
    title: `Duplicate drawer ${drawer} of ${rack.name}`, ok: 'Duplicate', steps: chain('drawer'), start: startOfRack(rack), checks: [withSamples],
    intro: 'The boxes of this drawer are copied into an empty drawer.',
    submit: async (v, f) => {
      const r = await api('POST', `/racks/${rack.id}/drawers/${drawer}/duplicate`, { to_rack_id: Number(v.rack), to_drawer: Number(v.drawer), with_samples: f.with_samples });
      toast(`Drawer duplicated (${countText(r.counts) || 'done'})`);
      await after?.(r);
    },
  });
}

// ---------- racks (admin) ----------
export function moveRack(rack, after) {
  return pickLocation({
    title: `Move rack ${rack.name}`, steps: chain('slot', rack.id), start: { eq: rack.equipment_id, tier: rack.tier, slot: rack.slot },
    intro: 'The rack moves with all its drawers, boxes and samples.',
    submit: async (v) => {
      await api('PUT', `/racks/${rack.id}`, { equipment_id: Number(v.eq), tier: Number(v.tier), slot: Number(v.slot) });
      toast('Rack moved');
      await after?.();
    },
  });
}
export function duplicateRack(rack, after) {
  return pickLocation({
    title: `Duplicate rack ${rack.name}`, ok: 'Duplicate', steps: chain('slot'), start: { eq: rack.equipment_id, tier: rack.tier }, checks: [withSamples],
    intro: 'The rack is copied with its drawers and boxes to a free rack place.',
    submit: async (v, f) => {
      const r = await api('POST', `/racks/${rack.id}/duplicate`, { equipment_id: Number(v.eq), tier: Number(v.tier), slot: Number(v.slot), with_samples: f.with_samples });
      toast(`Rack duplicated (${countText(r.counts) || 'done'})`);
      await after?.(r);
    },
  });
}

// ---------- shelves (admin) ----------
export function moveShelf(eq, tier, after) {
  return pickLocation({
    title: `Move shelf ${tier} of ${eq.name}`, steps: chain('shelf'), start: { eq: eq.id },
    intro: 'Everything on this shelf moves to an empty shelf.',
    submit: async (v) => {
      const r = await api('POST', `/equipment/${eq.id}/shelves/${tier}/move`, { to_equipment_id: Number(v.eq), to_tier: Number(v.tier) });
      toast(`Shelf moved (${countText(r.counts) || 'done'})`);
      await after?.(r);
    },
  });
}
export function duplicateShelf(eq, tier, after) {
  return pickLocation({
    title: `Duplicate shelf ${tier} of ${eq.name}`, ok: 'Duplicate', steps: chain('shelf'), start: { eq: eq.id }, checks: [withSamples],
    intro: 'Racks, boxes and bags of this shelf are copied to an empty shelf.',
    submit: async (v, f) => {
      const r = await api('POST', `/equipment/${eq.id}/shelves/${tier}/duplicate`, { to_equipment_id: Number(v.eq), to_tier: Number(v.tier), with_samples: f.with_samples });
      toast(`Shelf duplicated (${countText(r.counts) || 'done'})`);
      await after?.(r);
    },
  });
}

// ---------- pointer drag and drop for list rows and grid cells (mouse, pen and touch) ----------
// targets: CSS selector of drop targets; onDrop(targetElement) runs after a real drag ends over one.
// onHover(targetElement | null) runs whenever the target under the pointer changes, and with null when the drag ends.
export function makeDraggable(el, { targets, onDrop, onHover }) {
  let start = null, ghost = null, zone = null, dragged = false, scroller = null, speed = 0, raf = 0;
  // while dragging near the top or bottom edge, scroll the list so off-screen targets can be reached
  const scrollParent = () => {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const o = getComputedStyle(p).overflowY;
      if ((o === 'auto' || o === 'scroll') && p.scrollHeight > p.clientHeight + 2) return p;
    }
    return document.scrollingElement;
  };
  const tick = () => { if (speed && scroller) scroller.scrollBy(0, speed); raf = ghost ? requestAnimationFrame(tick) : 0; };
  const edge = (y) => {
    const r = scroller === document.scrollingElement ? { top: 0, bottom: innerHeight } : scroller.getBoundingClientRect();
    const top = Math.max(0, r.top), bottom = Math.min(innerHeight, r.bottom), m = 64;
    speed = y < top + m ? -Math.ceil((top + m - y) / 5) : y > bottom - m ? Math.ceil((y - (bottom - m)) / 5) : 0;
    speed = Math.max(-16, Math.min(16, speed));
  };
  const at = (e) => { const z = document.elementFromPoint(e.clientX, e.clientY)?.closest(targets) || null; return z === el ? null : z; };
  el.draggable = false;
  el.classList.add('grab');
  el.addEventListener('dragstart', (e) => e.preventDefault());
  el.addEventListener('pointerdown', (e) => {
    dragged = false;
    if (e.button !== 0 || (e.target !== el && e.target.closest('button, input, select') && e.target.closest('button, input, select') !== el)) return;
    start = { x: e.clientX, y: e.clientY };
    try { el.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
  });
  el.addEventListener('pointermove', (e) => {
    if (!start) return;
    if (!ghost && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 7) {
      ghost = el.cloneNode(true);
      ghost.classList.add('bag-ghost');
      ghost.style.width = `${el.offsetWidth}px`;
      document.body.append(ghost);
      el.classList.add('dragging');
      scroller = scrollParent(); raf = requestAnimationFrame(tick);
    }
    if (!ghost) return;
    ghost.style.left = `${e.clientX + 8}px`; ghost.style.top = `${e.clientY + 8}px`;
    edge(e.clientY);
    const z = at(e);
    if (z !== zone) { zone?.classList.remove('over'); zone = z; zone?.classList.add('over'); onHover?.(zone); }
  });
  const end = (cancelled, e) => {
    if (!start) return;
    start = null;
    if (!ghost) return;
    dragged = true;
    ghost.remove(); ghost = null; speed = 0; cancelAnimationFrame(raf);
    el.classList.remove('dragging');
    zone?.classList.remove('over');
    const z = e && !cancelled ? at(e) : zone; zone = null;
    // The drop target is read before onHover(null), which may remove temporary targets.
    const ok = !cancelled && z && z.isConnected;
    onHover?.(null);
    if (ok) onDrop(z);
  };
  el.addEventListener('pointerup', (e) => end(false, e));
  el.addEventListener('pointercancel', () => end(true));
  el.addEventListener('click', (e) => { if (dragged) { dragged = false; e.preventDefault(); e.stopImmediatePropagation(); } }, true);
}
