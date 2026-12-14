import { h, clear, api, oops, confirmBox } from '../ui.js';
import { S, isAdmin, go, refresh, rerender } from '../app.js';

// Each step: title, text, optional route to open first, optional data-tut anchor to spotlight.
const ADMIN = [
  { title: 'Welcome to MinusAT', text: 'MinusAT keeps track of every sample in your ULT freezers: which freezer, shelf, rack, drawer, box and position it is in, who owns it and when it was last touched. This short tour shows how to set it up. You can replay it any time from the user menu.' },
  { route: '#/room', target: 'stage', title: 'The freezer room in 3D', text: 'This is your cold storage room. Drag to look around, middle-click (or two-finger) drag to pan, scroll or pinch to zoom, and click a freezer to open its door. The door turns see-through while it is open. Click drawers to pull them out (several can be open at once; click again to push one back), then a box to open it. Leave with “Exit freezer”. “Lock view” freezes the camera so boxes can be dragged between drawers or onto a side table, and “Walls” makes walls and doors translucent or hidden.' },
  { route: '#/plan', target: 'planbar', title: '1. Draw the floor plan', text: 'Set the room size, then add walls, doors and windows so the 3D room matches the real one. The Notice board tool puts a board on a wall where everyone can pin notes. Drag items to move them; changes are saved automatically.' },
  { route: '#/plan', target: 'add-eq', title: '2. Place your freezers', text: 'Pick a model — Eppendorf CryoCube F740, Haier TwinCool, Innova U535, a generic 3-tier or 7-tier ULT, or a −20 °C freezer — and add it. Drag it into place and rotate it so the door faces the aisle.' },
  { route: '#/room', target: 'side', title: '3. Configure shelves and racks', text: 'Select a freezer to see its shelves here. Use Edit to change its name, dimensions, number of tiers and door hinge side, to put a side table next to it for parking boxes and bags while you re-organise, and to add a photo. On each shelf, add racks with a colour and a number of drawers, or leave the shelf rack-free for bags.' },
  { route: '#/room', target: 'side', title: '4. Boxes, bags and samples', text: 'Inside a rack drawer, add 81-place or 100-place cryoboxes, 25-, 50- or 100-place slide boxes or loose-sample boxes. Bags can be dragged and dropped onto any shelf with a free rack place or onto a side table. Hold a dragged box over a drawer to open it. Open a box and click a position to add a sample.' },
  { route: '#/samples', target: 'filters', title: '5. Find any sample fast', text: 'Search by sample ID, name, owner or notes and filter by group, freezer, type or status. Click a column heading to sort. Click a result to see its exact location and "Show in 3D". Use Import to load an existing Excel or CSV inventory, and Export to get one out.' },
  { route: '#/scan', target: 'nav-scan', title: '6. Labels and scanning', text: 'Print QR labels for freezers, racks, boxes, bags and vials. Scan one with a phone camera to jump straight to it. Use the camera buttons to attach photos of freezers and boxes for easier recognition.' },
  { route: '#/alerts', target: 'nav-alerts', title: '7. Check-out and alerts', text: 'Check a sample out when you take it and back in when it returns — MinusAT counts freeze–thaw cycles and records the last access. Alerts list expired, soon-to-expire, low-volume and checked-out samples.' },
  { route: '#/admin/users', target: 'admin-tabs', title: '8. People and safety', text: 'Colleagues request an account on the sign-in page; approve them here and assign a research group. Standard users see everything but only edit their own group\'s samples. Under Backup, export an encrypted file regularly. The audit log records every change.' },
  { target: 'theme', title: 'Light and dark', text: 'Switch between light and dark mode here. MinusAT works the same on a desktop browser and on a phone at the freezer.' },
];
const USER = [
  { title: 'Welcome to MinusAT', text: 'MinusAT shows where every sample in the ULT freezers is stored. You can look at everything and add or edit the samples of your own research group. Here is a quick tour — replay it any time from the user menu.' },
  { route: '#/room', target: 'stage', title: 'The freezer room in 3D', text: 'Drag to look around, middle-click (or two-finger) drag to pan, scroll or pinch to zoom. Click a freezer to open it, drawers to pull them out (click again to push them back), and a box to open it. Leave with “Exit freezer”. “Lock view” lets you drag boxes of your group between drawers or onto a side table; “Walls” makes the walls see-through.' },
  { route: '#/room', target: 'side', title: 'Shelves, racks and bags', text: 'The same contents are listed here shelf by shelf. Tap a rack to see its drawers and boxes. Bags sit in the free space of a shelf and can be dragged to any other free space or a side table.' },
  { route: '#/room', target: 'side', title: 'Adding samples', text: 'Open a box of your group and click an empty position to add a sample: sample ID, type, dates, volume and notes. The freezer, rack, drawer and position are recorded for you.' },
  { route: '#/samples', target: 'filters', title: 'Find a sample', text: 'Search by sample ID, name, owner or notes, filter with the drop-downs and click a column heading to sort. Click a result for its exact location and "Show in 3D" to see where to reach in the freezer. Know where you are going before you open the door.' },
  { route: '#/scan', target: 'nav-scan', title: 'Scan a label', text: 'Scan the QR label on a freezer, box or vial with your phone to jump straight to it.' },
  { route: '#/alerts', target: 'nav-alerts', title: 'Check-out and alerts', text: 'Check a sample out when you take it and back in when you return it, so the freeze–thaw count and last-access date stay right. Alerts list expired, low-volume and checked-out samples.' },
  { target: 'theme', title: 'Light and dark', text: 'Switch between light and dark mode here. That is all — happy freezing!' },
];

