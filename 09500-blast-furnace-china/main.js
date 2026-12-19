/* =====================================================================
   Chinese blast furnace (Han dynasty, modelled on Guxingzhen Furnace No. 1).
   The page-specific scene, content and sound; the shared machinery
   (renderer, cross-section, labels, UI, time of day, camera, audio engine,
   loop) lives in ../shared/.
   ===================================================================== */
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { $, setLoad, makeRandom, mulberry32, clamp, lerp, degToRad, radToDeg, sstep, V3, C, TAU, easeIO, reduceMotion, f4, piecewise, glslPW, heatRampJS } from '../shared/core.js';
import { GLSL_COMMON } from '../shared/glsl.js';
import { createStage } from '../shared/stage.js';
import { createCutaway } from '../shared/cutaway.js';
import { tileFbm, canvasTex, putField, wrapDraw, polyline, makeClayDetail, makeGroundDetail, makePuffTex, makeLeatherTex, woodTex, makeWickerTex, makeRoofTileTex } from '../shared/textures.js';
import { createSky, createDaylight, makeFillFollower, SKY_GLSL } from '../shared/sky.js';
import { createLabels } from '../shared/labels.js';
import { mountChrome, createStoryUI } from '../shared/ui.js';
import { createTOD, applyOutdoor } from '../shared/tod.js';
import { createFlights, createViewOffset } from '../shared/camera.js';
import { createAudio } from '../shared/audio.js';
import { startLoop } from '../shared/loop.js';

mountChrome({
  tod: ['day', 'dusk', 'night'],
  cutInfo: `<p>Slices the furnace and its platform open to the plane of the rear tuy&egrave;res, so you can see the column of ore and charcoal sinking through the shaft, the zones where the ore is reduced and the iron melts, and the hearth where liquid iron and slag collect.</p>`,
  navLabel: 'Steps of the process',
});
setLoad('Building the ironworks…');

/* =====================================================================
   Helpers
   ===================================================================== */
const { rand, rr, simplex, n2, n3, fbm2, fbm3 } = makeRandom(2026);

/* =====================================================================
   The furnace in numbers
   ---------------------------------------------------------------------
   Modelled on Furnace No. 1 at Guxingzhen (Western Han, near Zhengzhou):
   an elliptical shaft with a hearth about 4 m by 2.7 m, perhaps 6 m tall.
   Furnace-local coordinates: y = 0 is the hearth floor, the long axis of
   the ellipse runs along z (tap hole at +z, charging ramp at -z) and the
   tuyeres pierce the two long sides at +x and -x.
   ===================================================================== */
const FY = 0.5;                 // the hearth floor stands on a raised clay platform
const CUT_Z = -0.75;            // the cutaway slices through the rear pair of tuyeres
const PROF = {                  // [half-width along x, half-length along z, height]
  inner: [[0, 0, -0.08], [0.78, 1.16, -0.07], [1.17, 1.74, -0.03], [1.28, 1.9, 0.12], [1.32, 1.96, 0.5], [1.35, 2.0, 0.95], [1.46, 2.13, 1.4], [1.55, 2.22, 1.9], [1.53, 2.19, 2.5], [1.43, 2.04, 3.3], [1.28, 1.83, 4.1], [1.12, 1.6, 4.9], [0.99, 1.41, 5.55], [0.96, 1.37, 5.85]],
  rim: [[0.96, 1.37, 5.85], [1.03, 1.45, 5.93], [1.25, 1.72, 5.98], [1.55, 2.05, 5.98], [1.78, 2.3, 5.95], [1.86, 2.39, 5.88]],
  outer: [[1.86, 2.39, 5.88], [1.95, 2.49, 5.2], [2.08, 2.63, 4.3], [2.25, 2.8, 3.4], [2.42, 2.97, 2.5], [2.56, 3.12, 1.6], [2.68, 3.24, 0.8], [2.76, 3.32, 0.2], [2.8, 3.36, 0.0]],
  base: [[2.8, 3.36, 0.0], [2.8, 3.36, -0.5], [1.4, 1.68, -0.5], [0, 0, -0.5]],
};
const tab = (pts, k) => pts.map((p) => [p[2], p[k]]);
const INNER_T = PROF.inner.slice(1), OUTER_T = [...PROF.outer].reverse();
const inRx = (y) => piecewise(tab(INNER_T, 0), y), inRz = (y) => piecewise(tab(INNER_T, 1), y);
const outRx = (y) => piecewise(tab(OUTER_T, 0), y), outRz = (y) => piecewise(tab(OUTER_T, 1), y);
const STOCK = 5.3;              // top of the charge, just below the throat
const IRON_TOP = 0.26, SLAG_TOP = 0.47;

// temperature profile (height above the hearth floor -> °C)
const T_TABLE = [[-0.1, 1280], [0.45, 1320], [0.8, 1420], [1.0, 1460], [1.3, 1360], [1.9, 1200], [2.6, 1040], [3.4, 880], [4.2, 700], [4.9, 480], [5.4, 330], [6.0, 260]];
const tempAt = (y) => piecewise(T_TABLE, y);
const heatAt = (y) => clamp((tempAt(y) - 450) / 1000, 0, 1);

// tuyeres: two on each long side; a = outer end, b = tip inside the furnace (furnace-local)
const TUYS = [];
for (const s of [1, -1]) for (const zz of [0.75, -0.75]) TUYS.push({ s, zz, a: V3(s * 3.0, 1.22, zz), b: V3(s * 1.25, 0.95, zz), rOut: 0.1, rIn: 0.045 });
const TAP = { a: V3(0, 0.08, 1.7), b: V3(0, 0.08, 3.5), r: 0.1 };
const SLAGH = { a: V3(-0.75, 0.45, 1.4), b: V3(-0.75, 0.45, 3.35), r: 0.075 };

const segGLSL = (p, a, b, r) => `segD(${p}, vec3(${f4(a.x)}, ${f4(a.y)}, ${f4(a.z)}), vec3(${f4(b.x)}, ${f4(b.y)}, ${f4(b.z)})) < ${f4(r)}`;
const extend = (a, b, ea, eb) => { const d = b.clone().sub(a).normalize(); return [a.clone().addScaledVector(d, -ea), b.clone().addScaledVector(d, eb)]; };
const GLSL_FURN = glslPW('inRxG', tab(INNER_T, 0)) + glslPW('inRzG', tab(INNER_T, 1)) + glslPW('tempAtG', T_TABLE) + /* glsl */`
float heatAtG(float y){ return clamp((tempAtG(y) - 450.0) / 1000.0, 0.0, 1.0); }
float ellR(vec2 d, float a, float b){ float l = length(d); if (l < 1e-4) return a; vec2 n = d / l; return inversesqrt(n.x * n.x / (a * a) + n.y * n.y / (b * b)); }
float dInner(vec3 lp){
  float d = length(lp.xz) - ellR(lp.xz, inRxG(lp.y), inRzG(lp.y));
  return lp.y < -0.08 ? max(-0.08 - lp.y, d) : d;
}
float segD(vec3 p, vec3 a, vec3 b){ vec3 ab = b - a; float t = clamp(dot(p - a, ab) / dot(ab, ab), 0.0, 1.0); return length(p - (a + ab * t)); }
bool inTuy(vec3 p){
  if (abs(p.y - 1.08) > 0.45) return false;
  ${TUYS.map((t) => { const [a, b] = extend(t.a, t.b, 0.3, 0.05); return `if (${segGLSL('p', a, b, t.rOut + 0.004)}) return true;`; }).join('\n  ')}
  return false;
}
bool inTap(vec3 p){
  ${(() => { const [a, b] = extend(TAP.a, TAP.b, 0, 0.3); return `if (${segGLSL('p', a, b, TAP.r)}) return true;`; })()}
  ${(() => { const [a, b] = extend(SLAGH.a, SLAGH.b, 0, 0.3); return `if (${segGLSL('p', a, b, SLAGH.r)}) return true;`; })()}
  return false;
}
`;

/* =====================================================================
   Renderer, scene, camera, cross-section
   ===================================================================== */
const stage = createStage({
  ariaLabel: '3D view of a Han dynasty blast furnace and ironworks. Drag to orbit, scroll to zoom.',
  near: 0.1, far: 1600, camPos: [20, 11, 24], target: [0, 3, -1], minDistance: 1.5, maxDistance: 85,
});
const { renderer, scene, camera, controls, labelRenderer, composer, bloomPass } = stage;
const flights = createFlights(camera, controls);
const { flyTo } = flights;

// the cut sweeps in from in front of the platform back to the plane of the rear tuyeres
const cutaway = createCutaway({ FY, glsl: GLSL_FURN, noCut: 50, from: 4.9, to: CUT_Z, dur: 1.4 });
const { SU, cutPlane, patchMat } = cutaway;
// blast pipes are only cut where they cross the platform, so they end cleanly at its edge
const PIPE_PLANES = [cutPlane, new THREE.Plane(V3(1, 0, 0), -4.1), new THREE.Plane(V3(-1, 0, 0), -4.1)];

/* =====================================================================
   Procedural textures
   ===================================================================== */
const clayDetail = makeClayDetail({ temper: 140, temperLen: [4, 12], temperAlpha: [0.14, 0.24], temperW: [0.7, 0.8], cracks: 30, crackAlpha: [0.3, 0.45], crackW: [0.7, 1.5] });
const groundDetail = makeGroundDetail({ pebbles: 900, pebbleR: 3.0, pebbleAlpha: [0.18, 0.35], streaks: 60, streakAlpha: 0.3 });
const puffTex = makePuffTex();
const leatherTex = makeLeatherTex('#6e4a30', '#3f281a', '#8c6646');
const woodT = woodTex(51, '#6b4a30', '#3a2414', '#8f6a46');
const barkT = woodTex(52, '#3e3024', '#1c140e', '#5a4836', 220);
const wickerTex = makeWickerTex('#4a3a22', ['#6e5a34', '#b39a62', '#5e4a2b']);
const tileTex = makeRoofTileTex();

// rusty cast-iron plate stamped 河一, "Henan [Iron Office] No. 1"
const stampTex = canvasTex(256, (g, S) => {
  const f = tileFbm(S, 8, 4, 81);
  putField(g, S, (x, y, i) => { const v = f[i]; return [58 + v * 60, 44 + v * 36, 36 + v * 22]; });
  g.font = `bold ${S * 0.36}px "Noto Serif SC","SimSun","Songti SC",serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = 'rgba(20,14,10,.7)'; g.fillText('河一', S / 2 + 3, S / 2 + 3);
  g.fillStyle = 'rgba(150,110,80,.55)'; g.fillText('河一', S / 2, S / 2);
}, { repeat: false });

/* =====================================================================
   Sky, fog and lights
   ===================================================================== */
const { skyU } = createSky(scene, SU, { radius: 1200 });
scene.fog = new THREE.FogExp2(C('#4d3f48'), 0.006);
const { hemi, fill, sun } = createDaylight(scene, { shadowMap: 4096, extent: 26, near: 1, far: 180, normalBias: 0.05 });

const fireLight = new THREE.PointLight(0xff7a2e, 120, 0, 2);
fireLight.position.set(0, FY + 7.6, 0);
fireLight.castShadow = true;
fireLight.shadow.mapSize.set(1024, 1024);
fireLight.shadow.bias = -0.002; fireLight.shadow.normalBias = 0.04;
fireLight.shadow.camera.near = 0.3; fireLight.shadow.camera.far = 60;
scene.add(fireLight);
const tapLight = new THREE.PointLight(0xffa04a, 0, 9, 2); tapLight.position.set(0, 1.0, 4.6); scene.add(tapLight);
const moldLight = new THREE.PointLight(0xff9a40, 0, 9, 2); moldLight.position.set(0, 1.1, 7.6); scene.add(moldLight);
const slagLight = new THREE.PointLight(0xff5a1a, 0, 6, 2); slagLight.position.set(-3.2, 0.9, 5.0); scene.add(slagLight);
const cupolaLight = new THREE.PointLight(0xff8a3a, 0, 10, 2); scene.add(cupolaLight);

/* =====================================================================
   Terrain: a loess plain beside a stream
   ===================================================================== */
const STREAM = { w: 1.7, d: 1.1, y: -0.45 };
const streamX = (z) => 11.6 + 0.9 * Math.sin(z * 0.045 + 0.6) + 0.35 * Math.sin(z * 0.13);
const SITES = {
  ore: { x: 7.4, z: -7.4 }, lime: { x: 4.4, z: -11.4 }, shed: { x: -7.9, z: -7.6 }, slag: { x: -6.6, z: 8.2 },
  slagPit: { x: -4.4, z: 5.8 }, foundry: { x: -10.6, z: 2.6 }, acc: { x: 8.6, z: 6.8 },
};
function segDist(px, pz, ax, az, bx, bz) {
  const vx = bx - ax, vz = bz - az; const t = clamp(((px - ax) * vx + (pz - az) * vz) / (vx * vx + vz * vz), 0, 1);
  return Math.hypot(px - ax - vx * t, pz - az - vz * t);
}
function groundH(x, z) {
  const r = Math.hypot(x, z), ds = Math.abs(x - streamX(z));
  const bed = sstep(0.6, -0.4, Math.max(Math.abs(x) - 2.8, Math.abs(z - 7.9) - 3.3));   // the casting bed is levelled
  let h = 0.06 * fbm2(x * 0.25 + 11, z * 0.25 - 4, 3) * sstep(7, 14, r) * (1 - bed);
  h += sstep(30, 100, r) * (3.5 + 5 * fbm2(x * 0.018 + 3, z * 0.018 - 7, 3)) * sstep(4, 18, ds) + sstep(110, 260, r) * 16;
  h -= STREAM.d * sstep(STREAM.w + 1.3, STREAM.w - 0.2, ds);
  const da = Math.hypot(x - SITES.acc.x, (z - SITES.acc.z) * 1.25);
  if (da < 2.7) h -= 0.42 * sstep(2.7, 1.7, da);
  const dp = Math.hypot(x - SITES.slagPit.x, z - SITES.slagPit.z);
  if (dp < 0.95) h -= 0.2 * (0.5 + 0.5 * Math.cos(Math.PI * dp / 0.95));
  // a casting pit in front of the cupola, where stacks of molds stand below its spout
  const dk = Math.hypot((x - SITES.foundry.x - 0.15) / 1.3, (z - SITES.foundry.z - 2.15) / 0.95);
  if (dk < 1.25) h -= 0.55 * sstep(1.25, 0.85, dk);
  return h;
}
const GC = {
  soil: C('#8a7151'), soil2: C('#9d8665'), dark: C('#3a3128'), grass: C('#52622d'), grass2: C('#73803e'), dry: C('#a3985f'),
  char: C('#1b1917'), ore: C('#6a2e1c'), lime: C('#b7b1a5'), sand: C('#ae9873'), slag: C('#2b2e2c'), path: C('#a38c69'), mud: C('#4a4232'),
};
const _gc = new THREE.Color();
function pathDist(x, z) { return Math.min(segDist(x, z, -2.5, -17, -20, -70), segDist(x, z, 3.5, 11, 20, 46)) + fbm2(x * 0.3, z * 0.3, 2) * 0.6; }
function worksDist(x, z) { return (Math.hypot(x / 14.5, (z + 2.5) / 15.5) - 1) * 14; }
function grassAmount(x, z) {
  const ds = Math.abs(x - streamX(z));
  return sstep(-1, 5, worksDist(x, z) + fbm2(x * 0.15, z * 0.15, 3) * 4) * (1 - sstep(1.4, 0.5, pathDist(x, z)) * 0.85) * sstep(1.7, 3.4, ds);
}
function groundColor(x, z, out) {
  const nA = fbm2(x * 0.15, z * 0.15, 3), nB = fbm2(x * 0.8 + 5, z * 0.8 - 2, 2);
  out.copy(GC.soil).lerp(GC.soil2, clamp(0.5 + nB, 0, 1));
  _gc.copy(GC.grass).lerp(GC.grass2, clamp(0.5 + nA * 1.3, 0, 1)).lerp(GC.dry, clamp(nB * 1.6, 0, 0.45));
  out.lerp(_gc, grassAmount(x, z));
  out.lerp(GC.path, sstep(1.2, 0.4, pathDist(x, z)) * 0.5);
  out.lerp(GC.dark, sstep(9.5, 4.2, Math.hypot(x, z * 0.85) + nB * 1.4) * 0.72);
  const near = (s, rad, nn = 0.6) => sstep(rad, rad * 0.3, Math.hypot(x - s.x, z - s.z) + nB * nn);
  out.lerp(GC.char, near(SITES.shed, 4.4) * 0.85);
  out.lerp(GC.ore, near(SITES.ore, 3.4) * 0.65);
  out.lerp(GC.lime, near(SITES.lime, 2.0) * 0.5);
  out.lerp(GC.sand, sstep(0.7, -0.3, Math.max(Math.abs(x) - 2.6, Math.abs(z - 7.9) - 3.1) + nB * 0.3) * 0.9);
  out.lerp(GC.slag, near(SITES.slag, 3.4) * 0.8);
  out.lerp(GC.slag, near(SITES.slagPit, 1.7) * 0.6);
  out.lerp(GC.dark, near(SITES.foundry, 3.6) * 0.6);
  out.lerp(GC.ore, near(SITES.acc, 2.9) * 0.4);
  out.lerp(GC.mud, sstep(3.3, 1.7, Math.abs(x - streamX(z))) * 0.8);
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
(() => {
  const g = polarGrid(320, 380, 360, 2.2);
  const p = g.attributes.position, n = p.count; const cols = new Float32Array(n * 3), uvs = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const x = p.getX(i), z = p.getZ(i); p.setY(i, groundH(x, z));
    groundColor(x, z, _gc); cols[i * 3] = _gc.r; cols[i * 3 + 1] = _gc.g; cols[i * 3 + 2] = _gc.b;
    uvs[i * 2] = x / 2.2; uvs[i * 2 + 1] = z / 2.2;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, map: groundDetail, bumpMap: groundDetail, bumpScale: 1.5, roughness: 0.96 }));
  m.receiveShadow = true; scene.add(m);
})();

/* grass tufts that sway in the wind */
(() => {
  const pos = [], col = [], idx = []; let v = 0; const r = mulberry32(5);
  for (let b = 0; b < 7; b++) {
    const a = r() * TAU, lean = 0.15 + r() * 0.4, h = 0.16 + r() * 0.28, w = 0.014 + r() * 0.012;
    const ox = Math.cos(a) * 0.04 * r(), oz = Math.sin(a) * 0.04 * r(), dx = Math.cos(a), dz = Math.sin(a), px = -dz, pz = dx;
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
  float wy = position.y * position.y * 5.0;
  transformed.x += (sin(uTime * 1.6 + ip.x * 0.7 + ip.z * 0.4) * 0.035 + sin(uTime * 3.9 + ip.z * 2.0) * 0.01) * wy;
  transformed.z += cos(uTime * 1.3 + ip.z * 0.6 + ip.x * 0.2) * 0.025 * wy;`,
  });
  const N = 12000, mesh = new THREE.InstancedMesh(g, mat, N); const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = V3(), c = new THREE.Color();
  let k = 0;
  for (let tries = 0; tries < 90000 && k < N; tries++) {
    const a = rand() * TAU, rad = 8 + Math.pow(rand(), 1.5) * 48, x = Math.cos(a) * rad, z = Math.sin(a) * rad;
    const ga = grassAmount(x, z); if (rand() > ga * 1.15) continue;
    q.setFromAxisAngle(V3(0, 1, 0), rand() * TAU); const sc = (0.7 + rand() * 1.0) * (0.6 + ga * 0.6); s.set(sc, sc * (0.8 + rand() * 0.6), sc);
    m4.compose(V3(x, groundH(x, z) - 0.01, z), q, s); mesh.setMatrixAt(k, m4);
    groundColor(x, z, c); c.multiplyScalar(1.3 + rand() * 0.4); mesh.setColorAt(k, c); k++;
  }
  mesh.count = k; mesh.receiveShadow = true; scene.add(mesh);
})();

/* =====================================================================
   Trees, hills, a city wall on the skyline
   ===================================================================== */
