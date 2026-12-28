/* =====================================================================
   Medieval European blast furnace (modelled on Lapphyttan, near Norberg in
   Sweden, about 1150-1350, and on the working reconstruction Nya Lapphyttan).
   The page-specific scene, content and sound; the shared machinery lives in
   ../shared/.
   ===================================================================== */
import * as THREE from 'three';
import { setLoad, makeRandom, mulberry32, clamp, lerp, sstep, V3, C, TAU, easeIO, f4, piecewise, glslPW } from '../shared/core.js';
import { createStage } from '../shared/stage.js';
import { createCutaway } from '../shared/cutaway.js';
import { makeClayDetail, makeGroundDetail, makePuffTex, makeLeatherTex, woodTex, makeWickerTex } from '../shared/textures.js';
import { createSky, createDaylight, makeFillFollower } from '../shared/sky.js';
import { createLabels } from '../shared/labels.js';
import { mountChrome, createStoryUI } from '../shared/ui.js';
import { createTOD, applyOutdoor } from '../shared/tod.js';
import { createFlights, createViewOffset } from '../shared/camera.js';
import { createAudio } from '../shared/audio.js';
import { startLoop } from '../shared/loop.js';
import { Batch, logGeo, plankGeo, blockGeo, ringLathe, latheSolid, hollowTube, createGeo } from '../shared/geometry.js';
import { TRIPLANAR, bumpN, capBias, PIECE, WOOD, CHARGE } from '../shared/surfaces.js';
import { createCharge } from '../shared/charge.js';
import { Particles, createFlames, sparkColor } from '../shared/particles.js';
import { ribbon, lavaMat, waterMat } from '../shared/flow.js';
import { makeGround, makeGrass, spruceGeo, birchGeo, treeMat, plant, makeRidge } from '../shared/landscape.js';

mountChrome({
  tod: ['day', 'dusk', 'night'],
  cutInfo: `<p>Slices the furnace open from the bellows side, through the middle of the tuy&egrave;re, so you can see how the walls are built up, the column of ore and charcoal sinking through the narrow shaft, and the small hearth where liquid iron and slag collect.</p>`,
  navLabel: 'Steps of the process',
});
setLoad('Building the ironworks…');

const { rand, rr, n2, n3, fbm2, fbm3 } = makeRandom(1150);
const { paint, jitter, lump, mound, heapH, scatterOn, charcoalGeo } = createGeo({ rand, rr, n3, fbm3 });

/* =====================================================================
   The furnace in numbers
   ---------------------------------------------------------------------
   Lapphyttan: a square furnace with outer walls about 5 m long and an
   octagonal shaft about 1 m across, which still stood 1.85 m above the
   hearth when it was excavated and was probably about a metre taller.
   Furnace-local coordinates: y = 0 is the hearth floor. The tapping arch
   opens toward +z, the bellows arch toward +x, the hillside is at -z.
   ===================================================================== */
const FY = 0.25;                // the hearth floor stands a little above the casting floor
const CUT_Z = -0.005;           // the cross-section runs through the tuyere
const HALF = 2.5;               // half the length of an outer wall
const STONE_TOP = 1.95, TOP = 3.3;                  // world heights: top of the stonework, top of the platform
const HX = 0.2, HZ = 0.32;                          // half-sizes of the oblong hearth
const AP_T = [[0, 0.2], [0.55, 0.22], [1.15, 0.52], [1.4, 0.54], [2.0, 0.5], [3.0, 0.4]];   // half the shaft's width across its flats
const SHAFT_H = 3.0, STOCK = 2.72, IRON_TOP = 0.1, SLAG_TOP = 0.23;
const apAt = (y) => piecewise(AP_T, y);
const planK = (y) => sstep(0.55, 1.15, y);          // oblong hearth below, octagon above
function rIn(y, th) {
  const c = Math.abs(Math.cos(th)), s = Math.abs(Math.sin(th));
  return lerp(Math.min(HX / Math.max(c, 1e-3), HZ / Math.max(s, 1e-3)), apAt(y) / Math.max(c, s, (c + s) * Math.SQRT1_2), planK(y));
}
const T_TABLE = [[-0.1, 1250], [0.15, 1350], [0.38, 1500], [0.6, 1400], [0.9, 1220], [1.3, 1020], [1.8, 820], [2.3, 600], [2.7, 400], [3.1, 260]];
const heatAt = (y) => clamp((piecewise(T_TABLE, y) - 450) / 1000, 0, 1);
const TUY = { a: V3(0.98, 0.44, 0), b: V3(0.165, 0.345, 0), rOut: 0.075, rIn: 0.04 };
// both arches: a passage that narrows and drops toward the hearth (world heights; d = distance from the shaft's axis)
const ARCH = { d0: 0.8, d1: HALF, w0: 0.45, w1: 0.95, h0: 1.0, h1: 1.72 };
const archW = (d) => lerp(ARCH.w0, ARCH.w1, (d - ARCH.d0) / (ARCH.d1 - ARCH.d0)), archH = (d) => lerp(ARCH.h0, ARCH.h1, (d - ARCH.d0) / (ARCH.d1 - ARCH.d0));

const GLSL_FURN = glslPW('apG', AP_T) + glslPW('tempAtG', T_TABLE) + /* glsl */`
float heatAtG(float y){ return clamp((tempAtG(y) - 450.0) / 1000.0, 0.0, 1.0); }
float dInner(vec3 lp){
  float l = max(length(lp.xz), 1e-4); vec2 n = abs(lp.xz) / l;
  float r = mix(min(${f4(HX)} / max(n.x, 1e-3), ${f4(HZ)} / max(n.y, 1e-3)), apG(lp.y) / max(max(n.x, n.y), (n.x + n.y) * 0.70711), smoothstep(0.55, 1.15, lp.y));
  float d = l - r; return lp.y < 0.0 ? max(-lp.y, d) : d;
}
float segD(vec3 p, vec3 a, vec3 b){ vec3 ab = b - a; float t = clamp(dot(p - a, ab) / dot(ab, ab), 0.0, 1.0); return length(p - (a + ab * t)); }
bool inPassage(float d, float u, float y){
  if (d < 0.62) return false; float t = (d - ${f4(ARCH.d0)}) / ${f4(ARCH.d1 - ARCH.d0)};
  return abs(u) < mix(${f4(ARCH.w0)}, ${f4(ARCH.w1)}, t) + 0.14 && y < mix(${f4(ARCH.h0)}, ${f4(ARCH.h1)}, t) + 0.08;
}
bool inTuy(vec3 p){ return segD(p, vec3(0.1, FY + 0.337, 0.0), vec3(1.2, FY + 0.466, 0.0)) < ${f4(TUY.rOut + 0.004)}; }
bool inHole(vec3 p){
  if (inPassage(p.z, p.x, p.y) || inPassage(p.x, p.z, p.y) || inTuy(p)) return true;
  return abs(p.x) < 0.19 && p.y > FY - 0.01 && p.y < FY + 0.42 && p.z > 0.2 && p.z < 0.95;   // the hearth runs forward under the front wall
}
`;

/* =====================================================================
   Renderer, scene, camera, cross-section
   ===================================================================== */
const stage = createStage({
  ariaLabel: '3D view of a medieval Swedish blast furnace and ironworks. Drag to orbit, scroll to zoom.',
  near: 0.08, far: 1400, camPos: [12, 6.4, 13.5], target: [0.8, 1.7, -0.8], minDistance: 0.9, maxDistance: 70,
});
const { renderer, scene, camera, controls, bloomPass } = stage;
const flights = createFlights(camera, controls);
const { flyTo } = flights;
const cutaway = createCutaway({ FY, glsl: GLSL_FURN, noCut: 60, from: 3.1, to: CUT_Z, dur: 1.4 });
const { SU, cutPlane, patchMat } = cutaway;

/* =====================================================================
   Textures
   ===================================================================== */
const clayDetail = makeClayDetail({ temper: 60, cracks: 26, crackAlpha: [0.25, 0.4] });
const groundDetail = makeGroundDetail({ pebbles: 900, pebbleR: 3.0, pebbleAlpha: [0.18, 0.35], streaks: 120, streakAlpha: 0.3 });
const puffTex = makePuffTex();
const leatherTex = makeLeatherTex('#6a452c', '#3c2618', '#8a6242');
const greyWood = woodTex(151, '#8b7f6f', '#463c31', '#b3a793', 170);     // weathered logs
const brownWood = woodTex(152, '#7a5a3c', '#3e2818', '#a07c54');         // worked timber
const wickerTex = makeWickerTex('#4a3a22', ['#6e5a34', '#b39a62', '#5e4a2b']);

/* =====================================================================
   Sky, fog and lights
   ===================================================================== */
const { skyU } = createSky(scene, SU, { radius: 1100 });
scene.fog = new THREE.FogExp2(C('#4d3f48'), 0.006);
const { hemi, fill, sun } = createDaylight(scene, { shadowMap: 4096, extent: 23, near: 1, far: 170, normalBias: 0.04 });
const point = (color, dist, pos) => { const l = new THREE.PointLight(color, 0, dist, 2); l.position.copy(pos); scene.add(l); return l; };
const fireLight = point(0xff7a2e, 0, V3(0, TOP + 1.3, 0));
fireLight.castShadow = true; fireLight.shadow.mapSize.set(1024, 1024); fireLight.shadow.bias = -0.002; fireLight.shadow.normalBias = 0.04;
fireLight.shadow.camera.near = 0.2; fireLight.shadow.camera.far = 45;
const archLight = point(0xff7a30, 4.2, V3(0, 0.95, 1.6));       // flames in the tapping arch
const moldLight = point(0xff9a40, 8, V3(0, 0.7, 4.6));
const tuyLight = point(0xff9a50, 2.2, V3(1.2, 0.85, 0));

/* =====================================================================
   Terrain: a clearing below a wooded slope, a dammed pond and its stream
   ===================================================================== */
const POND = { x: 17, z: -7.5, sx: 1.15, r: 4.9, y: 2.72 };
const WHEEL = { x: 4.72, y: 1.2, z: -2.4, R: 1.2, w: 0.46 };
const SITES = {
  ore: { x: 4.2, z: -10.6 }, roast: { x: -1.0, z: -13.6 }, coal: { x: -8.2, z: -11.6 }, home: { x: -18.5, z: -10.5 }, stable: { x: -24.5, z: -7.4 },
  slagPit: { x: -2.75, z: 3.9 }, slag: { x: 6.2, z: 8.6 }, store: { x: -4.7, z: 8.9 },
};
// the finery houses; the first is open-fronted to show its hearth
const HUTS = [[-7.7, 3.9, 0.8], [-13.2, -1.2, 1.2], [-14.6, 4.6, 0.9], [-11.6, 9.6, 1.9], [-7.4, 13.8, 2.4], [-18.6, 9.4, 1.3], [-20.4, 1.6, 0.7], [-14.8, 15.4, 2.1]].map(([x, z, yaw]) => ({ x, z, yaw }));
const LEVEL = [...HUTS.map((h) => ({ ...h, r: 2.9 })), { ...SITES.coal, r: 4.2 }, { ...SITES.home, r: 5 }, { ...SITES.stable, r: 3.6 }, { ...SITES.store, r: 2 }, { ...SITES.ore, r: 3.2 }, { ...SITES.roast, r: 2.4 }];

function segNear(px, pz, ax, az, bx, bz) { const vx = bx - ax, vz = bz - az, t = clamp(((px - ax) * vx + (pz - az) * vz) / (vx * vx + vz * vz), 0, 1); return [Math.hypot(px - ax - vx * t, pz - az - vz * t), t]; }
const pondD = (x, z) => Math.hypot((x - POND.x) / POND.sx, z - POND.z);
function rawH(x, z) {
  const r = Math.hypot(x, z), zs = z + 0.9 * fbm2(x * 0.16, 7.7, 2) * sstep(3, 9, Math.abs(x)) + 1.6 * sstep(-6, -12, x);
  let h = 3.08 * sstep(-3.7, -6.9, zs) + 0.045 * Math.max(-z - 8, 0) * sstep(70, 20, -z) - Math.min(0.03 * Math.max(z - 1.5, 0), 1.4);
  h += 0.07 * fbm2(x * 0.4, z * 0.4, 3) * sstep(4, 8, r) + sstep(26, 80, r) * (3 + 7 * fbm2(x * 0.02 + 3, z * 0.02 - 7, 3)) * (z > 0 ? 0.55 : 1) + sstep(80, 240, r) * 17;
  const d = pondD(x, z);
  if (d < 12) {   // the dam: an earth bank round the pond wherever the slope lies lower
    h = Math.max(h, 3.02 - Math.max(0, d - 6.1) * 0.85);
    h = lerp(1.5, h, sstep(4.3, 5.1, d));
  }
  return h;
}
LEVEL.forEach((s) => { s.y = rawH(s.x, s.z); });
function levelH(x, z) {
  let h = rawH(x, z);
  for (const s of LEVEL) { const d = Math.hypot(x - s.x, z - s.z); if (d < s.r + 1.6) h = lerp(h, s.y, sstep(s.r + 1.6, s.r, d)); }
  return h;
}
// water courses: the brook into the pond, the stream below the dam, the tail race from the wheel
const course = (pts, w, d, y0 = Infinity) => {
  const c = new THREE.CatmullRomCurve3(pts.map(([x, z]) => V3(x, 0, z)), false, 'centripetal'), P = c.getSpacedPoints(Math.ceil(c.getLength() / 1.1)); let y = y0;
  for (const p of P) { y = Math.min(y - 0.002, levelH(p.x, p.z) - 0.22); p.y = y; }
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity; for (const p of P) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
  return { P, w, d, box: [x0 - w - 2, x1 + w + 2, z0 - w - 2, z1 + w + 2] };
};
const BROOK = course([[31, -52], [26, -38], [22.5, -26], [19.5, -17], [18, -12.6]], 0.55, 0.35), STREAM = course([[17.6, 2.9], [16.6, 5.6], [14.4, 9.2], [12.9, 14], [12.7, 22], [15, 36], [12, 62]], 0.95, 0.45);
const RACE = course([[3.7, -2.4], [6.1, -2.4], [7.4, -1.5], [8.3, 0.8], [9.6, 3.6], [11.6, 6.8], [13.9, 9.9]], 0.42, 0.3, -0.12);
const COURSES = [BROOK, STREAM, RACE];
function courseNear(c, x, z) {
  const [x0, x1, z0, z1] = c.box; if (x < x0 || x > x1 || z < z0 || z > z1) return null;
  let bd = 1e9, y = 0; for (let i = 0; i < c.P.length - 1; i++) { const a = c.P[i], b = c.P[i + 1], [d, t] = segNear(x, z, a.x, a.z, b.x, b.z); if (d < bd) { bd = d; y = lerp(a.y, b.y, t); } }
  return [bd, y];
}
// the launder: a wooden trough from the pond, through the dam, to the top of the wheel
const LAUNDER = [V3(12.9, 2.6, -5.0), V3(9.3, 2.54, -2.4), V3(4.9, 2.47, -2.4)];
function groundH(x, z) {
  let h = levelH(x, z);
  for (const c of COURSES) { const q = courseNear(c, x, z); if (q && q[0] < c.w + 1.3) { const bed = q[1] - c.d * sstep(c.w, c.w * 0.35, q[0]) + Math.max(0, q[0] - c.w) * 0.75; h = Math.min(h, bed); } }
  const [dl] = segNear(x, z, LAUNDER[0].x, LAUNDER[0].z, LAUNDER[1].x, LAUNDER[1].z); if (dl < 1) h = Math.min(h, 2.42 + Math.max(0, dl - 0.35) * 1.5);
  // the wheel pit, and the slag pit in the casting floor
  const wp = Math.max(Math.abs(x - 4.75) - 1.35, Math.abs(z - WHEEL.z) - 0.34); if (wp < 0.25) h = Math.min(h, lerp(-0.42, h, sstep(-0.02, 0.25, wp)));
  const dp = Math.hypot(x - SITES.slagPit.x, z - SITES.slagPit.z); if (dp < 0.9) h -= 0.2 * (0.5 + 0.5 * Math.cos(Math.PI * dp / 0.9));
  return h;
}
const gyAt = (s) => groundH(s.x, s.z);
const GC = Object.fromEntries(Object.entries({ soil: '#6e5a44', soil2: '#86715a', dark: '#2b2622', grass: '#41602a', grass2: '#64803a', moss: '#7d8242', needle: '#5a4530', char: '#181614', ore: '#5e2a1a', sand: '#8d7a5e', slag: '#33393a', path: '#82705a', mud: '#443a2c' }).map(([k, v]) => [k, C(v)]));
const PATHS = [[-1.5, 7.5, 1.5, 40], [-1, 5.5, -7, 6.5], [-7, 6.5, -16, 6], [-1, -7.2, -4, -11], [0.5, -7.2, 3.5, -9.5], [-4, -11, -17, -9]];
const pathDist = (x, z) => { let d = 1e9; for (const p of PATHS) d = Math.min(d, segNear(x, z, ...p)[0]); return d + fbm2(x * 0.5, z * 0.5, 2) * 0.5; };
const clearing = (x, z) => (Math.hypot((x + 3.5) / 25, (z - 0.5) / 20) - 1) * 21 + fbm2(x * 0.08, z * 0.08, 3) * 9;   // > 0 in the woods
const waterDist = (x, z) => { let d = pondD(x, z) - 4.95; for (const c of COURSES) { const q = courseNear(c, x, z); if (q) d = Math.min(d, q[0] - c.w); } return d; };
function grassAmount(x, z) {
  const works = sstep(4.6, 8.2, Math.hypot(x * 0.8, z) + fbm2(x * 0.4, z * 0.4, 2) * 2.4);
  return works * sstep(0.35, 1.2, pathDist(x, z)) * sstep(0.0, 0.6, waterDist(x, z)) * (1 - 0.75 * sstep(0, 5, clearing(x, z)));
}
const _gc = new THREE.Color();
function groundColor(x, z, out) {
  const nA = fbm2(x * 0.17, z * 0.17, 3), nB = fbm2(x * 0.9 + 5, z * 0.9 - 2, 2), r = Math.hypot(x, z);
  out.copy(GC.soil).lerp(GC.soil2, clamp(0.5 + nB, 0, 1));
  out.lerp(GC.needle, sstep(-2, 4, clearing(x, z)) * 0.7);
  _gc.copy(GC.grass).lerp(GC.grass2, clamp(0.5 + nA * 1.4, 0, 1)).lerp(GC.moss, clamp(nB * 1.6, 0, 0.5)); out.lerp(_gc, grassAmount(x, z) * 0.95);
  out.lerp(_gc.copy(GC.moss).lerp(GC.grass, 0.6), sstep(1, 6, clearing(x, z)) * clamp(0.4 + nA, 0, 0.8));
  out.lerp(GC.path, sstep(1.1, 0.3, pathDist(x, z)) * 0.5);
  out.lerp(GC.dark, sstep(7.2, 3.4, Math.hypot(x, z - 1) + nB * 1.6) * 0.72);
  const near = (s, rad) => sstep(rad, rad * 0.3, Math.hypot(x - s.x, z - s.z) + nB * 0.6);
  out.lerp(GC.char, near(SITES.coal, 4.6) * 0.85); out.lerp(GC.ore, near(SITES.ore, 3.6) * 0.6); out.lerp(GC.dark, near(SITES.roast, 3.2) * 0.75);
  for (const h of HUTS) out.lerp(_gc.copy(GC.soil).lerp(GC.char, 0.55 + 0.4 * nB), sstep(3.3, 2.3, Math.hypot(x - h.x, z - h.z) + nB * 0.6) * 0.92);
  out.lerp(GC.slag, near(SITES.slag, 3.6) * 0.8);
  out.lerp(GC.sand, sstep(0.5, -0.3, Math.max(Math.abs(x) - 1.7, Math.abs(z - 4.75) - 1.7) + nB * 0.35) * 0.85);
  if (r < 30 || z < 0) out.lerp(GC.mud, sstep(0.7, -0.1, waterDist(x, z)) * 0.8);
  return out;
}
setLoad('Shaping the valley…');
scene.add(makeGround({ radius: 320, rings: 400, segs: 400, power: 2.25, height: groundH, color: groundColor, map: groundDetail }));
scene.add(makeGrass({ patchMat, rand, n: 13000, size: 0.66, color: groundColor, pick: () => {
  const a = rand() * TAU, r = 4.5 + Math.pow(rand(), 1.3) * 34, x = Math.cos(a) * r - 2, z = Math.sin(a) * r, g = grassAmount(x, z);
  if (rand() > g * 1.1 || (x > -3.8 && x < 2.2 && z > 0 && z < 6.8)) return null;   // none on the casting floor
  for (const h of LEVEL) if (Math.hypot(x - h.x, z - h.z) < h.r - (h.r > 3.5 ? 0.6 : 0)) return null;
  return [x, groundH(x, z), z, g];
} }));

/* ---- water ---- */
const LAUNDER_WATER = 0.13;
(() => {
  const pond = new THREE.Mesh(new THREE.CircleGeometry(POND.r + 0.35, 64), waterMat(patchMat, skyU, 'pond', { color: '#1c2a26', ripple: 0.05 }));
  pond.rotation.x = -Math.PI / 2; pond.scale.x = POND.sx; pond.position.set(POND.x, POND.y, POND.z); pond.receiveShadow = true; scene.add(pond);
  const len = (P) => P.reduce((s, p, i) => i ? s + p.distanceTo(P[i - 1]) : 0, 0);
  const strip = (P, w, key, o) => { const m = new THREE.Mesh(ribbon(P, w, 0, Math.min(260, P.length * 4)), waterMat(patchMat, skyU, key, { length: len(P), ...o })); m.receiveShadow = true; scene.add(m); return m; };
  strip(BROOK.P, 1.5, 'brook', { speed: 1.0, foam: '0.25' });
  strip(STREAM.P, 2.6, 'stream', { speed: 0.9, foam: '0.12 + 0.8 * smoothstep(0.05, 0.0, vFlow.x)' });
  strip(RACE.P, 1.05, 'race', { speed: 1.2, foam: '0.15 + 0.7 * smoothstep(0.14, 0.02, vFlow.x)' });
  strip(LAUNDER.map((p) => p.clone().add(V3(0, LAUNDER_WATER, 0))), 0.34, 'launder', { speed: 1.9, foam: '0.3 * vFlow.x' });
  // the water leaving the launder strikes the wheel just past its top
  const e = LAUNDER[2]; strip([e.clone().add(V3(0.05, LAUNDER_WATER, 0)), e.clone().add(V3(-0.2, 0.1, 0)), e.clone().add(V3(-0.42, -0.08, 0)), e.clone().add(V3(-0.56, -0.34, 0))], 0.32, 'fall', { speed: 2.6, foam: '0.95', ripple: 0.25 });
  // overflow down the face of the dam
  const sx = 17.6, q = [[-3.0, POND.y], [-1.35, POND.y - 0.03], [-0.7, 2.45], [0.6, 1.45], [1.9, 0.5], [3.2, STREAM.P[0].y + 0.03]].map(([z, y]) => V3(sx, y + 0.02, z));
  strip(q, 0.95, 'spill', { speed: 2.8, foam: 'smoothstep(0.26, 0.45, vFlow.x)', ripple: 0.22 });
})();

