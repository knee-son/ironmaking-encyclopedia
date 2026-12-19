/* =====================================================================
   Bloomery (~1200 BCE). The page-specific scene, content and sound; the
   shared machinery (renderer, cross-section, labels, UI, time of day,
   camera, audio engine, loop) lives in ../shared/.
   ===================================================================== */
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { $, setLoad, makeRandom, mulberry32, clamp, lerp, degToRad, radToDeg, sstep, V3, C, TAU, easeIO, reduceMotion, piecewise, heatRampJS } from '../shared/core.js';
import { GLSL_COMMON } from '../shared/glsl.js';
import { createStage } from '../shared/stage.js';
import { createCutaway } from '../shared/cutaway.js';
import { tileFbm, canvasTex, putField, wrapDraw, polyline, makeClayDetail, makeGroundDetail, makePuffTex, makeLeatherTex, woodTex, makeWickerTex, makeThatchTex } from '../shared/textures.js';
import { createSky, createDaylight, makeFillFollower } from '../shared/sky.js';
import { createLabels } from '../shared/labels.js';
import { mountChrome, createStoryUI } from '../shared/ui.js';
import { createTOD, applyOutdoor } from '../shared/tod.js';
import { createFlights, createViewOffset } from '../shared/camera.js';
import { createAudio } from '../shared/audio.js';
import { startLoop } from '../shared/loop.js';

mountChrome({
  tod: ['day', 'dusk', 'night'],
  cutInfo: `<p>Slices the furnace down the middle, as an archaeologist's section drawing would, so you can see inside the clay shaft: the charcoal and ore charge, the temperature zones, the gas rising through it, and the bloom of iron growing at the bottom.</p>`,
  navLabel: 'Steps of the smelt',
});
setLoad('Building the furnace…');

/* =====================================================================
   Helpers
   ===================================================================== */
const { rand, rr, simplex, n2, n3, fbm2, fbm3 } = makeRandom(1216);

// Furnace temperature profile (furnace-local height in metres -> °C)
const T_TABLE = [[-0.15, 1180], [0.02, 1240], [0.22, 1350], [0.45, 1220], [0.75, 1020], [1.05, 760], [1.35, 420], [1.6, 300]];
const tempAt = (y) => piecewise(T_TABLE, y);
const heatAt = (y) => clamp((tempAt(y) - 450) / 950, 0, 1);

/* =====================================================================
   Renderer, scene, camera, cross-section
   ===================================================================== */
const stage = createStage({
  ariaLabel: '3D view of a bloomery furnace. Drag to orbit, scroll to zoom.',
  near: 0.05, far: 700, camPos: [4.3, 2.3, 5.1], target: [0, 0.75, 0], minDistance: 0.8, maxDistance: 15,
});
const { renderer, scene, camera, controls, labelRenderer, composer, bloomPass } = stage;
const flights = createFlights(camera, controls);
const { flyTo } = flights;

const FY = 0.13;          // the furnace stands on a low clay plinth
// the cut sweeps in from z = 0.75 to the furnace's centre plane
const cutaway = createCutaway({ FY, noCut: 10, from: 0.75, to: 0.0, dur: 1.3 });
const { SU, cutPlane, patchMat } = cutaway;

/* =====================================================================
   Procedural textures
   ===================================================================== */
const clayDetail = makeClayDetail();
const groundDetail = makeGroundDetail();
const puffTex = makePuffTex();
const leatherTex = makeLeatherTex('#7a5538', '#4a3020', '#9a7350');
const woodT = woodTex(51, '#6b4a30', '#3a2414', '#8f6a46');
const barkT = woodTex(52, '#3e3024', '#1c140e', '#5a4836', 220);
const wickerTex = makeWickerTex('#4a3720', ['#6e5232', '#b08a58', '#5e4429']);
const thatchTex = makeThatchTex();

/* =====================================================================
   Sky, fog and lights
   ===================================================================== */
const { skyU } = createSky(scene, SU, { radius: 600 });
scene.fog = new THREE.FogExp2(C('#4d3f48'), 0.012);
const { hemi, fill, sun } = createDaylight(scene, { shadowMap: 2048, extent: 9, near: 0.5, far: 90, normalBias: 0.03 });

const fireLight = new THREE.PointLight(0xff7a2e, 12, 0, 2);
fireLight.position.set(0, FY + 1.85, 0);
fireLight.castShadow = true;
fireLight.shadow.mapSize.set(1024, 1024);
fireLight.shadow.bias = -0.002; fireLight.shadow.normalBias = 0.02;
fireLight.shadow.camera.near = 0.08; fireLight.shadow.camera.far = 30;
scene.add(fireLight);
const slagLight = new THREE.PointLight(0xff5a1a, 0, 3.5, 2); slagLight.position.set(-0.95, 0.5, 0.12); scene.add(slagLight);
const hearthLight = new THREE.PointLight(0xff7a30, 2, 6, 2); scene.add(hearthLight);
const forgeLight = new THREE.PointLight(0xff8a3a, 0, 5, 2); scene.add(forgeLight);
const tipLight = new THREE.PointLight(0xffa050, 0, 1.2, 2); scene.add(tipLight);

/* =====================================================================
   Terrain
   ===================================================================== */
const PIT = { x: -1.3, z: 0.0, r: 0.4, d: 0.2 };
const HEARTH = { x: 2.75, z: -1.35 };
const SITES = {
  charcoal: { x: -0.45, z: -3.25 }, ore: { x: 1.4, z: -2.1 }, crush: { x: 2.05, z: -2.95 }, slag: { x: -3.35, z: -0.55 },
  anvil: { x: -1.8, z: 1.6 }, wood: { x: -2.95, z: -2.05 }, bellows: { x: 1.6, z: 0 },
};
function plinthH(x, z) { const r = Math.hypot(x, z); return r < 0.66 ? 0.125 : 0.125 * sstep(0.93, 0.66, r); }
function groundH(x, z) {
  const r = Math.hypot(x, z);
  let h = 0.035 * fbm2(x * 0.8 + 11, z * 0.8 - 4, 3) * sstep(1.0, 2.8, r);
  h += sstep(6.5, 27, r) * (2.0 + 2.2 * fbm2(x * 0.05 + 3, z * 0.05 - 7, 3)) + sstep(26, 70, r) * 5.0;
  h -= 0.02 * sstep(1.7, 0.8, r);
  const dp = Math.hypot(x - PIT.x, z - PIT.z);
  if (dp < PIT.r) h -= PIT.d * (0.5 + 0.5 * Math.cos(Math.PI * dp / PIT.r));
  const dh = Math.hypot(x - HEARTH.x, z - HEARTH.z);
  if (dh < 0.55) h -= 0.06 * (0.5 + 0.5 * Math.cos(Math.PI * dh / 0.55));
  return h;
}
const surfaceH = (x, z) => Math.max(groundH(x, z), plinthH(x, z));

function segDist(px, pz, ax, az, bx, bz) {
  const vx = bx - ax, vz = bz - az; const t = clamp(((px - ax) * vx + (pz - az) * vz) / (vx * vx + vz * vz), 0, 1);
  return Math.hypot(px - ax - vx * t, pz - az - vz * t);
}
const GC = {
  soil: C('#5a4634'), soil2: C('#6d553d'), dark: C('#2b2420'), grass: C('#3a4724'), grass2: C('#56602f'), dry: C('#76703f'),
  char: C('#1a1816'), ore: C('#5d2f1e'), ash: C('#7a736b'), slag: C('#2f2c2a'), path: C('#7b6750'),
};
const _gc = new THREE.Color();
function grassAmount(x, z) { const r = Math.hypot(x, z); return sstep(3.7, 6.2, r + fbm2(x * 0.35, z * 0.35, 3) * 2.4) * (1 - sstep(1.1, 0.4, pathDist(x, z)) * 0.8); }
function pathDist(x, z) { return segDist(x, z, 1.8, 1.6, 12, 10.5) + fbm2(x * 0.6, z * 0.6, 2) * 0.35; }
function groundColor(x, z, out) {
  const r = Math.hypot(x, z);
  const nA = fbm2(x * 0.35, z * 0.35, 3), nB = fbm2(x * 1.7 + 5, z * 1.7 - 2, 2);
  out.copy(GC.soil).lerp(GC.soil2, clamp(0.5 + nB, 0, 1));
  _gc.copy(GC.grass).lerp(GC.grass2, clamp(0.5 + nA * 1.3, 0, 1)).lerp(GC.dry, clamp(nB * 1.6, 0, 0.4));
  out.lerp(_gc, grassAmount(x, z));
  out.lerp(GC.path, sstep(1.0, 0.35, pathDist(x, z)) * 0.55 * sstep(2.2, 3.6, r));
  out.lerp(GC.dark, sstep(2.1, 0.7, r + nB * 0.5) * 0.85);
  const near = (s, rad) => sstep(rad, rad * 0.3, Math.hypot(x - s.x, z - s.z) + nB * 0.3);
  out.lerp(GC.char, near(SITES.charcoal, 1.5) * 0.85);
  out.lerp(GC.ore, near(SITES.ore, 1.0) * 0.6);
  out.lerp(GC.ore, near(SITES.crush, 0.7) * 0.55);
  out.lerp(GC.ash, near(HEARTH, 0.9) * 0.75);
  out.lerp(GC.slag, near(SITES.slag, 1.6) * 0.8);
  out.lerp(GC.slag, near(PIT, 0.7) * 0.75);
  out.lerp(GC.dark, near(SITES.anvil, 1.0) * 0.45);
  return out;
}
function polarGrid(Rmax, rings, segs, power) {
  const pos = [0, 0, 0], idx = [];
  for (let i = 1; i <= rings; i++) { const r = Rmax * Math.pow(i / rings, power); for (let j = 0; j < segs; j++) { const a = j / segs * TAU; pos.push(Math.cos(a) * r, 0, Math.sin(a) * r); } }
  for (let j = 0; j < segs; j++) idx.push(0, 1 + (j + 1) % segs, 1 + j);
  for (let i = 1; i < rings; i++) {
    const a0 = 1 + (i - 1) * segs, a1 = 1 + i * segs;
    for (let j = 0; j < segs; j++) { const j1 = (j + 1) % segs; idx.push(a0 + j, a0 + j1, a1 + j, a0 + j1, a1 + j1, a1 + j); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); return g;
}
const ground = (() => {
  const g = polarGrid(95, 250, 256, 2.2);
  const p = g.attributes.position, n = p.count; const cols = new Float32Array(n * 3), uvs = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const x = p.getX(i), z = p.getZ(i); p.setY(i, groundH(x, z));
    groundColor(x, z, _gc); cols[i * 3] = _gc.r; cols[i * 3 + 1] = _gc.g; cols[i * 3 + 2] = _gc.b;
    uvs[i * 2] = x / 1.7; uvs[i * 2 + 1] = z / 1.7;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, map: groundDetail, bumpMap: groundDetail, bumpScale: 1.5, roughness: 0.96 }));
  m.receiveShadow = true; scene.add(m); return m;
})();

/* grass tufts that sway in the wind */
const grass = (() => {
  const pos = [], col = [], idx = []; let v = 0; const r = mulberry32(5);
  for (let b = 0; b < 7; b++) {
    const a = r() * TAU, lean = 0.15 + r() * 0.4, h = 0.12 + r() * 0.22, w = 0.012 + r() * 0.01;
    const ox = Math.cos(a) * 0.035 * r(), oz = Math.sin(a) * 0.035 * r(), dx = Math.cos(a), dz = Math.sin(a), px = -dz, pz = dx;
    for (let s = 0; s <= 3; s++) {
      const t = s / 3, ww = w * (1 - t * 0.9), bx = ox + dx * lean * h * t * t, bz = oz + dz * lean * h * t * t, by = h * t;
      pos.push(bx - px * ww, by, bz - pz * ww, bx + px * ww, by, bz + pz * ww);
      const sh = 0.35 + 0.65 * t; col.push(sh, sh, sh, sh, sh, sh);
      if (s < 3) idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
      v += 2;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length).fill(0).map((_, i) => i % 3 === 1 ? 1 : 0), 3));
  g.setIndex(idx);
  const mat = patchMat(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.85 }), {
    clip: false, key: 'grass', vPars: 'uniform float uTime;',
    vBegin: /* glsl */`
#ifdef USE_INSTANCING
  vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
#else
  vec3 ip = vec3(0.0);
#endif
  float wy = position.y * position.y * 6.0;
  transformed.x += (sin(uTime * 1.6 + ip.x * 0.7 + ip.z * 0.4) * 0.035 + sin(uTime * 3.9 + ip.z * 2.0) * 0.01) * wy;
  transformed.z += cos(uTime * 1.3 + ip.z * 0.6 + ip.x * 0.2) * 0.025 * wy;`,
  });
  const N = 6500, mesh = new THREE.InstancedMesh(g, mat, N); const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = V3(), c = new THREE.Color();
  let k = 0;
  for (let tries = 0; tries < 40000 && k < N; tries++) {
    const a = rand() * TAU, rad = 3.2 + Math.pow(rand(), 1.6) * 24, x = Math.cos(a) * rad, z = Math.sin(a) * rad;
    const ga = grassAmount(x, z); if (rand() > ga * 1.15) continue;
    q.setFromAxisAngle(V3(0, 1, 0), rand() * TAU); const sc = (0.6 + rand() * 0.9) * (0.6 + ga * 0.5); s.set(sc, sc * (0.8 + rand() * 0.6), sc);
    m4.compose(V3(x, groundH(x, z) - 0.01, z), q, s); mesh.setMatrixAt(k, m4);
    groundColor(x, z, c); c.multiplyScalar(1.35 + rand() * 0.4); mesh.setColorAt(k, c); k++;
  }
  mesh.count = k; mesh.receiveShadow = true; scene.add(mesh); return mesh;
})();

/* =====================================================================
   Trees, hills and rocks
   ===================================================================== */
function paint(geo, colA, colB, k = 0.6) {
  const p = geo.attributes.position, cols = new Float32Array(p.count * 3), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) { const t = clamp(0.5 + n3(p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k), 0, 1); c.copy(colA).lerp(colB, t); cols.set([c.r, c.g, c.b], i * 3); }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3)); return geo;
}
function jitter(geo, amt, k = 1.7, keepTop = false) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    p.setXYZ(i, x + n3(x * k, y * k, z * k + 3) * amt, y + n3(x * k + 7, y * k, z * k) * amt * 0.6, z + n3(x * k, y * k + 11, z * k) * amt);
  }
  geo.computeVertexNormals(); return geo;
}
const prep = (g) => { g.deleteAttribute('uv'); return g.index ? g.toNonIndexed() : g; };
function coniferGeo(seed) {
  const parts = [], r = mulberry32(seed);
  const trunk = new THREE.CylinderGeometry(0.07, 0.14, 2.2, 7); trunk.translate(0, 1.1, 0); paint(trunk, C('#3b2a1e'), C('#2a1d14')); parts.push(trunk);
  for (let k = 0; k < 5; k++) {
    const rad = (1.35 - k * 0.24) * (0.9 + r() * 0.2), h = 1.5 - k * 0.12;
    const cone = new THREE.ConeGeometry(rad, h, 9, 3); cone.translate(0, 1.0 + k * 0.72 + h / 2, 0);
    jitter(cone, 0.14, 1.9 + seed); paint(cone, C('#16261a'), C('#2c4629'), 1.2); parts.push(cone);
  }
  return mergeGeometries(parts.map(prep));
}
function broadleafGeo(seed) {
  const parts = [], r = mulberry32(seed);
  const trunk = new THREE.CylinderGeometry(0.08, 0.16, 2.6, 7); trunk.translate(0, 1.3, 0); paint(trunk, C('#4a3b2c'), C('#2e241b')); parts.push(trunk);
  for (let k = 0; k < 6; k++) {
    const rad = 0.75 + r() * 0.55, a = r() * TAU, d = k === 0 ? 0 : 0.5 + r() * 0.4;
    const blob = new THREE.IcosahedronGeometry(rad, 1); blob.translate(Math.cos(a) * d, 2.9 + r() * 0.9 + (k === 0 ? 0.4 : 0), Math.sin(a) * d);
    jitter(blob, 0.22, 1.4 + seed); paint(blob, C('#2b3a1d'), C('#58602c'), 0.9); parts.push(blob);
  }
  return mergeGeometries(parts.map(prep));
}
(() => {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, flatShading: true });
  const types = [coniferGeo(1), coniferGeo(2), broadleafGeo(3), broadleafGeo(4)];
  const counts = [44, 40, 18, 16]; const sunA = Math.atan2(-0.78, -0.62), CAM_A = Math.atan2(5.1, 4.3);
  types.forEach((g, ti) => {
    const mesh = new THREE.InstancedMesh(g, mat, counts[ti]); const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(); let k = 0;
    for (let tries = 0; tries < 4000 && k < counts[ti]; tries++) {
      const a = rand() * TAU, rad = 8.5 + Math.pow(rand(), 0.9) * 26; const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
      let da = Math.abs(((a - sunA + Math.PI) % TAU + TAU) % TAU - Math.PI); if (da < 0.28 && rad < 20) continue;
      const dc = Math.abs(((a - CAM_A + Math.PI) % TAU + TAU) % TAU - Math.PI); if (dc < 0.75 && rad < 14) continue;
      if (pathDist(x, z) < 1.6) continue;
      const sc = 0.85 + rand() * 0.85; q.setFromAxisAngle(V3(0, 1, 0), rand() * TAU);
      m4.compose(V3(x, groundH(x, z) - 0.08, z), q, V3(sc * (0.9 + rand() * 0.2), sc, sc * (0.9 + rand() * 0.2))); mesh.setMatrixAt(k++, m4);
    }
    mesh.count = k; mesh.receiveShadow = true; scene.add(mesh);
  });
  // distant ridges
  const ridge = (R, h0, h1, seed, color) => {
    const segs = 300, pos = [], idx = [];
    for (let j = 0; j <= segs; j++) {
      const a = j / segs * TAU, cx = Math.cos(a), sz = Math.sin(a);
      const h = h0 + (h1 - h0) * clamp(0.5 + fbm2(cx * 2.2 + seed, sz * 2.2 - seed, 5) * 1.1, 0, 1);
      const rr2 = R * (1 + 0.06 * n2(cx * 3 + seed, sz * 3));
      pos.push(cx * rr2, -6, sz * rr2, cx * rr2, h, sz * rr2);
      if (j < segs) { const b = j * 2; idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide })); scene.add(m);
  };
  ridge(80, 6, 15, 1.3, '#1b2124'); ridge(150, 14, 34, 7.1, '#252a31');
})();

