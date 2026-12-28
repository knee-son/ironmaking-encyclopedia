/* =====================================================================
   Crucible steel in India (from ~300 BCE). The page-specific scene,
   content and sound; the shared machinery lives in ../shared/.
   ---------------------------------------------------------------------
   Modelled on the steel furnaces Francis Buchanan measured in the
   Chitradurga district of Karnataka in 1800 (A Journey from Madras, 1807,
   vol. 2, pp. 19-21 and plate XVI), with crucibles and an open front after
   the finds at Ghattihosahalli (Rao, Craddock & Anantharamu 2021).
   x runs along the blast: bellows at -x, fireplace at 0. The ash channel
   runs to -z, under the back wall. The cross-section at z = 0 is
   Buchanan's figure 41.
   ===================================================================== */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { setLoad, makeRandom, mulberry32, clamp, lerp, sstep, V3, C, TAU, f4, easeIO, piecewise, glslPW } from '../shared/core.js';
import { createStage } from '../shared/stage.js';
import { createCutaway } from '../shared/cutaway.js';
import { makeClayDetail, makeGroundDetail, makePuffTex, makeLeatherTex, woodTex, makeWickerTex, makeThatchTex } from '../shared/textures.js';
import { createSky, createDaylight, makeFillFollower } from '../shared/sky.js';
import { createLabels } from '../shared/labels.js';
import { mountChrome, createStoryUI } from '../shared/ui.js';
import { createTOD, applyOutdoor } from '../shared/tod.js';
import { createFlights, createViewOffset } from '../shared/camera.js';
import { createAudio } from '../shared/audio.js';
import { startLoop } from '../shared/loop.js';
import { Batch, logGeo, plankGeo, latheSolid, hollowTube, createGeo } from '../shared/geometry.js';
import { TRIPLANAR, bumpN, PACKED, WOOD, CHARGE } from '../shared/surfaces.js';
import { createCharge } from '../shared/charge.js';
import { Particles, createFlames, sparkColor } from '../shared/particles.js';
import { makeGround, makeGrass, elmGeo, palmyraGeo, shrubGeo, treeMat, plant, makeRidge } from '../shared/landscape.js';

mountChrome({
  tod: ['day', 'dusk', 'night'],
  cutInfo: '<p>Slices the hut and the ground beneath it along the line of the blast, as an archaeologist would dig it. You can see the sunken fireplace full of charcoal, the clay pipe that brings the air, the mouth of the ash channel, and what is happening inside the crucibles.</p>',
  navLabel: 'Steps of the steelmaking',
});
setLoad('Building the workshop…');

const { rand, rr, n2, n3, fbm2, fbm3 } = makeRandom(9700);
const geo = createGeo({ rand, rr, n3, fbm3 });
const { jitter, lump, mound, heapH, scatterOn, charcoalGeo } = geo;

/* =====================================================================
   The numbers, in metres. Buchanan's cubit is taken as 0.46 m.
   ===================================================================== */
const HUT = { x0: -3.1, x1: 1.3, zb: -1.65, zf: 1.65, t: 0.35, ridge: 3.1, pitch: 0.535 };  // inside faces; roof falls `pitch` per metre
const roofY = (z) => HUT.ridge - HUT.pitch * Math.abs(z);
const FIRE_T = [[-1.0, 0.23], [-0.2, 0.23], [-0.06, 0.262], [0.0, 0.3]];           // the fireplace's radius by height
const fireR = (y) => piecewise(FIRE_T, y), LIN = 0.05;                              // LIN: burnt clay lining
const ASH = { hw: 0.185, y0: -1.0, y1: -0.63, z1: -2.25 };                          // channel, three quarters of a cubit square
const DIG = { hw: 0.6, z0: -2.25, z1: -3.45, y: -1.0 };                             // the square pit outside, for whoever draws the ashes
const SCREEN = { x0: -0.73, x1: -0.48, hz: 0.95, h: 1.5 };
const BANK = { x0: -2.4, x1: -0.8, hz: 0.72 };
const bankY = (x) => lerp(0.05, 0.82, clamp((BANK.x1 - x) / (BANK.x1 - BANK.x0), 0, 1));
const TUY = { a: V3(-0.98, 0.1, 0), b: V3(-0.2, -0.2, 0), rOut: 0.05, rIn: 0.026 };
const TRENCH = { x0: -3.95, x1: 2.15, z: 2.3, y: -1.4 };                            // ground the cross-section digs away
const DOME = V3(0, -0.02, 0);                                                       // the crucibles point at this

const stage = createStage({
  ariaLabel: '3D view of a South Indian crucible steel workshop. Drag to orbit, scroll to zoom.',
  near: 0.04, far: 700, camPos: [3.7, 2.6, 9.6], target: [0.55, 0.75, 0.9], minDistance: 0.35, maxDistance: 22,
});
const { renderer, scene, camera, controls, bloomPass } = stage;
const flights = createFlights(camera, controls), { flyTo } = flights;

const GLSL_SITE = /* glsl */`
${glslPW('fireRg', FIRE_T)}
float grain(vec3 p, float f){ vec3 a = vec3(p.x * 0.8 + p.y * 0.6, p.y * 0.8 - p.x * 0.6, p.z + p.x * 0.31), b = vec3(p.x * 0.42 - p.y * 0.91, p.y * 0.42 + p.x * 0.91, p.z - p.y * 0.27); return 0.5 * bNoise(a * f) + 0.3 * bNoise(b * f * 1.9) + 0.2 * bNoise(a * f * 3.7); }
float dTuy(vec3 p){ vec3 a = vec3(${f4(TUY.a.x)}, ${f4(TUY.a.y)}, 0.0), ab = vec3(${f4(TUY.b.x - TUY.a.x)}, ${f4(TUY.b.y - TUY.a.y)}, 0.0); float t = clamp(dot(p - a, ab) / dot(ab, ab), 0.0, 1.0); return length(p - a - ab * t); }
bool inAsh(vec3 p){ return abs(p.x) < ${f4(ASH.hw)} && p.y > ${f4(ASH.y0)} && p.y < ${f4(ASH.y1)} && p.z < 0.0 && p.z > ${f4(ASH.z1 - 0.02)}; }
bool inFire(vec3 p, float grow){ return p.y > ${f4(ASH.y0)} - grow && p.y < 0.03 && length(p.xz) < fireRg(p.y) + grow; }
`;
const cutaway = createCutaway({ FY: 0, glsl: GLSL_SITE, noCut: 60, from: 2.4, to: 0, dur: 1.5 });
const { SU, cutPlane, patchMat } = cutaway;

/* =====================================================================
   Textures, sky, lights
   ===================================================================== */
const clayDetail = makeClayDetail({ temper: 260, cracks: 30 }), groundDetail = makeGroundDetail(), puffTex = makePuffTex();
const leatherTex = makeLeatherTex('#6a4a34', '#3c281c', '#93714e'), woodT = woodTex(51, '#6b4a30', '#3a2414', '#8f6a46'), barkT = woodTex(52, '#4a3c30', '#241a12', '#6a5844', 220);
const wickerTex = makeWickerTex('#4a3720', ['#6e5232', '#b08a58', '#5e4429']), thatchTex = makeThatchTex();
leatherTex.repeat.set(2, 1); wickerTex.repeat.set(7, 2);
const { skyU } = createSky(scene, SU, { radius: 600 });
scene.fog = new THREE.FogExp2(C('#b9b39c'), 0.008);
const { hemi, fill, sun } = createDaylight(scene, { shadowMap: 2048, extent: 10, near: 0.5, far: 90, normalBias: 0.03 });
const fireLight = new THREE.PointLight(0xff7a2e, 8, 0, 2); fireLight.position.set(0.05, 0.85, 0.05); fireLight.castShadow = true;
fireLight.shadow.mapSize.set(1024, 1024); fireLight.shadow.bias = -0.002; fireLight.shadow.normalBias = 0.02; fireLight.shadow.camera.near = 0.1; fireLight.shadow.camera.far = 25; scene.add(fireLight);
const forgeLight = new THREE.PointLight(0xff8a3a, 2, 5, 2), quenchLight = new THREE.PointLight(0xff6a24, 0, 4, 2), ashLight = new THREE.PointLight(0xff5a1a, 0.5, 1.6, 2);
ashLight.position.set(0, -0.8, -0.55); scene.add(forgeLight, quenchLight, ashLight);

/* =====================================================================
   The site. Flat round the hut; everything else stands at least 1 m apart.
   ===================================================================== */
const SITES = {     // r: how far the station itself reaches
  charcoal: { x: 3.9, z: -1.5, r: 1.0 }, quench: { x: 3.15, z: 1.35, r: 0.6 }, clay: { x: -2.7, z: 4.1, r: 0.9 }, iron: { x: 0.1, z: 4.3, r: 0.55 },
  forge: { x: 4.5, z: 3.9, r: 0.55 }, anvil: { x: 3.1, z: 4.9, r: 0.35 }, dump: { x: -7.2, z: -2.6, r: 2.3 },
  open: { x: -1.72, z: 4.72, r: 0.5 }, blade: { x: 2.1, z: 5.15, r: 0.55 },
};
const TRAILS = [[0.4, 2.0, 1.6, 12], [1.6, 12, 4, 30], [-2.4, 3.2, -0.8, 1.9], [2.2, 0.2, 3.4, 3.2], [3.8, 2.8, 3.9, -0.4], [0.6, 3.6, 2.6, 4.3], [-3.6, 3.6, -5.4, -1], [2.1, -2.4, 0.5, -3.9], [0.5, -3.9, -5.2, -3.4], [-1.9, 4.2, -0.5, 4.3]];
function segDist(px, pz, ax, az, bx, bz) { const vx = bx - ax, vz = bz - az, t = clamp(((px - ax) * vx + (pz - az) * vz) / (vx * vx + vz * vz), 0, 1); return Math.hypot(px - ax - vx * t, pz - az - vz * t); }
const trailDist = (x, z) => { let d = 1e9; for (const t of TRAILS) d = Math.min(d, segDist(x, z, ...t)); return d; };
const siteDist = (x, z) => { let d = 1e9; for (const k in SITES) d = Math.min(d, Math.hypot(x - SITES[k].x, z - SITES[k].z) - SITES[k].r); return d; };
const hutDist = (x, z) => Math.hypot(Math.max(TRENCH.x0 - x, 0, x - TRENCH.x1), Math.max(DIG.z1 - 0.3 - z, 0, z - TRENCH.z));    // 0 on the hut's own level ground
function groundH(x, z) {
  const d = hutDist(x, z), r = Math.hypot(x, z);
  return 0.045 * fbm2(x * 0.7 + 11, z * 0.7 - 4, 3) * sstep(0.1, 1.6, d) + sstep(9, 34, r) * (1.2 + 2.0 * fbm2(x * 0.045 + 3, z * 0.045 - 7, 3)) + sstep(30, 90, r) * 4;
}
const gyAt = (s) => groundH(s.x, s.z);
const GC = Object.fromEntries(Object.entries({ soil: '#8f5637', soil2: '#a96d47', path: '#b98a64', floor: '#6f4c36', dark: '#2b2320', grass: '#8a8046', grass2: '#a99a5c', green: '#66703a', ash: '#8a8178', mud: '#4c3224', char: '#1a1715' }).map(([k, v]) => [k, C(v)]));
const _gc = new THREE.Color();
const worn = (x, z) => { const n = fbm2(x * 0.7, z * 0.7, 2); return Math.max(sstep(1.6, 0.4, hutDist(x, z) + n * 0.6), sstep(0.8, 0.25, trailDist(x, z) + n * 0.35), sstep(0.8, 0.2, siteDist(x, z) + n * 0.4)); };
const grassAmount = (x, z) => (1 - worn(x, z)) * clamp(0.25 + sstep(5, 12, Math.hypot(x, z)) * 0.3 + 1.2 * fbm2(x * 0.3 + 9, z * 0.3, 3), 0, 1);
function groundColor(x, z, out) {
  const nA = fbm2(x * 0.35, z * 0.35, 3), nB = fbm2(x * 1.7 + 5, z * 1.7 - 2, 2);
  out.copy(GC.soil).lerp(GC.soil2, clamp(0.5 + nB, 0, 1)).lerp(GC.path, sstep(0.7, 0.15, trailDist(x, z) + nB * 0.25) * 0.6);
  out.lerp(_gc.copy(GC.grass).lerp(GC.grass2, clamp(0.5 + nA * 1.3, 0, 1)).lerp(GC.green, clamp(nB * 1.4, 0, 0.5)), grassAmount(x, z) * 0.75);
  const inHut = sstep(0.12, -0.05, Math.max(HUT.x0 - x, x - HUT.x1, HUT.zb - z, z - HUT.zf));
  out.lerp(GC.floor, inHut * 0.85).lerp(GC.dark, sstep(1.5, 0.45, Math.hypot(x, z) + nB * 0.4) * 0.72);
  const near = (s, rad) => sstep(rad, rad * 0.3, Math.hypot(x - s.x, z - s.z) + nB * 0.3);
  out.lerp(GC.char, near(SITES.charcoal, 1.6) * 0.8).lerp(GC.mud, near(SITES.quench, 1.0) * 0.9).lerp(GC.dark, near(SITES.forge, 1.1) * 0.6).lerp(GC.dark, near(SITES.anvil, 0.8) * 0.45);
  out.lerp(GC.ash, sstep(1.1, 0.3, Math.hypot(x - 1.1, z + 3.1) + nB * 0.3) * 0.75).lerp(GC.dark, near(SITES.dump, 3.4) * 0.7);
  return out;
}
const ground = makeGround({ radius: 120, rings: 260, segs: 260, power: 2.0, height: groundH, color: groundColor, map: groundDetail, uvScale: 1.7, bump: 0.5 });
patchMat(ground.material, { clip: false, key: 'ground', discard: `
  if (vWPos.z > uCutZ && vWPos.z < ${f4(TRENCH.z)} && vWPos.x > ${f4(TRENCH.x0)} && vWPos.x < ${f4(TRENCH.x1)}) discard;
  if (length(vWPos.xz) < 0.31 || (abs(vWPos.x) < ${f4(DIG.hw)} && vWPos.z < ${f4(DIG.z0)} && vWPos.z > ${f4(DIG.z1)})) discard;` });
scene.add(ground);
const tufts = (n, size, r0, r1, k) => makeGrass({ patchMat, rand, n, size, color: (x, z, out) => { groundColor(x, z, out); out.lerp(GC.grass2, 0.55); }, pick: () => {
  const a = rand() * TAU, r = r0 + Math.pow(rand(), k) * (r1 - r0), x = Math.cos(a) * r, z = Math.sin(a) * r, g = grassAmount(x, z) - 0.14; return rand() > g ? null : [x, groundH(x, z), z, g];
} });
scene.add(tufts(1300, 0.5, 3, 9, 0.8), tufts(5200, 0.8, 7, 38, 1.4));

