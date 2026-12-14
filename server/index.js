import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import QRCode from 'qrcode';
import ExcelJS from 'exceljs';
import { ROOT, DATA_DIR, all, get, run, insert, update, tx, now, today, getSetting, setSetting, audit } from './db.js';
import { PRESETS, seedTemplate } from './presets.js';
import { exportBackup, importBackup } from './backup.js';
import { BOX_KINDS, SAMPLE_TYPES, capacity, posLabel, parsePos, APP_VERSION } from '../public/js/shared.js';

const HTTP_PORT = Number(process.env.PORT || 8080);
const HTTPS_PORT = Number(process.env.HTTPS_PORT || 8443);

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };

// ---------- small validators ----------
const str = (v, max = 200) => (v == null ? null : String(v).trim().slice(0, max) || null);
const reqStr = (v, label, max = 200) => str(v, max) ?? fail(400, `${label} is required.`);
const num = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));
const int = (v) => { const n = num(v); return n == null ? null : Math.trunc(n); };
const range = (v, lo, hi, label) => {
  const n = num(v);
  if (n == null || n < lo || n > hi) fail(400, `${label} must be between ${lo} and ${hi}.`);
  return n;
};
const dateStr = (v) => {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = str(v, 30);
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const d = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(s);
  if (d) return `${d[3]}-${d[2].padStart(2, '0')}-${d[1].padStart(2, '0')}`;
  return null;
};
const color = (v, fallback = '#4aa3df') => (/^#[0-9a-fA-F]{6}$/.test(String(v || '')) ? String(v) : fallback);

// ---------- auth ----------
const hashPassword = (pw) => {
  const salt = crypto.randomBytes(16);
  return `${salt.toString('hex')}:${crypto.scryptSync(pw, salt, 64).toString('hex')}`;
};
const checkPassword = (pw, stored) => {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const a = crypto.scryptSync(pw, Buffer.from(salt, 'hex'), 64);
  const b = Buffer.from(hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const validPassword = (pw) => (typeof pw === 'string' && pw.length >= 8 && pw.length <= 200 ? pw
  : fail(400, 'Password must be at least 8 characters.'));
const validUsername = (u) => {
  const s = str(u, 40);
  if (!s || !/^[A-Za-z0-9._-]{3,40}$/.test(s)) fail(400, 'User ID must be 3–40 letters, digits, dot, dash or underscore.');
  return s;
};
const SESSION_MS = 30 * 24 * 3600 * 1000;
function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  insert('sessions', { token, user_id: userId, expires: Date.now() + SESSION_MS });
  res.setHeader('Set-Cookie', `mat_sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MS / 1000}`);
}
const publicUser = (u) => u && ({ id: u.id, username: u.username, name: u.name, role: u.role, status: u.status,
  group_id: u.group_id, tutorial_done: u.tutorial_done });

const attempts = new Map();
function rateLimit(req) {
  const key = req.ip;
  const a = attempts.get(key);
  if (a && Date.now() - a.ts > 10 * 60 * 1000) attempts.delete(key);
  if ((attempts.get(key)?.n || 0) >= 10) fail(429, 'Too many failed attempts. Try again in a few minutes.');
}
const noteFailure = (req) => {
  const a = attempts.get(req.ip) || { n: 0, ts: Date.now() };
  a.n++; attempts.set(req.ip, a);
};

const isAdmin = (u) => u.role === 'admin';
const canEditGroup = (u, groupId) => isAdmin(u) || (u.group_id != null && u.group_id === groupId);
const needEdit = (u, groupId) => { if (!canEditGroup(u, groupId)) fail(403, 'You can only edit items of your own research group.'); };
// Standard users always work within their own group.
function resolveGroup(u, requested, fallback = null) {
  if (!isAdmin(u)) {
    if (u.group_id == null) fail(403, 'Your account has no research group yet. Ask an admin to assign one.');
    return u.group_id;
  }
  const g = int(requested);
  if (g == null) return requested === undefined ? fallback : null;
  if (!get('SELECT id FROM groups WHERE id=?', g)) fail(400, 'Unknown research group.');
  return g;
}

const app = express();
// Behind the online tunnel every request arrives from this PC; use the visitor's address it forwards.
app.set('trust proxy', 'loopback');
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});
app.use(express.json({ limit: '300mb' }));

app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  const m = /(?:^|;\s*)mat_sid=([a-f0-9]{64})/.exec(req.headers.cookie || '');
  if (m) {
    const s = get('SELECT * FROM sessions WHERE token=?', m[1]);
    if (s && s.expires > Date.now()) {
      const u = get('SELECT * FROM users WHERE id=?', s.user_id);
      if (u && u.status === 'active') { req.user = u; req.token = m[1]; }
    }
  }
  next();
});

const api = express.Router();
app.use('/api', api);
const auth = (req, res, next) => (req.user ? next() : next(new HttpError(401, 'Please sign in.')));
const admin = (req, res, next) => (req.user && isAdmin(req.user) ? next() : next(new HttpError(req.user ? 403 : 401, 'Admin account required.')));
const idOf = (req, key = 'id') => int(req.params[key]) ?? fail(400, 'Bad id.');
const hasUsers = () => !!get('SELECT 1 x FROM users LIMIT 1');

// ---------- session endpoints ----------
api.get('/state', (req, res) => {
  res.json({ version: APP_VERSION, needsSetup: !hasUsers(), user: publicUser(req.user) || null });
});
api.get('/groups-public', (req, res) => res.json(all('SELECT id, code, name FROM groups ORDER BY code')));

api.post('/setup', (req, res) => {
  if (hasUsers()) fail(409, 'MinusAT is already set up.');
  const username = validUsername(req.body.username);
  const id = insert('users', { username, name: str(req.body.name) || username, pass_hash: hashPassword(validPassword(req.body.password)),
    role: 'admin', status: 'active', created_at: now() });
  audit({ id, username }, 'setup', 'user', id, 'Created first admin account');
  startSession(res, id);
  res.json({ ok: true });
});

api.post('/register', (req, res) => {
  if (!hasUsers()) fail(409, 'Run the first-time setup first.');
  rateLimit(req);
  const username = validUsername(req.body.username);
  if (get('SELECT 1 x FROM users WHERE username=?', username)) { noteFailure(req); fail(409, 'That user ID is already taken.'); }
  const gid = int(req.body.group_id);
  const id = insert('users', { username, name: str(req.body.name) || username, pass_hash: hashPassword(validPassword(req.body.password)),
    role: 'user', status: 'pending', group_id: gid && get('SELECT id FROM groups WHERE id=?', gid) ? gid : null, created_at: now() });
  audit({ id, username }, 'register', 'user', id, 'Requested an account');
  res.json({ ok: true });
});

api.post('/login', (req, res) => {
  rateLimit(req);
  const u = get('SELECT * FROM users WHERE username=?', str(req.body.username, 40) || '');
  if (!u || !checkPassword(String(req.body.password || ''), u.pass_hash)) { noteFailure(req); fail(401, 'Wrong user ID or password.'); }
  if (u.status === 'pending') fail(403, 'Your account is waiting for admin approval.');
  if (u.status !== 'active') fail(403, 'This account has been disabled.');
  attempts.delete(req.ip);
  run('DELETE FROM sessions WHERE expires < ?', Date.now());
  startSession(res, u.id);
  audit(u, 'login', 'user', u.id, null);
  res.json({ ok: true });
});