function makeLumpGeo(detail = 1, rough = 0.3, seed = 1, stretch = [1, 1, 1]) {
  let g = new THREE.IcosahedronGeometry(1, detail); g.deleteAttribute('uv'); g.deleteAttribute('normal'); g = mergeVertices(g);
  const p = g.attributes.position, o = seed * 13.7;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i); const d = 1 + rough * fbm3(x * 1.3 + o, y * 1.3, z * 1.3 - o, 3) * 1.6;
    p.setXYZ(i, x * d * stretch[0], y * d * stretch[1], z * d * stretch[2]);
  }
  g.computeVertexNormals(); return g;
}
// scatter a few field stones around the clearing
(() => {
  const g = makeLumpGeo(2, 0.32, 9), mat = new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true });
  const N = 70, mesh = new THREE.InstancedMesh(g, mat, N), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color(); let k = 0;
  for (let tries = 0; tries < 2000 && k < N; tries++) {
    const a = rand() * TAU, rad = 2.9 + Math.pow(rand(), 1.4) * 13, x = Math.cos(a) * rad, z = Math.sin(a) * rad;
    if (Object.values(SITES).some((s) => Math.hypot(x - s.x, z - s.z) < 1.3) || Math.hypot(x - HEARTH.x, z - HEARTH.z) < 1.1 || pathDist(x, z) < 0.9) continue;
    const s = 0.06 + Math.pow(rand(), 3) * 0.45; q.random();
    m4.compose(V3(x, groundH(x, z) - s * 0.35, z), q, V3(s * (0.8 + rand() * 0.5), s * (0.5 + rand() * 0.4), s * (0.8 + rand() * 0.5))); mesh.setMatrixAt(k, m4);
    c.set('#6c655c').lerp(C('#4a4038'), rand()); mesh.setColorAt(k, c); k++;
  }
  mesh.count = k; mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh);
})();

/* =====================================================================
   The furnace (all furnace parts live in a group raised to the plinth top)
   ===================================================================== */
const furnace = new THREE.Group(); furnace.position.y = FY; scene.add(furnace);
const f4 = (x) => Number(x).toFixed(4);
const angDist = (a, b) => Math.abs(((a - b + Math.PI) % TAU + TAU) % TAU - Math.PI);

// Profile of the clay shaft in (radius, height), traversed with the solid on the right
const PROFILE = {
  inner: [[0.0, -0.13], [0.07, -0.125], [0.13, -0.1], [0.165, -0.055], [0.185, 0.02], [0.198, 0.14], [0.202, 0.28], [0.198, 0.42], [0.188, 0.6], [0.175, 0.8], [0.162, 1.0], [0.15, 1.2], [0.14, 1.38], [0.136, 1.47]],
  rim: [[0.136, 1.47], [0.145, 1.515], [0.175, 1.54], [0.225, 1.548], [0.272, 1.538], [0.302, 1.505], [0.312, 1.465]],
  outer: [[0.312, 1.465], [0.33, 1.3], [0.355, 1.1], [0.382, 0.9], [0.41, 0.7], [0.438, 0.5], [0.465, 0.3], [0.49, 0.15], [0.515, 0.06], [0.55, 0.01], [0.585, -0.02], [0.6, -0.06]],
  base: [[0.6, -0.06], [0.61, -0.2], [0.6, -0.34], [0.3, -0.35], [0.0, -0.35]],
};
const innerTable = PROFILE.inner.map(([r, y]) => [y, r]);
const outerTable = PROFILE.outer.map(([r, y]) => [y, r]).reverse();
const innerR = (y) => piecewise(innerTable, y);
const outerR = (y) => piecewise(outerTable, y);
const TUY = { a: V3(0.8, 0.39, 0), b: V3(0.125, 0.2, 0), rOut: 0.042, rIn: 0.019 };
const ARCH = { hw: 0.09, yb: 0.0, yc: 0.11 };
const BLOOM_C = V3(-0.015, 0.085, 0);
const TIP_W = TUY.b.clone().add(V3(0, FY, 0));

const GLSL_TEMP = (() => {
  let s = 'float tempAtG(float y){\n';
  for (let i = 1; i < T_TABLE.length; i++) {
    const [y0, t0] = T_TABLE[i - 1], [y1, t1] = T_TABLE[i];
    s += `  if (y < ${f4(y1)}) return mix(${f4(t0)}, ${f4(t1)}, clamp((y - ${f4(y0)}) / ${f4(y1 - y0)}, 0.0, 1.0));\n`;
  }
  return s + `  return ${f4(T_TABLE[T_TABLE.length - 1][1])};\n}\nfloat heatAtG(float y){ return clamp((tempAtG(y) - 450.0) / 950.0, 0.0, 1.0); }\n`;
})();
const HOLES_GLSL = /* glsl */`
bool inArch(vec3 p){
  if (p.x > -0.05 || p.x < -0.8 || p.y < ${f4(ARCH.yb - 0.001)}) return false;
  float az = abs(p.z);
  if (p.y < ${f4(ARCH.yc)}) return az < ${f4(ARCH.hw)};
  vec2 d = vec2(az, p.y - ${f4(ARCH.yc)}); return dot(d, d) < ${f4(ARCH.hw * ARCH.hw)};
}
bool inTuyere(vec3 p){
  vec3 a = vec3(${f4(TUY.a.x)}, ${f4(TUY.a.y)}, 0.0), b = vec3(${f4(TUY.b.x)}, ${f4(TUY.b.y)}, 0.0);
  vec3 ab = b - a; float t = clamp(dot(p - a, ab) / dot(ab, ab), 0.0, 1.0);
  return length(p - (a + ab * t)) < ${f4(TUY.rOut + 0.003)};
}
float innerRg(float y){ return 0.2 - 0.065 * smoothstep(0.35, 1.45, y) - 0.035 * smoothstep(0.15, -0.08, y); }
`;
const TRIPLANAR_GLSL = /* glsl */`
uniform sampler2D uDetail; varying vec3 vWN;
float triD(vec3 p, vec3 n, float s){ vec3 w = pow(abs(n), vec3(4.0)); w /= dot(w, vec3(1.0)); return texture2D(uDetail, p.zy * s).r * w.x + texture2D(uDetail, p.xz * s).r * w.y + texture2D(uDetail, p.xy * s).r * w.z; }
vec3 perturbN(vec3 sp, vec3 sn, vec2 dHdxy, float fd){ vec3 sx = normalize(dFdx(sp)); vec3 sy = normalize(dFdy(sp)); vec3 R1 = cross(sy, sn); vec3 R2 = cross(sn, sx); float det = dot(sx, R1) * fd; vec3 grad = sign(det) * (dHdxy.x * R1 + dHdxy.y * R2); return normalize(abs(det) * sn - grad); }
`;
const CLAY_SECTION = /* glsl */`
  vec3 lp = capP - vec3(0.0, FY, 0.0); float d = length(lp.xz) - innerRg(lp.y);
  float n = bFbm(capP * 30.0);
  vec3 core = mix(vec3(0.2, 0.12, 0.075), vec3(0.28, 0.17, 0.105), n);
  diffuseColor.rgb = mix(vec3(0.5, 0.2, 0.11), core, smoothstep(0.015, 0.1, d));
  diffuseColor.rgb = mix(vec3(0.09, 0.085, 0.085), diffuseColor.rgb, smoothstep(0.0, 0.01, d));
  diffuseColor.rgb *= 0.78 + 0.42 * bNoise(capP * 170.0);
`;

// A lathe with a shared seam (smooth normals all round) built from a profile
function latheSolid(prof, segs, { disp, color, heat } = {}) {
  const n = prof.length, pos = new Float32Array(n * segs * 3), uvs = new Float32Array(n * segs * 2);
  const cols = color ? new Float32Array(n * segs * 3) : null, hs = heat ? new Float32Array(n * segs) : null, c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const p = prof[i], r = p.r ?? p[0], y = p.y ?? p[1];
    for (let j = 0; j < segs; j++) {
      const th = j / segs * TAU, rr2 = disp && r > 0.0005 ? disp(p, th, r, y) : r, k = i * segs + j;
      pos[k * 3] = Math.cos(th) * rr2; pos[k * 3 + 1] = y; pos[k * 3 + 2] = Math.sin(th) * rr2;
      uvs[k * 2] = pos[k * 3] * 1.5; uvs[k * 2 + 1] = pos[k * 3 + 2] * 1.5 + y * 0.8;
      if (cols) { color(p, th, rr2, y, c); cols[k * 3] = c.r; cols[k * 3 + 1] = c.g; cols[k * 3 + 2] = c.b; }
      if (hs) hs[k] = heat(p, th, y);
    }
  }
  const idx = [];
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < segs; j++) {
    const j1 = (j + 1) % segs, a = i * segs + j, b = i * segs + j1, cc = (i + 1) * segs + j, d = (i + 1) * segs + j1;
    idx.push(a, b, cc, b, d, cc);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  if (cols) g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  if (hs) g.setAttribute('heat', new THREE.BufferAttribute(hs, 1));
  g.setIndex(idx); g.computeVertexNormals(); return g;
}

/* ---- the clay shaft ---- */
const FC = { clayA: C('#a37a5a'), clayB: C('#87654b'), red: C('#ad5a3b'), soot: C('#221c19'), ash: C('#b9ad9c'), vit: C('#262426'), vitG: C('#34362f'), inner: C('#6e3a26'), base: C('#7d604a') };
function furnaceColor(p, th, r, y, out) {
  const cx = Math.cos(th), sz = Math.sin(th), n = fbm3(cx * 2.1 + 4, y * 3.1, sz * 2.1, 3), tag = p.tag;
  if (tag >= 2) {
    out.copy(FC.clayB).lerp(FC.clayA, clamp(0.5 + n * 1.4, 0, 1));
    const dT = angDist(th, 0), dA = angDist(th, Math.PI);
    const redden = 0.35 * sstep(0.55, 0.0, y) + 0.5 * sstep(0.7, 0.0, dT) * sstep(0.75, 0.1, Math.abs(y - 0.3)) + 0.45 * sstep(0.8, 0.0, dA) * sstep(0.5, 0.05, y);
    out.lerp(FC.red, clamp(redden + n * 0.2, 0, 0.8));
    out.lerp(FC.ash, sstep(0.25, 0.45, fbm3(cx * 3 + 9, y * 4, sz * 3, 3)) * 0.35);
    const streak = sstep(0.0, 0.35, fbm3(cx * 9, y * 0.8, sz * 9, 3));
    out.lerp(FC.soot, clamp(sstep(1.05, 1.47, y) + streak * sstep(0.55, 1.4, y) * 0.55, 0, 0.92));
    if (tag === 3) out.copy(FC.base);
  } else if (tag === 1) {
    out.copy(FC.soot).lerp(FC.red, clamp(0.25 + n, 0, 0.5) * sstep(1.548, 1.5, y));
  } else {
    out.copy(FC.inner).lerp(FC.soot, clamp(0.3 + n, 0, 1) * sstep(0.9, 1.4, y));
    out.lerp(FC.vit, sstep(0.75, 0.45, y)).lerp(FC.vitG, clamp(n + 0.2, 0, 0.6) * sstep(0.6, 0.3, y));
  }
  return out;
}
const bodyProfile = (() => {
  const prof = [];
  const addSeg = (pts, n, tag) => {
    const curve = new THREE.CatmullRomCurve3(pts.map(([r, y]) => V3(r, y, 0)), false, 'centripetal');
    curve.getSpacedPoints(n).forEach((v, i) => { if (prof.length && i === 0) return; prof.push({ r: Math.max(0, v.x), y: v.y, tag }); });
  };
  addSeg(PROFILE.inner, 44, 0); addSeg(PROFILE.rim, 12, 1); addSeg(PROFILE.outer, 48, 2);
  PROFILE.base.slice(1).forEach(([r, y]) => prof.push({ r, y, tag: 3 }));
  prof[0].r = 0; prof[prof.length - 1].r = 0;
  return prof;
})();
const clayMat = patchMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93 }), {
  key: 'furnace', uniforms: { uDetail: { value: clayDetail } },
  vPars: 'attribute float heat; varying float vHeat; varying vec3 vWN;',
  vMain: 'vHeat = heat; vWN = normalize(mat3(modelMatrix) * objectNormal);',
  fPars: `varying float vHeat;\n${TRIPLANAR_GLSL}\n${HOLES_GLSL}\n${GLSL_TEMP}`,
  discard: '{ vec3 lp = (gl_FrontFacing ? vWPos : capP) - vec3(0.0, FY, 0.0); if (inArch(lp) || inTuyere(lp)) discard; }',
  color: 'float dtl = triD(vWPos, vWN, 1.7); diffuseColor.rgb *= mix(0.7, 1.2, dtl);',
  normal: 'if (gl_FrontFacing) { float hh = triD(vWPos, vWN, 1.7); normal = perturbN(-vViewPosition, normal, vec2(dFdx(hh), dFdy(hh)) * 1.8, faceDirection); }',
  cap: CLAY_SECTION,
  emissive: /* glsl */`{
    float h = vHeat;
    if (!gl_FrontFacing) { vec3 lp = capP - vec3(0.0, FY, 0.0); float d = length(lp.xz) - innerRg(lp.y); h = heatAtG(lp.y) * exp(-max(d, 0.0) / 0.03) * 0.85; }
    float fl = 0.8 + 0.3 * bNoise(vWPos * 18.0 + vec3(0.0, uTime * 1.5, 0.0)) + 0.25 * uBlast;
    totalEmissiveRadiance += heatRamp(h * 0.95) * h * h * h * 1.5 * uFire * fl;
  }`,
});
const body = new THREE.Mesh(latheSolid(bodyProfile, 112, {
  disp: (p, th, r, y) => {
    const cx = Math.cos(th), sz = Math.sin(th), w = p.tag === 2 ? 1 : p.tag === 1 ? 0.6 : p.tag === 0 ? 0.45 : 0.5;
    return r + w * (0.012 * fbm3(cx * 1.6, y * 2.4, sz * 1.6, 4) + 0.004 * n3(cx * 7, y * 8, sz * 7)) + (p.tag === 2 ? 0.006 * Math.sin(2 * th + 0.7) * sstep(0.0, 0.4, y) : 0);
  },
  color: furnaceColor,
  heat: (p, th, y) => p.tag === 0 ? heatAt(y) : p.tag === 1 ? 0.3 * sstep(0.2, 0.14, p.r) : 0,
}), clayMat);
body.castShadow = true; body.receiveShadow = true;
furnace.add(body);

/* ---- low clay plinth and its edging stones ---- */
const earthMat = patchMat(new THREE.MeshStandardMaterial({ color: C('#6a523e'), roughness: 1 }), {
  key: 'plinth', uniforms: { uDetail: { value: clayDetail } }, vPars: 'varying vec3 vWN;', vMain: 'vWN = normalize(mat3(modelMatrix) * objectNormal);',
  fPars: TRIPLANAR_GLSL, color: 'diffuseColor.rgb *= mix(0.65, 1.15, triD(vWPos, vWN, 2.3));',
  cap: 'diffuseColor.rgb = vec3(0.3, 0.23, 0.17) * (0.8 + 0.4 * bNoise(capP * 90.0));',
});
const plinth = new THREE.Mesh(latheSolid([[0, 0.125], [0.5, 0.124], [0.66, 0.12], [0.78, 0.088], [0.88, 0.035], [0.95, -0.02], [0.95, -0.14], [0, -0.14]], 96, {
  disp: (p, th, r, y) => r + 0.015 * fbm3(Math.cos(th) * 2, y, Math.sin(th) * 2, 3) * sstep(0.4, 0.8, r),
}), earthMat);
plinth.receiveShadow = true; scene.add(plinth);

