/* =====================================================================
   Bloomery (~1200 BCE). The page-specific scene, content and sound; the
   shared machinery (renderer, cross-section, geometry, landscape,
   particles, labels, UI, time of day, camera, audio engine, loop) lives
   in ../shared/.
   ===================================================================== */
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { setLoad, makeRandom, clamp, lerp, sstep, V3, C, TAU, f4, easeIO, piecewise, glslPW } from '../shared/core.js';
import { createStage } from '../shared/stage.js';
import { createCutaway } from '../shared/cutaway.js';
import { canvasTex, makeClayDetail, makeGroundDetail, makePuffTex, makeLeatherTex, woodTex, makeWickerTex, makeThatchTex } from '../shared/textures.js';
import { createSky, createDaylight, makeFillFollower } from '../shared/sky.js';
import { createLabels } from '../shared/labels.js';
import { mountChrome, createStoryUI } from '../shared/ui.js';
import { createTOD, applyOutdoor } from '../shared/tod.js';
import { createFlights, createViewOffset } from '../shared/camera.js';
import { createAudio } from '../shared/audio.js';
import { startLoop } from '../shared/loop.js';
import { Batch, logGeo, ringLathe, latheSolid, createGeo } from '../shared/geometry.js';
import { TRIPLANAR, bumpN } from '../shared/surfaces.js';
import { Particles, createFlames, sparkColor } from '../shared/particles.js';
import { ribbon, lavaMat } from '../shared/flow.js';
import { makeGround, makeGrass, spruceGeo, birchGeo, treeMat, plant, makeRidge } from '../shared/landscape.js';

mountChrome({
  tod: ['day', 'dusk', 'night'],
  cutInfo: `<p>Slices the furnace down the middle, as an archaeologist's section drawing would, so you can see inside the clay shaft: the charcoal and ore charge, the temperature zones, the gas rising through it, and the bloom of iron growing at the bottom.</p>`,
  navLabel: 'Steps of the smelt',
});
setLoad('Building the furnace…');

/* =====================================================================
   Helpers
   ===================================================================== */
const { rand, rr, n2, n3, fbm2, fbm3 } = makeRandom(1216);
const geo = createGeo({ rand, rr, n3, fbm3 });
const { jitter, lump, mound, heapH, scatterOn, charcoalGeo } = geo;
const angDist = (a, b) => Math.abs(((a - b + Math.PI) % TAU + TAU) % TAU - Math.PI);
const rings = (rows) => rows.map(([r, y]) => ({ r, y }));      // [radius, height] rows for ringLathe

// Furnace temperature profile (furnace-local height in metres -> °C)
const T_TABLE = [[-0.15, 1180], [0.02, 1240], [0.22, 1350], [0.45, 1220], [0.75, 1020], [1.05, 760], [1.35, 420], [1.6, 300]];
const tempAt = (y) => piecewise(T_TABLE, y);
const heatAt = (y) => clamp((tempAt(y) - 450) / 950, 0, 1);

/* =====================================================================
   Renderer, scene, camera, cross-section
   ===================================================================== */
const stage = createStage({
  ariaLabel: '3D view of a bloomery furnace. Drag to orbit, scroll to zoom.',
  near: 0.05, far: 700, camPos: [5.0, 3.3, 9.0], target: [1.4, 0.55, -0.8], minDistance: 0.8, maxDistance: 20,
});
const { renderer, scene, camera, controls, bloomPass } = stage;
const flights = createFlights(camera, controls);
const { flyTo } = flights;

const FY = 0.13;          // the furnace stands on a low clay plinth
// the cut sweeps in from z = 0.75 to the furnace's centre plane
const cutaway = createCutaway({ FY, noCut: 60, from: 0.75, to: 0.0, dur: 1.3 });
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
const { hemi, fill, sun } = createDaylight(scene, { shadowMap: 2048, extent: 10, near: 0.5, far: 90, normalBias: 0.03 });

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
   The site: a clearing about 12 m across. Everything is at real size in
   metres. Stations stand at least 1 m apart, with trodden paths between
   them, so the site can be walked. The ore goes round the right-hand
   side: raw, roasted, broken, ready to charge.
   ===================================================================== */
const PIT = { x: -1.3, z: 0.0, r: 0.4, d: 0.2 };
const BENCH = { x: 1.78, z: 0, h: 0.2 };
const SITES = {       // r: how far the station itself reaches
  raw: { x: 5.1, z: 0.25, r: 0.55 }, hearth: { x: 4.5, z: -2.0, r: 0.62 }, crush: { x: 3.7, z: -4.1, r: 0.42 }, ore: { x: 1.7, z: -3.6, r: 0.62 },
  charcoal: { x: -1.3, z: -4.6, r: 1.2 }, wood: { x: -4.3, z: -3.75, r: 0.5 }, slag: { x: -4.9, z: -1.0, r: 1.05 }, anvil: { x: -2.7, z: 2.6, r: 0.4 },
};
const HEARTH = SITES.hearth;
const WAY_IN = [[1.3, 1.5, 3.2, 3.2], [3.2, 3.2, 14, 12.5]];
const TRAILS = [
  ...WAY_IN, [2.7, 0.9, 4.3, 0.5], [4.2, 0.2, 3.7, -1.9], [3.6, -2.2, 3.4, -3.4], [3.4, -3.3, 2.0, -2.8], [1.1, -1.3, 1.6, -2.8],
  [-0.4, -1.6, -1.1, -3.5], [-2.1, -3.3, -3.6, -3.0], [-2.2, -0.2, -3.7, -0.7], [-1.6, 0.8, -2.4, 2.0],
];
function segDist(px, pz, ax, az, bx, bz) {
  const vx = bx - ax, vz = bz - az, t = clamp(((px - ax) * vx + (pz - az) * vz) / (vx * vx + vz * vz), 0, 1);
  return Math.hypot(px - ax - vx * t, pz - az - vz * t);
}
const trailDist = (x, z, list = TRAILS) => { let d = 1e9; for (const t of list) d = Math.min(d, segDist(x, z, ...t)); return d; };
const siteDist = (x, z) => { let d = 1e9; for (const k in SITES) d = Math.min(d, Math.hypot(x - SITES[k].x, z - SITES[k].z) - SITES[k].r); return d; };

