import * as THREE from 'three';
import { clamp, lerp, damp, TAU } from '../util/math.js';
import { GLSL_NOISE_2D, createGlowTexture, createCanvasTexture } from '../util/shaders.js';

/* ------------------------------------------------------------------ *
 * Stillwater — a pond that holds the evening.
 * Everything is procedural: sky dome, far bank ridges, mist, clouds,
 * reeds (single merged bendable mesh), bank stones (instanced), water
 * (custom ShaderMaterial with swells/rings/wake/pointer swell), lily
 * pads (instanced), two lily flowers, drifting petals and fireflies.
 * ------------------------------------------------------------------ */

const FOV = 48;
const TAN_V = Math.tan((FOV * Math.PI) / 360);
const PITCH = (5.5 * Math.PI) / 180;
const CAM_BASE_Y = 1.95;
const CAM_BASE_Z = 8.5;
const LOOK_DIST = 14;
const LOOK_BASE_Y = CAM_BASE_Y - Math.tan(PITCH) * LOOK_DIST;
const LOOK_BASE_Z = CAM_BASE_Z - LOOK_DIST;
const HORIZON_NDC = Math.tan(PITCH) / TAN_V;
const WHEEL_LEAN = 0.25;

const RING_LIFE = 5.0;
const RING_SPEED = 0.95;
const WATER_MIN_Z = -80;
const WATER_MAX_Z = 8.5;
const WATER_MAX_X = 80;
const MAX_RINGS = 8;
const MAX_WAKE = 8;
const WAKE_LIFE = 3.2;
const MAX_FLIES = 60;
const MAX_STARS = 72;
const MAX_PETALS = 8;
const MAX_PADS = 14;
const MAX_STONES = 12;

const FIREFLY_COUNTS = [12, 26, 44];
const NIGHT_FIREFLY_SCALE = 1.3;
const PETAL_COUNTS = [5, 6, 8];
const PAD_COUNTS = [9, 12, 14];
const STONE_COUNTS = [8, 10, 12];
const STAR_COUNTS = [28, 48, 72];
const QUALITY_DETAIL = [0.55, 0.82, 1.0];
const REED_BLADE_INDICES = 4 * 6;
const REED_BLADE_COUNTS = [44, 60, 74];

const PALETTE_FIXED = Object.freeze({ hue: '#8FA6C4', veil: Object.freeze(['#EFE2D8', '#C9D3E3']) });

const PALETTES = {
  dawn: {
    skyTop: '#627DA8', skyMid: '#A6B6D1', skyHorizon: '#EFC7AC', glow: '#FFC089',
    cloudColor: '#F4D7C6', cloudOpacity: 0.44,
    haloColor: '#FFBB86', sunColor: '#FFE7C6', sunAng: 2.1, sunElevNdc: 0.155, sunNdcX: 0.24,
    haloStrength: 0.66, glintGain: 0.92, isMoon: false, sunRim: '#FFD0A0',
    waterDeep: '#3F5375', waterMid: '#7C8FAE', glint: '#FFE0B8', fog: '#EACBB9',
    bankFar: '#8A94AE', bankNear: '#56607E', mist: '#F0D9CC', mistOpacity: 0.56,
    stone: '#7B8299', stoneDark: '#4C5670',
    reedBase: '#363F52', reedTip: '#C69A7C',
    padA: '#47675B', padB: '#5F7E66', padVein: '#89A488',
    petal: '#F2D2C6', flowerBase: '#F3C9C2', flowerTip: '#F6E2D6',
    firefly: '#F7E7AC', fireflyAlpha: 0.5, starAlpha: 0.0,
  },
  day: {
    skyTop: '#7FA9BF', skyMid: '#A9CCD0', skyHorizon: '#D6E4D6', glow: '#F4EAD4',
    cloudColor: '#E3EFE7', cloudOpacity: 0.50,
    haloColor: '#F6ECD2', sunColor: '#FFF4E0', sunAng: 1.5, sunElevNdc: 0.34, sunNdcX: 0.22,
    haloStrength: 0.45, glintGain: 0.74, isMoon: false, sunRim: '#F6EBD2',
    waterDeep: '#37626E', waterMid: '#6E9C9B', glint: '#F2F0D8', fog: '#CCE0D6',
    bankFar: '#92B0A6', bankNear: '#4F776F', mist: '#DDEAE0', mistOpacity: 0.42,
    stone: '#869B93', stoneDark: '#556C64',
    reedBase: '#355245', reedTip: '#93A97A',
    padA: '#477459', padB: '#638C66', padVein: '#93B086',
    petal: '#F4DED2', flowerBase: '#F1D6C8', flowerTip: '#F6EDE0',
    firefly: '#ECECA8', fireflyAlpha: 0.28, starAlpha: 0.0,
  },
  dusk: {
    skyTop: '#3B4079', skyMid: '#8A73A2', skyHorizon: '#E8A688', glow: '#FFBC6E',
    cloudColor: '#E8A794', cloudOpacity: 0.5,
    haloColor: '#F4A25C', sunColor: '#FFE4B4', sunAng: 2.15, sunElevNdc: 0.17, sunNdcX: 0.24,
    haloStrength: 0.85, glintGain: 1.0, isMoon: false, sunRim: '#FFD09A',
    waterDeep: '#2A2C55', waterMid: '#625A86', glint: '#FFD493', fog: '#D49C90',
    bankFar: '#6B5C86', bankNear: '#3A3659', mist: '#EAC0B8', mistOpacity: 0.72,
    stone: '#625A7C', stoneDark: '#3F3A58',
    reedBase: '#252543', reedTip: '#BA8478',
    padA: '#37534F', padB: '#48615A', padVein: '#718C7A',
    petal: '#EFC0C8', flowerBase: '#EFB9BE', flowerTip: '#F4DAD4',
    firefly: '#FFE596', fireflyAlpha: 1.05, starAlpha: 0.06,
  },
  night: {
    skyTop: '#141B38', skyMid: '#28335C', skyHorizon: '#586290', glow: '#9FB2DC',
    cloudColor: '#4E5984', cloudOpacity: 0.36,
    haloColor: '#A8B8E0', sunColor: '#EFEBDC', sunAng: 1.75, sunElevNdc: 0.22, sunNdcX: 0.25,
    haloStrength: 0.55, glintGain: 0.92, isMoon: true, sunRim: '#D4DBEA',
    waterDeep: '#121A34', waterMid: '#3A4870', glint: '#D6E0F4', fog: '#4C5884',
    bankFar: '#232B4E', bankNear: '#121830', mist: '#6C7AA6', mistOpacity: 0.55,
    stone: '#3B4568', stoneDark: '#232B48',
    reedBase: '#0F1628', reedTip: '#6E7BA6',
    padA: '#233B4A', padB: '#314A58', padVein: '#52708A',
    petal: '#CBBAD2', flowerBase: '#C9C2E0', flowerTip: '#E4E2EA',
    firefly: '#F8EE9C', fireflyAlpha: 1.15, starAlpha: 1.0,
  },
};

function resolveTimeOfDay(raw) {
  return raw === 'dawn' || raw === 'day' || raw === 'dusk' || raw === 'night' ? raw : 'dusk';
}

