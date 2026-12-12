import { SAMPLE_TYPES } from '../shared.js';
import { h, clear, api, toast, oops, modal, download, fileToBase64, pickFile, printLabels, fmtDate, debounce } from '../ui.js';
import { S, canCreate, groupOptions, refresh } from '../app.js';
import { sampleDetail, sampleLabel, whereText } from '../sampleui.js';

const f = { q: '', group_id: '', eq_id: '', type: '', status: '' };

export function sampleTable(samples, reload, { empty = 'No samples found.' } = {}) {
  if (!samples.length) return h('p', { class: 'muted', style: { padding: '14px' } }, empty);
  const open = (s) => sampleDetail(s.id, reload);
  return h('div', { class: 'tablewrap' }, h('table', {},
    h('thead', {}, h('tr', {}, ['Sample ID', 'Name', 'Group', 'Location', 'Owner', 'Stored', 'Expiry', 'Volume', 'Status'].map((t, i) => h('th', { scope: 'col', class: i === 4 || i === 6 || i === 7 ? 'hide-m' : '' }, t)))),
    h('tbody', {}, samples.map((s) => h('tr', { tabIndex: 0, style: { cursor: 'pointer' }, onclick: () => open(s), onkeydown: (e) => { if (e.key === 'Enter') open(s); } },
      h('td', {}, h('b', {}, s.sample_id)),
      h('td', {}, s.name || ''),
      h('td', {}, s.group_code ? h('span', { class: 'pill' }, h('i', { class: 'dot', style: { background: s.group_color } }), s.group_code) : ''),
      h('td', { class: 'small' }, whereText(s)),
      h('td', { class: 'hide-m' }, s.owner || ''),
      h('td', {}, fmtDate(s.date_stored)),
      h('td', { class: 'hide-m' }, s.expiry ? fmtDate(s.expiry) : ''),
      h('td', { class: 'hide-m' }, s.volume != null ? `${s.volume} ${s.unit || ''}` : ''),
      h('td', {}, s.status === 'out' ? h('span', { class: 'pill', style: { background: 'var(--warn)', color: '#000' } }, 'out') : 'stored'))))));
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
  const exp = async (ext) => { try { download(await api('GET', `/export.${ext}?${qs()}`), `minusat-samples-${new Date().toISOString().slice(0, 10)}.${ext}`); } catch (e) { oops(e); } };

  main.append(h('div', { class: 'page' },
    h('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap', marginBottom: '10px' } },
      h('h1', { class: 'grow', style: { fontSize: '20px' } }, 'Samples'), count,
      h('button', { class: 'btn sm', onclick: () => exp('csv') }, '⬇ CSV'),
      h('button', { class: 'btn sm', onclick: () => exp('xlsx') }, '⬇ Excel'),
      h('button', { class: 'btn sm', onclick: () => last.length ? printLabels(last.slice(0, 200).map(sampleLabel)) : toast('Nothing to print', true) }, '🏷 Labels'),
      canCreate() ? h('button', { class: 'btn sm primary', onclick: () => importDialog(load) }, '⬆ Import') : null),
    h('div', { class: 'filters', 'data-tut': 'filters' },
      h('input', { type: 'search', placeholder: 'Search sample ID, name, notes, box, owner…', 'aria-label': 'Search samples', value: f.q, oninput: debounce((e) => { f.q = e.target.value.trim(); load(); }) }),
      sel('group_id', 'Research group', [['', 'All groups'], ...groupOptions(false)]),
      sel('eq_id', 'Freezer', [['', 'All freezers'], ...S.data.equipment.map((e) => [e.id, e.name])]),
      sel('type', 'Sample type', [['', 'All types'], ...SAMPLE_TYPES.map((t) => [t, t])]),
      sel('status', 'Status', [['', 'Any status'], ['stored', 'In storage'], ['out', 'Checked out']])),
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
