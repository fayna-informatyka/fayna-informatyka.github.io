// brick-library.js — бібліотека 3D-деталей конструктора (Three.js r160)
// Усі деталі створюються програмно з геометрії Three.js. Без зображень і брендів.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// ---------- Константи ----------
export const BRICK_H = 1.2;          // висота однієї цегли (world units)
export const UNIT = BRICK_H / 3;     // одна «третина» цегли; пластина = 1 UNIT
const STUD_H = 0.18;

export const PALETTE = [
  0xe53935, 0xfb8c00, 0xfdd835, 0x43a047,
  0x29b6f6, 0x1e88e5, 0x8e24aa, 0xf06292,
  0x6d4c41, 0xffffff, 0x9e9e9e, 0x212121,
];

export const CATEGORIES = [
  { id: 'base', name: 'Базові блоки' },
  { id: 'special', name: 'Спеціальні деталі' },
  { id: 'build', name: 'Будівництво' },
  { id: 'nature', name: 'Природа' },
  { id: 'transport', name: 'Транспорт' },
  { id: 'deco', name: 'Декор' },
];

// Спільна геометрія шипів (не видаляється, тому не диспоузиться)
const STUD_GEO = new THREE.CylinderGeometry(0.3, 0.31, STUD_H, 24);

const ACC = {
  glass: 0x90caf9, black: 0x212121, gold: 0xffd54f, pink: 0xf06292,
  skin: 0xffcc80, green: 0x43a047, lgreen: 0x66bb6a, dgreen: 0x2e7d32,
  brown: 0x6d4c41, gray: 0x9e9e9e, dgray: 0x616161, blue: 0x1e88e5,
  orange: 0xfb8c00, red: 0xe53935, yellow: 0xfdd835, white: 0xffffff,
  sand: 0xffe082,
};

// ---------- Матеріали ----------
function mat(color, o = {}) {
  const transparent = o.opacity !== undefined && o.opacity < 1;
  return new THREE.MeshPhysicalMaterial({
    color,
    roughness: o.roughness ?? 0.35,
    clearcoat: o.clearcoat ?? 0.5,
    clearcoatRoughness: 0.2,
    transparent,
    opacity: o.opacity ?? 1,
    depthWrite: !transparent,
  });
}

// ---------- Допоміжні функції геометрії ----------
// Клітинки шипів для прямокутника w×d (координати центрів, footprint з центром у нулі)
function cells(w, d, keep = () => true) {
  const out = [];
  for (let i = 0; i < w; i++) for (let j = 0; j < d; j++) {
    const x = -w / 2 + i + 0.5, z = -d / 2 + j + 0.5;
    if (keep(x, z)) out.push([x, z]);
  }
  return out;
}
const CELLS4 = [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]];

// Розвертає порядок вершин трикутників (потрібно після дзеркального перетворення)
function fixWinding(g) {
  if (g.index) return g;
  const swap = (attr) => {
    if (!attr) return;
    const a = attr.array, s = attr.itemSize;
    for (let i = 0; i + 2 < attr.count; i += 3) {
      for (let k = 0; k < s; k++) {
        const t = a[(i + 1) * s + k];
        a[(i + 1) * s + k] = a[(i + 2) * s + k];
        a[(i + 2) * s + k] = t;
      }
    }
    attr.needsUpdate = true;
  };
  swap(g.attributes.position);
  swap(g.attributes.normal);
  swap(g.attributes.uv);
  return g;
}

// Полігон у плані (x, z) висотою H; результат стоїть на y = 0
function planPoly(pts, H) {
  const s = new THREE.Shape();
  pts.forEach(([x, z], i) => (i ? s.lineTo(x, -z) : s.moveTo(x, -z)));
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: H, bevelEnabled: false, curveSegments: 12 });
  g.rotateX(-Math.PI / 2);
  return g;
}

// Профіль (глибина, висота) витягнутий по ширині width
function profileX(pts, width) {
  const s = new THREE.Shape();
  pts.forEach(([a, b], i) => (i ? s.lineTo(a, b) : s.moveTo(a, b)));
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: width, bevelEnabled: false, curveSegments: 8 });
  // x→z (глибина), y→y, витягування→x (ширина)
  g.applyMatrix4(new THREE.Matrix4().set(
    0, 0, 1, 0,
    0, 1, 0, 0,
    1, 0, 0, 0,
    0, 0, 0, 1
  ));
  return fixWinding(g);
}

// ---------- Будівник деталі ----------
// Кожна деталь — група з мешів. Меші без власного кольору (role: main) перефарбовуються,
// а меші з кольором (accent) — ні (скло, дерева тощо).
class Builder {
  constructor(color) {
    this.c = color;
    this.root = new THREE.Group();
  }

  put(geo, x = 0, y = 0, z = 0, o = {}) {
    const m = new THREE.Mesh(geo, mat(o.color ?? this.c, o));
    if (o.shade) m.material.color.multiplyScalar(o.shade);
    m.position.set(x, y, z);
    m.rotation.set(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0);
    if (o.s) m.scale.set(o.s[0], o.s[1], o.s[2]);
    m.castShadow = true;
    m.receiveShadow = true;
    m.userData.main = o.color === undefined;
    m.userData.shade = o.shade ?? 1;
    this.root.add(m);
    return m;
  }

  box(w, h, d, x, y, z, o = {}) {
    const r = Math.max(0.01, Math.min(o.r ?? 0.05, Math.min(w, h, d) / 2 - 0.005));
    return this.put(new RoundedBoxGeometry(w, h, d, 2, r), x, y, z, o);
  }

  cyl(rt, rb, h, x, y, z, o = {}) {
    return this.put(new THREE.CylinderGeometry(rt, rb, h, 28), x, y, z, o);
  }

  sph(r, x, y, z, o = {}) {
    return this.put(new THREE.SphereGeometry(r, 20, 14), x, y, z, o);
  }

  cone(r, h, x, y, z, o = {}) {
    return this.put(new THREE.ConeGeometry(r, h, 24), x, y, z, o);
  }

  // Шипи зверху: список [x, z], y — рівень верхньої поверхні
  studs(list, y, o = {}) {
    for (const [x, z] of list) this.put(STUD_GEO, x, y + STUD_H / 2, z, o);
  }

  // Центруємо деталь по X/Z і ставимо її на y = 0
  done() {
    const box = new THREE.Box3().setFromObject(this.root);
    const c = box.getCenter(new THREE.Vector3());
    for (const ch of this.root.children) {
      ch.position.x -= c.x;
      ch.position.z -= c.z;
      ch.position.y -= box.min.y;
    }
    return this.root;
  }
}

