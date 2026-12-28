/* =====================================================================
   Parts for the landing page's background scenes
   ---------------------------------------------------------------------
   mats()            the materials, made once and used by all three scenes
   gritty(mat, o)    fine unevenness (colour, roughness, bumps) in the
                     object's own space, so it turns with a wheel; glow:
                     GLSL that adds to totalEmissiveRadiance, with vOP the
                     position on the object
   pulley, gear      wheels on a z axis, centred on the origin
   meshAngle         the angle that makes a driven gear mesh with its driver
   belt              an open flat belt round two pulleys, moved by run(s)
   fitCamera         frames a box of w × h metres in the free part of the page
   ===================================================================== */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { V3, C, TAU } from '../shared/core.js';
import { GLSL_COMMON } from '../shared/glsl.js';
import { canvasTex, putField, tileFbm, makeLeatherTex } from '../shared/textures.js';

let detail;
const detailTex = () => detail ??= canvasTex(256, (g, S) => {
  const a = tileFbm(S, 4, 5, 21), b = tileFbm(S, 32, 3, 22);
  putField(g, S, (x, y, i) => { const v = 255 * Math.min(1, Math.max(0, 0.5 + (a[i] - 0.5) * 1.3 + (b[i] - 0.5) * 0.7)); return [v, v, v]; });
}, { srgb: false });

export function gritty(mat, { scale = 1, tint = 0.5, rough = 0.5, bump = 0.01, glow = '', uniforms = {}, key = '' } = {}) {
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uDet: { value: detailTex() }, uDetK: { value: new THREE.Vector4(scale, tint, rough, bump) } }, uniforms);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vOP; varying vec3 vON;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvOP = position; vON = normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vOP; varying vec3 vON; uniform sampler2D uDet; uniform vec4 uDetK; float gDet;
      ${glow ? GLSL_COMMON : ''}
      ${Object.keys(uniforms).map((u) => `uniform float ${u};`).join(' ')}
      float triDet(vec3 p, vec3 n){ vec3 w = pow(abs(n) + 1e-3, vec3(4.0)); w /= w.x + w.y + w.z; return texture2D(uDet, p.zy).r * w.x + texture2D(uDet, p.xz).r * w.y + texture2D(uDet, p.xy).r * w.z; }`)
      .replace('#include <map_fragment>', '#include <map_fragment>\ngDet = triDet(vOP * uDetK.x, normalize(vON)); diffuseColor.rgb *= 1.0 + (gDet - 0.5) * 2.0 * uDetK.y;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor + (gDet - 0.5) * uDetK.z, 0.08, 1.0);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      { vec3 sp = -vViewPosition, dx = dFdx(sp), dy = dFdy(sp), r1 = cross(dy, normal), r2 = cross(normal, dx); float dt = dot(dx, r1);
        vec3 gr = sign(dt) * (dFdx(gDet) * r1 + dFdy(gDet) * r2) * uDetK.w; normal = normalize(abs(dt) * normal - gr); }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${glow}`);
  };
  mat.customProgramCacheKey = () => `gritty-${key}`;
  return mat;
}

let M;
export function mats() {
  if (M) return M;
  const std = (color, roughness, metalness, o) => gritty(new THREE.MeshStandardMaterial({ color: C(color), roughness, metalness }), o);
  return M = {
    iron: std('#4b4845', 0.55, 0.85, { scale: 1.7, tint: 0.45, rough: 0.5, bump: 0.005 }),
    dark: std('#2a2827', 0.7, 0.7, { scale: 1.5, tint: 0.4, rough: 0.4, bump: 0.009 }),
    bright: std('#a39c93', 0.32, 0.95, { scale: 2.5, tint: 0.25, rough: 0.35, bump: 0.003 }),
    brass: std('#a9783a', 0.4, 0.9, { scale: 2, tint: 0.35, rough: 0.4, bump: 0.004 }),
    wood: std('#5d412a', 0.85, 0, { scale: 0.8, tint: 0.75, rough: 0.3, bump: 0.011 }),
    brick: std('#4a2f25', 0.95, 0, { scale: 0.9, tint: 0.7, rough: 0.1, bump: 0.05 }),
    earth: std('#3a2f27', 1, 0, { scale: 0.6, tint: 0.8, rough: 0.1, bump: 0.07 }),
    sand: std('#6e5a45', 1, 0, { scale: 1.6, tint: 0.35, rough: 0.05, bump: 0.035 }),
    clay: std('#7d6450', 0.95, 0, { scale: 1.8, tint: 0.45, rough: 0.1, bump: 0.03 }),
    leather: new THREE.MeshStandardMaterial({ map: makeLeatherTex(), roughness: 0.62, metalness: 0 }),
  };
}