function paint(geo, colA, colB, k = 0.6) {
  const p = geo.attributes.position, cols = new Float32Array(p.count * 3), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) { const t = clamp(0.5 + n3(p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k), 0, 1); c.copy(colA).lerp(colB, t); cols.set([c.r, c.g, c.b], i * 3); }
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
const prep = (g) => { if (g.attributes.uv) g.deleteAttribute('uv'); return g.index ? g.toNonIndexed() : g; };
function poplarGeo(seed) {
  const parts = [], r = mulberry32(seed);
  const trunk = new THREE.CylinderGeometry(0.1, 0.2, 4, 7); trunk.translate(0, 2, 0); paint(trunk, C('#5b5249'), C('#3a332c')); parts.push(trunk);
  for (let k = 0; k < 7; k++) {
    const rad = (0.95 - Math.abs(k - 2.5) * 0.14) * (0.85 + r() * 0.3), blob = new THREE.IcosahedronGeometry(rad, 1);
    blob.scale(1, 1.9, 1); blob.translate((r() - 0.5) * 0.3, 2.4 + k * 1.05, (r() - 0.5) * 0.3);
    jitter(blob, 0.16, 1.6 + seed); paint(blob, C('#2c3d1f'), C('#5a6a2e'), 1.0); parts.push(blob);
  }
  return mergeGeometries(parts.map(prep));
}
function elmGeo(seed) {
  const parts = [], r = mulberry32(seed);
  const trunk = new THREE.CylinderGeometry(0.12, 0.24, 3.0, 7); trunk.translate(0, 1.5, 0); paint(trunk, C('#4a3b2c'), C('#2e241b')); parts.push(trunk);
  for (let k = 0; k < 7; k++) {
    const rad = 1.0 + r() * 0.7, a = r() * TAU, d = k === 0 ? 0 : 0.7 + r() * 0.6;
    const blob = new THREE.IcosahedronGeometry(rad, 1); blob.translate(Math.cos(a) * d, 3.4 + r() * 1.1 + (k === 0 ? 0.5 : 0), Math.sin(a) * d);
    jitter(blob, 0.28, 1.2 + seed); paint(blob, C('#2b3a1d'), C('#5e652d'), 0.8); parts.push(blob);
  }
  return mergeGeometries(parts.map(prep));
}
function willowGeo(seed) {
  const parts = [], r = mulberry32(seed);
  const trunk = new THREE.CylinderGeometry(0.16, 0.3, 2.4, 7); trunk.translate(0, 1.2, 0); trunk.rotateZ(0.12); paint(trunk, C('#4b4236'), C('#2f2920')); parts.push(trunk);
  const dome = new THREE.IcosahedronGeometry(1.6, 1); dome.scale(1.15, 0.7, 1.15); dome.translate(0.25, 3.1, 0); jitter(dome, 0.25, 1.4 + seed); paint(dome, C('#475a26'), C('#7d8a3c'), 0.9); parts.push(dome);
  for (let k = 0; k < 14; k++) {
    const a = k / 14 * TAU + r() * 0.3, d = 1.2 + r() * 0.5, h = 1.6 + r() * 1.0;
    const cone = new THREE.ConeGeometry(0.35 + r() * 0.2, h, 6, 2); cone.rotateX(Math.PI); cone.translate(0.25 + Math.cos(a) * d, 3.0 - h / 2 + 0.2, Math.sin(a) * d);
    jitter(cone, 0.08, 2.2); paint(cone, C('#56682b'), C('#8a9642'), 1.2); parts.push(cone);
  }
  return mergeGeometries(parts.map(prep));
}
(() => {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, flatShading: true });
  const place = (geo, n, pick) => {
    const mesh = new THREE.InstancedMesh(geo, mat, n); const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(); let k = 0;
    for (let tries = 0; tries < 6000 && k < n; tries++) {
      const p = pick(); if (!p) continue;
      const [x, z] = p, sc = 0.8 + rand() * 0.6; q.setFromAxisAngle(V3(0, 1, 0), rand() * TAU);
      m4.compose(V3(x, groundH(x, z) - 0.1, z), q, V3(sc * (0.9 + rand() * 0.2), sc, sc * (0.9 + rand() * 0.2))); mesh.setMatrixAt(k++, m4);
    }
    mesh.count = k; mesh.receiveShadow = true; scene.add(mesh);
  };
  const open = (x, z) => worksDist(x, z) > 4 && pathDist(x, z) > 2.2 && Math.abs(x - streamX(z)) > 4;
  const camA = Math.atan2(24, 20);
  const field = (rMin, rMax) => () => {
    const a = rand() * TAU, rad = rMin + Math.pow(rand(), 0.9) * (rMax - rMin), x = Math.cos(a) * rad, z = Math.sin(a) * rad;
    const dc = Math.abs(((a - camA + Math.PI) % TAU + TAU) % TAU - Math.PI); if (dc < 0.55 && rad < 34) return null;
    return open(x, z) ? [x, z] : null;
  };
  place(poplarGeo(1), 46, field(20, 75)); place(poplarGeo(2), 40, field(22, 80));
  place(elmGeo(3), 26, field(19, 70)); place(elmGeo(4), 22, field(24, 75));
  place(willowGeo(5), 26, () => {
    const z = rr(-60, 60); if (Math.abs(z + 1.6) < 9 || Math.abs(z) < 18 && rand() < 0.6) return null;
    const side = rand() < 0.5 ? -1 : 1, x = streamX(z) + side * rr(3.6, 5.5);
    return worksDist(x, z) > -3 || Math.abs(z) > 14 ? [x, z] : null;
  });
  // distant ridges
  const ridge = (R, h0, h1, seed, color) => {
    const segs = 360, pos = [], idx = [];
    for (let j = 0; j <= segs; j++) {
      const a = j / segs * TAU, cx = Math.cos(a), sz = Math.sin(a);
      const h = h0 + (h1 - h0) * clamp(0.5 + fbm2(cx * 2.2 + seed, sz * 2.2 - seed, 5) * 1.1, 0, 1);
      const rr2 = R * (1 + 0.05 * n2(cx * 3 + seed, sz * 3));
      pos.push(cx * rr2, -6, sz * rr2, cx * rr2, h, sz * rr2);
      if (j < segs) { const b = j * 2; idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    scene.add(new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide })));
  };
  ridge(300, 18, 40, 1.3, '#2a2c2a'); ridge(520, 35, 80, 7.1, '#30333a');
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
// field stones
(() => {
  const g = makeLumpGeo(2, 0.32, 9), mat = new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true });
  const N = 90, mesh = new THREE.InstancedMesh(g, mat, N), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color(); let k = 0;
  for (let tries = 0; tries < 3000 && k < N; tries++) {
    const a = rand() * TAU, rad = 10 + Math.pow(rand(), 1.4) * 30, x = Math.cos(a) * rad, z = Math.sin(a) * rad;
    if (worksDist(x, z) < 1 || pathDist(x, z) < 1.2 || Math.abs(x - streamX(z)) < 2.6) continue;
    const s = 0.08 + Math.pow(rand(), 3) * 0.6; q.random();
    m4.compose(V3(x, groundH(x, z) - s * 0.35, z), q, V3(s * (0.8 + rand() * 0.5), s * (0.5 + rand() * 0.4), s * (0.8 + rand() * 0.5))); mesh.setMatrixAt(k, m4);
    c.set('#7a7064').lerp(C('#4d443b'), rand()); mesh.setColorAt(k, c); k++;
  }
  mesh.count = k; mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh);
})();

/* ---- shared materials ---- */
const woodMat = new THREE.MeshStandardMaterial({ map: woodT, roughness: 0.8 });
const darkWoodMat = new THREE.MeshStandardMaterial({ map: woodT, color: C('#6a5a4a'), roughness: 0.85 });
const ironMat = new THREE.MeshStandardMaterial({ color: C('#2e2b29'), roughness: 0.55, metalness: 0.75 });
const TRIPLANAR_GLSL = /* glsl */`
uniform sampler2D uDetail; varying vec3 vWN;
float triD(vec3 p, vec3 n, float s){ vec3 w = pow(abs(n), vec3(4.0)); w /= dot(w, vec3(1.0)); return texture2D(uDetail, p.zy * s).r * w.x + texture2D(uDetail, p.xz * s).r * w.y + texture2D(uDetail, p.xy * s).r * w.z; }
vec3 perturbN(vec3 sp, vec3 sn, vec2 dHdxy, float fd){ vec3 sx = normalize(dFdx(sp)); vec3 sy = normalize(dFdy(sp)); vec3 R1 = cross(sy, sn); vec3 R2 = cross(sn, sx); float det = dot(sx, R1) * fd; vec3 grad = sign(det) * (dHdxy.x * R1 + dHdxy.y * R2); return normalize(abs(det) * sn - grad); }
`;
const WN_V = { vPars: 'varying vec3 vWN;', vMain: 'vWN = normalize(mat3(modelMatrix) * objectNormal);' };
// rammed earth: layers about 12 cm thick show on steep faces
const RAMMED_COLOR = (w, s = '1.2') => /* glsl */`
  float dtl = triD(vWPos, vWN, ${s}); diffuseColor.rgb *= mix(0.72, 1.18, dtl);
  if (gl_FrontFacing) {
    float ly = vWPos.y / 0.12 + 0.3 * bNoise(vec3(vWPos.xz * 1.3, 1.0)); float fl = fract(ly);
    float ww = (${w}) * smoothstep(0.85, 0.45, abs(vWN.y));
    diffuseColor.rgb *= mix(1.0, (1.0 - 0.26 * smoothstep(0.12, 0.0, fl) - 0.1 * smoothstep(0.86, 1.0, fl)) * (0.92 + 0.15 * bHash(vec3(floor(ly), 2.0, 5.0))), ww);
  }`;
const BUMP_N = (s = '1.2', k = '2.0') => `if (gl_FrontFacing) { float hh = triD(vWPos, vWN, ${s}); normal = perturbN(-vViewPosition, normal, vec2(dFdx(hh), dFdy(hh)) * ${k}, faceDirection); }`;

/* =====================================================================
   A city wall of rammed earth on the skyline
   ===================================================================== */
(() => {
  const line = [[-190, -112], [-110, -98], [-40, -104], [20, -112], [95, -100], [170, -118]];
  const curve = new THREE.CatmullRomCurve3(line.map(([x, z]) => V3(x, 0, z)));
  const N = 260, sec = [[-6.5, -3], [-6.5, 0], [-3.8, 10], [3.8, 10], [6.5, 0], [6.5, -3]];
  const pos = [], idx = [], P = V3(), T = V3();
  for (let i = 0; i <= N; i++) {
    curve.getPointAt(i / N, P); curve.getTangentAt(i / N, T); const sx = -T.z, sz = T.x;
    let base = Infinity; for (const o of [-6, 0, 6]) base = Math.min(base, groundH(P.x + sx * o, P.z + sz * o));
    sec.forEach(([o, y]) => pos.push(P.x + sx * o, base + y, P.z + sz * o));
    if (i < N) for (let j = 0; j < sec.length - 1; j++) { const a = i * sec.length + j, b = a + sec.length; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  const ng = g.toNonIndexed(); ng.computeVertexNormals();
  const mat = patchMat(new THREE.MeshStandardMaterial({ color: C('#8c7253'), roughness: 1, side: THREE.DoubleSide }), {
    clip: false, key: 'citywall', uniforms: { uDetail: { value: clayDetail } }, ...WN_V, fPars: TRIPLANAR_GLSL,
    color: RAMMED_COLOR('1.0', '0.3').replace('/ 0.12', '/ 0.45'),
  });
  const wall = new THREE.Mesh(ng, mat); wall.receiveShadow = true; scene.add(wall);
  // watchtowers with tiled roofs
  [0.36, 0.52, 0.71].forEach((t) => {
    curve.getPointAt(t, P); curve.getTangentAt(t, T);
    const base = groundH(P.x, P.z) + 10, ang = Math.atan2(T.x, T.z);
    const body = new THREE.Mesh(new THREE.BoxGeometry(7, 4.2, 7), new THREE.MeshStandardMaterial({ color: C('#6b5440'), roughness: 0.95 }));
    body.position.set(P.x, base + 2.1, P.z); body.rotation.y = ang; scene.add(body);
    const roof = hipRoof(9.4, 9.4, 3.2, 0.9); roof.position.set(P.x, base + 4.2, P.z); roof.rotation.y = ang; scene.add(roof);
  });
})();

/* a hipped roof of grey tiles, used on the sheds and towers (origin at the eaves) */
function hipRoof(W, D, H, rl = Math.max(0, W / 2 - D / 2)) {
  const hw = W / 2, hd = D / 2;
  const pts = { a: V3(-hw, 0, -hd), b: V3(hw, 0, -hd), c: V3(hw, 0, hd), d: V3(-hw, 0, hd), r1: V3(-rl, H, 0), r2: V3(rl, H, 0) };
  const pos = [], uv = [];
  const quad = (p0, p1, p2, p3, w) => {   // p0,p1 along the eaves; p2,p3 along the ridge
    const L = p0.distanceTo(p3);
    [[p0, 0, 0], [p1, w, 0], [p2, w, L], [p0, 0, 0], [p2, w, L], [p3, 0, L]].forEach(([p, u, v]) => { pos.push(p.x, p.y, p.z); uv.push(u / 1.6, v / 1.4); });
  };
  quad(pts.b, pts.a, pts.r1, pts.r2, W); quad(pts.d, pts.c, pts.r2, pts.r1, W);
  quad(pts.a, pts.d, pts.r1, pts.r1, D); quad(pts.c, pts.b, pts.r2, pts.r2, D);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals();
  const grp = new THREE.Group();
  const roof = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tileTex, roughness: 0.75, side: THREE.DoubleSide })); roof.castShadow = roof.receiveShadow = true; grp.add(roof);
  // ridge and hip rolls
  const rollMat = new THREE.MeshStandardMaterial({ color: C('#3a3c40'), roughness: 0.7 });
  const roll = (p, q2, r = 0.11) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, p.distanceTo(q2), 8), rollMat); m.position.copy(p).add(q2).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(V3(0, 1, 0), q2.clone().sub(p).normalize()); m.castShadow = true; grp.add(m); };
  if (rl > 0.01) roll(pts.r1, pts.r2, 0.14);
  roll(pts.a, pts.r1); roll(pts.d, pts.r1); roll(pts.b, pts.r2); roll(pts.c, pts.r2);
  return grp;
}

/* =====================================================================
   The stream (it turns the waterwheel)
   ===================================================================== */
const WHEEL = { z: -1.6, y: 1.05, R: 1.85, w: 0.78 }; WHEEL.x = streamX(WHEEL.z);
const waterU = { uTop: skyU.uTop, uMid: skyU.uMid, uHor: skyU.uHor, uGround: skyU.uGround, uSunDir: skyU.uSunDir, uSunCol: skyU.uSunCol, uSunSize: skyU.uSunSize };
(() => {
  const pos = [], uv = [], idx = [], NZ = 320, NX = 8, z0 = -78, z1 = 78, hw = STREAM.w + 0.8;
  for (let i = 0; i <= NZ; i++) {
    const z = z0 + (z1 - z0) * i / NZ, cx = streamX(z);
    for (let j = 0; j <= NX; j++) { const u = j / NX; pos.push(cx + (u - 0.5) * 2 * hw, STREAM.y, z); uv.push(u, z); }
  }
  for (let i = 0; i < NZ; i++) for (let j = 0; j < NX; j++) { const a = i * (NX + 1) + j, b = a + NX + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  const mat = patchMat(new THREE.MeshStandardMaterial({ color: C('#3a4434'), roughness: 0.35, metalness: 0.0 }), {
    clip: false, key: 'water', uniforms: waterU,
    fPars: `uniform vec3 uTop, uMid, uHor, uGround, uSunCol, uSunDir; uniform float uSunSize; vec3 gNw;\n${SKY_GLSL}`,
    color: /* glsl */`{
      float dw = length((vWPos.xz - vec2(${f4(WHEEL.x)}, ${f4(WHEEL.z)})) / vec2(1.4, 2.6));
      float foam = smoothstep(1.4, 0.3, dw) * smoothstep(0.45, 0.75, bFbm(vec3(vWPos.xz * 3.0 + vec2(0.0, uTime * 2.2), uTime)));
      float edge = smoothstep(${f4(STREAM.w + 0.3)}, ${f4(STREAM.w + 0.75)}, abs(vWPos.x - ${f4(11.6)} - 0.9 * sin(vWPos.z * 0.045 + 0.6) - 0.35 * sin(vWPos.z * 0.13)));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.6, 0.55), foam * 0.75 + edge * 0.25);
    }`,
    normal: /* glsl */`{
      vec2 wp = vWPos.xz * vec2(1.7, 0.8) + vec2(0.0, uTime * 1.1); float tt = uTime * 0.35; float e = 0.06;
      float h0 = bFbm(vec3(wp, tt)), hx = bFbm(vec3(wp + vec2(e, 0.0), tt)), hz = bFbm(vec3(wp + vec2(0.0, e), tt));
      gNw = normalize(vec3(-(hx - h0) / e * 0.1, 1.0, -(hz - h0) / e * 0.1));
      normal = normalize((viewMatrix * vec4(gNw, 0.0)).xyz);
    }`,
    emissive: /* glsl */`{
      vec3 V = normalize(vWPos - cameraPosition); vec3 R = reflect(V, gNw); R.y = abs(R.y) + 0.02;
      float fres = 0.03 + 0.97 * pow(1.0 - max(dot(-V, gNw), 0.0), 5.0);
      totalEmissiveRadiance += skyCol(R) * fres * 0.85;
    }`,
  });
  const m = new THREE.Mesh(g, mat); m.receiveShadow = true; scene.add(m);
})();

/* =====================================================================
   The furnace (all furnace parts live in a group raised to the hearth floor)
   ===================================================================== */
const furnace = new THREE.Group(); furnace.position.y = FY; scene.add(furnace);
const angDist = (a, b) => Math.abs(((a - b + Math.PI) % TAU + TAU) % TAU - Math.PI);

// a solid of revolution with an elliptical section; profile points carry {rx, rz, y}
function ellLathe(prof, segs, { disp, color, attrs } = {}) {
  const n = prof.length, N = n * segs, pos = new Float32Array(N * 3), uvs = new Float32Array(N * 2);
  const cols = color ? new Float32Array(N * 3) : null, extra = {}, c = new THREE.Color();
  if (attrs) for (const key in attrs) extra[key] = new Float32Array(N);
  for (let i = 0; i < n; i++) {
    const p = prof[i];
    for (let j = 0; j < segs; j++) {
      const th = j / segs * TAU, k = i * segs + j, cx = Math.cos(th), sz = Math.sin(th);
      let x = cx * p.rx, z = sz * p.rz;
      if (disp && p.rx > 0.0005) {
        let nx = cx / p.rx, nz = sz / p.rz; const nl = Math.hypot(nx, nz) || 1; const s = disp(p, th, x, z);
        x += nx / nl * s; z += nz / nl * s;
      }
      pos[k * 3] = x; pos[k * 3 + 1] = p.y; pos[k * 3 + 2] = z;
      uvs[k * 2] = th / TAU * 4; uvs[k * 2 + 1] = p.y;
      if (cols) { color(p, th, x, p.y, z, c); cols[k * 3] = c.r; cols[k * 3 + 1] = c.g; cols[k * 3 + 2] = c.b; }
      if (attrs) for (const key in attrs) extra[key][k] = attrs[key](p, th, x, p.y, z);
    }
  }
  const idx = [];
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < segs; j++) {
    const j1 = (j + 1) % segs, a = i * segs + j, b = i * segs + j1, cc = (i + 1) * segs + j, d = (i + 1) * segs + j1;
    idx.push(a, b, cc, b, d, cc);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  if (cols) g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  for (const key in extra) g.setAttribute(key, new THREE.BufferAttribute(extra[key], 1));
  g.setIndex(idx); g.computeVertexNormals(); return g;
}
const latheSolid = (prof, segs) => ellLathe(prof.map(([r, y]) => ({ rx: r, rz: r, y })), segs);

/* ---- the clay shaft ---- */
const FC = { loessA: C('#b08d62'), loessB: C('#93734f'), red: C('#a6533a'), soot: C('#221d1a'), ash: C('#bdb2a1'), vit: C('#222426'), vitG: C('#2e332b'), inner: C('#5c3424'), base: C('#7e6147') };
function furnaceColor(p, th, x, y, z, out) {
  const n = fbm3(x * 0.6 + 4, y * 0.9, z * 0.6, 3), tag = p.tag;
  if (tag >= 2) {
    out.copy(FC.loessB).lerp(FC.loessA, clamp(0.5 + n * 1.4, 0, 1));
    let red = 0;
    for (const t of TUYS) red = Math.max(red, sstep(1.1, 0.2, Math.hypot(x - t.a.x * 0.9, (y - t.a.y) * 1.2, z - t.a.z)));
    red = Math.max(red, sstep(1.2, 0.2, Math.hypot(x * 1.1, (y - 0.25) * 1.3, z - 3.3)), 0.8 * sstep(0.9, 0.1, Math.hypot(x + 0.75, (y - 0.45) * 1.3, z - 3.15)));
    out.lerp(FC.red, clamp(red * 0.7 + n * 0.15, 0, 0.78));
    out.lerp(FC.ash, sstep(0.25, 0.45, fbm3(x * 1.2 + 9, y * 1.4, z * 1.2, 3)) * 0.3);
    const streak = sstep(0.0, 0.35, fbm3(x * 2.4, y * 0.22, z * 2.4, 3));
    out.lerp(FC.soot, clamp(sstep(4.5, 5.9, y) * 0.85 + streak * sstep(2.8, 5.6, y) * 0.5, 0, 0.92));
    if (tag === 3) out.copy(FC.base);
  } else if (tag === 1) {
    out.copy(FC.soot).lerp(FC.red, clamp(0.3 + n, 0, 0.5) * sstep(1.4, 1.0, p.rx));
  } else {
    out.copy(FC.inner).lerp(FC.soot, clamp(0.3 + n, 0, 1) * sstep(3.5, 5.6, y));
    out.lerp(FC.vit, sstep(2.4, 1.2, y)).lerp(FC.vitG, clamp(n + 0.2, 0, 0.6) * sstep(1.9, 0.8, y));
  }
  return out;
}
const bodyProfile = (() => {
  const prof = [];
  const addSeg = (pts, n, tag) => {
    const curve = new THREE.CatmullRomCurve3(pts.map(([a, b, y]) => V3(a, y, b)), false, 'centripetal');
    curve.getSpacedPoints(n).forEach((v, i) => { if (prof.length && i === 0) return; prof.push({ rx: Math.max(0, v.x), rz: Math.max(0, v.z), y: v.y, tag }); });
  };
  addSeg(PROF.inner, 72, 0); addSeg(PROF.rim, 14, 1); addSeg(PROF.outer, 66, 2);
  PROF.base.slice(1).forEach(([a, b, y]) => prof.push({ rx: a, rz: b, y, tag: 3 }));
  prof[0].rx = prof[0].rz = 0; const L = prof[prof.length - 1]; L.rx = L.rz = 0;
  return prof;
})();
const WALL_SECTION = /* glsl */`
  vec3 lp = capP - vec3(0.0, FY, 0.0); float d = dInner(lp);
  float n = bFbm(capP * 5.0);
  float lyv = capP.y / 0.12 + 0.35 * bNoise(capP * 1.7); float lyr = fract(lyv);
  vec3 core = mix(vec3(0.43, 0.33, 0.22), vec3(0.53, 0.42, 0.28), n) * (1.0 - 0.24 * smoothstep(0.1, 0.0, lyr)) * (0.92 + 0.14 * bHash(vec3(floor(lyv), 3.0, 1.0)));
  vec3 col = mix(vec3(0.56, 0.23, 0.12), core, smoothstep(0.3, 0.8, d));
  col = mix(vec3(0.12, 0.115, 0.11) * (0.8 + 0.4 * bNoise(capP * 30.0)), col, smoothstep(0.17, 0.22, d));
  col = mix(vec3(0.06, 0.07, 0.06), col, smoothstep(0.0, 0.025, d));
  diffuseColor.rgb = col * (0.84 + 0.3 * bNoise(capP * 55.0));
`;
const clayMat = patchMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93 }), {
  key: 'furnace', capDepth: true, uniforms: { uDetail: { value: clayDetail } },
  vPars: 'attribute float heat; attribute float outerW; varying float vHeat; varying float vOuter; varying vec3 vWN;',
  vMain: 'vHeat = heat; vOuter = outerW; vWN = normalize(mat3(modelMatrix) * objectNormal);',
  fPars: `varying float vHeat; varying float vOuter;\n${TRIPLANAR_GLSL}`,
  discard: '{ vec3 lp = (gl_FrontFacing ? vWPos : capP) - vec3(0.0, FY, 0.0); if (inTuy(lp) || inTap(lp)) discard; }',
  color: RAMMED_COLOR('vOuter'),
  normal: BUMP_N(),
  cap: WALL_SECTION,
  emissive: /* glsl */`{
    float h = vHeat;
    if (!gl_FrontFacing) { vec3 lp = capP - vec3(0.0, FY, 0.0); float d = max(dInner(lp), 0.0); h = heatAtG(lp.y) * exp(-d / 0.1) * 0.9; }
    float fl = 0.85 + 0.25 * bNoise(vWPos * 4.0 + vec3(0.0, uTime * 1.2, 0.0)) + 0.2 * uBlast;
    totalEmissiveRadiance += heatRamp(h * 0.95) * h * h * h * 1.5 * uFire * fl;
  }`,
});
const body = new THREE.Mesh(ellLathe(bodyProfile, 168, {
  disp: (p, th, x, z) => {
    const w = p.tag === 2 ? 1 : p.tag === 1 ? 0.6 : p.tag === 0 ? 0.45 : 0.35;
    return w * (0.035 * fbm3(x * 0.7, p.y * 0.9, z * 0.7, 4) + 0.01 * n3(x * 3, p.y * 3, z * 3));
  },
  color: furnaceColor,
  attrs: { heat: (p, th, x, y) => p.tag === 0 ? heatAt(y) : p.tag === 1 ? 0.22 * sstep(1.2, 1.0, p.rx) : 0, outerW: (p) => p.tag >= 2 ? 1 : 0 },
}), clayMat);
body.castShadow = true; body.receiveShadow = true;
furnace.add(body);