/* =====================================================================
   Forest: spruce and birch round the clearing, stumps where it was felled
   ===================================================================== */
(() => {
  setLoad('Planting the forest…');
  const mat = treeMat(), geo = { paint, jitter }, onLand = (x, z) => waterDist(x, z) > 1.4;
  const wood = (r0, r1, edge) => () => {
    const a = rand() * TAU, r = r0 + Math.pow(rand(), 0.8) * (r1 - r0), x = Math.cos(a) * r, z = Math.sin(a) * r;
    // keep the views from the front open
    if (z > 6 && x > -6 && Math.hypot(x, z) < 34) return null;
    return clearing(x, z) > edge && onLand(x, z) ? [x, groundH(x, z), z] : null;
  };
  scene.add(plant(spruceGeo(1, geo), mat, 230, wood(18, 62, 1.5), rand), plant(spruceGeo(2, geo, { h: 11.5 }), mat, 260, wood(24, 95, 4), rand), plant(spruceGeo(3, geo, { h: 7, light: '#48683c' }), mat, 130, wood(17, 48, 0), rand));
  scene.add(plant(birchGeo(5, geo), mat, 60, wood(17, 50, -0.6), rand), plant(birchGeo(6, geo), mat, 40, wood(22, 60, 1), rand));
  const stump = new THREE.CylinderGeometry(0.2, 0.27, 0.42, 9), top = new THREE.CylinderGeometry(0.19, 0.19, 0.02, 9);
  const N = 70, a = new THREE.InstancedMesh(stump, new THREE.MeshStandardMaterial({ map: greyWood, color: C('#8a7763'), roughness: 0.95 }), N), b = new THREE.InstancedMesh(top, new THREE.MeshStandardMaterial({ color: C('#b59d78'), roughness: 0.9 }), N), m4 = new THREE.Matrix4(); let k = 0;
  for (let t = 0; t < 4000 && k < N; t++) {
    const an = rand() * TAU, r = 13 + rand() * 20, x = Math.cos(an) * r, z = Math.sin(an) * r, c = clearing(x, z);
    if (c > 3 || c < -9 || !onLand(x, z) || pathDist(x, z) < 1.2 || LEVEL.some((s) => Math.hypot(x - s.x, z - s.z) < s.r + 0.6)) continue;
    const s = rr(0.7, 1.25), y = groundH(x, z); m4.makeScale(s, s, s).setPosition(x, y + 0.14 * s, z); a.setMatrixAt(k, m4); m4.setPosition(x, y + 0.355 * s, z); b.setMatrixAt(k++, m4);
  }
  a.count = b.count = k; a.castShadow = a.receiveShadow = b.receiveShadow = true; scene.add(a, b);
  scene.add(makeRidge({ R: 290, h0: 18, h1: 44, seed: 2.3, color: '#26302c', fbm2 }), makeRidge({ R: 520, h0: 34, h1: 78, seed: 8.1, color: '#2f3a40', fbm2 }));
})();

/* =====================================================================
   Materials
   ===================================================================== */
const logMat = patchMat(new THREE.MeshStandardMaterial({ map: greyWood, vertexColors: true, roughness: 0.9 }), { key: 'log', capDepth: true, ...WOOD, cap: WOOD.cap + capBias(0.0012) });
const logFree = new THREE.MeshStandardMaterial({ map: greyWood, vertexColors: true, roughness: 0.9 });
const beamMat = patchMat(new THREE.MeshStandardMaterial({ map: brownWood, vertexColors: true, roughness: 0.82, color: new THREE.Color(2.1, 2.05, 2.0) }), { key: 'beam', capDepth: true, ...WOOD, cap: WOOD.cap + capBias(0.0016) });
const beamFree = new THREE.MeshStandardMaterial({ map: brownWood, vertexColors: true, roughness: 0.82, color: new THREE.Color(2.0, 1.95, 1.9) });
const ironMat = new THREE.MeshStandardMaterial({ color: C('#5b5652'), roughness: 0.6, metalness: 0.35 });
const STONE = (() => {
  const t = TRIPLANAR(clayDetail);
  return { ...t, normal: bumpN(1.6, 1.6), color: /* glsl */`{
    float dt = triD(vWPos, vWN, 1.6); diffuseColor.rgb *= mix(0.62, 1.22, dt) * (0.9 + 0.22 * step(0.7, bNoise(vWPos * 75.0)));
    float lich = smoothstep(0.58, 0.72, bFbm(vWPos * 2.3 + 11.0)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.36, 0.38, 0.27), lich * 0.45 * smoothstep(-0.2, 0.7, vWN.y));
    // soot inside the arches and up the wall over the tapping arch
    vec2 a = abs(vWPos.xz); float ins = step(max(a.x, a.y), 2.44) * step(vWPos.y, 1.9) * step(-0.99, min(vWPos.x, vWPos.z));
    float up = smoothstep(1.25, 0.2, a.x) * smoothstep(2.35, 1.5, vWPos.y) * step(2.0, vWPos.z) * step(vWPos.z, 2.7) * step(1.5, vWPos.y);
    diffuseColor.rgb *= 1.0 - 0.5 * ins * step(vWPos.z, 2.6) - 0.6 * up;
  }` };
})();
const stoneMat = patchMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 }), { ...STONE, key: 'stone', capDepth: true, inside: PIECE.inside, vPars: STONE.vPars + PIECE.vPars, vMain: STONE.vMain + PIECE.vMain, fPars: STONE.fPars + PIECE.fPars, cap: /* glsl */`{ float g = bNoise(capP * 85.0); diffuseColor.rgb = mix(diffuseColor.rgb * 1.25, vec3(0.42, 0.41, 0.4), 0.45) * (0.72 + 0.5 * g); }` + capBias(0.0007) });
const stoneFree = patchMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 }), { ...STONE, key: 'stoneF', clip: false });
const STONES = ['#8b857b', '#77726a', '#948a78', '#6c6a66', '#857468', '#9a948a', '#7c776f'];
const stoneCol = () => STONES[(rand() * STONES.length) | 0];

/* =====================================================================
   The furnace. Three layers: a shaft lined with stone set in clay, a
   packing of earth and gravel, and an outer skin of dry stone below and
   notched logs above. `core` is the first two; stones and logs are solids
   of their own, so the cross-section cuts every one of them.
   ===================================================================== */
setLoad('Laying stones and logs…');
const furnace = new THREE.Group(); furnace.position.y = FY; scene.add(furnace);
const SEGS = 160;   // a multiple of 8 and 16, so the plan's corners fall on vertices
const squareR = (th, a) => a / Math.max(Math.abs(Math.cos(th)), Math.abs(Math.sin(th)));
const core = (() => {
  const TOPL = TOP - FY, rings = [{ y: 0, k: 'in', s: 0 }, { y: 0, k: 'in', s: 0.5 }];
  for (let i = 0; i <= 62; i++) rings.push({ y: SHAFT_H * i / 62, k: 'in', s: 1 });
  [[0.02, 0.04], [0.08, 0.075], [0.2, 0.08], [0.35, 0.05], [0.55, 0.02], [0.75, 0.0], [0.9, 0.0], [1, -0.02]].forEach(([t, dy]) => rings.push({ y: TOPL + dy, k: 'top', t }));
  for (let y = TOPL - 0.12; y > STONE_TOP - FY; y -= 0.2) rings.push({ y, k: 'out', a: 2.3 });
  for (let y = STONE_TOP - FY - 0.02; y > -0.6; y -= 0.2) rings.push({ y, k: 'out', a: 2.16 });
  rings.push({ y: -0.6, k: 'out', a: 1 }, { y: -0.6, k: 'out', a: 0 });
  const rOf = (q, th) => q.k === 'in' ? rIn(q.y, th) * q.s : q.k === 'top' ? lerp(rIn(SHAFT_H, th), squareR(th, 2.3), q.t) : squareR(th, q.a);
  const cols = { sand: C('#8a785e'), sand2: C('#6a5a47'), soot: C('#1d1917'), fired: C('#6e3b28'), glaze: C('#20221f'), earth: C('#3c3127') };
  const g = ringLathe(rings, SEGS, rOf, {
    disp: (q, th, x, z) => q.k === 'in' ? { r: q.s === 1 ? 0.012 * n3(x * 5, q.y * 5, z * 5) : 0 } : q.k === 'top' ? { y: 0.035 * fbm2(x * 1.6, z * 1.6, 3) } : { r: -0.03 },
    color: (q, th, x, y, z, out) => {
      const n = fbm3(x * 1.1, y * 1.1, z * 1.1, 3);
      if (q.k === 'in') out.copy(cols.fired).lerp(cols.soot, clamp(0.4 + n, 0, 1) * sstep(1.4, 2.7, y)).lerp(cols.glaze, sstep(1.3, 0.7, y));
      else if (q.k === 'top') out.copy(cols.sand).lerp(cols.sand2, clamp(0.5 + n * 1.5, 0, 1)).lerp(cols.soot, sstep(1.5, 0.55, Math.hypot(x, z) + n * 0.7) * 0.9);
      else out.copy(cols.earth);
    },
    attrs: { heat: (q, th, x, y) => q.k === 'in' ? heatAt(y) : 0, sky: (q) => q.k === 'top' ? 1 : 0 },
  });
  const t = TRIPLANAR(clayDetail);
  const mat = patchMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), {
    ...t, key: 'core', capDepth: true, inside: 'inCore(capP)',
    vPars: 'attribute float heat; varying float vHeat;' + t.vPars, vMain: 'vHeat = heat;' + t.vMain, fPars: 'varying float vHeat;' + t.fPars + `bool inCore(vec3 p){ p.y -= FY; float s = max(abs(p.x), abs(p.z)); return p.y < ${f4(TOP - FY + 0.08)} && s < (p.y > ${f4(STONE_TOP - FY)} ? 2.3 : 2.16) && dInner(p) > -0.015; }`,
    discard: 'if (inHole(gl_FrontFacing ? vWPos : capP)) discard;',
    color: 'diffuseColor.rgb *= mix(0.65, 1.2, triD(vWPos, vWN, 1.4));', normal: bumpN(1.4, 1.6),
    cap: /* glsl */`
      vec3 lp = capP - vec3(0.0, FY, 0.0); float d = dInner(lp), n = bFbm(capP * 5.0);
      // the packing: earth and gravel
      vec2 cid; vec3 pv = bVor(lp.xy / 0.075 + 40.0, cid);
      vec3 col = mix(vec3(0.24, 0.17, 0.11), vec3(0.37, 0.28, 0.19), n) * (0.85 + 0.3 * bNoise(capP * 45.0));
      float peb = step(0.66, pv.z) * smoothstep(0.42, 0.34, pv.x); col = mix(col, vec3(0.42, 0.4, 0.37) * (0.6 + 0.6 * bHash(vec3(floor(cid), 2.0))), peb);
      // the lining: courses of stone set in clay, fired red near the shaft
      float dl = d + 0.05 * (bNoise(capP * 3.0) - 0.5), row = floor(lp.y / 0.155 + 0.25 * bNoise(vec3(lp.x * 2.0, 1.0, 0.0)));
      vec2 bq = vec2(lp.x / 0.27 + 0.5 * mod(row, 2.0) + 0.3 * bHash(vec3(row, 1.0, 2.0)), lp.y / 0.155 + 0.25 * bNoise(vec3(lp.x * 2.0, 1.0, 0.0))); vec2 bf = fract(bq);
      float joint = max(smoothstep(0.12, 0.05, min(bf.y, 1.0 - bf.y)), smoothstep(0.08, 0.03, min(bf.x, 1.0 - bf.x)));
      vec3 stn = mix(vec3(0.44, 0.42, 0.39), vec3(0.34, 0.31, 0.29), bHash(vec3(floor(bq), 5.0))) * (0.75 + 0.4 * bNoise(capP * 60.0));
      vec3 lin = mix(stn, vec3(0.5, 0.36, 0.23) * (0.8 + 0.3 * n), joint);
      lin = mix(vec3(0.5, 0.2, 0.11) * (0.75 + 0.5 * n), lin, smoothstep(0.03, 0.26, dl));
      col = mix(lin, col, smoothstep(0.5, 0.52, dl));
      col = mix(vec3(0.055, 0.06, 0.055), col, smoothstep(0.0, 0.03, d));
      diffuseColor.rgb = capHit ? col : vec3(0.02);`,
    emissive: /* glsl */`{
      float h = vHeat; if (!gl_FrontFacing) { vec3 q = capP - vec3(0.0, FY, 0.0); h = capHit ? heatAtG(q.y) * exp(-max(dInner(q), 0.0) / 0.055) * 0.9 : 0.0; }
      float fl = 0.85 + 0.25 * bNoise(vWPos * 5.0 + vec3(0.0, uTime * 1.2, 0.0)) + 0.2 * uBlast;
      totalEmissiveRadiance += heatRamp(h * 0.95) * h * h * h * 1.5 * uFire * fl;
    }`,
  });
  const m = new THREE.Mesh(g, mat); m.castShadow = m.receiveShadow = true; furnace.add(m); return m;
})();

/* ---- faces: f = 0 tapping side (+z), 1 bellows side (+x), 2 hillside (-z), 3 (-x).
   (u along the face, d outward from the shaft's axis) -> world ---- */
const onFace = (f, u, y, d) => f === 0 ? V3(u, y, d) : f === 1 ? V3(d, y, -u) : f === 2 ? V3(-u, y, -d) : V3(-d, y, u);
const FACE_YAW = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
const stones = new Batch(); let sid = 0;
// a run of stones from (u0,d0) to (u1,d1); `side` = +1/-1 says which way the wall's thickness goes
function stoneRun(f, u0, d0, u1, d1, side, y, h, depth, wMin = 0.24, wMax = 0.62) {
  const L = Math.hypot(u1 - u0, d1 - d0); if (L < 0.08) return;
  const du = (u1 - u0) / L, dd = (d1 - d0) / L, nu = -dd * side, nd = du * side, yaw = FACE_YAW[f] + Math.atan2(-dd, du);
  let s = 0;
  while (s < L - 0.02) {
    let w = Math.min(rr(wMin, wMax), L - s); if (L - s - w < wMin * 0.7) w = L - s;
    const mid = s + w / 2, dp = depth * rr(0.86, 1.05), o = dp / 2 + rr(-0.03, 0.025);
    stones.add(blockGeo(w * 1.02, h * rr(0.97, 1.07), dp, onFace(f, u0 + du * mid + nu * o, y + h / 2 + rr(-0.01, 0.01), d0 + dd * mid + nd * o), yaw + rr(-0.05, 0.05), stoneCol(), n3, { seed: ++sid, tilt: rr(-0.04, 0.04) }));
    s += w;
  }
}
const WALL_D = 0.42, COURSES_H = (() => { const a = []; let y = 0; while (y < STONE_TOP - 0.12) { const h = Math.min(rr(0.15, 0.27), STONE_TOP - y); a.push([y, h]); y += h; } a[a.length - 1][1] = STONE_TOP - a[a.length - 1][0]; return a; })();
COURSES_H.forEach(([y, h], i) => {
  for (let f = 0; f < 4; f++) {
    const e = HALF - ((i + f) % 2 ? WALL_D : 0), ym = y + h / 2, d = HALF - 0.025 * y;   // corners bond in alternate courses
    if (f < 2 && ym < ARCH.h1 + 0.02) { const w = ARCH.w1 + rr(-0.03, 0.03); stoneRun(f, -e, d, -w, d, -1, y, h, WALL_D); stoneRun(f, w, d, e, d, -1, y, h, WALL_D); }
    else if (f < 2 && ym < ARCH.h1 + 0.24) { stoneRun(f, -e, d, -1.3, d, -1, y, h, WALL_D); stoneRun(f, -1.3, d, 1.3, d, -1, y, h, WALL_D, 2, 2.6); stoneRun(f, 1.3, d, e, d, -1, y, h, WALL_D); }   // the lintel
    else stoneRun(f, -e, d, e, d, -1, y, h, WALL_D);
  }
  // the sides of the two passages
  for (const f of [0, 1]) for (const s of [-1, 1]) {
    const ym = y + h / 2, dEnd = HALF - WALL_D + 0.02, dIn = ym < ARCH.h0 ? ARCH.d0 : lerp(ARCH.d0, ARCH.d1, (ym - ARCH.h0) / (ARCH.h1 - ARCH.h0));
    if (dIn < dEnd - 0.15) stoneRun(f, s * archW(dIn), dIn, s * archW(dEnd), dEnd, -s, y, h, 0.3, 0.2, 0.46);
  }
});
// passage roofs: stone slabs on the tapping side, logs on the bellows side
const logs = new Batch();
for (let k = 0; k < 6; k++) {
  const d = lerp(ARCH.d0 + 0.12, HALF - 0.5, k / 5), w = archW(d) + 0.24, y = archH(d);
  stones.add(blockGeo(w * 2, 0.17, 0.34, onFace(0, rr(-0.03, 0.03), y + 0.085, d), rr(-0.03, 0.03), stoneCol(), n3, { seed: ++sid, tilt: 0.38 }));
  logs.add(logGeo(onFace(1, -w, y + 0.12, d), onFace(1, w, y + 0.12, d), 0.125, 0.115, { seed: k, color: '#8d8072' }));
}
// the front wall of the hearth, over the dam stone; and the wall round the tuyere
const breast = (f, openW, yOpen0, yOpen1) => {
  let y = 0; const d = ARCH.d0 + 0.02, W = ARCH.w0 + 0.12;
  while (y < ARCH.h0 + 0.1) {
    let h = rr(0.12, 0.19); if (y < yOpen1 && y + h > yOpen1 - 0.05) h = yOpen1 - y;
    if (y + h > yOpen0 + 0.01 && y < yOpen1 - 0.01) { stoneRun(f, -W, d, -openW, d, -1, y, h, 0.28, 0.16, 0.4); stoneRun(f, openW, d, W, d, -1, y, h, 0.28, 0.16, 0.4); }
    else stoneRun(f, -W, d, W, d, -1, y, h, 0.28, 0.3, 0.6);
    y += h;
  }
};
breast(0, 0.2, 0, FY + 0.42); breast(1, 0.26, 0.2, FY + 0.72);
const DAM = { z: 0.78, top: FY + 0.27 };
stones.add(blockGeo(0.42, DAM.top + 0.08, 0.2, V3(-0.01, (DAM.top - 0.08) / 2, DAM.z), 0.03, '#5e5a55', n3, { seed: 900, rough: 0.07 }));             // the dam stone
stones.add(blockGeo(0.86, 0.19, 0.32, V3(0, FY + 0.5, DAM.z - 0.06), 0, '#6a645c', n3, { seed: 901, rough: 0.07 }));                              // the tymp, above the opening
// flat stones round the throat
for (let k = 0; k < 8; k++) { const a = k / 8 * TAU, r = apAt(SHAFT_H) + 0.17; stones.add(blockGeo(0.36, 0.1, 0.32, V3(Math.cos(a) * r, TOP + 0.05, Math.sin(a) * r), Math.PI / 2 - a, '#4c4641', n3, { seed: 910 + k })); }
const stoneWork = stones.mesh(stoneMat); scene.add(stoneWork);

// dark earth behind the passage walls, so no gap between stones shows the inside of the core
(() => {
  const mat = new THREE.MeshStandardMaterial({ color: C('#1c1713'), roughness: 1, side: THREE.DoubleSide, clippingPlanes: [cutPlane] }), pos = [];
  const quad = (a, b, c, d) => [a, b, c, a, c, d].forEach((p) => pos.push(p.x, p.y, p.z));
  for (const f of [0, 1]) {
    const o = 0.13, a = ARCH.d0 - 0.17, b = HALF - 0.2, wa = archW(a) + o, wb = archW(b) + o, ha = archH(a) + 0.07, hb = archH(b) + 0.07;
    for (const s of [-1, 1]) quad(onFace(f, s * wa, -0.1, a), onFace(f, s * wb, -0.1, b), onFace(f, s * wb, hb, b), onFace(f, s * wa, ha, a));
    quad(onFace(f, -wa, ha, a), onFace(f, wa, ha, a), onFace(f, wb, hb, b), onFace(f, -wb, hb, b));
    const w = f ? 0.24 : 0.19, y1 = f ? FY + 0.62 : FY + 0.42, y0 = f ? FY + 0.1 : 0;   // the back wall, round its opening
    quad(onFace(f, -wa, y1, a), onFace(f, wa, y1, a), onFace(f, wa, ha, a), onFace(f, -wa, ha, a));
    quad(onFace(f, -wa, -0.1, a), onFace(f, -w, -0.1, a), onFace(f, -w, y1, a), onFace(f, -wa, y1, a)); quad(onFace(f, w, -0.1, a), onFace(f, wa, -0.1, a), onFace(f, wa, y1, a), onFace(f, w, y1, a));
    if (y0 > 0) quad(onFace(f, -w, -0.1, a), onFace(f, w, -0.1, a), onFace(f, w, y0, a), onFace(f, -w, y0, a));
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); scene.add(new THREE.Mesh(g, mat));
})();

