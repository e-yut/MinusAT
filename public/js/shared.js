// Shared between browser and server.
export const APP_NAME = 'MinusAT';
export const APP_VERSION = 'v0.6';

export const BOX_KINDS = {
  '81': { label: '81-place cryobox (9 × 9)', short: '81', rows: 9, cols: 9 },
  '100': { label: '100-place cryobox (10 × 10)', short: '100', rows: 10, cols: 10 },
  // Slide boxes stand in portrait and are numbered down each column (colMajor): 1 at the top left.
  slide25: { label: '25-place slide box', short: 'Slides 25', rows: 25, cols: 1, numeric: true, colMajor: true, color: '#4aa3df' },
  slide50: { label: '50-place slide box', short: 'Slides 50', rows: 50, cols: 1, numeric: true, colMajor: true, color: '#4aa3df' },
  slide100: { label: '100-place slide box (2 × 50)', short: 'Slides 100', rows: 50, cols: 2, numeric: true, colMajor: true, color: '#4aa3df' },
  loose: { label: 'Loose sample box', short: 'Loose', rows: 0, cols: 0 },
};

export const SAMPLE_TYPES = ['Cryovial', 'Loose sample', 'Slide', 'Tube', 'Plate', 'Other'];
export const COLORS = ['#f4b400', '#4aa3df', '#7ac943', '#f06292', '#ff8a3d', '#9b6bdf', '#26b6a8', '#e5484d', '#8d99ae', '#ffffff',
  // darker shades
  '#b8860b', '#1f5f99', '#3f7d20', '#ad1457', '#c2410c', '#5b2a9d', '#0f766e', '#991b1b', '#475569', '#111827',
  // lighter shades
  '#ffe08a', '#a9d6f5', '#c5eaa0', '#f8bbd0', '#ffc9a3', '#d3c0f5', '#a7e8df', '#f5a9ab', '#d5dbe5',
  // extras
  '#8b5a2b', '#00bcd4', '#cddc39', '#3f51b5', '#e040fb'];
export const GROUP_PATTERNS = ['solid', 'stripes', 'diagonal', 'dots', 'checks', 'split', 'cross', 'ring'];
export const GROUP_EMOJI = ['🧬', '🧪', '🔬', '🧫', '🦠', '🧠', '🫀', '🩸', '💊', '🐭', '🐟', '🪰', '🌱', '🍄', '⚗️', '🧲', '❄️', '🔥', '⭐', '🌙', '⚡', '💎', '🚀', '🦉'];

// Row letters skip "I" so it is never confused with 1.
const ROWS = 'ABCDEFGHJKLMNOPQRSTUVWXYZ';

export function capacity(kind) {
  const k = BOX_KINDS[kind];
  return k ? k.rows * k.cols : 0;
}
export function rowLetter(r) { return ROWS[r] || '?'; }
// Position index of the cell in row r, column c of a box, and the reverse.
export function cellPos(kind, r, c) { const k = BOX_KINDS[kind]; return k.colMajor ? c * k.rows + r : r * k.cols + c; }
export function posCell(kind, pos) {
  const k = BOX_KINDS[kind];
  return k.colMajor ? { r: pos % k.rows, c: Math.floor(pos / k.rows) } : { r: Math.floor(pos / k.cols), c: pos % k.cols };
}

export function posLabel(kind, pos) {
  const k = BOX_KINDS[kind];
  if (!k || !k.rows || pos == null) return '';
  if (k.numeric) return String(pos + 1);
  return ROWS[Math.floor(pos / k.cols)] + (pos % k.cols + 1);
}

// Accepts "B4", "b4" or a 1-based vial number. Returns a 0-based index or null.
export function parsePos(kind, text) {
  const k = BOX_KINDS[kind];
  if (!k || !k.rows || text == null) return null;
  const s = String(text).trim().toUpperCase();
  if (!s) return null;
  const cap = k.rows * k.cols;
  if (/^\d+$/.test(s)) {
    const n = Number(s) - 1;
    return n >= 0 && n < cap ? n : null;
  }
  const m = /^([A-Z])\s*(\d+)$/.exec(s);
  if (!m || k.numeric) return null;
  const r = ROWS.indexOf(m[1]);
  const c = Number(m[2]) - 1;
  if (r < 0 || r >= k.rows || c < 0 || c >= k.cols) return null;
  return r * k.cols + c;
}

export function qrText(entity, id) { return `MAT:${entity}:${id}`; }
export function parseQr(text) {
  const m = /^MAT:(equipment|rack|box|bag|sample):(\d+)$/.exec(String(text).trim());
  return m ? { entity: m[1], id: Number(m[2]) } : null;
}
