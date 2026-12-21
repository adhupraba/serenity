import * as THREE from 'three';
import { clamp, damp, smoothstep, TAU } from '../util/math.js';
import { createCanvasTexture, createGlowTexture, GLSL_NOISE_2D } from '../util/shaders.js';

const FOV = 45;
const BASE_CAM_Y = 1.9;
const BASE_CAM_Z = 7.9;
const BASE_LOOK_Y = 1.5;
const BASE_LOOK_Z = -4.2;
const BASE_LOOK_X = 0.28;
const FIRE_BASE_X = -2.35;
const FIRE_BASE_Z = 1.7;
const CABIN_BASE_X = 3.5;
const CABIN_Z = -3.9;
const CABIN_ROT = -0.34;
const AURORA_Z = -50;
const AURORA_SPAN = 78;
const SKY_RADIUS = 90;
const STAR_RADIUS = 62;

const STAR_COUNTS = [140, 260, 450];
const EMBER_COUNTS = [14, 24, 36];
const FLAME_COUNTS = [3, 4, 4];
const AURORA_COUNTS = [1, 2, 2];
const BURST_MAX = 72;
const SHOT_POOL = 2;
const PUFF_POOL = 5;
const SMOKE_COUNT = 36;

const WINDOW_COLOR = '#F2C48D';
const WINDOW_LOCAL = [0.36, 0.66, 0.745];
const CHIMNEY_LOCAL = [0.46, 2.38, -0.3];

const QUAD_VS = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const STAR_VS = /* glsl */ `
attribute float aSize;
attribute float aPhase;
attribute float aWarm;
uniform float uTime;
uniform float uPixelRatio;
uniform float uAmp;
uniform float uBright;
uniform float uPointerBoost;
uniform vec3 uPointerDir;
varying float vAlpha;
varying vec3 vColor;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vec3 wdir = normalize(wp.xyz - cameraPosition);
  float tw = 0.72 + 0.28 * uAmp * sin(uTime * (0.5 + aWarm * 0.65) + aPhase * 6.2831853);
  float nearP = smoothstep(0.972, 0.9985, dot(wdir, uPointerDir));
  float boost = 1.0 + nearP * uPointerBoost * 1.7;
  vAlpha = tw * boost * uBright;
  vColor = mix(vec3(0.74, 0.83, 0.96), vec3(0.95, 0.87, 0.74), aWarm);
  vec4 mv = viewMatrix * wp;
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uPixelRatio * max(1.0, aSize * (1.0 + nearP * 0.55) * (205.0 / max(-mv.z, 1.0)));
}
`;

const STAR_FS = /* glsl */ `
varying float vAlpha;
varying vec3 vColor;
void main() {
  float r = length(gl_PointCoord - vec2(0.5)) * 2.0;
  float a = smoothstep(1.0, 0.1, r);
  a *= a;
  gl_FragColor = vec4(vColor, a * vAlpha);
}
`;

const AURORA_VS = /* glsl */ `
uniform float uTime;
uniform float uPhase;
uniform float uAmp;
uniform float uBend;
uniform float uPointerX;
varying vec2 vUv;
void main() {
  vUv = uv;
  vec3 p = position;
  float wave = sin(p.x * 0.13 + uTime * 0.21 + uPhase) * 2.3
    + sin(p.x * 0.31 - uTime * 0.13 + uPhase * 2.1 + 1.7) * 0.95
    + sin(p.x * 0.07 + uTime * 0.08 + uPhase * 0.7) * 1.25;
  float bend = exp(-pow((p.x - uPointerX) * 0.11, 2.0));
  p.y += wave * uAmp + bend * uBend * 2.6;
  p.z += sin(p.x * 0.11 + uTime * 0.1 + uPhase) * 1.4;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const AURORA_FS = /* glsl */ `
