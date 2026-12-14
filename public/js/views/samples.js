import { SAMPLE_TYPES } from '../shared.js';
import { h, clear, api, toast, oops, modal, groupLogo, download, fileToBase64, pickFile, printLabels, fmtDate, debounce } from '../ui.js';
import { S, canCreate, groupOptions, refresh } from '../app.js';
import { sampleDetail, sampleLabel, whereText } from '../sampleui.js';

const f = { q: '', group_id: '', eq_id: '', type: '', status: '' };

const stamp = (d) => (d ? String(d).slice(0, 16).replace('T', ' ') : '');
const whenWho = (d, who) => (d ? h('div', {}, stamp(d), who ? h('div', { class: 'muted small' }, who) : null) : '');
// key, label, value used for sorting, cell, hidden on phones, kind
const COLUMNS = [
  ['sample_id', 'Sample ID', (s) => s.sample_id, (s) => h('b', {}, s.sample_id)],
  ['name', 'Name', (s) => s.name, (s) => s.name || ''],
  ['group', 'Group', (s) => s.group_code, (s) => (s.group_code ? h('span', { class: 'pill' }, groupLogo({ color: s.group_color, pattern: s.group_pattern, emoji: s.group_emoji }), s.group_code) : '')],
  ['location', 'Location', (s) => whereText(s), (s) => h('span', { class: 'small' }, whereText(s))],
  ['owner', 'Owner', (s) => s.owner, (s) => s.owner || '', true],
  ['stored', 'Stored', (s) => s.date_stored, (s) => fmtDate(s.date_stored)],
  ['expiry', 'Expiry', (s) => s.expiry, (s) => (s.expiry ? fmtDate(s.expiry) : ''), true],
  ['volume', 'Volume', (s) => s.volume, (s) => (s.volume != null ? `${s.volume} ${s.unit || ''}` : ''), true, 'num'],
  ['accessed', 'Last accessed', (s) => s.last_accessed, (s) => whenWho(s.last_accessed, s.accessed_by_name), true],
  ['modified', 'Last modified', (s) => s.updated_at, (s) => whenWho(s.updated_at, s.updated_by_name), true],
  ['status', 'Status', (s) => s.status, (s) => (s.status === 'out' ? h('span', { class: 'pill', style: { background: 'var(--warn)', color: '#000' } }, 'out') : 'stored')],
];
const tableSort = { key: '', dir: 1 };