/* ---- the raised clay platform with its retaining edge of red clay ---- */
const plinthMat = patchMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }), {
  key: 'plinth', capDepth: true, uniforms: { uDetail: { value: clayDetail } }, ...WN_V,
  fPars: TRIPLANAR_GLSL, color: RAMMED_COLOR('1.0'), normal: BUMP_N(),
  cap: 'float lv = capP.y / 0.12 + 0.3 * bNoise(capP * 2.0); diffuseColor.rgb = mix(vec3(0.4, 0.3, 0.2), vec3(0.48, 0.24, 0.15), smoothstep(3.6, 3.9, length(capP.xz / vec2(1.0, 1.17)))) * (1.0 - 0.2 * smoothstep(0.1, 0.0, fract(lv))) * (0.8 + 0.4 * bNoise(capP * 40.0));',
});
const plinth = (() => {
  const P = [[2.79, 3.35, -0.1], [2.79, 3.35, 0.5], [3.3, 3.9, 0.5], [3.62, 4.28, 0.488], [3.85, 4.52, 0.43], [3.97, 4.63, 0.26], [4.0, 4.66, 0.0], [4.0, 4.66, -0.1], [2.79, 3.35, -0.1]];
  const g = ellLathe(P.map(([a, b, y]) => ({ rx: a, rz: b, y })), 140, {
    disp: (p, th, x, z) => 0.025 * fbm3(x * 0.8, p.y * 2, z * 0.8, 3) * sstep(3.4, 3.9, p.rx),
    color: (p, th, x, y, z, out) => {
      const n = fbm3(x * 0.9, y, z * 0.9, 3);
      out.copy(C('#6e5641')).lerp(C('#8b6c4c'), clamp(0.5 + n, 0, 1));
      out.lerp(C('#3e342b'), sstep(3.4, 2.9, p.rx) * 0.4 + 0.25 * sstep(0, 0.3, n));
      out.lerp(C('#8d4a32'), sstep(3.75, 3.95, p.rx) * sstep(0.47, 0.35, y) * 0.85);
      return out;
    },
  });
  const m = new THREE.Mesh(g, plinthMat); m.receiveShadow = true; m.castShadow = true; scene.add(m); return m;
})();

/* ---- tuyeres: clay pipes through the long walls ---- */
const tuyMat = patchMat(new THREE.MeshStandardMaterial({ color: C('#8f6c52'), roughness: 0.9 }), {
  key: 'tuyere', uniforms: { uDetail: { value: clayDetail } }, ...WN_V, fPars: TRIPLANAR_GLSL,
  color: 'diffuseColor.rgb *= mix(0.7, 1.15, triD(vWPos, vWN, 3.0)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.08), smoothstep(1.05, 1.45, abs(vWPos.x)) * smoothstep(1.7, 1.45, abs(vWPos.x)));',
  cap: 'diffuseColor.rgb = vec3(0.42, 0.3, 0.22) * (0.8 + 0.4 * bNoise(capP * 60.0));',
  emissive: '{ vec3 q = gl_FrontFacing ? vWPos : capP; float h = smoothstep(1.75, 1.2, abs(q.x)); totalEmissiveRadiance += heatRamp(h) * h * (2.4 + 2.0 * uBlast) * uFire; }',
});
const tuyMeshes = TUYS.map((t) => {
  const L = t.a.distanceTo(t.b), { rIn, rOut } = t;
  const prof = [[rIn, 0], [rIn, L - 0.04], [rIn + 0.015, L], [rOut + 0.02, L], [rOut + 0.01, L - 0.08], [rOut, L - 0.16], [rOut, 0.006], [rOut - 0.006, 0], [rIn, 0]];
  const m = new THREE.Mesh(latheSolid(prof, 28), tuyMat);
  m.position.copy(t.b); m.quaternion.setFromUnitVectors(V3(0, 1, 0), t.a.clone().sub(t.b).normalize());
  m.castShadow = true; furnace.add(m);
  // clay luting where the tuyere leaves the wall
  let P = V3(); for (let i = 0; i <= 200; i++) { P.lerpVectors(t.a, t.b, i / 200); const e = Math.hypot(P.x / outRx(P.y), P.z / outRz(P.y)); if (e <= 1.02) break; }
  const cg = new THREE.TorusGeometry(rOut + 0.04, 0.05, 10, 22); cg.deleteAttribute('uv'); jitter(cg, 0.012, 14);
  const col = new THREE.Mesh(cg, patchMat(new THREE.MeshStandardMaterial({ color: C('#8f6a4d'), roughness: 0.95 }), { key: 'collar', cap: 'diffuseColor.rgb = vec3(0.4, 0.29, 0.2);' }));
  col.position.copy(P); col.quaternion.setFromUnitVectors(V3(0, 0, 1), t.a.clone().sub(t.b).normalize()); col.castShadow = true; furnace.add(col);
  return m;
});

/* ---- the tap hole and the slag hole, lined with hot clay and sealed with plugs ---- */
const TAPU = { uTapOn: { value: 0 }, uSlagOn: { value: 0 } };
const liningMat = patchMat(new THREE.MeshStandardMaterial({ color: C('#2a201b'), roughness: 0.75 }), {
  key: 'lining', uniforms: TAPU, fPars: 'uniform float uTapOn; uniform float uSlagOn;',
  color: 'diffuseColor.rgb *= 0.7 + 0.5 * bNoise(vWPos * 18.0);',
  emissive: /* glsl */`{ float slag = step(vWPos.x, -0.4); float on = mix(uTapOn, uSlagOn, slag);
    float h = smoothstep(3.6, 2.0, vWPos.z) * (0.35 + 0.65 * on) + 0.25 * on;
    totalEmissiveRadiance += heatRamp(h) * h * 2.2 * max(uFire, on) * (0.85 + 0.3 * bNoise(vWPos * 12.0 + uTime)); }`,
});
const plugMat = patchMat(new THREE.MeshStandardMaterial({ color: C('#9c7a5a'), roughness: 0.95 }), {
  key: 'plug', uniforms: { uDetail: { value: clayDetail } }, ...WN_V, fPars: TRIPLANAR_GLSL,
  color: 'diffuseColor.rgb *= mix(0.72, 1.15, triD(vWPos, vWN, 4.0));',
  cap: 'diffuseColor.rgb = vec3(0.45, 0.33, 0.24);',
  emissive: '{ float h = smoothstep(3.3, 3.15, vWPos.z) * 0.5; totalEmissiveRadiance += heatRamp(h) * h * 1.5 * uFire; }',
});
const holes = [TAP, SLAGH].map((H) => {
  const L = H.a.distanceTo(H.b) + 0.05;
  const lg = new THREE.CylinderGeometry(H.r, H.r, L, 22, 1, true); lg.rotateX(Math.PI / 2);
  const lining = new THREE.Mesh(lg, liningMat); lining.position.copy(H.a).add(H.b).multiplyScalar(0.5); furnace.add(lining);
  const pg = new THREE.CylinderGeometry(H.r * 1.02, H.r * 1.25, 0.26, 18); pg.rotateX(Math.PI / 2); jitter(pg, 0.008, 20);
  const plug = new THREE.Mesh(pg, plugMat); plug.position.copy(H.b).add(V3(0, 0, -0.05)); plug.castShadow = true; furnace.add(plug);
  return { H, lining, plug };
});

/* ---- inside: molten iron, slag and the burden of charcoal, ore and limestone ---- */
const ironPoolMat = patchMat(new THREE.MeshStandardMaterial({ color: C('#2a1a10'), roughness: 0.3, metalness: 0.2 }), {
  key: 'ironpool', capDepth: true, cap: 'diffuseColor.rgb = vec3(0.16, 0.1, 0.06);',
  emissive: '{ vec3 q = capP; float n = bFbm(vec3(q.x * 2.2 + uTime * 0.15, q.y * 7.0, q.z * 2.2 - uTime * 0.1)); float h = 0.87 + 0.13 * n; totalEmissiveRadiance += heatRamp(h) * (1.25 + 0.6 * n) * (0.55 + 0.45 * uFire); }',
});
const ironPool = new THREE.Mesh(ellLathe([
  { rx: 0, rz: 0, y: -0.072 }, ...PROF.inner.slice(1, 4).map(([a, b, y]) => ({ rx: a - 0.008, rz: b - 0.008, y: y + 0.006 })),
  { rx: inRx(IRON_TOP) - 0.008, rz: inRz(IRON_TOP) - 0.008, y: IRON_TOP }, { rx: 0, rz: 0, y: IRON_TOP },
], 96), ironPoolMat);
furnace.add(ironPool);

const BURDENU = { uDesc: { value: 0 } };
const BURDEN_GLSL = /* glsl */`
gEm = vec3(0.0);
{
  vec3 lp = capP - vec3(0.0, FY, 0.0);
  float ly = lp.y, hh = heatAtG(ly);
  float fl = 0.75 + 0.5 * bNoise(vec3(lp.x * 3.0, ly * 3.0 - uTime * 1.3, lp.z * 3.0));
  if (gl_FrontFacing) {
    // the top of the charge, seen through the throat
    vec2 cid; vec3 vo = bVor(lp.xz / 0.12 + 17.0, cid);
    float ore = step(0.7, vo.z), gap = smoothstep(0.12, 0.03, vo.y);
    vec3 col = mix(vec3(0.03, 0.028, 0.026), vec3(0.3, 0.12, 0.07), ore);
    diffuseColor.rgb = col * (1.0 - 0.85 * gap) * (0.8 + 0.4 * bNoise(capP * 40.0));
    float f2 = bFbm(vec3(lp.xz * 2.5, uTime * 0.7));
    gEm = heatRamp(0.42 + 0.3 * f2) * (gap * (0.7 + 0.8 * f2) + 0.12 * (1.0 - ore) * f2) * (0.7 + 0.6 * uBlast);
  } else if (ly < ${f4(SLAG_TOP)}) {
    // the slag layer floating on the iron
    float n = bFbm(vec3(lp.x * 3.0 + uTime * 0.05, ly * 9.0, lp.z * 3.0 - uTime * 0.03));
    float crust = smoothstep(0.55, 0.75, bFbm(vec3(lp.xz * 2.0, ly * 4.0) + 7.0));
    diffuseColor.rgb = vec3(0.1, 0.06, 0.04);
    float h = (0.6 + 0.28 * n) * (1.0 - 0.35 * crust);
    gEm = heatRamp(h * 0.8) * h * 1.6;
  } else {
    // a section through the sinking burden: layers of charcoal and of ore with limestone
    vec2 q = vec2(lp.x, ly + uDesc);
    vec2 cid; vec3 vo = bVor(q / 0.12, cid);
    float cyM = cid.y * 0.12, cly = cyM - uDesc, cyc = mod(cyM, 0.68), r = vo.z;
    float type = 0.0;
    if (cyc < 0.24) type = r < 0.6 ? 1.0 : (r < 0.76 ? 2.0 : 0.0); else type = r < 0.07 ? 1.0 : 0.0;
    float melt = smoothstep(1.85, 1.25, cly), calc = smoothstep(2.3, 1.7, cly);
    if (type == 1.0 && vo.x > 0.62 - 0.62 * melt) type = 0.0;   // ore shrinks as it melts
    if (type == 2.0 && vo.x > 0.62 - 0.62 * calc) type = 0.0;   // lime goes into the slag
    float gap = smoothstep(0.11, 0.03, vo.y);
    vec3 col;
    if (type == 1.0) {
      col = mix(vec3(0.36, 0.13, 0.075), vec3(0.075, 0.07, 0.07), smoothstep(4.5, 3.7, cly));
      col = mix(col, vec3(0.36, 0.35, 0.34), smoothstep(3.0, 2.3, cly));
      gEm = heatRamp(hh * 0.85) * hh * hh * 0.45 + heatRamp(0.9) * melt * 1.3 * fl;
    } else if (type == 2.0) {
      col = mix(vec3(0.52, 0.5, 0.47), vec3(0.82, 0.8, 0.76), smoothstep(3.4, 2.5, cly));
      gEm = heatRamp(hh * 0.8) * hh * hh * 0.3;
    } else {
      col = vec3(0.032, 0.03, 0.028) * (0.7 + 0.6 * bHash(vec3(floor(cid), 3.0)));
      gEm = heatRamp(hh * 0.92) * hh * hh * (1.0 + 0.4 * fl) * 1.25;
    }
    col *= 1.0 - 0.85 * gap;
    gEm = mix(gEm, heatRamp(hh * 0.95) * hh * (0.55 + 0.6 * fl), gap);
    // the raceway: a hollow of white-hot burning charcoal in front of each tuyere
    float rw = 0.0;
    for (int k = 0; k < 2; k++) {
      float s = k == 0 ? 1.0 : -1.0;
      vec2 dd = (vec2(lp.x, ly) - vec2(s * 0.9, 0.9)) / vec2(0.5, 0.34);
      float zf = max(smoothstep(0.55, 0.05, abs(lp.z - 0.75)), smoothstep(0.55, 0.05, abs(lp.z + 0.75)));
      rw = max(rw, smoothstep(1.0, 0.3, length(dd) + 0.25 * bNoise(vec3(lp.x * 6.0, ly * 6.0, uTime * 3.0))) * zf);
    }
    col = mix(col, vec3(0.05), rw);
    gEm += heatRamp(0.9 + 0.1 * fl) * rw * (1.4 + 0.9 * uBlast) * fl;
    diffuseColor.rgb = col * (0.85 + 0.3 * bNoise(capP * 50.0));
  }
}`;
const burdenMat = patchMat(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), {
  key: 'burden', capDepth: true, uniforms: BURDENU, fPars: 'uniform float uDesc; vec3 gEm;',
  color: BURDEN_GLSL, cap: '/* shaded above */',
  emissive: 'totalEmissiveRadiance += gEm * uFire;',
});
const burden = new THREE.Mesh(ellLathe([
  { rx: 0, rz: 0, y: IRON_TOP }, ...[IRON_TOP, 0.5, 0.95, 1.4, 1.9, 2.5, 3.3, 4.1, 4.9, STOCK].map((y) => ({ rx: inRx(y) - 0.012, rz: inRz(y) - 0.012, y })), { rx: 0, rz: 0, y: STOCK },
], 96), burdenMat);
furnace.add(burden);

/* lumps of charcoal and ore heaped on top of the charge */
const lumpMat = patchMat(new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0.08, flatShading: true }), {
  key: 'lumps', vPars: 'attribute float aHeat; varying float vHeat;', vMain: 'vHeat = aHeat;', fPars: 'varying float vHeat;',
  cap: 'diffuseColor.rgb *= 0.6;',
  emissive: '{ float h = clamp(vHeat * (0.74 + 0.4 * bNoise(vWPos * 6.0 + vec3(0.0, uTime * 0.8, 0.0)) + 0.15 * uBlast), 0.0, 1.0); totalEmissiveRadiance += heatRamp(h * 0.86) * h * h * 0.9 * uFire; }',
});
function lumpField(geo, n) {
  const g = geo.clone(); g.setAttribute('aHeat', new THREE.InstancedBufferAttribute(new Float32Array(n), 1));
  const m = new THREE.InstancedMesh(g, lumpMat, n); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); return m;
}
const chargeGeo = makeLumpGeo(1, 0.3, 21);
(() => {
  const N = 380, top = lumpField(chargeGeo, N), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color(), ha = top.geometry.attributes.aHeat;
  for (let i = 0; i < N; i++) {
    const a = rand() * TAU, rho = Math.sqrt(rand()), x = Math.cos(a) * rho * (inRx(STOCK) - 0.1), z = Math.sin(a) * rho * (inRz(STOCK) - 0.1);
    const ore = rand() < 0.3, s = ore ? rr(0.035, 0.06) : rr(0.05, 0.09); q.random();
    m4.compose(V3(x, STOCK + s * 0.3 + rand() * 0.04, z), q, V3(s, s * 0.8, s)); top.setMatrixAt(i, m4);
    if (ore) c.set('#6e2e1b').lerp(C('#8d4a2a'), rand()); else c.setRGB(0.015, 0.014, 0.013).lerp(C('#2a2824'), rand() * 0.6);
    top.setColorAt(i, c); ha.array[i] = ore ? rr(0.05, 0.2) : rr(0.15, 0.45);
  }
  furnace.add(top);
})();

/* =====================================================================
   Earthworks: tamped earth shoring the back of the furnace and rising
   as a ramp to the throat, up which the charge was carried
   ===================================================================== */
const RAMP = { top: FY + 5.86, z0: -2.39, slope: 0.48, half: 1.35, side: 1.8 };
const rampY = (z) => RAMP.top - Math.max(RAMP.z0 - z, 0) * RAMP.slope;
function midR(yw) { const y = clamp(yw - FY, 0, 5.85); return [(inRx(y) + outRx(y)) / 2, (inRz(y) + outRz(y)) / 2]; }
function earthH(x, z) {
  const e = Math.hypot(x / 2.8, z / 3.36), dOut = (e - 1) * 3.0;
  let h = clamp(2.7 - 0.95 * dOut, 0, 2.7) * sstep(-1.05, -1.6, z);
  if (z < RAMP.z0 + 0.4) h = Math.max(h, rampY(z) - Math.max(Math.abs(x) - RAMP.half, 0) * RAMP.side);
  h += 0.03 * fbm2(x * 1.3, z * 1.3, 2) * sstep(0.2, 1, h);
  if (h > 0.05) { const [a, b] = midR(h); if (Math.hypot(x / a, z / b) < 1) h = -0.3; }
  return Math.max(h, groundH(x, z) - 0.06);
}
const earthMat = patchMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }), {
  clip: false, key: 'earth', uniforms: { uDetail: { value: clayDetail } }, ...WN_V, fPars: TRIPLANAR_GLSL,
  color: RAMMED_COLOR('1.0'), normal: BUMP_N(),
});
const earthworks = (() => {
  const x0 = -8.8, x1 = 8.8, z0 = -17.2, z1 = -0.9, st = 0.085;
  const NX = Math.round((x1 - x0) / st), NZ = Math.round((z1 - z0) / st);
  const pos = new Float32Array((NX + 1) * (NZ + 1) * 3), cols = new Float32Array(pos.length), c = new THREE.Color(), idx = [];
  for (let j = 0; j <= NZ; j++) for (let i = 0; i <= NX; i++) {
    const x = x0 + (x1 - x0) * i / NX, z = z0 + (z1 - z0) * j / NZ, h = earthH(x, z), k = j * (NX + 1) + i;
    pos[k * 3] = x; pos[k * 3 + 1] = h; pos[k * 3 + 2] = z;
    const n = fbm2(x * 0.7, z * 0.7, 3), onRamp = sstep(RAMP.half + 0.1, RAMP.half - 0.3, Math.abs(x)) * sstep(0.2, 0.6, h) * (z < RAMP.z0 + 0.4 ? 1 : 0);
    c.copy(C('#8f7353')).lerp(C('#a2855f'), clamp(0.5 + n, 0, 1));
    c.lerp(C('#463b30'), onRamp * 0.75 + 0.25 * sstep(0.1, 0.4, n));
    c.lerp(C('#2c2622'), sstep(4.6, 6.3, h) * 0.5);
    groundColor(x, z, _gc); c.lerp(_gc, sstep(0.2, 0.0, h - groundH(x, z)));
    cols[k * 3] = c.r; cols[k * 3 + 1] = c.g; cols[k * 3 + 2] = c.b;
  }
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) { const a = j * (NX + 1) + i, b = a + NX + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(cols, 3)); g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, earthMat); m.castShadow = true; m.receiveShadow = true; scene.add(m); return m;
})();
// wooden treads set into the ramp
(() => {
  const g = new THREE.BoxGeometry(2.3, 0.07, 0.16), zs = [];
  for (let z = -3.3; z > -15.2; z -= 0.62) zs.push(z);
  const mesh = new THREE.InstancedMesh(g, darkWoodMat, zs.length), m4 = new THREE.Matrix4(), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.atan(RAMP.slope), 0, 0));
  zs.forEach((z, i) => { m4.compose(V3(rr(-0.04, 0.04), rampY(z) + 0.02, z), q, V3(1, 1, 1)); mesh.setMatrixAt(i, m4); });
  mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh);
})();

/* =====================================================================
   Bellows: on each long side two big leather bellows, worked in turn by a
   rocking beam (by a waterwheel on the stream side, by hand on the other).
   No Han bellows survive; the mechanism follows later Chinese drawings.
   ===================================================================== */
const leatherMat = new THREE.MeshStandardMaterial({ map: leatherTex, roughness: 0.72, side: THREE.DoubleSide });
leatherTex.repeat.set(3, 1);
const BENCH_TOP = 0.9;
const BEL = { x0: 4.45, L: 2.45, W: 0.92, h0: 0.14 };
const PIV = { x: BEL.x0 + BEL.L - 0.02, y: 2.85 };        // the beam's pivot, over the rear of the bellows
const REST_GAP = 0.4, ROD_L = PIV.y - BENCH_TOP - 0.12 - REST_GAP;
const benchMat = patchMat(new THREE.MeshStandardMaterial({ color: C('#7c6248'), roughness: 1 }), {
  clip: false, key: 'bench', uniforms: { uDetail: { value: clayDetail } }, ...WN_V, fPars: TRIPLANAR_GLSL, color: RAMMED_COLOR('1.0'), normal: BUMP_N(),
});

