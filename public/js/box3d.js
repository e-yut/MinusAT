import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { BOX_KINDS, rowLetter, cellPos, posCell } from './shared.js';
import { disposeTree, setCameraButtons } from './scene3d.js';

function textTexture(text, fg) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = fg; ctx.font = `bold ${text.length > 2 ? 26 : 34}px system-ui, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, 32, 34);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const lum = (hex) => { const c = new THREE.Color(hex); return 0.299 * c.r + 0.587 * c.g + 0.114 * c.b; };

// Small interactive 3D model of one sample box. onPick(pos) gets the 0-based position.
export class Box3D {
  // Default camera: elevation in degrees (90 = straight down) and turn around the box (0 = square on).
  static TILT = 80;       // slide boxes
  static VIAL_TILT = 68;  // vial boxes: near top-down with a little perspective
  static VIAL_TURN = 7;

  constructor(container, { box, onPick, onMove }) {
    this.container = container; this.box = box; this.onPick = onPick || (() => {});
    this.onMove = onMove || (() => {}); this.moveMode = false; this.vials = new Map();
    const k = BOX_KINDS[box.kind];
    this.rows = k.rows; this.cols = k.cols; this.slides = !!k.numeric;
    // Slides lie across the box and are stacked front to back (portrait); vials sit in a square grid.
    this.px = this.slides ? 3.2 : 1; this.pz = this.slides ? 0.42 : 1;
    this.W = this.cols * this.px; this.D = this.rows * this.pz;
    // Footprint including the rim labels, used to frame the default view.
    const lab = 0.35 + 1.1, edge = 0.35 + 0.15;
    this.bounds = this.slides
      ? { x0: -this.W / 2 - lab - 0.3, x1: this.W / 2 + (this.cols > 1 ? lab + 0.3 : edge), z0: -this.D / 2 - edge, z1: this.D / 2 + edge }
      : { x0: -this.W / 2 - lab, x1: this.W / 2 + edge, z0: -this.D / 2 - edge, z1: this.D / 2 + lab };
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    container.append(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    setCameraButtons(this.controls);
    this.controls.maxPolarAngle = Math.PI / 2 - 0.05;
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8892b0, 1.7));
    const sun = new THREE.DirectionalLight(0xffffff, 1.5); sun.position.set(4, 10, 6); this.scene.add(sun);
    this.world = new THREE.Group(); this.scene.add(this.world);
    this.ray = new THREE.Raycaster();
    this.plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -1);
    this.samples = []; this.sel = null;

    const el = this.renderer.domElement;
    let down = null, drag = null;
    const point = (e) => {
      const r = el.getBoundingClientRect();
      this.ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera);
      return this.ray.ray.intersectPlane(this.plane, new THREE.Vector3());
    };
    const cellAt = (p) => {
      if (!p) return null;
      const c = Math.floor((p.x + this.W / 2) / this.px), rw = Math.floor((p.z + this.D / 2) / this.pz);
      return c >= 0 && c < this.cols && rw >= 0 && rw < this.rows ? cellPos(this.box.kind, rw, c) : null;
    };
    el.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (!e.isPrimary) { down = null; return; }
      down = { x: e.clientX, y: e.clientY };
      drag = null;
      if (!this.moveMode) return;
      const pos = cellAt(point(e));
      const g = pos != null ? this.vials.get(pos) : null;
      if (g) { drag = { pos, g, home: g.position.clone(), active: false }; try { el.setPointerCapture(e.pointerId); } catch { /* not capturable */ } }
    });
    el.addEventListener('pointermove', (e) => {
      if (!drag || !down) return;
      if (!drag.active && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6) return;
      drag.active = true; el.style.cursor = 'grabbing';
      const p = point(e);
      if (p) drag.g.position.set(p.x, drag.home.y + 0.6, p.z);
    });
    el.addEventListener('pointercancel', () => { if (drag) drag.g.position.copy(drag.home); drag = null; down = null; el.style.cursor = ''; });
    el.addEventListener('pointerup', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const d = drag; drag = null; el.style.cursor = '';
      if (d?.active) {
        down = null;
        d.g.position.copy(d.home);
        const to = cellAt(point(e));
        if (to != null && to !== d.pos) this.onMove(d.pos, to);
        return;
      }
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) { down = null; return; }
      down = null;
      const pos = cellAt(point(e));
      if (pos != null) this.onPick(pos);
    });
    this._theme = () => this.applyTheme();
    window.addEventListener('mat-theme', this._theme);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.resize(); this.applyTheme();
    this.userMoved = false;
    this.controls.addEventListener('start', () => { this.userMoved = true; });
    this.fit();
    this.renderer.setAnimationLoop(() => { this.controls.update(); this.renderer.render(this.scene, this.camera); });
  }

  resize() {
    const w = this.container.clientWidth || 300, hgt = this.container.clientHeight || 300;
    this.renderer.setSize(w, hgt, false);
    this.camera.aspect = w / hgt; this.camera.updateProjectionMatrix();
    if (this.userMoved === false) this.fit();
  }

  // Default view: the whole box with its labels, seen from above and filling the stage.
  fit() {
    const b = this.bounds, span = Math.max(this.W, this.D);
    const el = THREE.MathUtils.degToRad(this.slides ? Box3D.TILT : Box3D.VIAL_TILT);
    const az = THREE.MathUtils.degToRad(this.slides ? 0 : Box3D.VIAL_TURN);
    const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    const target = new THREE.Vector3((b.x0 + b.x1) / 2, 0.4, (b.z0 + b.z1) / 2);
    this.controls.minDistance = 0; this.controls.maxDistance = Infinity;
    this.camera.far = 2000; this.camera.updateProjectionMatrix();
    const place = (dist) => { this.camera.position.copy(target).addScaledVector(dir, dist); this.camera.lookAt(target); };
    const extent = () => { let x = 0, y = 0; for (const [cx, cy] of this.corners()) { x = Math.max(x, Math.abs(cx)); y = Math.max(y, Math.abs(cy)); } return [x, y]; };
    // Smallest distance at which everything is inside the frame.
    let lo = 1.5, hi = span * 12 + 20;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2; place(mid);
      if (Math.max(...extent()) > 0.97) lo = mid; else hi = mid;
    }
    // The tilt makes the near edge look bigger; slide the aim point so the box sits in the middle of the frame.
    for (let i = 0; i < 3; i++) {
      place(hi);
      let ymin = 9, ymax = -9; for (const [, cy] of this.corners()) { ymin = Math.min(ymin, cy); ymax = Math.max(ymax, cy); }
      const t = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
      target.addScaledVector(new THREE.Vector3(-Math.sin(az), 0, -Math.cos(az)), ((ymin + ymax) / 2) * hi * t / Math.sin(el));
      lo = 1.5; let h2 = hi * 1.5;
      for (let j = 0; j < 40; j++) { const mid = (lo + h2) / 2; place(mid); if (Math.max(...extent()) > 0.97) lo = mid; else h2 = mid; }
      hi = h2;
    }
    place(hi);
    this.controls.target.copy(target);
    this.controls.minDistance = span * 0.4; this.controls.maxDistance = Math.max(span * 4, hi * 1.6);
    this.camera.far = Math.max(200, hi * 4); this.camera.updateProjectionMatrix();
    this.controls.update();
  }

  applyTheme() {
    const v = getComputedStyle(document.documentElement);
    this.scene.background = new THREE.Color(v.getPropertyValue('--scene').trim() || '#dfe7f3');
    this.fg = v.getPropertyValue('--text').trim() || '#17203a';
    this.build();
  }

  update(samples, sel) { this.samples = samples; this.sel = sel; this.build(); }

  // Move mode: the camera stays put and dragging a vial moves it to another position.
  setMoveMode(on) { this.moveMode = !!on; this.controls.enabled = !this.moveMode; }

  build() {
    disposeTree(this.world); this.world.clear(); this.vials.clear();
    const { W, D, px, pz, rows, cols } = this;
    const color = new THREE.Color(this.box.color || '#f29bb7');
    const rim = 0.35, H = 1;
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.75 });
    const base = new THREE.Mesh(new RoundedBoxGeometry(W + rim * 2, 0.18, D + rim * 2, 3, 0.08), mat);
    base.position.y = 0.09; this.world.add(base);
    const wall = (w, d, x, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, H, d), mat); m.position.set(x, H / 2, z); this.world.add(m); };
    wall(W + rim * 2, rim * 0.5, 0, -D / 2 - rim * 0.75); wall(W + rim * 2, rim * 0.5, 0, D / 2 + rim * 0.75);
    wall(rim * 0.5, D + rim, -W / 2 - rim * 0.75, 0); wall(rim * 0.5, D + rim, W / 2 + rim * 0.75, 0);

    // dividers
    const dm = new THREE.MeshStandardMaterial({ color: color.clone().lerp(new THREE.Color(0xffffff), 0.45), roughness: 0.9 });
    const dh = this.slides ? 0.3 : 0.6, ch = this.slides ? 0.9 : dh;
    const zLines = new THREE.BoxGeometry(W, dh, 0.04), xLines = new THREE.BoxGeometry(this.slides ? 0.12 : 0.04, ch, D);
    for (let r = 1; r < rows; r++) { const m = new THREE.Mesh(zLines, dm); m.position.set(0, dh / 2 + 0.18, -D / 2 + r * pz); this.world.add(m); }
    for (let c = 1; c < cols; c++) { const m = new THREE.Mesh(xLines, dm); m.position.set(-W / 2 + c * px, ch / 2 + 0.18, 0); this.world.add(m); }

    // rim labels
    const flat = (text, x, z, size) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map: textTexture(text, this.fg), transparent: true, depthWrite: false }));
      m.rotation.x = -Math.PI / 2; m.position.set(x, 0.02, z); this.world.add(m);
    };
    if (!this.slides) {
      for (let r = 0; r < rows; r++) flat(rowLetter(r), -W / 2 - rim - 0.6, -D / 2 + (r + 0.5) * pz, 0.8);
      for (let c = 0; c < cols; c++) flat(String(c + 1), -W / 2 + (c + 0.5) * px, D / 2 + rim + 0.6, 0.8);
    } else {
      // Portrait slide box: numbers run down each column; every fifth slot is labelled beside the box.
      for (let c = 0; c < cols; c++) {
        if (c > 0 && c < cols - 1) continue;
        const x = c === 0 ? -W / 2 - rim - 0.75 : W / 2 + rim + 0.75;
        for (let r = 0; r < rows; r++) if (r === 0 || (r + 1) % 5 === 0) flat(String(cellPos(this.box.kind, r, c) + 1), x, -D / 2 + (r + 0.5) * pz, 1);
      }
    }

    const bodyGeo = this.slides ? new THREE.BoxGeometry(px * 0.86, 0.9, 0.1) : new THREE.CylinderGeometry(0.33, 0.3, 0.95, 20);
    const capGeo = this.slides ? new THREE.BoxGeometry(px * 0.86, 0.22, 0.14) : new THREE.CylinderGeometry(0.37, 0.37, 0.3, 20);
    const topGeo = new THREE.CircleGeometry(0.34, 20);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xf4f7ff, roughness: 0.35, transparent: true, opacity: 0.85 });
    for (const s of this.samples) {
      if (s.pos == null) continue;
      const { r, c } = posCell(this.box.kind, s.pos);
      const x = -W / 2 + (c + 0.5) * px, z = -D / 2 + (r + 0.5) * pz;
      const out = s.status === 'out';
      const capColor = s.group_color || '#8a94ad';
      const g = new THREE.Group(); g.position.set(x, 0.18, z);
      const body = new THREE.Mesh(bodyGeo, out ? new THREE.MeshStandardMaterial({ color: 0xf4f7ff, transparent: true, opacity: 0.25 }) : bodyMat);
      body.position.y = 0.475; g.add(body);
      const cap = new THREE.Mesh(capGeo, new THREE.MeshStandardMaterial({ color: capColor, roughness: 0.5, transparent: out, opacity: out ? 0.35 : 1 }));
      cap.position.y = this.slides ? 0.95 : 1.1; g.add(cap);
      if (!this.slides) {
        const top = new THREE.Mesh(topGeo, new THREE.MeshBasicMaterial({ map: textTexture(String(s.pos + 1), lum(capColor) > 0.6 ? '#101830' : '#ffffff'), transparent: true, depthWrite: false, opacity: out ? 0.5 : 1 }));
        top.rotation.x = -Math.PI / 2; top.position.y = 1.256; g.add(top);
      }
      if (this.sel === s.pos) g.position.y += 0.45;
      this.world.add(g); this.vials.set(s.pos, g);
    }
    if (this.sel != null) {
      const { r, c } = posCell(this.box.kind, this.sel);
      const ring = new THREE.Mesh(new THREE.BoxGeometry(px * 0.98, 0.05, pz * 0.98), new THREE.MeshBasicMaterial({ color: 0x1e6fe0, transparent: true, opacity: 0.55 }));
      ring.position.set(-W / 2 + (c + 0.5) * px, 0.21, -D / 2 + (r + 0.5) * pz); this.world.add(ring);
    }
  }

  // Corners of the box (incl. labels) in normalised screen coordinates; all within ±1 when fully visible.
  corners() {
    const b = this.bounds, out = [];
    this.camera.updateMatrixWorld();
    for (const x of [b.x0, b.x1]) for (const z of [b.z0, b.z1]) for (const y of [0, 1.3]) {
      const v = new THREE.Vector3(x, y, z).project(this.camera);
      out.push([v.x, v.y]);
    }
    return out;
  }

  dispose() {
    this.renderer.setAnimationLoop(null); this.ro.disconnect();
    window.removeEventListener('mat-theme', this._theme);
    this.controls.dispose(); disposeTree(this.world); this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
