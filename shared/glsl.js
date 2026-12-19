/* GLSL shared by every shader: hashing, value noise, fbm, the heat colour ramp, cellular noise */
export const GLSL_COMMON = /* glsl */`
float bHash(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
vec2 bHash2(vec2 p){ vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float bNoise(vec3 p){
  vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  float a = bHash(i), b = bHash(i + vec3(1.,0.,0.)), c = bHash(i + vec3(0.,1.,0.)), d = bHash(i + vec3(1.,1.,0.));
  float e = bHash(i + vec3(0.,0.,1.)), f1 = bHash(i + vec3(1.,0.,1.)), g = bHash(i + vec3(0.,1.,1.)), h = bHash(i + vec3(1.,1.,1.));
  return mix(mix(mix(a, b, f.x), mix(c, d, f.x), f.y), mix(mix(e, f1, f.x), mix(g, h, f.x), f.y), f.z);
}
float bFbm(vec3 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * bNoise(p); p = p * 2.07 + vec3(3.1, 7.7, 1.3); a *= 0.5; } return s / 0.9375; }
vec3 heatRamp(float t){
  t = clamp(t, 0.0, 1.0);
  vec3 c = mix(vec3(0.0), vec3(0.45, 0.02, 0.0), smoothstep(0.0, 0.25, t));
  c = mix(c, vec3(1.0, 0.22, 0.02), smoothstep(0.2, 0.5, t));
  c = mix(c, vec3(1.0, 0.55, 0.12), smoothstep(0.45, 0.75, t));
  c = mix(c, vec3(1.0, 0.86, 0.6), smoothstep(0.72, 1.0, t));
  return c;
}
// cellular noise: x = distance to the cell centre, y = distance to the nearest edge, z = a random value per cell
vec3 bVor(vec2 x, out vec2 cid){
  vec2 n = floor(x), f = fract(x); float d1 = 8.0, d2 = 8.0; cid = n;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(float(i), float(j)); vec2 o = 0.5 + 0.38 * sin(6.2831 * bHash2(n + g));
    vec2 r = g + o - f; float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; cid = n + g + o; } else if (d < d2) { d2 = d; }
  }
  return vec3(sqrt(d1), sqrt(d2) - sqrt(d1), bHash(vec3(floor(cid), 7.0)));
}
`;
