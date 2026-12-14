import { h, api, toast, oops, modal, confirmBox, formModal, photoStrip, printLabels, fmtDate } from './ui.js';
import { S, isAdmin, canEdit, groupOptions, groupPill, refresh } from './app.js';
import { BOX_KINDS, SAMPLE_TYPES, posLabel, qrText } from './shared.js';
import { moveSample, duplicateSample } from './moveui.js';

const today = () => new Date().toISOString().slice(0, 10);

export function locateHash(s) {
  if (s.box_id && s.eq_id) return s.rack_id != null ? `#/room?eq=${s.eq_id}&rack=${s.rack_id}&drawer=${s.drawer}` : `#/room?eq=${s.eq_id}`;
  if (s.bag_id && s.eq_id) return `#/room?eq=${s.eq_id}`;
  return null;
}

export function whereText(s) {
  if (s.box_id) {
    return [s.on_table ? `Table next to ${s.eq_name}` : s.eq_name, s.tier != null ? `Shelf ${s.tier}` : null, s.rack_name, s.drawer != null ? `Drawer ${s.drawer}` : null,
      s.box_name ? `${s.box_name}${s.box_pos ? ` (place ${s.box_pos})` : ''}` : null, s.pos_label ? `Position ${s.pos_label}` : null].filter(Boolean).join(' › ');
  }
  if (s.bag_id) return [s.on_table ? `Table next to ${s.eq_name}` : s.eq_name || 'Not placed in a freezer', s.tier != null ? `Shelf ${s.tier}` : null, `Bag ${s.bag_name}`].filter(Boolean).join(' › ');
  return '—';
}

export function sampleLabel(s) {
  return { text: qrText('sample', s.id), title: s.sample_id, lines: [s.name, whereText(s), `${s.group_code || ''} ${fmtDate(s.date_stored)}`.trim()] };
}

// Create or edit a sample. Pass `sample` to edit, or `box` / `bag` (+ optional 0-based `pos`) to create.
export function sampleForm({ sample, box, bag, pos, after }) {
  const s = sample || {};
  const kind = box ? box.kind : s.box_kind;
  const gridded = kind && BOX_KINDS[kind].rows > 0;
  const container = box || bag;
  const custom = s.custom || {};
  const typeDefault = BOX_KINDS[kind]?.numeric ? 'Slide' : kind === 'loose' || bag || s.bag_id ? 'Loose sample' : 'Cryovial';
  const fields = [
    { key: 'sample_id', label: 'Sample ID *', value: s.sample_id, attrs: { required: true, maxLength: 80, autocomplete: 'off' } },
    { key: 'name', label: 'Name / description', value: s.name, attrs: { maxLength: 200 } },
    { key: 'type', label: 'Sample type', type: 'select', options: SAMPLE_TYPES.map((t) => [t, t]), value: s.type || typeDefault },
    gridded ? { key: 'pos', label: 'Position in box', value: sample ? s.pos_label : pos != null ? posLabel(kind, pos) : '', hint: sample ? 'Change to move the sample within this box' : 'Leave empty for the first free position',
      attrs: { placeholder: BOX_KINDS[kind].numeric ? 'e.g. 17' : 'e.g. B4', autocomplete: 'off' } } : null,
    isAdmin() ? { key: 'group_id', label: 'Research group', type: 'select', options: groupOptions(true), value: s.group_id ?? container?.group_id ?? '' } : null,
    isAdmin() ? { key: 'owner_id', label: 'Owner (user)', type: 'select', options: S.data.users.map((u) => [u.id, `${u.name || u.username} (${u.username})`]), value: s.owner_id ?? S.user.id } : null,
    { key: 'date_stored', label: 'Date stored', type: 'date', value: s.date_stored ? fmtDate(s.date_stored) : today() },
    { key: 'expiry', label: 'Expiry date', type: 'date', value: s.expiry ? fmtDate(s.expiry) : '', hint: 'Optional — you get an alert before it expires' },
    { key: 'volume', label: 'Volume / amount', type: 'number', value: s.volume, attrs: { min: 0, step: 'any' } },
    { key: 'unit', label: 'Unit', value: s.unit || 'µL', attrs: { maxLength: 12 } },
    { key: 'low_threshold', label: 'Low-volume alert below', type: 'number', value: s.low_threshold, attrs: { min: 0, step: 'any' }, hint: 'Optional' },
    { key: 'freeze_thaw', label: 'Freeze–thaw cycles', type: 'number', value: s.freeze_thaw ?? 0, attrs: { min: 0, step: 1 } },
    ...S.data.fields.map((f) => ({ key: `c_${f.key}`, label: f.label, value: custom[f.key],
      type: f.type === 'select' ? 'select' : f.type,
      options: f.type === 'select' ? [['', '—'], ...String(f.options || '').split(',').map((o) => o.trim()).filter(Boolean).map((o) => [o, o])] : undefined })),
    { key: 'notes', label: 'Comments / notes', type: 'textarea', value: s.notes, attrs: { rows: 3, maxLength: 2000 } },
  ];
  return formModal({
    title: sample ? `Edit sample ${s.sample_id}` : 'Add sample', wide: true, fields, ok: sample ? 'Save' : 'Add sample',
    submit: async (v) => {
      const body = { custom: {} };
      for (const [k, val] of Object.entries(v)) {
        if (k.startsWith('c_')) body.custom[k.slice(2)] = val; else body[k] = val;
      }
      if (body.group_id != null) body.group_id = Number(body.group_id);
      if (body.owner_id != null) body.owner_id = Number(body.owner_id);
      if (gridded && !body.pos) delete body.pos;
      let id = s.id;
      if (sample) await api('PUT', `/samples/${s.id}`, body);
      else {
        if (box) body.box_id = box.id; else body.bag_id = bag.id;
        ({ id } = await api('POST', '/samples', body));
      }
      toast(sample ? 'Sample saved' : 'Sample added');
      await refresh();
      await after?.(id);
    },
  });
}

