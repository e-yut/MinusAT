import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { db, all, run, BACKUP_TABLES, dropRemovedBoxKinds, fillSampleUsers } from './db.js';

const MAGIC = Buffer.from('MINUSAT1');
const deriveKey = (pass, salt) => crypto.scryptSync(pass, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });

export function exportBackup(passphrase) {
  const tables = {};
  for (const t of BACKUP_TABLES) {
    tables[t] = all(`SELECT * FROM ${t}`).map((row) => {
      if (t === 'photos') return { ...row, data: Buffer.from(row.data).toString('base64') };
      return row;
    });
  }
  const plain = zlib.gzipSync(Buffer.from(JSON.stringify({ app: 'MinusAT', format: 1, created: new Date().toISOString(), tables })));
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(passphrase, salt), iv);
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), enc]);
}

export function importBackup(buf, passphrase) {
  if (buf.length < 52 || !buf.subarray(0, 8).equals(MAGIC)) throw new Error('This is not a MinusAT backup file.');
  const salt = buf.subarray(8, 24), iv = buf.subarray(24, 36), tag = buf.subarray(36, 52);
  let payload;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(passphrase, salt), iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(buf.subarray(52)), decipher.final()]);
    payload = JSON.parse(zlib.gunzipSync(plain).toString());
  } catch {
    throw new Error('Wrong passphrase or damaged backup file.');
  }
  if (payload.app !== 'MinusAT' || !payload.tables) throw new Error('Unrecognised backup contents.');
  if (!(payload.tables.users || []).some((u) => u.role === 'admin' && u.status === 'active')) {
    throw new Error('Backup contains no active admin account.');
  }

  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('BEGIN');
  try {
    run('DELETE FROM sessions');
    for (const t of [...BACKUP_TABLES].reverse()) run(`DELETE FROM ${t}`);
    for (const t of BACKUP_TABLES) {
      const cols = all(`PRAGMA table_info(${t})`).map((c) => c.name);
      for (const row of payload.tables[t] || []) {
        const keys = cols.filter((c) => c in row);
        const vals = keys.map((k) => (t === 'photos' && k === 'data' ? Buffer.from(row[k], 'base64') : row[k]));
        run(`INSERT INTO ${t} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`, ...vals);
      }
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
  dropRemovedBoxKinds();
  if ((payload.tables.samples || []).some((s) => !('updated_by' in s))) fillSampleUsers();
  return { created: payload.created };
}