const stoneMat = patchMat(new THREE.MeshStandardMaterial({ roughness: 0.85, flatShading: true }), { key: 'stones', cap: 'diffuseColor.rgb = vec3(0.3, 0.29, 0.28);' });
(() => {
  const g = makeLumpGeo(1, 0.3, 4), N = 26, mesh = new THREE.InstancedMesh(g, stoneMat, N), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
  let k = 0;
  for (let i = 0; i < N; i++) {
    const a = i / N * TAU + rr(-0.05, 0.05); if (angDist(a, Math.PI) < 0.25) continue;
    const r = 0.86 + rr(-0.03, 0.04), x = Math.cos(a) * r, z = Math.sin(a) * r, s = rr(0.06, 0.1);
    q.setFromEuler(new THREE.Euler(rr(-0.3, 0.3), -a, rr(-0.3, 0.3)));
    m4.compose(V3(x, surfaceH(x, z) + 0.005, z), q, V3(s * 0.9, s * 0.55, s * 1.4)); mesh.setMatrixAt(k, m4);
    c.set('#77706a').lerp(C('#4f463e'), rand()); mesh.setColorAt(k++, c);
  }
  mesh.count = k; mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh);
})();

/* ---- tap arch: a passage through the wall, lined, and sealed by a clay plug ---- */
function archOutline(n = 26) {
  const { hw, yb, yc } = ARCH, pts = [[-hw, yb], [0, yb], [hw, yb], [hw, (yb + yc) / 2], [hw, yc]];
  for (let i = 1; i < n; i++) { const a = i / n * Math.PI; pts.push([Math.cos(a) * hw, yc + Math.sin(a) * hw]); }
  pts.push([-hw, yc], [-hw, (yb + yc) / 2]);
  return pts;
}
const ARCHU = { uArch: { value: 0 } };
const liningMat = patchMat(new THREE.MeshStandardMaterial({ color: C('#3a2a22'), roughness: 0.7 }), {
  key: 'lining', uniforms: ARCHU, fPars: 'uniform float uArch;',
  color: 'diffuseColor.rgb *= 0.7 + 0.5 * bNoise(vWPos * 60.0);',
  emissive: /* glsl */`{ float h = smoothstep(-0.5, -0.17, vWPos.x) * (0.25 + 0.75 * uArch) + 0.15 * uArch;
    totalEmissiveRadiance += heatRamp(h) * h * 2.4 * max(uFire, uArch * 0.8) * (0.85 + 0.3 * bNoise(vWPos * 30.0 + uTime)); }`,
});
liningMat.side = THREE.FrontSide;
const lining = (() => {
  const out = archOutline(), pos = [], idx = []; let v = 0;
  const xAt = (z, y, outer) => outer ? -(Math.sqrt(Math.max(outerR(y) ** 2 - z * z, 0)) + 0.02) : -(Math.sqrt(Math.max(innerR(y) ** 2 - z * z, 0)) - 0.012);
  for (let k = 0; k < out.length; k++) {
    const [z0, y0] = out[k], [z1, y1] = out[(k + 1) % out.length];
    pos.push(xAt(z0, y0, true), y0, z0, xAt(z0, y0, false), y0, z0, xAt(z1, y1, true), y1, z1, xAt(z1, y1, false), y1, z1);
    idx.push(v, v + 2, v + 1, v + 1, v + 2, v + 3); v += 4;
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  if (g.attributes.normal.getY(0) < 0) { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } g.computeVertexNormals(); }
  const m = new THREE.Mesh(g, liningMat); m.receiveShadow = true; furnace.add(m); return m;
})();

const plugMat = patchMat(new THREE.MeshStandardMaterial({ color: C('#a3805f'), roughness: 0.95 }), {
  key: 'plug', uniforms: { uDetail: { value: clayDetail } }, vPars: 'varying vec3 vWN;', vMain: 'vWN = normalize(mat3(modelMatrix) * objectNormal);',
  fPars: TRIPLANAR_GLSL, color: 'diffuseColor.rgb *= mix(0.72, 1.15, triD(vWPos, vWN, 2.2));',
  cap: 'diffuseColor.rgb = vec3(0.45, 0.33, 0.24) * (0.8 + 0.4 * bNoise(capP * 120.0));',
  emissive: '{ float h = smoothstep(-0.52, -0.47, vWPos.x) * 0.45; totalEmissiveRadiance += heatRamp(h) * h * 1.5 * uFire; }',
});
const plug = (() => {
  const out = archOutline(), shape = new THREE.Shape();
  out.forEach(([z, y], i) => i ? shape.lineTo(z, y) : shape.moveTo(z, y)); shape.closePath();
  const hole = new THREE.Path(); hole.absarc(0, ARCH.yb + 0.04, 0.022, 0, TAU, true); shape.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(shape, { depth: 0.11, bevelEnabled: true, bevelThickness: 0.014, bevelSize: 0.008, bevelSegments: 3, curveSegments: 20 });
  g.rotateY(Math.PI / 2); g.translate(-0.575, 0, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const bulge = x < -0.56 ? 0.018 * (1 - (z / ARCH.hw) ** 2) * sstep(0.2, 0.05, y) : 0;
    p.setXYZ(i, x - bulge + 0.004 * n3(x * 40, y * 40, z * 40), y + 0.003 * n3(y * 40, z * 40, x * 40), z + 0.003 * n3(z * 40, x * 40, y * 40));
  }
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, plugMat); m.castShadow = m.receiveShadow = true; furnace.add(m); return m;
})();
const tapGlowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.9, 0.15), clippingPlanes: [cutPlane] });
const tapGlow = new THREE.Mesh(new THREE.CircleGeometry(0.024, 20), tapGlowMat);
tapGlow.rotation.y = -Math.PI / 2; tapGlow.position.set(-0.475, ARCH.yb + 0.04, 0); furnace.add(tapGlow);

/* ---- the tuyère: a clay blowpipe through the wall ---- */
const tuyMat = patchMat(new THREE.MeshStandardMaterial({ color: C('#8f6c52'), roughness: 0.9 }), {
  key: 'tuyere', uniforms: { uDetail: { value: clayDetail } }, vPars: 'varying vec3 vWN;', vMain: 'vWN = normalize(mat3(modelMatrix) * objectNormal);',
  fPars: TRIPLANAR_GLSL + `const vec3 TIP = vec3(${f4(TIP_W.x)}, ${f4(TIP_W.y)}, ${f4(TIP_W.z)});`,
  color: 'diffuseColor.rgb *= mix(0.7, 1.15, triD(vWPos, vWN, 2.5)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.08), smoothstep(0.2, 0.08, length(vWPos - TIP)));',
  cap: 'diffuseColor.rgb = vec3(0.42, 0.3, 0.22) * (0.8 + 0.4 * bNoise(capP * 150.0));',
  emissive: '{ float h = smoothstep(0.13, 0.0, length((gl_FrontFacing ? vWPos : capP) - TIP)); totalEmissiveRadiance += heatRamp(h) * h * (3.0 + 2.5 * uBlast) * uFire; }',
});
const tuyere = (() => {
  const L = TUY.a.distanceTo(TUY.b), { rIn, rOut } = TUY;
  const prof = [[rIn, 0], [rIn, L - 0.03], [rIn + 0.012, L], [rOut + 0.012, L], [rOut + 0.006, L - 0.05], [rOut, L - 0.1], [rOut, 0.004], [rOut - 0.004, 0], [rIn, 0]];
  const g = latheSolid(prof, 28);
  const m = new THREE.Mesh(g, tuyMat);
  m.position.copy(TUY.b); m.quaternion.setFromUnitVectors(V3(0, 1, 0), TUY.a.clone().sub(TUY.b).normalize());
  m.castShadow = true; furnace.add(m); return m;
})();
// clay luting where the tuyère enters the wall
(() => {
  let t = 0; const P = V3();
  for (let i = 0; i <= 200; i++) { t = i / 200; P.lerpVectors(TUY.a, TUY.b, t); if (Math.hypot(P.x, P.z) <= outerR(P.y) + 0.01) break; }
  const g = new THREE.TorusGeometry(0.05, 0.026, 10, 22); g.deleteAttribute('uv'); jitter(g, 0.008, 30);
  const m = new THREE.Mesh(g, patchMat(new THREE.MeshStandardMaterial({ color: C('#94704f'), roughness: 0.95 }), { key: 'collar', cap: CLAY_SECTION.replace(/innerRg\(lp\.y\)/g, '0.2') }));
  m.position.copy(P); m.quaternion.setFromUnitVectors(V3(0, 0, 1), TUY.a.clone().sub(TUY.b).normalize());
  m.castShadow = true; furnace.add(m);
})();

/* ---- inside: the charge column, the hot zone, the bloom and the slag ---- */
const CH = { yBot: 0.4, yTop: 1.4, L: 0.0625, v: 0.011 };
const lumpMat = patchMat(new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0.08, flatShading: true }), {
  key: 'lumps', vPars: 'attribute float aHeat; varying float vHeat;', vMain: 'vHeat = aHeat;', fPars: 'varying float vHeat;',
  cap: 'diffuseColor.rgb *= 0.6;',
  emissive: '{ float h = clamp(vHeat * (0.74 + 0.4 * bNoise(vWPos * 45.0 + vec3(0.0, uTime * 0.8, 0.0)) + 0.12 * uBlast), 0.0, 1.0); totalEmissiveRadiance += heatRamp(h * 0.86) * h * h * 0.85 * uFire; }',
});
function lumpField(geo, n) {
  const g = geo.clone(); g.setAttribute('aHeat', new THREE.InstancedBufferAttribute(new Float32Array(n), 1));
  const m = new THREE.InstancedMesh(g, lumpMat, n); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; return m;
}
const chargeGeo = makeLumpGeo(1, 0.3, 21);
const charge = lumpField(chargeGeo, 900);
const chargeData = [];
for (let i = 0; i < 900; i++) {
  const y0 = CH.yBot + rand() * (CH.yTop - CH.yBot), type = Math.floor(y0 / CH.L) % 2;
  chargeData.push({ y0, type, rho: Math.sqrt(rand()), th: rand() * TAU, s: type ? rr(0.016, 0.028) : rr(0.022, 0.04), q: new THREE.Quaternion().random(), tint: rand() });
}
furnace.add(charge);

const hot = lumpField(chargeGeo, 260);
const hotData = [];
(() => {
  const P = V3(); let k = 0;
  for (let tries = 0; tries < 6000 && k < 260; tries++) {
    const y = rr(0.0, CH.yBot + 0.02), th = rand() * TAU, s = rr(0.016, 0.03), rho = Math.sqrt(rand()), r = rho * (innerR(y) - s);
    P.set(Math.cos(th) * r, y, Math.sin(th) * r);
    const e = V3((P.x - BLOOM_C.x) / 0.12, (P.y - BLOOM_C.y) / 0.095, (P.z - BLOOM_C.z) / 0.11);
    if (e.length() < 1 || P.distanceTo(TUY.b) < 0.075 || y < 0.01 + s * 0.5) continue;
    hotData.push({ p: P.clone(), s, q: new THREE.Quaternion().random(), h: clamp(heatAt(y) * rr(0.85, 1.12), 0, 1), ph: rand() * TAU });
    k++;
  }
  hot.count = k;
})();
furnace.add(hot);

const BLOOMU = { uBloomHeat: { value: 0.9 } };
const bloomGeo = (() => {
  let g = new THREE.IcosahedronGeometry(1, 5); g.deleteAttribute('uv'); g.deleteAttribute('normal'); g = mergeVertices(g);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), d = 1 + 0.22 * fbm3(x * 1.7 + 3, y * 1.7, z * 1.7, 4) + 0.07 * n3(x * 6, y * 6, z * 6);
    let yy = y * d; if (yy < -0.55) yy = -0.55 + (yy + 0.55) * 0.25;
    p.setXYZ(i, x * d * 0.115, yy * 0.088, z * d * 0.105);
  }
  g.computeVertexNormals(); return g;
})();
const bloomOpts = (clip) => ({
  key: 'bloom', clip, uniforms: BLOOMU, fPars: 'uniform float uBloomHeat;',
  cap: 'diffuseColor.rgb = vec3(0.36, 0.34, 0.32);',
  emissive: /* glsl */`{
    vec3 q = gl_FrontFacing ? vLPos : (capP - vec3(${f4(BLOOM_C.x)}, ${f4(BLOOM_C.y + FY)}, 0.0));
    float pores = smoothstep(0.5, 0.66, bNoise(q * 75.0));
    float h = uBloomHeat * (0.7 + 0.45 * bFbm(q * 26.0 + vec3(0.0, uTime * 0.12, 0.0))) * (1.0 - 0.65 * pores);
    totalEmissiveRadiance += heatRamp(h * 0.82) * h * 1.15;
  }`,
});
const bloomMatClip = patchMat(new THREE.MeshStandardMaterial({ color: C('#4b4541'), roughness: 0.6, metalness: 0.55 }), bloomOpts(true));
const bloomMatFree = patchMat(new THREE.MeshStandardMaterial({ color: C('#4b4541'), roughness: 0.6, metalness: 0.55 }), bloomOpts(false));
const bloom = new THREE.Mesh(bloomGeo, bloomMatClip);
bloom.position.copy(BLOOM_C); bloom.castShadow = true; furnace.add(bloom);

const slagMat = patchMat(new THREE.MeshStandardMaterial({ color: C('#1c1411'), roughness: 0.35, metalness: 0.1 }), {
  key: 'slagpool', cap: 'diffuseColor.rgb = vec3(0.12, 0.08, 0.06);',
  emissive: /* glsl */`{
    vec3 q = gl_FrontFacing ? vWPos : capP;
    float n = bFbm(q * 14.0 + vec3(uTime * 0.05, 0.0, uTime * 0.03));
    float crust = smoothstep(0.55, 0.72, bFbm(q * 9.0 + vec3(0.0, 0.0, uTime * 0.02))) * (gl_FrontFacing ? 1.0 : 0.2);
    float h = (0.72 + 0.28 * n) * (1.0 - 0.65 * crust) * (0.55 + 0.45 * uFire);
    totalEmissiveRadiance += heatRamp(h * 0.74) * h * 0.95;
  }`,
});
const slagPool = new THREE.Mesh(latheSolid([[0, 0.0], [0.12, 0.0], [0.176, -0.004], [0.172, -0.03], [0.16, -0.06], [0.127, -0.098], [0.07, -0.121], [0, -0.126]], 48), slagMat);
furnace.add(slagPool);

const _im = { m4: new THREE.Matrix4(), P: V3(), S: V3(), c: new THREE.Color(), char: C('#24201c'), oreA: C('#7f3d22'), oreB: C('#5c2817'), oreD: C('#2f2b29'), oreM: C('#64615d') };
function updateInterior(t) {
  const { m4, P, S, c } = _im, heatA = charge.geometry.attributes.aHeat;
  const H = CH.yTop - CH.yBot;
  for (let i = 0; i < chargeData.length; i++) {
    const d = chargeData[i];
    const y = CH.yTop - (((CH.yTop - d.y0 + CH.v * t) % H) + H) % H;
    const r = d.rho * Math.max(innerR(y) - d.s * 0.9, 0.01);
    P.set(Math.cos(d.th) * r, y, Math.sin(d.th) * r);
    const shrink = sstep(CH.yBot, CH.yBot + 0.09, y) * sstep(CH.yTop + 0.002, CH.yTop - 0.03, y);
    S.setScalar(d.s * Math.max(shrink, 0.001));
    m4.compose(P, d.q, S); charge.setMatrixAt(i, m4);
    if (d.type === 0) { c.setRGB(0.012, 0.011, 0.01).lerp(_im.char, d.tint); heatA.array[i] = heatAt(y) + 0.3 * sstep(1.3, 1.4, y); }
    else {
      c.copy(_im.oreA).lerp(_im.oreB, d.tint);
      c.lerp(_im.oreD, sstep(1.08, 0.78, y)).lerp(_im.oreM, sstep(0.78, 0.5, y));
      heatA.array[i] = heatAt(y) * 0.6;
    }
    charge.setColorAt(i, c);
  }
  charge.instanceMatrix.needsUpdate = true; charge.instanceColor.needsUpdate = true; heatA.needsUpdate = true;
}
(() => { // the hot zone is static, so set it up once
  const m4 = new THREE.Matrix4(), c = new THREE.Color(), ha = hot.geometry.attributes.aHeat;
  hotData.forEach((d, i) => { m4.compose(d.p, d.q, V3(d.s, d.s, d.s)); hot.setMatrixAt(i, m4); c.setRGB(0.02, 0.018, 0.016); hot.setColorAt(i, c); ha.array[i] = d.h; });
  hot.instanceMatrix.needsUpdate = true; hot.instanceColor.needsUpdate = true; ha.needsUpdate = true;
})();

/* =====================================================================
   Bellows: two goatskin bags worked in turn, on a low earth bench
   ===================================================================== */