api.post('/logout', (req, res) => {
  if (req.token) run('DELETE FROM sessions WHERE token=?', req.token);
  res.setHeader('Set-Cookie', 'mat_sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
  res.json({ ok: true });
});

api.put('/me', auth, (req, res) => {
  const patch = {};
  if ('name' in req.body) patch.name = reqStr(req.body.name, 'Name');
  if ('tutorial_done' in req.body) patch.tutorial_done = req.body.tutorial_done ? 1 : 0;
  if (req.body.new_password) {
    if (!checkPassword(String(req.body.current_password || ''), req.user.pass_hash)) fail(403, 'Current password is wrong.');
    patch.pass_hash = hashPassword(validPassword(req.body.new_password));
    run('DELETE FROM sessions WHERE user_id=? AND token<>?', req.user.id, req.token);
  }
  update('users', req.user.id, patch);
  res.json({ ok: true });
});

// ---------- structure ----------
api.get('/all', auth, (req, res) => {
  res.json({
    plan: getSetting('floorplan'),
    groups: all('SELECT * FROM groups ORDER BY code'),
    equipment: all('SELECT * FROM equipment ORDER BY name'),
    racks: all('SELECT * FROM racks ORDER BY equipment_id, tier, slot'),
    boxes: all('SELECT b.*, (SELECT COUNT(*) FROM samples s WHERE s.box_id=b.id) n FROM boxes b ORDER BY rack_id, drawer, pos'),
    bags: all('SELECT b.*, (SELECT COUNT(*) FROM samples s WHERE s.bag_id=b.id) n FROM bags b ORDER BY name'),
    fields: all('SELECT * FROM custom_fields ORDER BY id'),
    users: all("SELECT id, username, name, group_id FROM users WHERE status='active' ORDER BY username"),
    notices: all(NOTICES),
    presets: PRESETS,
  });
});

function cleanPlan(p) {
  const seg = (a) => (Array.isArray(a) ? a : []).slice(0, 200);
  return {
    w: range(p?.w, 200, 5000, 'Room width'), d: range(p?.d, 200, 5000, 'Room depth'),
    walls: seg(p.walls).map((s) => ({ x1: num(s.x1) || 0, z1: num(s.z1) || 0, x2: num(s.x2) || 0, z2: num(s.z2) || 0 })),
    doors: seg(p.doors).map((s) => ({ x: num(s.x) || 0, z: num(s.z) || 0, rot: num(s.rot) ? 90 : 0, w: num(s.w) || 90 })),
    windows: seg(p.windows).map((s) => ({ x: num(s.x) || 0, z: num(s.z) || 0, rot: num(s.rot) ? 90 : 0, w: num(s.w) || 120 })),
    boards: seg(p.boards).slice(0, 20).map((s) => ({
      id: /^[a-z0-9]{1,16}$/.test(String(s.id)) ? String(s.id) : crypto.randomBytes(5).toString('hex'),
      x: num(s.x) || 0, z: num(s.z) || 0, rot: num(s.rot) ? 90 : 0, flip: !!s.flip,
      w: clamp(num(s.w) || 120, 30, 400), h: clamp(num(s.h) || 90, 30, 200), y: clamp(num(s.y) || 150, 40, 240),
      title: str(s.title, 40) })),
  };
}
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
api.put('/floorplan', admin, (req, res) => {
  const plan = cleanPlan(req.body);
  if (new Set(plan.boards.map((b) => b.id)).size !== plan.boards.length) fail(400, 'Two notice boards share an ID.');
  tx(() => {
    setSetting('floorplan', plan);
    // Notes go with their board.
    const keep = plan.boards.map((b) => b.id);
    run(`DELETE FROM notices WHERE board_id NOT IN (${keep.map(() => '?').join(',') || "''"})`, ...keep);
  });
  audit(req.user, 'update', 'floorplan', null, `Room ${plan.w} × ${plan.d} cm`);
  res.json(plan);
});

function equipmentFields(b, cur = {}) {
  const o = {};
  const has = (k) => k in b || !cur.id;
  if (has('name')) o.name = reqStr(b.name, 'Name');
  if (has('kind')) o.kind = b.kind === 'm20' ? 'm20' : 'ult';
  if ('model' in b) o.model = str(b.model);
  if ('notes' in b) o.notes = str(b.notes, 2000);
  if (has('x')) o.x = num(b.x) ?? 100;
  if (has('z')) o.z = num(b.z) ?? 100;
  if ('rot' in b) o.rot = ((Math.round((num(b.rot) || 0) / 90) * 90) % 360 + 360) % 360;
  if (has('w')) o.w = range(b.w, 30, 300, 'Width');
  if (has('d')) o.d = range(b.d, 30, 300, 'Depth');
  if (has('h')) o.h = range(b.h, 50, 300, 'Height');
  if (has('temp')) o.temp = range(b.temp ?? -80, -200, 30, 'Temperature');
  if (has('tiers')) o.tiers = Math.round(range(b.tiers, 1, 12, 'Shelf tiers'));
  if (has('slots')) o.slots = Math.round(range(b.slots, 1, 10, 'Rack positions per shelf'));
  if ('hinge' in b) o.hinge = b.hinge === 'right' ? 'right' : 'left';
  if ('side_table' in b) o.side_table = ['left', 'right'].includes(b.side_table) ? b.side_table : null;
  return o;
}
api.post('/equipment', admin, (req, res) => {
  const id = insert('equipment', equipmentFields(req.body));
  audit(req.user, 'create', 'equipment', id, req.body.name);
  res.json({ id });
});
api.put('/equipment/:id', admin, (req, res) => {
  const id = idOf(req);
  const cur = get('SELECT * FROM equipment WHERE id=?', id) ?? fail(404, 'Freezer not found.');
  const o = equipmentFields(req.body, cur);
  if (o.tiers && o.tiers < cur.tiers && (get('SELECT 1 x FROM racks WHERE equipment_id=? AND tier>?', id, o.tiers)
    || get('SELECT 1 x FROM bags WHERE equipment_id=? AND tier>?', id, o.tiers))) {
    fail(409, 'Empty the lower shelves before reducing the number of tiers.');
  }
  if (o.slots && o.slots < cur.slots && get('SELECT 1 x FROM racks WHERE equipment_id=? AND slot>?', id, o.slots)) {
    fail(409, 'Remove the racks in the outer positions before reducing rack positions.');
  }
  if (o.slots && o.slots < cur.slots && get(`SELECT 1 x FROM bags b WHERE b.equipment_id=? AND b.tier IS NOT NULL AND (SELECT COUNT(*) FROM racks r WHERE r.equipment_id=b.equipment_id AND r.tier=b.tier) >= ?`, id, o.slots)) {
    fail(409, 'A shelf with bags would be left without a free place. Move those bags first.');
  }
  if ('side_table' in o && !o.side_table && (get('SELECT 1 x FROM boxes WHERE table_eq_id=?', id) || get('SELECT 1 x FROM bags WHERE table_eq_id=?', id))) {
    fail(409, 'Move the boxes and bags off the table before removing it.');
  }
  update('equipment', id, o);
  const moved = Object.keys(o).every((k) => ['x', 'z', 'rot'].includes(k));
  if (!moved) audit(req.user, 'update', 'equipment', id, o.name || cur.name);
  res.json({ ok: true });
});
api.delete('/equipment/:id', admin, (req, res) => {
  const id = idOf(req);
  const cur = get('SELECT * FROM equipment WHERE id=?', id) ?? fail(404, 'Freezer not found.');
  const n = get(`SELECT COUNT(*) n FROM samples s LEFT JOIN boxes b ON b.id=s.box_id LEFT JOIN racks r ON r.id=b.rack_id
    LEFT JOIN bags g ON g.id=s.bag_id WHERE r.equipment_id=? OR g.equipment_id=?`, id, id).n;
  if (get('SELECT 1 x FROM boxes WHERE table_eq_id=?', id) || get('SELECT 1 x FROM bags WHERE table_eq_id=?', id)) {
    fail(409, 'Boxes or bags are still on the table next to this freezer. Move them first.');
  }
  if (n && req.query.force !== '1') fail(409, `This freezer still holds ${n} sample(s).`);
  tx(() => {
    run('UPDATE bags SET tier=NULL, equipment_id=NULL WHERE equipment_id=?', id);
    run("DELETE FROM photos WHERE entity='equipment' AND entity_id=?", id);
    run('DELETE FROM equipment WHERE id=?', id);
  });
  audit(req.user, 'delete', 'equipment', id, cur.name);
  res.json({ ok: true });
});

function checkSlot(eq, tier, slot, exceptId = 0) {
  if (tier < 1 || tier > eq.tiers || slot < 1 || slot > eq.slots) fail(400, 'That shelf position does not exist in this freezer.');
  if (get('SELECT 1 x FROM racks WHERE equipment_id=? AND tier=? AND slot=? AND id<>?', eq.id, tier, slot, exceptId)) fail(409, 'That rack position is already taken.');
  // Bags share a shelf with racks as long as one rack place stays free for them.
  if (get('SELECT 1 x FROM bags WHERE equipment_id=? AND tier=?', eq.id, tier)
    && get('SELECT COUNT(*) n FROM racks WHERE equipment_id=? AND tier=? AND id<>?', eq.id, tier, exceptId).n + 1 >= eq.slots) {
    fail(409, 'This shelf holds bags and needs one free place for them. Move the bags first.');
  }
}
api.post('/racks', admin, (req, res) => {
  const b = req.body;
  const eq = get('SELECT * FROM equipment WHERE id=?', int(b.equipment_id)) ?? fail(404, 'Freezer not found.');
  const tier = int(b.tier), slot = int(b.slot);
  checkSlot(eq, tier, slot);
  const id = insert('racks', { equipment_id: eq.id, tier, slot, name: reqStr(b.name, 'Rack name'), color: color(b.color),
    drawers: Math.round(range(b.drawers, 1, 12, 'Drawers')), depth: Math.round(range(b.depth, 1, 8, 'Boxes per drawer')),
    group_id: resolveGroup(req.user, b.group_id), notes: str(b.notes, 2000) });
  audit(req.user, 'create', 'rack', id, `${b.name} in ${eq.name}, shelf ${tier}`);
  res.json({ id });
});
api.put('/racks/:id', admin, (req, res) => {
  const id = idOf(req), b = req.body;
  const cur = get('SELECT * FROM racks WHERE id=?', id) ?? fail(404, 'Rack not found.');
  const o = {};
  if ('name' in b) o.name = reqStr(b.name, 'Rack name');
  if ('color' in b) o.color = color(b.color);
  if ('notes' in b) o.notes = str(b.notes, 2000);
  if ('group_id' in b) o.group_id = resolveGroup(req.user, b.group_id);
  if ('drawers' in b) {
    o.drawers = Math.round(range(b.drawers, 1, 12, 'Drawers'));
    if (get('SELECT 1 x FROM boxes WHERE rack_id=? AND drawer>?', id, o.drawers)) fail(409, 'Remove boxes from the extra drawers first.');
  }
  if ('depth' in b) {
    o.depth = Math.round(range(b.depth, 1, 8, 'Boxes per drawer'));
    if (get('SELECT 1 x FROM boxes WHERE rack_id=? AND pos>?', id, o.depth)) fail(409, 'Remove boxes from the extra positions first.');
  }
  if ('equipment_id' in b || 'tier' in b || 'slot' in b) {
    const eq = get('SELECT * FROM equipment WHERE id=?', int(b.equipment_id) ?? cur.equipment_id) ?? fail(404, 'Freezer not found.');
    o.equipment_id = eq.id; o.tier = int(b.tier) ?? cur.tier; o.slot = int(b.slot) ?? cur.slot;
    checkSlot(eq, o.tier, o.slot, id);
  }
  update('racks', id, o);
  audit(req.user, 'update', 'rack', id, o.name || cur.name);
  res.json({ ok: true });
});
api.delete('/racks/:id', admin, (req, res) => {
  const id = idOf(req);
  const cur = get('SELECT * FROM racks WHERE id=?', id) ?? fail(404, 'Rack not found.');
  const n = get('SELECT COUNT(*) n FROM samples s JOIN boxes b ON b.id=s.box_id WHERE b.rack_id=?', id).n;
  if (n && req.query.force !== '1') fail(409, `This rack still holds ${n} sample(s).`);
  run('DELETE FROM racks WHERE id=?', id);
  audit(req.user, 'delete', 'rack', id, cur.name);
  res.json({ ok: true });
});

function checkTable(eqId) {
  const eq = get('SELECT * FROM equipment WHERE id=?', eqId) ?? fail(404, 'Freezer not found.');
  if (!eq.side_table) fail(409, 'This freezer has no side table. An admin can add one in the freezer set-up.');
  return eq;
}
function checkBoxPlace(rackId, drawer, pos, exceptId = 0) {
  const rack = get('SELECT * FROM racks WHERE id=?', rackId) ?? fail(404, 'Rack not found.');
  if (drawer < 1 || drawer > rack.drawers || pos < 1 || pos > rack.depth) fail(400, 'That drawer position does not exist in this rack.');
  if (get('SELECT 1 x FROM boxes WHERE rack_id=? AND drawer=? AND pos=? AND id<>?', rackId, drawer, pos, exceptId)) fail(409, 'That drawer position already holds a box.');
  return rack;
}
api.post('/boxes', auth, (req, res) => {
  const b = req.body;
  const drawer = int(b.drawer), pos = int(b.pos);
  const rack = checkBoxPlace(int(b.rack_id), drawer, pos);
  if (!BOX_KINDS[b.kind]) fail(400, 'Unknown box type.');
  const group_id = resolveGroup(req.user, b.group_id, rack.group_id);
  const id = insert('boxes', { rack_id: rack.id, drawer, pos, name: reqStr(b.name, 'Box name'), kind: b.kind, color: color(b.color, '#f06292'),
    group_id, owner_id: req.user.id, notes: str(b.notes, 2000), created_at: now() });
  audit(req.user, 'create', 'box', id, `${b.name} in ${rack.name} D${drawer}/${pos}`);
  res.json({ id });
});
api.put('/boxes/:id', auth, (req, res) => {
  const id = idOf(req), b = req.body;
  const cur = get('SELECT * FROM boxes WHERE id=?', id) ?? fail(404, 'Box not found.');
  needEdit(req.user, cur.group_id);
  const o = {};
  if ('name' in b) o.name = reqStr(b.name, 'Box name');
  if ('color' in b) o.color = color(b.color);
  if ('notes' in b) o.notes = str(b.notes, 2000);
  if ('group_id' in b) o.group_id = resolveGroup(req.user, b.group_id);
  if ('kind' in b && b.kind !== cur.kind) {
    if (!BOX_KINDS[b.kind]) fail(400, 'Unknown box type.');
    if (get('SELECT 1 x FROM samples WHERE box_id=?', id)) fail(409, 'Empty the box before changing its type.');
    o.kind = b.kind;
  }
  let moving = false;
  if (int(b.table_eq_id) != null) {
    const eq = checkTable(int(b.table_eq_id));
    Object.assign(o, { table_eq_id: eq.id, rack_id: null, drawer: null, pos: null });
    moving = true;
  } else if ('rack_id' in b || 'drawer' in b || 'pos' in b) {
    o.rack_id = int(b.rack_id) ?? cur.rack_id; o.drawer = int(b.drawer) ?? cur.drawer; o.pos = int(b.pos) ?? cur.pos;
    if (o.rack_id == null || o.drawer == null || o.pos == null) fail(400, 'Choose a rack, drawer and place for the box.');
    checkBoxPlace(o.rack_id, o.drawer, o.pos, id);
    o.table_eq_id = null;
    moving = true;
  }
  update('boxes', id, o);
  if (moving) run('UPDATE samples SET last_accessed=?, accessed_by=? WHERE box_id=?', today(), req.user.id, id);
  audit(req.user, moving ? 'move' : 'update', 'box', id, o.table_eq_id ? `${o.name || cur.name} → table` : o.name || cur.name);
  res.json({ ok: true });
});
api.delete('/boxes/:id', auth, (req, res) => {
  const id = idOf(req);
  const cur = get('SELECT * FROM boxes WHERE id=?', id) ?? fail(404, 'Box not found.');
  needEdit(req.user, cur.group_id);
  const n = get('SELECT COUNT(*) n FROM samples WHERE box_id=?', id).n;
  if (n && !(isAdmin(req.user) && req.query.force === '1')) fail(409, `This box still holds ${n} sample(s).`);
  tx(() => { run("DELETE FROM photos WHERE entity='box' AND entity_id=?", id); run('DELETE FROM boxes WHERE id=?', id); });
  audit(req.user, 'delete', 'box', id, cur.name);
  res.json({ ok: true });
});

function checkBagPlace(eqId, tier) {
  if (eqId == null) return { equipment_id: null, tier: null, table_eq_id: null };
  const eq = get('SELECT * FROM equipment WHERE id=?', eqId) ?? fail(404, 'Freezer not found.');
  if (tier == null || tier < 1 || tier > eq.tiers) fail(400, 'That shelf does not exist in this freezer.');
  if (get('SELECT COUNT(*) n FROM racks WHERE equipment_id=? AND tier=?', eqId, tier).n >= eq.slots) fail(409, 'That shelf is full of racks. Bags need a shelf with a free place.');
  return { equipment_id: eqId, tier, table_eq_id: null };
}
api.post('/bags', auth, (req, res) => {
  const b = req.body;
  const place = checkBagPlace(int(b.equipment_id), int(b.tier));
  const id = insert('bags', { ...place, name: reqStr(b.name, 'Bag name'), color: color(b.color, '#26b6a8'),
    group_id: resolveGroup(req.user, b.group_id), owner_id: req.user.id, notes: str(b.notes, 2000), created_at: now() });
  audit(req.user, 'create', 'bag', id, b.name);
  res.json({ id });
});
api.put('/bags/:id', auth, (req, res) => {
  const id = idOf(req), b = req.body;
  const cur = get('SELECT * FROM bags WHERE id=?', id) ?? fail(404, 'Bag not found.');
  needEdit(req.user, cur.group_id);
  const o = {};
  if ('name' in b) o.name = reqStr(b.name, 'Bag name');
  if ('color' in b) o.color = color(b.color);
  if ('notes' in b) o.notes = str(b.notes, 2000);
  if ('group_id' in b) o.group_id = resolveGroup(req.user, b.group_id);
  const moving = 'equipment_id' in b || 'tier' in b || 'table_eq_id' in b;
  if (int(b.table_eq_id) != null) Object.assign(o, { equipment_id: null, tier: null, table_eq_id: checkTable(int(b.table_eq_id)).id });
  else if (moving) Object.assign(o, checkBagPlace(int(b.equipment_id), int(b.tier)));
  update('bags', id, o);
  if (moving) run('UPDATE samples SET last_accessed=?, accessed_by=? WHERE bag_id=?', today(), req.user.id, id);
  audit(req.user, moving ? 'move' : 'update', 'bag', id, o.name || cur.name);
  res.json({ ok: true });
});
api.delete('/bags/:id', auth, (req, res) => {
  const id = idOf(req);
  const cur = get('SELECT * FROM bags WHERE id=?', id) ?? fail(404, 'Bag not found.');
  needEdit(req.user, cur.group_id);
  const n = get('SELECT COUNT(*) n FROM samples WHERE bag_id=?', id).n;
  if (n && !(isAdmin(req.user) && req.query.force === '1')) fail(409, `This bag still holds ${n} sample(s).`);
  tx(() => { run("DELETE FROM photos WHERE entity='bag' AND entity_id=?", id); run('DELETE FROM bags WHERE id=?', id); });
  audit(req.user, 'delete', 'bag', id, cur.name);
  res.json({ ok: true });
});

// ---------- samples ----------
const SAMPLE_SELECT = `SELECT s.*, b.name box_name, b.kind box_kind, b.drawer, b.pos box_pos, b.color box_color,
  r.id rack_id, r.name rack_name, COALESCE(r.tier, bg.tier) tier, r.slot,
  COALESCE(e.id, e2.id, e3.id) eq_id, COALESCE(e.name, e2.name, e3.name) eq_name, bg.name bag_name,
  CASE WHEN e3.id IS NOT NULL THEN 1 ELSE 0 END on_table,
  g.code group_code, g.color group_color, g.pattern group_pattern, g.emoji group_emoji,
  u.username owner, uo.username out_by_name, ua.username accessed_by_name, um.username updated_by_name
  FROM samples s
  LEFT JOIN boxes b ON b.id=s.box_id LEFT JOIN racks r ON r.id=b.rack_id LEFT JOIN equipment e ON e.id=r.equipment_id
  LEFT JOIN bags bg ON bg.id=s.bag_id LEFT JOIN equipment e2 ON e2.id=bg.equipment_id
  LEFT JOIN equipment e3 ON e3.id=COALESCE(b.table_eq_id, bg.table_eq_id)
  LEFT JOIN groups g ON g.id=s.group_id LEFT JOIN users u ON u.id=s.owner_id LEFT JOIN users uo ON uo.id=s.out_by
  LEFT JOIN users ua ON ua.id=s.accessed_by LEFT JOIN users um ON um.id=s.updated_by`;
const decorate = (s) => ({ ...s, custom: s.custom ? JSON.parse(s.custom) : {}, pos_label: s.box_id ? posLabel(s.box_kind, s.pos) : '' });

function sampleQuery(q) {
  const where = [], p = [];
  const add = (sql, ...v) => { where.push(sql); p.push(...v); };
  if (int(q.box_id) != null) add('s.box_id=?', int(q.box_id));
  if (int(q.bag_id) != null) add('s.bag_id=?', int(q.bag_id));
  if (int(q.group_id) != null) add('s.group_id=?', int(q.group_id));
  if (int(q.eq_id) != null) add('(e.id=? OR e2.id=? OR e3.id=?)', int(q.eq_id), int(q.eq_id), int(q.eq_id));
  if (int(q.owner_id) != null) add('s.owner_id=?', int(q.owner_id));
  if (q.status === 'stored' || q.status === 'out') add('s.status=?', q.status);
  if (str(q.type)) add('s.type=?', str(q.type));
  const text = str(q.q);
  if (text) {
    const like = `%${text.replace(/[\\%_]/g, '\\$&')}%`;
    add(`(s.sample_id LIKE ? ESCAPE '\\' OR s.name LIKE ? ESCAPE '\\' OR s.notes LIKE ? ESCAPE '\\' OR s.custom LIKE ? ESCAPE '\\'
      OR b.name LIKE ? ESCAPE '\\' OR bg.name LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\')`, like, like, like, like, like, like, like);
  }
  return { sql: `${SAMPLE_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`, p };
}
api.get('/samples', auth, (req, res) => {
  const { sql, p } = sampleQuery(req.query);
  const limit = Math.min(int(req.query.limit) || 1000, 5000);
  const rows = all(`${sql} ORDER BY e.name, r.tier, r.slot, b.drawer, b.pos, s.pos, s.sample_id LIMIT ?`, ...p, limit + 1);
  res.json({ more: rows.length > limit, samples: rows.slice(0, limit).map(decorate) });
});
api.get('/samples/:id', auth, (req, res) => {
  const s = get(`${SAMPLE_SELECT} WHERE s.id=?`, idOf(req)) ?? fail(404, 'Sample not found.');
  res.json(decorate(s));
});

function customValues(input, cur = {}) {
  const out = { ...cur };
  for (const f of all('SELECT * FROM custom_fields')) {
    if (input && f.key in input) {
      const v = str(input[f.key], 500);
      if (v == null) delete out[f.key]; else out[f.key] = v;
    }
  }
  return JSON.stringify(out);
}
// Resolves where a sample goes and checks the position is free.
function placeSample(user, b, cur) {
  const o = {};
  const boxId = 'box_id' in b ? int(b.box_id) : cur?.box_id ?? null;
  const bagId = 'bag_id' in b ? int(b.bag_id) : ('box_id' in b && boxId != null ? null : cur?.bag_id ?? null);
  if (boxId != null) {
    const box = get('SELECT * FROM boxes WHERE id=?', boxId) ?? fail(404, 'Box not found.');
    if (!isAdmin(user) && box.group_id != null && box.group_id !== user.group_id) fail(403, 'That box belongs to another research group.');
    o.box_id = boxId; o.bag_id = null;
    const cap = capacity(box.kind);
    if (!cap) o.pos = null;
    else {
      let pos = 'pos' in b ? (typeof b.pos === 'string' ? parsePos(box.kind, b.pos) : int(b.pos)) : (cur?.box_id === boxId ? cur.pos : null);
      const taken = new Set(all('SELECT pos FROM samples WHERE box_id=? AND id<>?', boxId, cur?.id ?? 0).map((r) => r.pos));
      if (pos == null && !('pos' in b && b.pos !== '' && b.pos != null)) {
        pos = [...Array(cap).keys()].find((i) => !taken.has(i));
        if (pos === undefined) fail(409, 'This box is full.');
      }
      if (pos == null || pos < 0 || pos >= cap) fail(400, 'That position does not exist in this box.');
      if (taken.has(pos)) fail(409, `Position ${posLabel(box.kind, pos)} is already occupied.`);
      o.pos = pos;
    }
  } else if (bagId != null) {
    const bag = get('SELECT * FROM bags WHERE id=?', bagId) ?? fail(404, 'Bag not found.');
    if (!isAdmin(user) && bag.group_id != null && bag.group_id !== user.group_id) fail(403, 'That bag belongs to another research group.');
    o.box_id = null; o.bag_id = bagId; o.pos = null;
  } else fail(400, 'Choose a box or a bag for the sample.');
  return o;
}
function sampleFields(b, cur) {
  const o = {};
  const has = (k) => k in b;
  if (has('sample_id') || !cur) o.sample_id = reqStr(b.sample_id, 'Sample ID', 100);
  if (has('name')) o.name = str(b.name);
  if (has('type') || !cur) o.type = SAMPLE_TYPES.includes(b.type) ? b.type : (str(b.type, 40) || 'Cryovial');
  if (has('date_stored') || !cur) o.date_stored = dateStr(b.date_stored) || today();
  if (has('expiry')) o.expiry = dateStr(b.expiry);
  if (has('volume')) o.volume = num(b.volume);
  if (has('unit')) o.unit = str(b.unit, 20);
  if (has('low_threshold')) o.low_threshold = num(b.low_threshold);
  if (has('freeze_thaw')) o.freeze_thaw = Math.max(0, int(b.freeze_thaw) || 0);
  if (has('notes')) o.notes = str(b.notes, 4000);
  if (has('custom') || !cur) o.custom = customValues(b.custom, cur?.custom ? JSON.parse(cur.custom) : {});
  return o;
}
function createSample(user, b) {
  const group_id = resolveGroup(user, b.group_id);
  let owner_id = user.id;
  if (isAdmin(user) && int(b.owner_id) != null && get('SELECT 1 x FROM users WHERE id=?', int(b.owner_id))) owner_id = int(b.owner_id);
  const o = { ...sampleFields(b, null), ...placeSample(user, b, null), group_id, owner_id, last_accessed: today(),
    accessed_by: user.id, created_at: now(), updated_at: now(), updated_by: user.id };
  return insert('samples', o);
}
api.post('/samples', auth, (req, res) => {
  const id = createSample(req.user, req.body);
  audit(req.user, 'create', 'sample', id, req.body.sample_id);
  res.json({ id });
});
api.put('/samples/:id', auth, (req, res) => {
  const id = idOf(req), b = req.body;
  const cur = get('SELECT * FROM samples WHERE id=?', id) ?? fail(404, 'Sample not found.');
  needEdit(req.user, cur.group_id);
  const o = sampleFields(b, cur);
  const moving = 'box_id' in b || 'bag_id' in b || 'pos' in b;
  if (moving) Object.assign(o, placeSample(req.user, b, cur), { last_accessed: today(), accessed_by: req.user.id });
  if ('group_id' in b) o.group_id = resolveGroup(req.user, b.group_id);
  if (isAdmin(req.user) && int(b.owner_id) != null && get('SELECT 1 x FROM users WHERE id=?', int(b.owner_id))) o.owner_id = int(b.owner_id);
  o.updated_at = now();
  o.updated_by = req.user.id;
  update('samples', id, o);
  audit(req.user, moving ? 'move' : 'update', 'sample', id, o.sample_id || cur.sample_id);
  res.json({ ok: true });
});
api.delete('/samples/:id', auth, (req, res) => {
  const id = idOf(req);
  const cur = get('SELECT * FROM samples WHERE id=?', id) ?? fail(404, 'Sample not found.');
  needEdit(req.user, cur.group_id);
  tx(() => { run("DELETE FROM photos WHERE entity='sample' AND entity_id=?", id); run('DELETE FROM samples WHERE id=?', id); });
  audit(req.user, 'delete', 'sample', id, cur.sample_id);
  res.json({ ok: true });
});
api.post('/samples/:id/checkout', auth, (req, res) => {
  const id = idOf(req);
  const cur = get('SELECT * FROM samples WHERE id=?', id) ?? fail(404, 'Sample not found.');
  needEdit(req.user, cur.group_id);
  if (cur.status === 'out') fail(409, 'This sample is already checked out.');
  update('samples', id, { status: 'out', out_by: req.user.id, out_at: now(), last_accessed: today(), accessed_by: req.user.id,
    updated_at: now(), updated_by: req.user.id });
  audit(req.user, 'checkout', 'sample', id, cur.sample_id);
  res.json({ ok: true });
});
api.post('/samples/:id/checkin', auth, (req, res) => {
  const id = idOf(req);
  const cur = get('SELECT * FROM samples WHERE id=?', id) ?? fail(404, 'Sample not found.');
  needEdit(req.user, cur.group_id);
  if (cur.status !== 'out') fail(409, 'This sample is not checked out.');
  const o = { status: 'stored', out_by: null, out_at: null, last_accessed: today(), accessed_by: req.user.id,
    updated_at: now(), updated_by: req.user.id };
  if (req.body.thawed !== false) o.freeze_thaw = cur.freeze_thaw + 1;
  if (num(req.body.volume) != null) o.volume = Math.max(0, num(req.body.volume));
  update('samples', id, o);
  audit(req.user, 'checkin', 'sample', id, `${cur.sample_id} (freeze-thaw ${o.freeze_thaw ?? cur.freeze_thaw})`);
  res.json({ ok: true });
});

// ---------- duplicate & transfer ----------
const DUP_RE = /^(.*) \((\d{1,6})\)$/;
// Hands out "Name (1)", "Name (2)", … continuing after the highest number already in use.
function dupNamer(table, col) {
  const max = new Map();
  for (const r of all(`SELECT ${col} v FROM ${table}`)) {
    const m = DUP_RE.exec(r.v || '');
    const base = m ? m[1] : r.v || '';
    max.set(base, Math.max(max.get(base) ?? 0, m ? Number(m[2]) : 0));
  }
  return (value, limit = 100) => {
    const m = DUP_RE.exec(value || '');
    const base = m ? m[1] : value || '';
    const n = (max.get(base) ?? 0) + 1;
    max.set(base, n);
    return `${base.slice(0, limit - 9)} (${n})`;
  };
}
function copyRow(table, row, over) {
  const { id, ...rest } = row;
  return insert(table, { ...rest, ...over });
}
const dupCtx = (user, withSamples) => ({ user, withSamples, sid: dupNamer('samples', 'sample_id'), n: { samples: 0, boxes: 0, racks: 0, bags: 0 } });
function copySample(ctx, s, over) {
  ctx.n.samples++;
  return copyRow('samples', s, { sample_id: ctx.sid(s.sample_id), status: 'stored', out_by: null, out_at: null,
    last_accessed: today(), accessed_by: ctx.user.id, created_at: now(), updated_at: now(), updated_by: ctx.user.id, ...over });
}
function copyBox(ctx, box, over) {
  const id = copyRow('boxes', box, { created_at: now(), ...over });
  ctx.n.boxes++;
  if (ctx.withSamples) for (const s of all('SELECT * FROM samples WHERE box_id=?', box.id)) copySample(ctx, s, { box_id: id });
  return id;
}
function copyBag(ctx, bag, over) {
  const id = copyRow('bags', bag, { created_at: now(), ...over });
  ctx.n.bags++;
  if (ctx.withSamples) for (const s of all('SELECT * FROM samples WHERE bag_id=?', bag.id)) copySample(ctx, s, { bag_id: id });
  return id;
}
function copyRack(ctx, rack, over) {
  const id = copyRow('racks', rack, over);
  ctx.n.racks++;
  for (const b of all('SELECT * FROM boxes WHERE rack_id=?', rack.id)) copyBox(ctx, b, { rack_id: id });
  return id;
}
const withSamples = (b) => b.with_samples !== false;

api.post('/samples/:id/duplicate', auth, (req, res) => {
  const id = idOf(req);
  const cur = get('SELECT * FROM samples WHERE id=?', id) ?? fail(404, 'Sample not found.');
  needEdit(req.user, cur.group_id);
  const count = Math.round(range(req.body.count ?? 1, 1, 100, 'Number of copies'));
  let free = null;
  if (cur.box_id != null) {
    const box = get('SELECT * FROM boxes WHERE id=?', cur.box_id);
    const cap = capacity(box.kind);
    if (cap) {
      const taken = new Set(all('SELECT pos FROM samples WHERE box_id=?', box.id).map((r) => r.pos));
      free = [];
      for (let i = 1; i <= cap && free.length < count; i++) {
        const p = ((cur.pos ?? -1) + i) % cap;
        if (!taken.has(p)) free.push(p);
      }
      if (free.length < count) fail(409, `This box has only ${free.length} free position(s) — not enough for ${count} cop${count === 1 ? 'y' : 'ies'}.`);
    }
  }
  const ctx = dupCtx(req.user, true), ids = [];
  tx(() => { for (let i = 0; i < count; i++) ids.push(copySample(ctx, cur, free ? { pos: free[i] } : {})); });
  audit(req.user, 'duplicate', 'sample', id, `${cur.sample_id} ×${count}`);
  res.json({ ok: true, ids, counts: ctx.n });
});

function freeBoxPlace(rack, fromDrawer = 1) {
  const taken = new Set(all('SELECT drawer, pos FROM boxes WHERE rack_id=?', rack.id).map((b) => `${b.drawer}:${b.pos}`));
  for (let k = 0; k < rack.drawers; k++) {
    const drawer = ((fromDrawer - 1 + k) % rack.drawers) + 1;
    for (let pos = 1; pos <= rack.depth; pos++) if (!taken.has(`${drawer}:${pos}`)) return { drawer, pos };
  }
  return null;
}
api.post('/boxes/:id/duplicate', auth, (req, res) => {
  const id = idOf(req), b = req.body;
  const cur = get('SELECT * FROM boxes WHERE id=?', id) ?? fail(404, 'Box not found.');
  needEdit(req.user, cur.group_id);
  let place;
  if (int(b.table_eq_id) != null) {
    place = { table_eq_id: checkTable(int(b.table_eq_id)).id, rack_id: null, drawer: null, pos: null };
  } else if (int(b.rack_id) != null || int(b.drawer) != null || int(b.pos) != null) {
    place = { rack_id: int(b.rack_id) ?? cur.rack_id, drawer: int(b.drawer) ?? cur.drawer, pos: int(b.pos) ?? cur.pos, table_eq_id: null };
    if (place.rack_id == null || place.drawer == null || place.pos == null) fail(400, 'Choose a rack, drawer and place for the copy.');
    checkBoxPlace(place.rack_id, place.drawer, place.pos);
  } else if (cur.rack_id == null) {
    place = { table_eq_id: cur.table_eq_id, rack_id: null, drawer: null, pos: null };
  } else {
    const rack = get('SELECT * FROM racks WHERE id=?', cur.rack_id);
    const f = freeBoxPlace(rack, cur.drawer) ?? fail(409, 'This rack has no free box place left. Choose another rack for the copy.');
    place = { rack_id: rack.id, ...f };
  }
  const ctx = dupCtx(req.user, withSamples(b));
  let newId;
  tx(() => { newId = copyBox(ctx, cur, { ...place, name: dupNamer('boxes', 'name')(cur.name) }); });
  audit(req.user, 'duplicate', 'box', id, `${cur.name} → box #${newId} (${ctx.n.samples} samples)`);
  res.json({ ok: true, id: newId, counts: ctx.n, target: place });
});

function drawerJob(req) {
  const b = req.body;
  const rack = get('SELECT * FROM racks WHERE id=?', idOf(req)) ?? fail(404, 'Rack not found.');
  const n = idOf(req, 'n');
  if (n < 1 || n > rack.drawers) fail(404, 'Drawer not found.');
  const boxes = all('SELECT * FROM boxes WHERE rack_id=? AND drawer=?', rack.id, n);
  if (!boxes.length) fail(409, 'This drawer is empty.');
  for (const box of boxes) needEdit(req.user, box.group_id);
  const to = int(b.to_rack_id) != null ? get('SELECT * FROM racks WHERE id=?', int(b.to_rack_id)) ?? fail(404, 'Target rack not found.') : rack;
  const used = new Set(all('SELECT DISTINCT drawer FROM boxes WHERE rack_id=?', to.id).map((r) => r.drawer));
  let d = int(b.to_drawer);
  if (d == null) {
    for (let i = 1; i <= to.drawers && d == null; i++) if (!used.has(i)) d = i;
    if (d == null) fail(409, `Rack "${to.name}" has no empty drawer. Choose another rack.`);
  }
  if (d < 1 || d > to.drawers) fail(400, 'That drawer does not exist in the target rack.');
  if (to.id === rack.id && d === n) fail(400, 'That is the same drawer.');
  if (used.has(d)) fail(409, 'The target drawer must be empty.');
  if (boxes.some((x) => x.pos > to.depth)) fail(409, 'The target drawer is not deep enough for these boxes.');
  return { rack, n, boxes, to, d };
}
api.post('/racks/:id/drawers/:n/duplicate', auth, (req, res) => {
  const { rack, n, boxes, to, d } = drawerJob(req);
  const ctx = dupCtx(req.user, withSamples(req.body));
  tx(() => { for (const box of boxes) copyBox(ctx, box, { rack_id: to.id, drawer: d }); });
  audit(req.user, 'duplicate', 'drawer', rack.id, `${rack.name} D${n} → ${to.name} D${d} (${ctx.n.boxes} boxes, ${ctx.n.samples} samples)`);
  res.json({ ok: true, counts: ctx.n, target: { rack_id: to.id, drawer: d } });
});
api.post('/racks/:id/drawers/:n/move', auth, (req, res) => {
  const { rack, n, boxes, to, d } = drawerJob(req);
  tx(() => {
    run('UPDATE boxes SET rack_id=?, drawer=? WHERE rack_id=? AND drawer=?', to.id, d, rack.id, n);
    for (const box of boxes) run('UPDATE samples SET last_accessed=?, accessed_by=? WHERE box_id=?', today(), req.user.id, box.id);
  });
  audit(req.user, 'move', 'drawer', rack.id, `${rack.name} D${n} → ${to.name} D${d} (${boxes.length} boxes)`);
  res.json({ ok: true, counts: { boxes: boxes.length }, target: { rack_id: to.id, drawer: d } });
});

api.post('/racks/:id/duplicate', admin, (req, res) => {
  const id = idOf(req), b = req.body;
  const cur = get('SELECT * FROM racks WHERE id=?', id) ?? fail(404, 'Rack not found.');
  const eq = get('SELECT * FROM equipment WHERE id=?', int(b.equipment_id) ?? cur.equipment_id) ?? fail(404, 'Freezer not found.');
  let tier = int(b.tier), slot = int(b.slot);
  if (tier == null || slot == null) {
    const taken = new Set(all('SELECT tier, slot FROM racks WHERE equipment_id=?', eq.id).map((r) => `${r.tier}:${r.slot}`));
    const bagTiers = new Set(all('SELECT DISTINCT tier FROM bags WHERE equipment_id=?', eq.id).map((r) => r.tier));
    const first = eq.id === cur.equipment_id ? cur.tier : 1;
    let found = null;
    for (let k = 0; k < eq.tiers && !found; k++) {
      const t = ((first - 1 + k) % eq.tiers) + 1;
      const onTier = [...taken].filter((k2) => k2.startsWith(`${t}:`)).length;
      if ((bagTiers.has(t) && onTier + 1 >= eq.slots) || (tier != null && t !== tier)) continue;
      for (let s = 1; s <= eq.slots && !found; s++) if (!taken.has(`${t}:${s}`)) found = { t, s };
    }
    if (!found) fail(409, `"${eq.name}" has no free rack position. Choose another freezer for the copy.`);
    tier = found.t; slot = found.s;
  }
  checkSlot(eq, tier, slot);
  const ctx = dupCtx(req.user, withSamples(b));
  let newId;
  tx(() => { newId = copyRack(ctx, cur, { equipment_id: eq.id, tier, slot, name: dupNamer('racks', 'name')(cur.name) }); });
  audit(req.user, 'duplicate', 'rack', id, `${cur.name} → ${eq.name} shelf ${tier}/${slot} (${ctx.n.boxes} boxes, ${ctx.n.samples} samples)`);
  res.json({ ok: true, id: newId, counts: ctx.n, target: { equipment_id: eq.id, tier, slot } });
});

function shelfJob(req) {
  const b = req.body;
  const eq = get('SELECT * FROM equipment WHERE id=?', idOf(req)) ?? fail(404, 'Freezer not found.');
  const tier = idOf(req, 'tier');
  if (tier < 1 || tier > eq.tiers) fail(404, 'Shelf not found.');
  const racks = all('SELECT * FROM racks WHERE equipment_id=? AND tier=?', eq.id, tier);
  const bags = all('SELECT * FROM bags WHERE equipment_id=? AND tier=?', eq.id, tier);
  if (!racks.length && !bags.length) fail(409, 'This shelf is empty.');
  const to = int(b.to_equipment_id) != null ? get('SELECT * FROM equipment WHERE id=?', int(b.to_equipment_id)) ?? fail(404, 'Target freezer not found.') : eq;
  const used = new Set([...all('SELECT DISTINCT tier FROM racks WHERE equipment_id=?', to.id), ...all('SELECT DISTINCT tier FROM bags WHERE equipment_id=?', to.id)].map((r) => r.tier));
  let t = int(b.to_tier);
  if (t == null) {
    for (let i = 1; i <= to.tiers && t == null; i++) if (!used.has(i)) t = i;
    if (t == null) fail(409, `"${to.name}" has no empty shelf. Choose another freezer.`);
  }
  if (t < 1 || t > to.tiers) fail(400, 'That shelf does not exist in the target freezer.');
  if (to.id === eq.id && t === tier) fail(400, 'That is the same shelf.');
  if (used.has(t)) fail(409, 'The target shelf must be empty.');
  if (racks.some((r) => r.slot > to.slots)) fail(409, 'The target freezer has fewer rack positions per shelf than this shelf uses.');
  return { eq, tier, racks, bags, to, t };
}
api.post('/equipment/:id/shelves/:tier/duplicate', admin, (req, res) => {
  const { eq, tier, racks, bags, to, t } = shelfJob(req);
  const ctx = dupCtx(req.user, withSamples(req.body));
  tx(() => {
    for (const r of racks) copyRack(ctx, r, { equipment_id: to.id, tier: t });
    for (const g of bags) copyBag(ctx, g, { equipment_id: to.id, tier: t });
  });
  audit(req.user, 'duplicate', 'shelf', eq.id, `${eq.name} shelf ${tier} → ${to.name} shelf ${t} (${ctx.n.racks} racks, ${ctx.n.boxes} boxes, ${ctx.n.bags} bags, ${ctx.n.samples} samples)`);
  res.json({ ok: true, counts: ctx.n, target: { equipment_id: to.id, tier: t } });
});
api.post('/equipment/:id/shelves/:tier/move', admin, (req, res) => {
  const { eq, tier, racks, bags, to, t } = shelfJob(req);
  tx(() => {
    run(`UPDATE samples SET last_accessed=?, accessed_by=? WHERE bag_id IN (SELECT id FROM bags WHERE equipment_id=? AND tier=?)
      OR box_id IN (SELECT b.id FROM boxes b JOIN racks r ON r.id=b.rack_id WHERE r.equipment_id=? AND r.tier=?)`, today(), req.user.id, eq.id, tier, eq.id, tier);
    run('UPDATE racks SET equipment_id=?, tier=? WHERE equipment_id=? AND tier=?', to.id, t, eq.id, tier);
    run('UPDATE bags SET equipment_id=?, tier=? WHERE equipment_id=? AND tier=?', to.id, t, eq.id, tier);
  });
  audit(req.user, 'move', 'shelf', eq.id, `${eq.name} shelf ${tier} → ${to.name} shelf ${t}`);
  res.json({ ok: true, counts: { racks: racks.length, bags: bags.length }, target: { equipment_id: to.id, tier: t } });
});

api.get('/alerts', auth, (req, res) => {
  const soon = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  res.json({
    expired: all(`${SAMPLE_SELECT} WHERE s.expiry IS NOT NULL AND s.expiry <= ? ORDER BY s.expiry LIMIT 500`, today()).map(decorate),
    expiring: all(`${SAMPLE_SELECT} WHERE s.expiry > ? AND s.expiry <= ? ORDER BY s.expiry LIMIT 500`, today(), soon).map(decorate),
    low: all(`${SAMPLE_SELECT} WHERE s.volume IS NOT NULL AND s.low_threshold IS NOT NULL AND s.volume <= s.low_threshold ORDER BY s.volume LIMIT 500`).map(decorate),
    out: all(`${SAMPLE_SELECT} WHERE s.status='out' ORDER BY s.out_at LIMIT 500`).map(decorate),
  });
});

// ---------- photos & QR ----------
const PHOTO_ENTITIES = { equipment: 'equipment', rack: 'racks', box: 'boxes', bag: 'bags', sample: 'samples' };
function photoTarget(user, entity, entityId, write) {
  const table = PHOTO_ENTITIES[entity] ?? fail(400, 'Unknown photo target.');
  const row = get(`SELECT * FROM ${table} WHERE id=?`, entityId) ?? fail(404, 'Item not found.');
  if (write) {
    if (entity === 'equipment' || entity === 'rack') { if (!isAdmin(user)) fail(403, 'Admin account required.'); }
    else needEdit(user, row.group_id);
  }
}
api.get('/photos', auth, (req, res) => {
  res.json(all('SELECT id, created_at FROM photos WHERE entity=? AND entity_id=? ORDER BY id DESC', str(req.query.entity), int(req.query.entity_id)));
});
api.get('/photos/:id', auth, (req, res) => {
  const p = get('SELECT mime, data FROM photos WHERE id=?', idOf(req)) ?? fail(404, 'Photo not found.');
  res.setHeader('Content-Type', p.mime);
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.end(Buffer.from(p.data));
});
api.post('/photos', auth, (req, res) => {
  const entity = str(req.body.entity), entityId = int(req.body.entity_id);
  photoTarget(req.user, entity, entityId, true);
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body.dataUrl || '')) ?? fail(400, 'Unsupported image.');
  const data = Buffer.from(m[2], 'base64');
  if (data.length > 8 * 1024 * 1024) fail(413, 'Photo is too large.');
  const id = insert('photos', { entity, entity_id: entityId, mime: m[1], data, user_id: req.user.id, created_at: now() });
  audit(req.user, 'photo', entity, entityId, 'Added a photo');
  res.json({ id });
});
api.delete('/photos/:id', auth, (req, res) => {
  const p = get('SELECT entity, entity_id FROM photos WHERE id=?', idOf(req)) ?? fail(404, 'Photo not found.');
  photoTarget(req.user, p.entity, p.entity_id, true);
  run('DELETE FROM photos WHERE id=?', idOf(req));
  res.json({ ok: true });
});
api.get('/qr', auth, async (req, res) => {
  const text = reqStr(req.query.text, 'text', 300);
  const svg = await QRCode.toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.end(svg);
});

