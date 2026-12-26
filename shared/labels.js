/* =====================================================================
   Labels in the scene: clickable part labels and cross-section zone labels
   ---------------------------------------------------------------------
   A part is { name, at: [x, y, z], cam, text: [...], flip?, cut?, keepCut?, near? }:
     cut      shown only with the cross-section on (it marks something inside)
     keepCut  stays when the cross-section is on, even though its point lies
              within a solid on the sliced-away half
     near     shown only from within this many metres, to keep wide views clear
   With the cross-section on, outside labels stay; only labels on a clipped
   solid on the sliced-away half hide. Labels behind an occluder dim
   (.hid), labels under the page's UI or farther than `far` hide.
   A zone is { name, t: 'temperature · description' }; on narrow screens
   only the name and the temperature show.
   ===================================================================== */
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { $, V3, sstep } from './core.js';

/**
 * @param {object} o
 * @param {THREE.Scene} o.scene
 * @param {THREE.Camera} o.camera
 * @param {THREE.Plane} o.cutPlane
 * @param {Record<string, object>} o.parts
 * @param {(key: string) => void} o.onPick         called when a label is clicked
 * @param {() => boolean} o.isOn                    whether labels are switched on
 * @param {THREE.Object3D[]} [o.occluders]          solids that dim labels behind them (coarse stand-ins are cheapest)
 * @param {number} [o.far]                          hide labels farther than this from the camera
 * @param {number} [o.insideFar]                    hide the cross-section's own labels (zones and `cut` parts) farther than this
 * @param {number} [o.cutMargin]                    labels this close in front of the plane still count as behind it
 * @param {number} [o.clipMargin]                   how far around a clipped solid a label counts as on it
 * @param {number} [o.hidMargin]                    an occluder this close to the label doesn't dim it
 * @param {number} [o.perFrame]                     occlusion rays per frame (labels are tested in turn)
 */
export function createLabels({ scene, camera, cutPlane, parts, onPick, isOn, occluders = [], far = Infinity, insideFar = Infinity, cutMargin = 0.05, clipMargin = 0.2, hidMargin = 0.3, perFrame = 4 }) {
  const labelObjs = [], zoneObjs = [];
  Object.entries(parts).forEach(([key, part]) => {
    const el = document.createElement('button'); el.type = 'button'; el.className = 'lbl';
    el.innerHTML = '<i></i><span></span>'; el.querySelector('span').textContent = part.name;
    el.setAttribute('aria-label', `${part.name}: show details`);
    el.addEventListener('click', (e) => { e.stopPropagation(); onPick(key); });
    el.addEventListener('pointerdown', (e) => e.stopPropagation());
    if (part.flip) el.classList.add('flip');
    const obj = new CSS2DObject(el); obj.center.set(part.flip ? 1 : 0, 0.5); obj.position.set(...part.at); scene.add(obj);
    labelObjs.push({ key, obj, el, part, pos: obj.position.clone() });
  });

  // a zone label at `at`, with a leader line (and a dot) back to `from`
  function addZone(z, from, at, dotR = 0.03) {
    const el = document.createElement('div'); el.className = 'zone';
    el.innerHTML = '<b></b><span></span>'; el.querySelector('b').textContent = z.name;
    if (z.t.includes(' · ')) {
      // on narrow screens only the name and the temperature are shown (the <em> part is hidden)
      const [temp, desc] = z.t.split(' · '), em = document.createElement('em');
      em.textContent = ' · ' + desc; el.querySelector('span').append(temp, em);
    } else el.querySelector('span').textContent = z.t;
    const obj = new CSS2DObject(el); obj.center.set(0, 0.5); obj.position.copy(at); scene.add(obj);
    const geo = new THREE.BufferGeometry().setFromPoints([from, at]);
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthTest: false }));
    line.renderOrder = 20; scene.add(line);
    const dot = new THREE.Mesh(new THREE.SphereGeometry(dotR, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthTest: false }));
    dot.position.copy(from); dot.renderOrder = 21; scene.add(dot);
    const Z = { obj, el, line, dot }; zoneObjs.push(Z); return Z;
  }

  const raycaster = new THREE.Raycaster(), _v = V3();
  let labelRR = 0, uiN = 0;
  // labels that would sit under the title, the text panel or the controls are hidden
  const UI_SEL = ['.title h1', '.title p', '#panel', '#tools', '#nav'], uiRects = [], _lp = V3();
  function underUI(L) {
    _lp.copy(L.pos).project(camera);
    if (_lp.z > 1) return false;
    const x = (_lp.x + 1) / 2 * innerWidth, y = (1 - _lp.y) / 2 * innerHeight;
    if (!L.w) L.w = L.el.offsetWidth;
    const x0 = L.part.flip ? x - L.w : x, x1 = L.part.flip ? x : x + L.w;
    return uiRects.some((r) => x0 < r.right + 4 && x1 > r.left - 4 && y - 12 < r.bottom + 4 && y + 12 > r.top - 4);
  }
  // does a label mark something the cross-section slices? (its point lies within a solid that the cut plane clips)
  const _cb = new THREE.Box3();
  function onClipped(pos, margin) {
    let hit = false;
    scene.traverse((o) => {
      if (hit || !o.isMesh) return;
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      if (m && m.clippingPlanes && m.clippingPlanes.includes(cutPlane) && _cb.setFromObject(o).expandByScalar(margin).containsPoint(pos)) hit = true;
    });
    return hit;
  }
  function update(cutAmt) {
    const cutOn = cutAmt > 0.6, on = isOn();
    if (uiN++ % 15 === 0) { uiRects.length = 0; for (const sel of UI_SEL) { const e = $(sel); const r = e && e.getBoundingClientRect(); if (r && r.width > 0 && r.height > 0) uiRects.push(r); } }
    for (const L of labelObjs) {
      // with the cross-section on, outside labels stay, unless they mark a solid on the half that was sliced away
      const show = on && (L.part.cut ? cutOn && camera.position.distanceTo(L.pos) < insideFar : (!cutOn || L.pos.z <= cutPlane.constant + cutMargin || !(L.clipped ??= onClipped(L.pos, clipMargin)) || !!L.part.keepCut));
      L.obj.visible = show;
      if (show) { L.el.classList.toggle('far', camera.position.distanceTo(L.pos) > (L.part.near ?? far)); L.el.classList.toggle('off', underUI(L)); }
    }
    // test a few labels each frame for whether something solid hides them
    for (let n = 0; n < Math.min(perFrame, labelObjs.length); n++) {
      const L = labelObjs[labelRR++ % labelObjs.length];
      if (!L.obj.visible || L.part.cut) { L.el.classList.remove('hid'); continue; }
      const d = camera.position.distanceTo(L.pos);
      raycaster.set(camera.position, _v.copy(L.pos).sub(camera.position).normalize()); raycaster.far = d;
      const hit = raycaster.intersectObjects(occluders, false).filter((h) => h.point.z <= cutPlane.constant);   // sliced-away walls hide nothing
      L.el.classList.toggle('hid', hit.length > 0 && hit[0].distance < d - hidMargin);
    }
    for (const Z of zoneObjs) {
      const near = insideFar === Infinity ? 1 : 1 - sstep(insideFar * 0.85, insideFar, camera.position.distanceTo(Z.obj.position));
      const o = sstep(0.6, 1, cutAmt) * (on ? near : 0);
      Z.obj.visible = o > 0.02; Z.el.style.opacity = o; Z.line.material.opacity = 0.75 * o; Z.dot.material.opacity = o;
    }
  }
  return { labelObjs, zoneObjs, addZone, update };
}
