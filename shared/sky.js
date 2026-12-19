/* =====================================================================
   Outdoor sky dome and daylight (for the pre-industrial, open-air entries)
   ---------------------------------------------------------------------
   The sky is a gradient dome with a sun disc and twinkling stars; its
   colours are driven by the time-of-day presets (see tod.js). SKY_GLSL's
   skyCol(dir) can be reused, e.g. for reflections in water, by a shader
   that declares the same uniforms (uTop, uMid, uHor, uGround, uSunCol,
   uSunDir, uSunSize).
   ===================================================================== */
import * as THREE from 'three';
import { GLSL_COMMON } from './glsl.js';
import { C, V3 } from './core.js';

export const SKY_GLSL = /* glsl */`
vec3 skyCol(vec3 d){
  d = normalize(d); float h = d.y; vec3 s = normalize(uSunDir);
  float sd = max(dot(d, s), 0.0);
  float az = max(dot(normalize(vec3(d.x, 0.0, d.z) + 1e-5), normalize(vec3(s.x, 0.0, s.z) + 1e-5)), 0.0);
  vec3 hor = mix(uMid, uHor, 0.35 + 0.65 * pow(az, 2.5));
  vec3 c = mix(hor, uMid, smoothstep(0.0, 0.2, h));
  c = mix(c, uTop, smoothstep(0.1, 0.62, h));
  c = mix(c, uGround, smoothstep(0.0, -0.07, h));
  c += uSunCol * (pow(sd, 6.0) * 0.25 + pow(sd, 48.0) * 0.5) * uSunSize;
  return c;
}`;

export function createSky(scene, SU, { radius = 600 } = {}) {
  const skyU = {
    uTop: { value: C('#16203d') }, uMid: { value: C('#5b4565') }, uHor: { value: C('#e3804a') }, uGround: { value: C('#1d1814') },
    uSunDir: { value: V3(-0.62, 0.1, -0.78).normalize() }, uSunCol: { value: C('#ff9a5c') }, uSunSize: { value: 1 }, uStars: { value: 0.2 }, uTime: SU.uTime,
  };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 24), new THREE.ShaderMaterial({
    uniforms: skyU, side: THREE.BackSide, depthWrite: false,
    vertexShader: /* glsl */`varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: /* glsl */`uniform vec3 uTop, uMid, uHor, uGround, uSunCol, uSunDir; uniform float uSunSize, uStars, uTime; varying vec3 vDir;
    ${GLSL_COMMON}
    ${SKY_GLSL}
    void main(){
      vec3 d = normalize(vDir); float h = d.y; float sd = max(dot(d, normalize(uSunDir)), 0.0);
      vec3 c = skyCol(d);
      c += uSunCol * smoothstep(0.99935, 0.99965, sd) * 6.0 * uSunSize;
      if (uStars > 0.001 && h > 0.0) {
        vec3 q = d * 260.0; vec3 id = floor(q); float r = bHash(id);
        float tw = 0.65 + 0.35 * sin(uTime * 1.7 + r * 80.0);
        float star = smoothstep(0.9972, 1.0, r) * smoothstep(0.42, 0.1, length(fract(q) - 0.5)) * smoothstep(0.02, 0.3, h) * tw;
        c += vec3(0.9, 0.95, 1.0) * star * uStars * 2.5;
      }
      gl_FragColor = vec4(c, 1.0);
    }`,
  }));
  sky.frustumCulled = false; sky.renderOrder = -10;
  scene.add(sky);
  return { skyU, sky };
}

// sky light, a shadowless fill from the viewer's side, and the shadow-casting sun
export function createDaylight(scene, { shadowMap = 2048, extent = 9, near = 0.5, far = 90, normalBias = 0.03 } = {}) {
  const hemi = new THREE.HemisphereLight(0x6f7fa8, 0x3a2a1e, 0.55);
  scene.add(hemi);
  // a soft, shadowless fill from the viewer's side so walls never read as flat silhouettes
  const fill = new THREE.DirectionalLight(0x9fb2e0, 0.5);
  scene.add(fill, fill.target);
  const sun = new THREE.DirectionalLight(0xff9a5c, 1.1);
  sun.castShadow = true; sun.shadow.mapSize.set(shadowMap, shadowMap);
  Object.assign(sun.shadow.camera, { left: -extent, right: extent, top: extent, bottom: -extent, near, far });
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = normalBias;
  scene.add(sun, sun.target);
  return { hemi, fill, sun };
}

// keeps the fill light over the viewer's shoulder: the camera's offset from the target, turned 35° and raised
export function makeFillFollower(fill, camera, controls, { dist = 10, lift = 6 } = {}) {
  const _v = V3(), _up = V3(0, 1, 0), _lift = V3(0, lift, 0);
  return () => {
    _v.subVectors(camera.position, controls.target).setY(0).normalize().applyAxisAngle(_up, 0.6);
    fill.position.copy(controls.target).addScaledVector(_v, dist).add(_lift); fill.target.position.copy(controls.target);
  };
}