/* ---- trees, granite tors, a few huts of the village ---- */
(() => {
  const mat = treeMat(), camA = Math.atan2(8.6, 4.4);
  const spot = (r0, r1, gap = 1.6, clear = 0.75) => () => {
    const a = rand() * TAU, r = r0 + Math.pow(rand(), 0.9) * (r1 - r0), x = Math.cos(a) * r, z = Math.sin(a) * r, da = Math.abs(((a - camA + Math.PI) % TAU + TAU) % TAU - Math.PI);
    return trailDist(x, z) < gap || siteDist(x, z) < gap || hutDist(x, z) < 3 || (da < clear && r < 20) ? null : [x, groundH(x, z), z];
  };
  scene.add(plant(palmyraGeo(3, geo, { h: 8 }), mat, 15, spot(9, 46), rand, { min: 0.8, max: 1.2, cast: true }), plant(palmyraGeo(8, geo, { h: 9.5 }), mat, 13, spot(12, 55), rand, { min: 0.8, max: 1.15 }));
  scene.add(plant(elmGeo(4, geo), mat, 11, spot(25, 55, 2.5), rand, { min: 1.0, max: 1.7, cast: true }), plant(elmGeo(9, geo), mat, 15, spot(28, 70, 2.5), rand, { min: 0.9, max: 1.6 }));
  scene.add(plant(shrubGeo(2, geo, { flower: '#e8b820' }), mat, 34, spot(8, 28, 1.3, 0.45), rand, { min: 0.6, max: 1.15, cast: true }), plant(shrubGeo(6, geo, { dark: '#57592f', light: '#8f8a50' }), mat, 60, spot(8, 48, 1.3, 0.4), rand, { min: 0.6, max: 1.3 }));
  scene.add(makeRidge({ R: 120, h0: 6, h1: 17, seed: 4.3, color: '#6b6552', fbm2 }), makeRidge({ R: 220, h0: 14, h1: 40, seed: 9.1, color: '#7a7a72', fbm2 }));

  // rounded granite boulders, heaped into tors on the skyline and scattered about
  const g = lump(3, 0.16, 9), N = 190, m = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ roughness: 0.92 }), N), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color(); let k = 0;
  const put = (x, y, z, s, sy) => { q.setFromEuler(new THREE.Euler(rr(-0.25, 0.25), rand() * TAU, rr(-0.25, 0.25))); m4.compose(V3(x, y, z), q, V3(s * rr(0.9, 1.4), s * sy, s * rr(0.9, 1.3))); m.setMatrixAt(k, m4); m.setColorAt(k++, c.set('#a08c78').lerp(C('#6d6258'), rand())); };
  for (const [tx, tz, R, H] of [[-24, -30, 8, 9], [10, -44, 11, 13], [34, -20, 8, 7], [-46, 4, 10, 10], [44, 26, 9, 8]]) for (let i = 0; i < 28; i++) {
    const a = rand() * TAU, d = Math.sqrt(rand()), x = tx + Math.cos(a) * d * R, z = tz + Math.sin(a) * d * R; put(x, groundH(x, z) + H * (1 - d) * rand() ** 0.5 * 0.8, z, rr(1.4, 3.4) * (1.1 - 0.4 * d), rr(0.7, 1));
  }
  for (let tries = 0; tries < 2000 && k < N; tries++) { const a = rand() * TAU, r = 5 + rand() * 26, x = Math.cos(a) * r, z = Math.sin(a) * r; if (siteDist(x, z) < 1.2 || trailDist(x, z) < 1.3 || hutDist(x, z) < 1.5) continue; const s = 0.06 + rand() ** 3 * (r > 11 ? 1.1 : 0.2); put(x, groundH(x, z) + s * 0.15, z, s, 0.7); }
  m.count = k; m.castShadow = m.receiveShadow = true; scene.add(m);

  thatchTex.repeat.set(4, 3);
  for (const [x, z, s] of [[-15, -13, 1], [-19.5, -9.5, 0.85], [-11.5, -18, 0.9]]) {
    const y = groundH(x, z), wall = new THREE.Mesh(new THREE.CylinderGeometry(1.7 * s, 1.8 * s, 1.9 * s, 24, 3), new THREE.MeshStandardMaterial({ color: C('#9c6546'), roughness: 1, map: groundDetail }));
    const cone = new THREE.Mesh(jitter(new THREE.ConeGeometry(2.5 * s, 1.9 * s, 28, 5), 0.07, 2), new THREE.MeshStandardMaterial({ map: thatchTex, color: C('#a8946c'), roughness: 1 })), door = new THREE.Mesh(new THREE.BoxGeometry(0.7 * s, 1.3 * s, 0.1), new THREE.MeshStandardMaterial({ color: C('#120c09') }));
    wall.position.set(x, y + 0.9 * s, z); cone.position.set(x, y + 2.6 * s, z); door.position.set(x + 1.2 * s, y + 0.62 * s, z + 1.32 * s); door.rotation.y = 0.74; wall.castShadow = cone.castShadow = true; scene.add(wall, cone, door);
  }
})();

/* =====================================================================
   Under the floor: the earth in section, the dug trench, the fireplace,
   the ash channel and the square pit outside
   ===================================================================== */
const CLAY_TRI = TRIPLANAR(clayDetail);
const EARTH = /* glsl */`
vec3 earthCol(vec3 p){
  float n = bFbm(p * 7.0), f = grain(p, 70.0), lim = -0.62 + 0.12 * (bFbm(vec3(p.x * 1.3, 3.0, p.z * 1.3)) - 0.5);
  vec3 c = mix(vec3(0.36, 0.155, 0.075), vec3(0.45, 0.21, 0.1), n);
  c = mix(c, mix(vec3(0.43, 0.29, 0.17), vec3(0.52, 0.37, 0.22), n), smoothstep(lim + 0.05, lim - 0.1, p.y));      // red soil over weathered rock
  vec2 cid; vec3 v = bVor(vec2(p.x + p.z, p.y) * 8.0, cid); float st = step(0.72, v.z) * smoothstep(0.32, 0.26, v.x) * smoothstep(-0.25, -0.6, p.y);
  c = mix(c, mix(c * 1.25, vec3(0.3, 0.23, 0.17), 0.7) * (0.6 + 0.5 * v.z), st * 0.85);
  c = mix(c, vec3(0.13, 0.085, 0.06), smoothstep(-0.075, -0.045, p.y + 0.02 * (bNoise(vec3(p.x * 6.0, 1.0, p.z * 6.0)) - 0.5)));   // the trodden floor
  return c * (0.75 + 0.45 * f);
}`;
const block = new THREE.Mesh(new THREE.BoxGeometry(TRENCH.x1 - TRENCH.x0, 1.6, 2.8), patchMat(new THREE.MeshStandardMaterial({ roughness: 1 }), {
  key: 'block', capDepth: true, fPars: EARTH, discard: 'if (gl_FrontFacing) discard;',
  inside: `capP.y < -0.002 && capP.y > ${f4(TRENCH.y)} && capP.x > ${f4(TRENCH.x0)} && capP.x < ${f4(TRENCH.x1)} && !inFire(capP, ${f4(LIN - 0.004)}) && dTuy(capP) > ${f4(TUY.rOut - 0.003)}`,
  cap: `{ diffuseColor.rgb = earthCol(capP); float d = length(capP.xz) - fireRg(min(capP.y, 0.0)) - ${f4(LIN)}; if (capP.y < ${f4(ASH.y0)}) d = max(length(vec2(max(length(capP.xz) - 0.2, 0.0), capP.y + 1.05)), 0.0);
    d += 0.05 * (bFbm(capP * 12.0) - 0.5); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.5, 0.13, 0.05) * (0.75 + 0.45 * grain(capP, 55.0)), 0.8 * smoothstep(0.17, 0.02, d)); }`,
}));
block.position.set((TRENCH.x0 + TRENCH.x1) / 2, -0.8, 0.95); scene.add(block);
// inward-facing sides of a dug hole, from boxes with some faces left out ([+x, -x, +y, -y, +z, -z])
function hole(x0, x1, y0, y1, z0, z1, skip, mat) {
  const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0, 24, 10, 24), ix = [], a = g.index.array; for (const gr of g.groups) if (!skip.includes(gr.materialIndex)) for (let i = gr.start; i < gr.start + gr.count; i += 3) ix.push(a[i], a[i + 2], a[i + 1]);
  g.setIndex(ix); g.clearGroups(); g.computeVertexNormals(); const m = new THREE.Mesh(g, mat); m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); m.receiveShadow = true; scene.add(m); return m;
}
const dugMat = (key, o = {}) => patchMat(new THREE.MeshStandardMaterial({ roughness: 1 }), { clip: false, key, fPars: EARTH + (o.fPars || ''), color: `diffuseColor.rgb = earthCol(vWPos) * ${o.shade || '1.0'};`, discard: o.discard, emissive: o.emissive });
hole(TRENCH.x0, TRENCH.x1, TRENCH.y, 0, 0, TRENCH.z, [2, 5], dugMat('trench', { shade: '0.85' }));
hole(-DIG.hw, DIG.hw, DIG.y, 0, DIG.z1, DIG.z0, [2], dugMat('dig', { shade: 'mix(0.45, 1.0, smoothstep(-1.0, -0.1, vWPos.y))', discard: `if (vWPos.z > ${f4(DIG.z0 - 0.01)} && abs(vWPos.x) < ${f4(ASH.hw)} && vWPos.y < ${f4(ASH.y1)}) discard;` }));
hole(-ASH.hw, ASH.hw, ASH.y0, ASH.y1, ASH.z1, -0.1, [4, 5], dugMat('ash', { shade: '0.35', discard: 'if (length(vWPos.xz) < 0.25) discard;', emissive: '{ float h = smoothstep(-1.5, -0.2, vWPos.z) * (0.75 + 0.35 * bNoise(vec3(vWPos.xz * 14.0, uTime * 1.5))); totalEmissiveRadiance += heatRamp(h * 0.62) * h * h * 0.9 * uFire; }' }));

const heatAtG = 'float heatAtG(float y){ return mix(0.42, 0.84, smoothstep(-0.72, -0.28, y)) * mix(0.35, 1.0, smoothstep(-1.0, -0.72, y)); }\n';
const lining = new THREE.Mesh(latheSolid([[0, -1.0], [0.18, -1.0], ...[-0.98, -0.8, -0.63, -0.45, -0.3, -0.2, -0.13, -0.06, -0.02].map((y) => [fireR(y), y]), [0.305, 0.012], [0.335, 0.016], [0.36, 0.004], ...[-0.06, -0.2, -0.6, -1.05].map((y) => [fireR(y) + LIN, y]), [0, -1.05]], 72), patchMat(new THREE.MeshStandardMaterial({ color: C('#6d3a26'), roughness: 0.9 }), {
  ...CLAY_TRI, key: 'fireplace', capDepth: true, fPars: CLAY_TRI.fPars + heatAtG, inside: 'inFire(capP, 0.056) && !(inFire(capP, 0.0) && capP.y > -0.999)',
  discard: `{ vec3 lp = gl_FrontFacing ? vWPos : capP; if (inAsh(lp) || dTuy(lp) < ${f4(TUY.rOut - 0.003)}) discard; }`,
  color: 'diffuseColor.rgb *= mix(0.55, 1.15, triD(vWPos, vWN, 2.6)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.045, 0.042), 0.7 * smoothstep(-0.02, -0.2, vWPos.y));', normal: bumpN(2.6, 1.4),
  cap: '{ float d = length(capP.xz) - fireRg(min(capP.y, 0.0)); diffuseColor.rgb = mix(vec3(0.07, 0.06, 0.058), vec3(0.55, 0.17, 0.07), smoothstep(0.004, 0.022, d)) * (0.7 + 0.5 * grain(capP, 100.0)); }',
  emissive: '{ vec3 lp = gl_FrontFacing ? vWPos : capP; float h = heatAtG(lp.y) * smoothstep(0.03, -0.08, lp.y) * (gl_FrontFacing ? 1.0 : exp(-max(length(lp.xz) - fireRg(lp.y), 0.0) / 0.012)); totalEmissiveRadiance += heatRamp(h * 0.9) * h * h * 0.8 * uFire * (0.8 + 0.3 * bNoise(lp * 16.0 + vec3(0.0, uTime, 0.0)) + 0.2 * uBlast); }',
}));
lining.receiveShadow = true; scene.add(lining);

/* =====================================================================
   The hut: mud walls, posts and thatch
   ===================================================================== */
const mudOpts = (key, inside, scale = 1.3) => ({
  ...CLAY_TRI, key, capDepth: true, inside, normal: bumpN(scale, 1.7),
  color: `{ float dt = triD(vWPos, vWN, ${f4(scale)}); diffuseColor.rgb *= mix(0.6, 1.18, dt) * (0.85 + 0.3 * bFbm(vWPos * 1.6)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.1, 0.06), 0.55 * smoothstep(0.35, 0.0, vWPos.y + 0.15 * bNoise(vWPos * 5.0))); }`,
  cap: '{ float n = bFbm(capP * 16.0), k = smoothstep(0.8, 0.95, bNoise(vec3((capP.x + capP.y * 0.3) * 30.0, (capP.y - capP.x * 0.3) * 170.0, 3.0))); diffuseColor.rgb = mix(vec3(0.3, 0.155, 0.085), vec3(0.42, 0.23, 0.13), n) * (0.75 + 0.45 * grain(capP, 70.0)) + k * vec3(0.16, 0.12, 0.06); }',
});
const mudMat = (key, color, inside, scale) => patchMat(new THREE.MeshStandardMaterial({ color: C(color), roughness: 0.96 }), mudOpts(key, inside, scale));
// a mud solid: a box whose top follows top(x, z), roughened
function mudBox(x0, x1, z0, z1, top, mat, { amt = 0.02, seg = [4, 14, 24], batter = 0 } = {}) {
  const g = new THREE.BoxGeometry(1, 1, 1, ...seg), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const v = p.getY(i) + 0.5, w = 1 + batter * (1 - v), x = lerp(x0, x1, 0.5 + p.getX(i) * w), z = lerp(z0, z1, p.getZ(i) + 0.5), y = v === 0 ? -0.06 : v * top(x, z), a = amt * sstep(0, 0.2, y);
    p.setXYZ(i, x + n3(x * 1.7, y * 1.7, z * 1.7) * a, y + n3(x * 2 + 5, 1, z * 2) * a * 0.8, z + n3(x * 1.7 + 9, y * 1.7, z * 1.7) * a);
  }
  g.computeVertexNormals(); const m = new THREE.Mesh(g, mat); m.castShadow = m.receiveShadow = true; scene.add(m); return m;
}
const between = (a, lo, hi) => `${a} > ${f4(lo)} && ${a} < ${f4(hi)}`;
const { t: WT } = HUT, gableTop = (x, z) => roofY(z) - 0.1, gableIn = (lo, hi, k) => mudMat('gable' + k, '#a56a49', `${between('capP.x', lo - 0.02, hi + 0.02)} && capP.y > -0.002 && capP.y < ${f4(HUT.ridge - 0.09)} - ${f4(HUT.pitch)} * abs(capP.z) && capP.z < ${f4(HUT.zf + 0.12)}`);
const wallL = mudBox(HUT.x0 - WT, HUT.x0, HUT.zb - WT, HUT.zf + 0.1, gableTop, gableIn(HUT.x0 - WT, HUT.x0, 0)), wallR = mudBox(HUT.x1, HUT.x1 + WT, HUT.zb - WT, HUT.zf + 0.1, gableTop, gableIn(HUT.x1, HUT.x1 + WT, 1));
const wallB = mudBox(HUT.x0, HUT.x1, HUT.zb - WT, HUT.zb, () => 2.02, mudMat('wallb', '#a56a49', 'false'), { seg: [40, 14, 3] });
const screenW = mudBox(SCREEN.x0, SCREEN.x1, -SCREEN.hz, SCREEN.hz, (x, z) => SCREEN.h - 0.06 * sstep(0.6, 0.95, Math.abs(z)), patchMat(new THREE.MeshStandardMaterial({ color: C('#8f5f45'), roughness: 0.96 }), {
  ...mudOpts('screen', `${between('capP.x', SCREEN.x0 - 0.03, SCREEN.x1 + 0.03)} && ${between('capP.y', -0.002, SCREEN.h - 0.004)} && abs(capP.z) < 0.97 && dTuy(capP) > ${f4(TUY.rOut)}`, 1.7),
  discard: `if (dTuy(gl_FrontFacing ? vWPos : capP) < ${f4(TUY.rOut - 0.002)}) discard;`,
}), { batter: 0.18, amt: 0.018 });
const bank = mudBox(BANK.x0, BANK.x1, -BANK.hz, BANK.hz, (x) => bankY(x), mudMat('bank', '#7d5038', `${between('capP.x', BANK.x0 - 0.01, BANK.x1)} && capP.y > -0.002 && abs(capP.z) < ${f4(BANK.hz)} && capP.y < mix(0.05, 0.82, clamp((${f4(BANK.x1)} - capP.x) / ${f4(BANK.x1 - BANK.x0)}, 0.0, 1.0)) - 0.002`, 1.7), { seg: [24, 8, 18], amt: 0.022 });