/* ---- the log crib that holds the packing, a railing round the top ---- */
const LOG_R = 0.108, LD = 2.4;
for (let k = 0; k < 7; k++) for (const f of [0, 2]) logs.add(logGeo(onFace(f, -2.74 - rr(0, 0.12), 2.055 + k * 0.2, LD), onFace(f, 2.74 + rr(0, 0.12), 2.055 + k * 0.2, LD), LOG_R * rr(0.96, 1.05), LOG_R * rr(0.92, 1.0), { seed: k * 2 + f, rows: 10, seg: 14, color: C('#ffffff').multiplyScalar(rr(0.8, 1.1)) }));
for (let k = 0; k < 6; k++) for (const f of [1, 3]) logs.add(logGeo(onFace(f, -2.74 - rr(0, 0.12), 2.155 + k * 0.2, LD), onFace(f, 2.74 + rr(0, 0.12), 2.155 + k * 0.2, LD), LOG_R * rr(0.96, 1.05), LOG_R * rr(0.92, 1.0), { seed: k * 2 + f + 20, rows: 10, seg: 14, color: C('#ffffff').multiplyScalar(rr(0.8, 1.1)) }));
for (const f of [1, 3]) logs.add(plankGeo(onFace(f, -2.5, STONE_TOP + 0.05, LD), onFace(f, 2.5, STONE_TOP + 0.05, LD), 0.2, 0.11, { seed: f }));
const pole = (a, b, r = 0.04, o = {}) => logGeo(a, b, r, r * 0.85, { seg: 7, rows: 3, seed: rand() * 20, rough: 0.1, ...o });
for (const [x, z] of [[-2.36, 2.36], [0, 2.36], [2.36, 2.36], [2.36, 0], [2.36, -2.36], [-2.36, 0], [-2.36, -2.36], [-0.98, -2.36], [0.98, -2.36]]) logs.add(pole(V3(x, TOP - 0.15, z), V3(x + rr(-0.03, 0.03), TOP + 0.98, z + rr(-0.03, 0.03)), 0.05));
for (const y of [TOP + 0.5, TOP + 0.9]) for (const [a, b] of [[[-2.5, 2.36], [2.5, 2.36]], [[2.36, 2.5], [2.36, -2.5]], [[-2.36, 2.5], [-2.36, -2.5]], [[-2.5, -2.36], [-0.9, -2.36]], [[0.9, -2.36], [2.5, -2.36]]]) logs.add(pole(V3(a[0], y + rr(-0.03, 0.03), a[1]), V3(b[0], y + rr(-0.03, 0.03), b[1]), 0.036));
const logWork = logs.mesh(logMat); scene.add(logWork);

/* ---- tuyere: a clay nozzle through the wall, set in a panel of clay ---- */
const tuyT = TRIPLANAR(clayDetail);
const tuyMat = patchMat(new THREE.MeshStandardMaterial({ color: C('#94705a'), roughness: 0.9 }), {
  ...tuyT, key: 'tuyere', capDepth: true, inside: `inPipe(capP - vec3(0.0, FY, 0.0))`,
  fPars: tuyT.fPars + (() => { const { a, b, rIn: ri, rOut: ro } = TUY, d = a.clone().sub(b), L = d.length(); d.normalize(); const v = (p) => `vec3(${f4(p.x)}, ${f4(p.y)}, ${f4(p.z)})`; return `bool inPipe(vec3 p){ p -= ${v(b)}; float t = dot(p, ${v(d)}); float r = length(p - t * ${v(d)}); return t > 0.0 && t < ${f4(L)} && r < ${f4(ro + 0.01)} && r > ${f4(ri)} + 0.034 * smoothstep(${f4(L * 0.7)}, ${f4(L)}, t); }`; })(),
  color: 'diffuseColor.rgb *= mix(0.7, 1.15, triD(vWPos, vWN, 3.0)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.06), smoothstep(0.5, 0.25, vWPos.x));',
  cap: 'diffuseColor.rgb = mix(vec3(0.24, 0.12, 0.08), vec3(0.56, 0.38, 0.27), smoothstep(0.2, 0.7, capP.x)) * (0.8 + 0.4 * bNoise(capP * 90.0));' + capBias(0.002),
  emissive: '{ vec3 q = gl_FrontFacing ? vWPos : capP; float h = smoothstep(0.62, 0.17, q.x); totalEmissiveRadiance += heatRamp(h) * h * h * (1.8 + 1.6 * uBlast) * uFire; }',
});
(() => {
  const { a, b, rIn: ri, rOut: ro } = TUY, L = a.distanceTo(b);
  const prof = [[ri, 0], [ri, L * 0.7], [ri + 0.03, L - 0.02], [ri + 0.034, L], [ro + 0.012, L], [ro + 0.006, L - 0.06], [ro, L * 0.6], [ro - 0.008, 0.02], [ro - 0.014, 0], [ri, 0]];
  const m = new THREE.Mesh(latheSolid(prof, 26), tuyMat); m.position.copy(b); m.quaternion.setFromUnitVectors(V3(0, 1, 0), a.clone().sub(b).normalize()); m.castShadow = true; furnace.add(m);
  const g = new THREE.BoxGeometry(0.2, 0.56, 0.6, 3, 10, 10); jitter(g, 0.02, 6);
  const panel = new THREE.Mesh(g, patchMat(new THREE.MeshStandardMaterial({ color: C('#8a6a50'), roughness: 0.95 }), {
    ...TRIPLANAR(clayDetail), key: 'panel', capDepth: true, inside: 'abs(capP.x - 0.71) < 0.11 && abs(capP.y - FY - 0.4) < 0.29', discard: 'if (inTuy(gl_FrontFacing ? vWPos : capP)) discard;', color: 'diffuseColor.rgb *= mix(0.65, 1.15, triD(vWPos, vWN, 2.4)); diffuseColor.rgb *= 0.35 + 0.65 * smoothstep(0.08, 0.2, length(vWPos.yz - vec2(FY + 0.41, 0.0)));',
    cap: 'diffuseColor.rgb = vec3(0.47, 0.33, 0.23) * (0.8 + 0.4 * bNoise(capP * 60.0));' + capBias(0.0014),
  }));
  panel.position.set(0.71, 0.4, 0); panel.castShadow = panel.receiveShadow = true; furnace.add(panel);
})();

/* ---- the hearth's front: glowing charcoal under the tymp, a clay plug at the foot of the dam ---- */
const TAPU = { uTapOn: { value: 0 } };
(() => {
  const emb = patchMat(new THREE.MeshStandardMaterial({ color: C('#15110f'), roughness: 0.9 }), {
    key: 'embers', cap: 'diffuseColor.rgb = vec3(0.03);', color: 'diffuseColor.rgb *= 0.6 + 0.8 * bNoise(vWPos * 30.0);',
    emissive: '{ vec2 cid; vec3 v = bVor(vWPos.xz / 0.05 + vWPos.y * 9.0, cid); float gap = smoothstep(0.2, 0.03, v.y); float f = bFbm(vWPos * 7.0 + vec3(0.0, uTime * 0.5, uTime * 0.3)); totalEmissiveRadiance += heatRamp(0.55 + 0.4 * f) * (0.35 + 1.5 * gap) * (0.5 + 0.8 * f) * uFire * (0.8 + 0.5 * uBlast); }',
  });
  const g = new THREE.BoxGeometry(0.4, 0.3, 0.42, 8, 4, 8); jitter(g, 0.02, 9); const m = new THREE.Mesh(g, emb); m.position.set(0, 0.17, 0.5); furnace.add(m);
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.385, 0.44, 0.72), new THREE.MeshBasicMaterial({ color: C('#1c0a05'), side: THREE.BackSide, clippingPlanes: [cutPlane] })); box.position.set(0, 0.2, 0.55); furnace.add(box);
})();
const plug = (() => {
  const g = new THREE.CylinderGeometry(0.06, 0.075, 0.12, 16); g.rotateX(Math.PI / 2); jitter(g, 0.01, 20);
  const m = new THREE.Mesh(g, patchMat(new THREE.MeshStandardMaterial({ color: C('#a07c5c'), roughness: 0.95 }), { key: 'plug', emissive: 'totalEmissiveRadiance += heatRamp(0.35) * 0.25 * uFire * (0.6 + 0.6 * bNoise(vWPos * 20.0 + uTime));' }));
  m.position.set(0.1, 0.05, 0.9); m.castShadow = true; furnace.add(m); return m;
})();

/* ---- inside: iron, slag, and the burden of charcoal and ore ---- */
const ironPool = new THREE.Mesh(ringLathe([{ y: IRON_TOP, s: 0 }, { y: IRON_TOP, s: 0.98 }, { y: 0.004, s: 0.98 }, { y: 0.004, s: 0 }], 64, (q, th) => rIn(q.y, th) * q.s), patchMat(new THREE.MeshStandardMaterial({ color: C('#2a1a10'), roughness: 0.3, metalness: 0.2 }), {
  key: 'ironpool', capDepth: true, inside: `capP.y - FY < ${f4(IRON_TOP)} && dInner(capP - vec3(0.0, FY, 0.0)) < 0.02`, cap: 'diffuseColor.rgb = vec3(0.16, 0.1, 0.06);' + capBias(0.0004),
  emissive: '{ vec3 q = capP; float n = bFbm(vec3(q.x * 6.0 + uTime * 0.15, q.y * 20.0, q.z * 6.0 - uTime * 0.1)); totalEmissiveRadiance += heatRamp(0.87 + 0.13 * n) * (0.75 + 0.5 * n) * (0.55 + 0.45 * uFire); }',
}));
furnace.add(ironPool);
furnace.add(new THREE.Mesh(ringLathe([{ y: SLAG_TOP, s: 0 }, { y: SLAG_TOP, s: 1 }, { y: IRON_TOP, s: 1 }, { y: IRON_TOP, s: 0 }], 64, (q, th) => Math.max(0, rIn(q.y, th) - 0.006) * q.s), patchMat(new THREE.MeshStandardMaterial({ color: C('#1a0f0a'), roughness: 0.4 }), {
  key: 'slaglayer', capDepth: true, inside: `capP.y - FY < ${f4(SLAG_TOP)} && capP.y - FY > ${f4(IRON_TOP)} && dInner(capP - vec3(0.0, FY, 0.0)) < 0.02`, cap: capBias(0.0004),
  emissive: /* glsl */`{
    vec3 lp = capP - vec3(0.0, FY, 0.0);
    float n = bFbm(vec3(lp.x * 8.0 + uTime * 0.05, lp.y * 22.0, lp.z * 8.0)), crust = smoothstep(0.55, 0.75, bFbm(vec3(lp.x * 5.0, lp.y * 9.0, 7.0 + lp.z * 5.0)));
    float h = (0.62 + 0.28 * n) * (1.0 - 0.3 * crust); totalEmissiveRadiance += heatRamp(h * 0.82) * h * 0.95 * uFire;
  }`,
})));
const BURDENU = { uDesc: { value: 0 } };
const LAYER = 0.36, ORE_LAYER = 0.1;   // one round of charging, and the ore's share of it
// white-hot charcoal burning in front of the one tuyere
const RACEWAY = 'float raceway(vec3 lp){ return smoothstep(1.0, 0.25, length((lp.xy - vec2(0.07, 0.4)) / vec2(0.17, 0.15)) + 0.25 * bNoise(vec3(lp.xy * 16.0, uTime * 3.0))); }\n';
const burden = new THREE.Mesh(ringLathe([{ y: STOCK, s: 0 }, ...Array.from({ length: 34 }, (_, i) => ({ y: lerp(STOCK, SLAG_TOP, i / 33), s: 1 })), { y: SLAG_TOP, s: 0 }], 80, (q, th) => Math.max(0, rIn(q.y, th) - 0.006) * q.s), patchMat(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), {
  key: 'burden', capDepth: true, recess: 0.1, inside: `capP.y - FY < ${f4(STOCK)} && capP.y - FY > ${f4(SLAG_TOP)} && dInner(capP - vec3(0.0, FY, 0.0)) < 0.02`, uniforms: BURDENU, fPars: 'uniform float uDesc; vec3 gEm;' + CHARGE + RACEWAY, emissive: 'totalEmissiveRadiance += gEm * uFire;',
  cap: capBias(0.0004),
  color: /* glsl */`
gEm = vec3(0.0);
{
  vec3 lp = capP - vec3(0.0, FY, 0.0); float ly = lp.y, hh = heatAtG(ly);
  float fl = 0.75 + 0.5 * bNoise(vec3(lp.x * 7.0, ly * 7.0 - uTime * 1.4, lp.z * 7.0));
  if (gl_FrontFacing) {   // the top of the charge, seen down the throat (or its glowing side, through the hearth's front)
    vec2 cid; vec3 vo = bVor(lp.xz / 0.06 + 17.0, cid); float ore = step(0.78, vo.z), gap = smoothstep(0.14, 0.03, vo.y);
    diffuseColor.rgb = mix(vec3(0.03, 0.028, 0.026), vec3(0.3, 0.13, 0.08), ore) * (1.0 - 0.85 * gap) * (0.8 + 0.4 * bNoise(capP * 60.0));
    float f2 = bFbm(vec3(lp.xz * 5.0, uTime * 0.7));
    gEm = ly > 2.0 ? heatRamp(0.42 + 0.32 * f2) * (gap * (0.7 + 0.9 * f2) + 0.12 * (1.0 - ore) * f2) * (0.7 + 0.6 * uBlast) : heatRamp(hh) * hh * 1.4 * fl;
  } else {
    // a section through the sinking burden: thick layers of charcoal, thin ones of ore
    vec2 q = vec2(lp.x, ly + uDesc), cid; vec3 vo = bVor(q / 0.056, cid);
    float cy = cid.y * 0.056, cly = cy - uDesc, cyc = mod(cy, ${f4(LAYER)}), type = cyc < ${f4(ORE_LAYER)} ? step(vo.z, 0.8) : step(vo.z, 0.05);
    float melt = smoothstep(1.0, 0.62, cly); if (type > 0.5 && vo.x > 0.62 - 0.62 * melt) type = 0.0;   // ore shrinks as it melts away
    float hot = chargeHot(hh), lit = chargeLit(q / 0.056 - cid, cid, hh), gap = smoothstep(0.2, 0.02, vo.y); vec3 glow = chargeGlow(hh, fl), col;
    if (type > 0.5) {
      col = mix(vec3(0.4, 0.15, 0.085), vec3(0.07, 0.066, 0.068), smoothstep(2.4, 1.85, cly)); col = mix(col, vec3(0.38, 0.37, 0.36), smoothstep(1.6, 1.15, cly));
      gEm = glow * 0.62 * lit + heatRamp(0.88) * melt * 0.3 * fl;
    } else { col = vec3(0.034, 0.032, 0.03) * (0.7 + 0.7 * bHash(vec3(floor(cid), 3.0))); gEm = glow * lit; }
    col *= lit * (1.0 - 0.85 * gap) * (1.0 - 0.5 * hot); gEm = mix(gEm, glow * mix(0.55, 1.1, hot), gap);
    // the raceway: white-hot charcoal burning in front of the one tuyere
    float rw = raceway(lp);
    col = mix(col, vec3(0.05), rw); gEm += heatRamp(0.9 + 0.1 * fl) * rw * (0.55 + 0.75 * uBlast) * fl * (0.55 + 0.9 * gap);
    diffuseColor.rgb = col * (0.85 + 0.3 * bNoise(capP * 90.0));
  }
}`,
}));
furnace.add(burden);
// the lumps of the charge itself, in front of that section: 0 charcoal, 1 ore
const chargeLumps = createCharge({
  patchMat, rand: mulberry32(77), geo: lump(1, 0.3, 21), uDesc: BURDENU.uDesc, cutZ: CUT_Z, y0: SLAG_TOP, y1: STOCK, period: LAYER, pitch: 0.054,
  halfW: (y, z) => { let x = 0.3; for (let i = 0; i < 12; i++) x = rIn(y, Math.atan2(z, x)) * Math.cos(Math.atan2(z, x)); return x; },
  kind: (y, r) => { const type = ((y % LAYER) + LAYER) % LAYER < ORE_LAYER ? +(r < 0.8) : +(r < 0.04); return { type, size: type ? 0.022 + 0.012 * ((r * 97) % 1) : 0.029 + 0.015 * ((r * 97) % 1) }; },
  glsl: {
    size: 'float chargeSize(float type, vec3 lp){ return type > 0.5 ? smoothstep(0.62, 1.0, lp.y) : mix(0.75, 1.0, smoothstep(0.4, 1.2, lp.y)); }',
    look: CHARGE + RACEWAY + /* glsl */`
void chargeLook(float type, float rnd, vec3 lp, out vec3 col, out vec3 em){
  float ly = lp.y, hh = heatAtG(ly), fl = 0.6 + 0.4 * rnd + 0.5 * bNoise(vec3(lp.x * 7.0, ly * 7.0 - uTime * 1.4, lp.z * 7.0)), hot = chargeHot(hh);
  vec3 glow = chargeGlow(hh, fl) * 1.25;
  if (type > 0.5) {
    col = mix(vec3(0.4, 0.15, 0.085), vec3(0.07, 0.066, 0.068), smoothstep(2.4, 1.85, ly)); col = mix(col, vec3(0.38, 0.37, 0.36), smoothstep(1.6, 1.15, ly)) * (0.75 + 0.5 * rnd);
    em = glow * 0.62 + heatRamp(0.88) * smoothstep(1.0, 0.62, ly) * 0.3 * fl;
  } else { col = vec3(0.034, 0.032, 0.03) * (0.7 + 0.8 * rnd); em = glow; }
  col *= 1.0 - 0.5 * hot;
  float rw = raceway(lp); col = mix(col, vec3(0.05), rw); em += heatRamp(0.9 + 0.1 * fl) * rw * (0.4 + 0.5 * uBlast) * fl;
}`,
  },
});
furnace.add(chargeLumps.mesh);
const pieceGeo = charcoalGeo(), oreGeo = lump(0, 0.35, 5);
const charColor = (c) => c.setRGB(0.012, 0.012, 0.011).lerp(C('#2a2824'), rand() * 0.9);
const rawColor = (c) => c.set('#4c4a4b').lerp(C(rand() < 0.4 ? '#6b625c' : rand() < 0.5 ? '#2c2a2d' : '#5a3a30'), rand());      // rock ore straight from the mine
const roastColor = (c) => c.set('#5f3226').lerp(C(rand() < 0.5 ? '#7a4a38' : '#3c211b'), rand());                              // after roasting
(() => {
  const N = 150, mat = patchMat(new THREE.MeshStandardMaterial({ roughness: 0.8, flatShading: true }), {
    key: 'toplumps', cap: 'diffuseColor.rgb *= 0.6;', emissive: '{ float f = bFbm(vWPos * 6.0 + vec3(0.0, uTime * 0.8, 0.0)); float h = 0.18 + 0.5 * f * (0.8 + 0.4 * uBlast); totalEmissiveRadiance += heatRamp(h) * h * 0.55 * uFire; }',
  });
  const m = new THREE.InstancedMesh(lump(1, 0.3, 21), mat, N), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
  for (let i = 0; i < N; i++) { const a = rand() * TAU, r = Math.sqrt(rand()) * 0.36, ore = rand() < 0.2, s = ore ? rr(0.016, 0.028) : rr(0.025, 0.045); q.random(); m4.compose(V3(Math.cos(a) * r, STOCK + s * 0.4, Math.sin(a) * r), q, V3(s, s * 0.8, s)); m.setMatrixAt(i, m4); m.setColorAt(i, ore ? roastColor(c) : charColor(c)); }
  furnace.add(m);
})();

/* =====================================================================
   The blast: a waterwheel turns an axle whose cams press two bellows shut;
   weighted poles lift them open again
   ===================================================================== */
setLoad('Fitting the waterwheel and bellows…');
const clipPlain = (mat) => { mat.clippingPlanes = [cutPlane]; mat.clipShadows = true; mat.side = THREE.DoubleSide; return mat; };
const frames = new Batch();   // timber that stands still
const post = (x, z, y1, r = 0.075, o = {}) => frames.add(pole(V3(x, Math.min(groundH(x, z), 0.3) - 0.2, z), V3(x, y1, z), r, o));
const AXLE = { x: WHEEL.x, y: WHEEL.y }, CAM = { R: 0.46, a0: 150 * Math.PI / 180, press: 55 * Math.PI / 180 };
const BEL = { x0: 2.35, L: 1.75, w: 0.39, y: 0.72, z: 0.52 };
const wheel = new THREE.Group(); wheel.position.set(AXLE.x, AXLE.y, 0); scene.add(wheel);
(() => {
  const b = new Batch(), z0 = WHEEL.z, hw = WHEEL.w / 2, R = WHEEL.R, wet = '#a08c74', P = (r, a, z) => V3(Math.cos(a) * r, Math.sin(a) * r, z);
  b.add(logGeo(V3(0, 0, -3.1), V3(0, 0, 1.5), 0.125, 0.115, { seg: 16, rows: 10, color: '#b89f80' }));
  for (const s of [-1, 1]) {
    for (let k = 0; k < 14; k++) { const a = k / 14 * TAU, d = Math.PI / 14 * 1.02; b.add(plankGeo(P((R - 0.13) / Math.cos(d), a - d, z0 + s * hw), P((R - 0.13) / Math.cos(d), a + d, z0 + s * hw), 0.27, 0.045, { up: V3(0, 0, 1), color: wet, seed: k + s })); }   // the shrouds
    for (let k = 0; k < 4; k++) { const a = k / 4 * Math.PI + 0.2; b.add(plankGeo(P(R - 0.1, a, z0 + s * (hw + 0.03 + 0.03 * (k % 2))), P(R - 0.1, a + Math.PI, z0 + s * (hw + 0.03 + 0.03 * (k % 2))), 0.1, 0.05, { up: V3(0, 0, 1), seed: k })); }   // the arms
  }
  const N = 24;
  for (let k = 0; k < N; k++) {
    const a = k / N * TAU, d = Math.PI / N;
    b.add(plankGeo(P(R - 0.27, a - d, z0), P(R - 0.27, a + d + 0.01, z0), WHEEL.w, 0.03, { up: P(1, a, 0), color: wet, seed: k }));       // the sole
    b.add(plankGeo(P(R - 0.27, a, z0), P(R - 0.02, a - 0.17, z0), WHEEL.w, 0.028, { up: P(1, a + Math.PI / 2, 0), color: wet, seed: k + 40 }));   // a bucket
  }
  // two cams for each bellows, a quarter turn apart
  for (const s of [-1, 1]) for (const h of [0, Math.PI]) { const a = CAM.a0 + h + (s > 0 ? 0 : Math.PI / 2); b.add(plankGeo(P(0.05, a, s * BEL.z), P(CAM.R, a, s * BEL.z), 0.13, 0.075, { up: P(1, a + Math.PI / 2, 0), color: '#c9ab84', seed: h + s })); }
  wheel.add(b.mesh(beamMat));
})();
// bearings: a crosspiece on two posts
for (const z of [-2.98, -1.62, 1.42]) { for (const s of [-1, 1]) post(AXLE.x + s * 0.2, z, AXLE.y + 0.16, 0.06); frames.add(logGeo(V3(AXLE.x - 0.32, AXLE.y - 0.18, z), V3(AXLE.x + 0.32, AXLE.y - 0.18, z), 0.06)); }

