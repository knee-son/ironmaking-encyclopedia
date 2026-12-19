/* =====================================================================
   Camera flights between views, and keeping the subject clear of the panel
   ===================================================================== */
import * as THREE from 'three';
import { $, V3, TAU, lerp, clamp, easeIO, reduceMotion } from './core.js';

// a view is { p: [x, y, z] camera position, t: [x, y, z] target }
export function createFlights(camera, controls) {
  const tw = { t: 1, dur: 2, p0: V3(), p1: V3(), t0: V3(), t1: V3() };
  const _v = V3(), _sp0 = new THREE.Spherical(), _sp1 = new THREE.Spherical(), _sp = new THREE.Spherical();
  // swings round the target (shortest way) while easing the distance, with a slight pull-back mid-flight
  function flyTo(cam, dur = 2) {
    tw.p0.copy(camera.position); tw.t0.copy(controls.target); tw.p1.set(...cam.p); tw.t1.set(...cam.t);
    _sp0.setFromVector3(_v.copy(tw.p0).sub(tw.t0)); _sp1.setFromVector3(_v.copy(tw.p1).sub(tw.t1));
    tw.r0 = _sp0.radius; tw.r1 = _sp1.radius; tw.ph0 = _sp0.phi; tw.ph1 = _sp1.phi; tw.th0 = _sp0.theta;
    tw.dth = ((_sp1.theta - _sp0.theta + Math.PI) % TAU + TAU) % TAU - Math.PI;
    tw.dur = reduceMotion ? 0.001 : Math.max(dur, 0.001); tw.t = 0;
  }
  function update(dt) {
    if (tw.t >= 1) return;
    tw.t = Math.min(1, tw.t + dt / tw.dur); const e = easeIO(tw.t);
    controls.target.lerpVectors(tw.t0, tw.t1, e);
    _sp.set(lerp(tw.r0, tw.r1, e) * (1 + 0.12 * Math.sin(Math.PI * e)), lerp(tw.ph0, tw.ph1, e), tw.th0 + tw.dth * e);
    camera.position.copy(controls.target).add(_v.setFromSpherical(_sp));
  }
  // cut straight to a view
  function jump(cam) { tw.t = 1; camera.position.set(...cam.p); controls.target.set(...cam.t); controls.update(); }
  controls.addEventListener('start', () => { tw.t = 1; });   // the reader grabbing the view ends a flight
  return { flyTo, update, jump, get flying() { return tw.t < 1; } };
}

// keep the subject centred in the part of the screen the panel leaves free
export function createViewOffset(camera, panel) {
  const off = { x: 0, y: 0, tx: 0, ty: 0 };
  function measure() {
    const W = innerWidth, H = innerHeight, r = panel.getBoundingClientRect();
    // on phones the panel sits at the bottom: centre the subject between the title and the panel
    if (W <= 760) { const tb = $('.title').getBoundingClientRect().bottom; off.tx = 0; off.ty = r.height > 0 ? clamp((H - r.top - tb) / 2, 0, H * 0.3) : 0; }
    else { off.tx = r.width > 0 ? -Math.min(r.right / 2, W * 0.25) : 0; off.ty = 0; }
  }
  return function update(rdt, snap, frameN) {
    if (frameN % 15 === 0 || snap) measure();
    const k = snap ? 1 : Math.min(1, rdt * 4);
    off.x += (off.tx - off.x) * k; off.y += (off.ty - off.y) * k;
    camera.setViewOffset(innerWidth, innerHeight, off.x, off.y, innerWidth, innerHeight);
  };
}