const woodMat = new THREE.MeshStandardMaterial({ map: woodT, roughness: 0.8 }), darkWoodMat = new THREE.MeshStandardMaterial({ map: woodT, color: C('#6a5a4a'), roughness: 0.85 });
const frameMat = patchMat(new THREE.MeshStandardMaterial({ map: barkT, vertexColors: true, roughness: 0.95, color: new THREE.Color(1.7, 1.55, 1.35) }), { ...WOOD, key: 'frame', capDepth: true });
const poleMat = new THREE.MeshStandardMaterial({ map: barkT, vertexColors: true, roughness: 0.95, color: new THREE.Color(1.9, 1.75, 1.55) });
(() => {
  const f = new Batch(), log = (a, b, r, o = {}) => f.add(logGeo(a, b, r, r * 0.88, { seg: 9, rows: 4, seed: f.parts.length * 1.7, ...o })), X0 = HUT.x0 - WT - 0.3, X1 = HUT.x1 + WT + 0.3, W = HUT.zf;
  log(V3(X0, HUT.ridge - 0.12, -0.005), V3(X1, HUT.ridge - 0.1, -0.005), 0.065);
  for (const x of [HUT.x0 + 0.02, -0.42, HUT.x1 - 0.02]) log(V3(x, -0.1, W), V3(x + rr(-0.02, 0.02), roofY(W) - 0.2, W), 0.07);
  for (const z of [W, -W - 0.12]) log(V3(X0, roofY(z) - 0.15, z), V3(X1, roofY(z) - 0.14, z), 0.055);
  for (const s of [1, -1]) {
    for (let i = 0; i < 12; i++) { const x = lerp(X0 + 0.08, X1 - 0.08, i / 11); log(V3(x, HUT.ridge - 0.03, s * 0.03), V3(x + rr(-0.03, 0.03), roofY(2.2) - 0.05, s * 2.2), 0.03, { seg: 7 }); }
    for (let i = 1; i < 6; i++) { const z = s * i * 0.38; log(V3(X0, roofY(z) - 0.012, z), V3(X1, roofY(z) - 0.012, z), 0.013, { seg: 5, rows: 1 }); }
  }
  scene.add(f.mesh(frameMat));
})();
const thatchMat = (s) => patchMat(new THREE.MeshStandardMaterial({ map: thatchTex, bumpMap: thatchTex, bumpScale: 3, color: C('#b7a077'), roughness: 1 }), {
  key: 'thatch' + s, capDepth: true, inside: `abs(capP.y - ${f4(HUT.ridge + 0.1)} + ${f4(HUT.pitch)} * abs(capP.z)) < 0.14 && ${between('capP.x', HUT.x0 - 0.7, HUT.x1 + 0.7)}`,
  color: 'diffuseColor.rgb *= 0.75 + 0.5 * bFbm(vWPos * vec3(1.2, 1.2, 1.2)); if (dot(normalize(cross(dFdx(vWPos), dFdy(vWPos))), vec3(0.0, 1.0, 0.0)) < 0.0) diffuseColor.rgb *= 0.55;',
  cap: 'diffuseColor.rgb = vec3(0.4, 0.32, 0.2) * (0.5 + 0.9 * bNoise(capP * vec3(60.0, 160.0, 60.0)));',
});
const roofs = [1, -1].map((s) => {
  const len = 2.32 / Math.cos(Math.atan(HUT.pitch)), W = HUT.x1 - HUT.x0 + 2 * WT + 0.72, g = new THREE.BoxGeometry(W, 0.22, len, 60, 3, 26), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const e = sstep(0.42, 0.5, p.getZ(i) / len), y = p.getY(i); p.setY(i, y * (1 - 0.25 * e) + (y > 0 ? 0.03 * fbm2(p.getX(i) * 2, p.getZ(i) * 3 + s * 9, 3) : 0)); if (e > 0.5) p.setZ(i, p.getZ(i) + 0.05 * n2(p.getX(i) * 7, y * 9 + s)); }   // ragged eaves
  g.computeVertexNormals(); const m = new THREE.Mesh(g, thatchMat(s)), a = Math.atan(HUT.pitch), zc = 1.16;
  m.position.set((HUT.x0 + HUT.x1) / 2, roofY(zc) + 0.1, s * zc); m.rotation.set(s > 0 ? a : -a, s > 0 ? 0 : Math.PI, 0, 'XYZ'); m.castShadow = m.receiveShadow = true; scene.add(m); return m;
});
(() => {   // the ridge, capped with bundles of straw
  const c = new THREE.CatmullRomCurve3([V3(HUT.x0 - 0.72, HUT.ridge + 0.17, -0.03), V3(-1, HUT.ridge + 0.2, -0.03), V3(HUT.x1 + 0.72, HUT.ridge + 0.17, -0.03)]), g = new THREE.TubeGeometry(c, 60, 0.13, 12);
  const m = new THREE.Mesh(jitter(g, 0.03, 4), new THREE.MeshStandardMaterial({ map: thatchTex, color: C('#a08a62'), roughness: 1, clippingPlanes: [cutPlane], side: THREE.DoubleSide })); m.castShadow = true; scene.add(m);
})();

/* =====================================================================
   The blast: two bullock-hide bellows on the bank, and the earthen tube
   ===================================================================== */
const ironMat = new THREE.MeshStandardMaterial({ color: C('#4a4541'), roughness: 0.5, metalness: 0.45 });
const leatherMat = new THREE.MeshStandardMaterial({ map: leatherTex, bumpMap: leatherTex, bumpScale: 1.2, roughness: 0.74, side: THREE.DoubleSide, clippingPlanes: [cutPlane] });
const cutWood = darkWoodMat.clone(); cutWood.clippingPlanes = [cutPlane];
const tuyere = new THREE.Mesh(hollowTube(new THREE.LineCurve3(TUY.a, TUY.b), (t) => TUY.rOut * (1.12 - 0.15 * t), TUY.rIn, 20, 20), patchMat(new THREE.MeshStandardMaterial({ color: C('#8a4a30'), roughness: 0.9 }), {
  key: 'tuyere', capDepth: true, inside: `dTuy(capP) > ${f4(TUY.rIn - 0.001)} && dTuy(capP) < ${f4(TUY.rOut + 0.006)}`,
  color: 'diffuseColor.rgb *= 0.75 + 0.45 * bNoise(vWPos * 60.0);', cap: 'diffuseColor.rgb = mix(vec3(0.6, 0.26, 0.13), vec3(0.09, 0.07, 0.065), smoothstep(-0.36, -0.24, capP.x)) * (0.75 + 0.4 * bNoise(capP * 120.0));',
  emissive: '{ float h = smoothstep(-0.36, -0.19, (gl_FrontFacing ? vWPos : capP).x); totalEmissiveRadiance += heatRamp(h * 0.8) * h * h * 0.9 * uFire; }',
}));
tuyere.castShadow = true; scene.add(tuyere);
const SLOPE = Math.atan2(bankY(BANK.x0) - bankY(BANK.x1), BANK.x1 - BANK.x0);
class HideBellows {
  constructor(z, phase) {
    this.phase = phase; this.L = 1.12; this.NU = 40; this.NV = 28; this.act = 1; this.blast = 0;
    const c = Math.cos(SLOPE), s = Math.sin(SLOPE), x = -1.17; this.group = new THREE.Group();
    this.group.matrixAutoUpdate = false; this.group.matrix.makeBasis(V3(-c, s, 0), V3(s, c, 0), V3(0, 0, -1)).setPosition(x, bankY(x) + 0.012, z); scene.add(this.group);
    const n = (this.NU + 1) * (this.NV + 1), uv = new Float32Array(n * 2), idx = [];
    for (let i = 0; i <= this.NU; i++) for (let j = 0; j <= this.NV; j++) { const k = i * (this.NV + 1) + j; uv[k * 2] = i / this.NU; uv[k * 2 + 1] = j / this.NV; if (i < this.NU && j < this.NV) idx.push(k, k + this.NV + 1, k + 1, k + 1, k + this.NV + 1, k + this.NV + 2); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, leatherMat); this.mesh.castShadow = this.mesh.receiveShadow = true; this.mesh.frustumCulled = false; this.group.add(this.mesh);
    this.ring = new THREE.Mesh(new THREE.TorusGeometry(0.065, 0.011, 7, 18), leatherMat); this.ring.castShadow = true; this.group.add(this.ring);       // the ring the worker's arm goes through
    const tie = new THREE.Mesh(new THREE.TorusGeometry(0.043, 0.009, 6, 16), new THREE.MeshStandardMaterial({ color: C('#a08c68'), roughness: 1, clippingPlanes: [cutPlane] })); tie.rotation.y = Math.PI / 2; tie.position.set(0.03, 0.045, 0); this.group.add(tie);
    const tip = V3(0.03, 0.045, 0).applyMatrix4(this.group.matrix);
    const pipe = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([tip, V3(-1.1, 0.16, z * 0.62), V3(-1.03, 0.125, z * 0.2), V3(-0.95, 0.09, z * 0.03)]), 24, 0.021, 9), cutWood); pipe.castShadow = true; scene.add(pipe);
    this.pos = V3(-1.8, 0.75, z); this.update(0);
  }
  pose(p) {     // press, open the mouth, lift, close it
    if (p < 0.42) { const e = easeIO(p / 0.42); return { k: 1 - 0.74 * e, my: lerp(0.42, 0.14, e), gap: 0.012, blast: Math.sin(Math.PI * p / 0.42) }; }
    if (p < 0.5) return { k: 0.26, my: 0.14, gap: lerp(0.012, 0.15, (p - 0.42) / 0.08), blast: 0 };
    if (p < 0.92) { const e = easeIO((p - 0.5) / 0.42); return { k: 0.26 + 0.74 * e, my: lerp(0.14, 0.42, e), gap: 0.15, blast: 0 }; }
    return { k: 1, my: 0.42, gap: lerp(0.15, 0.012, (p - 0.92) / 0.08), blast: 0 };
  }
  update(stroke, dt = 0, active = true) {
    this.act += ((active ? 1 : 0) - this.act) * Math.min(1, dt * 2.5);
    const a = this.pose(((stroke + this.phase) % 1 + 1) % 1), w = this.act, k = lerp(0.7, a.k, w), my = lerp(0.3, a.my, w), gap = lerp(0.012, a.gap, w); this.blast = a.blast * w; this.k = k; this.gap = gap;
    const pos = this.mesh.geometry.attributes.position, L = this.L;
    for (let i = 0; i <= this.NU; i++) {
      const u = i / this.NU, kk = lerp(1, k, sstep(0.04, 0.55, u)), prof = sstep(0, 0.4, u) * (1 - 0.2 * sstep(0.6, 1, u)), hB = Math.max(0.036, 0.215 * prof * kk), wB = Math.max(0.036, 0.215 * prof * (1 + 0.3 * (1 - kk)));
      const m = sstep(0.76, 1, u), hh = lerp(hB, Math.max(gap * 0.5, 0.012), m), hw = lerp(wB, 0.16, m), cy = lerp(Math.max(hB, 0.045), my, m);
      for (let j = 0; j <= this.NV; j++) {
        const ph = -Math.PI / 2 + j / this.NV * TAU, wr = (1 - kk) * 0.018 * Math.sin(u * 34 + Math.cos(ph) * 3) * Math.sin(Math.PI * u) + 0.006 * Math.sin(u * 13 + ph * 3 + this.phase * 9) * prof;
        pos.setXYZ(i * (this.NV + 1) + j, u * L, Math.max(cy + (hh + wr) * Math.sin(ph), 0.005), (hw + wr) * Math.cos(ph));
      }
    }
    pos.needsUpdate = true; this.mesh.geometry.computeVertexNormals(); this.ring.position.set(L - 0.02, my + gap * 0.5 + 0.055, 0); this.ring.rotation.y = 0.2;
  }
}
const STROKE = 2.5, bagA = new HideBellows(0.32, 0), bagB = new HideBellows(-0.32, 0.5);

/* =====================================================================
   Crucibles. One solid each, with the inside drawn on its cut face:
   s runs along the axis from the pointed bottom to the lid.
   ===================================================================== */
const CR = { L: 0.2, lid: 0.232, wall: 0.0125, out: [[0, 0], [0.002, 0.012], [0.01, 0.022], [0.028, 0.031], [0.07, 0.039], [0.13, 0.047], [0.178, 0.052], [0.186, 0.058], [0.2, 0.057], [0.216, 0.044], [0.228, 0.022], [0.232, 0]] };
const crucR = (s) => piecewise(CR.out, s);
const CRUC_PROF = CR.out.slice().reverse().map(([s, r]) => [r, s]);
// attributes: aC the bottom's position, aX the axis, aInfo = (order laid, random, empty?)
function crucibleGeo(ctr, ax, { ord = 0, empty = 0, spin = rand() * TAU, open = false } = {}) {
  const prof = open ? [[0, 0.03], [0.022, 0.032], [0.034, 0.1], [0.04, 0.184], [0.046, 0.192], [0.052, 0.186], [0.052, 0.178], ...CRUC_PROF.filter(([, s]) => s < 0.17)] : CRUC_PROF;
  const g = latheSolid(prof, 26), p = g.attributes.position, n = p.count, sd = rand() * 40;
  for (let i = 0; i < n; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), d = 1 + 0.055 * fbm3(x * 22 + sd, y * 14, z * 22, 2); p.setXYZ(i, x * d, y, z * d); }
  g.computeVertexNormals(); g.rotateY(spin);
  const A = ax.clone().normalize(), m = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), A)).setPosition(ctr); g.applyMatrix4(m);
  const fillA = (k, v) => { const a = new Float32Array(n * 3); for (let i = 0; i < n; i++) a.set(v, i * 3); g.setAttribute(k, new THREE.BufferAttribute(a, 3)); };
  fillA('aC', ctr.toArray()); fillA('aX', A.toArray()); fillA('aInfo', [ord, rand(), empty]); return g;
}
const CRUC_GLSL = /* glsl */`
varying vec3 vC; varying vec3 vX; varying vec3 vInfo; uniform float uHeat, uConv, uFired; vec3 gE;
${glslPW('crucRg', CR.out)}
vec2 crucSR(vec3 p){ vec3 q = p - vC; float s = dot(q, vX); return vec2(s, length(q - vX * s)); }
bool inCruc(vec3 p){ vec2 c = crucSR(p); return c.x > 0.0 && c.x < ${f4(CR.lid)} && c.y < crucRg(c.x); }
vec3 crucCap(vec3 p){
  vec3 q = p - vC; float s = dot(q, vX); vec3 o = q - vX * s; float r = length(o); vec3 sd = normalize(cross(vX, vec3(0.0, 0.0, 1.0)) + 1e-5); float t = dot(o, sd);
  float ri = crucRg(s) - ${f4(CR.wall)}, f = bNoise(p * 420.0), n = bFbm(p * 90.0); gE = vec3(0.0);
  float hot = uHeat;
  if (s > 0.183 || r > ri || s < 0.016) {                  // clay, black with charred rice husk; the lid is coarser
    vec3 c = s > 0.183 ? vec3(0.34, 0.2, 0.13) : mix(vec3(0.27, 0.15, 0.095), vec3(0.055, 0.05, 0.05), uFired);
    gE = heatRamp(0.62 * hot) * hot * 0.34 * (0.75 + 0.5 * n); return c * (0.6 + 0.8 * f);
  }
  float lvl = q.y, m = smoothstep(0.3, 0.92, uConv), pool = 0.012 + 0.058 * m, wob = 0.0012 * sin(p.x * 240.0 + uTime * 1.6) * m;
  if (vInfo.z > 0.5) { gE = heatRamp(0.75 * hot) * hot * 0.5; return vec3(0.03); }
  if (m > 0.02 && lvl < pool + wob) {                      // molten steel under a skin of glassy slag
    float skin = smoothstep(pool - 0.006, pool - 0.003, lvl);
    gE = mix(heatRamp(0.9 + 0.08 * n) * 1.25, heatRamp(0.6) * 0.55, skin) * hot; return mix(vec3(0.42), vec3(0.06, 0.08, 0.05), skin);
  }
  float top = mix(0.128, 0.03, m), w = 0.0175 * (1.0 - 0.35 * m);
  if (s > 0.024 && s < top && abs(t) < w + 0.002 * (n - 0.5)) { // the piece of wrought iron, taking up carbon from its skin inward
    float edge = min(w - abs(t), min(top - s, s - 0.024)), carb = smoothstep(0.012 * smoothstep(0.05, 0.6, uConv) + 0.0005, 0.0, edge);
    gE = heatRamp((0.62 + 0.24 * carb) * hot) * hot * (0.5 + 0.6 * carb); return mix(vec3(0.045), vec3(0.03), carb) * (0.8 + 0.4 * f);
  }
  float ch = smoothstep(0.02, 0.2, uConv + 0.6 * hot * (1.0 - step(uConv, 0.001))), left = 1.0 - smoothstep(0.35, 0.95, uConv);  // stems and two leaves: they char, then go
  vec2 cid; vec3 v = bVor(vec2(t * 95.0, s * 48.0), cid); float leaf = smoothstep(0.004, 0.0015, abs(s - 0.142 - 0.01 * sin(t * 90.0 + vInfo.y * 9.0)));
  float twig = step(1.0 - 0.72 * left, v.z) * smoothstep(0.05, 0.2, v.y) * step(s, 0.137);
  vec3 fresh = mix(mix(vec3(0.38, 0.26, 0.12), vec3(0.3, 0.36, 0.12), step(0.7, v.z)), vec3(0.13, 0.34, 0.07), leaf);
  float solid = max(twig, leaf * step(0.3, left));
  gE = heatRamp((0.7 + 0.15 * n) * hot) * hot * mix(0.62, 0.3, solid); return mix(vec3(0.02), mix(fresh, vec3(0.035), ch), solid);
}`;
function crucMat(key, U, { clip = true } = {}) {
  return patchMat(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 }), {
    key: 'cruc' + key, clip, capDepth: clip, inside: 'inCruc(capP)', uniforms: U, fPars: CRUC_GLSL,
    vPars: 'attribute vec3 aC; attribute vec3 aX; attribute vec3 aInfo; uniform float uLaid; varying vec3 vC; varying vec3 vX; varying vec3 vInfo;',
    vMain: 'vC = (modelMatrix * vec4(aC, 1.0)).xyz; vX = normalize(mat3(modelMatrix) * aX); vInfo = aInfo;',
    vBegin: '{ float k = clamp(uLaid - aInfo.x, 0.0, 1.0), e = 1.0 - (1.0 - k) * (1.0 - k); transformed = aC + (transformed - aC) * smoothstep(0.0, 0.25, k) + (aX * 0.22 + vec3(0.0, 0.3, 0.0)) * (1.0 - e); }',
    color: /* glsl */`if (gl_FrontFacing) {
      vec2 c = crucSR(vWPos); float n = bFbm(vWPos * 45.0), f = bNoise(vWPos * 300.0);
      vec3 raw = mix(vec3(0.27, 0.13, 0.075), vec3(0.4, 0.21, 0.125), n) * (0.8 + 0.3 * f), lid = vec3(0.34, 0.165, 0.095) * (0.75 + 0.4 * n);
      vec3 burnt = mix(vec3(0.04, 0.036, 0.035), vec3(0.16, 0.14, 0.12), smoothstep(0.55, 0.8, n)) + step(0.93, f) * 0.18;     // black ash glaze with quartz grains
      raw = mix(raw, vec3(0.1), step(0.86, f) * 0.6);
      diffuseColor.rgb = mix(c.x > 0.182 ? lid : raw, c.x > 0.182 ? mix(burnt, lid, 0.3) : burnt, uFired) * (1.0 - 0.45 * smoothstep(0.004, 0.0, abs(c.x - 0.183)));
    }`,
    cap: 'diffuseColor.rgb = crucCap(capP);',
    emissive: `if (gl_FrontFacing) { vec2 c = crucSR(vWPos); float h = uHeat * mix(1.0, 0.72, smoothstep(0.05, 0.22, c.x)) * (0.85 + 0.25 * bFbm(vWPos * 30.0 + vec3(0.0, uTime * 0.3, 0.0))); totalEmissiveRadiance += heatRamp(h * 0.86) * h * h * 0.95; }${clip ? ' else totalEmissiveRadiance += gE;' : ''}`,
  });
}
// the arch: an outer row round the mouth, a second row on it, one crucible closing the top. The one facing the bellows' far side is empty and pulls out
const ARCH = [];
[[9, 0.47, 0.178, 0], [5, 1.0, 0.18, Math.PI], [1, Math.PI / 2, 0.185, 0]].forEach(([n, el, r, a0]) => { for (let i = 0; i < n; i++) { const a = a0 + i / n * TAU + (n > 1 && i ? rr(-0.05, 0.05) : 0), e = n === 1 ? el : el + rr(-0.03, 0.03) * (i ? 1 : 0), d = V3(Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e)); ARCH.push({ d, p: DOME.clone().addScaledVector(d, r), empty: 0 }); } });
ARCH[0].d.set(1, 0.06, 0).normalize(); ARCH[0].p.set(0.2, 0.075, 0); ARCH[0].empty = 1;
const ARCHU = { uHeat: { value: 0.9 }, uConv: { value: 0.6 }, uFired: { value: 1 }, uLaid: { value: 20 } };
const archM = new THREE.Mesh(mergeGeometries(ARCH.map((c, i) => crucibleGeo(c.p, c.d, { ord: i, empty: c.empty }))), crucMat('arch', ARCHU)); archM.castShadow = archM.receiveShadow = true; scene.add(archM);