function plinthH(x, z) { const r = Math.hypot(x, z); return r < 0.66 ? 0.125 : 0.125 * sstep(0.93, 0.66, r); }
function groundH(x, z) {
  const r = Math.hypot(x, z);
  let h = 0.035 * fbm2(x * 0.8 + 11, z * 0.8 - 4, 3) * sstep(1.0, 2.8, r);
  h += sstep(8.5, 30, r) * (2.0 + 2.2 * fbm2(x * 0.05 + 3, z * 0.05 - 7, 3)) + sstep(28, 74, r) * 5.0;
  h -= 0.02 * sstep(1.7, 0.8, r);
  const dp = Math.hypot(x - PIT.x, z - PIT.z);
  if (dp < PIT.r) h -= PIT.d * (0.5 + 0.5 * Math.cos(Math.PI * dp / PIT.r));
  const dh = Math.hypot(x - HEARTH.x, z - HEARTH.z);
  if (dh < 0.55) h -= 0.06 * (0.5 + 0.5 * Math.cos(Math.PI * dh / 0.55));
  return h;
}
const surfaceH = (x, z) => Math.max(groundH(x, z), plinthH(x, z));
const gyAt = (s) => groundH(s.x, s.z);

const GC = Object.fromEntries(Object.entries({
  soil: '#5f4a37', soil2: '#745b42', dark: '#2b2420', grass: '#40562a', grass2: '#617537', dry: '#7d7844',
  char: '#1a1816', ore: '#5d2f1e', raw: '#6b5030', ash: '#7a736b', slag: '#2f2c2a', path: '#7f6a52',
}).map(([k, v]) => [k, C(v)]));
const _gc = new THREE.Color();
// how far feet have worn the grass away: round the furnace, at each station and along the paths
function worn(x, z) {
  const n = fbm2(x * 0.7, z * 0.7, 2);
  return Math.max(sstep(3.1, 1.8, Math.hypot(x, z) + n), sstep(0.75, 0.25, trailDist(x, z) + n * 0.35), sstep(0.75, 0.2, siteDist(x, z) + n * 0.4));
}
function grassAmount(x, z) {
  const open = sstep(5.4, 7.6, Math.hypot(x, z) + fbm2(x * 0.35, z * 0.35, 3) * 2.2), patches = 0.8 * sstep(-0.12, 0.22, fbm2(x * 0.55 + 9, z * 0.55, 3));
  return (1 - worn(x, z)) * Math.max(open, patches);
}
function groundColor(x, z, out) {
  const r = Math.hypot(x, z), nA = fbm2(x * 0.35, z * 0.35, 3), nB = fbm2(x * 1.7 + 5, z * 1.7 - 2, 2);
  out.copy(GC.soil).lerp(GC.soil2, clamp(0.5 + nB, 0, 1));
  out.lerp(GC.path, sstep(0.6, 0.15, trailDist(x, z) + nB * 0.25) * 0.6);
  _gc.copy(GC.grass).lerp(GC.grass2, clamp(0.5 + nA * 1.3, 0, 1)).lerp(GC.dry, clamp(nB * 1.6, 0, 0.4));
  out.lerp(_gc, grassAmount(x, z) * 0.95);
  out.lerp(GC.dark, sstep(2.3, 0.8, r + nB * 0.5) * 0.8);
  const near = (s, rad) => sstep(rad, rad * 0.3, Math.hypot(x - s.x, z - s.z) + nB * 0.3);
  out.lerp(GC.char, near(SITES.charcoal, 1.8) * 0.85);
  out.lerp(GC.ore, near(SITES.ore, 1.15) * 0.65); out.lerp(GC.ore, near(SITES.crush, 0.9) * 0.6); out.lerp(GC.raw, near(SITES.raw, 1.0) * 0.6);
  out.lerp(GC.ash, near(HEARTH, 1.0) * 0.7);
  out.lerp(GC.slag, near(SITES.slag, 1.8) * 0.8); out.lerp(GC.slag, near(PIT, 0.8) * 0.75);
  out.lerp(GC.dark, near(SITES.anvil, 1.1) * 0.5);
  return out;
}
const GRID = { radius: 110, rings: 260, segs: 240, power: 2.2 };
// height of the ground as drawn: the mesh spans hollows in straight steps, so it lies a little above groundH in the pit
function meshH(x, z) {
  const r = Math.hypot(x, z), i = Math.floor(Math.pow(r / GRID.radius, 1 / GRID.power) * GRID.rings), at = (k) => GRID.radius * Math.pow(k / GRID.rings, GRID.power), r0 = at(i), r1 = at(i + 1);
  return lerp(groundH(x * r0 / r, z * r0 / r), groundH(x * r1 / r, z * r1 / r), (r - r0) / (r1 - r0));
}
scene.add(makeGround({ ...GRID, height: groundH, color: groundColor, map: groundDetail, uvScale: 1.7, bump: 0.5 }));
const tufts = (n, size, r0, r1, k) => makeGrass({ patchMat, rand, n, size, color: groundColor, pick: () => {
  const a = rand() * TAU, r = r0 + Math.pow(rand(), k) * (r1 - r0), x = Math.cos(a) * r, z = Math.sin(a) * r, g = grassAmount(x, z);
  return rand() > g ? null : [x, groundH(x, z), z, g];
} });
scene.add(tufts(1700, 0.4, 2.2, 7.5, 0.8), tufts(5600, 0.72, 6.2, 34, 1.5));   // cropped and trampled inside the clearing, taller outside

/* =====================================================================
   Trees, hills and field stones
   ===================================================================== */
(() => {
  const mat = treeMat(), sunA = Math.atan2(-0.78, -0.62), camA = Math.atan2(9.0, 5.0);   // keep the low sun and the opening view clear
  const wood = (r0, r1) => () => {
    const a = rand() * TAU, r = r0 + Math.pow(rand(), 0.9) * (r1 - r0), x = Math.cos(a) * r, z = Math.sin(a) * r;
    if ((angDist(a, sunA) < 0.28 && r < 24) || (angDist(a, camA) < 0.85 && r < 19) || trailDist(x, z, WAY_IN) < 2) return null;
    return [x, groundH(x, z), z];
  };
  scene.add(plant(spruceGeo(1, geo, { h: 7 }), mat, 62, wood(10.5, 40), rand), plant(spruceGeo(2, geo, { h: 8.5 }), mat, 60, wood(13, 46), rand));
  scene.add(plant(birchGeo(5, geo), mat, 22, wood(13, 30), rand, { min: 0.75, max: 1.1 }), plant(birchGeo(6, geo), mat, 16, wood(14.5, 36), rand, { min: 0.75, max: 1.15 }));
  scene.add(makeRidge({ R: 92, h0: 7, h1: 16, seed: 1.3, color: '#1f2826', fbm2 }), makeRidge({ R: 170, h0: 16, h1: 38, seed: 7.1, color: '#272e35', fbm2 }));

  const g = lump(2, 0.32, 9), N = 70, mesh = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true }), N), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color(); let k = 0;
  for (let tries = 0; tries < 3000 && k < N; tries++) {
    const a = rand() * TAU, r = 3.4 + Math.pow(rand(), 0.9) * 13, x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (siteDist(x, z) < 0.9 || trailDist(x, z) < 0.9) continue;
    const s = r < 6.6 ? rr(0.04, 0.1) : 0.07 + Math.pow(rand(), 3) * 0.45; q.random();      // only small ones underfoot
    m4.compose(V3(x, groundH(x, z) - s * 0.35, z), q, V3(s * (0.8 + rand() * 0.5), s * (0.5 + rand() * 0.4), s * (0.8 + rand() * 0.5))); mesh.setMatrixAt(k, m4);
    c.set('#6c655c').lerp(C('#4a4038'), rand()); mesh.setColorAt(k++, c);
  }
  mesh.count = k; mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh);
})();

