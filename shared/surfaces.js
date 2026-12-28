/* =====================================================================
   Surface shading snippets for patchMat (cutaway.js)
   ---------------------------------------------------------------------
   TRIPLANAR   a grey detail texture projected from three sides, for
               shapes without uv; spread it into patchMat's options and use
               triD(vWPos, vWN, scale) in `color`, bumpN() as `normal`
   PIECE       for batches from logGeo, plankGeo and blockGeo: caps only
               the pieces the plane really cuts
   WOOD        PIECE, with end grain on the cut face
   PACKED(cell) loose pieces packed together, `cell` metres across, for the body
               of a heap: no bare mound shows between the pieces strewn on it
   CHARGE      GLSL functions (put them in `fPars`) for the cut face of a furnace charge,
               drawn as cells from bVor: rounded lumps under one even glow
   capBias     pulls a cut face toward the viewer, so that where solids
               overlap in the section the right one wins (needs capDepth)
   ===================================================================== */
export const TRIPLANAR = (tex) => ({
  uniforms: { uDetail: { value: tex } },
  vPars: 'varying vec3 vWN;', vMain: 'vWN = normalize(mat3(modelMatrix) * objectNormal);',
  fPars: /* glsl */`
uniform sampler2D uDetail; varying vec3 vWN;
float triD(vec3 p, vec3 n, float s){ vec3 w = pow(abs(n), vec3(4.0)); w /= dot(w, vec3(1.0)); return texture2D(uDetail, p.zy * s).r * w.x + texture2D(uDetail, p.xz * s).r * w.y + texture2D(uDetail, p.xy * s).r * w.z; }
vec3 perturbN(vec3 sp, vec3 sn, vec2 dHdxy, float fd){ vec3 sx = normalize(dFdx(sp)); vec3 sy = normalize(dFdy(sp)); vec3 R1 = cross(sy, sn); vec3 R2 = cross(sn, sx); float det = dot(sx, R1) * fd; vec3 grad = sign(det) * (dHdxy.x * R1 + dHdxy.y * R2); return normalize(abs(det) * sn - grad); }
`,
});
export const PACKED = (cell) => ({
  clip: false, key: 'packed' + cell.toFixed(4), fPars: 'vec3 gPk;',
  color: `{ vec2 cid; vec3 v = bVor(vWPos.xz / ${cell.toFixed(4)}, cid); gPk = vec3(bHash2(cid), bHash2(cid + 7.3).x); diffuseColor.rgb *= (0.45 + 1.1 * gPk.z) * mix(0.25, 1.0, smoothstep(0.02, 0.22, v.y)); }`,
  normal: 'normal = normalize(normal + (viewMatrix * vec4(gPk - 0.5, 0.0)).xyz * 1.1);',
});
// hh: heat at this height, 0..1; fl: flicker, about 0.75..1.25; d: from the cell's centre, in cells
export const CHARGE = /* glsl */`
float chargeHot(float hh){ return smoothstep(0.35, 0.85, hh); }
// a rounded, tilted lump lit from the upper left; the hotter it is, the more the glow drowns its shading
float chargeLit(vec2 d, vec2 cid, float hh){
  vec3 n = normalize(vec3(d * 1.7 + (bHash2(floor(cid)) - 0.5) * 0.8, 0.7));
  return mix(0.35 + 0.95 * max(dot(n, normalize(vec3(-0.45, 0.75, 0.5))), 0.0), 1.0, 0.65 * chargeHot(hh));
}
vec3 chargeGlow(float hh, float fl){ return heatRamp(hh * 0.92) * mix(vec3(1.0), vec3(1.25, 1.0, 0.72), chargeHot(hh)) * hh * hh * (0.42 + 0.26 * fl); }
`;
export const bumpN = (s = 1.2, k = 2) => `if (gl_FrontFacing) { float hh = triD(vWPos, vWN, ${s.toFixed(3)}); normal = perturbN(-vViewPosition, normal, vec2(dFdx(hh), dFdy(hh)) * ${k.toFixed(3)}, faceDirection); }`;
export const capBias = (k) => `if (capHit) capP = mix(capP, cameraPosition, ${k.toFixed(5)});`;
// pieces from logGeo, plankGeo and blockGeo know their own extent, so a cross-section can tell which are cut
export const PIECE = {
  vPars: 'attribute vec3 aCtr; attribute vec3 aAx; attribute vec4 aUp; varying vec3 vCtr; varying vec3 vAx; varying vec4 vUp;',
  vMain: 'vCtr = (modelMatrix * vec4(aCtr, 1.0)).xyz; vAx = mat3(modelMatrix) * aAx; vUp = vec4(mat3(modelMatrix) * aUp.xyz, aUp.w);',
  fPars: /* glsl */`
varying vec3 vCtr; varying vec3 vAx; varying vec4 vUp;
bool inPiece(vec3 p){
  float L = length(vAx), h = length(vUp.xyz); vec3 a = vAx / L, q = p - vCtr; float t = dot(q, a); q -= a * t;
  if (t < -0.015 || t > L + 0.015) return false; if (h < 1e-4) return length(q) < vUp.w;
  float k = dot(q, vUp.xyz / h); return abs(k) < h * 1.04 && length(q - k * vUp.xyz / h) < vUp.w * 1.04;
}
`,
  inside: 'inPiece(capP)',
};
export const WOOD = {
  ...PIECE,
  cap: /* glsl */`{
    vec3 ax = normalize(vAx); float along = 1.0 - abs(ax.z), gr = length(cross(capP - vCtr, ax));
    float ring = 0.5 + 0.5 * sin(gr * 330.0 + 2.5 * bNoise(capP * 8.0));
    float crack = smoothstep(0.93, 1.0, bNoise(vec3(atan(capP.y - vCtr.y, capP.x - vCtr.x) * 5.0, 1.0, vCtr.y * 9.0)));
    vec3 q = capP - ax * dot(capP - vCtr, ax) * 0.94; float grain = bNoise(vec3(q.x * 6.0, q.y * 90.0, q.z * 90.0));   // cut lengthwise
    diffuseColor.rgb = mix(vec3(0.4, 0.27, 0.15), vec3(0.62, 0.46, 0.28), mix(ring, grain, smoothstep(0.55, 0.8, along))) * (1.0 - 0.6 * crack * (1.0 - along)) * (0.85 + 0.3 * bNoise(capP * 60.0));
  }`,
};