const woodMat = new THREE.MeshStandardMaterial({ map: woodT, roughness: 0.8 });
const darkWoodMat = new THREE.MeshStandardMaterial({ map: woodT, color: C('#6a5a4a'), roughness: 0.85 });
const ironMat = new THREE.MeshStandardMaterial({ color: C('#2e2b29'), roughness: 0.55, metalness: 0.75 });
const leatherMat = new THREE.MeshStandardMaterial({ map: leatherTex, roughness: 0.72, side: THREE.DoubleSide });
leatherTex.repeat.set(2, 1);
const BENCH = { x: 1.78, z: 0, h: 0.2 };
const BB = groundH(BENCH.x, BENCH.z) + BENCH.h;
(() => {
  const g = latheSolid([[0, BENCH.h], [0.35, BENCH.h], [0.5, BENCH.h - 0.02], [0.58, BENCH.h - 0.08], [0.62, 0.0], [0.62, -0.1], [0, -0.1]], 48, {
    disp: (p, th, r, y) => r + 0.02 * fbm3(Math.cos(th) * 2, y * 3, Math.sin(th) * 2, 3),
  });
  g.scale(0.9, 1, 1.08);
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: C('#5b4633'), map: groundDetail, roughness: 1 }));
  m.position.set(BENCH.x, groundH(BENCH.x, BENCH.z), BENCH.z); m.receiveShadow = true; scene.add(m);
})();
const stickGeo = new THREE.CylinderGeometry(0.013, 0.013, 0.32, 8); stickGeo.rotateX(Math.PI / 2);
class BagBellows {
  constructor(x, z, phase) {
    this.phase = phase; this.L = 0.72; this.NU = 36; this.NV = 28; this.act = 1; this.blast = 0;
    this.group = new THREE.Group(); this.group.position.set(x, BB, z); scene.add(this.group);
    const n = (this.NU + 1) * (this.NV + 1), uv = new Float32Array(n * 2), idx = [];
    for (let i = 0; i <= this.NU; i++) for (let j = 0; j <= this.NV; j++) { const k = i * (this.NV + 1) + j; uv[k * 2] = i / this.NU; uv[k * 2 + 1] = j / this.NV; }
    for (let i = 0; i < this.NU; i++) for (let j = 0; j < this.NV; j++) { const a = i * (this.NV + 1) + j, b = a + 1, c = a + this.NV + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, leatherMat); this.mesh.castShadow = true; this.mesh.receiveShadow = true; this.group.add(this.mesh);
    this.stickA = new THREE.Mesh(stickGeo, woodMat); this.stickB = new THREE.Mesh(stickGeo, woodMat);
    this.stickA.castShadow = this.stickB.castShadow = true; this.group.add(this.stickA, this.stickB);
    const noz = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.024, 0.17, 10), darkWoodMat); noz.rotation.z = Math.PI / 2; noz.position.set(-0.06, 0.034, 0); this.group.add(noz);
    const tie = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.007, 6, 16), new THREE.MeshStandardMaterial({ color: C('#7a6a50'), roughness: 1 })); tie.rotation.y = Math.PI / 2; tie.position.set(0.02, 0.034, 0); this.group.add(tie);
    this.nozzleTip = V3(x - 0.145, BB + 0.034, z);
    this.update(0);
  }
  pose(t) {
    const p = (((t / 2.3) + this.phase) % 1 + 1) % 1;
    let k, my, gap, blast = 0;
    if (p < 0.42) { const e = easeIO(p / 0.42); k = 1 - 0.8 * e; my = lerp(0.3, 0.075, e); gap = 0.006; blast = Math.sin(Math.PI * p / 0.42); }
    else if (p < 0.5) { const e = (p - 0.42) / 0.08; k = 0.2; my = 0.075; gap = lerp(0.006, 0.1, e); }
    else if (p < 0.92) { const e = easeIO((p - 0.5) / 0.42); k = 0.2 + 0.8 * e; my = lerp(0.075, 0.3, e); gap = 0.1; }
    else { const e = (p - 0.92) / 0.08; k = 1; my = 0.3; gap = lerp(0.1, 0.006, e); }
    return { k, my, gap, blast };
  }
  update(t, dt = 0, active = true) {
    this.act += ((active ? 1 : 0) - this.act) * Math.min(1, dt * 2.5);
    const a = this.pose(t), rest = { k: 0.9, my: 0.26, gap: 0.006 }, w = this.act;
    const k = lerp(rest.k, a.k, w), my = lerp(rest.my, a.my, w), gap = lerp(rest.gap, a.gap, w);
    this.blast = a.blast * w; this.k = k; this.my = my; this.gap = gap;
    const pos = this.mesh.geometry.attributes.position, L = this.L;
    for (let i = 0; i <= this.NU; i++) {
      const u = i / this.NU, x = u * L;
      const kk = lerp(1, k, sstep(0.04, 0.6, u));
      const prof = sstep(0, 0.32, u) * (1 - 0.22 * sstep(0.55, 1, u));
      const hhB = Math.max(0.026, 0.15 * prof * kk), hwB = Math.max(0.026, 0.155 * prof * (1 + 0.38 * (1 - kk)));
      const m = sstep(0.74, 1.0, u), hh = lerp(hhB, Math.max(gap * 0.5, 0.009), m), hw = lerp(hwB, 0.1, m), cy = lerp(Math.max(hhB, 0.034), my, m);
      for (let j = 0; j <= this.NV; j++) {
        const ph = -Math.PI / 2 + j / this.NV * TAU;
        const wr = (1 - kk) * 0.013 * Math.sin(u * 40 + Math.cos(ph) * 3) * Math.sin(Math.PI * u);
        let y = cy + (hh + wr) * Math.sin(ph); const z = (hw + wr) * Math.cos(ph);
        pos.setXYZ(i * (this.NV + 1) + j, x, Math.max(y, 0.004), z);
      }
    }
    pos.needsUpdate = true; this.mesh.geometry.computeVertexNormals();
    this.stickA.position.set(L + 0.006, my + gap * 0.5 + 0.012, 0);
    this.stickB.position.set(L + 0.006, Math.max(my - gap * 0.5 - 0.012, 0.014), 0);
  }
}
const bagA = new BagBellows(1.36, 0.27, 0), bagB = new BagBellows(1.36, -0.27, 0.5);
const TUY_BACK = TUY.a.clone().add(V3(0, FY, 0));
[bagA, bagB].forEach((b) => {
  const s = Math.sign(b.group.position.z);
  const curve = new THREE.CatmullRomCurve3([b.nozzleTip, V3(1.13, BB + 0.06, s * 0.22), V3(0.98, TUY_BACK.y - 0.06, s * 0.09), V3(0.86, TUY_BACK.y - 0.004, s * 0.016), V3(0.79, TUY_BACK.y - 0.004, s * 0.012)]);
  const m = new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.017, 8), darkWoodMat); m.castShadow = true; scene.add(m);
});
// stakes that hold the bags in place
[[1.24, 0.47], [1.24, -0.47], [1.22, 0.07], [1.22, -0.07]].forEach(([x, z]) => {
  const g = new THREE.CylinderGeometry(0.012, 0.006, 0.22, 6); const m = new THREE.Mesh(g, darkWoodMat);
  m.position.set(x, BB + 0.06, z); m.rotation.z = 0.15; m.castShadow = true; scene.add(m);
});

/* =====================================================================
   The workshop around the furnace
   ===================================================================== */
const moundH = (table) => (r) => piecewise(table, r);
function mound(table, segs, color, rough = 1, mat) {
  const prof = table.map(([r, y]) => [r, y]); prof.push([table[table.length - 1][0], -0.08], [0, -0.08]);
  const g = latheSolid(prof, segs, { disp: (p, th, r, y) => r * (1 + 0.1 * fbm3(Math.cos(th) * 1.5, y * 2, Math.sin(th) * 1.5, 3)) });
  const m = new THREE.Mesh(g, mat || new THREE.MeshStandardMaterial({ color, roughness: rough, map: groundDetail }));
  m.receiveShadow = true; return m;
}
function scatterOn(mesh, n, hFn, rMax, sMin, sMax, sy, colorFn, center, squash = 1) {
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const a = rand() * TAU, r = rMax * Math.sqrt(rand()), x = Math.cos(a) * r, z = Math.sin(a) * r * squash;
    const s = rr(sMin, sMax); q.random();
    m4.compose(V3(center.x + x, center.y + hFn(r) - s * 0.25, center.z + z), q, V3(s, s * sy, s * (0.8 + rand() * 0.4)));
    mesh.setMatrixAt(i, m4); mesh.setColorAt(i, colorFn(c));
  }
  mesh.castShadow = true; mesh.receiveShadow = true; return mesh;
}
const pieceGeo = (() => { let g = new THREE.BoxGeometry(1, 1, 1, 2, 2, 2); g.deleteAttribute('uv'); g.deleteAttribute('normal'); g = mergeVertices(g); jitter(g, 0.12, 3.1); g.scale(0.5, 0.38, 1.1); return g; })();
const charcoalMat = new THREE.MeshStandardMaterial({ color: C('#ffffff'), roughness: 0.5, metalness: 0.35, flatShading: true });
const charColor = (c) => c.setRGB(0.012, 0.012, 0.011).lerp(C('#2a2824'), rand() * 0.9);

/* charcoal store under a thatched lean-to */
(() => {
  const s = SITES.charcoal, gy = groundH(s.x, s.z);
  const tbl = [[0, 0.52], [0.3, 0.48], [0.55, 0.34], [0.75, 0.15], [0.9, 0.02]];
  const m = mound(tbl, 40, C('#151312')); m.position.set(s.x, gy, s.z); m.scale.set(1.05, 1, 0.82); scene.add(m);
  const inst = new THREE.InstancedMesh(pieceGeo, charcoalMat, 560);
  scatterOn(inst, 560, (r) => moundH(tbl)(r), 0.86, 0.05, 0.1, 1, charColor, V3(s.x, gy, s.z), 0.82); scene.add(inst);
  // posts, beams and roof
  const postGeo = new THREE.CylinderGeometry(0.045, 0.055, 1, 7);
  const corners = [[-1.05, -0.95, 1.55], [1.05, -0.95, 1.55], [-1.05, 0.95, 2.05], [1.05, 0.95, 2.05]];
  corners.forEach(([dx, dz, h]) => { const p = new THREE.Mesh(postGeo, darkWoodMat); p.scale.y = h; p.position.set(s.x + dx, groundH(s.x + dx, s.z + dz) + h / 2 - 0.05, s.z + dz); p.rotation.z = rr(-0.03, 0.03); p.castShadow = true; scene.add(p); });
  const beamGeo = new THREE.CylinderGeometry(0.04, 0.04, 2.4, 7); beamGeo.rotateZ(Math.PI / 2);
  [[-0.95, 1.5], [0.95, 2.0]].forEach(([dz, h]) => { const b = new THREE.Mesh(beamGeo, darkWoodMat); b.position.set(s.x, gy + h, s.z + dz); b.castShadow = true; scene.add(b); });
  const roofGeo = new THREE.BoxGeometry(2.6, 0.16, 2.5, 16, 1, 16); jitter(roofGeo, 0.03, 4);
  thatchTex.repeat.set(3, 3);
  const roof = new THREE.Mesh(roofGeo, new THREE.MeshStandardMaterial({ map: thatchTex, color: C('#cdb88d'), roughness: 1 }));
  roof.position.set(s.x, gy + 1.83, s.z); roof.rotation.x = Math.atan2(0.5, 1.9); roof.castShadow = true; roof.receiveShadow = true; scene.add(roof);
  // a wicker basket of charcoal by the furnace
  const bx = -0.82, bz = -0.86, by = groundH(bx, bz);
  const bg = new THREE.LatheGeometry([[0.001, 0], [0.15, 0], [0.165, 0.02], [0.195, 0.15], [0.215, 0.27], [0.22, 0.29]].map(([r, y]) => new THREE.Vector2(r, y)), 32);
  wickerTex.repeat.set(7, 2);
  const basket = new THREE.Mesh(bg, new THREE.MeshStandardMaterial({ map: wickerTex, roughness: 0.9, side: THREE.DoubleSide }));
  basket.position.set(bx, by, bz); basket.castShadow = true; basket.receiveShadow = true; scene.add(basket);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.014, 8, 32), new THREE.MeshStandardMaterial({ color: C('#7a5a36'), roughness: 0.9 }));
  rim.rotation.x = Math.PI / 2; rim.position.set(bx, by + 0.29, bz); scene.add(rim);
  const fill = new THREE.InstancedMesh(pieceGeo, charcoalMat, 46);
  scatterOn(fill, 46, (r) => 0.27 + 0.05 * (1 - r / 0.19), 0.19, 0.045, 0.075, 1, charColor, V3(bx, by, bz)); scene.add(fill);
})();

/* roasted ore, a crushing stone and the roasting hearth */
const oreGeo = makeLumpGeo(0, 0.35, 5);
const oreMat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.05, flatShading: true });
const oreColor = (c) => c.set('#6e2e1b').lerp(C(rand() < 0.5 ? '#8d4a2a' : '#3c2018'), rand());
(() => {
  const s = SITES.ore, gy = groundH(s.x, s.z), tbl = [[0, 0.3], [0.25, 0.27], [0.45, 0.16], [0.6, 0.03]];
  const m = mound(tbl, 36, C('#4a2518')); m.position.set(s.x, gy, s.z); m.scale.set(1, 1, 0.9); scene.add(m);
  const inst = new THREE.InstancedMesh(oreGeo, oreMat, 420);
  scatterOn(inst, 420, (r) => moundH(tbl)(r), 0.58, 0.018, 0.045, 0.8, oreColor, V3(s.x, gy, s.z), 0.9); scene.add(inst);
  const c = SITES.crush, cy = groundH(c.x, c.z);
  const slab = new THREE.Mesh(makeLumpGeo(2, 0.15, 12, [1, 0.35, 0.8]), new THREE.MeshStandardMaterial({ color: C('#6e6860'), roughness: 0.9, flatShading: true }));
  slab.scale.setScalar(0.38); slab.position.set(c.x, cy + 0.03, c.z); slab.castShadow = slab.receiveShadow = true; scene.add(slab);
  const hs = new THREE.Mesh(makeLumpGeo(2, 0.12, 13), slab.material); hs.scale.set(0.075, 0.065, 0.085); hs.position.set(c.x + 0.12, cy + 0.2, c.z - 0.05); hs.castShadow = true; scene.add(hs);
  const bits = new THREE.InstancedMesh(oreGeo, oreMat, 60);
  scatterOn(bits, 60, () => 0.155, 0.22, 0.008, 0.018, 0.8, oreColor, V3(c.x - 0.05, cy, c.z + 0.02)); scene.add(bits);
})();
const hearthGlowMat = patchMat(new THREE.MeshStandardMaterial({ map: barkT, color: C('#2a2420'), roughness: 0.9 }), {
  clip: false, key: 'embers',
  emissive: '{ float n = bFbm(vWPos * 22.0 + vec3(0.0, uTime * 0.25, 0.0)); float h = smoothstep(0.5, 0.78, n) * (0.75 + 0.35 * sin(uTime * 3.0 + n * 20.0)); totalEmissiveRadiance += heatRamp(0.4 + 0.5 * h) * h * 2.6; }',
});
const hearthOre = lumpField(oreGeo, 70);
(() => {
  const h = HEARTH, gy = groundH(h.x, h.z);
  const ringGeo = makeLumpGeo(1, 0.3, 14), ring = new THREE.InstancedMesh(ringGeo, new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true }), 12);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
  for (let i = 0; i < 12; i++) {
    const a = i / 12 * TAU + rr(-0.1, 0.1), x = h.x + Math.cos(a) * 0.5, z = h.z + Math.sin(a) * 0.5, s = rr(0.08, 0.12);
    q.setFromEuler(new THREE.Euler(rr(-0.3, 0.3), -a, rr(-0.3, 0.3)));
    m4.compose(V3(x, groundH(x, z) + s * 0.3, z), q, V3(s * 1.3, s * 0.9, s)); ring.setMatrixAt(i, m4);
    c.set('#5d5852').lerp(C('#2d2622'), rand() * 0.7); ring.setColorAt(i, c);
  }
  ring.castShadow = ring.receiveShadow = true; scene.add(ring);
  const logGeo = new THREE.CylinderGeometry(0.04, 0.05, 0.62, 8); logGeo.rotateZ(Math.PI / 2);
  for (let i = 0; i < 4; i++) { const l = new THREE.Mesh(logGeo, hearthGlowMat); l.position.set(h.x, gy + 0.03 + i * 0.03, h.z); l.rotation.y = i * 0.8 + 0.3; l.rotation.z = rr(-0.08, 0.08); scene.add(l); }
  const P = V3(), ha = hearthOre.geometry.attributes.aHeat;
  for (let i = 0; i < 70; i++) {
    const a = rand() * TAU, r = 0.28 * Math.sqrt(rand()), s = rr(0.02, 0.04);
    P.set(h.x + Math.cos(a) * r, gy + 0.08 + 0.1 * (1 - r / 0.28) + rand() * 0.03, h.z + Math.sin(a) * r);
    q.random(); m4.compose(P, q, V3(s, s * 0.8, s)); hearthOre.setMatrixAt(i, m4); hearthOre.setColorAt(i, oreColor(c)); ha.array[i] = rr(0.25, 0.55) * (1 - r / 0.4);
  }
  hearthOre.castShadow = true; scene.add(hearthOre);
  hearthLight.position.set(h.x, gy + 0.4, h.z);
})();

