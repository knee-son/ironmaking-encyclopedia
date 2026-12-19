/* =====================================================================
   Procedural textures, drawn once on canvases
   ---------------------------------------------------------------------
   Low-level tools (tileFbm, canvasTex, putField, wrapDraw, polyline) and
   ready-made materials' textures. Each maker takes options whose defaults
   are the bloomery's values; pages pass their own to vary the look.
   ===================================================================== */
import * as THREE from 'three';
import { mulberry32, clamp, sstep, TAU, C } from './core.js';

// tileable value-noise fbm on a size×size grid, values 0..1
export function tileFbm(size, period, oct, seed, persistence = 0.5) {
  const out = new Float32Array(size * size); const rng = mulberry32(seed);
  let amp = 1, total = 0;
  for (let o = 0; o < oct; o++) {
    const P = period << o; const lat = new Float32Array(P * P);
    for (let i = 0; i < lat.length; i++) lat[i] = rng();
    for (let y = 0; y < size; y++) {
      const v = y / size * P, y0 = Math.floor(v), fy = v - y0, sy = fy * fy * (3 - 2 * fy);
      const r0 = (y0 % P) * P, r1 = ((y0 + 1) % P) * P;
      for (let x = 0; x < size; x++) {
        const u = x / size * P, x0 = Math.floor(u), fx = u - x0, sx = fx * fx * (3 - 2 * fx);
        const c0 = x0 % P, c1 = (x0 + 1) % P;
        const top = lat[r0 + c0] + (lat[r0 + c1] - lat[r0 + c0]) * sx;
        const bot = lat[r1 + c0] + (lat[r1 + c1] - lat[r1 + c0]) * sx;
        out[y * size + x] += amp * (top + (bot - top) * sy);
      }
    }
    total += amp; amp *= persistence;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}
export function canvasTex(size, draw, { srgb = true, repeat = true } = {}) {
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  const g = cv.getContext('2d'); draw(g, size);
  const t = new THREE.CanvasTexture(cv);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  return t;
}
export function putField(g, size, fn) {
  const img = g.createImageData(size, size), d = img.data;
  for (let i = 0, n = size * size; i < n; i++) {
    const p = fn(i % size, (i / size) | 0, i);
    d[i * 4] = p[0]; d[i * 4 + 1] = p[1]; d[i * 4 + 2] = p[2]; d[i * 4 + 3] = p[3] === undefined ? 255 : p[3];
  }
  g.putImageData(img, 0, 0);
}
// draw a shape nine times, offset by ±S, so it wraps across the tile edges
export function wrapDraw(g, S, fn) { for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) fn(ox, oy); }
export function polyline(g, pts, ox, oy) { g.beginPath(); pts.forEach(([x, y], j) => j ? g.lineTo(x + ox, y + oy) : g.moveTo(x + ox, y + oy)); g.stroke(); }

// grey detail for clay and rammed earth: mottling, straw temper and drying cracks (linear data)
// ranges are [base, spread]: value = base + random * spread
export function makeClayDetail({
  temper = 170, temperLen = [5, 16], temperAlpha = [0.16, 0.26], temperW = [0.8, 0.9],
  cracks = 38, crackAlpha = [0.35, 0.45], crackW = [0.7, 1.7],
} = {}) {
  return canvasTex(512, (g, S) => {
    const f1 = tileFbm(S, 4, 5, 11), f2 = tileFbm(S, 32, 3, 12), f3 = tileFbm(S, 128, 1, 13);
    putField(g, S, (x, y, i) => { const v = clamp(0.72 + (f1[i] - 0.5) * 0.45 + (f2[i] - 0.5) * 0.25 + (f3[i] - 0.5) * 0.16, 0, 1) * 255; return [v, v, v]; });
    const r = mulberry32(99); g.lineCap = 'round';
    for (let k = 0; k < temper; k++) {
      const x = r() * S, y = r() * S, a = r() * TAU, l = temperLen[0] + r() * temperLen[1], al = temperAlpha[0] + r() * temperAlpha[1], w = temperW[0] + r() * temperW[1];
      g.strokeStyle = `rgba(250,240,215,${al})`; g.lineWidth = w;
      wrapDraw(g, S, (ox, oy) => polyline(g, [[x, y], [x + Math.cos(a) * l, y + Math.sin(a) * l]], ox, oy));
    }
    for (let k = 0; k < cracks; k++) {
      let x = r() * S, y = r() * S, a = r() * TAU; const pts = [[x, y]]; const n = 6 + (r() * 14 | 0);
      for (let s = 0; s < n; s++) { a += (r() - 0.5) * 1.1; const l = 4 + r() * 10; x += Math.cos(a) * l; y += Math.sin(a) * l; pts.push([x, y]); }
      g.strokeStyle = `rgba(18,14,12,${crackAlpha[0] + r() * crackAlpha[1]})`; g.lineWidth = crackW[0] + r() * crackW[1];
      wrapDraw(g, S, (ox, oy) => polyline(g, pts, ox, oy));
    }
  }, { srgb: false });
}