// ---------- Генератори: базові блоки ----------
const brick = (w, d, hs, r = 0.05) => (P) => {
  const H = hs * UNIT;
  P.box(w - 0.04, H, d - 0.04, 0, H / 2, 0, { r });
  P.studs(cells(w, d), H);
};

// ---------- Генератори: спеціальні деталі ----------
const corner = (P) => {
  const H = 3 * UNIT;
  P.box(2 - 0.04, H, 1 - 0.04, 0, H / 2, -0.5);
  P.box(1 - 0.04, H, 1 - 0.04, -0.5, H / 2, 0.5);
  P.studs([[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5]], H);
};

const triangle = (P) => {
  const H = 3 * UNIT;
  P.put(planPoly([[-1, -1], [1, -1], [-1, 1]], H));
  P.studs([[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5]], H);
};

// Схил: низький перед, високий зад; шипи на задній частині
const slope = (w, d) => (P) => {
  const H = BRICK_H;
  const g = profileX([[0, 0], [d, 0], [d, H], [0, H * 0.33]], w);
  g.translate(-w / 2, 0, -d / 2);
  P.put(g);
  const z = d / 2 - 0.5;
  const y = H * 0.33 + H * 0.67 * ((d - 0.5) / d);
  for (let i = 0; i < w; i++) P.studs([[-w / 2 + i + 0.5, z]], y);
};

// Двосхилий дах: профіль-трапеція з коньком; шипів на нахилах немає
const gable = (w, d) => (P) => {
  const H = BRICK_H;
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.lineTo(w, 0);
  s.lineTo(w, H * 0.5);
  s.lineTo(w / 2, H);
  s.lineTo(0, H * 0.5);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false });
  g.translate(-w / 2, 0, -d / 2);
  P.put(g);
};

// Арка 4×1: отвір по центру з півкруглим верхом
const arch = (w, d, hs) => (P) => {
  const H = hs * UNIT, Y0 = BRICK_H, R = 1.0;
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.lineTo(w, 0);
  s.lineTo(w, H);
  s.lineTo(0, H);
  s.closePath();
  const hole = new THREE.Path();
  hole.moveTo(w / 2 - R, 0);
  hole.lineTo(w / 2 - R, Y0);
  hole.absarc(w / 2, Y0, R, Math.PI, 0, true);
  hole.lineTo(w / 2 + R, 0);
  hole.closePath();
  s.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false, curveSegments: 24 });
  g.translate(-w / 2, 0, -d / 2);
  P.put(g);
  P.studs(cells(w, d), H);
};

// Колона / циліндр
const round = (r, hs, list) => (P) => {
  const H = hs * UNIT;
  P.cyl(r, r, H, 0, H / 2, 0);
  P.studs(list, H);
};

// Напівкруг 4×2: округла сторона спереду, плоска ззаду
const halfRound = (P) => {
  const H = BRICK_H;
  const s = new THREE.Shape();
  s.moveTo(-2, 0);
  s.lineTo(2, 0);
  s.absarc(0, 0, 2, 0, Math.PI, false);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: H, bevelEnabled: false, curveSegments: 32 });
  g.rotateX(-Math.PI / 2);
  g.translate(0, 0, 1);
  P.put(g);
  P.studs([[-1.5, 0.5], [-0.5, 0.5], [0.5, 0.5], [1.5, 0.5], [-0.5, -0.5], [0.5, -0.5]], H);
};

// Сходинка 2×4: низький перед, високий зад
const step = (P) => {
  const B = BRICK_H;
  const g = profileX([[0, 0], [4, 0], [4, 2 * B], [2, 2 * B], [2, B], [0, B]], 2);
  g.translate(-1, 0, -2);
  P.put(g);
  P.studs([[-0.5, -1.5], [0.5, -1.5], [-0.5, -0.5], [0.5, -0.5]], B);
  P.studs([[-0.5, 0.5], [0.5, 0.5], [-0.5, 1.5], [0.5, 1.5]], 2 * B);
};

// ---------- Генератори: будівництво ----------
const windowPart = (hs) => (P) => {
  const H = hs * UNIT;
  P.box(2 - 0.04, H, 1 - 0.04, 0, H / 2, 0);
  P.box(1.5, H - 0.4, 0.04, 0, H / 2, 0.52, { color: ACC.glass, roughness: 0.05, clearcoat: 1, opacity: 0.7 });
  P.box(0.12, H - 0.4, 0.1, 0, H / 2, 0.52);
  P.studs(cells(2, 1), H);
};

const door = (P) => {
  const H = 6 * UNIT;
  P.box(2 - 0.04, H, 1 - 0.04, 0, H / 2, 0);
  P.box(1.1, H * 0.36, 0.06, 0, H * 0.25, 0.5, { shade: 0.85 });
  P.box(1.1, H * 0.36, 0.06, 0, H * 0.7, 0.5, { shade: 0.85 });
  P.sph(0.09, 0.4, H * 0.45, 0.6, { color: ACC.gold, clearcoat: 1, roughness: 0.2 });
  P.studs(cells(2, 1), H);
};

const chimney = (P) => {
  const H = 11 * UNIT;
  P.box(0.96, H, 0.96, 0, H / 2, 0);
  P.box(1.12, UNIT, 1.12, 0, H + UNIT / 2, 0, { color: ACC.dgray, r: 0.03 });
  P.studs([[0, 0]], H + UNIT, { color: ACC.dgray });
};

const fence = (P) => {
  const H = 6 * UNIT;
  P.box(3.9, 0.2, 0.25, 0, 0.6, 0);
  P.box(3.9, 0.2, 0.25, 0, 1.6, 0);
  for (const x of [-1.5, -0.5, 0.5, 1.5]) {
    P.box(0.6, H, 0.25, x, H / 2, 0);
    P.studs([[x, 0]], H);
  }
};

const balcony = (P) => {
  const B = BRICK_H;
  P.box(4 - 0.04, B, 2 - 0.04, 0, B / 2, 0);
  P.studs([[-1.5, -0.5], [-0.5, -0.5], [0.5, -0.5], [1.5, -0.5]], B);
  const RH = 2.4 - B;
  for (let k = 0; k < 9; k++) P.box(0.1, RH, 0.1, -1.6 + k * 0.4, B + RH / 2, 0.8);
  P.box(3.6, 0.12, 0.14, 0, 2.4 - 0.06, 0.8);
};

const stairs = (P) => {
  const B = BRICK_H;
  for (let k = 0; k < 3; k++) {
    const H = (k + 1) * B, z = -1 + k;
    P.box(2 - 0.04, H, 1 - 0.04, 0, H / 2, z);
    P.studs([[-0.5, z], [0.5, z]], H);
  }
};