/* =====================================================================
   The furnace (all furnace parts live in a group raised to the plinth top)
   ===================================================================== */
const furnace = new THREE.Group(); furnace.position.y = FY; scene.add(furnace);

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

const GLSL_TEMP = `${glslPW('tempAtG', T_TABLE)}float heatAtG(float y){ return clamp((tempAtG(y) - 450.0) / 950.0, 0.0, 1.0); }\n`;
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
const CLAY_TRI = TRIPLANAR(clayDetail);
const CLAY_SECTION = /* glsl */`
  vec3 lp = capP - vec3(0.0, FY, 0.0); float d = length(lp.xz) - innerRg(lp.y);
  float n = bFbm(capP * 30.0);
  vec3 core = mix(vec3(0.2, 0.12, 0.075), vec3(0.28, 0.17, 0.105), n);
  diffuseColor.rgb = mix(vec3(0.5, 0.2, 0.11), core, smoothstep(0.015, 0.1, d));
  diffuseColor.rgb = mix(vec3(0.09, 0.085, 0.085), diffuseColor.rgb, smoothstep(0.0, 0.01, d));
  diffuseColor.rgb *= 0.78 + 0.42 * bNoise(capP * 170.0);
`;


/* ---- the clay shaft ---- */
const FC = { clayA: C('#a37a5a'), clayB: C('#87654b'), red: C('#ad5a3b'), soot: C('#221c19'), ash: C('#b9ad9c'), vit: C('#262426'), vitG: C('#34362f'), inner: C('#6e3a26'), base: C('#7d604a') };
function furnaceColor(tag, th, y, out) {
  const cx = Math.cos(th), sz = Math.sin(th), n = fbm3(cx * 2.1 + 4, y * 3.1, sz * 2.1, 3);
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
  key: 'furnace', uniforms: CLAY_TRI.uniforms,
  vPars: CLAY_TRI.vPars + 'attribute float heat; varying float vHeat;', vMain: CLAY_TRI.vMain + 'vHeat = heat;',
  fPars: `varying float vHeat;\n${CLAY_TRI.fPars}\n${HOLES_GLSL}\n${GLSL_TEMP}`,
  discard: '{ vec3 lp = (gl_FrontFacing ? vWPos : capP) - vec3(0.0, FY, 0.0); if (inArch(lp) || inTuyere(lp)) discard; }',
  color: 'float dtl = triD(vWPos, vWN, 1.7); diffuseColor.rgb *= mix(0.7, 1.2, dtl);',
  normal: bumpN(1.7, 1.8), cap: CLAY_SECTION,
  emissive: /* glsl */`{
    float h = vHeat;
    if (!gl_FrontFacing) { vec3 lp = capP - vec3(0.0, FY, 0.0); float d = length(lp.xz) - innerRg(lp.y); h = heatAtG(lp.y) * exp(-max(d, 0.0) / 0.03) * 0.85; }
    float fl = 0.8 + 0.3 * bNoise(vWPos * 18.0 + vec3(0.0, uTime * 1.5, 0.0)) + 0.25 * uBlast;
    totalEmissiveRadiance += heatRamp(h * 0.95) * h * h * h * 1.5 * uFire * fl;
  }`,
});
const body = new THREE.Mesh(ringLathe(bodyProfile, 112, (q) => q.r, {
  disp: (q, th) => {
    const cx = Math.cos(th), sz = Math.sin(th), y = q.y, w = q.tag === 2 ? 1 : q.tag === 1 ? 0.6 : q.tag === 0 ? 0.45 : 0.5;
    return { r: w * (0.012 * fbm3(cx * 1.6, y * 2.4, sz * 1.6, 4) + 0.004 * n3(cx * 7, y * 8, sz * 7)) + (q.tag === 2 ? 0.006 * Math.sin(2 * th + 0.7) * sstep(0.0, 0.4, y) : 0) };
  },
  color: (q, th, x, y, z, c) => furnaceColor(q.tag, th, y, c),
  attrs: { heat: (q, th, x, y) => q.tag === 0 ? heatAt(y) : q.tag === 1 ? 0.3 * sstep(0.2, 0.14, q.r) : 0 },
}), clayMat);
body.castShadow = true; body.receiveShadow = true;
furnace.add(body);

/* ---- low clay plinth and its edging stones ---- */
const earthMat = patchMat(new THREE.MeshStandardMaterial({ color: C('#6a523e'), roughness: 1 }), {
  ...CLAY_TRI, key: 'plinth', color: 'diffuseColor.rgb *= mix(0.65, 1.15, triD(vWPos, vWN, 2.3));', normal: bumpN(2.3, 1.2),
  cap: 'diffuseColor.rgb = vec3(0.3, 0.23, 0.17) * (0.8 + 0.4 * bNoise(capP * 90.0));',
});
const plinth = new THREE.Mesh(ringLathe(rings([[0, 0.125], [0.5, 0.124], [0.66, 0.12], [0.78, 0.088], [0.88, 0.035], [0.95, -0.02], [0.95, -0.14], [0, -0.14]]), 96, (q) => q.r, {
  disp: (q, th) => ({ r: 0.015 * fbm3(Math.cos(th) * 2, q.y, Math.sin(th) * 2, 3) * sstep(0.4, 0.8, q.r) }),
}), earthMat);
plinth.receiveShadow = true; scene.add(plinth);

