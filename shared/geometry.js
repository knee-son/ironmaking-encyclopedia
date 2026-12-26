/* =====================================================================
   Geometry helpers: logs, planks, rough stones, lumps, heaps, ribbons
   ---------------------------------------------------------------------
   logGeo, plankGeo and blockGeo return closed solids with matching
   attributes, so hundreds of them can go into one Batch and draw in a
   single call. Each carries its own extent (aCtr, aAx, aUp), so the
   cross-section knows where it is cut: see PIECE and WOOD in surfaces.js.

   createGeo({ rand, rr, n3, fbm3 }) returns the makers that need the
   page's seeded noise (jitter, paint, lumps, mounds, scatterOn).
   ===================================================================== */
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { V3, C, TAU, clamp, piecewise } from './core.js';

const cross = (a, b) => V3().crossVectors(a, b);

// many small solids drawn as one mesh
export class Batch {
  constructor() { this.parts = []; }
  add(...geos) { this.parts.push(...geos.flat()); return this; }
  mesh(mat, { cast = true, receive = true } = {}) {
    const m = new THREE.Mesh(mergeGeometries(this.parts), mat);
    m.castShadow = cast; m.receiveShadow = receive; this.parts = []; return m;
  }
}

// a piece's extent: it starts at `ctr` and runs along `ax` (its full length); `up` is half its thickness
// and `half` half its width. No `up` means round, with radius `half`
function extent(g, ctr, ax, up, half) {
  const n = g.attributes.position.count, a = new Float32Array(n * 3), b = new Float32Array(n * 3), c = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { a.set([ctr.x, ctr.y, ctr.z], i * 3); b.set([ax.x, ax.y, ax.z], i * 3); c.set([up ? up.x : 0, up ? up.y : 0, up ? up.z : 0, half], i * 4); }
  g.setAttribute('aCtr', new THREE.BufferAttribute(a, 3)); g.setAttribute('aAx', new THREE.BufferAttribute(b, 3)); g.setAttribute('aUp', new THREE.BufferAttribute(c, 4)); return g;
}

/* ---- timber ---- */
function timber(pos, nor, uv, col, idx) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); return g;
}

// a round log from a to b; colours multiply the wood texture
export function logGeo(a, b, r0, r1 = r0, { seg = 12, rows = 4, color = '#ffffff', end = '#e8cfa0', rough = 0.07, seed = 0 } = {}) {
  const ax = V3().subVectors(b, a), L = ax.length(); ax.normalize();
  const s = Math.abs(ax.y) > 0.9 ? V3(1, 0, 0) : V3(0, 1, 0); s.addScaledVector(ax, -s.dot(ax)).normalize();
  const t = cross(ax, s), c0 = C(color), c1 = C(end), pos = [], nor = [], uv = [], col = [], idx = [];
  const rad = (i, th) => (r0 + (r1 - r0) * i / rows) * (1 + rough * (0.6 * Math.sin(th * 2 + seed * 3.1 + i * 0.7) + 0.4 * Math.sin(th * 3 + seed * 5.3 - i * 1.3)));
  const P = V3(), D = V3();
  const at = (i, j) => { const th = (j % seg) / seg * TAU; D.copy(s).multiplyScalar(Math.cos(th)).addScaledVector(t, Math.sin(th)); P.copy(a).addScaledVector(ax, L * i / rows).addScaledVector(D, rad(i, th)); };
  for (let i = 0; i <= rows; i++) for (let j = 0; j <= seg; j++) {
    at(i, j); pos.push(P.x, P.y, P.z); nor.push(D.x, D.y, D.z); uv.push(L * i / rows / 1.5 + seed * 0.37, j / seg * r0 * 12 + seed * 0.61); col.push(c0.r, c0.g, c0.b);
    if (i < rows && j < seg) { const k = i * (seg + 1) + j, m = k + seg + 1; idx.push(k, k + 1, m, k + 1, m + 1, m); }
  }
  for (const [i, sg, e] of [[0, -1, a], [rows, 1, b]]) {
    const k = pos.length / 3; pos.push(e.x, e.y, e.z); nor.push(ax.x * sg, ax.y * sg, ax.z * sg); uv.push(0.5, 0.5); col.push(c1.r * 0.7, c1.g * 0.7, c1.b * 0.7);
    for (let j = 0; j <= seg; j++) {
      at(i, j); pos.push(P.x, P.y, P.z); nor.push(ax.x * sg, ax.y * sg, ax.z * sg); uv.push(0.5 + 0.02 * D.x, 0.5 + 0.02 * D.z); col.push(c1.r, c1.g, c1.b);
      if (j < seg) sg > 0 ? idx.push(k, k + 1 + j, k + 2 + j) : idx.push(k, k + 2 + j, k + 1 + j);
    }
  }
  return extent(timber(pos, nor, uv, col, idx), a, ax.multiplyScalar(L), null, Math.max(r0, r1) * (1 + rough));
}