// ---------- Генератори: природа ----------
const tree = (P) => {
  P.box(2 - 0.04, UNIT, 2 - 0.04, 0, UNIT / 2, 0, { color: ACC.lgreen });
  P.studs(cells(2, 2), UNIT, { color: ACC.lgreen });
  P.cyl(0.2, 0.28, 2.4, 0, UNIT + 1.2, 0, { color: ACC.brown });
  P.sph(0.9, 0, 2.5, 0);
  P.sph(0.65, 0.45, 2.1, 0.3, { shade: 0.9 });
  P.sph(0.6, -0.45, 2.15, -0.3, { shade: 0.85 });
  P.sph(0.55, 0.1, 2.95, -0.25);
};

const bush = (P) => {
  P.box(2 - 0.04, UNIT, 2 - 0.04, 0, UNIT / 2, 0, { color: ACC.dgreen });
  P.studs(cells(2, 2), UNIT, { color: ACC.dgreen });
  P.sph(0.6, 0, UNIT + 0.45, 0);
  P.sph(0.5, -0.5, UNIT + 0.4, 0.45);
  P.sph(0.5, 0.55, UNIT + 0.35, -0.4, { shade: 0.9 });
  P.sph(0.45, -0.45, UNIT + 0.3, -0.5, { shade: 1.1 });
};

const flower = (P) => {
  P.box(1 - 0.04, UNIT, 1 - 0.04, 0, UNIT / 2, 0, { color: ACC.green });
  P.studs([[0, 0]], UNIT, { color: ACC.green });
  P.cyl(0.05, 0.05, 1.3, 0, UNIT + 0.65, 0, { color: ACC.green });
  P.sph(0.2, 0.2, UNIT + 0.5, 0, { color: ACC.green, s: [1.3, 0.35, 0.7] });
  const hy = UNIT + 1.3;
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    P.sph(0.2, Math.cos(a) * 0.22, hy + 0.1, Math.sin(a) * 0.22);
  }
  P.sph(0.16, 0, hy + 0.12, 0, { color: ACC.gold });
};

const grass = (P) => {
  P.box(2 - 0.04, UNIT, 2 - 0.04, 0, UNIT / 2, 0);
  P.studs(cells(2, 2), UNIT);
  for (let k = 0; k < 14; k++) {
    const a = k * 2.399;                       // «золотий кут» — рівномірний розподіл
    const r = 0.2 + 0.5 * (((k * 37) % 10) / 10);
    const h = 0.45 + ((k * 13) % 5) * 0.05;
    P.cone(0.05, h, Math.cos(a) * r, UNIT + h / 2, Math.sin(a) * r,
      { color: ACC.lgreen, rx: ((k % 3) - 1) * 0.2, rz: (((k * 7) % 3) - 1) * 0.2 });
  }
};

const rock = (P) => {
  P.put(new THREE.IcosahedronGeometry(0.6, 1), 0, 0.5, 0, { s: [1.25, 0.85, 1.05] });
};

const palm = (P) => {
  P.box(2 - 0.04, UNIT, 2 - 0.04, 0, UNIT / 2, 0, { color: ACC.sand });
  P.studs(cells(2, 2), UNIT, { color: ACC.sand });
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, UNIT, 0),
    new THREE.Vector3(0.1, 1.8, 0.1),
    new THREE.Vector3(0.35, 3.0, 0.2),
  ]);
  P.put(new THREE.TubeGeometry(curve, 16, 0.12, 8), 0, 0, 0, { color: ACC.brown });
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    const dx = Math.cos(a), dz = Math.sin(a);
    P.cone(0.18, 1.6, 0.35 + dx * 0.7, 2.85, 0.2 + dz * 0.7, { rz: Math.PI / 2, ry: -a });
  }
};

const spruce = (P) => {
  P.box(2 - 0.04, UNIT, 2 - 0.04, 0, UNIT / 2, 0, { color: ACC.brown });
  P.studs(cells(2, 2), UNIT, { color: ACC.brown });
  P.cyl(0.14, 0.16, 0.9, 0, UNIT + 0.45, 0, { color: ACC.brown });
  P.cone(1.0, 1.1, 0, 0.95, 0);
  P.cone(0.76, 1.1, 0, 1.75, 0);
  P.cone(0.5, 1.0, 0, 2.5, 0);
};

// ---------- Генератори: транспорт ----------
const wheel = (P) => {
  const H = BRICK_H;
  P.cyl(0.95, 0.95, H - 0.2, 0, (H - 0.2) / 2, 0, { color: ACC.black });
  P.cyl(0.5, 0.5, H, 0, H / 2, 0);
  P.studs([[0, 0]], H);
};

const car = (P) => {
  const B = BRICK_H;
  P.box(2 - 0.04, B, 4 - 0.04, 0, B / 2, 0);
  P.studs([[-0.5, -1.5], [0.5, -1.5], [-0.5, 1.5], [0.5, 1.5]], B);
  P.box(1.6, B, 1.6, 0, B + B / 2, -0.3);
  P.studs([[-0.4, -0.3], [0.4, -0.3]], 2 * B);
  P.box(1.3, 0.6, 0.04, 0, B + B / 2, 0.5, { color: ACC.glass, roughness: 0.05, clearcoat: 1, opacity: 0.75 });
  for (const x of [-1.02, 1.02]) for (const z of [-1.2, 1.2]) {
    P.cyl(0.55, 0.55, 0.4, x, 0.55, z, { color: ACC.black, rz: Math.PI / 2 });
  }
};

const plane = (P) => {
  P.cyl(0.45, 0.45, 5.6, 0, 0.95, 0, { rz: Math.PI / 2 });
  P.sph(0.45, 2.8, 0.95, 0);
  P.box(1.4, 0.1, 3.8, 0, 0.95, 0);
  for (const x of [-0.35, 0.35]) for (const z of [-1.5, 1.5]) P.studs([[x, z]], 1.0);
  P.box(0.08, 0.9, 0.8, -2.5, 1.4, 0);
  P.box(0.9, 0.08, 1.8, -2.5, 1.2, 0);
  P.sph(0.3, 0.9, 1.25, 0, { color: ACC.glass, opacity: 0.8 });
};

const ship = (P) => {
  P.put(planPoly([[-3, -1.5], [3, -1.5], [2.4, 1.5], [-2.4, 1.5]], 0.9));
  P.box(5.6, 0.12, 2.6, 0, 0.96, 0);
  for (const x of [-2, -1, 1, 2]) for (const z of [-0.5, 0.5]) P.studs([[x, z]], 1.02);
  P.box(1.2, 1.2, 1.0, 0, 1.62, 0);
  P.studs([[-0.3, 0], [0.3, 0]], 2.22);
  P.box(0.9, 0.4, 0.04, 0, 1.82, 0.5, { color: ACC.glass, opacity: 0.75, roughness: 0.05, clearcoat: 1 });
};