const stoneMat = patchMat(new THREE.MeshStandardMaterial({ roughness: 0.85, flatShading: true }), { key: 'stones', cap: 'diffuseColor.rgb = vec3(0.3, 0.29, 0.28);' });
(() => {
  const g = lump(1, 0.3, 4), N = 26, mesh = new THREE.InstancedMesh(g, stoneMat, N), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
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
  ...CLAY_TRI, key: 'plug', color: 'diffuseColor.rgb *= mix(0.72, 1.15, triD(vWPos, vWN, 2.2));',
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
  ...CLAY_TRI, key: 'tuyere', fPars: CLAY_TRI.fPars + `const vec3 TIP = vec3(${f4(TIP_W.x)}, ${f4(TIP_W.y)}, ${f4(TIP_W.z)});`,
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
const chargeGeo = lump(1, 0.3, 21);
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
// `sunk` is how far the charge has gone down, in metres
function updateInterior(sunk) {
  const { m4, P, S, c } = _im, heatA = charge.geometry.attributes.aHeat;
  const H = CH.yTop - CH.yBot;
  for (let i = 0; i < chargeData.length; i++) {
    const d = chargeData[i];
    const y = CH.yTop - (((CH.yTop - d.y0 + sunk) % H) + H) % H;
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
const poleMat = new THREE.MeshStandardMaterial({ map: barkT, vertexColors: true, roughness: 0.95, color: new THREE.Color(2.1, 2.0, 1.9) });       // logGeo pieces, bark on
const ironMat = new THREE.MeshStandardMaterial({ color: C('#2e2b29'), roughness: 0.55, metalness: 0.75 });
const leatherMat = new THREE.MeshStandardMaterial({ map: leatherTex, bumpMap: leatherTex, bumpScale: 1.2, roughness: 0.72, side: THREE.DoubleSide });
leatherTex.repeat.set(2, 1);
const BB = groundH(BENCH.x, BENCH.z) + BENCH.h;
(() => {
  const g = ringLathe(rings([[0, BENCH.h], [0.35, BENCH.h], [0.5, BENCH.h - 0.02], [0.58, BENCH.h - 0.08], [0.62, 0.0], [0.62, -0.1], [0, -0.1]]), 48, (q) => q.r, {
    disp: (q, th) => ({ r: 0.02 * fbm3(Math.cos(th) * 2, q.y * 3, Math.sin(th) * 2, 3) }),
  });
  g.scale(0.9, 1, 1.08);
  const m = new THREE.Mesh(g, patchMat(new THREE.MeshStandardMaterial({ color: C('#5b4633'), roughness: 1 }), { ...CLAY_TRI, clip: false, key: 'bench', color: 'diffuseColor.rgb *= mix(0.65, 1.2, triD(vWPos, vWN, 1.6));', normal: bumpN(1.6, 1.6) }));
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
  // p: where the bag is in its stroke, 0..1 (press, open the slit, lift, close it)
  pose(p) {
    let k, my, gap, blast = 0;
    if (p < 0.42) { const e = easeIO(p / 0.42); k = 1 - 0.8 * e; my = lerp(0.3, 0.075, e); gap = 0.006; blast = Math.sin(Math.PI * p / 0.42); }
    else if (p < 0.5) { const e = (p - 0.42) / 0.08; k = 0.2; my = 0.075; gap = lerp(0.006, 0.1, e); }
    else if (p < 0.92) { const e = easeIO((p - 0.5) / 0.42); k = 0.2 + 0.8 * e; my = lerp(0.075, 0.3, e); gap = 0.1; }
    else { const e = (p - 0.92) / 0.08; k = 1; my = 0.3; gap = lerp(0.1, 0.006, e); }
    return { k, my, gap, blast };
  }
  // stroke: strokes worked so far; the two bags are half a stroke apart
  update(stroke, dt = 0, active = true) {
    this.act += ((active ? 1 : 0) - this.act) * Math.min(1, dt * 2.5);
    const a = this.pose(((stroke + this.phase) % 1 + 1) % 1), rest = { k: 0.9, my: 0.26, gap: 0.006 }, w = this.act;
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
const STROKE = 2.3;      // seconds for one full stroke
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
const pieceGeo = charcoalGeo(), poles = new Batch();
const PALE = new THREE.Color(2.5, 2.05, 1.5);       // cut ends, bright enough to read through the dark bark texture
const pole = (a, b, r0, r1 = r0, o = {}) => poles.add(logGeo(a, b, r0, r1, { seg: 9, rows: 3, end: PALE, seed: poles.parts.length * 1.7, ...o }));
const charcoalMat = new THREE.MeshStandardMaterial({ color: C('#ffffff'), roughness: 0.5, metalness: 0.35, flatShading: true });
const charColor = (c) => c.setRGB(0.012, 0.012, 0.011).lerp(C('#2a2824'), rand() * 0.9);
const oreGeo = lump(0, 0.35, 5), oreMat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.05, flatShading: true });
const oreColor = (c) => c.set('#6e2e1b').lerp(C(rand() < 0.5 ? '#8d4a2a' : '#3c2018'), rand());        // roasted: red
const rawColor = (c) => c.set('#6a4a26').lerp(C(rand() < 0.5 ? '#74522b' : '#3a2b1e'), rand());        // bog ore as dug: rusty brown
// the body of a heap, drawn as packed pieces `cell` metres across, so no bare mound shows between the loose ones
const packedMat = (color, cell) => patchMat(new THREE.MeshStandardMaterial({ color: C(color), roughness: 0.9 }), {
  clip: false, key: 'packed' + cell, fPars: 'vec3 gPk;',
  color: `{ vec2 cid; vec3 v = bVor(vWPos.xz / ${f4(cell)}, cid); gPk = vec3(bHash2(cid), bHash2(cid + 7.3).x); diffuseColor.rgb *= (0.45 + 1.1 * gPk.z) * mix(0.25, 1.0, smoothstep(0.02, 0.22, v.y)); }`,
  normal: 'normal = normalize(normal + (viewMatrix * vec4(gPk - 0.5, 0.0)).xyz * 1.1);',
});
// a heap: a mound from a [radius, height] table, strewn with pieces
function heap(s, table, color, { n, g, mat, size, sy = 0.8, colorFn, rim = 0, squash = 1 }) {
  const y = gyAt(s), rMax = table[table.length - 1][0], h = heapH(table), m = mound(table, 40, packedMat(color, (size[0] + size[1]) * 0.6));
  m.position.set(s.x, y, s.z); m.scale.z = squash; m.castShadow = true; scene.add(m);
  const loose = scatterOn(new THREE.InstancedMesh(g, mat, n), n, (r) => (r > rMax ? 0 : h(r)), rMax + rim, size[0], size[1], sy, colorFn, V3(s.x, y, s.z), squash);
  loose.castShadow = false; scene.add(loose);       // the mound's shadow is enough
}

/* ---- charcoal store: an open-fronted lean-to, high enough to walk into ---- */
(() => {
  const s = SITES.charcoal, gy = gyAt(s), W = 1.1, D = 1.0, HF = 2.12, HB = 1.5, slope = Math.atan2(HF - HB, 2 * D);
  heap({ x: s.x, z: s.z - 0.05 }, [[0, 0.62], [0.3, 0.57], [0.6, 0.38], [0.82, 0.16], [0.98, 0.0]], '#0f0d0c', { n: 1000, g: pieceGeo, mat: charcoalMat, size: [0.05, 0.1], sy: 1, colorFn: charColor, rim: 0.06, squash: 0.84 });
  for (const dx of [-W, W]) for (const [dz, h] of [[-D, HB], [D, HF]]) { const x = s.x + dx, z = s.z + dz, y = groundH(x, z); pole(V3(x + rr(-0.02, 0.02), y - 0.1, z), V3(x, gy + h, z), 0.06, 0.05); }
  pole(V3(s.x - W - 0.2, gy + HF + 0.04, s.z + D), V3(s.x + W + 0.2, gy + HF + 0.03, s.z + D), 0.05, 0.042);
  pole(V3(s.x - W - 0.2, gy + HB + 0.03, s.z - D), V3(s.x + W + 0.2, gy + HB + 0.04, s.z - D), 0.05, 0.042);
  const at = (dz) => gy + lerp(HB, HF, (dz + D) / (2 * D)) + 0.11;
  for (let i = 0; i < 6; i++) { const x = s.x - W - 0.12 + i * (2 * W + 0.24) / 5; pole(V3(x, at(-D - 0.24), s.z - D - 0.24), V3(x + rr(-0.03, 0.03), at(D + 0.24), s.z + D + 0.24), 0.032, 0.026, { seg: 7 }); }
  for (let i = 0; i < 6; i++) { const dz = -D - 0.1 + i * (2 * D + 0.2) / 5; pole(V3(s.x - W - 0.24, at(dz) + 0.045, s.z + dz), V3(s.x + W + 0.24, at(dz) + 0.045, s.z + dz), 0.014, 0.012, { seg: 5, rows: 1 }); }
  // the back is closed with rough poles laid between the posts
  for (let i = 0; i < 9; i++) pole(V3(s.x - W - 0.06, gy + 0.08 + i * 0.155, s.z - D - 0.07 + rr(-0.012, 0.012)), V3(s.x + W + 0.06, gy + 0.08 + i * 0.155 + rr(-0.02, 0.02), s.z - D - 0.07), 0.066, 0.056, { seg: 8 });
  thatchTex.repeat.set(3, 3);
  const g = new THREE.BoxGeometry(2 * W + 0.62, 0.17, (2 * D + 0.7) / Math.cos(slope), 26, 2, 22); jitter(g, 0.035, 5);
  const roof = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: thatchTex, bumpMap: thatchTex, bumpScale: 3, color: C('#b9a581'), roughness: 1 }));
  roof.position.set(s.x, at(0) + 0.14, s.z); roof.rotation.x = -slope; roof.castShadow = roof.receiveShadow = true; scene.add(roof);
})();

/* ---- baskets for carrying charcoal and ore ---- */
wickerTex.repeat.set(7, 2);
const wickerMat = new THREE.MeshStandardMaterial({ map: wickerTex, bumpMap: wickerTex, bumpScale: 2, roughness: 0.92, side: THREE.DoubleSide }), rimMat = new THREE.MeshStandardMaterial({ color: C('#7a5a36'), roughness: 0.9 });
function basket(x, z, { size = 1, fill } = {}) {
  const y = groundH(x, z), g = new THREE.Group(); g.position.set(x, y, z); g.scale.setScalar(size);
  const b = new THREE.Mesh(new THREE.LatheGeometry([[0.001, 0.004], [0.15, 0.004], [0.165, 0.02], [0.195, 0.15], [0.215, 0.27], [0.22, 0.29]].map(([r, h]) => new THREE.Vector2(r, h)), 32), wickerMat); b.castShadow = b.receiveShadow = true;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.014, 8, 32), rimMat); rim.rotation.x = Math.PI / 2; rim.position.y = 0.29; rim.castShadow = true; g.add(b, rim); scene.add(g);
  if (fill) { const n = fill.n; scene.add(scatterOn(new THREE.InstancedMesh(fill.g, fill.mat, n), n, (r) => size * 0.27 + 0.05 * (1 - r / 0.19), 0.19 * size, fill.size[0], fill.size[1], fill.sy ?? 1, fill.colorFn, V3(x, y, z))); }
}
const coalFill = { n: 60, g: pieceGeo, mat: charcoalMat, size: [0.045, 0.075], colorFn: charColor }, oreFill = { n: 170, g: oreGeo, mat: oreMat, size: [0.018, 0.034], sy: 0.8, colorFn: oreColor };
basket(-0.86, -0.92, { fill: coalFill }); basket(-0.3, -1.24, { size: 0.85, fill: oreFill });
basket(-0.55, -3.45, { fill: coalFill }); basket(4.42, 0.72, { size: 0.95 });

