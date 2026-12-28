/* Scene 2: line shafting. Belts, spoked pulleys and a gear pair, every speed following from the wheel sizes */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { C, lerp, makeRandom } from '../shared/core.js';
import { Particles } from '../shared/particles.js';
import { mats, mesh, cyl, pulley, gear, gearR, meshAngle, belt } from './kit.js';

export function createMachine(env) {
  const { rr } = makeRandom(2), m = mats(), scene = new THREE.Scene(); scene.environment = env; scene.environmentIntensity = 1.3; scene.background = C('#0c0a0a'); scene.fog = new THREE.FogExp2('#0c0a0a', 0.075);
  const camera = new THREE.PerspectiveCamera();
  const N1 = 18, N2 = 46, D = gearR(N1) + gearR(N2), PHI = -0.36;
  const A = [0, 1.95], B = [A[0] + Math.cos(PHI) * D, A[1] + Math.sin(PHI) * D], E = [-1.75, 3.75], F = [2.95, 3.55], G = [-2.7, 0.4];
  const wheel = (geo, mat, [x, y], z) => mesh(geo, mat, scene, [x, y, z]);
  const shaft = ([x, y], z0, z1, r = 0.055) => wheel(cyl(r, z1 - z0), m.bright, [x, y], (z0 + z1) / 2);

  const P1 = wheel(pulley(1.3, 0.24, { rim: 0.055 }), m.iron, A, -0.4), pin = wheel(gear(N1, 0.2), m.brass, A, 0.2);
  const big = wheel(gear(N2, 0.18), m.iron, B, 0.2), P3 = wheel(pulley(0.55, 0.2, { n: 5 }), m.dark, B, 0.62);
  const P2 = wheel(pulley(0.5, 0.26, { n: 5 }), m.dark, E, -0.4), P4 = wheel(pulley(0.85, 0.22), m.iron, E, -1.05);
  const P5 = wheel(pulley(0.38, 0.22, { n: 4 }), m.iron, F, 0.62), P6 = wheel(pulley(0.45, 0.22, { n: 5 }), m.dark, G, -1.05), P7 = wheel(pulley(0.75, 0.2), m.iron, F, -0.2);
  shaft(A, -1.5, 0.45); shaft(B, -1.5, 0.85); shaft(E, -3, 0.1, 0.05); shaft(F, -1.5, 0.95, 0.05); shaft(G, -1.6, -0.7);
  const b1 = belt(A, 1.3, E, 0.5, -0.4, 0.19, m.leather, scene), b2 = belt(B, 0.55, F, 0.38, 0.62, 0.15, m.leather, scene), b3 = belt(E, 0.85, G, 0.45, -1.05, 0.16, m.leather, scene);

  // timber frame and bearings behind the wheels
  const beam = (w, h, d, at) => mesh(new RoundedBoxGeometry(w, h, d, 2, 0.02), m.wood, scene, at), Z = -1.42;
  for (const x of [A[0], B[0], G[0], F[0]]) beam(0.24, 5.4, 0.24, [x, 2.2, Z - 0.02]);
  beam(9, 0.28, 0.26, [0, E[1] - 0.3, Z - 0.28]); beam(9, 0.24, 0.26, [0, 0.55, Z - 0.28]);
  for (const [x, y] of [A, B, F, G, E]) { mesh(new RoundedBoxGeometry(0.34, 0.24, 0.2, 2, 0.03), m.dark, scene, [x, y, Z + 0.17]); mesh(cyl(0.1, 0.24), m.brass, scene, [x, y, Z + 0.17]); }
  mesh(new THREE.PlaneGeometry(24, 14), m.brick, scene, [0, 3, -4.2], { cast: false });
  mesh(new THREE.PlaneGeometry(24, 24).rotateX(-Math.PI / 2), m.earth, scene, [0, -0.35, 0], { cast: false });

  const key = new THREE.SpotLight('#ffd2a0', 520, 0, 0.62, 0.8); key.position.set(-3.6, 6.4, 5); key.target.position.set(0.5, 1.9, 0); key.castShadow = true; key.shadow.mapSize.set(1024, 1024); key.shadow.bias = -0.0006; key.shadow.normalBias = 0.02; key.shadow.camera.near = 2; key.shadow.camera.far = 16; scene.add(key, key.target);
  const furnace = new THREE.PointLight('#ff6e24', 26, 0, 2); furnace.position.set(3.6, 0.2, 1.7); scene.add(furnace);
  const back = new THREE.PointLight('#8fb0dd', 34, 0, 2); back.position.set(-0.4, 4.6, -2.4); scene.add(back);

  const dust = new Particles(scene, camera, 130);
  const mote = (age = 0) => ({ x: rr(-3.5, 3.5), y: rr(0, 4.5), z: rr(-1, 2.4), vx: rr(0.02, 0.1), vy: rr(-0.03, 0.04), vz: 0, r: 0.9, g: 0.6, b: 0.35, a: 0, size: rr(0.008, 0.022), life: rr(5, 10) });
  return {
    name: 'wheels', scene, camera, dur: 11.5, still: 3,
    exposure: 0.9, frame: { target: [0.45, 2.05, 0], dir: [-0.5, 0.1, 1], w: 5.4, h: 4.3 },
    enter() { dust.list.length = 0; for (let i = 0; i < 100; i++) dust.emit(mote()); },
    update(t, dt) {
      const a = -t * 0.85;                         // the main shaft, radians
      P1.rotation.z = pin.rotation.z = a;
      const gb = meshAngle(a, N1, N2, PHI); big.rotation.z = gb; P3.rotation.z = gb;
      const gbTurn = -a * N1 / N2; P5.rotation.z = P7.rotation.z = gbTurn * 0.55 / 0.38;
      const e = a * 1.3 / 0.5; P2.rotation.z = P4.rotation.z = e; P6.rotation.z = e * 0.85 / 0.45;
      b1(a * 1.3); b2(gbTurn * 0.55); b3(e * 0.85);
      furnace.intensity = 26 + Math.sin(t * 6.1) * 2 + Math.sin(t * 11.7) * 1.5;
      dust.rate(14, dt, mote);
      dust.step(dt, (p, d) => { p.x += p.vx * d; p.y += (p.vy + Math.sin(p.age + p.life * 7) * 0.02) * d; p.a = 0.45 * Math.sin(Math.min(1, p.age / p.life) * Math.PI); });
      return { yaw: lerp(0.14, -0.14, t / 12), push: lerp(0.95, 1.04, t / 12), shake: 0 };
    },
  };
}