const rocket = (P) => {
  P.box(2 - 0.04, UNIT, 2 - 0.04, 0, UNIT / 2, 0, { color: ACC.gray });
  P.studs(cells(2, 2), UNIT, { color: ACC.gray });
  P.cyl(0.6, 0.6, 2.6, 0, UNIT + 1.3, 0);
  P.cone(0.6, 1.0, 0, 3.5, 0, { color: ACC.red });
  P.sph(0.2, 0, 2.2, 0.58, { color: ACC.glass, s: [1, 1, 0.5], opacity: 0.85 });
  for (let k = 0; k < 3; k++) {
    const a = (k * 2 * Math.PI) / 3;
    P.box(0.12, 1.0, 0.7, Math.sin(a) * 0.62, UNIT + 0.5, Math.cos(a) * 0.62, { ry: a, color: ACC.red });
  }
};

// ---------- Генератори: декор ----------
const star = (P) => {
  const pts = [];
  for (let k = 0; k < 10; k++) {
    const r = k % 2 ? 0.42 : 0.95;
    const a = Math.PI / 2 + (k * Math.PI) / 5;
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  P.put(planPoly(pts, UNIT));
  P.studs([[0, 0]], UNIT);
};

const heart = (P) => {
  const pts = [];
  for (let k = 0; k < 40; k++) {
    const t = (k / 40) * Math.PI * 2;
    const x = 16 * Math.sin(t) ** 3;
    const z = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    pts.push([x * 0.05, z * 0.05 + 0.3]);
  }
  P.put(planPoly(pts, UNIT));
  P.studs([[0, 0]], UNIT);
};

const sun = (P) => {
  P.cyl(1.1, 1.1, UNIT, 0, UNIT / 2, 0);
  P.studs([[0, 0]], UNIT);
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4;
    P.box(0.22, 0.14, 0.5, Math.cos(a) * 1.25, UNIT / 2, Math.sin(a) * 1.25,
      { ry: Math.PI / 2 - a, color: ACC.orange });
  }
};

const cloud = (P) => {
  P.box(3 - 0.04, UNIT, 2 - 0.04, 0, UNIT / 2, 0);
  P.studs(cells(3, 2), UNIT);
  P.sph(0.6, -0.85, UNIT + 0.45, 0.1);
  P.sph(0.85, 0, UNIT + 0.7, 0);
  P.sph(0.6, 0.85, UNIT + 0.45, -0.1);
  P.sph(0.5, 0.35, UNIT + 0.35, 0.5);
};

const cat = (P) => {
  const b = UNIT;
  P.box(2 - 0.04, UNIT, 2 - 0.04, 0, UNIT / 2, 0, { color: ACC.lgreen });
  P.studs(cells(2, 2), UNIT, { color: ACC.lgreen });
  P.sph(0.6, 0, b + 0.6, 0, { s: [1, 0.8, 1.3] });
  P.sph(0.45, 0, b + 1.25, 0.5);
  P.cone(0.16, 0.35, -0.22, b + 1.7, 0.5);
  P.cone(0.16, 0.35, 0.22, b + 1.7, 0.5);
  P.sph(0.07, -0.18, b + 1.32, 0.92, { color: ACC.black });
  P.sph(0.07, 0.18, b + 1.32, 0.92, { color: ACC.black });
  P.sph(0.05, 0, b + 1.2, 0.95, { color: ACC.pink });
  for (const [x, z] of [[-0.35, -0.35], [0.35, -0.35], [-0.35, 0.35], [0.35, 0.35]]) {
    P.cyl(0.12, 0.12, 0.4, x, b + 0.2, z);
  }
  P.cyl(0.07, 0.07, 0.9, 0, b + 0.9, -0.85, { rx: -0.5 });
};

const bunny = (P) => {
  const b = UNIT;
  P.box(2 - 0.04, UNIT, 2 - 0.04, 0, UNIT / 2, 0, { color: ACC.lgreen });
  P.studs(cells(2, 2), UNIT, { color: ACC.lgreen });
  P.sph(0.55, 0, b + 0.55, 0, { s: [1, 1, 1.2] });
  P.sph(0.42, 0, b + 1.2, 0.35);
  for (const x of [-0.15, 0.15]) {
    P.cyl(0.12, 0.12, 0.8, x, b + 1.7, 0.3, { rx: -0.12 });
    P.cyl(0.06, 0.06, 0.7, x, b + 1.7, 0.36, { rx: -0.12, color: ACC.pink });
    P.sph(0.06, x, b + 1.27, 0.7, { color: ACC.black });
  }
  P.sph(0.18, 0, b + 0.35, -0.6);
  for (const [x, z] of [[-0.35, -0.35], [0.35, -0.35], [-0.35, 0.35], [0.35, 0.35]]) {
    P.cyl(0.12, 0.12, 0.4, x, b + 0.2, z);
  }
};

const figure = (P) => {
  P.box(1 - 0.04, UNIT, 1 - 0.04, 0, UNIT / 2, 0, { color: ACC.dgray });
  P.studs([[0, 0]], UNIT, { color: ACC.dgray });
  P.box(0.28, 0.6, 0.3, -0.16, UNIT + 0.3, 0, { color: ACC.blue });
  P.box(0.28, 0.6, 0.3, 0.16, UNIT + 0.3, 0, { color: ACC.blue });
  P.box(0.56, 0.7, 0.36, 0, UNIT + 0.95, 0);
  P.box(0.16, 0.6, 0.16, -0.4, UNIT + 0.95, 0);
  P.box(0.16, 0.6, 0.16, 0.4, UNIT + 0.95, 0);
  P.sph(0.26, 0, UNIT + 1.56, 0, { color: ACC.skin });
};

// ---------- Опис деталей ----------
const cells4 = CELLS4;
const def = (id, cat, name, w, d, hs, build, o = {}) => ({
  id, cat, name, w, d, hs, build,
  color: o.color ?? ACC.red,
  kw: o.kw ?? [],
});

