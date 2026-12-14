import { run, insert, setSetting, tx, now, today, all, DEFAULT_PLAN } from './db.js';

// External dimensions in cm (manufacturer data sheets). tiers = compartments, slots = racks side by side,
// rack = suggested rack layout (drawers high x boxes deep) for 2-inch boxes.
export const PRESETS = [
  { key: 'f740', kind: 'ult', model: 'Eppendorf CryoCube F740', w: 111, d: 98, h: 197.3, temp: -80, tiers: 5, slots: 6,
    rack: { drawers: 4, depth: 4 }, info: '740 L · 5 compartments (3-compartment version available) · up to 576 boxes' },
  { key: 'twincool', kind: 'ult', model: 'Haier TwinCool DW-86L728ST', w: 104.6, d: 99.8, h: 198, temp: -80, tiers: 4, slots: 5,
    rack: { drawers: 6, depth: 5 }, info: '728 L · 3 shelves / 4 compartments · up to 600 boxes' },
  { key: 'u535', kind: 'ult', model: 'Eppendorf Innova U535', w: 80, d: 86.7, h: 195, temp: -80, tiers: 3, slots: 4,
    rack: { drawers: 7, depth: 4 }, info: '535 L · 3 compartments · up to 336 boxes' },
  { key: 'ult3', kind: 'ult', model: 'Generic ULT, 3-tier', w: 100, d: 90, h: 198, temp: -80, tiers: 3, slots: 5,
    rack: { drawers: 7, depth: 4 }, info: 'Custom −80 °C freezer with 3 tall compartments' },
  { key: 'ult7', kind: 'ult', model: 'Generic ULT, 7-tier', w: 100, d: 90, h: 198, temp: -80, tiers: 7, slots: 5,
    rack: { drawers: 3, depth: 4 }, info: 'Custom −80 °C freezer with 7 shallow compartments' },
  { key: 'm20', kind: 'm20', model: 'Generic −20 °C freezer', w: 70, d: 70, h: 180, temp: -20, tiers: 6, slots: 2,
    rack: { drawers: 3, depth: 4 }, info: 'Upright −20 °C freezer' },
];

export function wipeStorage() {
  run('DELETE FROM samples');
  run('DELETE FROM boxes');
  run('DELETE FROM bags');
  run('DELETE FROM racks');
  run("DELETE FROM photos WHERE entity IN ('equipment','rack','box','bag','sample')");
  run('DELETE FROM equipment');
}

function addEquipment(key, name, x, z, rot = 0) {
  const p = PRESETS.find((q) => q.key === key);
  return insert('equipment', { kind: p.kind, name, model: p.model, x, z, rot, w: p.w, d: p.d, h: p.h, temp: p.temp,
    tiers: p.tiers, slots: p.slots });
}

