import { COLORS, GROUP_PATTERNS, GROUP_EMOJI } from '../shared.js';
import { h, clear, api, toast, oops, modal, confirmBox, formModal, colorPicker, groupLogo, logoBackground, download, fileToBase64, pickFile, debounce } from '../ui.js';
import { S, refresh, go, groupOptions, groupPill } from '../app.js';

const TABS = [['users', 'Users'], ['groups', 'Research groups'], ['fields', 'Custom fields'], ['backup', 'Backup'], ['audit', 'Audit log'], ['setup', 'Room template']];

export async function render(main, { id }) {
  const tab = TABS.some(([k]) => k === id) ? id : 'users';
  const body = h('div', {});
  main.append(h('div', { class: 'page' },
    h('h1', { style: { fontSize: '20px', marginBottom: '10px' } }, 'Administration'),
    h('div', { class: 'subtabs', role: 'tablist', 'data-tut': 'admin-tabs' }, TABS.map(([k, label]) => h('a', { class: `btn sm${k === tab ? ' on' : ''}`, role: 'tab', 'aria-selected': String(k === tab), href: `#/admin/${k}` }, label))),
    body));
  await ({ users, groups, fields, backup, audit, setup })[tab](body);
}

const table = (heads, rows) => h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, heads.map((t) => h('th', { scope: 'col' }, t)))), h('tbody', {}, rows)));
const btn = (label, fn, cls = '') => h('button', { class: `btn sm ${cls}`, onclick: fn }, label);

async function users(el) {
  let list;
  try { list = await api('GET', '/users'); } catch (e) { return oops(e); }
  const reload = async () => { await refresh(); clear(el); await users(el); };
  const set = async (u, body, msg) => { try { await api('PUT', `/users/${u.id}`, body); toast(msg); await reload(); } catch (e) { oops(e); } };
  const edit = (u) => formModal({
    title: `Edit user ${u.username}`,
    fields: [
      { key: 'name', label: 'Full name', value: u.name, attrs: { required: true } },
      { key: 'group_id', label: 'Research group', type: 'select', options: groupOptions(), value: u.group_id ?? '' },
      { key: 'role', label: 'Role', type: 'select', options: [['user', 'Standard user'], ['admin', 'Admin']], value: u.role },
      { key: 'status', label: 'Status', type: 'select', options: [['active', 'Active'], ['pending', 'Waiting for approval'], ['disabled', 'Disabled']], value: u.status },
      { key: 'password', label: 'Set a new password', type: 'password', hint: 'Leave empty to keep the current one (min. 8 characters)', attrs: { autocomplete: 'new-password', minLength: 8 }, full: true },
    ],
    submit: async (v) => {
      const body = { ...v, group_id: v.group_id ? Number(v.group_id) : null };
      if (!body.password) delete body.password;
      await api('PUT', `/users/${u.id}`, body); toast('User saved'); await reload();
    },
  });
  const pending = list.filter((u) => u.status === 'pending');
  if (pending.length) el.append(h('div', { class: 'card', style: { borderColor: 'var(--warn)', marginBottom: '12px' } },
    h('b', {}, `${pending.length} account${pending.length === 1 ? '' : 's'} waiting for approval`),
    h('p', { class: 'muted small' }, 'Check the research group, then approve. Standard users can only edit samples of their own group.')));
  el.append(table(['Username', 'Name', 'Group', 'Role', 'Status', ''], list.map((u) => h('tr', {},
    h('td', {}, h('b', {}, u.username), u.id === S.user.id ? ' (you)' : ''),
    h('td', {}, u.name || ''),
    h('td', {}, groupPill(u.group_id) || h('span', { class: 'muted' }, '—')),
    h('td', {}, u.role === 'admin' ? 'Admin' : 'Standard'),
    h('td', {}, u.status === 'pending' ? h('span', { class: 'pill', style: { background: 'var(--warn)', color: '#000' } }, 'pending') : u.status),
    h('td', { class: 'right', style: { whiteSpace: 'nowrap' } },
      u.status === 'pending' ? btn('✓ Approve', () => set(u, { status: 'active' }, `${u.username} approved`), 'primary') : null, ' ',
      btn('✎ Edit', () => edit(u)), ' ',
      u.id !== S.user.id ? btn('🗑', async () => {
        if (!await confirmBox(`Delete the account "${u.username}"? Their samples stay in the catalogue.`, { ok: 'Delete', danger: true })) return;
        try { await api('DELETE', `/users/${u.id}`); toast('User deleted'); await reload(); } catch (e) { oops(e); }
      }, 'danger') : null)))),
  h('p', { class: 'muted small', style: { marginTop: '8px' } }, 'New colleagues create their own account on the sign-in page ("Request an account"); it appears here for approval.'));
  el.querySelectorAll('.btn.danger').forEach((b) => b.setAttribute('aria-label', 'Delete user'));
}