class PearBellows {
  constructor(s) {
    this.s = s; this.blast = 0; this.gap = 0; this.zc = s * BEL.z;
    const out = []; // the outline, from the hinge round the tail and back: [distance from the hinge, sideways]
    for (let i = 0; i <= 11; i++) { const t = i / 11; out.push([0.66 * t, lerp(0.2, 1, sstep(-0.1, 1.05, t))]); }
    for (let i = 1; i <= 8; i++) { const a = i / 8 * Math.PI / 2; out.push([0.66 + 0.34 * Math.sin(a), Math.cos(a)]); }
    this.out = [...out, ...out.slice(0, -1).reverse().map(([x, w]) => [x, -w])].map(([x, w]) => [x * BEL.L, w * BEL.w]);
    const shape = new THREE.Shape(this.out.map(([x, w]) => new THREE.Vector2(x, w * 1.05)));
    const board = (t) => { const g = new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false }); g.rotateX(-Math.PI / 2); const n = g.attributes.position.count; g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3)); return g; };
    const mat = clipPlain(new THREE.MeshStandardMaterial({ map: brownWood, vertexColors: true, roughness: 0.85, color: C('#d8c0a0') }));
    this.group = new THREE.Group(); this.group.position.set(BEL.x0, BEL.y, this.zc); scene.add(this.group);
    const bottom = new THREE.Mesh(board(0.045), mat); bottom.position.y = -0.045;
    this.lid = new THREE.Group(); const top = new THREE.Mesh(board(0.045), mat);
    const arm = new THREE.Mesh(new Batch().add(plankGeo(V3(0.35, 0.075, 0), V3(2.02, 0.075, 0), 0.13, 0.06), plankGeo(V3(0.62, 0.07, -0.33), V3(0.62, 0.07, 0.33), 0.08, 0.05), plankGeo(V3(1.3, 0.07, -0.36), V3(1.3, 0.07, 0.36), 0.08, 0.05)).mesh(beamMat).geometry, beamMat);
    this.lid.add(top, arm); this.group.add(bottom, this.lid);
    this.M = this.out.length; this.K = 13; const n = this.M * this.K, uv = new Float32Array(n * 2), idx = []; let L = 0;
    this.nrm = this.out.map((p, i) => { const a = this.out[Math.max(0, i - 1)], b = this.out[Math.min(this.M - 1, i + 1)], dx = b[0] - a[0], dw = b[1] - a[1], l = Math.hypot(dx, dw) || 1; return [-dw / l * -1, dx / l * -1 * -1]; });
    for (let i = 0; i < this.M; i++) {
      if (i) L += Math.hypot(this.out[i][0] - this.out[i - 1][0], this.out[i][1] - this.out[i - 1][1]);
      for (let k = 0; k < this.K; k++) { uv.set([L * 1.4, k / (this.K - 1) * 0.6], (i * this.K + k) * 2); if (i < this.M - 1 && k < this.K - 1) { const a = i * this.K + k; idx.push(a, a + 1, a + this.K, a + 1, a + this.K + 1, a + this.K); } }
    }
    const g = new THREE.BufferGeometry(); this.pos = new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.pos); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx); this.geo = g;
    const skin = new THREE.Mesh(g, clipPlain(new THREE.MeshStandardMaterial({ map: leatherTex, bumpMap: leatherTex, bumpScale: 1.2, roughness: 0.72 }))); skin.frustumCulled = false; this.group.add(skin);
    this.group.traverse((o) => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
    // the nozzle runs through the arch into the mouth of the tuyere
    const T = V3(TUY.a.x - 0.01, TUY.a.y + FY - 0.002, s * 0.037), nz = new THREE.CatmullRomCurve3([V3(BEL.x0 + 0.08, BEL.y + 0.02, this.zc), V3(BEL.x0 - 0.2, BEL.y + 0.02, this.zc), V3(1.55, 0.735, this.zc * 0.42), V3(1.18, 0.705, s * 0.075), T]);
    const pipe = new THREE.Mesh(hollowTube(nz, (t) => lerp(0.07, 0.03, Math.pow(t, 0.7)), (t) => lerp(0.05, 0.02, t), 36, 12), clipPlain(new THREE.MeshStandardMaterial({ color: C('#3b332d'), roughness: 0.6, metalness: 0.5 }))); pipe.castShadow = true; scene.add(pipe);
    this.path = nz; this.set(0.2);
  }
  // phi: how far the lid is lifted, in radians
  set(phi) {
    this.phi = phi; this.lid.rotation.z = phi; const p = this.pos.array, c = Math.cos(phi), sn = Math.sin(phi), K = this.K;
    for (let i = 0; i < this.M; i++) {
      const [x, w] = this.out[i], [nx, nw] = this.nrm[i], h = x * sn, open = clamp(h / 0.4, 0, 1);
      for (let k = 0; k < K; k++) {
        const v = k / (K - 1), fold = Math.sin(v * Math.PI * 4) ** 2, o = (0.02 + 0.06 * open) * Math.sin(Math.PI * v) - (0.05 * (1 - 0.6 * open)) * fold, q = (i * K + k) * 3;
        p[q] = lerp(x, x * c, v) + nx * o; p[q + 1] = h * v; p[q + 2] = w + nw * o;
      }
    }
    this.pos.needsUpdate = true; this.geo.computeVertexNormals();
  }
}
const bellows = [1, -1].map((s) => new PearBellows(s));
// lid angle where a cam at angle a rests on the arm
const lidAt = (a) => Math.atan2(AXLE.y + CAM.R * Math.sin(a) - 0.04 - BEL.y - 0.105, AXLE.x - BEL.x0 + CAM.R * Math.cos(a));
const LID = { hi: lidAt(CAM.a0), lo: lidAt(CAM.a0 + CAM.press) };
// weighted poles above, tied to the lids
const LEVER = { x: 5.2, y: 2.06, in: 1.2, out: 1.12, tie: 1.65 }, ropeMat = clipPlain(new THREE.MeshStandardMaterial({ color: C('#8a7350'), roughness: 1 }));
const levers = bellows.map((b) => {
  const g = new THREE.Group(); g.position.set(LEVER.x, LEVER.y, b.zc); scene.add(g);
  g.add(new Batch().add(logGeo(V3(-LEVER.in - 0.1, 0, 0), V3(LEVER.out + 0.12, 0, 0), 0.035, 0.05, { rows: 5 })).mesh(beamMat));
  const st = new Batch().add(blockGeo(0.3, 0.26, 0.24, V3(LEVER.out, -0.34, 0), 0.3, '#7d766c', n3, { seed: 50 + b.s, rough: 0.2 })).mesh(stoneMat); g.add(st);
  for (const dz of [-0.09, 0.09]) { const r = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.36, 5), ropeMat); r.position.set(LEVER.out, -0.2, dz * 0.8); r.rotation.x = -dz * 1.6; g.add(r); }
  const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 1, 6), ropeMat); rope.castShadow = true; scene.add(rope);
  return { b, g, rope };
});
frames.add(logGeo(V3(LEVER.x, LEVER.y - 0.09, -1.78), V3(LEVER.x, LEVER.y - 0.09, 1.78), 0.055, 0.05, { rows: 6 })); for (const s of [-1, 1]) post(LEVER.x, s * 1.68, LEVER.y - 0.12, 0.06);
function updateBellows(rot) {
  wheel.rotation.z = rot; let blast = 0;
  bellows.forEach((b, i) => {
    const s = ((rot + (i ? Math.PI / 2 : 0)) % Math.PI + Math.PI) % Math.PI, k = s / CAM.press; let phi;
    if (k < 1) { phi = lidAt(CAM.a0 + s); b.blast = Math.pow(Math.sin(Math.PI * clamp(k, 0, 1)), 0.6); } else { phi = lerp(LID.lo, LID.hi, easeIO(clamp((s - CAM.press) / (80 * Math.PI / 180), 0, 1))); b.blast = 0; }
    b.rising = k >= 1 && phi > b.phi + 1e-5; b.set(phi); blast = Math.max(blast, b.blast);
    const L = levers[i], y0 = BEL.y + 0.1 + LEVER.tie * Math.tan(phi), yMid = BEL.y + 0.1 + LEVER.tie * Math.tan((LID.hi + LID.lo) / 2), rise = clamp((y0 - yMid) / LEVER.in, -0.5, 0.5), a = Math.asin(rise);
    L.g.rotation.z = -a; const y1 = LEVER.y + LEVER.in * Math.sin(a), x1 = LEVER.x - LEVER.in * Math.cos(a);
    L.rope.position.set((x1 + BEL.x0 + LEVER.tie) / 2, (y0 + y1) / 2, b.zc); L.rope.scale.y = y1 - y0;
  });
  return blast;
}
updateBellows(0.3);
// trestles under the bellows
for (const x of [2.78, 3.8]) { frames.add(logGeo(V3(x, BEL.y - 0.1, -1.02), V3(x, BEL.y - 0.1, 1.02), 0.055, 0.055, { rows: 5 })); for (const z of [-0.92, 0.92]) post(x, z, BEL.y - 0.12, 0.06); }
// a lean-to of split logs keeps the rain off the leather
const SHED = { x0: 2.6, y0: 2.96, x1: 6.05, y1: 2.32, z: 1.95 };
for (let z = -SHED.z, k = 0; z <= SHED.z + 0.01; z += 0.186, k++) frames.add(logGeo(V3(SHED.x0 - rr(0, 0.05), SHED.y0, z), V3(SHED.x1 + rr(0, 0.2), SHED.y1, z), rr(0.09, 0.105), rr(0.085, 0.1), { seg: 9, rows: 6, seed: k, color: C('#d8d2c0').multiplyScalar(rr(0.72, 1.0)) }));
frames.add(logGeo(V3(5.75, 2.24, -2.08), V3(5.75, 2.24, 2.08), 0.075, 0.07, { rows: 6 }), logGeo(V3(2.64, 2.8, -2.0), V3(2.64, 2.8, 2.0), 0.06, 0.06, { rows: 6 }));
for (const s of [-1, 1]) post(5.75, s * 1.82, 2.2, 0.085);

/* ---- the launder on its trestles, the sluice, and the log face of the spillway ---- */
for (let i = 0; i < 2; i++) {
  const a = LAUNDER[i], b = LAUNDER[i + 1], d = V3().subVectors(b, a).normalize(), s = V3(-d.z, 0, d.x).normalize();
  const e = b.clone().addScaledVector(d, i ? 0 : 0.16);
  frames.add(plankGeo(a.clone().add(V3(0, 0.0, 0)), e, 0.46, 0.05, { color: '#a4937c', seed: i }));
  for (const k of [-1, 1]) frames.add(plankGeo(a.clone().addScaledVector(s, k * 0.21).add(V3(0, 0.13, 0)), e.clone().addScaledVector(s, k * 0.21).add(V3(0, 0.13, 0)), 0.3, 0.045, { up: s, color: '#b0a088', seed: i * 2 + k }));
}
for (const x of [8.6, 7.3, 6.2]) { const y = lerp(LAUNDER[1].y, LAUNDER[2].y, (9.3 - x) / 4.4) - 0.09; for (const s of [-1, 1]) frames.add(pole(V3(x, groundH(x, -2.4 + s * 0.42) - 0.2, -2.4 + s * 0.42), V3(x, y, -2.4 + s * 0.2), 0.06)); frames.add(logGeo(V3(x, y, -2.72), V3(x, y, -2.08), 0.05)); }
(() => {
  const g = LAUNDER[0].clone().lerp(LAUNDER[1], 0.2), d = V3().subVectors(LAUNDER[1], LAUNDER[0]).normalize(), s = V3(-d.z, 0, d.x);
  for (const k of [-1, 1]) frames.add(pole(g.clone().addScaledVector(s, k * 0.3).add(V3(0, -0.5, 0)), g.clone().addScaledVector(s, k * 0.3).add(V3(0, 1.25, 0)), 0.065));
  frames.add(pole(g.clone().addScaledVector(s, -0.42).add(V3(0, 1.1, 0)), g.clone().addScaledVector(s, 0.42).add(V3(0, 1.1, 0)), 0.055), plankGeo(g.clone().add(V3(0, 0.24, 0)), g.clone().add(V3(0, 1.0, 0)), 0.36, 0.05, { up: d, seed: 4 }));
  for (let k = 0; k < 13; k++) { const t = k / 12, z = lerp(-1.0, 2.7, t), y = piecewise([[-1.0, 2.52], [-0.7, 2.38], [0.6, 1.38], [1.9, 0.42], [3.2, STREAM.P[0].y - 0.1]], z); frames.add(logGeo(V3(16.6 + rr(-0.1, 0.1), y, z), V3(18.6 + rr(-0.1, 0.1), y, z), 0.13, 0.12, { seed: k, color: '#8a8474' })); }
})();
scene.add(frames.mesh(logMat));

/* =====================================================================
   The casting floor: a bed of sand in front of the tapping arch, with a
   channel to three hollows for the iron, and one for the slag
   ===================================================================== */
setLoad('Raking the casting floor…');
const PIGS = [{ x: -0.98, z: 4.25, a: -0.65 }, { x: 1.02, z: 4.5, a: 0.65 }, { x: 0.02, z: 5.55, a: 1.5 }].map((p) => ({ ...p, rx: 0.4, rz: 0.26, fill: 1, heat: 0.12 }));
const RUN = [[0.1, 0.98], [0.07, 1.6], [0.0, 2.5], [0.0, 3.4], [0.05, 4.2], [0.02, 5.2]], ARMS = [[[0.0, 3.42], [-0.32, 3.68], [-0.74, 4.06]], [[0.03, 3.68], [0.36, 3.94], [0.78, 4.3]]];
const SLAGRUN = [[-0.13, 1.0], [-0.3, 1.45], [-0.45, 2.0], [-0.66, 2.55], [-1.05, 3.0], [-1.7, 3.42], [-2.4, 3.74]];
const nearLine = (L, x, z) => { let d = 1e9; for (let i = 0; i < L.length - 1; i++) d = Math.min(d, segNear(x, z, ...L[i], ...L[i + 1])[0]); return d; };
const bedHalf = (z) => piecewise([[0.86, 0.5], [2.45, 0.93], [2.75, 1.25], [3.6, 1.72], [5.0, 1.7], [6.0, 1.3], [6.4, 0.7]], z);
function bedH(x, z) {
  const g = groundH(x, z), e = Math.min((bedHalf(z) - Math.abs(x)) / (z < 2.6 ? 0.06 : 0.3), (6.4 - z) / 0.3), k = sstep(0, 1, e); if (e <= 0) return g - 0.03;
  let h = 0.055 + 0.19 * sstep(2.2, 0.9, z) + 0.012 * fbm2(x * 3, z * 3, 3);
  const d = Math.min(nearLine(RUN, x, z), nearLine(ARMS[0], x, z), nearLine(ARMS[1], x, z)), ds = nearLine(SLAGRUN, x, z);
  h += 0.035 * Math.exp(-(((d - 0.12) / 0.05) ** 2)) + 0.03 * Math.exp(-(((ds - 0.14) / 0.05) ** 2));
  let hollow = Math.max(sstep(0.095, 0.045, d) * 0.055, sstep(0.12, 0.05, ds) * 0.045);
  for (const p of PIGS) { const c = Math.cos(p.a), s = Math.sin(p.a), dx = x - p.x, dz = z - p.z, q = Math.hypot((dx * c + dz * s) / p.rx, (dz * c - dx * s) / p.rz); hollow = Math.max(hollow, 0.085 * sstep(1.12, 0.82, q)); h += 0.035 * Math.exp(-(((q - 1.3) / 0.16) ** 2)); }
  return g + (h - hollow) * k - 0.03 * (1 - k);
}
const surfH = (x, z) => Math.max(groundH(x, z), z > 0.86 && z < 6.4 ? bedH(x, z) : -9);
(() => {
  const NX = 110, NZ = 150, pos = [], col = [], uv = [], idx = [], a = C('#8f7b5e'), b = C('#5d4d3b'), dk = C('#2b2521'), c = new THREE.Color();
  for (let j = 0; j <= NZ; j++) for (let i = 0; i <= NX; i++) {
    const z = lerp(0.88, 6.42, j / NZ), x = (i / NX * 2 - 1) * bedHalf(z), n = fbm2(x * 1.7, z * 1.7, 3), d = Math.min(nearLine(RUN, x, z), nearLine(SLAGRUN, x, z));
    pos.push(x, bedH(x, z), z); uv.push(x / 1.3, z / 1.3); c.copy(a).lerp(b, clamp(0.4 + n, 0, 1)).lerp(dk, 0.75 * sstep(0.16, 0.05, d) + 0.6 * sstep(2.6, 1.2, z)); col.push(c.r, c.g, c.b);
    if (i < NX && j < NZ) { const k = j * (NX + 1) + i, m = k + NX + 1; idx.push(k, m, k + 1, k + 1, m, m + 1); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, map: groundDetail, bumpMap: groundDetail, bumpScale: 1, roughness: 1, clippingPlanes: [cutPlane] })); m.receiveShadow = true; scene.add(m);
})();
const IRONU = { uFront: { value: 0 }, uFlowHeat: { value: 0 } }, SLAGU = { uFront: { value: 0 }, uFlowHeat: { value: 0 } }, ARMU = ARMS.map(() => ({ uFront: { value: 0 }, uFlowHeat: IRONU.uFlowHeat }));
const onBed = (L, lift, n = 40) => { const c = new THREE.CatmullRomCurve3(L.map(([x, z]) => V3(x, 0, z)), false, 'centripetal'); return c.getSpacedPoints(n).map((p) => V3(p.x, surfH(p.x, p.z) + lift, p.z)); };
const ironPts = onBed(RUN, 0.028, 60), slagPts = onBed(SLAGRUN, 0.03, 60);
const TAP_OUT = V3(0.1, FY + 0.05, 0.9), SLAG_OUT = V3(-0.13, DAM.top + 0.015, DAM.z + 0.08);
const flowMat = (U, key, hot) => lavaMat(patchMat, U, key, { hot, planes: [cutPlane], gain: hot ? 1.5 : 1.5 });
const ironMatF = flowMat(IRONU, 'ironflow', true), slagMatF = flowMat(SLAGU, 'slagflow', false);
const ironCurve = new THREE.CatmullRomCurve3(ironPts, false, 'centripetal');
scene.add(new THREE.Mesh(ribbon(ironPts, 0.12, 0, 120), ironMatF), new THREE.Mesh(ribbon(slagPts, (t) => 0.15 + 0.06 * t, 0, 120), slagMatF));
ARMS.forEach((L, i) => scene.add(new THREE.Mesh(ribbon(onBed(L, 0.028, 24), 0.11, 0, 40), flowMat(ARMU[i], 'ironarm', true))));
// the metal falling from the tap hole, and slag over the edge of the dam stone
const spout = (pts, r, mat) => {
  const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 18, r, 8), n = g.attributes.position.count, at = new Float32Array(n * 2); for (let i = 0; i < n; i++) at[i * 2 + 1] = 0.5;
  g.setAttribute('aFlow', new THREE.BufferAttribute(at, 2)); const m = new THREE.Mesh(g, mat); m.visible = false; scene.add(m); return m;
};
const ironSpout = spout([V3(0.1, FY + 0.05, 0.8), TAP_OUT, ironPts[1].clone(), ironPts[3].clone()], 0.035, ironMatF);
const slagSpout = spout([V3(-0.12, DAM.top + 0.02, 0.62), SLAG_OUT, V3(-0.135, DAM.top - 0.08, DAM.z + 0.16), slagPts[1].clone(), slagPts[3].clone()], 0.045, slagMatF);
const tapGlow = new THREE.Mesh(new THREE.CircleGeometry(0.045, 16), clipPlain(new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 1.5, 0.6) }))); tapGlow.position.set(0.1, FY + 0.05, 0.905); tapGlow.visible = false; scene.add(tapGlow);
// the iron in the hollows
PIGS.forEach((p, i) => {
  const g = new THREE.SphereGeometry(1, 30, 10, 0, TAU, 0, Math.PI / 2); jitter(g, 0.05, 2.2 + i);
  p.u = { uHeat: { value: 0 } }; p.y = bedH(p.x, p.z);
  p.mesh = new THREE.Mesh(g, patchMat(new THREE.MeshStandardMaterial({ color: C('#4a4745'), roughness: 0.6, metalness: 0.5 }), {
    key: 'pig', uniforms: p.u, fPars: 'uniform float uHeat;', color: 'diffuseColor.rgb *= 0.65 + 0.6 * bNoise(vWPos * 22.0);',
    emissive: '{ float n = bFbm(vWPos * 7.0 + vec3(0.0, uTime * 0.2, 0.0)), r = length(vLPos.xz); float h = uHeat * (0.62 + 0.45 * n) * mix(1.0, 0.8, smoothstep(0.5, 1.0, r) * (1.0 - uHeat * 0.6)); totalEmissiveRadiance += heatRamp(h * 0.93) * h * h * 1.7; }',
  }));
  p.mesh.position.set(p.x, p.y, p.z); p.mesh.rotation.y = -p.a; p.mesh.receiveShadow = true; scene.add(p.mesh);
});
// slag cooling to dark glass in its pit
const POOLU = { uPool: { value: 1 }, uFlowHeat: SLAGU.uFlowHeat };
(() => {
  const s = SITES.slagPit, g = new THREE.CircleGeometry(0.95, 56, 0, TAU); g.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, patchMat(new THREE.MeshStandardMaterial({ color: C('#1c2a2a'), roughness: 0.22, metalness: 0.1 }), {
    planes: [cutPlane], key: 'slagpool', uniforms: POOLU, fPars: 'uniform float uPool; uniform float uFlowHeat;',
    discard: `if (length(vWPos.xz - vec2(${f4(s.x)}, ${f4(s.z)})) > uPool * (0.72 + 0.35 * bFbm(vec3(vWPos.xz * 3.0, 1.0)))) discard;`,
    color: 'diffuseColor.rgb *= 0.7 + 0.8 * bFbm(vWPos * 5.0);',
    emissive: '{ float n = bFbm(vec3(vWPos.xz * 4.0, uTime * 0.12)), cr = smoothstep(0.42, 0.62, n); float h = uFlowHeat * (0.8 - 0.42 * cr); totalEmissiveRadiance += heatRamp(h * 0.85) * h * 1.7; }',
  }));
  m.position.set(s.x, groundH(s.x, s.z) + 0.1, s.z); m.receiveShadow = true; scene.add(m);
})();