class WedgeBellows {
  constructor(parent) {
    const { L, W, h0 } = BEL;
    this.NU = 30; this.NV = 36; this.gap = REST_GAP; this.prev = REST_GAP; this.blast = 0;
    this.group = new THREE.Group(); parent.add(this.group);
    const boardG = new THREE.BoxGeometry(L + 0.14, 0.06, W + 0.12);
    const bottom = new THREE.Mesh(boardG, woodMat); bottom.position.set(L / 2, 0.03, 0); bottom.castShadow = bottom.receiveShadow = true; this.group.add(bottom);
    this.lid = new THREE.Group(); this.lid.position.set(0, 0.06 + h0, 0); this.group.add(this.lid);
    const top = new THREE.Mesh(boardG, woodMat); top.position.set(L / 2, 0.03, 0); top.castShadow = top.receiveShadow = true; this.lid.add(top);
    [0.5, 1.3, 2.05].forEach((u) => { const b = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.05, W + 0.16), darkWoodMat); b.position.set(u, 0.085, 0); b.castShadow = true; this.lid.add(b); });
    const blk = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.2), darkWoodMat); blk.position.set(L - 0.04, 0.12, 0); this.lid.add(blk);
    const nb = new THREE.Mesh(new THREE.BoxGeometry(0.24, h0 + 0.12, W * 0.82), darkWoodMat); nb.position.set(-0.02, 0.06 + h0 / 2, 0); nb.castShadow = true; this.group.add(nb);
    const noz = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.09, 0.42, 14), darkWoodMat); noz.rotation.z = Math.PI / 2; noz.position.set(-0.3, 0.06 + h0 / 2, 0); this.group.add(noz);
    const ring = (this.NU + 1) * (this.NV + 1), n = ring + 1, uv = new Float32Array(n * 2), idx = [];
    for (let i = 0; i <= this.NU; i++) for (let j = 0; j <= this.NV; j++) { const k = i * (this.NV + 1) + j; uv[k * 2] = i / this.NU; uv[k * 2 + 1] = j / this.NV; }
    for (let i = 0; i < this.NU; i++) for (let j = 0; j < this.NV; j++) { const a = i * (this.NV + 1) + j, b = a + 1, c = a + this.NV + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
    for (let j = 0; j < this.NV; j++) { const a = this.NU * (this.NV + 1) + j; idx.push(a, ring, a + 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, leatherMat); this.mesh.castShadow = true; this.mesh.receiveShadow = true; this.mesh.frustumCulled = false; this.group.add(this.mesh);
    this.setGap(REST_GAP);
  }
  setGap(gap) {
    const { L, W, h0 } = BEL; this.gap = gap;
    this.lid.rotation.z = Math.atan2(gap - h0, L);
    const pos = this.mesh.geometry.attributes.position, k = clamp((gap - 0.2) / 0.4, 0, 1), bot = 0.06;
    let cyEnd = 0;
    for (let i = 0; i <= this.NU; i++) {
      const u = i / this.NU, top = 0.06 + h0 + (gap - h0) * u, cy = (top + bot) / 2, hh = (top - bot) / 2 + 0.012;
      const hw = W / 2 * (0.78 + 0.22 * sstep(0, 0.12, u)) * (1 + (0.05 + 0.13 * (1 - k)) * Math.sin(Math.PI * Math.min(u * 1.1, 1)));
      for (let j = 0; j <= this.NV; j++) {
        const ph = j / this.NV * TAU, s = Math.sin(ph), c = Math.cos(ph);
        const wr = (1 - k) * 0.014 * Math.sin(u * 46 + s * 4) * Math.abs(c);
        const y = cy + hh * Math.sign(s) * Math.pow(Math.abs(s), 0.45), z = (hw + wr) * Math.sign(c) * Math.pow(Math.abs(c), 0.45);
        pos.setXYZ(i * (this.NV + 1) + j, u * (L - 0.02), y, z);
      }
      cyEnd = cy;
    }
    pos.setXYZ((this.NU + 1) * (this.NV + 1), L + 0.01, cyEnd, 0);
    pos.needsUpdate = true; this.mesh.geometry.computeVertexNormals();
  }
  step(gap, dt) {
    this.prev = this.gap; this.setGap(gap);
    if (dt > 0) this.blast = clamp(-(gap - this.prev) / dt / 0.5, 0, 1); else this.blast *= 0.9;
  }
}

// a closed, hollow pipe along a curve (so the cutaway shows its bore)
function hollowTube(curve, rOut, rIn, segs = 40, rad = 14) {
  const outer = new THREE.TubeGeometry(curve, segs, rOut, rad, false), inner = new THREE.TubeGeometry(curve, segs, rIn, rad, false);
  const ix = inner.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
  const nn = inner.attributes.normal; for (let i = 0; i < nn.count; i++) nn.setXYZ(i, -nn.getX(i), -nn.getY(i), -nn.getZ(i));
  const cap = (t, dir) => {
    const g = new THREE.RingGeometry(rIn, rOut, rad); const T = curve.getTangentAt(t).multiplyScalar(dir);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V3(0, 0, 1), T)); const P = curve.getPointAt(t); g.translate(P.x, P.y, P.z); return g;
  };
  return mergeGeometries([outer, inner, cap(0, -1), cap(1, 1)]);
}
const pipeMat = patchMat(new THREE.MeshStandardMaterial({ color: C('#9a7656'), roughness: 0.9 }), {
  key: 'pipe', planes: PIPE_PLANES, uniforms: { uDetail: { value: clayDetail } }, ...WN_V, fPars: TRIPLANAR_GLSL,
  color: 'diffuseColor.rgb *= mix(0.72, 1.15, triD(vWPos, vWN, 3.0));',
  cap: 'diffuseColor.rgb = vec3(0.5, 0.36, 0.26) * (0.8 + 0.4 * bNoise(capP * 60.0));',
});

class Station {
  constructor(s, water) {
    this.s = s; this.water = water; this.phi = 0; this.blast = 0;
    this.root = new THREE.Group(); if (s < 0) this.root.scale.x = -1; scene.add(this.root);
    // an earthen bench for the bellows
    const bg = new THREE.BoxGeometry(2.95, BENCH_TOP + 0.1, 2.9, 14, 3, 12); jitter(bg, 0.03, 2.2);
    const bench = new THREE.Mesh(bg, benchMat); bench.position.set(5.625, (BENCH_TOP - 0.1) / 2, 0); bench.castShadow = bench.receiveShadow = true; this.root.add(bench);
    this.bel = [0.75, -0.75].map((zz) => { const b = new WedgeBellows(this.root); b.group.position.set(BEL.x0, BENCH_TOP, zz); b.zz = zz; return b; });
    // posts and the rocking beam
    const postG = new THREE.BoxGeometry(0.16, PIV.y - BENCH_TOP + 0.2, 0.16);
    [-0.17, 0.17].forEach((dx) => { const p = new THREE.Mesh(postG, darkWoodMat); p.position.set(PIV.x + dx, (PIV.y + BENCH_TOP) / 2 + 0.1, 0); p.castShadow = true; this.root.add(p); });
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.1, 0.2), darkWoodMat); cap.position.set(PIV.x, PIV.y + 0.3, 0); this.root.add(cap);
    this.beam = new THREE.Group(); this.beam.position.set(PIV.x, PIV.y, 0); this.root.add(this.beam);
    const bm = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.2, 2.8), woodMat); bm.position.z = -0.4; bm.castShadow = true; this.beam.add(bm);
    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.56, 10), ironMat); pin.rotation.z = Math.PI / 2; this.beam.add(pin);
    if (!water) {   // a handle for the crew on the hand-worked side
      const h = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.045, 1.9, 8), woodMat); h.rotation.z = Math.PI / 2; h.position.set(0.95, 0, -1.72); h.castShadow = true; this.beam.add(h);
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.7, 8), woodMat); grip.rotation.x = Math.PI / 2; grip.position.set(1.85, 0, -1.72); this.beam.add(grip);
    }
    const rodG = new THREE.CylinderGeometry(0.035, 0.035, 1, 8);
    this.rods = this.bel.map(() => { const r = new THREE.Mesh(rodG, darkWoodMat); r.castShadow = true; this.root.add(r); return r; });
    // clay pipes from each nozzle up to its tuyere
    this.bel.forEach((b) => {
      const zz = b.zz, curve = new THREE.CatmullRomCurve3([V3(3.92, 1.03, zz), V3(3.66, 1.08, zz), V3(3.4, 1.42, zz), V3(3.17, 1.67, zz), V3(2.97, 1.722, zz)], false, 'centripetal');
      const m = new THREE.Mesh(hollowTube(curve, 0.085, 0.05, 48, 16), pipeMat); m.castShadow = true; this.root.add(m);
      const col = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.035, 8, 18), pipeMat); col.position.set(3.0, 1.72, zz); col.rotation.y = Math.PI / 2; this.root.add(col);
      b.path = curve;
    });
    if (water) {
      this.crank = new THREE.Group(); this.crank.position.set(AX.x0, AX.y, AX.z); this.root.add(this.crank);
      const disk = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.44, 0.12, 22), darkWoodMat); disk.rotation.z = Math.PI / 2; disk.castShadow = true; this.crank.add(disk);
      const cp = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.26, 10), ironMat); cp.rotation.z = Math.PI / 2; cp.position.set(-0.1, 0, AX.rc); this.crank.add(cp);
      this.conrod = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1, 8), woodMat); this.conrod.castShadow = true; this.root.add(this.conrod);
    }
    this.update(0, 0, 0);
  }
  update(t, dt, theta, active = true) {
    const amp = active ? 1 : 0; this.act = this.act === undefined ? amp : this.act + (amp - this.act) * Math.min(1, dt * 2);
    let phi;
    if (this.water) {
      const pin = V3(AX.x0 - 0.1, AX.y - AX.rc * Math.sin(theta), AX.z + AX.rc * Math.cos(theta));
      phi = 0;
      for (let it = 0; it < 4; it++) {
        const ez = -1.6 * Math.cos(phi), dx = PIV.x - pin.x, dz = ez - pin.z, dy = Math.sqrt(Math.max(CR_L * CR_L - dx * dx - dz * dz, 0));
        phi = Math.asin(clamp((pin.y + dy - PIV.y) / 1.6, -1, 1));
      }
      this.crank.rotation.x = theta;
      const end = V3(PIV.x, PIV.y + 1.6 * Math.sin(phi), -1.6 * Math.cos(phi));
      this.conrod.position.copy(pin).add(end).multiplyScalar(0.5); this.conrod.scale.y = pin.distanceTo(end);
      this.conrod.quaternion.setFromUnitVectors(V3(0, 1, 0), end.clone().sub(pin).normalize());
    } else {
      phi = 0.2 * Math.sin(TAU * t / 2.7) * this.act;
    }
    this.phi = phi; this.beam.rotation.x = phi;
    this.blast = 0;
    this.bel.forEach((b, i) => {
      const yb = PIV.y - b.zz * Math.sin(phi), gap = yb - ROD_L - BENCH_TOP - 0.12;
      b.step(gap, dt); this.blast = Math.max(this.blast, b.blast);
      const top = V3(BEL.x0 + (BEL.L - 0.04) * Math.cos(b.lid.rotation.z), BENCH_TOP + 0.06 + BEL.h0 + BEL.L * Math.sin(b.lid.rotation.z) + 0.15, b.zz);
      const bp = V3(PIV.x, yb, b.zz * Math.cos(phi)), r = this.rods[i];
      r.position.copy(top).add(bp).multiplyScalar(0.5); r.scale.y = top.distanceTo(bp); r.quaternion.setFromUnitVectors(V3(0, 1, 0), bp.clone().sub(top).normalize());
    });
  }
}
const AX = { x0: PIV.x + 0.5, y: WHEEL.y, z: -1.6, rc: 0.32 };
const CR_L = Math.hypot(PIV.y - AX.y, PIV.x - (AX.x0 - 0.1), 1.6 - 1.6 + AX.rc);
const stations = [new Station(1, true), new Station(-1, false)];

/* ---- the waterwheel, its axle and bearings ---- */
const wheel = (() => {
  const grp = new THREE.Group(); grp.position.set(WHEEL.x, WHEEL.y, WHEEL.z); scene.add(grp);
  const spin = new THREE.Group(); grp.add(spin);
  const { R, w } = WHEEL, parts = [];
  const hub = new THREE.CylinderGeometry(0.3, 0.3, w + 0.12, 14); hub.rotateZ(Math.PI / 2); parts.push(hub);
  [-1, 1].forEach((sd) => {
    const rim = new THREE.TorusGeometry(R - 0.12, 0.055, 6, 56); rim.rotateY(Math.PI / 2); rim.translate(sd * w * 0.42, 0, 0); parts.push(rim);
    for (let k = 0; k < 8; k++) {
      const a = k / 8 * TAU + (sd > 0 ? 0 : TAU / 16), sp = new THREE.BoxGeometry(0.07, R - 0.3, 0.1); sp.translate(0, (R - 0.3) / 2 + 0.2, 0); sp.rotateX(a); sp.translate(sd * w * 0.42, 0, 0); parts.push(sp);
    }
  });
  for (let k = 0; k < 18; k++) { const a = k / 18 * TAU, pd = new THREE.BoxGeometry(w, 0.52, 0.05); pd.translate(0, R - 0.24, 0); pd.rotateX(a); parts.push(pd); }
  const m = new THREE.Mesh(mergeGeometries(parts), woodMat); m.castShadow = m.receiveShadow = true; spin.add(m);
  // axle to the crank, resting in bearings on posts
  const x0 = AX.x0 - 0.1, x1 = WHEEL.x + 2.5, ax = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, x1 - x0, 12), darkWoodMat);
  ax.rotation.z = Math.PI / 2; ax.position.set((x0 + x1) / 2, AX.y, AX.z); ax.castShadow = true; scene.add(ax);
  [AX.x0 + 1.3, WHEEL.x + 2.25].forEach((x) => {
    const gy = groundH(x, AX.z), h = AX.y - gy;
    [-0.22, 0.22].forEach((dz) => { const p = new THREE.Mesh(new THREE.BoxGeometry(0.16, h + 0.25, 0.16), darkWoodMat); p.position.set(x, gy + (h + 0.25) / 2 - 0.1, AX.z + dz); p.castShadow = true; scene.add(p); });
    const blk = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.6), darkWoodMat); blk.position.set(x, AX.y - 0.17, AX.z); scene.add(blk);
  });
  return spin;
})();

/* =====================================================================
   The workshop around the furnace
   ===================================================================== */
const moundH = (table) => (r) => piecewise(table, r);
function mound(table, segs, color, mat) {
  const prof = table.map(([r, y]) => [r, y]); prof.push([table[table.length - 1][0], -0.1], [0, -0.1]);
  const g = latheSolid(prof, segs); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), d = 1 + 0.1 * fbm3(x * 0.9, y * 1.5, z * 0.9, 3); p.setXYZ(i, x * d, y, z * d); }
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat || new THREE.MeshStandardMaterial({ color, roughness: 1, map: groundDetail }));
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
const oreGeo = makeLumpGeo(0, 0.35, 5), oreMat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.05, flatShading: true });
const oreColor = (c) => c.set('#5e2618').lerp(C(rand() < 0.5 ? '#7e3c22' : '#2e1a14'), rand());
const limeColor = (c) => c.set('#b9b4aa').lerp(C(rand() < 0.5 ? '#d9d5cc' : '#8f8a80'), rand());
const gyAt = (s) => groundH(s.x, s.z);

/* baskets of bamboo, carried in pairs on shoulder poles */
const basketGeo = new THREE.LatheGeometry([[0.001, 0], [0.17, 0], [0.19, 0.03], [0.23, 0.17], [0.25, 0.31], [0.255, 0.33]].map(([r, y]) => new THREE.Vector2(r, y)), 28);
const basketMat = new THREE.MeshStandardMaterial({ map: wickerTex, roughness: 0.9, side: THREE.DoubleSide }); wickerTex.repeat.set(6, 2);
const rimMat = new THREE.MeshStandardMaterial({ color: C('#7a6238'), roughness: 0.9 });
function makeBasket(fill) {
  const g = new THREE.Group();
  const b = new THREE.Mesh(basketGeo, basketMat); b.castShadow = b.receiveShadow = true; g.add(b);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.255, 0.014, 6, 28), rimMat); rim.rotation.x = Math.PI / 2; rim.position.y = 0.33; g.add(rim);
  const arch = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.01, 5, 20, Math.PI), rimMat); arch.position.y = 0.33; g.add(arch);
  if (fill) {
    const geo = fill === 'char' ? pieceGeo : oreGeo, mat = fill === 'char' ? charcoalMat : oreMat, col = fill === 'char' ? charColor : fill === 'lime' ? limeColor : oreColor;
    const n = fill === 'char' ? 30 : 46, inst = new THREE.InstancedMesh(geo, mat, n);
    scatterOn(inst, n, (r) => 0.3 + 0.05 * (1 - r / 0.21), 0.21, fill === 'char' ? 0.045 : 0.03, fill === 'char' ? 0.07 : 0.05, 1, col, V3(0, 0, 0)); g.add(inst);
  }
  return g;
}
function placeLoad(x, z, yaw, fills, y) {
  const grp = new THREE.Group(); grp.position.set(x, y ?? groundH(x, z), z); grp.rotation.y = yaw; scene.add(grp);
  fills.forEach((f, i) => { const b = makeBasket(f); b.position.x = (i - 0.5) * 1.5; grp.add(b); });
  if (fills.length === 2) { const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, 1.85, 8), woodMat); pole.rotation.z = Math.PI / 2 + 0.06; pole.position.set(0, 0.42, 0.02); pole.castShadow = true; grp.add(pole); }
  return grp;
}
placeLoad(-0.62, -5.6, 0.06, ['ore', 'ore'], rampY(-5.6) + 0.03);
placeLoad(0.5, -9.7, -0.05, ['char', 'char'], rampY(-9.7) + 0.03);
placeLoad(2.6, -14.4, 1.2, ['lime', 'ore']);
placeLoad(-2.6, -15.0, -0.8, ['char', null]);
placeLoad(5.3, -4.3, 0.6, ['ore', 'char']);
placeLoad(-5.4, -4.6, -0.4, ['char', 'char']);
// the basket that gets tipped into the throat while charging
const tipBasket = makeBasket('char'); scene.add(tipBasket);
const TIPB = { p: V3(0.45, rampY(-2.7) + 0.02, -2.75), yaw: 0.35 };
tipBasket.position.copy(TIPB.p); tipBasket.rotation.y = TIPB.yaw;

/* ore yard: raw hematite, stone anvils, a sieve and the broken ore */
(() => {
  const s = SITES.ore, gy = gyAt(s), tbl = [[0, 0.95], [0.6, 0.85], [1.2, 0.55], [1.7, 0.2], [1.95, 0.02]];
  const m = mound(tbl, 40, C('#4a2216')); m.position.set(s.x, gy, s.z); m.scale.set(1, 1, 0.85); scene.add(m);
  const inst = new THREE.InstancedMesh(oreGeo, oreMat, 520);
  scatterOn(inst, 520, (r) => moundH(tbl)(r), 1.85, 0.08, 0.2, 0.8, oreColor, V3(s.x, gy, s.z), 0.85); scene.add(inst);
  // broken, sieved ore ready for the furnace
  const b = { x: s.x - 2.3, z: s.z - 1.9 }, by = gyAt(b), t2 = [[0, 0.5], [0.5, 0.42], [0.9, 0.22], [1.25, 0.02]];
  const m2 = mound(t2, 36, C('#3e1c12')); m2.position.set(b.x, by, b.z); scene.add(m2);
  const small = new THREE.InstancedMesh(oreGeo, oreMat, 900);
  scatterOn(small, 900, (r) => moundH(t2)(r), 1.2, 0.025, 0.045, 0.8, oreColor, V3(b.x, by, b.z)); scene.add(small);
  // fines sifted out
  const f = { x: s.x + 1.6, z: s.z + 2.2 }, m3 = mound([[0, 0.18], [0.4, 0.12], [0.7, 0.02]], 28, C('#5a2a1c')); m3.position.set(f.x, gyAt(f), f.z); scene.add(m3);
  // anvil stones with hammer stones
  const stoneMat = new THREE.MeshStandardMaterial({ color: C('#6e6860'), roughness: 0.9, flatShading: true });
  [[-1.4, 2.0, 0.3], [-0.1, 2.5, -0.4], [1.1, 1.5, 1.0]].forEach(([dx, dz, rot], i) => {
    const x = s.x + dx, z = s.z + dz, y = groundH(x, z);
    const slab = new THREE.Mesh(makeLumpGeo(2, 0.14, 12 + i, [1, 0.38, 0.85]), stoneMat); slab.scale.setScalar(0.42); slab.position.set(x, y + 0.04, z); slab.rotation.y = rot; slab.castShadow = slab.receiveShadow = true; scene.add(slab);
    const hs = new THREE.Mesh(makeLumpGeo(2, 0.12, 20 + i), stoneMat); hs.scale.set(0.1, 0.085, 0.12); hs.position.set(x + 0.15, y + 0.22, z - 0.06); hs.castShadow = true; scene.add(hs);
    const bits = new THREE.InstancedMesh(oreGeo, oreMat, 40);
    scatterOn(bits, 40, () => 0.18, 0.28, 0.012, 0.025, 0.8, oreColor, V3(x, y, z)); scene.add(bits);
  });
  // a round bamboo sieve
  const sv = { x: s.x + 2.3, z: s.z + 1.2 }, sy = gyAt(sv);
  const sieve = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.03, 32), new THREE.MeshStandardMaterial({ map: wickerTex, roughness: 0.9 }));
  sieve.position.set(sv.x, sy + 0.09, sv.z); sieve.rotation.set(0.25, 0, 0.1); sieve.castShadow = true; scene.add(sieve);
  const sr = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.03, 8, 32), rimMat); sr.rotation.set(Math.PI / 2 + 0.25, 0, 0.1); sr.position.copy(sieve.position); scene.add(sr);
})();

/* limestone, the flux */
(() => {
  const s = SITES.lime, gy = gyAt(s), tbl = [[0, 0.6], [0.5, 0.52], [1.0, 0.28], [1.3, 0.02]];
  const m = mound(tbl, 36, C('#9c968c')); m.position.set(s.x, gy, s.z); scene.add(m);
  const inst = new THREE.InstancedMesh(oreGeo, new THREE.MeshStandardMaterial({ roughness: 0.75, flatShading: true }), 380);
  scatterOn(inst, 380, (r) => moundH(tbl)(r), 1.25, 0.05, 0.13, 0.85, limeColor, V3(s.x, gy, s.z)); scene.add(inst);
})();

/* charcoal store under a tiled roof */
(() => {
  const s = SITES.shed, gy = gyAt(s), tbl = [[0, 1.25], [0.8, 1.12], [1.5, 0.75], [2.1, 0.25], [2.35, 0.02]];
  const m = mound(tbl, 44, C('#141211')); m.position.set(s.x, gy, s.z); m.scale.set(1.15, 1, 0.85); scene.add(m);
  const inst = new THREE.InstancedMesh(pieceGeo, charcoalMat, 1300);
  scatterOn(inst, 1300, (r) => moundH(tbl)(r), 2.2, 0.08, 0.16, 1, charColor, V3(s.x, gy, s.z), 0.85);
  for (let i = 0; i < 1300; i++) { const m4 = new THREE.Matrix4(); inst.getMatrixAt(i, m4); const P = V3().setFromMatrixPosition(m4); P.x = s.x + (P.x - s.x) * 1.15; m4.setPosition(P); inst.setMatrixAt(i, m4); }
  scene.add(inst);
  const postG = new THREE.CylinderGeometry(0.1, 0.12, 3.3, 8), baseG = new THREE.CylinderGeometry(0.2, 0.24, 0.16, 8), stone = new THREE.MeshStandardMaterial({ color: C('#7d766c'), roughness: 0.9 });
  for (const dx of [-3.0, 0, 3.0]) for (const dz of [-2.2, 2.2]) {
    const x = s.x + dx, z = s.z + dz, y = groundH(x, z);
    const p = new THREE.Mesh(postG, darkWoodMat); p.position.set(x, y + 1.65 + 0.08, z); p.castShadow = true; scene.add(p);
    const b = new THREE.Mesh(baseG, stone); b.position.set(x, y + 0.06, z); scene.add(b);
  }
  const beamG = new THREE.BoxGeometry(6.6, 0.18, 0.2);
  [-2.2, 2.2].forEach((dz) => { const b = new THREE.Mesh(beamG, darkWoodMat); b.position.set(s.x, gy + 3.35, s.z + dz); b.castShadow = true; scene.add(b); });
  const roof = hipRoof(7.8, 6.2, 1.75); roof.position.set(s.x, gy + 3.42, s.z); scene.add(roof);
})();

