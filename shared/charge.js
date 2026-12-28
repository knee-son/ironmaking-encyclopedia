/* =====================================================================
   The furnace charge in cross-section, as real lumps
   ---------------------------------------------------------------------
   A few layers of instanced lumps behind the cut plane, sinking with
   `uDesc` in the vertex shader. Behind them the page draws the charge's
   body with patchMat's `recess`, so the gaps show its glow.
   Lumps carry their material down with them: `kind(yMat, rnd)` names it
   from the height it had when uDesc was 0. The shaft's height range is
   rounded up to whole layers of ore and charcoal (`period`), so nothing
   jumps when a lump leaves at the bottom and comes back at the top.

   createCharge({ patchMat, geo, rand, uDesc, ... }) -> { mesh, update(cz) }
     geo          one lump of radius about 1
     cutZ         where the cut plane stops
     y0 y1        the charge's bottom and top (furnace-local)
     period       height of one ore + charcoal layer pair
     halfW(y, z)  the shaft's half-width
     pitch        distance between lumps; layers: how many deep
     kind(yMat, rnd) -> { type, size }   type goes to the GLSL below, size is a radius
     glsl         must define, for furnace-local points:
       float chargeSize(float type, vec3 lp)   scale: ore melting away, the raceway...
       void chargeLook(float type, float rnd, vec3 lp, out vec3 col, out vec3 em)
   ===================================================================== */
import * as THREE from 'three';
import { glslPW, TAU } from './core.js';

export function createCharge({ patchMat, geo, rand, uDesc, cutZ, y0, y1, period, halfW, pitch, layers = 3, kind, glsl }) {
  const H = Math.ceil((y1 - y0) / period) * period, yb = y1 - H, dz = pitch * 0.8, back = cutZ - layers * dz;
  const table = (z) => Array.from({ length: 25 }, (_, i) => { const y = y0 + (y1 - y0) * i / 24; return [y, halfW(y, z)]; });
  const front = table(cutZ), wMax = Math.max(...front.map((p) => p[1]));
  const cols = Math.round(2 * wMax / pitch), rows = Math.round(H / (pitch * 0.87)), n = cols * rows * layers;
  const pos = new Float32Array(n * 4), quat = new Float32Array(n * 4), info = new Float32Array(n * 2), q = new THREE.Quaternion();
  let i = 0;
  for (let k = 0; k < layers; k++) for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++, i++) {
    const rnd = rand(), y = ((r + 0.5 + (rand() - 0.5) * 0.7) / rows) * H, { type, size } = kind(yb + y, rand());
    const u = ((c + 0.5 + ((r + k) % 2 ? 0.25 : -0.25) + (rand() - 0.5) * 0.6) / cols) * 2 - 1;
    pos.set([u, y, Math.min(cutZ - (k + 0.5 + (rand() - 0.5) * 0.6) * dz, cutZ - size * 1.1), size], i * 4);
    const a = rand() * TAU, b = rand() * TAU, m = rand();   // a random turn
    q.set(Math.sqrt(1 - m) * Math.sin(a), Math.sqrt(1 - m) * Math.cos(a), Math.sqrt(m) * Math.sin(b), Math.sqrt(m) * Math.cos(b));
    quat.set([q.x, q.y, q.z, q.w], i * 4); info.set([type, rnd], i * 2);
  }
  const g = new THREE.InstancedBufferGeometry(); g.index = geo.index; g.instanceCount = n;
  g.setAttribute('position', geo.attributes.position); g.setAttribute('normal', geo.attributes.normal);
  g.setAttribute('iPos', new THREE.InstancedBufferAttribute(pos, 4)); g.setAttribute('iQuat', new THREE.InstancedBufferAttribute(quat, 4)); g.setAttribute('iInfo', new THREE.InstancedBufferAttribute(info, 2));

  const f = (x) => x.toFixed(4);
  const mat = patchMat(new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.05, flatShading: true }), {
    key: 'chargelumps', uniforms: { uDesc },
    vPars: /* glsl */`
attribute vec4 iPos; attribute vec4 iQuat; attribute vec2 iInfo; uniform float uDesc;
varying vec3 vC; varying vec2 vInfo;
${glslPW('chHwF', front)}${glslPW('chHwB', table(back))}
${glsl.size}`,
    vBegin: /* glsl */`{
  vec3 c = vec3(0.0, ${f(yb)} + mod(iPos.y - uDesc, ${f(H)}), iPos.z);
  float w = mix(chHwF(c.y), chHwB(c.y), clamp((${f(cutZ)} - c.z) / ${f(cutZ - back)}, 0.0, 1.0));
  c.x = clamp(iPos.x * 1.05, -1.0, 1.0) * (w - iPos.w * 0.5);
  // fewer lumps where the shaft is narrow; new ones grow in under the top
  float s = iPos.w * chargeSize(iInfo.x, c) * smoothstep(-0.05, 0.12, w / ${f(wMax)} - iInfo.y * 0.9) * smoothstep(${f(y1)}, ${f(y1 - pitch)}, c.y);
  vec3 p = position * s; p += 2.0 * cross(iQuat.xyz, cross(iQuat.xyz, p) + iQuat.w * p);
  transformed = c + p; vC = c; vInfo = iInfo;
}`,
    fPars: `varying vec3 vC; varying vec2 vInfo; vec3 gEm;\n${glsl.size}\n${glsl.look}`,
    color: /* glsl */`{ vec3 col; chargeLook(vInfo.x, vInfo.y, vC, col, gEm);
  float deep = clamp((${f(cutZ)} - vWPos.z) / ${f(cutZ - back)}, 0.0, 1.0);
  diffuseColor.rgb = col * mix(1.15, 0.25, deep) * (0.8 + 0.4 * bNoise(vWPos * ${f(4 / pitch)})); }`,
    // facets turned up and to the left glow brighter, so hot lumps keep their shape
    emissive: 'totalEmissiveRadiance += gEm * uFire * (0.4 + 0.75 * max(dot(normal, normalize(vec3(-0.45, 0.65, 0.6))), 0.0));',
  });
  mat.side = THREE.FrontSide;   // the cut stops in front of the lumps and never slices one
  const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.visible = false;
  return { mesh, count: n, update: (cz) => { mesh.visible = cz < cutZ + pitch * layers; } };
}
