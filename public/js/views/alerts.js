import { h, clear, api, oops } from '../ui.js';
import { refresh } from '../app.js';
import { sampleTable } from './samples.js';

export async function render(main) {
  const page = h('div', { class: 'page' });
  main.append(page);
  async function load() {
    let a;
    try { a = await api('GET', '/alerts'); } catch (e) { return oops(e); }
    const reload = async () => { await refresh(); await load(); };
    const section = (title, list, note, empty) => h('div', { class: 'card' },
      h('h2', { style: { fontSize: '16px' } }, `${title} (${list.length})`),
      h('p', { class: 'muted small', style: { marginBottom: '8px' } }, note),
      list.length ? sampleTable(list, reload) : h('p', { class: 'muted' }, empty));
    clear(page).append(
      h('h1', { style: { fontSize: '20px', marginBottom: '10px' } }, 'Alerts'),
      section('Expired', a.expired, 'Samples past their expiry date.', 'Nothing has expired.'),
      section('Expiring soon', a.expiring, 'Samples that expire within the next 30 days.', 'Nothing is about to expire.'),
      section('Low volume', a.low, 'Samples at or below their low-volume threshold.', 'No low-volume samples.'),
      section('Checked out', a.out, 'Samples currently out of the freezer. Check them back in when they are returned.', 'All samples are in storage.'));
  }
  await load();
}