export function mesh(geo, mat, parent, at = [0, 0, 0], { cast = true, receive = true } = {}) {
  const m = new THREE.Mesh(geo, mat); m.position.set(...at); m.castShadow = cast; m.receiveShadow = receive; parent.add(m); return m;
}
const plain = (g) => { const o = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(o.attributes)) if (!['position', 'normal', 'uv'].includes(k)) o.deleteAttribute(k); return o; };
export const merge = (list) => mergeGeometries(list.map(plain));
export const cyl = (r, len, axis = 'z', seg = 24, r2 = r) => { const g = new THREE.CylinderGeometry(r2, r, len, seg); if (axis === 'z') g.rotateX(Math.PI / 2); else if (axis === 'x') g.rotateZ(-Math.PI / 2); return g; };

// a dim surround so metal has something to reflect: one cool opening above, one warm glow low down
export function makeEnv(renderer) {
  const s = new THREE.Scene(), box = (c, k, size, at) => { const m = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshBasicMaterial({ color: C(c).multiplyScalar(k), side: THREE.DoubleSide })); m.position.set(...at); s.add(m); };
  box('#1a1512', 0.5, [20, 12, 20], [0, 3, 0]);
  box('#a9c0dc', 5, [5, 0.1, 3], [-4, 8.5, 2]); box('#ff8a3d', 5, [0.1, 2.5, 5], [9, 0, 1]); box('#ff9a55', 1.6, [6, 1.5, 0.1], [-2, -1.5, 9]);
  const pm = new THREE.PMREMGenerator(renderer), t = pm.fromScene(s, 0.03).texture; pm.dispose(); return t;
}

/* ---------- wheels, all turning about z ---------- */
function spokes(n, r0, r1, thick, wide) {
  return Array.from({ length: n }, (_, i) => {
    const g = new THREE.CylinderGeometry(thick * 0.72, thick, r1 - r0, 10); g.scale(1, 1, wide); g.translate(0, (r0 + r1) / 2, 0); return g.rotateZ(i / n * TAU);
  });
}
const ring = (prof, seg = 72) => new THREE.LatheGeometry(prof.map(([r, z]) => new THREE.Vector2(r, z)), seg).rotateX(Math.PI / 2);
const hub = (r, w, bore) => ring([[bore, -w / 2], [r * 0.92, -w / 2], [r, -w / 2 + 0.015], [r, w / 2 - 0.015], [r * 0.92, w / 2], [bore, w / 2]], 28);

export function pulley(r, width, { n = 6, rim = 0.05, bore = 0.055 } = {}) {
  const w = width / 2, crown = r * 0.012;
  return merge([ring([[r - rim, -w], [r - crown, -w], [r, 0], [r - crown, w], [r - rim, w], [r - rim - 0.03, 0], [r - rim, -w]]), hub(bore * 2.3, width * 1.25, bore), ...spokes(n, bore * 2, r - rim, Math.max(0.022, r * 0.042), 0.6)]);
}
export const PITCH = 0.052;                       // gear module: pitch radius = PITCH * teeth / 2
export function gear(teeth, width, { n = 6, bore = 0.055 } = {}) {
  const R = PITCH * teeth / 2, ro = R + PITCH * 0.9, ri = R - PITCH * 1.1, st = TAU / teeth, s = new THREE.Shape();
  for (let i = 0; i < teeth; i++) for (const [k, r] of [[-0.31, ri], [-0.15, ro], [0.15, ro], [0.31, ri]]) { const a = (i + k) * st, x = Math.cos(a) * r, y = Math.sin(a) * r; if (i || k !== -0.31) s.lineTo(x, y); else s.moveTo(x, y); }
  const inner = ri - Math.max(0.05, R * 0.09), solid = R < 0.5, hole = new THREE.Path(); hole.absarc(0, 0, solid ? bore : inner, 0, TAU, true); s.holes.push(hole);
  const rim = new THREE.ExtrudeGeometry(s, { depth: width - 0.012, bevelEnabled: true, bevelSize: 0.006, bevelThickness: 0.006, bevelSegments: 1, curveSegments: 40 }).translate(0, 0, -width / 2 + 0.006);
  return merge([rim, hub(bore * 2.4, width * 1.35, bore), ...(solid ? [] : spokes(n, bore * 2, inner, R * 0.055, 0.6))]);
}
export const gearR = (teeth) => PITCH * teeth / 2;
// tooth 0 of each gear lies along +x; phi is the direction from the driver's centre to the driven one's
export const meshAngle = (a1, n1, n2, phi) => phi + Math.PI + Math.PI / n2 - (a1 - phi) * n1 / n2;

