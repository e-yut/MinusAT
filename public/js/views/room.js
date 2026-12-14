import { BOX_KINDS, COLORS, qrText } from '../shared.js';
import { h, clear, api, toast, oops, modal, formModal, confirmBox, photoStrip, printLabels } from '../ui.js';
import { S, isAdmin, canEdit, canCreate, refresh, go, group, groupOptions, groupPill } from '../app.js';
import { RoomScene } from '../scene3d.js';
import { confirmMove, resetMoveBypass, makeDraggable, moveDrawer, duplicateDrawer, moveRack, duplicateRack, moveShelf, duplicateShelf, duplicateBox, moveBox } from '../moveui.js';

const view = { eqId: null, open: new Set(), locked: false };
const WALLS = ['solid', 'translucent', 'hidden'];
const BOARDS = ['shown', 'translucent', 'hidden'];
const DROPS = '.boxdrop, .tablezone';
const HELP = 'Drag to orbit · middle-click or two-finger drag to pan · scroll or pinch to zoom';

export const boxKindOptions = () => Object.entries(BOX_KINDS).map(([k, v]) => [k, v.label]);

export function boxForm({ box, rack_id, drawer, pos, after }) {
  const g0 = box?.group_id ?? (isAdmin() ? '' : S.user.group_id);
  formModal({
    title: box ? 'Edit box' : `New box · Drawer ${drawer}, place ${pos}`,
    fields: [
      { key: 'name', label: 'Box name / label', value: box?.name, full: true, attrs: { required: true, maxLength: 80 } },
      { key: 'kind', label: 'Box type', type: 'select', options: boxKindOptions(), value: box?.kind ?? '81', hint: box ? 'The type can only change while the box is empty.' : null },
      isAdmin() ? { key: 'group_id', label: 'Research group', type: 'select', options: groupOptions(), value: g0 } : null,
      { key: 'color', label: 'Colour', type: 'color', value: box?.color ?? group(g0 || -1)?.color ?? COLORS[3] },
      { key: 'notes', label: 'Notes', type: 'textarea', value: box?.notes },
    ],
    submit: async (v) => {
      const body = { ...v, group_id: v.group_id ? Number(v.group_id) : null };
      if (!isAdmin()) delete body.group_id;
      if (box) await api('PUT', `/boxes/${box.id}`, body);
      else await api('POST', '/boxes', { ...body, rack_id, drawer, pos });
      toast(box ? 'Box updated' : 'Box added');
      await after();
    },
  });
}

export function bagForm({ bag, equipment_id = null, tier = null, after }) {
  const g0 = bag?.group_id ?? (isAdmin() ? '' : S.user.group_id);
  formModal({
    title: bag ? 'Edit bag' : 'New sample bag',
    intro: bag ? null : 'Bags hold loose samples. Drag a bag onto any freezer shelf with a free rack place, or onto a side table.',
    fields: [
      { key: 'name', label: 'Bag name / label', value: bag?.name, full: true, attrs: { required: true, maxLength: 80 } },
      isAdmin() ? { key: 'group_id', label: 'Research group', type: 'select', options: groupOptions(), value: g0 } : null,
      { key: 'color', label: 'Colour', type: 'color', value: bag?.color ?? group(g0 || -1)?.color ?? COLORS[5] },
      { key: 'notes', label: 'Notes', type: 'textarea', value: bag?.notes },
    ],
    submit: async (v) => {
      const body = { ...v, group_id: v.group_id ? Number(v.group_id) : null };
      if (!isAdmin()) delete body.group_id;
      if (bag) await api('PUT', `/bags/${bag.id}`, body);
      else await api('POST', '/bags', { ...body, equipment_id, tier });
      toast(bag ? 'Bag updated' : 'Bag created');
      await after();
    },
  });
}

