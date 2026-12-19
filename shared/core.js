/* =====================================================================
   Helpers shared by every entry: DOM, seeded randomness, noise, maths
   ===================================================================== */
import * as THREE from 'three';
import { SimplexNoise } from 'three/addons/math/SimplexNoise.js';

export const $ = (s) => document.querySelector(s);
export const setLoad = (t) => { const e = $('#loadmsg'); if (e) e.textContent = t; };

export function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// A page's own seeded generator and noise. Each page picks its seed; the
// scene is built from it, so the same seed gives the same scene every load.
export function makeRandom(seed, noiseSeed = 77) {
  const rand = mulberry32(seed);
  const rr = (a, b) => a + (b - a) * rand();
  const simplex = new SimplexNoise({ random: mulberry32(noiseSeed) });
  const n2 = (x, y) => simplex.noise(x, y);
  const n3 = (x, y, z) => simplex.noise3d(x, y, z);
  const fbm2 = (x, y, o = 4) => { let s = 0, a = 0.5, f = 1; for (let i = 0; i < o; i++) { s += a * n2(x * f, y * f); f *= 2.03; a *= 0.5; } return s; };
  const fbm3 = (x, y, z, o = 4) => { let s = 0, a = 0.5, f = 1; for (let i = 0; i < o; i++) { s += a * n3(x * f, y * f, z * f); f *= 2.03; a *= 0.5; } return s; };
  return { rand, rr, simplex, n2, n3, fbm2, fbm3 };
}

export const { clamp, lerp, degToRad, radToDeg } = THREE.MathUtils;
export const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const C = (h) => new THREE.Color(h);
export const TAU = Math.PI * 2;
export const easeIO = (t) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
export const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
export const f4 = (x) => Number(x).toFixed(4);

// linear interpolation through a table of [x, y] rows, clamped at both ends
export function piecewise(table, x) {
  if (x <= table[0][0]) return table[0][1];
  for (let i = 1; i < table.length; i++) {
    if (x <= table[i][0]) { const [x0, y0] = table[i - 1], [x1, y1] = table[i]; return y0 + (y1 - y0) * (x - x0) / (x1 - x0); }
  }
  return table[table.length - 1][1];
}
// the same table as a GLSL function `float name(float y)`
export function glslPW(name, table) {
  let s = `float ${name}(float y){\n  if (y < ${f4(table[0][0])}) return ${f4(table[0][1])};\n`;
  for (let i = 1; i < table.length; i++) {
    const [y0, t0] = table[i - 1], [y1, t1] = table[i];
    s += `  if (y < ${f4(y1)}) return mix(${f4(t0)}, ${f4(t1)}, (y - ${f4(y0)}) / ${f4(y1 - y0)});\n`;
  }
  return s + `  return ${f4(table[table.length - 1][1])};\n}\n`;
}

// black → dull red → orange → yellow-white, for glowing iron, slag and fire (matches heatRamp in GLSL)
export function heatRampJS(t, out = new THREE.Color()) {
  t = clamp(t, 0, 1);
  const mix = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  let c = mix([0, 0, 0], [0.45, 0.02, 0], sstep(0, 0.25, t));
  c = mix(c, [1, 0.22, 0.02], sstep(0.2, 0.5, t));
  c = mix(c, [1, 0.55, 0.12], sstep(0.45, 0.75, t));
  c = mix(c, [1, 0.86, 0.6], sstep(0.72, 1, t));
  return out.setRGB(c[0], c[1], c[2]);
}