/* =====================================================================
   Charcoal: in the fireplace (the shared charge lumps, in section) and
   heaped over the arch
   ===================================================================== */
const DESC = { uDesc: { value: 0 } };
const CHAR_TOP = 0.1, cavity = (y) => y < 0 ? fireR(y) - 0.008 : Math.sqrt(Math.max(0, 0.16 ** 2 - (y - DOME.y) ** 2));
const COAL_LOOK = /* glsl */`
float chargeSize(float type, vec3 lp){ return mix(0.35, 1.0, smoothstep(-0.95, -0.4, lp.y)); }`;
const jet = 'float jetAt(vec3 p){ return smoothstep(1.0, 0.2, length((p.xy - vec2(-0.09, -0.17)) / vec2(0.15, 0.12)) + 0.25 * bNoise(vec3(p.xy * 20.0, uTime * 3.0))); }\n';
const pitFill = new THREE.Mesh(latheSolid([[0, CHAR_TOP], [0.1, 0.085], [0.15, 0.03], ...[-0.02, -0.06, -0.2, -0.6, -0.97].map((y) => [cavity(y), y]), [0, -0.97]], 56), patchMat(new THREE.MeshStandardMaterial({ color: C('#0c0b0a'), roughness: 0.95 }), {
  key: 'pitfill', capDepth: true, recess: 0.09, uniforms: DESC, fPars: 'uniform float uDesc;' + CHARGE + heatAtG + jet, inside: 'capP.y < 0.1 && capP.y > -0.97 && (capP.y < 0.0 ? inFire(capP, -0.004) : length(capP) < 0.17)',
  discard: 'if (gl_FrontFacing && uCutZ > 1.0 && vWPos.y > -0.05) discard;', cap: 'diffuseColor.rgb = vec3(0.02);',
  emissive: '{ vec3 lp = capHit ? capP : vWPos; float hh = heatAtG(lp.y), n = bFbm(vec3(lp.xy * 24.0 + vec2(0.0, uDesc * 24.0), uTime * 0.3)); totalEmissiveRadiance += (chargeGlow(hh, 0.5 + n) * 1.2 + heatRamp(0.95) * jetAt(lp) * (0.35 + 0.4 * uBlast)) * uFire; }',
}));
scene.add(pitFill);
const pitLumps = createCharge({
  patchMat, rand: mulberry32(77), geo: lump(1, 0.35, 21), uDesc: DESC.uDesc, cutZ: 0, y0: -0.97, y1: CHAR_TOP, period: 0.2, pitch: 0.044, layers: 3,
  halfW: (y, z) => Math.sqrt(Math.max(0.0004, cavity(y) ** 2 - z * z)), kind: (y, r) => ({ type: 0, size: 0.022 + 0.014 * r }),
  glsl: { size: COAL_LOOK, look: CHARGE + heatAtG + jet + /* glsl */`
void chargeLook(float type, float rnd, vec3 lp, out vec3 col, out vec3 em){
  float hh = heatAtG(lp.y), fl = 0.6 + 0.4 * rnd + 0.5 * bNoise(vec3(lp.x * 9.0, lp.y * 9.0 - uTime * 1.3, lp.z * 9.0)), ash = smoothstep(-0.6, -0.95, lp.y), j = jetAt(lp);
  col = mix(vec3(0.032, 0.03, 0.028), vec3(0.3, 0.28, 0.26), ash * (0.4 + 0.6 * rnd)) * (0.7 + 0.6 * rnd); em = chargeGlow(hh, fl) * 1.25 * (1.0 - 0.45 * ash) + heatRamp(0.9 + 0.1 * fl) * j * (0.45 + 0.5 * uBlast) * fl;
}` },
});
scene.add(pitLumps.mesh);

const HEAP = [[0, 0.5], [0.18, 0.475], [0.34, 0.36], [0.5, 0.15], [0.62, 0.0]], heapTop = (r) => piecewise(HEAP, r);
const HEAPU = { uHeap: { value: 1 } }; let heapM;
(() => {
  // lumps fill the heap round the crucibles; the cross-section takes whole lumps away. aK: 0 = the heap, 1 = always there (in the mouth, under the arch)
  const N = 1750, g = lump(1, 0.35, 23, [1, 0.8, 1.25]), kA = new Float32Array(N), m = new THREE.InstancedMesh(g, null, N), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), P = V3(), c = new THREE.Color(); let k = 0;
  const free = (p, s) => ARCH.every((a) => { const v = p.clone().sub(a.p), t = v.dot(a.d), r = v.addScaledVector(a.d, -t).length(); return t < -s * 0.4 || t > CR.lid + s * 0.4 || r > crucR(clamp(t, 0, CR.lid)) + s * 0.55; });
  for (let tries = 0; tries < 60000 && k < N; tries++) {
    const a = rand() * TAU, bed = k < 260, r = (bed ? 0.29 : 0.64) * Math.sqrt(rand()), s = rr(0.02, 0.038); P.set(Math.cos(a) * r, 0, Math.sin(a) * r);
    if (bed) P.y = r < 0.15 ? rr(-0.06, 0.09) * (1 - r / 0.3) : rr(-0.08, -0.03); else P.y = r > 0.31 ? rr(0, heapTop(r)) : rr(0.0, heapTop(r));
    if (!bed && (P.distanceTo(DOME) < 0.17 || (P.x > 0.3 && Math.abs(P.z) < 0.09 && P.y < 0.17)) || !free(P, s)) continue;
    m4.compose(P, q.random(), V3(s, s, s)); m.setMatrixAt(k, m4); m.setColorAt(k, c.setScalar(rr(0.6, 1.5))); kA[k++] = bed ? 1 : 0;
  }
  m.count = k; g.setAttribute('aK', new THREE.InstancedBufferAttribute(kA, 1));
  m.material = patchMat(new THREE.MeshStandardMaterial({ color: C('#1d1b19'), roughness: 0.6, metalness: 0.15, flatShading: true }), {
    clip: false, key: 'heap', uniforms: HEAPU, vPars: 'attribute float aK; uniform float uHeap, uCutZ; varying vec3 vI; varying float vK;', fPars: 'varying vec3 vI; varying float vK;',
    vBegin: `{ vec3 ip = instanceMatrix[3].xyz; vI = ip; vK = aK; float s = length(instanceMatrix[0].xyz), u = fract(ip.x * 37.0 + ip.z * 91.0);
      float on = max(aK, smoothstep(u * 0.7, u * 0.7 + 0.3, uHeap)) * step(ip.z + s * 1.15, uCutZ); if (uCutZ < 1.0 && aK > 0.5 && ip.y < -0.02) on = 0.0; transformed *= on; }`,
    emissive: /* glsl */`{ float d = length(vI - vec3(0.0, 0.05, 0.0)), h = mix(0.95, 0.2, smoothstep(0.16, 0.5, d)), up = dot(normalize(vWPos - vec3(0.0, -0.1, 0.0)), normalize(vWPos - vI));
      h *= mix(1.0, 0.3, smoothstep(-0.5, 0.45, up) * (1.0 - vK * 0.8)) * (0.8 + 0.35 * bNoise(vWPos * 14.0 + vec3(0.0, uTime * 0.7, 0.0)) + 0.2 * uBlast);
      totalEmissiveRadiance += heatRamp(h * 0.92) * h * h * 1.5 * uFire; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.28, 0.26), 0.35 * smoothstep(0.55, 0.8, bNoise(vWPos * 40.0))); }`,
  });
  m.castShadow = m.receiveShadow = true; m.frustumCulled = false; scene.add(m); heapM = m;
})();

/* =====================================================================
   The yard: iron, clay, charcoal, quenching bed, forge, broken crucibles
   ===================================================================== */
const pieceGeo = charcoalGeo(), charcoalMat = new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.35, flatShading: true }), charColor = (c) => c.setRGB(0.012, 0.012, 0.011).lerp(C('#2a2824'), rand() * 0.9);
const packedMat = (color, cell) => patchMat(new THREE.MeshStandardMaterial({ color: C(color), roughness: 0.9 }), PACKED(cell));
const add = (g, mat, x, y, z, ry = 0) => { const m = new THREE.Mesh(g, mat); m.position.set(x, y, z); m.rotation.y = ry; m.castShadow = m.receiveShadow = true; scene.add(m); return m; };
function heap(s, table, color, { n, g, mat, size, sy = 0.8, colorFn, rim = 0, squash = 1 }) {
  const y = gyAt(s), rMax = table[table.length - 1][0], h = heapH(table), m = mound(table, 40, packedMat(color, (size[0] + size[1]) * 0.6));
  m.position.set(s.x, y, s.z); m.scale.z = squash; m.castShadow = true; scene.add(m);
  const loose = scatterOn(new THREE.InstancedMesh(g, mat, n), n, (r) => (r > rMax ? 0 : h(r)), rMax + rim, size[0], size[1], sy, colorFn, V3(s.x, y, s.z), squash); loose.castShadow = false; scene.add(loose);
}
heap(SITES.charcoal, [[0, 0.62], [0.3, 0.57], [0.6, 0.36], [0.85, 0.14], [1.0, 0]], '#0f0d0c', { n: 950, g: pieceGeo, mat: charcoalMat, size: [0.05, 0.1], sy: 1, colorFn: charColor, rim: 0.12 });

const wickerMat = new THREE.MeshStandardMaterial({ map: wickerTex, bumpMap: wickerTex, bumpScale: 2, roughness: 0.92, side: THREE.DoubleSide }), rimMat = new THREE.MeshStandardMaterial({ color: C('#7a5a36'), roughness: 0.9 });
function basket(x, z, { size = 1, fill } = {}) {
  const y = groundH(x, z), g = new THREE.Group(); g.position.set(x, y, z); g.scale.setScalar(size);
  const b = new THREE.Mesh(new THREE.LatheGeometry([[0.001, 0.004], [0.15, 0.004], [0.165, 0.02], [0.195, 0.12], [0.225, 0.2], [0.23, 0.215]].map(([r, h]) => new THREE.Vector2(r, h)), 32), wickerMat), rim = new THREE.Mesh(new THREE.TorusGeometry(0.23, 0.013, 8, 32), rimMat);
  b.castShadow = b.receiveShadow = rim.castShadow = true; rim.rotation.x = Math.PI / 2; rim.position.y = 0.215; g.add(b, rim); scene.add(g);
  if (fill) scene.add(scatterOn(new THREE.InstancedMesh(fill.g, fill.mat, fill.n), fill.n, (r) => size * (0.19 + 0.06 * (1 - r / 0.2)), 0.2 * size, fill.size[0], fill.size[1], fill.sy ?? 1, fill.colorFn, V3(x, y, z)));
}
const coalFill = { n: 70, g: pieceGeo, mat: charcoalMat, size: [0.045, 0.075], colorFn: charColor };
basket(2.55, -0.65, { fill: coalFill }); basket(0.85, -1.15, { size: 0.9, fill: coalFill });

const potMat = patchMat(new THREE.MeshStandardMaterial({ color: C('#9a5636'), roughness: 0.8, side: THREE.DoubleSide }), { clip: false, key: 'pot', color: 'diffuseColor.rgb *= 0.75 + 0.4 * bNoise(vWPos * 26.0);' });
const waterTop = new THREE.MeshStandardMaterial({ color: C('#0e1416'), roughness: 0.05, metalness: 0.3 });
const potG = new THREE.LatheGeometry([[0.001, 0], [0.09, 0.004], [0.17, 0.07], [0.2, 0.16], [0.17, 0.26], [0.1, 0.31], [0.095, 0.335], [0.125, 0.36]].map(([r, y]) => new THREE.Vector2(r, y)), 32);
function pot(x, z, s = 1, water = true) { const y = groundH(x, z), m = add(potG, potMat, x, y, z); m.scale.setScalar(s); if (water) { const w = add(new THREE.CircleGeometry(0.1 * s, 24), waterTop, x, y + 0.3 * s, z); w.rotation.set(-Math.PI / 2, 0, 0); w.castShadow = false; } }