// Click a column header to sort A–Z / oldest first; click again to reverse. Empty values stay last.
export function sampleTable(samples, reload, { empty = 'No samples found.', sort = tableSort } = {}) {
  if (!samples.length) return h('p', { class: 'muted', style: { padding: '14px' } }, empty);
  const open = (s) => sampleDetail(s.id, reload);
  const wrap = h('div', { class: 'tablewrap' });
  const sorted = () => {
    const col = COLUMNS.find((c) => c[0] === sort.key);
    if (!col) return samples;
    const blank = (v) => v == null || v === '';
    return [...samples].sort((x, y) => {
      const p = col[2](x), q = col[2](y);
      if (blank(p) || blank(q)) return blank(p) - blank(q);
      return sort.dir * (col[5] === 'num' ? Number(p) - Number(q) : String(p).localeCompare(String(q), undefined, { numeric: true, sensitivity: 'base' }));
    });
  };
  const draw = (focusKey) => {
    clear(wrap).append(h('table', {},
      h('thead', {}, h('tr', {}, COLUMNS.map(([key, label, , , hide]) => h('th', { scope: 'col', class: hide ? 'hide-m' : '', 'aria-sort': sort.key === key ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none' },
        h('button', { type: 'button', class: `sortbtn${sort.key === key ? ' on' : ''}`, 'data-sort': key, title: `Sort by ${label.toLowerCase()}`,
          onclick: () => { if (sort.key === key) sort.dir = -sort.dir; else { sort.key = key; sort.dir = 1; } draw(key); } },
          label, h('span', { 'aria-hidden': 'true' }, sort.key === key ? (sort.dir > 0 ? ' ▲' : ' ▼') : ' ↕')))))),
      h('tbody', {}, sorted().map((s) => h('tr', { tabIndex: 0, style: { cursor: 'pointer' }, onclick: () => open(s), onkeydown: (e) => { if (e.key === 'Enter') open(s); } },
        COLUMNS.map(([, , , cell, hide]) => h('td', { class: hide ? 'hide-m' : '' }, cell(s))))))));
    if (focusKey) wrap.querySelector(`[data-sort="${focusKey}"]`)?.focus();
  };
  draw();
  return wrap;
}

export async function render(main, { query }) {
  if (query.get('q') != null) f.q = query.get('q');
  const out = h('div', {});
  const count = h('span', { class: 'muted small', 'aria-live': 'polite' });
  let last = [];
  const qs = () => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(f)) if (v !== '') p.set(k, v); return p; };

  async function load() {
    try {
      const p = qs(); p.set('limit', '500');
      const { samples, more } = await api('GET', `/samples?${p}`);
      last = samples;
      count.textContent = `${samples.length}${more ? '+' : ''} sample${samples.length === 1 ? '' : 's'}${more ? ' — refine the search to see the rest' : ''}`;
      clear(out).append(sampleTable(samples, load, { empty: Object.values(f).some((v) => v !== '') ? 'No samples match these filters.' : 'No samples yet. Open a box in the freezer room and add the first one.' }));
    } catch (e) { oops(e); }
  }
  const sel = (key, label, options) => h('select', { 'aria-label': label, onchange: (e) => { f[key] = e.target.value; load(); } },
    options.map(([v, l]) => h('option', { value: v, selected: String(v) === String(f[key]) }, l)));
  const filters = h('div', { class: 'filters', 'data-tut': 'filters' });
  const clearFilters = () => { for (const k of Object.keys(f)) f[k] = ''; for (const c of filters.querySelectorAll('input, select')) c.value = ''; load(); };
  const exp = async (ext) => { try { download(await api('GET', `/export.${ext}?${qs()}`), `minusat-samples-${new Date().toISOString().slice(0, 10)}.${ext}`); } catch (e) { oops(e); } };

  main.append(h('div', { class: 'page' },
    h('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap', marginBottom: '10px' } },
      h('h1', { class: 'grow', style: { fontSize: '20px' } }, 'Samples'), count,
      h('button', { class: 'btn sm', onclick: () => exp('csv') }, '⬇ CSV'),
      h('button', { class: 'btn sm', onclick: () => exp('xlsx') }, '⬇ Excel'),
      h('button', { class: 'btn sm', onclick: () => last.length ? printLabels(last.slice(0, 200).map(sampleLabel)) : toast('Nothing to print', true) }, '🏷 Labels'),
      canCreate() ? h('button', { class: 'btn sm primary', onclick: () => importDialog(load) }, '⬆ Import') : null),
    (filters.append(
      h('input', { type: 'search', placeholder: 'Search sample ID, name, notes, box, owner…', 'aria-label': 'Search samples', value: f.q, oninput: debounce((e) => { f.q = e.target.value.trim(); load(); }) }),
      sel('group_id', 'Research group', [['', 'All groups'], ...groupOptions(false)]),
      sel('eq_id', 'Freezer', [['', 'All freezers'], ...S.data.equipment.map((e) => [e.id, e.name])]),
      sel('type', 'Sample type', [['', 'All types'], ...SAMPLE_TYPES.map((t) => [t, t])]),
      sel('status', 'Status', [['', 'Any status'], ['stored', 'In storage'], ['out', 'Checked out']]),
      h('button', { class: 'btn sm', title: 'Reset the search and all filters', onclick: clearFilters }, '✕ Clear')), filters),
    h('p', { class: 'muted small', style: { margin: '0 0 8px' } }, 'Tip: click a column heading to sort (A–Z, oldest/newest); click again to reverse.'),
    out));
  await load();
}

function importDialog(after) {
  const result = h('div', {});
  const tpl = async (ext) => { try { download(await api('GET', `/export.${ext}?template=1`), `minusat-import-template.${ext}`); } catch (e) { oops(e); } };
  const m = modal({
    title: 'Import samples from CSV / Excel',
    body: h('div', {},
      h('p', {}, 'Download the template, fill in one row per sample, then upload it. Each row needs a sample ID and an existing box or bag (use the exact names shown in MinusAT).'),
      h('div', { class: 'row', style: { gap: '6px', margin: '10px 0' } },
        h('button', { class: 'btn sm', onclick: () => tpl('xlsx') }, '⬇ Excel template'),
        h('button', { class: 'btn sm', onclick: () => tpl('csv') }, '⬇ CSV template')),
      result),
    buttons: [
      h('button', { class: 'btn', onclick: () => m.close() }, 'Close'),
      h('button', { class: 'btn primary', onclick: async (e) => {
        const file = await pickFile('.csv,.xlsx');
        if (!file) return;
        e.target.disabled = true;
        clear(result).append(h('p', { class: 'muted' }, 'Importing…'));
        try {
          const r = await api('POST', '/import', { filename: file.name, dataBase64: await fileToBase64(file) });
          clear(result).append(
            h('p', {}, h('b', {}, `${r.created} sample${r.created === 1 ? '' : 's'} imported`), r.skipped ? `, ${r.skipped} row${r.skipped === 1 ? '' : 's'} skipped.` : '.'),
            r.errors?.length ? h('ul', { class: 'small error', style: { maxHeight: '180px', overflow: 'auto', paddingLeft: '18px' } }, r.errors.map((x) => h('li', {}, x))) : null);
          await refresh(); await after();
        } catch (err) { clear(result).append(h('p', { class: 'error' }, err.message)); } finally { e.target.disabled = false; }
      } }, 'Choose file…'),
    ],
  });
}