/* slag: the heap, the tapping pit, the runner and old tap-slag cakes */
const slagSolidMat = new THREE.MeshStandardMaterial({ roughness: 0.32, metalness: 0.25, flatShading: true });
const slagColor = (c) => c.set('#2a2826').lerp(C(rand() < 0.15 ? '#5a3524' : rand() < 0.1 ? '#8a4a32' : '#151414'), rand());
(() => {
  const s = SITES.slag, gy = groundH(s.x, s.z), tbl = [[0, 0.44], [0.35, 0.38], [0.65, 0.22], [0.95, 0.06], [1.05, 0.0]];
  const m = mound(tbl, 40, C('#262321')); m.position.set(s.x, gy, s.z); m.scale.set(1, 1, 0.8); scene.add(m);
  const g = makeLumpGeo(1, 0.45, 15, [1, 0.6, 1]), inst = new THREE.InstancedMesh(g, slagSolidMat, 340);
  scatterOn(inst, 340, (r) => moundH(tbl)(r), 1.0, 0.03, 0.09, 0.7, slagColor, V3(s.x, gy, s.z), 0.8); scene.add(inst);
  // pit floor: a solidified cake from earlier taps
  const cake = new THREE.Mesh(makeLumpGeo(3, 0.25, 16, [1, 0.16, 1]), new THREE.MeshStandardMaterial({ color: C('#211e1c'), roughness: 0.3, metalness: 0.25 }));
  cake.scale.setScalar(0.3); cake.position.set(PIT.x, groundH(PIT.x, PIT.z) + 0.02, PIT.z); cake.receiveShadow = true; scene.add(cake);
  // old cakes that were levered out of the pit
  [[-1.75, 0.45, 0.24], [-2.05, -0.2, 0.3], [-1.6, -0.55, 0.2], [-2.5, 0.35, 0.27], [-2.7, -0.9, 0.22]].forEach(([x, z, sc], i) => {
    const c = new THREE.Mesh(makeLumpGeo(3, 0.3, 17 + i, [1, 0.17, 0.8]), cake.material); c.scale.setScalar(sc); c.rotation.y = rand() * TAU; c.rotation.z = rr(-0.15, 0.15);
    c.position.set(x, groundH(x, z) + 0.01, z); c.castShadow = c.receiveShadow = true; scene.add(c);
  });
})();
const FLOW = (() => {
  // dense samples so the runner never dips under the ground mesh, which sits above the true surface in hollows
  const pts = [V3(-0.6, FY + ARCH.yb + 0.04, 0), V3(-0.655, FY + 0.012, 0.004)];
  const hAt = (x, z) => { let m = -1; for (const [dx, dz] of [[0, 0], [0.03, 0], [-0.03, 0], [0, 0.03], [0, -0.03]]) m = Math.max(m, surfaceH(x + dx, z + dz)); return m; };
  for (let x = -0.72; x > -1.28; x -= 0.04) { const z = 0.024 * Math.sin(Math.PI * clamp((x + 0.66) / -0.62, 0, 1)); pts.push(V3(x, hAt(x, z) + 0.014, z)); }
  return pts;
})();
const FLOWU = { uFront: { value: 0 }, uFlowHeat: { value: 0 } };
function lavaOpts(key, extra = {}) {
  return Object.assign({
    clip: false, key, uniforms: FLOWU, vPars: 'attribute vec2 aFlow; varying vec2 vFlow;', vMain: 'vFlow = aFlow;',
    fPars: 'uniform float uFront; uniform float uFlowHeat; varying vec2 vFlow;',
    discard: 'if (vFlow.x > uFront) discard;',
    emissive: /* glsl */`{
      float n = bFbm(vec3(vFlow.x * 22.0 - uTime * 1.4, vFlow.y * 3.0, 0.0));
      float crust = smoothstep(0.52, 0.74, bFbm(vec3(vFlow.x * 12.0 - uTime * 0.35, vFlow.y * 4.0, 5.0)));
      float edge = smoothstep(0.0, 0.35, vFlow.y) * smoothstep(1.0, 0.65, vFlow.y);
      float h = uFlowHeat * (0.62 + 0.38 * n) * (1.0 - 0.45 * crust) * mix(0.55, 1.0, edge) * smoothstep(uFront, uFront - 0.06, vFlow.x);
      totalEmissiveRadiance += heatRamp(h * 0.9) * h * 2.5;
    }`,
  }, extra);
}
function ribbon(points, width, lift, nSeg) {
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal'), pos = [], uvs = [], idx = [], up = V3(0, 1, 0), side = V3(), T = V3(), P = V3();
  for (let i = 0; i <= nSeg; i++) {
    const t = i / nSeg; curve.getPointAt(t, P); curve.getTangentAt(t, T); side.crossVectors(T, up).normalize();
    const w = width(t);
    for (let j = 0; j < 3; j++) { const o = (j - 1) * w * 0.5; pos.push(P.x + side.x * o, P.y + lift + (j === 1 ? 0.007 : 0), P.z + side.z * o); uvs.push(t, j / 2); }
    if (i < nSeg) { const b = i * 3; idx.push(b, b + 3, b + 1, b + 1, b + 3, b + 4, b + 1, b + 4, b + 2, b + 2, b + 4, b + 5); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aFlow', new THREE.Float32BufferAttribute(uvs, 2)); g.setIndex(idx); g.computeVertexNormals();
  if (g.attributes.normal.getY(0) < 0) { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const t2 = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t2; } g.computeVertexNormals(); }
  return g;
}
const runnerPts = FLOW.slice(1);
const oldFlow = new THREE.Mesh(ribbon(runnerPts, (t) => 0.07 + 0.05 * t + 0.015 * Math.sin(t * 19), 0.0, 60), new THREE.MeshStandardMaterial({ color: C('#1f1c1b'), roughness: 0.3, metalness: 0.25 }));
oldFlow.receiveShadow = true; scene.add(oldFlow);
const flowMat = patchMat(new THREE.MeshStandardMaterial({ color: C('#1a1210'), roughness: 0.35, metalness: 0.1 }), lavaOpts('flow'));
const freshFlow = new THREE.Mesh(ribbon(runnerPts, (t) => 0.05 + 0.03 * t + 0.01 * Math.sin(t * 23), 0.005, 70), flowMat); scene.add(freshFlow);
const pour = (() => {
  const curve = new THREE.CatmullRomCurve3([FLOW[0].clone().add(V3(0.02, 0, 0)), V3(-0.625, FLOW[0].y - 0.005, 0.001), FLOW[1].clone().add(V3(0, 0.004, 0))]);
  const g = new THREE.TubeGeometry(curve, 12, 0.011, 8); const n = g.attributes.position.count, a = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { a[i * 2] = (i / n) * 0.05; a[i * 2 + 1] = 0.5; }
  g.setAttribute('aFlow', new THREE.BufferAttribute(a, 2));
  const m = new THREE.Mesh(g, flowMat); scene.add(m); return m;
})();
const POOLU = { uPool: { value: 0 } };
const poolMat = patchMat(new THREE.MeshStandardMaterial({ color: C('#1a1210'), roughness: 0.3, metalness: 0.1, transparent: false }), {
  clip: false, key: 'pool', uniforms: Object.assign({}, POOLU, FLOWU), fPars: 'uniform float uPool; uniform float uFlowHeat;',
  discard: `if (length(vWPos.xz - vec2(${f4(PIT.x)}, ${f4(PIT.z)})) > 0.26 * uPool) discard;`,
  emissive: '{ float n = bFbm(vWPos * 16.0 + vec3(uTime * 0.1, 0.0, -uTime * 0.07)); float crust = smoothstep(0.5, 0.75, bFbm(vWPos * 10.0 - vec3(0.0, 0.0, uTime * 0.04))); float h = uFlowHeat * (0.6 + 0.4 * n) * (1.0 - 0.6 * crust); totalEmissiveRadiance += heatRamp(h * 0.85) * h * 1.9; }',
});
const pool = new THREE.Mesh(new THREE.CircleGeometry(0.27, 40), poolMat);
pool.rotation.x = -Math.PI / 2; pool.position.set(PIT.x, groundH(PIT.x, PIT.z) + 0.095, PIT.z); scene.add(pool);
// clay banks along the runner
(() => {
  const curve = new THREE.CatmullRomCurve3(runnerPts, false, 'centripetal'), T = V3(), P = V3(), side = V3(), up = V3(0, 1, 0);
  [-1, 1].forEach((sgn) => {
    const pts = [];
    for (let i = 0; i <= 24; i++) { const t = i / 24 * 0.82; curve.getPointAt(t, P); curve.getTangentAt(t, T); side.crossVectors(T, up).normalize(); const w = 0.05 + 0.035 * t; pts.push(V3(P.x + side.x * w * sgn, surfaceH(P.x + side.x * w * sgn, P.z + side.z * w * sgn) + 0.006, P.z + side.z * w * sgn)); }
    const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.017, 6); g.scale(1, 0.75, 1);
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: C('#6e4e38'), roughness: 1, map: groundDetail })); m.castShadow = m.receiveShadow = true; scene.add(m);
  });
})();

/* the anvil stone, hammer, tongs and a finished bar */
const ANVIL = (() => {
  const s = SITES.anvil, gy = groundH(s.x, s.z);
  let g = makeLumpGeo(3, 0.15, 33); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i); if (y > 0.62) p.setY(i, 0.62 + (y - 0.62) * 0.06); }
  g.computeVertexNormals();
  const c = new THREE.Color(), cols = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { c.set('#7a766f').lerp(C('#4c4741'), clamp(0.5 + n3(p.getX(i) * 3, p.getY(i) * 3, p.getZ(i) * 3), 0, 1)).lerp(C('#2a2522'), sstep(0.4, 0.62, p.getY(i)) * 0.6); cols.set([c.r, c.g, c.b], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 }));
  m.scale.set(0.36, 0.32, 0.31); m.position.set(s.x, gy + 0.15, s.z); m.rotation.y = 0.4; m.castShadow = m.receiveShadow = true; scene.add(m);
  return { x: s.x, z: s.z, top: gy + 0.15 + 0.62 * 0.32, gy };
})();
function makeHammer() {
  const g = new THREE.Group();
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.018, 0.4, 8), woodMat); handle.position.y = 0.2; handle.castShadow = true; g.add(handle);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.05, 0.13, 1, 1, 2), ironMat); head.position.y = 0.39;
  const hp = head.geometry.attributes.position; for (let i = 0; i < hp.count; i++) if (hp.getZ(i) < -0.05) { hp.setX(i, hp.getX(i) * 0.6); hp.setY(i, hp.getY(i) * 0.8); }
  head.geometry.computeVertexNormals(); head.rotation.y = Math.PI / 2; head.castShadow = true; g.add(head);
  return g;
}
function makeTongs() {
  const g = new THREE.Group();
  [-1, 1].forEach((s) => {
    const arm = new THREE.Group();
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.009, 0.5, 6), ironMat); shaft.rotation.x = Math.PI / 2; shaft.position.z = -0.25; arm.add(shaft);
    const jaw = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.008, 6, 10, Math.PI * 0.75), ironMat); jaw.rotation.y = Math.PI / 2; jaw.position.set(0, 0, 0.03); jaw.rotation.x = s > 0 ? 0.3 : Math.PI - 0.3; arm.add(jaw);
    arm.rotation.y = s * 0.06; arm.castShadow = true; g.add(arm);
  });
  g.traverse((o) => { o.castShadow = true; });
  return g;
}
const hammer = makeHammer(); scene.add(hammer);
hammer.position.set(ANVIL.x + 0.32, ANVIL.gy + 0.02, ANVIL.z + 0.12); hammer.rotation.set(0, 0.6, Math.PI / 2 - 0.12);
const tongs = makeTongs(); scene.add(tongs);
const TONGS_REST = { p: V3(ANVIL.x - 0.15, ANVIL.gy + 0.015, ANVIL.z + 0.42), r: new THREE.Euler(0, 1.1, 0) };
tongs.position.copy(TONGS_REST.p); tongs.rotation.copy(TONGS_REST.r);
(() => {
  const bar = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.032, 0.046), new THREE.MeshStandardMaterial({ color: C('#3a3330'), roughness: 0.7, metalness: 0.6 }));
  bar.position.set(ANVIL.x + 0.12, ANVIL.gy + 0.02, ANVIL.z - 0.38); bar.rotation.y = 0.5; bar.castShadow = true; scene.add(bar);
  const pot = new THREE.Mesh(new THREE.LatheGeometry([[0.001, 0], [0.12, 0.0], [0.17, 0.08], [0.18, 0.18], [0.14, 0.3], [0.11, 0.34], [0.125, 0.37]].map(([r, y]) => new THREE.Vector2(r, y)), 28),
    patchMat(new THREE.MeshStandardMaterial({ color: C('#8c5e40'), roughness: 0.85, side: THREE.DoubleSide }), { clip: false, key: 'pot', color: 'diffuseColor.rgb *= 0.8 + 0.35 * bNoise(vWPos * 30.0);' }));
  const px = ANVIL.x + 0.75, pz = ANVIL.z + 0.4; pot.position.set(px, groundH(px, pz), pz); pot.castShadow = true; scene.add(pot);
  const water = new THREE.Mesh(new THREE.CircleGeometry(0.11, 24), new THREE.MeshStandardMaterial({ color: C('#0e1416'), roughness: 0.05, metalness: 0.3 }));
  water.rotation.x = -Math.PI / 2; water.position.set(px, pot.position.y + 0.32, pz); scene.add(water);
  // an iron poker leaning on the plinth by the tap arch
  const poker = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.01, 1.35, 6), ironMat);
  poker.position.set(-0.6, 0.62, 0.62); poker.rotation.set(0.35, 0, 0.42); poker.castShadow = true; scene.add(poker);
})();

/* a stack of firewood */
(() => {
  const s = SITES.wood, gy = groundH(s.x, s.z), WOOD_YAW = 1.75;
  const g = new THREE.CylinderGeometry(1, 1, 1, 10); g.rotateX(Math.PI / 2);
  const end = new THREE.MeshStandardMaterial({ color: C('#a07d54'), roughness: 0.9 });
  const mesh = new THREE.InstancedMesh(g, [new THREE.MeshStandardMaterial({ map: barkT, roughness: 0.95 }), end, end], 17);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(); let k = 0;
  [5, 4, 4, 3, 1].forEach((n, row) => {
    for (let i = 0; i < n; i++) {
      const r = rr(0.05, 0.068), off = (i - (n - 1) / 2) * 0.14, y = gy + 0.06 + row * 0.115, sh = rr(-0.04, 0.04);
      const x = s.x + Math.cos(WOOD_YAW) * off + Math.sin(WOOD_YAW) * sh, z = s.z - Math.sin(WOOD_YAW) * off + Math.cos(WOOD_YAW) * sh;
      q.setFromEuler(new THREE.Euler(rr(-0.04, 0.04), WOOD_YAW + rr(-0.06, 0.06), 0)); m4.compose(V3(x, y, z), q, V3(r, r, rr(0.75, 0.95))); mesh.setMatrixAt(k++, m4);
    }
  });
  mesh.count = k; mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh);
})();

/* =====================================================================
   Fire, sparks and smoke
   ===================================================================== */