function logoPicker(g) {
  const cur = { color: g.color || COLORS[0], pattern: GROUP_PATTERNS.includes(g.pattern) ? g.pattern : 'solid', emoji: g.emoji || '' };
  const preview = h('div', { class: 'row', style: { gap: '10px', marginBottom: '8px' } });
  const pats = h('div', { class: 'swatches', role: 'group', 'aria-label': 'Pattern' });
  const emoji = h('input', { type: 'text', value: cur.emoji, maxLength: 16, placeholder: 'none', 'aria-label': 'Emoji', style: { width: '90px' }, oninput: () => { cur.emoji = emoji.value.trim(); draw(); } });
  const setEmoji = (e) => { cur.emoji = e; emoji.value = e; draw(); };
  function draw() {
    clear(preview).append(groupLogo(cur, 'big'), h('span', { class: 'pill' }, groupLogo(cur), 'Preview'));
    clear(pats).append(GROUP_PATTERNS.map((p) => h('button', { type: 'button', class: `swatch${p === cur.pattern ? ' on' : ''}`, title: p, 'aria-label': `Pattern ${p}`, 'aria-pressed': String(p === cur.pattern),
      style: { background: logoBackground(cur.color, p) }, onclick: () => { cur.pattern = p; draw(); } })));
  }
  draw();
  const wrap = h('div', {}, preview,
    h('div', { class: 'hint' }, 'Colour'), colorPicker(cur.color, (c) => { cur.color = c; draw(); }),
    h('div', { class: 'hint', style: { marginTop: '8px' } }, 'Pattern'), pats,
    h('div', { class: 'hint', style: { marginTop: '8px' } }, 'Emoji (optional) — pick one or type your own'),
    h('div', { class: 'swatches' }, emoji, h('button', { type: 'button', class: 'btn sm', onclick: () => setEmoji('') }, 'None'),
      GROUP_EMOJI.map((e) => h('button', { type: 'button', class: 'swatch emo', 'aria-label': `Emoji ${e}`, onclick: () => setEmoji(e) }, e))));
  wrap.getValue = () => ({ color: cur.color, pattern: cur.pattern, emoji: cur.emoji || null });
  return wrap;
}

async function groups(el) {
  const reload = async () => { await refresh(); clear(el); await groups(el); };
  const form = (g) => formModal({
    title: g ? `Edit group ${g.code}` : 'New research group',
    fields: [
      { key: 'code', label: 'Group ID *', value: g?.code, attrs: { required: true, maxLength: 20 } },
      { key: 'name', label: 'Full name', value: g?.name, attrs: { maxLength: 80 } },
      { key: 'logo', label: 'Logo — colour, pattern and emoji', type: 'custom', full: true, input: logoPicker(g ?? { color: COLORS[S.data.groups.length % COLORS.length] }) },
    ],
    submit: async (v) => { await api(g ? 'PUT' : 'POST', g ? `/groups/${g.id}` : '/groups', { code: v.code, name: v.name, ...v.logo }); toast('Group saved'); await reload(); },
  });
  el.append(
    h('div', { class: 'row', style: { marginBottom: '10px' } }, h('p', { class: 'muted grow' }, 'Every box, bag and sample belongs to a research group. The logo (colour, pattern and optional emoji) marks the group everywhere; the colour is also used for vial caps.'), btn('+ New group', () => form(), 'primary')),
    table(['Group ID', 'Name', 'Members', ''], S.data.groups.map((g) => h('tr', {},
      h('td', {}, groupPill(g.id)), h('td', {}, g.name || ''),
      h('td', {}, String(S.data.users.filter((u) => u.group_id === g.id).length)),
      h('td', { class: 'right', style: { whiteSpace: 'nowrap' } }, btn('✎ Edit', () => form(g)), ' ', btn('🗑 Delete', async () => {
        if (!await confirmBox(`Delete group "${g.code}"? Its users, boxes and samples are kept but lose their group.`, { ok: 'Delete', danger: true })) return;
        try { await api('DELETE', `/groups/${g.id}`); toast('Group deleted'); await reload(); } catch (e) { oops(e); }
      }, 'danger'))))));
}

