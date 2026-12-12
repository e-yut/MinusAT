import { APP_NAME, APP_VERSION } from './shared.js';
import { h, clear, api, toast, oops, formModal } from './ui.js';

export const S = { user: null, data: null, alerts: 0, needsSetup: false };
export const isAdmin = () => S.user?.role === 'admin';
export const canEdit = (groupId) => isAdmin() || (S.user?.group_id != null && groupId === S.user.group_id);
export const canCreate = () => isAdmin() || S.user?.group_id != null;
export const byId = (list, id) => S.data[list].find((x) => x.id === id);
export const group = (id) => S.data.groups.find((g) => g.id === id);
export const groupOptions = (allowNone = true) => [...(allowNone ? [['', '— none —']] : []), ...S.data.groups.map((g) => [g.id, `${g.code}${g.name ? ` · ${g.name}` : ''}`])];
export const groupPill = (id) => { const g = group(id); return g ? h('span', { class: 'pill' }, h('i', { class: 'dot', style: { background: g.color } }), g.code) : null; };

export function boxPath(box) {
  if (box.rack_id == null) {
    const t = byId('equipment', box.table_eq_id);
    return { eq: t, rack: null, table: !!t, text: t ? `Table next to ${t.name}` : 'Not placed' };
  }
  const rack = byId('racks', box.rack_id), eq = rack && byId('equipment', rack.equipment_id);
  return { eq, rack, text: `${eq?.name ?? '?'} › Shelf ${rack?.tier} › ${rack?.name} › Drawer ${box.drawer} › Place ${box.pos}` };
}
export function bagPath(bag) {
  if (bag.table_eq_id != null) {
    const t = byId('equipment', bag.table_eq_id);
    if (t) return { eq: t, table: true, text: `Table next to ${t.name}` };
  }
  const eq = bag.equipment_id != null ? byId('equipment', bag.equipment_id) : null;
  return { eq, text: eq ? `${eq.name} › Shelf ${bag.tier}` : 'Not placed in a freezer' };
}

export async function refresh() {
  S.data = await api('GET', '/all');
  refreshAlerts();
  return S.data;
}
async function refreshAlerts() {
  try {
    const a = await api('GET', '/alerts');
    S.alerts = a.expired.length + a.low.length;
    document.querySelectorAll('[data-alert-badge]').forEach((b) => { b.textContent = S.alerts || ''; b.classList.toggle('hidden', !S.alerts); });
  } catch { /* badge only */ }
}

export function setTheme(t) {
  document.documentElement.dataset.theme = t;
  localStorage.setItem('mat_theme', t);
  window.dispatchEvent(new Event('mat-theme'));
}
export const theme = () => document.documentElement.dataset.theme;
export const go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };

const ROUTES = {
  room: () => import('./views/room.js'),
  plan: () => import('./views/plan.js'),
  box: () => import('./views/container.js'),
  bag: () => import('./views/container.js'),
  samples: () => import('./views/samples.js'),
  scan: () => import('./views/scan.js'),
  alerts: () => import('./views/alerts.js'),
  admin: () => import('./views/admin.js'),
};
const NAV = [
  ['room', 'Freezer room', '❄'], ['samples', 'Samples', '☰'], ['scan', 'Scan', '▣'], ['alerts', 'Alerts', '⚑'],
  ['plan', 'Floor plan', '▦', true], ['admin', 'Admin', '⚙', true],
];

const app = document.getElementById('app');
let cleanup = null, routeSeq = 0;

export function brand() {
  return h('a', { class: 'brand', href: '#/room', 'aria-label': `${APP_NAME} home` },
    h('img', { src: '/img/logo.svg', alt: '' }),
    h('span', {}, 'Minus', h('b', {}, 'AT°'), h('small', {}, 'ULT FREEZER SAMPLE UTILITY')));
}
export const footer = () => h('footer', { class: 'foot' }, `${APP_NAME} ${APP_VERSION} · Designed for ILS1 3rd`);