const PARTICLE_VS = /* glsl */`
attribute vec3 iPos; attribute vec4 iCol; attribute vec2 iSR; attribute vec3 iVel;
uniform float uStretch; varying vec4 vCol; varying vec2 vUv;
void main(){
  vUv = uv; vCol = iCol;
  vec4 mv = modelViewMatrix * vec4(iPos, 1.0); vec2 c = position.xy;
  if (uStretch > 0.0) {
    vec2 d = (modelViewMatrix * vec4(iVel, 0.0)).xy; float sp = length(d);
    vec2 dir = sp > 1e-4 ? d / sp : vec2(0.0, 1.0), perp = vec2(-dir.y, dir.x);
    mv.xy += perp * c.x * iSR.x + dir * c.y * iSR.x * (1.0 + sp * uStretch);
  } else {
    float cs = cos(iSR.y), sn = sin(iSR.y);
    mv.xy += vec2(cs * c.x - sn * c.y, sn * c.x + cs * c.y) * iSR.x;
  }
  gl_Position = projectionMatrix * mv;
}`;
const PARTICLE_FS = /* glsl */`
uniform sampler2D uMap; varying vec4 vCol; varying vec2 vUv;
void main(){
#if HAS_MAP == 1
  float a = texture2D(uMap, vUv).a;
#else
  float a = smoothstep(1.0, 0.0, length(vUv - 0.5) * 2.0); a *= a;
#endif
  gl_FragColor = vec4(vCol.rgb, vCol.a * a);
}`;
class Particles {
  constructor(max, { blending = THREE.AdditiveBlending, map = null, stretch = 0, sort = false } = {}) {
    this.max = max; this.list = []; this.sort = sort; this.acc = 0;
    const quad = new THREE.PlaneGeometry(1, 1), g = new THREE.InstancedBufferGeometry();
    g.index = quad.index; g.setAttribute('position', quad.attributes.position); g.setAttribute('uv', quad.attributes.uv);
    const mk = (n) => new THREE.InstancedBufferAttribute(new Float32Array(max * n), n).setUsage(THREE.DynamicDrawUsage);
    this.aPos = mk(3); this.aCol = mk(4); this.aSR = mk(2); this.aVel = mk(3);
    g.setAttribute('iPos', this.aPos); g.setAttribute('iCol', this.aCol); g.setAttribute('iSR', this.aSR); g.setAttribute('iVel', this.aVel);
    g.instanceCount = 0; this.geo = g;
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: { uMap: { value: map }, uStretch: { value: stretch } }, defines: { HAS_MAP: map ? 1 : 0 },
      vertexShader: PARTICLE_VS, fragmentShader: PARTICLE_FS, transparent: true, depthWrite: false, blending,
    }));
    this.mesh.frustumCulled = false; scene.add(this.mesh);
  }
  emit(p) { if (this.list.length < this.max) { p.age = 0; this.list.push(p); } }
  rate(r, dt, make) { this.acc += r * dt; while (this.acc >= 1) { this.acc -= 1; this.emit(make()); } }
  step(dt, fn) {
    const L = this.list; let w = 0;
    for (let i = 0; i < L.length; i++) { const p = L[i]; p.age += dt; if (p.age < p.life && fn(p, dt) !== false) L[w++] = p; }
    L.length = w;
    if (this.sort) { const cp = camera.position; for (const p of L) p.d = (p.x - cp.x) ** 2 + (p.y - cp.y) ** 2 + (p.z - cp.z) ** 2; L.sort((a, b) => b.d - a.d); }
    const P = this.aPos.array, Cc = this.aCol.array, SR = this.aSR.array, Vv = this.aVel.array;
    for (let i = 0; i < w; i++) {
      const p = L[i];
      P[i * 3] = p.x; P[i * 3 + 1] = p.y; P[i * 3 + 2] = p.z;
      Cc[i * 4] = p.r; Cc[i * 4 + 1] = p.g; Cc[i * 4 + 2] = p.b; Cc[i * 4 + 3] = p.a;
      SR[i * 2] = p.size; SR[i * 2 + 1] = p.rot || 0;
      Vv[i * 3] = p.vx || 0; Vv[i * 3 + 1] = p.vy || 0; Vv[i * 3 + 2] = p.vz || 0;
    }
    this.geo.instanceCount = w;
    this.aPos.needsUpdate = this.aCol.needsUpdate = this.aSR.needsUpdate = this.aVel.needsUpdate = true;
  }
}

const FLAME_FS = /* glsl */`
uniform float uTime, uSeed, uPower, uBright; varying vec2 vUv;
${GLSL_COMMON}
void main(){
  float y = vUv.y, t = uTime;
  float n1 = bFbm(vec3(vUv.x * 2.4 + uSeed, y * 2.2 - t * 1.7, t * 0.25 + uSeed));
  float n2 = bFbm(vec3(vUv.x * 5.0 - uSeed, y * 4.6 - t * 2.8, t * 0.35));
  float h = 0.3 + 0.7 * uPower, yy = y / h;
  float x = (vUv.x - 0.5) * 2.0 + (n1 - 0.5) * 0.9 * y;
  float lobes = 0.5 + 0.5 * sin(x * 7.5 + uSeed * 3.0 + (n1 - 0.5) * 5.0 - t * 0.7);
  float w = mix(0.95, 0.3, clamp(yy, 0.0, 1.0));
  float body = 1.0 - smoothstep(w * 0.4, w, abs(x));
  float top = 1.0 - smoothstep(0.2, 1.0, yy + (n2 - 0.5) * 0.7 + (0.5 - lobes) * 0.6 * yy);
  float a = body * top * smoothstep(0.0, 0.06, y);
  a *= smoothstep(0.15, 0.55, n2 + 0.5 * (1.0 - yy));
  float temp = clamp(a * (1.15 - 0.95 * y / h), 0.0, 1.0);
  gl_FragColor = vec4(heatRamp(0.28 + 0.58 * temp) * a * uBright, 1.0);
}`;
const fireSheets = [];
function flameSheet(pos, w, h, seed, U, yaw) {
  const g = new THREE.PlaneGeometry(1, 1); g.translate(0, 0.5, 0);
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
    uniforms: { uTime: SU.uTime, uSeed: { value: seed }, uPower: U.uPower, uBright: U.uBright },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: FLAME_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  }));
  m.position.copy(pos); m.scale.set(w, h, 1); m.frustumCulled = false; m.userData.yaw = yaw; scene.add(m); fireSheets.push(m); return m;
}
const mouthU = { uPower: { value: 1 }, uBright: { value: 2.6 } }, hearthU = { uPower: { value: 0.55 }, uBright: { value: 1.7 } };
const MOUTH = V3(0, FY + 1.46, 0);
[[0.58, 0.95, 1.3, 0], [0.5, 0.85, 4.7, 1.05], [0.48, 0.78, 8.1, -1.05]].forEach(([w, h, s, y]) => flameSheet(MOUTH, w, h, s, mouthU, y));
const HEARTH_P = V3(HEARTH.x, groundH(HEARTH.x, HEARTH.z) + 0.05, HEARTH.z);
[[0.42, 0.55, 2.2, 0], [0.36, 0.45, 6.6, 1.2]].forEach(([w, h, s, y]) => flameSheet(HEARTH_P, w, h, s, hearthU, y));

const glowTex = canvasTex(128, (g, S) => { const gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, S, S); }, { repeat: false });
const raceway = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: new THREE.Color(2.4, 1.1, 0.35), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
raceway.position.copy(TIP_W).add(V3(-0.07, -0.025, 0)); raceway.scale.setScalar(0.13); scene.add(raceway);

const sparks = new Particles(260, { stretch: 0.09 });
const smoke = new Particles(110, { blending: THREE.NormalBlending, map: puffTex, sort: true });
const embers = new Particles(60, { stretch: 0.06 });
const hearthSmoke = new Particles(40, { blending: THREE.NormalBlending, map: puffTex, sort: true });
const forgeSparks = new Particles(260, { stretch: 0.05 });
const airflow = new Particles(200, { stretch: 0.05 });
const dust = new Particles(40, { blending: THREE.NormalBlending, map: puffTex, sort: true });

const smokeCol = new THREE.Color('#4a403b');
let smokeAlpha = 0.5;
function sparkColor(p, k) { const f = Math.max(0, 1 - p.age / p.life); p.r = 4.2 * f * k; p.g = (0.6 + 1.6 * f * f) * f * k; p.b = 0.25 * f * f * k; }
function updateEffects(dt, fire, blast, cutAmt) {
  const t = SU.uTime.value;
  // sparks leaping from the mouth, in bursts with each bellows stroke
  sparks.rate((5 + 55 * blast * blast) * fire, dt, () => {
    const a = rand() * TAU, r = Math.sqrt(rand()) * 0.11;
    return { x: Math.cos(a) * r, y: FY + 1.52, z: Math.sin(a) * r, vx: rr(-0.5, 0.5), vy: rr(1.4, 3.4) * (0.7 + 0.5 * blast), vz: rr(-0.5, 0.5), life: rr(0.7, 2.2), size: rr(0.01, 0.02), seed: rand() * 50 };
  });
  sparks.step(dt, (p, d) => {
    p.vy += (-1.8 + 2.8 * Math.exp(-p.age * 1.6)) * d; p.vx += 0.35 * d; const dr = 1 - 0.7 * d; p.vx *= dr; p.vy *= dr; p.vz *= dr;
    p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d; sparkColor(p, 1); p.a = 0.65 + 0.35 * Math.sin(p.age * 38 + p.seed); return p.y > -0.2;
  });
  // smoke plume drifting downwind
  smoke.rate((6 + 5 * blast) * (0.25 + 0.75 * fire), dt, () => ({
    x: rr(-0.08, 0.08), y: FY + 1.72 + rand() * 0.2 + 0.25 * fire, z: rr(-0.08, 0.08), vx: rr(0, 0.08), vy: rr(0.45, 0.75), vz: rr(-0.05, 0.05),
    life: rr(7, 10.5), size: 0.3, s0: rr(0.25, 0.45), s1: rr(2.2, 3.2), rot: rand() * TAU, vr: rr(-0.3, 0.3),
  }));
  smoke.step(dt, (p, d) => {
    const k = p.age / p.life, hgt = p.y - FY - 1.6;
    p.vx += (0.1 + 0.04 * hgt) * d; p.vy += (0.28 - p.vy) * 0.25 * d; p.vz += 0.02 * Math.sin(t * 0.5 + p.s1) * d;
    p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d; p.rot += p.vr * d; p.size = lerp(p.s0, p.s1, Math.sqrt(k));
    const warm = Math.exp(-Math.max(hgt, 0) * 2.0) * fire * 0.35;
    p.r = lerp(smokeCol.r, 0.6, warm); p.g = lerp(smokeCol.g, 0.3, warm); p.b = lerp(smokeCol.b, 0.14, warm);
    p.a = smokeAlpha * sstep(0, 0.08, k) * (1 - sstep(0.55, 1, k));
  });
  // the roasting hearth
  embers.rate(5, dt, () => ({ x: HEARTH_P.x + rr(-0.15, 0.15), y: HEARTH_P.y + 0.12, z: HEARTH_P.z + rr(-0.15, 0.15), vx: rr(-0.2, 0.2), vy: rr(0.6, 1.4), vz: rr(-0.2, 0.2), life: rr(0.8, 1.8), size: rr(0.008, 0.014), seed: rand() * 50 }));
  embers.step(dt, (p, d) => { p.vy -= 0.6 * d; p.vx += 0.2 * d; p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d; sparkColor(p, 0.8); p.a = 0.7 + 0.3 * Math.sin(p.age * 30 + p.seed); });
  hearthSmoke.rate(2.2, dt, () => ({ x: HEARTH_P.x + rr(-0.1, 0.1), y: HEARTH_P.y + 0.35, z: HEARTH_P.z + rr(-0.1, 0.1), vx: 0.02, vy: rr(0.25, 0.4), vz: 0, life: rr(5, 7), size: 0.2, s0: 0.2, s1: rr(1.0, 1.5), rot: rand() * TAU, vr: rr(-0.3, 0.3) }));
  hearthSmoke.step(dt, (p, d) => {
    const k = p.age / p.life; p.vx += 0.08 * d; p.x += p.vx * d; p.y += p.vy * d; p.rot += p.vr * d; p.size = lerp(p.s0, p.s1, Math.sqrt(k));
    p.r = smokeCol.r * 1.25; p.g = smokeCol.g * 1.25; p.b = smokeCol.b * 1.25; p.a = smokeAlpha * 0.6 * sstep(0, 0.1, k) * (1 - sstep(0.5, 1, k));
  });
  // gas tracers inside the furnace (cutaway only)
  if (cutAmt > 0.6) airflow.rate(40, dt, () => {
    const j = V3(rr(-0.01, 0.01), rr(-0.01, 0.01), rr(-0.008, 0.0));
    return { x: TUY_BACK.x + j.x, y: TUY_BACK.y + j.y, z: j.z - 0.004, vx: 0, vy: 0, vz: 0, life: 9, size: 0.011, phase: 0, wob: rand() * 10 };
  });
  airflow.step(dt, (p, d) => {
    if (p.phase === 0) {
      const dir = V3(TIP_W.x - p.x, TIP_W.y - p.y, 0); const L = dir.length();
      if (L < 0.02) { p.phase = 1; p.vx = rr(-0.25, -0.05); p.vy = rr(0.05, 0.2); p.vz = rr(-0.08, 0.0); }
      else { dir.multiplyScalar(0.9 / L); p.vx = dir.x; p.vy = dir.y; p.vz = 0; }
      p.r = 0.45; p.g = 0.75; p.b = 2.2; p.a = 0.9;
    } else {
      p.vy += (0.26 - p.vy) * 1.5 * d; p.vx += Math.sin(t * 2 + p.wob + p.y * 9) * 0.25 * d; p.vz += Math.cos(t * 1.7 + p.wob * 2 + p.y * 7) * 0.12 * d;
      const ly = p.y - FY, rmax = innerR(ly) - 0.02, rr2 = Math.hypot(p.x, p.z);
      if (rr2 > rmax) { p.x *= rmax / rr2; p.z *= rmax / rr2; p.vx *= -0.4; }
      if (p.z > -0.004) { p.z = -0.004; p.vz = -Math.abs(p.vz); }
      const k = sstep(0.15, 0.6, ly);
      p.r = lerp(2.6, 1.6, k); p.g = lerp(1.3, 1.25, k); p.b = lerp(0.45, 0.35, k); p.a = (1 - sstep(1.2, 1.55, ly)) * 0.85;
      if (ly > 1.56) return false;
    }
    p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d;
    if (cutAmt < 0.3) p.a *= 0;
  });
  // forge sparks and dust bursts
  forgeSparks.step(dt, (p, d) => { p.vy -= 6 * d; p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d; if (p.y < ANVIL.gy + 0.01) { p.y = ANVIL.gy + 0.01; p.vy *= -0.3; p.vx *= 0.5; p.vz *= 0.5; } sparkColor(p, 1.2); p.a = 1; });
  dust.step(dt, (p, d) => { const k = p.age / p.life; p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d; p.vx *= 1 - 1.5 * d; p.vy *= 1 - 1.5 * d; p.vz *= 1 - 1.5 * d; p.size = lerp(p.s0, p.s1, Math.sqrt(k)); p.r = 0.36; p.g = 0.28; p.b = 0.21; p.a = 0.6 * (1 - k); });
}
function forgeBurst(pos, n = 50) {
  for (let i = 0; i < n; i++) { const a = rand() * TAU, sp = rr(0.6, 2.6); forgeSparks.emit({ x: pos.x, y: pos.y, z: pos.z, vx: Math.cos(a) * sp, vy: rr(0.4, 2.2), vz: Math.sin(a) * sp, life: rr(0.35, 1.0), size: rr(0.008, 0.016) }); }
}
function dustBurst(pos, n = 16) {
  for (let i = 0; i < n; i++) dust.emit({ x: pos.x, y: pos.y, z: pos.z, vx: rr(-0.9, -0.2), vy: rr(0.05, 0.5), vz: rr(-0.4, 0.4), life: rr(1.2, 2.2), size: 0.1, s0: 0.08, s1: rr(0.35, 0.6), rot: rand() * TAU });
}

/* =====================================================================
   Content: parts of the site and the steps of a smelt
   ===================================================================== */