/* =====================================================================
   Round the furnace: the charging bridge, ore and charcoal on the slope
   above, and log houses with turf roofs below
   ===================================================================== */
setLoad('Raising the log houses…');
const bridge = new Batch();
for (const x of [-0.72, 0.72]) bridge.add(logGeo(V3(x, 3.17, -2.2), V3(x, 3.04, -7.4), 0.12, 0.1, { rows: 8, seed: x }));
for (let z = -2.62, k = 0; z > -7.3; z -= 0.175, k++) bridge.add(logGeo(V3(-0.95 + rr(-0.06, 0.06), lerp(3.31, 3.18, (-2.6 - z) / 4.7), z), V3(0.95 + rr(-0.06, 0.06), lerp(3.31, 3.18, (-2.6 - z) / 4.7), z), 0.09, 0.08, { seg: 8, rows: 2, seed: k, color: C('#cfc4b0').multiplyScalar(rr(0.75, 1.05)) }));
for (const s of [-1, 1]) { for (const z of [-3.9, -5.6]) bridge.add(pole(V3(s * 0.86, 2.9, z), V3(s * 0.9, 4.2, z), 0.045)); bridge.add(pole(V3(s * 0.9, 4.12, -2.3), V3(s * 0.9, 4.02, -6.3), 0.036)); }
for (const s of [-1, 1]) bridge.add(pole(V3(s * 0.72, groundH(s * 0.72, -4.4) - 0.2, -4.4), V3(s * 0.72, 3.02, -4.4), 0.09));
scene.add(bridge.mesh(logFree));

const town = new Batch(), turf = new Batch(), townStone = new Batch(), ROOFS = [];
const turfMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: groundDetail, bumpMap: groundDetail, bumpScale: 1.5, roughness: 1 }), darkMat = new THREE.MeshStandardMaterial({ color: C('#0e0b09'), roughness: 1 });
/* a notched-log house with its ridge along local x and its front toward local +z;
   open: no front wall */
function cabin({ x, z, yaw = 0, w = 4, d = 3.4, rows = 8, open = false, pitch = 0.62, y = gyAt({ x, z }), door = 0.6 }) {
  const M = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z), R = 0.1, st = 0.185, H = rows * st + 0.08, rise = d / 2 * pitch, add = (g, b = town) => b.add(g.applyMatrix4(M));
  const L = (a, b, r = R, o = {}) => add(logGeo(a, b, r * rr(0.94, 1.05), r * rr(0.9, 1), { seg: 8, rows: 2, rough: 0.05, seed: rand() * 30, color: C('#d2c7b4').multiplyScalar(rr(0.66, 1.0)), ...o }));
  for (let k = 0; k < rows; k++) {
    const y0 = 0.08 + k * st, o = 0.16;
    L(V3(-w / 2 - o, y0, -d / 2), V3(w / 2 + o, y0, -d / 2));
    if (!open) { if (y0 > 0.25 && y0 < 1.5) { L(V3(-w / 2 - o, y0, d / 2), V3(door - 0.42, y0, d / 2)); L(V3(door + 0.42, y0, d / 2), V3(w / 2 + o, y0, d / 2)); } else L(V3(-w / 2 - o, y0, d / 2), V3(w / 2 + o, y0, d / 2)); }
    else if (k === rows - 1) L(V3(-w / 2 - 0.3, y0, d / 2), V3(w / 2 + 0.3, y0, d / 2), 0.11);
    for (const s of [-1, 1]) L(V3(s * w / 2, y0 + st / 2, -d / 2 - o), V3(s * w / 2, y0 + st / 2, d / 2 + (open && k < rows - 1 ? -0.15 : o)));
  }
  if (open) for (const s of [-1, 1]) L(V3(s * (w / 2 - 0.02), -0.2, d / 2), V3(s * (w / 2 - 0.02), H - 0.1, d / 2), 0.1);
  else {
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.86, 1.34, 0.05), darkMat); p.position.set(door, 0.92, d / 2 - 0.02); p.applyMatrix4(M); scene.add(p);
    for (let i = 0; i < 4; i++) add(plankGeo(V3(door - 0.3 + i * 0.2, 0.27, d / 2 + 0.04), V3(door - 0.3 + i * 0.2, 1.56, d / 2 + 0.04), 0.19, 0.04, { up: V3(0, 0, 1), color: C('#a89880').multiplyScalar(rr(0.75, 1)), seed: i + x }));
    for (const s of [-1, 1]) L(V3(door + s * 0.46, 0.1, d / 2 + 0.04), V3(door + s * 0.46, 1.66, d / 2 + 0.04), 0.06);
  }
  for (let yy = H; yy < H + rise - 0.1; yy += st) { const h = d / 2 * (1 - (yy - H) / rise); for (const s of [-1, 1]) L(V3(s * w / 2, yy, -h), V3(s * w / 2, yy, h), R, { rows: 1 }); }
  L(V3(-w / 2 - 0.4, H + rise + 0.02, 0), V3(w / 2 + 0.4, H + rise + 0.02, 0), 0.09);
  const eave = 0.42, slope = Math.hypot(d / 2 + eave, (d / 2 + eave) * pitch), ang = Math.atan(pitch), W = w + 0.75;
  for (const s of [-1, 1]) {
    // a deck of poles, the turf on it, and a log along the eave to hold the turf
    const RM = new THREE.Matrix4().makeRotationX(s * ang).setPosition(0, H + rise + 0.09, 0);
    for (let i = 0, n = Math.round(W / 0.24); i <= n; i++) { const xx = -W / 2 + W * i / n; add(logGeo(V3(xx, 0.02, 0), V3(xx, 0.02, s * (slope + 0.05)), 0.055, 0.05, { seg: 6, rows: 1, color: '#a89c88', seed: i }).applyMatrix4(RM)); }
    const g = new THREE.BoxGeometry(W + 0.05, 0.17, slope, 22, 1, 10); g.translate(0, 0.15, s * slope / 2); jitter(g, 0.05, 2.3 + x * 0.1);
    paint(g, C('#4b5a2c'), C('#6f6338'), 0.8); const uv = g.attributes.uv, p = g.attributes.position; for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getX(i) / 1.4, p.getZ(i) / 1.4); add(g.applyMatrix4(RM), turf);
    add(logGeo(V3(-W / 2 - 0.12, 0.16, s * (slope - 0.02)), V3(W / 2 + 0.12, 0.16, s * (slope - 0.02)), 0.075, 0.07, { seg: 7, rows: 3, color: '#b3a793', seed: s }).applyMatrix4(RM));
    ROOFS.push({ M: M.clone().multiply(RM), W, slope, s });
  }
  return { M, H, rise, at: (lx, ly, lz) => V3(lx, ly, lz).applyMatrix4(M) };
}
const FIN = cabin({ ...HUTS[0], w: 4.6, d: 3.8, rows: 9, open: true });
const SMOKES = [FIN.at(-0.6, FIN.H + FIN.rise + 0.35, 0)];
HUTS.slice(1).forEach((h, i) => { const c = cabin({ ...h, w: rr(3.7, 4.5), d: rr(3.2, 3.7), rows: 7 + (i % 2), door: rr(-0.8, 0.9) }); SMOKES.push(c.at(0.3, c.H + c.rise + 0.3, 0)); });
const COALH = cabin({ ...SITES.coal, yaw: 0.55, w: 6, d: 4.4, rows: 11, open: true, pitch: 0.55 }), HOME = cabin({ ...SITES.home, yaw: 0.7, w: 6.4, d: 4.4, rows: 11, door: 1.2 }), STABLE = cabin({ ...SITES.stable, yaw: 0.9, w: 5, d: 3.6, rows: 9, door: 0 });
SMOKES.push(HOME.at(-1, HOME.H + HOME.rise + 0.3, 0));
const STORE = cabin({ ...SITES.store, yaw: 0.35, w: 2.5, d: 2.1, rows: 8, door: 0 });
void STABLE;
// grass on the turf roofs
scene.add(makeGrass({ patchMat, rand, n: 2600, size: 0.55, color: (x, z, c) => c.copy(GC.grass2).lerp(GC.moss, rand()), pick: () => { const r = ROOFS[(rand() * ROOFS.length) | 0], p = V3((rand() - 0.5) * r.W, 0.2, r.s * r.slope * rr(0.03, 0.96)).applyMatrix4(r.M); return [p.x, p.y, p.z, rr(0.2, 0.9)]; } }));

/* ---- heaps ---- */
const lumpMat = new THREE.MeshStandardMaterial({ roughness: 0.92, flatShading: true }), glassMat = new THREE.MeshStandardMaterial({ roughness: 0.55, flatShading: true, metalness: 0.05 });
const lumpA = lump(1, 0.3, 31), lumpB = lump(0, 0.35, 33);
function heap(p, table, color, { n, geo = lumpA, mat = lumpMat, s = [0.04, 0.09], sy = 0.8, colorFn, rim = 0.5, squash = 1 }) {
  const y = groundH(p.x, p.z), m = mound(table, 40, new THREE.MeshStandardMaterial({ color: C(color), roughness: 1, map: groundDetail, bumpMap: groundDetail, bumpScale: 2 })), rMax = table[table.length - 1][0], hf = heapH(table);
  m.position.set(p.x, y - 0.02, p.z); m.scale.z = squash; m.castShadow = true; scene.add(m);
  scene.add(scatterOn(new THREE.InstancedMesh(geo, mat, n), n, (r) => (r > rMax ? 0 : hf(r)), rMax + rim, s[0], s[1], sy, colorFn, V3(p.x, y, p.z), squash));
}
const table = (r, h) => [[0, h], [r * 0.2, h * 0.93], [r * 0.5, h * 0.6], [r * 0.8, h * 0.2], [r, 0]];
const slagColor = (c) => { const k = rand(); return c.set(k < 0.35 ? '#24393a' : k < 0.6 ? '#33483c' : k < 0.9 ? '#161d1d' : '#3e5661').multiplyScalar(rr(0.7, 1.3)); };
heap(SITES.ore, table(2.3, 1.05), '#3a3636', { n: 900, geo: lumpB, s: [0.06, 0.16], colorFn: rawColor });
const RED = { x: 2.3, z: -13.2 }, FINE = { x: 2.55, z: -8.5 }, COALB = { x: -2.7, z: -8.7 };
heap(RED, table(1.5, 0.75), '#43241b', { n: 520, geo: lumpB, s: [0.05, 0.12], colorFn: roastColor });
heap(FINE, table(1.0, 0.5), '#4c2a20', { n: 620, geo: lumpB, s: [0.018, 0.045], colorFn: roastColor, rim: 0.3 });
heap(COALB, table(1.1, 0.55), '#141210', { n: 420, geo: pieceGeo, s: [0.06, 0.13], sy: 1, colorFn: charColor, rim: 0.35 });
{ const c = COALH.at(0, 0, -0.35); heap({ x: c.x, z: c.z }, table(2.25, 1.35), '#121010', { n: 1300, geo: pieceGeo, s: [0.07, 0.16], sy: 1, colorFn: charColor, rim: 0.2 }); }
heap(SITES.slag, table(2.5, 0.95), '#26302f', { n: 1100, geo: lumpB, mat: glassMat, s: [0.05, 0.17], colorFn: slagColor, rim: 0.9 });
heap({ x: 8.4, z: 11.2 }, table(1.7, 0.6), '#26302f', { n: 420, geo: lumpB, mat: glassMat, s: [0.05, 0.15], colorFn: slagColor, rim: 0.7 });

/* ---- the roasting pit: ore burnt on a bed of logs inside a low ring of stones ---- */
const ROASTY = gyAt(SITES.roast), ROASTU = { uPower: { value: 0.6 }, uBright: { value: 0.8 } };
const emberFree = patchMat(new THREE.MeshStandardMaterial({ color: C('#1a1311'), roughness: 0.95 }), {
  clip: false, key: 'embersF', color: 'diffuseColor.rgb *= 0.6 + 0.8 * bNoise(vWPos * 24.0);',
  emissive: '{ vec2 cid; vec3 v = bVor(vWPos.xz / 0.09 + vWPos.y * 5.0, cid); float gap = smoothstep(0.22, 0.03, v.y), f = bFbm(vWPos * 4.0 + vec3(0.0, uTime * 0.35, uTime * 0.2)); totalEmissiveRadiance += heatRamp(0.3 + 0.6 * f) * (0.12 + 1.3 * gap) * f * f * 1.6; }',
});
(() => {
  const { x, z } = SITES.roast;
  for (let c = 0; c < 2; c++) for (let k = 0; k < 17; k++) { const a = (k + c * 0.5) / 17 * TAU; if (a > 1.2 && a < 1.9) continue; townStone.add(blockGeo(rr(0.5, 0.62), 0.3, 0.4, V3(x + Math.cos(a) * 1.72, ROASTY + 0.1 + c * 0.26, z + Math.sin(a) * 1.72), Math.PI / 2 - a, stoneCol(), n3, { seed: ++sid })); }
  const bed = mound(table(1.5, 0.75), 36, emberFree); bed.position.set(x, ROASTY - 0.02, z); scene.add(bed);
  for (let k = 0; k < 11; k++) { const a = rand() * TAU, o = rr(-0.9, 0.9), c = Math.cos(a), s = Math.sin(a); town.add(logGeo(V3(x + c * 1.3 - s * o, ROASTY + 0.22, z + s * 1.3 + c * o), V3(x - c * 0.7 - s * o, ROASTY + 0.55, z - s * 0.7 + c * o), 0.075, 0.07, { seg: 8, rows: 2, color: '#3a322b', end: '#54402e', seed: k })); }
  scene.add(scatterOn(new THREE.InstancedMesh(lumpB, lumpMat, 260), 260, heapH(table(1.5, 0.8)), 1.35, 0.06, 0.13, 0.8, (c) => (rand() < 0.5 ? roastColor(c) : rawColor(c)).multiplyScalar(0.7), V3(x, ROASTY, z)));
})();
// cordwood for roasting, stacked between stakes
(() => { const b = new Batch(), cx = -4.6, cz = -14.4, y = groundH(cx, cz); for (let r = 0; r < 6; r++) for (let k = 0; k < 13 - (r % 2); k++) { const zz = cz - 1.2 + k * 0.2 + (r % 2) * 0.1; b.add(logGeo(V3(cx - 0.62 + rr(-0.05, 0.05), y + 0.1 + r * 0.175, zz), V3(cx + 0.62 + rr(-0.05, 0.05), y + 0.1 + r * 0.175, zz), rr(0.085, 0.1), rr(0.08, 0.095), { seg: 8, rows: 1, seed: k + r, color: C('#b5a892').multiplyScalar(rr(0.6, 1)) })); } scene.add(b.mesh(logFree)); })();
/* ---- breaking the roasted ore: a flat stone and a sledge ---- */
const ANVIL = V3(3.9, 0, -7.6); ANVIL.y = groundH(ANVIL.x, ANVIL.z);
townStone.add(blockGeo(0.85, 0.42, 0.65, V3(ANVIL.x, ANVIL.y + 0.16, ANVIL.z), 0.4, '#7c776f', n3, { seed: 700 }));
scene.add(scatterOn(new THREE.InstancedMesh(lumpB, lumpMat, 90), 90, () => 0, 0.9, 0.02, 0.05, 0.8, roastColor, V3(ANVIL.x, ANVIL.y, ANVIL.z)));
const tool = (a, b, headW, headH, headD) => {   // a shaft with an iron head at b
  const g = new THREE.Group(), s = new Batch().add(logGeo(a, b, 0.018, 0.02, { seg: 7, rows: 3, rough: 0.03 })).mesh(beamFree); g.add(s);
  const h = new THREE.Mesh(new THREE.BoxGeometry(headW, headH, headD), ironMat); h.position.copy(b); h.castShadow = true; g.add(h); scene.add(g); return { g, h };
};
tool(V3(ANVIL.x + 0.85, ANVIL.y + 0.02, ANVIL.z + 0.5), V3(ANVIL.x + 0.2, ANVIL.y + 0.46, ANVIL.z + 0.02), 0.09, 0.09, 0.2);
// the long iron bar for opening the tap hole, leaning by the arch
{ const m = new Batch().add(logGeo(V3(-1.35, groundH(-1.35, 3.0) + 0.02, 3.0), V3(-1.62, 2.05, 2.58), 0.016, 0.014, { seg: 7, color: '#ffffff' })).mesh(clipPlain(ironMat.clone())); scene.add(m); }

/* ---- baskets ---- */
const basketMat = new THREE.MeshStandardMaterial({ map: wickerTex, bumpMap: wickerTex, bumpScale: 2, roughness: 0.95, side: THREE.DoubleSide });
function basket(p, yaw = 0, fill = 'char', scale = 1) {
  const g = new THREE.Group(), b = new THREE.Mesh(new THREE.LatheGeometry([[0.0, 0.01], [0.17, 0.01], [0.235, 0.17], [0.27, 0.34], [0.285, 0.35], [0.255, 0.33], [0.2, 0.1], [0, 0.06]].map(([x, y]) => new THREE.Vector2(x, y)), 26), basketMat); g.add(b);
  for (const s of [-1, 1]) { const h = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.013, 6, 14, Math.PI), basketMat); h.position.set(s * 0.275, 0.33, 0); h.rotation.y = Math.PI / 2; g.add(h); }
  const n = fill === 'char' ? 70 : 110, m = new THREE.InstancedMesh(fill === 'char' ? pieceGeo : lumpB, lumpMat, n);
  scatterOn(m, n, (r) => 0.33 - r * r * 1.2, 0.22, fill === 'char' ? 0.05 : 0.025, fill === 'char' ? 0.09 : 0.05, 1, fill === 'char' ? charColor : roastColor, V3(0, 0, 0)); g.add(m);
  g.traverse((o) => { if (o.isMesh) o.castShadow = o.receiveShadow = true; }); g.position.copy(p); g.rotation.y = yaw; g.scale.setScalar(scale); scene.add(g); return { g, lumps: m };
}
const onG = (x, z) => V3(x, groundH(x, z) - 0.01, z);
[[-1.6, -7.7, 'char'], [-1.9, -8.0, 'char'], [1.6, -7.9, 'ore'], [3.0, -7.3, 'ore']].forEach(([x, z, f], i) => basket(onG(x, z), i, f));
[[-1.65, -1.55, 'char'], [-1.1, -1.75, 'char'], [-1.8, -0.95, 'ore']].forEach(([x, z, f], i) => basket(V3(x, TOP - 0.02, z), i * 2, f));
const TIPB = { p: V3(-1.15, TOP - 0.01, -1.05), yaw: 0.8 }, tipBasket = basket(TIPB.p, TIPB.yaw, 'char');

/* =====================================================================
   The open-fronted finery: a stone hearth where pig iron is melted down
   and refined, a stump, an axe, and the osmunds cut from the lump
   ===================================================================== */
