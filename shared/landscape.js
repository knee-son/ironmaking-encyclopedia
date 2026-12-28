/* =====================================================================
   Open country for the outdoor pages: ground mesh, grass, trees, ridges
   ===================================================================== */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { V3, C, TAU, clamp, mulberry32 } from './core.js';

// a disc of ground, fine in the middle and coarse far out; height(x, z) and color(x, z, out) come from the page.
// ringAt(t) gives the radius of the ring at t = 0..1, for a wide site that needs its detail farther out
export function makeGround({ radius = 320, rings = 380, segs = 360, power = 2.2, ringAt = (t) => radius * Math.pow(t, power), height, color, map, uvScale = 2.2, bump = 1.5 }) {
  const n = 1 + rings * segs, pos = new Float32Array(n * 3), cols = new Float32Array(n * 3), uvs = new Float32Array(n * 2), idx = [], c = new THREE.Color();
  for (let k = 0; k < n; k++) {
    const i = k === 0 ? 0 : 1 + Math.floor((k - 1) / segs), a = ((k - 1) % segs) / segs * TAU, r = i === 0 ? 0 : ringAt(i / rings), x = Math.cos(a) * r, z = Math.sin(a) * r;
    pos.set([x, height(x, z), z], k * 3); color(x, z, c); cols.set([c.r, c.g, c.b], k * 3); uvs.set([x / uvScale, z / uvScale], k * 2);
  }
  for (let j = 0; j < segs; j++) idx.push(0, 1 + (j + 1) % segs, 1 + j);
  for (let i = 1; i < rings; i++) { const a0 = 1 + (i - 1) * segs, a1 = a0 + segs; for (let j = 0; j < segs; j++) { const j1 = (j + 1) % segs; idx.push(a0 + j, a0 + j1, a1 + j, a0 + j1, a1 + j1, a1 + j); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(cols, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, map, bumpMap: map, bumpScale: bump, roughness: 0.96 })); m.receiveShadow = true; return m;
}

// tufts that sway in the wind; pick() returns [x, y, z, density 0..1] or null, color(x, z, out) the tint
export function makeGrass({ patchMat, rand, n, pick, color, size = 1 }) {
  const pos = [], col = [], idx = [], r = mulberry32(5); let v = 0;
  for (let b = 0; b < 7; b++) {
    const a = r() * TAU, lean = 0.15 + r() * 0.4, h = 0.16 + r() * 0.28, w = 0.014 + r() * 0.012, ox = Math.cos(a) * 0.04 * r(), oz = Math.sin(a) * 0.04 * r(), dx = Math.cos(a), dz = Math.sin(a);
    for (let s = 0; s <= 3; s++) {
      const t = s / 3, ww = w * (1 - t * 0.9), bx = ox + dx * lean * h * t * t, bz = oz + dz * lean * h * t * t, by = h * t, sh = 0.5 + 0.5 * t;
      pos.push(bx + dz * ww, by, bz - dx * ww, bx - dz * ww, by, bz + dx * ww); col.push(sh, sh, sh, sh, sh, sh);
      if (s < 3) idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
      v += 2;
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => i % 3 === 1 ? 1 : 0), 3)); g.setIndex(idx);
  const mat = patchMat(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.85 }), {
    clip: false, key: 'grass', vPars: 'uniform float uTime;',
    normal: 'normal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);',   // both sides of a blade catch the light from above
    vBegin: /* glsl */`
#ifdef USE_INSTANCING
  vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
#else
  vec3 ip = vec3(0.0);
#endif
  float wy = position.y * position.y * 5.0;
  transformed.x += (sin(uTime * 1.6 + ip.x * 0.7 + ip.z * 0.4) * 0.035 + sin(uTime * 3.9 + ip.z * 2.0) * 0.01) * wy;
  transformed.z += cos(uTime * 1.3 + ip.z * 0.6 + ip.x * 0.2) * 0.025 * wy;`,
  });
  const mesh = new THREE.InstancedMesh(g, mat, n), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color(); let k = 0;
  for (let tries = 0; tries < n * 8 && k < n; tries++) {
    const p = pick(); if (!p) continue;
    const [x, y, z, d] = p, sc = size * (0.7 + rand()) * (0.6 + d * 0.6);
    m4.compose(V3(x, y - 0.01, z), q.setFromAxisAngle(V3(0, 1, 0), rand() * TAU), V3(sc, sc * (0.8 + rand() * 0.6), sc)); mesh.setMatrixAt(k, m4);
    color(x, z, c); mesh.setColorAt(k++, c.multiplyScalar(0.95 + rand() * 0.35));
  }
  mesh.count = k; mesh.receiveShadow = true; return mesh;
}

