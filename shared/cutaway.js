/* =====================================================================
   Shared uniforms, the cross-section plane and a material patcher
   ---------------------------------------------------------------------
   Furnace parts are closed solids. When the cut plane removes their front
   half, the back faces seen through the cut are shaded as a flat "section"
   (cap) colour, which reads as a solid sliced in two. The cap is shaded
   at the point where the view ray crosses the plane (`capP` in GLSL).
   Solids that hold other things (a charge, molten iron, walls) can also
   write that point's depth (`capDepth: true`), so the section behaves like
   a real surface; that needs `SU.uProjView`, which the loop refreshes
   every frame after `camera.updateMatrixWorld()`.

   patchMat(mat, o) options, all optional:
     key        program cache key (give every differently patched material its own)
     clip       false: not cut by the cross-section
     planes     clip by these planes (intersection) instead of [cutPlane]
     recess     cut this far behind the plane, leaving room for what lies in front (not with `planes`)
     uniforms   extra uniforms
     vPars vMain vBegin            vertex shader additions
     fPars color cap emissive normal discard post capDepth   fragment additions
     inside      GLSL condition: is `capP` inside the solid? Needed with capDepth when the
                 plane can miss the solid (many small ones in a mesh) or cross a hollow.
                 Back faces are then drawn only where they are caps
   ===================================================================== */
import * as THREE from 'three';
import { GLSL_COMMON } from './glsl.js';
import { clamp, lerp, easeIO } from './core.js';

/**
 * @param {object} o
 * @param {number} o.FY        height of the furnace floor, exposed to GLSL as FY
 * @param {string} [o.glsl]    page GLSL added to every patched fragment shader
 * @param {number} o.noCut     a z beyond everything: the plane's position when the cross-section is off
 * @param {number} o.from      z where the cut starts sweeping in
 * @param {number} o.to        z where the cut stops
 * @param {number} [o.dur]     seconds for the sweep
 */
export function createCutaway({ FY, glsl = '', noCut, from, to, dur = 1.3 }) {
  const SU = {
    uTime: { value: 0 },
    uFire: { value: 1 },      // how hard the furnace is burning (0..1)
    uBlast: { value: 0 },     // instantaneous bellows blast (0..1)
    uCutZ: { value: noCut },  // z of the cut plane (noCut = no cut)
    uCapLight: { value: new THREE.Color(0.45, 0.42, 0.4) },
    uProjView: { value: new THREE.Matrix4() },
  };
  const cutPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), noCut);
  const recessed = [];   // [plane, how far behind the cut]

  function patchMat(mat, o = {}) {
    const clip = o.clip !== false;
    if (clip) { mat.clippingPlanes = o.planes || [cutPlane]; mat.clipIntersection = !!o.planes; mat.clipShadows = true; mat.side = THREE.DoubleSide; }
    const back = o.recess || 0;
    if (clip && back) { const p = new THREE.Plane(new THREE.Vector3(0, 0, -1), cutPlane.constant - back); recessed.push([p, back]); mat.clippingPlanes = [p]; }
    const key = (clip ? 'c:' : 'n:') + (o.key || 'x');
    mat.customProgramCacheKey = () => key;
    mat.onBeforeCompile = (sh) => {
      for (const k in SU) sh.uniforms[k] = SU[k];
      if (o.uniforms) Object.assign(sh.uniforms, o.uniforms);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
varying vec3 vWPos;
varying vec3 vLPos;
${o.vPars || ''}`)
        .replace('#include <project_vertex>', `#include <project_vertex>
{ vec4 wp = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  wp = instanceMatrix * wp;
#endif
  vWPos = (modelMatrix * wp).xyz; vLPos = transformed; }
${o.vMain || ''}`);
      if (o.vBegin) sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
${o.vBegin}`);
      let fs = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vWPos;
varying vec3 vLPos;
uniform float uTime; uniform float uFire; uniform float uBlast; uniform float uCutZ; uniform vec3 uCapLight; uniform mat4 uProjView;
#define FY ${FY.toFixed(3)}
${GLSL_COMMON}
${glsl}
${o.fPars || ''}`);
      if (clip) {
        fs = fs.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
vec3 capP = vWPos; bool capHit = false;
if (!gl_FrontFacing) {
  // only where the view ray crosses the cut plane before reaching this face; with no cut
  // (or from behind the plane) the face keeps its own position and depth
  vec3 rd = vWPos - cameraPosition; float dz = rd.z; if (abs(dz) < 1e-5) dz = 1e-5;
  float ct = (uCutZ - ${back.toFixed(4)} - cameraPosition.z) / dz;
  if (ct > 0.0 && ct < 1.0) { capP = cameraPosition + rd * ct; capHit = true; }${o.inside ? `
  if (!capHit || !(${o.inside})) discard;` : ''}
}
${o.discard || ''}`).replace('#include <opaque_fragment>', `if (!gl_FrontFacing) { outgoingLight = diffuseColor.rgb * uCapLight + totalEmissiveRadiance; }
${o.capDepth ? '{ if (capHit) { vec4 cq = uProjView * vec4(capP, 1.0); gl_FragDepth = clamp((cq.z / cq.w) * 0.5 + 0.5, 0.0, 1.0); } else { gl_FragDepth = gl_FragCoord.z; } }' : ''}
#include <opaque_fragment>`);
      } else {
        fs = fs.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
vec3 capP = vWPos;
${o.discard || ''}`);
      }
      fs = fs.replace('#include <color_fragment>', `#include <color_fragment>
${o.color || ''}
${clip ? `if (!gl_FrontFacing) { ${o.cap || 'diffuseColor.rgb *= 0.55;'} }` : ''}`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
${o.emissive || ''}`);
      if (o.normal) fs = fs.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
${o.normal}`);
      if (o.post) fs = fs.replace('#include <opaque_fragment>', `${o.post}
#include <opaque_fragment>`);
      sh.fragmentShader = fs;
    };
    return mat;
  }

  // eases S.cut toward S.cutT and moves the plane; returns the plane's z
  function sweep(S, rdt) {
    S.cut = clamp(S.cut + Math.sign(S.cutT - S.cut) * rdt / dur, Math.min(S.cut, S.cutT), Math.max(S.cut, S.cutT));
    const cz = S.cut <= 0.0001 ? noCut : lerp(from, to, easeIO(S.cut));
    cutPlane.constant = cz; SU.uCutZ.value = cz;
    for (const [p, back] of recessed) p.constant = cz - back;
    return cz;
  }

  return { SU, cutPlane, patchMat, sweep };
}