/* ---- the ore: raw, roasted, broken on the stone, then heaped ready to charge ---- */
heap(SITES.raw, [[0, 0.34], [0.22, 0.3], [0.4, 0.17], [0.54, 0.0]], '#6a4a26', { n: 420, g: lump(0, 0.4, 41), mat: oreMat, size: [0.032, 0.085], colorFn: rawColor, rim: 0.1 });
heap(SITES.ore, [[0, 0.32], [0.25, 0.28], [0.45, 0.16], [0.6, 0.0]], '#64291a', { n: 700, g: oreGeo, mat: oreMat, size: [0.018, 0.045], colorFn: oreColor, rim: 0.05, squash: 0.92 });
(() => {
  const c = SITES.crush, cy = gyAt(c), stone = new THREE.MeshStandardMaterial({ color: C('#6e6860'), roughness: 0.9, flatShading: true });
  const slab = new THREE.Mesh(lump(2, 0.15, 12, [1, 0.35, 0.8]), stone); slab.scale.setScalar(0.42); slab.position.set(c.x, cy + 0.05, c.z); slab.castShadow = slab.receiveShadow = true; scene.add(slab);
  const hs = new THREE.Mesh(lump(2, 0.12, 13), stone); hs.scale.set(0.075, 0.065, 0.085); hs.position.set(c.x + 0.15, cy + 0.24, c.z - 0.05); hs.castShadow = true; scene.add(hs);
  scene.add(scatterOn(new THREE.InstancedMesh(oreGeo, oreMat, 70), 70, () => 0.187, 0.23, 0.008, 0.02, 0.8, oreColor, V3(c.x - 0.05, cy, c.z + 0.02)));
  scene.add(scatterOn(new THREE.InstancedMesh(oreGeo, oreMat, 90), 90, () => 0, 0.72, 0.008, 0.022, 0.8, oreColor, V3(c.x, cy, c.z)));     // chips on the ground
})();
const hearthGlowMat = patchMat(new THREE.MeshStandardMaterial({ map: barkT, color: C('#5a4e46'), roughness: 0.9 }), {
  clip: false, key: 'embers',
  emissive: '{ float n = bFbm(vWPos * 22.0 + vec3(0.0, uTime * 0.25, 0.0)); float h = smoothstep(0.5, 0.78, n) * (0.75 + 0.35 * sin(uTime * 3.0 + n * 20.0)); totalEmissiveRadiance += heatRamp(0.4 + 0.5 * h) * h * 2.6; }',
});
const hearthOre = lumpField(oreGeo, 70);
(() => {
  const h = HEARTH, gy = gyAt(h), ring = new THREE.InstancedMesh(lump(1, 0.3, 14), new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true }), 12);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
  for (let i = 0; i < 12; i++) {
    const a = i / 12 * TAU + rr(-0.1, 0.1), x = h.x + Math.cos(a) * 0.5, z = h.z + Math.sin(a) * 0.5, s = rr(0.08, 0.12);
    q.setFromEuler(new THREE.Euler(rr(-0.3, 0.3), -a, rr(-0.3, 0.3)));
    m4.compose(V3(x, groundH(x, z) + s * 0.3, z), q, V3(s * 1.3, s * 0.9, s)); ring.setMatrixAt(i, m4);
    c.set('#5d5852').lerp(C('#2d2622'), rand() * 0.7); ring.setColorAt(i, c);
  }
  ring.castShadow = ring.receiveShadow = true; scene.add(ring);
  const logs = new Batch();
  for (let i = 0; i < 5; i++) { const a = i * 0.68 + 0.3, x = Math.cos(a) * 0.32, z = Math.sin(a) * 0.32, y = gy + 0.05 + i * 0.024, t = rr(-0.03, 0.03); logs.add(logGeo(V3(h.x - x, y - t, h.z - z), V3(h.x + x, y + t, h.z + z), 0.052, 0.042, { seg: 9, rows: 4, rough: 0.12, seed: i * 2.3 })); }
  scene.add(logs.mesh(hearthGlowMat));
  const P = V3(), ha = hearthOre.geometry.attributes.aHeat;
  for (let i = 0; i < 70; i++) {
    const a = rand() * TAU, r = 0.28 * Math.sqrt(rand()), s = rr(0.02, 0.04);
    P.set(h.x + Math.cos(a) * r, gy + 0.08 + 0.1 * (1 - r / 0.28) + rand() * 0.03, h.z + Math.sin(a) * r);
    q.random(); m4.compose(P, q, V3(s, s * 0.8, s)); hearthOre.setMatrixAt(i, m4); hearthOre.setColorAt(i, oreColor(c)); ha.array[i] = rr(0.25, 0.55) * (1 - r / 0.4);
  }
  hearthOre.castShadow = true; scene.add(hearthOre);
  hearthLight.position.set(h.x, gy + 0.4, h.z);
})();