function hexRgb(hex) {
  const value = Number.parseInt(String(hex).replace('#', ''), 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

function vec3Of(hex) {
  const [r, g, b] = hexRgb(hex);
  return new THREE.Vector3(r, g, b);
}

function smooth(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function srgbToLinear(c) {
  const v = clamp(c, 0, 1);
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function mixHex(a, b, t) {
  const ca = new THREE.Color(a);
  const cb = new THREE.Color(b);
  return ca.lerp(cb, t);
}

/* ------------------------------------------------------------------ *
 * Procedural canvas textures
 * ------------------------------------------------------------------ */

function createCloudTexture() {
  return createCanvasTexture(THREE, 512, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    for (let i = 0; i < 30; i++) {
      const fx = (i * 0.6180339887) % 1;
      const cy = h * (0.42 + 0.18 * Math.sin(i * 2.3 + 0.5));
      const rx = 30 + 42 * (0.5 + 0.5 * Math.sin(i * 1.7 + 1.2));
      const ry = 6 + 5.5 * (0.5 + 0.5 * Math.cos(i * 2.9));
      const alpha = 0.06 + 0.09 * (0.5 + 0.5 * Math.sin(i * 3.1 + 0.4));
      for (const dx of [-w, 0, w]) {
        ctx.save();
        ctx.translate(fx * w + dx, cy);
        ctx.scale(rx / ry, 1);
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, ry);
        g.addColorStop(0, `rgba(255,255,255,${alpha})`);
        g.addColorStop(0.5, `rgba(255,255,255,${alpha * 0.55})`);
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, ry, 0, TAU);
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.globalCompositeOperation = 'destination-in';
    const vg = ctx.createLinearGradient(0, 0, 0, h);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(0.24, 'rgba(0,0,0,1)');
    vg.addColorStop(0.66, 'rgba(0,0,0,0.85)');
    vg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
  }, { srgb: false });
}

function createMistTexture() {
  return createCanvasTexture(THREE, 256, 64, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    for (let i = 0; i < 44; i++) {
      const fx = (i * 0.6180339887) % 1;
      const cy = h * (0.5 + 0.14 * Math.sin(i * 2.1 + 0.3));
      const rx = 16 + 24 * (0.5 + 0.5 * Math.sin(i * 1.7 + 0.4));
      const ry = 5 + 4.5 * (0.5 + 0.5 * Math.cos(i * 2.7));
      const alpha = 0.07 + 0.11 * (0.5 + 0.5 * Math.sin(i * 3.3 + 1.1));
      for (const dx of [-w, 0, w]) {
        ctx.save();
        ctx.translate(fx * w + dx, cy);
        ctx.scale(rx / ry, 1);
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, ry);
        g.addColorStop(0, `rgba(255,255,255,${alpha})`);
        g.addColorStop(0.5, `rgba(255,255,255,${alpha * 0.5})`);
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, ry, 0, TAU);
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.globalCompositeOperation = 'destination-in';
    const vg = ctx.createLinearGradient(0, 0, 0, h);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(0.28, 'rgba(0,0,0,1)');
    vg.addColorStop(0.55, 'rgba(0,0,0,0.62)');
    vg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
  }, { srgb: false });
}

/* ------------------------------------------------------------------ *
 * Shaders
 * ------------------------------------------------------------------ */

const WATER_VS = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const WATER_FS = /* glsl */ `
uniform float uTime;
uniform vec2 uResolution;
uniform vec3 uCamPos;
uniform vec3 uSkyTop;
uniform vec3 uSkyMid;
uniform vec3 uSkyHor;
uniform vec3 uGlow;
uniform vec3 uSunDir;
uniform vec3 uDeep;
uniform vec3 uMid;
uniform vec3 uGlint;
uniform vec3 uFog;
uniform vec3 uBank;
uniform vec2 uPointerPos;
uniform float uPointerStrength;
uniform float uSwellAmp;
uniform float uWaveAmp;
uniform float uWakeAmp;
uniform float uWakeGlint;
uniform float uDetail;
uniform float uGlintGain;
uniform int uRingCount;
uniform int uWakeCount;
uniform vec4 uRings[8];
uniform vec4 uWake[8];
varying vec3 vWorld;

void main() {
  vec2 p = vWorld.xz;
  vec3 toCam = uCamPos - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / dist;
  float t = uTime;

  float farFade = mix(0.12, 1.0, 1.0 - smoothstep(6.0, 46.0, dist));

  // Four slow directional swells (analytic gradient of summed sines).
  vec2 swellGrad = vec2(0.0);
  {
    vec2 d = normalize(vec2(0.94, 0.34));
    float arg = dot(p, d) * 0.58 + t * 0.40 + 0.6;
    swellGrad += d * (cos(arg) * 0.50 * 0.58);
  }
  {
    vec2 d = normalize(vec2(0.28, -0.96));
    float arg = dot(p, d) * 1.02 + t * 0.55 + 2.1;
    swellGrad += d * (cos(arg) * 0.34 * 1.02);
  }
  {
    vec2 d = normalize(vec2(-0.72, 0.69));
    float arg = dot(p, d) * 1.64 - t * 0.62 + 4.2;
    swellGrad += d * (cos(arg) * 0.20 * 1.64);
  }
  {
    vec2 d = normalize(vec2(0.55, -0.84));
    float arg = dot(p, d) * 2.45 + t * 0.78 + 1.3;
    swellGrad += d * (cos(arg) * 0.11 * 2.45);
  }
  vec2 grad = swellGrad * (0.052 * uWaveAmp * farFade);

  // Fine wavelet detail (cheap crossed sines), fading into the mirror far field.
  vec2 q = p * 1.9 + vec2(t * 0.17, -t * 0.11);
  vec2 wavelets = vec2(
    cos(q.x * 1.7 + sin(q.y * 1.3) * 1.4),
    cos(q.y * 1.9 + sin(q.x * 1.1) * 1.4)
  );
  grad += wavelets * (0.036 * uDetail * farFade * uWaveAmp);

  // Press ripple rings: up to 8 live, each a packet of 3 expanding rings.
  float ringCrest = 0.0;
  for (int i = 0; i < 8; i++) {
    if (i >= uRingCount) break;
    vec4 rg = uRings[i];
    {
      vec2 dv = p - rg.xy;
      float r = length(dv) + 1e-4;
      vec2 dir = dv / r;
      for (int k = 0; k < 3; k++) {
        float tk = rg.z - float(k) * 0.30;
        if (tk > 0.0) {
          float radius = tk * 0.95;
          float dr = r - radius;
          if (abs(dr) < 1.6) {
            float width = 0.40 + tk * 0.16;
            float env = exp(-(dr * dr) / (width * width));
            float decay = exp(-tk * 0.40) * rg.w;
            float wave = cos(dr * 7.6);
            float hh = env * decay * wave;
            float dh = env * decay * (-sin(dr * 7.6) * 7.6 - wave * 2.0 * dr / (width * width));
            grad += dir * dh * 0.048;
            ringCrest += hh;
          }
        }
      }
    }
  }

  // Pointer wake trail points (faint rings along the path).
  float wakeCrest = 0.0;
  for (int i = 0; i < 8; i++) {
    if (i >= uWakeCount) break;
    vec4 wk = uWake[i];
    {
      vec2 dv = p - wk.xy;
      float r = length(dv) + 1e-4;
      float age = wk.z;
      float radius = 0.10 + age * 0.60;
      float dr = r - radius;
      if (abs(dr) < 1.3) {
        float width = 0.30 + age * 0.16;
        float env = exp(-(dr * dr) / (width * width));
        float decay = exp(-age * 1.0) * wk.w * clamp(1.0 - age / 3.2, 0.0, 1.0);
        float wave = cos(dr * 6.2);
        float dh = env * decay * (-sin(dr * 6.2) * 6.2 - wave * 2.0 * dr / (width * width));
        grad += (dv / r) * dh * (0.011 * uWakeAmp);
        wakeCrest += env * decay * (0.55 + 0.45 * wave);
      }
    }
  }

  // Pressed swell under the pointer.
  float ptrGlow = 0.0;
  if (uPointerStrength > 0.001) {
    vec2 dv = p - uPointerPos;
    float r2 = dot(dv, dv);
    if (r2 < 14.0) {
      float r = sqrt(r2) + 1e-4;
      float g = exp(-r2 / 2.6);
      float ph = r * 3.6 - t * 1.5;
      float ring = sin(ph) * exp(-r2 / 4.8);
      float dh = (-2.0 * r / 2.6) * g * 0.085 + ring * 0.045 * cos(ph);
      grad += (dv / r) * dh * (uSwellAmp * uPointerStrength);
      ptrGlow = (g * 0.8 + ring * 0.25) * uPointerStrength * uSwellAmp;
    }
  }

  vec3 n = normalize(vec3(-grad.x, 1.0, -grad.y));
  float ndv = clamp(dot(n, V), 0.0, 1.0);
  float invNdv = 1.0 - ndv;
  float inv2 = invNdv * invNdv;
  float fres = inv2 * inv2;
  float reflMix = clamp(0.10 + 0.90 * fres, 0.0, 1.0);

  vec3 R = reflect(-V, n);
  float ry = max(R.y, 0.0);
  vec3 skyRef = mix(uSkyHor, uSkyMid, smoothstep(0.0, 0.15, ry));
  skyRef = mix(skyRef, uSkyTop, smoothstep(0.12, 0.55, ry));

  float sd = max(dot(R, uSunDir), 0.0);
  float s2 = sd * sd;
  float s4 = s2 * s2;
  float s8 = s4 * s4;
  float s16 = s8 * s8;
  float s32 = s16 * s16;
  float s64 = s32 * s32;
  float s128 = s64 * s64;
  float s256 = s128 * s128;
  float s512 = s256 * s256;
  float specBroad = s32;
  float specMid = s128;
  float specSharp = s512;
  float tw = 0.60 + 0.40 * sin(q.x * 3.1 + q.y * 2.7 + t * 1.4);
  float glintAmt = (specSharp * 2.6 * tw + specMid * 0.44 + specBroad * 0.11)
                 * uWaveAmp * uGlintGain;

  vec3 body = mix(uDeep, uMid, smoothstep(0.0, 1.0, fres) * 0.62 + 0.14);
  vec3 col = mix(body, skyRef, reflMix);
  col += uGlow * specBroad * 0.10 * reflMix;
  col += uGlint * glintAmt;
  col += uGlint * ringCrest * 0.26;
  col += uSkyHor * ringCrest * 0.12;
  col += uGlint * wakeCrest * (0.04 * uWakeGlint + 0.085 * uWakeAmp);
  col += uSkyHor * ptrGlow * 0.085;

  // Far bank reflection, then mist and horizon glow at the far field.
  float bankRef = smoothstep(56.0, 88.0, -vWorld.z) * 0.72;
  col = mix(col, uBank, bankRef);
  float fogF = smoothstep(50.0, 96.0, dist) * 0.86;
  col = mix(col, mix(uFog, uSkyHor, 0.22), fogF);

  // Soft painterly vignette.
  vec2 sc = gl_FragCoord.xy / uResolution - 0.5;
  float vig = 1.0 - smoothstep(0.38, 0.86, length(sc * vec2(1.0, 0.9)));
  col *= 0.87 + 0.13 * vig;

  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`;

const QUAD_VS = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SUN_FS = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uRim;
uniform float uMoon;
varying vec2 vUv;
${GLSL_NOISE_2D}
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p) / 0.40;
  if (r > 1.16) discard;
  float alpha = 1.0 - smoothstep(0.78, 1.05, r);
  vec3 col = mix(uColor, uRim, smoothstep(0.45, 1.0, r) * 0.45);
  if (uMoon > 0.5) {
    float m = vnoise(p * 5.0 + vec2(1.7, 4.2)) * 0.62 + vnoise(p * 11.0 + vec2(8.1, 2.3)) * 0.38;
    col *= 0.90 + 0.14 * smoothstep(0.30, 0.78, m);
    col *= 1.0 - 0.15 * smoothstep(0.5, 1.0, r);
  } else {
    col = mix(col, uColor, (1.0 - smoothstep(0.0, 0.72, r)) * 0.6);
  }
  gl_FragColor = vec4(col, alpha * 0.96);
}
`;

const CLOUD_VS = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const CLOUD_FS = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uColor;
uniform float uOpacity;
varying vec2 vUv;
void main() {
  float a = texture2D(uMap, vUv).a;
  gl_FragColor = vec4(uColor, clamp(a * uOpacity, 0.0, 1.0));
}
`;