const FY0 = gyAt(HUTS[0]), finYaw = HUTS[0].yaw, FH = { x: -0.7, z: -0.75, top: 0.6 };
const finLight = point(0xff8a3c, 7, FIN.at(FH.x + 0.1, 1.25, FH.z + 0.3));
const FINU = { uPower: { value: 0.6 }, uBright: { value: 1 } }, FINH = { uHot: { value: 1 } };
const fin = new THREE.Group(); fin.position.set(HUTS[0].x, FY0, HUTS[0].z); fin.rotation.y = finYaw; scene.add(fin);
const ANV = V3(1.05, 0.5, 0.55);   // the stump's top, in the hut
const axe = new THREE.Group(); let osmund;
(() => {
  const st = new Batch();
  for (let c = 0; c < 3; c++) for (let k = 0; k < 4; k++) {
    const o = (c % 2) * 0.1; st.add(blockGeo(0.42, 0.21, 0.34, V3(FH.x - 0.62 + k * 0.42 + o * 0.5, 0.09 + c * 0.2, FH.z + 0.45), rr(-0.05, 0.05), stoneCol(), n3, { seed: 800 + c * 9 + k }), blockGeo(0.42, 0.21, 0.34, V3(FH.x - 0.62 + k * 0.42 + o * 0.5, 0.09 + c * 0.2, FH.z - 0.45), 0, stoneCol(), n3, { seed: 830 + c * 9 + k }));
    if (k < 2) for (const s of [-1, 1]) st.add(blockGeo(0.3, 0.21, 0.46, V3(FH.x + s * 0.72, 0.09 + c * 0.2, FH.z - 0.2 + k * 0.42), 0, stoneCol(), n3, { seed: 860 + c * 9 + k + s }));
  }
  for (let c = 0; c < 3; c++) st.add(blockGeo(0.24, 0.24, 0.9, V3(FH.x - 0.74, 0.72 + c * 0.22, FH.z - 0.05), 0, stoneCol(), n3, { seed: 890 + c }));   // the wall the bellows blow through
  const sm = st.mesh(stoneFree); fin.add(sm);
  const fire = mound([[0, 0.22], [0.2, 0.2], [0.42, 0.1], [0.6, 0.02]], 26, emberFree); fire.scale.z = 0.62; fire.position.set(FH.x, 0.5, FH.z); fin.add(fire);
  scene.add(scatterOn(new THREE.InstancedMesh(pieceGeo, lumpMat, 90), 90, () => 0, 0.5, 0.04, 0.09, 1, charColor, FIN.at(FH.x + 0.15, 0.62, FH.z), 0.55));
  // a plate of pig iron held over the fire, melting away at its end
  const bar = new THREE.BoxGeometry(1.05, 0.055, 0.2, 20, 1, 4); jitter(bar, 0.016, 8);
  const pb = new THREE.Mesh(bar, patchMat(new THREE.MeshStandardMaterial({ color: C('#4a4643'), roughness: 0.6, metalness: 0.5 }), { clip: false, key: 'pigbar', emissive: '{ float h = smoothstep(0.1, -0.5, vLPos.x) * (0.85 + 0.15 * bFbm(vWPos * 9.0 + uTime * 0.3)); totalEmissiveRadiance += heatRamp(h * 0.95) * h * h * 2.2; }' }));
  pb.position.set(FH.x + 0.52, 0.83, FH.z + 0.05); pb.rotation.set(0, -0.1, 0.12); pb.castShadow = true; fin.add(pb);
  // two hand bellows
  for (const s of [-1, 1]) { const g = bellows[0].group.clone(); g.traverse((o) => { if (o.isMesh) { o.material = o.material === beamMat ? beamFree : (() => { const m = o.material.clone(); m.clippingPlanes = null; return m; })(); if (!o.geometry.index || o.geometry === bellows[0].geo) o.geometry = o.geometry.clone(); } }); g.scale.setScalar(0.44); g.rotation.y = Math.PI + s * 0.16; g.position.set(FH.x - 0.98, 0.78, FH.z + s * 0.2); fin.add(g); }
  fin.add(new Batch().add(plankGeo(V3(FH.x - 1.75, 0.7, FH.z - 0.42), V3(FH.x - 1.75, 0.7, FH.z + 0.42), 0.16, 0.06), plankGeo(V3(FH.x - 1.2, 0.7, FH.z - 0.42), V3(FH.x - 1.2, 0.7, FH.z + 0.42), 0.16, 0.06), ...[-1.75, -1.2].flatMap((a) => [-0.36, 0.36].map((b) => logGeo(V3(FH.x + a, -0.1, FH.z + b), V3(FH.x + a, 0.68, FH.z + b), 0.045)))).mesh(beamFree));
  // the stump with a glowing lump on it, and the axe
  fin.add(new Batch().add(logGeo(V3(ANV.x, -0.15, ANV.z), V3(ANV.x, ANV.y, ANV.z), 0.27, 0.24, { seg: 18, rows: 4, color: '#9c8a72', end: '#c9ae84' })).mesh(logFree));
  osmund = new THREE.Mesh(lump(2, 0.16, 71, [1.15, 0.62, 0.85]), patchMat(new THREE.MeshStandardMaterial({ color: C('#4a3a32'), roughness: 0.8 }), {
    clip: false, key: 'osmund', uniforms: FINH, fPars: 'uniform float uHot;', emissive: '{ float n = bFbm(vLPos * 5.0), sc = smoothstep(0.42, 0.6, bFbm(vLPos * 9.0 + 4.0)); float cut = smoothstep(0.09, 0.02, abs(vLPos.x)); float h = uHot * mix(0.5 + 0.42 * n, 0.9, cut) * (1.0 - 0.45 * sc * (1.0 - cut)); totalEmissiveRadiance += heatRamp(h * 0.9) * h * h * 1.5; }',
  })); osmund.scale.setScalar(0.12); osmund.position.set(ANV.x, ANV.y + 0.065, ANV.z); osmund.castShadow = true; fin.add(osmund);
  axe.add(new Batch().add(logGeo(V3(0, 0, 0), V3(0.72, 0, 0), 0.016, 0.018, { seg: 7, rows: 3, rough: 0.04 })).mesh(beamFree));
  const s = new THREE.Shape([[0.025, 0.05], [-0.03, 0.05], [-0.035, -0.04], [-0.075, -0.13], [0.085, -0.15], [0.03, -0.03]].map(([x, y]) => new THREE.Vector2(x, y))), hg = new THREE.ExtrudeGeometry(s, { depth: 0.03, bevelEnabled: true, bevelSize: 0.004, bevelThickness: 0.004, bevelSegments: 1 }); hg.translate(0, 0, -0.015);
  const head = new THREE.Mesh(hg, ironMat); axe.add(head); axe.traverse((o) => { if (o.isMesh) o.castShadow = true; }); fin.add(axe);
  // finished osmunds: small rough lumps of about 300 g
  const om = new THREE.MeshStandardMaterial({ roughness: 0.7, metalness: 0.45, flatShading: true });
  const oc = (c) => c.set('#4d4744').lerp(C('#6a4a38'), rand() * 0.6), pile = scatterOn(new THREE.InstancedMesh(lumpB, om, 70), 70, (r) => Math.max(0, 0.16 - r * 0.55), 0.3, 0.032, 0.045, 0.7, oc, V3(1.75, 0.03, 0.95)); fin.add(pile);
})();
const setAxe = (k) => { const a = lerp(0.12, 1.15, k); axe.position.set(ANV.x, ANV.y + 0.27, ANV.z); axe.rotation.set(0, -0.7, 0); axe.position.y += Math.sin(a) * 0.55 - 0.06; axe.rotation.z = -a * 0.9 + 0.1; };
setAxe(0);

/* ---- the iron store: osmunds packed in barrels ---- */
const barrelMat = new THREE.MeshStandardMaterial({ map: brownWood, roughness: 0.85, color: new THREE.Color(2.1, 2.0, 1.85) }), hoopMat = new THREE.MeshStandardMaterial({ color: C('#8a7048'), roughness: 0.95 });
function barrel(p, open) {
  const g = new THREE.Group(), prof = [[0, 0.02], [0.2, 0.02], [0.215, 0.0], [0.255, 0.18], [0.27, 0.34], [0.255, 0.5], [0.215, 0.68], [0.195, 0.68], [0.2, 0.62], [0, 0.62]], lg = new THREE.LatheGeometry(prof.map(([x, y]) => new THREE.Vector2(x, y)), 22), uv = lg.attributes.uv, q = lg.attributes.position;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, q.getY(i) * 0.8, uv.getX(i) * 3); g.add(new THREE.Mesh(lg, barrelMat));
  for (const y of [0.08, 0.17, 0.51, 0.6]) { const r = lerp(0.272, 0.228, Math.abs(y - 0.34) / 0.3), h = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.035, 22, 1, true), hoopMat); h.position.y = y; g.add(h); }
  if (open) { const m = scatterOn(new THREE.InstancedMesh(lumpB, new THREE.MeshStandardMaterial({ roughness: 0.7, metalness: 0.45, flatShading: true }), 60), 60, () => 0.65, 0.17, 0.034, 0.046, 0.8, (c) => c.set('#4d4744').lerp(C('#6a4a38'), rand() * 0.6), V3()); g.add(m); }
  g.traverse((o) => { if (o.isMesh) o.castShadow = o.receiveShadow = true; }); g.position.copy(p); scene.add(g); return g;
}
const STB = [[0.95, 1.55, 1], [1.55, 1.35, 0], [1.3, 2.05, 0]].map(([x, z, o]) => { const p = STORE.at(x, 0, z); return barrel(V3(p.x, groundH(p.x, p.z) - 0.01, p.z), !!o); });
const b0 = STORE.at(-1.1, 0, 1.75); { const g = barrel(V3(b0.x, groundH(b0.x, b0.z) + 0.25, b0.z), false); g.rotation.set(Math.PI / 2, 0, 0.5); }
scene.add(town.mesh(logFree), turf.mesh(turfMat), townStone.mesh(stoneFree));

/* =====================================================================
   Fire, smoke, sparks, water and the tracers in the cross-section
   ===================================================================== */
const flames = createFlames(scene, camera, SU.uTime);
const throatU = { uPower: { value: 1 }, uBright: { value: 1.1 } }, archU = { uPower: { value: 0.7 }, uBright: { value: 1.2 } };
const THROAT = V3(0, FY + STOCK + 0.08, 0), ARCHF = V3(-0.02, FY + 0.3, 0.88);
[[0.95, 1.55, 1.3, 0], [0.8, 1.35, 4.7, 1.05], [0.78, 1.25, 8.1, -1.05]].forEach(([w, h, s, y]) => flames.sheet(THROAT, w, h, s, throatU, y));
[[0.42, 0.62, 2.2, 0], [0.34, 0.5, 6.4, 0.5]].forEach(([w, h, s, y]) => flames.sheet(ARCHF, w, h, s, archU, y));
[[1.5, 1.2, 3.1, 0, 0, 0], [1.1, 0.9, 7.7, 0.7, 0.5, 0.35], [1.1, 1.0, 5.2, -0.7, -0.5, -0.3]].forEach(([w, h, s, y, dx, dz]) => flames.sheet(V3(SITES.roast.x + dx, ROASTY + 0.4, SITES.roast.z + dz), w, h, s, ROASTU, y));
const FINTOP = FIN.at(FH.x - 0.05, 0.62, FH.z); [[0.6, 0.62, 1.9, 0], [0.45, 0.5, 9.3, 0.9]].forEach(([w, h, s, y]) => flames.sheet(FINTOP, w, h, s, FINU, y));

const parts = (n, o) => new Particles(scene, camera, n, o), puff = { blending: THREE.NormalBlending, map: puffTex, sort: true };
const sparks = parts(260, { stretch: 0.09 }), smoke = parts(130, puff), tapSparks = parts(260, { stretch: 0.06 }), airflow = parts(360, { stretch: 0.05 }), drips = parts(110, { stretch: 0.05 });
const splash = parts(330, { blending: THREE.NormalBlending }), townSmoke = parts(230, puff), finSparks = parts(140, { stretch: 0.08 }), fumes = parts(70, puff), dust = parts(50, puff), bits = parts(140, { blending: THREE.NormalBlending });
const smokeCol = new THREE.Color('#4a403b'), splashCol = new THREE.Color('#c8d2d6'); let smokeAlpha = 0.5;
const inDisc = (r) => { const a = rand() * TAU, q = Math.sqrt(rand()) * r; return [Math.cos(a) * q, Math.sin(a) * q]; };
const xMaxAt = (ly) => rIn(ly, 0);   // half-width of the shaft in the plane of the cut
// the path of the blast: along the rear bellows' nozzle and through the tuyere, drawn in the plane of the cut
const AIR = (() => {
  const P = bellows[1].path.getSpacedPoints(24).map((p) => V3(p.x, p.y, 0)); P.push(V3(TUY.b.x, TUY.b.y + FY, 0));
  const cum = [0]; for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + P[i].distanceTo(P[i - 1])); return { P, cum, L: cum[cum.length - 1] };
})();
const WATER_Y = RACE.P[2].y, SPILL = V3(17.6, STREAM.P[0].y + 0.05, 2.9);
const drift = (p, d, wind, grow = 0.5) => { const k = p.age / p.life; p.vx += wind * d; p.vy += (grow - p.vy) * 0.2 * d; p.x += p.vx * d; p.y += p.vy * d; p.z += (p.vz || 0) * d; p.rot += p.vr * d; p.size = lerp(p.s0, p.s1, Math.sqrt(k)); return k; };

function updateEffects(dt, fire, blast, cutAmt, cz) {
  const t = SU.uTime.value, cutOn = cutAmt > 0.6;
  sparks.rate((5 + 45 * blast * blast) * fire, dt, () => { const [x, z] = inDisc(0.32); return { x, y: FY + STOCK + 0.12, z, vx: rr(-0.4, 0.4), vy: rr(1.8, 4.0) * (0.7 + 0.5 * blast), vz: rr(-0.4, 0.4), life: rr(0.8, 2.2), size: rr(0.014, 0.028), seed: rand() * 50 }; });
  sparks.step(dt, (p, d) => {
    p.vy += (-2.2 + 3.0 * Math.exp(-p.age * 1.4)) * d; p.vx += 0.5 * d; const dr = 1 - 0.6 * d; p.vx *= dr; p.vy *= dr; p.vz *= dr;
    p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d; sparkColor(p, 1); p.a = 0.65 + 0.35 * Math.sin(p.age * 38 + p.seed); return p.y > 0;
  });
  smoke.rate((4 + 3 * blast) * (0.3 + 0.7 * fire), dt, () => { const [x, z] = inDisc(0.25); return { x, y: FY + STOCK + 1.1 + rand() * 0.3, z, vx: rr(0, 0.12), vy: rr(0.8, 1.2), vz: rr(-0.08, 0.08), life: rr(9, 13), size: 0.4, s0: rr(0.4, 0.65), s1: rr(3.2, 4.8), rot: rand() * TAU, vr: rr(-0.25, 0.25) }; });
  smoke.step(dt, (p, d) => {
    const k = drift(p, d, 0.12 + 0.03 * (p.y - 4)), warm = Math.exp(-Math.max(p.y - FY - STOCK - 0.9, 0) * 0.9) * fire * 0.35;
    p.r = lerp(smokeCol.r, 0.6, warm); p.g = lerp(smokeCol.g, 0.3, warm); p.b = lerp(smokeCol.b, 0.14, warm); p.a = smokeAlpha * sstep(0, 0.08, k) * (1 - sstep(0.5, 1, k)) * (1 - 0.6 * cutAmt);
  });
  // smoke from the roof openings and the roasting pit
  townSmoke.rate(15, dt, () => {
    const i = (rand() * (SMOKES.length + 5)) | 0, big = i >= SMOKES.length, P = big ? V3(SITES.roast.x + rr(-0.7, 0.7), ROASTY + 1.1, SITES.roast.z + rr(-0.6, 0.6)) : SMOKES[i];
    return { x: P.x + rr(-0.12, 0.12), y: P.y, z: P.z + rr(-0.12, 0.12), vx: rr(0, 0.1), vy: rr(0.4, 0.7), vz: 0, life: rr(7, 11), size: 0.3, s0: big ? 0.6 : 0.28, s1: big ? rr(2.6, 3.8) : rr(1.5, 2.3), rot: rand() * TAU, vr: rr(-0.3, 0.3), k: big ? 0.9 : 0.55 };
  });
  townSmoke.step(dt, (p, d) => { const k = drift(p, d, 0.11, 0.4); p.r = smokeCol.r * 1.15; p.g = smokeCol.g * 1.15; p.b = smokeCol.b * 1.15; p.a = smokeAlpha * p.k * sstep(0, 0.12, k) * (1 - sstep(0.4, 1, k)); });
  // sparks where the iron leaves the tap hole and along the channel
  if (S.ironOpen) tapSparks.rate(60 * S.ironHeat, dt, () => {
    const P = rand() < 0.6 ? TAP_OUT.clone().add(V3(rr(-0.03, 0.03), 0, rr(0, 0.12))) : ironCurve.getPointAt(rand() * Math.max(S.ironFront, 0.01)), a = rand() * TAU, sp = rr(0.3, 1.4);
    return { x: P.x, y: P.y + 0.03, z: P.z, vx: Math.cos(a) * sp, vy: rr(0.7, 2.2), vz: Math.sin(a) * sp + 0.3, life: rr(0.4, 1.1), size: rr(0.01, 0.018) };
  });
  tapSparks.step(dt, (p, d) => { p.vy -= 7 * d; p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d; if (p.y < 0.03) { p.y = 0.03; p.vy *= -0.3; p.vx *= 0.5; p.vz *= 0.5; } sparkColor(p, 1.3); p.a = 1; });
  // gas tracers: blue air through the tuyere, then gold gas rising through the charge
  if (cutOn) airflow.rate(16 + 34 * blast, dt, () => ({ u: 0, x: AIR.P[0].x, y: AIR.P[0].y, z: cz + 0.012, jy: rr(-0.025, 0.025), vx: 0, vy: 0, vz: 0, life: 20, size: rr(0.014, 0.021), phase: 0, wob: rand() * 10 }));
  airflow.step(dt, (p, d) => {
    if (p.phase === 0) {
      p.u += 1.2 * d;
      if (p.u >= AIR.L) { p.phase = 1; p.vx = -rr(0.2, 0.6); p.vy = rr(0.1, 0.3); }
      else {
        const c = AIR.cum; let i = 1; while (c[i] < p.u) i++;
        const k = (p.u - c[i - 1]) / (c[i] - c[i - 1]), a = AIR.P[i - 1], b = AIR.P[i], nx = lerp(a.x, b.x, k), ny = lerp(a.y, b.y, k) + p.jy; if (d > 0) { p.vx = (nx - p.x) / d; p.vy = (ny - p.y) / d; } p.x = nx; p.y = ny;
      }
      p.r = 0.45; p.g = 0.75; p.b = 2.2; p.a = 0.9;
    }
    if (p.phase === 1) {
      const ly = p.y - FY; p.vy += (0.4 - p.vy) * 1.2 * d; p.vx += Math.sin(t * 1.7 + p.wob + p.y * 5.0) * 0.4 * d - p.x * 0.25 * d;
      const xm = xMaxAt(Math.min(ly, SHAFT_H)) - 0.03; if (Math.abs(p.x) > xm) { p.x = Math.sign(p.x) * xm; p.vx *= -0.4; }
      const k = sstep(0.5, 1.8, ly); p.r = lerp(2.6, 1.5, k); p.g = lerp(1.3, 1.15, k); p.b = lerp(0.45, 0.4, k); p.a = (1 - sstep(STOCK - 0.1, STOCK + 0.35, ly)) * 0.85;
      if (ly > STOCK + 0.4) return false; p.x += p.vx * d; p.y += p.vy * d;
    }
    p.z = cz + 0.012; p.vz = 0; if (cutAmt < 0.3) p.a = 0;
  });
  // drops of iron and slag trickling down through the hot charcoal
  if (cutOn) drips.rate(9 * fire, dt, () => { const ly = rr(0.75, 1.2), xm = xMaxAt(ly) * 0.8, slag = rand() < 0.4; return { x: rr(-xm, xm), y: FY + ly, z: cz + 0.012, vx: 0, vy: -rr(0.04, 0.15), vz: 0, life: 6, size: slag ? rr(0.011, 0.016) : rr(0.014, 0.02), slag }; });
  drips.step(dt, (p, d) => {
    p.vy = Math.max(p.vy - 1.1 * d, -0.7); p.y += p.vy * d; const ly = p.y - FY, xm = xMaxAt(ly) - 0.03; p.x = clamp(p.x + Math.sin(p.y * 14 + p.size * 500) * 0.05 * d, -xm, xm); if (ly < SLAG_TOP + 0.01) return false;
    const f = 0.85 + 0.15 * Math.sin(p.age * 25); if (p.slag) { p.r = 2.2 * f; p.g = 0.75 * f; p.b = 0.18 * f; } else { p.r = 3.0 * f; p.g = 2.1 * f; p.b = 1.0 * f; }
    p.a = cutAmt < 0.3 ? 0 : 0.95; p.z = cz + 0.012; p.vz = 0;
  });
  // water: drops from the buckets, the splash in the wheel pit, the foot of the spillway
  splash.rate(190, dt, () => {
    const q = rand(), z = WHEEL.z + rr(-0.2, 0.2);
    if (q < 0.4) { const a = rr(1.9, 4.3); return { x: WHEEL.x + Math.cos(a) * WHEEL.R, y: WHEEL.y + Math.sin(a) * WHEEL.R, z: WHEEL.z + rr(-0.26, 0.26), vx: rr(-0.25, 0.05), vy: rr(-0.7, 0), vz: rr(-0.1, 0.1), life: 0.9, size: rr(0.012, 0.024), y0: WATER_Y }; }
    if (q < 0.7) return { x: WHEEL.x + rr(-0.9, 0.1), y: WATER_Y + 0.05, z, vx: rr(-0.3, 0.6), vy: rr(0.5, 1.4), vz: rr(-0.3, 0.3), life: rr(0.3, 0.6), size: rr(0.018, 0.036), y0: WATER_Y - 0.05 };
    return { x: SPILL.x + rr(-0.5, 0.5), y: SPILL.y, z: SPILL.z + rr(-0.3, 0.3), vx: rr(-0.4, 0.4), vy: rr(0.7, 2.0), vz: rr(0, 0.9), life: rr(0.35, 0.8), size: rr(0.03, 0.06), y0: SPILL.y - 0.1 };
  });
  splash.step(dt, (p, d) => { p.vy -= 9.8 * d; p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d; p.r = splashCol.r; p.g = splashCol.g; p.b = splashCol.b; p.a = 0.5 * (1 - p.age / p.life); return p.y > p.y0; });
  finSparks.rate(S.fining ? 16 : 5, dt, () => { const [x, z] = inDisc(0.2); return { x: FINTOP.x + x, y: FINTOP.y + 0.15, z: FINTOP.z + z, vx: rr(-0.4, 0.4), vy: rr(0.9, 2.2), vz: rr(-0.4, 0.4), life: rr(0.4, 0.9), size: rr(0.008, 0.015), seed: rand() * 50 }; });
  finSparks.step(dt, (p, d) => { p.vy += (p.hit ? -7 : -1.6) * d; p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d; sparkColor(p, 1); p.a = 0.8; return p.y > FY0 + 0.02 && p.y < FY0 + 2; });
  // fumes over iron that has just run into the sand
  let hot = 0; for (const m of PIGS) if (m.heat > 0.25 && m.fill > 0.3) hot++;
  if (hot) fumes.rate(hot * 1.2, dt, () => { let m; do m = PIGS[(rand() * PIGS.length) | 0]; while (!(m.heat > 0.25 && m.fill > 0.3)); return { x: m.x + rr(-0.25, 0.25), y: m.y + 0.1, z: m.z + rr(-0.15, 0.15), vx: rr(0, 0.05), vy: rr(0.25, 0.45), vz: 0, life: rr(3, 5), size: 0.15, s0: 0.12, s1: rr(0.6, 0.9), rot: rand() * TAU, vr: rr(-0.4, 0.4) }; });
  fumes.step(dt, (p, d) => { const k = drift(p, d, 0.08, 0.35); p.r = smokeCol.r * 1.4; p.g = smokeCol.g * 1.4; p.b = smokeCol.b * 1.4; p.a = smokeAlpha * 0.45 * sstep(0, 0.15, k) * (1 - sstep(0.4, 1, k)); });
  dust.step(dt, (p, d) => { const k = p.age / p.life, q = 1 - 1.5 * d; p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d; p.vx *= q; p.vy *= q; p.vz *= q; p.size = lerp(p.s0, p.s1, Math.sqrt(k)); p.r = 0.36; p.g = 0.28; p.b = 0.21; p.a = 0.6 * (1 - k); });
  bits.step(dt, (p, d) => { p.vy -= 9.8 * d; p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d; p.r = p.c[0]; p.g = p.c[1]; p.b = p.c[2]; p.a = 1; return p.y > FY + STOCK + 0.03; });
}
function dustBurst(pos, n = 14) { for (let i = 0; i < n; i++) dust.emit({ x: pos.x, y: pos.y, z: pos.z, vx: rr(-0.3, 0.3), vy: rr(0.05, 0.4), vz: rr(0.2, 0.8), life: rr(1.0, 2.0), size: 0.1, s0: 0.06, s1: rr(0.25, 0.45), rot: rand() * TAU }); }
function sparkBurst(pos, n = 40, to = tapSparks, sc = 1) { for (let i = 0; i < n; i++) { const a = rand() * TAU, sp = rr(0.3, 1.8) * sc; to.emit({ x: pos.x, y: pos.y, z: pos.z, vx: Math.cos(a) * sp, vy: rr(0.4, 2.2) * sc, vz: Math.sin(a) * sp, life: rr(0.3, 0.9), size: rr(0.009, 0.017), hit: 1, seed: 0 }); } }