/* ---- iron: bars from a bloomery, cut in pieces on a stone; a bundle of avaram and leaves beside it ---- */
const wroughtMat = patchMat(new THREE.MeshStandardMaterial({ color: C('#4a423c'), roughness: 0.62, metalness: 0.65 }), { clip: false, key: 'wrought', color: 'diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.24, 0.1, 0.045), 0.65 * smoothstep(0.45, 0.7, bFbm(vWPos * 26.0))) * (0.75 + 0.5 * bNoise(vWPos * 140.0));' });
const stoneMat = patchMat(new THREE.MeshStandardMaterial({ color: C('#857a6e'), roughness: 0.88 }), { clip: false, key: 'stone', color: 'diffuseColor.rgb *= 0.65 + 0.5 * bFbm(vWPos * 14.0) + 0.3 * step(0.8, bNoise(vWPos * 190.0));' });
function flatStone(x, z, sx, sy, sz, seed, ry = 0) {
  const g = lump(3, 0.14, seed), p = g.attributes.position; for (let i = 0; i < p.count; i++) if (p.getY(i) > 0.6) p.setY(i, 0.6 + (p.getY(i) - 0.6) * 0.06); g.scale(sx, sy, sz); g.computeVertexNormals();
  const y = groundH(x, z) + sy * 0.35; add(g, stoneMat, x, y, z, ry); return y + 0.62 * sy;
}
const wedge = (L, w, t, tip = 0.45) => { const g = new THREE.BoxGeometry(L, t, w, 6, 2, 2), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const k = lerp(1, tip, p.getX(i) / L + 0.5); p.setY(i, p.getY(i) * k); p.setZ(i, p.getZ(i) * lerp(1, 0.8, p.getX(i) / L + 0.5)); } return jitter(g, 0.004, 21); };
const stemMat = new THREE.MeshStandardMaterial({ map: barkT, vertexColors: true, color: new THREE.Color(2.0, 1.75, 1.2), roughness: 0.95 });
const leafG = (() => { const s = new THREE.Shape(); s.moveTo(0, 0); s.bezierCurveTo(0.06, 0.01, 0.055, 0.09, 0, 0.13); s.bezierCurveTo(-0.055, 0.09, -0.06, 0.01, 0, 0); const g = new THREE.ShapeGeometry(s, 8), p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, 0.35 * Math.abs(p.getX(i)) + 0.9 * (p.getY(i) - 0.06) ** 2); g.rotateX(-Math.PI / 2); g.computeVertexNormals(); return g; })();
const leafMat = new THREE.MeshStandardMaterial({ color: C('#4f7a2c'), roughness: 0.6, side: THREE.DoubleSide });
function leaves(x, y, z, n, spread) { for (let i = 0; i < n; i++) { const m = add(leafG, leafMat, x + rr(-spread, spread), y + 0.004 * i, z + rr(-spread, spread), rand() * TAU); m.rotation.x = rr(-0.15, 0.15); } }
const twigs = (b, x, y, z, n, L, r, yaw, fan = 0.12) => { for (let i = 0; i < n; i++) { const a = yaw + rr(-fan, fan), o = rr(-0.05, 0.05) * (n > 6 ? 1 : 0.4), h = y + r + (n > 6 ? rand() * 0.09 : i * r * 0.5), dx = Math.cos(a) * L / 2, dz = Math.sin(a) * L / 2; b.add(logGeo(V3(x - dx - dz * o * 2, h, z - dz + dx * o * 2), V3(x + dx, h + rr(-0.01, 0.01), z + dz), r, r * 0.6, { seg: 5, rows: 2, seed: i })); } };
const stems = new Batch();
(() => {
  const s = SITES.iron, top = flatStone(s.x, s.z, 0.33, 0.2, 0.27, 12, 0.3), y = gyAt(s);
  add(wedge(0.27, 0.052, 0.034), wroughtMat, s.x - 0.04, top + 0.018, s.z - 0.05, 0.4);
  for (let i = 0; i < 3; i++) add(wedge(0.085, 0.045, 0.03, 0.85), wroughtMat, s.x + 0.05 + i * 0.05, top + 0.016, s.z + 0.09 + i * 0.02, rr(0, 3));
  const chisel = add(new THREE.CylinderGeometry(0.009, 0.013, 0.16, 7), ironMat, s.x - 0.16, top + 0.014, s.z + 0.08); chisel.rotation.set(Math.PI / 2, 0, 0.7);
  for (let i = 0; i < 9; i++) add(wedge(0.28, 0.055, 0.036), wroughtMat, s.x - 0.62 + (i % 3) * 0.07 + (i > 5 ? 0.03 : 0), y + 0.02 + Math.floor(i / 3) * 0.036, s.z - 0.02 + rr(-0.02, 0.02), Math.PI / 2 + rr(-0.06, 0.06) + (Math.floor(i / 3) % 2 ? 0.25 : 0));
  twigs(stems, s.x + 0.62, y, s.z + 0.05, 30, 0.75, 0.009, 1.2, 0.14); leaves(s.x + 0.6, y + 0.02, s.z - 0.52, 9, 0.09);
})();

/* ---- clay: red earth, rice husk, a pot of water, crucibles drying, and one cut open to show the charge ---- */
const RAWU = { uHeat: { value: 0 }, uConv: { value: 0 }, uFired: { value: 0 }, uLaid: { value: 99 } };
const rawMat = crucMat('raw', RAWU, { clip: false }), plankB = new Batch();
const OPEN = { x: -1.72, z: 4.72 };
(() => {
  const s = SITES.clay, y = gyAt(s);
  heap({ x: s.x - 0.75, z: s.z - 0.25 }, [[0, 0.3], [0.2, 0.26], [0.36, 0.12], [0.46, 0]], '#7c3f26', { n: 260, g: lump(0, 0.4, 41), mat: new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true }), size: [0.012, 0.04], colorFn: (c) => c.set('#8d4a2d').lerp(C('#6a3220'), rand()), rim: 0.08 });
  const husk = new THREE.IcosahedronGeometry(1, 0); husk.scale(1, 0.4, 0.4);
  basket(s.x - 0.15, s.z - 0.75, { size: 0.95, fill: { n: 420, g: husk, mat: new THREE.MeshStandardMaterial({ roughness: 1 }), size: [0.007, 0.012], colorFn: (c) => c.set('#c9a860').lerp(C('#8a6a34'), rand()) } });
  pot(s.x - 0.95, s.z + 0.6);
  const raw = [];
  for (const x of [-0.42, 0.72]) for (const dz of [-0.05, 0.5]) plankB.add(logGeo(V3(s.x + x, y - 0.03, s.z + dz), V3(s.x + x, y + 0.13, s.z + dz), 0.026, 0.024, { seg: 7, rows: 1 }));
  for (const dz of [-0.05, 0.5]) plankB.add(plankGeo(V3(s.x - 0.55, y + 0.145, s.z + dz), V3(s.x + 0.85, y + 0.145, s.z + dz), 0.17, 0.025, { seed: dz * 9 }));
  // drying upside down on their mouths, then charged and lidded
  for (let i = 0; i < 9; i++) raw.push(crucibleGeo(V3(s.x - 0.45 + i * 0.145 + rr(-0.01, 0.01), y + 0.158 + CR.L - 0.01, s.z - 0.05 + rr(-0.02, 0.02)), V3(rr(-0.02, 0.02), -1, rr(-0.02, 0.02)), { open: true }));
  for (let i = 0; i < 8; i++) { const a = V3(rr(-0.05, 0.05), 0.2, 1).normalize(); raw.push(crucibleGeo(V3(s.x - 0.42 + i * 0.155, y + 0.19, s.z + 0.39), a)); }
  const m = new THREE.Mesh(mergeGeometries(raw), rawMat); m.castShadow = m.receiveShadow = true; scene.add(m);
})();
// half a crucible lying on its back, with its cut edges closed
function halfCrucible(mat) {
  const inner = [[0.018, 0], [0.024, 0.012], [0.04, 0.0215], [0.09, 0.03], [0.14, 0.036], [0.183, 0.04]], outer = CR.out.filter(([s]) => s <= 0.2), grp = new THREE.Group();
  const lathe = (t, flip) => { const g = new THREE.LatheGeometry(t.map(([s, r]) => new THREE.Vector2(r, s)), 22, Math.PI / 2, Math.PI); if (flip) { const a = g.index.array; for (let i = 0; i < a.length; i += 3) { const v = a[i]; a[i] = a[i + 1]; a[i + 1] = v; } g.computeVertexNormals(); } return g; };
  const sh = new THREE.Shape(); outer.forEach(([s, r], i) => (i ? sh.lineTo(r, s) : sh.moveTo(r, s))); inner.slice().reverse().forEach(([s, r]) => sh.lineTo(r, s)); sh.closePath();
  const f1 = new THREE.ShapeGeometry(sh), f2 = f1.clone(); f2.scale(-1, 1, 1);
  for (const g of [lathe(outer), lathe(inner, true), f1, f2]) { const m = new THREE.Mesh(g, mat); m.castShadow = m.receiveShadow = true; grp.add(m); }
  grp.rotation.x = -Math.PI / 2; const o = new THREE.Group(); o.add(grp); scene.add(o); return o;       // opens upward, the mouth toward -z
}
(() => {
  const y = groundH(OPEN.x, OPEN.z), clay = patchMat(new THREE.MeshStandardMaterial({ color: C('#a8623f'), roughness: 0.95, side: THREE.DoubleSide }), { clip: false, key: 'halfraw', color: 'diffuseColor.rgb *= (0.7 + 0.5 * bFbm(vWPos * 70.0)) * (1.0 - 0.5 * step(0.84, bNoise(vWPos * 330.0)));' });
  plankB.add(plankGeo(V3(OPEN.x - 0.33, y + 0.025, OPEN.z), V3(OPEN.x + 0.33, y + 0.025, OPEN.z), 0.36, 0.03, { seed: 5 }));
  const h = halfCrucible(clay); h.position.set(OPEN.x - 0.02, y + 0.095, OPEN.z + 0.1); h.rotation.y = 0.12;
  const at = (dx, dy, dz) => V3(dx, dy, dz).applyAxisAngle(V3(0, 1, 0), 0.12).add(h.position);
  const p = at(0, -0.012, -0.075); add(wedge(0.088, 0.036, 0.026, 0.8), wroughtMat, p.x, p.y, p.z, Math.PI / 2 + 0.12);
  for (let i = 0; i < 7; i++) { const a = at(rr(-0.022, 0.022), rr(-0.006, 0.012), -0.05 - rand() * 0.05), b = at(rr(-0.026, 0.026), rr(-0.004, 0.014), -0.14 - rand() * 0.025); stems.add(logGeo(a, b, 0.0035, 0.003, { seg: 5, rows: 1, seed: i })); }
  const l = at(0, 0.012, -0.135); for (let i = 0; i < 2; i++) { const m = add(leafG, leafMat, l.x, l.y + i * 0.004, l.z, i * 2 + 0.5); m.scale.setScalar(0.42); }
  // beside it: what goes into each one
  add(wedge(0.088, 0.036, 0.026, 0.8), wroughtMat, OPEN.x + 0.14, y + 0.054, OPEN.z + 0.08, 1.4); twigs(stems, OPEN.x + 0.2, y + 0.04, OPEN.z + 0.0, 6, 0.1, 0.004, 1.5, 0.2);
  for (const d of [0, 0.05]) { const m = add(leafG, leafMat, OPEN.x + 0.15 + d, y + 0.045 + d * 0.1, OPEN.z - 0.06, 0.4 + d * 9); m.scale.setScalar(0.7); }
  add(latheSolid([[0, 0.032], [0.03, 0.029], [0.052, 0.014], [0.056, 0.004], [0.05, 0], [0, 0]], 24), clay, OPEN.x - 0.2, y + 0.041, OPEN.z - 0.02);
})();
scene.add(stems.mesh(stemMat), plankB.mesh(new THREE.MeshStandardMaterial({ map: woodT, vertexColors: true, roughness: 0.85 })));

/* ---- the quenching bed: a slab of wet mud, a set of crucibles just drawn, one broken open, the cakes ---- */
const QU = { uHeat: { value: 0 }, uConv: { value: 1 }, uFired: { value: 1 }, uLaid: { value: 99 } }, WETU = { uWet: { value: 0.3 } };
const Q = SITES.quench, QY = gyAt(Q), CAKE = { x: Q.x - 0.02, z: Q.z + 0.62 };
const steelMat = patchMat(new THREE.MeshStandardMaterial({ color: C('#77736f'), roughness: 0.38, metalness: 0.45 }), { clip: false, key: 'steel', color: 'diffuseColor.rgb *= 0.55 + 0.6 * bFbm(vWPos * 60.0) + 0.35 * bNoise(vWPos * 260.0);' });
const cakeG = (() => {     // the shape of the crucible's pointed bottom, its top streaked from the middle outward
  const rows = [[0, 0.056], [0.008, 0.0555], [0.016, 0.056], [0.024, 0.0565], [0.0285, 0.054], [0.0275, 0.045], [0.024, 0.026], [0.018, 0.01], [0.009, 0.002], [0, 0]], g = latheSolid(rows, 40), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 0.052) { const a = Math.atan2(p.getZ(i), p.getX(i)), r = Math.hypot(p.getX(i), p.getZ(i)); p.setY(i, p.getY(i) + 0.0011 * Math.sin(a * 11 + 3 * Math.sin(a * 3)) * sstep(0, 0.02, r)); }
  g.computeVertexNormals(); return g;
})();
const cake = (x, y, z, up = 0, s = 1) => { const m = add(cakeG, steelMat, x, y, z, rand() * TAU); m.scale.setScalar(s); if (up) { m.rotation.set(0, rand() * TAU, Math.PI / 2 + 0.42); m.position.y += 0.026; } return m; };
const drawn = (() => {
  const g = new THREE.PlaneGeometry(1.3, 0.95, 44, 32), p = g.attributes.position; g.rotateX(-Math.PI / 2);       // a low, rounded bed that runs out into the ground
  for (let i = 0; i < p.count; i++) { const u = p.getX(i) / 0.65, v = p.getZ(i) / 0.475, e = Math.max(Math.abs(u), Math.abs(v)), k = e ? e / Math.pow(u ** 4 + v ** 4, 0.25) * (1 + 0.14 * fbm2(u * 1.5 + 4, v * 1.5, 2)) : 1; p.setXYZ(i, p.getX(i) * k, 0.045 - 0.1 * sstep(0.72, 1, e) + 0.012 * fbm2(u * 3, v * 2, 3), p.getZ(i) * k); } g.computeVertexNormals();
  add(g, patchMat(new THREE.MeshStandardMaterial({ color: C('#5a3626'), roughness: 0.5 }), { clip: false, key: 'mudbed', uniforms: WETU, fPars: 'uniform float uWet;', color: 'diffuseColor.rgb *= (0.6 + 0.6 * bFbm(vWPos * 9.0)) * mix(1.0, 0.6, uWet);'}), Q.x, QY + 0.015, Q.z + 0.03);
  const list = []; for (let i = 0; i < 14; i++) { const row = Math.floor(i / 7), x = Q.x - 0.45 + (i % 7) * 0.148 + rr(-0.01, 0.01), z = Q.z - 0.05 + (row ? 0.3 : 0) + rr(-0.012, 0.012); list.push(crucibleGeo(V3(x, QY + 0.09, z), V3(rr(-0.12, 0.12), 0.12, -1), { ord: i })); }
  const m = new THREE.Mesh(mergeGeometries(list), crucMat('drawn', QU, { clip: false })); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; scene.add(m); quenchLight.position.set(Q.x, QY + 0.5, Q.z); return m;
})();
pot(Q.x + 0.98, Q.z + 0.1, 1.05);
const shardG = (() => { const g = new THREE.LatheGeometry([[0.03, 0], [0.041, 0.035], [0.047, 0.07], [0.036, 0.07], [0.03, 0.035], [0.019, 0], [0.03, 0]].map(([r, y]) => new THREE.Vector2(r, y)), 6, 0, 1.7); g.translate(-0.03, -0.035, -0.03); g.scale(20, 20, 20); return g; })();
const shardMat = new THREE.MeshStandardMaterial({ roughness: 0.9, side: THREE.DoubleSide }), shardColor = (c) => c.set('#3a3430').lerp(C(rand() < 0.35 ? '#a0603f' : '#6e645b'), rand());
(() => {
  const y = groundH(CAKE.x, CAKE.z), black = patchMat(new THREE.MeshStandardMaterial({ color: C('#2b2725'), roughness: 0.8, side: THREE.DoubleSide }), { clip: false, key: 'halfburnt', color: 'diffuseColor.rgb *= 0.6 + 0.8 * bFbm(vWPos * 80.0) + 1.2 * step(0.9, bNoise(vWPos * 300.0));' });
  flatStone(CAKE.x, CAKE.z, 0.3, 0.1, 0.2, 31, 0.1); const ty = y + 0.1;
  const h = halfCrucible(black); h.position.set(CAKE.x - 0.12, ty + 0.055, CAKE.z + 0.1); h.rotation.y = 0.35;
  const c = add(cakeG, steelMat, 0, 0, 0), o = V3(0, -0.006, -0.018).applyAxisAngle(V3(0, 1, 0), 0.35).add(h.position); c.rotation.set(-Math.PI / 2, 0, 0.35); c.position.copy(o); c.scale.setScalar(0.92);
  cake(CAKE.x + 0.06, ty, CAKE.z + 0.03, 1); cake(CAKE.x + 0.14, ty, CAKE.z - 0.04, 1); cake(CAKE.x + 0.15, ty, CAKE.z + 0.07);
  scene.add(scatterOn(new THREE.InstancedMesh(shardG, shardMat, 26), 26, () => 0.01, 0.42, 0.025, 0.048, 1, shardColor, V3(CAKE.x + 0.1, y, CAKE.z + 0.12)));
  basket(Q.x - 0.62, Q.z + 0.72, { size: 0.8 }); for (let i = 0; i < 13; i++) { const a = i * 2.4, r = 0.026 * Math.sqrt(i); cake(Q.x - 0.62 + Math.cos(a) * r, groundH(Q.x - 0.62, Q.z + 0.72) + 0.03 + (i > 7 ? 0.045 : 0.012), Q.z + 0.72 + Math.sin(a) * r, 1); }
})();
heap(SITES.dump, [[0, 1.15], [0.6, 1.02], [1.3, 0.62], [1.95, 0.2], [2.3, 0]], '#3a322d', { n: 2600, g: shardG, mat: shardMat, size: [0.05, 0.11], sy: 1, colorFn: shardColor, rim: 0.5, squash: 0.8 });

