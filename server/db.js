import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = process.env.MINUSAT_DATA || path.join(ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'minusat.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS groups (
  id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT, color TEXT, pattern TEXT NOT NULL DEFAULT 'solid', emoji TEXT);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT, pass_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user', status TEXT NOT NULL DEFAULT 'pending',
  group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL,
  tutorial_done INTEGER NOT NULL DEFAULT 0, created_at TEXT);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS equipment (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'ult', name TEXT NOT NULL, model TEXT,
  x REAL NOT NULL DEFAULT 100, z REAL NOT NULL DEFAULT 100, rot REAL NOT NULL DEFAULT 0,
  w REAL NOT NULL, d REAL NOT NULL, h REAL NOT NULL, temp REAL NOT NULL DEFAULT -80,
  tiers INTEGER NOT NULL DEFAULT 5, slots INTEGER NOT NULL DEFAULT 5, notes TEXT,
  hinge TEXT NOT NULL DEFAULT 'left', side_table TEXT);
CREATE TABLE IF NOT EXISTS racks (
  id INTEGER PRIMARY KEY, equipment_id INTEGER NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
  tier INTEGER NOT NULL, slot INTEGER NOT NULL, name TEXT NOT NULL, color TEXT,
  drawers INTEGER NOT NULL DEFAULT 4, depth INTEGER NOT NULL DEFAULT 4,
  group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL, notes TEXT,
  UNIQUE (equipment_id, tier, slot));
CREATE TABLE IF NOT EXISTS boxes (
  id INTEGER PRIMARY KEY, rack_id INTEGER REFERENCES racks(id) ON DELETE CASCADE,
  drawer INTEGER, pos INTEGER, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT '81', color TEXT,
  group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL,
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL, notes TEXT, created_at TEXT,
  table_eq_id INTEGER REFERENCES equipment(id) ON DELETE SET NULL,
  UNIQUE (rack_id, drawer, pos));
CREATE TABLE IF NOT EXISTS bags (
  id INTEGER PRIMARY KEY, equipment_id INTEGER REFERENCES equipment(id) ON DELETE SET NULL, tier INTEGER,
  name TEXT NOT NULL, color TEXT, group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL,
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL, notes TEXT, created_at TEXT,
  table_eq_id INTEGER REFERENCES equipment(id) ON DELETE SET NULL);
CREATE TABLE IF NOT EXISTS samples (
  id INTEGER PRIMARY KEY, sample_id TEXT NOT NULL, name TEXT, type TEXT,
  box_id INTEGER REFERENCES boxes(id) ON DELETE CASCADE, pos INTEGER,
  bag_id INTEGER REFERENCES bags(id) ON DELETE CASCADE,
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL,
  date_stored TEXT, last_accessed TEXT, expiry TEXT, volume REAL, unit TEXT, low_threshold REAL,
  freeze_thaw INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'stored',
  out_by INTEGER REFERENCES users(id) ON DELETE SET NULL, out_at TEXT,
  notes TEXT, custom TEXT, created_at TEXT, updated_at TEXT,
  accessed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL);
CREATE INDEX IF NOT EXISTS samples_box ON samples(box_id);
CREATE INDEX IF NOT EXISTS samples_bag ON samples(bag_id);
CREATE INDEX IF NOT EXISTS samples_sid ON samples(sample_id);
CREATE TABLE IF NOT EXISTS custom_fields (
  id INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, label TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'text', options TEXT);
CREATE TABLE IF NOT EXISTS photos (
  id INTEGER PRIMARY KEY, entity TEXT NOT NULL, entity_id INTEGER NOT NULL, mime TEXT NOT NULL, data BLOB NOT NULL,
  user_id INTEGER, created_at TEXT);
CREATE INDEX IF NOT EXISTS photos_entity ON photos(entity, entity_id);
CREATE TABLE IF NOT EXISTS notices (
  id INTEGER PRIMARY KEY, board_id TEXT NOT NULL, text TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, username TEXT, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS notices_board ON notices(board_id);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY, ts TEXT NOT NULL, user_id INTEGER, username TEXT, action TEXT NOT NULL,
  entity TEXT, entity_id INTEGER, summary TEXT);
`);

// ---------- upgrades of databases created by earlier versions ----------
const columns = (table) => db.prepare(`PRAGMA table_info(${table})`).all();
const hasColumn = (table, name) => columns(table).some((c) => c.name === name);
if (!hasColumn('equipment', 'hinge')) db.exec("ALTER TABLE equipment ADD COLUMN hinge TEXT NOT NULL DEFAULT 'left'");
if (!hasColumn('equipment', 'side_table')) db.exec('ALTER TABLE equipment ADD COLUMN side_table TEXT');
if (!hasColumn('bags', 'table_eq_id')) db.exec('ALTER TABLE bags ADD COLUMN table_eq_id INTEGER REFERENCES equipment(id) ON DELETE SET NULL');
if (columns('boxes').find((c) => c.name === 'rack_id')?.notnull) {
  // v0.3: a box may sit on a side table instead of in a rack, so its rack place becomes optional.
  // SQLite cannot drop NOT NULL in place: the table is rebuilt, after a safety copy of the whole database.
  const copy = path.join(DATA_DIR, 'minusat-before-v0.3.db');
  if (!fs.existsSync(copy)) db.exec(`VACUUM INTO '${copy.replaceAll("'", "''")}'`);
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('BEGIN');
  try {
    db.exec(`
      DROP TABLE IF EXISTS boxes_new;
      CREATE TABLE boxes_new (
        id INTEGER PRIMARY KEY, rack_id INTEGER REFERENCES racks(id) ON DELETE CASCADE,
        drawer INTEGER, pos INTEGER, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT '81', color TEXT,
        group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL,
        owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL, notes TEXT, created_at TEXT,
        table_eq_id INTEGER REFERENCES equipment(id) ON DELETE SET NULL,
        UNIQUE (rack_id, drawer, pos));
      INSERT INTO boxes_new (id, rack_id, drawer, pos, name, kind, color, group_id, owner_id, notes, created_at)
        SELECT id, rack_id, drawer, pos, name, kind, color, group_id, owner_id, notes, created_at FROM boxes;
      DROP TABLE boxes;
      ALTER TABLE boxes_new RENAME TO boxes;`);
    if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('Database upgrade to v0.3 failed the consistency check.');
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; } finally { db.exec('PRAGMA foreign_keys = ON'); }
}

