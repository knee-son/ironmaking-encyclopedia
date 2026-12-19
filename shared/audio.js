/* =====================================================================
   Sound. Everything is synthesised with Web Audio, with no sound files.
   ---------------------------------------------------------------------
   Each source sits at its place in the scene (HRTF panners) and the
   listener rides the camera, so turning the view moves the sound.
   Browsers only allow sound after a click or a key press, so it starts on
   the first one. The Sound toggle (#tSnd, key M) is saved in localStorage.
   Pausing silences the `work` bus and keeps the `world` (ambience) bus.

   The page supplies its sources: createAudio({ sources(au) { ... return
   { build, frame } } }). sources() runs once the context exists; `au`
   holds the context, the buses and the building blocks below. build()
   creates the sources; frame(dt, rdt) drives them from the simulation
   (dt is simulation time, 0 while paused; rdt is real time).
   Use Math.random (au.ran), never the page's seeded rand, so the
   visuals don't change.
   ===================================================================== */
import { $, V3 } from './core.js';

export function createAudio({ camera, sources, storageKey = 'ironworks-sound', level = 0.9 }) {
  const A = { on: true, ctx: null };
  try { if (localStorage.getItem(storageKey) === '0') A.on = false; } catch (e) { /* ignore */ }
  let ctx = null, out = null, world = null, work = null, NB = {}, page = null;
  const now = () => ctx.currentTime;
  const set = (p, v, tc = 0.06) => p.setTargetAtTime(v, now(), tc);
  const ran = (a, b) => a + (b - a) * Math.random();   // not the page's seeded rand, so the visuals stay the same
  const sat = (x) => Math.min(1, Math.max(0, x));

  function makeNoise(kind, sec) {
    const sr = ctx.sampleRate, n = Math.floor(sr * sec), buf = ctx.createBuffer(1, n, sr), d = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      if (kind === 'white') d[i] = w * 0.5;
      else if (kind === 'pink') {
        b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
        d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926;
      } else { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
    }
    // blend the tail into the head, so the loop (which ends before the tail) has no click
    const f = Math.floor(sr * 0.05);
    for (let i = 0; i < f; i++) { const k = i / f; d[i] = d[i] * k + d[n - f + i] * (1 - k); }
    return buf;
  }
  const filt = (type, f, q = 0.7) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };
  const gain = (v = 0) => { const g = ctx.createGain(); g.gain.value = v; return g; };
  // a spot in the scene; returns the node to feed
  function place(p, ref = 2, bus = work, roll = 1) {
    const pn = ctx.createPanner(); pn.panningModel = 'HRTF'; pn.distanceModel = 'inverse';
    pn.refDistance = ref; pn.rolloffFactor = roll; pn.maxDistance = 1000;
    if (pn.positionX) { pn.positionX.value = p.x; pn.positionY.value = p.y; pn.positionZ.value = p.z; } else pn.setPosition(p.x, p.y, p.z);
    const g = gain(1); g.connect(pn); pn.connect(bus); return g;
  }
  // looping noise through a filter; its level and pitch are set each frame
  function hum(kind, type, f, q, dest, lvl = 0) {
    const s = ctx.createBufferSource(); s.buffer = NB[kind]; s.loop = true; s.loopEnd = s.buffer.duration - 0.05;
    const fl = filt(type, f, q), g = gain(lvl); s.connect(fl); fl.connect(g); g.connect(dest); s.start(0, Math.random() * 3);
    return { g: g.gain, f: fl.frequency, q: fl.Q };
  }
  // a short burst of filtered noise
  function burst(dest, { t = now(), dur = 0.05, type = 'bandpass', f = 1000, f1 = 0, q = 1, g = 0.3, atk = 0.002, kind = 'white' } = {}) {
    const s = ctx.createBufferSource(); s.buffer = NB[kind];
    const fl = filt(type, f, q), e = gain(0);
    if (f1) { fl.frequency.setValueAtTime(f, t); fl.frequency.exponentialRampToValueAtTime(f1, t + atk + dur); }
    e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(g, t + atk); e.gain.setTargetAtTime(0, t + atk, dur / 3);
    s.connect(fl); fl.connect(e); e.connect(dest); s.start(t, Math.random() * 3, atk + dur * 2 + 0.05);
  }
  // a short tone gliding from f0 to f1
  function tone(dest, { t = now(), f0 = 440, f1 = f0, dur = 0.1, glide = dur, g = 0.2, atk = 0.004, type = 'sine' } = {}) {
    const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + glide);
    const e = gain(0); e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(g, t + atk); e.gain.setTargetAtTime(0, t + atk, dur / 3);
    o.connect(e); e.connect(dest); o.start(t); o.stop(t + atk + dur * 2 + 0.05);
  }
  // events at an average rate per second, over a frame of length dt
  const chance = (rate, dt) => Math.random() < rate * dt;
  // the crackle of burning charcoal: mostly fine ticks, now and then a pop
  function crackle(dest, g = 1, t = now()) {
    if (Math.random() < 0.18) { burst(dest, { t, dur: ran(0.008, 0.02), type: 'bandpass', f: ran(500, 1300), q: 1.2, g: g * ran(0.5, 1), atk: 0.0008 }); return; }
    burst(dest, { t, dur: ran(0.002, 0.008), type: 'highpass', f: ran(1800, 5000), q: 0.7, g: g * ran(0.15, 0.6), atk: 0.0005 });
  }
  // a cricket: a chirp is a few fast pulses of one high pitch
  function chirp(dest, t, f, g, n) {
    for (let i = 0; i < n; i++) tone(dest, { t: t + i * 0.034, f0: f, dur: 0.008, g, atk: 0.004 });
  }
  // the bubbling of a pool of molten slag or iron
  function blub(dest, g = 0.3, t = now()) {
    const f = ran(110, 260);
    tone(dest, { t, f0: f, f1: f * ran(1.6, 2.4), dur: ran(0.04, 0.08), g, atk: 0.003 });
    burst(dest, { t, dur: 0.03, type: 'lowpass', f: 700, g: g * 0.5 });
  }

  // the listener rides the camera
  const _fw = V3(), _up = V3();
  function listen() {
    const L = ctx.listener, p = camera.position, t = now();
    camera.getWorldDirection(_fw); _up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    if (L.positionX) {
      L.positionX.setTargetAtTime(p.x, t, 0.02); L.positionY.setTargetAtTime(p.y, t, 0.02); L.positionZ.setTargetAtTime(p.z, t, 0.02);
      L.forwardX.setTargetAtTime(_fw.x, t, 0.02); L.forwardY.setTargetAtTime(_fw.y, t, 0.02); L.forwardZ.setTargetAtTime(_fw.z, t, 0.02);
      L.upX.setTargetAtTime(_up.x, t, 0.02); L.upY.setTargetAtTime(_up.y, t, 0.02); L.upZ.setTargetAtTime(_up.z, t, 0.02);
    } else { L.setPosition(p.x, p.y, p.z); L.setOrientation(_fw.x, _fw.y, _fw.z, _up.x, _up.y, _up.z); }
  }
  function start() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    ctx = new AC({ latencyHint: 'interactive' }); A.ctx = ctx;
    NB = { white: makeNoise('white', 4), pink: makeNoise('pink', 4), brown: makeNoise('brown', 4) };
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 12; comp.ratio.value = 3; comp.attack.value = 0.005; comp.release.value = 0.2;
    out = gain(0); world = gain(1); work = gain(1);
    world.connect(out); work.connect(out); out.connect(comp); comp.connect(ctx.destination);
    page = sources({ ctx, world, work, now, set, ran, sat, filt, gain, place, hum, burst, tone, chance, crackle, chirp, blub });
    page.build();
  }
  // dt is simulation time (0 while paused), rdt real time
  function update(dt, rdt, paused) {
    if (!ctx || ctx.state !== 'running') return;
    listen();
    set(out.gain, A.on ? level : 0, 0.25);
    set(work.gain, paused ? 0 : 1, 0.2);   // pausing freezes the work; the ambience goes on
    page.frame(dt, rdt);
  }
  const mark = () => { const b = $('#tSnd'); if (b) { b.classList.toggle('on', A.on); b.setAttribute('aria-pressed', A.on); } };
  function setOn(on) {
    A.on = on;
    try { localStorage.setItem(storageKey, on ? '1' : '0'); } catch (e) { /* ignore */ }
    mark();
    if (on) { start(); if (ctx && !document.hidden) ctx.resume(); }
    else if (ctx) { set(out.gain, 0, 0.06); setTimeout(() => { if (!A.on && ctx) ctx.suspend(); }, 400); }
  }
  const wake = (e) => {
    if (!A.on || (e.target && e.target.closest && e.target.closest('#tSnd'))) return;
    start(); if (ctx && ctx.state !== 'running' && !document.hidden) ctx.resume();
  };
  ['pointerdown', 'keydown', 'touchstart'].forEach((ev) => addEventListener(ev, wake, { capture: true, passive: true }));
  document.addEventListener('visibilitychange', () => { if (!ctx) return; if (document.hidden) ctx.suspend(); else if (A.on) ctx.resume(); });
  mark();
  $('#tSnd')?.addEventListener('click', () => setOn(!A.on));
  addEventListener('keydown', (e) => { if (!e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'm' || e.key === 'M')) setOn(!A.on); });
  return { A, setOn, update, get ctx() { return ctx; }, get out() { return out; } };
}
