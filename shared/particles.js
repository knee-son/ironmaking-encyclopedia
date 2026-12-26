/* =====================================================================
   Particles (sparks, smoke, splashes) and sheets of flame
   ---------------------------------------------------------------------
   new Particles(scene, camera, max, opts): emit() or rate() add particles,
   step(dt, fn) moves them: fn(p, dt) updates p.x/y/z, p.r/g/b/a and
   p.size, and may return false to end one early. Give each a `life`.

   createFlames(scene, camera, uTime): sheet(pos, w, h, seed, U, yaw) adds
   an upright flame that turns to the viewer; U = { uPower, uBright }
   uniforms can be shared by several sheets. Call face() every frame.
   ===================================================================== */
import * as THREE from 'three';
import { GLSL_COMMON } from './glsl.js';

const VS = /* glsl */`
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
const FS = /* glsl */`
uniform sampler2D uMap; varying vec4 vCol; varying vec2 vUv;
void main(){
#if HAS_MAP == 1
  float a = texture2D(uMap, vUv).a;
#else
  float a = smoothstep(1.0, 0.0, length(vUv - 0.5) * 2.0); a *= a;
#endif
  gl_FragColor = vec4(vCol.rgb, vCol.a * a);
}`;

export class Particles {
  constructor(scene, camera, max, { blending = THREE.AdditiveBlending, map = null, stretch = 0, sort = false } = {}) {
    this.camera = camera; this.max = max; this.list = []; this.sort = sort; this.acc = 0;
    const quad = new THREE.PlaneGeometry(1, 1), g = new THREE.InstancedBufferGeometry();
    g.index = quad.index; g.setAttribute('position', quad.attributes.position); g.setAttribute('uv', quad.attributes.uv);
    const mk = (n) => new THREE.InstancedBufferAttribute(new Float32Array(max * n), n).setUsage(THREE.DynamicDrawUsage);
    this.aPos = mk(3); this.aCol = mk(4); this.aSR = mk(2); this.aVel = mk(3);
    g.setAttribute('iPos', this.aPos); g.setAttribute('iCol', this.aCol); g.setAttribute('iSR', this.aSR); g.setAttribute('iVel', this.aVel);
    g.instanceCount = 0; this.geo = g;
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: { uMap: { value: map }, uStretch: { value: stretch } }, defines: { HAS_MAP: map ? 1 : 0 },
      vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false, blending,
    }));
    this.mesh.frustumCulled = false; scene.add(this.mesh);
  }
  emit(p) { if (this.list.length < this.max) { p.age = 0; this.list.push(p); } }
  rate(r, dt, make) { this.acc += r * dt; while (this.acc >= 1) { this.acc -= 1; this.emit(make()); } }
  step(dt, fn) {
    const L = this.list; let w = 0;
    for (let i = 0; i < L.length; i++) { const p = L[i]; p.age += dt; if (p.age < p.life && fn(p, dt) !== false) L[w++] = p; }
    L.length = w;
    if (this.sort) { const cp = this.camera.position; for (const p of L) p.d = (p.x - cp.x) ** 2 + (p.y - cp.y) ** 2 + (p.z - cp.z) ** 2; L.sort((a, b) => b.d - a.d); }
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
// a spark cooling from yellow to red over its life; k scales its brightness
export function sparkColor(p, k = 1) { const f = Math.max(0, 1 - p.age / p.life); p.r = 4.2 * f * k; p.g = (0.6 + 1.6 * f * f) * f * k; p.b = 0.25 * f * f * k; }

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
export function createFlames(scene, camera, uTime) {
  const sheets = [];
  function sheet(pos, w, h, seed, U, yaw = 0) {
    const g = new THREE.PlaneGeometry(1, 1); g.translate(0, 0.5, 0);
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: { uTime, uSeed: { value: seed }, uPower: U.uPower, uBright: U.uBright },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: FLAME_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    }));
    m.position.copy(pos); m.scale.set(w, h, 1); m.frustumCulled = false; m.userData.yaw = yaw; scene.add(m); sheets.push(m); return m;
  }
  const face = () => { for (const m of sheets) m.rotation.y = Math.atan2(camera.position.x - m.position.x, camera.position.z - m.position.z) + m.userData.yaw; };
  return { sheet, face };
}