export const PARTS = [
  // Базові блоки
  def('b1x1', 'base', 'Брусок 1×1', 1, 1, 3, brick(1, 1, 3)),
  def('b1x2', 'base', 'Брусок 1×2', 1, 2, 3, brick(1, 2, 3)),
  def('b1x3', 'base', 'Брусок 1×3', 1, 3, 3, brick(1, 3, 3)),
  def('b1x4', 'base', 'Брусок 1×4', 1, 4, 3, brick(1, 4, 3)),
  def('b2x2', 'base', 'Брусок 2×2', 2, 2, 3, brick(2, 2, 3)),
  def('b2x3', 'base', 'Брусок 2×3', 2, 3, 3, brick(2, 3, 3)),
  def('b2x4', 'base', 'Брусок 2×4', 2, 4, 3, brick(2, 4, 3)),
  def('b2x6', 'base', 'Брусок 2×6', 2, 6, 3, brick(2, 6, 3)),
  def('b2x8', 'base', 'Брусок 2×8', 2, 8, 3, brick(2, 8, 3)),

  // Спеціальні деталі
  def('p1x2', 'special', 'Пластина 1×2', 1, 2, 1, brick(1, 2, 1, 0.03), { color: ACC.yellow, kw: ['пластина'] }),
  def('p2x2', 'special', 'Пластина 2×2', 2, 2, 1, brick(2, 2, 1, 0.03), { color: ACC.yellow, kw: ['пластина'] }),
  def('p2x4', 'special', 'Пластина 2×4', 2, 4, 1, brick(2, 4, 1, 0.03), { color: ACC.yellow, kw: ['пластина'] }),
  def('p4x4', 'special', 'Пластина 4×4', 4, 4, 1, brick(4, 4, 1, 0.03), { color: ACC.yellow, kw: ['пластина'] }),
  def('tall1x2', 'special', 'Високий блок 1×2', 1, 2, 9, brick(1, 2, 9), { kw: ['високий'] }),
  def('tall2x2', 'special', 'Високий блок 2×2', 2, 2, 9, brick(2, 2, 9), { kw: ['високий'] }),
  def('corner', 'special', 'Кутовий блок', 2, 2, 3, corner, { kw: ['кут'] }),
  def('triangle', 'special', 'Трикутний блок', 2, 2, 3, triangle, { kw: ['трикутник'] }),
  def('slope1x2', 'special', 'Схил 1×2', 1, 2, 3, slope(1, 2), { kw: ['дах', 'схил'] }),
  def('slope2x2', 'special', 'Схил 2×2', 2, 2, 3, slope(2, 2), { kw: ['дах', 'схил'] }),
  def('slope2x4', 'special', 'Схил 2×4', 2, 4, 3, slope(2, 4), { kw: ['дах', 'схил'] }),
  def('arch', 'special', 'Арка 4×1', 4, 1, 9, arch(4, 1, 9), { kw: ['арка', 'ворота'] }),
  def('col1', 'special', 'Колона 1×1', 1, 1, 9, round(0.42, 9, [[0, 0]]), { kw: ['колона'] }),
  def('col2', 'special', 'Колона 2×2', 2, 2, 9, round(0.95, 9, cells4), { kw: ['колона'] }),
  def('cyl2', 'special', 'Циліндр 2×2', 2, 2, 3, round(0.98, 3, cells4), { kw: ['циліндр', 'круг'] }),
  def('cyl1', 'special', 'Циліндр 1×1', 1, 1, 3, round(0.45, 3, [[0, 0]]), { kw: ['циліндр'] }),
  def('half', 'special', 'Напівкруг 4×2', 4, 2, 3, halfRound, { kw: ['напівкруг'] }),
  def('step', 'special', 'Сходинка 2×4', 2, 4, 6, step, { kw: ['сходинка', 'сходи'] }),

  // Будівництво
  def('win21', 'build', 'Вікно 2×1', 2, 1, 6, windowPart(6), { color: ACC.white, kw: ['вікно'] }),
  def('win31', 'build', 'Високе вікно', 2, 1, 9, windowPart(9), { color: ACC.white, kw: ['вікно'] }),
  def('door', 'build', 'Двері', 2, 1, 6, door, { color: ACC.blue, kw: ['двері'] }),
  def('chimney', 'build', 'Димохід', 1, 1, 12, chimney, { color: ACC.red, kw: ['труба', 'димохід'] }),
  def('fence', 'build', 'Паркан', 4, 1, 6, fence, { color: ACC.brown, kw: ['паркан', 'огорожа'] }),
  def('balcony', 'build', 'Балкон', 4, 2, 6, balcony, { color: ACC.white, kw: ['балкон'] }),
  def('stairs', 'build', 'Сходи', 2, 3, 9, stairs, { kw: ['сходи'] }),
  def('gable', 'build', 'Двосхилий дах', 2, 4, 3, gable, { color: ACC.brown, kw: ['дах'] }),

  // Природа
  def('tree', 'nature', 'Дерево', 2, 2, 9, tree, { color: ACC.green, kw: ['дерево'] }),
  def('bush', 'nature', 'Кущ', 2, 2, 3, bush, { color: ACC.green, kw: ['кущ'] }),
  def('flower', 'nature', 'Квітка', 1, 1, 6, flower, { color: ACC.pink, kw: ['квітка'] }),
  def('grass', 'nature', 'Трава', 2, 2, 1, grass, { color: 0x7cb342, kw: ['трава'] }),
  def('rock', 'nature', 'Каміння', 1, 1, 3, rock, { color: ACC.gray, kw: ['камінь'] }),
  def('palm', 'nature', 'Пальма', 2, 2, 9, palm, { color: ACC.green, kw: ['пальма'] }),
  def('spruce', 'nature', 'Ялинка', 2, 2, 9, spruce, { color: ACC.dgreen, kw: ['ялинка'] }),

  // Транспорт
  def('wheel', 'transport', 'Колесо', 2, 2, 3, wheel, { color: ACC.gray, kw: ['колесо'] }),
  def('car', 'transport', 'Автомобіль', 2, 4, 6, car, { color: ACC.red, kw: ['машина', 'авто'] }),
  def('plane', 'transport', 'Літак', 6, 4, 6, plane, { color: ACC.white, kw: ['літак'] }),
  def('ship', 'transport', 'Корабель', 6, 3, 6, ship, { color: ACC.blue, kw: ['корабель', 'човен'] }),
  def('rocket', 'transport', 'Ракета', 2, 2, 10, rocket, { color: ACC.white, kw: ['ракета'] }),

  // Декор
  def('star', 'deco', 'Зірочка', 2, 2, 1, star, { color: ACC.yellow, kw: ['зірка'] }),
  def('heart', 'deco', 'Сердечко', 2, 2, 1, heart, { color: ACC.red, kw: ['серце'] }),
  def('sun', 'deco', 'Сонце', 3, 3, 1, sun, { color: ACC.gold, kw: ['сонце'] }),
  def('cloud', 'deco', 'Хмаринка', 3, 2, 1, cloud, { color: ACC.white, kw: ['хмара'] }),
  def('cat', 'deco', 'Котик', 2, 2, 6, cat, { color: ACC.orange, kw: ['кіт', 'тваринка'] }),
  def('bunny', 'deco', 'Зайчик', 2, 2, 6, bunny, { color: ACC.white, kw: ['заєць', 'тваринка'] }),
  def('figure', 'deco', 'Фігурка', 1, 1, 6, figure, { color: ACC.blue, kw: ['людинка', 'фігурка'] }),
];

