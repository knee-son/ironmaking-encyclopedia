/* =====================================================================
   Things that flow: ribbons over the ground, molten metal, water
   ---------------------------------------------------------------------
   ribbon(points, width, lift, n)  a strip along a path; attribute aFlow =
                                   (how far along 0..1, across 0..1)
   lavaMat(patchMat, U, key, o)    glowing iron or slag on a ribbon, up to
                                   the moving front U.uFront, U.uFlowHeat hot; gain: brightness
   waterMat(patchMat, skyU, key, o) outdoor water reflecting the sky (sky.js)
   ===================================================================== */
import * as THREE from 'three';
import { SKY_GLSL } from './sky.js';
import { V3, C } from './core.js';

export function ribbon(points, width, lift = 0, nSeg = 80) {
  const curve = points.isCurve ? points : new THREE.CatmullRomCurve3(points, false, 'centripetal'), w = typeof width === 'function' ? width : () => width;
  const pos = [], fl = [], idx = [], side = V3(), T = V3(), P = V3(), up = V3(0, 1, 0);
  for (let i = 0; i <= nSeg; i++) {
    const t = i / nSeg; curve.getPointAt(t, P); curve.getTangentAt(t, T); side.crossVectors(T, up).normalize();
    for (let j = 0; j < 3; j++) { const o = (j - 1) * w(t) * 0.5; pos.push(P.x + side.x * o, P.y + lift + (j === 1 ? 0.008 : 0), P.z + side.z * o); fl.push(t, j / 2); }
    if (i < nSeg) { const b = i * 3; idx.push(b, b + 1, b + 3, b + 1, b + 4, b + 3, b + 1, b + 2, b + 4, b + 2, b + 5, b + 4); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aFlow', new THREE.Float32BufferAttribute(fl, 2)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

const FLOW_V = { vPars: 'attribute vec2 aFlow; varying vec2 vFlow;', vMain: 'vFlow = aFlow;' };

export function lavaMat(patchMat, U, key, { hot = true, planes = null, gain = hot ? 3.4 : 2.2 } = {}) {
  return patchMat(new THREE.MeshStandardMaterial({ color: C(hot ? '#24201d' : '#1a1210'), roughness: hot ? 0.45 : 0.35, metalness: hot ? 0.4 : 0.1, side: THREE.DoubleSide }), {
    planes: planes || undefined, clip: !!planes, key, uniforms: U, cap: 'diffuseColor.rgb *= 0.6;', ...FLOW_V,
    fPars: 'uniform float uFront; uniform float uFlowHeat; varying vec2 vFlow;', discard: 'if (vFlow.x > uFront) discard;',
    emissive: /* glsl */`{
      float n = bFbm(vec3(vFlow.x * 30.0 - uTime * 1.8, vFlow.y * 3.0, 0.0));
      float crust = smoothstep(0.55, 0.78, bFbm(vec3(vFlow.x * 14.0 - uTime * 0.4, vFlow.y * 4.0, 5.0)));
      float edge = smoothstep(0.0, 0.35, vFlow.y) * smoothstep(1.0, 0.65, vFlow.y);
      float h = uFlowHeat * (${hot ? '0.84 + 0.16 * n' : '0.62 + 0.3 * n'}) * (1.0 - ${hot ? '0.2' : '0.45'} * crust) * mix(0.6, 1.0, edge) * smoothstep(uFront, uFront - 0.02, vFlow.x);
      totalEmissiveRadiance += heatRamp(h * ${hot ? '1.0' : '0.8'}) * h * ${gain.toFixed(2)};
    }`,
  });
}

/* speed: metres a second along a ribbon (still water: 0, for a plain mesh without aFlow);
   length: the ribbon's length in metres; across: ripples across it (more for a wide stream); foam: 0..1, or GLSL giving it from vFlow and vWPos */
export function waterMat(patchMat, skyU, key, { color = '#2f3a35', speed = 0, length = 1, across = 1.6, foam = '0.0', ripple = 0.1 } = {}) {
  const fl = speed > 0, k = (x) => Number(x).toFixed(4);
  const { uTop, uMid, uHor, uGround, uSunDir, uSunCol, uSunSize } = skyU;
  return patchMat(new THREE.MeshStandardMaterial({ color: C(color), roughness: 0.3, side: THREE.DoubleSide }), {
    clip: false, key, uniforms: { uTop, uMid, uHor, uGround, uSunDir, uSunCol, uSunSize }, ...(fl ? FLOW_V : {}),
    fPars: `uniform vec3 uTop, uMid, uHor, uGround, uSunCol, uSunDir; uniform float uSunSize; vec3 gNw; ${fl ? 'varying vec2 vFlow;' : ''}\n${SKY_GLSL}\nvec2 wuv(){ return ${fl ? `vec2(vFlow.x * ${k(length)} * 1.1 - uTime * ${k(speed)}, vFlow.y * ${k(across)})` : 'vWPos.xz * 1.3 + vec2(uTime * 0.05, uTime * 0.03)'}; }`,
    color: /* glsl */`{
      float fm = clamp(${foam}, 0.0, 1.0) * smoothstep(0.35, 0.7, bFbm(vec3(wuv() * vec2(2.2, 5.0), uTime * 0.6)));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.72, 0.74, 0.72), fm);
    }`,
    normal: /* glsl */`{
      vec2 wp = wuv() * 1.6; float tt = uTime * 0.35, e = 0.06;
      float h0 = bFbm(vec3(wp, tt)), hx = bFbm(vec3(wp + vec2(e, 0.0), tt)), hz = bFbm(vec3(wp + vec2(0.0, e), tt));
      gNw = normalize(vec3(-(hx - h0) / e * ${k(ripple)}, 1.0, -(hz - h0) / e * ${k(ripple)}));
      normal = normalize((viewMatrix * vec4(gNw, 0.0)).xyz);
    }`,
    emissive: /* glsl */`{
      vec3 V = normalize(vWPos - cameraPosition); vec3 R = reflect(V, gNw); R.y = abs(R.y) + 0.02;
      float fres = 0.03 + 0.97 * pow(1.0 - max(dot(-V, gNw), 0.0), 5.0);
      totalEmissiveRadiance += skyCol(R) * fres * 0.42;
    }`,
  });
}