${GLSL_NOISE_2D}
uniform float uTime;
uniform float uPhase;
uniform float uOpacity;
uniform float uPointerX;
uniform float uPointerLift;
varying vec2 vUv;
void main() {
  float x = vUv.x;
  float y = vUv.y;
  float curtain = vnoise(vec2(x * 15.0 + uPhase * 3.0, y * 1.7 - uTime * 0.075 + uPhase));
  float curtain2 = 0.5 + 0.30 * sin(x * 49.0 + curtain * 7.0 - uTime * 0.26 + uPhase * 3.7)
    + 0.20 * sin(x * 23.0 + y * 2.0 + uTime * 0.11 + uPhase);
  float streak = 0.36 + 0.64 * smoothstep(0.22, 0.80, curtain * 0.74 + curtain2 * 0.26 + (curtain2 - 0.5) * 0.30);
  float rays = 0.76 + 0.24 * sin(x * 96.0 + curtain * 12.0 + uTime * 0.55 + uPhase * 2.0);
  float bottomEdge = smoothstep(0.02, 0.24, y);
  float topFade = 1.0 - smoothstep(0.28, 1.0, y + (curtain - 0.5) * 0.40);
  float sideFade = smoothstep(0.0, 0.20, x) * (1.0 - smoothstep(0.80, 1.0, x));
  vec3 teal = vec3(0.14, 0.50, 0.40);
  vec3 violet = vec3(0.34, 0.23, 0.58);
  float mixT = smoothstep(0.08, 0.86, y + (curtain2 - 0.5) * 0.32);
  vec3 col = mix(teal, violet, mixT);
  float worldX = (x - 0.5) * ${AURORA_SPAN.toFixed(1)};
  float prox = exp(-pow((worldX - uPointerX) * 0.085, 2.0));
  float lift = 1.0 + prox * uPointerLift * 0.95;
  float mask = bottomEdge * topFade * sideFade * streak * rays * lift;
  gl_FragColor = vec4(col * mask * uOpacity, 1.0);
}
`;

const FLAME_VS = /* glsl */ `
uniform float uTime;
uniform float uPhase;
uniform float uLean;
uniform float uSway;
varying vec2 vUv;
void main() {
  vUv = uv;
  vec3 p = position;
  float y = p.y;
  float flick = sin(uTime * 2.3 + uPhase) * 0.04 + sin(uTime * 4.1 + uPhase * 2.3) * 0.022;
  p.x += (uLean * 0.85 + flick * uSway) * y * y;
  p.y *= 1.0 + (sin(uTime * 3.3 + uPhase * 1.7) * 0.05 * uSway) * y;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const FLAME_FS = /* glsl */ `
uniform sampler2D uMap;
uniform float uTime;
uniform float uPhase;
uniform float uBright;
uniform float uOpacity;
varying vec2 vUv;
void main() {
  vec2 uv = vUv;
  uv.x += sin(uv.y * 6.0 - uTime * 3.2 + uPhase) * 0.035 * uv.y;
  uv.y += sin(uTime * 2.6 + uPhase) * 0.015;
  vec4 t = texture2D(uMap, clamp(uv, vec2(0.002), vec2(0.998)));
  float edge = smoothstep(0.0, 0.08, vUv.x) * (1.0 - smoothstep(0.92, 1.0, vUv.x)) * smoothstep(0.0, 0.06, vUv.y);
  float a = t.a * edge * uOpacity;
  gl_FragColor = vec4(t.rgb * vec3(1.06, 0.97, 0.88) * uBright, a);
}
`;

const AMBER_VS = /* glsl */ `
attribute vec4 aSeed;
attribute float aSize;
uniform float uTime;
uniform float uPixelRatio;
uniform float uAmp;
uniform vec2 uLean;
uniform float uFlare;
varying float vAlpha;
varying vec3 vColor;
void main() {
  float life = fract(uTime * (0.085 + 0.06 * aSeed.w) + aSeed.z);
  float rise = life * (1.35 + 1.15 * aSeed.w * uAmp);
  float sway = sin(life * 7.5 + aSeed.z * 21.0 + uTime * 0.5) * 0.16 * (0.25 + life) * uAmp;
  vec3 p;
  p.x = aSeed.x * (0.7 + 0.5 * life) + sway + uLean.x * life * life * 0.95 + sin(uTime * 0.8 + aSeed.z * 30.0) * 0.03;
  p.z = aSeed.y * (0.7 + 0.5 * life) + cos(life * 6.0 + aSeed.z * 17.0) * 0.13 * (0.25 + life) * uAmp + uLean.y * life * life * 0.95;
  p.y = 0.26 + rise;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vec4 mv = viewMatrix * wp;
  float a = smoothstep(0.0, 0.07, life) * (1.0 - smoothstep(0.55, 1.0, life));
  vAlpha = a * (0.72 + 0.28 * sin(uTime * 5.0 + aSeed.z * 40.0)) * (1.0 + 0.55 * uFlare);
  vColor = mix(vec3(0.98, 0.34, 0.09), vec3(1.0, 0.70, 0.30), 1.0 - smoothstep(0.0, 0.55, life));
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uPixelRatio * aSize * (22.0 / max(-mv.z, 0.5)) * (1.0 - 0.38 * life) * (1.0 + 0.22 * uFlare);
}
`;

const AMBER_FS = /* glsl */ `
varying float vAlpha;
varying vec3 vColor;
void main() {
  float r = length(gl_PointCoord - vec2(0.5)) * 2.0;
  float a = smoothstep(1.0, 0.15, r);
  gl_FragColor = vec4(vColor * (0.9 + 0.5 * a), a * a * vAlpha);
}
`;

const BURST_VS = /* glsl */ `
attribute vec3 aPos0;
attribute vec3 aVel;
attribute float aBirth;
attribute float aLife;
attribute float aSize;
uniform float uTime;
uniform float uPixelRatio;
varying float vAlpha;
varying vec3 vColor;
void main() {
  float age = uTime - aBirth;
  float t = age / max(aLife, 0.001);
  if (age < 0.0 || t > 1.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vAlpha = 0.0;
    vColor = vec3(0.0);
    return;
  }
  vec3 p = aPos0 + aVel * age + vec3(0.0, -0.9 * age * age, 0.0);
  p.x += sin(age * 5.0 + aSize * 13.0) * 0.09 * t;
  p.z += cos(age * 4.0 + aSize * 9.0) * 0.08 * t;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vec4 mv = viewMatrix * wp;
  float inv = max(1.0 - t, 0.0);
  vAlpha = smoothstep(0.0, 0.05, t) * pow(inv, 1.3);
  vColor = mix(vec3(0.95, 0.32, 0.08), vec3(1.0, 0.78, 0.38), pow(inv, 1.5));
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uPixelRatio * aSize * (22.0 / max(-mv.z, 0.5)) * (1.0 - 0.32 * t);
}
`;

const BURST_FS = /* glsl */ `
varying float vAlpha;
varying vec3 vColor;
void main() {
  float r = length(gl_PointCoord - vec2(0.5)) * 2.0;
  float a = smoothstep(1.0, 0.15, r);
  gl_FragColor = vec4(vColor * (0.85 + 0.55 * a), a * a * vAlpha);
}
`;

const SMOKE_VS = /* glsl */ `
attribute vec3 aSeed;
uniform float uTime;
uniform float uPixelRatio;
uniform float uWindX;
uniform float uAmp;
varying float vAlpha;
varying float vShade;
void main() {
  float t = fract(uTime * (0.07 + 0.035 * aSeed.z) + aSeed.x);
  float y = t * 2.95;
  float wob = sin(t * 5.6 + aSeed.y * 8.0 + uTime * 0.32) * 0.24 * (0.2 + t) * uAmp;
  float curlX = sin(t * 9.0 + aSeed.x * 6.0 + uTime * 0.2) * 0.12 * t * uAmp;
  float x = wob + curlX + uWindX * t * t * 1.5 + (aSeed.y - 0.5) * 0.12 * (0.3 + t) + 0.18 * t;
  float z = cos(t * 4.1 + aSeed.x * 11.0 + uTime * 0.28) * 0.12 * (0.25 + t) * uAmp;
  vec4 wp = modelMatrix * vec4(x, y, z, 1.0);
  vec4 mv = viewMatrix * wp;
  vAlpha = smoothstep(0.0, 0.09, t) * (1.0 - smoothstep(0.36, 1.0, t)) * 0.2;
  vShade = 0.72 + 0.28 * t;
  gl_Position = projectionMatrix * mv;
  float grow = 0.7 + 2.7 * t;
  gl_PointSize = uPixelRatio * grow * (105.0 / max(-mv.z, 1.0));
}
`;

const SMOKE_FS = /* glsl */ `
varying float vAlpha;
varying float vShade;
void main() {
  float r = length(gl_PointCoord - vec2(0.5)) * 2.0;
  float a = smoothstep(1.0, 0.12, r);
  vec3 col = vec3(0.40, 0.46, 0.58) * vShade;
  gl_FragColor = vec4(col, a * a * vAlpha);
}
`;

const GRASS_VS = /* glsl */ `
attribute float aH;
attribute float aPhase;
attribute vec3 aColor;
attribute vec2 aRoot;
uniform float uTime;
uniform float uSway;
uniform float uLean;
uniform float uSpreadX;
uniform float uFireGlow;
uniform float uPointerAmt;
uniform vec2 uFirePos;
uniform vec2 uPointerXZ;
varying vec3 vColor;
varying float vBright;
varying float vWarm;
void main() {
  vec3 p = position;
  float h = aH;
  float bend = (uSway * (sin(uTime * 1.15 + aPhase) * 0.09 + sin(uTime * 0.43 + aPhase * 1.9) * 0.045) + uLean * 0.28) * h * h;
  p.x += bend;
  p.z += bend * 0.4;
  vec2 root = vec2(aRoot.x * uSpreadX, aRoot.y);
  float fd = length(root - uFirePos);
  float warm = exp(-fd * fd * 0.30);
  float pd = length(root - uPointerXZ);
  float near = exp(-pd * pd * 0.35) * uPointerAmt;
  vWarm = warm * uFireGlow;
  vBright = (0.62 + 0.55 * h) * (1.0 + 0.30 * near);
  vColor = aColor;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const GRASS_FS = /* glsl */ `
varying vec3 vColor;
varying float vBright;
varying float vWarm;
void main() {
  vec3 col = vColor * vBright;
  col = mix(col, vec3(0.55, 0.34, 0.16), clamp(vWarm * 0.55, 0.0, 0.62));
  gl_FragColor = vec4(col, 1.0);
}
`;

const TERRAIN_VS = /* glsl */ `
varying vec3 vColor;
varying vec2 vWorld;
void main() {
  vColor = color;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const TERRAIN_FS = /* glsl */ `
uniform vec2 uFirePos;
uniform float uFireGain;
uniform vec3 uWarmCol;
varying vec3 vColor;
varying vec2 vWorld;
void main() {
  vec2 d = vWorld - uFirePos;
  float dist2 = dot(d, d);
  float fall = 1.0 / (1.0 + dist2 * 0.42);
  float glow = fall * fall * 2.1 + exp(-dist2 * 0.24) * 0.42;
  vec3 col = vColor + uWarmCol * glow * uFireGain;
  gl_FragColor = vec4(col, 1.0);
}
`;

const SHOT_VS = QUAD_VS;

const SHOT_FS = /* glsl */ `
uniform float uOpacity;
varying vec2 vUv;
void main() {
  float across = 1.0 - smoothstep(0.0, 0.5, abs(vUv.y - 0.5));
  across *= across;
  float tail = pow(vUv.x, 2.4) * 0.85;
  float head = exp(-pow((vUv.x - 0.94) * 13.0, 2.0));
  float a = (tail * 0.7 + head * 1.1) * across * uOpacity;
  vec3 col = mix(vec3(0.62, 0.76, 1.0), vec3(1.0, 0.93, 0.82), smoothstep(0.55, 0.98, vUv.x));
  gl_FragColor = vec4(col, clamp(a, 0.0, 1.0));
}
`;

function hexLinear(hex) {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
}

function createFlameTexture() {
  return createCanvasTexture(THREE, 128, 192, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const blob = (cx, cy, rx, ry, stops) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(rx, ry);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      for (const [at, color] of stops) g.addColorStop(at, color);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, 1, 0, TAU);
      ctx.fill();
      ctx.restore();
    };
    // Base core (warm cream), mid body (amber), upper tongue (orange), tip (deep orange).
    blob(w * 0.5, h * 0.8, w * 0.36, h * 0.26, [
      [0, 'rgba(255, 238, 202, 0.96)'],
      [0.42, 'rgba(255, 194, 114, 0.78)'],
      [1, 'rgba(255, 126, 44, 0)'],
    ]);
    blob(w * 0.48, h * 0.61, w * 0.38, h * 0.34, [
      [0, 'rgba(255, 208, 128, 0.88)'],
      [0.45, 'rgba(255, 154, 72, 0.58)'],
      [1, 'rgba(222, 84, 26, 0)'],
    ]);
    blob(w * 0.53, h * 0.39, w * 0.27, h * 0.28, [
      [0, 'rgba(255, 174, 88, 0.74)'],
      [0.5, 'rgba(242, 112, 46, 0.42)'],
      [1, 'rgba(190, 60, 20, 0)'],
    ]);
    blob(w * 0.48, h * 0.19, w * 0.14, h * 0.16, [
      [0, 'rgba(255, 150, 70, 0.55)'],
      [1, 'rgba(180, 60, 20, 0)'],
    ]);
  });
}

function mergeParts(parts) {
  let total = 0;
  const prepared = [];
  for (const part of parts) {
    const g = part.geo.index ? part.geo.toNonIndexed() : part.geo.clone();
    if (part.matrix) g.applyMatrix4(part.matrix);
    total += g.attributes.position.count;
    prepared.push({ g, color: part.color });
  }
  const pos = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  let off = 0;
  for (const item of prepared) {
    const g = item.g;
    const p = g.attributes.position.array;
    const count = g.attributes.position.count;
    pos.set(p, off * 3);
    const c = item.color;
    for (let i = 0; i < count; i++) {
      const k = (off + i) * 3;
      col[k] = c[0];
      col[k + 1] = c[1];
      col[k + 2] = c[2];
    }
    off += count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.computeVertexNormals();
  return out;
}

function makeMatrix(x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz));
  m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(sx, sy, sz));
  return m;
}