export async function render(main, { query }) {
  if (query.get('eq')) {
    view.eqId = Number(query.get('eq'));
    view.open.clear();
    if (query.get('rack') && query.get('drawer')) view.open.add(`${Number(query.get('rack'))}:${Number(query.get('drawer'))}`);
    history.replaceState(null, '', '#/room');
  }
  const tip = h('div', { class: 'tip3d hidden' });
  const hud = h('div', { class: 'hud' });
  const help = h('div', { class: 'help' }, HELP);
  const stage = h('div', { class: 'stage', 'data-tut': 'stage' }, hud, tip, help);
  let walls = WALLS.includes(localStorage.getItem('mat-walls')) ? localStorage.getItem('mat-walls') : 'solid';
  let boards = BOARDS.includes(localStorage.getItem('mat-notices')) ? localStorage.getItem('mat-notices') : 'shown';
  const side = h('aside', { class: 'side', 'data-tut': 'side' });
  main.append(h('div', { class: 'room' }, stage, side));

  let scene = null;
  let auto = null, pend = 0;
  try {
    scene = new RoomScene(stage, { tip, onPick, onDrop: (d) => (d.bagId != null ? dropBag(d.bagId, d) : d.tableEqId != null ? dropOnTable(d.boxId, d.tableEqId) : dropBox(d.boxId, d.rackId, d.drawer, d.pos)) });
    stage.__scene = scene;
    scene.wallMode = walls;
    scene.boardMode = boards;
    scene.setData(S.data);
    scene.controls.addEventListener('start', () => { scene.tween = null; });
  } catch (e) {
    console.warn(e);
    stage.append(h('div', { class: 'boot', style: { height: '100%' } }, '3D view is unavailable in this browser. Use the panel to browse.'));
  }
  if (!S.data.equipment.some((e) => e.id === view.eqId)) { Object.assign(view, { eqId: null, locked: false }); view.open.clear(); }
  if (view.eqId != null && scene) {
    scene.focus(view.eqId, true);
    scene.setOpenDrawers(view.open);
    scene.setLocked(view.locked);
  }
  draw();

  function onPick(hit) {
    if (hit.type === 'eq') {
      // Leaving an open freezer is deliberate: only the Exit freezer button does it.
      if (view.eqId == null) select(hit.id);
      else if (hit.id !== view.eqId) toast('Use "Exit freezer" before opening another freezer.');
    } else if (hit.type === 'drawer') toggleDrawer(hit.rackId, hit.drawer);
    else if (hit.type === 'table') side.querySelector('.tablezone')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    else if (hit.type === 'box') go(`#/box/${hit.id}`);
    else if (hit.type === 'bag') go(`#/bag/${hit.id}`);
    else if (hit.type === 'board') openBoard(hit.id);
  }
  function setBoards(mode) {
    boards = mode;
    localStorage.setItem('mat-notices', mode);
    scene?.setBoardMode(mode);
    draw();
  }
  function openBoard(id) {
    const board = (S.data.plan.boards || []).find((b) => b.id === id);
    if (!board) return;
    const list = h('div', { class: 'notes' });
    const text = h('textarea', { rows: 3, maxLength: 500, placeholder: 'Write a note for everyone using MinusAT…', 'aria-label': 'New note' });
    const error = h('div', { class: 'error', role: 'alert' });
    const stamp = (n) => `${n.username || 'unknown'} · ${String(n.created_at || '').slice(0, 16).replace('T', ' ')}`;
    const fill = () => {
      const notes = (S.data.notices || []).filter((n) => n.board_id === id).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || b.id - a.id);
      clear(list);
      if (!notes.length) list.append(h('p', { class: 'muted' }, 'No notes yet. Be the first to leave one.'));
      for (const n of notes) {
        list.append(h('div', { class: 'note' },
          h('div', { class: 'note-text' }, n.text),
          h('div', { class: 'row', style: { gap: '6px' } }, h('span', { class: 'muted small grow' }, stamp(n)),
            isAdmin() || n.user_id === S.user.id ? h('button', { class: 'btn sm danger', 'aria-label': 'Delete note', onclick: async () => {
              if (!await confirmBox('Delete this note?', { ok: 'Delete', danger: true })) return;
              try { await api('DELETE', `/notices/${n.id}`); await reload(); fill(); } catch (e) { oops(e); }
            } }, '🗑') : null)));
      }
    };
    const post = async (e) => {
      e.preventDefault(); error.textContent = '';
      const t = text.value.trim();
      if (!t) { error.textContent = 'Write something first.'; return; }
      try { await api('POST', '/notices', { board_id: id, text: t }); text.value = ''; await reload(); fill(); toast('Note pinned'); } catch (err) { error.textContent = err.message; }
    };
    fill();
    const m = modal({ title: `📌 ${board.title || 'Notice board'}`, wide: true,
      body: h('div', {},
        h('form', { onsubmit: post }, text, error,
          h('div', { class: 'row', style: { gap: '8px', margin: '6px 0 12px' } },
            h('span', { class: 'muted small grow' }, `Your name (${S.user.username}) and the date are added automatically.`),
            h('button', { class: 'btn primary', type: 'submit' }, '📌 Pin note'))),
        list),
      buttons: [h('button', { class: 'btn', onclick: () => m.close() }, 'Close')] });
  }
  function select(id) {
    view.eqId = id;
    view.open.clear();
    if (id == null) scene?.overview(); else scene?.focus(id);
    draw();
    side.scrollTop = 0;
  }
  function exitFreezer() {
    resetMoveBypass();
    setLocked(false, true);
    select(null);
  }
  function setLocked(on, quiet) {
    view.locked = !!on;
    scene?.setLocked(view.locked);
    if (!quiet) draw();
  }
  function setWalls(mode) {
    walls = mode;
    localStorage.setItem('mat-walls', mode);
    scene?.setWallMode(mode);
    draw();
  }
  async function dropBox(boxId, rackId, drawer, pos) {
    const box = S.data.boxes.find((b) => b.id === boxId), rack = S.data.racks.find((r) => r.id === rackId);
    if (!box || !rack) return;
    if (!canEdit(box.group_id)) return toast('You can only move boxes of your own research group.', true);
    const here = S.data.boxes.filter((b) => b.rack_id === rackId && b.drawer === drawer && b.id !== boxId);
    if (pos == null && box.rack_id === rackId && box.drawer === drawer) return;
    if (pos == null || here.some((b) => b.pos === pos)) {
      const wanted = pos;
      pos = null;
      for (let p = 1; p <= rack.depth; p++) if (!here.some((b) => b.pos === p)) { pos = p; break; }
      if (pos == null) return toast(`Drawer ${drawer} of ${rack.name} is full.`, true);
      if (wanted != null && box.rack_id === rackId && box.drawer === drawer) return toast('That place already holds a box.', true);
    }
    if (box.rack_id === rackId && box.drawer === drawer && box.pos === pos) return;
    if (!await confirmMove(`Move box "${box.name}" to ${rack.name}, drawer ${drawer}, place ${pos}?`)) return;
    try {
      await api('PUT', `/boxes/${box.id}`, { rack_id: rackId, drawer, pos });
      toast(`Box moved to ${rack.name}, drawer ${drawer}, place ${pos}`);
      view.open.add(`${rackId}:${drawer}`);
      await reload();
    } catch (err) { oops(err); }
  }
  async function dropOnTable(boxId, eqId) {
    const box = S.data.boxes.find((b) => b.id === boxId), eq = S.data.equipment.find((e) => e.id === eqId);
    if (!box || !eq || box.table_eq_id === eqId) return;
    if (!canEdit(box.group_id)) return toast('You can only move boxes of your own research group.', true);
    if (!await confirmMove(`Put box "${box.name}" on the table next to ${eq.name}?`)) return;
    try {
      await api('PUT', `/boxes/${box.id}`, { table_eq_id: eqId });
      toast(`Box placed on the table next to ${eq.name}`);
      await reload();
    } catch (err) { oops(err); }
  }
  // Any number of drawers can be pulled out at once: a click opens one, a second click closes it.
  // Bags go on any shelf that still has a free rack place, on a side table, or out of the freezer (no target).
  async function dropBag(bagId, { eqId = null, tier = null, tableEqId = null }) {
    const bag = S.data.bags.find((b) => b.id === bagId);
    if (!bag) return;
    if (!canEdit(bag.group_id)) return toast('You can only move bags of your own research group.', true);
    if (tableEqId != null ? bag.table_eq_id === tableEqId : (bag.table_eq_id == null && eqId === bag.equipment_id && tier === bag.tier)) return;
    const eq = S.data.equipment.find((e) => e.id === (tableEqId ?? eqId));
    if ((tableEqId != null || eqId != null) && !eq) return;
    if (tableEqId == null && eqId != null && S.data.racks.filter((r) => r.equipment_id === eqId && r.tier === tier).length >= eq.slots) {
      return toast(`Shelf ${tier} is full of racks. Bags need a shelf with a free place.`, true);
    }
    const where = tableEqId != null ? `on the table next to ${eq.name}` : eqId != null ? `on shelf ${tier} of ${eq.name}` : null;
    if (!await confirmMove(where ? `Put bag "${bag.name}" ${where}?` : `Take bag "${bag.name}" out of the freezer?`)) return;
    try {
      await api('PUT', `/bags/${bag.id}`, tableEqId != null ? { table_eq_id: tableEqId } : { equipment_id: eqId, tier });
      toast(where ? `Bag placed ${where}` : 'Bag taken out of the freezer');
      await reload();
    } catch (err) { oops(err); }
  }
  // While a box is dragged over a closed drawer, the drawer opens by itself; it closes again when the box moves away.
  // The panel is not redrawn for this (that would destroy the box being dragged): a temporary list is inserted instead.
  function closeAuto() {
    clearTimeout(pend); pend = 0;
    if (!auto) return;
    clearTimeout(auto.timer);
    auto.list.remove(); auto.chip.classList.remove('auto');
    auto = null;
    scene?.setAutoDrawer(null);
  }
  function openAuto(key, chip) {
    closeAuto();
    if (!chip.isConnected || view.open.has(key)) return;
    const [rackId, n] = key.split(':').map(Number), r = S.data.racks.find((x) => x.id === rackId);
    if (!r) return;
    const list = h('div', { class: 'drawer-boxes auto' });
    for (let p = 1; p <= r.depth; p++) {
      const b = S.data.boxes.find((x) => x.rack_id === rackId && x.drawer === n && x.pos === p);
      list.append(h('div', { class: 'item boxdrop', dataset: { rack: rackId, drawer: n, pos: p }, style: { cursor: 'default', borderStyle: b ? 'solid' : 'dashed' } },
        b ? h('i', { class: 'dot', style: { background: b.color } }) : null,
        h('span', { class: `grow${b ? '' : ' muted'}` }, `D${n} · place ${p}${p === 1 ? ' (front)' : ''}: ${b ? b.name : 'empty — drop here'}`)));
    }
    chip.parentElement.after(list);
    chip.classList.add('auto');
    auto = { key, list, chip, timer: 0 };
    scene?.setAutoDrawer(key);
  }
  function hoverDrop(z) {
    const key = z?.dataset.rack && z.dataset.drawer ? `${z.dataset.rack}:${z.dataset.drawer}` : null;
    clearTimeout(pend); pend = 0;
    if (auto && key === auto.key) { clearTimeout(auto.timer); auto.timer = 0; return; }
    if (auto && !auto.timer) auto.timer = setTimeout(closeAuto, 350);
    if (key && z.matches('.chip') && !view.open.has(key)) pend = setTimeout(() => openAuto(key, z), 220);
  }
  function toggleDrawer(rackId, drawer) {
    const key = `${rackId}:${drawer}`, was = view.open.has(key);
    if (was) view.open.delete(key); else view.open.add(key);
    scene?.setOpenDrawers(view.open);
    draw();
    if (!was) side.querySelector(`.drawer-boxes[data-key="${key}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  function closeDrawers() {
    view.open.clear();
    scene?.setOpenDrawers(view.open);
    draw();
  }
  async function reload() {
    await refresh();
    if (!S.data.equipment.some((e) => e.id === view.eqId)) { view.eqId = null; view.open.clear(); setLocked(false, true); scene?.overview(); }
    for (const key of [...view.open]) {
      const [r, n] = key.split(':').map(Number);
      if (!S.data.racks.some((x) => x.id === r && x.drawers >= n)) view.open.delete(key);
    }
    scene?.setOpenDrawers(view.open);
    scene?.setData(S.data);
    draw();
  }

  function draw() {
    closeAuto();
    clear(hud);
    if (view.eqId != null) {
      if (view.open.size > 1) hud.append(h('button', { class: 'btn sm', 'data-act': 'close-drawers', onclick: closeDrawers }, `▤ Close ${view.open.size} drawers`));
      hud.prepend(h('button', { class: 'btn sm', 'data-act': 'exit', onclick: exitFreezer }, '⏏ Exit freezer'),
        h('button', { class: `btn sm${view.locked ? ' on' : ''}`, 'data-act': 'lock', 'aria-pressed': String(view.locked),
          title: view.locked ? 'The camera is locked: drag boxes and bags to move them. Click to free the camera again.' : 'Lock the camera so that boxes and bags can be dragged and dropped.',
          onclick: () => setLocked(!view.locked) }, view.locked ? '🔒 View locked · drag boxes & bags' : '🔓 Lock view'));
    }
    hud.append(h('button', { class: 'btn sm', 'data-act': 'walls', title: 'Show walls and doors solid, translucent or hidden',
      onclick: () => setWalls(WALLS[(WALLS.indexOf(walls) + 1) % WALLS.length]) }, `▧ Walls: ${walls}`));
    if ((S.data.plan.boards || []).length) hud.append(h('button', { class: 'btn sm', 'data-act': 'notices', title: 'Show the notice boards, make them translucent or hide them',
      onclick: () => setBoards(BOARDS[(BOARDS.indexOf(boards) + 1) % BOARDS.length]) }, `📌 Notices: ${boards}`));
    if (isAdmin()) hud.append(h('a', { class: 'btn sm', href: '#/plan', 'data-tut': 'plan-btn' }, '✎ Floor plan'));
    help.textContent = view.eqId == null ? `${HELP} · click a freezer to open it`
      : view.locked ? 'View locked · drag a box onto a drawer (it opens by itself), a place or the side table · drag a bag onto free shelf space or the table · unlock to move the camera'
        : `${HELP} · click drawers to pull them out, click again to push them back`;
    clear(side);
    if (view.eqId == null) drawRoom(); else drawFreezer(S.data.equipment.find((e) => e.id === view.eqId));
  }

  function bagChip(bag) {
    const editable = canEdit(bag.group_id);
    const chip = h('button', { class: 'chip bag', title: editable ? 'Drag onto a shelf with free space or a side table, or click to open' : 'Open bag', onclick: () => go(`#/bag/${bag.id}`) },
      h('i', { class: 'dot', style: { background: bag.color } }), h('span', { class: 'ellip' }, bag.name), h('span', { class: 'muted small' }, bag.n));
    if (editable) {
      makeDraggable(chip, { targets: '.bagzone', onDrop: (z) => dropBag(bag.id, {
        eqId: z.dataset.eq ? Number(z.dataset.eq) : null, tier: z.dataset.tier ? Number(z.dataset.tier) : null, tableEqId: z.dataset.table ? Number(z.dataset.table) : null }) });
    }
    return chip;
  }

  function bagTray() {
    const loose = S.data.bags.filter((b) => b.equipment_id == null && b.table_eq_id == null);
    return h('div', { class: 'tier', 'data-tut': 'bags' },
      h('header', {}, 'Bags outside freezers', h('span', { class: 'right' }),
        canCreate() ? h('button', { class: 'btn sm', onclick: () => bagForm({ after: reload }) }, '+ Bag') : null),
      h('div', { class: 'body' }, h('div', { class: 'bagzone' }, loose.map(bagChip),
        loose.length ? null : h('span', { class: 'muted small' }, 'No unplaced bags. Drop a bag here to take it out of a freezer.'))));
  }

  function drawRoom() {
    const d = S.data;
    side.append(h('h2', {}, 'Freezer room'),
      h('p', { class: 'muted small' }, `${d.equipment.length} freezer${d.equipment.length === 1 ? '' : 's'} · ${d.boxes.length} boxes · ${d.bags.length} bags`));
    if (!d.equipment.length) {
      side.append(h('div', { class: 'card' }, h('p', {}, 'This room is empty.'),
        isAdmin() ? h('a', { class: 'btn primary', href: '#/plan' }, 'Open the floor plan to add freezers') : h('p', { class: 'muted small' }, 'An admin needs to add freezers first.')));
    }
    for (const e of d.equipment) {
      const racks = d.racks.filter((r) => r.equipment_id === e.id);
      const ids = new Set(racks.map((r) => r.id));
      const nBox = d.boxes.filter((b) => ids.has(b.rack_id) || b.table_eq_id === e.id);
      const nBag = d.bags.filter((b) => b.equipment_id === e.id || b.table_eq_id === e.id);
      const samples = nBox.reduce((a, b) => a + b.n, 0) + nBag.reduce((a, b) => a + b.n, 0);
      side.append(h('button', { class: 'card eq-card', style: { width: '100%', textAlign: 'left', marginTop: '8px' }, onclick: () => select(e.id) },
        h('span', { class: 'eq-ico' }),
        h('span', { class: 'grow' }, h('b', {}, e.name), h('div', { class: 'muted small' }, `${e.model || (e.kind === 'm20' ? '−20 °C freezer' : 'ULT freezer')}`),
          h('div', { class: 'small' }, `${racks.length} racks · ${nBox.length} boxes · ${nBag.length} bags · ${samples} samples`)),
        h('span', { class: 'pill' }, `${e.temp} °C`)));
    }
    side.append(bagTray());
  }

  function equipmentForm(e) {
    const m = formModal({
      title: `Edit ${e.name}`, wide: true,
      fields: [
        { key: 'name', label: 'Name', value: e.name, attrs: { required: true } },
        { key: 'model', label: 'Model', value: e.model },
        { key: 'kind', label: 'Type', type: 'select', options: [['ult', 'ULT freezer (−80 °C)'], ['m20', '−20 °C freezer']], value: e.kind },
        { key: 'temp', label: 'Set temperature (°C)', type: 'number', value: e.temp },
        { key: 'w', label: 'Width (cm)', type: 'number', value: e.w, attrs: { min: 30, max: 300, step: 0.1 } },
        { key: 'd', label: 'Depth (cm)', type: 'number', value: e.d, attrs: { min: 30, max: 300, step: 0.1 } },
        { key: 'h', label: 'Height (cm)', type: 'number', value: e.h, attrs: { min: 50, max: 300, step: 0.1 } },
        { key: 'tiers', label: 'Shelves (tiers)', type: 'number', value: e.tiers, attrs: { min: 1, max: 12 }, hint: 'For example 3 or 7.' },
        { key: 'slots', label: 'Rack places per shelf', type: 'number', value: e.slots, attrs: { min: 1, max: 10 } },
        { key: 'hinge', label: 'Door hinge', type: 'select', options: [['left', 'Left side'], ['right', 'Right side']], value: e.hinge ?? 'left', hint: 'The side the door is hinged on, seen from the front.' },
        { key: 'side_table', label: 'Side table', type: 'select', options: [['', 'No table'], ['left', 'Table on the left'], ['right', 'Table on the right']], value: e.side_table ?? '', hint: 'A table next to the freezer to put boxes and bags down while re-organising.' },
        { key: 'notes', label: 'Notes', type: 'textarea', value: e.notes },
      ],
      extraButtons: [h('button', { class: 'btn danger', type: 'button', onclick: () => removeEquipment(e, m) }, 'Delete freezer')],
      submit: async (v) => { await api('PUT', `/equipment/${e.id}`, { ...v, side_table: v.side_table || null }); toast('Freezer updated'); await reload(); },
    });
  }
  async function removeEquipment(e, m) {
    if (!await confirmBox(`Delete "${e.name}"?`, { ok: 'Delete', danger: true })) return;
    try { await api('DELETE', `/equipment/${e.id}`); } catch (err) {
      if (err.status !== 409) return oops(err);
      if (!await confirmBox(`${err.message} Delete the freezer together with everything stored in it? This cannot be undone.`, { ok: 'Delete everything', danger: true })) return;
      try { await api('DELETE', `/equipment/${e.id}?force=1`); } catch (e2) { return oops(e2); }
    }
    m.close();
    toast('Freezer deleted'); await reload();
  }

  function rackForm({ rack, eq, tier, slot }) {
    const preset = S.data.presets.find((p) => p.model === eq.model)?.rack || { drawers: 5, depth: 4 };
    const g0 = rack?.group_id ?? '';
    const m = formModal({
      title: rack ? `Edit rack ${rack.name}` : `New rack · Shelf ${tier}, place ${slot}`,
      fields: [
        { key: 'name', label: 'Rack name', value: rack?.name ?? `R${tier}-${slot}`, attrs: { required: true, maxLength: 60 } },
        { key: 'group_id', label: 'Research group', type: 'select', options: groupOptions(), value: g0 },
        { key: 'drawers', label: 'Drawers (stacked)', type: 'number', value: rack?.drawers ?? preset.drawers, attrs: { min: 1, max: 12 } },
        { key: 'depth', label: 'Boxes per drawer', type: 'number', value: rack?.depth ?? preset.depth, attrs: { min: 1, max: 8 } },
        rack ? { key: 'tier', label: 'Shelf', type: 'number', value: rack.tier, attrs: { min: 1, max: eq.tiers } } : null,
        rack ? { key: 'slot', label: 'Place on shelf', type: 'number', value: rack.slot, attrs: { min: 1, max: eq.slots } } : null,
        { key: 'color', label: 'Colour', type: 'color', value: rack?.color ?? COLORS[(slot - 1) % COLORS.length] },
        { key: 'notes', label: 'Notes', type: 'textarea', value: rack?.notes },
      ],
      extraButtons: rack ? [h('button', { class: 'btn danger', type: 'button', onclick: async () => {
        if (!await confirmBox(`Remove rack "${rack.name}"?`, { ok: 'Remove', danger: true })) return;
        try { await api('DELETE', `/racks/${rack.id}`); } catch (err) {
          if (err.status !== 409) return oops(err);
          if (!await confirmBox(`${err.message} Remove the rack with all its boxes and samples?`, { ok: 'Remove everything', danger: true })) return;
          try { await api('DELETE', `/racks/${rack.id}?force=1`); } catch (e2) { return oops(e2); }
        }
        m.close(); toast('Rack removed'); await reload();
      } }, 'Remove rack')] : [],
      submit: async (v) => {
        const body = { ...v, group_id: v.group_id ? Number(v.group_id) : null };
        if (rack) await api('PUT', `/racks/${rack.id}`, body);
        else await api('POST', '/racks', { ...body, equipment_id: eq.id, tier, slot });
        toast(rack ? 'Rack updated' : 'Rack added'); await reload();
      },
    });
  }

  function photosModal(entity, id, title, editable) {
    modal({ title: `Photos · ${title}`, body: photoStrip(entity, id, editable) });
  }

  function dropTo(b) {
    return (z) => (z.dataset.table ? dropOnTable(b.id, Number(z.dataset.table)) : dropBox(b.id, Number(z.dataset.rack), Number(z.dataset.drawer), z.dataset.pos ? Number(z.dataset.pos) : null));
  }
  function boxItem(b, where) {
    const mine = canEdit(b.group_id);
    const item = h('a', { class: 'item', href: `#/box/${b.id}`, dataset: { box: b.id } }, h('i', { class: 'dot', style: { background: b.color } }),
      h('span', { class: 'grow' }, h('b', {}, b.name), h('div', { class: 'muted small' }, `${where} · ${BOX_KINDS[b.kind]?.short ?? b.kind} · ${b.n} samples`)),
      groupPill(b.group_id),
      mine ? h('button', { class: 'btn icon sm', title: 'Move this box', 'aria-label': `Move box ${b.name}`,
        onclick: (ev) => { ev.preventDefault(); ev.stopPropagation(); moveBox(b, reload); } }, '⇄') : null,
      mine ? h('button', { class: 'btn icon sm', title: 'Duplicate this box', 'aria-label': `Duplicate box ${b.name}`,
        onclick: (ev) => { ev.preventDefault(); ev.stopPropagation(); duplicateBox(b, reload); } }, '⧉') : null,
      view.locked && mine ? '⠿' : '›');
    if (view.locked && mine) {
      item.title = 'Drag onto an empty place, another drawer or the side table';
      makeDraggable(item, { targets: DROPS, onDrop: dropTo(b), onHover: hoverDrop });
    }
    return item;
  }
  function tablePanel(e) {
    const boxes = S.data.boxes.filter((b) => b.table_eq_id === e.id), bags = S.data.bags.filter((b) => b.table_eq_id === e.id);
    return h('section', { class: 'tier table-tier' },
      h('header', {}, `Side table (${e.side_table})`, h('span', { class: 'right' }), h('span', { class: 'muted small' }, `${boxes.length} boxes · ${bags.length} bags`)),
      h('div', { class: 'body' }, h('div', { class: 'bagzone tablezone', dataset: { table: e.id } },
        boxes.map((b) => boxItem(b, 'On the table')), bags.map(bagChip),
        boxes.length || bags.length ? null : h('span', { class: 'muted small' }, 'Nothing on the table. Lock the view and drag boxes here, or drop a bag, to park them while you re-organise.'))));
  }

  function drawFreezer(e) {
    const d = S.data;
    side.append(
      h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: exitFreezer }, '⏏ Exit freezer'), h('span', { class: 'grow' }),
        h('button', { class: 'btn sm', onclick: () => photosModal('equipment', e.id, e.name, isAdmin()) }, '📷 Photos'),
        h('button', { class: 'btn sm', title: 'Print a QR label', onclick: () => printLabels([{ text: qrText('equipment', e.id), title: e.name, lines: [e.model, `${e.temp} °C`] }]) }, '▣ Label'),
        isAdmin() ? h('button', { class: 'btn sm primary', 'data-tut': 'eq-edit', onclick: () => equipmentForm(e) }, '✎ Edit') : null),
      h('h2', { style: { marginTop: '10px' } }, e.name),
      h('p', { class: 'muted small' }, `${e.model ? `${e.model} · ` : ''}${e.temp} °C · ${e.w} × ${e.d} × ${e.h} cm · ${e.tiers} shelves`),
      e.notes ? h('p', { class: 'small' }, e.notes) : '',
      h('div', { class: 'modebar' },
        h('button', { class: `btn sm${view.locked ? '' : ' on'}`, 'data-mode': 'camera', 'aria-pressed': String(!view.locked), onclick: () => setLocked(false) }, '🎥 Free camera'),
        h('button', { class: `btn sm${view.locked ? ' on' : ''}`, 'data-mode': 'move', 'aria-pressed': String(view.locked), onclick: () => setLocked(true) }, '✥ Drag & drop boxes & bags')),
      view.locked ? h('p', { class: 'hint' }, `View locked: drag a box onto a drawer (D1, D2 …) – hold it there and the drawer opens so you can pick a place – ${e.side_table ? 'or onto the side table. Drag bags onto any free shelf space or the table' : 'and drag bags onto any free shelf space'}, here or in the 3D view.`) : null);

    for (let t = 1; t <= e.tiers; t++) {
      const racks = d.racks.filter((r) => r.equipment_id === e.id && r.tier === t);
      const bags = d.bags.filter((b) => b.equipment_id === e.id && b.tier === t);
      const body = h('div', { class: 'body' });
      const free = e.slots - racks.length;
      const firstFree = () => { for (let s = 1; s <= e.slots; s++) if (!racks.some((r) => r.slot === s)) return s; return null; };
      const head = h('header', {}, `Shelf ${t}${t === 1 ? ' (top)' : t === e.tiers ? ' (bottom)' : ''}`, h('span', { class: 'right' }),
        racks.length ? h('span', { class: 'muted small' }, `${racks.length}/${e.slots} racks`) : null,
        isAdmin() && (racks.length || bags.length) ? h('button', { class: 'btn icon sm', title: 'Move this shelf', 'aria-label': `Move shelf ${t}`, onclick: () => moveShelf(e, t, reload) }, '⇄') : null,
        isAdmin() && (racks.length || bags.length) ? h('button', { class: 'btn icon sm', title: 'Duplicate this shelf', 'aria-label': `Duplicate shelf ${t}`, onclick: () => duplicateShelf(e, t, reload) }, '⧉') : null,
        isAdmin() && !racks.length && (!bags.length || e.slots > 1) ? h('button', { class: 'btn sm', onclick: () => rackForm({ eq: e, tier: t, slot: firstFree() }) }, '+ Rack') : null,
        free > 0 && canCreate() ? h('button', { class: 'btn sm', onclick: () => bagForm({ equipment_id: e.id, tier: t, after: reload }) }, '+ Bag') : null);
      if (racks.length) {
        for (let s = 1; s <= e.slots; s++) {
          const r = racks.find((x) => x.slot === s);
          if (!r) {
            body.append(h('div', { class: 'slot' }, h('div', { class: 'slot-head' }, h('span', { class: 'muted' }, `Place ${s}: empty`), h('span', { class: 'right' }),
              isAdmin() && !(bags.length && free <= 1) ? h('button', { class: 'btn sm', onclick: () => rackForm({ eq: e, tier: t, slot: s }) }, '+ Rack') : null)));
            continue;
          }
          const slot = h('div', { class: 'slot' }, h('div', { class: 'slot-head' },
            h('i', { class: 'dot', style: { background: r.color } }), h('b', {}, r.name), groupPill(r.group_id), h('span', { class: 'right' }),
            h('button', { class: 'btn icon sm', 'aria-label': `Photos of rack ${r.name}`, onclick: () => photosModal('rack', r.id, r.name, isAdmin()) }, '📷'),
            isAdmin() ? h('button', { class: 'btn icon sm', title: 'Move this rack', 'aria-label': `Move rack ${r.name}`, onclick: () => moveRack(r, reload) }, '⇄') : null,
            isAdmin() ? h('button', { class: 'btn icon sm', title: 'Duplicate this rack', 'aria-label': `Duplicate rack ${r.name}`, onclick: () => duplicateRack(r, reload) }, '⧉') : null,
            isAdmin() ? h('button', { class: 'btn icon sm', 'aria-label': `Edit rack ${r.name}`, onclick: () => rackForm({ rack: r, eq: e }) }, '✎') : null));
          const drawers = h('div', { class: 'drawers' });
          for (let n = 1; n <= r.drawers; n++) {
            const cnt = d.boxes.filter((b) => b.rack_id === r.id && b.drawer === n).length;
            const on = view.open.has(`${r.id}:${n}`);
            drawers.append(h('button', { class: `chip boxdrop${on ? ' on' : ''}${cnt ? '' : ' empty'}`, dataset: { rack: r.id, drawer: n }, 'aria-pressed': String(on), title: `Drawer ${n}: ${cnt}/${r.depth} boxes`,
              onclick: () => toggleDrawer(r.id, n) }, `D${n}`, cnt ? h('span', { class: 'small' }, `·${cnt}`) : null));
          }
          slot.append(drawers);
          for (let n = 1; n <= r.drawers; n++) {
            if (!view.open.has(`${r.id}:${n}`)) continue;
            const list = h('div', { class: 'drawer-boxes', dataset: { key: `${r.id}:${n}` } });
            for (let p = 1; p <= r.depth; p++) {
              const b = d.boxes.find((x) => x.rack_id === r.id && x.drawer === n && x.pos === p);
              if (b) list.append(boxItem(b, `Place ${p}${p === 1 ? ' (front)' : ''}`));
              else {
                list.append(h('div', { class: 'item boxdrop', dataset: { rack: r.id, drawer: n, pos: p }, style: { cursor: 'default', borderStyle: 'dashed' } }, h('span', { class: 'grow muted' }, `Place ${p}${p === 1 ? ' (front)' : ''}: empty`),
                  canCreate() ? h('button', { class: 'btn sm', onclick: () => boxForm({ rack_id: r.id, drawer: n, pos: p, after: reload }) }, '+ Box') : null));
              }
            }
            const inDrawer = d.boxes.filter((x) => x.rack_id === r.id && x.drawer === n);
            const mine = inDrawer.length && inDrawer.every((x) => canEdit(x.group_id));
            slot.append(h('div', { class: 'row small muted', style: { marginLeft: '18px' } }, h('span', {}, `Drawer ${n} of ${r.name}`), h('span', { class: 'grow' }),
              mine ? h('button', { class: 'btn sm', 'data-act': 'move-drawer', onclick: () => moveDrawer(r, n, reload) }, '⇄ Move drawer') : null,
              mine ? h('button', { class: 'btn sm', 'data-act': 'dup-drawer', onclick: () => duplicateDrawer(r, n, reload) }, '⧉ Duplicate drawer') : null,
              h('button', { class: 'btn icon sm', title: 'Push this drawer back in', 'aria-label': `Close drawer ${n} of ${r.name}`, onclick: () => toggleDrawer(r.id, n) }, '✕')), list);
          }
          body.append(slot);
        }
      }
      if (free > 0 || bags.length) {
        body.append(h('div', { class: 'bagzone', dataset: { eq: e.id, tier: t } }, bags.map(bagChip),
          bags.length ? null : h('span', { class: 'muted small' }, racks.length ? 'Free space — drop a bag here.' : 'Empty shelf — drop a bag here' + (isAdmin() ? ' or add a rack.' : '.'))));
      }
      side.append(h('section', { class: 'tier' }, head, body));
    }
    if (e.side_table) side.append(tablePanel(e));
    side.append(bagTray());
  }

  return () => { closeAuto(); scene?.dispose(); document.querySelectorAll('.bag-ghost').forEach((g) => g.remove()); };
}