async function fields(el) {
  const reload = async () => { await refresh(); clear(el); await fields(el); };
  const form = (f) => formModal({
    title: f ? `Edit field "${f.label}"` : 'New custom sample field',
    fields: [
      { key: 'label', label: 'Field label *', value: f?.label, attrs: { required: true, maxLength: 60, placeholder: 'e.g. Cell line, Passage, Concentration' } },
      { key: 'type', label: 'Type', type: 'select', options: [['text', 'Text'], ['number', 'Number'], ['date', 'Date'], ['select', 'Choice list']], value: f?.type ?? 'text' },
      { key: 'options', label: 'Choices (for a choice list)', value: f?.options, full: true, hint: 'Comma-separated, e.g. Plasma, Serum, Tissue' },
    ],
    submit: async (v) => { await api(f ? 'PUT' : 'POST', f ? `/fields/${f.id}` : '/fields', v); toast('Field saved'); await reload(); },
  });
  el.append(
    h('div', { class: 'row', style: { marginBottom: '10px' } }, h('p', { class: 'muted grow' }, 'Extra fields appear on every sample form, in the sample details and in CSV / Excel exports.'), btn('+ New field', () => form(), 'primary')),
    S.data.fields.length ? table(['Label', 'Type', 'Choices', ''], S.data.fields.map((f) => h('tr', {},
      h('td', {}, h('b', {}, f.label)), h('td', {}, f.type === 'select' ? 'Choice list' : f.type), h('td', { class: 'small' }, f.options || ''),
      h('td', { class: 'right', style: { whiteSpace: 'nowrap' } }, btn('✎ Edit', () => form(f)), ' ', btn('🗑 Delete', async () => {
        if (!await confirmBox(`Delete the field "${f.label}"? Values already stored are hidden.`, { ok: 'Delete', danger: true })) return;
        try { await api('DELETE', `/fields/${f.id}`); toast('Field deleted'); await reload(); } catch (e) { oops(e); }
      }, 'danger')))))
      : h('p', { class: 'muted card' }, 'No custom fields yet. The built-in fields already cover sample ID, name, type, location, owner, group, dates, volume, freeze–thaw cycles and notes.'));
}

