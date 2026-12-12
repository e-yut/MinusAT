import { h, clear, api, buildForm } from '../ui.js';
import { brand, footer } from '../app.js';

export async function renderAuth(app, needsSetup, done) {
  let mode = needsSetup ? 'setup' : 'login';
  let groups = [];
  let notice = '';
  if (!needsSetup) groups = await api('GET', '/groups-public').catch(() => []);

  function draw() {
    const error = h('div', { class: 'error', role: 'alert' });
    const user = { key: 'username', label: 'Username', full: true, attrs: { autocomplete: 'username', required: true, autocapitalize: 'none', spellcheck: false } };
    const name = { key: 'name', label: 'Full name', full: true, attrs: { autocomplete: 'name', required: true } };
    const pass = (isNew) => ({ key: 'password', label: isNew ? 'Password (min. 8 characters)' : 'Password', type: 'password', full: true,
      attrs: { autocomplete: isNew ? 'new-password' : 'current-password', required: true, minLength: isNew ? 8 : undefined } });
    const fields = {
      login: [user, pass(false)],
      setup: [user, name, pass(true)],
      register: [user, name, pass(true), { key: 'group_id', label: 'Research group', type: 'select', full: true,
        options: [['', '— choose —'], ...groups.map((g) => [g.id, g.name ? `${g.code} · ${g.name}` : g.code])] }],
    }[mode];
    const form = buildForm(fields);
    const btn = h('button', { class: 'btn primary', type: 'submit', style: { width: '100%', marginTop: '14px' } },
      { login: 'Sign in', setup: 'Create admin account', register: 'Request account' }[mode]);
    const intro = {
      login: null,
      setup: 'Welcome. Create the first administrator account to set up this freezer room.',
      register: 'Your account becomes active once an administrator approves it.',
    }[mode];
    clear(app).append(h('div', { class: 'auth' }, h('div', {},
      h('div', { class: 'card' }, brand(), h('div', { class: 'sub' }, 'ULT FREEZER SAMPLE UTILITY'),
        notice ? h('p', { class: 'pill', style: { display: 'block', padding: '8px 12px', marginBottom: '10px' } }, notice) : null,
        intro ? h('p', { class: 'muted small' }, intro) : null,
        h('form', { onsubmit: async (e) => {
          e.preventDefault(); error.textContent = ''; btn.disabled = true;
          const v = form.values();
          try {
            if (mode === 'register') {
              await api('POST', '/register', { ...v, group_id: v.group_id ? Number(v.group_id) : null });
              notice = 'Request sent. You can sign in once an admin approves your account.';
              mode = 'login'; draw();
            } else { await api('POST', mode === 'setup' ? '/setup' : '/login', v); done(); }
          } catch (err) { error.textContent = err.message; btn.disabled = false; }
        } }, form, error, btn),
        mode === 'setup' ? null : h('p', { class: 'small', style: { textAlign: 'center', marginTop: '14px' } },
          mode === 'login' ? ['New here? ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); notice = ''; mode = 'register'; draw(); } }, 'Request an account')]
            : h('a', { href: '#', onclick: (e) => { e.preventDefault(); mode = 'login'; draw(); } }, 'Back to sign in'))),
      footer())));
    app.querySelector('.brand small')?.remove();
    app.querySelector('input')?.focus();
  }
  draw();
}