/* ---- the smith's hearth, anvil, tools and finished pieces ---- */
const BLADE = V3(), FG = SITES.forge, FY0 = gyAt(FG), AN = { ...SITES.anvil, top: 0, gy: gyAt(SITES.anvil) };
const makeHammer = () => {
  const g = new THREE.Group(), h = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.016, 0.38, 8), woodMat), head = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.048, 0.048), ironMat);
  h.position.y = 0.19; head.position.y = 0.37; h.castShadow = head.castShadow = true; g.add(h, head); scene.add(g); return g;
};
const makeTongs = () => {
  const g = new THREE.Group(); for (const s of [-1, 1]) { const a = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V3(s * 0.035, 0, -0.5), V3(s * 0.02, 0, -0.2), V3(0, s * 0.004, -0.1), V3(-s * 0.03, 0, -0.05), V3(-s * 0.02, 0, 0.02)]), 24, 0.0065, 6), ironMat); a.castShadow = true; g.add(a); } scene.add(g); return g;
};
(() => {
  const ringG = latheSolid([[0.3, 0.05], [0.34, 0.2], [0.42, 0.22], [0.5, 0.13], [0.55, -0.05], [0.3, -0.05], [0.3, 0.05]], 48); jitter(ringG, 0.03, 3);
  add(ringG, patchMat(new THREE.MeshStandardMaterial({ color: C('#7d4c36'), roughness: 1 }), { ...CLAY_TRI, clip: false, key: 'hearth', color: 'diffuseColor.rgb *= mix(0.5, 1.15, triD(vWPos, vWN, 2.2)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05), 0.75 * smoothstep(0.42, 0.3, length(vWPos.xz - vec2(' + f4(FG.x) + ', ' + f4(FG.z) + '))));', normal: bumpN(2.2, 1.4) }), FG.x, FY0, FG.z);
  const n = 230, m = new THREE.InstancedMesh(lump(1, 0.35, 24), patchMat(new THREE.MeshStandardMaterial({ color: C('#1b1917'), roughness: 0.7, flatShading: true }), { clip: false, key: 'forgecoal', emissive: `{ float d = length(vWPos.xz - vec2(${f4(FG.x)}, ${f4(FG.z)})), h = smoothstep(0.3, 0.03, d) * (0.65 + 0.5 * bNoise(vWPos * 24.0 + vec3(0.0, uTime * 0.8, 0.0))); totalEmissiveRadiance += heatRamp(h * 0.85) * h * h * 1.7; }` }), n);
  scene.add(scatterOn(m, n, (r) => 0.1 + 0.07 * (1 - r / 0.31), 0.3, 0.018, 0.036, 0.85, (c) => c.setScalar(rr(0.6, 1.4)), V3(FG.x, FY0, FG.z))); forgeLight.position.set(FG.x, FY0 + 0.45, FG.z);
  AN.top = flatStone(AN.x, AN.z, 0.27, 0.36, 0.24, 33, 0.2);
  add(new THREE.BoxGeometry(0.17, 0.09, 0.13), ironMat, AN.x, AN.top + 0.035, AN.z, 0.2); AN.top += 0.08;
  // bars drawn from cakes, and a blade etched to show its pattern, on a plank
  const px = AN.x - 1.0, pz = AN.z + 0.25, py = groundH(px, pz), b = new Batch(); b.add(plankGeo(V3(px - 0.42, py + 0.03, pz + 0.12), V3(px + 0.42, py + 0.03, pz - 0.12), 0.3, 0.035, { seed: 3 })); scene.add(b.mesh(new THREE.MeshStandardMaterial({ map: woodT, vertexColors: true, roughness: 0.85 })));
  for (let i = 0; i < 4; i++) add(jitter(new THREE.BoxGeometry(0.2 + i * 0.012, 0.013, 0.02, 8, 1, 1), 0.002, 15), steelMat, px - 0.22 + i * 0.02, py + 0.056, pz - 0.02 + i * 0.034, 0.28);
  const s = new THREE.Shape(); s.moveTo(-0.2, -0.014); s.lineTo(0.13, -0.016); s.quadraticCurveTo(0.2, -0.012, 0.235, 0.012); s.lineTo(-0.2, 0.014); s.closePath();
  const bg = new THREE.ExtrudeGeometry(s, { depth: 0.003, bevelEnabled: true, bevelSize: 0.002, bevelThickness: 0.0015, bevelSegments: 2, curveSegments: 16 }); bg.rotateX(-Math.PI / 2);
  const blade = add(bg, patchMat(new THREE.MeshStandardMaterial({ color: C('#a6a9ac'), roughness: 0.3, metalness: 0.35 }), { clip: false, key: 'blade', color: '{ vec2 p = vLPos.xz * vec2(70.0, 230.0); float w = bFbm(vec3(p * 0.6, 2.0)), l = 0.5 + 0.5 * sin((p.y + 9.0 * w) * 3.2 + 4.0 * bNoise(vec3(p * 1.7, 5.0))); diffuseColor.rgb *= mix(0.5, 1.2, smoothstep(0.25, 0.8, l)); }' }), px + 0.14, py + 0.051, pz + 0.045, 0.28);
  BLADE.copy(blade.position); const tang = add(new THREE.CylinderGeometry(0.013, 0.015, 0.13, 10), darkWoodMat, px + 0.14 - Math.cos(0.28) * 0.25, py + 0.062, pz + 0.045 + Math.sin(0.28) * 0.25); tang.rotation.set(0, 0.28, Math.PI / 2, 'YXZ');
  pot(FG.x + 0.95, FG.z + 0.35, 0.95);
})();
const hammer = makeHammer(), tongs = makeTongs(), HAMMER_REST = { p: V3(AN.x + 0.34, AN.gy + 0.03, AN.z + 0.3), e: new THREE.Euler(Math.PI / 2, 0, 0.8) };
const TONGS_REST = { p: V3(FG.x - 0.72, FY0 + 0.02, FG.z + 0.25), y: 0.5 };
const WORKU = { uWork: { value: 0 } };
const work = add(new THREE.BoxGeometry(0.052, 0.046, 0.046, 6, 4, 4), patchMat(new THREE.MeshStandardMaterial({ color: C('#3a3634'), roughness: 0.6, metalness: 0.6 }), { clip: false, key: 'work', uniforms: WORKU, fPars: 'uniform float uWork;',
  emissive: '{ float h = uWork * (0.85 + 0.25 * bFbm(vWPos * 60.0)); totalEmissiveRadiance += heatRamp(h) * h * h * 2.0; }' }), 0, 0, 0);
(() => { const p = work.geometry.attributes.position; for (let i = 0; i < p.count; i++) { const v = V3().fromBufferAttribute(p, i), l = Math.pow(Math.abs(v.x / 0.026) ** 4 + Math.abs(v.y / 0.023) ** 4 + Math.abs(v.z / 0.023) ** 4, -0.25); p.setXYZ(i, v.x * lerp(1, l, 0.8), v.y * lerp(1, l, 0.8), v.z * lerp(1, l, 0.8)); } work.geometry.computeVertexNormals(); })();

/* =====================================================================
   Fire, smoke, steam, sparks and air
   ===================================================================== */
const flames = createFlames(scene, camera, SU.uTime), mouthU = { uPower: { value: 1 }, uBright: { value: 2 } }, forgeU = { uPower: { value: 0.5 }, uBright: { value: 1.4 } };
const flameSheets = [[0.62, 0.72, 1.3, 0], [0.5, 0.6, 4.7, 1.05], [0.46, 0.55, 8.1, -1.05]].map(([w, h, s, y]) => flames.sheet(V3(0, 0.36, 0), w, h, s, mouthU, y));
[[0.36, 0.42, 2.2, 0], [0.3, 0.34, 6.6, 1.2]].forEach(([w, h, s, y]) => flames.sheet(V3(FG.x, FY0 + 0.13, FG.z), w, h, s, forgeU, y));
const parts = (n, o) => new Particles(scene, camera, n, o), puff = { blending: THREE.NormalBlending, map: puffTex, sort: true };
const sparks = parts(220, { stretch: 0.09 }), smoke = parts(130, puff), steam = parts(150, puff), forgeSparks = parts(160, { stretch: 0.05 }), airflow = parts(240, { stretch: 0.05 });
const smokeCol = C('#6a625a'); let smokeAlpha = 0.4;
const drift = (p, d, t, hot) => {
  const k = p.age / p.life, under = p.y < HUT.ridge && Math.abs(p.z) < 2.3 && p.x > HUT.x0 - 0.7 && p.x < HUT.x1 + 0.7, lid = under ? roofY(p.z) - 0.2 - p.size * 0.12 : 99;
  if (p.y > lid) { p.y = lid; p.vz += (p.z >= -0.4 ? 0.5 : -0.4) * d; p.vy = Math.min(p.vy, 0.02); } else p.vy += ((under ? 0.4 : 0.32) - p.vy) * 0.6 * d;       // smoke gathers under the thatch and rolls out at the eaves
  if (!under) p.vx += 0.07 * d; p.vz += 0.03 * Math.sin(t * 0.6 + p.s1) * d; p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d; p.rot += p.vr * d; p.size = lerp(p.s0, p.s1, Math.sqrt(k));
  const w = Math.exp(-Math.max(p.y - 0.5, 0) * 1.8) * hot * 0.4; p.r = lerp(smokeCol.r, 0.6, w); p.g = lerp(smokeCol.g, 0.3, w); p.b = lerp(smokeCol.b, 0.14, w); p.a = smokeAlpha * sstep(0, 0.12, k) * (1 - sstep(0.5, 1, k));
};
function updateEffects(dt, cut) {
  const t = SU.uTime.value, fire = S.fire, bl = S.blastS, top = lerp(0.12, 0.48, S.heap);
  sparks.rate((4 + 42 * bl * bl) * fire, dt, () => { const a = rand() * TAU, r = Math.sqrt(rand()) * 0.22; return { x: Math.cos(a) * r, y: top, z: Math.sin(a) * r, vx: rr(-0.5, 0.5), vy: rr(1.0, 2.4) * (0.7 + 0.5 * bl), vz: rr(-0.4, 0.6), life: rr(0.5, 1.5), size: rr(0.007, 0.015), seed: rand() * 50 }; });
  sparks.step(dt, (p, d) => { p.vy += (-1.8 + 2.4 * Math.exp(-p.age * 1.8)) * d; const k = 1 - 0.8 * d; p.vx *= k; p.vy *= k; p.vz *= k; p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d; sparkColor(p, 1); p.a = 0.65 + 0.35 * Math.sin(p.age * 38 + p.seed); return p.y > 0 && p.y < roofY(p.z) - 0.15; });
  const mk = (x, y, z, s) => ({ x: x + rr(-0.12, 0.12), y, z: z + rr(-0.12, 0.12), vx: rr(-0.05, 0.08), vy: rr(0.35, 0.6), vz: rr(-0.03, 0.09), life: rr(6, 9), size: 0.2, s0: s, s1: s * rr(4.5, 6), rot: rand() * TAU, vr: rr(-0.3, 0.3) });
  smoke.rate(5 * (0.3 + 0.7 * fire) * (1 - 0.65 * cut), dt, () => (rand() < 0.75 ? mk(0, top + 0.35, 0, 0.24) : mk(FG.x, FY0 + 0.5, FG.z, 0.15)));
  smoke.step(dt, (p, d) => drift(p, d, t, fire));
  steam.step(dt, (p, d) => { const k = p.age / p.life; p.vy += (0.35 - p.vy) * 0.8 * d; p.vx += 0.1 * d; p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d; p.rot += p.vr * d; p.size = lerp(p.s0, p.s1, Math.sqrt(k)); const c = 0.5 + 0.35 * todCur.fillI + 0.12 * todCur.sunI; p.r = p.g = p.b = Math.min(0.9, c * 0.75); p.a = 0.13 * sstep(0, 0.1, k) * (1 - sstep(0.35, 1, k)); });
  forgeSparks.step(dt, (p, d) => { p.vy -= 6 * d; p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d; if (p.y < AN.gy + 0.01) { p.y = AN.gy + 0.01; p.vy *= -0.3; p.vx *= 0.5; p.vz *= 0.5; } sparkColor(p, 0.8); p.a = 1; });
  // the air: blue down the tube into the fireplace, gold up between the crucibles
  if (cut > 0.6) airflow.rate(30 * fire, dt, () => ({ x: TUY.a.x + 0.02, y: TUY.a.y - 0.007 + rr(-0.01, 0.01), z: rr(-0.012, -0.002), vx: 0, vy: 0, vz: 0, life: 7, size: 0.0085, wob: rand() * 10, up: rand() }));
  airflow.step(dt, (p, d) => {
    if (p.x < TUY.b.x && !p.in) { const L = 0.75 * (0.55 + 0.75 * bl); p.vx = L * 0.933; p.vy = -L * 0.359; p.r = 0.4; p.g = 0.75; p.b = 2.2; p.a = 0.9; }
    else {
      if (!p.in) { p.in = true; p.vx = rr(0.15, 0.45); p.vy = rr(-0.12, 0.12); p.vz = -rr(0, 0.06); }
      p.vy += (0.3 - p.vy) * 1.6 * d; p.vx += (Math.sin(t * 2 + p.wob + p.y * 12) * 0.5 - p.vx * 1.6) * d; const R = p.y < 0 ? fireR(p.y) - 0.02 : 0.2 + 0.55 * p.y, r = Math.hypot(p.x, p.z); if (r > R) { p.x *= R / r; p.z *= R / r; p.vx *= -0.3; }
      p.z = Math.min(p.z, -0.002); p.r = 1.5; p.g = 0.75; p.b = 0.22; p.a = 0.6 * (1 - sstep(0.4, 0.75, p.y)); if (p.y > 0.75) return false;
    }
    p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d; p.a *= sstep(0.4, 0.7, cut);
  });
}
const steamBurst = (n, x, z, w) => { for (let i = 0; i < n; i++) steam.emit({ x: x + rr(-w, w), y: QY + 0.12, z: z + rr(-0.25, 0.25), vx: rr(-0.1, 0.15), vy: rr(0.5, 1.3), vz: rr(-0.1, 0.1), life: rr(1.8, 4), size: 0.1, s0: rr(0.08, 0.16), s1: rr(0.7, 1.3), rot: rand() * TAU, vr: rr(-0.5, 0.5) }); };

/* =====================================================================
   Content
   ===================================================================== */