const BY_ID = Object.fromEntries(PARTS.map(p => [p.id, p]));

// ----- Мова інтерфейсу -----
const EN_NAMES = {
  b1x1: 'Brick 1×1', b1x2: 'Brick 1×2', b1x3: 'Brick 1×3', b1x4: 'Brick 1×4', b2x2: 'Brick 2×2',
  b2x3: 'Brick 2×3', b2x4: 'Brick 2×4', b2x6: 'Brick 2×6', b2x8: 'Brick 2×8',
  p1x2: 'Plate 1×2', p2x2: 'Plate 2×2', p2x4: 'Plate 2×4', p4x4: 'Plate 4×4',
  tall1x2: 'Tall brick 1×2', tall2x2: 'Tall brick 2×2', corner: 'Corner brick', triangle: 'Triangle brick',
  slope1x2: 'Slope 1×2', slope2x2: 'Slope 2×2', slope2x4: 'Slope 2×4', arch: 'Arch 4×1',
  col1: 'Column 1×1', col2: 'Column 2×2', cyl2: 'Cylinder 2×2', cyl1: 'Cylinder 1×1',
  half: 'Half-round 4×2', step: 'Step 2×4',
  win21: 'Window 2×1', win31: 'Tall window', door: 'Door', chimney: 'Chimney', fence: 'Fence',
  balcony: 'Balcony', stairs: 'Stairs', gable: 'Gable roof',
  tree: 'Tree', bush: 'Bush', flower: 'Flower', grass: 'Grass', rock: 'Rock', palm: 'Palm tree', spruce: 'Spruce',
  wheel: 'Wheel', car: 'Car', plane: 'Airplane', ship: 'Ship', rocket: 'Rocket',
  star: 'Star', heart: 'Heart', sun: 'Sun', cloud: 'Cloud', cat: 'Cat', bunny: 'Bunny', figure: 'Figure',
};
const EN_CATS = {
  base: 'Basic bricks', special: 'Special parts', build: 'Buildings', nature: 'Nature', transport: 'Vehicles', deco: 'Decor',
};
const UI_EN = { all: 'All', search: 'Search parts' };
const UI_UK = { all: 'Усі', search: 'Пошук деталей' };

export let LANG = 'uk';
export function setLanguage(lang) {
  LANG = lang === 'en' ? 'en' : 'uk';
  for (const p of PARTS) {
    if (p.ukName === undefined) p.ukName = p.name;
    p.name = LANG === 'en' ? (EN_NAMES[p.id] || p.ukName) : p.ukName;
  }
  for (const c of CATEGORIES) {
    if (c.ukName === undefined) c.ukName = c.name;
    c.name = LANG === 'en' ? (EN_CATS[c.id] || c.ukName) : c.ukName;
  }
}

export function getPart(id) {
  const p = BY_ID[id];
  if (!p) throw new Error(`Невідома деталь: ${id}`);
  return p;
}

// Створює деталь (неповернуту, центровану). Колір — основний колір деталі.
export function createPart(id, { color } = {}) {
  const p = getPart(id);
  const c = color ?? p.color;
  const P = new Builder(c);
  p.build(P);
  const root = P.done();
  root.userData.partId = id;
  root.userData.color = c;
  return root;
}

// Змінює колір лише основних частин деталі (з урахуванням затінення)
export function recolorPart(root, color) {
  root.userData.color = color;
  root.traverse(o => {
    if (o.isMesh && o.userData.main) {
      o.material.color.setHex(color);
      if (o.userData.shade !== 1) o.material.color.multiplyScalar(o.userData.shade);
    }
  });
}

export function searchParts(query = '', cat = 'all') {
  const q = query.trim().toLowerCase();
  return PARTS.filter(p =>
    (cat === 'all' || p.cat === cat) &&
    (!q || [p.name, ...p.kw].join(' ').toLowerCase().includes(q))
  );
}

// ---------- Мініатюри для каталогу ----------
let thumbR = null, thumbCam = null;
const thumbCache = new Map();

