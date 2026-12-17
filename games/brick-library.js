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
  { id: 'people', name: 'Люди й тварини' },
  { id: 'light', name: 'Скло й світло' },
  { id: 'home', name: 'Дім і меблі' },
  { id: 'roof', name: 'Дах' },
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
  const m = new THREE.MeshPhysicalMaterial({
    color,
    roughness: o.roughness ?? 0.35,
    clearcoat: o.clearcoat ?? 0.5,
    clearcoatRoughness: 0.2,
    transparent,
    opacity: o.opacity ?? 1,
    depthWrite: !transparent,
  });
  if (o.glow) { m.emissive.setHex(color); m.emissiveIntensity = 1.6; }
  return m;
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
    m.userData.glow = !!o.glow;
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
const arch = (w, d, hs, R = 1.0, Y0 = BRICK_H) => (P) => {
  const H = hs * UNIT;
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

// Великі двостулкові двері w×1, висота hs третин цегли
const bigDoor = (w, hs) => (P) => {
  const H = hs * UNIT, fw = 0.35, top = 0.45;
  const leafW = (w - 2 * fw - 0.08) / 2, leafH = H - top - 0.04;
  P.box(w - 0.04, H, 1 - 0.04, 0, H / 2, 0);                       // рама
  for (const sx of [-1, 1]) {
    const cx = sx * (leafW / 2 + 0.04);
    P.box(leafW, leafH, 0.08, cx, leafH / 2 + 0.02, 0.5, { shade: 0.82 });       // стулка
    P.box(leafW * 0.72, leafH * 0.34, 0.06, cx, leafH * 0.25, 0.56, { shade: 0.7 });
    P.box(leafW * 0.72, leafH * 0.34, 0.06, cx, leafH * 0.68, 0.56, { shade: 0.7 });
    P.sph(0.13, sx * 0.22, leafH * 0.48, 0.64, { color: ACC.gold, clearcoat: 1, roughness: 0.2 });
  }
  P.studs(cells(w, 1), H);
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


// ---------- Нові деталі: пластини, плитки, скло, світні, люди й тварини ----------
const baseTile = (P, w, d, color = ACC.dgray) => {
  P.box(w - 0.04, UNIT, d - 0.04, 0, UNIT / 2, 0, { color });
  P.studs(cells(w, d), UNIT, { color });
};
// Гладка плитка без шипів
const tile = (w, d) => (P) => {
  P.box(w - 0.04, UNIT, d - 0.04, 0, UNIT / 2, 0, { r: 0.04, clearcoat: 1, roughness: 0.2 });
};
const roundPlate = (P) => {
  P.cyl(0.98, 0.98, UNIT, 0, UNIT / 2, 0);
  P.studs(CELLS4, UNIT);
};
const GLASS = { opacity: 0.42, roughness: 0.05, clearcoat: 1 };
const glassBrick = (w, d, hs) => (P) => {
  const H = hs * UNIT;
  P.box(w - 0.04, H, d - 0.04, 0, H / 2, 0, GLASS);
  P.studs(cells(w, d), H, GLASS);
};
const glassPanel = (P) => {
  const H = 6 * UNIT;
  P.box(0.96, UNIT, 3.96, 0, UNIT / 2, 0, { color: ACC.white });
  P.box(0.18, H - 1.5 * UNIT, 3.8, 0, UNIT + (H - 1.5 * UNIT) / 2, 0, GLASS);
  P.box(0.96, UNIT / 2, 3.96, 0, H - UNIT / 4, 0, { color: ACC.white });
  P.studs(cells(1, 4), H, { color: ACC.white });
};
const glowBrick = (w, d, hs) => (P) => {
  const H = hs * UNIT;
  P.box(w - 0.04, H, d - 0.04, 0, H / 2, 0, { glow: true, roughness: 0.2 });
  P.studs(cells(w, d), H, { glow: true });
};
const lamp = (P) => {
  baseTile(P, 1, 1);
  P.cyl(0.09, 0.12, 2.6, 0, UNIT + 1.3, 0, { color: ACC.dgray });
  P.box(0.5, 0.08, 0.5, 0, UNIT + 2.62, 0, { color: ACC.dgray, r: 0.03 });
  P.sph(0.3, 0, UNIT + 2.95, 0, { glow: true });
  P.cone(0.36, 0.24, 0, UNIT + 3.36, 0, { color: ACC.dgray });
};
const crystal = (P) => {
  baseTile(P, 1, 1);
  P.put(new THREE.OctahedronGeometry(0.42), 0, UNIT + 0.75, 0, { glow: true, opacity: 0.88, roughness: 0.05, clearcoat: 1, s: [1, 1.6, 1] });
};
// Людинка: ноги, тулуб (основний колір), руки, голова з очима
const person = (P, o = {}) => {
  const b = UNIT;
  baseTile(P, 1, 1);
  const legs = o.legs ?? ACC.blue;
  P.box(0.24, 0.56, 0.28, -0.14, b + 0.28, 0, { color: legs });
  P.box(0.24, 0.56, 0.28, 0.14, b + 0.28, 0, { color: legs });
  P.box(0.56, 0.66, 0.34, 0, b + 0.89, 0, o.body ?? {});
  P.box(0.15, 0.58, 0.16, -0.37, b + 0.88, 0, o.arms ?? {});
  P.box(0.15, 0.58, 0.16, 0.37, b + 0.88, 0, o.arms ?? {});
  const hy = b + 1.47;
  P.sph(0.26, 0, hy, 0, { color: o.face ?? ACC.skin });
  P.sph(0.04, -0.09, hy + 0.03, 0.23, { color: ACC.black });
  P.sph(0.04, 0.09, hy + 0.03, 0.23, { color: ACC.black });
  return hy;
};
const girl = (P) => {
  const b = UNIT;
  baseTile(P, 1, 1);
  P.cyl(0.07, 0.07, 0.4, -0.12, b + 0.2, 0, { color: ACC.skin });
  P.cyl(0.07, 0.07, 0.4, 0.12, b + 0.2, 0, { color: ACC.skin });
  P.cone(0.4, 0.6, 0, b + 0.62, 0);
  P.box(0.46, 0.4, 0.3, 0, b + 1.05, 0);
  P.box(0.13, 0.5, 0.14, -0.31, b + 0.95, 0, { color: ACC.skin });
  P.box(0.13, 0.5, 0.14, 0.31, b + 0.95, 0, { color: ACC.skin });
  const hy = b + 1.5;
  P.sph(0.27, 0, hy + 0.04, -0.05, { color: ACC.brown });
  P.sph(0.25, 0, hy, 0.02, { color: ACC.skin });
  P.sph(0.12, -0.3, hy + 0.05, -0.05, { color: ACC.brown });
  P.sph(0.12, 0.3, hy + 0.05, -0.05, { color: ACC.brown });
  P.sph(0.04, -0.09, hy + 0.03, 0.25, { color: ACC.black });
  P.sph(0.04, 0.09, hy + 0.03, 0.25, { color: ACC.black });
};
const boy = (P) => {
  const hy = person(P, { legs: ACC.dgray });
  P.cyl(0.26, 0.27, 0.14, 0, hy + 0.2, -0.01);
  P.box(0.34, 0.04, 0.26, 0, hy + 0.15, 0.24, { r: 0.015 });
};
const astronaut = (P) => {
  const hy = person(P, { legs: ACC.white, arms: { color: ACC.white } });
  P.sph(0.34, 0, hy, 0, { color: ACC.white, opacity: 0.35, roughness: 0.05, clearcoat: 1 });
  P.box(0.4, 0.5, 0.18, 0, UNIT + 0.95, -0.26, { color: ACC.gray });
  P.box(0.18, 0.14, 0.04, 0, UNIT + 1.0, 0.18, { color: ACC.red, r: 0.015 });
};
const robotFig = (P) => {
  const b = UNIT;
  baseTile(P, 1, 1);
  P.box(0.22, 0.5, 0.26, -0.14, b + 0.25, 0, { color: ACC.gray });
  P.box(0.22, 0.5, 0.26, 0.14, b + 0.25, 0, { color: ACC.gray });
  P.box(0.6, 0.62, 0.4, 0, b + 0.82, 0);
  P.box(0.24, 0.16, 0.04, 0, b + 0.9, 0.21, { color: ACC.yellow, glow: true, r: 0.015 });
  P.box(0.14, 0.5, 0.16, -0.39, b + 0.82, 0, { color: ACC.gray });
  P.box(0.14, 0.5, 0.16, 0.39, b + 0.82, 0, { color: ACC.gray });
  P.box(0.46, 0.4, 0.4, 0, b + 1.38, 0, { color: ACC.gray });
  P.sph(0.06, -0.1, b + 1.42, 0.2, { color: 0x4dd0e1, glow: true });
  P.sph(0.06, 0.1, b + 1.42, 0.2, { color: 0x4dd0e1, glow: true });
  P.cyl(0.025, 0.025, 0.24, 0, b + 1.7, 0, { color: ACC.dgray });
  P.sph(0.07, 0, b + 1.84, 0, { color: ACC.red, glow: true });
};
const dog = (P) => {
  const b = UNIT;
  baseTile(P, 2, 2, ACC.lgreen);
  for (const [x, z] of [[-0.3, -0.45], [0.3, -0.45], [-0.3, 0.4], [0.3, 0.4]]) P.cyl(0.12, 0.12, 0.45, x, b + 0.22, z);
  P.sph(0.5, 0, b + 0.65, -0.05, { s: [1, 0.8, 1.45] });
  P.sph(0.38, 0, b + 1.1, 0.6);
  P.sph(0.18, 0, b + 1.02, 0.95, { s: [1, 0.8, 1.2] });
  P.sph(0.07, 0, b + 1.07, 1.13, { color: ACC.black });
  P.sph(0.06, -0.15, b + 1.22, 0.92, { color: ACC.black });
  P.sph(0.06, 0.15, b + 1.22, 0.92, { color: ACC.black });
  P.box(0.14, 0.42, 0.24, -0.36, b + 1.05, 0.55, { shade: 0.75, rz: 0.25 });
  P.box(0.14, 0.42, 0.24, 0.36, b + 1.05, 0.55, { shade: 0.75, rz: -0.25 });
  P.cyl(0.06, 0.06, 0.55, 0, b + 0.95, -0.75, { rx: -0.7 });
};
const bird = (P) => {
  const b = UNIT;
  baseTile(P, 1, 1);
  P.cyl(0.03, 0.03, 0.25, -0.08, b + 0.13, 0, { color: ACC.orange });
  P.cyl(0.03, 0.03, 0.25, 0.08, b + 0.13, 0, { color: ACC.orange });
  P.sph(0.3, 0, b + 0.5, 0, { s: [0.9, 0.9, 1.25] });
  P.sph(0.2, 0, b + 0.85, 0.18);
  P.cone(0.07, 0.2, 0, b + 0.84, 0.43, { color: ACC.orange, rx: Math.PI / 2 });
  P.sph(0.035, -0.1, b + 0.9, 0.33, { color: ACC.black });
  P.sph(0.035, 0.1, b + 0.9, 0.33, { color: ACC.black });
  P.sph(0.2, -0.26, b + 0.52, -0.02, { s: [0.35, 0.8, 1.2], shade: 0.8 });
  P.sph(0.2, 0.26, b + 0.52, -0.02, { s: [0.35, 0.8, 1.2], shade: 0.8 });
  P.cone(0.14, 0.3, 0, b + 0.55, -0.42, { rx: -Math.PI / 2 - 0.4, shade: 0.8 });
};
const fish = (P) => {
  const b = UNIT;
  baseTile(P, 2, 2, 0x4fc3f7);
  P.cyl(0.05, 0.05, 0.3, 0, b + 0.15, 0, { color: ACC.gray });
  P.sph(0.42, 0, b + 0.62, 0.1, { s: [0.55, 0.85, 1.35] });
  P.cone(0.32, 0.45, 0, b + 0.62, -0.62, { rx: Math.PI / 2, s: [0.3, 1, 1] });
  P.sph(0.06, -0.18, b + 0.7, 0.5, { color: ACC.black });
  P.sph(0.06, 0.18, b + 0.7, 0.5, { color: ACC.black });
  P.cone(0.12, 0.3, 0, b + 1.0, 0.05, { s: [0.3, 1, 1.4] });
};
const turtle = (P) => {
  const b = UNIT;
  baseTile(P, 2, 2, ACC.sand);
  for (const [x, z] of [[-0.45, -0.4], [0.45, -0.4], [-0.45, 0.4], [0.45, 0.4]]) P.sph(0.16, x, b + 0.15, z, { color: 0x9ccc65 });
  P.sph(0.22, 0, b + 0.3, 0.72, { color: 0x9ccc65 });
  P.sph(0.04, -0.09, b + 0.36, 0.9, { color: ACC.black });
  P.sph(0.04, 0.09, b + 0.36, 0.9, { color: ACC.black });
  P.sph(0.65, 0, b + 0.2, 0, { s: [1, 0.75, 1.15] });
  P.box(1.3, 0.12, 1.55, 0, b + 0.18, 0, { color: 0x9ccc65, r: 0.05 });
};

// ---------- Опис деталей ----------
const cells4 = CELLS4;

// ---------- Великі фігурки: та сама людинка, удвічі більша, на пластині 2×2 ----------
const big = (fn, k = 2) => (P) => {
  baseTile(P, 2, 2);
  const Y = (y) => UNIT + (y - UNIT) * k;
  const S = {
    box(w, h, d, x, y, z, o = {}) {
      if (h === UNIT && Math.abs(y - UNIT / 2) < 1e-6 && w > 0.9) return;   // стара пластина 1×1 — пропускаємо
      return P.box(w * k, h * k, d * k, x * k, Y(y), z * k, o);
    },
    cyl(rt, rb, h, x, y, z, o) { return P.cyl(rt * k, rb * k, h * k, x * k, Y(y), z * k, o); },
    sph(r, x, y, z, o) { return P.sph(r * k, x * k, Y(y), z * k, o); },
    cone(r, h, x, y, z, o) { return P.cone(r * k, h * k, x * k, Y(y), z * k, o); },
    put(g, x, y, z, o = {}) { g.scale(k, k, k); return P.put(g, x * k, Y(y), z * k, o); },
    studs() {},
  };
  fn(S);
};

// ---------- Дім і меблі ----------
const WOOD = 0x8d6e63, SCREEN = 0x1565c0, METAL = 0xb0bec5;
const table = (P) => {
  const H = 6 * UNIT, T = 0.22;
  P.box(4 - 0.04, T, 2 - 0.04, 0, H - T / 2, 0);
  for (const [x, z] of [[-1.7, -0.7], [1.7, -0.7], [-1.7, 0.7], [1.7, 0.7]]) P.box(0.24, H - T, 0.24, x, (H - T) / 2, z, { shade: 0.8 });
  P.studs(cells(4, 2), H);
};
const computer = (P) => {
  P.box(2 - 0.04, UNIT, 2 - 0.04, 0, UNIT / 2, 0, { color: WOOD, r: 0.04 });
  const b = UNIT;
  P.box(0.5, 0.06, 0.4, 0, b + 0.03, -0.45, { color: ACC.dgray });                 // підставка
  P.box(0.12, 0.5, 0.1, 0, b + 0.3, -0.5, { color: ACC.dgray });
  P.box(1.8, 1.1, 0.12, 0, b + 1.05, -0.5);                                          // монітор (основний колір)
  P.box(1.62, 0.92, 0.04, 0, b + 1.07, -0.43, { color: SCREEN, glow: true, r: 0.015 });
  P.box(0.5, 0.08, 0.02, -0.4, b + 1.3, -0.405, { color: 0xffffff, r: 0.01 });      // «вікна» на екрані
  P.box(0.7, 0.3, 0.02, 0.2, b + 0.95, -0.405, { color: 0x90caf9, r: 0.01 });
  P.box(1.3, 0.06, 0.45, -0.15, b + 0.03, 0.4, { color: ACC.white, r: 0.02 });       // клавіатура
  for (let r = 0; r < 3; r++) for (let c = 0; c < 8; c++) P.box(0.12, 0.03, 0.1, -0.72 + c * 0.15, b + 0.075, 0.27 + r * 0.13, { color: ACC.gray, r: 0.01 });
  P.box(0.2, 0.07, 0.3, 0.75, b + 0.035, 0.4, { color: ACC.white, r: 0.03 });        // мишка
};
const tv = (P) => {
  const b = UNIT;
  P.box(4 - 0.04, UNIT, 1 - 0.04, 0, UNIT / 2, 0, { color: WOOD, r: 0.04 });
  P.box(0.9, 0.08, 0.5, 0, b + 0.04, 0, { color: ACC.dgray });
  P.box(0.16, 0.5, 0.1, 0, b + 0.3, 0, { color: ACC.dgray });
  P.box(3.8, 2.2, 0.14, 0, b + 1.6, 0);                                              // корпус (основний колір)
  P.box(3.56, 1.96, 0.04, 0, b + 1.62, 0.08, { color: 0x4fc3f7, glow: true, r: 0.015 });
  P.box(3.56, 0.7, 0.02, 0, b + 0.98, 0.1, { color: 0x66bb6a, r: 0.01 });            // «картинка»: пагорби й сонце
  P.sph(0.28, 1.1, b + 2.1, 0.08, { color: ACC.yellow, glow: true });
  P.sph(0.05, 1.7, b + 0.6, 0.08, { color: ACC.red, glow: true });
};
const fridge = (P) => {
  const H = 12 * UNIT;
  P.box(2 - 0.04, H, 2 - 0.04, 0, H / 2, 0);
  P.box(1.9, 0.04, 0.04, 0, H * 0.66, 0.97, { color: ACC.gray, r: 0.015 });          // щілина між дверцятами
  P.box(0.1, 0.9, 0.1, 0.72, H * 0.82, 1.02, { color: METAL, r: 0.04 });             // ручки
  P.box(0.1, 1.3, 0.1, 0.72, H * 0.42, 1.02, { color: METAL, r: 0.04 });
  P.box(0.4, 0.28, 0.03, -0.45, H * 0.82, 0.98, { color: 0x4fc3f7, glow: true, r: 0.01 }); // табло
  P.studs(cells(2, 2), H);
};
const bed = (P) => {
  const B = 2 * UNIT;
  P.box(3 - 0.04, B, 5 - 0.04, 0, B / 2, 0, { color: WOOD });                        // рама
  P.box(3.3 - 0.4, 1.6, 0.2, 0, 0.8, -2.38, { color: WOOD });                         // спинка в головах
  P.box(2.8, 0.36, 4.6, 0, B + 0.18, 0.05, { color: ACC.white, r: 0.12 });           // матрац
  P.box(2.2, 0.26, 0.8, 0, B + 0.48, -1.75, { color: ACC.white, r: 0.12, shade: 0.94 }); // подушка
  P.box(2.9, 0.16, 3.2, 0, B + 0.42, 0.75, { r: 0.08 });                             // ковдра (основний колір)
  P.box(0.16, 0.5, 3.2, -1.44, B + 0.2, 0.75, { r: 0.06 });
  P.box(0.16, 0.5, 3.2, 1.44, B + 0.2, 0.75, { r: 0.06 });
};
const fireplace = (P) => {
  const H = 9 * UNIT;
  P.box(4 - 0.04, H - 0.3, 2 - 0.04, 0, (H - 0.3) / 2, 0);                            // цегляний корпус
  for (let r = 1; r < 6; r++) P.box(3.98, 0.03, 0.02, 0, r * (H - 0.3) / 6, 0.99, { color: 0xd7ccc8, r: 0.01 });
  P.box(2.2, 1.5, 0.1, 0, 0.85, 0.95, { color: 0x212121, r: 0.03 });                 // топка
  P.box(1.6, 0.16, 0.22, 0, 0.12, 1.05, { color: ACC.brown, r: 0.06 });             // поліна
  P.cone(0.28, 0.75, -0.45, 0.57, 1.06, { color: ACC.orange, glow: true });         // вогонь
  P.cone(0.34, 1.0, 0.05, 0.7, 1.08, { color: 0xff5722, glow: true });
  P.cone(0.24, 0.65, 0.5, 0.52, 1.06, { color: ACC.yellow, glow: true });
  P.box(4.3, 0.3, 2.3, 0, H - 0.15, 0.1, { color: WOOD });                          // полиця
  P.studs(cells(4, 2), H, { color: WOOD });
};

// ---------- Дах ----------
const SHINGLE = 0x5d4037;
// Скат w×d: низький край спереду (+z), рівна смужка з 1 рядом шипів ззаду — на неї ставимо наступний скат
const roofBody = (P, w, d) => {
  const H = BRICK_H, y0 = 0.14, run = d - 1;
  P.put(profileX([[0, 0], [d, 0], [d, y0], [1, H], [0, H]], w).translate(-w / 2, 0, -d / 2));
  P.studs(cells(w, 1).map(([x]) => [x, -d / 2 + 0.5]), H);
  return { H, y0, run, ang: Math.atan2(H - y0, run), len: Math.hypot(H - y0, run) };
};
const onSlope = (s, d, t, lift = 0.03) => {          // точка на схилі: t від 0 (низ) до 1 (верх)
  const a = t * s.run;
  return { y: s.y0 + (s.H - s.y0) * t + lift * Math.cos(s.ang), z: d / 2 - a + lift * Math.sin(s.ang) };
};
const roofSlope = (w, d) => (P) => {
  const s = roofBody(P, w, d), n = 4;
  for (let i = 0; i < n; i++) {
    const p = onSlope(s, d, (i + 0.5) / n, 0.035);
    P.box(w - 0.06, 0.06, s.len / n - 0.04, 0, p.y, p.z, { rx: s.ang, shade: 0.82, r: 0.02, roughness: 0.7, clearcoat: 0.1 });
  }
};
const solarRoof = (w, d) => (P) => {
  const s = roofBody(P, w, d);
  const p = onSlope(s, d, 0.5, 0.06), L = s.len * 0.86, W = w - 0.4;
  P.box(W + 0.12, 0.06, L + 0.12, 0, p.y, p.z, { color: METAL, rx: s.ang, r: 0.02 });
  const q = onSlope(s, d, 0.5, 0.1);
  P.box(W, 0.04, L, 0, q.y, q.z, { color: 0x0d47a1, rx: s.ang, r: 0.01, roughness: 0.1, clearcoat: 1 });
  const cols = w * 2, rows = 3, q2 = onSlope(s, d, 0.5, 0.125);
  for (let c = 1; c < cols; c++) P.box(0.025, 0.02, L, -W / 2 + c * W / cols, q2.y, q2.z, { color: 0x90caf9, rx: s.ang, r: 0.005 });
  for (let r = 1; r < rows; r++) {
    const t = 0.5 + (r / rows - 0.5) * 0.86, q3 = onSlope(s, d, t, 0.125);
    P.box(W, 0.02, 0.025, 0, q3.y, q3.z, { color: 0x90caf9, rx: s.ang, r: 0.005 });
  }
};
const ridge = (w, d) => (P) => {
  const H = BRICK_H, y0 = 0.14, h = d / 2;
  P.put(profileX([[0, 0], [d, 0], [d, y0], [h + 0.15, H], [h - 0.15, H], [0, y0]], w).translate(-w / 2, 0, -d / 2));
  const ang = Math.atan2(H - y0, h - 0.15), len = Math.hypot(H - y0, h - 0.15), n = 3;
  for (const side of [-1, 1]) for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n, a = t * (h - 0.15);
    P.box(w - 0.06, 0.06, len / n - 0.04, 0, y0 + (H - y0) * t + 0.035 * Math.cos(ang), side * (h - a + 0.035 * Math.sin(ang)) ,
      { rx: side * ang, shade: 0.82, r: 0.02, roughness: 0.7, clearcoat: 0.1 });
  }
  P.box(w - 0.02, 0.16, 0.36, 0, H + 0.02, 0, { shade: 0.7, r: 0.06 });             // коник
};
const solarPanel = (P) => {
  P.box(2 - 0.04, UNIT, 2 - 0.04, 0, UNIT / 2, 0, { r: 0.04 });
  const b = UNIT, ang = 0.55, c = Math.cos(ang), sn = Math.sin(ang);
  P.box(0.12, 0.9, 0.12, -0.7, b + 0.45, -0.55, { color: METAL });
  P.box(0.12, 0.9, 0.12, 0.7, b + 0.45, -0.55, { color: METAL });
  P.box(0.12, 0.2, 0.12, -0.7, b + 0.1, 0.55, { color: METAL });
  P.box(0.12, 0.2, 0.12, 0.7, b + 0.1, 0.55, { color: METAL });
  const y = b + 0.6;
  P.box(1.94, 0.06, 1.9, 0, y, 0, { color: METAL, rx: ang, r: 0.02 });
  P.box(1.8, 0.04, 1.76, 0, y + 0.04 * c, 0.04 * sn, { color: 0x0d47a1, rx: ang, r: 0.01, roughness: 0.1, clearcoat: 1 });
  for (let k = 1; k < 4; k++) P.box(0.025, 0.02, 1.76, -0.9 + k * 0.45, y + 0.065 * c, 0.065 * sn, { color: 0x90caf9, rx: ang, r: 0.005 });
  for (let k = 1; k < 3; k++) { const t = -0.88 + k * 0.587; P.box(1.8, 0.02, 0.025, 0, y + 0.065 * c - t * sn, 0.065 * sn + t * c, { color: 0x90caf9, rx: ang, r: 0.005 }); }
};
const brickChimney = (P) => {
  const H = 9 * UNIT;
  P.box(2 - 0.04, H, 2 - 0.04, 0, H / 2, 0);
  for (let r = 1; r < 9; r++) for (const [sx, sz, w, d] of [[0, 0.99, 1.98, 0.02], [0, -0.99, 1.98, 0.02], [0.99, 0, 0.02, 1.98], [-0.99, 0, 0.02, 1.98]])
    P.box(w, 0.03, d, sx, r * H / 9, sz, { color: 0xd7ccc8, r: 0.008 });
  P.box(2.2, 0.22, 2.2, 0, H + 0.11, 0, { color: ACC.dgray, r: 0.05 });
  P.cyl(0.4, 0.4, 0.3, 0, H + 0.36, 0, { color: 0x212121 });
  const SM = { color: 0xeceff1, opacity: 0.6, roughness: 0.9 };
  P.sph(0.32, 0.05, H + 0.8, 0, SM); P.sph(0.42, 0.3, H + 1.35, -0.1, SM); P.sph(0.5, 0.65, H + 2.0, -0.2, SM);
};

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
  def('p1x1', 'special', 'Пластина 1×1', 1, 1, 1, brick(1, 1, 1, 0.03), { color: ACC.yellow, kw: ['пластина'] }),
  def('p1x4', 'special', 'Пластина 1×4', 1, 4, 1, brick(1, 4, 1, 0.03), { color: ACC.yellow, kw: ['пластина'] }),
  def('p2x6', 'special', 'Пластина 2×6', 2, 6, 1, brick(2, 6, 1, 0.03), { color: ACC.yellow, kw: ['пластина'] }),
  def('p4x6', 'special', 'Пластина 4×6', 4, 6, 1, brick(4, 6, 1, 0.03), { color: ACC.green, kw: ['пластина', 'основа'] }),
  def('p6x6', 'special', 'Пластина 6×6', 6, 6, 1, brick(6, 6, 1, 0.03), { color: ACC.green, kw: ['пластина', 'основа'] }),
  def('rplate', 'special', 'Кругла пластина 2×2', 2, 2, 1, roundPlate, { color: ACC.yellow, kw: ['пластина', 'круг'] }),
  def('tile1x2', 'special', 'Гладка плитка 1×2', 1, 2, 1, tile(1, 2), { color: ACC.white, kw: ['плитка', 'гладка'] }),
  def('tile2x2', 'special', 'Гладка плитка 2×2', 2, 2, 1, tile(2, 2), { color: ACC.white, kw: ['плитка', 'гладка'] }),
  def('arch2', 'special', 'Мала арка 2×1', 2, 1, 6, arch(2, 1, 6, 0.55, 0.9), { kw: ['арка'] }),
  def('arch6', 'special', 'Велика арка 6×1', 6, 1, 9, arch(6, 1, 9, 2.0, 1.2), { kw: ['арка', 'ворота'] }),
  def('bridge', 'special', 'Місток 6×2', 6, 2, 6, arch(6, 2, 6, 2.0, 0), { color: ACC.brown, kw: ['міст', 'місток'] }),

  // Будівництво
  def('win21', 'build', 'Вікно 2×1', 2, 1, 6, windowPart(6), { color: ACC.white, kw: ['вікно'] }),
  def('win31', 'build', 'Високе вікно', 2, 1, 9, windowPart(9), { color: ACC.white, kw: ['вікно'] }),
  def('door', 'build', 'Двері', 2, 1, 6, door, { color: ACC.blue, kw: ['двері'] }),
  def('door5', 'build', 'Великі двері 5×5', 5, 1, 15, bigDoor(5, 15), { color: ACC.brown, kw: ['двері', 'ворота', 'великі'] }),
  def('chimney', 'build', 'Димохід', 1, 1, 12, chimney, { color: ACC.red, kw: ['труба', 'димохід'] }),
  def('fence', 'build', 'Паркан', 4, 1, 6, fence, { color: ACC.brown, kw: ['паркан', 'огорожа'] }),
  def('balcony', 'build', 'Балкон', 4, 2, 6, balcony, { color: ACC.white, kw: ['балкон'] }),
  def('stairs', 'build', 'Сходи', 2, 3, 9, stairs, { kw: ['сходи'] }),
  def('gable', 'build', 'Двосхилий дах', 2, 4, 3, gable(2, 4), { color: ACC.brown, kw: ['дах'] }),

  // Дім і меблі
  def('table', 'home', 'Стіл', 4, 2, 6, table, { color: WOOD, kw: ['стіл', 'меблі'] }),
  def('computer', 'home', 'Комп’ютер', 2, 2, 5, computer, { color: ACC.dgray, kw: ['комп’ютер', 'компютер', 'монітор', 'пк'] }),
  def('tv', 'home', 'Телевізор', 4, 1, 8, tv, { color: ACC.black, kw: ['телевізор', 'тв', 'екран'] }),
  def('fridge', 'home', 'Холодильник', 2, 2, 12, fridge, { color: ACC.white, kw: ['холодильник', 'кухня'] }),
  def('bed', 'home', 'Ліжко', 3, 5, 4, bed, { color: ACC.blue, kw: ['ліжко', 'спальня', 'меблі'] }),
  def('fireplace', 'home', 'Камін', 4, 2, 9, fireplace, { color: 0xa1452a, kw: ['камін', 'вогонь'] }),

  // Дах
  def('roof43', 'roof', 'Скат даху 4×3', 4, 3, 3, roofSlope(4, 3), { color: 0xc62828, kw: ['дах', 'скат', 'черепиця'] }),
  def('roof23', 'roof', 'Скат даху 2×3', 2, 3, 3, roofSlope(2, 3), { color: 0xc62828, kw: ['дах', 'скат', 'черепиця'] }),
  def('ridge42', 'roof', 'Гребінь даху 4×2', 4, 2, 3, ridge(4, 2), { color: 0xc62828, kw: ['дах', 'гребінь', 'коник'] }),
  def('solarroof', 'roof', 'Скат із сонячною панеллю', 4, 3, 3, solarRoof(4, 3), { color: 0xc62828, kw: ['сонячна', 'панель', 'дах', 'енергія'] }),
  def('solar', 'roof', 'Сонячна панель 2×2', 2, 2, 5, solarPanel, { color: ACC.gray, kw: ['сонячна', 'панель', 'енергія'] }),
  def('chimney2', 'roof', 'Цегляний димар 2×2', 2, 2, 9, brickChimney, { color: 0xa1452a, kw: ['димар', 'димохід', 'труба', 'дим'] }),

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
  def('cat', 'people', 'Котик', 2, 2, 6, cat, { color: ACC.orange, kw: ['кіт', 'тваринка'] }),
  def('bunny', 'people', 'Зайчик', 2, 2, 6, bunny, { color: ACC.white, kw: ['заєць', 'тваринка'] }),
  def('figure', 'people', 'Фігурка', 2, 2, 12, big(figure), { color: ACC.blue, kw: ['людинка', 'фігурка'] }),
  def('girl', 'people', 'Дівчинка', 2, 2, 12, big(girl), { color: ACC.pink, kw: ['людинка', 'дівчинка'] }),
  def('boy', 'people', 'Хлопчик у кепці', 2, 2, 12, big(boy), { color: ACC.red, kw: ['людинка', 'хлопчик'] }),
  def('astronaut', 'people', 'Космонавт', 2, 2, 12, big(astronaut), { color: ACC.white, kw: ['космонавт', 'людинка'] }),
  def('robotfig', 'people', 'Робот', 2, 2, 12, big(robotFig), { color: ACC.blue, kw: ['робот'] }),
  def('dog', 'people', 'Песик', 2, 2, 6, dog, { color: 0xa1887f, kw: ['собака', 'пес', 'тваринка'] }),
  def('bird', 'people', 'Пташка', 1, 1, 6, bird, { color: ACC.blue, kw: ['птах', 'пташка', 'тваринка'] }),
  def('fish', 'people', 'Рибка', 2, 2, 3, fish, { color: ACC.orange, kw: ['риба', 'рибка', 'тваринка'] }),
  def('turtle', 'people', 'Черепашка', 2, 2, 3, turtle, { color: ACC.dgreen, kw: ['черепаха', 'тваринка'] }),

  // Скло й світло
  def('glass1x1', 'light', 'Скляний блок 1×1', 1, 1, 3, glassBrick(1, 1, 3), { color: 0x81d4fa, kw: ['скло', 'прозорий'] }),
  def('glass1x2', 'light', 'Скляний блок 1×2', 1, 2, 3, glassBrick(1, 2, 3), { color: 0x81d4fa, kw: ['скло', 'прозорий'] }),
  def('glass2x2', 'light', 'Скляний блок 2×2', 2, 2, 3, glassBrick(2, 2, 3), { color: 0x81d4fa, kw: ['скло', 'прозорий'] }),
  def('glasspanel', 'light', 'Скляна стінка 1×4', 1, 4, 6, glassPanel, { color: 0x81d4fa, kw: ['скло', 'вікно', 'прозорий'] }),
  def('glow1x1', 'light', 'Світний блок 1×1', 1, 1, 3, glowBrick(1, 1, 3), { color: ACC.yellow, kw: ['світло', 'світний'] }),
  def('glow2x2', 'light', 'Світний блок 2×2', 2, 2, 3, glowBrick(2, 2, 3), { color: 0x69f0ae, kw: ['світло', 'світний'] }),
  def('lamp', 'light', 'Ліхтар', 1, 1, 10, lamp, { color: ACC.yellow, kw: ['ліхтар', 'світло', 'лампа'] }),
  def('crystal', 'light', 'Кристал', 1, 1, 6, crystal, { color: 0xe040fb, kw: ['кристал', 'світло'] }),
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
  win21: 'Window 2×1', win31: 'Tall window', door: 'Door', door5: 'Big door 5×5', table: 'Table', computer: 'Computer', tv: 'TV', fridge: 'Fridge', bed: 'Bed', fireplace: 'Fireplace', roof43: 'Roof slope 4×3', roof23: 'Roof slope 2×3', ridge42: 'Roof ridge 4×2', solarroof: 'Solar roof slope', solar: 'Solar panel 2×2', chimney2: 'Brick chimney 2×2', chimney: 'Chimney', fence: 'Fence',
  balcony: 'Balcony', stairs: 'Stairs', gable: 'Gable roof',
  tree: 'Tree', bush: 'Bush', flower: 'Flower', grass: 'Grass', rock: 'Rock', palm: 'Palm tree', spruce: 'Spruce',
  wheel: 'Wheel', car: 'Car', plane: 'Airplane', ship: 'Ship', rocket: 'Rocket',
  star: 'Star', heart: 'Heart', sun: 'Sun', cloud: 'Cloud', cat: 'Cat', bunny: 'Bunny', figure: 'Figure',
  p1x1: 'Plate 1×1', p1x4: 'Plate 1×4', p2x6: 'Plate 2×6', p4x6: 'Plate 4×6', p6x6: 'Plate 6×6',
  rplate: 'Round plate 2×2', tile1x2: 'Smooth tile 1×2', tile2x2: 'Smooth tile 2×2',
  arch2: 'Small arch 2×1', arch6: 'Big arch 6×1', bridge: 'Bridge 6×2',
  girl: 'Girl', boy: 'Boy with a cap', astronaut: 'Astronaut', robotfig: 'Robot', dog: 'Puppy', bird: 'Bird',
  fish: 'Fish', turtle: 'Turtle',
  glass1x1: 'Glass brick 1×1', glass1x2: 'Glass brick 1×2', glass2x2: 'Glass brick 2×2', glasspanel: 'Glass wall 1×4',
  glow1x1: 'Glowing brick 1×1', glow2x2: 'Glowing brick 2×2', lamp: 'Street lamp', crystal: 'Crystal',
};
const EN_CATS = {
  base: 'Basic bricks', special: 'Special parts', build: 'Buildings', nature: 'Nature', transport: 'Vehicles', deco: 'Decor',
  people: 'People & animals', light: 'Glass & light', home: 'Home & furniture', roof: 'Roof',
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
      if (o.userData.glow) o.material.emissive.setHex(color);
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
.bl-search{width:100%;box-sizing:border-box;padding:10px;border-radius:12px;border:2px solid #cfd8dc;font-size:16px;margin-bottom:8px}
.bl-tabs{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px}
.bl-tab{border:0;border-radius:12px;padding:8px 10px;min-height:40px;background:#e3f2fd;color:#0d47a1;font-size:14px;font-weight:700;cursor:pointer}
.bl-tab.on{background:#1e88e5;color:#fff}
.bl-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
.bl-item{border:3px solid transparent;border-radius:14px;background:#f5faff;padding:3px 3px 4px;cursor:grab;touch-action:pan-y;user-select:none;-webkit-user-select:none;-webkit-user-drag:none;display:flex;flex-direction:column;align-items:center;gap:1px}
.bl-item:hover{background:#e3f2fd}
.bl-item.on{border-color:#ff9800;background:#fff3e0}
.bl-item img{width:100%;aspect-ratio:1;display:block;pointer-events:none}
.bl-item span{font-size:11px;line-height:1.15;color:#37474f;font-weight:700;text-align:center;pointer-events:none;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;min-height:2.3em}`;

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

  let cat = 'all', current = null;
  const list = [{ id: 'all', name: UI.all }, ...CATEGORIES];
  const mark = () => grid.querySelectorAll('.bl-item').forEach(b => b.classList.toggle('on', b.dataset.id === current));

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
      const nm = document.createElement('span');
      nm.textContent = p.name;
      b.append(img, nm);
      b.addEventListener('pointerdown', e => onPointerDown && onPointerDown(p.id, e));
      grid.append(b);
    }
    mark();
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
  return { refresh: render, select(id) { current = id; mark(); } };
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
    const kk = this.N / 16;
    this.homePos = new THREE.Vector3(0, 16 * kk, 20 * kk);
    this.camera.position.copy(this.homePos);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.target.set(0, 0, 0);
    this.controls.enableDamping = true;
    this.controls.minDistance = 5;
    this.controls.maxDistance = 60 * Math.max(1, this.N / 16);
    this.controls.maxPolarAngle = Math.PI / 2 - 0.05;

    // Світло і м'які тіні
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(7 * this.N / 16, 16 * this.N / 16, 9 * this.N / 16);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sh = this.N * 0.9;
    Object.assign(sun.shadow.camera, { left: -sh, right: sh, top: sh, bottom: -sh, near: 1, far: 30 + this.N * 3 });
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
    return (rot & 1) ? { W: p.d, D: p.w } : { W: p.w, D: p.d };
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
    obj.rotation.y = ((rot | 0) % 4) * Math.PI / 2;
    obj.position.set(-this.N / 2 + cx + chk.W / 2, chk.y, -this.N / 2 + cz + chk.D / 2);
    rot = (rot | 0) % 4;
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
  place(id, cx, cz, rot = 0, color) {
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
    const newRot = ((rot | 0) + 1) % 4;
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
  showGhost(id, cx, cz, rot = 0, color) {
    const c = color ?? getPart(id).color;
    const chk = this.canPlace(id, rot, cx, cz);
    const key = `${id}|${cx}|${cz}|${rot}|${c}|${chk.ok}|${chk.y}`;
    if (key === this._ghostKey) return;
    this.hideGhost();
    this._ghostKey = key;
    const g = createPart(id, { color: c });
    g.rotation.y = ((rot | 0) % 4) * Math.PI / 2;
    g.position.set(-this.N / 2 + cx + chk.W / 2, chk.y, -this.N / 2 + cz + chk.D / 2);
    const tint = chk.ok ? c : 0xff5252;
    g.traverse(o => {
      if (o.isMesh) {
        o.material.dispose();
        o.material = mat(tint, { opacity: 0.55 });
        o.castShadow = false;
      }
    });
    // Слід деталі на поверхні: видно, які шипи вона займе
    const p = getPart(id);
    const foot = new THREE.Mesh(new THREE.PlaneGeometry(p.w - 0.06, p.d - 0.06),
      new THREE.MeshBasicMaterial({ color: chk.ok ? 0xffffff : 0xff1744, transparent: true, opacity: 0.55, depthWrite: false }));
    foot.rotation.x = -Math.PI / 2;
    foot.position.y = 0.03;
    foot.renderOrder = 2;
    g.add(foot);
    this._ghost = g;
    this.scene.add(g);
  }

  // Чи торкнулися «привида» (деталі, яку тримаємо)
  hitGhost(x, y) {
    if (!this._ghost) return false;
    this._setRay(x, y);
    return this._rc.intersectObject(this._ghost, true).length > 0;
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
    return JSON.stringify({ v: 2, n: this.N, items: this.snapshot() });
  }

  load(str) {
    const d = JSON.parse(str);
    const list = Array.isArray(d) ? d : (d.items || []);
    const n = Array.isArray(d) ? 16 : (d.n || this.N);
    const off = Math.max(0, Math.floor((this.N - n) / 2));
    this._load(list.map(e => ({ ...e, cx: e.cx + off, cz: e.cz + off, rot: (e.rot | 0) % 4 })));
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