export function seedTemplate(kind, user) {
  tx(() => {
    wipeStorage();
    run('DELETE FROM notices');
    if (kind !== 'example') { setSetting('floorplan', DEFAULT_PLAN); return; }

    setSetting('floorplan', {
      w: 800, d: 600,
      walls: [{ x1: 560, z1: 0, x2: 560, z2: 260 }],
      doors: [{ x: 680, z: 600, rot: 0, w: 95 }],
      windows: [{ x: 280, z: 600, rot: 0, w: 160 }, { x: 800, z: 400, rot: 90, w: 140 }],
      boards: [{ id: 'board1', x: 690, z: 0, rot: 0, flip: false, w: 150, h: 100, y: 150, title: 'Notice board' }],
    });
    insert('notices', { board_id: 'board1', user_id: user.id, username: user.username, created_at: now(),
      text: 'Welcome to MinusAT. Click this board to leave a note for everyone who uses the freezer room.' });
    const groups = Object.fromEntries(all('SELECT id, code, color FROM groups').map((g) => [g.code, g]));
    const gid = (code) => groups[code]?.id ?? null;
    const gcol = (code) => groups[code]?.color ?? '#4aa3df';

    const f740 = addEquipment('f740', 'ULT-1 Eppendorf F740', 80, 60);
    const twin = addEquipment('twincool', 'ULT-2 Haier TwinCool', 215, 60);
    const u535 = addEquipment('u535', 'ULT-3 Innova U535', 335, 54);
    addEquipment('m20', '−20 °C freezer A', 470, 45);

    const rack = (eq, tier, slot, name, code, drawers, depth) => insert('racks', {
      equipment_id: eq, tier, slot, name, color: gcol(code), drawers, depth, group_id: gid(code) });
    const box = (rackId, drawer, pos, name, bk, code) => insert('boxes', {
      rack_id: rackId, drawer, pos, name, kind: bk, color: gcol(code), group_id: gid(code), owner_id: user.id,
      created_at: now() });
    const sample = (o) => insert('samples', { type: 'Cryovial', owner_id: user.id, date_stored: today(),
      last_accessed: today(), accessed_by: user.id, created_at: now(), updated_at: now(), updated_by: user.id, unit: 'µL', ...o });

    // ULT-1: racks on tiers 1 and 2, tier 3 kept rack-free for bags.
    const codes = ['JSD', 'OH', 'RA', 'YW', 'EY', 'ED'];
    const r1 = codes.map((c, i) => rack(f740, 1, i + 1, `${c} rack 1`, c, 4, 4));
    ['OP', 'EK'].forEach((c, i) => rack(f740, 2, i + 1, `${c} rack 1`, c, 4, 4));

    const b1 = box(r1[0], 1, 1, 'JSD plasma 2026', '81', 'JSD');
    const b2 = box(r1[0], 1, 2, 'JSD lipid extracts', '100', 'JSD');
    box(r1[0], 2, 1, 'JSD tissue slides', 'slide100', 'JSD');
    const b4 = box(r1[1], 1, 1, 'OH cell pellets', '81', 'OH');
    const b5 = box(r1[4], 1, 1, 'EY loose tubes', 'loose', 'EY');

    for (let i = 0; i < 14; i++) {
      sample({ sample_id: `JSD-PL-${String(i + 1).padStart(3, '0')}`, name: `Plasma aliquot ${i + 1}`, box_id: b1, pos: i,
        group_id: gid('JSD'), volume: i === 3 ? 20 : 250, low_threshold: 50,
        expiry: i === 5 ? today() : null });
    }
    for (let i = 0; i < 8; i++) {
      sample({ sample_id: `JSD-LX-${String(i + 1).padStart(3, '0')}`, name: `Lipid extract ${i + 1}`, box_id: b2,
        pos: i * 3, group_id: gid('JSD'), volume: 100 });
    }
    for (let i = 0; i < 6; i++) {
      sample({ sample_id: `OH-CP-${String(i + 1).padStart(3, '0')}`, name: `HEK293 pellet ${i + 1}`, box_id: b4,
        pos: 9 + i, group_id: gid('OH') });
    }
    sample({ sample_id: 'EY-T-001', name: 'Falcon tube, liver homogenate', type: 'Loose sample', box_id: b5,
      group_id: gid('EY') });

    const bag = insert('bags', { equipment_id: f740, tier: 3, name: 'RA tissue bag 1', color: gcol('RA'),
      group_id: gid('RA'), owner_id: user.id, created_at: now() });
    sample({ sample_id: 'RA-TS-001', name: 'Mouse brain, left hemisphere', type: 'Loose sample', bag_id: bag,
      group_id: gid('RA') });
    sample({ sample_id: 'RA-TS-002', name: 'Mouse brain, right hemisphere', type: 'Loose sample', bag_id: bag,
      group_id: gid('RA') });
    insert('bags', { name: 'YW unsorted bag', color: gcol('YW'), group_id: gid('YW'), owner_id: user.id,
      created_at: now() });

    ['JSD', 'OH', 'RA'].forEach((c, i) => rack(twin, 1, i + 1, `${c} rack 2`, c, 6, 5));
    ['YW', 'EY'].forEach((c, i) => rack(u535, 1, i + 1, `${c} rack 2`, c, 7, 4));
  });
}