/* =====================================================================
   The casting bed: a runner from the tap hole feeds rows of open molds
   ===================================================================== */
function ribbon(points, width, lift, nSeg) {
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal'), pos = [], uvs = [], idx = [], up = V3(0, 1, 0), side = V3(), T = V3(), P = V3();
  for (let i = 0; i <= nSeg; i++) {
    const t = i / nSeg; curve.getPointAt(t, P); curve.getTangentAt(t, T); side.crossVectors(T, up).normalize();
    const w = width(t);
    for (let j = 0; j < 3; j++) { const o = (j - 1) * w * 0.5; pos.push(P.x + side.x * o, P.y + lift + (j === 1 ? 0.008 : 0), P.z + side.z * o); uvs.push(t, j / 2); }
    if (i < nSeg) { const b = i * 3; idx.push(b, b + 3, b + 1, b + 1, b + 3, b + 4, b + 1, b + 4, b + 2, b + 2, b + 4, b + 5); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aFlow', new THREE.Float32BufferAttribute(uvs, 2)); g.setIndex(idx); g.computeVertexNormals();
  if (g.attributes.normal.getY(0) < 0) { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const t2 = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t2; } g.computeVertexNormals(); }
  return g;
}
// the platform's surface, from its profile (radius along x -> height)
const PLINTH_T = [[0, 0.5], [3.3, 0.5], [3.62, 0.488], [3.85, 0.43], [3.97, 0.26], [4.0, 0.0]];
const surfAt = (x, z) => { const e = Math.hypot(x / 4.0, z / 4.66); let h = groundH(x, z); if (e < 1) h = Math.max(h, piecewise(PLINTH_T, e * 4.0)); return h; };
// runners on the platform are cut away with it, so they never float over the open cut
const RUN_PLANES = [cutPlane, new THREE.Plane(V3(0, 0, 1), -4.75)];
const hAt = (x, z) => { let m = -1; for (const [dx, dz] of [[0, 0], [0.04, 0], [-0.04, 0], [0, 0.04], [0, -0.04]]) m = Math.max(m, surfAt(x + dx, z + dz)); return m; };
const TAP_OUT = V3(0, FY + TAP.a.y - 0.03, TAP.b.z + 0.06);
const IRON_FLOW = (() => {
  const pts = [TAP_OUT.clone(), V3(0, FY + 0.02, 3.75)];
  for (let z = 3.95; z < 10.5; z += 0.1) { const x = 0.03 * Math.sin(z * 1.3); pts.push(V3(x, hAt(x, z) + 0.012, z)); }
  return pts;
})();
const SLAG_OUT = V3(SLAGH.a.x, FY + SLAGH.a.y - 0.02, SLAGH.b.z + 0.05);
const SLAG_FLOW = (() => {
  const pts = [SLAG_OUT.clone(), V3(-0.82, FY + 0.02, 3.62)], A = V3(-0.95, 0, 3.7), B = V3(SITES.slagPit.x + 0.35, 0, SITES.slagPit.z - 0.25);
  for (let t = 0.05; t <= 1.0001; t += 0.03) { const x = lerp(A.x, B.x, t) + 0.12 * Math.sin(t * 7), z = lerp(A.z, B.z, t); pts.push(V3(x, hAt(x, z) + 0.014, z)); }
  return pts;
})();
const IRONU = { uFront: { value: 0 }, uFlowHeat: { value: 0 } }, SLAGU = { uFront: { value: 0 }, uFlowHeat: { value: 0 } };
function lavaMat(U, key, hot, planes = RUN_PLANES) {
  return patchMat(new THREE.MeshStandardMaterial({ color: C(hot ? '#24201d' : '#1a1210'), roughness: hot ? 0.45 : 0.35, metalness: hot ? 0.4 : 0.1 }), {
    planes: planes || undefined, clip: !!planes, key, uniforms: U, cap: 'diffuseColor.rgb *= 0.6;', vPars: 'attribute vec2 aFlow; varying vec2 vFlow;', vMain: 'vFlow = aFlow;',
    fPars: 'uniform float uFront; uniform float uFlowHeat; varying vec2 vFlow;',
    discard: 'if (vFlow.x > uFront) discard;',
    emissive: /* glsl */`{
      float n = bFbm(vec3(vFlow.x * 30.0 - uTime * 1.8, vFlow.y * 3.0, 0.0));
      float crust = smoothstep(0.55, 0.78, bFbm(vec3(vFlow.x * 14.0 - uTime * 0.4, vFlow.y * 4.0, 5.0)));
      float edge = smoothstep(0.0, 0.35, vFlow.y) * smoothstep(1.0, 0.65, vFlow.y);
      float h = uFlowHeat * (${hot ? '0.84 + 0.16 * n' : '0.62 + 0.3 * n'}) * (1.0 - ${hot ? '0.2' : '0.45'} * crust) * mix(0.6, 1.0, edge) * smoothstep(uFront, uFront - 0.02, vFlow.x);
      totalEmissiveRadiance += heatRamp(h * ${hot ? '1.0' : '0.8'}) * h * ${hot ? '3.4' : '2.2'};
    }`,
  });
}
const ironFlowMat = lavaMat(IRONU, 'ironflow', true), slagFlowMat = lavaMat(SLAGU, 'slagflow', false);
const ironRunner = new THREE.Mesh(ribbon(IRON_FLOW.slice(1), (t) => 0.1 + 0.015 * Math.sin(t * 40), 0.004, 160), ironFlowMat); scene.add(ironRunner);
const slagRunner = new THREE.Mesh(ribbon(SLAG_FLOW.slice(1), (t) => 0.1 + 0.06 * t + 0.02 * Math.sin(t * 23), 0.004, 110), slagFlowMat); scene.add(slagRunner);
function spoutTube(a, b, U, mat) {
  const curve = new THREE.CatmullRomCurve3([a.clone().add(V3(0, 0, -0.25)), a, b.clone().add(V3(0, 0.01, 0))]);
  const g = new THREE.TubeGeometry(curve, 16, 0.03, 8); const n = g.attributes.position.count, at = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { at[i * 2] = 0; at[i * 2 + 1] = 0.5; }
  g.setAttribute('aFlow', new THREE.BufferAttribute(at, 2));
  const m = new THREE.Mesh(g, mat); m.visible = false; scene.add(m); return m;
}
const ironSpout = spoutTube(TAP_OUT, IRON_FLOW[1], IRONU, ironFlowMat);
const slagSpout = spoutTube(SLAG_OUT, SLAG_FLOW[1], SLAGU, slagFlowMat);
// banks of sand and clay along both runners
[[IRON_FLOW, 0.085, 0.82, '#8f7a5c'], [SLAG_FLOW, 0.12, 0.9, '#6e5340']].forEach(([FL, w0, tEnd, col]) => {
  const curve = new THREE.CatmullRomCurve3(FL.slice(1), false, 'centripetal'), T = V3(), P = V3(), side = V3(), up = V3(0, 1, 0);
  [-1, 1].forEach((sgn) => {
    const pts = [];
    for (let i = 0; i <= 50; i++) { const t = i / 50 * tEnd; curve.getPointAt(t, P); curve.getTangentAt(t, T); side.crossVectors(T, up).normalize(); const x = P.x + side.x * w0 * sgn, z = P.z + side.z * w0 * sgn; pts.push(V3(x, hAt(x, z) + 0.008, z)); }
    const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 80, 0.03, 6); g.scale(1, 1, 1);
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: C(col), roughness: 1, map: groundDetail, clippingPlanes: RUN_PLANES, clipIntersection: true }));
    m.castShadow = m.receiveShadow = true; scene.add(m);
  });
});
// the molds: shallow troughs in the sand on both sides of the runner
const MOLDS = [];
for (let k = 0; k < 8; k++) for (const sd of [-1, 1]) MOLDS.push({ z: 5.5 + k * 0.64, sd });
const MOLDU = { uMoldF: { value: new Array(16).fill(0) }, uMoldH: { value: new Array(16).fill(0) } };
const ironRunnerLen = (() => { const c = new THREE.CatmullRomCurve3(IRON_FLOW.slice(1), false, 'centripetal'); return c; })();
MOLDS.forEach((m) => { // where along the runner each branch starts
  let best = 0, bd = 1e9; const P = V3();
  for (let i = 0; i <= 400; i++) { ironRunnerLen.getPointAt(i / 400, P); const d = Math.abs(P.z - m.z); if (d < bd) { bd = d; best = i / 400; } }
  m.f = best; m.fill = 0; m.heat = 0;
});
(() => {
  const pos = [], idxA = [], ia = [], frames = [];
  MOLDS.forEach((m, k) => {
    const y = 0.025, x0 = m.sd * 0.07, x1 = m.sd * 0.32, x2 = m.sd * 1.3, z = m.z;
    const quad = (xa, xb, hw) => { const b = pos.length / 3; [[xa, -hw], [xb, -hw], [xb, hw], [xa, hw]].forEach(([x, dz]) => { pos.push(x, y, z + dz); ia.push(k); }); idxA.push(b, b + 2, b + 1, b, b + 3, b + 2); };
    quad(x0, x1, 0.045); quad(x1, x2, 0.19);
    // sand ridges around the mold
    const box = (cx, cz, sx, sz) => { const g = new THREE.BoxGeometry(sx, 0.07, sz, 2, 1, 2); g.translate(cx, 0.02, cz); jitter(g, 0.008, 9); frames.push(g); };
    box((x1 + x2) / 2, z - 0.235, Math.abs(x2 - x1) + 0.1, 0.07); box((x1 + x2) / 2, z + 0.235, Math.abs(x2 - x1) + 0.1, 0.07); box(x2 + m.sd * 0.045, z, 0.07, 0.54);
  });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aMold', new THREE.Float32BufferAttribute(ia, 1)); g.setIndex(idxA); g.computeVertexNormals();
  if (g.attributes.normal.getY(0) < 0) { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const t2 = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t2; } g.computeVertexNormals(); }
  const mat = patchMat(new THREE.MeshStandardMaterial({ color: C('#3a3634'), roughness: 0.55, metalness: 0.45 }), {
    clip: false, key: 'molds', uniforms: MOLDU, vPars: 'attribute float aMold; varying float vMold;', vMain: 'vMold = aMold;',
    fPars: 'uniform float uMoldF[16]; uniform float uMoldH[16]; varying float vMold;',
    discard: '{ int k = int(vMold + 0.5); if (abs(vWPos.x) - 0.07 > uMoldF[k] * 1.3) discard; }',
    color: 'diffuseColor.rgb *= 0.75 + 0.4 * bNoise(vWPos * 14.0);',
    emissive: '{ int k = int(vMold + 0.5); float h = uMoldH[k] * (0.8 + 0.2 * bFbm(vWPos * 6.0 + vec3(0.0, uTime * 0.3, 0.0))); h *= smoothstep(uMoldF[k] * 1.3, uMoldF[k] * 1.3 - 0.06, abs(vWPos.x) - 0.07) * 0.7 + 0.3; totalEmissiveRadiance += heatRamp(h) * h * h * 3.0; }',
  });
  const plates = new THREE.Mesh(g, mat); plates.receiveShadow = true; scene.add(plates);
  const fm = new THREE.Mesh(mergeGeometries(frames), new THREE.MeshStandardMaterial({ color: C('#a08a66'), roughness: 1, map: groundDetail })); fm.castShadow = fm.receiveShadow = true; scene.add(fm);
})();
// a stack of finished pig-iron plates, stamped with the office's mark
(() => {
  const side = new THREE.MeshStandardMaterial({ color: C('#3b3230'), roughness: 0.8, metalness: 0.4 });
  const topM = new THREE.MeshStandardMaterial({ map: stampTex, roughness: 0.8, metalness: 0.35 });
  for (let i = 0; i < 6; i++) {
    const g = new THREE.BoxGeometry(0.98, 0.055, 0.38), m = new THREE.Mesh(g, [side, side, i === 5 ? topM : side, side, side, side]);
    m.position.set(2.75 + rr(-0.03, 0.03), 0.03 + i * 0.057, 8.4 + rr(-0.03, 0.03)); m.rotation.y = 0.3 + rr(-0.06, 0.06); m.castShadow = m.receiveShadow = true; scene.add(m);
  }
  // iron bars for opening the tap hole, and water jars
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 2.4, 6), ironMat); bar.position.set(1.6, 0.06, 5.0); bar.rotation.set(Math.PI / 2, 0, 0.35); bar.castShadow = true; scene.add(bar);
  const jarG = new THREE.LatheGeometry([[0.001, 0], [0.14, 0], [0.24, 0.12], [0.27, 0.3], [0.2, 0.52], [0.13, 0.58], [0.15, 0.63]].map(([r, y]) => new THREE.Vector2(r, y)), 24);
  const jarM = patchMat(new THREE.MeshStandardMaterial({ color: C('#7a5a42'), roughness: 0.85, side: THREE.DoubleSide }), { clip: false, key: 'pot', color: 'diffuseColor.rgb *= 0.8 + 0.35 * bNoise(vWPos * 20.0);' });
  [[3.2, 5.6], [3.55, 5.95], [-2.9, 9.8]].forEach(([x, z]) => { const j = new THREE.Mesh(jarG, jarM); j.position.set(x, groundH(x, z), z); j.castShadow = true; scene.add(j); });
})();

/* slag: a pit where it freezes, and the heap */
const slagGlassMat = new THREE.MeshStandardMaterial({ roughness: 0.22, metalness: 0.15, flatShading: true });
const slagColor = (c) => c.set('#2a302d').lerp(C(rand() < 0.3 ? '#3f5a4c' : rand() < 0.3 ? '#4b4f5e' : '#151716'), rand());
(() => {
  const s = SITES.slag, gy = gyAt(s), tbl = [[0, 1.1], [0.8, 0.95], [1.6, 0.55], [2.3, 0.15], [2.6, 0.0]];
  const m = mound(tbl, 44, C('#202322')); m.position.set(s.x, gy, s.z); m.scale.set(1, 1, 0.8); scene.add(m);
  const g = makeLumpGeo(1, 0.45, 15, [1, 0.7, 1]), inst = new THREE.InstancedMesh(g, slagGlassMat, 520);
  scatterOn(inst, 520, (r) => moundH(tbl)(r), 2.5, 0.06, 0.18, 0.7, slagColor, V3(s.x, gy, s.z), 0.8); scene.add(inst);
  const p = SITES.slagPit, cake = new THREE.Mesh(makeLumpGeo(3, 0.25, 16, [1, 0.16, 1]), new THREE.MeshStandardMaterial({ color: C('#1f2422'), roughness: 0.25, metalness: 0.2 }));
  cake.scale.setScalar(0.72); cake.position.set(p.x, gyAt(p) + 0.04, p.z); cake.receiveShadow = true; scene.add(cake);
})();
const POOLU = { uPool: { value: 0 } };
const slagPool = (() => {
  const p = SITES.slagPit;
  const mat = patchMat(new THREE.MeshStandardMaterial({ color: C('#1a1210'), roughness: 0.3, metalness: 0.1 }), {
    clip: false, key: 'pool', uniforms: Object.assign({}, POOLU, SLAGU), fPars: 'uniform float uPool; uniform float uFlowHeat;',
    discard: `if (length(vWPos.xz - vec2(${f4(p.x)}, ${f4(p.z)})) > 0.66 * uPool) discard;`,
    emissive: '{ float n = bFbm(vWPos * 5.0 + vec3(uTime * 0.1, 0.0, -uTime * 0.07)); float crust = smoothstep(0.5, 0.75, bFbm(vWPos * 3.0 - vec3(0.0, 0.0, uTime * 0.04))); float h = uFlowHeat * (0.6 + 0.4 * n) * (1.0 - 0.6 * crust); totalEmissiveRadiance += heatRamp(h * 0.8) * h * 1.9; }',
  });
  const m = new THREE.Mesh(new THREE.CircleGeometry(0.68, 40), mat); m.rotation.x = -Math.PI / 2; m.position.set(p.x, gyAt(p) + 0.17, p.z); scene.add(m); return m;
})();

/* =====================================================================
   The foundry: a cupola for remelting pig iron, molds and finished tools
   ===================================================================== */
