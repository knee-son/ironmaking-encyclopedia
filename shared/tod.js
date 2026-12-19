/* =====================================================================
   Time of day: named presets that the scene eases between
   ---------------------------------------------------------------------
   A preset is a flat object; strings become Colors, [x, y, z] arrays
   become normalised Vector3s, numbers stay numbers. createTOD() keeps a
   live blend in `cur` and calls apply(cur) every frame. Pages put their
   own keys in the presets (fire brightness, smoke colour, …) and read
   them from `cur`.

   applyOutdoor(d, env) does the standard outdoor part: sky, fog, sky
   light, sun, exposure, bloom, cross-section cap light and the fill.
   It expects these keys: top mid hor ground sunCol sunI sunDir sunSize
   stars hemiSky hemiGround hemiI fillCol fillI fog fogD exposure bloom cap.
   ===================================================================== */
import { C, V3, lerp, easeIO, reduceMotion } from './core.js';

const todIn = (o) => { const r = {}; for (const k in o) r[k] = typeof o[k] === 'string' ? C(o[k]) : Array.isArray(o[k]) ? V3(...o[k]).normalize() : o[k]; return r; };
const cloneVal = (v) => v.clone ? v.clone() : v;

/**
 * @param {Record<string, object>} presets   e.g. { day: {...}, dusk: {...}, night: {...} }
 * @param {string} initial                   the preset shown on load
 * @param {(cur: object) => void} apply      pushes the blended values into the scene
 * @param {number} [dur]                     seconds for a change
 */
export function createTOD(presets, initial, apply, dur = 1.6) {
  const P = {}; for (const k in presets) P[k] = todIn(presets[k]);
  const cur = {}; for (const k in P[initial]) cur[k] = cloneVal(P[initial][k]);
  let from = null, to = P[initial], t = 1, name = initial;
  const buttons = () => document.querySelectorAll('[data-tod]');
  const mark = () => buttons().forEach((b) => { b.classList.toggle('on', b.dataset.tod === name); b.setAttribute('aria-pressed', b.dataset.tod === name); });
  function set(n) {
    from = {}; for (const k in cur) from[k] = cloneVal(cur[k]);
    to = P[n]; t = reduceMotion ? 0.999 : 0; name = n;
    mark();
  }
  function update(dt) {
    if (t < 1 && from) {
      t = Math.min(1, t + dt / dur); const e = easeIO(t);
      for (const k in cur) {
        const a = from[k], b = to[k];
        if (a.isColor) cur[k].copy(a).lerp(b, e); else if (a.isVector3) cur[k].copy(a).lerp(b, e).normalize(); else cur[k] = lerp(a, b, e);
      }
    }
    apply(cur);
  }
  buttons().forEach((b) => b.addEventListener('click', () => set(b.dataset.tod)));
  mark();
  update(0);
  return { cur, set, update, get name() { return name; } };
}

/**
 * @param {object} d    the blended preset
 * @param {object} env  { skyU, scene, hemi, sun, fill, renderer, bloomPass, SU, sunDist = 40, sunTarget = [0, 0, 0] }
 */
export function applyOutdoor(d, env) {
  const { skyU, scene, hemi, sun, fill, renderer, bloomPass, SU } = env;
  const sunDist = env.sunDist ?? 40, tg = env.sunTarget ?? [0, 0, 0];
  if (skyU) {
    skyU.uTop.value.copy(d.top); skyU.uMid.value.copy(d.mid); skyU.uHor.value.copy(d.hor); skyU.uGround.value.copy(d.ground);
    skyU.uSunDir.value.copy(d.sunDir); skyU.uSunCol.value.copy(d.sunCol); skyU.uSunSize.value = d.sunSize; skyU.uStars.value = d.stars;
  }
  scene.fog.color.copy(d.fog); scene.fog.density = d.fogD;
  hemi.color.copy(d.hemiSky); hemi.groundColor.copy(d.hemiGround); hemi.intensity = d.hemiI;
  sun.color.copy(d.sunCol); sun.intensity = d.sunI; sun.position.copy(d.sunDir).multiplyScalar(sunDist).add(V3(...tg)); sun.target.position.set(...tg);
  renderer.toneMappingExposure = d.exposure; bloomPass.strength = d.bloom;
  SU.uCapLight.value.setRGB(d.cap, d.cap * 0.93, d.cap * 0.86);
  fill.color.copy(d.fillCol); fill.intensity = d.fillI;
}