// soil grain with pebbles and rootlets (multiplied with vertex colours)
export function makeGroundDetail({ pebbles = 1100, pebbleR = 3.4, pebbleAlpha = [0.2, 0.4], streaks = 70, streakAlpha = 0.35 } = {}) {
  return canvasTex(512, (g, S) => {
    const f1 = tileFbm(S, 8, 5, 21), f2 = tileFbm(S, 64, 2, 22);
    putField(g, S, (x, y, i) => { const v = clamp(0.8 + (f1[i] - 0.5) * 0.4 + (f2[i] - 0.5) * 0.3, 0, 1) * 255; return [v, v * 0.97, v * 0.93]; });
    const r = mulberry32(23);
    for (let k = 0; k < pebbles; k++) {
      const x = r() * S, y = r() * S, rad = 0.6 + r() * r() * pebbleR, sq = 0.55 + r() * 0.45, rot = r() * 3, light = r() < 0.5, al = pebbleAlpha[0] + r() * pebbleAlpha[1];
      g.fillStyle = light ? `rgba(240,230,214,${al})` : `rgba(26,20,16,${al})`;
      wrapDraw(g, S, (ox, oy) => { g.beginPath(); g.ellipse(x + ox, y + oy, rad, rad * sq, rot, 0, TAU); g.fill(); });
    }
    g.lineCap = 'round';
    for (let k = 0; k < streaks; k++) {
      const x = r() * S, y = r() * S, a = r() * TAU, l = 6 + r() * 22, w = 0.8 + r() * 1.4;
      g.strokeStyle = `rgba(40,28,18,${streakAlpha + r() * 0.3})`; g.lineWidth = w;
      wrapDraw(g, S, (ox, oy) => polyline(g, [[x, y], [x + Math.cos(a) * l, y + Math.sin(a) * l]], ox, oy));
    }
  });
}

// soft puff for smoke and steam particles
export function makePuffTex() {
  return canvasTex(128, (g, S) => {
    const f = tileFbm(S, 4, 4, 31);
    putField(g, S, (x, y, i) => {
      const dx = (x + 0.5) / S - 0.5, dy = (y + 0.5) / S - 0.5; let a = clamp(1 - Math.sqrt(dx * dx + dy * dy) * 2, 0, 1);
      a = a * a * (3 - 2 * a) * (0.35 + 0.85 * f[i]); return [255, 255, 255, clamp(a, 0, 1) * 255];
    });
  }, { srgb: false, repeat: false });
}

// leather hide, for bellows (three colours: base, dark patches, light patches)
export function makeLeatherTex(base = '#7a5538', dark = '#4a3020', light = '#9a7350') {
  return canvasTex(256, (g, S) => {
    const f1 = tileFbm(S, 4, 5, 41), f2 = tileFbm(S, 64, 2, 42);
    const a = C(base), b = C(dark), c = C(light), t = new THREE.Color();
    putField(g, S, (x, y, i) => {
      const m = f1[i]; t.copy(a).lerp(b, sstep(0.5, 0.75, m)).lerp(c, sstep(0.45, 0.25, m)).multiplyScalar(0.85 + f2[i] * 0.3);
      t.convertLinearToSRGB(); return [t.r * 255, t.g * 255, t.b * 255];
    });
  });
}

