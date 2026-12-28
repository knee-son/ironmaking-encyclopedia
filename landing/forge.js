/* Scene 1: a helve hammer, lifted by cams on a turning shaft, strikes a glowing bar on a horned anvil */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { V3, C, TAU, clamp, lerp, sstep, makeRandom } from '../shared/core.js';
import { Particles, sparkColor, createFlames } from '../shared/particles.js';
import { mats, mesh, merge, cyl, gritty } from './kit.js';

const PERIOD = 1.7, STRIKE = 0.72;                // seconds a blow; when in it the hammer lands

function anvilGeo() {
  // side profile of a London-pattern anvil without its horn, extruded across, narrower at the waist
  const s = new THREE.Shape(); s.moveTo(-0.2, 0.05); s.lineTo(0.21, 0.05); s.quadraticCurveTo(0.14, 0.09, 0.135, 0.17); s.quadraticCurveTo(0.14, 0.23, 0.36, 0.27); s.lineTo(0.42, 0.29); s.lineTo(0.42, 0.40); s.lineTo(-0.25, 0.40); s.lineTo(-0.25, 0.25); s.quadraticCurveTo(-0.13, 0.22, -0.13, 0.16); s.quadraticCurveTo(-0.14, 0.09, -0.2, 0.05);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.19, bevelEnabled: true, bevelSize: 0.01, bevelThickness: 0.01, bevelSegments: 2, curveSegments: 14 }); g.translate(0, 0, -0.095);
  const pts = []; for (let i = 0; i <= 14; i++) { const t = i / 14; pts.push(new THREE.Vector2(0.083 * Math.sqrt(1 - t * t * 0.985), t * 0.36)); }
  const horn = new THREE.LatheGeometry(pts, 28); horn.rotateZ(Math.PI / 2); // points to -x
  const hp = horn.attributes.position; for (let i = 0; i < hp.count; i++) { const k = -hp.getX(i) / 0.36; hp.setY(i, hp.getY(i) * 0.9 + 0.02 * k * k); }
  horn.computeVertexNormals(); horn.translate(-0.24, 0.31, 0);
  return merge([g, horn, new RoundedBoxGeometry(0.54, 0.07, 0.3, 3, 0.018).translate(0, 0.033, 0), new RoundedBoxGeometry(0.44, 0.04, 0.24, 3, 0.015).translate(0.005, 0.075, 0)]);
}