const CUP = { x: SITES.foundry.x, z: SITES.foundry.z, rIn: 0.75, rOut: 1.0, h: 3.5 };
CUP.gy = gyAt(CUP);
const CUPU = { uCupHeat: { value: 0.5 } };
const cupolaMat = patchMat(new THREE.MeshStandardMaterial({ color: C('#8c7257'), roughness: 0.92 }), {
  clip: false, key: 'cupola', uniforms: Object.assign({ uDetail: { value: clayDetail } }, CUPU), ...WN_V,
  fPars: TRIPLANAR_GLSL + 'uniform float uCupHeat;',
  color: /* glsl */`{
    float dtl = triD(vWPos, vWN, 1.6); diffuseColor.rgb *= mix(0.7, 1.18, dtl);
    vec2 cq = vec2(atan(vWPos.z - ${f4(CUP.z)}, vWPos.x - ${f4(CUP.x)}) * 1.0 / 0.32, vWPos.y / 0.11);
    float row = floor(cq.y); cq.x += mod(row, 2.0) * 0.5; vec2 fq = fract(cq);
    float mortar = max(smoothstep(0.06, 0.0, fq.y), smoothstep(0.05, 0.0, min(fq.x, 1.0 - fq.x)));
    float flake = smoothstep(0.52, 0.62, bFbm(vWPos * 1.4 + 3.0)) * step(0.5, length(vWPos.xz - vec2(${f4(CUP.x)}, ${f4(CUP.z)})) - ${f4(CUP.rIn + 0.05)});
    vec3 brick = vec3(0.42, 0.33, 0.28) * (0.85 + 0.3 * bHash(vec3(floor(cq), 4.0))) * (1.0 - 0.5 * mortar);
    diffuseColor.rgb = mix(diffuseColor.rgb, brick, flake);
    float r = length(vWPos.xz - vec2(${f4(CUP.x)}, ${f4(CUP.z)}));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.08, 0.07, 0.065), smoothstep(${f4(CUP.gy + CUP.h - 0.9)}, ${f4(CUP.gy + CUP.h)}, vWPos.y) * 0.8 + smoothstep(${f4(CUP.rIn + 0.12)}, ${f4(CUP.rIn)}, r) * 0.6);
  }`,
  emissive: /* glsl */`{ float r = length(vWPos.xz - vec2(${f4(CUP.x)}, ${f4(CUP.z)}));
    float h = smoothstep(${f4(CUP.rIn + 0.06)}, ${f4(CUP.rIn)}, r) * uCupHeat * (0.55 + 0.45 * smoothstep(${f4(CUP.gy + CUP.h)}, ${f4(CUP.gy + 0.6)}, vWPos.y));
    totalEmissiveRadiance += heatRamp(h) * h * h * 2.0 * (0.85 + 0.3 * bNoise(vWPos * 4.0 + uTime)); }`,
});
const cupola = (() => {
  const grp = new THREE.Group(); grp.position.set(CUP.x, CUP.gy, CUP.z); scene.add(grp);
  const { rIn, rOut, h } = CUP;
  const prof = [[rIn, 0.3], [rIn, h - 0.05], [rIn + 0.05, h], [rOut - 0.04, h], [rOut - 0.05, h - 0.05], [rOut - 0.02, h * 0.5], [rOut, 0.35], [rOut + 0.02, 0.17], [0.0, 0.17]];
  const g = latheSolid(prof, 48); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), r = Math.hypot(x, z); if (r > rIn + 0.04) { const d = 1 + 0.012 * n3(x * 3, y * 3, z * 3); p.setXYZ(i, x * d, y, z * d); } }
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, cupolaMat); m.castShadow = m.receiveShadow = true; grp.add(m);
  // the hollow base: the cupola stands on a ring of cylindrical bricks
  const brickMat = new THREE.MeshStandardMaterial({ color: C('#6e5442'), roughness: 0.9 });
  for (let k = 0; k < 13; k++) { const a = k / 13 * TAU, b = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.11, 0.17, 10), brickMat); b.position.set(Math.cos(a) * 0.82, 0.085, Math.sin(a) * 0.82); b.castShadow = true; grp.add(b); }
  // tap spout at the front
  const sp = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.08, 0.42), cupolaMat); sp.position.set(0, 0.42, rOut + 0.14); sp.rotation.x = 0.25; sp.castShadow = true; grp.add(sp);
  // glowing charge at the top
  const top = new THREE.Mesh(new THREE.CircleGeometry(rIn - 0.01, 28), patchMat(new THREE.MeshStandardMaterial({ color: C('#1c1714'), roughness: 0.9 }), {
    clip: false, key: 'cuptop', uniforms: CUPU, fPars: 'uniform float uCupHeat;',
    emissive: '{ vec2 cid; vec3 vo = bVor(vWPos.xz / 0.1, cid); float gap = smoothstep(0.12, 0.02, vo.y); float f = bFbm(vec3(vWPos.xz * 3.0, uTime * 0.8)); totalEmissiveRadiance += heatRamp(0.5 + 0.3 * f) * (gap * 1.2 + 0.15) * (0.4 + f) * uCupHeat; }',
  }));
  top.rotation.x = -Math.PI / 2; top.position.y = h - 0.4; grp.add(top);
  return grp;
})();
// the cupola's bellows; its air pipe climbs over the hot top to warm the blast
const cupBel = (() => {
  const base = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.4, 0.95, 6, 1, 4), benchMat); base.position.set(CUP.x - 2.3, CUP.gy + 0.18, CUP.z); base.castShadow = base.receiveShadow = true; scene.add(base);
  const holder = new THREE.Group(); holder.position.set(CUP.x - 1.62, CUP.gy + 0.38, CUP.z); holder.rotation.y = Math.PI; holder.scale.setScalar(0.55); scene.add(holder);
  const b = new WedgeBellows(holder);
  // a handle standing on the lid, for the worker who pumps it
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.0, 8), woodMat); handle.position.set(BEL.L - 0.12, 1.06, 0); handle.castShadow = true; b.lid.add(handle);
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.1, 8), woodMat); grip.rotation.x = Math.PI / 2; grip.position.set(BEL.L - 0.12, 2.0, 0); b.lid.add(grip);
  holder.updateMatrixWorld(true);
  const tip = holder.localToWorld(V3(-0.5, 0.06 + BEL.h0 / 2, 0));
  const X = CUP.x, Y = CUP.gy, Z = CUP.z, ro = CUP.rOut;
  const curve = new THREE.CatmullRomCurve3([tip, V3(X - ro - 0.3, Y + 0.5, Z), V3(X - ro - 0.17, Y + 1.6, Z), V3(X - ro - 0.15, Y + CUP.h - 0.2, Z), V3(X - 0.6, Y + CUP.h + 0.45, Z), V3(X + 0.6, Y + CUP.h + 0.45, Z), V3(X + ro + 0.15, Y + CUP.h - 0.2, Z), V3(X + ro + 0.17, Y + 1.4, Z), V3(X + ro + 0.12, Y + 0.68, Z), V3(X + ro - 0.12, Y + 0.6, Z)], false, 'centripetal');
  const pm = new THREE.Mesh(new THREE.TubeGeometry(curve, 120, 0.075, 12), patchMat(new THREE.MeshStandardMaterial({ color: C('#8a6a4e'), roughness: 0.9 }), {
    clip: false, key: 'cuppipe', uniforms: CUPU, fPars: 'uniform float uCupHeat;', color: 'diffuseColor.rgb *= 0.8 + 0.35 * bNoise(vWPos * 12.0); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.1), smoothstep(' + f4(CUP.gy + CUP.h - 0.3) + ', ' + f4(CUP.gy + CUP.h + 0.3) + ', vWPos.y) * 0.7);',
    emissive: '{ float h = smoothstep(' + f4(CUP.gy + CUP.h + 0.1) + ', ' + f4(CUP.gy + CUP.h + 0.45) + ', vWPos.y) * 0.35 * uCupHeat; totalEmissiveRadiance += heatRamp(h) * h * 2.0; }',
  }));
  pm.castShadow = true; scene.add(pm);
  return { b, holder };
})();
// stacks of clay molds (many small castings poured at once) and the pour from the spout
const STACKS = [[-0.45, 1.75], [0.3, 1.85], [-0.05, 2.4], [0.75, 2.45]].map(([dx, dz]) => V3(CUP.x + dx, groundH(CUP.x + dx, CUP.z + dz), CUP.z + dz));
const SPRUEU = { uSprue: { value: 0 } };
(() => {
  const discG = new THREE.CylinderGeometry(0.19, 0.19, 0.055, 20), clayM = new THREE.MeshStandardMaterial({ color: C('#a07c5c'), roughness: 0.95 });
  STACKS.forEach((P, i) => {
    const n = 8 + (i % 2) * 2;
    for (let k = 0; k < n; k++) { const d = new THREE.Mesh(discG, clayM); d.position.set(P.x, P.y + 0.03 + k * 0.058, P.z); d.rotation.y = rand(); d.castShadow = d.receiveShadow = true; scene.add(d); }
    P.top = P.y + n * 0.058 + 0.02;
  });
  const cupM = patchMat(new THREE.MeshStandardMaterial({ color: C('#2a1d16'), roughness: 0.8 }), {
    clip: false, key: 'sprue', uniforms: SPRUEU, fPars: 'uniform float uSprue;',
    emissive: '{ float h = uSprue * (0.8 + 0.2 * bNoise(vWPos * 20.0 + uTime)); totalEmissiveRadiance += heatRamp(h) * h * 2.6; }',
  });
  const s0 = STACKS[0], cupG = new THREE.CylinderGeometry(0.075, 0.04, 0.08, 14);
  const cup = new THREE.Mesh(cupG, cupM); cup.position.set(s0.x, s0.top + 0.02, s0.z); scene.add(cup);
})();
const CUP_SPOUT = V3(CUP.x, CUP.gy + 0.42 - 0.05, CUP.z + CUP.rOut + 0.34);
const CUPU2 = { uFront: { value: 0 }, uFlowHeat: { value: 0 } };
const pourMat = lavaMat(CUPU2, 'pour', true, null);
const cupPour = (() => {
  const s0 = STACKS[0], a = CUP_SPOUT, b = V3(s0.x, s0.top + 0.04, s0.z), d = V3(b.x - a.x, 0, b.z - a.z);
  const curve = new THREE.CatmullRomCurve3([a, a.clone().addScaledVector(d, 0.3).add(V3(0, -0.03, 0)), a.clone().addScaledVector(d, 0.72).add(V3(0, -(a.y - b.y) * 0.42, 0)), b], false, 'centripetal');
  const g = new THREE.TubeGeometry(curve, 24, 0.022, 8), n = g.attributes.position.count, at = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { at[i * 2] = Math.floor(i / 9) / 24 * 0.98; at[i * 2 + 1] = 0.5; }
  g.setAttribute('aFlow', new THREE.BufferAttribute(at, 2));
  const m = new THREE.Mesh(g, pourMat); scene.add(m); return m;
})();
// finished castings laid out on a mat: ploughshares, hoes, spades, sickles and a cauldron
(() => {
  const P = { x: SITES.foundry.x + 0.6, z: SITES.foundry.z - 2.6 }, y = gyAt(P);
  const mat = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.9), new THREE.MeshStandardMaterial({ map: wickerTex, color: C('#c9b48a'), roughness: 1 }));
  mat.rotation.x = -Math.PI / 2; mat.rotation.z = 0.15; mat.position.set(P.x, y + 0.012, P.z); mat.receiveShadow = true; scene.add(mat);
  const castM = new THREE.MeshStandardMaterial({ color: C('#403936'), roughness: 0.65, metalness: 0.55 });
  const put = (g, x, z, ry, lift = 0) => { const m = new THREE.Mesh(g, castM); m.position.set(P.x + x, y + 0.02 + lift, P.z + z); m.rotation.y = ry + 0.15; m.castShadow = m.receiveShadow = true; scene.add(m); };
  // V-shaped ploughshare caps
  const share = new THREE.Shape(); share.moveTo(0, 0.32); share.lineTo(0.2, -0.05); share.lineTo(0.12, -0.08); share.lineTo(0, 0.12); share.lineTo(-0.12, -0.08); share.lineTo(-0.2, -0.05); share.closePath();
  const shareG = new THREE.ExtrudeGeometry(share, { depth: 0.025, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 1 }); shareG.rotateX(-Math.PI / 2);
  [-0.85, -0.4, 0.05].forEach((x, i) => put(shareG, x, -0.45, 0.1 * i));
  // hoes and spades (blades with a socket)
  const hoe = (w, h) => { const g1 = new THREE.BoxGeometry(w, 0.02, h); const g2 = new THREE.BoxGeometry(w * 0.45, 0.05, 0.08); g2.translate(0, 0.015, -h / 2 + 0.03); return mergeGeometries([g1, g2]); };
  [[0.5, -0.4, hoe(0.2, 0.26)], [0.85, -0.35, hoe(0.2, 0.26)], [-0.8, 0.25, hoe(0.17, 0.32)], [-0.45, 0.3, hoe(0.17, 0.32)]].forEach(([x, z, g], i) => put(g, x, z, 0.2 * i - 0.2));
  // sickles
  const sk = new THREE.TorusGeometry(0.22, 0.018, 4, 18, Math.PI * 0.8); sk.rotateX(Math.PI / 2); sk.scale(1, 0.4, 1);
  [[0.1, 0.3], [0.25, 0.45]].forEach(([x, z]) => put(sk, x, z, 1.0));
  // a cast-iron cauldron
  const fu = new THREE.LatheGeometry([[0.001, -0.18], [0.16, -0.16], [0.27, -0.06], [0.3, 0.06], [0.27, 0.12], [0.3, 0.14], [0.33, 0.14]].map(([r, yy]) => new THREE.Vector2(r, yy)), 28);
  const cm = new THREE.Mesh(fu, new THREE.MeshStandardMaterial({ color: C('#3a3431'), roughness: 0.6, metalness: 0.5, side: THREE.DoubleSide }));
  cm.position.set(P.x + 0.75, y + 0.2, P.z + 0.35); cm.castShadow = true; scene.add(cm);
})();

/* =====================================================================
   A 20-tonne mass of iron that froze inside a failed furnace
   ===================================================================== */
const accretion = (() => {
  const s = SITES.acc, g = makeLumpGeo(3, 0.18, 44, [1.6, 0.62, 1.15]), p = g.attributes.position, cols = new Float32Array(p.count * 3), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), n = fbm3(x * 2, y * 2, z * 2, 3);
    c.set('#3a2a22').lerp(C('#7a3e22'), clamp(0.5 + n * 1.5, 0, 1)).lerp(C('#1f1b19'), sstep(0.1, 0.4, n));
    cols.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0.25 }));
  m.scale.setScalar(1.05); m.position.set(s.x, gyAt(s) - 0.05, s.z); m.rotation.y = 0.5; m.castShadow = m.receiveShadow = true; scene.add(m);
  return m;
})();

/* =====================================================================
   Fire, sparks, smoke, water and the flow of gas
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
  float n1 = bFbm(vec3(vUv.x * 2.4 + uSeed, y * 2.2 - t * 1.5, t * 0.25 + uSeed));
  float n2 = bFbm(vec3(vUv.x * 5.0 - uSeed, y * 4.6 - t * 2.4, t * 0.35));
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
// furnace gas burning as it leaves the throat, and the cupola's flame
const throatU = { uPower: { value: 1 }, uBright: { value: 1.2 } }, cupU = { uPower: { value: 0.7 }, uBright: { value: 1.2 } };
const THROAT = V3(0, FY + STOCK + 0.1, 0);
[[1.8, 2.4, 1.3, 0], [1.55, 2.1, 4.7, 1.05], [1.5, 2.0, 8.1, -1.05], [1.25, 1.7, 2.9, 0.5]].forEach(([w, h, s, y]) => flameSheet(THROAT, w, h, s, throatU, y));
const CUP_TOP = V3(CUP.x, CUP.gy + CUP.h - 0.35, CUP.z);
[[0.95, 1.3, 3.3, 0], [0.8, 1.1, 6.2, 1.2]].forEach(([w, h, s, y]) => flameSheet(CUP_TOP, w, h, s, cupU, y));

const sparks = new Particles(340, { stretch: 0.09 });
const smoke = new Particles(150, { blending: THREE.NormalBlending, map: puffTex, sort: true });
const tapSparks = new Particles(280, { stretch: 0.06 });
const airflow = new Particles(460, { stretch: 0.05 });
const drips = new Particles(160, { stretch: 0.05 });
const splash = new Particles(170, { blending: THREE.NormalBlending });
const cupSparks = new Particles(120, { stretch: 0.08 });
const cupSmoke = new Particles(60, { blending: THREE.NormalBlending, map: puffTex, sort: true });
const fumes = new Particles(80, { blending: THREE.NormalBlending, map: puffTex, sort: true });
const dust = new Particles(50, { blending: THREE.NormalBlending, map: puffTex, sort: true });
const bits = new Particles(140, { blending: THREE.NormalBlending });

const smokeCol = new THREE.Color('#4a403b'), splashCol = new THREE.Color('#c8d2d6');
let smokeAlpha = 0.5;
function sparkColor(p, k) { const f = Math.max(0, 1 - p.age / p.life); p.r = 4.2 * f * k; p.g = (0.6 + 1.6 * f * f) * f * k; p.b = 0.25 * f * f * k; }
const TH = { rx: inRx(STOCK) - 0.15, rz: inRz(STOCK) - 0.15 };
const inEll = (rx, rz) => { const a = rand() * TAU, r = Math.sqrt(rand()); return [Math.cos(a) * r * rx, Math.sin(a) * r * rz]; };
// half-width of the shaft, in the plane of the cut, at a height above the hearth floor
const xMaxAt = (ly) => inRx(ly) * Math.sqrt(Math.max(0, 1 - (CUT_Z / inRz(ly)) ** 2));
// the path of the blast from each rear bellows, through its pipe and tuyere (in the plane of the cut)
const AIR = [1, -1].map((s) => {
  const b = stations[s > 0 ? 0 : 1].bel[1], t = TUYS.find((u) => u.s === s && u.zz < 0);
  const pts = b.path.getSpacedPoints(24).map((p) => V3(s * p.x, p.y, 0));
  pts.push(V3(t.a.x, t.a.y + FY, 0), V3(t.b.x, t.b.y + FY, 0));
  const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
  return { s, pts, cum, L: cum[cum.length - 1] };
});
const IRON_CURVE = ironRunnerLen;
const sparkFloor = (x, z) => (Math.abs(x) < 3.2 && Math.abs(z) < 4.3 ? 0.5 : 0.01);

function updateEffects(dt, fire, blast, cutAmt, cz) {
  const t = SU.uTime.value, cutOn = cutAmt > 0.6;
  // sparks thrown up from the throat with each surge of the blast
  sparks.rate((8 + 70 * blast * blast) * fire, dt, () => {
    const [x, z] = inEll(TH.rx, TH.rz);
    return { x, y: FY + STOCK + 0.15, z, vx: rr(-0.6, 0.6), vy: rr(2.2, 5.0) * (0.7 + 0.5 * blast), vz: rr(-0.6, 0.6), life: rr(0.9, 2.6), size: rr(0.02, 0.038), seed: rand() * 50 };
  });
  sparks.step(dt, (p, d) => {
    p.vy += (-2.2 + 3.2 * Math.exp(-p.age * 1.4)) * d; p.vx += 0.5 * d; const dr = 1 - 0.6 * d; p.vx *= dr; p.vy *= dr; p.vz *= dr;
    p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d; sparkColor(p, 1); p.a = 0.65 + 0.35 * Math.sin(p.age * 38 + p.seed);
    return p.y > 0;
  });
  // a smoke plume drifting downwind
  smoke.rate((5 + 4 * blast) * (0.3 + 0.7 * fire), dt, () => {
    const [x, z] = inEll(TH.rx * 0.8, TH.rz * 0.8);
    return { x, y: FY + 6.3 + rand() * 0.3, z, vx: rr(0, 0.15), vy: rr(0.9, 1.4), vz: rr(-0.1, 0.1), life: rr(10, 14), size: 0.6, s0: rr(0.6, 1.0), s1: rr(4.5, 6.5), rot: rand() * TAU, vr: rr(-0.25, 0.25) };
  });
  smoke.step(dt, (p, d) => {
    const k = p.age / p.life, hgt = p.y - FY - 6.0;
    p.vx += (0.12 + 0.03 * hgt) * d; p.vy += (0.5 - p.vy) * 0.2 * d; p.vz += 0.03 * Math.sin(t * 0.4 + p.s1) * d;
    p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d; p.rot += p.vr * d; p.size = lerp(p.s0, p.s1, Math.sqrt(k));
    const warm = Math.exp(-Math.max(hgt, 0) * 0.9) * fire * 0.35;
    p.r = lerp(smokeCol.r, 0.6, warm); p.g = lerp(smokeCol.g, 0.3, warm); p.b = lerp(smokeCol.b, 0.14, warm);
    p.a = smokeAlpha * sstep(0, 0.08, k) * (1 - sstep(0.5, 1, k)) * (1 - 0.6 * cutAmt);
  });
  // sparks where the iron leaves the tap hole and along the runner
  if (S.ironOpen) tapSparks.rate(70 * S.ironHeat, dt, () => {
    let P;
    if (rand() < 0.6) P = TAP_OUT.clone().add(V3(rr(-0.04, 0.04), 0, rr(0, 0.15)));
    else P = IRON_CURVE.getPointAt(rand() * Math.max(S.ironFront, 0.01));
    const a = rand() * TAU, sp = rr(0.3, 1.6);
    return { x: P.x, y: P.y + 0.03, z: P.z, vx: Math.cos(a) * sp, vy: rr(0.8, 2.6), vz: Math.sin(a) * sp + 0.3, life: rr(0.4, 1.2), size: rr(0.012, 0.022) };
  });
  tapSparks.step(dt, (p, d) => {
    p.vy -= 7 * d; p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d;
    const fl = sparkFloor(p.x, p.z); if (p.y < fl) { p.y = fl; p.vy *= -0.3; p.vx *= 0.5; p.vz *= 0.5; }
    sparkColor(p, 1.3); p.a = 1;
  });
  // gas tracers in the plane of the cut: blue air along the pipes, then gold gas rising through the charge
  if (cutOn) airflow.rate(48, dt, () => {
    const A = AIR[rand() < 0.5 ? 0 : 1], P = A.pts[0];
    return { A, u: 0, x: P.x, y: P.y, z: cz + 0.012, jy: rr(-0.03, 0.03), vx: 0, vy: 0, vz: 0, life: 24, size: rr(0.022, 0.032), phase: 0, wob: rand() * 10 };
  });
  airflow.step(dt, (p, d) => {
    if (p.phase === 0) {
      p.u += 1.9 * d;
      if (p.u >= p.A.L) { p.phase = 1; p.vx = -p.A.s * rr(0.3, 0.7); p.vy = rr(0.15, 0.4); }
      else {
        const c = p.A.cum; let i = 1; while (c[i] < p.u) i++;
        const k = (p.u - c[i - 1]) / (c[i] - c[i - 1]), a = p.A.pts[i - 1], b = p.A.pts[i];
        const nx = lerp(a.x, b.x, k), ny = lerp(a.y, b.y, k) + p.jy * 0.6;
        if (d > 0) { p.vx = (nx - p.x) / d; p.vy = (ny - p.y) / d; }
        p.x = nx; p.y = ny;
      }
      p.r = 0.45; p.g = 0.75; p.b = 2.2; p.a = 0.9;
    }
    if (p.phase === 1) {
      const ly = p.y - FY;
      p.vy += (0.55 - p.vy) * 1.2 * d;
      p.vx += Math.sin(t * 1.7 + p.wob + p.y * 3.0) * 0.5 * d - p.x * 0.08 * d;
      const xm = xMaxAt(Math.min(ly, 5.8)) - 0.06;
      if (Math.abs(p.x) > xm) { p.x = Math.sign(p.x) * xm; p.vx *= -0.4; }
      const k = sstep(1.0, 3.5, ly);
      p.r = lerp(2.6, 1.5, k); p.g = lerp(1.3, 1.15, k); p.b = lerp(0.45, 0.4, k);
      p.a = (1 - sstep(STOCK - 0.2, STOCK + 0.5, ly)) * 0.85;
      if (ly > STOCK + 0.6) return false;
      p.x += p.vx * d; p.y += p.vy * d;
    }
    p.z = cz + 0.012; p.vz = 0;
    if (cutAmt < 0.3) p.a = 0;
  });
  // drops of iron and slag trickling down through the hot charcoal
  if (cutOn) drips.rate(14 * fire, dt, () => {
    const ly = rr(1.25, 1.95), xm = xMaxAt(ly) * 0.85, slag = rand() < 0.35;
    return { x: rr(-xm, xm), y: FY + ly, z: cz + 0.012, vx: 0, vy: -rr(0.05, 0.2), vz: 0, life: 6, size: slag ? rr(0.017, 0.025) : rr(0.022, 0.032), slag };
  });
  drips.step(dt, (p, d) => {
    p.vy = Math.max(p.vy - 2.0 * d, -1.4); p.y += p.vy * d; p.x += Math.sin(p.y * 9 + p.size * 300) * 0.05 * d;
    if (p.y - FY < SLAG_TOP + 0.02) return false;
    const f = 0.85 + 0.15 * Math.sin(p.age * 25);
    if (p.slag) { p.r = 2.2 * f; p.g = 0.75 * f; p.b = 0.18 * f; } else { p.r = 3.0 * f; p.g = 2.1 * f; p.b = 1.0 * f; }
    p.a = cutAmt < 0.3 ? 0 : 0.95; p.z = cz + 0.012; p.vz = 0;
  });
  // water thrown up by the paddles
  splash.rate(60, dt, () => ({ x: WHEEL.x + rr(-0.38, 0.38), y: STREAM.y + 0.04, z: WHEEL.z + rr(-0.9, 0.1), vx: rr(-0.3, 0.3), vy: rr(0.6, 1.8), vz: rr(-1.2, 0.2), life: rr(0.35, 0.8), size: rr(0.025, 0.05) }));
  splash.step(dt, (p, d) => { p.vy -= 9.8 * d; p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d; p.r = splashCol.r; p.g = splashCol.g; p.b = splashCol.b; p.a = 0.55 * (1 - p.age / p.life); return p.y > STREAM.y - 0.05; });
  // the cupola
  cupSparks.rate(10 + 20 * cupBel.b.blast, dt, () => { const a = rand() * TAU, r = Math.sqrt(rand()) * 0.6; return { x: CUP.x + Math.cos(a) * r, y: CUP.gy + CUP.h - 0.2, z: CUP.z + Math.sin(a) * r, vx: rr(-0.4, 0.4), vy: rr(1.5, 3.5), vz: rr(-0.4, 0.4), life: rr(0.6, 1.8), size: rr(0.015, 0.028), seed: rand() * 50 }; });
  cupSparks.step(dt, (p, d) => { p.vy += (-2.0 + 2.6 * Math.exp(-p.age * 1.5)) * d; p.vx += 0.4 * d; p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d; sparkColor(p, 1); p.a = 0.65 + 0.35 * Math.sin(p.age * 38 + p.seed); return p.y > CUP.gy; });
  cupSmoke.rate(2.5, dt, () => ({ x: CUP.x + rr(-0.3, 0.3), y: CUP.gy + CUP.h + 0.4, z: CUP.z + rr(-0.3, 0.3), vx: rr(0, 0.1), vy: rr(0.6, 0.9), vz: 0, life: rr(7, 10), size: 0.4, s0: rr(0.4, 0.6), s1: rr(2.5, 3.5), rot: rand() * TAU, vr: rr(-0.3, 0.3) }));
  cupSmoke.step(dt, (p, d) => { const k = p.age / p.life; p.vx += 0.12 * d; p.vy += (0.4 - p.vy) * 0.2 * d; p.x += p.vx * d; p.y += p.vy * d; p.rot += p.vr * d; p.size = lerp(p.s0, p.s1, Math.sqrt(k)); p.r = smokeCol.r; p.g = smokeCol.g; p.b = smokeCol.b; p.a = smokeAlpha * 0.8 * sstep(0, 0.1, k) * (1 - sstep(0.5, 1, k)); });
  // fumes over freshly filled molds
  let hot = 0; for (const m of MOLDS) if (m.heat > 0.2 && m.fill > 0.3) hot++;
  if (hot) fumes.rate(hot * 0.45, dt, () => {
    let m; do m = MOLDS[(rand() * MOLDS.length) | 0]; while (!(m.heat > 0.2 && m.fill > 0.3));
    return { x: m.sd * rr(0.4, 1.25), y: 0.08, z: m.z + rr(-0.15, 0.15), vx: rr(0, 0.05), vy: rr(0.25, 0.45), vz: 0, life: rr(3, 5), size: 0.15, s0: 0.12, s1: rr(0.6, 0.9), rot: rand() * TAU, vr: rr(-0.4, 0.4) };
  });
  fumes.step(dt, (p, d) => { const k = p.age / p.life; p.vx += 0.08 * d; p.x += p.vx * d; p.y += p.vy * d; p.rot += p.vr * d; p.size = lerp(p.s0, p.s1, Math.sqrt(k)); p.r = smokeCol.r * 1.4; p.g = smokeCol.g * 1.4; p.b = smokeCol.b * 1.4; p.a = smokeAlpha * 0.45 * sstep(0, 0.15, k) * (1 - sstep(0.4, 1, k)); });
  dust.step(dt, (p, d) => { const k = p.age / p.life; p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d; p.vx *= 1 - 1.5 * d; p.vy *= 1 - 1.5 * d; p.vz *= 1 - 1.5 * d; p.size = lerp(p.s0, p.s1, Math.sqrt(k)); p.r = 0.36; p.g = 0.28; p.b = 0.21; p.a = 0.6 * (1 - k); });
  bits.step(dt, (p, d) => { p.vy -= 9.8 * d; p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d; p.r = p.c[0]; p.g = p.c[1]; p.b = p.c[2]; p.a = 1; return p.y > FY + STOCK + 0.05; });
}
function dustBurst(pos, n = 16) {
  for (let i = 0; i < n; i++) dust.emit({ x: pos.x, y: pos.y, z: pos.z, vx: rr(-0.4, 0.4), vy: rr(0.05, 0.5), vz: rr(0.3, 1.0), life: rr(1.2, 2.2), size: 0.1, s0: 0.08, s1: rr(0.35, 0.6), rot: rand() * TAU });
}
function sparkBurst(pos, n = 40) {
  for (let i = 0; i < n; i++) { const a = rand() * Math.PI, sp = rr(0.4, 2.2); tapSparks.emit({ x: pos.x, y: pos.y, z: pos.z, vx: Math.cos(a) * sp * 0.6, vy: rr(0.4, 2.4), vz: Math.sin(a) * sp + 0.3, life: rr(0.4, 1.1), size: rr(0.012, 0.022) }); }
}

/* =====================================================================
   Content: parts of the site and the steps of the process
   ===================================================================== */