// wood grain (u runs along the grain)
export function woodTex(seed, base, dark, light, lines = 140) {
  return canvasTex(256, (g, S) => {
    g.fillStyle = base; g.fillRect(0, 0, S, S);
    const r = mulberry32(seed);
    for (let k = 0; k < lines; k++) {
      const y0 = r() * S, amp = 1 + r() * 4, ph = r() * TAU, w = 0.6 + r() * 2.2, dk = r() < 0.6;
      g.strokeStyle = dk ? dark : light; g.globalAlpha = 0.15 + r() * 0.35; g.lineWidth = w;
      for (const oy of [-S, 0, S]) { g.beginPath(); for (let x = 0; x <= S; x += 8) { const y = y0 + oy + Math.sin(x / S * TAU * 2 + ph) * amp; x ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); }
    }
    g.globalAlpha = 1;
  });
}

// woven wicker or bamboo, for baskets and sieves
export function makeWickerTex(bg = '#4a3720', stops = ['#6e5232', '#b08a58', '#5e4429']) {
  return canvasTex(256, (g, S) => {
    g.fillStyle = bg; g.fillRect(0, 0, S, S);
    const n = 16, w = S / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const over = (i + j) % 2 === 0; const x = i * w, y = j * w;
      const grd = over ? g.createLinearGradient(x, y, x, y + w) : g.createLinearGradient(x, y, x + w, y);
      grd.addColorStop(0, stops[0]); grd.addColorStop(0.5, stops[1]); grd.addColorStop(1, stops[2]);
      g.fillStyle = grd; g.beginPath(); g.roundRect(x + 1, y + 1, w - 2, w - 2, 5); g.fill();
    }
  });
}

// straw thatch
export function makeThatchTex() {
  return canvasTex(256, (g, S) => {
    g.fillStyle = '#6d5a38'; g.fillRect(0, 0, S, S);
    const r = mulberry32(61); g.lineCap = 'round';
    for (let k = 0; k < 2200; k++) {
      const x = r() * S, y = r() * S, l = 12 + r() * 30, a = Math.PI / 2 + (r() - 0.5) * 0.35, tone = r();
      g.strokeStyle = tone < 0.4 ? 'rgba(40,30,18,.55)' : tone < 0.8 ? 'rgba(150,126,84,.6)' : 'rgba(196,172,120,.55)';
      g.lineWidth = 0.8 + r() * 1.2;
      wrapDraw(g, S, (ox, oy) => polyline(g, [[x, y], [x + Math.cos(a) * l, y + Math.sin(a) * l]], ox, oy));
    }
  });
}

// grey fired roof tiles laid in rows (u along the eaves, v down the slope)
export function makeRoofTileTex() {
  return canvasTex(256, (g, S) => {
    g.fillStyle = '#3c3e41'; g.fillRect(0, 0, S, S);
    const cols = 8, w = S / cols, r = mulberry32(71);
    for (let i = 0; i < cols; i++) {
      const x = i * w, grd = g.createLinearGradient(x, 0, x + w, 0);
      grd.addColorStop(0, '#24262a'); grd.addColorStop(0.22, '#5f6267'); grd.addColorStop(0.5, '#80838a'); grd.addColorStop(0.78, '#55585d'); grd.addColorStop(1, '#222428');
      g.fillStyle = grd; g.fillRect(x + 1, 0, w - 2, S);
    }
    for (let j = 0; j < 6; j++) { g.fillStyle = 'rgba(12,12,14,.5)'; g.fillRect(0, j * S / 6, S, 3); g.fillStyle = 'rgba(255,255,255,.06)'; g.fillRect(0, j * S / 6 + 3, S, 2); }
    for (let k = 0; k < 900; k++) { g.fillStyle = r() < 0.5 ? `rgba(0,0,0,${r() * 0.25})` : `rgba(200,205,210,${r() * 0.12})`; g.fillRect(r() * S, r() * S, 1 + r() * 2, 1 + r() * 2); }
  });
}