// a squared plank or beam from a to b, w wide and t thick (t is measured along `up`)
export function plankGeo(a, b, w, t, { up = V3(0, 1, 0), color = '#ffffff', end = '#e8cfa0', seed = 0 } = {}) {
  const X = V3().subVectors(b, a), L = X.length(); X.normalize();
  let Y = up.clone().addScaledVector(X, -up.dot(X)); if (Y.lengthSq() < 1e-4) Y = V3(1, 0, 0).addScaledVector(X, -X.x); Y.normalize();
  const Z = cross(X, Y), g = new THREE.BoxGeometry(L, t, w), p = g.attributes.position, n = p.count, uv = [], col = [], c0 = C(color), c1 = C(end), nn = g.attributes.normal;
  for (let i = 0; i < n; i++) {
    const e = Math.abs(nn.getX(i)) > 0.5, c = e ? c1 : c0;
    uv.push(p.getX(i) / 1.5 + seed * 0.37, (p.getZ(i) + p.getY(i)) / 0.75 + seed * 0.61); col.push(c.r, c.g, c.b);
  }
  g.applyMatrix4(new THREE.Matrix4().makeBasis(X, Y, Z).setPosition(V3().addVectors(a, b).multiplyScalar(0.5)));
  return extent(timber([...p.array], [...nn.array], uv, col, [...g.index.array]), a, X.multiplyScalar(L), Y.multiplyScalar(t / 2), w / 2);
}

/* ---- rough stones ---- */
const BLOCK = (() => {   // a cube with rounded edges, -1..1
  let g = new THREE.BoxGeometry(2, 2, 2, 3, 2, 3); g.deleteAttribute('uv'); g.deleteAttribute('normal'); g = mergeVertices(g);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = Math.pow(Math.abs(x) ** 7 + Math.abs(y) ** 7 + Math.abs(z) ** 7, -1 / 7); p.setXYZ(i, x * k, y * k, z * k); }
  return g;
})();
// one stone, w × h × d, centred at `at` and turned by `yaw`; n3 is the page's noise
export function blockGeo(w, h, d, at, yaw, color, n3, { seed = 0, rough = 0.1, tilt = 0 } = {}) {
  const g = BLOCK.clone(), p = g.attributes.position, n = p.count, col = new Float32Array(n * 3), c = C(color), m = Math.min(w, h, d) * rough;
  for (let i = 0; i < n; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), o = seed * 7.13;
    p.setXYZ(i, x * w / 2 + n3(x * 1.1 + o, y * 1.1, z * 1.1) * m, y * h / 2 + n3(x * 1.1, y * 1.1 + o, z * 1.1) * m, z * d / 2 + n3(x * 1.1, y * 1.1, z * 1.1 + o) * m);
    col.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const m4 = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(tilt, yaw, 0, 'YXZ')), X = V3(w, 0, 0).applyMatrix4(m4), Y = V3(0, h / 2, 0).applyMatrix4(m4);
  g.applyMatrix4(m4.setPosition(at)); g.computeVertexNormals(); return extent(g, V3(at.x, at.y, at.z).addScaledVector(X, -0.5), X, Y, d / 2);
}

/* ---- closed solids of revolution, with any plan ----
   rings are objects with a height `y`; rOf(ring, theta) gives the radius there */