const PARTS = {
  hut: { name: 'Workshop hut', keepCut: true, at: [-2.2, roofY(-1.0) + 0.3, -1.0], cam: { p: [-3.4, 2.5, 7.4], t: [-0.9, 1.1, 0] },
    text: ['Buchanan drew the steel furnace inside a mud-walled hut. Two walls of such a building were dug up at Ghattihosahalli.', 'No roof or front survived, so the thatch, the posts and the open side facing you are our reconstruction. The open side also lets you see in.'] },
  arch: { name: 'Arch of crucibles', cut: true, at: [-0.16, 0.36, 0], cam: { p: [0.35, 0.75, 1.55], t: [0, 0.12, 0] },
    text: ['Fifteen crucibles leaned together over the mouth of the fireplace, pointed ends inward: one row round the rim, a second row resting on it, and a single crucible closing the top.', 'Fourteen held iron. The rows of nine and five are our reading of the drawing; Buchanan gives only the total.'] },
  stoker: { name: 'Stoking crucible', cut: true, at: [0.4, 0.1, 0], cam: { p: [1.0, 0.6, 1.2], t: [0.2, 0.08, 0] },
    text: ['An empty crucible, laid flat on the side facing away from the bellows. It was a door: the man tending the fire pulled it out whenever he wanted to feed charcoal in underneath.'] },
  screen: { name: 'Mud screen', at: [-0.5, 1.32, 0.45], cam: { p: [1.7, 1.55, 3.0], t: [-0.5, 0.6, 0] },
    text: ['A wall about five feet high between the bellows and the fire. It shielded the bellows worker from the glare and the sparks. The blast passes under it through a clay tube.'] },
  bellows: { name: 'Bullock-hide bellows', at: [-2.0, 1.15, 0.36], cam: { p: [-2.0, 1.75, 3.1], t: [-1.65, 0.55, 0.1] },
    text: ['Each bellows is a whole bullock’s hide, resting on a sloping bank of earth. The worker put an arm through a leather ring to lift and press it, opening and closing the mouth with each stroke.', 'Two hides worked in turn keep the air flowing almost without a break.'] },
  tuyere: { name: 'Blast pipe', cut: true, at: [-0.72, 0.02, 0], cam: { p: [-0.35, 0.45, 1.5], t: [-0.45, -0.08, 0] },
    text: ['A tube of fired clay that takes the wind of both bellows under the screen and into the fireplace, just below the crucibles. Broken pipes like this turn up in large numbers in the waste heaps.'] },
  ashpit: { name: 'Ash pit', at: [0.25, 0.1, DIG.z1 + 0.4], cam: { p: [2.3, 2.0, -5.4], t: [0, -0.35, -2.4] },
    text: ['The foot of the fireplace opens into a channel that runs under the wall to this pit. A man could sit here and rake out the ashes with a long tool, well away from the heat, without stopping the fire.'] },
  charcoal: { name: 'Charcoal', at: [SITES.charcoal.x, gyAt(SITES.charcoal) + 0.72, SITES.charcoal.z], cam: { p: [5.4, 1.7, 1.2], t: [3.9, 0.3, -1.5] },
    text: ['Any local tree would do, Buchanan was told, except the banyan and one other. The furnace ran day and night, so it needed a great deal.'] },
  iron: { name: 'Wrought iron', at: [SITES.iron.x - 0.1, gyAt(SITES.iron) + 0.32, SITES.iron.z], cam: { p: [0.75, 1.0, 5.85], t: [0.05, 0.12, 4.3] },
    text: ['Iron smelted in a bloomery and hammered into wedge-shaped bars. It holds almost no carbon, so it is tough but too soft for a lasting edge. Each wedge was cut in three, one piece for each crucible.'] },
  avaram: { name: 'Avaram stems', at: [SITES.iron.x + 0.68, gyAt(SITES.iron) + 0.16, SITES.iron.z + 0.05], cam: { p: [1.25, 0.9, 5.5], t: [0.6, 0.05, 4.2] },
    text: ['Dry stems of avaram (<i>Senna auriculata</i>), the yellow-flowered shrub growing all round the site. A small bundle and two green leaves went into every crucible.', 'Heated without air, they char and give off carbon-rich gas. That gas carries carbon into the iron far better than solid charcoal can.'] },
  clay: { name: 'Clay and rice husk', flip: true, at: [SITES.clay.x - 0.15, gyAt(SITES.clay) + 0.36, SITES.clay.z - 0.75], cam: { p: [-3.3, 1.3, 6.2], t: [-2.8, 0.15, 3.8] },
    text: ['Ordinary red clay, the kind used for cooking pots, mixed with a lot of rice husk. In the fire the husk turns to carbon and strips oxygen from the iron oxide in the clay. That stops the oxide acting as a flux, so a plain clay survives heat that should melt it.'] },
  drying: { name: 'Crucibles drying', at: [SITES.clay.x + 0.35, gyAt(SITES.clay) + 0.42, SITES.clay.z + 0.4], cam: { p: [-1.7, 1.05, 5.75], t: [-2.4, 0.2, 4.25] },
    text: ['Pointed clay cups about 20 cm long. They were dried hard but never fired before use. The back row waits to be filled; the front row is charged and sealed with a cap of clay.'] },
  open: { name: 'A crucible cut open', at: [OPEN.x, groundH(OPEN.x, OPEN.z) + 0.16, OPEN.z], cam: { p: [OPEN.x + 0.32, 0.72, OPEN.z + 0.75], t: [OPEN.x + 0.02, 0.06, OPEN.z] },
    text: ['Sliced lengthwise to show the charge: a piece of wrought iron at the pointed end, chopped avaram stems above it, and two green leaves on top. The cap was then sealed on with wet clay.'] },
  quench: { name: 'Quenching bed', at: [Q.x + 0.3, QY + 0.3, Q.z - 0.1], cam: { p: [4.3, 1.45, 3.1], t: [3.1, 0.1, 1.45] },
    text: ['A layer of wet mud. The glowing crucibles were pulled out, set down here in rows, and water was poured over them.'] },
  cakes: { name: 'Steel cakes', at: [CAKE.x + 0.1, groundH(CAKE.x, CAKE.z) + 0.24, CAKE.z], cam: { p: [CAKE.x + 0.35, 0.78, CAKE.z + 0.9], t: [CAKE.x - 0.02, 0.1, CAKE.z] },
    text: ['Each cake keeps the shape of the crucible’s pointed bottom. A smooth top streaked outward from the middle showed that the steel had melted right through. A honeycombed one had not.', 'Buchanan’s weighed about 280 g; those from Ghattihosahalli about 370 g.'] },
  forge: { name: 'Forge hearth', at: [FG.x, FY0 + 0.45, FG.z], cam: { p: [5.5, 1.5, 5.8], t: [4.0, 0.3, 4.1] },
    text: ['A small charcoal fire where cakes were held for hours, just below melting, before being forged. This softened them and burned a little carbon out of the skin.'] },
  blade: { name: 'Watered blade', near: 3.4, at: [BLADE.x + 0.08, BLADE.y + 0.05, BLADE.z], cam: { p: [BLADE.x + 0.12, BLADE.y + 0.55, BLADE.z + 0.5], t: [BLADE.x, BLADE.y, BLADE.z] },
    text: ['Forged from a single cake, polished, then etched with a mild acid. The pattern is in the steel itself: bands of hard iron carbide that stay bright while the metal around them darkens.', 'Blades with this pattern were best known from Persia and the Middle East, often made from Indian steel.'] },
  dump: { name: 'Broken crucibles', at: [SITES.dump.x, gyAt(SITES.dump) + 1.35, SITES.dump.z], cam: { p: [-4.2, 2.1, 2.6], t: [-7.0, 0.5, -2.4] },
    text: ['A crucible was used once, then smashed to free the steel. The waste bank at Ghattihosahalli is about 250 m long and 3 to 6 m high: more than 15,000 cubic metres of slag, ash and broken pots.'] },
};
const ZONES = [
  { from: [0.05, 0.27], at: [0.44, 0.44], name: 'Crucibles', t: 'over 1,400 °C' },
  { from: [0.05, -0.3], at: [0.44, -0.28], name: 'Fire', t: 'hottest at the blast' },
  { from: [0.05, -0.85], at: [0.44, -0.8], name: 'Ash', t: 'falls to the ash channel' },
];
const CHEM = [
  ['C + O₂ → CO₂', 'at the blast'], ['CO₂ + C → 2 CO', 'in hot charcoal'], ['wood, leaves → C + CO + H₂', 'charring in the crucible'], ['2 CO → C (in iron) + CO₂', 'carbon enters the iron'], ['Fe + ~1.5% C → liquid steel', 'above 1,400 °C'],
];
const STAGES = [
  { id: 'overview', kicker: 'Overview', title: 'The steelmakers’ hut', cam: { p: [3.7, 2.6, 9.6], t: [0.55, 0.75, 0.9] }, state: {},
    body: ['Bloomery iron is soft, and cast iron is brittle. Steel, with a carbon content in between, was hard to make evenly. Smiths in south India solved it by sealing iron and plant matter in small clay crucibles and heating them until the iron melted. The result was wootz, one of the finest steels of the ancient world.',
      'Finds at Kodumanal in Tamil Nadu suggest it was being made there by about the 3rd century BCE. No furnace of that age survives well enough to rebuild, so this one follows drawings made in 1800 in Karnataka, where the craft was still alive.'],
    facts: [['0.8–1.5%', 'carbon in the finished steel'], ['14', 'crucibles of iron in each firing'], ['4 hours', 'under the blast'], ['~280 g', 'of steel from each crucible']],
    note: 'Follow the steps with the arrows below, or click any label.' },
  { id: 'iron', kicker: 'Step 1 of 8', title: 'Starting with iron', cam: { p: [1.35, 1.05, 5.95], t: [0.12, 0.12, 4.25] }, state: {},
    body: ['The process starts with finished metal, not ore. Bloomeries nearby smelted iron and hammered it into small wedges.', 'Each wedge was cut into three. One piece, a few hundred grams, was the charge for one crucible. Beside it lie the other ingredients: dry stems of the avaram shrub and a few large green leaves.'],
    facts: [['⅓ wedge', 'of iron in each crucible'], ['2 leaves', 'and a little avaram stem with it']] },
  { id: 'charge', kicker: 'Step 2 of 8', title: 'Packing the crucibles', cam: { p: [-1.2, 0.95, 5.85], t: [-1.95, 0.12, 4.5] }, state: {},
    body: ['The crucibles were shaped by hand from red clay and rice husk, then dried but not fired. In went the iron, the chopped stems and two leaves. A cap of clay was pressed on and the join sealed.', 'The seal matters. It keeps air out, so the carbon from the plants goes into the iron instead of burning away. The porous walls still let the pressure of the gases escape.'],
    facts: [['~20 cm', 'length of a crucible'], ['One use', 'each was broken to free the steel']] },
  { id: 'arch', kicker: 'Step 3 of 8', title: 'Building the arch', cam: { p: [0.3, 1.2, 1.7], t: [0.03, 0.12, 0] }, state: { heap: 0, fire: 0.32, bellows: false, conv: 0, cold: true, build: true },
    body: ['The furnace is a round pit in the floor, about 46 cm across and twice as deep, filled with charcoal.', 'The crucibles were leaned over its mouth, pointed ends inward: a row round the rim, a second row on top of it, and one crucible to close the middle. They make a small dome that holds itself up. One in the outer row is empty and lies flat, so it can be pulled out to feed the fire.'],
    facts: [['15', 'crucibles in the arch, one of them empty'], ['1 cubit', 'width of the fireplace, about 46 cm']] },
  { id: 'blast', kicker: 'Step 4 of 8', title: 'Four hours of blast', cam: { p: [0.35, 1.7, 4.2], t: [-0.75, 0.55, 0.05] }, state: { conv: 0.6 },
    body: ['More charcoal was heaped over the arch until it disappeared. Then the bellows started and did not stop for about four hours.', 'Two bullock hides, pressed in turn, push air through a clay tube under the mud screen. The screen keeps heat and sparks off the men at the bellows. When one set was done a new arch was built, and the work went on day and night.'],
    facts: [['2 hides', 'worked in turn'], ['5 sets', 'of 14 crucibles in a day and night']] },
  { id: 'inside', kicker: 'Step 5 of 8', title: 'Inside the crucibles', cam: { p: [0.38, 0.5, 1.75], t: [0.16, 0.0, 0] }, state: { cut: true, conv: 'run' },
    body: ['First the stems and leaves char and fill the crucible with carbon monoxide. The gas passes carbon to the surface of the iron.', 'Carbon lowers iron’s melting point. Pure iron melts at 1,538 °C, but the carbon-rich skin gives way at around 1,400 °C, and the liquid soaks up more carbon and eats into the solid core. In the end a pool of steel fills the pointed end, under a thin skin of slag.'],
    chem: true, note: 'Watch the iron melt from the outside in. Blue tracers follow the air from the bellows; gold ones follow the hot gas rising past the crucibles.' },
  { id: 'quench', kicker: 'Step 6 of 8', title: 'Out of the fire', cam: { p: [4.45, 1.3, 3.1], t: [3.1, 0.18, 1.35] }, state: { heap: 0, laid: 0, fire: 0.55, bellows: false, quench: true, conv: 0 },
    body: ['The crucibles were drawn from the fire and laid in rows on wet mud. Accounts of the Mysore process describe water being poured over them while they still glowed.', 'Practice varied. Further south, in Salem and Arcot, they were left to cool on their own. Cooling matters to the steel: the slower it is, the coarser the carbide crystals that grow in it.'],
    facts: [['Water', 'in Mysore'], ['Slow cooling', 'in Tamil Nadu']] },
  { id: 'cakes', kicker: 'Step 7 of 8', title: 'Breaking out the steel', cam: { p: [CAKE.x + 0.36, 0.62, CAKE.z + 0.72], t: [CAKE.x, 0.11, CAKE.z] }, state: { heap: 0.4, fire: 0.7, conv: 0 },
    body: ['Each crucible was smashed, leaving a cake of steel cast in the shape of its pointed end. Slag that would have stayed trapped in bloomery iron had floated off, so the metal was clean and even throughout.', 'The smiths could read the result. A smooth, streaked top meant the iron had melted fully. If the lump still looked like the piece that went in, it had failed.'],
    facts: [['~6 cm', 'height of a cake'], ['No slag', 'threads, unlike wrought iron']] },
  { id: 'forge', kicker: 'Step 8 of 8', title: 'Forging the cakes', cam: { p: [2.1, 1.35, 6.75], t: [3.25, 0.4, 4.75] }, state: { forge: true },
    body: ['Steel this rich in carbon is difficult to forge. Too hot and it crumbles, too cold and it cracks. Modern tests put the safe range at roughly 650 to 850 °C, a dull to cherry red, far cooler than wrought iron is worked.', 'So the cakes were first held in a charcoal fire for hours, then drawn out with many light blows into small bars, and the bars into blades and tools.'],
    facts: [['650–850 °C', 'the narrow forging range'], ['Hours', 'of heating before the first blow']] },
  { id: 'legacy', kicker: 'Afterwards', title: 'What wootz left behind', cam: { p: [BLADE.x + 0.12, BLADE.y + 0.5, BLADE.z + 0.46], t: [BLADE.x - 0.05, BLADE.y - 0.02, BLADE.z] }, state: { fire: 0.6 },
    body: ['South Indian and Sri Lankan steel was traded west for more than a thousand years. Smiths in Persia and the Middle East forged it into the patterned blades Europeans called Damascus steel.', 'Around 1800, samples reached Britain. Attempts to copy them occupied Michael Faraday among others, and helped start the scientific study of alloys. In India the craft faded as cheap factory steel arrived.'],
    facts: [['1679', 'Tavernier describes the trade from Golconda to Persia'], ['1800', 'Buchanan records the process shown here']] },
];

/* =====================================================================
   Labels, state and steps
   ===================================================================== */
const labels = createLabels({ scene, camera, cutPlane, parts: PARTS, onPick: (k) => ui.showPart(k), isOn: () => S.labels, occluders: [wallL, wallR, wallB, screenW, bank, ...roofs], far: 15, insideFar: 4.2, cutMargin: 0.03, clipMargin: 0.1, hidMargin: 0.12 });
ZONES.forEach((z) => labels.addZone(z, V3(...z.from, 0.004), V3(...z.at, 0.004), 0.008));
const S = { stage: 0, cut: 0, cutT: 0, fire: 1, fireT: 1, bellows: true, labels: true, paused: false, blastS: 0, stroke: 0, heap: 1, heapT: 1, convRun: false, build: false, quench: false, qT: 0, forge: false, fT: 0, flat: 0, workHeat: 0.6, struck: false };
const ui = createStoryUI({ stages: STAGES, parts: PARTS, chem: CHEM, S, flyTo, jump: flights.jump, canvas: renderer.domElement, partKicker: 'Part of the site', flight: 2.0, onStage: (i, st, s) => {
  S.fireT = s.fire ?? 1; S.bellows = s.bellows ?? true; S.heapT = s.heap ?? 1; S.build = !!s.build; S.quench = !!s.quench; S.qT = 0; S.forge = !!s.forge; S.fT = 0; S.flat = 0; S.poured = 0;
  S.convRun = s.conv === 'run'; ARCHU.uConv.value = S.convRun ? 0 : s.conv ?? 0.6; S.archHot = s.cold ? 0.0 : 0.9; if (s.cold || S.convRun) ARCHU.uHeat.value = s.cold ? 0 : 0.35; ARCHU.uFired.value = s.cold ? 0 : 1;
  if (S.build) ARCHU.uLaid.value = 0; else ARCHU.uLaid.value = s.laid ?? 20;
} });
const { goStage, setCut, setPause } = ui;