/* ---- slag: the heap, the tapping pit, the runner and old tap-slag cakes ---- */
const slagSolidMat = new THREE.MeshStandardMaterial({ roughness: 0.32, metalness: 0.25, flatShading: true });
const slagColor = (c) => c.set('#2a2826').lerp(C(rand() < 0.15 ? '#5a3524' : rand() < 0.1 ? '#8a4a32' : '#151414'), rand());
(() => {
  heap(SITES.slag, [[0, 0.56], [0.35, 0.48], [0.65, 0.3], [0.92, 0.09], [1.05, 0.0]], '#1b1918', { n: 720, g: lump(0, 0.6, 15, [1, 0.6, 1]), mat: slagSolidMat, size: [0.03, 0.095], sy: 0.7, colorFn: slagColor, rim: 0.22, squash: 0.85 });
  // pit floor: a solidified cake from earlier taps
  const mat = new THREE.MeshStandardMaterial({ color: C('#211e1c'), roughness: 0.46, metalness: 0.2 });
  const cake = new THREE.Mesh(lump(3, 0.25, 16, [1, 0.16, 1]), mat);
  cake.scale.setScalar(0.3); cake.position.set(PIT.x, gyAt(PIT) + 0.02, PIT.z); cake.receiveShadow = true; scene.add(cake);
  // old cakes that were levered out of the pit, on their way to the heap
  [[-1.72, 0.52, 0.22], [-1.62, -0.6, 0.19], [-3.75, 0.1, 0.27], [-3.68, -1.5, 0.22], [-4.35, 0.42, 0.2]].forEach(([x, z, sc], i) => {
    const c = new THREE.Mesh(lump(3, 0.3, 17 + i, [1, 0.17, 0.8]), mat); c.scale.setScalar(sc); c.rotation.y = rand() * TAU; c.rotation.z = rr(-0.15, 0.15);
    c.position.set(x, groundH(x, z) + 0.01, z); c.castShadow = c.receiveShadow = true; scene.add(c);
  });
})();
const FLOW = (() => {
  // dense samples, kept above the ground as drawn
  const pts = [V3(-0.6, FY + ARCH.yb + 0.04, 0), V3(-0.655, FY + 0.012, 0.004)];
  const hAt = (x, z) => { let m = -1; for (const [dx, dz] of [[0, 0], [0.03, 0], [-0.03, 0], [0, 0.03], [0, -0.03]]) m = Math.max(m, surfaceH(x + dx, z + dz), meshH(x + dx, z + dz)); return m; };
  for (let x = -0.72; x > -1.28; x -= 0.04) { const z = 0.024 * Math.sin(Math.PI * clamp((x + 0.66) / -0.62, 0, 1)); pts.push(V3(x, hAt(x, z) + 0.014, z)); }
  return pts;
})();
const FLOWU = { uFront: { value: 0 }, uFlowHeat: { value: 0 } };
const runnerPts = FLOW.slice(1);
const oldFlow = new THREE.Mesh(ribbon(runnerPts, (t) => 0.07 + 0.05 * t + 0.015 * Math.sin(t * 19), 0.0, 60), new THREE.MeshStandardMaterial({ color: C('#1f1c1b'), roughness: 0.3, metalness: 0.25 }));
oldFlow.receiveShadow = true; scene.add(oldFlow);
const flowMat = lavaMat(patchMat, FLOWU, 'flow', { hot: false, gain: 3.0 });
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