let active = null;

export function startTutorial(replay = false) {
  active?.end();
  const steps = isAdmin() ? ADMIN : USER;
  const wantChoice = isAdmin() && !replay;
  let i = 0, choosing = false, target = null;
  const prevFocus = document.activeElement;
  const ring = h('div', { class: 'tut-ring hidden' });
  const shade = h('div', { class: 'tut-shade' });
  const card = h('div', { class: 'tut-card', role: 'dialog', 'aria-modal': 'false', 'aria-label': 'Tutorial' });
  document.body.append(shade, ring, card);

  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  function place() {
    const r = target?.isConnected && visible(target) ? target.getBoundingClientRect() : null;
    ring.classList.toggle('hidden', !r);
    shade.classList.toggle('hidden', !!r);
    if (!r) { card.classList.remove('topside'); return; }
    const pad = 6;
    const top = Math.max(4, r.top - pad), left = Math.max(4, r.left - pad);
    const bottom = Math.min(innerHeight - 4, r.bottom + pad), right = Math.min(innerWidth - 4, r.right + pad);
    Object.assign(ring.style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
    card.classList.toggle('topside', (top + bottom) / 2 > innerHeight * 0.55);
  }
  const onMove = () => place();
  addEventListener('resize', onMove);
  addEventListener('scroll', onMove, true);
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); finish(); }
    else if (!choosing && e.key === 'ArrowRight') next();
    else if (!choosing && e.key === 'ArrowLeft' && i > 0) show(i - 1);
  };
  addEventListener('keydown', onKey);

  function end() {
    removeEventListener('resize', onMove); removeEventListener('scroll', onMove, true); removeEventListener('keydown', onKey);
    ring.remove(); shade.remove(); card.remove();
    active = null;
    prevFocus?.focus?.();
  }
  async function markDone() {
    if (S.user.tutorial_done) return;
    try { await api('PUT', '/me', { tutorial_done: true }); S.user.tutorial_done = 1; } catch { /* asked again next time */ }
  }
  async function finish() { end(); await markDone(); }

  async function find(name) {
    for (let n = 0; n < 25; n++) {
      const el = [...document.querySelectorAll(`[data-tut="${name}"]`)].find(visible);
      if (el) return el;
      await new Promise((r) => setTimeout(r, 80));
      if (active?.end !== end) return null;
    }
    return null;
  }

  async function show(n) {
    i = n; choosing = false;
    const s = steps[i];
    if (s.route && location.hash !== s.route) { go(s.route); await new Promise((r) => setTimeout(r, 60)); }
    target = s.target ? await find(s.target) : null;
    if (active?.end !== end) return;
    target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const last = i === steps.length - 1;
    const nextBtn = h('button', { class: 'btn primary', onclick: next }, last ? (wantChoice ? 'Choose a starting point' : 'Finish') : 'Next');
    clear(card).append(
      h('div', { class: 'row' }, h('b', { class: 'grow' }, s.title), h('span', { class: 'muted small' }, `${i + 1} / ${steps.length}`)),
      h('p', { style: { margin: '8px 0 12px' } }, s.text),
      h('div', { class: 'row', style: { gap: '8px' } },
        h('button', { class: 'btn sm', onclick: finish }, 'Skip tutorial'),
        h('span', { class: 'tut-dots grow', 'aria-hidden': 'true' }, steps.map((_, k) => h('i', { class: k === i ? 'on' : '' }))),
        i > 0 ? h('button', { class: 'btn', onclick: () => show(i - 1) }, 'Back') : null,
        nextBtn));
    place();
    nextBtn.focus({ preventScroll: true });
  }
  function next() {
    if (i < steps.length - 1) show(i + 1);
    else if (wantChoice) choice();
    else finish();
  }

  function choice() {
    choosing = true; target = null; place();
    const pick = async (kind) => {
      try {
        try { await api('POST', '/template', { kind }); } catch (e) {
          if (e.status !== 409) throw e;
          if (!await confirmBox('Samples already exist. Loading a template deletes all current freezers, racks, boxes, bags and samples.', { ok: 'Replace everything', danger: true, title: 'Replace the freezer room?' })) return;
          await api('POST', '/template', { kind, confirm: true });
        }
        await refresh();
        await finish();
        if (location.hash === (kind === 'example' ? '#/room' : '#/plan')) rerender(); else go(kind === 'example' ? '#/room' : '#/plan');
      } catch (e) { oops(e); }
    };
    const hasRoom = S.data.equipment.length > 0;
    clear(card).append(
      h('b', {}, 'How would you like to start?'),
      h('p', { class: 'muted', style: { margin: '6px 0 10px' } }, 'You can change this later under Admin → Room template.'),
      h('div', { class: 'choice' },
        h('button', { onclick: () => pick('example') }, h('b', {}, '🧊 Example freezer room'), 'An Eppendorf F740, a Haier TwinCool and an Innova U535 with racks, boxes and demo samples to edit.'),
        h('button', { onclick: () => pick('empty') }, h('b', {}, '▢ Empty room'), 'Build bottom-up: draw the floor plan and place each freezer yourself.')),
      h('div', { class: 'row', style: { gap: '8px', marginTop: '10px' } },
        h('button', { class: 'btn', onclick: () => show(steps.length - 1) }, 'Back'), h('span', { class: 'grow' }),
        hasRoom ? h('button', { class: 'btn', onclick: finish }, 'Keep the current room') : null));
    card.querySelector('.choice button').focus({ preventScroll: true });
  }

  active = { end };
  show(0);
}
