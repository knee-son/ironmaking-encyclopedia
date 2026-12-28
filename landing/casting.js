/* Scene 3: a crane ladle tips and pours molten iron into a sand bed, down the sow and into the pigs */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { V3, C, TAU, clamp, lerp, sstep, makeRandom } from '../shared/core.js';
import { GLSL_COMMON } from '../shared/glsl.js';
import { makePuffTex } from '../shared/textures.js';
import { Particles, sparkColor } from '../shared/particles.js';
import { mats, mesh, merge, cyl, pulley } from './kit.js';

const POUR = 2.7, STOP = 10.6, FALL = 0.5, LEVEL = -0.045;
const R = 0.5, LIP = 0.52, DROP = 0.4;            // the ladle's inside radius, its lip above the trunnions, the iron's level below the lip
const A0 = Math.atan(DROP / R), A1 = 1.2;         // tilt at which iron reaches the lip, and at the end of the pour
const VS = 'varying vec2 vF; varying vec3 vP; attribute vec2 aFlow; void main(){ vF = aFlow; vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
const hot = (uniforms, body, o = {}) => new THREE.ShaderMaterial({ uniforms, vertexShader: VS, side: THREE.DoubleSide, ...o,
  fragmentShader: `varying vec2 vF; varying vec3 vP; uniform float uTime, uFront, uHeat;\n${GLSL_COMMON}\nvoid main(){ ${body} }` });