async function backup(el) {
  const twice = (title, intro, ok, submit) => formModal({
    title, intro, ok,
    fields: [
      { key: 'p1', label: 'Passphrase', type: 'password', full: true, attrs: { required: true, minLength: 8, autocomplete: 'new-password' } },
      { key: 'p2', label: 'Repeat passphrase', type: 'password', full: true, attrs: { required: true, minLength: 8, autocomplete: 'new-password' } },
    ],
    submit: async (v) => { if (v.p1 !== v.p2) throw new Error('The two passphrases do not match.'); await submit(v.p1); },
  });
  el.append(
    h('div', { class: 'card' },
      h('h2', { style: { fontSize: '16px' } }, 'Export an encrypted backup'),
      h('p', { class: 'muted', style: { margin: '6px 0 10px' } }, 'One .matbak file with everything: floor plan, freezers, racks, boxes, bags, samples, photos, users, groups and the audit log — encrypted with AES-256 using your passphrase. Without the passphrase the file cannot be opened, so store it safely.'),
      btn('⬇ Export backup', () => twice('Export encrypted backup', 'Choose a passphrase of at least 8 characters. You need it to restore this backup.', 'Export', async (p) => {
        download(await api('POST', '/backup/export', { passphrase: p }), `minusat-backup-${new Date().toISOString().slice(0, 10)}.matbak`);
        toast('Backup exported');
      }), 'primary')),
    h('div', { class: 'card' },
      h('h2', { style: { fontSize: '16px' } }, 'Restore from a backup'),
      h('p', { class: 'muted', style: { margin: '6px 0 10px' } }, 'Replaces ALL current data, including user accounts, with the contents of the backup file. Everyone is signed out afterwards.'),
      btn('⬆ Import backup…', async () => {
        const file = await pickFile('.matbak');
        if (!file) return;
        formModal({
          title: 'Restore backup', ok: 'Replace all data', intro: `File: ${file.name}. Everything currently in MinusAT will be replaced.`,
          fields: [{ key: 'p', label: 'Backup passphrase', type: 'password', full: true, attrs: { required: true, autocomplete: 'off' } }],
          submit: async (v) => {
            const r = await api('POST', '/backup/import', { passphrase: v.p, dataBase64: await fileToBase64(file) });
            toast(`Backup from ${String(r.created).slice(0, 10)} restored. Please sign in again.`);
            setTimeout(() => location.reload(), 1200);
          },
        });
      }, 'danger')));
}

async function audit(el) {
  const out = h('div', {});
  let q = '';
  async function load() {
    try {
      const rows = await api('GET', `/audit?limit=500${q ? `&q=${encodeURIComponent(q)}` : ''}`);
      clear(out).append(rows.length ? table(['When', 'User', 'Action', 'What', 'Details'], rows.map((r) => h('tr', {},
        h('td', { class: 'small', style: { whiteSpace: 'nowrap' } }, String(r.ts).slice(0, 19).replace('T', ' ')),
        h('td', {}, r.username || 'system'), h('td', {}, r.action), h('td', {}, `${r.entity || ''}${r.entity_id != null ? ` #${r.entity_id}` : ''}`), h('td', { class: 'small' }, r.summary || ''))))
        : h('p', { class: 'muted' }, 'No entries.'));
    } catch (e) { oops(e); }
  }
  el.append(h('input', { type: 'search', placeholder: 'Filter by user, action or text…', 'aria-label': 'Filter audit log', style: { marginBottom: '10px', width: '100%', maxWidth: '420px' }, oninput: debounce((e) => { q = e.target.value.trim(); load(); }) }), out);
  await load();
}

async function setup(el) {
  const load = async (kind) => {
    const hasData = S.data.equipment.length || S.data.bags.length;
    if (hasData && !await confirmBox(`This deletes ALL freezers, racks, boxes, bags and samples and ${kind === 'example' ? 'loads the example room' : 'leaves an empty room'}. Users and groups are kept. Export a backup first if unsure.`, { ok: 'Replace everything', danger: true, title: 'Replace the freezer room?' })) return;
    try { await api('POST', '/template', { kind, confirm: true }); await refresh(); toast(kind === 'example' ? 'Example room loaded' : 'Empty room ready'); go('#/room'); } catch (e) { oops(e); }
  };
  el.append(h('div', { class: 'card' },
    h('h2', { style: { fontSize: '16px' } }, 'Start again from a template'),
    h('p', { class: 'muted', style: { margin: '6px 0 12px' } }, 'Choose how the freezer room should be set up. Both options replace the current room.'),
    h('div', { class: 'choice' },
      h('button', { onclick: () => load('example') }, h('b', {}, '🧊 Example freezer room'), 'An Eppendorf CryoCube F740, a Haier TwinCool and an Innova U535 with racks, boxes and a few demo samples that you can edit or delete.'),
      h('button', { onclick: () => load('empty') }, h('b', {}, '▢ Empty room'), 'A bare room for a bottom-up set-up: draw the floor plan, then place and configure each freezer yourself.'))));
}