export function belt(c1, r1, c2, r2, z, width, mat, parent) {
  const dx = c2[0] - c1[0], dy = c2[1] - c1[1], d = Math.hypot(dx, dy), phi = Math.atan2(dy, dx), al = Math.acos((r1 - r2) / d);
  const pts = [], arc = (c, r, a0, a1, n) => { for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; pts.push([c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r, Math.cos(a), Math.sin(a)]); } };
  arc(c1, r1, phi + al, phi - al + TAU, 48); arc(c2, r2, phi - al, phi + al, 32); pts.push(pts[0]);
  const s = [0]; for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const L = s.at(-1), reps = Math.max(1, Math.round(L / 0.6)), th = 0.014, w = width / 2, pos = [], uv = [], nor = [], idx = [];
  // four faces: outside, inside and the two edges
  for (const [[ra, za], [rb, zb], n] of [[[th, -w], [th, w], [1, 0]], [[0, w], [0, -w], [-1, 0]], [[0, -w], [th, -w], [0, -1]], [[th, w], [0, w], [0, 1]]]) {
    const b = pos.length / 3;
    pts.forEach(([x, y, nx, ny], i) => {
      for (const [r, zz, v] of [[ra, za, 0], [rb, zb, 1]]) { pos.push(x + nx * r, y + ny * r, z + zz); nor.push(nx * n[0], ny * n[0], n[1]); uv.push(s[i] / L * reps, v * width / 0.6); }
      if (i) { const k = b + i * 2; idx.push(k - 2, k, k - 1, k - 1, k, k + 1); }
    });
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  const m = mat.clone(); m.map = mat.map.clone(); m.side = THREE.DoubleSide; mesh(g, m, parent);
  // the laced joint, which shows the belt is moving
  const joint = mesh(merge([new THREE.BoxGeometry(0.1, 0.012, width * 0.96), ...[-0.03, 0.03].flatMap((x) => [-0.3, -0.1, 0.1, 0.3].map((k) => new THREE.BoxGeometry(0.03, 0.022, 0.014).translate(x, 0, k * width)))]), mats().clay, parent);
  return (dist) => {                               // dist: metres the belt has travelled, + = anticlockwise
    m.map.offset.x = -(dist / L * reps) % 1;
    const q = ((dist % L) + L) % L; let i = 1; while (s[i] < q) i++;
    const k = (q - s[i - 1]) / (s[i] - s[i - 1] || 1), [ax, ay, anx, any] = pts[i - 1], [bx, by, bnx, bny] = pts[i], nx = anx + (bnx - anx) * k, ny = any + (bny - any) * k;
    joint.position.set(ax + (bx - ax) * k + nx * 0.018, ay + (by - ay) * k + ny * 0.018, z); joint.rotation.z = Math.atan2(ny, nx) - Math.PI / 2;
  };
}

/* ---------- framing ---------- */
// The words take the left side of a wide page and the top of a tall one; the subject gets the rest.
export function fitCamera(cam, { target, dir, w, h }, W, H, tall) {
  const fov = 32, k = 2 * Math.tan(fov * Math.PI / 360), aspect = W / H, aw = tall ? 1.12 : 0.62, ah = tall ? 0.56 : 0.94;
  const dist = Math.max(h / (ah * k), w / (aw * k * aspect));
  cam.fov = fov; cam.aspect = aspect; cam.near = 0.1; cam.far = 60;
  cam.setViewOffset(W, H, tall ? 0 : -0.19 * W, tall ? -0.2 * H : 0, W, H);
  cam.userData.fit = { t: V3(...target), d: V3(...dir).normalize(), dist };
}
const UP = V3(0, 1, 0);
export function placeCamera(cam, yaw, push, shake = 0) {
  const { t, d, dist } = cam.userData.fit;
  cam.position.copy(d).applyAxisAngle(UP, yaw).multiplyScalar(dist * push).add(t); cam.position.y += shake; cam.lookAt(t.x, t.y + shake * 0.5, t.z);
}