const onWall = (y, th, off = 0.15) => [(outRx(y) + off) * Math.cos(th), FY + y, (outRz(y) + off) * Math.sin(th)];
const wallMidX = (y) => (xMaxAt(y) + outRx(y) * Math.sqrt(Math.max(0, 1 - (CUT_Z / outRz(y)) ** 2))) / 2;
const TOOLS_P = { x: SITES.foundry.x + 0.6, z: SITES.foundry.z - 2.6 };
const CAM = {
  overview: { p: [20, 11, 24], t: [0, 3, -1] },
  ore: { p: [13.5, 4.8, -13], t: [5.8, 0.6, -9] },
  furnace: { p: [9.5, 5.5, 12.5], t: [0, 3.2, 0] },
  charging: { p: [6.5, 10.5, -10], t: [0, 5.6, -3.2] },
  blast: { p: [17, 5.6, 10.5], t: [8.4, 1.3, -1.4] },
  inside: { p: [2.5, 4.2, 13.6], t: [1.0, 3, -0.75] },
  tapping: { p: [6.5, 3.6, 9.5], t: [0, 0.6, 5.2] },
  casting: { p: [-3.4, 4.6, 9.4], t: [-10.2, 1.1, 2.2] },
  legacy: { p: [26, 22, 30], t: [0, 2, -3] },
};
const PARTS = {
  shaft: { name: 'Furnace shaft', at: onWall(3.2, 0.55), cam: CAM.furnace,
    text: ['Earth rammed in thin layers between boards, the way the Han built city walls, around an inner lining of clay tempered with powdered charcoal. The thick body holds the heat in and carries the weight of the charge.', 'Turn on the cross-section to see a section through the wall.'] },
  throat: { name: 'Throat', keepCut: true, at: [1.08, FY + 6.15, 1.47], cam: { p: [5.5, 11.5, 5.0], t: [0, 6.0, -0.5] },
    text: ['The opening at the top, about 1.9 by 2.7 m here, where the charge went in. Gas leaving the furnace still holds carbon monoxide, and it burns as it meets the air.'] },
  ramp: { name: 'Charging ramp', keepCut: true, at: [0, rampY(-7.5) + 0.45, -7.5], cam: CAM.charging,
    text: ['Tamped earth banked against the back of the furnace shores up the shaft and rises as a ramp to the top. At Guxingzhen the tamped earth ran out at least 9 m from the furnace walls.'] },
  tuyere: { name: 'Tuyère', at: [3.05, FY + 1.42, 0.75], cam: { p: [6.8, 2.8, 4.8], t: [2.8, 1.4, 0.3] },
    text: ['A clay pipe that carries the blast through the wall, angled down toward the hearth. This reconstruction has four, two on each long side. How many Furnace No. 1 had is not known: the iron mass found beside it preserves the position of one.'] },
  bellows: { name: 'Bellows', keepCut: true, flip: true, at: [-5.9, BENCH_TOP + 0.75, 0.75], cam: { p: [-11.5, 4.4, 5.5], t: [-5.6, 1.3, -0.2] },
    text: ['Han smelters used large leather bellows, worked in pairs so one blows while the other fills. None survive, so the form shown here, boards hinged at the nozzle and joined by leather, is a reconstruction guided by later Chinese drawings.', 'On this side the rocking beam is worked by hand. A Han stone relief from Tengzhou in Shandong shows a team of workers driving a big bellows.'] },
  wheel: { name: 'Waterwheel', keepCut: true, at: [WHEEL.x, WHEEL.y + WHEEL.R + 0.3, WHEEL.z], cam: { p: [17.5, 4.2, 5.0], t: [10.5, 1.0, -1.6] },
    text: ['The stream turns the wheel, a crank on its axle pushes a rod up and down, and the rod rocks the bellows beam. Du Shi, governor of Nanyang, brought in water-powered bellows in 31 CE; the history of the Later Han says they did more work for less effort. In the 3rd century Han Ji spread them in the state of Wei.', 'No Han example survives; the linkage shown is one plausible arrangement.'] },
  tap: { name: 'Tap hole', at: [0.15, FY + 0.34, 3.62], cam: { p: [3.4, 2.0, 8.6], t: [0, 0.5, 4.0] },
    text: ['A hole at the very bottom of the hearth, stopped with a clay plug. Breaking the plug lets the liquid iron run out. Slag, which floats on the iron, has its own hole higher up, on the left here.'] },
  molds: { name: 'Casting bed', at: [1.0, 0.25, 6.8], cam: CAM.tapping,
    text: ['A runner carries the iron from the tap hole to open molds dug in sand, where it freezes into plates of pig iron for the foundry or for fining into wrought iron.'] },
  slagpit: { name: 'Slag pit', flip: true, at: [SITES.slagPit.x, gyAt(SITES.slagPit) + 0.45, SITES.slagPit.z], cam: { p: [-1.8, 2.6, 9.8], t: [-4.2, 0.2, 5.6] },
    text: ['Liquid slag runs here and freezes into a glassy, greenish-black cake, which is broken up and thrown on the heap.'] },
  slagheap: { name: 'Slag heap', flip: true, at: [SITES.slag.x, gyAt(SITES.slag) + 1.3, SITES.slag.z], cam: { p: [-2.5, 3.5, 13.5], t: [-6.4, 0.6, 8.0] },
    text: ['Blast-furnace slag is glassy and holds little iron, unlike the iron-rich slag of a bloomery. By one estimate Han furnaces made about 400 kg of it for every tonne of iron.'] },
  ore: { name: 'Ore yard', at: [SITES.ore.x, gyAt(SITES.ore) + 1.15, SITES.ore.z], cam: CAM.ore,
    text: ['Hematite, about half iron, was broken with hammer stones on stone anvils into pieces of 2 to 5 cm and sieved to remove the fines. It went into the furnace raw, without roasting.', 'Beside it is a heap of limestone, the flux.'] },
  charcoal: { name: 'Charcoal store', flip: true, at: [SITES.shed.x, gyAt(SITES.shed) + 1.55, SITES.shed.z], cam: { p: [-3.0, 4.0, -1.5], t: [-7.9, 1.4, -7.6] },
    text: ['Charcoal was the fuel, and the source of the carbon monoxide that reduces the ore. Coal was not used for smelting iron in China until around the 10th century. Feeding a furnace that ran day and night took a great deal of woodland.'] },
  cupola: { name: 'Cupola furnace', at: [CUP.x + 0.95, CUP.gy + CUP.h - 0.4, CUP.z + 0.6], cam: CAM.casting,
    text: ['A small furnace for remelting pig iron, built of brick lined with refractory clay and standing on a hollow base of round bricks. Han cupolas were about 3 to 4 m tall and 1.5 m across inside.', 'Leading the air pipe over the hot top to warm the blast is one reconstruction of how they were blown. In front, stacks of clay molds are filled through one shared channel, casting many small parts in a single pour; Han examples were found at Wenxian in Henan.'] },
  tools: { name: 'Cast-iron tools', at: [TOOLS_P.x, gyAt(TOOLS_P) + 0.35, TOOLS_P.z], cam: { p: [-6.8, 2.6, 2.2], t: [-10.0, 0.1, -0.1] },
    text: ['Plowshare tips, hoes, spades, sickles and a cooking pot. Cast iron is hard but brittle, so many castings were annealed, held red hot for a long time, to make them tougher.'] },
  accretion: { name: 'Iron mass', at: [SITES.acc.x, gyAt(SITES.acc) + 0.95, SITES.acc.z], cam: { p: [12.5, 3.4, 11.5], t: [8.6, 0.2, 6.8] },
    text: ['When a furnace failed, iron and slag froze inside it into one huge lump. A mass of about 20 tonnes lies in a pit beside Furnace No. 1 at Guxingzhen; its shape records the furnace bottom and the position of a tuyère.'] },
  // seen only in the cutaway
  burden: { name: 'Charge', cut: true, flip: true, at: [-0.55, FY + 3.4, CUT_Z + 0.02], cam: CAM.inside,
    text: ['Layers of charcoal, and of ore mixed with a little limestone, sink slowly down the shaft. On the way the ore changes from red hematite to black magnetite and then to grey, spongy iron, which melts lower down.'] },
  raceway: { name: 'Raceway', cut: true, flip: true, at: [-0.95, FY + 0.95, CUT_Z + 0.02], cam: { p: [-0.6, 1.7, 5.2], t: [-0.6, 1.0, -0.75] },
    text: ['In front of each tuyère the blast burns a hollow in the charcoal. It is the hottest place in the furnace, around 1,400 °C.'] },
  hearth: { name: 'Liquid iron', cut: true, at: [0.4, FY + 0.12, CUT_Z + 0.02], cam: { p: [0.6, 1.2, 4.4], t: [0.3, 0.45, -0.75] },
    text: ['Iron gathers at the bottom of the hearth, with a layer of slag floating on it, until it is tapped.'] },
  wall: { name: 'Wall section', cut: true, at: [wallMidX(2.6), FY + 2.6, CUT_Z + 0.02], cam: { p: [3.8, 3.4, 4.2], t: [1.9, 2.6, -0.75] },
    text: ['From the inside out: a skin glazed by slag, a dark lining of clay tempered with charcoal, a band fired red, then the rammed-earth core, still showing its layers.'] },
};
const ZONES = [
  { y: 5.0, name: 'Preheating', t: '200–600 °C · the charge dries and warms' },
  { y: 3.6, name: 'Reduction', t: '600–1,000 °C · CO strips oxygen from the ore' },
  { y: 2.0, name: 'Melting', t: '1,100–1,300 °C · iron takes up carbon and melts' },
  { y: 0.95, name: 'Combustion', t: '~1,400 °C · charcoal burns in the blast' },
  { y: 0.2, name: 'Hearth', t: 'liquid iron under a layer of slag' },
];
const CHEM = [
  ['C + O₂ → CO₂', 'at the tuyères'], ['CO₂ + C → 2 CO', 'in hot charcoal'],
  ['3 Fe₂O₃ + CO → 2 Fe₃O₄ + CO₂', ''], ['Fe₃O₄ + CO → 3 FeO + CO₂', ''],
  ['FeO + CO → Fe + CO₂', 'iron'], ['Fe + C → cast iron, ~4% C', 'melts ~1,150 °C'],
  ['CaCO₃ → CaO + CO₂', 'limestone'], ['CaO + SiO₂ → CaSiO₃', 'slag'],
];
const STAGES = [
  { id: 'overview', kicker: 'Overview', title: 'A Han dynasty ironworks', cam: CAM.overview, state: {},
    body: ['By the 5th century BCE, ironworkers in China were running furnaces hot enough to melt iron. Liquid iron ran out of the bottom and was cast straight into molds. This was the blast furnace, well over a thousand years before the first ones in Europe.',
      'This scene is a state ironworks of around 100 CE, modelled on Furnace No. 1 at Guxingzhen, near Zhengzhou, one of the largest Han furnaces found. Its shaft was elliptical, about 4 m by nearly 3 m at the hearth, and probably 4.5 to 6 m tall.'],
    facts: [['~1,150 °C', 'melting point of cast iron, about 4% carbon'], ['~50 m³', 'working volume of Furnace No. 1'], ['0.5–1 t', 'of iron a day, a modern estimate'], ['5th c. BCE', 'earliest cast iron in China']],
    note: 'Follow the process with the arrows below, or click any label.' },
  { id: 'ore', kicker: 'Step 1 of 7', title: 'Ore, charcoal and limestone', cam: CAM.ore, state: {},
    body: ['The furnace took three things. Rich hematite ore, about half iron, was broken with hammer stones into pieces of 2 to 5 cm and sieved, because fine dust would choke the blast.',
      'Charcoal was both the fuel and the reducing agent. Limestone was the flux: it helps the rock in the ore melt into a runny slag that separates from the iron.'],
    facts: [['~2 t', 'of ore for each tonne of iron'], ['< 100 kg', 'of limestone per tonne of iron'], ['2–5 cm', 'size of the broken, sieved ore'], ['Charcoal', 'the only fuel; no coal for smelting until about the 10th century']] },
  { id: 'furnace', kicker: 'Step 2 of 7', title: 'A shaft of rammed earth', cam: CAM.furnace, state: {},
    body: ['The shaft was rammed earth, laid in thin layers like the walls of Han cities, with clay tempered with powdered charcoal lining its hottest parts. It stood on a foundation of rammed earth at least 2 m deep, mixed with sand, charcoal and ore powder, edged by a retaining wall of tamped red clay.',
      'Its elliptical plan probably let a large furnace keep the blast reaching the middle, with tuyères along the long sides. Earth banked against the back shores the shaft and rises as a ramp to the top.'],
    facts: [['≈ 4 × 2.7 m', 'the elliptical hearth'], ['≥ 2 m', 'depth of the rammed-earth foundation']] },
  { id: 'charging', kicker: 'Step 3 of 7', title: 'Charging from the top', cam: CAM.charging, state: {},
    body: ['Workers carried baskets of charcoal and of ore, with a little limestone, up the ramp on shoulder poles and tipped them into the throat, layer after layer, to keep the furnace full.',
      'The charge sinks steadily as the charcoal burns and iron melts out below. A blast furnace was not allowed to go out: it ran day and night, probably for weeks or months at a time. Gas leaving the throat burns as a flame.'],
    facts: [['~6 m', 'up the ramp with every basket'], ['Day and night', 'the furnace never stopped']] },
  { id: 'blast', kicker: 'Step 4 of 7', title: 'Water-powered bellows', cam: CAM.blast, state: {},
    body: ['A big furnace needs a strong, steady blast. Here two pairs of leather bellows push air through clay pipes into the tuyères. On the stream side a waterwheel turns a crank that rocks the bellows beam; on the far side the beam is worked by hand.',
      'Water-powered bellows are first recorded in 31 CE, when Du Shi, governor of Nanyang, introduced them for casting farm tools. No Han bellows survive, so the machinery shown is a reconstruction.'],
    facts: [['31 CE', 'Du Shi\'s water-powered bellows'], ['4 bellows', 'in pairs, each pair worked in turn']] },
  { id: 'inside', kicker: 'Step 5 of 7', title: 'Inside the furnace', cam: CAM.inside, state: { cut: true },
    body: ['Air blown in at the tuyères burns charcoal to carbon dioxide, which turns to carbon monoxide as it rises through more hot charcoal. Climbing the shaft, the CO strips oxygen from the ore step by step, and the limestone breaks down to lime.',
      'Lower down, the hot iron soaks up carbon. With about 4% carbon it melts at around 1,150 °C instead of 1,538 °C, so it drips through the burning charcoal into the hearth, under a layer of molten slag.'],
    chem: true, note: 'Blue tracers follow the blast through the rear tuyères; gold ones follow hot gas rising through the charge. Watch the layers sink.' },
  { id: 'tapping', kicker: 'Step 6 of 7', title: 'Tapping the iron', cam: CAM.tapping, state: { tap: true },
    body: ['When the hearth was full, a worker broke open the clay plug of the tap hole with an iron bar, and liquid iron ran down a channel to the casting bed. Slag, floating on top, was let out through a higher hole and ran off to a pit, where it froze into glassy cakes.',
      'Then the holes were stopped with fresh clay and the furnace went on working. The iron froze in the sand molds as plates of pig iron.'],
    facts: [['≈ 4%', 'carbon in the iron, which makes it melt easily'], ['~400 kg', 'of slag per tonne of iron, an estimate']] },
  { id: 'casting', kicker: 'Step 7 of 7', title: 'Casting tools', cam: CAM.casting, state: { cast: true },
    body: ['Pig iron went to foundries, often right beside the furnace, to be remelted in a small cupola and poured into molds for tools. Clay molds stacked in tiers and filled through one channel could cast many small parts in a single pour.',
      'Cast iron is hard but brittle. Much of it was annealed into tougher malleable iron, or fined: stirred in an open hearth until it lost its carbon and became wrought iron for blades.'],
    facts: [['Cupola', 'a small furnace for remelting pig iron'], ['Stack molds', 'many castings from one pour']] },
  { id: 'legacy', kicker: 'Afterwards', title: 'What the ironworks left behind', cam: CAM.legacy, state: {},
    body: ['In 117 BCE the Han state made iron a monopoly, run by Iron Offices across the empire, 48 of them by 2 CE. The policy was argued at court in 81 BCE, in debates recorded as the Discourses on Salt and Iron. One rough modern estimate puts output at around 5,000 tonnes a year.',
      'Cheap cast iron put iron plowshares, hoes and pots within reach of ordinary farmers. At Guxingzhen today there are foundations, slag, and masses of iron that froze inside furnaces, one of about 20 tonnes. Europe\'s first blast furnaces appeared only around the 12th century CE.'],
    facts: [['117 BCE', 'iron becomes a state monopoly'], ['48', 'Iron Offices by 2 CE'], ['~20 t', 'iron mass from a failed furnace'], ['~12th c. CE', 'first blast furnaces in Europe']] },
];

/* =====================================================================
   Labels in the scene
   ===================================================================== */
// coarse stand-ins for the big solids, so labels behind them can be dimmed cheaply
const occMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
const occFurnace = new THREE.Mesh(ellLathe([{ rx: 0, rz: 0, y: 5.98 }, ...PROF.rim.slice(3).map(([a, b, y]) => ({ rx: a, rz: b, y })), ...PROF.outer.slice(1).map(([a, b, y]) => ({ rx: a, rz: b, y })), { rx: 2.8, rz: 3.36, y: -0.5 }, { rx: 0, rz: 0, y: -0.5 }], 36), occMat);
occFurnace.position.y = FY;
const occPlinth = new THREE.Mesh(ellLathe([[0, 0.5], [3.3, 0.5], [3.62, 0.488], [3.85, 0.43], [3.97, 0.26], [4.0, 0.0], [0, 0]].map(([a, y]) => ({ rx: a, rz: a * 1.165, y })), 32), occMat);
const occEarth = (() => {
  const x0 = -8.8, x1 = 8.8, z0 = -17.2, z1 = -0.9, NX = 44, NZ = 40, pos = [], idx = [];
  for (let j = 0; j <= NZ; j++) for (let i = 0; i <= NX; i++) { const x = x0 + (x1 - x0) * i / NX, z = z0 + (z1 - z0) * j / NZ; pos.push(x, earthH(x, z), z); }
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) { const a = j * (NX + 1) + i, b = a + NX + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeBoundingSphere();
  return new THREE.Mesh(g, occMat);
})();
const occluders = [occFurnace, occPlinth, occEarth];
occluders.forEach((o) => o.updateMatrixWorld(true));
const labels = createLabels({
  scene, camera, cutPlane, parts: PARTS, onPick: (k) => ui.showPart(k), isOn: () => S.labels,
  occluders, far: 62, cutMargin: 0.05, clipMargin: 0.2, hidMargin: 0.3,
});
ZONES.forEach((z) => {
  const xr = outRx(z.y) * 0.97 + 0.45, zz = CUT_Z + 0.015, x0 = 0.25;
  labels.addZone(z, V3(x0, FY + z.y, zz), V3(xr, FY + z.y, zz), 0.03);
});

/* =====================================================================
   State, steps and controls
   ===================================================================== */
const S = {
  stage: 0, cut: 0, cutT: 0, fire: 1, fireT: 1, bellows: true, tapping: false, casting: false, labels: true, paused: false, blastS: 0,
  ironOpen: false, slagOpen: false, ironFront: 0, ironHeat: 0, slagFront: 0, slagHeat: 0, pool: 0, pourFront: 0, sprue: 0,
};
const _v = V3();
let theta = 0;   // waterwheel angle
const ui = createStoryUI({
  stages: STAGES, parts: PARTS, chem: CHEM, S, flyTo, jump: flights.jump, canvas: renderer.domElement,
  partKicker: 'Part of the ironworks', flight: 2.4,
  onStage: (i, st, s) => {
  S.fireT = s.fire ?? 1; S.tapping = !!s.tap; S.casting = !!s.cast;
  },
});
const { goStage, setCut, setPause } = ui;

/* ---- charging: a basket is lifted to the rim and tipped into the throat ---- */
const TIP = { t: 0, rest: TIPB.p.clone(), up: V3(0.0, FY + 6.22, -1.72), lumps: tipBasket.children[3] };
const _m = V3();
function updateTipBasket(dt) {
  TIP.t += dt; const ph = TIP.t % 8.0;
  let lift = 0, tip = 0;
  if (ph < 2.2) lift = easeIO(ph / 2.2);
  else if (ph < 4.6) { lift = 1; tip = ph < 3.0 ? easeIO((ph - 2.2) / 0.8) : ph < 4.0 ? 1 : 1 - easeIO((ph - 4.0) / 0.6); }
  else if (ph < 6.6) lift = 1 - easeIO((ph - 4.6) / 2.0);
  tipBasket.position.lerpVectors(TIP.rest, TIP.up, lift); tipBasket.position.y += Math.sin(lift * Math.PI) * 0.3;
  tipBasket.rotation.set(tip * 1.8, TIPB.yaw * (1 - lift), 0); tipBasket.updateMatrixWorld();
  TIP.lumps.visible = !(ph > 2.75 && ph < 6.6);
  if (ph > 2.6 && ph < 3.7 && dt > 0) bits.rate(70, dt, () => {
    tipBasket.localToWorld(_m.set(rr(-0.16, 0.16), 0.3, rr(-0.16, 0.16)));
    const ore = rand() < 0.35;
    return { x: _m.x, y: _m.y, z: _m.z, vx: rr(-0.25, 0.25), vy: rr(-0.4, 0.3), vz: rr(0.5, 1.3), life: 2, size: ore ? rr(0.035, 0.05) : rr(0.045, 0.075), c: ore ? [0.22, 0.07, 0.04] : [0.02, 0.02, 0.019] };
  });
}