function shell() {
  const links = NAV.filter((n) => !n[3] || isAdmin());
  const badge = () => h('span', { class: `badge${S.alerts ? '' : ' hidden'}`, dataset: { alertBadge: '1' } }, S.alerts || '');
  const main = h('main', { id: 'main' });
  let menu = null;
  const closeMenu = () => { menu?.remove(); menu = null; };
  const userBtn = h('button', { class: 'btn', 'aria-haspopup': 'true', 'data-tut': 'user', onclick: (e) => {
    e.stopPropagation();
    if (menu) return closeMenu();
    const g = group(S.user.group_id);
    menu = h('div', { class: 'menu' },
      h('div', { class: 'who' }, h('b', {}, S.user.name), h('div', { class: 'muted small' }, `${S.user.username} · ${isAdmin() ? 'Admin' : 'Standard user'}${g ? ` · ${g.code}` : ''}`)),
      h('button', { onclick: changePassword }, 'Change password'),
      h('button', { onclick: async () => (await import('./views/tutorial.js')).startTutorial(true) }, 'Replay tutorial'),
      h('button', { onclick: signOut }, 'Sign out'));
    document.body.append(menu);
  } }, '👤 ', h('span', { class: 'hide-m' }, S.user.username));
  document.addEventListener('click', closeMenu);
  const themeBtn = h('button', { class: 'btn icon', 'aria-label': 'Switch light / dark mode', 'data-tut': 'theme',
    onclick: () => { setTheme(theme() === 'dark' ? 'light' : 'dark'); themeBtn.textContent = theme() === 'dark' ? '☀' : '☾'; } }, theme() === 'dark' ? '☀' : '☾');
  clear(app).append(h('div', { class: 'shell' },
    h('header', { class: 'top' }, brand(),
      h('nav', { class: 'nav', 'aria-label': 'Main' }, links.map(([k, label]) => h('a', { href: `#/${k}`, dataset: { nav: k }, 'data-tut': `nav-${k}` }, label, k === 'alerts' ? badge() : null))),
      h('span', { class: 'right' }), themeBtn, userBtn),
    main, footer(),
    h('nav', { class: 'tabs', 'aria-label': 'Main' }, links.filter((n) => n[0] !== 'plan').map(([k, label, ico]) =>
      h('a', { href: `#/${k}`, dataset: { nav: k }, 'data-tut': `nav-${k}` }, h('span', { class: 'ico', 'aria-hidden': 'true' }, ico), label.replace('Freezer room', 'Room'), k === 'alerts' ? badge() : null)))));
  return main;
}

function changePassword() {
  formModal({ title: 'Change password', ok: 'Change password', fields: [
    { key: 'current_password', label: 'Current password', type: 'password', full: true, attrs: { autocomplete: 'current-password', required: true } },
    { key: 'new_password', label: 'New password (min. 8 characters)', type: 'password', full: true, attrs: { autocomplete: 'new-password', required: true, minLength: 8 } },
  ], submit: async (v) => { await api('PUT', '/me', v); toast('Password changed'); } });
}
async function signOut() {
  await api('POST', '/logout').catch(() => {});
  location.hash = ''; boot();
}

async function route() {
  if (!S.user) return;
  const seq = ++routeSeq;
  const [, name = 'room', arg] = location.hash.split('?')[0].split('/');
  const key = ROUTES[name] ? name : 'room';
  if ((key === 'plan' || key === 'admin') && !isAdmin()) return go('#/room');
  const main = document.getElementById('main');
  try { cleanup?.(); } catch (e) { console.warn(e); }
  cleanup = null;
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === key || (a.dataset.nav === 'room' && (key === 'box' || key === 'bag'))));
  try {
    const mod = await ROUTES[key]();
    if (seq !== routeSeq) return;
    clear(main); window.scrollTo(0, 0);
    const query = new URLSearchParams(location.hash.split('?')[1] || '');
    const c = await mod.render(main, { name: key, id: !arg ? null : /^\d+$/.test(arg) ? Number(arg) : arg, query });
    if (seq !== routeSeq) c?.(); else cleanup = c || null;
  } catch (e) {
    console.error(e);
    clear(main).append(h('div', { class: 'page' }, h('div', { class: 'card' }, h('h2', {}, 'Something went wrong'), h('p', { class: 'error' }, e.message),
      h('button', { class: 'btn', onclick: () => go('#/room') }, 'Back to the freezer room'))));
  }
}
export const rerender = () => route();

async function boot() {
  try { cleanup?.(); } catch { /* ignore */ }
  cleanup = null;
  let state;
  try { state = await api('GET', '/state'); } catch (e) {
    clear(app).append(h('div', { class: 'boot' }, h('div', {}, h('p', {}, e.message), h('button', { class: 'btn', onclick: boot }, 'Retry'))));
    return;
  }
  S.user = state.user; S.needsSetup = state.needsSetup;
  if (!S.user) {
    const { renderAuth } = await import('./views/auth.js');
    renderAuth(app, state.needsSetup, boot);
    return;
  }
  await refresh();
  shell();
  await route();
  if (!S.user.tutorial_done) (await import('./views/tutorial.js')).startTutorial(false);
}

window.addEventListener('hashchange', route);
window.addEventListener('mat-signed-out', () => { if (S.user) { S.user = null; toast('Your session has ended. Please sign in again.', true); boot(); } });
boot();
