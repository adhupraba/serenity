import * as THREE from 'three';
import { clamp, damp, smoothstep, TAU } from '../util/math.js';
import { createGlowTexture, createCanvasTexture, GLSL_NOISE_2D } from '../util/shaders.js';

const FOV = 42;
const BASE_CAM_Y = 6.6;
const BASE_CAM_Z = 14;
const BASE_PITCH = (5.4 * Math.PI) / 180;
const WHEEL_PITCH = (1.5 * Math.PI) / 180;
const SEA_Y = 0;
const SEA_PROBE_Y = 0.6;
const TAN_HALF_FOV = Math.tan((FOV * 0.5 * Math.PI) / 180);
const HAZE = [0.965, 0.855, 0.775];

const SUN_DIR = new THREE.Vector3(0.10, 0.042, -1.0).normalize();

const MAX_BILLBOARDS = 90;
const LANTERN_COUNTS = [5, 7, 8];
const MOTE_COUNTS = [18, 36, 60];
const SEED_COUNTS = [14, 22, 32];
const MAX_MOTES = 60;
const MAX_SEEDS = 32;
const MAX_PULSES = 4;

function easeTo(cur, target, lambda, dt) {
  const v = damp(cur, target, lambda, dt);
  return Math.abs(v - target) < 0.0008 ? target : v;
}