/* ---- the anvil stone, hammer, tongs and a finished bar ---- */
const ANVIL = (() => {
  const s = SITES.anvil, gy = gyAt(s);
  const g = lump(3, 0.15, 33), p = g.attributes.position;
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
  // the iron bar for piercing the plug, leaning on the shaft; the cross-section takes it away with the front half
  const th = 1.95, y1 = 1.2, foot = V3(Math.cos(th) * 0.98, 0.03, Math.sin(th) * 0.98), r1 = outerR(y1 - FY) + 0.022, top = V3(Math.cos(th) * r1, y1, Math.sin(th) * r1), dir = top.clone().sub(foot).normalize();
  const m = ironMat.clone(); m.clippingPlanes = [cutPlane]; m.clipShadows = true;
  const poker = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.011, 1.45, 7), m); poker.quaternion.setFromUnitVectors(V3(0, 1, 0), dir); poker.position.copy(foot).addScaledVector(dir, 0.725); poker.castShadow = true; scene.add(poker);
})();

/* ---- firewood, stacked between stakes ---- */
(() => {
  const s = SITES.wood, gy = gyAt(s), yaw = 1.0, ux = Math.cos(yaw), uz = -Math.sin(yaw), at = (a, b, y) => V3(s.x + ux * a - uz * b, gy + y, s.z + uz * a + ux * b);   // a across the stack, b along the logs
  [6, 5, 6, 5, 4].forEach((n, row) => {
    for (let i = 0; i < n; i++) { const r = rr(0.052, 0.07), a = (i - (n - 1) / 2) * 0.142, sh = rr(-0.05, 0.05), y = 0.07 + row * 0.121; pole(at(a, -0.42 + sh, y), at(a + rr(-0.02, 0.02), 0.42 + sh, y + rr(-0.01, 0.01)), r, r * rr(0.85, 1), { rough: 0.12, rows: 2 }); }
  });
  for (const a of [-0.49, 0.49]) for (const b of [-0.27, 0.27]) pole(at(a, b, -0.1), at(a * 1.05, b, 0.86 + rr(-0.06, 0.06)), 0.026, 0.02, { seg: 7 });
})();
scene.add(poles.mesh(poleMat));

/* =====================================================================
   Fire, sparks and smoke
   ===================================================================== */
const flames = createFlames(scene, camera, SU.uTime);
const mouthU = { uPower: { value: 1 }, uBright: { value: 2.6 } }, hearthU = { uPower: { value: 0.55 }, uBright: { value: 1.7 } };
const MOUTH = V3(0, FY + 1.46, 0);
[[0.58, 0.95, 1.3, 0], [0.5, 0.85, 4.7, 1.05], [0.48, 0.78, 8.1, -1.05]].forEach(([w, h, s, y]) => flames.sheet(MOUTH, w, h, s, mouthU, y));
const HEARTH_P = V3(HEARTH.x, gyAt(HEARTH) + 0.05, HEARTH.z);
[[0.42, 0.55, 2.2, 0], [0.36, 0.45, 6.6, 1.2]].forEach(([w, h, s, y]) => flames.sheet(HEARTH_P, w, h, s, hearthU, y));

const glowTex = canvasTex(128, (g, S) => { const gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, S, S); }, { repeat: false });
const raceway = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: new THREE.Color(2.4, 1.1, 0.35), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
raceway.position.copy(TIP_W).add(V3(-0.07, -0.025, 0)); raceway.scale.setScalar(0.13); scene.add(raceway);

const parts = (n, o) => new Particles(scene, camera, n, o), puff = { blending: THREE.NormalBlending, map: puffTex, sort: true };
const sparks = parts(260, { stretch: 0.09 }), smoke = parts(110, puff), embers = parts(60, { stretch: 0.06 }), hearthSmoke = parts(40, puff);
const forgeSparks = parts(260, { stretch: 0.05 }), airflow = parts(200, { stretch: 0.05 }), dust = parts(40, puff);