function updateWork(dt) {
  // the arch: crucibles laid one after another, or heating and melting
  if (S.build) ARCHU.uLaid.value = Math.min(20, ARCHU.uLaid.value + dt * 2.2);
  const U = ARCHU; U.uHeat.value += ((S.archHot * (0.45 + 0.55 * S.fire)) - U.uHeat.value) * Math.min(1, dt * 0.5);
  if (S.convRun && S.cut > 0.6) U.uConv.value = Math.min(1, U.uConv.value + dt / 26);
  // drawn from the fire, then doused twice
  if (S.quench) {
    S.qT += dt; const t = S.qT; if (S.poured < 1 && t > 3.2) { S.poured = 1; steamBurst(38, Q.x - 0.25, Q.z, 0.3); } if (S.poured < 2 && t > 5) { S.poured = 2; steamBurst(38, Q.x + 0.25, Q.z, 0.3); }
    if (t > 3.2 && t < 12) steam.rate(16 * (1 - (t - 3.2) / 9), dt, () => ({ x: Q.x + rr(-0.5, 0.5), y: QY + 0.12, z: Q.z + rr(-0.25, 0.3), vx: 0.05, vy: rr(0.3, 0.6), vz: 0, life: rr(1.5, 3), size: 0.1, s0: 0.08, s1: rr(0.5, 0.9), rot: rand() * TAU, vr: rr(-0.4, 0.4) }));
    QU.uHeat.value = t < 3.2 ? 0.7 - 0.02 * t : 0.64 * Math.exp(-(t - 3.2) / 2.6); WETU.uWet.value = lerp(0.3, 1, sstep(3, 5.5, t));
  } else { QU.uHeat.value *= Math.exp(-dt * 1.2); WETU.uWet.value += (0.3 - WETU.uWet.value) * Math.min(1, dt * 0.3); }
  quenchLight.intensity = 6 * QU.uHeat.value ** 2;
  updateForge(dt);
}
/* ---- a cake heated in the hearth, carried to the anvil and drawn out with light blows ---- */
const WORK_AT = V3(AN.x, AN.top + 0.022, AN.z), TDIR = V3(-0.78, -0.05, 0.62).normalize(), IN_FIRE = V3(FG.x, FY0 + 0.185, FG.z), PERIOD = 0.8, CYCLE = 22;
const placeTongs = (p, d) => { tongs.quaternion.setFromUnitVectors(V3(0, 0, 1), d); tongs.position.copy(p).addScaledVector(d, -0.03); };
function updateForge(dt) {
  S.struck = false;
  if (S.forge) {
    S.fT += dt; const t = S.fT % CYCLE, HOT = 0.47;       // cherry red, no hotter
    const carry = t < 2 ? 0 : t < 3.4 ? easeIO((t - 2) / 1.4) : t < 17.5 ? 1 : t < 19 ? 1 - easeIO((t - 17.5) / 1.5) : 0, p = V3().lerpVectors(IN_FIRE, WORK_AT, carry); p.y += 0.3 * Math.sin(Math.PI * carry);
    S.workHeat = t < 2 || t > 19 ? Math.min(HOT, S.workHeat + dt * 0.1) : Math.max(0.3, S.workHeat - dt * 0.012);
    const from = V3(0.72, -0.12, 0.68).normalize().negate(); placeTongs(p, V3().lerpVectors(from, V3(0.9, -0.08, -0.42).normalize().negate(), carry).normalize());
    const hit = t > 4.2 && t < 17.2, ph = (t % PERIOD) / PERIOD, grip = V3(WORK_AT.x - 0.22, WORK_AT.y + 0.03, WORK_AT.z + 0.3), dir = V3().subVectors(WORK_AT, grip).setY(0).normalize(), a = hit ? (ph < 0.55 ? lerp(0.12, 0.95, easeIO(ph / 0.55)) : ph < 0.72 ? lerp(0.95, 0, ((ph - 0.55) / 0.17) ** 2) : lerp(0, 0.12, (ph - 0.72) / 0.28)) : 0.12;
    if (hit) {
      hammer.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(V3(0, -Math.cos(a), 0).addScaledVector(dir, Math.sin(a)), dir.clone().multiplyScalar(Math.cos(a)).setY(Math.sin(a)), V3().crossVectors(V3(0, -Math.cos(a), 0).addScaledVector(dir, Math.sin(a)), dir.clone().multiplyScalar(Math.cos(a)).setY(Math.sin(a))))); hammer.position.copy(grip).add(V3(0, 0.055, 0));
      const now = ph >= 0.72 && ph < 0.86; if (now && !S.down) { S.struck = true; S.flat = Math.min(1, S.flat + 0.035); for (let i = 0; i < 7; i++) { const b = rand() * TAU, v = rr(0.4, 1.3); forgeSparks.emit({ x: WORK_AT.x, y: WORK_AT.y + 0.02, z: WORK_AT.z, vx: Math.cos(b) * v, vy: rr(0.3, 1.1), vz: Math.sin(b) * v, life: rr(0.25, 0.6), size: rr(0.004, 0.009) }); } } S.down = now;
    } else { hammer.position.copy(HAMMER_REST.p); hammer.rotation.copy(HAMMER_REST.e); }
    const f = S.flat; work.scale.set(1 + 1.7 * f, 1 - 0.45 * f, 1 - 0.3 * f); work.position.copy(p); work.position.y -= 0.01 * f * carry; work.rotation.y = 0.5; work.visible = true;
  } else { hammer.position.copy(HAMMER_REST.p); hammer.rotation.copy(HAMMER_REST.e); tongs.position.copy(TONGS_REST.p); tongs.rotation.set(0, TONGS_REST.y, 0); work.position.copy(IN_FIRE); work.scale.setScalar(1); S.workHeat = 0.47; }
  WORKU.uWork.value = S.workHeat;
}

/* ---- time of day ---- */
const TOD = {
  day: { top: '#3f78bd', mid: '#9dbdd4', hor: '#ebe3cd', ground: '#5b4632', sunCol: '#ffeccb', sunI: 3.0, sunDir: [0.52, 0.66, 0.6], sunSize: 0.6, stars: 0, hemiSky: '#c9d8e8', hemiGround: '#8a6244', hemiI: 1.15, fog: '#cdc3a8', fogD: 0.0075, exposure: 0.9, fireMul: 0.6, smoke: '#8f877d', smokeA: 0.3, cap: 0.8, bloom: 0.45, fillCol: '#fff0dc', fillI: 0.35 },
  dusk: { top: '#1c2547', mid: '#76506a', hor: '#f08a48', ground: '#2a1d16', sunCol: '#ff9c5c', sunI: 2.3, sunDir: [-0.92, 0.19, 0.3], sunSize: 1, stars: 0.2, hemiSky: '#8b90ba', hemiGround: '#5a3c28', hemiI: 1.25, fog: '#6b4a48', fogD: 0.0105, exposure: 1.1, fireMul: 1, smoke: '#54463f', smokeA: 0.36, cap: 0.42, bloom: 0.5, fillCol: '#b0b4dc', fillI: 0.8 },
  night: { top: '#03050b', mid: '#0a0f1e', hor: '#1a2036', ground: '#0a0908', sunCol: '#a9bcff', sunI: 0.4, sunDir: [0.55, 0.6, 0.4], sunSize: 0.3, stars: 1, hemiSky: '#3a4a78', hemiGround: '#20160f', hemiI: 0.85, fog: '#0d0f18', fogD: 0.012, exposure: 1.25, fireMul: 1.35, smoke: '#2f2824', smokeA: 0.4, cap: 0.26, bloom: 0.55, fillCol: '#8496d0', fillI: 0.22 },
};
const followFill = makeFillFollower(fill, camera, controls, { dist: 10, lift: 6 });
const tod = createTOD(TOD, 'day', (d) => { applyOutdoor(d, { skyU, scene, hemi, sun, fill, renderer, bloomPass, SU, sunDist: 40, sunTarget: [0.5, 0, 1] }); smokeCol.copy(d.smoke); smokeAlpha = d.smokeA; });
const todCur = tod.cur, setTOD = tod.set, viewOffset = createViewOffset(camera, ui.panel);

/* =====================================================================
   Sound
   ===================================================================== */
const AUD = createAudio({ camera, sources: ({ world, now, set, ran, sat, gain, place, hum, burst, tone, chance, crackle, chirp }) => {
  const F = { bag: [], cric: [], birdT: 2, rt: 0, poured: 0, wasIn: true };
  const BIRDS = [V3(-14, 8, -14), V3(15, 9, -12), V3(-18, 7, 9), V3(12, 8, 18)], CRICKETS = [[V3(-5.6, 0.05, 4.8), 4300], [V3(6.9, 0.05, -4), 4700], [V3(-4.6, 0.1, -5.6), 4050], [V3(6.4, 0.05, 6.2), 4480]];
  function build() {
    const amb = gain(1); amb.connect(world);
    F.wind = hum('brown', 'lowpass', 360, 0.5, amb); F.leaves = hum('pink', 'bandpass', 3600, 0.7, amb); F.cicada = hum('white', 'bandpass', 5200, 14, place(V3(-16, 6, -12), 9, world)); F.cicada2 = hum('white', 'bandpass', 4700, 14, place(V3(17, 6, -9), 9, world));
    F.fire = place(V3(0, 0.4, 0), 1.6); F.rumble = hum('brown', 'lowpass', 200, 0.7, F.fire); F.roar = hum('pink', 'bandpass', 620, 0.6, F.fire); F.jet = hum('white', 'bandpass', 1300, 0.8, place(TUY.b, 1));
    [bagA, bagB].forEach((b) => { const at = place(b.pos, 1.1); F.bag.push({ b, at, out: hum('pink', 'bandpass', 400, 0.9, at), inh: hum('white', 'bandpass', 1700, 0.7, at), k: b.k, gap: b.gap }); });
    F.forge = place(forgeLight.position, 1.2); F.forgeRoar = hum('pink', 'bandpass', 600, 0.6, F.forge); F.anvil = place(WORK_AT, 2.0); F.q = place(V3(Q.x, QY + 0.1, Q.z), 1.4); F.hiss = hum('white', 'highpass', 2600, 0.6, F.q); F.boil = hum('pink', 'bandpass', 900, 0.8, F.q); F.arch = place(V3(0, 0.2, 0), 1.2);
    F.birds = BIRDS.map((p) => place(p, 6, world)); F.cric = CRICKETS.map(([p, f]) => ({ at: place(p, 1.5, world), f, next: 0, per: ran(0.5, 0.8) }));
  }
  function bird(d) {     // a coppersmith barbet's even tonk-tonk, or a bulbul's quick phrase
    let t = now() + 0.02; if (Math.random() < 0.4) { for (let i = 0, n = 8 + Math.floor(Math.random() * 9); i < n; i++) { tone(d, { t, f0: 880, f1: 840, dur: 0.07, g: 0.12, atk: 0.006 }); t += 0.42; } return; }
    const f = ran(1900, 2900); for (let i = 0, n = 3 + Math.floor(Math.random() * 4); i < n; i++) { tone(d, { t, f0: f * ran(0.85, 1.2), f1: f * ran(0.8, 1.3), dur: ran(0.06, 0.13), g: 0.12, atk: 0.01 }); t += ran(0.1, 0.19); }
  }
  function frame(dt, rdt) {
    F.rt += rdt; const rt = F.rt, sunI = todCur.sunI, day = sat((sunI - 0.4) / 2.4), night = sat((2.2 - sunI) / 1.8), gust = 0.5 + 0.5 * Math.sin(rt * 0.21) * Math.sin(rt * 0.077 + 1.3), fire = S.fire, bl = S.blastS;
    set(F.wind.g, 0.09 + 0.13 * gust, 0.4); set(F.wind.f, 250 + 260 * gust, 0.4); set(F.leaves.g, 0.008 + 0.03 * gust * gust, 0.4);
    set(F.cicada.g, day * 0.5 * sat(Math.sin(rt * 0.13) + 0.5) * (0.75 + 0.25 * Math.sin(rt * 40)), 0.02); set(F.cicada2.g, day * 0.4 * sat(Math.sin(rt * 0.09 + 2) + 0.4) * (0.75 + 0.25 * Math.sin(rt * 34)), 0.02);
    set(F.rumble.g, fire * (0.26 + 0.33 * bl)); set(F.roar.g, fire * (0.05 + 0.14 * bl)); set(F.roar.f, 440 + 520 * bl); set(F.jet.g, fire * bl * 0.045); if (dt > 0 && chance(fire * (6 + 12 * bl), dt)) crackle(F.fire, 0.55);
    set(F.forgeRoar.g, 0.045); if (dt > 0 && chance(4, dt)) crackle(F.forge, 0.35);
    F.bag.forEach((s) => {
      const b = s.b, dk = dt > 0 ? (b.k - s.k) / dt : 0; set(s.out.g, b.blast ** 1.4 * 0.36, 0.03); set(s.out.f, 300 + 240 * b.blast, 0.03); set(s.inh.g, sat(dk * 0.9) * 0.05 * b.act, 0.04);
      if (dt > 0 && s.gap > 0.06 && b.gap <= 0.06) { tone(s.at, { f0: 88, f1: 58, dur: 0.07, g: 0.4, atk: 0.002 }); burst(s.at, { dur: 0.04, type: 'lowpass', f: 520, g: 0.32 }); } s.k = b.k; s.gap = b.gap;
    });
    const boil = S.quench && S.qT > 3.2 ? Math.exp(-(S.qT - 3.2) / 3) : 0; set(F.hiss.g, boil * 0.5, 0.05); set(F.boil.g, boil * 0.5, 0.05); if (S.quench && S.poured > F.poured) burst(F.q, { dur: 0.5, type: 'highpass', f: 1500, g: 0.5, atk: 0.03 }); F.poured = S.quench ? S.poured : 0;
    if (dt > 0 && chance(16 * boil, dt)) crackle(F.q, 0.5);
    if (S.build) { const n = Math.floor(ARCHU.uLaid.value); if (n > (F.laid ?? 0) && n <= 15) { tone(F.arch, { f0: ran(420, 520), f1: 300, dur: 0.05, g: 0.22, atk: 0.001 }); burst(F.arch, { dur: 0.03, type: 'bandpass', f: 1500, g: 0.25 }); } F.laid = n; }
    if (S.struck) { const d = F.anvil, t = now(); tone(d, { t, f0: 210, f1: 95, dur: 0.07, g: 0.45, atk: 0.001 }); burst(d, { t, dur: 0.02, type: 'lowpass', f: 3000, g: 0.6, atk: 0.0005 }); [[1180, 0.2], [2630, 0.15], [4120, 0.09], [6050, 0.05]].forEach(([f, a]) => tone(d, { t, f0: f * ran(0.99, 1.01), dur: 0.34, g: a * 0.6, atk: 0.001 })); }
    if (day > 0.05) { F.birdT -= rdt; if (F.birdT < 0) { bird(F.birds[Math.floor(Math.random() * 4)]); F.birdT = ran(2, 7) / (0.3 + day); } }
    const ct = now(); F.cric.forEach((c) => { if (c.next < ct) c.next = ct + ran(0, 0.4); if (night < 0.03) return; while (c.next < ct + 0.15) { chirp(c.at, c.next, c.f, 0.085 * night, 3 + (Math.random() < 0.3)); c.next += c.per * ran(0.95, 1.05); } });
  }
  return { build, frame };
} });
window.crucibleIndia = { AUD, camera, controls, goStage, setTOD, setCut, setPause, S, ARCHU, scene, renderer, SITES, groundH };

/* =====================================================================
   Main loop
   ===================================================================== */
ui.start();
startLoop({ stage, cutaway, S, flights, viewOffset, tod, followFill, labels, audio: AUD, mark: 'crucible-india', update: (dt, rdt, simT, cz) => {
  S.fire += (S.fireT - S.fire) * Math.min(1, rdt * 0.8); S.heap += (S.heapT - S.heap) * Math.min(1, rdt * 1.6); HEAPU.uHeap.value = S.heap < 0.01 ? 0 : S.heap > 0.99 ? 1 : S.heap;
  if (S.bellows) S.stroke += dt / STROKE; bagA.update(S.stroke, dt, S.bellows); bagB.update(S.stroke, dt, S.bellows);
  S.blastS += (Math.max(bagA.blast, bagB.blast) - S.blastS) * Math.min(1, rdt * 6);
  SU.uFire.value = S.fire; SU.uBlast.value = S.blastS; DESC.uDesc.value += dt * 0.012 * S.fire; pitLumps.update(cz);
  const fl = 0.86 + 0.14 * n2(simT * 7, 1.3) + 0.06 * n2(simT * 23, 4.1), mul = todCur.fireMul, open = 1 - 0.94 * S.cut;
  mouthU.uPower.value = S.fire * (0.42 + 0.5 * S.blastS) * (0.92 + 0.12 * fl); mouthU.uBright.value = 1.0 * (0.7 + 0.3 * mul) * open * sstep(0.1, 0.7, S.fire); flameSheets.forEach((m) => { m.position.y = lerp(0.02, 0.36, S.heap); });
  fireLight.intensity = 7.5 * mul * S.fire * fl * (0.75 + 0.4 * S.blastS); fireLight.position.y = lerp(0.6, 0.9, S.heap); ashLight.intensity = 0.35 * S.fire * fl;
  forgeLight.intensity = 2.2 * mul * (0.8 + 0.25 * n2(simT * 5, 9.7)); forgeU.uPower.value = 0.4 + 0.12 * n2(simT * 2, 3.3); forgeU.uBright.value = 1.0 * (0.7 + 0.3 * mul);
  heapM.castShadow = S.heap > 0.5; archM.castShadow = ARCHU.uLaid.value > 14.5;
  updateWork(dt); updateEffects(dt, S.cut); flames.face();
} });
