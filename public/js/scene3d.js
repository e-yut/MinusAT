import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const WALL_H = 2.6;
const INSUL = 0.07;
const DOOR_T = 0.08;
const TABLE_W = 0.6, TABLE_H = 0.9;
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export function labelTexture(text, { bg = '#1b2340', fg = '#ffffff', font = 'bold 44px system-ui, sans-serif', pad = 22, height = 80 } = {}) {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  ctx.font = font;
  c.width = Math.min(1024, Math.ceil(ctx.measureText(text).width) + pad * 2);
  c.height = height;
  ctx.font = font;
  if (bg) { ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect(0, 0, c.width, c.height, 18); ctx.fill(); }
  ctx.fillStyle = fg; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, c.width / 2, c.height / 2 + 2, c.width - pad);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.userData.aspect = c.width / c.height;
  return t;
}

const NOTE_COLORS = ['#fff3a6', '#c9ecff', '#d5f5c0', '#ffd3e0', '#ffe0bd', '#e4d6ff'];
function wrapText(ctx, text, maxW, maxLines) {
  const lines = [];
  for (const para of String(text).split(/\n/)) {
    let line = '';
    for (let word of para.split(/\s+/)) {
      while (ctx.measureText(word).width > maxW && word.length > 1) {
        let n = word.length - 1;
        while (n > 1 && ctx.measureText(line ? `${line} ${word.slice(0, n)}` : word.slice(0, n)).width > maxW) n--;
        lines.push(line ? `${line} ${word.slice(0, n)}` : word.slice(0, n)); line = ''; word = word.slice(n);
      }
      const next = line ? `${line} ${word}` : word;
      if (ctx.measureText(next).width > maxW && line) { lines.push(line); line = word; } else line = next;
    }
    lines.push(line);
  }
  if (lines.length > maxLines) { lines.length = maxLines; lines[maxLines - 1] = `${lines[maxLines - 1].replace(/.{0,2}$/, '')}…`; }
  return lines;
}
// Cork board with a title strip and the newest notes as sticky notes (text, then "user · date").
export function boardTexture(board, notes) {
  const k = Math.min(5, 2048 / Math.max(board.w, board.h));
  const c = document.createElement('canvas');
  c.width = Math.round(board.w * k); c.height = Math.round(board.h * k);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#c9955c'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = 'rgba(90,55,20,.18)';
  for (let i = 0; i < c.width * c.height / 900; i++) ctx.fillRect((i * 7919) % c.width, (i * 104729) % c.height, 2, 2);
  const u = Math.max(10, Math.min(c.width, c.height) / 22);
  const head = u * 2;
  ctx.fillStyle = '#1b2340'; ctx.fillRect(0, 0, c.width, head);
  ctx.fillStyle = '#fff'; ctx.font = `bold ${u * 1.05}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(`📌 ${board.title || 'Notice board'}`, c.width / 2, head / 2 + 1, c.width - u);
  const gap = u * 0.6;
  const size = Math.max(u * 6, Math.min(u * 9, (c.height - head - gap * 2)));
  const cols = Math.max(1, Math.floor((c.width - gap) / (size + gap)));
  const rows = Math.max(1, Math.floor((c.height - head - gap) / (size + gap)));
  const nw = (c.width - gap * (cols + 1)) / cols, nh = (c.height - head - gap * (rows + 1)) / rows;
  const max = cols * rows;
  const shown = notes.length > max ? notes.slice(0, max - 1) : notes;
  ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  if (!notes.length) {
    ctx.fillStyle = 'rgba(40,25,10,.7)'; ctx.font = `${u * 0.9}px system-ui, sans-serif`; ctx.textAlign = 'center';
    ctx.fillText('No notes yet — click to add one', c.width / 2, head + (c.height - head) / 2 - u / 2, c.width - u);
  }
  const cell = (i) => [gap + (i % cols) * (nw + gap), head + gap + Math.floor(i / cols) * (nh + gap)];
  shown.forEach((n, i) => {
    const [x, y] = cell(i);
    ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.fillRect(x + 3, y + 4, nw, nh);
    ctx.fillStyle = NOTE_COLORS[n.id % NOTE_COLORS.length]; ctx.fillRect(x, y, nw, nh);
    ctx.fillStyle = '#e5484d'; ctx.beginPath(); ctx.arc(x + nw / 2, y + u * 0.45, u * 0.25, 0, Math.PI * 2); ctx.fill();
    const fs = u * 0.72, pad = u * 0.5;
    ctx.fillStyle = '#1b2340'; ctx.font = `${fs}px system-ui, sans-serif`;
    const lines = wrapText(ctx, n.text, nw - pad * 2, Math.max(1, Math.floor((nh - u * 2.3) / (fs * 1.25))));
    lines.forEach((l, j) => ctx.fillText(l, x + pad, y + u * 0.9 + j * fs * 1.25));
    ctx.fillStyle = '#4a5578'; ctx.font = `italic ${fs * 0.82}px system-ui, sans-serif`;
    ctx.fillText(`${n.username || '?'} · ${String(n.created_at || '').slice(0, 10)}`, x + pad, y + nh - fs * 1.3, nw - pad * 2);
  });
  if (shown.length < notes.length) {
    const [x, y] = cell(max - 1);
    ctx.fillStyle = 'rgba(27,35,64,.85)'; ctx.fillRect(x, y, nw, nh);
    ctx.fillStyle = '#fff'; ctx.font = `bold ${u}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(`+${notes.length - shown.length} more`, x + nw / 2, y + nh / 2, nw - u);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

// Left button / one finger orbits, middle (or right) button / two fingers pan, wheel / pinch zooms.
export function setCameraButtons(controls) {
  controls.enablePan = true;
  controls.screenSpacePanning = true;
  controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
}

export function disposeTree(obj) {
  obj.traverse((o) => {
    o.geometry?.dispose();
    for (const m of [].concat(o.material || [])) { m.map?.dispose(); m.dispose(); }
  });
}

export class RoomScene {
  constructor(container, { onPick, onDrop, tip } = {}) {
    this.container = container;
    this.onPick = onPick || (() => {});
    this.tip = tip;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    container.append(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.05, 200);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.03;
    this.controls.minDistance = 0.4;
    this.controls.maxDistance = 60;
    setCameraButtons(this.controls);
    this.locked = false;
    this.wallMode = 'solid';
    this.wallParts = [];
    this.wallMats = [];
    this.boardMode = 'shown';
    this.boardParts = [];
    this.onDrop = onDrop || (() => {});
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8892b0, 1.5));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(4, 8, 6);
    this.scene.add(sun);
    this.world = new THREE.Group();
    this.scene.add(this.world);
    this.freezers = new Map();
    this.focusId = null;
    this.openKeys = new Set();
    this.tween = null;
    this.ray = new THREE.Raycaster();
    this.clock = new THREE.Clock();
    this.data = null;

    const el = this.renderer.domElement;
    let down = null;
    this.drag = null;
    this._down = (e) => {
      down = null;
      // Only the primary button (or a touch) selects; middle and right buttons pan the camera.
      if (e.button !== 0 || !e.isPrimary) return;
      down = { x: e.clientX, y: e.clientY };
      if (!this.locked) return;
      const hit = this.pickHit(e);
      const kind = hit?.object.userData.type;
      if (kind !== 'box' && kind !== 'bag') return;
      const m = hit.object;
      this.drag = { mesh: m, home: m.position.clone(), plane: new THREE.Plane(new THREE.Vector3(0, 1, 0), -hit.point.y), active: false,
        grab: m.parent.worldToLocal(hit.point.clone()).sub(m.position) };
      try { el.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
    };
    this._cancel = () => {
      if (this.drag) { this.drag.mesh.position.copy(this.drag.home); this.drag.mesh.material.emissive?.setHex(0); this.drag = null; }
      this.hoverKey = this.autoKey = null;
      down = null;
      el.style.cursor = '';
    };
    this._mid = (e) => { if (e.button === 1) e.preventDefault(); };
    this._up = (e) => {
      const drag = this.drag;
      this.drag = null;
      this.hoverKey = this.autoKey = null;
      if (drag?.active) {
        down = null;
        el.style.cursor = '';
        drag.mesh.material.emissive?.setHex(0);
        const u = drag.mesh.userData;
        drag.mesh.visible = false;
        const hit = this.pickHit(e);
        drag.mesh.visible = true;
        drag.mesh.position.copy(drag.home);
        const t = hit?.object.userData;
        if (!t) return;
        if (u.type === 'bag') {
          // Bags go on a side table or on the free space of a shelf (also when dropped on a rack of that shelf).
          if (t.type === 'table' || t.table) { if (!(u.table && u.eqId === t.eqId)) this.onDrop({ bagId: u.id, tableEqId: t.eqId }); return; }
          const tier = t.type === 'shelf' || t.type === 'bag' ? t.tier
            : t.rackId != null ? this.data.racks.find((r) => r.id === t.rackId)?.tier : null;
          if (tier != null && !(u.tier === tier && !u.table)) this.onDrop({ bagId: u.id, eqId: t.eqId ?? this.focusId, tier });
          return;
        }
        if (t.type === 'table' || t.table) { if (!(u.table && u.eqId === t.eqId)) this.onDrop({ boxId: u.id, tableEqId: t.eqId }); return; }
        if (t.type !== 'drawer' && t.type !== 'box') return;
        if (t.type === 'box' && t.id === u.id) return;
        let pos = null;
        if (t.type === 'box') pos = this.data.boxes.find((b) => b.id === t.id)?.pos ?? null;
        else if (t.tray) {
          const dg = hit.object.parent, z = dg.worldToLocal(hit.point.clone()).z;
          pos = Math.min(dg.userData.depth, Math.max(1, Math.round((dg.userData.rd - 0.012 - z) / dg.userData.cell + 0.5)));
        }
        this.onDrop({ boxId: u.id, rackId: t.rackId, drawer: t.drawer, pos });
        return;
      }
      if (!down) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      down = null;
      if (moved < 6) { const hit = this.pick(e); if (hit) this.onPick(hit); }
    };
    this._move = (e) => {
      const drag = this.drag;
      if (drag) {
        if (!drag.active && down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6) return;
        if (!drag.active) { drag.active = true; drag.mesh.material.emissive?.setHex(0x2a5cff); el.style.cursor = 'grabbing'; this.tip?.classList.add('hidden'); }
        this.setRay(e);
        const pt = this.ray.ray.intersectPlane(drag.plane, new THREE.Vector3());
        if (pt) {
          const l = drag.mesh.parent.worldToLocal(pt).sub(drag.grab);
          drag.mesh.position.set(l.x, drag.home.y + 0.01, l.z);
        }
        if (drag.mesh.userData.type === 'box') {
          // A drawer under a held box opens by itself (after a short dwell, see frame()) and closes when the box moves away.
          drag.mesh.visible = false;
          const t = this.pickHit(e)?.object.userData;
          drag.mesh.visible = true;
          const key = t && !t.table && t.rackId != null && t.drawer != null ? `${t.rackId}:${t.drawer}` : null;
          if (key !== this.hoverKey) { this.hoverKey = key; this.hoverAt = performance.now(); }
        }
        return;
      }
      if (e.pointerType !== 'mouse' || !this.tip) return;
      const hit = e.buttons ? null : this.pick(e);
      const text = hit && this.describe(hit);
      el.style.cursor = hit && hit.type !== 'shelf' ? 'pointer' : '';
      if (!text) { this.tip.classList.add('hidden'); return; }
      const r = container.getBoundingClientRect();
      this.tip.textContent = text;
      this.tip.style.left = `${e.clientX - r.left + 14}px`;
      this.tip.style.top = `${e.clientY - r.top + 14}px`;
      this.tip.classList.remove('hidden');
    };
    this._leave = () => this.tip?.classList.add('hidden');
    el.addEventListener('pointerdown', this._down);
    el.addEventListener('pointerup', this._up);
    el.addEventListener('pointermove', this._move);
    el.addEventListener('pointerleave', this._leave);
    el.addEventListener('pointercancel', this._cancel);
    el.addEventListener('mousedown', this._mid);
    el.addEventListener('auxclick', this._mid);
    this._theme = () => this.applyTheme();
    window.addEventListener('mat-theme', this._theme);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.resize();
    this.applyTheme();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  resize() {
    const w = this.container.clientWidth || 300, hgt = this.container.clientHeight || 300;
    this.renderer.setSize(w, hgt, false);
    this.camera.aspect = w / hgt;
    this.camera.updateProjectionMatrix();
  }

  applyTheme() {
    const dark = document.documentElement.dataset.theme === 'dark';
    this.scene.background = new THREE.Color(css('--scene') || (dark ? '#10152b' : '#e9eef7'));
    this.pal = dark
      ? { floor: 0x1b2242, grid: 0x2f3a6b, wall: 0x2a335c, body: 0xe7ebf5, edge: 0x0c1024, inner: 0xaab3cc }
      : { floor: 0xf7f9fd, grid: 0xcfd8ea, wall: 0xdfe6f3, body: 0xffffff, edge: 0x1b2340, inner: 0xd5dcea };
    if (this.data) this.setData(this.data);
  }

  // Locked: the camera stays put and dragging moves boxes instead.
  setLocked(on) {
    this.locked = !!on;
    this.controls.enabled = !this.locked;
    if (!this.locked) this._cancel();
  }

  // 'solid' | 'translucent' | 'hidden' for walls, doors and windows.
  setWallMode(mode) {
    this.wallMode = mode;
    for (const m of this.wallParts) m.visible = mode !== 'hidden';
    for (const m of this.wallMats) {
      const base = m.userData.base ?? 1;
      m.opacity = mode === 'translucent' ? base * 0.22 : base;
      m.transparent = m.opacity < 1;
      m.depthWrite = mode !== 'translucent';
      m.needsUpdate = true;
    }
  }

  // 'shown' | 'translucent' | 'hidden' for notice boards.
  setBoardMode(mode) {
    this.boardMode = mode;
    for (const m of this.boardParts) {
      m.visible = mode !== 'hidden';
      for (const mat of m.material) {
        mat.opacity = mode === 'translucent' ? 0.3 : 1;
        mat.transparent = mode === 'translucent';
        mat.depthWrite = mode !== 'translucent';
        mat.needsUpdate = true;
      }
    }
  }

  buildBoards(data) {
    this.boardParts = [];
    const plan = data.plan, W = plan.w, D = plan.d;
    for (const b of plan.boards || []) {
      const notes = (data.notices || []).filter((n) => n.board_id === b.id).sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)) || y.id - x.id);
      const frame = new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.8 });
      const face = new THREE.MeshBasicMaterial({ map: boardTexture(b, notes) });
      const m = new THREE.Mesh(new THREE.BoxGeometry(b.w / 100, b.h / 100, 0.03), [frame, frame, frame, frame, face, face]);
      const side = (b.rot === 90 ? b.x < W / 2 : b.z < D / 2) ? 1 : -1;
      const off = 0.03 * side * (b.flip ? -1 : 1);
      m.position.set(b.x / 100 + (b.rot === 90 ? off : 0), Math.max(b.h / 200 + 0.02, b.y / 100), b.z / 100 + (b.rot === 90 ? 0 : off));
      m.rotation.y = -THREE.MathUtils.degToRad(b.rot || 0);
      m.userData = { type: 'board', id: b.id };
      this.world.add(m); this.boardParts.push(m);
    }
  }

  setData(data) {
    this.data = data;
    this.drag = null;
    disposeTree(this.world);
    this.world.clear();
    this.freezers.clear();
    this.wallParts = []; this.wallMats = [];
    this.buildRoom(data.plan);
    this.setWallMode(this.wallMode);
    this.buildBoards(data);
    this.setBoardMode(this.boardMode);
    for (const eq of data.equipment) this.buildFreezer(eq);
    if (this.focusId != null && this.freezers.has(this.focusId)) {
      const f = this.freezers.get(this.focusId);
      this.buildInterior(f);
      f.open = 1; this.poseDoor(f);
      for (const key of [...this.openKeys]) {
        const d = f.drawers.get(key);
        if (d) { d.userData.t = 1; d.userData.want = 1; d.position.z = d.userData.z0 + d.userData.travel; } else this.openKeys.delete(key);
      }
    } else { this.focusId = null; this.openKeys.clear(); }
    if (!this.started) { this.started = true; this.overview(true); }
  }

  buildRoom(plan) {
    const W = plan.w / 100, D = plan.d / 100, p = this.pal;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshStandardMaterial({ color: p.floor, roughness: 0.95 }));
    floor.rotation.x = -Math.PI / 2; floor.position.set(W / 2, 0, D / 2);
    this.world.add(floor);
    const pts = [];
    for (let x = 0; x <= W + 1e-6; x += 0.5) pts.push(x, 0.002, 0, x, 0.002, D);
    for (let z = 0; z <= D + 1e-6; z += 0.5) pts.push(0, 0.002, z, W, 0.002, z);
    const grid = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)),
      new THREE.LineBasicMaterial({ color: p.grid }));
    this.world.add(grid);
    // Perimeter walls are single-sided so they never hide the room from outside.
    const wallMat = new THREE.MeshStandardMaterial({ color: p.wall, roughness: 1 });
    const mk = (len, x, z, ry) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(len, WALL_H), wallMat);
      m.position.set(x, WALL_H / 2, z); m.rotation.y = ry; this.world.add(m); this.wallParts.push(m);
    };
    mk(W, W / 2, 0, 0); mk(W, W / 2, D, Math.PI); mk(D, 0, D / 2, Math.PI / 2); mk(D, W, D / 2, -Math.PI / 2);
    const inner = new THREE.MeshStandardMaterial({ color: p.wall, roughness: 1, transparent: true, opacity: 0.6 });
    for (const w of plan.walls || []) {
      const dx = (w.x2 - w.x1) / 100, dz = (w.z2 - w.z1) / 100, len = Math.hypot(dx, dz);
      if (len < 0.05) continue;
      const m = new THREE.Mesh(new THREE.BoxGeometry(len, WALL_H, 0.1), inner);
      m.position.set((w.x1 + w.x2) / 200, WALL_H / 2, (w.z1 + w.z2) / 200);
      m.rotation.y = -Math.atan2(dz, dx);
      this.world.add(m);
    }
    const doorMat = new THREE.MeshStandardMaterial({ color: 0x8a6a4a, roughness: 0.8 });
    const knobMat = new THREE.MeshStandardMaterial({ color: 0xd9dde8, metalness: 0.6, roughness: 0.3 });
    for (const d of plan.doors || []) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(d.w / 100, 2.05, 0.14), doorMat);
      m.position.set(d.x / 100, 1.025, d.z / 100); m.rotation.y = -THREE.MathUtils.degToRad(d.rot || 0);
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.04), knobMat);
      knob.position.set(d.w / 200 - 0.1, 0, 0.09); m.add(knob);
      const knob2 = knob.clone(); knob2.position.z = -0.09; m.add(knob2);
      this.world.add(m);
    }
    const winMat = new THREE.MeshStandardMaterial({ color: 0x6fd3f2, transparent: true, opacity: 0.45, roughness: 0.1 });
    const frameMat = new THREE.LineBasicMaterial({ color: p.edge });
    inner.userData.base = 0.6;
    winMat.userData.base = 0.45;
    this.wallMats.push(wallMat, inner, doorMat, knobMat, winMat);
    this.world.traverse((o) => { if (o.isMesh && this.wallMats.includes(o.material) && o.parent === this.world) this.wallParts.push(o); });
    for (const w of plan.windows || []) {
      const g = new THREE.BoxGeometry(w.w / 100, 1.1, 0.12);
      const m = new THREE.Mesh(g, winMat);
      m.position.set(w.x / 100, 1.55, w.z / 100); m.rotation.y = -THREE.MathUtils.degToRad(w.rot || 0);
      m.add(new THREE.LineSegments(new THREE.EdgesGeometry(g), frameMat));
      this.world.add(m); this.wallParts.push(m);
    }
  }

  buildFreezer(eq) {
    const p = this.pal;
    const w = eq.w / 100, d = eq.d / 100, hgt = eq.h / 100;
    const plinth = Math.min(0.2, hgt * 0.09);
    const g = new THREE.Group();
    g.position.set(eq.x / 100, 0, eq.z / 100);
    g.rotation.y = -THREE.MathUtils.degToRad(eq.rot || 0);
    const tag = { type: 'eq', id: eq.id };
    const bodyMat = new THREE.MeshStandardMaterial({ color: eq.kind === 'm20' ? 0xe3f1fb : p.body, roughness: 0.55 });
    const edgeMat = new THREE.LineBasicMaterial({ color: p.edge });
    const picks = [];
    const part = (sx, sy, sz, x, y, z, mat = bodyMat, edges = true) => {
      const geo = new THREE.BoxGeometry(sx, sy, sz);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z); m.userData = tag;
      if (edges) m.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeMat));
      g.add(m); picks.push(m);
      return m;
    };
    const bd = d - DOOR_T;
    const zc = -DOOR_T / 2;
    part(w, plinth, d, 0, plinth / 2, 0, new THREE.MeshStandardMaterial({ color: 0x3a4468, roughness: 0.7 }));
    const ch = hgt - plinth;
    const yc = plinth + ch / 2;
    part(w, ch, INSUL, 0, yc, -d / 2 + INSUL / 2);
    part(INSUL, ch, bd, -w / 2 + INSUL / 2, yc, zc);
    part(INSUL, ch, bd, w / 2 - INSUL / 2, yc, zc);
    part(w, INSUL, bd, 0, hgt - INSUL / 2, zc);
    part(w, INSUL, bd, 0, plinth + INSUL / 2, zc);
    const innerBack = new THREE.Mesh(new THREE.PlaneGeometry(w - 2 * INSUL, ch - 2 * INSUL), new THREE.MeshStandardMaterial({ color: p.inner, roughness: 0.9 }));
    innerBack.position.set(0, yc, -d / 2 + INSUL + 0.002);
    g.add(innerBack);

    // The door swings on its hinge side; everything on it is mirrored for a right-hand hinge.
    const hs = eq.hinge === 'right' ? -1 : 1;
    const doorBody = bodyMat.clone(), doorEdge = edgeMat.clone();
    const door = new THREE.Group();
    door.position.set(-hs * w / 2, plinth, d / 2 - DOOR_T);
    const slabGeo = new RoundedBoxGeometry(w, ch, DOOR_T, 3, 0.02);
    const slab = new THREE.Mesh(slabGeo, doorBody);
    slab.position.set(hs * w / 2, ch / 2, DOOR_T / 2); slab.userData = tag;
    slab.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(w, ch, DOOR_T)), doorEdge));
    door.add(slab); picks.push(slab);
    const handle = new THREE.Mesh(new RoundedBoxGeometry(0.05, Math.min(0.55, ch * 0.3), 0.06, 2, 0.02), new THREE.MeshStandardMaterial({ color: 0x3a4468, roughness: 0.4 }));
    handle.position.set(hs * (w - 0.09), ch * 0.5, DOOR_T + 0.03); handle.userData = tag;
    door.add(handle);
    const disp = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.12),
      new THREE.MeshBasicMaterial({ map: labelTexture(`${eq.temp ?? (eq.kind === 'm20' ? -20 : -80)}°C`, { bg: '#0d1b3a', fg: '#33c9f4', height: 96, font: 'bold 54px system-ui, sans-serif' }) }));
    disp.position.set(hs * w / 2, ch - 0.16, DOOR_T + 0.003);
    door.add(disp);
    g.add(door);

    const tex = labelTexture(eq.name);
    const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
    label.scale.set(0.2 * tex.userData.aspect, 0.2, 1);
    label.position.set(0, hgt + 0.22, 0);
    label.renderOrder = 10;
    g.add(label);

    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(w + 0.25, d + 0.25), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.12 }));
    shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.004;
    g.add(shadow);

    if (eq.side_table) this.buildTable(eq, g, picks, w, d, edgeMat);

    this.world.add(g);
    this.freezers.set(eq.id, { eq, group: g, door, picks, interior: null, innerPicks: [], drawers: new Map(), open: 0, dims: { w, d, hgt, plinth, ch },
      doorSign: -hs, doorMats: [doorBody, doorEdge, handle.material, disp.material] });
  }

  // A side table next to the freezer: a temporary place for boxes and bags while re-organising.
  buildTable(eq, g, picks, w, d, edgeMat) {
    const tw = TABLE_W, td = Math.min(Math.max(d, 0.5), 0.75), top = TABLE_H;
    const cx = (eq.side_table === 'left' ? -1 : 1) * (w / 2 + 0.06 + tw / 2);
    const tag = { type: 'table', eqId: eq.id };
    const mat = new THREE.MeshStandardMaterial({ color: 0xc9b28f, roughness: 0.7 });
    const legMat = new THREE.MeshStandardMaterial({ color: 0x5b6277, roughness: 0.6 });
    const geo = new THREE.BoxGeometry(tw, 0.04, td);
    const slab = new THREE.Mesh(geo, mat);
    slab.position.set(cx, top - 0.02, 0); slab.userData = tag;
    slab.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeMat));
    g.add(slab); picks.push(slab);
    const legGeo = new THREE.BoxGeometry(0.04, top - 0.04, 0.04);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const leg = new THREE.Mesh(legGeo, legMat);
      leg.position.set(cx + sx * (tw / 2 - 0.04), (top - 0.04) / 2, sz * (td / 2 - 0.04)); leg.userData = tag;
      g.add(leg); picks.push(leg);
    }
    const items = [
      ...this.data.boxes.filter((b) => b.table_eq_id === eq.id).map((b) => ({ b, type: 'box' })),
      ...this.data.bags.filter((b) => b.table_eq_id === eq.id).map((b) => ({ b, type: 'bag' })),
    ];
    const cols = 3, cw = tw / cols, rows = Math.max(1, Math.floor(td / 0.17)), cd = td / rows, bh = 0.05;
    items.forEach(({ b, type }, i) => {
      const layer = Math.floor(i / (cols * rows)), j = i % (cols * rows);
      const igeo = type === 'box' ? new THREE.BoxGeometry(cw - 0.05, bh, cd - 0.04) : new RoundedBoxGeometry(cw - 0.03, bh, cd - 0.05, 3, 0.02);
      const m = new THREE.Mesh(igeo, new THREE.MeshStandardMaterial({ color: b.color || (type === 'box' ? '#e86aa6' : '#f2b134'), roughness: 0.6, transparent: type === 'bag', opacity: type === 'bag' ? 0.92 : 1 }));
      m.position.set(cx - tw / 2 + cw * ((j % cols) + 0.5), top + bh / 2 + 0.002 + layer * (bh + 0.004), td / 2 - cd * (Math.floor(j / cols) + 0.5));
      m.userData = { type, id: b.id, table: true, eqId: eq.id };
      if (type === 'box') m.add(new THREE.LineSegments(new THREE.EdgesGeometry(igeo), edgeMat));
      g.add(m); picks.push(m);
    });
  }

  // Swing the door on its hinge and fade it out while it is open, so it never hides the shelves.
  poseDoor(f) {
    const k = 1 - (1 - f.open) ** 2;
    f.door.rotation.y = f.doorSign * 1.95 * k;
    const o = 1 - 0.8 * k;
    for (const m of f.doorMats) { m.opacity = o; m.transparent = o < 1; m.depthWrite = o > 0.99; m.needsUpdate = true; }
  }

  buildInterior(f) {
    if (f.interior) return;
    const { eq, dims: { w, d, plinth, ch } } = f;
    const p = this.pal;
    const inner = new THREE.Group();
    const iw = w - 2 * INSUL, ih = ch - 2 * INSUL, idp = d - INSUL - DOOR_T - 0.02;
    const y0 = plinth + INSUL, zBack = -d / 2 + INSUL, zFront = zBack + idp;
    const th = ih / eq.tiers;
    const shelfMat = new THREE.MeshStandardMaterial({ color: 0xb9c2d6, roughness: 0.6, metalness: 0.2 });
    const edgeMat = new THREE.LineBasicMaterial({ color: p.edge });
    for (let t = 1; t < eq.tiers; t++) {
      const s = new THREE.Mesh(new THREE.BoxGeometry(iw, 0.012, idp), shelfMat);
      s.position.set(0, y0 + ih - t * th, zBack + idp / 2);
      inner.add(s);
    }
    const racks = this.data.racks.filter((r) => r.equipment_id === eq.id);
    const boxes = this.data.boxes;
    const sw = iw / eq.slots;
    for (const r of racks) {
      if (r.tier > eq.tiers || r.slot > eq.slots) continue;
      const rw = sw - 0.016, rh = th - 0.03, rd = idp - 0.03;
      const xc = -iw / 2 + sw * (r.slot - 0.5);
      const yb = y0 + ih - r.tier * th + 0.008;
      const col = new THREE.Color(r.color || '#4aa3df');
      const frontMat = new THREE.MeshStandardMaterial({ color: col, roughness: 0.6 });
      const trayMat = new THREE.MeshStandardMaterial({ color: col.clone().lerp(new THREE.Color(0xffffff), 0.45), roughness: 0.8 });
      const dh = rh / r.drawers;
      for (let n = 1; n <= r.drawers; n++) {
        const dg = new THREE.Group();
        const y = yb + rh - n * dh;
        dg.position.set(xc, y, zFront - rd);
        const tag = { type: 'drawer', rackId: r.id, drawer: n, eqId: eq.id };
        const fg = new THREE.BoxGeometry(rw, dh - 0.006, 0.012);
        const front = new THREE.Mesh(fg, frontMat);
        front.position.set(0, dh / 2, rd - 0.006); front.userData = tag;
        front.add(new THREE.LineSegments(new THREE.EdgesGeometry(fg), edgeMat));
        const pull = new THREE.Mesh(new THREE.BoxGeometry(Math.min(0.05, rw * 0.5), 0.012, 0.012), new THREE.MeshStandardMaterial({ color: 0xffffff }));
        pull.position.set(0, 0, 0.012); front.add(pull);
        const tray = new THREE.Mesh(new THREE.BoxGeometry(rw - 0.004, 0.004, rd), trayMat);
        tray.position.set(0, 0.004, rd / 2); tray.userData = { ...tag, tray: true };
        const sideG = new THREE.BoxGeometry(0.003, dh * 0.45, rd);
        for (const sx of [-1, 1]) { const s = new THREE.Mesh(sideG, trayMat); s.position.set(sx * (rw / 2 - 0.003), dh * 0.225, rd / 2); s.userData = tag; dg.add(s); f.innerPicks.push(s); }
        dg.add(front, tray);
        f.innerPicks.push(front, tray);
        const cell = rd / r.depth;
        for (const b of boxes) {
          if (b.rack_id !== r.id || b.drawer !== n || b.pos > r.depth) continue;
          const bgeo = new THREE.BoxGeometry(rw - 0.016, Math.max(0.01, dh - 0.022), cell - 0.01);
          const bm = new THREE.Mesh(bgeo, new THREE.MeshStandardMaterial({ color: b.color || '#e86aa6', roughness: 0.7 }));
          // Position 1 sits at the front of the drawer.
          bm.position.set(0, 0.008 + (dh - 0.022) / 2, rd - cell * (b.pos - 0.5) - 0.012);
          bm.userData = { type: 'box', id: b.id, rackId: r.id, drawer: n };
          bm.add(new THREE.LineSegments(new THREE.EdgesGeometry(bgeo), edgeMat));
          dg.add(bm); f.innerPicks.push(bm);
        }
        dg.userData = { z0: zFront - rd, travel: rd * 0.92, t: 0, want: 0, rd, cell, depth: r.depth };
        f.drawers.set(`${r.id}:${n}`, dg);
        inner.add(dg);
      }
    }
    // Bags lie in the rack places that are still free; those places are also drop targets for bags.
    const cellsOf = {};
    const hidden = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
    for (let t = 1; t <= eq.tiers; t++) {
      const per = Math.max(1, Math.floor(sw / 0.2));
      const cells = [];
      const yb = y0 + ih - t * th;
      for (let sl = 1; sl <= eq.slots; sl++) {
        if (racks.some((r) => r.tier === t && r.slot === sl)) continue;
        const x0 = -iw / 2 + sw * (sl - 1);
        for (let k = 0; k < per; k++) cells.push({ x: x0 + (sw / per) * (k + 0.5), w: sw / per });
        const tag = { type: 'shelf', eqId: eq.id, tier: t };
        const floor = new THREE.Mesh(new THREE.BoxGeometry(sw, 0.004, idp), hidden);
        floor.position.set(x0 + sw / 2, yb + 0.009, zBack + idp / 2); floor.userData = tag;
        const back = new THREE.Mesh(new THREE.BoxGeometry(sw, th, 0.004), hidden);
        back.position.set(x0 + sw / 2, yb + th / 2, zBack + 0.004); back.userData = tag;
        inner.add(floor, back); f.innerPicks.push(floor, back);
      }
      cellsOf[t] = cells.length ? cells : [{ x: 0, w: iw }];
    }
    const bags = this.data.bags.filter((b) => b.equipment_id === eq.id);
    const perTier = {};
    for (const b of bags) {
      if (b.tier > eq.tiers) continue;
      const i = perTier[b.tier] = (perTier[b.tier] || 0) + 1;
      const cells = cellsOf[b.tier], cols = cells.length;
      const cell = cells[(i - 1) % cols], cw = cell.w, layer = Math.floor((i - 1) / cols);
      const bh = Math.min(0.09, th * 0.3);
      const geo = new RoundedBoxGeometry(Math.max(0.05, Math.min(0.3, cw - 0.03)), bh, Math.min(0.3, idp * 0.6), 3, Math.min(0.03, bh / 2.2));
      const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: b.color || '#f2b134', roughness: 0.5, transparent: true, opacity: 0.92 }));
      m.position.set(cell.x, y0 + ih - b.tier * th + 0.012 + bh / 2 + layer * (bh + 0.004), zFront - 0.2);
      m.userData = { type: 'bag', id: b.id, eqId: eq.id, tier: b.tier };
      inner.add(m); f.innerPicks.push(m);
    }
    f.group.add(inner);
    f.interior = inner;
  }

  describe(hit) {
    const d = this.data;
    if (hit.type === 'eq') { const e = d.equipment.find((x) => x.id === hit.id); return e && `${e.name}${e.model ? ` · ${e.model}` : ''}`; }
    if (hit.type === 'drawer') {
      const r = d.racks.find((x) => x.id === hit.rackId);
      const n = d.boxes.filter((b) => b.rack_id === hit.rackId && b.drawer === hit.drawer).length;
      return r && `${r.name} · Drawer ${hit.drawer} (${n}/${r.depth} boxes)`;
    }
    if (hit.type === 'box') { const b = d.boxes.find((x) => x.id === hit.id); return b && `${b.name} · ${b.n} sample${b.n === 1 ? '' : 's'}`; }
    if (hit.type === 'table') { const e = d.equipment.find((x) => x.id === hit.eqId); return e && `Table next to ${e.name}`; }
    if (hit.type === 'bag') { const b = d.bags.find((x) => x.id === hit.id); return b && `Bag: ${b.name} · ${b.n} sample${b.n === 1 ? '' : 's'}`; }
    if (hit.type === 'board') {
      const b = (d.plan.boards || []).find((x) => x.id === hit.id);
      const n = (d.notices || []).filter((x) => x.board_id === hit.id).length;
      return b && `${b.title || 'Notice board'} · ${n} note${n === 1 ? '' : 's'} — click to read or add`;
    }
    return null;
  }

  setRay(e) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(v, this.camera);
  }

  pick(e) { return this.pickHit(e)?.object.userData ?? null; }

  pickHit(e) {
    this.setRay(e);
    const list = this.boardMode === 'hidden' ? [] : [...this.boardParts];
    for (const f of this.freezers.values()) { list.push(...f.picks); if (f.eq.id === this.focusId) list.push(...f.innerPicks); }
    const hits = this.ray.intersectObjects(list, false);
    for (const hit of hits) {
      const u = hit.object.userData;
      // The open freezer's shell must not swallow clicks meant for its contents.
      if (u.type === 'eq' && u.id === this.focusId) continue;
      if (!hit.object.visible) continue;
      return hit;
    }
    return hits.length ? hits[0] : null;
  }

  flyTo(pos, target, instant) {
    if (instant) { this.camera.position.copy(pos); this.controls.target.copy(target); this.controls.update(); return; }
    this.tween = { t: 0, p0: this.camera.position.clone(), t0: this.controls.target.clone(), p1: pos, t1: target };
  }

  overview(instant) {
    this.focusId = null; this.openKeys.clear();
    const plan = this.data.plan, W = plan.w / 100, D = plan.d / 100;
    const span = Math.max(W, D);
    const narrow = this.camera.aspect < 1 ? 1.5 : 1;
    this.flyTo(new THREE.Vector3(W / 2, span * 0.75 * narrow, D + span * 0.7 * narrow), new THREE.Vector3(W / 2, 0.6, D / 2), instant);
  }

  focus(id, instant) {
    const f = this.freezers.get(id);
    if (!f) return;
    this.focusId = id; this.openKeys.clear();
    this.buildInterior(f);
    const { w, d, hgt } = f.dims;
    const fov = THREE.MathUtils.degToRad(this.camera.fov / 2);
    const distV = (hgt * 0.62) / Math.tan(fov);
    // Keep the side table (if any) in the picture.
    const side = f.eq.side_table ? (f.eq.side_table === 'left' ? -1 : 1) : 0;
    const span = w + (side ? TABLE_W + 0.06 : 0), cx = side * (TABLE_W + 0.06) / 2;
    const distH = (span * 0.75) / (Math.tan(fov) * Math.max(0.35, this.camera.aspect));
    const dist = Math.max(distV, distH) + d / 2;
    const target = f.group.localToWorld(new THREE.Vector3(cx, hgt * 0.5, 0));
    const pos = f.group.localToWorld(new THREE.Vector3(cx + w * 0.25, hgt * 0.62, dist));
    this.flyTo(pos, target, instant);
  }

  // Any number of drawers can be pulled out at once; `keys` are "rackId:drawer" strings.
  setOpenDrawers(keys) { this.openKeys = new Set(keys); }

  // One extra drawer can be held open while a box is dragged over it in the side panel ("rackId:drawer", or null).
  setAutoDrawer(key) { this.panelKey = key || null; }

  frame() {
    const dt = Math.min(0.05, this.clock.getDelta());
    if (this.tween) {
      const tw = this.tween;
      tw.t = Math.min(1, tw.t + dt / 0.7);
      const k = tw.t < 0.5 ? 2 * tw.t * tw.t : 1 - (-2 * tw.t + 2) ** 2 / 2;
      this.camera.position.lerpVectors(tw.p0, tw.p1, k);
      this.controls.target.lerpVectors(tw.t0, tw.t1, k);
      if (tw.t >= 1) this.tween = null;
    }
    if (this.drag?.active && (this.hoverKey ?? null) !== (this.autoKey ?? null) && performance.now() - this.hoverAt > (this.hoverKey ? 220 : 350)) this.autoKey = this.hoverKey;
    for (const f of this.freezers.values()) {
      const want = f.eq.id === this.focusId ? 1 : 0;
      if (f.open !== want) {
        f.open += Math.sign(want - f.open) * Math.min(Math.abs(want - f.open), dt / 0.6);
        this.poseDoor(f);
      }
      if (f.interior) {
        for (const [key, dg] of f.drawers) {
          const u = dg.userData;
          u.want = f.eq.id === this.focusId && (this.openKeys.has(key) || key === this.autoKey || key === this.panelKey) ? 1 : 0;
          if (u.t !== u.want) {
            u.t += Math.sign(u.want - u.t) * Math.min(Math.abs(u.want - u.t), dt / 0.35);
            dg.position.z = u.z0 + u.travel * (1 - (1 - u.t) ** 2);
          }
        }
      }
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.renderer.setAnimationLoop(null);
    this.ro.disconnect();
    window.removeEventListener('mat-theme', this._theme);
    this.controls.dispose();
    disposeTree(this.world);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