export function createForge(env) {
  const { rand, rr } = makeRandom(1), m = mats(), scene = new THREE.Scene(); scene.environment = env; scene.environmentIntensity = 0.5; scene.fog = new THREE.FogExp2('#0d0908', 0.13);
  scene.background = C('#0d0908');
  const camera = new THREE.PerspectiveCamera(), U = { uHeat: { value: 0.8 }, uTime: { value: 0 } };
  const TOP = 0.62 + 0.41;                        // height of the anvil's face

  mesh(new THREE.PlaneGeometry(24, 24).rotateX(-Math.PI / 2), m.earth, scene, [0, 0, 0], { cast: false });
  // stump and anvil
  mesh(cyl(0.37, 0.62, 'y', 28, 0.34), m.wood, scene, [0, 0.31, 0]);
  for (const y of [0.12, 0.5]) mesh(new THREE.CylinderGeometry(0.367, 0.372, 0.05, 32, 1, true), m.dark, scene, [0, y, 0]);
  mesh(anvilGeo(), m.iron, scene, [0, 0.62, 0]);
  mesh(new THREE.BoxGeometry(0.64, 0.008, 0.19), m.bright, scene, [0.085, TOP + 0.002, 0]);

  // the bar being worked, laid across the face towards the viewer; tongs hold its cool end
  const barMat = gritty(new THREE.MeshStandardMaterial({ color: C('#2a2220'), roughness: 0.75, metalness: 0.3 }), { scale: 4, bump: 0.01, uniforms: U, key: 'bar',
    glow: 'float bh = uHeat * smoothstep(0.42, -0.12, vOP.z) * (0.86 + 0.14 * smoothstep(0.35, 0.65, bFbm(vOP * 26.0))); totalEmissiveRadiance += heatRamp(bh) * bh * 1.9;' });
  const bar = new THREE.Group(); bar.position.set(0.02, TOP + 0.036, 0); bar.rotation.y = 0.5; scene.add(bar);
  mesh(new RoundedBoxGeometry(0.085, 0.06, 0.62, 3, 0.012).translate(0, 0, 0.19), barMat, bar);
  for (const k of [-1, 1]) mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V3(0, 0.036 * k, 0.42), V3(0, 0.04 * k, 0.52), V3(0.012 * k, 0.0, 0.6), V3(0.05 * k, 0, 0.8), V3(0.045 * k, -0.06, 1.2)]), 24, 0.011, 8), m.dark, bar);

  // the hammer: a long ash helve on a pivot behind, its tail pressed down by the cams
  const PIV = V3(1.75, TOP + 0.2, -0.02), helve = new THREE.Group(); helve.position.copy(PIV); scene.add(helve);
  mesh(new RoundedBoxGeometry(2.75, 0.13, 0.11, 2, 0.03).translate(-0.62, 0, 0), m.wood, helve);
  mesh(new RoundedBoxGeometry(0.2, 0.44, 0.19, 3, 0.022), m.iron, helve, [-1.73, -0.03, 0]);
  mesh(new RoundedBoxGeometry(0.17, 0.05, 0.16, 2, 0.01), m.bright, helve, [-1.73, -0.262, 0]);
  for (const x of [-1.45, -1.52, 0.6]) mesh(new RoundedBoxGeometry(0.035, 0.15, 0.13, 1, 0.008), m.dark, helve, [x, 0, 0]);
  mesh(cyl(0.045, 0.62), m.bright, scene, PIV.toArray());
  for (const z of [-0.26, 0.24]) { mesh(new RoundedBoxGeometry(0.2, 1.75, 0.16, 2, 0.02), m.wood, scene, [PIV.x, 0.87, z]); mesh(new RoundedBoxGeometry(0.22, 0.16, 0.18, 2, 0.02), m.dark, scene, [PIV.x, PIV.y, z]); }
  // cam shaft
  const cam = new THREE.Group(); cam.position.set(PIV.x + 0.98, PIV.y + 0.36, 0); scene.add(cam);
  mesh(cyl(0.17, 2.6, 'z', 12), m.wood, cam);
  for (let i = 0; i < 4; i++) { const g = new THREE.Group(); g.rotation.z = i / 4 * TAU; cam.add(g); mesh(new RoundedBoxGeometry(0.2, 0.09, 0.13, 2, 0.02), m.dark, g, [0.23, 0, 0]); }
  for (const z of [-0.12, 0.12]) mesh(new THREE.CylinderGeometry(0.176, 0.176, 0.04, 24, 1, true).rotateX(Math.PI / 2), m.dark, cam, [0, 0, z]);
  mesh(new RoundedBoxGeometry(0.22, 1.7, 0.2, 2, 0.02), m.wood, scene, [cam.position.x, 0.85, -0.75]);

  // a brick hearth in the dark behind
  const H = [0.75, 0, -2.5], bricks = [];
  for (let y = 0; y < 13; y++) for (let x = -5; x <= 5; x++) {
    const X = x * 0.24 + (y % 2 ? 0.12 : 0), Y = y * 0.115; if (Math.abs(X) < 0.52 && Y > 0.62 && Y < 1.2) continue;
    bricks.push(new THREE.BoxGeometry(0.228, 0.103, 0.3 + rand() * 0.02).translate(H[0] + X, Y + 0.055, H[2]));
  }
  mesh(merge(bricks), m.brick, scene); mesh(new THREE.BoxGeometry(1.2, 0.7, 0.1), m.dark, scene, [H[0], 0.95, H[2] - 0.5]);
  const coals = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.06, 0), gritty(new THREE.MeshStandardMaterial({ color: C('#0b0908'), roughness: 1 }), { uniforms: { uTime: U.uTime }, key: 'coal',
    glow: '{ float n = bFbm(vec3(gl_FragCoord.xy * 0.02, uTime * 0.5)); totalEmissiveRadiance += heatRamp(0.22 + 0.5 * n) * 1.2; }' }), 90), o = new THREE.Object3D();
  for (let i = 0; i < 90; i++) { o.position.set(H[0] + rr(-0.5, 0.5), 0.66 + rr(0, 0.1), H[2] + rr(-0.35, 0.1)); o.rotation.set(rr(0, 6), rr(0, 6), 0); o.scale.setScalar(rr(0.7, 1.4)); o.updateMatrix(); coals.setMatrixAt(i, o.matrix); }
  scene.add(coals);
  const flames = createFlames(scene, camera, U.uTime), FU = { uPower: { value: 0.6 }, uBright: { value: 0.75 } };
  for (const [x, w, h, s] of [[-0.25, 0.5, 0.5, 1], [0.1, 0.6, 0.62, 4], [0.32, 0.4, 0.42, 9]]) flames.sheet(V3(H[0] + x, 0.7, H[2] - 0.05), w, h, s, FU);

  // light: a cool shaft from above, the hearth, and the bar itself
  const key = new THREE.SpotLight('#b9cdea', 150, 0, 0.5, 0.7); key.position.set(-2.4, 4.2, 2.2); key.target.position.set(0.4, 0.8, 0); key.castShadow = true; key.shadow.mapSize.set(1024, 1024); key.shadow.bias = -0.0006; key.shadow.normalBias = 0.02; key.shadow.camera.near = 1; key.shadow.camera.far = 10; scene.add(key, key.target);
  const hearth = new THREE.PointLight('#ff9650', 6, 0, 2); hearth.position.set(H[0], 1.0, H[2] + 0.5); scene.add(hearth);
  const rim = new THREE.PointLight('#ffa565', 5, 0, 2); rim.position.set(1.0, 2.1, -1.3); scene.add(rim);
  const glow = new THREE.PointLight('#ff8a3a', 1, 0, 2); glow.position.set(-0.05, TOP + 0.22, 0.24); scene.add(glow);

  const sparks = new Particles(scene, camera, 420, { stretch: 0.5 }), motes = new Particles(scene, camera, 60);
  sparks.mesh.material.side = THREE.DoubleSide;   // stretched particles come out mirrored, so front faces alone would be culled
  let blow = 0, flash = 0;
  function strike() {
    flash = 1;
    for (let i = 0; i < 85; i++) {
      const a = rand() * TAU, v = rr(0.8, 4.4), up = rr(0.1, 1.9) * (rand() < 0.2 ? 1.7 : 1);
      sparks.emit({ x: 0.02 + Math.cos(a) * 0.05, y: TOP + 0.05, z: Math.sin(a) * 0.05, vx: Math.cos(a) * v, vy: up, vz: Math.sin(a) * v, r: 0, g: 0, b: 0, a: 1, size: rr(0.012, 0.028), life: rr(0.3, 1.1) });
    }
  }
  return {
    name: 'anvil', scene, camera, dur: 11.5, still: PERIOD * 2 + STRIKE + 0.13,
    exposure: 0.75, frame: { target: [0.42, 1.08, 0], dir: [-0.42, 0.3, 1], w: 2.5, h: 1.75 },
    enter() { blow = 0; flash = 0; sparks.list.length = 0; },
    update(t, dt) {
      U.uTime.value = t;
      // the cam lifts the head slowly, lets go, and it drops; a small rebound follows
      const ph = (t % PERIOD), LIFT = 0.3; let a;
      if (ph < STRIKE) { const fall = STRIKE - 0.2; a = ph < fall ? LIFT : LIFT * (1 - ((ph - fall) / 0.2) ** 2); }
      else { const q = ph - STRIKE; a = q < 0.16 ? 0.035 * Math.sin(q / 0.16 * Math.PI) : LIFT * sstep(0.16, PERIOD - STRIKE, q); }
      helve.rotation.z = -a - 0.016;
      cam.rotation.z = (t - STRIKE) / PERIOD * TAU / 4;
      const n = Math.floor((t - STRIKE) / PERIOD) + 1; if (n > blow) { blow = n; strike(); }
      flash *= Math.exp(-dt * 7);
      U.uHeat.value = lerp(0.92, 0.7, clamp(t / 12, 0, 1)) + flash * 0.1;
      glow.intensity = 1.3 + flash * 7 + Math.sin(t * 9) * 0.06;
      hearth.intensity = 6 + Math.sin(t * 7.3) * 0.5 + Math.sin(t * 13.1) * 0.35;
      sparks.step(dt, (p, d) => { p.vy -= 6.5 * d; p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d; if (p.y < 0.01) { p.y = 0.01; p.vy *= -0.35; p.vx *= 0.5; p.vz *= 0.5; } sparkColor(p, 1.5); });
      motes.rate(7, dt, () => ({ x: H[0] + rr(-0.5, 0.5), y: 1.2, z: H[2] + 0.2, vx: rr(-0.1, 0.1), vy: rr(0.3, 0.8), vz: rr(0, 0.25), r: 0, g: 0, b: 0, a: 1, size: rr(0.008, 0.018), life: rr(1.5, 3.5) }));
      motes.step(dt, (p, d) => { p.vx += Math.sin(p.age * 4 + p.life * 9) * 0.25 * d; p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d; sparkColor(p, 0.8); });
      return { yaw: lerp(-0.1, 0.12, t / 12), push: lerp(1.06, 0.94, t / 12), shake: flash > 0.02 ? Math.sin(t * 70) * 0.004 * flash : 0, face: flames.face };
    },
  };
}
