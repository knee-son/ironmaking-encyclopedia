/* =====================================================================
   The landing page's background: an anvil being struck → wheels and
   pulleys → iron being poured, each fading into the next, on a loop
   ---------------------------------------------------------------------
   It only decorates. The timeline's own script in index.html doesn't wait
   for it, and with no WebGL (or no CDN) the page keeps its plain backdrop.
   It tells that script about itself through an event on window:
     landing-ready   the first frame is on the canvas (or there won't be one)
   One scene is built before the first frame, the others just after it.
   ===================================================================== */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { $, sstep, reduceMotion } from '../shared/core.js';
import { fitCamera, placeCamera, makeEnv } from './kit.js';
import { createForge } from './forge.js';
import { createMachine } from './machine.js';
import { createCasting } from './casting.js';

// The picture sits behind words, so it is graded dark: each scene's own exposure sets how much of it comes
// out of the shadows, then BRIGHTNESS, after tone mapping, caps the hot metal, which exposure barely dims.
// VIGNETTE is how much of the light the corners lose.
const BRIGHTNESS = 0.6, VIGNETTE = 0.85;
const GRADE = {
  uniforms: { tDiffuse: { value: null }, uBright: { value: BRIGHTNESS }, uVig: { value: VIGNETTE } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  // the half-step of noise hides banding in the darks
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uBright, uVig; varying vec2 vUv;
    void main(){ float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
      float v = 1.0 - uVig * smoothstep(0.3, 1.0, length(vUv - 0.5) * 1.4142);
      gl_FragColor = vec4(texture2D(tDiffuse, vUv).rgb * uBright * v + n / 255.0, 1.0); }`,
};
const FADE = 2.4;                                  // seconds two scenes overlap
const say = (type, detail) => dispatchEvent(new CustomEvent(type, { detail }));

// draws one scene, or two mixed while one fades into the other
class ScenesPass extends Pass {
  constructor(samples) {
    super(); this.a = this.b = null; this.mix = 0;
    // only the scenes are multisampled; the full-screen passes after them needn't be
    this.ra = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples }); this.rt = this.ra.clone();
    this.quad = new FullScreenQuad(new THREE.ShaderMaterial({ uniforms: { tA: { value: this.ra.texture }, tB: { value: this.rt.texture }, k: { value: 0 } }, depthTest: false, depthWrite: false,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: 'uniform sampler2D tA, tB; uniform float k; varying vec2 vUv; void main(){ gl_FragColor = mix(texture2D(tA, vUv), texture2D(tB, vUv), k); }' }));
  }
  setSize(w, h) { this.ra.setSize(w, h); this.rt.setSize(w, h); }
  render(renderer, write) {
    const draw = (s, to) => { renderer.setRenderTarget(to); renderer.clear(); renderer.render(s.scene, s.camera); };
    draw(this.a, this.ra); if (this.b) draw(this.b, this.rt);
    this.quad.material.uniforms.k.value = this.b ? this.mix : 0; renderer.setRenderTarget(write); this.quad.render(renderer);
  }
}

async function start() {
  const canvas = $('#bg'), phone = matchMedia('(pointer: coarse) and (max-width: 900px)').matches;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  const samples = phone ? 2 : 4, composer = new EffectComposer(renderer), pass = new ScenesPass(samples), bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.55, 0.5, 0.9);
  composer.addPass(pass); composer.addPass(bloom); composer.addPass(new OutputPass());
  const grade = new ShaderPass(GRADE); composer.addPass(grade);
  function draw() {
    const a = pass.a.exposure; renderer.toneMappingExposure = pass.b ? a + (pass.b.exposure - a) * pass.mix : a; composer.render();
  }

  const env = makeEnv(renderer), scenes = [], makers = [createForge, createMachine, createCasting];
  let ratio = Math.min(devicePixelRatio, phone ? 1.25 : 1.5), W = 0, H = 0;
  function resize(force) {
    const w = canvas.clientWidth, h = canvas.clientHeight; if (!force && w === W && h === H) return; W = w; H = h;
    renderer.setPixelRatio(ratio); renderer.setSize(W, H, false); composer.setPixelRatio(ratio); composer.setSize(W, H);
    for (const s of scenes) if (s) fitCamera(s.camera, s.frame, W, H);
    if (!playing && scenes[cur]) { advance(0); draw(); }
  }
  async function make(i) {
    const s = makers[i](env); fitCamera(s.camera, s.frame, W, H); s.enter(); s.t = 0; step(s, 0.001);
    renderer.setRenderTarget(pass.rt);              // compile for the target it will be drawn to, then draw once:
    const compiling = renderer.compileAsync(s.scene, s.camera); renderer.setRenderTarget(null); await compiling; // shadows and buffers
    renderer.setRenderTarget(pass.rt); renderer.render(s.scene, s.camera); renderer.setRenderTarget(null); scenes[i] = s; // are set up on first use
  }

  let cur = 0, next = -1, playing = false, raf = 0, last = 0, half = false;
  function step(s, dt) {
    s.t += dt; const v = s.update(s.t, dt); placeCamera(s.camera, v.yaw, v.push, v.shake); v.face?.();
  }
  function advance(dt) {
    const a = scenes[cur]; step(a, dt);
    if (next < 0 && a.t > a.dur - FADE) { const n = (cur + 1) % makers.length; if (scenes[n]) { next = n; scenes[n].enter(); scenes[n].t = 0; } }
    if (next >= 0) {
      const b = scenes[next]; step(b, dt); const k = b.t / FADE;
      if (k >= 1) { cur = next; next = -1; } else { pass.a = a; pass.b = b; pass.mix = sstep(0, 1, k); return; }
    }
    pass.a = scenes[cur]; pass.b = null;
  }

  // lower the resolution where frames come slowly; on a machine that still can't keep up, leave a still
  const slow = { n: 0, late: 0, stuck: 0 }; // counted, not averaged: building a scene causes a few long frames
  function watch(gap) {
    if (document.hidden || gap > 1) return;
    if (gap > 1 / 38) slow.late++; if (gap > 1 / 10) slow.stuck++; if (++slow.n < 60) return;
    const { late, stuck } = slow; slow.n = slow.late = slow.stuck = 0; if (late < 36) return;
    if (ratio > 0.6) { ratio = Math.max(0.55, ratio * 0.75); resize(true); } else if (stuck > 36) play(false);
  }
  function tick(now) {
    raf = requestAnimationFrame(tick);
    // once the page is scrolled down to the cards, every other frame is enough
    const calm = scrollY > innerHeight * 0.7; half = calm && !half; if (half) return;
    const gap = (now - last) / 1000; last = now; if (!calm) watch(gap);
    advance(Math.min(Math.max(gap, 0), 0.05)); draw();
  }
  function play(on) {
    if (on === playing) return; playing = on; cancelAnimationFrame(raf);
    if (on) { last = performance.now(); slow.n = slow.late = slow.stuck = 0; raf = requestAnimationFrame(tick); }
  }

  resize(); await make(0);
  const want = !reduceMotion;
  if (!want) for (const s = scenes[0]; s.t < s.still;) step(s, 1 / 60);   // a still with the sparks in the air
  advance(0); draw();
  document.documentElement.classList.add('bg-on'); say('landing-ready', true); play(want);

  new ResizeObserver(() => resize()).observe(canvas);
  canvas.addEventListener('webglcontextlost', () => { play(false); document.documentElement.classList.remove('bg-on'); });

  // for checks from the console: landing.show(1, 5) jumps to the second scene, 5 s in, and holds it
  window.landing = { scenes, renderer, bright: grade.uniforms.uBright, vignette: grade.uniforms.uVig, get ratio() { return ratio; }, get state() { return { cur, next, playing, t: scenes[cur].t, ratio }; }, play,
    show(i, t, blend) { play(false); next = -1; cur = i; const s = scenes[i]; s.enter(); s.t = 0; while (s.t < t) step(s, 1 / 60); if (blend) { advance(0); } else { pass.a = s; pass.b = null; } draw(); } };

  for (const i of [1, 2]) { await new Promise((r) => setTimeout(r, 600)); await make(i); }
}

start().catch((e) => { console.warn('Landing background off:', e.message); say('landing-ready', false); });