/* =====================================================================
   Content: parts of the site and the steps of the process
   ===================================================================== */
const arr = (v) => [v.x, v.y, v.z];
const CAM_ = {
  overview: { p: [14.2, 5.8, 15.6], t: [0.4, 1.8, -1.4] },
  ore: { p: [8.0, 7.0, -3.8], t: [1.6, 2.9, -11.0] },
  furnace: { p: [7.4, 3.4, 9.6], t: [0, 1.7, 0] },
  charging: { p: [4.7, 6.4, -6.2], t: [-0.4, 3.3, -1.5] },
  blast: { p: [3.5, 2.0, 5.6], t: [4.1, 1.25, -0.6] },
  inside: { p: [1.9, 2.0, 7.4], t: [1.0, 1.6, 0] },
  tapping: { p: [3.2, 2.9, 9.0], t: [-0.55, 0.3, 2.9] },
  fining: { p: arr(FIN.at(0.9, 1.35, 4.5)), t: arr(FIN.at(0.45, 0.72, 0)) },
  legacy: { p: [21, 15, 25], t: [-4, 1.0, -3] },
};
const s0 = SITES, up = (s, h) => [s.x, gyAt(s) + h, s.z];
const PARTS = {
  walls: { name: 'Stone walls', at: [2.1, 1.1, 2.56], cam: CAM_.furnace,
    text: ['Dry stone, built without mortar, about 5 m along each side. Behind it, earth and sand fill the space around the shaft.', 'At Lapphyttan the stonework of the shaft still stood 1.85 m above the hearth when it was excavated.'] },
  crib: { name: 'Log crib', at: [-2.4, 2.75, 2.56], flip: true, cam: { p: [-6.5, 4.2, 9.0], t: [-0.4, 2.2, 0.5] },
    text: ['A box of notched logs holds in the earth packed round the upper part of the shaft. The packing keeps in the heat, and gives a little as the lining swells.', 'Later Swedish furnaces were built this way. How much of the Lapphyttan furnace was timber is not certain.'] },
  throat: { name: 'Throat', keepCut: true, at: [0.35, TOP + 0.25, 0.3], cam: { p: [3.4, 6.2, 3.6], t: [0, 3.2, -0.2] },
    text: ['The open top of the shaft, where charcoal and ore went in. Gas leaving the furnace still holds carbon monoxide, and it burns as it meets the air.'] },
  bridge: { name: 'Charging bridge', at: [0.9, 4.15, -5.0], cam: CAM_.charging,
    text: ['The furnace stands against a slope, so baskets could be carried straight across from the hillside to the top instead of up a ramp or ladder.'] },
  arch: { name: 'Tapping arch', at: [-0.5, 1.45, 2.4], flip: true, cam: { p: [1.2, 1.5, 6.2], t: [0, 0.75, 1.0] },
    text: ['An opening through the thick wall to the front of the hearth. A low stone, the dam, holds back the iron and slag.', 'In modern trials, part of the blast was let out over the dam as flames, which kept the front of the hearth hot.'] },
  casting: { name: 'Casting floor', at: [0.75, 0.2, 5.35], cam: CAM_.tapping,
    text: ['A bed of sand in front of the arch. Iron from the tap hole ran down a channel and froze in hollows in the sand. The shape of these hollows is a guess.'] },
  slagpit: { name: 'Slag pit', flip: true, at: up(s0.slagPit, 0.35), cam: { p: [-1.2, 2.2, 7.2], t: [-2.4, 0.2, 3.6] },
    text: ['Slag runs over the dam and cools here into dark glass. Clear blue or green slag shows that the furnace is running well, because little iron is left in it.'] },
  bellows: { name: 'Bellows', at: [3.6, 1.45, -0.5], cam: CAM_.blast,
    text: ['Two leather bellows blow in turn, so the blast hardly stops. The wheel presses each one shut, and a pole weighted with a stone lifts it open again.', 'Their pear shape follows the modern reconstruction. None survives from the Middle Ages.'] },
  cams: { name: 'Cams', at: [WHEEL.x, WHEEL.y + 0.5, -0.52], cam: { p: [7.6, 1.9, 2.9], t: [4.4, 1.2, -0.2] },
    text: ['Wooden arms set in the axle. As the wheel turns, each arm pushes down on the lid of a bellows, then slips off its end.'] },
  wheel: { name: 'Waterwheel', at: [WHEEL.x + 0.75, WHEEL.y + 0.95, WHEEL.z], cam: { p: [8.9, 1.9, 1.3], t: [4.7, 1.25, -2.2] },
    text: ['An overshot wheel: water falls into the buckets near the top, and its weight pulls that side down. The size and type of the wheel are conjectural.'] },
  launder: { name: 'Launder', at: [8.0, 2.95, -2.4], cam: { p: [11.4, 5.0, 3.2], t: [7.6, 2.0, -3.0] },
    text: ['A wooden trough that carries water from the dam to the top of the wheel. A gate at the pond sets the flow, and with it the strength of the blast.'] },
  pond: { name: 'Dam and pond', at: [POND.x - 1.5, POND.y + 0.5, POND.z + 4.6], cam: { p: [20.5, 6.0, 7.0], t: [15.5, 2.0, -5.5] },
    text: ['A dam stores the water of a small stream, so that the wheel can keep turning day and night. Traces of a dam were found at Lapphyttan.'] },
  ore: { name: 'Ore', at: up(s0.ore, 1.35), cam: CAM_.ore,
    text: ['Rock ore from mines in the Norberg district, darker before roasting and red-brown after it.'] },
  roast: { name: 'Roasting pit', at: up(s0.roast, 1.15), cam: { p: [2.6, 5.6, -8.4], t: [-0.8, 3.2, -13.4] },
    text: ['Ore was heated on burning logs before it went into the furnace. Roasting drives off water and some of the sulfur, and leaves the rock full of cracks, so it breaks easily and gas can get into it.'] },
  charcoal: { name: 'Charcoal house', flip: true, at: arr(COALH.at(0.4, 1.75, 2.55)), cam: { p: [-2.6, 5.6, -5.4], t: [-7.8, 3.6, -11.4] },
    text: ['Charcoal had to be kept dry. It was made in the surrounding forest and used in great quantities, by the furnace and by every finery hearth.'] },
  finery: { name: 'Finery hearth', at: arr(FIN.at(FH.x, 1.2, FH.z + 0.5)), cam: CAM_.fining,
    text: ['Pig iron was melted again here, drop by drop, in a strong blast that burned out its carbon. The hand-worked bellows follow those in the modern reconstruction.'] },
  osmunds: { name: 'Osmunds', at: arr(FIN.at(1.75, 0.3, 0.95)), cam: { p: arr(FIN.at(2.3, 1.15, 3.0)), t: arr(FIN.at(1.2, 0.45, 0.5)) },
    text: ['Small lumps of forgeable iron, about 300 g each, cut from the refined iron with an axe while it glowed. About 30 were found at Lapphyttan, in the iron store and beside the hearths.'] },
  houses: { name: 'Finery houses', flip: true, at: [HUTS[2].x, gyAt(HUTS[2]) + 2.7, HUTS[2].z], cam: { p: [-4.0, 7.5, 16.5], t: [-13, 0.8, 3.0] },
    text: ['Eight finery hearths were found around the furnace, here each given a small log house with a turf roof. They may have belonged to eight partners who shared the furnace.'] },
  store: { name: 'Iron store', at: arr(STORE.at(0.6, 2.3, 0.9)), cam: { p: [-0.6, 3.0, 14.0], t: [-4.3, 0.9, 9.2] },
    text: ['Finished osmunds were kept here and packed in barrels for sale. Osmund iron was traded by the barrel around the Baltic.'] },
  slag: { name: 'Slag heap', at: up(s0.slag, 1.25), cam: { p: [10.4, 3.2, 14.2], t: [6.0, 0.4, 8.6] },
    text: ['Slag from a blast furnace is glassy, often blue or green. It holds far less iron than the dark, heavy slag of a bloomery.'] },
  lining: { name: 'Lining', cut: true, at: [-0.72, FY + 1.75, CUT_Z], flip: true, cam: { p: [0.6, 2.4, 5.0], t: [-0.1, 1.9, 0] },
    text: ['Stone set in clay, burned red by the heat. The shaft inside it has eight sides and is about 1 m across, narrowing to a small oblong hearth.'] },
  tuyere: { name: 'Tuyère', cut: true, at: [0.98, FY + 0.62, CUT_Z], cam: { p: [1.5, 1.5, 3.4], t: [0.6, 0.75, 0] },
    text: ['One clay nozzle carries the blast into the hearth. Both bellows blow into it. A bigger furnace would need more than one, to reach the middle.'] },
};
const ZONES = [
  { y: 2.5, name: 'Preheating', t: '300–600 °C · the charge dries and warms' },
  { y: 1.95, name: 'Reduction', t: '600–1,000 °C · CO strips oxygen from the ore' },
  { y: 1.2, name: 'Melting', t: '1,100–1,300 °C · iron takes up carbon and melts' },
  { y: 0.4, name: 'Combustion', t: '~1,500 °C · charcoal burns in the blast' },
  { y: 0.1, name: 'Hearth', t: 'liquid iron under a layer of slag' },
];
const CHEM = [
  ['C + O₂ → CO₂', 'at the tuyère'], ['CO₂ + C → 2 CO', 'in hot charcoal'],
  ['3 Fe₂O₃ + CO → 2 Fe₃O₄ + CO₂', ''], ['Fe₃O₄ + CO → 3 FeO + CO₂', ''],
  ['FeO + CO → Fe + CO₂', 'iron'], ['Fe + C → pig iron, 3–4% C', 'melts from ~1,150 °C'],
  ['CaO + SiO₂ → CaSiO₃', 'slag'],
];
const STAGES = [
  { id: 'overview', kicker: 'Overview', title: 'A Swedish ironworks', cam: CAM_.overview, state: {},
    body: ['For most of the Middle Ages, Europeans made iron in bloomeries, which never melt it. Then, probably in the 12th century, some ironworkers built taller furnaces with a stronger, water-powered blast. Iron ran out of them as a liquid.',
      'This scene is modelled on Lapphyttan, near Norberg in central Sweden, one of the oldest blast furnaces known in Europe. Archaeologists excavated it in 1978–83, along with a dam, eight finery hearths, a charcoal house and an iron store. Others from the 13th century have been found in Germany.'],
    facts: [['~1150–1350', 'when Lapphyttan was probably at work'], ['~5 m', 'length of the furnace\'s outer walls'], ['~1 m', 'width of the shaft inside them'], ['8', 'finery hearths around one furnace']],
    note: 'Follow the process with the arrows below, or click any label.' },
  { id: 'ore', kicker: 'Step 1 of 7', title: 'Ore and charcoal', cam: CAM_.ore, state: {},
    body: ['The ore was rock, dug from mines in the Norberg district. It was first roasted on a wood fire, which left it brittle, then broken into small pieces with hammers.',
      'Charcoal was both the fuel and the source of the carbon monoxide that turns ore into iron. The forest supplied it, so ironworks like this were spread thinly through the woods, wherever ore and a stream lay close together.'],
    facts: [['~8 kg', 'of ore in each charge, in modern trials'], ['~180 L', 'of charcoal added with it']] },
  { id: 'furnace', kicker: 'Step 2 of 7', title: 'Stone, earth and timber', cam: CAM_.furnace, state: {},
    body: ['The furnace is a square block built around a narrow shaft. The shaft is lined with stone set in clay. Around that comes a thick packing of earth and sand, held in by dry stone walls below and a crib of notched logs above.',
      'Two arches lead through the walls to the hearth: one for the bellows, one for letting out iron and slag. Only the lower part was found, so the top of the furnace is reconstructed from later Swedish furnaces.'],
    facts: [['1.85 m', 'height of shaft still standing when excavated'], ['~3 m', 'its likely full height']] },
  { id: 'charging', kicker: 'Step 3 of 7', title: 'Charging from the hillside', cam: CAM_.charging, state: {},
    body: ['Because the furnace stands against a slope, workers could carry baskets of charcoal and ore straight across a bridge to the top. They tipped them in by turns, in layers.',
      'The charge sinks as the charcoal burns and the iron melts out below, so the shaft had to be topped up again and again. A blast furnace ran day and night, for weeks or months at a time. If it went cold, the iron froze inside.'],
    facts: [['~2 hours', 'between charges in modern trials'], ['Day and night', 'the furnace never stopped']] },
  { id: 'blast', kicker: 'Step 4 of 7', title: 'Water does the blowing', cam: CAM_.blast, state: {},
    body: ['A furnace that never stops needs a blast that never stops, more than people can keep up by hand. That is why these furnaces stood beside streams. A waterwheel turns an axle set with wooden cams, and each cam presses a bellows shut as it passes.',
      'When the cam slips off, a weighted pole lifts the bellows open for the next stroke. The two bellows blow in turn. Little of the machinery survives, so what you see here is a reconstruction.'],
    facts: [['~2,000 L', 'of air a minute, in modern trials'], ['8', 'strokes a minute, in the same trials']] },
  { id: 'inside', kicker: 'Step 5 of 7', title: 'Inside the furnace', cam: CAM_.inside, state: { cut: true },
    body: ['Air from the tuyère burns the charcoal in front of it. The gas turns to carbon monoxide as it rises through more hot charcoal, and strips the oxygen from the ore on its way up the shaft.',
      'In a bloomery the iron would now collect as a solid lump. Here the shaft is taller and hotter, and the iron stays longer among glowing charcoal, so it takes up 3 to 4% carbon. That lowers its melting point by several hundred degrees, and it drips into the hearth as a liquid, with the slag floating on top.'],
    chem: true, note: 'Blue tracers follow the blast through the tuyère; gold ones follow hot gas rising through the charge. Watch the layers sink.' },
  { id: 'tapping', kicker: 'Step 6 of 7', title: 'Tapping slag and iron', cam: CAM_.tapping, state: { tap: true },
    body: ['Slag was let out first, over the dam stone at the front of the hearth. Then a clay plug at the foot of the dam was broken open with an iron bar, and the iron ran out into hollows in the sand. The hole was stopped again with clay, and the furnace kept working.',
      'This is hard to do. A team working with a full-size copy of the furnace began trials in 1994 and needed many years to tap liquid iron from it.'],
    facts: [['About hourly', 'slag tapped, in modern trials'], ['Twice a day', 'at most, for the iron'], ['~3%', 'carbon in the iron from the trials'], ['~2,000', 'small balls of pig iron found on the site']] },
  { id: 'fining', kicker: 'Step 7 of 7', title: 'From pig iron to osmunds', cam: CAM_.fining, state: { fine: true },
    body: ['Pig iron is too brittle to forge, so it had to be refined. In a finery hearth it was melted once more in a strong blast, which burned out most of the carbon. What gathered at the bottom was a pasty lump of iron that could be hammered.',
      'While it still glowed, the lump was cut up with an axe into osmunds, pieces of about 300 g. Eight such hearths stood around this one furnace. A royal charter of 1354 for the Norberg miners let up to eight people share a furnace, so each hearth may have belonged to one partner.'],
    facts: [['~300 g', 'weight of an osmund'], ['1354', 'charter: at most eight to a furnace']] },
  { id: 'legacy', kicker: 'Afterwards', title: 'Osmunds for the Baltic', cam: CAM_.legacy, state: {},
    body: ['Osmunds were sold by the barrel. Many went through Stockholm to Lübeck and Danzig, and in 1368 osmund iron made up about a third of Stockholm\'s exports to Lübeck. In the early 1600s the crown banned the export of osmunds, so that Swedish forges would turn iron into bars at home.',
      'Lapphyttan itself was abandoned by about 1400. Elsewhere, blast furnaces grew taller and spread across Europe, all of them burning charcoal, until coke took its place at Coalbrookdale, England, in 1709. A working copy of the medieval furnace, Nya Lapphyttan, stands in Norberg today.'],
    facts: [['1368', 'a third of Stockholm\'s exports to Lübeck'], ['~1400', 'Lapphyttan abandoned'], ['1709', 'iron smelted with coke at Coalbrookdale']] },
];

/* =====================================================================
   Labels in the scene
   ===================================================================== */