const gyAt = (s) => groundH(s.x, s.z);
const PARTS = {
  shaft: { name: 'Clay shaft', at: [0.3, FY + 1.0, 0.22], cam: { p: [1.7, 1.5, 2.0], t: [0, 0.9, 0] },
    text: ['Built up from local clay tempered with sand and straw, so it would not crack as it dried and heated. The thick walls hold the heat in, and by the end of a smelt their inner face is glazed with slag.', 'Furnaces were often patched or relined between smelts, and many were used only a few times.'] },
  mouth: { name: 'Charging mouth', at: [0.04, FY + 1.62, 0.12], cam: { p: [0.9, 2.75, 1.25], t: [0, 1.45, 0] },
    text: ['Charcoal and ore went in here, in alternating layers. Hot gases burn as they meet the open air, and experienced smelters read the colour and height of the flame to judge how the smelt was going.'] },
  tuyere: { name: 'Tuyère', keepCut: true, at: [0.68, FY + 0.45, 0.05], cam: { p: [1.55, 0.95, 1.4], t: [0.6, 0.45, 0] },
    text: ['A clay nozzle that carries the blast through the wall, angled down toward the hearth. The fiercest heat in the furnace forms just in front of its tip, where charcoal burns in the incoming air. Tips often melted back and had to be replaced.'] },
  bellows: { name: 'Bellows', keepCut: true, at: [1.86, BB + 0.36, 0.46], cam: { p: [2.95, 1.35, 1.75], t: [1.6, 0.35, 0] },
    text: ['Bags of goat or sheep skin. The worker opens the slit at the back while lifting, so the bag fills with air, then closes it and presses down to drive the air out through the nozzle. Two bags worked in turn give an almost continuous blast.', 'In parts of Africa and Egypt, pot bellows, clay bowls covered with loose leather, did the same job.'] },
  arch: { name: 'Tap arch', at: [-0.66, FY + 0.2, 0.1], cam: { p: [-1.55, 0.8, 1.25], t: [-0.6, 0.22, 0] },
    text: ['A low opening at the base, sealed with a clay plug during the smelt. Piercing the plug lets liquid slag run out; at the end, the whole arch is broken open to get the bloom.'] },
  pit: { name: 'Slag pit', at: [PIT.x - 0.05, gyAt(PIT) + 0.12, 0.36], cam: { p: [-1.95, 0.95, 1.4], t: [-1.25, 0.05, 0] },
    text: ['Tapped slag runs down a clay-banked channel and freezes here into a dark, ropy cake of fayalite, an iron silicate. Old cakes were levered out and thrown on the heap.'] },
  charcoal: { name: 'Charcoal', at: [SITES.charcoal.x + 0.3, gyAt(SITES.charcoal) + 0.62, SITES.charcoal.z + 0.35], cam: { p: [0.75, 1.45, -1.15], t: [-0.45, 0.5, -3.1] },
    text: ['Fuel and chemical reagent in one: burning in a limited supply of air, it makes the carbon monoxide that reduces the ore. A smelt could burn as much charcoal as ore or more, and making it took a great deal of woodland.'] },
  ore: { name: 'Roasted ore', at: [SITES.ore.x, gyAt(SITES.ore) + 0.38, SITES.ore.z + 0.25], cam: { p: [2.4, 1.2, -0.35], t: [1.5, 0.2, -2.1] },
    text: ['Roasted, then broken into small pieces on the flat stone. Bog iron ore, which forms in wetlands, was a common source in northern Europe; elsewhere smelters used hematite, magnetite or limonite.'] },
  hearth: { name: 'Roasting hearth', at: [HEARTH.x, gyAt(HEARTH) + 0.6, HEARTH.z + 0.2], cam: { p: [4.3, 1.35, 0.1], t: [2.75, 0.2, -1.35] },
    text: ['An open fire where raw ore was heated to drive off water and make it brittle and porous before smelting.'] },
  slagheap: { name: 'Slag heap', at: [SITES.slag.x, gyAt(SITES.slag) + 0.56, SITES.slag.z + 0.2], cam: { p: [-1.9, 1.45, 1.45], t: [-3.3, 0.25, -0.5] },
    text: ['Waste from smelt after smelt piles up beside the furnace. These heaps outlast everything else and are often the main clue that iron was once made at a site. The biggest hold many thousands of tonnes.'] },
  anvil: { name: 'Anvil stone', at: [ANVIL.x + 0.3, ANVIL.top - 0.12, ANVIL.z + 0.12], cam: { p: [-0.65, 1.2, 2.85], t: [-1.8, 0.4, 1.6] },
    text: ['A flat-topped boulder where the hot bloom was beaten to drive out slag and weld it into solid iron.'] },
  bloom: { name: 'Bloom', cut: true, flip: true, at: [BLOOM_C.x - 0.11, FY + BLOOM_C.y + 0.01, 0.0], cam: { p: [0.15, 0.55, 1.05], t: [0, 0.22, 0] },
    text: ['A spongy mass of iron grains, slag and charcoal that grows just below the tuyère. It is never liquid: iron melts at 1,538 °C, hotter than any bloomery gets.'] },
  slag: { name: 'Liquid slag', cut: true, flip: true, at: [-0.15, FY - 0.045, 0.0], cam: { p: [0.05, 0.45, 1.0], t: [-0.05, 0.12, 0] },
    text: ['Mostly fayalite (Fe₂SiO₄), which melts at around 1,200 °C. It carries off the silica from the ore, and with it much of the iron.'] },
  wall: { name: 'Fired clay wall', cut: true, at: [0.27, FY + 1.18, 0.0], cam: { p: [0.75, 1.35, 1.5], t: [0.3, 1.05, 0] },
    text: ['The cut shows the layers that form as the wall heats: a glassy, slag-glazed skin on the hot face, then clay fired red, then a core that stayed cooler.'] },
};
const ZONES = [
  { y: 1.3, name: 'Preheating', t: '200–500 °C · the charge dries and warms' },
  { y: 0.88, name: 'Reduction', t: '700–1,100 °C · CO strips oxygen from the ore' },
  { y: 0.3, name: 'Combustion', t: 'up to ~1,350 °C · charcoal burns in the blast' },
  { y: 0.03, name: 'Bloom and slag', t: '~1,200 °C · iron gathers, slag melts' },
];
const CHEM = [
  ['C + O₂ → CO₂', 'at the tuyère'], ['CO₂ + C → 2 CO', 'in hot charcoal'],
  ['3 Fe₂O₃ + CO → 2 Fe₃O₄ + CO₂', ''], ['Fe₃O₄ + CO → 3 FeO + CO₂', ''],
  ['FeO + CO → Fe + CO₂', 'iron'], ['2 FeO + SiO₂ → Fe₂SiO₄', 'slag'],
];
const STAGES = [
  { id: 'overview', kicker: 'Overview', title: 'The bloomery', cam: { p: [4.3, 2.3, 5.1], t: [0, 0.75, 0] }, state: {},
    body: ['A bloomery is a small clay furnace for smelting iron. Charcoal burns in a blast of air from bellows, and the carbon monoxide it gives off pulls oxygen out of the ore.',
      'Iron melts at 1,538 °C, hotter than these furnaces could reach. Instead the metal gathers as a glowing, spongy lump, the bloom, which smiths hammered into wrought iron. From the start of the Iron Age, around 1200 BCE, until the late Middle Ages, almost all iron outside China was made this way.'],
    facts: [['~1,300 °C', 'hottest point, in front of the tuyère'], ['1,538 °C', 'melting point of iron, never reached'], ['4–10 hours', 'for a single smelt'], ['A few kg', 'of iron in a typical bloom']],
    note: 'Follow the smelt with the arrows below, or click any label.' },
  { id: 'roasting', kicker: 'Step 1 of 7', title: 'Roasting the ore', cam: { p: [4.45, 1.45, 0.35], t: [2.45, 0.25, -1.55] }, state: {},
    body: ['Smelters used whatever ore was at hand: bog ore dug from wetlands, or hematite, magnetite and limonite from hillsides. First it was roasted in an open fire.',
      'Roasting drives off water and carbon dioxide and leaves the ore porous and brittle, mostly as hematite. It was then broken into pieces about the size of a hazelnut: small enough for the furnace gases to reach every surface, large enough to let them flow between the lumps.'],
    facts: [['Fe₂O₃', 'hematite, the roasted ore'], ['Hazelnut', 'size of the broken pieces']] },
  { id: 'furnace', kicker: 'Step 2 of 7', title: 'Building the furnace', cam: { p: [1.95, 1.4, 2.55], t: [0, 0.85, 0] }, state: {},
    body: ['The shaft was built up from clay mixed with sand, straw or dung, which stops it cracking as it dries and heats. Walls 10 to 20 cm thick hold the heat in.',
      'This one is about 1.5 m tall with a bore of around 40 cm, typical of a slag-tapping shaft furnace. A low arch at the base, sealed with clay, gives access to the hearth, and a clay nozzle, the tuyère, pierces the wall on the far side. Before smelting, the furnace was dried slowly and preheated with a wood and charcoal fire.'],
    facts: [['~1.5 m', 'height of the shaft'], ['10–20 cm', 'thickness of the clay wall']] },
  { id: 'blast', kicker: 'Step 3 of 7', title: 'Charging and the blast', cam: { p: [3.05, 1.75, 2.15], t: [0.75, 0.75, 0] }, state: {},
    body: ['Every 10 to 20 minutes the smelters tipped in a basket of charcoal, then a measure of ore, roughly equal by weight. The charge sinks slowly as the charcoal burns away beneath it.',
      'Two leather bellows, worked in turn, keep a steady blast flowing through the tuyère. The blast is what drives the fire in front of the nozzle past 1,300 °C. Watch the flame at the mouth surge with every stroke.'],
    facts: [['≈ 1 : 1', 'charcoal to ore, by weight'], ['2 bags', 'worked in turn for a steady blast']] },
  { id: 'inside', kicker: 'Step 4 of 7', title: 'Inside the furnace', cam: { p: [0.75, 1.05, 2.85], t: [0.22, 0.78, 0] }, state: { cut: true },
    body: ['Air from the tuyère burns charcoal to carbon dioxide. Rising through more hot charcoal, that gas becomes carbon monoxide, and the CO strips oxygen from the ore step by step as the charge sinks.',
      'Below the tuyère, grains of metallic iron weld together into the bloom. Silica and leftover iron oxide combine into fayalite slag, which melts at about 1,200 °C and trickles to the bottom.'],
    chem: true, note: 'Blue tracers follow air from the bellows; gold ones follow hot gas rising through the charge.' },
  { id: 'tapping', kicker: 'Step 5 of 7', title: 'Tapping the slag', cam: { p: [-1.55, 0.95, 1.8], t: [-0.9, 0.12, 0] }, state: { tap: true },
    body: ['Liquid slag collects in the hearth and would soon drown the bloom and the tuyère. From time to time a smelter pierced the clay plug with an iron rod and let it run.',
      'It pours down a channel into a pit and freezes into dark, ropy tap slag. Ancient bloomery slag is often more than half iron oxide, which is why yields were so low.'],
    facts: [['~1,200 °C', 'the slag runs like thick syrup'], ['> 50%', 'iron oxide left in ancient slag']] },
  { id: 'drawing', kicker: 'Step 6 of 7', title: 'Drawing the bloom', cam: { p: [-2.35, 1.1, 1.05], t: [-0.72, 0.18, 0.25] }, state: { bellows: false, fire: 0.35, bloom: 'extract' },
    body: ['After several hours, once the last charge had burned down, the smelters broke open the arch.',
      'Inside sits the bloom: a spongy, glowing mass of iron grains, charcoal and trapped slag. It is dragged out with tongs while it is still hot enough to work. Some furnaces were patched and reused; others were broken apart to free the bloom.'],
    facts: [['A few kg', 'of iron from tens of kilograms of ore']] },
  { id: 'hammering', kicker: 'Step 7 of 7', title: 'Hammering the bloom', cam: { p: [-0.55, 1.25, 2.95], t: [-1.8, 0.42, 1.6] }, state: { bellows: false, fire: 0.3, bloom: 'anvil', forge: true },
    body: ['While still glowing, the bloom is beaten on a stone anvil. Each blow squeezes out liquid slag and welds the iron grains into a solid mass.',
      'After repeated reheating and hammering it becomes a dense bar of wrought iron, ready to be forged into tools and weapons. Fine threads of slag stay trapped inside, a fingerprint that still lets archaeologists recognise bloomery iron.'],
    facts: [['Wrought iron', 'low in carbon, tough and easy to forge'], ['Slag threads', 'the signature of bloomery iron']] },
  { id: 'legacy', kicker: 'Afterwards', title: 'What the bloomery left behind', cam: { p: [5.9, 6.1, 6.7], t: [-0.5, 0.2, -0.3] }, state: { bellows: false, fire: 0.15, bloom: 'anvil' },
    body: ['A bloomery could not melt iron, so every bloom was hard won. China was casting iron from blast furnaces by around the 5th century BCE; in Europe, larger water-powered bloomeries and then blast furnaces took over between the 12th and 15th centuries.',
      'In parts of Africa and Asia bloomery smelting carried on into the 20th century. Across Europe, Africa and Asia, heaps of slag like this one are often the only trace left of an ancient ironworks.'],
    facts: [['~1200 BCE', 'iron smelting becomes widespread'], ['20th century', 'still practised in some places']] },
];


/* =====================================================================
   Labels in the scene
   ===================================================================== */
const labels = createLabels({
  scene, camera, cutPlane, parts: PARTS, onPick: (k) => ui.showPart(k), isOn: () => S.labels,
  occluders: [body, plinth], cutMargin: 0.03, clipMargin: 0.08, hidMargin: 0.08,
});
ZONES.forEach((z) => {
  const xr = outerR(z.y) + 0.16;
  labels.addZone(z, V3(innerR(z.y) * 0.15, FY + z.y, 0.002), V3(xr, FY + z.y, 0.002), 0.008);
});

/* =====================================================================
   State, steps and controls
   ===================================================================== */
const S = { stage: 0, cut: 0, cutT: 0, fire: 1, fireT: 1, bellows: true, tapping: false, forging: false, labels: true, paused: false, blastS: 0, front: 0, flowHeat: 0, pool: 0 };
const B = { mode: 'inside', t: 0, heat: 0.9, flat: 0, strikeT: 0, struck: false };
const _v = V3();
const ui = createStoryUI({
  stages: STAGES, parts: PARTS, chem: CHEM, S, flyTo, jump: flights.jump, canvas: renderer.domElement,
  partKicker: 'Part of the site', flight: 2.0,
  onStage: (i, st, s) => {
  S.fireT = s.fire ?? 1; S.bellows = s.bellows ?? true; S.tapping = !!s.tap; S.forging = !!s.forge;
  const bm = s.bloom || 'inside';
  if (bm === 'inside') bloomInside(); else if (bm === 'extract') { bloomInside(); B.mode = 'extract'; B.t = 0; placeTongs(TONGS_IN, DIR_IN); } else if (B.mode === 'ground') { B.mode = 'carry'; B.t = 0; } else if (B.mode !== 'anvil' && B.mode !== 'carry') bloomOnAnvil();
  },
});
const { goStage, setCut, setPause } = ui;

/* ---- bloom: inside, being drawn out, or on the anvil ---- */
const BLOOM_W = BLOOM_C.clone().add(V3(0, FY, 0));
const BLOOM_ANVIL = V3(ANVIL.x, ANVIL.top + 0.062, ANVIL.z);
const BLOOM_GROUND = V3(-0.88, groundH(-0.88, 0.6) + 0.044, 0.6);
const DIR_IN = V3(1, -0.05, 0).normalize(), DIR_GROUND = V3(0.55, -0.08, -0.83).normalize(), DIR_ANVIL = V3(1, -0.12, 0.25).normalize();
const TONGS_IN = V3(-0.98, FY + 0.1, 0.0);
const HAMMER_REST = { p: hammer.position.clone(), q: hammer.quaternion.clone() };
function bloomInside() {
  B.mode = 'inside'; B.flat = 0; furnace.add(bloom); bloom.position.copy(BLOOM_C); bloom.rotation.set(0, 0, 0); bloom.scale.set(1, 1, 1);
  bloom.material = bloomMatClip; plug.visible = true; plug.position.set(0, 0, 0); B.heat = 0.9;
  tongs.position.copy(TONGS_REST.p); tongs.rotation.copy(TONGS_REST.r);
}
function bloomOnGround() {
  B.mode = 'ground'; scene.add(bloom); bloom.position.copy(BLOOM_GROUND); bloom.rotation.set(0, 0.3, 0); bloom.scale.set(1, 1, 1); bloom.material = bloomMatFree; plug.visible = false;
  placeTongs(BLOOM_GROUND.clone().addScaledVector(DIR_GROUND, -0.07), DIR_GROUND);
}
function bloomOnAnvil() {
  B.mode = 'anvil'; scene.add(bloom); bloom.position.copy(BLOOM_ANVIL); bloom.rotation.set(0, 0.5, 0); bloom.material = bloomMatFree; plug.visible = false; B.heat = Math.max(B.heat, 0.85);
  placeTongs(BLOOM_ANVIL.clone().addScaledVector(DIR_ANVIL, -0.07), DIR_ANVIL);
}
const _q = new THREE.Quaternion();
function placeTongs(jaw, dir) { tongs.quaternion.setFromUnitVectors(V3(0, 0, 1), dir); tongs.position.copy(jaw).addScaledVector(dir, -0.06); }
const bez = (a, b, c, t, out) => out.set(0, 0, 0).addScaledVector(a, (1 - t) ** 2).addScaledVector(b, 2 * (1 - t) * t).addScaledVector(c, t * t);
function updateBloom(dt) {
  if (B.mode === 'extract') {
    B.t += dt; const t = B.t;
    // the clay plug is broken out, the tongs go in through the arch, grip the bloom and draw it out
    if (t < 1.6) { const w = sstep(0.8, 1.6, t); plug.position.set(Math.sin(t * 90) * 0.004 * w, 0, Math.cos(t * 77) * 0.003 * w); }
    else if (plug.visible) { plug.visible = false; dustBurst(V3(-0.64, FY + 0.1, 0.0)); }
    const P0 = BLOOM_W, P2 = V3(-0.8, FY + 0.075, 0.02), P3 = V3(-1.0, 0.45, 0.3);
    const p = V3();
    if (t < 2.7) p.copy(P0);
    else if (t < 5.0) { if (bloom.parent !== scene) { scene.add(bloom); bloom.material = bloomMatFree; } p.lerpVectors(P0, P2, easeIO((t - 2.7) / 2.3)); }
    else if (t < 6.5) bez(P2, P3, BLOOM_GROUND, easeIO((t - 5.0) / 1.5), p);
    else { bloomOnGround(); return; }
    if (bloom.parent === scene) bloom.position.copy(p);
    if (t > 1.7) {
      const jawIn = P0.clone().addScaledVector(DIR_IN, -0.07);
      const dir = t < 5.0 ? DIR_IN : V3().lerpVectors(DIR_IN, DIR_GROUND, sstep(5.0, 6.5, t)).normalize();
      const jaw = t < 2.7 ? V3().lerpVectors(TONGS_IN, jawIn, easeIO(sstep(1.7, 2.7, t))) : p.clone().addScaledVector(dir, -0.07);
      placeTongs(jaw, dir);
    }
  } else if (B.mode === 'ground') {
    B.heat = Math.max(0.6, B.heat - dt * 0.012);
  } else if (B.mode === 'carry') {
    B.t += dt; const k = easeIO(Math.min(1, B.t / 2.2)), p = V3(), dir = V3().lerpVectors(DIR_GROUND, DIR_ANVIL, k).normalize();
    bez(BLOOM_GROUND, V3((BLOOM_GROUND.x + BLOOM_ANVIL.x) / 2, BLOOM_ANVIL.y + 0.35, (BLOOM_GROUND.z + BLOOM_ANVIL.z) / 2), BLOOM_ANVIL, k, p);
    bloom.position.copy(p); placeTongs(p.clone().addScaledVector(dir, -0.07), dir);
    if (B.t >= 2.2) bloomOnAnvil();
  } else if (B.mode === 'anvil') {
    B.heat = Math.max(0.55, B.heat - dt * 0.012);
  }
  BLOOMU.uBloomHeat.value = B.heat;
  ARCHU.uArch.value += ((B.mode === 'inside' ? 0 : sstep(1.6, 2.4, B.mode === 'extract' ? B.t : 9) * (0.4 + 0.6 * S.fire)) - ARCHU.uArch.value) * Math.min(1, dt * 3);
}
/* ---- hammering (a hammer swung over the anvil) ---- */
const HAM = { grip: BLOOM_ANVIL.clone().add(V3(0, 0.07, 0)).add(V3(0.3, 0.25, 0.08).normalize().multiplyScalar(0.425)), period: 1.15 };
function updateForge(dt) {
  if (S.forging && B.mode === 'anvil') {
    B.strikeT += dt; const ph = (B.strikeT % HAM.period) / HAM.period;
    const top = BLOOM_ANVIL.clone().add(V3(0, 0.07 * (1 - B.flat), 0));
    const toTop = top.clone().sub(HAM.grip).normalize(), axis = V3().crossVectors(toTop, V3(0, 1, 0)).normalize();
    let ang; // 0 = head on the bloom, positive = raised
    if (ph < 0.55) ang = lerp(0.25, 1.9, easeIO(ph / 0.55)); else if (ph < 0.72) ang = lerp(1.9, 0, ((ph - 0.55) / 0.17) ** 2); else ang = lerp(0, 0.25, easeIO((ph - 0.72) / 0.28));
    const dir = toTop.clone().applyAxisAngle(axis, ang);
    hammer.quaternion.setFromUnitVectors(V3(0, 1, 0), dir);
    hammer.position.copy(HAM.grip).addScaledVector(dir, -0.0);
    const hit = ph >= 0.72 && ph < 0.8;
    if (hit && !B.struck) { B.struck = true; forgeBurst(top, 45); B.flat = Math.min(0.3, B.flat + 0.012); B.heat = Math.min(0.95, B.heat + 0.01); B.pulse = 1; }
    if (!hit) B.struck = false;
  } else {
    hammer.position.copy(HAMMER_REST.p); hammer.quaternion.copy(HAMMER_REST.q);
  }
  B.pulse = Math.max(0, (B.pulse || 0) - dt * 6);
  if (B.mode === 'anvil') { const f = B.flat, pu = B.pulse * 0.06; bloom.scale.set(1 + f * 0.6 + pu, 1 - f - pu, 1 + f * 0.6 + pu); bloom.position.y = BLOOM_ANVIL.y - 0.088 * (f + pu) * 0.7; }
}