// ---------- CSV / Excel ----------
const COLS = [
  ['Sample ID', (s) => s.sample_id], ['Name', (s) => s.name], ['Type', (s) => s.type],
  ['Freezer', (s) => s.eq_name], ['Tier', (s) => s.tier], ['Rack', (s) => s.rack_name ?? (s.on_table ? 'Table' : null)], ['Drawer', (s) => s.drawer],
  ['Box', (s) => s.box_name], ['Position', (s) => s.pos_label], ['Vial number', (s) => (s.box_id && s.pos != null ? s.pos + 1 : null)],
  ['Bag', (s) => s.bag_name], ['Group', (s) => s.group_code], ['User ID', (s) => s.owner],
  ['Date stored', (s) => s.date_stored], ['Last accessed', (s) => s.last_accessed], ['Last accessed by', (s) => s.accessed_by_name],
  ['Last modified', (s) => s.updated_at?.slice(0, 16).replace('T', ' ')], ['Last modified by', (s) => s.updated_by_name], ['Expiry', (s) => s.expiry],
  ['Volume', (s) => s.volume], ['Unit', (s) => s.unit], ['Low threshold', (s) => s.low_threshold],
  ['Freeze-thaw', (s) => s.freeze_thaw], ['Status', (s) => s.status], ['Notes', (s) => s.notes],
];
function exportTable(query) {
  const fields = all('SELECT * FROM custom_fields ORDER BY id');
  const header = [...COLS.map((c) => c[0]), ...fields.map((f) => f.label)];
  if (query.template === '1') return { header, rows: [] };
  const { sql, p } = sampleQuery(query);
  const rows = all(`${sql} ORDER BY e.name, r.tier, r.slot, b.drawer, b.pos, s.pos`, ...p).map(decorate)
    .map((s) => [...COLS.map((c) => c[1](s) ?? ''), ...fields.map((f) => s.custom[f.key] ?? '')]);
  return { header, rows };
}
// Stops spreadsheet apps treating exported text as a formula.
const safeCell = (v) => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
api.get('/export.csv', auth, (req, res) => {
  const { header, rows } = exportTable(req.query);
  const esc = (v) => { const s = String(safeCell(v) ?? ''); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="minusat-samples-${today()}.csv"`);
  res.end('\ufeff' + [header, ...rows].map((r) => r.map(esc).join(',')).join('\r\n'));
});
api.get('/export.xlsx', auth, async (req, res) => {
  const { header, rows } = exportTable(req.query);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Samples');
  ws.addRow(header).font = { bold: true };
  rows.forEach((r) => ws.addRow(r.map(safeCell)));
  ws.columns.forEach((c) => { c.width = 16; });
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="minusat-samples-${today()}.xlsx"`);
  res.end(Buffer.from(await wb.xlsx.writeBuffer()));
});