const smokeCol = new THREE.Color('#4a403b');
let smokeAlpha = 0.5;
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
  charcoal: { name: 'Charcoal', at: [SITES.charcoal.x + 0.35, gyAt(SITES.charcoal) + 0.66, SITES.charcoal.z + 0.3], cam: { p: [-1.45, 1.6, -1.6], t: [-1.25, 0.65, -4.6] },
    text: ['Fuel and chemical reagent in one: burning in a limited supply of air, it makes the carbon monoxide that reduces the ore. A smelt could burn as much charcoal as ore or more, and making it took a great deal of woodland.'] },
  ore: { name: 'Roasted ore', at: [SITES.ore.x, gyAt(SITES.ore) + 0.38, SITES.ore.z + 0.25], cam: { p: [2.75, 1.25, -1.75], t: [1.75, 0.2, -3.6] },
    text: ['Roasted, broken into small pieces and heaped within reach of the furnace, ready to charge. Roasting turns most ores to hematite, which gives the heap its red colour.'] },
  raw: { name: 'Raw ore', flip: true, at: [SITES.raw.x, gyAt(SITES.raw) + 0.42, SITES.raw.z + 0.15], cam: { p: [6.0, 1.35, 2.2], t: [5.0, 0.2, 0.1] },
    text: ['Ore as it was dug. Bog iron ore, which forms in wetlands, was a common source in northern Europe; elsewhere smelters used hematite, magnetite or limonite.'] },
  crush: { name: 'Crushing stone', at: [SITES.crush.x + 0.1, gyAt(SITES.crush) + 0.3, SITES.crush.z + 0.1], cam: { p: [4.75, 1.25, -2.75], t: [3.65, 0.15, -4.1] },
    text: ['A flat slab where the roasted ore was broken up with a hand-held stone. Roasting has already cracked it, so it crumbles easily.'] },
  hearth: { name: 'Roasting hearth', flip: true, at: [HEARTH.x, gyAt(HEARTH) + 0.6, HEARTH.z + 0.2], cam: { p: [5.9, 1.4, -0.45], t: [4.45, 0.2, -2.0] },
    text: ['An open fire where raw ore was heated to drive off water and make it brittle and porous before smelting.'] },
  slagheap: { name: 'Slag heap', at: [SITES.slag.x, gyAt(SITES.slag) + 0.68, SITES.slag.z + 0.2], cam: { p: [-3.3, 1.55, 1.25], t: [-4.9, 0.25, -1.0] },
    text: ['Waste from smelt after smelt piles up beside the furnace. These heaps outlast everything else and are often the main clue that iron was once made at a site. The biggest hold many thousands of tonnes.'] },
  anvil: { name: 'Anvil stone', at: [ANVIL.x + 0.3, ANVIL.top - 0.12, ANVIL.z + 0.12], cam: { p: [-1.55, 1.2, 3.85], t: [-2.7, 0.4, 2.6] },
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
  { id: 'overview', kicker: 'Overview', title: 'The bloomery', cam: { p: [5.0, 3.3, 9.0], t: [1.4, 0.55, -0.8] }, state: {},
    body: ['A bloomery is a small clay furnace for smelting iron. Charcoal burns in a blast of air from bellows, and the carbon monoxide it gives off pulls oxygen out of the ore.',
      'Iron melts at 1,538 °C, hotter than these furnaces could reach. Instead the metal gathers as a glowing, spongy lump, the bloom, which smiths hammered into wrought iron. From the start of the Iron Age, around 1200 BCE, until the late Middle Ages, almost all iron outside China was made this way.'],
    facts: [['~1,300 °C', 'hottest point, in front of the tuyère'], ['1,538 °C', 'melting point of iron, never reached'], ['4–10 hours', 'for a single smelt'], ['A few kg', 'of iron in a typical bloom']],
    note: 'Follow the smelt with the arrows below, or click any label.' },
  { id: 'roasting', kicker: 'Step 1 of 7', title: 'Roasting the ore', cam: { p: [6.35, 1.75, 0.55], t: [3.75, 0.25, -2.4] }, state: {},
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
  { id: 'hammering', kicker: 'Step 7 of 7', title: 'Hammering the bloom', cam: { p: [-1.45, 1.25, 3.95], t: [-2.7, 0.42, 2.6] }, state: { bellows: false, fire: 0.3, bloom: 'anvil', forge: true },
    body: ['While still glowing, the bloom is beaten on a stone anvil. Each blow squeezes out liquid slag and welds the iron grains into a solid mass.',
      'After repeated reheating and hammering it becomes a dense bar of wrought iron, ready to be forged into tools and weapons. Fine threads of slag stay trapped inside, a fingerprint that still lets archaeologists recognise bloomery iron.'],
    facts: [['Wrought iron', 'low in carbon, tough and easy to forge'], ['Slag threads', 'the signature of bloomery iron']] },
  { id: 'legacy', kicker: 'Afterwards', title: 'What the bloomery left behind', cam: { p: [6.6, 8.0, 10.0], t: [0.9, 0.2, -0.9] }, state: { bellows: false, fire: 0.15, bloom: 'anvil' },
    body: ['A bloomery could not melt iron, so every bloom was hard won. China was casting iron from blast furnaces by around the 5th century BCE; in Europe, larger water-powered bloomeries and then blast furnaces took over between the 12th and 15th centuries.',
      'In parts of Africa and Asia bloomery smelting carried on into the 20th century. Across Europe, Africa and Asia, heaps of slag like this one are often the only trace left of an ancient ironworks.'],
    facts: [['~1200 BCE', 'iron smelting becomes widespread'], ['20th century', 'still practised in some places']] },
];

/* =====================================================================
   Labels in the scene
   ===================================================================== */
const labels = createLabels({
  scene, camera, cutPlane, parts: PARTS, onPick: (k) => ui.showPart(k), isOn: () => S.labels,
  occluders: [body, plinth], insideFar: 6.5, cutMargin: 0.03, clipMargin: 0.08, hidMargin: 0.08,
});
ZONES.forEach((z) => {
  const xr = outerR(z.y) + 0.16;
  labels.addZone(z, V3(innerR(z.y) * 0.15, FY + z.y, 0.002), V3(xr, FY + z.y, 0.002), 0.008);
});

/* =====================================================================
   State, steps and controls
   ===================================================================== */
const S = { stage: 0, cut: 0, cutT: 0, fire: 1, fireT: 1, bellows: true, tapping: false, forging: false, labels: true, paused: false, blastS: 0, stroke: 0, sunk: 0, front: 0, flowHeat: 0, pool: 0 };
const B = { mode: 'inside', t: 0, heat: 0.9, flat: 0, strikeT: 0, struck: false };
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
const CARRY = 2.8;       // seconds from the furnace to the anvil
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
    B.t += dt; const k = easeIO(Math.min(1, B.t / CARRY)), p = V3(), dir = V3().lerpVectors(DIR_GROUND, DIR_ANVIL, k).normalize();
    bez(BLOOM_GROUND, V3((BLOOM_GROUND.x + BLOOM_ANVIL.x) / 2, BLOOM_ANVIL.y + 0.35, (BLOOM_GROUND.z + BLOOM_ANVIL.z) / 2), BLOOM_ANVIL, k, p);
    bloom.position.copy(p); placeTongs(p.clone().addScaledVector(dir, -0.07), dir);
    if (B.t >= CARRY) bloomOnAnvil();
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
  night: { top: '#03050b', mid: '#0a0f1e', hor: '#18203a', ground: '#08080a', sunCol: '#a9bcff', sunI: 0.35, sunDir: [0.35, 0.55, -0.6], sunSize: 0.3, stars: 1, hemiSky: '#3a4a78', hemiGround: '#1a1410', hemiI: 0.5, fog: '#0c0f18', fogD: 0.014, exposure: 1.25, fireMul: 1.35, smoke: '#2c2623', smokeA: 0.5, cap: 0.22, bloom: 0.6, fillCol: '#8496d0', fillI: 0.22 },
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
  const CRICKETS = [[V3(-5.4, 0.05, 4.6), 4250], [V3(6.8, 0.05, -3.9), 4600], [V3(-7.0, 0.1, -4.8), 3950], [V3(4.6, 0.05, 5.4), 4400]];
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
window.bloomery = { AUD, camera, controls, goStage, setTOD, setCut, setPause, S, B, scene, renderer, SITES, groundH: surfaceH };

/* =====================================================================
   Main loop
   ===================================================================== */
ui.start();
startLoop({ stage, cutaway, S, flights, viewOffset, tod, followFill, labels, audio: AUD, mark: 'bloomery', update: (dt, rdt, simT, cz) => {
  // fire and blast
  S.fire += (S.fireT - S.fire) * Math.min(1, rdt * 0.8);
  if (S.bellows) S.stroke += dt / STROKE;
  bagA.update(S.stroke, dt, S.bellows); bagB.update(S.stroke, dt, S.bellows);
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
  tapGlow.visible = plug.visible;
  forgeLight.position.copy(bloom.parent === scene ? bloom.position : BLOOM_W).add(V3(0, 0.32, 0.05));
  forgeLight.intensity = bloom.parent === scene ? 1.3 * B.heat : 0;

  S.sunk += CH.v * dt;          // the charge sinks as the charcoal burns away
  updateInterior(S.sunk);
  updateEffects(dt, S.fire, S.blastS, S.cut);
  flames.face();
} });