/* ---- tapping: the plugs are broken out, iron runs to the molds and slag to the pit ---- */
const TAPS = { on: false, t: 0, ironGone: false, slagGone: false };
const PLUG_HOME = holes.map((h) => h.plug.position.clone());
const _w = V3();
function updateTapping(dt) {
  if (S.tapping && !TAPS.on) {
    Object.assign(TAPS, { on: true, t: 0, ironGone: false, slagGone: false });
    S.ironFront = 0; S.slagFront = 0; S.pool = 0; MOLDS.forEach((m) => { m.fill = 0; m.heat = 0; });
  }
  if (!S.tapping && TAPS.on) TAPS.on = false;
  const [hi, hs] = holes;
  if (TAPS.on) {
    TAPS.t += dt; const t = TAPS.t;
    // an iron bar works the plug loose, then it breaks out with a burst of sparks
    const shake = (h, k, t0, t1) => { const w = sstep(t0, t1, t); h.plug.position.copy(PLUG_HOME[k]).add(_w.set(Math.sin(t * 83) * 0.012 * w, Math.cos(t * 71) * 0.008 * w, 0)); };
    if (!TAPS.ironGone) { shake(hi, 0, 0.2, 1.3); if (t > 1.4) { TAPS.ironGone = true; hi.plug.visible = false; const p = TAP_OUT.clone(); dustBurst(p, 18); sparkBurst(p, 60); } }
    if (!TAPS.slagGone) { shake(hs, 1, 2.0, 3.0); if (t > 3.1) { TAPS.slagGone = true; hs.plug.visible = false; dustBurst(SLAG_OUT.clone(), 12); } }
  } else {
    holes.forEach((h, k) => { h.plug.visible = true; h.plug.position.copy(PLUG_HOME[k]); });
    TAPS.ironGone = TAPS.slagGone = false;
  }
  S.ironOpen = TAPS.on && TAPS.ironGone; S.slagOpen = TAPS.on && TAPS.slagGone;
  if (S.ironOpen) { S.ironFront = Math.min(1, S.ironFront + dt / 7); S.ironHeat = Math.min(1, S.ironHeat + dt * 1.5); }
  else S.ironHeat = Math.max(0, S.ironHeat - dt / 30);
  if (S.slagOpen) { S.slagFront = Math.min(1, S.slagFront + dt / 6); S.slagHeat = Math.min(1, S.slagHeat + dt * 1.5); if (S.slagFront > 0.9) S.pool = Math.min(1, S.pool + dt / 8); }
  else S.slagHeat = Math.max(0, S.slagHeat - dt / 25);
  IRONU.uFront.value = S.ironFront; IRONU.uFlowHeat.value = S.ironHeat;
  SLAGU.uFront.value = S.slagFront; SLAGU.uFlowHeat.value = S.slagHeat;
  POOLU.uPool.value = S.pool;
  ironSpout.visible = S.ironOpen; slagSpout.visible = S.slagOpen;
  TAPU.uTapOn.value = S.ironOpen ? S.ironHeat : 0; TAPU.uSlagOn.value = S.slagOpen ? S.slagHeat : 0;
  let mh = 0;
  MOLDS.forEach((m, i) => {
    if (S.ironOpen && S.ironFront >= m.f) { m.fill = Math.min(1, m.fill + dt / 2.4); m.heat = 1; } else m.heat = Math.max(0, m.heat - dt / 50);
    MOLDU.uMoldF.value[i] = m.fill; MOLDU.uMoldH.value[i] = m.heat; mh += m.heat * m.fill;
  });
  return mh / MOLDS.length;
}
/* ---- the foundry: iron poured from the cupola into a stack of molds ---- */
function updateCasting(dt) {
  if (S.casting) { S.pourFront = Math.min(1, S.pourFront + dt / 0.8); S.sprue = Math.min(1, S.sprue + dt / 1.5); }
  else { S.pourFront = 0; S.sprue = Math.max(0, S.sprue - dt / 40); }
  CUPU2.uFront.value = S.pourFront; CUPU2.uFlowHeat.value = 1; cupPour.visible = S.casting && S.pourFront > 0;
  SPRUEU.uSprue.value = S.sprue;
}

/* ---- time of day: a clear day, dusk with the sun on the hills behind the ironworks, or night lit by the furnace ---- */
const TOD = {
  day: { top: '#4a7cc0', mid: '#91b6da', hor: '#dfe7e6', ground: '#3b342b', sunCol: '#fff0d8', sunI: 2.8, sunDir: [0.4, 0.78, 0.48], sunSize: 0.55, stars: 0,
    hemiSky: '#c3d6ee', hemiGround: '#5d4c3a', hemiI: 1.15, fillCol: '#fff4e6', fillI: 0.25, fog: '#b4c2c6', fogD: 0.0042, exposure: 0.92, bloom: 0.45,
    fire: 0.6, smoke: '#8a837c', smokeA: 0.42, cap: 0.75, spl: 1.0 },
  dusk: { top: '#16203d', mid: '#5b4565', hor: '#e3804a', ground: '#1d1814', sunCol: '#ffa066', sunI: 1.6, sunDir: [-0.62, 0.12, -0.78], sunSize: 1.0, stars: 0.2,
    hemiSky: '#8494c0', hemiGround: '#4a3828', hemiI: 1.05, fillCol: '#a8b6e0', fillI: 0.6, fog: '#4d3f48', fogD: 0.006, exposure: 1.12, bloom: 0.5,
    fire: 1.0, smoke: '#4a403b', smokeA: 0.45, cap: 0.36, spl: 0.55 },
  night: { top: '#03050b', mid: '#0a0f1e', hor: '#18203a', ground: '#08080a', sunCol: '#a9bcff', sunI: 0.35, sunDir: [0.35, 0.55, -0.6], sunSize: 0.3, stars: 1,
    hemiSky: '#3a4a78', hemiGround: '#1a1410', hemiI: 0.42, fillCol: '#8496d0', fillI: 0.22, fog: '#0c0f18', fogD: 0.007, exposure: 1.2, bloom: 0.6,
    fire: 1.15, smoke: '#2c2623', smokeA: 0.5, cap: 0.22, spl: 0.35 },
};
const followFill = makeFillFollower(fill, camera, controls, { dist: 20, lift: 10 });
const tod = createTOD(TOD, 'dusk', (d) => {
  applyOutdoor(d, { skyU, scene, hemi, sun, fill, renderer, bloomPass, SU, sunDist: 60, sunTarget: [0, 0, -1] });
  smokeCol.copy(d.smoke); smokeAlpha = d.smokeA; splashCol.setRGB(0.78, 0.82, 0.84).multiplyScalar(d.spl);
});
const todCur = tod.cur, setTOD = tod.set;
const viewOffset = createViewOffset(camera, ui.panel);

/* =====================================================================
   Sound: the ironworks' sources (the engine is in ../shared/audio.js)
   ===================================================================== */
const AUD = createAudio({ camera, sources: ({ ctx, world, work, now, set, ran, sat, filt, gain, place, hum, burst, tone, chance, crackle, chirp, blub }) => {
  /* ---- the ironworks' sources ---- */
  const F = { bel: [], cric: [], rt: 0, birdT: 3, paddle: 0, rev: 0, tipPh: 0, tapT: 0, iron: false, slag: false, knockT: 0, babbleT: 0 };
  const CRICKETS = [[V3(-9, 0.1, 9), 4300], [V3(9.5, 0.1, -9), 4550], [V3(-13, 0.1, -6), 4000], [V3(6, 0.1, 13), 4450], [V3(15, 0.1, 6), 4150]];
  const BIRDS = [V3(-26, 9, -22), V3(24, 10, -26), V3(-30, 8, 16)];
  function build() {
    const amb = gain(1); amb.connect(world);
    F.wind = hum('brown', 'lowpass', 360, 0.5, amb);
    // the stream: a broad wash and a brighter babble at a few points along the bank
    F.stream = [-14, -1.6, 12].map((z) => {
      const at = place(V3(streamX(z), STREAM.y + 0.2, z), 2.5, world);
      return { at, wash: hum('pink', 'bandpass', 800, 0.5, at, 0.08), bab: hum('white', 'bandpass', 2400, 2.5, at, 0.03) };
    });
    // the waterwheel: paddles slapping the water, the axle groaning in its bearings
    F.wheelIn = place(V3(WHEEL.x, STREAM.y + 0.3, WHEEL.z), 5.5);
    F.bearing = place(V3(WHEEL.x - 1.2, AX.y, AX.z), 4.5);
    F.crank = place(V3(AX.x0, AX.y, AX.z), 4.5);
    // the four big bellows, two per station
    stations.forEach((st) => st.bel.forEach((b) => {
      const at = place(V3(st.s * (BEL.x0 + 1.1), BENCH_TOP + 0.4, b.zz), 4);
      F.bel.push({ b, at, out: hum('pink', 'bandpass', 330, 0.9, at), inh: hum('white', 'bandpass', 1900, 0.6, at), gap: b.gap, ph: 0 });
    }));
    // the furnace: a deep roar at the tuyères, a fluttering one at the throat
    F.hearth = place(V3(0, FY + 1.7, 0), 6.5);
    F.rumble = hum('brown', 'lowpass', 160, 0.7, F.hearth);
    F.roar = hum('pink', 'bandpass', 520, 0.6, F.hearth);
    F.throat = place(V3(0, FY + 6.4, 0), 6.5);
    F.flutter = hum('pink', 'bandpass', 380, 0.7, F.throat);
    F.charge = place(TIP.up, 5);
    // the cupola in the foundry and its small bellows
    F.cup = place(V3(CUP.x, CUP.gy + CUP.h, CUP.z), 4.5);
    F.cupRoar = hum('pink', 'bandpass', 650, 0.6, F.cup);
    F.cupBel = place(V3(CUP.x - 1.9, CUP.gy + 0.5, CUP.z), 3);
    F.cupBelOut = hum('pink', 'bandpass', 600, 0.9, F.cupBel);
    // tapping: the iron hole, the slag hole, the mold bed, the pour in the foundry
    F.tap = place(TAP_OUT, 4); F.tapHiss = hum('white', 'highpass', 3800, 0.7, F.tap);
    F.slagH = place(SLAG_OUT, 4); F.slagHiss = hum('white', 'highpass', 3200, 0.7, F.slagH);
    F.molds = place(V3(0, 0.4, 7.7), 5.5); F.steam = hum('white', 'bandpass', 4200, 0.5, F.molds);
    F.pour = place(CUP_SPOUT, 3.5); F.pourHiss = hum('white', 'highpass', 3400, 0.7, F.pour);
    F.birds = BIRDS.map((p) => place(p, 7, world));
    F.cric = CRICKETS.map(([p, f]) => ({ at: place(p, 1.6, world), f, next: 0, per: ran(0.55, 0.85) }));
  }
  // a wooden axle turning in a wet bearing: a short stick-slip groan
  function groan(dest, g) {
    const t = now(), o = ctx.createOscillator(), f = ran(68, 92), d = ran(0.35, 0.6);
    o.type = 'sawtooth'; o.frequency.setValueAtTime(f, t); o.frequency.linearRampToValueAtTime(f * ran(1.15, 1.5), t + d);
    const bp = filt('bandpass', ran(600, 1000), 5), e = gain(0);
    e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(g, t + d * 0.4); e.gain.linearRampToValueAtTime(0, t + d);
    o.connect(bp); bp.connect(e); e.connect(dest); o.start(t); o.stop(t + d + 0.05);
  }
  function splash(dest, g) {
    const t = now();
    burst(dest, { t, dur: ran(0.08, 0.14), type: 'bandpass', f: ran(900, 1400), f1: 500, q: 0.8, g, kind: 'pink' });
    burst(dest, { t: t + 0.01, dur: 0.06, type: 'highpass', f: 3000, g: g * 0.35 });
    for (let i = 0; i < 3; i++) { const f = ran(900, 2200); tone(dest, { t: t + ran(0.05, 0.35), f0: f, f1: f * 1.7, dur: 0.025, g: g * 0.2, atk: 0.002 }); }   // drips
  }
  // a basket of charcoal and ore tipped into the throat
  function rattle(dest) {
    const t = now();
    for (let i = 0; i < 46; i++) {
      const s = t + Math.pow(Math.random(), 0.7) * 1.0;
      if (Math.random() < 0.35) { const f = ran(260, 520); tone(dest, { t: s, f0: f, f1: f * 0.8, dur: 0.03, g: ran(0.05, 0.14) }); burst(dest, { t: s, dur: 0.02, type: 'lowpass', f: 1400, g: ran(0.08, 0.2) }); }
      else burst(dest, { t: s, dur: ran(0.008, 0.025), type: 'bandpass', f: ran(2200, 6000), q: 3, g: ran(0.06, 0.22) });   // charcoal clinks
    }
    burst(dest, { t: t + 0.15, dur: 0.6, type: 'bandpass', f: 300, f1: 900, q: 0.7, g: 0.25, atk: 0.12, kind: 'pink' });   // the fire flares
  }
  // an iron bar working a clay plug loose
  function knock(dest) {
    const t = now(), f = ran(1050, 1350);
    burst(dest, { t, dur: 0.03, type: 'lowpass', f: 1300, g: 0.45, atk: 0.001 });
    tone(dest, { t, f0: f, dur: 0.12, g: 0.12, atk: 0.001 }); tone(dest, { t, f0: f * 2.76, dur: 0.07, g: 0.05, atk: 0.001 });
  }
  function breakOut(dest, big) {
    const t = now();
    burst(dest, { t, dur: 0.25, type: 'lowpass', f: 900, g: big ? 0.9 : 0.6, kind: 'brown', atk: 0.003 });
    for (let i = 0; i < 16; i++) burst(dest, { t: t + ran(0, 0.35), dur: ran(0.005, 0.02), type: 'bandpass', f: ran(1500, 5000), q: 2, g: ran(0.05, 0.2) });
    burst(dest, { t: t + 0.05, dur: 0.9, type: 'bandpass', f: 350, f1: 1400, q: 0.6, g: big ? 0.5 : 0.3, atk: 0.08, kind: 'pink' });
  }
  function frame(dt, rdt) {
    F.rt += rdt; const rt = F.rt;
    const gust = 0.5 + 0.5 * Math.sin(rt * 0.19) * Math.sin(rt * 0.071 + 0.4);
    set(F.wind.g, 0.1 + 0.14 * gust, 0.4); set(F.wind.f, 240 + 280 * gust, 0.4);
    F.babbleT -= rdt;
    if (F.babbleT < 0) { F.babbleT = ran(0.05, 0.12); F.stream.forEach((s) => { set(s.bab.f, ran(1500, 3400), 0.03); set(s.bab.g, ran(0.01, 0.06), 0.03); }); }
    if (chance(5, rdt)) { const s = F.stream[Math.floor(Math.random() * 3)], f = ran(700, 2000); tone(s.at, { f0: f, f1: f * ran(1.4, 2), dur: 0.03, g: 0.05, atk: 0.002 }); }

    // the wheel: 18 paddles, a groan once a turn at the bearing and half a turn later at the crank
    const pad = Math.floor(theta * 18 / TAU), rev = Math.floor(theta / Math.PI);
    if (dt > 0 && pad !== F.paddle) splash(F.wheelIn, ran(0.18, 0.3));
    if (dt > 0 && rev !== F.rev) groan(rev % 2 ? F.crank : F.bearing, ran(0.05, 0.09));
    F.paddle = pad; F.rev = rev;

    F.bel.forEach((s) => {
      const b = s.b, opening = dt > 0 && b.gap > s.gap + 1e-4;
      set(s.out.g, Math.pow(b.blast, 1.3) * 0.42, 0.04); set(s.out.f, 240 + 240 * b.blast, 0.04);
      set(s.inh.g, opening ? 0.035 : 0, 0.06);
      if (opening && s.ph <= 0) burst(s.at, { dur: 0.04, type: 'bandpass', f: 650, q: 2, g: 0.18 });   // the intake valve flaps open
      if (dt > 0 && !opening && s.ph > 0) { tone(s.at, { f0: 90, f1: 60, dur: 0.07, g: 0.3 }); burst(s.at, { dur: 0.04, type: 'lowpass', f: 500, g: 0.25 }); }   // and the lid starts down
      if (dt > 0) s.ph = opening ? 1 : -1;
      s.gap = b.gap;
    });

    const fire = S.fire, bl = S.blastS;
    set(F.rumble.g, fire * (0.55 + 0.4 * bl)); set(F.roar.g, fire * (0.08 + 0.18 * bl)); set(F.roar.f, 380 + 480 * bl);
    set(F.flutter.g, fire * (0.07 + 0.05 * Math.sin(rt * 11) * Math.sin(rt * 3.1)));
    if (dt > 0 && chance(fire * (8 + 10 * bl), dt)) crackle(Math.random() < 0.5 ? F.hearth : F.throat, 0.5);
    const cb = cupBel.b.blast;
    set(F.cupRoar.g, 0.05 + 0.08 * cb); set(F.cupBelOut.g, Math.pow(cb, 1.3) * 0.16, 0.04);
    if (dt > 0 && chance(4, dt)) crackle(F.cup, 0.35);

    // charging: the basket tips at 2.6 s into each 8 s cycle
    const ph = TIP.t % 8.0;
    if (dt > 0 && F.tipPh < 2.6 && ph >= 2.6) rattle(F.charge);
    F.tipPh = ph;

    // tapping
    if (TAPS.on && dt > 0) {
      const t = TAPS.t;
      if ((t > 0.2 && t < 1.35) || (t > 2.0 && t < 3.05)) { F.knockT -= dt; if (F.knockT < 0) { knock(t < 1.5 ? F.tap : F.slagH); F.knockT = ran(0.18, 0.3); } }
    }
    if (dt > 0 && S.ironOpen && !F.iron) breakOut(F.tap, true);
    if (dt > 0 && S.slagOpen && !F.slag) breakOut(F.slagH, false);
    F.iron = S.ironOpen; F.slag = S.slagOpen;
    set(F.tapHiss.g, (S.ironOpen ? S.ironHeat : 0) * 0.12, 0.1);
    set(F.slagHiss.g, (S.slagOpen ? S.slagHeat : 0) * 0.08, 0.1);
    if (dt > 0 && S.ironOpen && chance(6 * S.ironHeat, dt)) blub(F.tap, 0.2);
    if (dt > 0 && S.slagOpen && chance(4 * S.slagHeat, dt)) blub(F.slagH, 0.22);
    if (dt > 0 && chance(10 * S.ironHeat, dt)) crackle(F.tap, 0.35);
    let mh = 0; MOLDS.forEach((m) => { mh += m.heat * m.fill; }); mh /= MOLDS.length;
    set(F.steam.g, mh * 0.12, 0.2);
    if (dt > 0 && chance(12 * mh, dt)) crackle(F.molds, 0.3);
    // casting in the foundry
    set(F.pourHiss.g, S.casting ? 0.1 : S.sprue * 0.03, 0.15);
    if (dt > 0 && S.casting && chance(7, dt)) blub(F.pour, 0.18);

    // time of day from the sun: birds by day and at dusk, crickets from dusk into the night
    const sunI = todCur.sunI, day = sat((sunI - 0.35) / 2.45), night = sat((2.2 - sunI) / 1.85);
    F.birdT -= rdt; if (F.birdT < 0) { const d = F.birds[Math.floor(Math.random() * 3)], b = ran(2600, 3800); let t = now(); for (let i = 0; i < 4; i++) { tone(d, { t, f0: b, f1: b * 0.75, dur: 0.07, g: 0.08 * (0.25 + 0.75 * Math.min(1, day * 2)), atk: 0.008 }); t += ran(0.12, 0.2); } F.birdT = ran(4, 10) / (0.3 + 1.4 * day); }
    const ct = now();
    F.cric.forEach((c) => {
      if (c.next < ct) c.next = ct + ran(0, 0.4);
      if (night < 0.03) return;
      while (c.next < ct + 0.15) { chirp(c.at, c.next, c.f, 0.05 * Math.min(1, night * 2.5), 3 + (Math.random() < 0.3)); c.next += c.per * ran(0.95, 1.05); }
    });
  }
  return { build, frame };
} });
window.blastFurnace = { AUD, camera, controls, goStage, setCut, setPause, setTOD, S, scene, renderer, stations, MOLDS };

/* =====================================================================
   Main loop
   ===================================================================== */
ui.start();
startLoop({ stage, cutaway, S, flights, viewOffset, tod, followFill, labels, audio: AUD, mark: 'blast-furnace', update: (dt, rdt, simT, cz) => {
  // the blast: the waterwheel drives one pair of bellows, a crew the other
  theta += dt * 2.1; wheel.rotation.x = theta;
  stations[0].update(simT, dt, theta); stations[1].update(simT, dt, 0, S.bellows);
  cupBel.b.step(REST_GAP + 0.13 * Math.sin(simT * 2.6), dt);
  const blast = Math.max(stations[0].blast, stations[1].blast);
  S.blastS += (blast - S.blastS) * Math.min(1, rdt * 6);
  S.fire += (S.fireT - S.fire) * Math.min(1, rdt * 0.8);
  SU.uFire.value = S.fire; SU.uBlast.value = S.blastS;
  BURDENU.uDesc.value += dt * 0.035 * S.fire;

  const fl = 0.86 + 0.14 * n2(simT * 7, 1.3) + 0.06 * n2(simT * 23, 4.1);
  throatU.uPower.value = S.fire * (0.55 + 0.45 * S.blastS) * (0.92 + 0.12 * fl);
  throatU.uBright.value = 1.1 * todCur.fire * (1 - 0.7 * S.cut);
  fireLight.intensity = 110 * todCur.fire * S.fire * fl * (0.8 + 0.35 * S.blastS);
  CUPU.uCupHeat.value = 0.62 + 0.18 * cupBel.b.blast + 0.08 * n2(simT * 3, 7.7);
  cupU.uPower.value = 0.45 + 0.35 * cupBel.b.blast; cupU.uBright.value = todCur.fire;
  cupolaLight.position.set(CUP.x, CUP.gy + CUP.h + 0.6, CUP.z); cupolaLight.intensity = 16 * todCur.fire * CUPU.uCupHeat.value * fl;

  updateTipBasket(dt);
  const moldHeat = updateTapping(dt);
  updateCasting(dt);
  tapLight.intensity = 7 * S.ironHeat * todCur.fire * fl;
  moldLight.intensity = 14 * moldHeat * todCur.fire;
  slagLight.intensity = 4 * S.slagHeat * todCur.fire;

  updateEffects(dt, S.fire, S.blastS, S.cut, cz);
  for (const m of fireSheets) m.rotation.y = Math.atan2(camera.position.x - m.position.x, camera.position.z - m.position.z) + m.userData.yaw;
} });