export function createCasting(env) {
  const { rand, rr } = makeRandom(3), m = mats(), scene = new THREE.Scene(); scene.environment = env; scene.environmentIntensity = 0.45; scene.background = C('#0b0807'); scene.fog = new THREE.FogExp2('#0b0807', 0.09);
  const camera = new THREE.PerspectiveCamera(), uTime = { value: 0 }, uHeat = { value: 1 };

  /* ---- sand bed: blocks of sand round the channels ---- */
  const X0 = 1.35, X1 = -2.32, SW = 0.17, PL = 1.35, PW = 0.27, GAP = 0.5, pigs = Array.from({ length: 6 }, (_, i) => 0.42 - i * GAP);
  const sand = [], block = (xa, xb, za, zb) => sand.push(new RoundedBoxGeometry(xb - xa, 0.4, zb - za, 3, 0.035).translate((xa + xb) / 2, -0.2, (za + zb) / 2));
  block(-7, 7, -6, -SW); block(X0, 7, -SW, 6); block(-7, X1, -SW, 6); block(X1, X0, SW + PL, 6);
  const edges = [X0, ...pigs.flatMap((x) => [x + PW / 2, x - PW / 2]), X1];
  for (let i = 0; i < edges.length; i += 2) block(edges[i + 1], edges[i], SW, SW + PL + 0.05);
  mesh(merge(sand), m.sand, scene); mesh(new THREE.PlaneGeometry(4, 2).rotateX(-Math.PI / 2), m.sand, scene, [-0.3, -0.16, 0.7]);

  /* ---- iron in the channels, up to a moving front ---- */
  const strip = (x0, z0, x1, z1, half) => {        // aFlow = (along 0..1, across -1..1)
    const g = new THREE.BufferGeometry(), dx = x1 - x0, dz = z1 - z0, l = Math.hypot(dx, dz), nx = -dz / l * half, nz = dx / l * half;
    g.setAttribute('position', new THREE.Float32BufferAttribute([x0 + nx, LEVEL, z0 + nz, x0 - nx, LEVEL, z0 - nz, x1 + nx, LEVEL, z1 + nz, x1 - nx, LEVEL, z1 - nz], 3));
    g.setAttribute('aFlow', new THREE.Float32BufferAttribute([0, 1, 0, -1, 1, 1, 1, -1], 2)); g.setIndex([0, 1, 2, 1, 3, 2]); return g;
  };
  const IRON = (len) => `float nose = 0.1 * vF.y * vF.y / ${len.toFixed(2)} + 0.025 * (bNoise(vP * 8.0) - 0.5); if (uFront <= 0.0 || vF.x > uFront - nose) discard;
    float fl = bFbm(vec3(vP.x * 5.0, vP.z * 5.0, uTime * 0.35)), crust = smoothstep(0.5, 0.72, bFbm(vec3(vP.xz * 9.0, uTime * 0.15)));
    float h = 0.68 * uHeat * (0.8 + 0.2 * fl) * (1.0 - 0.38 * crust * (1.45 - uHeat)) * mix(1.0, 0.74, vF.y * vF.y);
    gl_FragColor = vec4(heatRamp(h) * h * 2.0, 1.0);`;
  const sow = { value: 0 }; mesh(strip(X0 + 0.05, 0, X1 - 0.05, 0, SW + 0.02), hot({ uTime, uHeat, uFront: sow }, IRON(X0 - X1)), scene, undefined, { cast: false });
  const fronts = pigs.map((x) => { const f = { value: 0 }; mesh(strip(x, SW - 0.03, x, SW + PL + 0.04, PW / 2 + 0.02), hot({ uTime, uHeat, uFront: f }, IRON(PL)), scene, undefined, { cast: false }); return f; });

  /* ---- the ladle, hung by a bail; it turns on its trunnions, tipping towards -x ---- */
  const T = V3(1.85, 1.72, 0), ladle = new THREE.Group(); ladle.position.copy(T); scene.add(ladle);
  const V = (r, y) => new THREE.Vector2(r, y);
  const shell = new THREE.LatheGeometry([V(0, -0.62), V(0.44, -0.62), V(0.49, -0.57), V(R + 0.07, LIP), V(R + 0.06, LIP + 0.02), V(R, LIP), V(R - 0.05, -0.5), V(0, -0.52)], 56).rotateY(Math.PI / 2);
  const sp = shell.attributes.position;            // draw the rim out into a pouring lip
  for (let i = 0; i < sp.count; i++) { const y = sp.getY(i), k = sstep(0.2, LIP, y) * sstep(0.86, 1, -sp.getX(i) / Math.hypot(sp.getX(i), sp.getZ(i) || 1e-6)); sp.setX(i, sp.getX(i) - k * 0.09); }
  shell.computeVertexNormals(); const shellMat = m.dark.clone(); shellMat.onBeforeCompile = m.dark.onBeforeCompile; shellMat.customProgramCacheKey = m.dark.customProgramCacheKey; shellMat.side = THREE.DoubleSide; mesh(shell, shellMat, ladle);
  for (const [y, r] of [[-0.35, 0.512], [0, 0.535], [0.32, 0.557]]) mesh(new THREE.CylinderGeometry(r + 0.012, r + 0.006, 0.055, 56, 1, true), m.iron, ladle, [0, y, 0]);
  mesh(cyl(0.07, 1.5), m.bright, ladle);
  const bail = new THREE.Group(); bail.position.copy(T); scene.add(bail);
  for (const z of [-0.7, 0.7]) { mesh(new RoundedBoxGeometry(0.1, 1.25, 0.05, 2, 0.012), m.iron, bail, [0, 0.55, z]); mesh(cyl(0.12, 0.08), m.iron, bail, [0, 0, z]); }
  mesh(new RoundedBoxGeometry(0.14, 0.11, 1.5, 2, 0.02), m.iron, bail, [0, 1.18, 0]);
  const links = []; for (let i = 0; i < 26; i++) { const g = new THREE.TorusGeometry(0.05, 0.014, 8, 18); g.scale(0.75, 1.25, 1); if (i % 2) g.rotateY(Math.PI / 2); links.push(g.translate(0, 1.3 + i * 0.098, 0)); } mesh(merge(links), m.iron, bail);
  const hand = mesh(pulley(0.3, 0.04, { n: 4, rim: 0.03, bore: 0.03 }), m.iron, bail, [0.16, 0.36, 0.8]); // the tilting gear's handwheel
  mesh(cyl(0.028, 0.2), m.bright, bail, [0.16, 0.36, 0.76]);

  // the iron inside: a slanted slice through the ladle that stays level as it tips
  const uTan = { value: 0 }, uMid = { value: 0 }, disc = new THREE.CircleGeometry(R - 0.004, 48).rotateX(-Math.PI / 2);
  disc.setAttribute('aFlow', new THREE.Float32BufferAttribute(new Float32Array(disc.attributes.position.count * 2), 2));
  const pool = hot({ uTime, uHeat, uFront: { value: 1 }, uTan, uMid }, 'float n = bFbm(vec3(vP.xz * 5.0, uTime * 0.25)); float h = 0.6 + 0.2 * n; gl_FragColor = vec4(heatRamp(h) * h * 2.1, 1.0);');
  pool.vertexShader = 'varying vec2 vF; varying vec3 vP; attribute vec2 aFlow; uniform float uTan, uMid; void main(){ vF = aFlow; vec3 p = position; p.x -= 0.13 * smoothstep(0.86, 1.0, -p.x / 0.496); p.y = clamp(uMid - p.x * uTan, -0.48, 0.535); p.xz *= mix(0.9, 1.0, smoothstep(-0.5, 0.5, p.y)); /* the ladle narrows downwards */ vP = p; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }';
  mesh(disc, pool, ladle, undefined, { cast: false }).frustumCulled = false;

  /* ---- the falling stream: a tube reshaped each frame along the drop ---- */
  const NS = 26, NR = 12, sg = new THREE.BufferGeometry(), sPos = new THREE.Float32BufferAttribute(new Float32Array((NS + 1) * (NR + 1) * 3), 3), fl = [], ix = [];
  for (let i = 0; i <= NS; i++) for (let j = 0; j <= NR; j++) { fl.push(i / NS, j / NR); if (i && j) { const a = (i - 1) * (NR + 1) + j - 1, b = a + NR + 1; ix.push(a, a + 1, b, a + 1, b + 1, b); } }
  sg.setAttribute('position', sPos); sg.setAttribute('aFlow', new THREE.Float32BufferAttribute(fl, 2)); sg.setIndex(ix);
  const uHead = { value: 0 }, uTail = { value: 0 };
  const stream = mesh(sg, hot({ uTime, uHeat, uFront: uHead, uTail }, `if (vF.x > uFront || vF.x < uTail) discard; float n = bFbm(vec3(vF.y * 9.0, vF.x * 7.0 - uTime * 7.0, 1.0)); float h = 0.62 + 0.22 * n; gl_FragColor = vec4(heatRamp(h) * h * 2.4, 1.0);`), scene, undefined, { cast: false });
  stream.material.fragmentShader = `uniform float uTail;\n${stream.material.fragmentShader}`; stream.frustumCulled = false;
  const hit = V3(1, LEVEL, 0), lip = V3(), VX = -0.5;
  function shapeStream(tilt, flow, t) {
    lip.set(-(R + 0.1), LIP, 0).applyAxisAngle(V3(0, 0, 1), tilt).add(T);
    const tf = Math.sqrt(2 * (lip.y - LEVEL) / 9.81); hit.x = lip.x + VX * tf;
    for (let i = 0; i <= NS; i++) {
      const s = i / NS, q = s * tf, x = lip.x + VX * q, y = lip.y + 0.015 - 4.905 * q * q, vy = -9.81 * q, sp2 = Math.hypot(VX, vy), nx = -vy / sp2, ny = VX / sp2;
      const w = lerp(0.105, 0.05, sstep(0, 0.45, s)) * flow * (1 + 0.1 * Math.sin(s * 19 - t * 21)), d = lerp(0.024, 0.045, sstep(0, 0.4, s)) * flow; // a flat sheet at the lip draws into a round stream
      for (let j = 0; j <= NR; j++) { const a = j / NR * TAU; sPos.setXYZ(i * (NR + 1) + j, x + nx * Math.cos(a) * d, y + ny * Math.cos(a) * d, Math.sin(a) * w); }
    }
    sPos.needsUpdate = true;
  }

  /* ---- the shop behind, light, sparks and fume ---- */
  mesh(new THREE.PlaneGeometry(22, 9), m.brick, scene, [0, 3.5, -4.5], { cast: false });
  for (const x of [-3.4, -0.4, 2.8]) mesh(new RoundedBoxGeometry(0.3, 7, 0.3, 2, 0.03), m.dark, scene, [x, 3.3, -3.6]);
  const key = new THREE.SpotLight('#a9c0e2', 130, 0, 0.6, 0.8); key.position.set(-2.5, 5.6, 3); key.target.position.set(0.5, 0.4, 0); key.castShadow = true; key.shadow.mapSize.set(1024, 1024); key.shadow.bias = -0.0006; key.shadow.normalBias = 0.02; key.shadow.camera.near = 1.5; key.shadow.camera.far = 13; scene.add(key, key.target);
  const point = (k, at) => { const l = new THREE.PointLight('#ff7a2c', k, 0, 2); l.position.set(...at); scene.add(l); return l; };
  const lHit = point(0, [1, 0.35, 0.35]), lBed = point(0, [-0.7, 0.5, 0.8]), lMouth = point(3, [1.6, 2.75, 0]), lBack = point(9, [3.4, 1.2, -2.6]);
  const fill = new THREE.PointLight('#b4c6e4', 16, 0, 2); fill.position.set(1.0, 3.3, 2.6); scene.add(fill);
  const sparks = new Particles(scene, camera, 520, { stretch: 0.5 }), fume = new Particles(scene, camera, 70, { map: makePuffTex() });
  sparks.mesh.material.side = THREE.DoubleSide;   // stretched particles come out mirrored, so front faces alone would be culled

  return {
    name: 'pour', scene, camera, dur: 15, still: 6.4,
    exposure: 0.5, frame: { target: [0.3, 0.88, 0.25], dir: [-0.38, 0.42, 1], w: 5.0, h: 3.5 },
    enter() { sparks.list.length = fume.list.length = 0; },
    update(t, dt) {
      uTime.value = t;
      const up = t < POUR ? A0 * sstep(0.2, POUR + 0.15, t) : lerp(A0, A1, clamp((t - POUR) / (STOP - POUR), 0, 1)), tilt = up * (1 - 0.62 * sstep(STOP, STOP + 2.2, t));
      ladle.rotation.z = tilt; hand.rotation.z = tilt * 9;
      uTan.value = Math.tan(tilt); uMid.value = Math.min(LIP - DROP, LIP - R * Math.tan(up));
      const flow = sstep(POUR, POUR + 0.7, t) * lerp(1, 0.35, sstep(STOP - 0.8, STOP, t));
      shapeStream(tilt, flow, t);
      uHead.value = clamp((t - POUR) / FALL, 0, 1.01) ** 2; uTail.value = clamp((t - STOP) / FALL, 0, 1.01) ** 2; stream.visible = t > POUR && uTail.value < 1;
      const landed = t > POUR + FALL && t < STOP + FALL, f0 = POUR + FALL;
      const run = (t - f0) / 3.1, len = X0 - X1; sow.value = run <= 0 ? 0 : clamp((X0 - hit.x) / len + 0.05 + run * 0.95, 0, 1.2);
      let filled = 0; pigs.forEach((x, i) => { const s = f0 + ((X0 - x) / len - 0.12) * 3.1; const f = clamp((t - s) / 2.9, 0, 1); fronts[i].value = t < s ? 0 : 1.15 * (1 - (1 - f) ** 1.6); filled += f / pigs.length; });
      uHeat.value = lerp(1, 0.78, sstep(7, 15, t));
      const fk = 1 + Math.sin(t * 23) * 0.06 + Math.sin(t * 37) * 0.05;
      lHit.position.x = hit.x; lHit.intensity = (landed ? 7 : 1.2 * sow.value) * fk; lBed.intensity = 6.5 * filled * uHeat.value; lMouth.intensity = 2 + 2.5 * sstep(0, POUR, t);
      if (landed) {
        sparks.rate(150, dt, () => { const a = rand() * TAU, v = rr(0.3, 1.9); return { x: hit.x, y: LEVEL + 0.03, z: 0, vx: Math.cos(a) * v, vy: rr(0.8, 3.7), vz: Math.sin(a) * v, r: 0, g: 0, b: 0, a: 1, size: rr(0.016, 0.034), life: rr(0.4, 1.3) }; });
        sparks.rate(18, dt, () => ({ x: lip.x, y: lip.y, z: rr(-0.06, 0.06), vx: rr(-1, -0.2), vy: rr(0, 1), vz: rr(-0.5, 0.5), r: 0, g: 0, b: 0, a: 1, size: rr(0.014, 0.026), life: rr(0.4, 0.9) }));
      }
      if (t > f0) fume.rate(6, dt, () => { const h = rand() < 0.5; return { x: h ? hit.x : rr(-2, 0.5), y: 0.05, z: h ? 0 : rr(0, 1.3), vx: rr(-0.08, 0.08), vy: rr(0.25, 0.5), vz: 0, r: 0.5, g: 0.2, b: 0.08, a: 0, rot: rr(0, 6), size: 0.2, life: rr(2.5, 4) }; });
      sparks.step(dt, (p, d) => { p.vy -= 7 * d; p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d; if (p.y < 0.005) { p.y = 0.005; p.vy *= -0.3; p.vx *= 0.5; p.vz *= 0.5; } sparkColor(p, 1.5); });
      fume.step(dt, (p, d) => { p.x += p.vx * d; p.y += p.vy * d; p.size += 0.3 * d; const k = p.age / p.life; p.a = 0.1 * Math.sin(k * Math.PI) * (1 - k); });
      return { yaw: lerp(0.12, -0.12, t / 15), push: lerp(1.05, 0.95, t / 15), shake: 0 };
    },
  };
}