/* ---- time of day ---- */
const TOD = {
  day: { top: '#4a7cc0', mid: '#91b6da', hor: '#dfe7e6', ground: '#3b342b', sunCol: '#fff0d8', sunI: 2.8, sunDir: [0.4, 0.78, 0.48], sunSize: 0.55, stars: 0, hemiSky: '#c3d6ee', hemiGround: '#5d4c3a', hemiI: 1.15, fog: '#b4c2c6', fogD: 0.0085, exposure: 0.92, fireMul: 0.6, smoke: '#8a837c', smokeA: 0.42, cap: 0.75, bloom: 0.5, fillCol: '#fff4e6', fillI: 0.25 },
  dusk: { top: '#16203d', mid: '#5b4565', hor: '#e3804a', ground: '#1d1814', sunCol: '#ffa066', sunI: 1.6, sunDir: [-0.62, 0.12, -0.78], sunSize: 1.0, stars: 0.2, hemiSky: '#8494c0', hemiGround: '#4a3828', hemiI: 1.05, fog: '#4d3f48', fogD: 0.012, exposure: 1.12, fireMul: 1.0, smoke: '#4a403b', smokeA: 0.45, cap: 0.36, bloom: 0.5, fillCol: '#a8b6e0', fillI: 0.6 },
  night: { top: '#03050b', mid: '#0a0f1e', hor: '#18203a', ground: '#08080a', sunCol: '#a9bcff', sunI: 0.35, sunDir: [0.35, 0.55, -0.6], sunSize: 0.3, stars: 1, hemiSky: '#3a4a78', hemiGround: '#1a1410', hemiI: 0.42, fog: '#0c0f18', fogD: 0.014, exposure: 1.2, fireMul: 1.15, smoke: '#2c2623', smokeA: 0.5, cap: 0.22, bloom: 0.6, fillCol: '#8496d0', fillI: 0.22 },
};
const followFill = makeFillFollower(fill, camera, controls, { dist: 10, lift: 6 });
const tod = createTOD(TOD, 'day', (d) => {
  applyOutdoor(d, { skyU, scene, hemi, sun, fill, renderer, bloomPass, SU, sunDist: 40 });
  smokeCol.copy(d.smoke); smokeAlpha = d.smokeA;
});
const todCur = tod.cur, setTOD = tod.set;
const viewOffset = createViewOffset(camera, ui.panel);

/* =====================================================================
   Sound: the bloomery's sources (the engine is in ../shared/audio.js)
   ===================================================================== */
const AUD = createAudio({ camera, sources: ({ ctx, world, work, now, set, ran, sat, filt, gain, place, hum, burst, tone, chance, crackle, chirp, blub }) => {
  /* ---- the bloomery's sources ---- */
  const F = { bag: [], prevStruck: false, cric: [], birdT: 2, owlT: 10, rt: 0 };
  const BIRDS = [V3(-14, 7, -18), V3(17, 8, -11), V3(-21, 6, 7), V3(9, 9, 21)];
  const CRICKETS = [[V3(-3.4, 0.05, 3.7), 4250], [V3(4.6, 0.05, -2.9), 4600], [V3(-5.8, 0.1, -4.3), 3950], [V3(3.2, 0.05, 4.4), 4400]];
  function build() {
    const amb = gain(1); amb.connect(world);
    F.wind = hum('brown', 'lowpass', 380, 0.5, amb);
    F.leaves = hum('pink', 'bandpass', 3200, 0.6, amb);
    // the fire at the furnace mouth, and the jet of air at the tuyère
    F.fire = place(MOUTH, 1.6);
    F.rumble = hum('brown', 'lowpass', 220, 0.7, F.fire);
    F.roar = hum('pink', 'bandpass', 700, 0.6, F.fire);
    const tuy = place(TIP_W, 1.2);
    F.jet = hum('white', 'bandpass', 1500, 0.8, tuy);
    // the two skin bags: a breath out through the nozzle, a softer one in through the slit
    [bagA, bagB].forEach((b) => {
      const at = place(V3(b.group.position.x + 0.25, b.group.position.y + 0.08, b.group.position.z), 1);
      F.bag.push({ b, at, out: hum('pink', 'bandpass', 520, 0.9, at), inh: hum('white', 'bandpass', 2300, 0.7, at), k: b.k, gap: b.gap });
    });
    F.roast = place(HEARTH_P.clone().add(V3(0, 0.25, 0)), 1.2);
    F.roastRoar = hum('pink', 'bandpass', 600, 0.6, F.roast);
    F.slag = place(slagLight.position, 1.2);
    F.sizzle = hum('white', 'highpass', 3600, 0.7, F.slag);
    F.anvil = place(V3(ANVIL.x, ANVIL.top + 0.1, ANVIL.z), 1.4);
    F.bloom = place(BLOOM_ANVIL, 1);
    F.hiss = hum('white', 'highpass', 5000, 0.7, F.bloom);
    F.birds = BIRDS.map((p) => place(p, 6, world));
    F.owl = place(V3(-24, 11, -15), 9, world);
    F.cric = CRICKETS.map(([p, f]) => ({ at: place(p, 1.5, world), f, next: 0, per: ran(0.55, 0.85) }));
  }
  // a hammer on the hot bloom: a dull blow, a ring from the anvil stone, a spray of sparks
  function strike(heat) {
    const d = F.anvil, t = now(), ring = 1 - 0.55 * heat;
    tone(d, { t, f0: 150, f1: 62, dur: 0.1, g: 0.9, atk: 0.001 });
    burst(d, { t, dur: 0.03, type: 'lowpass', f: 2400, q: 0.5, g: 1.2, atk: 0.0005 });
    [[640, 0.3], [1510, 0.2], [2740, 0.12], [3960, 0.07]].forEach(([f, a]) => tone(d, { t, f0: f * ran(0.98, 1.02), dur: 0.05 + 0.16 * ring, g: a * ring * 0.6, atk: 0.001 }));
    for (let i = 0; i < 9; i++) burst(d, { t: t + ran(0.01, 0.3), dur: 0.004, type: 'highpass', f: 5200, g: ran(0.04, 0.16), atk: 0.0005 });
  }
  function bird(dest) {
    let t = now() + 0.02;
    const kind = Math.random(), base = ran(2400, 4200), n = 3 + Math.floor(Math.random() * 6);
    for (let i = 0; i < n; i++) {
      if (kind < 0.45) { tone(dest, { t, f0: base * ran(0.9, 1.15), f1: base * ran(0.7, 1.3), dur: ran(0.06, 0.14), g: 0.12, atk: 0.01 }); t += ran(0.1, 0.22); }
      else if (kind < 0.8) { tone(dest, { t, f0: base * 1.3, f1: base * 0.8, dur: 0.035, g: 0.1, atk: 0.004 }); t += 0.055; }
      else { tone(dest, { t, f0: base * 0.6, f1: base * 0.95, dur: 0.18, g: 0.11, atk: 0.02 }); t += 0.32; }
    }
  }
  function owl(dest) {
    const t = now() + 0.02;
    [[0, 0.32], [0.55, 0.13], [0.75, 0.45]].forEach(([dt0, d]) => tone(dest, { t: t + dt0, f0: 385, f1: 350, dur: d, g: 0.2, atk: 0.06 }));
  }
  function frame(dt, rdt) {
    F.rt += rdt; const rt = F.rt;
    // time of day from the sun: birds by day, crickets and an owl by night
    const sun = todCur.sunI, day = sat((sun - 0.35) / 2.45), night = sat((2.2 - sun) / 1.85);
    const gust = 0.5 + 0.5 * Math.sin(rt * 0.21) * Math.sin(rt * 0.077 + 1.3);
    set(F.wind.g, 0.11 + 0.16 * gust, 0.4); set(F.wind.f, 260 + 300 * gust, 0.4);
    set(F.leaves.g, (0.006 + 0.03 * gust * gust) * (0.4 + 0.6 * day), 0.4);

    const fire = S.fire, bl = S.blastS;
    set(F.rumble.g, fire * (0.35 + 0.45 * bl)); set(F.roar.g, fire * (0.06 + 0.16 * bl)); set(F.roar.f, 480 + 620 * bl);
    set(F.jet.g, fire * bl * 0.05);
    if (dt > 0 && chance(fire * (6 + 14 * bl), dt)) crackle(F.fire, 0.55);
    // the roasting hearth burns on, smaller
    set(F.roastRoar.g, 0.05 + 0.02 * Math.sin(rt * 1.7));
    if (dt > 0 && chance(5, dt)) crackle(F.roast, 0.4);

    F.bag.forEach((s) => {
      const b = s.b, dk = dt > 0 ? (b.k - s.k) / dt : 0;
      set(s.out.g, Math.pow(b.blast, 1.4) * 0.34, 0.03); set(s.out.f, 380 + 300 * b.blast, 0.03);
      set(s.inh.g, sat(dk * 0.9) * 0.05 * b.act, 0.04);
      if (dt > 0 && s.gap > 0.05 && b.gap <= 0.05) { tone(s.at, { f0: 105, f1: 70, dur: 0.05, g: 0.35, atk: 0.002 }); burst(s.at, { dur: 0.03, type: 'lowpass', f: 650, g: 0.3 }); }  // the slit closes
      if (dt > 0 && s.gap <= 0.03 && b.gap > 0.03) burst(s.at, { dur: 0.025, type: 'bandpass', f: 900, q: 2, g: 0.12 });   // and opens
      s.k = b.k; s.gap = b.gap;
    });

    // slag running from the tap arch: a hiss, and bubbles
    set(F.sizzle.g, S.flowHeat * 0.1 * (0.8 + 0.2 * Math.sin(rt * 9)), 0.1);
    if (dt > 0 && chance(5 * S.flowHeat, dt)) blub(F.slag, 0.22);
    if (dt > 0 && chance(14 * S.flowHeat, dt)) crackle(F.slag, 0.3);

    // the bloom: a faint hiss while it is out of the fire, the hammer when it lands
    set(F.hiss.g, B.mode === 'inside' ? 0 : B.heat * 0.035, 0.2);
    if (B.struck && !F.prevStruck) strike(B.heat);
    F.prevStruck = B.struck;

    if (day > 0.05) { F.birdT -= rdt; if (F.birdT < 0) { bird(F.birds[Math.floor(Math.random() * F.birds.length)]); F.birdT = ran(0.8, 4) / (0.3 + day); } }
    if (night > 0.6) { F.owlT -= rdt; if (F.owlT < 0) { owl(F.owl); F.owlT = ran(14, 30); } }
    const ct = now();
    F.cric.forEach((c) => {
      if (c.next < ct) c.next = ct + ran(0, 0.4);
      if (night < 0.03) return;
      while (c.next < ct + 0.15) { chirp(c.at, c.next, c.f, 0.05 * night, 3 + (Math.random() < 0.3)); c.next += c.per * ran(0.95, 1.05); }
    });
  }
  return { build, frame };
} });
window.bloomery = { AUD, camera, controls, goStage, setTOD, setCut, setPause, S, B, scene, renderer };

/* =====================================================================
   Main loop
   ===================================================================== */
ui.start();
startLoop({ stage, cutaway, S, flights, viewOffset, tod, followFill, labels, audio: AUD, mark: 'bloomery', update: (dt, rdt, simT, cz) => {
  // fire and blast
  S.fire += (S.fireT - S.fire) * Math.min(1, rdt * 0.8);
  bagA.update(simT, dt, S.bellows); bagB.update(simT, dt, S.bellows);
  const blast = Math.max(bagA.blast, bagB.blast);
  S.blastS += (blast - S.blastS) * Math.min(1, rdt * 6);
  SU.uFire.value = S.fire; SU.uBlast.value = S.blastS;
  const fl = 0.86 + 0.14 * n2(simT * 7, 1.3) + 0.06 * n2(simT * 23, 4.1);
  mouthU.uPower.value = S.fire * (0.5 + 0.5 * S.blastS) * (0.92 + 0.12 * fl);
  mouthU.uBright.value = 1.05 * (0.75 + 0.25 * todCur.fireMul) * (1 - 0.75 * S.cut);
  fireLight.intensity = 11 * todCur.fireMul * S.fire * fl * (0.8 + 0.35 * S.blastS);
  fireLight.position.y = FY + 1.75 + 0.25 * S.fire;
  hearthLight.intensity = 1.8 * todCur.fireMul * (0.8 + 0.25 * n2(simT * 5, 9.7));
  hearthU.uPower.value = 0.5 + 0.12 * n2(simT * 2, 3.3);
  raceway.material.color.setRGB(1.5, 0.66, 0.2).multiplyScalar(S.fire * (0.5 + 0.6 * S.blastS));
  tipLight.position.copy(TIP_W).add(V3(-0.1, 0.05, 0.2)); tipLight.intensity = sstep(0.5, 1, S.cut) * S.fire * (0.6 + 0.8 * S.blastS) * 0.06;

  // slag tapping
  if (S.tapping) { S.front = Math.min(1, S.front + dt / 3.2); S.flowHeat = Math.min(1, S.flowHeat + dt * 1.5); S.pool = Math.min(1, S.pool + dt / 9); }
  else { S.flowHeat = Math.max(0, S.flowHeat - dt / 7); if (S.flowHeat < 0.02) { S.front = 0; S.pool = Math.max(0, S.pool - dt); } }
  FLOWU.uFront.value = S.front; FLOWU.uFlowHeat.value = S.flowHeat; POOLU.uPool.value = S.pool * sstep(0.85, 1, S.front);
  pour.visible = S.tapping && S.front > 0.01;
  slagLight.intensity = 2.4 * S.flowHeat + 0.45 * ARCHU.uArch.value;
  tapGlowMat.color.setRGB(3, 0.9, 0.15).multiplyScalar(0.35 + 0.65 * Math.max(S.flowHeat, S.fire * 0.5));

  updateBloom(dt); updateForge(dt);
  forgeLight.position.copy(bloom.parent === scene ? bloom.position : BLOOM_W).add(V3(0, 0.32, 0.05));
  forgeLight.intensity = bloom.parent === scene ? 1.3 * B.heat : 0;

  updateInterior(simT);
  updateEffects(dt, S.fire, S.blastS, S.cut);
  for (const m of fireSheets) m.rotation.y = Math.atan2(camera.position.x - m.position.x, camera.position.z - m.position.z) + m.userData.yaw;
} });
