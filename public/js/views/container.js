import { BOX_KINDS, SAMPLE_TYPES, capacity, posLabel, rowLetter, cellPos, qrText } from '../shared.js';
import { h, clear, api, toast, oops, confirmBox, formModal, groupLogo, photoStrip, printLabels, fmtDate } from '../ui.js';
import { S, isAdmin, canEdit, byId, refresh, go, groupPill, boxPath, bagPath } from '../app.js';
import { boxForm, bagForm } from './room.js';
import { sampleForm, sampleDetail, sampleLabel } from '../sampleui.js';
import { confirmMove, makeDraggable, moveBox, duplicateBox } from '../moveui.js';

let prefer3d = false;
let moveMode = false;
const textOn = (hex) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return '#fff';
  const n = parseInt(m[1], 16);
  return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255 > 0.6 ? '#101830' : '#fff';
};

export async function render(main, { name, id, query }) {
  const isBox = name === 'box';
  const cid = Number(id);
  let cleanup3d = null;
  let sel = query.get('pos') !== null && query.get('pos') !== '' ? Number(query.get('pos')) : null;
  const hit = query.get('sample') ? Number(query.get('sample')) : null;
  const page = h('div', { class: 'page' });
  main.append(page);

  async function load() {
    cleanup3d?.(); cleanup3d = null;
    const c = byId(isBox ? 'boxes' : 'bags', cid);
    clear(page);
    if (!c) {
      page.append(h('div', { class: 'card' }, h('h2', {}, `This ${isBox ? 'box' : 'bag'} no longer exists`), h('p', { class: 'muted' }, 'It may have been deleted.'), h('a', { class: 'btn primary', href: '#/room' }, 'Back to the freezer room')));
      return;
    }
    let samples;
    try { ({ samples } = await api('GET', `/samples?${isBox ? 'box_id' : 'bag_id'}=${cid}&limit=1000`)); } catch (e) { oops(e); samples = []; }
    const editable = canEdit(c.group_id);
    const path = isBox ? boxPath(c) : bagPath(c);
    const kind = isBox ? BOX_KINDS[c.kind] : null;
    const gridded = isBox && kind.rows > 0;
    const roomHash = isBox && c.rack_id != null ? `#/room?eq=${path.eq?.id}&rack=${c.rack_id}&drawer=${c.drawer}` : path.eq ? `#/room?eq=${path.eq.id}` : '#/room';
    const reload = async () => { await load(); };

    page.append(h('nav', { class: 'crumbs', 'aria-label': 'Location' },
      h('a', { href: '#/room' }, 'Freezer room'), '›', h('a', { href: roomHash }, path.text), '›', h('b', { style: { color: 'var(--text)' } }, c.name)));

    // ----- side panel -----
    const side = h('div', {});
    const info = h('div', { class: 'card' },
      h('div', { class: 'row', style: { gap: '8px', marginBottom: '8px' } },
        h('i', { class: 'dot', style: { background: c.color, width: '16px', height: '16px', border: '1px solid var(--line)' } }),
        h('h2', { class: 'grow', style: { fontSize: '18px' } }, c.name), groupPill(c.group_id)),
      h('dl', { class: 'kv' },
        h('dt', {}, 'Type'), h('dd', {}, isBox ? kind.label : 'Sample bag'),
        h('dt', {}, 'Location'), h('dd', {}, path.text),
        h('dt', {}, 'Samples'), h('dd', {}, gridded ? `${samples.length} / ${capacity(c.kind)}` : String(samples.length)),
        c.notes ? [h('dt', {}, 'Notes'), h('dd', {}, c.notes)] : null),
      h('div', { class: 'row', style: { gap: '6px', flexWrap: 'wrap', marginTop: '12px' } },
        h('a', { class: 'btn sm', href: roomHash }, '📍 Show in 3D'),
        h('button', { class: 'btn sm', onclick: () => printLabels([{ text: qrText(isBox ? 'box' : 'bag', c.id), title: c.name, lines: [path.text, isBox ? kind.short : 'Bag'] }]) }, '🏷 Label'),
        samples.length ? h('button', { class: 'btn sm', onclick: () => printLabels(samples.map(sampleLabel)) }, '🏷 All sample labels') : null,
        editable ? h('button', { class: 'btn sm', onclick: () => (isBox ? boxForm({ box: c, after: async () => { await refresh(); await load(); } }) : bagForm({ bag: c, after: async () => { await refresh(); await load(); } })) }, '✎ Edit') : null,
        editable && isBox ? h('button', { class: 'btn sm', 'data-act': 'move-box', onclick: () => moveBox(c, async () => { await refresh(); await load(); }) }, '⇄ Move') : null,
        editable && isBox ? h('button', { class: 'btn sm', 'data-act': 'dup-box', onclick: () => duplicateBox(c, async (r) => { await refresh(); if (r?.id) go(`#/box/${r.id}`); else await load(); }) }, '⧉ Duplicate') : null,
        editable ? h('button', { class: 'btn sm danger', onclick: () => remove(c) }, '🗑 Delete') : null));
    const selCard = h('div', { class: 'card', 'aria-live': 'polite' });
    const photos = h('div', { class: 'card' }, h('h3', { style: { fontSize: '14px', marginBottom: '6px' } }, 'Photos'), photoStrip(isBox ? 'box' : 'bag', c.id, editable));
    side.append(info, gridded ? selCard : '', photos);

    // ----- main panel -----
    const mainCard = h('div', { class: 'card' });
    const byPos = new Map(samples.filter((s) => s.pos != null).map((s) => [s.pos, s]));
    const add = (pos) => sampleForm({ box: isBox ? c : undefined, bag: isBox ? undefined : c, pos, after: reload });
    let refresh = () => {};

    function drawSel() {
      clear(selCard);
      if (sel == null) { selCard.append(h('p', { class: 'muted small' }, 'Select a position to see the sample stored there, or an empty position to add one.')); return; }
      const s = byPos.get(sel);
      selCard.append(h('h3', { style: { fontSize: '14px', marginBottom: '6px' } }, `Position ${posLabel(c.kind, sel)} · vial no. ${sel + 1}`));
      if (!s) {
        selCard.append(h('p', { class: 'muted small' }, 'Empty position.'), editable ? h('button', { class: 'btn primary sm', onclick: () => add(sel) }, '+ Add sample here') : '');
        return;
      }
      const canInline = canEdit(s.group_id);
      if (canInline) {
        // Edit the common fields in place; each one saves when you press Enter or leave it.
        const state = h('span', { class: 'muted small', 'aria-live': 'polite' });
        const save = async (key, input, required) => {
          const value = input.value.trim();
          if ((s[key] ?? '') === value) return;
          if (required && !value) { input.value = s[key] ?? ''; return toast(`${required} cannot be empty.`, true); }
          try {
            await api('PUT', `/samples/${s.id}`, { [key]: value });
            s[key] = value || null;
            state.textContent = 'Saved ✓';
            refresh();
          } catch (e) { input.value = s[key] ?? ''; oops(e); }
        };
        const field = (label, key, input, required) => {
          input.dataset.inline = key;
          input.addEventListener('change', () => save(key, input, required));
          if (input.tagName === 'INPUT') input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
          return h('label', { class: 'field' }, h('span', {}, label), input);
        };
        const types = SAMPLE_TYPES.includes(s.type) || !s.type ? SAMPLE_TYPES : [s.type, ...SAMPLE_TYPES];
        selCard.append(h('div', { class: 'inline-edit' },
          field('Sample ID', 'sample_id', h('input', { type: 'text', value: s.sample_id ?? '', maxLength: 100, autocomplete: 'off' }), 'Sample ID'),
          field('Name / description', 'name', h('input', { type: 'text', value: s.name ?? '', maxLength: 200, autocomplete: 'off' })),
          field('Sample type', 'type', h('select', {}, types.map((t) => h('option', { value: t, selected: t === s.type }, t)))),
          field('Date stored', 'date_stored', h('input', { type: 'date', value: s.date_stored ?? '' }), 'Date stored'),
          field('Comments / notes', 'notes', h('textarea', { value: s.notes ?? '', maxLength: 4000, rows: 3 }))),
          h('div', { class: 'row', style: { gap: '8px', marginBottom: '8px' } }, h('span', { class: 'muted small grow' }, 'Changes save when you press Enter or leave a field.'), state));
      }
      selCard.append(h('dl', { class: 'kv' },
        canInline ? null : [h('dt', {}, 'Sample ID'), h('dd', {}, h('b', {}, s.sample_id))],
        !canInline && s.name ? [h('dt', {}, 'Name'), h('dd', {}, s.name)] : null,
        !canInline && s.type ? [h('dt', {}, 'Type'), h('dd', {}, s.type)] : null,
        h('dt', {}, 'Group'), h('dd', {}, s.group_code || '—'),
        h('dt', {}, 'Owner'), h('dd', {}, s.owner || '—'),
        canInline ? null : [h('dt', {}, 'Stored'), h('dd', {}, fmtDate(s.date_stored))],
        !canInline && s.notes ? [h('dt', {}, 'Notes'), h('dd', {}, s.notes)] : null,
        h('dt', {}, 'Status'), h('dd', {}, s.status === 'out' ? `Checked out${s.out_by_name ? ` by ${s.out_by_name}` : ''}` : 'In storage')),
      h('button', { class: 'btn primary sm', style: { marginTop: '10px' }, onclick: () => sampleDetail(s.id, reload) }, 'Details & actions'));
    }

    if (gridded) {
      const holder = h('div', { class: 'gridholder' });
      const moving = moveMode && editable;
      const moveVial = async (from, to) => {
        const s = byPos.get(from);
        if (!s || from === to) return;
        if (byPos.has(to)) return toast(`Position ${posLabel(c.kind, to)} is already occupied.`, true);
        if (!await confirmMove(`Move sample "${s.sample_id}" from ${posLabel(c.kind, from)} to ${posLabel(c.kind, to)}?`)) return;
        try {
          await api('PUT', `/samples/${s.id}`, { box_id: c.id, pos: to });
          toast(`${s.sample_id} moved to ${posLabel(c.kind, to)}`);
          sel = to;
          await load();
        } catch (e) { oops(e); }
      };
      const toggle = (on3d, label) => h('button', { class: `btn sm${prefer3d === on3d ? ' on' : ''}`, 'aria-pressed': String(prefer3d === on3d), onclick: () => { prefer3d = on3d; load(); } }, label);
      mainCard.append(h('div', { class: 'row', style: { gap: '6px', marginBottom: '10px', flexWrap: 'wrap' } },
        toggle(false, '▦ Grid'), toggle(true, '◈ 3D box'),
        editable ? h('span', { class: 'modebar' },
          h('button', { class: `btn sm${moving ? '' : ' on'}`, 'data-mode': 'camera', 'aria-pressed': String(!moving), title: 'Rotate, pan and zoom the view; tap a position to select it', onclick: () => { moveMode = false; load(); } }, prefer3d ? '🎥 Free camera' : '☝ Select'),
          h('button', { class: `btn sm${moving ? ' on' : ''}`, 'data-mode': 'move', 'aria-pressed': String(moving), title: 'Drag a sample vial onto an empty position to move it', onclick: () => { moveMode = true; load(); } }, '✥ Drag & drop samples')) : null,
        h('span', { class: 'grow' }),
        h('span', { class: 'muted small' }, `${samples.length} of ${capacity(c.kind)} positions used`),
        editable ? h('button', { class: 'btn sm primary', onclick: () => add(sel != null && !byPos.has(sel) ? sel : undefined) }, '+ Add sample') : null), holder);
      const pick = (pos) => { sel = pos; drawSel(); paint(); };
      let paint = () => {};
      refresh = () => paint();
      if (prefer3d) {
        const el = h('div', { class: 'box3d' });
        holder.append(el, h('p', { class: 'muted small', style: { marginTop: '6px' } }, moving
          ? 'Camera locked: drag a vial onto an empty position to move it. Switch back to "Free camera" to rotate the box.'
          : 'Drag to rotate, middle-click or two-finger drag to pan, scroll or pinch to zoom, tap a position to select it. Cap colour = research group.'));
        try {
          const { Box3D } = await import('../box3d.js');
          const b3 = new Box3D(el, { box: c, onPick: pick, onMove: moveVial });
        el.__b3 = b3;
          b3.setMoveMode(moving);
          paint = () => b3.update(samples, sel);
          cleanup3d = () => b3.dispose();
        } catch (e) {
          console.warn(e); prefer3d = false;
          el.replaceWith(h('p', { class: 'error' }, '3D view is not available in this browser — showing the grid instead.'));
          holder.append(grid());
        }
      } else holder.append(grid());
      paint();

      function grid() {
        // Vial boxes: lettered rows × numbered columns. Slide boxes: portrait, numbered down each column.
        const gc = kind.cols, gr = kind.rows, slides = !!kind.numeric;
        const g = h('div', { class: `vgrid${slides ? ' slides' : ''}`, role: 'grid', 'aria-label': `${c.name} positions`,
          style: { gridTemplateColumns: slides ? `repeat(${gc}, minmax(118px, 1fr))` : `auto repeat(${gc},  minmax(var(--cellmin, 34px), 1fr))`, background: `color-mix(in srgb, ${c.color} 35%, var(--panel))` } });
        const cells = [];
        if (!slides) g.append(h('span', {}));
        for (let col = 0; col < gc; col++) g.append(h('span', { class: 'lab' }, slides ? `${col * gr + 1}–${(col + 1) * gr}` : String(col + 1)));
        const dress = (cell, pos) => {
          const s = byPos.get(pos), label = posLabel(c.kind, pos);
          cell.title = s ? `${label}: ${s.sample_id}${s.name ? ` — ${s.name}` : ''}${s.status === 'out' ? ' (checked out)' : ''}` : `${label}: empty`;
          cell.setAttribute('aria-label', s ? `${label}, ${s.sample_id}${s.status === 'out' ? ', checked out' : ''}` : `${label}, empty`);
          cell.textContent = slides ? (s ? `${label} · ${s.sample_id}` : label) : s ? String(pos + 1) : '';
        };
        for (let r = 0; r < gr; r++) {
          if (!slides) g.append(h('span', { class: 'lab' }, rowLetter(r)));
          for (let col = 0; col < gc; col++) {
            const pos = cellPos(c.kind, r, col);
            const s = byPos.get(pos);
            const cell = h('button', { type: 'button', dataset: { pos }, class: `cell${s ? ' full' : ''}${s?.status === 'out' ? ' out' : ''}${s && s.id === hit ? ' hit' : ''}`,
              style: s ? { background: s.group_color || '#8a94ad', color: textOn(s.group_color || '#8a94ad') } : {},
              onclick: () => pick(pos), ondblclick: () => (s ? sampleDetail(s.id, reload) : editable && add(pos)) });
            dress(cell, pos);
            if (moving && s) makeDraggable(cell, { targets: '.vgrid .cell:not(.full)', onDrop: (z) => moveVial(pos, Number(z.dataset.pos)) });
            cells.push(cell); g.append(cell);
          }
        }
        paint = () => cells.forEach((el) => { const pos = Number(el.dataset.pos); el.classList.toggle('sel', pos === sel); dress(el, pos); });
        return h('div', {}, h('div', { class: 'gridscroll' }, g),
          h('p', { class: 'muted small', style: { marginTop: '6px' } }, moving
            ? 'Drag a sample onto an empty position to move it. Use "Details & actions → Move" to send it to another box or bag.'
            : 'Colour = research group · faded = checked out · double-click a position to open or add a sample.'));
      }
      if (sel == null && hit) { const s = samples.find((x) => x.id === hit); if (s) sel = s.pos; paint(); }
      drawSel();
    } else {
      mainCard.append(h('div', { class: 'row', style: { marginBottom: '10px' } },
        h('h3', { class: 'grow', style: { fontSize: '15px' } }, `${samples.length} sample${samples.length === 1 ? '' : 's'}`),
        editable ? h('button', { class: 'btn sm primary', onclick: () => add() }, '+ Add sample') : null));
      if (!samples.length) mainCard.append(h('p', { class: 'muted' }, isBox ? 'This box is empty.' : 'This bag is empty.'));
      mainCard.append(h('div', { class: 'list' }, samples.map((s) => h('div', { class: 'item', role: 'button', tabIndex: 0, style: s.id === hit ? { borderColor: 'var(--warn)' } : {},
        onclick: () => sampleDetail(s.id, reload), onkeydown: (e) => { if (e.key === 'Enter') sampleDetail(s.id, reload); } },
      groupLogo({ color: s.group_color, pattern: s.group_pattern, emoji: s.group_emoji }),
      h('div', { class: 'grow', style: { minWidth: 0 } }, h('b', {}, s.sample_id), s.name ? ` — ${s.name}` : '', h('div', { class: 'muted small' }, `${s.type || ''} · ${s.owner || '—'} · ${fmtDate(s.date_stored)}`)),
      s.status === 'out' ? h('span', { class: 'pill', style: { background: 'var(--warn)', color: '#000' } }, 'out') : null, groupPill(s.group_id)))));
    }
    page.append(h('div', { class: 'boxwrap' }, mainCard, side));
  }

  async function remove(c) {
    const what = isBox ? 'box' : 'bag';
    if (!await confirmBox(`Delete ${what} "${c.name}"?`, { ok: 'Delete', danger: true })) return;
    const url = `/${isBox ? 'boxes' : 'bags'}/${c.id}`;
    try { await api('DELETE', url); } catch (e) {
      if (e.status !== 409 || !isAdmin()) return oops(e);
      if (!await confirmBox(`${e.message} Delete the ${what} together with all samples in it? This cannot be undone.`, { ok: 'Delete everything', danger: true })) return;
      try { await api('DELETE', `${url}?force=1`); } catch (e2) { return oops(e2); }
    }
    toast(`${isBox ? 'Box' : 'Bag'} deleted`);
    await refresh(); go('#/room');
  }

  await load();
  return () => { cleanup3d?.(); document.querySelectorAll('.bag-ghost').forEach((g) => g.remove()); };
}