function buildRoofGeometry(w, d, h, eaveY) {
  const hw = w / 2;
  const hd = d / 2;
  const A = [-hw, eaveY, hd];
  const B = [hw, eaveY, hd];
  const C = [0, eaveY + h, hd];
  const D = [-hw, eaveY, -hd];
  const E = [hw, eaveY, -hd];
  const F = [0, eaveY + h, -hd];
  const tris = [
    A, B, C, E, D, F,
    A, C, F, A, F, D,
    B, E, F, B, F, C,
    A, D, E, A, E, B,
  ];
  const pos = new Float32Array(tris.length * 3);
  for (let i = 0; i < tris.length; i++) {
    pos[i * 3] = tris[i][0];
    pos[i * 3 + 1] = tris[i][1];
    pos[i * 3 + 2] = tris[i][2];
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

export default function createHush(env) {
  const rng = typeof env.rng === 'function' ? env.rng : Math.random;
  const width0 = Math.max(1, Number(env.width) || 1);
  const height0 = Math.max(1, Number(env.height) || 1);
  const coarsePointer = Boolean(env.coarsePointer);

  let width = width0;
  let height = height0;
  let dpr = Math.max(1, Number(env.dpr) || 1);
  let quality = clamp(Number.isFinite(env.quality) ? Math.round(env.quality) : 2, 0, 2);

  const isReduced = () => Boolean(env.isReducedMotion && env.isReducedMotion());

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0b1322');
  const camera = new THREE.PerspectiveCamera(FOV, width / height, 0.1, 240);

  const disposables = new Set();
  const track = (resource) => {
    if (resource) disposables.add(resource);
    return resource;
  };

  // ---------------------------------------------------------------- terrain fn
  function terrainHeight(x, z) {
    const back = smoothstep(-1.5, -12.0, z) * 2.8
      + 0.32 * smoothstep(-1.5, -7.0, z) * Math.sin(x * 0.42 + 1.4) * Math.cos(z * 0.32 + 0.2);
    const side = smoothstep(4.5, 14.0, Math.abs(x - 0.4)) * 2.3;
    const knoll = 0.95 * Math.exp(-(((x - CABIN_BASE_X) ** 2) / 9.5 + ((z - CABIN_Z) ** 2) / 6.0));
    const roll = 0.115 * Math.sin(x * 0.55 + 0.8) * Math.cos(z * 0.42 + 0.3)
      + 0.07 * Math.sin(x * 1.25 - z * 0.85 + 1.1)
      + 0.04 * Math.sin(x * 0.95 + z * 1.35 + 0.5);
    const fireFlat = Math.exp(-(((x - FIRE_BASE_X) ** 2 + (z - FIRE_BASE_Z) ** 2)) / 8.0);
    return back + side + knoll + roll * (1 - fireFlat * 0.7);
  }

  // ---------------------------------------------------------------- sky dome
  {
    const skyGeo = track(new THREE.SphereGeometry(SKY_RADIUS, 32, 18));
    const pos = skyGeo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const zenith = new THREE.Color('#070b15');
    const mid = new THREE.Color('#0e1626');
    const horizon = new THREE.Color('#22355a');
    const glow = new THREE.Color('#3c587f');
    const deep = new THREE.Color('#05080e');
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const len = Math.hypot(x, y, z) || 1;
      const dy = y / len;
      const s = Math.max(dy, 0);
      c.copy(horizon).lerp(mid, smoothstep(0.0, 0.22, s));
      c.lerp(zenith, smoothstep(0.16, 0.68, s));
      const band = Math.exp(-s * 13.0) * 0.28;
      c.r += glow.r * band;
      c.g += glow.g * band;
      c.b += glow.b * band;
      if (dy < 0) c.lerp(deep, smoothstep(0.0, -0.12, dy));
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    skyGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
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
    sky.renderOrder = -100;
    scene.add(sky);
  }

  // ---------------------------------------------------------------- stars
  const starGeo = track(new THREE.BufferGeometry());
  {
    const positions = new Float32Array(STAR_COUNTS[2] * 3);
    const sizes = new Float32Array(STAR_COUNTS[2]);
    const phases = new Float32Array(STAR_COUNTS[2]);
    const warms = new Float32Array(STAR_COUNTS[2]);
    for (let i = 0; i < STAR_COUNTS[2]; i++) {
      const az = (rng() * 2 - 1) * 1.25;
      const el = 0.02 + Math.pow(rng(), 1.45) * 0.82;
      positions[i * 3] = Math.sin(az) * Math.cos(el) * STAR_RADIUS;
      positions[i * 3 + 1] = Math.sin(el) * STAR_RADIUS;
      positions[i * 3 + 2] = -Math.cos(az) * Math.cos(el) * STAR_RADIUS;
      const bright = Math.pow(rng(), 1.9);
      sizes[i] = 0.68 + bright * 1.35;
      phases[i] = rng();
      warms[i] = rng();
    }
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    starGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    starGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    starGeo.setAttribute('aWarm', new THREE.BufferAttribute(warms, 1));
    starGeo.setDrawRange(0, STAR_COUNTS[quality]);
  }
  const starMat = track(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: dpr },
        uAmp: { value: 1 },
        uBright: { value: 1 },
        uPointerBoost: { value: 0 },
        uPointerDir: { value: new THREE.Vector3(0, 0.5, -1).normalize() },
      },
      vertexShader: STAR_VS,
      fragmentShader: STAR_FS,
    }),
  );
  const stars = new THREE.Points(starGeo, starMat);
  stars.frustumCulled = false;
  stars.renderOrder = -95;
  scene.add(stars);

  // ---------------------------------------------------------------- aurora
  const auroraGeo = track(new THREE.PlaneGeometry(AURORA_SPAN, 12.5, 84, 6));
  const auroraLayers = [];
  {
    const defs = [
      { y: 12.6, z: AURORA_Z, phase: 0.0, opacity: 0.66, x: 2.0 },
      { y: 16.6, z: AURORA_Z - 5.0, phase: 2.3, opacity: 0.36, x: -6.0 },
    ];
    for (const d of defs) {
      const mat = track(
        new THREE.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          uniforms: {
            uTime: { value: 0 },
            uPhase: { value: d.phase },
            uAmp: { value: 1 },
            uBend: { value: 0 },
            uOpacity: { value: d.opacity },
            uPointerX: { value: 0 },
            uPointerLift: { value: 0 },
          },
          vertexShader: AURORA_VS,
          fragmentShader: AURORA_FS,
        }),
      );
      const mesh = new THREE.Mesh(auroraGeo, mat);
      mesh.position.set(d.x, d.y, d.z);
      mesh.frustumCulled = false;
      mesh.renderOrder = -90;
      scene.add(mesh);
      auroraLayers.push({ mesh, mat, def: d });
    }
  }

  // ---------------------------------------------------------------- ridges
  function makeRidge({ z, base, amp, span, segments, topHex, bottomHex, phase }) {
    const pos = new Float32Array((segments + 1) * 2 * 3);
    const col = new Float32Array((segments + 1) * 2 * 3);
    const idx = new Uint16Array(segments * 6);
    const top = new THREE.Color(topHex);
    const bottom = new THREE.Color(bottomHex);
    const heights = new Float32Array(segments + 1);
    for (let i = 0; i <= segments; i++) {
      const u = i / segments;
      const n = rng();
      const peak = (i & 1) === 1;
      const ridgeShape = 0.26 * Math.sin(u * 5.0 + phase * 0.7) + 0.18 * Math.sin(u * 11.0 + phase * 1.9);
      const body = peak ? 0.62 + 0.38 * n : 0.14 + 0.16 * n;
      heights[i] = base + amp * clamp(body + ridgeShape, 0.05, 1.25);
    }
    for (let i = 0; i <= segments; i++) {
      const u = i / segments;
      const x = (u * 2 - 1) * span;
      const zz = z + (rng() - 0.5) * 1.6;
      const bi = i * 2;
      const ti = bi + 1;
      pos[bi * 3] = x;
      pos[bi * 3 + 1] = -3;
      pos[bi * 3 + 2] = zz;
      pos[ti * 3] = x;
      pos[ti * 3 + 1] = heights[i];
      pos[ti * 3 + 2] = zz;
      const bs = 0.94 + 0.10 * rng();
      const ts = 0.9 + 0.18 * rng();
      col[bi * 3] = bottom.r * bs;
      col[bi * 3 + 1] = bottom.g * bs;
      col[bi * 3 + 2] = bottom.b * bs;
      col[ti * 3] = top.r * ts;
      col[ti * 3 + 1] = top.g * ts;
      col[ti * 3 + 2] = top.b * ts;
      if (i < segments) {
        const a = bi;
        const b = bi + 2;
        const c2 = ti;
        const d2 = ti + 2;
        const o = i * 6;
        idx[o] = a;
        idx[o + 1] = b;
        idx[o + 2] = c2;
        idx[o + 3] = c2;
        idx[o + 4] = b;
        idx[o + 5] = d2;
      }
    }
    const geo = track(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    const mat = track(new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false }));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    scene.add(mesh);
  }

  makeRidge({ z: -35, base: 4.3, amp: 2.7, span: 94, segments: 24, topHex: '#162747', bottomHex: '#2b436c', phase: 4.1 });
  makeRidge({ z: -24.5, base: 3.3, amp: 2.4, span: 70, segments: 28, topHex: '#122238', bottomHex: '#1f3558', phase: 2.4 });
  makeRidge({ z: -16.5, base: 2.7, amp: 2.1, span: 54, segments: 32, topHex: '#102123', bottomHex: '#1a2e30', phase: 0.6 });

  // ---------------------------------------------------------------- terrain
  // Low-poly terrain with flat per-facet moon/hemisphere lighting baked into
  // vertex colours; the fire's warm pool is added analytically in the shader.
  const terrainMat = track(
    new THREE.ShaderMaterial({
      vertexColors: true,
      uniforms: {
        uFirePos: { value: new THREE.Vector2(FIRE_BASE_X, FIRE_BASE_Z) },
        uFireGain: { value: 1 },
        uWarmCol: { value: new THREE.Vector3(0.3, 0.135, 0.045) },
      },
      vertexShader: TERRAIN_VS,
      fragmentShader: TERRAIN_FS,
    }),
  );
  const terrainMesh = (() => {
    const plane = new THREE.PlaneGeometry(94, 46, 38, 20);
    plane.rotateX(-Math.PI / 2);
    plane.rotateY(0.21);
    plane.translate(0, 0, -5);
    const src = plane.attributes.position;
    for (let i = 0; i < src.count; i++) {
      const x = src.getX(i);
      const z = src.getZ(i);
      src.setY(i, terrainHeight(x, z));
    }
    const geo = track(plane.toNonIndexed());
    plane.dispose();
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const nearCol = new THREE.Color('#35595a');
    const farCol = new THREE.Color('#28405e');
    const crestCol = new THREE.Color('#577f88');
    const c = new THREE.Color();
    const c2 = new THREE.Color();
    const v0 = new THREE.Vector3();
    const v1 = new THREE.Vector3();
    const v2 = new THREE.Vector3();
    const nrm = new THREE.Vector3();
    for (let t = 0; t < pos.count; t += 3) {
      v0.fromBufferAttribute(pos, t);
      v1.fromBufferAttribute(pos, t + 1);
      v2.fromBufferAttribute(pos, t + 2);
      v1.sub(v0);
      v2.sub(v0);
      nrm.crossVectors(v1, v2).normalize();
      if (nrm.y < 0) nrm.negate();
      const cx = (v0.x + pos.getX(t + 1) + pos.getX(t + 2)) / 3;
      const cy = (v0.y + pos.getY(t + 1) + pos.getY(t + 2)) / 3;
      const cz = (v0.z + pos.getZ(t + 1) + pos.getZ(t + 2)) / 3;
      c.copy(nearCol).lerp(farCol, smoothstep(0.5, 3.8, cy));
      const crest = 0.5 + 0.5 * Math.sin(cx * 0.83 + cz * 0.61 + 1.7);
      c.lerp(crestCol, (0.10 + 0.24 * crest) * smoothstep(0.15, 2.4, cy));
      // Baked hemisphere light + cool sky tint on upward facets.
      const up = 0.5 + 0.5 * nrm.y;
      const shade = 0.42 + 0.92 * up;
      const facet = 0.9 + 0.2 * (0.5 + 0.5 * Math.sin(cx * 3.1 + cz * 2.3 + 0.7));
      c2.setRGB(c.r * shade * facet, c.g * shade * facet * (0.96 + 0.06 * up), c.b * shade * facet * (0.98 + 0.1 * up));
      for (let k = 0; k < 3; k++) {
        colors[(t + k) * 3] = c2.r;
        colors[(t + k) * 3 + 1] = c2.g;
        colors[(t + k) * 3 + 2] = c2.b;
      }
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mesh = new THREE.Mesh(geo, terrainMat);
    mesh.frustumCulled = false;
    scene.add(mesh);
    return mesh;
  })();

  // ---------------------------------------------------------------- lights
  const hemi = new THREE.HemisphereLight('#7c93c2', '#1a2830', 1.85);
  scene.add(hemi);

  // ---------------------------------------------------------------- campfire
  const fireRoot = new THREE.Group();
  scene.add(fireRoot);

  const fireLight = new THREE.PointLight('#ffa45a', 26, 30, 2);
  fireLight.position.set(0, 0.72, 0);
  fireRoot.add(fireLight);

  const glowTex = track(createGlowTexture(THREE, 128));
  const flameTex = track(createFlameTexture());

  // Stone ring (instanced).
  {
    const stoneGeo = track(new THREE.DodecahedronGeometry(0.155, 0));
    const stoneMat = track(new THREE.MeshLambertMaterial({ color: '#4a505c', flatShading: true }));
    const count = 9;
    const stones = new THREE.InstancedMesh(stoneGeo, stoneMat, count);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      const a = (i / count) * TAU + (rng() - 0.5) * 0.25;
      const r = 0.62 + (rng() - 0.5) * 0.08;
      p.set(Math.cos(a) * r, 0.055 + rng() * 0.03, Math.sin(a) * r * 0.92);
      e.set(rng() * 0.6, rng() * TAU, rng() * 0.6);
      q.setFromEuler(e);
      const sc = 0.72 + rng() * 0.55;
      s.set(sc, sc * (0.62 + rng() * 0.25), sc);
      m.compose(p, q, s);
      stones.setMatrixAt(i, m);
    }
    stones.instanceMatrix.needsUpdate = true;
    stones.frustumCulled = false;
    fireRoot.add(stones);
  }

  // Low-poly logs.
  const logsGeo = track((() => {
    const logDefs = [
      { r1: 0.068, r2: 0.085, len: 0.98, x: 0.0, y: 0.13, z: 0.06, rx: 0, ry: 0.35, rz: Math.PI / 2, hex: '#2e241e' },
      { r1: 0.064, r2: 0.08, len: 0.95, x: 0.02, y: 0.165, z: -0.05, rx: 0, ry: -0.55, rz: Math.PI / 2, hex: '#281f1b' },
      { r1: 0.06, r2: 0.075, len: 0.9, x: -0.05, y: 0.2, z: 0.02, rx: 0.25, ry: 1.2, rz: 1.18, hex: '#221b19' },
      { r1: 0.055, r2: 0.07, len: 0.82, x: 0.06, y: 0.11, z: -0.08, rx: -0.2, ry: 2.1, rz: Math.PI / 2 + 0.2, hex: '#32261f' },
    ];
    const parts = logDefs.map((d) => {
      const g = new THREE.CylinderGeometry(d.r1, d.r2, d.len, 6, 1);
      return { geo: g, matrix: makeMatrix(d.x, d.y, d.z, d.rx, d.ry, d.rz), color: hexLinear(d.hex) };
    });
    const merged = mergeParts(parts);
    for (const part of parts) part.geo.dispose();
    return merged;
  })());
  const logMat = track(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
  const logs = new THREE.Mesh(logsGeo, logMat);
  logs.frustumCulled = false;
  fireRoot.add(logs);

  // Ember bed glow under the logs.
  const emberBedMat = track(
    new THREE.MeshBasicMaterial({
      map: glowTex,
      color: '#ff8438',
      transparent: true,
      opacity: 0.6,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }),
  );
  const emberBed = new THREE.Mesh(track(new THREE.PlaneGeometry(0.95, 0.95)), emberBedMat);
  emberBed.rotation.x = -Math.PI / 2;
  emberBed.position.set(0, 0.07, 0);
  emberBed.renderOrder = 3;
  fireRoot.add(emberBed);

  // Warm ground disc + soft glow halo.
  const fireGroundMat = track(
    new THREE.MeshBasicMaterial({
      map: glowTex,
      color: '#ff963f',
      transparent: true,
      opacity: 0.3,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }),
  );
  const fireGround = new THREE.Mesh(track(new THREE.PlaneGeometry(4.8, 4.8)), fireGroundMat);
  fireGround.rotation.x = -Math.PI / 2;
  fireGround.position.set(0, 0.04, 0);
  fireGround.renderOrder = 1;
  fireRoot.add(fireGround);

  const fireGlowMat = track(
    new THREE.MeshBasicMaterial({
      map: glowTex,
      color: '#ffad66',
      transparent: true,
      opacity: 0.4,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }),
  );
  const fireGlow = new THREE.Mesh(track(new THREE.PlaneGeometry(1, 1)), fireGlowMat);
  fireGlow.position.set(0, 0.72, 0);
  fireGlow.scale.setScalar(3.5);
  fireGlow.renderOrder = 6;
  fireRoot.add(fireGlow);

  // Flame billboards.
  const flameGeo = track(new THREE.PlaneGeometry(1, 1, 1, 8));
  flameGeo.translate(0, 0.5, 0);
  const flameDefs = [
    { x: -0.17, z: 0.06, w: 0.74, h: 1.04, phase: 0.0, opacity: 0.9, bright: 1.0 },
    { x: 0.15, z: -0.05, w: 0.72, h: 1.2, phase: 2.1, opacity: 0.88, bright: 0.95 },
    { x: 0.0, z: 0.15, w: 0.96, h: 1.36, phase: 4.2, opacity: 0.92, bright: 1.0 },
    { x: 0.02, z: -0.12, w: 0.62, h: 0.94, phase: 5.4, opacity: 0.85, bright: 1.08 },
  ];
  const flames = [];
  for (const d of flameDefs) {
    const mat = track(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uMap: { value: flameTex },
          uTime: { value: 0 },
          uPhase: { value: d.phase },
          uLean: { value: 0 },
          uSway: { value: 1 },
          uBright: { value: 1 },
          uOpacity: { value: d.opacity },
        },
        vertexShader: FLAME_VS,
        fragmentShader: FLAME_FS,
      }),
    );
    const mesh = new THREE.Mesh(flameGeo, mat);
    mesh.position.set(d.x, 0.09, d.z);
    mesh.scale.set(d.w, d.h, 1);
    mesh.frustumCulled = false;
    mesh.renderOrder = 7;
    fireRoot.add(mesh);
    flames.push({ mesh, mat, def: d });
  }

  // Ambient embers.
  const emberGeo = track(new THREE.BufferGeometry());
  const emberSeeds = new Float32Array(EMBER_COUNTS[2] * 4);
  const emberSizes = new Float32Array(EMBER_COUNTS[2]);
  {
    const zeros = new Float32Array(EMBER_COUNTS[2] * 3);
    for (let i = 0; i < EMBER_COUNTS[2]; i++) {
      const a = rng() * TAU;
      const r = Math.sqrt(rng()) * 0.3;
      emberSeeds[i * 4] = Math.cos(a) * r;
      emberSeeds[i * 4 + 1] = Math.sin(a) * r * 0.85;
      emberSeeds[i * 4 + 2] = rng();
      emberSeeds[i * 4 + 3] = rng();
      emberSizes[i] = 0.85 + rng() * 0.8;
    }
    emberGeo.setAttribute('position', new THREE.BufferAttribute(zeros, 3));
    emberGeo.setAttribute('aSeed', new THREE.BufferAttribute(emberSeeds, 4));
    emberGeo.setAttribute('aSize', new THREE.BufferAttribute(emberSizes, 1));
    emberGeo.setDrawRange(0, EMBER_COUNTS[quality]);
  }
  const emberMat = track(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: dpr },
        uAmp: { value: 1 },
        uLean: { value: new THREE.Vector2(0, 0) },
        uFlare: { value: 0 },
      },
      vertexShader: AMBER_VS,
      fragmentShader: AMBER_FS,
    }),
  );
  const embers = new THREE.Points(emberGeo, emberMat);
  embers.frustumCulled = false;
  embers.renderOrder = 8;
  fireRoot.add(embers);

  // Burst / wake embers (pooled, spawn-driven).
  const burstPos0 = new Float32Array(BURST_MAX * 3);
  const burstVel = new Float32Array(BURST_MAX * 3);
  const burstBirth = new Float32Array(BURST_MAX).fill(-1000);
  const burstLife = new Float32Array(BURST_MAX).fill(1);
  const burstSize = new Float32Array(BURST_MAX).fill(1);
  const burstGeo = track(new THREE.BufferGeometry());
  {
    const zeros = new Float32Array(BURST_MAX * 3);
    burstGeo.setAttribute('position', new THREE.BufferAttribute(zeros, 3));
    burstGeo.setAttribute('aPos0', new THREE.BufferAttribute(burstPos0, 3));
    burstGeo.setAttribute('aVel', new THREE.BufferAttribute(burstVel, 3));
    burstGeo.setAttribute('aBirth', new THREE.BufferAttribute(burstBirth, 1));
    burstGeo.setAttribute('aLife', new THREE.BufferAttribute(burstLife, 1));
    burstGeo.setAttribute('aSize', new THREE.BufferAttribute(burstSize, 1));
  }
  const burstMat = track(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: dpr },
      },
      vertexShader: BURST_VS,
      fragmentShader: BURST_FS,
    }),
  );
  const burstEmbers = new THREE.Points(burstGeo, burstMat);
  burstEmbers.frustumCulled = false;
  burstEmbers.renderOrder = 8;
  fireRoot.add(burstEmbers);
  let burstCursor = 0;

  // ---------------------------------------------------------------- cabin
  const windowMats = [];
  const cabinGroup = new THREE.Group();
  cabinGroup.position.set(CABIN_BASE_X, terrainHeight(CABIN_BASE_X, CABIN_Z), CABIN_Z);
  cabinGroup.rotation.y = CABIN_ROT;
  scene.add(cabinGroup);

  const cabinBodyMat = track(new THREE.MeshLambertMaterial({ color: '#3a2f33' }));
  const cabinRoofMat = track(new THREE.MeshLambertMaterial({ color: '#20222f', flatShading: true }));
  const cabinChimneyMat = track(new THREE.MeshLambertMaterial({ color: '#2b252e' }));
  const cabinTrimMat = track(new THREE.MeshLambertMaterial({ color: '#19151c' }));

  {
    const body = new THREE.Mesh(track(new THREE.BoxGeometry(1.75, 1.12, 1.35)), cabinBodyMat);
    body.position.set(0, 0.56, 0);
    cabinGroup.add(body);

    const roofGeo = track(buildRoofGeometry(2.04, 1.66, 0.88, 1.12));
    const roof = new THREE.Mesh(roofGeo, cabinRoofMat);
    cabinGroup.add(roof);

    const chimney = new THREE.Mesh(track(new THREE.BoxGeometry(0.26, 0.82, 0.26)), cabinChimneyMat);
    chimney.position.set(CHIMNEY_LOCAL[0], 1.97, CHIMNEY_LOCAL[2]);
    cabinGroup.add(chimney);

    const door = new THREE.Mesh(track(new THREE.BoxGeometry(0.4, 0.76, 0.05)), cabinTrimMat);
    door.position.set(-0.44, 0.38, 0.69);
    cabinGroup.add(door);

    // One warm window.
    const windowMat = track(new THREE.MeshBasicMaterial({ color: WINDOW_COLOR, fog: false }));
    windowMats.push(windowMat);
    const windowMesh = new THREE.Mesh(track(new THREE.BoxGeometry(0.44, 0.4, 0.05)), windowMat);
    windowMesh.position.set(WINDOW_LOCAL[0], WINDOW_LOCAL[1], 0.69);
    cabinGroup.add(windowMesh);

    const mullionV = new THREE.Mesh(track(new THREE.BoxGeometry(0.032, 0.4, 0.03)), cabinTrimMat);
    mullionV.position.set(WINDOW_LOCAL[0], WINDOW_LOCAL[1], 0.728);
    cabinGroup.add(mullionV);
    const mullionH = new THREE.Mesh(track(new THREE.BoxGeometry(0.44, 0.032, 0.03)), cabinTrimMat);
    mullionH.position.set(WINDOW_LOCAL[0], WINDOW_LOCAL[1], 0.728);
    cabinGroup.add(mullionH);

    // Sill.
    const sill = new THREE.Mesh(track(new THREE.BoxGeometry(0.54, 0.05, 0.08)), cabinTrimMat);
    sill.position.set(WINDOW_LOCAL[0], WINDOW_LOCAL[1] - 0.23, 0.71);
    cabinGroup.add(sill);
  }

  const windowGlowMat = track(
    new THREE.MeshBasicMaterial({
      map: glowTex,
      color: '#ffb56a',
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }),
  );
  const windowGlow = new THREE.Mesh(track(new THREE.PlaneGeometry(1, 1)), windowGlowMat);
  windowGlow.scale.setScalar(1.9);
  windowGlow.renderOrder = 4;
  scene.add(windowGlow);

  // ---------------------------------------------------------------- chimney smoke
  const smokeGeo = track(new THREE.BufferGeometry());
  {
    const zeros = new Float32Array(SMOKE_COUNT * 3);
    const seeds = new Float32Array(SMOKE_COUNT * 3);
    for (let i = 0; i < SMOKE_COUNT; i++) {
      seeds[i * 3] = i / SMOKE_COUNT + (rng() - 0.5) * 0.03;
      seeds[i * 3 + 1] = rng();
      seeds[i * 3 + 2] = rng();
    }
    smokeGeo.setAttribute('position', new THREE.BufferAttribute(zeros, 3));
    smokeGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3));
  }
  const smokeMat = track(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: dpr },
        uWindX: { value: 0 },
        uAmp: { value: 1 },
      },
      vertexShader: SMOKE_VS,
      fragmentShader: SMOKE_FS,
    }),
  );
  const smoke = new THREE.Points(smokeGeo, smokeMat);
  smoke.frustumCulled = false;
  smoke.renderOrder = 5;
  scene.add(smoke);

  // ---------------------------------------------------------------- pines
  const pineMat = track(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
  // Three geometry variants so pines vary in size without extra draw calls.
  const pineVariantGeos = (() => {
    const makePine = (scale) => {
      const parts = [];
      const trunk = new THREE.CylinderGeometry(0.055 * scale, 0.09 * scale, 0.62 * scale, 5, 1);
      parts.push({ geo: trunk, matrix: makeMatrix(0, 0.31 * scale, 0), color: hexLinear('#171a22') });
      const layers = [
        { r: 0.64, h: 0.96, base: 0.46, hex: '#15292c' },
        { r: 0.5, h: 0.86, base: 0.96, hex: '#193034' },
        { r: 0.34, h: 0.82, base: 1.46, hex: '#1d383c' },
      ];
      layers.forEach((l, i) => {
        const g = new THREE.ConeGeometry(l.r * scale, l.h * scale, 6, 1);
        parts.push({
          geo: g,
          matrix: makeMatrix(0, (l.base + l.h * 0.5) * scale, 0, 0, i * 0.5 + scale * 2.1, 0),
          color: hexLinear(l.hex),
        });
      });
      const merged = mergeParts(parts);
      for (const part of parts) part.geo.dispose();
      return merged;
    };
    return [track(makePine(1.0)), track(makePine(1.22)), track(makePine(1.46))];
  })();

  const pineDefs = [
    [0.85, -5.3, 1, 0.2],
    [1.85, -6.1, 2, 0.9],
    [5.4, -5.1, 2, 1.5],
    [6.35, -4.0, 1, 2.2],
    [-0.15, -6.4, 1, 2.8],
    [4.65, -6.6, 2, 3.4],
    [7.35, -5.4, 1, 4.0],
  ];
  const pines = pineDefs.map(([bx, bz, variant, phase]) => {
    const mesh = new THREE.Mesh(pineVariantGeos[variant], pineMat);
    mesh.position.set(bx, terrainHeight(bx, bz) - 0.06, bz);
    mesh.frustumCulled = false;
    scene.add(mesh);
    return { mesh, baseX: bx, baseZ: bz, phase };
  });

  // ---------------------------------------------------------------- foreground grass
  const grassMesh = (() => {
    const tufts = [
      [-4.4, 4.2, 0.56], [-3.5, 4.9, 0.5], [-4.9, 2.4, 0.55], [-3.05, 3.35, 0.42],
      [-3.9, 3.5, 0.46], [-4.3, 2.9, 0.5],
      [-0.9, 4.6, 0.5], [0.7, 5.2, 0.55], [1.9, 3.7, 0.42], [2.9, 4.3, 0.52],
      [4.3, 3.4, 0.58], [3.6, 5.4, 0.5], [5.2, 4.6, 0.6], [1.0, 6.2, 0.55],
      [-2.2, 5.7, 0.52], [4.0, 1.9, 0.44], [0.0, 3.3, 0.38], [-4.7, 5.6, 0.55],
      [-5.4, 4.0, 0.6], [6.0, 3.6, 0.62], [2.2, 6.4, 0.56], [-3.8, 6.3, 0.5],
    ];
    const pos = [];
    const aH = [];
    const aPhase = [];
    const col = [];
    const root = [];
    const rootC = new THREE.Color('#23403e');
    const tipC = new THREE.Color('#56807a');
    const c = new THREE.Color();
    for (const [tx, tz, th] of tufts) {
      const gy = terrainHeight(tx, tz) - 0.02;
      const phaseBase = rng() * TAU;
      const blades = 6 + Math.floor(rng() * 3);
      for (let b = 0; b < blades; b++) {
        const ang = rng() * TAU;
        const rad = rng() * 0.16;
        const bx = tx + Math.cos(ang) * rad;
        const bz = tz + Math.sin(ang) * rad;
        const h = th * (0.62 + rng() * 0.62);
        const sideAng = rng() * TAU;
        const w = 0.02 + rng() * 0.018;
        const sx = Math.cos(sideAng) * w;
        const sz = Math.sin(sideAng) * w;
        const tipX = bx + (rng() - 0.5) * 0.22;
        const tipZ = bz + (rng() - 0.5) * 0.16;
        const tipTint = 0.85 + rng() * 0.35;
        const tri = [
          [bx - sx, gy, bz - sz, 0],
          [bx + sx, gy, bz + sz, 0],
          [tipX, gy + h, tipZ, 1],
        ];
        for (const [px, py, pz, hv] of tri) {
          pos.push(px, py, pz);
          aH.push(hv);
          aPhase.push(phaseBase + b * 0.7);
          root.push(tx, tz);
          c.copy(hv === 0 ? rootC : tipC).multiplyScalar(hv === 0 ? 1 : tipTint);
          col.push(c.r, c.g, c.b);
        }
      }
    }
    const geo = track(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    geo.setAttribute('aH', new THREE.BufferAttribute(new Float32Array(aH), 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(new Float32Array(aPhase), 1));
    geo.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(col), 3));
    geo.setAttribute('aRoot', new THREE.BufferAttribute(new Float32Array(root), 2));
    const mat = track(
      new THREE.ShaderMaterial({
        side: THREE.DoubleSide,
        uniforms: {
          uTime: { value: 0 },
          uSway: { value: 1 },
          uLean: { value: 0 },
          uSpreadX: { value: 1 },
          uFireGlow: { value: 0.5 },
          uPointerAmt: { value: 0 },
          uFirePos: { value: new THREE.Vector2(FIRE_BASE_X, FIRE_BASE_Z) },
          uPointerXZ: { value: new THREE.Vector2(0, 2) },
        },
        vertexShader: GRASS_VS,
        fragmentShader: GRASS_FS,
      }),
    );
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    scene.add(mesh);
    return { mesh, mat };
  })();

  // ---------------------------------------------------------------- shooting stars
  const shotGeo = track(new THREE.PlaneGeometry(1, 1, 1, 1));
  const shotPool = [];
  for (let i = 0; i < SHOT_POOL; i++) {
    const mat = track(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        depthTest: true,
        blending: THREE.AdditiveBlending,
        uniforms: { uOpacity: { value: 0 } },
        vertexShader: SHOT_VS,
        fragmentShader: SHOT_FS,
      }),
    );
    const mesh = new THREE.Mesh(shotGeo, mat);
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = -85;
    scene.add(mesh);
    shotPool.push({
      mesh,
      mat,
      active: false,
      age: 0,
      life: 1,
      len: 10,
      width: 0.38,
      opacity: 1,
      dist: 13,
      p0: new THREE.Vector3(),
      dir: new THREE.Vector3(1, 0, 0),
    });
  }

  // ---------------------------------------------------------------- ground puffs
  const puffPool = [];
  for (let i = 0; i < PUFF_POOL; i++) {
    const mat = track(
      new THREE.MeshBasicMaterial({
        map: glowTex,
        color: '#ffad68',
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      }),
    );
    const mesh = new THREE.Mesh(track(new THREE.PlaneGeometry(1, 1)), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.visible = false;
    mesh.renderOrder = 3;
    scene.add(mesh);
    puffPool.push({ mesh, mat, active: false, age: 0, life: 1.5, power: 1 });
  }

  // ---------------------------------------------------------------- state
  let elapsed = 0;
  let motionTime = 0;
  let amp = 1;
  let speed = 1;
  let initialized = false;
  let intro = 0;
  let entered = false;
  let lastReduced = null;
  let qualityDirty = true;

  let presses = 0;
  let moves = 0;
  let wheels = 0;
  let emberBursts = 0;
  let shootingStars = 0;
  let fireDistance = -1;
  let lastPressTarget = null;

  let spread = 1;
  let baseCamZ = BASE_CAM_Z;
  let fireX = FIRE_BASE_X;
  let fireZ = FIRE_BASE_Z;
  let cabinX = CABIN_BASE_X;
  let smokeOriginX = CABIN_BASE_X;
  let smokeOriginZ = CABIN_Z;

  let wheelTarget = 0;
  let wheelEase = 0;

  let pointerNx = 0;
  let pointerNy = 0;
  let pointerVx = 0;
  let pointerVy = 0;
  let pointerActive = false;
  let activeMix = 0;
  let windX = 0;
  let windSpeed = 0;

  let fireNear = 0;
  let flameLeanX = 0;
  let emberLeanX = 0;
  let emberLeanZ = 0;
  let flareBoost = 0;
  let starBoost = 0;
  let auroraPointerX = 0;
  let auroraPointerAmt = 0;
  let smokeWind = 0;
  let swirlCooldown = 0;
  let ambientShotTimer = 20 + rng() * 20;
  let fireFlickerPhase = rng() * 10;

  const _ndc = new THREE.Vector2();
  const _rayDir = new THREE.Vector3();
  const _v1 = new THREE.Vector3();
  const _xAxis = new THREE.Vector3();
  const _yAxis = new THREE.Vector3();
  const _zAxis = new THREE.Vector3();
  const _mat3 = new THREE.Matrix4();
  const _pos = new THREE.Vector3();
  const _windowBase = new THREE.Color(WINDOW_COLOR);

  const axisY = new THREE.Vector3(0, 1, 0);

  function applyCounts(reduced) {
    starGeo.setDrawRange(0, STAR_COUNTS[quality]);
    let ec = EMBER_COUNTS[quality];
    if (reduced) ec = Math.max(1, Math.floor(ec * 0.25));
    emberGeo.setDrawRange(0, ec);
    const flameCount = FLAME_COUNTS[quality];
    for (let i = 0; i < flames.length; i++) flames[i].mesh.visible = i < flameCount;
    const auroraCount = AURORA_COUNTS[quality];
    for (let i = 0; i < auroraLayers.length; i++) auroraLayers[i].mesh.visible = i < auroraCount;
    lastReduced = reduced;
    qualityDirty = false;
  }

  function syncLayout() {
    const aspect = width / height;
    const extraZ = clamp(1.15 - aspect, 0, 0.78) * 6.2;
    baseCamZ = BASE_CAM_Z + extraZ;
    const halfW = Math.tan((FOV * 0.5 * Math.PI) / 180) * aspect * baseCamZ;
    spread = clamp((halfW * 0.84) / 4.0, 0.42, 1);
    camera.aspect = aspect;
    camera.updateProjectionMatrix();

    terrainMesh.scale.x = spread;

    fireX = FIRE_BASE_X * spread;
    fireZ = FIRE_BASE_Z;
    const fY = terrainHeight(FIRE_BASE_X, FIRE_BASE_Z);
    fireRoot.position.set(fireX, fY, fireZ);
    terrainMat.uniforms.uFirePos.value.set(fireX, fireZ);

    cabinX = CABIN_BASE_X * spread;
    const cabinY = terrainHeight(CABIN_BASE_X, CABIN_Z);
    cabinGroup.position.set(cabinX, cabinY, CABIN_Z);
    cabinGroup.rotation.y = CABIN_ROT;

    _v1.set(WINDOW_LOCAL[0], WINDOW_LOCAL[1], WINDOW_LOCAL[2]).applyAxisAngle(axisY, CABIN_ROT);
    windowGlow.position.set(cabinX + _v1.x, cabinY + _v1.y + 0.04, CABIN_Z + _v1.z + 0.06);

    _v1.set(CHIMNEY_LOCAL[0], CHIMNEY_LOCAL[1], CHIMNEY_LOCAL[2]).applyAxisAngle(axisY, CABIN_ROT);
    smokeOriginX = cabinX + _v1.x;
    smokeOriginZ = CABIN_Z + _v1.z;
    smoke.position.set(smokeOriginX, cabinY + _v1.y, smokeOriginZ);

    for (let i = 0; i < pines.length; i++) {
      const p = pines[i];
      const px = p.baseX * spread;
      p.mesh.position.set(px, terrainHeight(p.baseX, p.baseZ) - 0.06, p.baseZ);
    }

    grassMesh.mesh.scale.x = spread;
    const gu = grassMesh.mat.uniforms;
    gu.uSpreadX.value = spread;
    gu.uFirePos.value.set(fireX, fireZ);
  }

  function resize(w, h, dprArg, q) {
    width = Math.max(1, Number(w) || width);
    height = Math.max(1, Number(h) || height);
    if (Number.isFinite(dprArg) && dprArg > 0) dpr = dprArg;
    if (Number.isFinite(q)) quality = clamp(Math.round(q), 0, 2);
    env.width = width;
    env.height = height;
    env.dpr = dpr;
    env.quality = quality;
    starMat.uniforms.uPixelRatio.value = dpr;
    emberMat.uniforms.uPixelRatio.value = dpr;
    burstMat.uniforms.uPixelRatio.value = dpr;
    smokeMat.uniforms.uPixelRatio.value = dpr;
    syncLayout();
    applyCounts(isReduced());
    update(0, null);
    scene.updateMatrixWorld(true);
  }

  function setQuality(q) {
    if (!Number.isFinite(q)) return;
    quality = clamp(Math.round(q), 0, 2);
    env.quality = quality;
    applyCounts(isReduced());
  }

  function enter() {
    entered = true;
  }

  function pointerMove(nx, ny, vx, vy) {
    moves += 1;
    pointerNx = Number.isFinite(nx) ? clamp(nx, -1.5, 1.5) : 0;
    pointerNy = Number.isFinite(ny) ? clamp(ny, -1.5, 1.5) : 0;
    pointerVx = Number.isFinite(vx) ? clamp(vx, -6, 6) : 0;
    pointerVy = Number.isFinite(vy) ? clamp(vy, -6, 6) : 0;
    pointerActive = true;
  }

  function pointerLeave() {
    pointerActive = false;
    pointerVx = 0;
    pointerVy = 0;
  }

  // ---------------------------------------------------------------- spawners
  function commitBursts() {
    burstGeo.attributes.aPos0.needsUpdate = true;
    burstGeo.attributes.aVel.needsUpdate = true;
    burstGeo.attributes.aBirth.needsUpdate = true;
    burstGeo.attributes.aLife.needsUpdate = true;
    burstGeo.attributes.aSize.needsUpdate = true;
  }

  function spawnEmber(px, py, pz, vx, vy, vz, life, size) {
    const i = burstCursor;
    burstCursor = (burstCursor + 1) % BURST_MAX;
    const i3 = i * 3;
    burstPos0[i3] = px;
    burstPos0[i3 + 1] = py;
    burstPos0[i3 + 2] = pz;
    burstVel[i3] = vx;
    burstVel[i3 + 1] = vy;
    burstVel[i3 + 2] = vz;
    burstBirth[i] = motionTime;
    burstLife[i] = life;
    burstSize[i] = size;
  }

  function spawnFireBurst(reduced) {
    const count = reduced ? 15 : 28;
    const vs = reduced ? 0.6 : 1;
    const ls = reduced ? 0.8 : 1;
    for (let i = 0; i < count; i++) {
      const a = rng() * TAU;
      const r0 = Math.sqrt(rng()) * 0.24;
      const px = Math.cos(a) * r0;
      const pz = Math.sin(a) * r0 * 0.85;
      const py = 0.24 + rng() * 0.55;
      const radial = (0.25 + rng() * 0.78) * vs;
      const vx = Math.cos(a) * radial + (rng() - 0.5) * 0.3;
      const vz = Math.sin(a) * radial * 0.72 + (rng() - 0.5) * 0.25;
      const vy = (1.45 + rng() * 1.95) * vs;
      spawnEmber(px, py, pz, vx, vy, vz, (0.85 + rng() * 1.0) * ls, 1.0 + rng() * 0.85);
    }
    commitBursts();
  }

  function spawnSwirl() {
    const sign = rng() < 0.5 ? 1 : -1;
    const count = 9;
    for (let i = 0; i < count; i++) {
      const a = rng() * TAU;
      const rad = 0.42 + rng() * 0.24;
      const px = Math.cos(a) * rad;
      const pz = Math.sin(a) * rad;
      const py = 0.1 + rng() * 0.26;
      const tang = 0.75 + rng() * 0.5;
      const vx = -Math.sin(a) * sign * tang + Math.cos(a) * 0.2;
      const vz = Math.cos(a) * sign * tang + Math.sin(a) * 0.2;
      const vy = 0.95 + rng() * 0.85;
      spawnEmber(px, py, pz, vx, vy, vz, 0.85 + rng() * 0.45, 0.88 + rng() * 0.5);
    }
    commitBursts();
  }

  function spawnPuffEmbers(gx, gy, gz, reduced) {
    const count = reduced ? 3 : 6;
    const vs = reduced ? 0.6 : 1;
    const lx = gx - fireRoot.position.x;
    const ly = gy - fireRoot.position.y + 0.06;
    const lz = gz - fireRoot.position.z;
    for (let i = 0; i < count; i++) {
      const a = rng() * TAU;
      const rad = 0.05 + rng() * 0.16;
      const vx = Math.cos(a) * (0.22 + rng() * 0.35) * vs;
      const vz = Math.sin(a) * (0.22 + rng() * 0.35) * vs;
      const vy = (0.5 + rng() * 0.5) * vs;
      spawnEmber(lx + Math.cos(a) * rad, ly, lz + Math.sin(a) * rad, vx, vy, vz, (0.5 + rng() * 0.45) * (reduced ? 1.15 : 1), 0.75 + rng() * 0.4);
    }
    commitBursts();
  }

  function spawnShootingStar(nx, ny, pressed) {
    let slot = shotPool[0];
    for (let i = 0; i < shotPool.length; i++) {
      if (!shotPool[i].active) {
        slot = shotPool[i];
        break;
      }
      if (shotPool[i].age > slot.age) slot = shotPool[i];
    }
    const reduced = isReduced();
    _ndc.set(nx, ny);
    _rayDir.set(nx, ny, 0.5).unproject(camera).sub(camera.position).normalize();
    slot.p0.copy(camera.position).addScaledVector(_rayDir, 55);
    let side = nx > 0.12 ? -1 : nx < -0.12 ? 1 : (rng() < 0.5 ? -1 : 1);
    slot.dir.set(side * 0.92, -0.36, 0).normalize();

    // Face the camera, long axis along travel.
    _zAxis.copy(camera.position).sub(slot.p0).normalize();
    _yAxis.crossVectors(_zAxis, slot.dir).normalize();
    _xAxis.crossVectors(_yAxis, _zAxis).normalize();
    _mat3.makeBasis(_xAxis, _yAxis, _zAxis);
    slot.mesh.quaternion.setFromRotationMatrix(_mat3);

    slot.active = true;
    slot.age = 0;
    slot.life = pressed ? (reduced ? 2.5 : 1.45) : (reduced ? 2.6 : 1.75);
    slot.len = (pressed ? 10.8 : 11.6) * (reduced ? 0.72 : 1);
    slot.width = (pressed ? 0.44 : 0.36) * (reduced ? 0.8 : 1);
    slot.opacity = pressed ? 1.0 : 0.74;
    slot.dist = 13;
    slot.mesh.visible = true;
  }

  function spawnGroundPuff(gx, gy, gz, reduced) {
    let slot = puffPool[0];
    for (let i = 0; i < puffPool.length; i++) {
      if (!puffPool[i].active) {
        slot = puffPool[i];
        break;
      }
      if (puffPool[i].age > slot.age) slot = puffPool[i];
    }
    slot.active = true;
    slot.age = 0;
    slot.life = reduced ? 1.9 : 1.5;
    slot.power = reduced ? 0.5 : 1;
    slot.mesh.position.set(gx, gy + 0.06, gz);
    slot.mesh.visible = true;
  }

  // ---------------------------------------------------------------- presses / wheel
  function pointerPress(nx, ny) {
    presses += 1;
    const cx = clamp(Number.isFinite(nx) ? nx : 0, -1.5, 1.5);
    const cy = clamp(Number.isFinite(ny) ? ny : 0, -1.5, 1.5);
    camera.updateMatrixWorld();
    _rayDir.set(cx, cy, 0.5).unproject(camera).sub(camera.position).normalize();
    const ox = camera.position.x;
    const oy = camera.position.y;
    const oz = camera.position.z;
    const dx = _rayDir.x;
    const dy = _rayDir.y;
    const dz = _rayDir.z;

    let hasGround = false;
    let gx = 0;
    let gy = 0;
    let gz = 0;
    let groundDist = Infinity;
    if (dy < -1e-4) {
      const tg = (0 - oy) / dy;
      if (tg > 0.1 && tg < 80) {
        gx = ox + dx * tg;
        gz = oz + dz * tg;
        gy = terrainHeight(gx / Math.max(spread, 0.001), gz);
        hasGround = true;
        groundDist = Math.hypot(gx - fireX, gz - fireZ);
      }
    }
    // Analytic ray-to-flame-centre distance covers presses on the flame body,
    // where the ground-plane hit lands well behind the fire.
    let sphereDist = Infinity;
    {
      const scx = fireX - ox;
      const scy = fireRoot.position.y + 0.72 - oy;
      const scz = fireZ - oz;
      const proj = scx * dx + scy * dy + scz * dz;
      if (proj > 0) {
        const px = ox + dx * proj - fireX;
        const py = oy + dy * proj - (fireRoot.position.y + 0.72);
        const pz = oz + dz * proj - fireZ;
        sphereDist = Math.sqrt(px * px + py * py + pz * pz);
      }
    }
    const hitFire = (hasGround && groundDist <= 1.3) || sphereDist <= 1.12;
    const pressToFire = Math.min(groundDist, sphereDist);
    fireDistance = Number.isFinite(pressToFire) ? Math.round(pressToFire * 1000) / 1000 : -1;

    const reduced = isReduced();
    if (hitFire) {
      lastPressTarget = 'fire';
      emberBursts += 1;
      flareBoost = Math.min(1.6, flareBoost + (reduced ? 0.65 : 1.0));
      spawnFireBurst(reduced);
      if (typeof env.sfx === 'function') env.sfx('crackle');
      return;
    }
    if (cy > 0.05) {
      lastPressTarget = 'sky';
      shootingStars += 1;
      spawnShootingStar(cx, cy, true);
      return;
    }
    lastPressTarget = 'ground';
    if (!hasGround) {
      gx = cx * 3.4;
      gz = 2.4;
      gy = terrainHeight(clamp(gx / Math.max(spread, 0.001), -12, 12), gz);
    }
    spawnGroundPuff(gx, gy, gz, reduced);
    spawnPuffEmbers(gx, gy, gz, reduced);
  }

  function wheel(delta, _nx, _ny) {
    wheels += 1;
    if (coarsePointer) return;
    const reduced = isReduced();
    if (reduced) return;
    const d = Number.isFinite(delta) ? clamp(delta, -1, 1) : 0;
    wheelTarget = clamp(wheelTarget + d * 0.3, 0, 1);
  }

  function diagnostics() {
    return {
      id: 'hush',
      presses,
      moves,
      wheels,
      emberBursts,
      shootingStars,
      fireDistance,
      lastPressTarget,
      reduced: isReduced(),
      quality,
    };
  }

  // ---------------------------------------------------------------- update
  function update(dtArg, elapsedArg) {
    const dt = clamp(Number.isFinite(dtArg) ? dtArg : 0, 0, 0.05);
    elapsed = Number.isFinite(elapsedArg) ? elapsedArg : elapsed + dt;

    const reduced = isReduced();
    if (reduced !== lastReduced || qualityDirty) applyCounts(reduced);
    const ampTarget = reduced ? 0.5 : 1;
    const speedTarget = reduced ? 0.5 : 1;
    if (!initialized) {
      initialized = true;
      amp = ampTarget;
      speed = speedTarget;
    }
    amp = damp(amp, ampTarget, 2.2, dt);
    speed = damp(speed, speedTarget, 2.2, dt);
    if (Math.abs(amp - ampTarget) < 0.001) amp = ampTarget;
    if (Math.abs(speed - speedTarget) < 0.001) speed = speedTarget;
    const calmMix = clamp((amp - 0.5) * 2, 0, 1);
    motionTime += dt * speed;
    intro = damp(intro, entered ? 1 : 0, 2.2, dt);

    // Wheel: camera rises up the hill and tilts toward the vista.
    if (reduced) wheelTarget = 0;
    wheelEase = damp(wheelEase, wheelTarget, 1.6, dt);
    if (Math.abs(wheelEase - wheelTarget) < 0.0005) wheelEase = wheelTarget;
    const pitch0 = Math.atan2(BASE_LOOK_Y - BASE_CAM_Y, baseCamZ - BASE_LOOK_Z);
    const pitch = pitch0 + wheelEase * 0.04;
    const camX = 0.18 * wheelEase;
    const camY = BASE_CAM_Y + 2.7 * wheelEase;
    const camZ = baseCamZ - 1.3 * wheelEase;
    camera.position.set(camX, camY, camZ);
    camera.lookAt(BASE_LOOK_X * spread + 0.05 * wheelEase, camY + 14 * Math.tan(pitch), camZ - 14);
    camera.updateMatrixWorld();
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();

    // Pointer ray.
    activeMix = damp(activeMix, pointerActive ? 1 : 0, 3.2, dt);
    _rayDir.set(pointerNx, pointerNy, 0.5).unproject(camera).sub(camera.position).normalize();
    const rayX = _rayDir.x;
    const rayY = _rayDir.y;
    const rayZ = _rayDir.z;
    const camXw = camera.position.x;
    const camYw = camera.position.y;
    const camZw = camera.position.z;

    let pgx = fireX + 4;
    let pgz = fireZ + 5;
    let hasGround = false;
    if (rayY < -1e-4) {
      const tg = (0 - camYw) / rayY;
      if (tg > 0.1 && tg < 80) {
        pgx = camXw + rayX * tg;
        pgz = camZw + rayZ * tg;
        hasGround = true;
      }
    }
    const fireDistNow = Math.hypot(pgx - fireX, pgz - fireZ);
    const nearTarget = pointerActive && hasGround ? smoothstep(3.4, 0.7, fireDistNow) : 0;
    fireNear = damp(fireNear, nearTarget, 3.4, dt);
    if (fireNear < 0.0005) fireNear = 0;

    // Smooth wind from pointer horizontal motion.
    windSpeed = damp(windSpeed, pointerActive ? Math.hypot(pointerVx, pointerVy) : 0, 4.5, dt);
    windX = damp(windX, pointerActive ? clamp(pointerVx * 0.6, -1.6, 1.6) : 0, 2.6, dt);

    // Fire lean (away from pointer) and warm flare from proximity.
    let awayX = 0;
    let awayZ = 0;
    if (hasGround && fireDistNow > 0.001) {
      const inv = 1 / fireDistNow;
      awayX = clamp((fireX - pgx) * inv, -1, 1);
      awayZ = clamp((fireZ - pgz) * inv, -1, 1);
    }
    flameLeanX = damp(flameLeanX, awayX * fireNear, 4.0, dt);
    emberLeanX = damp(emberLeanX, awayX * fireNear * 0.9, 3.4, dt);
    emberLeanZ = damp(emberLeanZ, awayZ * fireNear * 0.9, 3.4, dt);
    flareBoost = damp(flareBoost, 0, 2.6, dt);
    if (flareBoost < 0.002) flareBoost = 0;
    const nearGlow = fireNear * (0.35 + 0.65 * calmMix);

    // Motion wake swirl near the fire.
    swirlCooldown = Math.max(0, swirlCooldown - dt);
    if (!reduced && activeMix > 0.5 && fireNear > 0.3 && windSpeed > 0.9 && swirlCooldown <= 0) {
      swirlCooldown = 1.5;
      spawnSwirl();
    }

    // Aurora pointer world-x at its depth.
    let auroraXTarget = 0;
    if (pointerActive && rayZ < -1e-3) {
      const ta = (AURORA_Z - camZw) / rayZ;
      if (ta > 0) auroraXTarget = clamp(camXw + rayX * ta, -AURORA_SPAN * 0.5, AURORA_SPAN * 0.5);
    }
    auroraPointerX = damp(auroraPointerX, auroraXTarget, 2.4, dt);
    auroraPointerAmt = damp(auroraPointerAmt, pointerActive ? 1 : 0, 2.2, dt);

    // ---- stars ----
    starBoost = damp(starBoost, pointerActive ? 1 : 0, 1.6, dt);
    const su = starMat.uniforms;
    su.uTime.value = motionTime;
    su.uAmp.value = amp;
    su.uBright.value = 0.86 + 0.14 * intro;
    su.uPointerBoost.value = starBoost * (0.32 + 0.68 * calmMix);
    su.uPointerDir.value.copy(_rayDir);
    stars.rotation.y = motionTime * 0.004;

    // ---- aurora ----
    const bendMix = calmMix;
    const liftAmt = 0.28 + 0.72 * calmMix;
    for (let i = 0; i < auroraLayers.length; i++) {
      const L = auroraLayers[i];
      const u = L.mat.uniforms;
      u.uTime.value = motionTime;
      u.uAmp.value = amp;
      u.uPointerX.value = auroraPointerX + L.def.x;
      u.uBend.value = auroraPointerAmt * bendMix * 1.1;
      u.uPointerLift.value = auroraPointerAmt * liftAmt * 1.15;
      u.uOpacity.value = L.def.opacity * (0.8 + 0.2 * intro);
    }

    // ---- fire ----
    const flick = Math.sin(motionTime * 7.1 + fireFlickerPhase) * 0.6
      + Math.sin(motionTime * 11.3 + fireFlickerPhase * 1.7) * 0.4;
    const flickAmt = flick * amp;
    const fireGain = 1 + 0.5 * nearGlow + 0.55 * flareBoost;
    fireLight.intensity = 26 * fireGain * (1 + 0.085 * flickAmt);
    fireLight.position.x = emberLeanX * 0.12;
    fireLight.position.z = emberLeanZ * 0.12;
    terrainMat.uniforms.uFireGain.value = fireGain * (1 + 0.09 * flickAmt) * (0.72 + 0.28 * intro);

    fireGlowMat.opacity = (0.36 + 0.05 * flickAmt + 0.12 * nearGlow + 0.16 * flareBoost) * (0.7 + 0.3 * intro) * fireGain;
    fireGlow.scale.setScalar(3.4 * (1 + 0.06 * flickAmt + 0.08 * nearGlow + 0.14 * flareBoost));
    fireGlow.quaternion.copy(camera.quaternion);

    fireGroundMat.opacity = (0.28 + 0.03 * flickAmt + 0.07 * nearGlow + 0.10 * flareBoost) * (0.7 + 0.3 * intro);
    emberBedMat.opacity = (0.58 + 0.10 * flickAmt + 0.15 * flareBoost) * (0.7 + 0.3 * intro);

    const leanWorld = flameLeanX * calmMix;
    const flameCount = FLAME_COUNTS[quality];
    for (let i = 0; i < flames.length; i++) {
      const F = flames[i];
      if (i >= flameCount) continue;
      const d = F.def;
      const u = F.mat.uniforms;
      const wob = Math.sin(motionTime * (4.6 + i * 0.7) + d.phase) * 0.5 + Math.sin(motionTime * (7.3 - i * 0.4) + d.phase * 2.1) * 0.5;
      u.uTime.value = motionTime;
      u.uLean.value = leanWorld;
      u.uSway.value = amp;
      u.uBright.value = (0.78 + 0.22 * intro) * d.bright * (1 + 0.22 * nearGlow + 0.3 * flareBoost) * (1 + 0.05 * wob * amp);
      u.uOpacity.value = d.opacity * (0.84 + 0.16 * intro) * (1 + 0.16 * nearGlow + 0.2 * flareBoost);
      F.mesh.quaternion.copy(camera.quaternion);
      const sx = d.w * (1 + 0.06 * wob * amp + 0.08 * nearGlow + 0.1 * flareBoost);
      const sy = d.h * (1 + 0.1 * wob * amp + 0.10 * nearGlow + 0.18 * flareBoost + 0.05 * Math.abs(leanWorld));
      F.mesh.scale.set(sx, sy, 1);
    }

    // ---- embers ----
    const eu = emberMat.uniforms;
    eu.uTime.value = motionTime;
    eu.uAmp.value = amp;
    eu.uLean.value.set(emberLeanX * calmMix, emberLeanZ * calmMix);
    eu.uFlare.value = flareBoost + nearGlow * 0.4;
    burstMat.uniforms.uTime.value = motionTime;

    // ---- grass ----
    const gu = grassMesh.mat.uniforms;
    gu.uTime.value = motionTime;
    gu.uSway.value = amp;
    gu.uLean.value = windX * calmMix;
    gu.uFireGlow.value = (0.5 + 0.14 * flickAmt + 0.2 * nearGlow + 0.25 * flareBoost) * (0.75 + 0.25 * intro);
    gu.uPointerAmt.value = activeMix * (0.35 + 0.65 * calmMix);
    if (hasGround) gu.uPointerXZ.value.set(pgx, pgz);

    // ---- pines ----
    for (let i = 0; i < pines.length; i++) {
      const p = pines[i];
      const idle = Math.sin(motionTime * 0.55 + p.phase) * 0.006 * amp;
      const lean = -windX * 0.03 * calmMix * (0.7 + 0.12 * i);
      p.mesh.rotation.z = idle + lean;
    }

    // ---- chimney smoke ----
    const smu = smokeMat.uniforms;
    let cabinBias = 0;
    if (pointerActive && rayZ < -1e-3) {
      const tc = (CABIN_Z - camZw) / rayZ;
      if (tc > 0) {
        const pxc = camXw + rayX * tc;
        cabinBias = clamp((pxc - cabinX) * 0.12, -0.9, 0.9);
      }
    }
    const smokeTarget = pointerActive
      ? clamp(windX * 0.85 + cabinBias + pointerNx * 0.25, -1.9, 1.9) * (0.2 + 0.8 * calmMix)
      : 0;
    smokeWind = damp(smokeWind, smokeTarget, 2.2, dt);
    smu.uTime.value = motionTime;
    smu.uWindX.value = smokeWind;
    smu.uAmp.value = amp;

    // ---- cabin window ----
    windowGlow.quaternion.copy(camera.quaternion);
    const winFlick = 0.93 + 0.07 * Math.sin(motionTime * 1.35 + 0.6) * amp;
    const winGain = (0.8 + 0.2 * intro) * winFlick;
    windowMats[0].color.setRGB(_windowBase.r * winGain, _windowBase.g * winGain, _windowBase.b * winGain);
    windowGlowMat.opacity = 0.48 * (0.8 + 0.2 * intro) * (0.95 + 0.05 * winFlick);
    windowGlow.scale.setScalar(1.9 * (0.96 + 0.04 * winFlick));

    // ---- shooting stars ----
    for (let i = 0; i < shotPool.length; i++) {
      const s = shotPool[i];
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        s.mesh.visible = false;
        s.mat.uniforms.uOpacity.value = 0;
        continue;
      }
      const p = s.age / s.life;
      const travel = p * s.dist;
      _pos.copy(s.p0).addScaledVector(s.dir, travel);
      s.mesh.position.copy(_pos).addScaledVector(s.dir, -s.len * 0.5);
      // Gentle stretch while flying.
      s.mesh.scale.set(s.len * (0.75 + 0.25 * smoothstep(0, 0.2, p)), s.width, 1);
      const fade = smoothstep(0, 0.12, p) * (1 - smoothstep(0.62, 1, p));
      s.mat.uniforms.uOpacity.value = s.opacity * fade;
    }

    // Ambient shooting star every 20-40 s (paused in reduced motion).
    if (!reduced) {
      ambientShotTimer -= dt;
      if (ambientShotTimer <= 0) {
        ambientShotTimer = 20 + rng() * 20;
        const ax = (rng() * 2 - 1) * 0.62;
        const ay = 0.28 + rng() * 0.5;
        shootingStars += 1;
        spawnShootingStar(ax, ay, false);
      }
    }

    // ---- ground puffs ----
    for (let i = 0; i < puffPool.length; i++) {
      const pf = puffPool[i];
      if (!pf.active) continue;
      pf.age += dt;
      if (pf.age >= pf.life) {
        pf.active = false;
        pf.mesh.visible = false;
        continue;
      }
      const t = pf.age / pf.life;
      const e = 1 - (1 - t) * (1 - t);
      const sc = (0.5 + 2.3 * e) * (pf.power < 1 ? 0.65 : 1);
      pf.mesh.scale.set(sc, sc, 1);
      pf.mat.opacity = 0.52 * pf.power * Math.pow(1 - t, 1.8) * smoothstep(0, 0.08, t);
    }
  }

  function dispose() {
    for (const resource of disposables) {
      if (resource && typeof resource.dispose === 'function') resource.dispose();
    }
    disposables.clear();
    flames.length = 0;
    pines.length = 0;
    shotPool.length = 0;
    puffPool.length = 0;
    auroraLayers.length = 0;
    windowMats.length = 0;
  }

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
    palette: { hue: '#F2C48D', veil: ['#0E1626', '#22355A'] },
  };
}