function checkinForm(s, after) {
  return formModal({
    title: `Check in ${s.sample_id}`, ok: 'Check in',
    intro: 'Return the sample to its position. Update the remaining volume if some was used.',
    fields: [
      { key: 'volume', label: `Remaining volume${s.unit ? ` (${s.unit})` : ''}`, type: 'number', value: s.volume, attrs: { min: 0, step: 'any' } },
      { key: 'thawed', label: 'Sample was thawed (adds one freeze–thaw cycle)', type: 'checkbox', value: true, full: true },
    ],
    submit: async (v) => { await api('POST', `/samples/${s.id}/checkin`, { volume: v.volume, thawed: !!v.thawed }); toast('Checked in'); await refresh(); await after?.(); },
  });
}

// Detail dialog with all sample information and actions. `after` runs whenever something changed.
export async function sampleDetail(idOrSample, after) {
  let s;
  try { s = await api('GET', `/samples/${typeof idOrSample === 'object' ? idOrSample.id : idOrSample}`); } catch (e) { return oops(e); }
  const editable = canEdit(s.group_id);
  const out = s.status === 'out';
  const expired = s.expiry && fmtDate(s.expiry) < today();
  const low = s.low_threshold != null && s.volume != null && s.volume <= s.low_threshold;
  const row = (k, v) => (v == null || v === '' ? [] : [h('dt', {}, k), h('dd', {}, v)]);
  const custom = s.custom || {};
  const loc = locateHash(s);
  const body = h('div', {},
    h('div', { class: 'row', style: { gap: '6px', flexWrap: 'wrap', marginBottom: '10px' } },
      groupPill(s.group_id),
      h('span', { class: 'pill', style: out ? { background: 'var(--warn)', color: '#000' } : {} }, out ? `Checked out${s.out_by_name ? ` by ${s.out_by_name}` : ''}` : 'In storage'),
      expired ? h('span', { class: 'pill', style: { background: 'var(--danger)', color: '#fff' } }, 'Expired') : null,
      low ? h('span', { class: 'pill', style: { background: 'var(--warn)', color: '#000' } }, 'Low volume') : null),
    h('dl', { class: 'kv' },
      row('Sample ID', s.sample_id), row('Name', s.name), row('Type', s.type),
      row('Location', whereText(s)),
      row('Freezer', s.eq_name), row('Placed on', s.on_table ? 'Side table' : null), row('Shelf / tier', s.tier), row('Rack', s.rack_name), row('Drawer', s.drawer),
      row('Box', s.box_name), row('Bag', s.bag_name), row('Position', s.pos_label), row('Vial number', s.pos != null ? s.pos + 1 : null),
      row('Research group', s.group_code), row('Owner', s.owner),
      row('Date stored', s.date_stored && fmtDate(s.date_stored)), row('Last accessed', s.last_accessed && `${String(s.last_accessed).slice(0, 16).replace('T', ' ')}${s.accessed_by_name ? ` · ${s.accessed_by_name}` : ''}`),
      row('Last modified', s.updated_at && `${String(s.updated_at).slice(0, 16).replace('T', ' ')}${s.updated_by_name ? ` · ${s.updated_by_name}` : ''}`),
      row('Expiry', s.expiry && fmtDate(s.expiry)),
      row('Volume', s.volume != null ? `${s.volume} ${s.unit || ''}` : null),
      row('Low alert below', s.low_threshold != null ? `${s.low_threshold} ${s.unit || ''}` : null),
      row('Freeze–thaw cycles', String(s.freeze_thaw ?? 0)),
      row('Checked out', out && s.out_at ? String(s.out_at).slice(0, 16).replace('T', ' ') : null),
      ...S.data.fields.flatMap((f) => row(f.label, custom[f.key])),
      row('Notes', s.notes)),
    h('h3', { style: { margin: '14px 0 6px', fontSize: '14px' } }, 'Photos'),
    photoStrip('sample', s.id, editable));
  const done = async () => { m.close(); await after?.(); };
  const act = (label, cls, fn) => h('button', { class: `btn ${cls}`, onclick: fn }, label);
  const buttons = [
    loc ? h('a', { class: 'btn', href: loc, onclick: () => m.close() }, '📍 Show in 3D') : null,
    s.box_id ? h('a', { class: 'btn', href: `#/box/${s.box_id}?pos=${s.pos ?? ''}`, onclick: () => m.close() }, 'Open box') : s.bag_id ? h('a', { class: 'btn', href: `#/bag/${s.bag_id}`, onclick: () => m.close() }, 'Open bag') : null,
    act('🏷 Label', '', () => printLabels([sampleLabel(s)])),
    editable ? act('⇄ Move', '', () => { m.close(); moveSample(s, async () => { await refresh(); await after?.(); }); }) : null,
    editable ? act('⧉ Duplicate', '', () => { m.close(); duplicateSample(s, async () => { await refresh(); await after?.(); }); }) : null,
    editable ? act('🗑 Delete', 'danger', async () => {
      if (!await confirmBox(`Delete sample "${s.sample_id}"? This cannot be undone.`, { ok: 'Delete', danger: true })) return;
      try { await api('DELETE', `/samples/${s.id}`); toast('Sample deleted'); await refresh(); await done(); } catch (e) { oops(e); }
    }) : null,
    editable ? act('✎ Edit', '', () => { m.close(); sampleForm({ sample: s, after: async () => { await after?.(); sampleDetail(s.id, after); } }); }) : null,
    editable ? (out
      ? act('⬇ Check in', 'primary', () => { m.close(); checkinForm(s, after); })
      : act('⬆ Check out', 'primary', async () => { try { await api('POST', `/samples/${s.id}/checkout`); toast('Checked out — remember to check it back in'); await refresh(); await done(); } catch (e) { oops(e); } })) : null,
  ].filter(Boolean);
  const m = modal({ title: `${s.sample_id}${s.name ? ` — ${s.name}` : ''}`, wide: true, body, buttons });
  return m;
}