function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  text = text.replace(/^\ufeff/, '');
  const delim = (text.split(/\r?\n/, 1)[0].match(/;/g) || []).length > (text.split(/\r?\n/, 1)[0].match(/,/g) || []).length ? ';' : ',';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const cellValue = (v) => {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') return v.text ?? v.result ?? (v.richText ? v.richText.map((t) => t.text).join('') : '');
  return v;
};
api.post('/import', auth, async (req, res) => {
  const buf = Buffer.from(String(req.body.dataBase64 || ''), 'base64');
  let table;
  if (/\.xlsx$/i.test(String(req.body.filename || ''))) {
    const wb = new ExcelJS.Workbook();
    try { await wb.xlsx.load(buf); } catch { fail(400, 'Could not read that Excel file.'); }
    const ws = wb.worksheets[0] ?? fail(400, 'The workbook is empty.');
    table = [];
    ws.eachRow({ includeEmpty: false }, (r) => { table.push(r.values.slice(1).map(cellValue)); });
  } else table = parseCsv(buf.toString('utf8'));
  if (table.length < 2) fail(400, 'No data rows found.');

  const norm = (s) => String(s ?? '').trim().toLowerCase();
  const head = table[0].map(norm);
  const col = (name) => head.indexOf(norm(name));
  if (col('Sample ID') < 0) fail(400, 'The file needs a "Sample ID" column. Download the template to see the expected columns.');
  const fields = all('SELECT * FROM custom_fields');
  const groups = all('SELECT * FROM groups');
  const errors = []; let created = 0;
  const cell = (r, name) => { const i = col(name); return i < 0 ? '' : String(r[i] ?? '').trim().replace(/^'(?=[=+\-@])/, ''); };

  tx(() => {
    table.slice(1).forEach((r, idx) => {
      if (!r.some((c) => String(c ?? '').trim())) return;
      try {
        const b = { sample_id: cell(r, 'Sample ID'), name: cell(r, 'Name'), type: cell(r, 'Type') || 'Cryovial',
          date_stored: cell(r, 'Date stored'), expiry: cell(r, 'Expiry'), volume: cell(r, 'Volume'), unit: cell(r, 'Unit'),
          low_threshold: cell(r, 'Low threshold'), freeze_thaw: cell(r, 'Freeze-thaw'), notes: cell(r, 'Notes'), custom: {} };
        for (const f of fields) { const v = cell(r, f.label); if (v) b.custom[f.key] = v; }
        const gcode = cell(r, 'Group');
        if (gcode) b.group_id = groups.find((g) => norm(g.code) === norm(gcode))?.id ?? fail(400, `unknown group "${gcode}"`);
        const bagName = cell(r, 'Bag'), boxName = cell(r, 'Box');
        if (boxName) {
          const where = ['lower(b.name)=?'], p = [norm(boxName)];
          if (cell(r, 'Freezer')) { where.push('lower(e.name)=?'); p.push(norm(cell(r, 'Freezer'))); }
          if (norm(cell(r, 'Rack')) === 'table') where.push('b.table_eq_id IS NOT NULL');
          else if (cell(r, 'Rack')) { where.push('lower(r.name)=?'); p.push(norm(cell(r, 'Rack'))); }
          if (cell(r, 'Drawer')) { where.push('b.drawer=?'); p.push(int(cell(r, 'Drawer'))); }
          const found = all(`SELECT b.id FROM boxes b LEFT JOIN racks r ON r.id=b.rack_id LEFT JOIN equipment e ON e.id=COALESCE(r.equipment_id, b.table_eq_id) WHERE ${where.join(' AND ')}`, ...p);
          if (!found.length) fail(400, `box "${boxName}" not found (create it first)`);
          if (found.length > 1) fail(400, `box "${boxName}" is ambiguous; add Freezer, Rack and Drawer columns`);
          b.box_id = found[0].id;
          const pos = cell(r, 'Position') || cell(r, 'Vial number');
          if (pos) b.pos = pos;
        } else if (bagName) {
          const found = all('SELECT id FROM bags WHERE lower(name)=?', norm(bagName));
          if (found.length !== 1) fail(400, found.length ? `bag "${bagName}" is ambiguous` : `bag "${bagName}" not found (create it first)`);
          b.bag_id = found[0].id;
        } else fail(400, 'needs a Box or a Bag');
        createSample(req.user, b);
        created++;
      } catch (e) {
        if (!(e instanceof HttpError)) throw e;
        errors.push(`Row ${idx + 2}: ${e.message}`);
      }
    });
  });
  audit(req.user, 'import', 'sample', null, `Imported ${created} sample(s), ${errors.length} row(s) skipped`);
  res.json({ created, errors: errors.slice(0, 200), skipped: errors.length });
});

// ---------- admin ----------
api.get('/users', admin, (req, res) => {
  res.json(all('SELECT id, username, name, role, status, group_id, created_at FROM users ORDER BY status=\'pending\' DESC, username'));
});
api.put('/users/:id', admin, (req, res) => {
  const id = idOf(req), b = req.body;
  const cur = get('SELECT * FROM users WHERE id=?', id) ?? fail(404, 'User not found.');
  const o = {};
  if ('name' in b) o.name = reqStr(b.name, 'Name');
  if ('role' in b) o.role = b.role === 'admin' ? 'admin' : 'user';
  if ('status' in b) o.status = ['active', 'disabled', 'pending'].includes(b.status) ? b.status : fail(400, 'Bad status.');
  if ('group_id' in b) o.group_id = int(b.group_id) != null && get('SELECT 1 x FROM groups WHERE id=?', int(b.group_id)) ? int(b.group_id) : null;
  if (b.password) o.pass_hash = hashPassword(validPassword(b.password));
  const losesAdmin = cur.role === 'admin' && cur.status === 'active' && ((o.role ?? 'admin') !== 'admin' || (o.status ?? 'active') !== 'active');
  if (losesAdmin && get("SELECT COUNT(*) n FROM users WHERE role='admin' AND status='active'").n <= 1) fail(409, 'There must be at least one active admin.');
  update('users', id, o);
  if (o.pass_hash || (o.status && o.status !== 'active')) run('DELETE FROM sessions WHERE user_id=? AND token<>?', id, req.token);
  audit(req.user, 'update', 'user', id, `${cur.username}${o.status ? ` → ${o.status}` : ''}${o.role ? ` (${o.role})` : ''}`);
  res.json({ ok: true });
});
api.delete('/users/:id', admin, (req, res) => {
  const id = idOf(req);
  const cur = get('SELECT * FROM users WHERE id=?', id) ?? fail(404, 'User not found.');
  if (id === req.user.id) fail(409, 'You cannot delete your own account.');
  if (cur.role === 'admin' && cur.status === 'active' && get("SELECT COUNT(*) n FROM users WHERE role='admin' AND status='active'").n <= 1) fail(409, 'There must be at least one active admin.');
  run('DELETE FROM users WHERE id=?', id);
  audit(req.user, 'delete', 'user', id, cur.username);
  res.json({ ok: true });
});

const PATTERNS = ['solid', 'stripes', 'diagonal', 'dots', 'checks', 'split', 'cross', 'ring'];
const pattern = (v) => (PATTERNS.includes(v) ? v : 'solid');
api.post('/groups', admin, (req, res) => {
  const code = reqStr(req.body.code, 'Group ID', 20);
  if (get('SELECT 1 x FROM groups WHERE lower(code)=lower(?)', code)) fail(409, 'That group ID already exists.');
  const id = insert('groups', { code, name: str(req.body.name), color: color(req.body.color), pattern: pattern(req.body.pattern),
    emoji: str(req.body.emoji, 16) });
  audit(req.user, 'create', 'group', id, code);
  res.json({ id });
});
api.put('/groups/:id', admin, (req, res) => {
  const id = idOf(req);
  get('SELECT 1 x FROM groups WHERE id=?', id) ?? fail(404, 'Group not found.');
  const o = {};
  if ('code' in req.body) {
    o.code = reqStr(req.body.code, 'Group ID', 20);
    if (get('SELECT 1 x FROM groups WHERE lower(code)=lower(?) AND id<>?', o.code, id)) fail(409, 'That group ID already exists.');
  }
  if ('name' in req.body) o.name = str(req.body.name);
  if ('color' in req.body) o.color = color(req.body.color);
  if ('pattern' in req.body) o.pattern = pattern(req.body.pattern);
  if ('emoji' in req.body) o.emoji = str(req.body.emoji, 16);
  update('groups', id, o);
  audit(req.user, 'update', 'group', id, o.code);
  res.json({ ok: true });
});
api.delete('/groups/:id', admin, (req, res) => {
  const id = idOf(req);
  const cur = get('SELECT * FROM groups WHERE id=?', id) ?? fail(404, 'Group not found.');
  run('DELETE FROM groups WHERE id=?', id);
  audit(req.user, 'delete', 'group', id, cur.code);
  res.json({ ok: true });
});

// ---------- notice boards ----------
const NOTICES = 'SELECT id, board_id, text, user_id, username, created_at FROM notices ORDER BY id DESC';
api.get('/notices', auth, (req, res) => res.json(all(NOTICES)));
api.post('/notices', auth, (req, res) => {
  const board_id = String(req.body.board_id ?? '');
  if (!(getSetting('floorplan', {}).boards || []).some((b) => b.id === board_id)) fail(404, 'That notice board no longer exists.');
  const text = reqStr(req.body.text, 'Note', 500);
  if (get('SELECT COUNT(*) n FROM notices WHERE board_id=?', board_id).n >= 200) fail(409, 'This board is full. Remove old notes first.');
  // Date and author always come from the server, never from the request.
  const id = insert('notices', { board_id, text, user_id: req.user.id, username: req.user.username, created_at: now() });
  audit(req.user, 'create', 'notice', id, text.slice(0, 80));
  res.json({ id });
});
api.delete('/notices/:id', auth, (req, res) => {
  const id = idOf(req);
  const cur = get('SELECT * FROM notices WHERE id=?', id) ?? fail(404, 'Note not found.');
  if (!isAdmin(req.user) && cur.user_id !== req.user.id) fail(403, 'Only the author or an admin can remove a note.');
  run('DELETE FROM notices WHERE id=?', id);
  audit(req.user, 'delete', 'notice', id, cur.text.slice(0, 80));
  res.json({ ok: true });
});

function fieldBody(b) {
  const type = ['text', 'number', 'date', 'select'].includes(b.type) ? b.type : 'text';
  return { label: reqStr(b.label, 'Label', 60), type, options: type === 'select' ? str(b.options, 1000) : null };
}
api.post('/fields', admin, (req, res) => {
  const o = fieldBody(req.body);
  let key = o.label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'field';
  while (get('SELECT 1 x FROM custom_fields WHERE key=?', key)) key += '_';
  const id = insert('custom_fields', { key, ...o });
  audit(req.user, 'create', 'field', id, o.label);
  res.json({ id });
});
api.put('/fields/:id', admin, (req, res) => {
  update('custom_fields', idOf(req), fieldBody(req.body));
  res.json({ ok: true });
});
api.delete('/fields/:id', admin, (req, res) => {
  run('DELETE FROM custom_fields WHERE id=?', idOf(req));
  audit(req.user, 'delete', 'field', idOf(req), null);
  res.json({ ok: true });
});

api.get('/audit', admin, (req, res) => {
  const text = str(req.query.q);
  const limit = Math.min(int(req.query.limit) || 300, 2000);
  res.json(text
    ? all('SELECT * FROM audit WHERE username LIKE ? OR action LIKE ? OR entity LIKE ? OR summary LIKE ? ORDER BY id DESC LIMIT ?',
      ...Array(4).fill(`%${text}%`), limit)
    : all('SELECT * FROM audit ORDER BY id DESC LIMIT ?', limit));
});

const passphrase = (v) => (typeof v === 'string' && v.length >= 8 ? v : fail(400, 'Passphrase must be at least 8 characters.'));
api.post('/backup/export', admin, (req, res) => {
  const file = exportBackup(passphrase(req.body.passphrase));
  audit(req.user, 'backup-export', 'backup', null, `${file.length} bytes`);
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="minusat-backup-${today()}.matbak"`);
  res.end(file);
});
api.post('/backup/import', admin, (req, res) => {
  let info;
  try { info = importBackup(Buffer.from(String(req.body.dataBase64 || ''), 'base64'), passphrase(req.body.passphrase)); }
  catch (e) { if (e instanceof HttpError) throw e; fail(400, e.message); }
  audit(null, 'backup-import', 'backup', null, `Restored backup from ${info.created} (by ${req.user.username})`);
  res.json({ ok: true, created: info.created });
});
api.post('/template', admin, (req, res) => {
  const kind = req.body.kind === 'example' ? 'example' : 'empty';
  if (get('SELECT 1 x FROM samples LIMIT 1') && req.body.confirm !== true) fail(409, 'This replaces all freezers and samples.');
  seedTemplate(kind, req.user);
  audit(req.user, 'template', 'floorplan', null, kind === 'example' ? 'Loaded example freezer room' : 'Started with an empty room');
  res.json({ ok: true });
});

api.use((req, res) => res.status(404).json({ error: 'Not found.' }));

// ---------- static ----------
const staticOpts = { etag: true, maxAge: 0 };
app.use('/vendor/three/build', express.static(path.join(ROOT, 'node_modules/three/build'), { maxAge: '7d' }));
app.use('/vendor/three/examples/jsm', express.static(path.join(ROOT, 'node_modules/three/examples/jsm'), { maxAge: '7d' }));
app.use('/vendor/jsqr', express.static(path.join(ROOT, 'node_modules/jsqr/dist'), { maxAge: '7d' }));
app.use(express.static(path.join(ROOT, 'public'), staticOpts));

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  let status = err.status || 500;
  let message = err.message;
  if (err.type === 'entity.too.large') message = 'That file is too large.';
  else if (/UNIQUE constraint/.test(message || '')) { status = 409; message = 'That name or position is already in use.'; }
  else if (status >= 500) { console.error(err); message = 'Server error.'; }
  res.status(status).json({ error: message });
});

// ---------- start ----------
async function tlsOptions() {
  const keyFile = path.join(DATA_DIR, 'tls-key.pem'), certFile = path.join(DATA_DIR, 'tls-cert.pem');
  if (!fs.existsSync(keyFile) || !fs.existsSync(certFile)) {
    const { generate } = await import('selfsigned');
    const pems = await generate([{ name: 'commonName', value: 'MinusAT' }], { keySize: 2048, algorithm: 'sha256' });
    fs.writeFileSync(keyFile, pems.private, { mode: 0o600 });
    fs.writeFileSync(certFile, pems.cert);
  }
  return { key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile) };
}
const lanAddresses = () => Object.values(os.networkInterfaces()).flat()
  .filter((n) => n && n.family === 'IPv4' && !n.internal).map((n) => n.address);

http.createServer(app).listen(HTTP_PORT, () => {
  console.log(`\n  MinusAT ${APP_VERSION} is running.\n`);
  console.log(`  This computer : http://localhost:${HTTP_PORT}`);
  for (const a of lanAddresses()) console.log(`  Lab network   : http://${a}:${HTTP_PORT}`);
});
if (process.env.MINUSAT_NO_HTTPS !== '1') {
  tlsOptions().then((opts) => {
    https.createServer(opts, app).on('error', (e) => console.error(`  HTTPS could not be started on port ${HTTPS_PORT}: ${e.message}`)).listen(HTTPS_PORT, () => {
      if (process.env.MINUSAT_URL) console.log(`  Lab link      : ${process.env.MINUSAT_URL}  (accept the certificate warning once)`);
      for (const a of lanAddresses()) console.log(`  Phone camera  : https://${a}:${HTTPS_PORT}  (accept the certificate warning once)`);
      console.log('\n  Keep this window open. Press Ctrl+C to stop.\n');
    });
  }).catch((e) => console.error('  HTTPS could not be started:', e.message));
}