// v0.6: research-group logos (pattern + emoji) and who last accessed / modified each sample.
if (!hasColumn('groups', 'pattern')) db.exec("ALTER TABLE groups ADD COLUMN pattern TEXT NOT NULL DEFAULT 'solid'");
if (!hasColumn('groups', 'emoji')) db.exec('ALTER TABLE groups ADD COLUMN emoji TEXT');
// Records from before v0.6 take the user of their latest matching log entry, or else the sample owner.
export function fillSampleUsers() {
  const latest = (actions) => `COALESCE((SELECT a.user_id FROM audit a JOIN users u ON u.id = a.user_id
    WHERE a.entity = 'sample' AND a.entity_id = samples.id ${actions} ORDER BY a.id DESC LIMIT 1), owner_id)`;
  db.exec(`UPDATE samples SET accessed_by = ${latest("AND a.action IN ('create','move','checkout','checkin','duplicate')")} WHERE accessed_by IS NULL;
    UPDATE samples SET updated_by = ${latest('')} WHERE updated_by IS NULL;`);
}
if (!hasColumn('samples', 'accessed_by')) {
  db.exec(`ALTER TABLE samples ADD COLUMN accessed_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
    ALTER TABLE samples ADD COLUMN updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL;`);
  fillSampleUsers();
}

// v0.4: the 200-place slide box was removed. Boxes of that type are deleted together with their samples
// (after a safety copy of the whole database). Also runs after a backup made by an older version is restored.
export function dropRemovedBoxKinds() {
  const n = db.prepare("SELECT COUNT(*) n FROM boxes WHERE kind = 'slide200'").get().n;
  if (!n) return 0;
  const copy = path.join(DATA_DIR, 'minusat-before-v0.4.db');
  if (!fs.existsSync(copy)) db.exec(`VACUUM INTO '${copy.replaceAll("'", "''")}'`);
  db.exec('BEGIN');
  try {
    db.exec(`
      DELETE FROM photos WHERE entity = 'sample' AND entity_id IN (SELECT id FROM samples WHERE box_id IN (SELECT id FROM boxes WHERE kind = 'slide200'));
      DELETE FROM photos WHERE entity = 'box' AND entity_id IN (SELECT id FROM boxes WHERE kind = 'slide200');
      DELETE FROM samples WHERE box_id IN (SELECT id FROM boxes WHERE kind = 'slide200');
      DELETE FROM boxes WHERE kind = 'slide200';`);
    db.prepare('INSERT INTO audit (ts, action, entity, summary) VALUES (?, ?, ?, ?)').run(new Date().toISOString(), 'upgrade', 'box',
      `v0.4 removed ${n} 200-place slide box(es) and their samples`);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return n;
}
dropRemovedBoxKinds();

// Order matters for restore (parents before children).
export const BACKUP_TABLES = ['groups', 'users', 'settings', 'equipment', 'racks', 'boxes', 'bags', 'samples',
  'custom_fields', 'photos', 'notices', 'audit'];

const clean = (v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v);
export const all = (sql, ...p) => db.prepare(sql).all(...p.map(clean));
export const get = (sql, ...p) => db.prepare(sql).get(...p.map(clean));
export const run = (sql, ...p) => db.prepare(sql).run(...p.map(clean));

export function insert(table, obj) {
  const keys = Object.keys(obj);
  const r = run(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`,
    ...keys.map((k) => obj[k]));
  return Number(r.lastInsertRowid);
}
export function update(table, id, obj) {
  const keys = Object.keys(obj);
  if (!keys.length) return;
  run(`UPDATE ${table} SET ${keys.map((k) => `${k}=?`).join(',')} WHERE id=?`, ...keys.map((k) => obj[k]), id);
}
export function tx(fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

export const now = () => new Date().toISOString();
export const today = () => new Date().toISOString().slice(0, 10);

export function getSetting(key, fallback) {
  const r = get('SELECT value FROM settings WHERE key=?', key);
  return r ? JSON.parse(r.value) : fallback;
}
export function setSetting(key, value) {
  run('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
    key, JSON.stringify(value));
}

export function audit(user, action, entity, entityId, summary) {
  insert('audit', { ts: now(), user_id: user?.id ?? null, username: user?.username ?? null, action, entity,
    entity_id: entityId ?? null, summary: summary ?? null });
}

export const DEFAULT_GROUPS = [
  ['JSD', '#f4b400'], ['OH', '#4aa3df'], ['RA', '#7ac943'], ['YW', '#f06292'],
  ['EY', '#ff8a3d'], ['ED', '#9b6bdf'], ['OP', '#26b6a8'], ['EK', '#e5484d'],
];
export const DEFAULT_PLAN = { w: 600, d: 500, walls: [], doors: [], windows: [], boards: [] };

if (!get('SELECT 1 x FROM groups LIMIT 1') && !get('SELECT 1 x FROM users LIMIT 1')) {
  for (const [code, color] of DEFAULT_GROUPS) insert('groups', { code, name: `${code} group`, color });
}
if (!getSetting('floorplan')) setSetting('floorplan', DEFAULT_PLAN);