const noUV = (g) => { if (g.attributes.uv) g.deleteAttribute('uv'); return g.index ? g.toNonIndexed() : g; };
// a spruce about 9 m tall: drooping tiers of branches, darker underneath
export function spruceGeo(seed, geo, { h = 9, dark = '#16241a', light = '#3c5a34' } = {}) {
  const r = mulberry32(seed), parts = [], trunk = new THREE.CylinderGeometry(0.05, 0.17, h * 0.5, 6); trunk.translate(0, h * 0.25, 0); parts.push(geo.paint(trunk, C('#4a3b30'), C('#2c231c')));
  const N = 9, cd = C(dark), cl = C(light), c = new THREE.Color();
  for (let k = 0; k < N; k++) {
    const t = k / (N - 1), rad = (1 - t) * 1.55 + 0.16, y = h * (0.13 + 0.8 * t), ch = h * 0.2 * (1.1 - 0.35 * t), seg = 11;
    const g = new THREE.ConeGeometry(rad * (0.9 + r() * 0.2), ch, seg, 2, true); g.rotateY(r() * 3); const p = g.attributes.position, cols = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), yy = p.getY(i), z = p.getZ(i), e = 0.5 - yy / ch, j = 1 + (((i * 7 + k * 3) % 5) - 2) * 0.11 * e;   // ragged edge, tips drooping
      p.setXYZ(i, x * j, yy - e * e * 0.18 * rad + (j - 1) * 0.3, z * j);
      c.copy(cd).lerp(cl, clamp(e * 0.8 + t * 0.25 + (r() - 0.5) * 0.3, 0, 1)); cols.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3)); g.translate(0, y + ch / 2, 0); g.computeVertexNormals(); parts.push(g);
  }
  return mergeGeometries(parts.map(noUV));
}
// a birch: white trunk, loose crown
export function birchGeo(seed, geo) {
  const r = mulberry32(seed), parts = [], trunk = new THREE.CylinderGeometry(0.05, 0.13, 5.4, 7, 6); trunk.translate(0, 2.7, 0); parts.push(geo.paint(trunk, C('#e4ded2'), C('#5a544c'), 2.6));
  for (let k = 0; k < 18; k++) {
    const t = k / 17, a = k * 2.4 + r(), d = (0.3 + r() * 0.75) * (1.15 - 0.75 * t), b = new THREE.IcosahedronGeometry(0.34 + r() * 0.3, 1); b.scale(1.15, 0.95, 1.15); b.translate(Math.cos(a) * d, 2.5 + t * 4.1, Math.sin(a) * d);
    parts.push(geo.paint(geo.jitter(b, 0.2, 3.1 + seed), C('#3c5224'), C('#76863c'), 1.4));
  }
  return mergeGeometries(parts.map(noUV));
}
// broadleaf trees: a trunk and a crown of leafy blobs
const crown = (geo, r, k, dark, light, freq) => { geo.paint(geo.jitter(r, k[0], k[1]), C(dark), C(light), freq); return r; };
// a tall, narrow poplar, about 10 m
export function poplarGeo(seed, geo) {
  const r = mulberry32(seed), trunk = new THREE.CylinderGeometry(0.1, 0.2, 4, 7); trunk.translate(0, 2, 0); const parts = [geo.paint(trunk, C('#5b5249'), C('#3a332c'))];
  for (let k = 0; k < 7; k++) {
    const b = new THREE.IcosahedronGeometry((0.95 - Math.abs(k - 2.5) * 0.14) * (0.85 + r() * 0.3), 1); b.scale(1, 1.9, 1); b.translate((r() - 0.5) * 0.3, 2.4 + k * 1.05, (r() - 0.5) * 0.3);
    parts.push(crown(geo, b, [0.16, 1.6 + seed], '#2c3d1f', '#5a6a2e', 1));
  }
  return mergeGeometries(parts.map(noUV));
}
// a round-headed elm, about 5.5 m
export function elmGeo(seed, geo) {
  const r = mulberry32(seed), trunk = new THREE.CylinderGeometry(0.12, 0.24, 3, 7); trunk.translate(0, 1.5, 0); const parts = [geo.paint(trunk, C('#4a3b2c'), C('#2e241b'))];
  for (let k = 0; k < 7; k++) {
    const a = r() * TAU, d = k === 0 ? 0 : 0.7 + r() * 0.6, b = new THREE.IcosahedronGeometry(1 + r() * 0.7, 1); b.translate(Math.cos(a) * d, 3.4 + r() * 1.1 + (k === 0 ? 0.5 : 0), Math.sin(a) * d);
    parts.push(crown(geo, b, [0.28, 1.2 + seed], '#2b3a1d', '#5e652d', 0.8));
  }
  return mergeGeometries(parts.map(noUV));
}
// a weeping willow, about 4 m, for the edge of water
export function willowGeo(seed, geo) {
  const r = mulberry32(seed), trunk = new THREE.CylinderGeometry(0.16, 0.3, 2.4, 7); trunk.translate(0, 1.2, 0); trunk.rotateZ(0.12);
  const dome = new THREE.IcosahedronGeometry(1.6, 1); dome.scale(1.15, 0.7, 1.15); dome.translate(0.25, 3.1, 0);
  const parts = [geo.paint(trunk, C('#4b4236'), C('#2f2920')), crown(geo, dome, [0.25, 1.4 + seed], '#475a26', '#7d8a3c', 0.9)];
  for (let k = 0; k < 14; k++) {
    const a = k / 14 * TAU + r() * 0.3, d = 1.2 + r() * 0.5, h = 1.6 + r(), b = new THREE.ConeGeometry(0.35 + r() * 0.2, h, 6, 2); b.rotateX(Math.PI); b.translate(0.25 + Math.cos(a) * d, 3.2 - h / 2, Math.sin(a) * d);
    parts.push(crown(geo, b, [0.08, 2.2], '#56682b', '#8a9642', 1.2));
  }
  return mergeGeometries(parts.map(noUV));
}
// a palmyra (toddy) palm: a straight dark trunk and a round head of stiff, pleated fan leaves; the oldest hang dead below
export function palmyraGeo(seed, geo, { h = 8, leaves = 26 } = {}) {
  const r = mulberry32(seed), trunk = new THREE.CylinderGeometry(0.15, 0.24, h, 9, 8), tp = trunk.attributes.position, lean = (r() - 0.5) * 0.7;
  trunk.translate(0, h / 2, 0); for (let i = 0; i < tp.count; i++) { const t = tp.getY(i) / h; tp.setX(i, tp.getX(i) * (1 + 0.5 * Math.pow(1 - t, 6)) + lean * t * t); tp.setZ(i, tp.getZ(i) * (1 + 0.5 * Math.pow(1 - t, 6))); }
  trunk.computeVertexNormals(); const parts = [geo.paint(trunk, C('#5a5048'), C('#2f2822'), 2)], fresh = C('#3f5a2c'), pale = C('#7c8a45'), dead = C('#8a7148'), c = new THREE.Color();
  for (let k = 0; k < leaves; k++) {
    const t = k / (leaves - 1), el = -0.95 + 2.35 * Math.pow(t, 0.8), az = k * 2.4 + r() * 0.5, stalk = 0.75 + r() * 0.25, R = 0.62 + r() * 0.2, N = 14, pos = [], col = [];
    c.copy(el < -0.45 ? dead : fresh).lerp(pale, r() * 0.45);
    const tip = (j) => { const a = -1.75 + 3.5 * j / N, d = R * (j % 2 ? 1 : 0.8) * (1 - 0.12 * Math.abs(a)); return [stalk + Math.cos(a) * d, (j % 2 ? 0.05 : -0.05) - 0.12 * d, Math.sin(a) * d]; };
    const tri = (a, b, d, k0, k1) => { pos.push(...a, ...b, ...d); for (const q of [k0, k1, k1]) col.push(c.r * q, c.g * q, c.b * q); };
    tri([0, 0, -0.02], [0, 0, 0.02], [stalk, 0, 0], 0.7, 0.8);
    for (let j = 0; j < N; j++) tri([stalk, 0, 0], tip(j), tip(j + 1), 0.6, 1.05);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.rotateX((r() - 0.5) * 0.9); g.rotateZ(el); g.rotateY(az); g.translate(lean, h, 0); g.computeVertexNormals(); parts.push(g);
  }
  return mergeGeometries(parts.map(noUV));
}
// a dry-country shrub about 1.2 m high; `flower` strews blossom over it (avaram's is yellow)
export function shrubGeo(seed, geo, { dark = '#4a5a2a', light = '#8a9448', flower = null } = {}) {
  const r = mulberry32(seed), parts = [];
  for (let k = 0; k < 9; k++) {
    const a = r() * TAU, d = 0.42 * Math.sqrt(r()), b = new THREE.IcosahedronGeometry(0.2 + r() * 0.16, 2); b.scale(1, 0.85, 1); b.translate(Math.cos(a) * d, 0.35 + r() * 0.55 * (1 - d), Math.sin(a) * d);
    parts.push(crown(geo, b, [0.14, 9 + seed], dark, light, 2.5));
  }
  if (flower) for (let k = 0; k < 46; k++) {
    const a = r() * TAU, e = r() * 1.35, R = 0.5 + r() * 0.12, b = new THREE.TetrahedronGeometry(0.035 + r() * 0.02); b.translate(Math.cos(a) * Math.cos(e) * R, 0.55 + Math.sin(e) * R, Math.sin(a) * Math.cos(e) * R);
    parts.push(geo.paint(b, C(flower), C(flower)));
  }
  return mergeGeometries(parts.map(noUV));
}
export const treeMat = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, flatShading: true, side: THREE.DoubleSide });
// n trees where pick() allows; it returns [x, y, z] or null
export function plant(geo, mat, n, pick, rand, { min = 0.75, max = 1.35, cast = false } = {}) {
  const mesh = new THREE.InstancedMesh(geo, mat, n), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color(); let k = 0;
  for (let tries = 0; tries < n * 40 && k < n; tries++) {
    const p = pick(); if (!p) continue; const s = min + rand() * (max - min);
    m4.compose(V3(p[0], p[1] - 0.12, p[2]), q.setFromAxisAngle(V3(0, 1, 0), rand() * TAU), V3(s * (0.9 + rand() * 0.2), s, s * (0.9 + rand() * 0.2))); mesh.setMatrixAt(k, m4);
    mesh.setColorAt(k++, c.setScalar(0.62 + rand() * 0.4));
  }
  mesh.count = k; mesh.castShadow = cast; mesh.receiveShadow = true; return mesh;
}
// a distant ridge all round the horizon
export function makeRidge({ R, h0, h1, seed, color, fbm2, y0 = -6 }) {
  const segs = 360, pos = [], idx = [];
  for (let j = 0; j <= segs; j++) {
    const a = j / segs * TAU, cx = Math.cos(a), sz = Math.sin(a), h = h0 + (h1 - h0) * clamp(0.5 + fbm2(cx * 2.2 + seed, sz * 2.2 - seed, 6) * 1.1, 0, 1), r = R * (1 + 0.08 * fbm2(cx * 3 + seed, sz * 3, 2));
    pos.push(cx * r, y0, sz * r, cx * r, h, sz * r); if (j < segs) { const b = j * 2; idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: C(color), side: THREE.DoubleSide }));
}