export function ringLathe(rings, segs, rOf, { disp, color, attrs } = {}) {
  const n = rings.length, N = n * segs, pos = new Float32Array(N * 3), cols = color ? new Float32Array(N * 3) : null, extra = {}, c = new THREE.Color(), idx = [];
  if (attrs) for (const k in attrs) extra[k] = new Float32Array(N);
  for (let i = 0; i < n; i++) for (let j = 0; j < segs; j++) {
    const th = j / segs * TAU, k = i * segs + j, q = rings[i]; let r = rOf(q, th), x = Math.cos(th) * r, z = Math.sin(th) * r, y = q.y;
    if (disp && r > 1e-4) { const d = disp(q, th, x, z); r += d.r || 0; y += d.y || 0; x = Math.cos(th) * r; z = Math.sin(th) * r; }
    pos.set([x, y, z], k * 3);
    if (cols) { color(q, th, x, y, z, c); cols.set([c.r, c.g, c.b], k * 3); }
    if (attrs) for (const a in attrs) extra[a][k] = attrs[a](q, th, x, y, z);
    if (i < n - 1) { const j1 = (j + 1) % segs, a = k, b = i * segs + j1; idx.push(a, b, a + segs, b, b + segs, a + segs); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  if (cols) g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  for (const a in extra) g.setAttribute(a, new THREE.BufferAttribute(extra[a], 1));
  g.setIndex(idx); g.computeVertexNormals(); return g;
}
// round, from [radius, height] rows
export const latheSolid = (prof, segs) => ringLathe(prof.map(([r, y]) => ({ r, y })), segs, (q) => q.r);

// a closed, hollow pipe along a curve, so a cross-section shows its bore; rOut and rIn may be functions of t
export function hollowTube(curve, rOut, rIn, segs = 40, rad = 14) {
  const f = (r) => typeof r === 'function' ? r : () => r;
  const tube = (rf, flip) => {
    const g = new THREE.TubeGeometry(curve, segs, 1, rad, false), p = g.attributes.position, nn = g.attributes.normal;
    for (let i = 0; i < p.count; i++) { const t = Math.floor(i / (rad + 1)) / segs, k = f(rf)(t) - 1; p.setXYZ(i, p.getX(i) + nn.getX(i) * k, p.getY(i) + nn.getY(i) * k, p.getZ(i) + nn.getZ(i) * k); }
    if (flip) { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } for (let i = 0; i < nn.count; i++) nn.setXYZ(i, -nn.getX(i), -nn.getY(i), -nn.getZ(i)); }
    return g;
  };
  const cap = (t, dir) => {
    const g = new THREE.RingGeometry(f(rIn)(t), f(rOut)(t), rad), T = curve.getTangentAt(t).multiplyScalar(dir), P = curve.getPointAt(t);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V3(0, 0, 1), T)); g.translate(P.x, P.y, P.z); return g;
  };
  return mergeGeometries([tube(rOut, false), tube(rIn, true), cap(0, -1), cap(1, 1)]);
}

/* ---- the makers that use the page's noise ---- */
export function createGeo({ rand, rr, n3, fbm3 }) {
  function paint(geo, colA, colB, k = 0.6) {
    const p = geo.attributes.position, cols = new Float32Array(p.count * 3), c = new THREE.Color();
    for (let i = 0; i < p.count; i++) { c.copy(colA).lerp(colB, clamp(0.5 + n3(p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k), 0, 1)); cols.set([c.r, c.g, c.b], i * 3); }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3)); return geo;
  }
  function jitter(geo, amt, k = 1.7) {
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      p.setXYZ(i, x + n3(x * k, y * k, z * k + 3) * amt, y + n3(x * k + 7, y * k, z * k) * amt * 0.6, z + n3(x * k, y * k + 11, z * k) * amt);
    }
    geo.computeVertexNormals(); return geo;
  }
  function lump(detail = 1, rough = 0.3, seed = 1, stretch = [1, 1, 1]) {
    let g = new THREE.IcosahedronGeometry(1, detail); g.deleteAttribute('uv'); g.deleteAttribute('normal'); g = mergeVertices(g);
    const p = g.attributes.position, o = seed * 13.7;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), d = 1 + rough * fbm3(x * 1.3 + o, y * 1.3, z * 1.3 - o, 3) * 1.6;
      p.setXYZ(i, x * d * stretch[0], y * d * stretch[1], z * d * stretch[2]);
    }
    g.computeVertexNormals(); return g;
  }
  // a heap from a [radius, height] table
  function mound(table, segs, mat) {
    const g = latheSolid([...table, [table[table.length - 1][0], -0.15], [0, -0.15]], segs), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), d = 1 + 0.1 * fbm3(x * 0.9, y * 1.5, z * 0.9, 3); p.setXYZ(i, x * d, y, z * d); }
    g.computeVertexNormals(); const m = new THREE.Mesh(g, mat); m.receiveShadow = true; return m;
  }
  const heapH = (table) => (r) => piecewise(table, r);
  // pieces strewn over a heap (or flat ground: hFn = () => 0) round `center`
  function scatterOn(mesh, n, hFn, rMax, sMin, sMax, sy, colorFn, center, squash = 1) {
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const a = rand() * TAU, r = rMax * Math.sqrt(rand()), s = rr(sMin, sMax); q.random();
      m4.compose(V3(center.x + Math.cos(a) * r, center.y + hFn(r) - s * 0.25, center.z + Math.sin(a) * r * squash), q, V3(s, s * sy, s * (0.8 + rand() * 0.4)));
      mesh.setMatrixAt(i, m4); mesh.setColorAt(i, colorFn(c));
    }
    mesh.castShadow = mesh.receiveShadow = true; return mesh;
  }
  // a stick of charcoal
  const charcoalGeo = () => { let g = new THREE.BoxGeometry(1, 1, 1, 2, 2, 2); g.deleteAttribute('uv'); g.deleteAttribute('normal'); g = mergeVertices(g); jitter(g, 0.12, 3.1); g.scale(0.5, 0.38, 1.1); return g; };
  return { paint, jitter, lump, mound, heapH, scatterOn, charcoalGeo };
}