export function makeThumbnail(id, { size = 128, color } = {}) {
  if (!thumbR) {
    thumbR = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    thumbCam = new THREE.PerspectiveCamera(28, 1, 0.1, 500);
  }
  thumbR.setPixelRatio(1);
  thumbR.setSize(size, size);
  const s = new THREE.Scene();
  s.add(new THREE.HemisphereLight(0xffffff, 0x8d8d8d, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2.0);
  sun.position.set(3, 6, 4);
  s.add(sun);
  const g = createPart(id, { color });
  const box = new THREE.Box3().setFromObject(g);
  const c = box.getCenter(new THREE.Vector3());
  const sz = box.getSize(new THREE.Vector3());
  g.position.set(-c.x, -c.y, -c.z);
  const holder = new THREE.Group();
  holder.rotation.y = 0.7;
  holder.add(g);
  s.add(holder);
  const r = Math.max(sz.x, sz.y, sz.z, 0.5);
  thumbCam.position.set(r * 1.5, r * 1.3, r * 1.9);
  thumbCam.lookAt(0, 0, 0);
  thumbR.render(s, thumbCam);
  const url = thumbR.domElement.toDataURL('image/png');
  g.traverse(o => {
    if (o.isMesh) {
      if (o.geometry !== STUD_GEO) o.geometry.dispose();
      o.material.dispose();
    }
  });
  return url;
}

export function thumbnail(id) {
  if (!thumbCache.has(id)) thumbCache.set(id, makeThumbnail(id));
  return thumbCache.get(id);
}

// ---------- Каталог: категорії, пошук, перетягування ----------
const CATALOG_CSS = `
.bl-search{width:100%;box-sizing:border-box;padding:8px;border-radius:10px;border:1px solid #cfd8dc;font-size:15px;margin-bottom:8px}
.bl-tabs{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px}
.bl-tab{border:0;border-radius:10px;padding:6px 8px;background:#e3f2fd;color:#0d47a1;font-size:13px;cursor:pointer}
.bl-tab.on{background:#1e88e5;color:#fff}
.bl-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
.bl-item{border:0;border-radius:12px;background:#f5faff;padding:4px;cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-user-drag:none}
.bl-item:hover{background:#e3f2fd}
.bl-item img{width:100%;aspect-ratio:1;display:block;pointer-events:none}`;

let cssInjected = false;
function injectCss() {
  if (cssInjected) return;
  const st = document.createElement('style');
  st.textContent = CATALOG_CSS;
  document.head.appendChild(st);
  cssInjected = true;
}

// Монтує каталог у контейнер. onPointerDown(id, event) викликається при натисканні на деталь.
export function mountCatalog(container, { onPointerDown } = {}) {
  injectCss();
  container.innerHTML = '';
  const search = document.createElement('input');
  search.type = 'search';
  const UI = LANG === 'en' ? UI_EN : UI_UK;
  search.placeholder = UI.search;
  search.className = 'bl-search';
  const tabs = document.createElement('div');
  tabs.className = 'bl-tabs';
  const grid = document.createElement('div');
  grid.className = 'bl-grid';
  container.append(search, tabs, grid);

  let cat = 'all';
  const list = [{ id: 'all', name: UI.all }, ...CATEGORIES];

  const render = () => {
    tabs.querySelectorAll('.bl-tab').forEach(b => b.classList.toggle('on', b.dataset.id === cat));
    grid.innerHTML = '';
    for (const p of searchParts(search.value, cat)) {
      const b = document.createElement('button');
      b.className = 'bl-item';
      b.title = p.name;
      b.dataset.id = p.id;
      const img = new Image();
      img.src = thumbnail(p.id);
      img.alt = p.name;
      img.draggable = false;   // інакше браузер починає власне перетягування картинки
      b.draggable = false;
      b.append(img);
      b.addEventListener('pointerdown', e => onPointerDown && onPointerDown(p.id, e));
      grid.append(b);
    }
  };

  for (const c of list) {
    const t = document.createElement('button');
    t.className = 'bl-tab';
    t.dataset.id = c.id;
    t.textContent = c.name;
    t.onclick = () => { cat = c.id; render(); };
    tabs.append(t);
  }
  search.addEventListener('input', render);
  render();
  return { refresh: render };
}

// ---------- Сцена ----------
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// BrickWorld: поле, розміщення з з'єднанням шипами, поворот, перефарбування, історія.
// Деталь стає на найвищу точку під своїм контуром — так шипи з'єднуються.
export class BrickWorld {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.N = opts.size ?? 16;
    this.maxBricks = opts.maxBricks ?? 12;
    this.onChange = opts.onChange ?? null;
    this.items = [];
    this.colTop = new Float32Array(this.N * this.N);
    this.undoStack = [];
    this.redoStack = [];
    this._ghost = null;
    this._ghostKey = '';
    this._rc = new THREE.Raycaster();
    this._mouse = new THREE.Vector2();

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(opts.background ?? 0xbfe6ff);
    // Відблиски пластика з окружного середовища
    this.scene.environment = new THREE.PMREMGenerator(this.renderer)
      .fromScene(new RoomEnvironment(), 0.04).texture;

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 400);
    this.homePos = new THREE.Vector3(0, 16, 20);
    this.camera.position.copy(this.homePos);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.target.set(0, 0, 0);
    this.controls.enableDamping = true;
    this.controls.minDistance = 5;
    this.controls.maxDistance = 60;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.05;

    // Світло і м'які тіні
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(7, 16, 9);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, near: 1, far: 60 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.02;
    this.scene.add(sun);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8d8d8d, 0.6));

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(300, 300),
      new THREE.MeshStandardMaterial({ color: opts.ground ?? 0x7cb342, roughness: 1 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.35;
    ground.receiveShadow = true;
    this.scene.add(ground);

    const plateColor = opts.plateColor ?? 0x42a5f5;
    this.plate = new THREE.Mesh(
      new THREE.BoxGeometry(this.N, 0.3, this.N),
      new THREE.MeshStandardMaterial({ color: plateColor, roughness: 0.55 })
    );
    this.plate.position.y = -0.15;
    this.plate.receiveShadow = true;
    this.scene.add(this.plate);

    // Шипи основи (лише вигляд; вказівник їх не чіпає)
    const inst = new THREE.InstancedMesh(STUD_GEO,
      new THREE.MeshStandardMaterial({ color: plateColor, roughness: 0.55 }), this.N * this.N);
    const m = new THREE.Matrix4();
    let k = 0;
    for (let i = 0; i < this.N; i++) for (let j = 0; j < this.N; j++) {
      m.makeTranslation(-this.N / 2 + i + 0.5, STUD_H / 2, -this.N / 2 + j + 0.5);
      inst.setMatrixAt(k++, m);
    }
    inst.receiveShadow = true;
    this.scene.add(inst);

    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.renderer.setAnimationLoop(() => {
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    });
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // ----- Геометрія та перевірки -----
  dims(id, rot) {
    const p = getPart(id);
    return rot ? { W: p.d, D: p.w } : { W: p.w, D: p.d };
  }

  _levelAt(cx, cz, W, D) {
    let y = 0;
    for (let i = 0; i < W; i++) for (let j = 0; j < D; j++) {
      y = Math.max(y, this.colTop[(cz + j) * this.N + cx + i]);
    }
    return y;
  }

  // Перевірка розміщення: y — висота, на якій деталь стане (шипи торкаються поверхні)
  canPlace(id, rot, cx, cz) {
    const { W, D } = this.dims(id, rot);
    if (cx < 0 || cz < 0 || cx + W > this.N || cz + D > this.N) {
      return { ok: false, y: 0, contacts: 0, W, D };
    }
    const y = this._levelAt(cx, cz, W, D);
    let contacts = 0;
    for (let i = 0; i < W; i++) for (let j = 0; j < D; j++) {
      if (Math.abs(this.colTop[(cz + j) * this.N + cx + i] - y) < 1e-4) contacts++;
    }
    const ok = y + getPart(id).hs * UNIT <= this.maxBricks * BRICK_H + 1e-4;
    return { ok, y, contacts, W, D };
  }

  _setRay(x, y) {
    const r = this.canvas.getBoundingClientRect();
    this._mouse.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
    this._rc.setFromCamera(this._mouse, this.camera);
  }

  // Точка на полі або на верхній грані деталі під вказівником
  cellAt(x, y) {
    this._setRay(x, y);
    const hits = this._rc.intersectObjects([this.plate, ...this.items.map(i => i.obj)], true);
    if (!hits.length) return null;
    const p = hits[0].point;
    return { point: p, cx: Math.floor(p.x + this.N / 2), cz: Math.floor(p.z + this.N / 2) };
  }

  hitItem(x, y) {
    this._setRay(x, y);
    const hits = this._rc.intersectObjects(this.items.map(i => i.obj), true);
    if (!hits.length) return null;
    let o = hits[0].object;
    while (o && !o.userData.item) o = o.parent;
    return o ? o.userData.item : null;
  }

  // Якорна клітинка деталі так, щоб її центр був під точкою p
  anchorFor(id, rot, p) {
    const { W, D } = this.dims(id, rot);
    return {
      cx: clamp(Math.floor(p.x + this.N / 2) - Math.floor(W / 2), 0, this.N - W),
      cz: clamp(Math.floor(p.z + this.N / 2) - Math.floor(D / 2), 0, this.N - D),
    };
  }

  // ----- Зміни стану (внутрішні) -----
  _recompute() {
    this.colTop.fill(0);
    for (const it of this.items) {
      const top = it.y + getPart(it.id).hs * UNIT;
      for (let i = 0; i < it.W; i++) for (let j = 0; j < it.D; j++) {
        const k = (it.cz + j) * this.N + it.cx + i;
        this.colTop[k] = Math.max(this.colTop[k], top);
      }
    }
  }

  _add(id, cx, cz, rot, color) {
    const chk = this.canPlace(id, rot, cx, cz);
    if (!chk.ok) return null;
    const c = color ?? getPart(id).color;
    const obj = createPart(id, { color: c });
    obj.rotation.y = rot ? Math.PI / 2 : 0;
    obj.position.set(-this.N / 2 + cx + chk.W / 2, chk.y, -this.N / 2 + cz + chk.D / 2);
    const item = { id, cx, cz, rot, color: c, y: chk.y, W: chk.W, D: chk.D, obj };
    obj.userData.item = item;
    this.scene.add(obj);
    this.items.push(item);
    this._recompute();
    return item;
  }

  _remove(item) {
    this.scene.remove(item.obj);
    item.obj.traverse(o => {
      if (o.isMesh) {
        if (o.geometry !== STUD_GEO) o.geometry.dispose();
        o.material.dispose();
      }
    });
    this.items = this.items.filter(i => i !== item);
    this._recompute();
  }

  _clearAll() {
    for (const it of [...this.items]) this._remove(it);
  }

  _load(list) {
    this._clearAll();
    for (const e of list) this._add(e.id, e.cx, e.cz, e.rot, e.color);
  }

  _emit() {
    if (this.onChange) this.onChange(this);
  }

  snapshot() {
    return this.items.map(({ id, cx, cz, rot, color }) => ({ id, cx, cz, rot, color }));
  }

  _commit(before) {
    this.undoStack.push(before);
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack = [];
    this._emit();
  }

  // ----- Публічні дії (з історією) -----
  place(id, cx, cz, rot = false, color) {
    const before = this.snapshot();
    const item = this._add(id, cx, cz, rot, color);
    if (item) this._commit(before);
    return item;
  }

  remove(item) {
    const before = this.snapshot();
    this._remove(item);
    this._commit(before);
  }

  clear() {
    if (!this.items.length) return;
    const before = this.snapshot();
    this._clearAll();
    this._commit(before);
  }

  recolor(item, color) {
    if (item.color === color) return;
    const before = this.snapshot();
    recolorPart(item.obj, color);
    item.color = color;
    this._commit(before);
  }

  // Поворот на 90°; деталь лишається навколо свого центру, якщо місця достатньо
  rotate(item) {
    const before = this.snapshot();
    const { id, cx, cz, rot, color } = item;
    const newRot = !rot;
    const { W, D } = this.dims(id, newRot);
    const cxC = cx + item.W / 2, czC = cz + item.D / 2;
    this._remove(item);
    let placed = null;
    for (const [x, z] of [[Math.round(cxC - W / 2), Math.round(czC - D / 2)], [cx, cz]]) {
      placed = this._add(id, x, z, newRot, color);
      if (placed) break;
    }
    if (!placed) placed = this._add(id, cx, cz, rot, color);   // повернути назад
    if (placed && placed.rot !== rot) this._commit(before);
    else this._emit();
    return placed;
  }

  // Перетягування: beginMove знімає деталь з поля, endMove ставить її назад або в нове місце
  beginMove(item) {
    const token = { id: item.id, cx: item.cx, cz: item.cz, rot: item.rot, color: item.color, before: this.snapshot() };
    this._remove(item);
    return token;
  }

  endMove(token, cx, cz, rot = token.rot) {
    let item = this._add(token.id, cx, cz, rot, token.color);
    if (!item) item = this._add(token.id, token.cx, token.cz, token.rot, token.color);
    const moved = item && (item.cx !== token.cx || item.cz !== token.cz || item.rot !== token.rot);
    if (moved) this._commit(token.before);
    else this._emit();
    return item;
  }

  undo() {
    if (!this.undoStack.length) return false;
    this.redoStack.push(this.snapshot());
    this._load(this.undoStack.pop());
    this._emit();
    return true;
  }

  redo() {
    if (!this.redoStack.length) return false;
    this.undoStack.push(this.snapshot());
    this._load(this.redoStack.pop());
    this._emit();
    return true;
  }

  // ----- Вигляд, збереження, знімок -----
  showGhost(id, cx, cz, rot = false, color) {
    const c = color ?? getPart(id).color;
    const chk = this.canPlace(id, rot, cx, cz);
    const key = `${id}|${cx}|${cz}|${rot}|${c}|${chk.ok}|${chk.y}`;
    if (key === this._ghostKey) return;
    this.hideGhost();
    this._ghostKey = key;
    const g = createPart(id, { color: c });
    g.rotation.y = rot ? Math.PI / 2 : 0;
    g.position.set(-this.N / 2 + cx + chk.W / 2, chk.y, -this.N / 2 + cz + chk.D / 2);
    const tint = chk.ok ? c : 0xff5252;
    g.traverse(o => {
      if (o.isMesh) {
        o.material.dispose();
        o.material = mat(tint, { opacity: 0.5 });
        o.castShadow = false;
      }
    });
    this._ghost = g;
    this.scene.add(g);
  }

  hideGhost() {
    if (this._ghost) {
      this.scene.remove(this._ghost);
      this._ghost.traverse(o => {
        if (o.isMesh) {
          if (o.geometry !== STUD_GEO) o.geometry.dispose();
          o.material.dispose();
        }
      });
      this._ghost = null;
    }
    this._ghostKey = '';
  }

  save() {
    return JSON.stringify(this.snapshot());
  }

  load(str) {
    this._load(JSON.parse(str));
    this._emit();
  }

  screenshot() {
    this.hideGhost();
    this.renderer.render(this.scene, this.camera);
    return this.canvas.toDataURL('image/png');
  }

  home() {
    this.camera.position.copy(this.homePos);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }
}