// --- Procedural texture noise (CPU, used once at build time) ---
function hash2(ix, iy) {
  let h = Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263);
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function vnoise2(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let fx = x - ix;
  let fy = y - iy;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

function fbm2(x, y, oct) {
  let v = 0;
  let amp = 0.5;
  let norm = 0;
  for (let i = 0; i < oct; i += 1) {
    v += amp * vnoise2(x, y);
    norm += amp;
    x = x * 2.03 + 17.1;
    y = y * 2.01 + 9.3;
    amp *= 0.5;
  }
  return v / norm;
}

function buildCloudAtlas(THREE_NS) {
  const CELL = 256;
  const SIZE = CELL * 2;
  const variants = [
    // 0: tall puffy cumulus cluster
    {
      lobes: [
        [0.50, 0.57, 0.27, 0.31], [0.33, 0.62, 0.20, 0.23], [0.67, 0.60, 0.21, 0.25],
        [0.43, 0.46, 0.17, 0.18], [0.59, 0.45, 0.18, 0.19], [0.50, 0.69, 0.30, 0.16],
      ],
      ns: 3.6, stretch: 1.0, seed: 1.7, thresh: 0.12, gain: 0.95, window: 0.07, bright: 0.0,
    },
    // 1: wide bank
    {
      lobes: [
        [0.23, 0.61, 0.16, 0.17], [0.37, 0.53, 0.20, 0.22], [0.52, 0.50, 0.22, 0.25],
        [0.67, 0.54, 0.19, 0.21], [0.80, 0.62, 0.14, 0.15], [0.50, 0.66, 0.34, 0.15],
      ],
      ns: 3.3, stretch: 1.35, seed: 4.3, thresh: 0.11, gain: 0.92, window: 0.07, bright: -0.03,
    },
    // 2: long soft wisp
    {
      lobes: null, ellipse: [0.50, 0.50, 0.38, 0.19],
      ns: 2.1, stretch: 3.1, seed: 8.1, thresh: 0.04, gain: 1.0, window: 0.12, bright: 0.04,
    },
    // 3: rounder, fluffier puff
    {
      lobes: [
        [0.50, 0.54, 0.30, 0.28], [0.36, 0.60, 0.20, 0.21], [0.64, 0.58, 0.21, 0.22],
        [0.50, 0.42, 0.20, 0.19],
      ],
      ns: 4.1, stretch: 1.0, seed: 12.5, thresh: 0.13, gain: 0.95, window: 0.07, bright: 0.0,
    },
  ];

  return createCanvasTexture(THREE_NS, SIZE, SIZE, (ctx) => {
    const img = ctx.createImageData(SIZE, SIZE);
    const data = img.data;
    for (let v = 0; v < 4; v += 1) {
      const cfg = variants[v];
      const ox = (v % 2) * CELL;
      const oy = Math.floor(v / 2) * CELL;
      for (let py = 0; py < CELL; py += 1) {
        const vy = py / (CELL - 1);
        for (let px = 0; px < CELL; px += 1) {
          const ux = px / (CELL - 1);
          let env;
          if (cfg.ellipse) {
            const dx = (ux - cfg.ellipse[0]) / cfg.ellipse[2];
            const dy = (vy - cfg.ellipse[1]) / cfg.ellipse[3];
            env = Math.exp(-(dx * dx + dy * dy) * 1.7);
          } else {
            env = 0;
            for (let l = 0; l < cfg.lobes.length; l += 1) {
              const L = cfg.lobes[l];
              const dx = (ux - L[0]) / L[2];
              const dy = (vy - L[1]) / L[3];
              const g = Math.exp(-(dx * dx + dy * dy) * 1.45);
              if (g > env) env = g;
            }
            // keep the underside slightly flatter and softer
            env *= 0.55 + 0.45 * (1 - smoothstep(0.72, 0.99, vy));
          }
          const n = fbm2(ux * cfg.ns + cfg.seed, vy * cfg.ns * cfg.stretch + cfg.seed * 1.7, 4);
          const n2 = fbm2(ux * cfg.ns * 2.6 + cfg.seed * 2.1, vy * cfg.ns * 2.6 * cfg.stretch + 3.0, 2);
          const dens = env * (0.42 + 1.05 * n) + (n2 - 0.5) * 0.34 * env - cfg.thresh;
          let alpha = smoothstep(0.015, 0.42, dens) * cfg.gain;
          const wx = smoothstep(0, cfg.window, ux) * smoothstep(0, cfg.window, 1 - ux);
          const wy = smoothstep(0, cfg.window, vy) * smoothstep(0, cfg.window, 1 - vy);
          alpha *= wx * wy;
          if (alpha <= 0.0005) continue;
          const shade = clamp(0.87 + 0.13 * (1 - vy) + 0.06 * (n - 0.5) + cfg.bright, 0.7, 1.0);
          const idx = ((oy + py) * SIZE + (ox + px)) * 4;
          data[idx] = Math.round(255 * shade);
          data[idx + 1] = Math.round(252 * shade);
          data[idx + 2] = Math.round(246 * shade);
          data[idx + 3] = Math.round(clamp(alpha, 0, 1) * 255);
        }
      }
    }
    ctx.putImageData(img, 0, 0);
  });
}

// --- Shaders ---
const SKY_VS = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SKY_FS = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uPointerDir;
uniform float uWarm;
uniform float uFog;
varying vec3 vWorld;
void main() {
  vec3 dir = normalize(vWorld - cameraPosition);
  float h = dir.y;

  vec3 cZen = vec3(0.596, 0.640, 0.818);
  vec3 cMid = vec3(0.788, 0.741, 0.882);
  vec3 cLow = vec3(0.945, 0.776, 0.792);
  vec3 cHor = vec3(0.978, 0.847, 0.745);
  vec3 cBelow = vec3(0.953, 0.831, 0.761);

  vec3 col = mix(cHor, cLow, smoothstep(0.0, 0.035, h));
  col = mix(col, cMid, smoothstep(0.025, 0.140, h));
  col = mix(col, cZen, smoothstep(0.110, 0.320, h));
  col = mix(cBelow, col, smoothstep(-0.10, 0.0, h));

  // huge soft sun glow (analytic, no noise)
  float sd = max(dot(dir, uSunDir), 0.0);
  float s2 = sd * sd;
  float s4 = s2 * s2;
  float s8 = s4 * s4;
  float s16 = s8 * s8;
  float wide = s4 * sd * 0.32;
  float halo = s16 * s8 * s2 * 0.50;
  float core = s16 * s16 * s16 * s16 * 0.48;
  float sunAmt = clamp(wide + halo + core * 0.70, 0.0, 0.86);
  vec3 warmSun = vec3(0.975, 0.900, 0.790);
  vec3 coreSun = vec3(0.970, 0.945, 0.890);
  col = mix(col, warmSun, sunAmt * 0.72);
  col = mix(col, coreSun, clamp(core * 0.62, 0.0, 0.85));

  // soft god-ray streaks fanning from the sun
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), uSunDir));
  vec3 up = cross(uSunDir, right);
  vec2 pl = vec2(dot(dir, right), dot(dir, up));
  float a = atan(pl.y, pl.x);
  float r1 = sin(a * 21.0 + 0.85 * sin(a * 5.0 + uTime * 0.05));
  float r2 = sin(a * 37.0 + 1.1 - 0.60 * sin(a * 7.0 - uTime * 0.04));
  float r3 = sin(a * 9.0 + 2.3 + 0.4 * sin(a * 3.0 + uTime * 0.03));
  float rayN = 0.5 + 0.5 * (r1 * 0.45 + r2 * 0.35 + r3 * 0.20);
  float rayN2 = rayN * rayN;
  float streak = rayN2 * rayN2;
  float rayMask = smoothstep(0.48, 0.72, sd) * (1.0 - smoothstep(0.994, 0.9992, sd));
  rayMask *= smoothstep(-0.02, 0.10, h);
  col += vec3(1.0, 0.930, 0.810) * streak * rayMask * 0.085;

  // sun glow warms slightly toward the pointer
  float pDot = max(dot(dir, uPointerDir), 0.0);
  float p2 = pDot * pDot;
  float p4 = p2 * p2;
  col += vec3(0.095, 0.060, 0.028) * (p4 * p4 * pDot) * uWarm;

  // wheel: thicker horizon haze
  col = mix(col, cHor, clamp(uFog, 0.0, 1.0) * 0.42 * (1.0 - smoothstep(-0.02, 0.40, h)));

  // warm cream ceiling: never pure white
  gl_FragColor = vec4(min(clamp(col, 0.0, 1.0), vec3(0.975, 0.962, 0.944)), 1.0);
}
`;

const BB_VS = /* glsl */ `
attribute vec3 aCenter;
attribute vec2 aSize;
attribute vec2 aCorner;
attribute vec4 aUvRect;
attribute vec4 aParams;
attribute vec4 aLook;
attribute vec3 aTint;
uniform float uTime;
uniform float uAmp;
uniform float uPart;
uniform float uAspect;
uniform float uTanHalfFov;
uniform float uPointerActive;
uniform float uProxGlow;
uniform float uFog;
uniform vec2 uPointer;
uniform vec4 uCurl;
varying vec2 vUv;
varying float vLocalY;
varying vec3 vTint;
varying float vFog;
varying float vGlow;
varying float vOpacity;
varying float vWorldY;
void main() {
  float t = uTime * aParams.w;
  vec3 c = aCenter;
  c.x += sin(t + aParams.y) * aParams.z * uAmp;
  c.y += sin(t * 0.61 + aParams.y * 1.7) * aParams.z * 0.42 * uAmp;
  vec4 mv = viewMatrix * vec4(c, 1.0);
  float halfH = max(-mv.z, 0.5) * uTanHalfFov;
  float halfW = halfH * uAspect;
  vec2 ndc = mv.xy / vec2(halfW, halfH);

  // proximity parting around the pointer
  vec2 pd = ndc - uPointer;
  float pdist = length(pd);
  float fall = (1.0 - smoothstep(0.06, 0.66, pdist)) * uPointerActive;
  vec2 away = pd / max(pdist, 0.0001);
  mv.xy += away * fall * uPart * halfH * 0.36;

  // wisp curl trailing pointer motion
  vec2 cd = ndc - uCurl.xy;
  float cdist = length(cd);
  float cfall = (1.0 - smoothstep(0.04, 0.60, cdist)) * uCurl.z * aLook.z;
  vec2 dirC = cd / max(cdist, 0.0001);
  vec2 tang = vec2(-dirC.y, dirC.x);
  mv.xy += (tang * 0.9 + dirC * 0.35) * cfall * halfH * 0.18;

  float ang = aParams.x + sin(t * 0.5 + aParams.y) * 0.035 * uAmp + cfall * 0.75 * sin(uCurl.w);
  vec2 corner = aCorner * aSize;
  float ca = cos(ang);
  float sa = sin(ang);
  corner = vec2(corner.x * ca - corner.y * sa, corner.x * sa + corner.y * ca);
  mv.xy += corner;
  gl_Position = projectionMatrix * mv;
  vWorldY = c.y + corner.y * 0.992;

  vUv = aUvRect.xy + (aCorner + 0.5) * aUvRect.zw;
  vLocalY = aCorner.y + 0.5;
  vTint = aTint;
  float dist = max(-mv.z, 0.0);
  float fogBase = (dist - 30.0) / 150.0;
  float fogWheel = uFog * (0.18 + 0.30 * smoothstep(4.0, 34.0, dist));
  vFog = clamp(fogBase + fogWheel * aLook.y, 0.0, 0.94);
  vGlow = fall * uProxGlow;
  vOpacity = aLook.x * (1.0 + uFog * 0.22 * aLook.y);
}
`;

const BB_FS = /* glsl */ `
uniform sampler2D uAtlas;
uniform vec3 uHaze;
varying vec2 vUv;
varying float vLocalY;
varying vec3 vTint;
varying float vFog;
varying float vGlow;
varying float vOpacity;
varying float vWorldY;
void main() {
  vec4 tex = texture2D(uAtlas, vUv);
  float a = tex.a * vOpacity * smoothstep(0.2, 2.2, vWorldY);
  if (a < 0.004) discard;
  vec3 base = vTint * tex.rgb;
  vec3 lit = base * mix(vec3(0.925, 0.855, 0.995), vec3(1.045, 1.015, 0.975), smoothstep(0.05, 0.95, vLocalY));
  lit += vGlow * vec3(0.085, 0.062, 0.040);
  lit = mix(lit, uHaze, vFog);
  a = clamp(a * (1.0 + vGlow * 0.30), 0.0, 1.0);
  gl_FragColor = vec4(clamp(lit, 0.0, 1.0), a);
}
`;

const SEA_VS = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SEA_FS = /* glsl */ `
uniform float uTime;
uniform float uAmp;
uniform float uFog;
uniform float uPart;
uniform float uPointerActive;
uniform float uProxGlow;
uniform vec2 uPointerSea;
uniform vec4 uCurlSea;
uniform vec4 uPulses[4];
uniform vec4 uPulseInfo[4];
uniform float uSeaAnim;
uniform float uPulseAny;
varying vec3 vWorld;
${GLSL_NOISE_2D}
void main() {
  vec2 p = vWorld.xz;

  // gentle breathing swell of the cloud sea
  p.x += sin(uTime * 0.13 + vWorld.z * 0.035) * 0.9 * uAmp * uSeaAnim;
  p.y += sin(uTime * 0.10 + vWorld.x * 0.030) * 0.6 * uAmp * uSeaAnim;

  // pointer parting wake in the cloud sea
  vec2 pdw = p - uPointerSea;
  float pd2 = dot(pdw, pdw);
  float pAct = uPointerActive * uPart;
  if (pAct > 0.002) {
    float pfall = 1.0 / (1.0 + pd2 * 0.10);
    p += normalize(pdw + vec2(0.0001)) * (pfall * pfall) * 2.4 * pAct;
  }

  // wisp curl swirl
  if (uCurlSea.z > 0.004) {
    vec2 cw = p - uCurlSea.xy;
    float cd2 = dot(cw, cw);
    float cfall = 1.0 / (1.0 + cd2 * 0.13);
    float ca = cfall * cfall * 0.55 * (0.5 + 0.5 * sin(uCurlSea.w)) * uCurlSea.z;
    if (abs(ca) > 0.0005) {
      float csa = sin(ca);
      float cca = cos(ca);
      p = uCurlSea.xy + vec2(cw.x * cca - cw.y * csa, cw.x * csa + cw.y * cca);
    }
  }

  float t = uTime * uSeaAnim;
  vec2 flow = vec2(t * 0.026, t * 0.008);
  vec2 q1 = p * 0.050 + flow + vec2(0.0, 1.7);
  float n1 = vnoise(q1);
  float n2 = 0.5 + 0.5 * sin(q1.x * 12.0 + q1.y * 5.0 + n1 * 7.0);
  float warp = n1 * 0.76 + n2 * 0.24;

  // rolling cloud domes: cool lavender valleys, luminous cream crests
  vec3 cValley = vec3(0.668, 0.592, 0.800);
  vec3 cCrest = vec3(1.0, 0.950, 0.880);
  float dome = smoothstep(0.29, 0.67, warp);
  float shade = 1.0 - dome;
  vec3 col = mix(cValley, cCrest, dome * dome);
  col = mix(col, vec3(1.0, 0.982, 0.945), smoothstep(0.58, 0.86, n2) * dome * 0.55);

  // sun-side warmth on the right-hand crests
  col = mix(col, vec3(1.0, 0.900, 0.790), smoothstep(-30.0, 55.0, vWorld.x) * 0.18 * dome);

  // drifting mist veil
  col = mix(col, vec3(0.995, 0.925, 0.880), smoothstep(0.46, 0.74, n1 * 0.78 + n2 * 0.22 + 0.03) * 0.22);

  float dist = length(vWorld - cameraPosition);
  // near foreground settles into cool violet shade, far melts into dawn haze
  float nearT = 1.0 - smoothstep(4.0, 26.0, dist);
  col = mix(col, vec3(0.690, 0.612, 0.812), nearT * 0.17 * (0.55 + 0.45 * shade));
  float fog = smoothstep(38.0, 150.0, dist);
  fog = clamp(fog + uFog * (0.26 + 0.55 * smoothstep(6.0, 70.0, dist)), 0.0, 0.96);
  col = mix(col, vec3(0.965, 0.855, 0.775), fog);

  // faint warm lift around the pointer (remains under reduced motion)
  col += vec3(0.055, 0.040, 0.024) * (1.0 / (1.0 + pd2 * 0.06)) * uPointerActive * uProxGlow * 0.55;

  // press pulses moving outward through the sea
  if (uPulseAny > 0.5) {
    for (int i = 0; i < 4; i++) {
      vec4 pu = uPulses[i];
      vec4 pi = uPulseInfo[i];
      if (pu.z >= 0.0 && pi.z > 0.5) {
        vec2 dv = p - pu.xy;
        float rd = length(dv);
        float radius = pu.z * pi.x;
        float width = 1.3 + pu.z * 0.70 * pi.y;
        float da = (rd - radius) / width;
        float ring = exp(-da * da);
        float da2 = (rd - radius * 0.74) / (width * 1.15);
        float ring2 = exp(-da2 * da2) * 0.45;
        float fade = exp(-pu.z * 0.78) * pu.w;
        col = mix(col, vec3(1.0, 0.958, 0.890), clamp((ring + ring2) * fade * 0.78, 0.0, 0.94));
        col += vec3(0.115, 0.088, 0.052) * (ring + ring2) * fade;
      }
    }
  }

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

const MOTE_VS = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime;
uniform float uAmp;
uniform float uAspect;
uniform float uTanHalfFov;
uniform float uPointerActive;
uniform float uWake;
uniform float uPointScale;
uniform vec2 uPointer;
uniform vec2 uPointerVel;
varying float vFall;
varying float vSeed;
void main() {
  vec3 c = position;
  float t = uTime * (0.35 + 0.55 * aSeed.z) + aSeed.x;
  c.x += sin(t * 0.62 + aSeed.y) * 0.75 * uAmp;
  c.y += sin(t * 0.45 + aSeed.x * 3.1) * 0.55 * uAmp;
  c.z += cos(t * 0.52 + aSeed.y * 1.3) * 0.65 * uAmp;
  vec4 mv = viewMatrix * vec4(c, 1.0);
  float halfH = max(-mv.z, 0.5) * uTanHalfFov;
  float halfW = halfH * uAspect;
  vec2 ndc = mv.xy / vec2(halfW, halfH);
  vec2 d = uPointer - ndc;
  float pdist = length(d);
  float fall = (1.0 - smoothstep(0.0, 0.42, pdist)) * uPointerActive;
  vec2 pull = d * fall * 0.42 * uWake;
  vec2 scat = uPointerVel * fall * 0.055 * uWake;
  mv.xy += (pull + scat) * halfH;
  gl_Position = projectionMatrix * mv;
  float size = (0.045 + 0.04 * aSeed.y) * (1.0 + fall * 0.45);
  gl_PointSize = clamp(uPointScale * size / max(-mv.z, 1.0), 1.5, 16.0);
  vFall = fall;
  vSeed = aSeed.w;
}
`;

const MOTE_FS = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
uniform float uGlowLift;
varying float vFall;
varying float vSeed;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  float r = length(q) * 2.0;
  float a = 1.0 - smoothstep(0.1, 1.0, r);
  a *= a;
  float tw = 0.62 + 0.38 * sin(uTime * (0.7 + vSeed * 0.8) + vSeed * 17.0);
  float bright = 1.0 + vFall * uGlowLift * 0.35;
  vec3 col = min(vec3(1.0, 0.94, 0.82) * bright, vec3(0.97, 0.93, 0.86));
  gl_FragColor = vec4(col, clamp(a * tw * uOpacity, 0.0, 1.0));
}
`;

const SEED_VS = /* glsl */ `
attribute float aAlpha;
attribute float aSeed;
uniform float uPointScale;
varying float vAlpha;
void main() {
  vec4 mv = viewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float sz = 0.20 + 0.11 * aSeed;
  gl_PointSize = clamp(uPointScale * sz / max(-mv.z, 1.0), 2.0, 24.0);
  vAlpha = aAlpha;
}
`;

const SEED_FS = /* glsl */ `
varying float vAlpha;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  float r = length(q) * 2.0;
  float core = 1.0 - smoothstep(0.0, 0.55, r);
  float halo = 1.0 - smoothstep(0.1, 1.0, r);
  float a = (core * 0.85 + halo * halo * 0.45) * vAlpha;
  vec3 col = mix(vec3(1.0, 0.88, 0.68), vec3(0.97, 0.93, 0.86), core);
  gl_FragColor = vec4(col, clamp(a, 0.0, 1.0));
}
`;

export default function createCloudfield(env) {
  const rng = typeof env.rng === 'function' ? env.rng : Math.random;
  const width0 = Math.max(1, Number(env.width) || 1);
  const height0 = Math.max(1, Number(env.height) || 1);

  let width = width0;
  let height = height0;
  let dpr = Math.max(1, Number(env.dpr) || 1);
  let quality = clamp(Number.isFinite(env.quality) ? Math.round(env.quality) : 2, 0, 2);
  let aspect = width / height;
  let baseCamZ = BASE_CAM_Z;
  let initialized = false;
  let lastReduced = null;
  let cloudsActive = 0;

  const isReduced = () => Boolean(env.isReducedMotion && env.isReducedMotion());

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#EFD3C0');
  const camera = new THREE.PerspectiveCamera(FOV, aspect, 0.1, 420);

  const disposables = new Set();
  const track = (resource) => {
    if (resource) disposables.add(resource);
    return resource;
  };

  // ---------------------------------------------------------------- sky dome
  const skyGeo = track(new THREE.SphereGeometry(180, 48, 32));
  const skyMat = track(
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: SUN_DIR },
        uPointerDir: { value: new THREE.Vector3(0, 0, -1) },
        uWarm: { value: 0 },
        uFog: { value: 0 },
      },
      vertexShader: SKY_VS,
      fragmentShader: SKY_FS,
    }),
  );
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  scene.add(sky);

  // ------------------------------------------------------------ cloud billboards
  const atlas = track(buildCloudAtlas(THREE));
  atlas.wrapS = THREE.ClampToEdgeWrapping;
  atlas.wrapT = THREE.ClampToEdgeWrapping;
  atlas.minFilter = THREE.LinearFilter;
  atlas.magFilter = THREE.LinearFilter;
  atlas.generateMipmaps = false;

  const TINTS = {
    cream: [1.0, 0.940, 0.865],
    peach: [1.0, 0.885, 0.825],
    rose: [0.990, 0.845, 0.870],
    white: [1.0, 0.972, 0.940],
    lav: [0.905, 0.850, 0.965],
    dusk: [0.825, 0.790, 0.945],
  };
  const T = TINTS;

  const bbDefs = [];
  const addBB = (layer, rank, cfg) => {
    bbDefs.push({ layer, rank, ...cfg });
  };
  const pickTint = (pairs) => {
    const r = rng();
    let acc = 0;
    for (let i = 0; i < pairs.length; i += 1) {
      acc += pairs[i][1];
      if (r <= acc) return pairs[i][0];
    }
    return pairs[pairs.length - 1][0];
  };

  // far horizon banks
  const FAR_N = 7;
  for (let i = 0; i < FAR_N; i += 1) {
    const x = -70 + (i * 140) / (FAR_N - 1) + (rng() - 0.5) * 7;
    const z = -138 + rng() * 68;
    const h = 8.5 + rng() * 4.5;
    const tint = pickTint([[T.cream, 0.28], [T.peach, 0.28], [T.rose, 0.24], [T.white, 0.12], [T.lav, 0.08]]);
    addBB(0, i, {
      tex: rng() < 0.78 ? 1 : 3,
      x, y: 1.6 + rng() * 2.0, z,
      w: 26 + rng() * 22, h,
      rot: (rng() - 0.5) * 0.09,
      phase: rng() * TAU, swayAmp: 0.7 + rng() * 0.6, swaySpeed: 0.035 + rng() * 0.02,
      tint, opacity: 0.68 + rng() * 0.22, fogMul: 1.0, curl: 0,
    });
  }

  // mid-distance cloud banks
  const MID_N = 7;
  for (let i = 0; i < MID_N; i += 1) {
    const x = -44 + (i * 88) / (MID_N - 1) + (rng() - 0.5) * 5;
    const z = -50 + rng() * 34;
    const tall = i % 3 === 1;
    const h = tall ? 6.2 + rng() * 3.4 : 4.2 + rng() * 3.2;
    const tint = pickTint([[T.cream, 0.26], [T.peach, 0.20], [T.rose, 0.22], [T.white, 0.18], [T.lav, 0.14]]);
    addBB(1, i, {
      tex: rng() < 0.72 ? 1 : 0,
      x, y: (tall ? 2.2 : 2.0) + rng() * 2.3, z,
      w: 10 + rng() * 9.5, h,
      rot: (rng() - 0.5) * 0.22,
      phase: rng() * TAU, swayAmp: 1.0 + rng() * 0.8, swaySpeed: 0.05 + rng() * 0.035,
      tint, opacity: 0.58 + rng() * 0.30, fogMul: 0.9, curl: 0.15,
    });
  }

  // nearer puffy clusters (mid billows + low foreground domes)
  const PUFF_N = 8;
  for (let i = 0; i < PUFF_N; i += 1) {
    const fg = i >= 4;
    const fxList = [-10.0, 10.5, -3.2, 3.6];
    const fzList = [-3.5, -5.0, -6.2, -5.8];
    const x = fg ? fxList[(i - 4) % 8] + (rng() - 0.5) * 3.0 : -35 + rng() * 70;
    const z = fg ? fzList[(i - 4) % 8] + (rng() - 0.5) * 2.5 : -34 + rng() * 23;
    const h = fg ? 3.2 + rng() * 2.0 : 4.0 + rng() * 3.8;
    const tint = pickTint([[T.cream, 0.26], [T.white, 0.26], [T.peach, 0.20], [T.rose, 0.18], [T.lav, 0.10]]);
    addBB(2, i, {
      tex: rng() < 0.56 ? 0 : 3,
      x, y: fg ? 0.5 + rng() * 1.5 : 1.4 + rng() * 2.8, z,
      w: fg ? 7.0 + rng() * 3.0 : 7.5 + rng() * 4.5, h,
      rot: (rng() - 0.5) * 0.45,
      phase: rng() * TAU, swayAmp: 1.1 + rng() * 0.9, swaySpeed: 0.07 + rng() * 0.05,
      tint, opacity: fg ? 0.82 + rng() * 0.14 : 0.78 + rng() * 0.18, fogMul: fg ? 0.25 : 0.7, curl: fg ? 0.8 : 0.35,
    });
  }

  // near drifting wisps
  const WISPS = [
    { x: -10.5, y: 3.0, z: 2.0, w: 15, h: 4.2, op: 0.30 },
    { x: 11.0, y: 3.5, z: 0.0, w: 16, h: 4.6, op: 0.28 },
  ];
  for (let i = 0; i < WISPS.length; i += 1) {
    const W = WISPS[i];
    const tint = pickTint([[T.white, 0.40], [T.cream, 0.30], [T.peach, 0.18], [T.rose, 0.12]]);
    addBB(3, i, {
      tex: 2,
      x: W.x + (rng() - 0.5) * 2.0, y: W.y + (rng() - 0.5) * 0.5, z: W.z + (rng() - 0.5) * 1.5,
      w: W.w, h: W.h,
      rot: (rng() - 0.5) * 0.14,
      phase: rng() * TAU, swayAmp: 1.5 + rng() * 1.1, swaySpeed: 0.06 + rng() * 0.04,
      tint, opacity: W.op, fogMul: 0.4 + Math.abs(W.z) * 0.01, curl: 1.0,
    });
  }

  // far-to-near ordering for stable soft alpha compositing
  bbDefs.sort((a, b) => a.z - b.z);
  const bbCount = Math.min(bbDefs.length, MAX_BILLBOARDS);

  const VERT = 4;
  const centers = new Float32Array(bbCount * VERT * 3);
  const sizes = new Float32Array(bbCount * VERT * 2);
  const corners = new Float32Array(bbCount * VERT * 2);
  const uvRects = new Float32Array(bbCount * VERT * 4);
  const params = new Float32Array(bbCount * VERT * 4);
  const looks = new Float32Array(bbCount * VERT * 4);
  const tints = new Float32Array(bbCount * VERT * 3);
  const bbPositions = new Float32Array(bbCount * VERT * 3);
  const cornerTable = [-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5];

  const tierActive = [[], [], []];
  for (let i = 0; i < bbCount; i += 1) {
    const d = bbDefs[i];
    const col = d.tex % 2;
    const row = Math.floor(d.tex / 2);
    const u0 = col * 0.5;
    const v0 = 1 - (row + 1) * 0.5;
    for (let c = 0; c < VERT; c += 1) {
      const v = i * VERT + c;
      centers[v * 3] = d.x;
      centers[v * 3 + 1] = d.y;
      centers[v * 3 + 2] = d.z;
      bbPositions[v * 3] = d.x;
      bbPositions[v * 3 + 1] = d.y;
      bbPositions[v * 3 + 2] = d.z;
      sizes[v * 2] = d.w;
      sizes[v * 2 + 1] = d.h;
      corners[v * 2] = cornerTable[c * 2];
      corners[v * 2 + 1] = cornerTable[c * 2 + 1];
      uvRects[v * 4] = u0;
      uvRects[v * 4 + 1] = v0;
      uvRects[v * 4 + 2] = 0.5;
      uvRects[v * 4 + 3] = 0.5;
      params[v * 4] = d.rot;
      params[v * 4 + 1] = d.phase;
      params[v * 4 + 2] = d.swayAmp;
      params[v * 4 + 3] = d.swaySpeed;
      looks[v * 4] = d.opacity;
      looks[v * 4 + 1] = d.fogMul;
      looks[v * 4 + 2] = d.curl;
      tints[v * 3] = d.tint[0];
      tints[v * 3 + 1] = d.tint[1];
      tints[v * 3 + 2] = d.tint[2];
    }

    const keep = (tier) => {
      if (d.layer === 0) return true; // far banks always present
      if (tier === 2) return true;
      if (tier === 1) return d.rank % 4 !== 3;
      return d.rank % 2 === 0;
    };
    for (let tier = 0; tier < 3; tier += 1) {
      if (keep(tier)) tierActive[tier].push(i);
    }
  }

  const bbGeo = track(new THREE.BufferGeometry());
  bbGeo.setAttribute('position', new THREE.BufferAttribute(bbPositions, 3));
  bbGeo.setAttribute('aCenter', new THREE.BufferAttribute(centers, 3));
  bbGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 2));
  bbGeo.setAttribute('aCorner', new THREE.BufferAttribute(corners, 2));
  bbGeo.setAttribute('aUvRect', new THREE.BufferAttribute(uvRects, 4));
  bbGeo.setAttribute('aParams', new THREE.BufferAttribute(params, 4));
  bbGeo.setAttribute('aLook', new THREE.BufferAttribute(looks, 4));
  bbGeo.setAttribute('aTint', new THREE.BufferAttribute(tints, 3));

  const indexByTier = [];
  const cloudCounts = [0, 0, 0];
  for (let tier = 0; tier < 3; tier += 1) {
    const active = tierActive[tier];
    cloudCounts[tier] = active.length;
    const idx = new Uint16Array(active.length * 6);
    for (let a = 0; a < active.length; a += 1) {
      const base = active[a] * 4;
      const o = a * 6;
      idx[o] = base;
      idx[o + 1] = base + 1;
      idx[o + 2] = base + 2;
      idx[o + 3] = base;
      idx[o + 4] = base + 2;
      idx[o + 5] = base + 3;
    }
    indexByTier.push(new THREE.BufferAttribute(idx, 1));
  }
  bbGeo.setIndex(indexByTier[quality]);

  const bbMat = track(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uAtlas: { value: atlas },
        uHaze: { value: new THREE.Vector3(HAZE[0], HAZE[1], HAZE[2]) },
        uTime: { value: 0 },
        uAmp: { value: 1 },
        uPart: { value: 0.55 },
        uAspect: { value: aspect },
        uTanHalfFov: { value: TAN_HALF_FOV },
        uPointerActive: { value: 0 },
        uProxGlow: { value: 0 },
        uFog: { value: 0 },
        uPointer: { value: new THREE.Vector2(0, 0) },
        uCurl: { value: new THREE.Vector4(0, 0, 0, 0) },
      },
      vertexShader: BB_VS,
      fragmentShader: BB_FS,
    }),
  );
  const billboards = new THREE.Mesh(bbGeo, bbMat);
  billboards.renderOrder = 10;
  billboards.frustumCulled = false;
  scene.add(billboards);

  // ------------------------------------------------------------------ cloud sea
  const seaGeo = track(new THREE.PlaneGeometry(380, 340, 1, 1));
  seaGeo.rotateX(-Math.PI / 2);
  const pulseSlots = [];
  for (let i = 0; i < MAX_PULSES; i += 1) {
    pulseSlots.push({
      age: -1, x: 0, z: 0, strength: 1, speed: 5.2, width: 1, life: 3.9, active: false,
    });
  }
  const pulseVecs = [];
  const pulseInfos = [];
  for (let i = 0; i < MAX_PULSES; i += 1) {
    pulseVecs.push(new THREE.Vector4(0, 0, -1, 0));
    pulseInfos.push(new THREE.Vector4(0, 0, 0, 0));
  }
  const seaMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uAmp: { value: 1 },
        uFog: { value: 0 },
        uPart: { value: 0.55 },
        uPointerActive: { value: 0 },
        uProxGlow: { value: 0 },
        uPointerSea: { value: new THREE.Vector2(0, -10) },
        uCurlSea: { value: new THREE.Vector4(0, -10, 0, 0) },
        uPulses: { value: pulseVecs },
        uPulseInfo: { value: pulseInfos },
        uSeaAnim: { value: 1 },
        uPulseAny: { value: 0 },
      },
      vertexShader: SEA_VS,
      fragmentShader: SEA_FS,
    }),
  );
  const sea = new THREE.Mesh(seaGeo, seaMat);
  sea.position.set(0, SEA_Y, -70);
  sea.renderOrder = 0;
  sea.frustumCulled = false;
  scene.add(sea);

  // ------------------------------------------------------------------- lanterns
  const glowTex = track(createGlowTexture(THREE, 128));

  const lanternProfile = [];
  for (let i = 0; i <= 8; i += 1) {
    const t = i / 8;
    lanternProfile.push(new THREE.Vector2(0.16 + 0.11 * Math.sin(t * Math.PI), (t - 0.5) * 0.54));
  }
  const lanternBodyGeo = track(new THREE.LatheGeometry(lanternProfile, 12));
  const lanternStringGeo = track(new THREE.BufferGeometry());
  lanternStringGeo.setAttribute('position', new THREE.BufferAttribute(
    new Float32Array([0, 0.95, 0, 0, -0.80, 0]), 3,
  ));

  const lanternSpecs = [
    { y: 7.6, z: -26, range: 11.5, x0: -3.2, vel: 0.42, scale: 1.05, phase: 2.1 },
    { y: 5.2, z: -14, range: 8.0, x0: 3.4, vel: 0.34, scale: 0.95, phase: 8.7 },
    { y: 3.5, z: -5, range: 5.5, x0: -1.4, vel: -0.27, scale: 1.0, phase: 5.2 },
    { y: 8.4, z: -30, range: 13.0, x0: 4.6, vel: -0.46, scale: 1.05, phase: 14.0 },
    { y: 6.1, z: -19, range: 10.0, x0: -4.0, vel: 0.38, scale: 0.95, phase: 1.0 },
    { y: 4.3, z: -9, range: 7.0, x0: 2.0, vel: 0.31, scale: 1.0, phase: 11.0 },
    { y: 8.8, z: -23, range: 12.0, x0: -4.8, vel: 0.40, scale: 1.0, phase: 7.0 },
    { y: 5.7, z: -33, range: 14.0, x0: 2.6, vel: -0.48, scale: 1.0, phase: 17.0 },
  ];

  const lanterns = [];
  for (let i = 0; i < lanternSpecs.length; i += 1) {
    const S = lanternSpecs[i];
    const range = S.range;
    // phase chosen so the lantern starts near x0 at t = 0
    let phase = S.x0 + range;
    while (phase < 0) phase += 2 * range;
    phase %= 2 * range;

    const group = new THREE.Group();
    const bodyMat = track(new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.97, 0.69, 0.42),
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      fog: false,
    }));
    const body = new THREE.Mesh(lanternBodyGeo, bodyMat);
    body.position.y = -1.08;
    group.add(body);

    const stringMat = track(new THREE.LineBasicMaterial({
      color: new THREE.Color(0.95, 0.84, 0.76),
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
      fog: false,
    }));
    const stringLine = new THREE.Line(lanternStringGeo, stringMat);
    group.add(stringLine);

    const glowMat = track(new THREE.SpriteMaterial({
      map: glowTex,
      color: new THREE.Color(1.0, 0.60, 0.30),
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }));
    const glow = new THREE.Sprite(glowMat);
    glow.position.y = -1.08;
    glow.scale.setScalar(1.55);
    group.add(glow);

    const renderOrder = S.z < -16 ? 9 : 11;
    body.renderOrder = renderOrder;
    stringLine.renderOrder = renderOrder;
    glow.renderOrder = renderOrder;

    group.scale.setScalar(S.scale);
    group.position.set(S.x0, S.y, S.z);
    scene.add(group);

    lanterns.push({
      group, body, bodyMat, glow, glowMat, stringLine, stringMat, bodyBase: [0.97, 0.69, 0.42],
      y: S.y, z: S.z, range, phase, vel: S.vel, scale: S.scale,
      ox: 0, oy: 0, swing: 0, swingV: 0,
    });
  }

  // ---------------------------------------------------------------- light motes
  const moteBase = new Float32Array(MAX_MOTES * 3);
  const moteSeeds = new Float32Array(MAX_MOTES * 4);
  for (let i = 0; i < MAX_MOTES; i += 1) {
    moteBase[i * 3] = (rng() - 0.5) * 24 + 5;
    moteBase[i * 3 + 1] = 1.4 + rng() * 8.6;
    moteBase[i * 3 + 2] = -14 + rng() * 18;
    moteSeeds[i * 4] = rng() * TAU;
    moteSeeds[i * 4 + 1] = 0.5 + rng() * 0.7;
    moteSeeds[i * 4 + 2] = 0.5 + rng() * 0.8;
    moteSeeds[i * 4 + 3] = rng();
  }
  const moteGeo = track(new THREE.BufferGeometry());
  moteGeo.setAttribute('position', new THREE.BufferAttribute(moteBase, 3));
  moteGeo.setAttribute('aSeed', new THREE.BufferAttribute(moteSeeds, 4));
  const moteMat = track(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uAmp: { value: 1 },
        uAspect: { value: aspect },
        uTanHalfFov: { value: TAN_HALF_FOV },
        uPointerActive: { value: 0 },
        uWake: { value: 1 },
        uGlowLift: { value: 0 },
        uOpacity: { value: 0.78 },
        uPointScale: { value: 1000 },
        uPointer: { value: new THREE.Vector2(0, 0) },
        uPointerVel: { value: new THREE.Vector2(0, 0) },
      },
      vertexShader: MOTE_VS,
      fragmentShader: MOTE_FS,
    }),
  );
  const motes = new THREE.Points(moteGeo, moteMat);
  motes.renderOrder = 12;
  motes.frustumCulled = false;
  scene.add(motes);

  // ------------------------------------------------------------ press seed burst
  const seedPosArr = new Float32Array(MAX_SEEDS * 3);
  const seedAlphaArr = new Float32Array(MAX_SEEDS);
  const seedAttrArr = new Float32Array(MAX_SEEDS);
  for (let i = 0; i < MAX_SEEDS; i += 1) seedAttrArr[i] = rng();
  const seedVel = new Float32Array(MAX_SEEDS * 3);
  const seedLife = new Float32Array(MAX_SEEDS);
  const seedAge = new Float32Array(MAX_SEEDS);
  const seedPhase = new Float32Array(MAX_SEEDS);

  const seedGeo = track(new THREE.BufferGeometry());
  const seedPosAttr = new THREE.BufferAttribute(seedPosArr, 3);
  const seedAlphaAttr = new THREE.BufferAttribute(seedAlphaArr, 1);
  seedGeo.setAttribute('position', seedPosAttr);
  seedGeo.setAttribute('aAlpha', seedAlphaAttr);
  seedGeo.setAttribute('aSeed', new THREE.BufferAttribute(seedAttrArr, 1));
  seedGeo.setDrawRange(0, 0);

  const seedMat = track(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uPointScale: { value: 1000 },
      },
      vertexShader: SEED_VS,
      fragmentShader: SEED_FS,
    }),
  );
  const seeds = new THREE.Points(seedGeo, seedMat);
  seeds.renderOrder = 12;
  seeds.frustumCulled = false;
  scene.add(seeds);

  let seedActiveCount = 0;
  let seedBurstActive = false;
  let seedDirty = false;

  // ------------------------------------------------------------------- state
  let presses = 0;
  let moves = 0;
  let wheels = 0;
  let pulses = 0;
  let entered = false;

  let pointerNx = 0;
  let pointerNy = 0;
  let pointerVx = 0;
  let pointerVy = 0;
  let pointerActive = false;
  let pInfluence = 0;

  let motionTime = 0;
  let amp = 1;
  let speed = 1;
  let part = 0.55;
  let wake = 1;
  let rockEnv = 1;
  let camEnv = 1;
  let warmEnv = 0;
  let glowEnv = 0;
  let intro = 0;

  let wheelTarget = 0;
  let wheelCur = 0;
  let parX = 0;
  let parY = 0;

  let curlStrength = 0;
  let curlDrive = 0;
  let curlNx = 0;
  let curlNy = 0;
  let curlSpin = 0;
  let curlSeaX = 0;
  let curlSeaZ = -10;
  let pointerSeaX = 0;
  let pointerSeaZ = -10;

  // Reusable temps (no per-frame allocations).
  const _dirWorld = new THREE.Vector3(0, 0, -1);
  const _curlDir = new THREE.Vector3(0, 0, -1);
  const _seaPt = new THREE.Vector2(0, -10);
  const _pressPt = new THREE.Vector2(0, -10);
  const _pv = new THREE.Vector3();

  function applyCounts(reduced) {
    moteGeo.setDrawRange(
      0,
      reduced ? Math.max(1, Math.floor(MOTE_COUNTS[quality] * 0.25)) : MOTE_COUNTS[quality],
    );
    bbGeo.setIndex(indexByTier[quality]);
    cloudsActive = cloudCounts[quality];
    for (let i = 0; i < lanterns.length; i += 1) {
      lanterns[i].group.visible = i < LANTERN_COUNTS[quality];
    }
    lastReduced = reduced;
  }

  function updateProjectionUniforms() {
    const tanH = TAN_HALF_FOV;
    bbMat.uniforms.uAspect.value = aspect;
    bbMat.uniforms.uTanHalfFov.value = tanH;
    moteMat.uniforms.uAspect.value = aspect;
    moteMat.uniforms.uTanHalfFov.value = tanH;
    const pointScale = (height * dpr) / (2 * tanH);
    moteMat.uniforms.uPointScale.value = pointScale;
    seedMat.uniforms.uPointScale.value = pointScale;
  }

  function syncLayout() {
    aspect = width / height;
    const extraZ = clamp(0.85 - aspect, 0, 0.45) * 4.5;
    baseCamZ = BASE_CAM_Z + extraZ;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    updateProjectionUniforms();
  }

  function computeRaySea(px, py, out, dirVec = _dirWorld) {
    dirVec.set(px, py, 0.5).unproject(camera).sub(camera.position).normalize();
    const oy = camera.position.y;
    if (dirVec.y < -0.012) {
      const tw = (SEA_PROBE_Y - oy) / dirVec.y;
      if (tw > 0 && tw < 140) {
        out.x = clamp(camera.position.x + dirVec.x * tw, -46, 46);
        out.y = clamp(camera.position.z + dirVec.z * tw, -95, 40);
        return true;
      }
    }
    const hl = Math.hypot(dirVec.x, dirVec.z) || 1;
    out.x = clamp(camera.position.x + (dirVec.x / hl) * 26, -46, 46);
    out.y = clamp(camera.position.z + (dirVec.z / hl) * 26, -95, 40);
    return false;
  }

  function spawnPulse(x, z, reduced) {
    let slot = null;
    let oldest = -1;
    for (let i = 0; i < MAX_PULSES; i += 1) {
      const p = pulseSlots[i];
      if (!p.active) {
        slot = p;
        break;
      }
      if (p.age > oldest) {
        oldest = p.age;
        slot = p;
      }
    }
    slot.x = x;
    slot.z = z;
    slot.age = 0;
    slot.strength = reduced ? 0.60 : 1.0;
    slot.speed = reduced ? 3.4 : 5.2;
    slot.width = reduced ? 1.25 : 1.0;
    slot.life = reduced ? 5.0 : 3.9;
    slot.active = true;

    for (let i = 0; i < MAX_PULSES; i += 1) {
      const p = pulseSlots[i];
      pulseVecs[i].set(p.x, p.z, p.active ? p.age : -1, p.active ? p.strength : 0);
      pulseInfos[i].set(p.speed, p.width, p.active ? 1 : 0, 0);
    }
  }

  function spawnSeeds(x, z, reduced) {
    const base = SEED_COUNTS[quality];
    const n = reduced ? Math.max(4, Math.floor(base * 0.55)) : base;
    seedActiveCount = n;
    const spd = reduced ? 0.6 : 1;
    seedGeo.setDrawRange(0, n);
    for (let i = 0; i < n; i += 1) {
      const ang = rng() * TAU;
      const rad = rng() * 2.6;
      seedPosArr[i * 3] = x + Math.cos(ang) * rad;
      seedPosArr[i * 3 + 1] = 0.7 + rng() * 0.7;
      seedPosArr[i * 3 + 2] = z + Math.sin(ang) * rad;
      seedVel[i * 3] = Math.cos(ang) * (0.15 + rng() * 0.35) * spd;
      seedVel[i * 3 + 1] = (0.9 + rng() * 1.3) * spd;
      seedVel[i * 3 + 2] = Math.sin(ang) * (0.15 + rng() * 0.35) * spd;
      seedLife[i] = 2.6 + rng() * 1.8;
      seedAge[i] = 0;
      seedAlphaArr[i] = 0;
      seedPhase[i] = rng() * TAU;
    }
    seedBurstActive = true;
    seedDirty = true;
    seedPosAttr.needsUpdate = true;
    seedAlphaAttr.needsUpdate = true;
  }

  function enter() {
    entered = true;
  }

  function pointerMove(nx, ny, vx, vy) {
    moves += 1;
    const cx = Number.isFinite(nx) ? clamp(nx, -1.5, 1.5) : 0;
    const cy = Number.isFinite(ny) ? clamp(ny, -1.5, 1.5) : 0;
    pointerNx = cx;
    pointerNy = cy;
    pointerActive = true;
    pointerVx = Number.isFinite(vx) ? clamp(vx, -4, 4) : 0;
    pointerVy = Number.isFinite(vy) ? clamp(vy, -4, 4) : 0;
    const sp = Math.hypot(pointerVx, pointerVy);
    if (sp > 0.06) {
      curlNx = cx;
      curlNy = cy;
      if (sp > curlDrive) curlDrive = sp;
    }
  }

  function pointerLeave() {
    pointerActive = false;
    pointerVx = 0;
    pointerVy = 0;
  }

  function pointerPress(nx, ny) {
    presses += 1;
    pulses += 1;
    const cx = Number.isFinite(nx) ? clamp(nx, -1.5, 1.5) : 0;
    const cy = Number.isFinite(ny) ? clamp(ny, -1.5, 1.5) : 0;
    computeRaySea(cx, cy, _pressPt);
    const reduced = isReduced();
    spawnPulse(_pressPt.x, _pressPt.y, reduced);
    spawnSeeds(_pressPt.x, _pressPt.y, reduced);
    return undefined;
  }

  function wheel(delta, nx, ny) {
    if (isReduced()) return;
    const d = clamp(Number.isFinite(delta) ? delta : 0, -1, 1);
    wheels += 1;
    wheelTarget = clamp(wheelTarget + d * 0.34, 0, 1);
    if (Number.isFinite(nx) && Number.isFinite(ny)) {
      pointerNx = clamp(nx, -1.5, 1.5);
      pointerNy = clamp(ny, -1.5, 1.5);
      pointerActive = true;
    }
  }

  function diagnostics() {
    return {
      id: 'cloudfield',
      presses,
      moves,
      wheels,
      pulses,
      clouds: cloudsActive,
      reduced: isReduced(),
      quality,
    };
  }

  function update(dtArg, _elapsedArg) {
    const dt = clamp(Number.isFinite(dtArg) ? dtArg : 0, 0, 0.05);
    const reduced = isReduced();
    if (reduced !== lastReduced) applyCounts(reduced);

    const ampT = reduced ? 0.5 : 1;
    const speedT = reduced ? 0.5 : 1;
    const partT = reduced ? 0 : 0.55;
    const wakeT = reduced ? 0 : 1;
    const rockT = reduced ? 0 : 1;
    const camT = reduced ? 0 : 1;
    if (!initialized) {
      initialized = true;
      amp = ampT;
      speed = speedT;
      part = partT;
      wake = wakeT;
      rockEnv = rockT;
      camEnv = camT;
    }
    amp = easeTo(amp, ampT, 2.0, dt);
    speed = easeTo(speed, speedT, 2.0, dt);
    part = easeTo(part, partT, 2.0, dt);
    wake = easeTo(wake, wakeT, 2.0, dt);
    rockEnv = easeTo(rockEnv, rockT, 2.0, dt);
    camEnv = easeTo(camEnv, camT, 2.0, dt);
    warmEnv = easeTo(warmEnv, pointerActive ? (reduced ? 0.35 : 1) : 0, 2.0, dt);
    glowEnv = easeTo(glowEnv, pointerActive ? (reduced ? 0.55 : 1) : 0, 2.0, dt);
    pInfluence = easeTo(pInfluence, pointerActive ? 1 : 0, 3.5, dt);

    // Scaled ambient time: calm motion changes rate, never phase.
    motionTime += dt * speed;
    intro = damp(intro, entered ? 1 : 0, 1.6, dt);
    wheelCur = easeTo(wheelCur, wheelTarget, 1.5, dt);
    const wheelDrop = wheelCur * camEnv;
    // frame-rate independent wake build-up (driven by pointer speed, integrated in dt)
    if (curlDrive > 0.02 && wake > 0.002) {
      const gain = Math.min(12, curlDrive * 3.3) * wake;
      curlStrength = Math.min(1, curlStrength + gain * dt);
    }
    curlDrive = damp(curlDrive, 0, 10, dt);
    curlStrength = damp(curlStrength, 0, 0.85, dt);
    curlSpin += dt * (0.35 + 0.65 * curlStrength) * (0.5 + 0.5 * speed);
    if (curlStrength > 0.02 && pointerActive) {
      curlNx = damp(curlNx, pointerNx, 2.0, dt);
      curlNy = damp(curlNy, pointerNy, 2.0, dt);
    }

    // ---- camera: gentle drift + parallax + wheel descend ----
    const parTX = pointerNx * 0.55 * pInfluence * camEnv;
    const parTY = pointerNy * 0.22 * pInfluence * camEnv;
    parX = easeTo(parX, parTX, 2.0, dt);
    parY = easeTo(parY, parTY, 2.0, dt);
    const bob = Math.sin(motionTime * (TAU / 9)) * 0.14 * camEnv;
    const camY = BASE_CAM_Y - 2.55 * wheelDrop + bob + parY;
    const camZ = baseCamZ - 2.3 * wheelDrop;
    const pitch = BASE_PITCH + WHEEL_PITCH * wheelDrop;
    camera.position.set(parX, camY, camZ);
    camera.lookAt(parX * 0.35, camY - Math.tan(pitch) * 24, camZ - 24);
    camera.updateMatrixWorld();
    sky.position.copy(camera.position);

    // ---- pointer ray / sea projection ----
    _dirWorld.set(pointerNx, pointerNy, 0.5).unproject(camera).sub(camera.position).normalize();
    computeRaySea(pointerNx, pointerNy, _seaPt);
    pointerSeaX = _seaPt.x;
    pointerSeaZ = _seaPt.y;
    if (curlStrength > 0.01) {
      computeRaySea(curlNx, curlNy, _seaPt, _curlDir);
      curlSeaX = damp(curlSeaX, _seaPt.x, 4.0, dt);
      curlSeaZ = damp(curlSeaZ, _seaPt.y, 4.0, dt);
    } else {
      curlSeaX = damp(curlSeaX, pointerSeaX, 3.0, dt);
      curlSeaZ = damp(curlSeaZ, pointerSeaZ, 3.0, dt);
    }

    const curlStr = curlStrength * wake;

    // ---- sky ----
    const su = skyMat.uniforms;
    su.uTime.value = motionTime;
    su.uPointerDir.value.copy(_dirWorld);
    su.uWarm.value = warmEnv * 0.9;
    su.uFog.value = wheelDrop;

    // ---- billboards ----
    const bu = bbMat.uniforms;
    bu.uTime.value = motionTime;
    bu.uAmp.value = amp;
    bu.uPart.value = part;
    bu.uPointerActive.value = pInfluence;
    bu.uProxGlow.value = glowEnv;
    bu.uFog.value = wheelDrop;
    bu.uPointer.value.set(pointerNx, pointerNy);
    bu.uCurl.value.set(curlNx, curlNy, curlStr, curlSpin);

    // ---- cloud sea ----
    const eu = seaMat.uniforms;
    eu.uTime.value = motionTime;
    eu.uAmp.value = amp;
    eu.uFog.value = wheelDrop;
    eu.uPart.value = part;
    eu.uPointerActive.value = pInfluence;
    eu.uProxGlow.value = glowEnv;
    eu.uPointerSea.value.set(pointerSeaX, pointerSeaZ);
    eu.uCurlSea.value.set(curlSeaX, curlSeaZ, curlStr * 1.1, curlSpin);
    eu.uSeaAnim.value = 0.6 + 0.4 * speed;
    let pulseAny = 0;
    for (let i = 0; i < MAX_PULSES; i += 1) {
      const p = pulseSlots[i];
      if (p.active) {
        p.age += dt;
        if (p.age >= p.life) {
          p.active = false;
          pulseVecs[i].set(p.x, p.z, -1, 0);
          pulseInfos[i].set(0, 0, 0, 0);
        } else {
          pulseVecs[i].set(p.x, p.z, p.age, p.strength);
          pulseAny = 1;
        }
      }
    }
    eu.uPulseAny.value = pulseAny;

    // ---- motes ----
    const mu = moteMat.uniforms;
    mu.uTime.value = motionTime;
    mu.uAmp.value = amp;
    mu.uPointerActive.value = pInfluence;
    mu.uWake.value = wake;
    mu.uGlowLift.value = glowEnv;
    mu.uOpacity.value = 0.66 * (0.72 + 0.28 * intro);
    mu.uPointer.value.set(pointerNx, pointerNy);
    mu.uPointerVel.value.set(pointerVx, pointerVy);

    // ---- seed burst ----
    if (seedBurstActive) {
      let anyAlive = false;
      for (let i = 0; i < seedActiveCount; i += 1) {
        if (seedAge[i] >= seedLife[i]) {
          seedAlphaArr[i] = 0;
          continue;
        }
        anyAlive = true;
        seedAge[i] += dt;
        const age = seedAge[i];
        const life = seedLife[i];
        const k = 1 - age / life;
        const ph = seedPhase[i];
        seedVel[i * 3] += Math.sin(age * 1.25 + ph) * 0.26 * dt;
        seedVel[i * 3 + 2] += Math.cos(age * 1.05 + ph * 1.3) * 0.22 * dt;
        seedVel[i * 3 + 1] *= Math.max(0, 1 - 0.10 * dt);
        seedPosArr[i * 3] += seedVel[i * 3] * dt;
        seedPosArr[i * 3 + 1] += seedVel[i * 3 + 1] * dt;
        seedPosArr[i * 3 + 2] += seedVel[i * 3 + 2] * dt;
        seedAlphaArr[i] = smoothstep(0, 0.22, age) * Math.pow(Math.max(0, k), 1.6) * 0.95;
      }
      seedDirty = true;
      if (!anyAlive) {
        seedBurstActive = false;
        seedGeo.setDrawRange(0, 0);
      }
    }
    if (seedDirty) {
      seedPosAttr.needsUpdate = true;
      seedAlphaAttr.needsUpdate = true;
      seedDirty = false;
    }

    // ---- lanterns ----
    const visibleLanterns = LANTERN_COUNTS[quality];
    for (let i = 0; i < lanterns.length; i += 1) {
      const L = lanterns[i];
      if (i >= visibleLanterns) continue;
      const range = L.range;
      const span = range * 2;
      let cyc = (motionTime * L.vel + L.phase) % span;
      if (cyc < 0) cyc += span;
      const prog = cyc / span;
      const x = -range + cyc;
      const y = L.y + Math.sin(motionTime * 0.32 + L.phase * 0.7) * 0.42 * amp;

      _pv.set(x, y, L.z).project(camera);
      const dx = (_pv.x - pointerNx) * aspect;
      const dy = _pv.y - pointerNy;
      const dist = Math.hypot(dx, dy);
      const nearDist = 1 - smoothstep(0.06, 0.30, dist);
      const nearPush = nearDist * pInfluence * wake;
      const nearGlow = nearDist * pInfluence * glowEnv;

      const pushX = clamp(dx * 2.6, -1, 1) * nearPush * 1.05;
      const pushY = clamp(dy * 2.0, -1, 1) * nearPush * 0.42;
      const swingTarget = clamp(dx * 2.4, -1, 1) * nearPush * 0.42;
      L.ox = damp(L.ox, pushX, 3.2, dt);
      L.oy = damp(L.oy, pushY, 3.2, dt);
      // spring-damped pendulum swing
      L.swingV += ((swingTarget - L.swing) * 20 - L.swingV * 4.5) * dt;
      L.swing += L.swingV * dt;

      const rockZ = Math.sin(motionTime * (TAU / 6.5) + L.phase * 0.9) * 0.085 * amp * rockEnv;
      const rockX = Math.sin(motionTime * 0.7 + L.phase * 1.4) * 0.05 * amp * rockEnv;
      const yaw = Math.sin(motionTime * 0.22 + L.phase) * 0.35 * amp * rockEnv;

      L.group.position.set(x + L.ox, y + L.oy, L.z);
      L.group.rotation.set(rockX + L.swing * 0.22, yaw, rockZ + L.swing);

      const edge = smoothstep(0, 0.12, prog) * smoothstep(0, 0.12, 1 - prog);
      const veil = 0.84 + 0.16 * Math.sin(motionTime * 0.23 + L.phase * 1.3);
      const vis = edge * veil * (0.78 + 0.22 * intro);
      L.bodyMat.opacity = clamp(vis * 0.94, 0, 1);
      L.stringMat.opacity = clamp(vis * 0.28, 0, 1);
      L.glowMat.opacity = clamp(vis * (0.38 + 0.20 * nearGlow), 0, 1);
      const lift = 1 + 0.10 * nearGlow;
      L.bodyMat.color.setRGB(
        clamp(L.bodyBase[0] * lift, 0, 1),
        clamp(L.bodyBase[1] * lift, 0, 1),
        clamp(L.bodyBase[2] * lift, 0, 1),
      );
      L.glow.scale.setScalar(1.55 * (1 + 0.08 * nearGlow));
    }
  }

  function resize(w, h, dprArg, q) {
    width = Math.max(1, Number(w) || width);
    height = Math.max(1, Number(h) || height);
    if (Number.isFinite(dprArg) && dprArg > 0) dpr = dprArg;
    if (Number.isFinite(q)) quality = clamp(Math.round(q), 0, 2);
    syncLayout();
    applyCounts(isReduced());
    update(0, null);
    scene.updateMatrixWorld(true);
  }

  function setQuality(q) {
    if (!Number.isFinite(q)) return;
    quality = clamp(Math.round(q), 0, 2);
    applyCounts(isReduced());
  }

  function dispose() {
    for (const resource of disposables) {
      if (resource && typeof resource.dispose === 'function') resource.dispose();
    }
    disposables.clear();
    lanterns.length = 0;
    bbDefs.length = 0;
    pulseSlots.length = 0;
    pulseVecs.length = 0;
    pulseInfos.length = 0;
  }

  // Prime layout and paused state.
  resize(width0, height0, dpr, quality);

  return {
    scene,
    camera,
    enter,
    update,
    resize,
    setQuality,
    pointerMove,
    pointerPress,
    pointerLeave,
    wheel,
    diagnostics,
    dispose,
    palette: { hue: '#E9BFA8', veil: ['#F4DFD2', '#CDBFDF'] },
  };
}
