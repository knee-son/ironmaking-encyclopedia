/* =====================================================================
   Main loop
   ---------------------------------------------------------------------
   Each frame: camera flight and controls, time of day, fill light, view
   offset, the cross-section sweep, then the page's own update(dt, rdt,
   simT, cz), then labels, the projection matrix for capDepth, sound, and
   rendering. dt is simulation time (0 while paused), rdt real time.
   ===================================================================== */
import * as THREE from 'three';
import { $ } from './core.js';

export function startLoop({ stage, cutaway, S, flights, viewOffset, tod, followFill, labels, audio, update, mark = 'page' }) {
  const { scene, camera, controls, composer, labelRenderer } = stage;
  const { SU } = cutaway;
  const timer = new THREE.Timer(); timer.connect(document);
  const L = { simT: 0, frameN: 0, first: true };
  function tick(ts) {
    requestAnimationFrame(tick);
    timer.update(ts);
    const rdt = Math.min(timer.getDelta(), 0.05), dt = S.paused ? 0 : rdt;
    L.simT += dt; SU.uTime.value = L.simT; L.frameN++;
    flights.update(rdt); controls.update();
    if (tod) tod.update(rdt);
    if (followFill) followFill();
    viewOffset(rdt, L.first, L.frameN);
    const cz = cutaway.sweep(S, rdt);

    update(dt, rdt, L.simT, cz);
    labels.update(S.cut);

    camera.updateMatrixWorld();
    SU.uProjView.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (audio) audio.update(dt, rdt, S.paused);
    composer.render();
    labelRenderer.render(scene, camera);
    if (L.first) { L.first = false; $('#loading').classList.add('gone'); performance.mark(`${mark}-first-frame`); }
  }
  performance.mark(`${mark}-built`);
  tick();
  return L;
}