// coarse stand-ins for the big solids, so labels behind them can be dimmed cheaply
const occMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
const occBox = (w, h, d, x, y, z, yaw = 0) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), occMat); m.position.set(x, y, z); m.rotation.y = yaw; return m; };
const occluders = [occBox(4.9, TOP - STONE_TOP, 4.9, 0, (TOP + STONE_TOP) / 2, 0), occBox(3.1, STONE_TOP, 5, -0.95, STONE_TOP / 2, 0), occBox(1.5, STONE_TOP, 1.5, 1.72, STONE_TOP / 2, 1.72), occBox(1.5, STONE_TOP, 1.5, 1.72, STONE_TOP / 2, -1.72)];
{ const roof = occBox(3.6, 0.2, 4, 4.4, 2.62, 0); roof.rotation.z = -Math.atan2(SHED.y0 - SHED.y1, SHED.x1 - SHED.x0); occluders.push(roof); }
[...HUTS.slice(1).map((h) => [h, 4, 3.4, 1.5]), [s0.coal, 6, 4.4, 2.1], [s0.home, 6.4, 4.4, 2.1], [s0.stable, 5, 3.6, 1.7]].forEach(([h, w, d, H], i) => occluders.push(occBox(w, H + 0.6, d, h.x, gyAt(h) + H / 2 + 0.3, h.z, [...HUTS.slice(1).map((q) => q.yaw), 0.55, 0.7, 0.9][i])));
occluders.push((() => {   // the hillside
  const x0 = -26, x1 = 26, z1 = -2.6, z0 = -20, NX = 40, NZ = 18, pos = [], idx = [];
  for (let j = 0; j <= NZ; j++) for (let i = 0; i <= NX; i++) { const x = lerp(x0, x1, i / NX), z = lerp(z0, z1, j / NZ); pos.push(x, groundH(x, z) - 0.1, z); if (i < NX && j < NZ) { const a = j * (NX + 1) + i, b = a + NX + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); return new THREE.Mesh(g, occMat);
})());
occluders.forEach((o) => o.updateMatrixWorld(true));
const labels = createLabels({ scene, camera, cutPlane, parts: PARTS, onPick: (k) => ui.showPart(k), isOn: () => S.labels, occluders, far: 34, cutMargin: 0.05, clipMargin: 0.1, hidMargin: 0.35 });
// the zone labels stand to the left of the furnace, clear of the bellows
ZONES.forEach((z) => { const yy = FY + z.y, zz = CUT_Z + 0.015, r = xMaxAt(z.y); labels.addZone(z, V3(r * 0.5, yy, zz), V3(z.y > 1 ? 1.0 : 1.35, z.y < 0.3 ? 0.12 : z.y < 0.6 ? 1.27 : z.y < 1.5 ? 1.74 : yy, zz), 0.02); });

/* =====================================================================
   State, steps and controls
   ===================================================================== */
const S = {
  stage: 0, cut: 0, cutT: 0, fire: 1, fireT: 1, tapping: false, fining: false, labels: true, paused: false, blastS: 0,
  ironOpen: false, slagOpen: false, ironFront: 0, ironHeat: 0, slagFront: 0, slagHeat: 0, pool: 1,
};
let rot = 0.3;   // the waterwheel's angle
const ui = createStoryUI({
  stages: STAGES, parts: PARTS, chem: CHEM, S, flyTo, jump: flights.jump, canvas: renderer.domElement, partKicker: 'Part of the ironworks', flight: 2.4,
  onStage: (i, st, s) => { S.fireT = s.fire ?? 1; S.tapping = !!s.tap; S.fining = !!s.fine; },
});
const { goStage, setCut, setPause } = ui;

/* ---- charging: a basket is carried to the throat and tipped in ---- */
const TIP = { t: 0, up: V3(-0.42, TOP + 0.34, -0.42) }, _m = V3(), _axis = V3(1, 0, -1).normalize(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _y = V3(0, 1, 0);
function updateTipBasket(dt) {
  TIP.t += dt; const ph = TIP.t % 9.0; let lift = 0, tip = 0;
  if (ph < 2.2) lift = easeIO(ph / 2.2);
  else if (ph < 4.6) { lift = 1; tip = ph < 3.0 ? easeIO((ph - 2.2) / 0.8) : ph < 4.0 ? 1 : 1 - easeIO((ph - 4.0) / 0.6); } else if (ph < 6.6) lift = 1 - easeIO((ph - 4.6) / 2.0);
  const b = tipBasket.g; b.position.lerpVectors(TIPB.p, TIP.up, lift); b.position.y += Math.sin(lift * Math.PI) * 0.2;
  b.quaternion.copy(_q.setFromAxisAngle(_axis, tip * 1.9)).multiply(_q2.setFromAxisAngle(_y, TIPB.yaw)); b.updateMatrixWorld(); tipBasket.lumps.visible = !(ph > 2.75 && ph < 6.6);
  if (ph > 2.6 && ph < 3.7 && dt > 0) bits.rate(70, dt, () => { b.localToWorld(_m.set(rr(-0.14, 0.14), 0.3, rr(-0.14, 0.14))); const o = rand() < 0.15; return { x: _m.x, y: _m.y, z: _m.z, vx: rr(0.2, 0.7), vy: rr(-0.4, 0.2), vz: rr(0.2, 0.7), life: 2, size: o ? rr(0.02, 0.035) : rr(0.035, 0.06), c: o ? [0.22, 0.09, 0.05] : [0.02, 0.02, 0.019] }; });
}

/* ---- tapping: slag runs over the dam to its pit, then the clay plug is broken out and iron fills the hollows ---- */
const TAPS = { on: false, t: 0, slag: false, iron: false }, PLUG_HOME = plug.position.clone(), _w = V3();
const T_SLAG = 1.2, T_IRON = 5.2;
const forkF = [3.42, 3.68].map((zf) => { let best = 0, bd = 1e9; const P = V3(); for (let i = 0; i <= 300; i++) { ironCurve.getPointAt(i / 300, P); const d = Math.abs(P.z - zf); if (d < bd) { bd = d; best = i / 300; } } return best; });
function updateTapping(dt) {
  if (S.tapping && !TAPS.on) { Object.assign(TAPS, { on: true, t: 0, slag: false, iron: false }); S.ironFront = S.slagFront = 0; S.pool = 0.3; ARMU.forEach((u) => { u.uFront.value = 0; }); PIGS.forEach((m) => { m.fill = 0; m.heat = 0; }); }
  if (!S.tapping && TAPS.on) TAPS.on = false;
  if (TAPS.on) {
    TAPS.t += dt; const t = TAPS.t;
    if (!TAPS.slag && t > T_SLAG) { TAPS.slag = true; dustBurst(SLAG_OUT, 8); }
    if (!TAPS.iron) {
      const w = sstep(T_IRON - 1.3, T_IRON - 0.2, t); plug.position.copy(PLUG_HOME).add(_w.set(Math.sin(t * 83) * 0.008 * w, Math.cos(t * 71) * 0.006 * w, 0));
      if (t > T_IRON) { TAPS.iron = true; plug.visible = false; dustBurst(TAP_OUT, 14); sparkBurst(TAP_OUT, 50); }
    }
  } else { plug.visible = true; plug.position.copy(PLUG_HOME); TAPS.slag = TAPS.iron = false; }
  S.ironOpen = TAPS.on && TAPS.iron; S.slagOpen = TAPS.on && TAPS.slag;
  if (S.ironOpen) { S.ironFront = Math.min(1, S.ironFront + dt / 5); S.ironHeat = Math.min(1, S.ironHeat + dt * 1.5); } else S.ironHeat = Math.max(0, S.ironHeat - dt / 25);
  if (S.slagOpen) { S.slagFront = Math.min(1, S.slagFront + dt / 5); S.slagHeat = Math.min(1, S.slagHeat + dt * 1.5); if (S.slagFront > 0.95) S.pool = Math.min(1, S.pool + dt / 12); } else S.slagHeat = Math.max(0, S.slagHeat - dt / 22);
  IRONU.uFront.value = S.ironFront; IRONU.uFlowHeat.value = S.ironHeat; SLAGU.uFront.value = S.slagFront; SLAGU.uFlowHeat.value = S.slagHeat; POOLU.uPool.value = S.pool;
  ironSpout.visible = tapGlow.visible = S.ironOpen; slagSpout.visible = S.slagOpen;
  let mh = 0;
  PIGS.forEach((p, i) => {
    let fed = S.ironFront > 0.97; if (i < 2) { const u = ARMU[i].uFront; if (S.ironOpen && S.ironFront > forkF[i]) u.value = Math.min(1, u.value + dt / 1.4); fed = u.value > 0.95; }
    if (S.ironOpen && fed) { p.fill = Math.min(1, p.fill + dt / 5); p.heat = 1; } else p.heat = Math.max(p.fill > 0 ? 0.1 : 0, p.heat - dt / 45);
    const f = Math.sqrt(p.fill); p.mesh.visible = p.fill > 0.01; p.mesh.scale.set(p.rx * lerp(0.3, 1.0, f), 0.012 + 0.05 * p.fill, p.rz * lerp(0.35, 1.0, f)); p.mesh.position.y = p.y + 0.02 * p.fill; p.u.uHeat.value = p.heat; mh += p.heat * p.fill;
  });
  return mh / 3;
}
/* ---- the finery: the axe comes down on the glowing lump every few seconds ---- */
const FINE_ = { t: 0, hit: false };
function updateFinery(dt, simT) {
  if (S.fining) FINE_.t += dt; else FINE_.t = 0;
  const ph = FINE_.t % 3.2; let k = 0; FINE_.hit = false;
  if (S.fining && FINE_.t > 1.5) { k = ph < 1.3 ? easeIO(ph / 1.3) : ph < 1.5 ? 1 : ph < 1.66 ? 1 - ((ph - 1.5) / 0.16) ** 2 : 0; if (dt > 0 && ph >= 1.66 && ph - dt < 1.66) { FINE_.hit = true; sparkBurst(FIN.at(ANV.x, ANV.y + 0.12, ANV.z), 26, finSparks, 0.8); } }
  setAxe(k); FINH.uHot.value += ((S.fining ? 1 : 0.72) - FINH.uHot.value) * Math.min(1, dt * 1.5);
  const b = 0.5 + 0.5 * Math.sin(simT * 2.4); FINU.uPower.value = 0.45 + 0.4 * b * (S.fining ? 1 : 0.6); return b;
}

/* ---- time of day ---- */
const TOD = {
  day: { top: '#3f74b8', mid: '#8cb4da', hor: '#cfdde2', ground: '#3b342b', sunCol: '#fff0d8', sunI: 3.1, sunDir: [0.62, 0.62, 0.52], sunSize: 0.55, stars: 0,
    hemiSky: '#cbdcf0', hemiGround: '#6a5844', hemiI: 1.55, fillCol: '#fff4e6', fillI: 0.35, fog: '#93a8ae', fogD: 0.0045, exposure: 0.94, bloom: 0.4,
    fire: 0.45, smoke: '#8f8a83', smokeA: 0.36, cap: 0.75, spl: 1.0 },
  dusk: { top: '#1b2a4c', mid: '#6d5670', hor: '#e8935a', ground: '#1d1814', sunCol: '#ffa866', sunI: 2.2, sunDir: [-0.86, 0.2, 0.34], sunSize: 1.0, stars: 0.15,
    hemiSky: '#8c9cc8', hemiGround: '#5e4835', hemiI: 1.55, fillCol: '#a8b6e0', fillI: 0.6, fog: '#66525a', fogD: 0.0075, exposure: 1.22, bloom: 0.5,
    fire: 1.0, smoke: '#5a4c47', smokeA: 0.42, cap: 0.4, spl: 0.6 },
  night: { top: '#03050b', mid: '#0a0f1e', hor: '#18203a', ground: '#08080a', sunCol: '#a9bcff', sunI: 0.7, sunDir: [0.55, 0.6, 0.2], sunSize: 0.3, stars: 1,
    hemiSky: '#46588c', hemiGround: '#1e1814', hemiI: 0.9, fillCol: '#8496d0', fillI: 0.3, fog: '#0c0f18', fogD: 0.009, exposure: 1.2, bloom: 0.6,
    fire: 1.15, smoke: '#2c2623', smokeA: 0.46, cap: 0.22, spl: 0.35 },
};
const followFill = makeFillFollower(fill, camera, controls, { dist: 16, lift: 8 });
const tod = createTOD(TOD, 'dusk', (d) => {
  applyOutdoor(d, { skyU, scene, hemi, sun, fill, renderer, bloomPass, SU, sunDist: 60, sunTarget: [-2, 0, -1] });
  smokeCol.copy(d.smoke); smokeAlpha = d.smokeA; splashCol.setRGB(0.78, 0.82, 0.84).multiplyScalar(d.spl);
});
const todCur = tod.cur, setTOD = tod.set, viewOffset = createViewOffset(camera, ui.panel);

/* =====================================================================
   Sound: the ironworks' sources (the engine is in ../shared/audio.js)
   ===================================================================== */
const AUD = createAudio({ camera, sources: ({ ctx, world, now, set, ran, sat, filt, gain, place, hum, burst, tone, chance, crackle, blub }) => {
  const F = { rt: 0, birdT: 2, peckT: 9, owlT: 4, tipPh: 0, knockT: 0, babbleT: 0, half: 0, iron: false, slag: false, bel: [] };
  const BIRDS = [V3(-24, 9, -20), V3(22, 9, -22), V3(-26, 8, 14), V3(6, 10, -30)];
  function build() {
    const amb = gain(1); amb.connect(world); F.wind = hum('brown', 'lowpass', 340, 0.5, amb); F.pines = hum('pink', 'bandpass', 900, 0.4, amb);   // wind in the spruces
    F.water = [[SPILL, 0.13, 760], [V3(14.4, STREAM.P[6].y, 9.2), 0.05, 900], [V3(7.6, WATER_Y, -1.2), 0.05, 1000]].map(([p, g, f]) => { const at = place(p, 2.4, world); return { at, wash: hum('pink', 'bandpass', f, 0.5, at, g), bab: hum('white', 'bandpass', 2400, 2.5, at, 0.03) }; });
    F.fall = place(V3(WHEEL.x - 0.5, WHEEL.y + 1.0, WHEEL.z), 3); F.pour = hum('pink', 'bandpass', 1300, 0.5, F.fall); F.pit = place(V3(WHEEL.x - 0.3, 0, WHEEL.z), 3.2);
    F.bearA = place(V3(AXLE.x, AXLE.y, -1.6), 3.6); F.bearB = place(V3(AXLE.x, AXLE.y, 1.42), 3.6);
    bellows.forEach((b) => { const at = place(V3(3.4, 1.0, b.zc), 3.4); F.bel.push({ b, at, out: hum('pink', 'bandpass', 330, 0.9, at), inh: hum('white', 'bandpass', 1700, 0.6, at), on: false, up: false }); });
    F.hearth = place(V3(0, FY + 0.5, 0.6), 4.5); F.rumble = hum('brown', 'lowpass', 170, 0.7, F.hearth); F.roar = hum('pink', 'bandpass', 520, 0.6, F.hearth);
    F.throat = place(V3(0, TOP + 0.3, 0), 4.5); F.flutter = hum('pink', 'bandpass', 400, 0.7, F.throat); F.charge = place(TIP.up, 4);
    F.roast = place(V3(s0.roast.x, ROASTY + 0.6, s0.roast.z), 3.2); F.roastB = hum('brown', 'lowpass', 260, 0.6, F.roast);
    F.fin = place(FINTOP, 2.4); F.finR = hum('pink', 'bandpass', 640, 0.7, F.fin); F.anvil = place(FIN.at(ANV.x, ANV.y, ANV.z), 2.6);
    F.tap = place(TAP_OUT, 3); F.tapHiss = hum('white', 'highpass', 3800, 0.7, F.tap); F.slagH = place(slagPts[24], 3); F.slagHiss = hum('white', 'highpass', 3200, 0.7, F.slagH); F.molds = place(V3(0, 0.3, 4.7), 3.5); F.steam = hum('white', 'bandpass', 4200, 0.5, F.molds);
    F.birds = BIRDS.map((p) => place(p, 7, world));
  }
  // a wooden axle in its bearing: a short stick-slip groan
  function groan(dest, g) {
    const t = now(), o = ctx.createOscillator(), f = ran(74, 104), d = ran(0.4, 0.75); o.type = 'sawtooth'; o.frequency.setValueAtTime(f, t); o.frequency.linearRampToValueAtTime(f * ran(1.15, 1.5), t + d);
    const bp = filt('bandpass', ran(560, 950), 5), e = gain(0); e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(g, t + d * 0.4); e.gain.linearRampToValueAtTime(0, t + d); o.connect(bp); bp.connect(e); e.connect(dest); o.start(t); o.stop(t + d + 0.05);
  }
  const thump = (dest, g, f = 95) => { tone(dest, { f0: f, f1: f * 0.62, dur: 0.09, g, atk: 0.002 }); burst(dest, { dur: 0.05, type: 'lowpass', f: 620, g: g * 0.8 }); };
  function rattle(dest) {   // a basket of charcoal tipped into the throat
    const t = now();
    for (let i = 0; i < 42; i++) { const s = t + Math.pow(Math.random(), 0.7) * 1.0; burst(dest, { t: s, dur: ran(0.008, 0.025), type: 'bandpass', f: ran(1800, 5600), q: 3, g: ran(0.05, 0.2) }); }
    burst(dest, { t: t + 0.15, dur: 0.6, type: 'bandpass', f: 300, f1: 900, q: 0.7, g: 0.22, atk: 0.12, kind: 'pink' });
  }
  function knock(dest) { const t = now(), f = ran(1050, 1350); burst(dest, { t, dur: 0.03, type: 'lowpass', f: 1300, g: 0.4, atk: 0.001 }); tone(dest, { t, f0: f, dur: 0.12, g: 0.1, atk: 0.001 }); tone(dest, { t, f0: f * 2.76, dur: 0.07, g: 0.04, atk: 0.001 }); }
  function breakOut(dest, g) {
    const t = now(); burst(dest, { t, dur: 0.22, type: 'lowpass', f: 900, g, kind: 'brown', atk: 0.003 });
    for (let i = 0; i < 12; i++) burst(dest, { t: t + ran(0, 0.35), dur: ran(0.005, 0.02), type: 'bandpass', f: ran(1500, 5000), q: 2, g: ran(0.05, 0.18) }); burst(dest, { t: t + 0.05, dur: 0.9, type: 'bandpass', f: 350, f1: 1400, q: 0.6, g: g * 0.55, atk: 0.08, kind: 'pink' });
  }
  function frame(dt, rdt) {
    F.rt += rdt; const rt = F.rt, gust = 0.5 + 0.5 * Math.sin(rt * 0.19) * Math.sin(rt * 0.071 + 0.4);
    set(F.wind.g, 0.07 + 0.1 * gust, 0.4); set(F.wind.f, 230 + 240 * gust, 0.4); set(F.pines.g, 0.008 + 0.028 * gust * gust, 0.5); set(F.pines.f, 700 + 500 * gust, 0.5);
    F.babbleT -= rdt; if (F.babbleT < 0) { F.babbleT = ran(0.05, 0.12); F.water.forEach((s) => { set(s.bab.f, ran(1500, 3400), 0.03); set(s.bab.g, ran(0.008, 0.045), 0.03); }); }
    // the wheel: water pouring into the buckets and dripping out, the axle groaning once every half turn
    set(F.pour.g, 0.09, 0.2); set(F.pour.f, 1200 + 250 * Math.sin(rt * 3.3), 0.1);
    if (chance(11, rdt)) { const f = ran(800, 2300); tone(F.pit, { f0: f, f1: f * ran(1.4, 2), dur: 0.03, g: ran(0.03, 0.08), atk: 0.002 }); }
    const half = Math.floor(rot / Math.PI * 1.5); if (dt > 0 && half !== F.half) groan(half % 2 ? F.bearA : F.bearB, ran(0.04, 0.075)); F.half = half;
    F.bel.forEach((s) => {
      const bl = s.b.blast, on = bl > 0.02, rise = dt > 0 && !!s.b.rising; set(s.out.g, Math.pow(bl, 1.3) * 0.36, 0.05); set(s.out.f, 240 + 220 * bl, 0.05); set(s.inh.g, rise ? 0.035 : 0, 0.08);
      if (dt > 0 && on && !s.on) thump(s.at, 0.3, 105);                        // the cam meets the arm
      if (dt > 0 && !on && s.on) { thump(s.at, 0.24, 78); burst(s.at, { dur: 0.04, type: 'bandpass', f: 650, q: 2, g: 0.12 }); }   // and slips off
      s.on = on;
    });
    const fire = S.fire, bl = S.blastS;
    set(F.rumble.g, fire * (0.4 + 0.35 * bl)); set(F.roar.g, fire * (0.06 + 0.16 * bl)); set(F.roar.f, 400 + 460 * bl); set(F.flutter.g, fire * (0.06 + 0.04 * Math.sin(rt * 11) * Math.sin(rt * 3.1)));
    if (dt > 0 && chance(fire * (5 + 8 * bl), dt)) crackle(Math.random() < 0.5 ? F.hearth : F.throat, 0.45);
    set(F.roastB.g, 0.16 + 0.05 * Math.sin(rt * 7.3) * Math.sin(rt * 2.1)); if (dt > 0 && chance(9, dt)) crackle(F.roast, 0.6);
    const fb = FINU.uPower.value; set(F.finR.g, 0.03 + 0.13 * fb * fb); if (dt > 0 && chance(4, dt)) crackle(F.fin, 0.35);
    if (FINE_.hit) { const t = now(); burst(F.anvil, { t, dur: 0.05, type: 'lowpass', f: 1100, g: 0.55, atk: 0.001 }); tone(F.anvil, { t, f0: 210, f1: 120, dur: 0.09, g: 0.4, atk: 0.001 }); burst(F.anvil, { t: t + 0.02, dur: 0.25, type: 'highpass', f: 3500, g: 0.08 }); }
    const ph = TIP.t % 9.0; if (dt > 0 && F.tipPh < 2.6 && ph >= 2.6) rattle(F.charge); F.tipPh = ph;
    if (TAPS.on && dt > 0 && TAPS.t > T_IRON - 1.4 && TAPS.t < T_IRON - 0.05) { F.knockT -= dt; if (F.knockT < 0) { knock(F.tap); F.knockT = ran(0.18, 0.3); } }
    if (dt > 0 && S.ironOpen && !F.iron) breakOut(F.tap, 0.8); if (dt > 0 && S.slagOpen && !F.slag) breakOut(F.slagH, 0.35); F.iron = S.ironOpen; F.slag = S.slagOpen;
    set(F.tapHiss.g, (S.ironOpen ? S.ironHeat : 0) * 0.1, 0.1); set(F.slagHiss.g, (S.slagOpen ? S.slagHeat : 0) * 0.06, 0.1);
    if (dt > 0 && S.ironOpen && chance(5 * S.ironHeat, dt)) blub(F.tap, 0.18); if (dt > 0 && S.slagOpen && chance(5 * S.slagHeat, dt)) blub(F.slagH, 0.22); if (dt > 0 && chance(8 * S.ironHeat, dt)) crackle(F.tap, 0.35);
    let mh = 0; PIGS.forEach((p) => { if (p.heat > 0.15) mh += p.heat * p.fill / 3; }); set(F.steam.g, mh * 0.08, 0.2); if (dt > 0 && chance(9 * mh, dt)) crackle(F.molds, 0.3);
    // the forest: songbirds and a woodpecker by day, an owl at night
    const day = sat((todCur.sunI - 0.7) / 2.2), night = sat((1.6 - todCur.sunI) / 0.8), who = () => F.birds[Math.floor(Math.random() * F.birds.length)];
    F.birdT -= rdt; if (F.birdT < 0) { F.birdT = ran(3, 8) / (0.25 + day); if (day > 0.1) { const d = who(), b = ran(3000, 4600); let t = now(); const n = 3 + Math.floor(Math.random() * 5); for (let i = 0; i < n; i++) { const f = b * (1 - 0.05 * i); tone(d, { t, f0: f, f1: f * ran(0.72, 1.2), dur: 0.05, g: 0.07 * Math.min(1, day * 1.6), atk: 0.006 }); t += ran(0.07, 0.15); } } }
    F.peckT -= rdt; if (F.peckT < 0) { F.peckT = ran(14, 30); if (day > 0.4) { const d = who(), t = now(); for (let i = 0; i < 14; i++) burst(d, { t: t + i * 0.055, dur: 0.012, type: 'bandpass', f: 1150, q: 4, g: 0.5 * (1 - i / 18), atk: 0.001 }); } }
    F.owlT -= rdt; if (F.owlT < 0) { F.owlT = ran(9, 18); if (night > 0.3) { const d = who(), t = now(); [0, 0.55, 0.95, 1.2].forEach((o, i) => tone(d, { t: t + o, f0: 392, f1: i === 3 ? 340 : 372, dur: i === 3 ? 0.5 : 0.16, g: 0.17 * night, atk: 0.05 })); } }
  }
  return { build, frame };
} });
window.europeFurnace = { AUD, camera, controls, goStage, setCut, setPause, setTOD, S, scene, renderer, composer: stage.composer };

/* =====================================================================
   Main loop
   ===================================================================== */
ui.start();
startLoop({ stage, cutaway, S, flights, viewOffset, tod, followFill, labels, audio: AUD, mark: 'europe-furnace', update: (dt, rdt, simT, cz) => {
  rot += dt * 0.42; const blast = updateBellows(rot);   // four turns a minute: each bellows is pressed eight times
  S.blastS += (blast - S.blastS) * Math.min(1, rdt * 5); S.fire += (S.fireT - S.fire) * Math.min(1, rdt * 0.8);
  SU.uFire.value = S.fire; SU.uBlast.value = S.blastS; BURDENU.uDesc.value += dt * 0.016 * S.fire; chargeLumps.update(cz);
  const fl = 0.86 + 0.14 * n2(simT * 7, 1.3) + 0.06 * n2(simT * 23, 4.1), day = todCur.fire;
  throatU.uPower.value = S.fire * (0.5 + 0.45 * S.blastS) * (0.92 + 0.12 * fl); throatU.uBright.value = (0.35 + 0.75 * day) * (1 - 0.7 * S.cut); archU.uPower.value = S.fire * (0.35 + 0.6 * S.blastS); archU.uBright.value = (0.4 + 0.85 * day) * (1 - S.cut);
  document.body.classList.toggle('distant', camera.position.lengthSq() > 150);   // from far off, the zones show only their names
  document.body.classList.toggle('sliced', S.cut > 0.6);   // drops the dimmed labels behind the furnace, clear of the zone names
  fireLight.intensity = 42 * (1 - 0.6 * S.cut) * day * S.fire * fl * (0.75 + 0.4 * S.blastS); archLight.intensity = 5.5 * day * S.fire * fl * (0.6 + 0.6 * S.blastS); tuyLight.intensity = 0.7 * day * S.fire * (0.5 + 0.5 * S.blastS);
  ROASTU.uBright.value = 0.9 * day; ROASTU.uPower.value = 0.5 + 0.2 * n2(simT * 1.3, 5.5);
  updateTipBasket(dt); const pig = updateTapping(dt); moldLight.intensity = (6 * pig + 2.5 * S.ironHeat) * (1 - S.cut) * day * fl;
  const fb = updateFinery(dt, simT); FINU.uBright.value = 1.1 * day; finLight.intensity = (4.5 + 3.5 * fb) * (0.5 + 0.5 * day) * fl;
  updateEffects(dt, S.fire, S.blastS, S.cut, cz); flames.face();
} });