const MIST_VS = /* glsl */ `
varying vec2 vUv;
varying vec2 vWorld;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const MIST_FS = /* glsl */ `
uniform sampler2D uMap;
uniform float uTime;
uniform float uOpacity;
uniform vec3 uColor;
uniform float uPointerX;
uniform float uPointerStrength;
varying vec2 vUv;
varying vec2 vWorld;
void main() {
  float a1 = texture2D(uMap, vec2(vUv.x * 1.6 + uTime * 0.007, vUv.y)).a;
  float a2 = texture2D(uMap, vec2(vUv.x * 1.0 - uTime * 0.004 + 0.37, vUv.y * 0.85 + 0.08)).a;
  float a = a1 * 0.7 + a2 * 0.5;
  float edgeX = smoothstep(0.0, 0.10, vUv.x) * (1.0 - smoothstep(0.90, 1.0, vUv.x));
  float edgeY = smoothstep(0.0, 0.32, vUv.y) * (1.0 - smoothstep(0.62, 1.0, vUv.y));
  float dx = vWorld.x - uPointerX;
  float thin = 1.0 - 0.62 * uPointerStrength * exp(-dx * dx / 26.0);
  gl_FragColor = vec4(uColor, clamp(a * edgeX * edgeY * uOpacity * thin, 0.0, 1.0));
}
`;

const REED_VS = /* glsl */ `
attribute vec4 aParam; // t, side, height, width
attribute float aPhase;
attribute vec4 aLean;  // dirx, dirz, lean amount, stiffness
attribute float aFog;
uniform float uTime;
uniform float uSwayAmp;
uniform float uBendAmp;
uniform vec2 uPointer;
uniform float uPointerBend;
varying float vT;
varying float vSide;
varying float vFog;
void main() {
  float t = aParam.x;
  float side = aParam.y;
  float h = aParam.z;
  float w = aParam.w;
  vec2 dir = normalize(aLean.xy + vec2(1e-4, 0.0));
  vec2 perp = vec2(-dir.y, dir.x);
  float flex = aLean.w;
  float sway = (sin(uTime * (0.52 + 0.24 * flex) + aPhase)
              + 0.45 * sin(uTime * 1.11 + aPhase * 1.7)) * 0.085 * uSwayAmp;
  float dx = position.x - uPointer.x;
  float prox = exp(-(dx * dx) / 9.0) * uPointerBend;
  float away = dx >= 0.0 ? 1.0 : -1.0;
  float pbend = away * prox * (0.30 + 0.10 * sin(aPhase * 3.1)) * uBendAmp;
  vec2 pushDir = normalize(vec2(away, (position.z - uPointer.y) * 0.30) + vec2(1e-4, 0.0));
  vec2 bendVec = dir * aLean.z + vec2(sway, sway * 0.25) + pushDir * pbend;
  float curve = t * t * (0.62 + 0.38 * t);
  vec2 xz = position.xz + bendVec * curve * h;
  float taper = w * (1.0 - 0.86 * t) * (0.75 + 0.25 * sin(t * 3.14159));
  xz += perp * side * taper;
  vec3 wp = vec3(xz.x, position.y + t * h, xz.y);
  vT = t;
  vSide = side;
  vFog = aFog;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

const REED_FS = /* glsl */ `
uniform vec3 uReedBase;
uniform vec3 uReedTip;
uniform vec3 uMist;
varying float vT;
varying float vSide;
varying float vFog;
void main() {
  vec3 col = mix(uReedBase, uReedTip, smoothstep(0.10, 1.0, vT));
  col *= 0.88 + 0.12 * (vSide * 0.5 + 0.5);
  col += uReedTip * smoothstep(0.68, 1.0, vT) * 0.14;
  col = mix(col, uMist * 0.82, vFog * 0.6);
  gl_FragColor = vec4(col, 1.0);
}
`;

const STONE_VS = /* glsl */ `
varying vec3 vN;
varying vec3 vW;
void main() {
  vec4 wp = instanceMatrix * vec4(position, 1.0);
  wp = modelMatrix * wp;
  vW = wp.xyz;
  vN = normalize(mat3(instanceMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const STONE_FS = /* glsl */ `
uniform vec3 uStone;
uniform vec3 uStoneDark;
uniform vec3 uGlint;
uniform vec3 uSunDir;
varying vec3 vN;
varying vec3 vW;
void main() {
  vec3 n = normalize(vN);
  float light = smoothstep(-0.55, 0.78, n.y);
  vec3 col = mix(uStoneDark, uStone, light);
  vec3 sd = normalize(vec3(uSunDir.x, 0.4, uSunDir.z));
  float sunSide = smoothstep(-0.25, 0.9, dot(n, sd));
  col += uGlint * sunSide * 0.10;
  float wet = smoothstep(0.34, 0.02, vW.y);
  col *= mix(1.0, 0.70, wet);
  float rr = (vW.y - 0.055) / 0.035;
  float rim = exp(-rr * rr);
  col += uGlint * 0.055 * rim;
  gl_FragColor = vec4(col, 1.0);
}
`;

const PAD_VS = /* glsl */ `
varying vec2 vP;
varying vec3 vTone;
varying vec3 vWorld;
void main() {
  vec4 wp = instanceMatrix * vec4(position, 1.0);
  wp = modelMatrix * wp;
  vWorld = wp.xyz;
  vP = uv * 2.0 - 1.0;
  #ifdef USE_INSTANCING_COLOR
    vTone = instanceColor;
  #else
    vTone = vec3(0.5);
  #endif
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const PAD_FS = /* glsl */ `
uniform vec3 uPadA;
uniform vec3 uPadB;
uniform vec3 uPadVein;
uniform vec3 uGlint;
uniform vec3 uSunDir;
uniform vec2 uPointer;
uniform float uPointerStrength;
uniform float uProxGlow;
varying vec2 vP;
varying vec3 vTone;
varying vec3 vWorld;
void main() {
  float r = clamp(length(vP), 0.0, 1.0);
  float ang = atan(vP.y, vP.x);
  vec3 base = mix(uPadA, uPadB, clamp(vTone.r, 0.0, 1.0));
  float vein = smoothstep(0.80, 1.0, sin(ang * 9.0 + 0.5)) * smoothstep(0.12, 0.7, r);
  vec3 col = base + uPadVein * vein * 0.22;
  float rim = smoothstep(0.62, 1.0, r);
  col = mix(col, uPadVein * 0.80 + base * 0.35, rim * 0.20);
  col *= 0.84 + 0.16 * smoothstep(0.0, 0.5, r);
  // Slight warmth on the sun-facing rim.
  vec2 sunH = normalize(vec2(uSunDir.x, uSunDir.z) + vec2(1e-4));
  float facing = max(dot(normalize(vP + vec2(1e-4)), sunH), 0.0);
  col += uGlint * 0.05 * rim * facing;
  // Pointer proximity: faint lift for pads close to the hand.
  float pd = length(vWorld.xz - uPointer);
  float prox = exp(-pd * pd / 5.0);
  col += uPadVein * 0.11 * prox * uPointerStrength * uProxGlow;
  gl_FragColor = vec4(col, 1.0);
}
`;

const PETAL_VS = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  #ifdef USE_INSTANCING
    vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  #else
    vec4 wp = modelMatrix * vec4(position, 1.0);
  #endif
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const PETAL_FS = /* glsl */ `
uniform vec3 uPetal;
uniform vec3 uTint;
varying vec2 vUv;
void main() {
  float tip = smoothstep(0.2, 0.95, vUv.y);
  vec3 col = mix(uPetal, uTint, tip * 0.5);
  col *= 0.86 + 0.14 * (1.0 - abs(vUv.x - 0.5) * 2.0);
  gl_FragColor = vec4(col, 1.0);
}
`;

const FIREFLY_VS = /* glsl */ `
attribute float aGlow;
attribute float aSize;
uniform float uDpr;
uniform float uHeight;
varying float vGlow;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  vGlow = aGlow;
  gl_PointSize = aSize * uDpr * uHeight * 0.094 / max(1.0, -mv.z);
}
`;

const FIREFLY_FS = /* glsl */ `
uniform vec3 uColor;
varying float vGlow;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = length(p);
  float core = exp(-r * r * 13.0);
  float halo = exp(-r * r * 3.4) * 0.55;
  float a = (core + halo) * (1.0 - smoothstep(0.82, 1.0, r)) * vGlow;
  gl_FragColor = vec4(uColor * (0.82 + core * 0.55), a);
}
`;

const STAR_VS = /* glsl */ `
attribute float aSize;
attribute float aPhase;
attribute float aSpeed;
uniform float uTime;
uniform float uDpr;
uniform float uStarAlpha;
varying float vAlpha;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float st = 0.5 + 0.5 * sin(uTime * aSpeed + aPhase);
  float tw = 0.35 + 0.65 * st * st;
  vAlpha = tw * uStarAlpha;
  gl_PointSize = aSize * uDpr;
}
`;

const STAR_FS = /* glsl */ `
uniform vec3 uColor;
varying float vAlpha;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = length(p);
  float a = exp(-r * r * 5.5) * (1.0 - smoothstep(0.8, 1.0, r));
  gl_FragColor = vec4(uColor, a * vAlpha);
}
`;

/* ------------------------------------------------------------------ *
 * Geometry builders
 * ------------------------------------------------------------------ */

function buildRidgeGeometry(THREE, profile, steps, halfSpan, bottomY, topColor, bottomColor) {
  const count = steps + 1;
  const positions = new Float32Array(count * 2 * 3);
  const colors = new Float32Array(count * 2 * 3);
  const indices = new Uint16Array(steps * 6);
  for (let i = 0; i < count; i++) {
    const u = ((i / steps) * 2 - 1) * halfSpan;
    const h = profile(u);
    const bi = i * 2;
    const ti = bi + 1;
    positions[bi * 3] = u;
    positions[bi * 3 + 1] = bottomY;
    positions[bi * 3 + 2] = 0;
    positions[ti * 3] = u;
    positions[ti * 3 + 1] = h;
    positions[ti * 3 + 2] = 0;
    colors[bi * 3] = bottomColor.r;
    colors[bi * 3 + 1] = bottomColor.g;
    colors[bi * 3 + 2] = bottomColor.b;
    colors[ti * 3] = topColor.r;
    colors[ti * 3 + 1] = topColor.g;
    colors[ti * 3 + 2] = topColor.b;
    if (i < steps) {
      const o = i * 6;
      indices[o] = bi;
      indices[o + 1] = bi + 2;
      indices[o + 2] = ti;
      indices[o + 3] = ti;
      indices[o + 4] = bi + 2;
      indices[o + 5] = ti + 2;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

function buildReedGeometry(THREE, blades) {
  const SEG = 4;
  const vertsPerBlade = SEG * 6;
  const total = blades.length * vertsPerBlade;
  const positions = new Float32Array(total * 3);
  const params = new Float32Array(total * 4);
  const phases = new Float32Array(total);
  const leans = new Float32Array(total * 4);
  const fogs = new Float32Array(total);
  let v = 0;
  const push = (blade, t, side) => {
    positions[v * 3] = blade.x;
    positions[v * 3 + 1] = blade.y;
    positions[v * 3 + 2] = blade.z;
    params[v * 4] = t;
    params[v * 4 + 1] = side;
    params[v * 4 + 2] = blade.h;
    params[v * 4 + 3] = blade.w;
    phases[v] = blade.phase;
    leans[v * 4] = blade.dirX;
    leans[v * 4 + 1] = blade.dirZ;
    leans[v * 4 + 2] = blade.lean;
    leans[v * 4 + 3] = blade.stiff;
    fogs[v] = blade.fog;
    v += 1;
  };
  for (const blade of blades) {
    for (let s = 0; s < SEG; s++) {
      const t0 = s / SEG;
      const t1 = (s + 1) / SEG;
      push(blade, t0, -1);
      push(blade, t0, 1);
      push(blade, t1, -1);
      push(blade, t1, -1);
      push(blade, t0, 1);
      push(blade, t1, 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aParam', new THREE.BufferAttribute(params, 4));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geo.setAttribute('aLean', new THREE.BufferAttribute(leans, 4));
  geo.setAttribute('aFog', new THREE.BufferAttribute(fogs, 1));
  geo.setDrawRange(0, REED_BLADE_COUNTS[2] * REED_BLADE_INDICES);
  return geo;
}

function buildPadGeometry(THREE) {
  const geo = new THREE.CircleGeometry(1, 40, 0.36, TAU - 0.72);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const r2 = x * x + y * y;
    const ang = Math.atan2(y, x);
    // Slightly cupped rim with a soft undulation.
    pos.setZ(i, 0.035 * r2 + 0.012 * Math.sin(ang * 3.0) * r2);
  }
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function buildPetalGeometry(THREE) {
  // Teardrop petal lying in the XZ plane, length 1 along +Z, width ~0.8.
  const rows = [0.0, 0.3, 0.62, 0.86, 1.0];
  const positions = [];
  const uvs = [];
  const indices = [];
  for (let i = 0; i < rows.length; i++) {
    const s = rows[i];
    const halfW = 0.42 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.08 + s * 0.9)), 0.7) * (1.05 - 0.35 * s);
    const y = 0.16 * Math.sin(Math.PI * s) * (0.5 + 0.5 * s);
    const z = s;
    positions.push(-halfW, y, z, halfW, y, z);
    uvs.push(0, s, 1, s);
    if (i < rows.length - 1) {
      const b = i * 2;
      indices.push(b, b + 1, b + 2, b + 2, b + 1, b + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildFlowerGeometry(THREE, pal) {
  const base = new THREE.Color(pal.flowerBase);
  const tip = new THREE.Color(pal.flowerTip);
  const centerCol = new THREE.Color(pal.flowerTip).lerp(new THREE.Color(pal.petal), 0.35);
  const positions = [];
  const colors = [];
  const tmp = new THREE.Color();
  const pushTri = (ax, ay, az, bx, by, bz, cx, cy, cz, c1, c2, c3) => {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    colors.push(c1.r, c1.g, c1.b, c2.r, c2.g, c2.b, c3.r, c3.g, c3.b);
  };
  const rings = [
    { n: 7, len: 0.62, wid: 0.50, lift: 0.05, offset: 0.0 },
    { n: 5, len: 0.44, wid: 0.42, lift: 0.15, offset: Math.PI / 5 },
  ];
  for (const ring of rings) {
    for (let p = 0; p < ring.n; p++) {
      const a = (p / ring.n) * TAU + ring.offset;
      const dirx = Math.cos(a);
      const dirz = Math.sin(a);
      const perpx = -dirz;
      const perpz = dirx;
      const rows = [];
      const steps = 4;
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const rr = 0.07 + t * ring.len;
        const hw = ring.wid * 0.5 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.1 + t * 0.88)), 0.75) * (1.05 - 0.2 * t);
        const y = ring.lift + ring.len * (0.30 * Math.sin(t * Math.PI * 0.8) + 0.10 * t);
        const cx = dirx * rr;
        const cz = dirz * rr;
        tmp.copy(base).lerp(tip, smooth(0.0, 1.0, t));
        const cL = tmp.clone().multiplyScalar(0.92);
        const cR = tmp;
        rows.push({ lx: cx - perpx * hw, ly: y, lz: cz - perpz * hw, lc: cL.clone() });
        rows.push({ lx: cx + perpx * hw, ly: y, lz: cz + perpz * hw, rc: cR.clone() });
      }
      for (let s = 0; s < steps; s++) {
        const r0L = rows[s * 2];
        const r0R = rows[s * 2 + 1];
        const r1L = rows[(s + 1) * 2];
        const r1R = rows[(s + 1) * 2 + 1];
        pushTri(r0L.lx, r0L.ly, r0L.lz, r0R.lx, r0R.ly, r0R.lz, r1L.lx, r1L.ly, r1L.lz, r0L.lc, r0R.rc, r1L.lc);
        pushTri(r1L.lx, r1L.ly, r1L.lz, r0R.lx, r0R.ly, r0R.lz, r1R.lx, r1R.ly, r1R.lz, r1L.lc, r0R.rc, r1R.rc);
      }
    }
  }
  // Small golden centre dome.
  const cN = 6;
  const apexY = 0.30;
  for (let i = 0; i < cN; i++) {
    const a0 = (i / cN) * TAU;
    const a1 = ((i + 1) / cN) * TAU;
    pushTri(
      0, apexY, 0,
      Math.cos(a0) * 0.11, 0.16, Math.sin(a0) * 0.11,
      Math.cos(a1) * 0.11, 0.16, Math.sin(a1) * 0.11,
      centerCol, centerCol, centerCol,
    );
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geo;
}

function buildPebbleGeometry(THREE) {
  const geo = new THREE.SphereGeometry(1, 18, 12);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const k = 1 + 0.075 * Math.sin(x * 3.1 + y * 2.3) + 0.05 * Math.sin(z * 4.2 + x * 1.7);
    pos.setXYZ(i, x * k, y * k, z * k);
  }
  geo.computeVertexNormals();
  return geo;
}

/* ------------------------------------------------------------------ *
 * Scene factory
 * ------------------------------------------------------------------ */

export default function createStillwater(env = {}) {
  const rng = typeof env.rng === 'function' ? env.rng : Math.random;
  const isReduced = () => Boolean(env.isReducedMotion && env.isReducedMotion());
  const tod = resolveTimeOfDay(env.timeOfDay);
  const pal = PALETTES[tod] || PALETTES.dusk;

  let width = Math.max(1, Number(env.width) || 1);
  let height = Math.max(1, Number(env.height) || 1);
  let dpr = Math.max(1, Number(env.dpr) || 1);
  let quality = clamp(Number.isFinite(env.quality) ? Math.round(env.quality) : 2, 0, 2);
  let aspect = width / height;

  // Counters / diagnostics
  let presses = 0;
  let moves = 0;
  let wheels = 0;

  // Clocks (kept separate so reduced motion only changes rates, never phase)
  let ambientTime = 0;
  let lifeTime = 0;
  let driftTime = 0;
  let ringClock = 0;

  // Eased rate/amplitude factors (never snap). When the scene is created under
  // calm motion, start directly at the reduced targets so the very first frame
  // is already the calm rest pose (live toggles still ease smoothly).
  const initialReduced = isReduced();
  let ambientSpeed = initialReduced ? 0.5 : 1;
  let lifeSpeed = initialReduced ? 0.3 : 1;
  let driftSpeed = initialReduced ? 0.35 : 1;
  let ringRate = initialReduced ? 0.65 : 1;
  let waveAmp = initialReduced ? 0.5 : 1;
  let camAmp = initialReduced ? 0 : 1;
  let swayAmp = initialReduced ? 0.5 : 1;
  let bendAmp = initialReduced ? 0.08 : 1;
  let scatterAmp = initialReduced ? 0 : 1;
  let swellAmp = initialReduced ? 0.12 : 1;
  let wakeAmp = initialReduced ? 0.04 : 1;
  let wakeGlint = initialReduced ? 0.35 : 1;
  let padProx = initialReduced ? 0.1 : 1;
  let swirlAmp = initialReduced ? 0.04 : 1;
  let mistThin = initialReduced ? 0.25 : 1;
  let activeFlyCount = 0;
  let activePetalCount = 0;

  // Camera / wheel state
  let wheelTarget = 0;
  let wheelEase = 0;

  // Pointer state
  let pointerNx = 0;
  let pointerNy = 0;
  let pointerActive = false;
  let smoothNx = 0;
  let smoothNy = 0;
  let pointerStrength = 0;
  let pointerWorldX = 0;
  let pointerWorldZ = -3;
  let lastPtrHitX = 0;
  let lastPtrHitZ = -3;
  let ptrSpeedSm = 0;
  let prevPtrX = 0;
  let prevPtrZ = -3;

  // Reed spring
  let reedBend = 0;
  let reedBendVel = 0;

  // Pending press (processed in update with the current camera)
  let pendingPress = false;
  let pendingPressNx = 0;
  let pendingPressNy = 0;
  let pendingPressReduced = false;

  const disposables = new Set();
  const instancedMeshes = [];
  let disposed = false;
  const track = (res) => {
    if (res) disposables.add(res);
    return res;
  };

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(pal.skyTop);
  const camera = new THREE.PerspectiveCamera(FOV, aspect, 0.1, 460);
  camera.position.set(0, CAM_BASE_Y, CAM_BASE_Z);

  // Camera basis at the base composition.
  const camBasePos = new THREE.Vector3(0, CAM_BASE_Y, CAM_BASE_Z);
  const baseFwd = new THREE.Vector3(0, -Math.sin(PITCH), -Math.cos(PITCH));
  const baseRight = new THREE.Vector3(1, 0, 0);
  const baseUp = new THREE.Vector3(0, Math.cos(PITCH), -Math.sin(PITCH));

  const halfWidthAtDepth = (depth) => TAN_V * aspect * depth;
  const ndcXToWorld = (ndcX, depth) => ndcX * TAN_V * aspect * depth;

  // Sun / moon placement (kept at a fixed screen NDC x on every aspect).
  const SUN_DIST = 210;
  const sunNdcY = HORIZON_NDC + pal.sunElevNdc;
  const sunPos = new THREE.Vector3()
    .copy(camBasePos)
    .addScaledVector(baseFwd, SUN_DIST)
    .addScaledVector(baseRight, pal.sunNdcX * TAN_V * aspect * SUN_DIST)
    .addScaledVector(baseUp, sunNdcY * TAN_V * SUN_DIST);
  const sunDir = sunPos.clone().sub(camBasePos).normalize();
  const sunRadiusWorld = SUN_DIST * Math.tan((pal.sunAng * Math.PI) / 180);

  // Reusable temps (no per-frame allocations).
  const _right = new THREE.Vector3();
  const _up = new THREE.Vector3();
  const _fwd = new THREE.Vector3();
  const _ray = new THREE.Vector3();
  const _look = new THREE.Vector3();
  const _hit = { x: 0, z: 0 };
  const _m4 = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _v = new THREE.Vector3();
  const _s = new THREE.Vector3();
  const _yAxis = new THREE.Vector3(0, 1, 0);
  const halos = [];

  /* ---------------- Sky dome (baked vertex gradient) ---------------- */
  const skyGeo = track(new THREE.SphereGeometry(300, 96, 64));
  const skyColors = new Float32Array(skyGeo.attributes.position.count * 3);
  function bakeSky() {
    const topC = hexRgb(pal.skyTop);
    const midC = hexRgb(pal.skyMid);
    const horC = hexRgb(pal.skyHorizon);
    const glowC = hexRgb(pal.glow);
    const halo = pal.haloStrength;
    const sdx = sunDir.x;
    const sdy = sunDir.y;
    const sdz = sunDir.z;
    const sl = Math.hypot(sdx, sdz) || 1;
    const sunHx = sdx / sl;
    const sunHz = sdz / sl;
    const pos = skyGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y0 = pos.getY(i);
      const z = pos.getZ(i);
      const len = Math.hypot(x, y0, z) || 1;
      const dx = x / len;
      const dy = y0 / len;
      const dz = z / len;
      const y = Math.max(dy, 0);
      const tMid = smooth(0.0, 0.17, y);
      const tTop = smooth(0.10, 0.62, y);

      const hl = Math.hypot(dx, dz) || 1;
      const dhx = dx / hl;
      const dhz = dz / hl;
      const az = Math.max(dhx * sunHx + dhz * sunHz, 0);
      const az2 = az * az;
      const bk = lerp(13.0, 4.6, az2);
      const bf = 1.0 + y * bk;
      const band = 1.0 / (bf * bf);
      const bandAmt = band * (0.08 + 0.24 * az2 * az) * halo;

      const sd = Math.max(dx * sdx + dy * sdy + dz * sdz, 0);
      const sd2 = sd * sd;
      const sd4 = sd2 * sd2;
      const sd8 = sd4 * sd4;
      const sd16 = sd8 * sd8;
      const sd32 = sd16 * sd16;
      const sd64 = sd32 * sd32;
      const sd128 = sd64 * sd64;
      const sd256 = sd128 * sd128;
      const sunAmt = ((sd8 * sd4) * 0.12 + (sd32 * sd16) * 0.16 + sd256 * 0.42) * halo;

      for (let c = 0; c < 3; c++) {
        let col = lerp(horC[c], midC[c], tMid);
        col = lerp(col, topC[c], tTop);
        col += glowC[c] * bandAmt + glowC[c] * sunAmt;
        if (dy < 0) col = lerp(col, horC[c] * 0.72, clamp(-dy / 0.08, 0, 1));
        skyColors[i * 3 + c] = srgbToLinear(col);
      }
    }
  }
  bakeSky();
  skyGeo.setAttribute('color', new THREE.BufferAttribute(skyColors, 3));
  const skyMat = track(
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.BackSide,
      depthTest: false,
      depthWrite: false,
      fog: false,
    }),
  );
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.frustumCulled = false;
  sky.renderOrder = -20;
  scene.add(sky);

  /* ---------------- Stars (night) ---------------- */
  const starGeo = track(new THREE.BufferGeometry());
  {
    const positions = new Float32Array(MAX_STARS * 3);
    const sizes = new Float32Array(MAX_STARS);
    const phases = new Float32Array(MAX_STARS);
    const speeds = new Float32Array(MAX_STARS);
    const azHalf = Math.min(1.25, Math.atan(TAN_V * aspect) * 1.15);
    for (let i = 0; i < MAX_STARS; i++) {
      const az = (rng() * 2 - 1) * azHalf;
      const el = 0.14 + Math.pow(rng(), 0.85) * 0.85;
      const r = 290;
      positions[i * 3] = Math.sin(az) * Math.cos(el) * r;
      positions[i * 3 + 1] = Math.sin(el) * r;
      positions[i * 3 + 2] = -Math.cos(az) * Math.cos(el) * r;
      sizes[i] = 1.2 + rng() * 1.7;
      phases[i] = rng() * TAU;
      speeds[i] = 0.35 + rng() * 0.9;
    }
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    starGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    starGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    starGeo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
    starGeo.setDrawRange(0, STAR_COUNTS[quality]);
  }
  const starMat = track(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uDpr: { value: dpr },
        uStarAlpha: { value: pal.starAlpha },
        uColor: { value: vec3Of(pal.glow).lerp(new THREE.Vector3(1, 1, 1), 0.25) },
      },
      vertexShader: STAR_VS,
      fragmentShader: STAR_FS,
    }),
  );
  const stars = new THREE.Points(starGeo, starMat);
  stars.frustumCulled = false;
  stars.renderOrder = -15;
  stars.visible = pal.starAlpha > 0.005;
  scene.add(stars);

  /* ---------------- Clouds ---------------- */
  const cloudTex = track(createCloudTexture());
  cloudTex.wrapS = THREE.RepeatWrapping;
  cloudTex.wrapT = THREE.ClampToEdgeWrapping;
  const cloudGeo = track(new THREE.PlaneGeometry(1, 1, 1, 1));
  const cloudMat = track(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      uniforms: {
        uMap: { value: cloudTex },
        uColor: { value: vec3Of(pal.cloudColor) },
        uOpacity: { value: pal.cloudOpacity },
      },
      vertexShader: QUAD_VS,
      fragmentShader: CLOUD_FS,
    }),
  );
  const cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
  const CLOUD_DEPTH = 170;
  const cloudHalfW = halfWidthAtDepth(CLOUD_DEPTH);
  cloudMesh.position.set(0, CAM_BASE_Y + 0.40 * TAN_V * CLOUD_DEPTH, CAM_BASE_Z - CLOUD_DEPTH);
  cloudMesh.scale.set(2 * cloudHalfW * 1.3, 0.56 * TAN_V * CLOUD_DEPTH, 1);
  cloudMesh.renderOrder = -10;
  cloudMesh.frustumCulled = false;
  scene.add(cloudMesh);

  /* ---------------- Far bank ridges ---------------- */
  function bankNearProfile(u) {
    const a = Math.abs(u);
    const rise = smooth(0.16, 1.15, a);
    let h = 0.72 + 2.05 * rise;
    const canopy =
      0.62 * (0.5 + 0.5 * Math.sin(u * 6.1 + 0.4)) +
      0.46 * (0.5 + 0.5 * Math.sin(u * 12.7 + 2.2)) +
      0.28 * (0.5 + 0.5 * Math.sin(u * 23.9 + 1.1)) +
      0.16 * (0.5 + 0.5 * Math.sin(u * 41.3 + 0.7));
    h += canopy * (0.30 + 0.70 * rise);
    h -= 0.95 * Math.exp(-Math.pow((u - 0.24) / 0.30, 2)) * (1 - smooth(0.55, 1.35, a));
    return Math.max(0.34, h);
  }
  function bankFarProfile(u) {
    const a = Math.abs(u);
    const rise = smooth(0.2, 1.25, a);
    let h = 1.15 + 3.1 * rise;
    const crown =
      0.85 * (0.5 + 0.5 * Math.sin(u * 3.7 + 2.0)) +
      0.58 * (0.5 + 0.5 * Math.sin(u * 8.3 + 0.3)) +
      0.34 * (0.5 + 0.5 * Math.sin(u * 16.9 + 1.4));
    h += crown * (0.35 + 0.65 * rise);
    h -= 1.05 * Math.exp(-Math.pow((u - 0.24) / 0.32, 2)) * (1 - smooth(0.6, 1.4, a));
    return Math.max(0.52, h);
  }
  const bankNearZ = -88;
  const bankFarZ = -106;
  const bankNearDepth = CAM_BASE_Z - bankNearZ;
  const bankFarDepth = CAM_BASE_Z - bankFarZ;
  const bankNearTop = new THREE.Color(pal.bankNear);
  const bankNearBottom = mixHex(pal.bankNear, pal.mist, 0.42);
  const bankFarTop = new THREE.Color(pal.bankFar);
  const bankFarBottom = mixHex(pal.bankFar, pal.mist, 0.62);

  const ridgeGeoUnit = (profile, topCol, bottomCol) =>
    track(buildRidgeGeometry(THREE, profile, 120, 1.7, -1.0, topCol, bottomCol));
  const bankFarGeo = ridgeGeoUnit(bankFarProfile, bankFarTop, bankFarBottom);
  const bankFarMat = track(new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }));
  const bankFarMesh = new THREE.Mesh(bankFarGeo, bankFarMat);
  bankFarMesh.position.set(0, 0, bankFarZ);
  bankFarMesh.scale.set(halfWidthAtDepth(bankFarDepth) * 1.06, 1, 1);
  scene.add(bankFarMesh);

  const bankNearGeo = ridgeGeoUnit(bankNearProfile, bankNearTop, bankNearBottom);
  const bankNearMat = track(new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }));
  const bankNearMesh = new THREE.Mesh(bankNearGeo, bankNearMat);
  bankNearMesh.position.set(0, 0, bankNearZ);
  bankNearMesh.scale.set(halfWidthAtDepth(bankNearDepth) * 1.06, 1, 1);
  scene.add(bankNearMesh);

  /* ---------------- Sun / moon + additive glows ---------------- */
  const glowTex = track(createGlowTexture(THREE, 128));
  const sunGeo = track(new THREE.PlaneGeometry(1, 1, 1, 1));
  const sunMat = track(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      uniforms: {
        uColor: { value: vec3Of(pal.sunColor) },
        uRim: { value: vec3Of(pal.sunRim) },
        uMoon: { value: pal.isMoon ? 1 : 0 },
      },
      vertexShader: QUAD_VS,
      fragmentShader: SUN_FS,
    }),
  );
  const sunMesh = new THREE.Mesh(sunGeo, sunMat);
  sunMesh.position.copy(sunPos);
  const sunPlaneScale = (2 * sunRadiusWorld) / 0.40;
  sunMesh.scale.set(sunPlaneScale, sunPlaneScale, 1);
  sunMesh.renderOrder = 6;
  sunMesh.frustumCulled = false;
  scene.add(sunMesh);

  function makeHalo(scaleMul, opacity, order) {
    const mat = track(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: new THREE.Color(pal.haloColor),
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthTest: false,
        depthWrite: false,
        opacity,
        fog: false,
      }),
    );
    const sprite = new THREE.Sprite(mat);
    sprite.position.copy(sunPos);
    sprite.scale.set(sunRadiusWorld * scaleMul, sunRadiusWorld * scaleMul, 1);
    sprite.renderOrder = order;
    sprite.frustumCulled = false;
    scene.add(sprite);
    halos.push(sprite);
    return sprite;
  }
  makeHalo(3.1, 0.34 * pal.haloStrength, 4);

  /* ---------------- Mist band ---------------- */
  const mistTex = track(createMistTexture());
  mistTex.wrapS = THREE.RepeatWrapping;
  mistTex.wrapT = THREE.ClampToEdgeWrapping;
  const mistGeo = track(new THREE.PlaneGeometry(1, 1, 1, 1));
  const mistMat = track(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      uniforms: {
        uMap: { value: mistTex },
        uTime: { value: 0 },
        uOpacity: { value: pal.mistOpacity },
        uColor: { value: vec3Of(pal.mist) },
        uPointerX: { value: 0 },
        uPointerStrength: { value: 0 },
      },
      vertexShader: MIST_VS,
      fragmentShader: MIST_FS,
    }),
  );
  const mistMesh = new THREE.Mesh(mistGeo, mistMat);
  const MIST_Z = -82;
  const MIST_DEPTH = CAM_BASE_Z - MIST_Z;
  mistMesh.position.set(0, 3.1, MIST_Z);
  mistMesh.scale.set(2 * halfWidthAtDepth(MIST_DEPTH) * 1.28, 8.2, 1);
  mistMesh.renderOrder = 3;
  mistMesh.frustumCulled = false;
  scene.add(mistMesh);

  /* ---------------- Water ---------------- */
  const waterGeo = track(new THREE.PlaneGeometry(170, 180, 1, 1));
  waterGeo.rotateX(-Math.PI / 2);
  const ringUniforms = [];
  for (let i = 0; i < MAX_RINGS; i++) ringUniforms.push(track(new THREE.Vector4(0, 0, 0, 0)));
  const wakeUniforms = [];
  for (let i = 0; i < MAX_WAKE; i++) wakeUniforms.push(track(new THREE.Vector4(0, 0, 0, 0)));

  const waterMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uResolution: { value: new THREE.Vector2(width * dpr, height * dpr) },
        uCamPos: { value: camera.position }, // shares the camera position vector
        uSkyTop: { value: vec3Of(pal.skyTop) },
        uSkyMid: { value: vec3Of(pal.skyMid) },
        uSkyHor: { value: vec3Of(pal.skyHorizon) },
        uGlow: { value: vec3Of(pal.glow) },
        uSunDir: { value: sunDir.clone() },
        uDeep: { value: vec3Of(pal.waterDeep) },
        uMid: { value: vec3Of(pal.waterMid) },
        uGlint: { value: vec3Of(pal.glint) },
        uFog: { value: vec3Of(pal.fog) },
        uBank: { value: vec3Of(pal.bankNear) },
        uPointerPos: { value: new THREE.Vector2(0, -3) },
        uPointerStrength: { value: 0 },
        uSwellAmp: { value: 1 },
        uWaveAmp: { value: 1 },
        uWakeAmp: { value: 1 },
        uWakeGlint: { value: 1 },
        uDetail: { value: QUALITY_DETAIL[quality] },
        uGlintGain: { value: pal.glintGain },
        uRingCount: { value: 0 },
        uWakeCount: { value: 0 },
        uRings: { value: ringUniforms },
        uWake: { value: wakeUniforms },
      },
      vertexShader: WATER_VS,
      fragmentShader: WATER_FS,
    }),
  );
  const water = new THREE.Mesh(waterGeo, waterMat);
  water.position.set(0, 0, -55);
  water.frustumCulled = false;
  scene.add(water);

  /* ---------------- Reeds ---------------- */
  // Every blade keeps its layout-space ndcX + depth so resize() can rewrite the
  // x of its baked vertex positions. Far clumps are ordered first so tier-0
  // draw-range cuts preserve the horizon silhouette.
  const blades = [];
  const nearClusters = [
    // side, ndc center, ndc spread, zMin, zMax, count, heightMin, heightMax
    [-1, -0.66, 0.10, -4.6, -2.2, 8, 0.85, 1.75],
    [-1, -0.88, 0.09, -7.0, -3.4, 10, 1.0, 2.05],
    [-1, -1.05, 0.08, -3.2, -0.6, 7, 0.9, 1.85],
    [1, 0.66, 0.10, -4.8, -2.2, 8, 0.85, 1.75],
    [1, 0.88, 0.09, -7.2, -3.4, 10, 1.0, 2.05],
    [1, 1.05, 0.08, -3.2, -0.6, 7, 0.9, 1.85],
  ];
  const leftBlades = [];
  const rightBlades = [];
  for (const [side, cx, spread, zMin, zMax, count, hMin, hMax] of nearClusters) {
    const target = side < 0 ? leftBlades : rightBlades;
    for (let i = 0; i < count; i++) {
      const z = zMin + rng() * (zMax - zMin);
      const depth = CAM_BASE_Z - z;
      const ndcX = cx + (rng() * 2 - 1) * spread;
      target.push({
        ndcX, depth, x: ndcXToWorld(ndcX, depth), z,
        h: hMin + rng() * (hMax - hMin),
        w: 0.055 + rng() * 0.035,
        dirX: Math.cos((rng() - 0.5) * 1.1),
        dirZ: Math.sin((rng() - 0.5) * 1.1),
        lean: 0.14 + rng() * 0.24,
        stiff: 0.65 + rng() * 0.65,
        phase: rng() * TAU,
        fog: 0.16,
        y: -0.06,
      });
    }
  }
  // far-bank reed clumps (dense low silhouettes in the mist)
  const farClumps = [-0.95, -0.74, -0.52, -0.30, 0.63, 0.82, 1.0];
  const farBlades = [];
  for (let c = 0; c < farClumps.length; c++) {
    const clump = farClumps[c];
    const n = c < 3 ? 4 : 3;
    for (let j = 0; j < n; j++) {
      const ndcX = clump + (rng() - 0.5) * 0.07;
      const z = -86 + rng() * 3.6;
      const depth = CAM_BASE_Z - z;
      const h = 2.0 + rng() * 2.1;
      const w = 0.30 + rng() * 0.22;
      const dirAngle = (rng() - 0.5) * 0.9;
      const lean = 0.14 + rng() * 0.2;
      const stiff = 0.45 + rng() * 0.5;
      farBlades.push({
        ndcX, depth, x: ndcXToWorld(ndcX, depth), z, h, w,
        dirX: Math.cos(dirAngle),
        dirZ: Math.sin(dirAngle),
        lean,
        stiff,
        phase: rng() * TAU,
        fog: 0.62,
        y: -0.05,
      });
    }
  }
  for (const b of farBlades) blades.push(b);
  for (let i = 0; i < Math.max(leftBlades.length, rightBlades.length); i++) {
    if (leftBlades[i]) blades.push(leftBlades[i]);
    if (rightBlades[i]) blades.push(rightBlades[i]);
  }

  const reedGeo = track(buildReedGeometry(THREE, blades));
  const reedMat = track(
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uSwayAmp: { value: 1 },
        uBendAmp: { value: 1 },
        uPointer: { value: new THREE.Vector2(0, -4) },
        uPointerBend: { value: 0 },
        uReedBase: { value: vec3Of(pal.reedBase) },
        uReedTip: { value: vec3Of(pal.reedTip) },
        uMist: { value: vec3Of(pal.mist) },
      },
      vertexShader: REED_VS,
      fragmentShader: REED_FS,
    }),
  );
  const reeds = new THREE.Mesh(reedGeo, reedMat);
  reeds.frustumCulled = false;
  scene.add(reeds);

  /* ---------------- Bank stones (instanced) ---------------- */
  const STONE_DEFS = [
    [-1.06, -0.6, 1.15, 0.34, 0.8, 0.10],
    [1.06, -0.2, 1.2, 0.36, 0.82, 0.11],
    [-0.90, -3.6, 0.9, 0.28, 0.6, 0.08],
    [0.92, -4.2, 0.9, 0.28, 0.6, 0.08],
    [-1.14, -6.4, 1.3, 0.34, 0.7, 0.09],
    [1.15, -6.8, 1.25, 0.34, 0.7, 0.09],
    [-0.80, -1.8, 0.62, 0.20, 0.44, 0.05],
    [0.82, -2.0, 0.60, 0.19, 0.42, 0.05],
    [-1.02, 2.6, 0.9, 0.26, 0.6, 0.07],
    [1.02, 3.0, 0.85, 0.25, 0.58, 0.07],
    [-1.18, -9.5, 1.35, 0.32, 0.68, 0.09],
    [1.18, -10.0, 1.3, 0.32, 0.68, 0.09],
  ];
  const pebbleGeo = track(buildPebbleGeometry(THREE));
  const stoneMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        uStone: { value: vec3Of(pal.stone) },
        uStoneDark: { value: vec3Of(pal.stoneDark) },
        uGlint: { value: vec3Of(pal.glint) },
        uSunDir: { value: sunDir.clone() },
      },
      vertexShader: STONE_VS,
      fragmentShader: STONE_FS,
    }),
  );
  const stones = new THREE.InstancedMesh(pebbleGeo, stoneMat, MAX_STONES);
  instancedMeshes.push(stones);
  stones.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const stoneLayout = [];
  for (let i = 0; i < MAX_STONES; i++) {
    const [ndcX, z, sx, sy, sz, y] = STONE_DEFS[i];
    stoneLayout.push({
      ndcX, depth: CAM_BASE_Z - z, z,
      y: y - sy * 0.55,
      rotY: (rng() - 0.5) * 1.2,
      sx, sy, sz,
    });
  }
  {
    for (let i = 0; i < MAX_STONES; i++) {
      const st = stoneLayout[i];
      _v.set(ndcXToWorld(st.ndcX, st.depth), st.y, st.z);
      _q.setFromAxisAngle(_yAxis, st.rotY);
      _s.set(st.sx, st.sy, st.sz);
      _m4.compose(_v, _q, _s);
      stones.setMatrixAt(i, _m4);
    }
    stones.instanceMatrix.needsUpdate = true;
    stones.count = STONE_COUNTS[quality];
  }
  stones.frustumCulled = false;
  scene.add(stones);

  /* ---------------- Lily pads (instanced) ---------------- */
  const PAD_DEFS = [
    // ndcX, z, radius, tone, driftR, driftW, spin
    [-0.58, 1.9, 0.38, 0.18, 0.10, 0.085, 0.035],
    [-0.40, 0.9, 0.30, 0.70, 0.08, 0.105, -0.03],
    [-0.74, 0.0, 0.33, 0.42, 0.09, 0.075, 0.028],
    [-0.16, 2.35, 0.34, 0.28, 0.10, 0.095, -0.032],
    [-0.52, -1.1, 0.26, 0.88, 0.07, 0.11, 0.03],
    [-0.28, -2.3, 0.23, 0.55, 0.06, 0.12, -0.026],
    [0.56, 1.4, 0.32, 0.35, 0.09, 0.09, 0.032],
    [0.75, 0.2, 0.29, 0.80, 0.08, 0.10, -0.03],
    [0.62, -1.4, 0.25, 0.16, 0.07, 0.115, 0.028],
    [0.44, -2.6, 0.23, 0.62, 0.06, 0.12, -0.024],
    [0.02, 0.3, 0.22, 0.50, 0.07, 0.10, 0.03],
    [-0.06, -1.8, 0.21, 0.22, 0.06, 0.11, -0.025],
    [0.82, 2.3, 0.28, 0.46, 0.08, 0.085, 0.03],
    [-0.88, 2.2, 0.28, 0.60, 0.08, 0.08, -0.028],
  ];
  const padGeo = track(buildPadGeometry(THREE));
  const padMat = track(
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: {
        uPadA: { value: vec3Of(pal.padA) },
        uPadB: { value: vec3Of(pal.padB) },
        uPadVein: { value: vec3Of(pal.padVein) },
        uGlint: { value: vec3Of(pal.glint) },
        uSunDir: { value: sunDir.clone() },
        uPointer: { value: new THREE.Vector2(0, -3) },
        uPointerStrength: { value: 0 },
        uProxGlow: { value: 1 },
      },
      vertexShader: PAD_VS,
      fragmentShader: PAD_FS,
    }),
  );
  const padsMesh = new THREE.InstancedMesh(padGeo, padMat, MAX_PADS);
  instancedMeshes.push(padsMesh);
  padsMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  padsMesh.frustumCulled = false;
  {
    const c = new THREE.Color();
    for (let i = 0; i < MAX_PADS; i++) {
      c.setRGB(0.5, 0.5, 0.5);
      padsMesh.setColorAt(i, c);
    }
  }
  const pads = [];
  for (let i = 0; i < MAX_PADS; i++) {
    const [ndcX, z, radius, tone, driftR, driftW, spin] = PAD_DEFS[i];
    const depth = CAM_BASE_Z - z;
    pads.push({
      ndcX, depth,
      baseX: ndcXToWorld(ndcX, depth),
      baseZ: z,
      radius,
      tone,
      driftR,
      driftW,
      spin,
      baseRot: rng() * TAU,
      phase: rng() * TAU,
      bobAmp: 0.008 + rng() * 0.005,
      bobPhase: rng() * TAU,
      nudgeX: 0,
      nudgeZ: 0,
      rotExtra: 0,
      bobExtra: 0,
      kiss: 0,
      kissStart: -100,
      kissDelay: 0,
      worldX: 0,
      worldZ: 0,
      worldY: 0.03,
      rot: 0,
      color: null,
    });
    pads[i].color = new THREE.Color().setRGB(tone, tone, tone);
    padsMesh.setColorAt(i, pads[i].color);
  }
  if (padsMesh.instanceColor) padsMesh.instanceColor.needsUpdate = true;
  padsMesh.count = PAD_COUNTS[quality];
  scene.add(padsMesh);

  /* ---------------- Lily flowers (instanced, follow two pads) ---------------- */
  const FLOWER_PAD_INDICES = [0, 6];
  const flowerGeo = track(buildFlowerGeometry(THREE, pal));
  const flowerMat = track(
    new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false }),
  );
  const flowers = new THREE.InstancedMesh(flowerGeo, flowerMat, FLOWER_PAD_INDICES.length);
  instancedMeshes.push(flowers);
  flowers.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  flowers.frustumCulled = false;
  scene.add(flowers);

  /* ---------------- Drifting petals (instanced) ---------------- */
  const PETAL_DEFS = [
    // ndcX, z, scale, driftAx, driftAz, driftW
    [-0.50, 0.4, 0.95, 0.22, 0.15, 0.11],
    [-0.20, 2.0, 1.05, 0.18, 0.12, 0.09],
    [0.46, 0.9, 0.92, 0.20, 0.14, 0.10],
    [0.70, 2.2, 0.88, 0.16, 0.12, 0.085],
    [-0.76, 1.2, 0.90, 0.18, 0.13, 0.095],
    [0.08, -0.9, 0.84, 0.20, 0.10, 0.105],
    [0.52, -0.6, 0.82, 0.17, 0.12, 0.09],
    [-0.36, -1.9, 0.80, 0.16, 0.10, 0.10],
  ];
  const petalGeo = track(buildPetalGeometry(THREE));
  const petalMat = track(
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: {
        uPetal: { value: vec3Of(pal.petal) },
        uTint: { value: vec3Of(pal.flowerTip) },
      },
      vertexShader: PETAL_VS,
      fragmentShader: PETAL_FS,
    }),
  );
  const petalsMesh = new THREE.InstancedMesh(petalGeo, petalMat, MAX_PETALS);
  instancedMeshes.push(petalsMesh);
  petalsMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  petalsMesh.frustumCulled = false;
  scene.add(petalsMesh);
  const petals = [];
  const initialPetalCount = initialReduced
    ? Math.max(1, Math.floor(PETAL_COUNTS[quality] * 0.25))
    : PETAL_COUNTS[quality];
  for (let i = 0; i < MAX_PETALS; i++) {
    const [ndcX, z, scale, driftAx, driftAz, driftW] = PETAL_DEFS[i];
    const depth = CAM_BASE_Z - z;
    petals.push({
      ndcX, depth,
      baseX: ndcXToWorld(ndcX, depth),
      baseZ: z,
      scale,
      driftAx,
      driftAz,
      driftW,
      phase: rng() * TAU,
      angle: rng() * TAU,
      spin: (rng() - 0.5) * 0.12,
      ox: 0,
      oz: 0,
      vx: 0,
      vz: 0,
      wSpin: 0,
      fade: i < initialPetalCount ? 1 : 0,
    });
  }
  activePetalCount = initialPetalCount;

  /* ---------------- Fireflies ---------------- */
  const flyPositions = new Float32Array(MAX_FLIES * 3);
  const flyGlow = new Float32Array(MAX_FLIES);
  const flySize = new Float32Array(MAX_FLIES);
  const flyHome = new Float32Array(MAX_FLIES * 3);
  const flyParams = new Float32Array(MAX_FLIES * 6); // rx, ry, rz, wx, wy, wz
  const flyMeta = new Float32Array(MAX_FLIES * 4); // phase, blinkSpeed, baseGlow, fade
  const flyPos = new Float32Array(MAX_FLIES * 3);
  const flyNdcX = new Float32Array(MAX_FLIES);
  const flyDepth = new Float32Array(MAX_FLIES);
  const flyBaseCount = Math.min(
    MAX_FLIES,
    tod === 'night' ? Math.round(FIREFLY_COUNTS[quality] * NIGHT_FIREFLY_SCALE) : FIREFLY_COUNTS[quality],
  );
  const flyInitialCount = initialReduced ? Math.max(1, Math.floor(flyBaseCount * 0.25)) : flyBaseCount;
  {
    for (let i = 0; i < MAX_FLIES; i++) {
      const zone = i % 5;
      let ndcX, z, y;
      if (zone === 0 || zone === 2) {
        const side = ((i / 5 + zone) % 2) < 1 ? -1 : 1;
        ndcX = side * (0.50 + rng() * 0.42);
        z = -6.8 + rng() * 4.6;
        y = 0.35 + rng() * 1.6;
      } else if (zone === 1 || zone === 3) {
        ndcX = (rng() * 1.5 - 0.75);
        z = -7.0 + rng() * 5.5;
        y = 0.3 + rng() * 1.35;
      } else {
        ndcX = (rng() * 1.6 - 0.8);
        z = -17.0 + rng() * 7.0;
        y = 0.6 + rng() * 2.0;
      }
      const depth = CAM_BASE_Z - z;
      flyNdcX[i] = ndcX;
      flyDepth[i] = depth;
      const hx = ndcXToWorld(ndcX, depth);
      flyHome[i * 3] = hx;
      flyHome[i * 3 + 1] = y;
      flyHome[i * 3 + 2] = z;
      flyPos[i * 3] = hx;
      flyPos[i * 3 + 1] = y;
      flyPos[i * 3 + 2] = z;
      flyPositions[i * 3] = hx;
      flyPositions[i * 3 + 1] = y;
      flyPositions[i * 3 + 2] = z;
      flyParams[i * 6] = 0.12 + rng() * 0.38;
      flyParams[i * 6 + 1] = 0.07 + rng() * 0.18;
      flyParams[i * 6 + 2] = 0.10 + rng() * 0.30;
      flyParams[i * 6 + 3] = 0.22 + rng() * 0.34;
      flyParams[i * 6 + 4] = 0.30 + rng() * 0.35;
      flyParams[i * 6 + 5] = 0.18 + rng() * 0.28;
      flyMeta[i * 4] = rng() * TAU;
      flyMeta[i * 4 + 1] = 0.55 + rng() * 0.9;
      flyMeta[i * 4 + 2] = 0.55 + rng() * 0.5;
      flyMeta[i * 4 + 3] = i < flyInitialCount ? 1 : 0;
      flySize[i] = 0.7 + rng() * 0.75;
      flyGlow[i] = 0;
    }
  }
  activeFlyCount = flyInitialCount;
  const flyGeo = track(new THREE.BufferGeometry());
  flyGeo.setAttribute('position', new THREE.BufferAttribute(flyPositions, 3).setUsage(THREE.DynamicDrawUsage));
  flyGeo.setAttribute('aGlow', new THREE.BufferAttribute(flyGlow, 1).setUsage(THREE.DynamicDrawUsage));
  flyGeo.setAttribute('aSize', new THREE.BufferAttribute(flySize, 1));
  const flyMat = track(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uColor: { value: vec3Of(pal.firefly) },
        uDpr: { value: dpr },
        uHeight: { value: height },
      },
      vertexShader: FIREFLY_VS,
      fragmentShader: FIREFLY_FS,
    }),
  );
  const flies = new THREE.Points(flyGeo, flyMat);
  flies.frustumCulled = false;
  flies.renderOrder = 6;
  scene.add(flies);

  /* ---------------- Rings & wake state ---------------- */
  const rings = [];
  for (let i = 0; i < MAX_RINGS; i++) {
    rings.push({ active: false, x: 0, z: 0, age: 0, strength: 0 });
  }
  const wakes = [];
  for (let i = 0; i < MAX_WAKE; i++) {
    wakes.push({ x: 0, z: 0, age: 0, strength: 0 });
  }
  let wakeCursor = 0;
  let wakeCooldown = 0;
  let lastWakeX = 0;
  let lastWakeZ = 0;

  function easeFactors(reduced, dt) {
    ambientSpeed = damp(ambientSpeed, reduced ? 0.5 : 1, 2.2, dt);
    ambientTime += dt * ambientSpeed;
    lifeSpeed = damp(lifeSpeed, reduced ? 0.3 : 1, 2.2, dt);
    lifeTime += dt * lifeSpeed;
    driftSpeed = damp(driftSpeed, reduced ? 0.35 : 1, 2.2, dt);
    driftTime += dt * driftSpeed;
    ringRate = damp(ringRate, reduced ? 0.65 : 1, 3.0, dt);
    ringClock += dt * ringRate;

    waveAmp = damp(waveAmp, reduced ? 0.5 : 1, 2.6, dt);
    camAmp = damp(camAmp, reduced ? 0 : 1, 2.4, dt);
    swayAmp = damp(swayAmp, reduced ? 0.5 : 1, 2.6, dt);
    bendAmp = damp(bendAmp, reduced ? 0.08 : 1, 2.6, dt);
    scatterAmp = damp(scatterAmp, reduced ? 0 : 1, 2.4, dt);
    swellAmp = damp(swellAmp, reduced ? 0.12 : 1, 2.6, dt);
    wakeAmp = damp(wakeAmp, reduced ? 0.04 : 1, 2.6, dt);
    wakeGlint = damp(wakeGlint, reduced ? 0.35 : 1, 2.6, dt);
    padProx = damp(padProx, reduced ? 0.1 : 1, 2.6, dt);
    swirlAmp = damp(swirlAmp, reduced ? 0.04 : 1, 2.6, dt);
    mistThin = damp(mistThin, reduced ? 0.25 : 1, 2.6, dt);

    if (reduced) wheelTarget = 0;
    wheelEase = damp(wheelEase, wheelTarget, 3.0, dt);
  }

  function updateCamera() {
    const camTime = ambientTime;
    const h = CAM_BASE_Y * (1 - WHEEL_LEAN * wheelEase);
    const bob = Math.sin(camTime * 0.27 + 0.4) * 0.035 + Math.sin(camTime * 0.11) * 0.018;
    const sway = Math.sin(camTime * 0.13) * 0.09 + Math.sin(camTime * 0.07 + 1.3) * 0.05;
    camera.position.set(
      camAmp * (sway + smoothNx * 0.14),
      h + camAmp * bob,
      CAM_BASE_Z + camAmp * Math.sin(camTime * 0.09) * 0.05,
    );
    _look.set(
      camAmp * (Math.sin(camTime * 0.12) * 0.05 + smoothNx * 0.42),
      LOOK_BASE_Y + camAmp * (Math.sin(camTime * 0.21 + 1.0) * 0.025 + smoothNy * 0.10),
      LOOK_BASE_Z,
    );
    camera.lookAt(_look);
    camera.updateMatrixWorld();
  }

  function updatePointer(dt) {
    smoothNx = damp(smoothNx, pointerActive ? pointerNx : 0, 3.0, dt);
    smoothNy = damp(smoothNy, pointerActive ? pointerNy : 0, 3.0, dt);

    _right.setFromMatrixColumn(camera.matrixWorld, 0);
    _up.setFromMatrixColumn(camera.matrixWorld, 1);
    _fwd.setFromMatrixColumn(camera.matrixWorld, 2).negate();

    let hit = false;
    if (pointerActive) {
      _ray.copy(_fwd)
        .addScaledVector(_right, pointerNx * TAN_V * aspect)
        .addScaledVector(_up, pointerNy * TAN_V)
        .normalize();
      if (_ray.y < -0.0008) {
        const tHit = -camera.position.y / _ray.y;
        if (tHit > 0.2 && tHit < 140) {
          _hit.x = clamp(camera.position.x + _ray.x * tHit, -WATER_MAX_X, WATER_MAX_X);
          _hit.z = clamp(camera.position.z + _ray.z * tHit, WATER_MIN_Z, WATER_MAX_Z);
          hit = true;
        }
      }
    }
    if (hit) {
      lastPtrHitX = _hit.x;
      lastPtrHitZ = _hit.z;
      if (pointerStrength < 0.02) {
        pointerWorldX = _hit.x;
        pointerWorldZ = _hit.z;
      } else {
        pointerWorldX = damp(pointerWorldX, _hit.x, 9.0, dt);
        pointerWorldZ = damp(pointerWorldZ, _hit.z, 9.0, dt);
      }
      const dx = pointerWorldX - prevPtrX;
      const dz = pointerWorldZ - prevPtrZ;
      const speed = dt > 0 ? Math.hypot(dx, dz) / dt : 0;
      ptrSpeedSm = damp(ptrSpeedSm, speed, 6.0, dt);
      prevPtrX = pointerWorldX;
      prevPtrZ = pointerWorldZ;
    } else {
      ptrSpeedSm = damp(ptrSpeedSm, 0, 4.0, dt);
      prevPtrX = pointerWorldX;
      prevPtrZ = pointerWorldZ;
    }
    pointerStrength = damp(pointerStrength, hit ? 1 : 0, 5.0, dt);
    return hit;
  }

  function spawnRing(x, z, reducedAtPress) {
    const maxLive = reducedAtPress ? 4 : 8;
    let liveCount = 0;
    let freeIdx = -1;
    let oldestIdx = -1;
    let oldestAge = -1;
    for (let i = 0; i < MAX_RINGS; i++) {
      const r = rings[i];
      if (r.active && r.age < RING_LIFE) {
        liveCount += 1;
        if (r.age > oldestAge) {
          oldestAge = r.age;
          oldestIdx = i;
        }
      } else if (freeIdx < 0) {
        freeIdx = i;
      }
    }
    const idx = liveCount >= maxLive ? oldestIdx : (freeIdx >= 0 ? freeIdx : oldestIdx);
    if (idx < 0) return;
    const slot = rings[idx];
    slot.active = true;
    slot.x = x;
    slot.z = z;
    slot.age = 0;
    slot.strength = reducedAtPress ? 0.6 : 1.0;

    // A passing ripple kisses nearby lily pads.
    for (let i = 0; i < MAX_PADS; i++) {
      const pad = pads[i];
      const dx = pad.worldX - x;
      const dz = pad.worldZ - z;
      const dist = Math.hypot(dx, dz);
      if (dist < 4.6) {
        pad.kiss = (1 - dist / 4.6) * (reducedAtPress ? 0.55 : 1);
        pad.kissStart = ringClock;
        pad.kissDelay = dist / RING_SPEED;
      }
    }
  }

  function processPress() {
    if (!pendingPress) return;
    pendingPress = false;
    let x = lastPtrHitX;
    let z = lastPtrHitZ;
    _ray.copy(_fwd)
      .addScaledVector(_right, pendingPressNx * TAN_V * aspect)
      .addScaledVector(_up, pendingPressNy * TAN_V)
      .normalize();
    if (_ray.y < -0.0008) {
      const tHit = -camera.position.y / _ray.y;
      if (tHit > 0.2 && tHit < 140) {
        x = clamp(camera.position.x + _ray.x * tHit, -WATER_MAX_X, WATER_MAX_X);
        z = clamp(camera.position.z + _ray.z * tHit, WATER_MIN_Z, WATER_MAX_Z);
      }
    }
    spawnRing(x, z, pendingPressReduced);
  }

  function updateRingsAndWake(dt, hit) {
    // Rings (aged, then compacted into the front of the uniform array).
    let rCount = 0;
    for (let i = 0; i < MAX_RINGS; i++) {
      const r = rings[i];
      if (!r.active) continue;
      r.age += dt * ringRate;
      if (r.age >= RING_LIFE) {
        r.active = false;
        continue;
      }
      const u = ringUniforms[rCount];
      u.set(r.x, r.z, r.age, r.strength);
      rCount += 1;
    }
    for (let i = rCount; i < MAX_RINGS; i++) ringUniforms[i].set(0, 0, 0, 0);
    waterMat.uniforms.uRingCount.value = rCount;

    // Wake points age in real time (fade ~3s), compacted like rings.
    let wCount = 0;
    for (let i = 0; i < MAX_WAKE; i++) {
      const w = wakes[i];
      if (w.strength <= 0) continue;
      w.age += dt;
      if (w.age >= WAKE_LIFE) {
        w.strength = 0;
        continue;
      }
      const u = wakeUniforms[wCount];
      u.set(w.x, w.z, w.age, w.strength);
      wCount += 1;
    }
    for (let i = wCount; i < MAX_WAKE; i++) wakeUniforms[i].set(0, 0, 0, 0);
    waterMat.uniforms.uWakeCount.value = wCount;

    wakeCooldown -= dt;
    if (hit && pointerStrength > 0.45 && wakeCooldown <= 0) {
      const dx = pointerWorldX - lastWakeX;
      const dz = pointerWorldZ - lastWakeZ;
      if (dx * dx + dz * dz > 0.28) {
        lastWakeX = pointerWorldX;
        lastWakeZ = pointerWorldZ;
        const w = wakes[wakeCursor];
        wakeCursor = (wakeCursor + 1) % MAX_WAKE;
        w.x = pointerWorldX;
        w.z = pointerWorldZ;
        w.age = 0;
        w.strength = clamp(0.38 + ptrSpeedSm * 0.18, 0.35, 1.0) * (isReduced() ? 0.5 : 1.0);
        wakeCooldown = 0.085;
      }
    }
  }

  function updatePads(dt) {
    const uPointer = padMat.uniforms.uPointer.value;
    uPointer.set(pointerWorldX, pointerWorldZ);
    padMat.uniforms.uPointerStrength.value = pointerStrength;
    padMat.uniforms.uProxGlow.value = padProx;

    const count = padsMesh.count;
    const activeProx = pointerStrength * padProx;
    for (let i = 0; i < count; i++) {
      const pad = pads[i];
      const driftX = pad.driftR * Math.sin(ambientTime * pad.driftW + pad.phase);
      const driftZ = pad.driftR * 0.72 * Math.cos(ambientTime * pad.driftW * 0.83 + pad.phase * 1.7);
      const x = pad.baseX + driftX;
      const z = pad.baseZ + driftZ;

      let tNudgeX = 0;
      let tNudgeZ = 0;
      let tRot = 0;
      let tBob = 0;
      if (activeProx > 0.001) {
        const dx = x - pointerWorldX;
        const dz = z - pointerWorldZ;
        const d = Math.hypot(dx, dz) + 1e-4;
        if (d < 1.9) {
          const fall = smooth(1.9, 0.2, d);
          const k = fall * activeProx;
          tNudgeX = (dx / d) * k * 0.09;
          tNudgeZ = (dz / d) * k * 0.07;
          tRot = k * 0.14 * ((i % 2 === 0) ? 1 : -1) * (0.4 + pad.radius);
          tBob = -k * 0.034;
        }
      }
      pad.nudgeX = damp(pad.nudgeX, tNudgeX, 3.0, dt);
      pad.nudgeZ = damp(pad.nudgeZ, tNudgeZ, 3.0, dt);
      pad.rotExtra = damp(pad.rotExtra, tRot, 3.0, dt);
      pad.bobExtra = damp(pad.bobExtra, tBob, 3.4, dt);

      // Kissing ripple bob (delayed by distance).
      let kissOffset = 0;
      if (pad.kiss > 0.001) {
        const since = ringClock - pad.kissStart - pad.kissDelay;
        if (since > 0 && since < 2.6) {
          kissOffset = Math.sin(since * 8.5) * Math.exp(-since * 2.0) * pad.kiss * 0.055;
        } else if (since >= 2.6) {
          pad.kiss = 0;
        }
      }

      const bob = pad.bobAmp * Math.sin(ambientTime * 0.9 + pad.bobPhase) + pad.bobExtra + kissOffset;
      const wx = x + pad.nudgeX;
      const wz = z + pad.nudgeZ;
      const wy = 0.03 + bob;
      const rot = pad.baseRot + ambientTime * pad.spin + pad.rotExtra;

      pad.worldX = wx;
      pad.worldZ = wz;
      pad.worldY = wy;
      pad.rot = rot;

      _v.set(wx, wy, wz);
      _q.setFromAxisAngle(_yAxis, rot);
      _s.set(pad.radius, pad.radius, pad.radius);
      _m4.compose(_v, _q, _s);
      padsMesh.setMatrixAt(i, _m4);
    }
    padsMesh.instanceMatrix.needsUpdate = true;

    // Flowers follow their host pads.
    for (let k = 0; k < FLOWER_PAD_INDICES.length; k++) {
      const pad = pads[FLOWER_PAD_INDICES[k]];
      const visible = FLOWER_PAD_INDICES[k] < count ? 1 : 0;
      const fr = pad.radius * 0.92 * visible + 0.0001;
      _v.set(pad.worldX, pad.worldY + 0.035, pad.worldZ);
      _q.setFromAxisAngle(_yAxis, pad.rot * 0.7 + k * 1.3);
      _s.set(fr, fr, fr);
      _m4.compose(_v, _q, _s);
      flowers.setMatrixAt(k, _m4);
    }
    flowers.instanceMatrix.needsUpdate = true;
  }

  function updatePetals(dt, reduced) {
    const normalCount = PETAL_COUNTS[quality];
    const activeTarget = reduced ? Math.max(1, Math.floor(normalCount * 0.25)) : normalCount;
    activePetalCount = activeTarget;
    const wakeActive = pointerActive && pointerStrength > 0.25 && swirlAmp > 0.03;
    for (let i = 0; i < MAX_PETALS; i++) {
      const pet = petals[i];
      const tgt = i < activeTarget ? 1 : 0;
      pet.fade = damp(pet.fade, tgt, 4.0, dt);

      const ambX = pet.baseX + pet.driftAx * Math.sin(driftTime * pet.driftW + pet.phase);
      const ambZ = pet.baseZ + pet.driftAz * Math.cos(driftTime * pet.driftW * 0.8 + pet.phase * 1.3);
      const px = ambX + pet.ox;
      const pz = ambZ + pet.oz;

      let swirl = 0;
      if (wakeActive) {
        const dxp = px - pointerWorldX;
        const dzp = pz - pointerWorldZ;
        const r2 = dxp * dxp + dzp * dzp;
        if (r2 < 3.4) {
          const r = Math.sqrt(r2) + 0.02;
          const fall = Math.exp(-r2 / 1.2);
          const speedK = clamp(ptrSpeedSm * 0.5, 0, 1);
          const force = fall * speedK * swirlAmp;
          const tanX = -dzp / r;
          const tanZ = dxp / r;
          pet.vx += (tanX * 1.25 + (dxp / r) * 0.35) * force * dt * 4.2;
          pet.vz += (tanZ * 1.25 + (dzp / r) * 0.35) * force * dt * 4.2;
          swirl = force * (dxp * tanZ - dzp * tanX >= 0 ? 1 : -1);
          pet.wSpin += swirl * dt * 2.6;
        }
      }
      // Spring back to the ambient path.
      pet.vx += (-pet.ox * 1.5 - pet.vx * 2.3) * dt;
      pet.vz += (-pet.oz * 1.5 - pet.vz * 2.3) * dt;
      pet.ox = clamp(pet.ox + pet.vx * dt, -1.4, 1.4);
      pet.oz = clamp(pet.oz + pet.vz * dt, -1.4, 1.4);
      pet.wSpin = damp(pet.wSpin, 0, 1.3, dt);
      pet.angle += (pet.spin + pet.wSpin) * dt;

      const bob = 0.008 * Math.sin(ambientTime * 0.8 + pet.phase * 2.0);
      const s = pet.scale * pet.fade;
      if (s < 0.01) {
        _v.set(0, -8, 0);
        _s.set(0.0001, 0.0001, 0.0001);
      } else {
        _v.set(px, 0.026 + bob, pz);
        _s.set(0.11 * s, 0.09 * s, 0.19 * s);
      }
      _q.setFromAxisAngle(_yAxis, pet.angle);
      _m4.compose(_v, _q, _s);
      petalsMesh.setMatrixAt(i, _m4);
    }
    petalsMesh.instanceMatrix.needsUpdate = true;
  }

  function updateFireflies(dt, reduced) {
    let baseCount = FIREFLY_COUNTS[quality];
    if (tod === 'night') baseCount = Math.min(MAX_FLIES, Math.round(baseCount * NIGHT_FIREFLY_SCALE));
    const activeCount = reduced ? Math.max(1, Math.floor(baseCount * 0.25)) : baseCount;
    activeFlyCount = activeCount;
    const alphaBase = pal.fireflyAlpha;
    const t = lifeTime;
    const scatter = scatterAmp;
    const proxOn = pointerActive && pointerStrength > 0.01;

    for (let i = 0; i < MAX_FLIES; i++) {
      const i3 = i * 3;
      const hx = flyHome[i3];
      const hy = flyHome[i3 + 1];
      const hz = flyHome[i3 + 2];
      const rx = flyParams[i * 6];
      const ry = flyParams[i * 6 + 1];
      const rz = flyParams[i * 6 + 2];
      const wx = flyParams[i * 6 + 3];
      const wy = flyParams[i * 6 + 4];
      const wz = flyParams[i * 6 + 5];
      const phase = flyMeta[i * 4];
      const blinkSpeed = flyMeta[i * 4 + 1];
      const baseGlow = flyMeta[i * 4 + 2];
      let fade = flyMeta[i * 4 + 3];
      const targetFade = i < activeCount ? 1 : 0;
      fade = damp(fade, targetFade, 4.0, dt);
      if (fade < 0.004 && targetFade === 0) fade = 0;
      flyMeta[i * 4 + 3] = fade;

      // Ambient wander target
      let tx = hx + rx * Math.sin(t * wx + phase);
      let ty = hy + ry * Math.sin(t * wy + phase * 0.7);
      let tz = hz + rz * Math.cos(t * wz + phase * 1.3);

      // Pointer proximity in world space at the firefly's depth.
      const depth = Math.max(2.5, CAM_BASE_Z - flyPos[i3 + 2]);
      const pwX = pointerNx * TAN_V * aspect * depth;
      const pwY = camera.position.y + pointerNy * TAN_V * depth;
      const ddx = flyPos[i3] - pwX;
      const ddy = flyPos[i3 + 1] - pwY;
      const distW = Math.hypot(ddx, ddy) + 1e-3;
      let fall = 0;
      if (proxOn && distW < 1.35) {
        fall = smooth(1.35, 0.15, distW);
        if (scatter > 0.001) {
          const push = fall * 0.62 * scatter;
          tx += (ddx / distW) * push;
          ty += (ddy / distW) * push * 0.7;
        }
      }

      const px = damp(flyPos[i3], tx, 2.0, dt);
      const py = damp(flyPos[i3 + 1], ty, 2.0, dt);
      const pz = damp(flyPos[i3 + 2], tz, 2.0, dt);
      flyPos[i3] = px;
      flyPos[i3 + 1] = py;
      flyPos[i3 + 2] = pz;
      flyPositions[i3] = px;
      flyPositions[i3 + 1] = py;
      flyPositions[i3 + 2] = pz;

      if (fade > 0.001) {
        const pulse = 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(t * blinkSpeed * 1.5 + phase * 2.1), 2.0);
        const boost = 1 + fall * 0.9 * (reduced ? 0.35 : 1);
        flyGlow[i] = baseGlow * pulse * alphaBase * fade * boost;
      } else {
        flyGlow[i] = 0;
      }
    }
    flyGeo.attributes.position.needsUpdate = true;
    flyGeo.attributes.aGlow.needsUpdate = true;
  }

  function updateReeds(dt) {
    // Damped spring: bends away while the pointer is present, then springs home.
    const reedTarget = pointerActive && pointerNy < 0.86 ? 1 : 0;
    const kSpring = 16;
    const cDamp = 6.5;
    reedBendVel += ((reedTarget - reedBend) * kSpring - reedBendVel * cDamp) * dt;
    reedBend += reedBendVel * dt;
    reedBend = clamp(reedBend, -0.25, 1.4);
    reedMat.uniforms.uTime.value = ambientTime;
    reedMat.uniforms.uSwayAmp.value = swayAmp;
    reedMat.uniforms.uBendAmp.value = bendAmp;
    reedMat.uniforms.uPointerBend.value = reedBend;
    const refDepth = 12.5;
    reedMat.uniforms.uPointer.value.set(smoothNx * TAN_V * aspect * refDepth + camera.position.x, -4.2);
  }

  function updateAtmosphere() {
    waterMat.uniforms.uTime.value = ambientTime;
    waterMat.uniforms.uWaveAmp.value = waveAmp;
    waterMat.uniforms.uSwellAmp.value = swellAmp;
    waterMat.uniforms.uPointerStrength.value = pointerStrength;
    waterMat.uniforms.uPointerPos.value.set(pointerWorldX, pointerWorldZ);
    waterMat.uniforms.uWakeAmp.value = wakeAmp;
    waterMat.uniforms.uWakeGlint.value = wakeGlint;

    // Sun disc + clouds face the camera.
    sunMesh.quaternion.copy(camera.quaternion);
    cloudMesh.quaternion.copy(camera.quaternion);
    cloudTex.offset.x = ambientTime * 0.0028;

    mistMat.uniforms.uTime.value = ambientTime;
    mistMat.uniforms.uPointerX.value = smoothNx * TAN_V * aspect * MIST_DEPTH + camera.position.x;
    mistMat.uniforms.uPointerStrength.value = pointerStrength * mistThin;

    starMat.uniforms.uTime.value = ambientTime;
    flyMat.uniforms.uDpr.value = dpr;
    flyMat.uniforms.uHeight.value = height;
  }

  function update(dt, elapsed) {
    let step = Number.isFinite(dt) ? dt : 0;
    step = clamp(step, 0, 0.05);
    const reduced = isReduced();

    easeFactors(reduced, step);
    updateCamera();
    const hit = updatePointer(step);
    processPress();
    updateRingsAndWake(step, hit);
    updatePads(step);
    updatePetals(step, reduced);
    updateFireflies(step, reduced);
    updateReeds(step);
    updateAtmosphere();
  }

  function applyQuality(q) {
    const n = Number(q);
    if (q === null || q === undefined || q === '' || !Number.isFinite(n)) return;
    quality = clamp(Math.round(n), 0, 2);
    padsMesh.count = PAD_COUNTS[quality];
    stones.count = STONE_COUNTS[quality];
    starGeo.setDrawRange(0, STAR_COUNTS[quality]);
    reedGeo.setDrawRange(0, REED_BLADE_COUNTS[quality] * REED_BLADE_INDICES);
    waterMat.uniforms.uDetail.value = QUALITY_DETAIL[quality];
  }

  function relayoutAspect() {
    // Sun / moon world position, sky glow and sun-direction uniforms.
    sunPos
      .copy(camBasePos)
      .addScaledVector(baseFwd, SUN_DIST)
      .addScaledVector(baseRight, pal.sunNdcX * TAN_V * aspect * SUN_DIST)
      .addScaledVector(baseUp, sunNdcY * TAN_V * SUN_DIST);
    sunDir.copy(sunPos).sub(camBasePos).normalize();
    sunMesh.position.copy(sunPos);
    for (let i = 0; i < halos.length; i++) halos[i].position.copy(sunPos);
    waterMat.uniforms.uSunDir.value.copy(sunDir);
    stoneMat.uniforms.uSunDir.value.copy(sunDir);
    padMat.uniforms.uSunDir.value.copy(sunDir);
    bakeSky();
    skyGeo.attributes.color.needsUpdate = true;

    // Reeds: rewrite the baked world x of every blade vertex.
    const reedPos = reedGeo.attributes.position;
    for (let i = 0; i < blades.length; i++) {
      const b = blades[i];
      const bx = b.ndcX * TAN_V * aspect * b.depth;
      b.x = bx;
      const startV = i * REED_BLADE_INDICES;
      const endV = startV + REED_BLADE_INDICES;
      for (let v = startV; v < endV; v++) reedPos.setX(v, bx);
    }
    reedPos.needsUpdate = true;

    // Stones.
    for (let i = 0; i < MAX_STONES; i++) {
      const st = stoneLayout[i];
      _v.set(st.ndcX * TAN_V * aspect * st.depth, st.y, st.z);
      _q.setFromAxisAngle(_yAxis, st.rotY);
      _s.set(st.sx, st.sy, st.sz);
      _m4.compose(_v, _q, _s);
      stones.setMatrixAt(i, _m4);
    }
    stones.instanceMatrix.needsUpdate = true;

    // Pads, petals and fireflies: recompute base / home X from stored ndcX + depth.
    for (let i = 0; i < pads.length; i++) {
      const pad = pads[i];
      pad.baseX = pad.ndcX * TAN_V * aspect * pad.depth;
      pad.nudgeX = 0;
      pad.nudgeZ = 0;
    }
    for (let i = 0; i < petals.length; i++) {
      const pet = petals[i];
      pet.baseX = pet.ndcX * TAN_V * aspect * pet.depth;
      pet.ox = 0;
      pet.oz = 0;
      pet.vx = 0;
      pet.vz = 0;
    }
    for (let i = 0; i < MAX_FLIES; i++) {
      const hx = flyNdcX[i] * TAN_V * aspect * flyDepth[i];
      flyHome[i * 3] = hx;
      flyPos[i * 3] = hx;
      flyPositions[i * 3] = hx;
    }
    flyGeo.attributes.position.needsUpdate = true;
  }

  function resize(w, h, nextDpr, nextQuality) {
    width = Math.max(1, Number(w) || 1);
    height = Math.max(1, Number(h) || 1);
    dpr = Math.max(1, Number(nextDpr) || 1);
    const nextAspect = width / height;
    const aspectChanged = Math.abs(nextAspect - aspect) > 1e-6;
    aspect = nextAspect;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    waterMat.uniforms.uResolution.value.set(width * dpr, height * dpr);
    flyMat.uniforms.uDpr.value = dpr;
    flyMat.uniforms.uHeight.value = height;
    starMat.uniforms.uDpr.value = dpr;
    bankNearMesh.scale.x = halfWidthAtDepth(bankNearDepth) * 1.06;
    bankFarMesh.scale.x = halfWidthAtDepth(bankFarDepth) * 1.06;
    cloudMesh.position.set(0, CAM_BASE_Y + 0.40 * TAN_V * CLOUD_DEPTH, CAM_BASE_Z - CLOUD_DEPTH);
    cloudMesh.scale.set(2 * halfWidthAtDepth(CLOUD_DEPTH) * 1.3, 0.56 * TAN_V * CLOUD_DEPTH, 1);
    mistMesh.scale.set(2 * halfWidthAtDepth(MIST_DEPTH) * 1.28, 8.2, 1);
    if (aspectChanged) relayoutAspect();
    if (nextQuality !== undefined && nextQuality !== null) applyQuality(nextQuality);
  }

  function pointerMove(nx, ny, vx = 0, vy = 0) {
    moves += 1;
    pointerNx = clamp(Number(nx) || 0, -1, 1);
    pointerNy = clamp(Number(ny) || 0, -1, 1);
    pointerActive = true;
  }

  function pointerPress(nx, ny) {
    presses += 1;
    pendingPress = true;
    pendingPressNx = clamp(Number(nx) || 0, -1, 1);
    pendingPressNy = clamp(Number(ny) || 0, -1, 1);
    pendingPressReduced = isReduced();
    return undefined;
  }

  function pointerLeave() {
    pointerActive = false;
  }

  function wheel(delta, nx, ny) {
    wheels += 1;
    if (isReduced()) return;
    const d = Number.isFinite(delta) ? clamp(delta, -1, 1) : 0;
    wheelTarget = clamp(wheelTarget + d * 0.4, 0, 1);
  }

  function enter() {
    updateCamera();
  }

  function diagnostics() {
    let liveRings = 0;
    for (let i = 0; i < MAX_RINGS; i++) {
      if (rings[i].active && rings[i].age < RING_LIFE) liveRings += 1;
    }
    return {
      id: 'stillwater',
      presses,
      moves,
      wheels,
      rings: liveRings,
      timeOfDay: tod,
      reduced: isReduced(),
      quality,
      cameraOffset: {
        x: Number((camera.position.x - 0).toFixed(4)),
        y: Number((camera.position.y - CAM_BASE_Y).toFixed(4)),
        z: Number((camera.position.z - CAM_BASE_Z).toFixed(4)),
      },
      camAmp: Number(camAmp.toFixed(4)),
      waveAmp: Number(waveAmp.toFixed(4)),
      fireflies: activeFlyCount,
      petals: activePetalCount,
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    // Free the InstancedMesh instance buffers too (they are not covered by
    // geometry/material disposal).
    for (const mesh of instancedMeshes) {
      try {
        if (mesh && typeof mesh.dispose === 'function') mesh.dispose();
      } catch {
        // Disposal should never trap the caller.
      }
    }
    // Only dispose explicitly tracked resources; traversing the scene would
    // also dispose Three's shared Sprite geometry used by other scenes.
    for (const res of disposables) {
      try {
        if (res && typeof res.dispose === 'function') res.dispose();
      } catch {
        // Disposal should never trap the caller.
      }
    }
    disposables.clear();
    instancedMeshes.length = 0;
    scene.clear();
  }

  // Prime quality-dependent ranges/counts for the initial tier (tier 0/1
  // reed draw range would otherwise stay at the tier-2 blade count).
  applyQuality(quality);

  return {
    scene,
    camera,
    enter,
    update,
    resize,
    setQuality: applyQuality,
    pointerMove,
    pointerPress,
    pointerLeave,
    wheel,
    diagnostics,
    dispose,
    palette: PALETTE_FIXED,
  };
}
