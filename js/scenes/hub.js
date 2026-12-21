import * as THREE from 'three';
import { clamp, lerp, damp, TAU } from '../util/math.js';
import { createGlowTexture, createCanvasTexture, GLSL_NOISE_2D } from '../util/shaders.js';
import { HUB, STOPS } from './manifest.js';
import { lanternSlots } from './hub-layout.js';

const FOV = 42;
const BASE_CAM_Z = 10.4;
const LOOK_Y = 1.35;
const CAM_PITCH_TAN = Math.tan((6.63 * Math.PI) / 180);
const MAX_STARS = 180;
const MAX_FIREFLIES = 24;
const MAX_RINGS = 4;
const STAR_COUNTS = [70, 120, 180];
const FIREFLY_COUNTS = [8, 16, 24];
const WARM_WHITE = [1.0, 0.914, 0.812];
const HUE_MIX = 0.30;
const RING_LIFE = 4.2;

const QUAD_VS = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

function hexToDisplay(hex) {
  const value = Number.parseInt(String(hex).replace('#', ''), 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

function softColorVec(hex) {
  const [r, g, b] = hexToDisplay(hex);
  return [
    lerp(r, WARM_WHITE[0], HUE_MIX),
    lerp(g, WARM_WHITE[1], HUE_MIX),
    lerp(b, WARM_WHITE[2], HUE_MIX),
  ];
}

function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function smooth(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function mix3(a, b, t) {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

function createAuroraTexture(THREE) {
  // Opaque black canvas: teal intensity in R, lavender intensity in G.
  return createCanvasTexture(THREE, 512, 192, (ctx, w, h) => {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';
    const ribbons = [
      { ch: 0, k: 92, y: 0.54, amp: 0.07, freq: 1.3, phase: 0.5, thick: 0.24, alpha: 0.62 },
      { ch: 1, k: 86, y: 0.40, amp: 0.06, freq: 0.9, phase: 2.2, thick: 0.22, alpha: 0.58 },
      { ch: 0, k: 78, y: 0.68, amp: 0.05, freq: 1.8, phase: 4.1, thick: 0.18, alpha: 0.52 },
      { ch: 1, k: 72, y: 0.27, amp: 0.045, freq: 1.5, phase: 5.3, thick: 0.19, alpha: 0.48 },
      { ch: 0, k: 66, y: 0.82, amp: 0.04, freq: 1.1, phase: 3.0, thick: 0.15, alpha: 0.42 },
    ];
    for (const rb of ribbons) {
      for (let x = -30; x <= w + 30; x += 10) {
        const t = x / w;
        const cy = h * (rb.y + Math.sin(t * rb.freq * TAU + rb.phase) * rb.amp
          + Math.sin(t * 13.0 + rb.phase * 2.1) * rb.amp * 0.28);
        const r = h * rb.thick * (0.82 + 0.42 * Math.sin(t * 9.0 + rb.phase));
        ctx.save();
        ctx.translate(x, cy);
        ctx.scale(3.2, 1.0);
        const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
        const c0 = rb.ch === 0 ? `${rb.k},0,0` : `0,${rb.k},0`;
        const c1 = rb.ch === 0 ? `${Math.round(rb.k * 0.55)},0,0` : `0,${Math.round(rb.k * 0.55)},0`;
        grad.addColorStop(0, `rgba(${c0},${rb.alpha})`);
        grad.addColorStop(0.45, `rgba(${c1},${rb.alpha})`);
        grad.addColorStop(1, `rgba(0,0,0,${rb.alpha})`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, TAU);
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }, { srgb: false });
}

function createMistTexture(THREE) {
  return createCanvasTexture(THREE, 256, 64, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    for (let i = 0; i < 46; i++) {
      const fx = (i * 0.6180339887) % 1, cy = h * (0.5 + 0.16 * Math.sin(i * 2.1));
      const r = 7.5 + 6.5 * (0.5 + 0.5 * Math.sin(i * 1.7 + 0.4));
      const alpha = 0.10 + 0.10 * (0.5 + 0.5 * Math.sin(i * 3.3 + 1.1));
      for (const dx of [-w, 0, w]) {
        const x = fx * w + dx;
        ctx.save();
        ctx.translate(x, cy);
        ctx.scale(2.4, 1.0);
        const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
        grad.addColorStop(0, `rgba(255,255,255,${alpha})`);
        grad.addColorStop(0.5, `rgba(255,255,255,${alpha * 0.5})`);
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, TAU);
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.globalCompositeOperation = 'destination-in';
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.3, 'rgba(0,0,0,0.95)');
    g.addColorStop(0.55, 'rgba(0,0,0,0.55)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
  }, { srgb: false });
}

export default function createHub(env) {
  const rng = typeof env.rng === 'function' ? env.rng : Math.random;
  const width0 = Math.max(1, Number(env.width) || 1);
  const height0 = Math.max(1, Number(env.height) || 1);

  let width = width0;
  let height = height0;
  let dpr = Math.max(1, Number(env.dpr) || 1);
  let quality = clamp(Number.isFinite(env.quality) ? Math.round(env.quality) : 2, 0, 2);

  const isReduced = () => Boolean(env.isReducedMotion && env.isReducedMotion());

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0a1622');
  const camera = new THREE.PerspectiveCamera(FOV, width / height, 0.1, 80);

  // Disposable resources.
  const disposables = new Set();
  const track = (resource) => {
    if (resource) disposables.add(resource);
    return resource;
  };

  // Sky dome: per-vertex twilight gradient + horizon glow.
  const skyGeo = track(new THREE.SphereGeometry(60, 96, 48));
  {
    const pos = skyGeo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const zenith = [0.011, 0.030, 0.060];
    const mid = [0.036, 0.086, 0.120];
    const low = [0.082, 0.170, 0.196];
    const tealGlow = [0.24, 0.38, 0.385];
    const warmGlow = [0.62, 0.455, 0.315];
    const deep = [0.016, 0.032, 0.045];
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), yy = pos.getY(i), z = pos.getZ(i);
      const len = Math.hypot(x, yy, z) || 1;
      const dx = x / len, dy = yy / len, dz = z / len;
      const y = Math.max(dy, 0);
      let c = mix3(low, mid, smooth(0.0, 0.24, y));
      c = mix3(c, zenith, smooth(0.18, 0.74, y));
      const az = Math.atan2(dx, -dz);
      const center = Math.exp(-az * az * 0.55);
      const hg = Math.exp(-y * (8.5 - center * 2.2));
      const gcol = mix3(tealGlow, warmGlow, center * 0.58);
      c = [c[0] + gcol[0] * hg * 0.46, c[1] + gcol[1] * hg * 0.46, c[2] + gcol[2] * hg * 0.46];
      const below = 1 - smooth(-0.18, 0.0, dy);
      c = mix3(c, deep, below);
      colors[i * 3] = srgbToLinear(clamp(c[0], 0, 1));
      colors[i * 3 + 1] = srgbToLinear(clamp(c[1], 0, 1));
      colors[i * 3 + 2] = srgbToLinear(clamp(c[2], 0, 1));
    }
    skyGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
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

  // Aurora wash: soft procedural ribbon drifting slowly in the upper sky.
  const auroraTex = track(createAuroraTexture(THREE));
  const auroraMat = track(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uMap: { value: auroraTex },
        uTeal: { value: new THREE.Vector3(0.052, 0.118, 0.114) },
        uLilac: { value: new THREE.Vector3(0.098, 0.080, 0.142) },
        uOpacity: { value: 0.9 },
      },
      vertexShader: QUAD_VS,
      fragmentShader: /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uTeal;
uniform vec3 uLilac;
uniform float uOpacity;
varying vec2 vUv;
void main() {
  vec3 m = texture2D(uMap, vUv).rgb;
  float edgeX = smoothstep(0.0, 0.14, vUv.x) * (1.0 - smoothstep(0.84, 1.0, vUv.x));
  float edgeY = smoothstep(0.0, 0.24, vUv.y) * (1.0 - smoothstep(0.74, 1.0, vUv.y));
  vec3 col = uTeal * m.r + uLilac * m.g;
  col *= 0.72 + 0.28 * smoothstep(0.1, 0.9, vUv.y);
  gl_FragColor = vec4(col * edgeX * edgeY * uOpacity, 1.0);
}
`,
    }),
  );
  const auroraGeo = track(new THREE.PlaneGeometry(112, 18, 1, 1));
  const aurora = new THREE.Mesh(auroraGeo, auroraMat);
  aurora.position.set(0, 12, -50);
  aurora.renderOrder = -50;
  scene.add(aurora);

  // Stars: ~180 tiny points, gentle twinkle, pointer disc boost.
  const starGeo = track(new THREE.BufferGeometry());
  {
    const positions = new Float32Array(MAX_STARS * 3);
    const sizes = new Float32Array(MAX_STARS);
    const phases = new Float32Array(MAX_STARS);
    const warms = new Float32Array(MAX_STARS);
    for (let i = 0; i < MAX_STARS; i++) {
      const az = (rng() * 2 - 1) * 0.72;
      const el = 0.045 + Math.pow(rng(), 0.9) * 0.34;
      const r = 55;
      positions[i * 3] = Math.sin(az) * Math.cos(el) * r;
      positions[i * 3 + 1] = Math.sin(el) * r;
      positions[i * 3 + 2] = -Math.cos(az) * Math.cos(el) * r;
      sizes[i] = 0.62 + rng() * 0.66;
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
        uTwinkle: { value: 1 },
        uBright: { value: 1 },
        uPointerBoost: { value: 0 },
        uPointerDir: { value: new THREE.Vector3(0, 0.5, -1).normalize() },
      },
      vertexShader: /* glsl */ `
attribute float aSize;
attribute float aPhase;
attribute float aWarm;
uniform float uTime;
uniform float uPixelRatio;
uniform float uTwinkle;
uniform float uBright;
uniform float uPointerBoost;
uniform vec3 uPointerDir;
varying float vAlpha;
varying vec3 vColor;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vec3 wdir = normalize(wp.xyz - cameraPosition);
  float tw = 0.62 + 0.38 * sin(uTime * (0.55 + aWarm * 0.7) * uTwinkle + aPhase * 6.2831853);
  float nearP = smoothstep(0.972, 0.9985, dot(wdir, uPointerDir));
  float boost = 1.0 + nearP * uPointerBoost * 1.9;
  vAlpha = tw * boost * uBright;
  vColor = mix(vec3(0.74, 0.84, 0.94), vec3(0.97, 0.89, 0.76), aWarm);
  vec4 mv = viewMatrix * wp;
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uPixelRatio * max(1.0, aSize * (1.0 + nearP * 0.6) * (172.0 / max(-mv.z, 1.0)));
}
`,
      fragmentShader: /* glsl */ `
varying float vAlpha;
varying vec3 vColor;
void main() {
  float r = length(gl_PointCoord - vec2(0.5)) * 2.0;
  float a = smoothstep(1.0, 0.1, r);
  a *= a;
  gl_FragColor = vec4(vColor, a * vAlpha * 1.05);
}
`,
    }),
  );
  const stars = new THREE.Points(starGeo, starMat);
  stars.frustumCulled = false;
  scene.add(stars);

  // Horizon hills + mist.
  function makeHill({ z, base, amp, phases, topHex, bottomHex, steps = 128, span = 54 }) {
    const count = steps + 1;
    const positions = new Float32Array(count * 2 * 3);
    const colors = new Float32Array(count * 2 * 3);
    const indices = new Uint16Array(steps * 6);
    const top = new THREE.Color(topHex);
    const bottom = new THREE.Color(bottomHex);
    const [p1, p2, p3] = phases;
    for (let i = 0; i < count; i++) {
      const u = i / steps;
      const x = (u * 2 - 1) * span;
      const ridge =
        base +
        amp *
          (0.50 +
            0.28 * Math.sin(x * 0.135 + p1) +
            0.17 * Math.sin(x * 0.31 + p2) +
            0.09 * Math.sin(x * 0.71 + p3) +
            0.05 * Math.sin(x * 1.43 + p1 * 2.3));
      const h = Math.max(0.12, ridge);
      const bi = i * 2;
      const ti = bi + 1;
      positions[bi * 3] = x;
      positions[bi * 3 + 1] = -0.75;
      positions[bi * 3 + 2] = z;
      positions[ti * 3] = x;
      positions[ti * 3 + 1] = h;
      positions[ti * 3 + 2] = z;
      colors[bi * 3] = bottom.r;
      colors[bi * 3 + 1] = bottom.g;
      colors[bi * 3 + 2] = bottom.b;
      colors[ti * 3] = top.r;
      colors[ti * 3 + 1] = top.g;
      colors[ti * 3 + 2] = top.b;
      if (i < steps) {
        const a = bi;
        const b = bi + 2;
        const c = ti;
        const d = ti + 2;
        const o = i * 6;
        indices[o] = a;
        indices[o + 1] = b;
        indices[o + 2] = c;
        indices[o + 3] = c;
        indices[o + 4] = b;
        indices[o + 5] = d;
      }
    }
    const geo = track(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    const mat = track(
      new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false }),
    );
    return new THREE.Mesh(geo, mat);
  }

  scene.add(makeHill({ z: -18.5, base: 1.18, amp: 1.05, phases: [0.6, 2.1, 4.3], topHex: '#1d3640', bottomHex: '#142a34' }));
  scene.add(makeHill({ z: -12.5, base: 0.62, amp: 0.92, phases: [2.7, 0.4, 1.8], topHex: '#12252e', bottomHex: '#0a1821' }));

  const mistTex = track(createMistTexture(THREE));
  mistTex.wrapS = THREE.RepeatWrapping;
  mistTex.wrapT = THREE.ClampToEdgeWrapping;

  function makeMist({ w, h, y, z, opacity, repeat = 2, speed = 0.02, warm = 0 }) {
    const geo = track(new THREE.PlaneGeometry(w, h, 1, 1));
    const mat = track(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: {
          uMap: { value: mistTex },
          uTime: { value: 0 },
          uMotion: { value: 1 },
          uOpacity: { value: opacity },
          uRepeat: { value: repeat },
          uSpeed: { value: speed },
          uWarm: { value: warm },
        },
        vertexShader: QUAD_VS,
        fragmentShader: /* glsl */ `
uniform sampler2D uMap;
uniform float uTime;
uniform float uMotion;
uniform float uOpacity;
uniform float uRepeat;
uniform float uSpeed;
uniform float uWarm;
varying vec2 vUv;
void main() {
  float u = vUv.x * uRepeat + uTime * uMotion * uSpeed;
  float a = texture2D(uMap, vec2(u, vUv.y)).a;
  float edge = smoothstep(0.0, 0.07, vUv.x) * (1.0 - smoothstep(0.93, 1.0, vUv.x));
  vec3 col = mix(vec3(0.50, 0.61, 0.62), vec3(0.64, 0.56, 0.46), uWarm);
  gl_FragColor = vec4(col, clamp(a * edge * uOpacity, 0.0, 1.0));
}
`,
      }),
    );
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(0, y, z);
    mesh.renderOrder = 2;
    scene.add(mesh);
    return { mesh, mat };
  }

  const mistFar = makeMist({ w: 48, h: 2.8, y: 1.5, z: -15.5, opacity: 1.45, repeat: 1.6, speed: 0.010, warm: 0.4 });
  const mistNear = makeMist({ w: 28, h: 1.05, y: 0.56, z: -6.4, opacity: 0.68, repeat: 1.6, speed: -0.016, warm: 0.16 });

  // Water: shader plane with glints, sheen, pointer wake and press rings.
  const waterGeo = track(new THREE.PlaneGeometry(46, 30, 1, 1));
  waterGeo.rotateX(-Math.PI / 2);
  const ringUniforms = Array.from({ length: MAX_RINGS }, () => new THREE.Vector4(0, 0, -1, 0));

  const waterMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uMotion: { value: 1 },
        uReduced: { value: 0 },
        uWakePos: { value: new THREE.Vector2(0, 0) },
        uWake: { value: 0 },
        uRingActive: { value: 0 },
        uRings: { value: ringUniforms },
      },
      vertexShader: /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`,
      fragmentShader: /* glsl */ `
uniform float uTime;
uniform float uMotion;
uniform float uReduced;
uniform vec2 uWakePos;
uniform float uWake;
uniform float uRingActive;
uniform vec4 uRings[4];
varying vec3 vWorld;
${GLSL_NOISE_2D}
void main() {
  vec2 p = vWorld.xz;
  float distCam = length(p - cameraPosition.xz);

  vec3 deep = vec3(0.013, 0.034, 0.048);
  vec3 mid = vec3(0.030, 0.069, 0.087);
  vec3 farCol = vec3(0.076, 0.132, 0.147);
  vec3 col = mix(deep, mid, smoothstep(2.0, 11.0, distCam));
  col = mix(col, farCol, smoothstep(10.0, 22.0, distCam));

  float t = uTime * uMotion;
  float bandN = 0.5 + 0.5 * sin(p.y * 1.25 - t * 0.05 + sin(p.x * 0.24 + t * 0.022) * 2.1);
  float g1 = vnoise(vec2(p.x * 0.75 + t * 0.06, p.y * 4.6 - t * 0.16));
  float grain = 0.5 + 0.5 * sin(p.x * 8.0 + p.y * 11.0 - t * 0.6);
  float glint = smoothstep(0.62, 0.86, g1) * smoothstep(0.42, 0.80, bandN);
  glint *= 0.50 + 0.50 * grain;
  float glintFall = 0.16 + 0.30 * (1.0 - smoothstep(3.0, 20.0, distCam));
  col += vec3(0.58, 0.70, 0.70) * glintFall * glint * 0.88;
  col += vec3(0.040, 0.070, 0.076) * bandN * bandN * 0.60;

  float camY = cameraPosition.y;
  float vy = camY * inversesqrt(distCam * distCam + camY * camY);
  float fv = 1.0 - clamp(vy, 0.0, 1.0);
  float fres = fv * fv * fv;
  col += vec3(0.10, 0.17, 0.18) * fres * 0.55;
  col += vec3(0.16, 0.135, 0.095) * smoothstep(11.0, 21.0, distCam) * 0.30;

  if (uWake > 0.002) {
    vec2 dw = p - uWakePos;
    float wd2 = dot(dw, dw);
    float wakeFall = 1.0 / (1.0 + wd2 * 0.48);
    float wake = wakeFall * wakeFall * uWake;
    if (uReduced > 0.5) {
      col += vec3(0.28, 0.38, 0.38) * wake * 0.16;
    } else {
      float wd = sqrt(wd2);
      float rip = sin(wd * 10.0 - uTime * 2.4) / (1.0 + wd * 1.4);
      col += vec3(0.32, 0.45, 0.45) * wake * (0.11 + 0.16 * rip);
      col += vec3(0.55, 0.66, 0.66) * wake * glint * 1.25;
    }
  }

  if (uRingActive > 0.5) {
    for (int i = 0; i < 4; i++) {
      vec4 rg = uRings[i];
      if (rg.z >= 0.0) {
        vec2 rv = p - rg.xy;
        float rd = length(rv);
        float ang = atan(rv.y, rv.x);
        float wobR = 1.0 + 0.035 * sin(ang * 3.0 + rg.z * 1.6);
        float radius = rg.z * (uReduced > 0.5 ? 0.85 : 1.45) * wobR;
        float width = 0.15 + rg.z * 0.095;
        float da = (rd - radius) / width;
        float da2 = (rd - radius * 0.60) / (width * 1.25);
        float fade = exp(-rg.z * (uReduced > 0.5 ? 1.15 : 0.78)) * rg.w;
        float angMod = 0.78 + 0.22 * sin(ang * 4.0 + rg.z * 0.9 + 0.7);
        col += vec3(0.45, 0.57, 0.57) * (exp(-da * da) + 0.5 * exp(-da2 * da2)) * fade * angMod * 0.42;
      }
    }
  }

  gl_FragColor = vec4(col, 1.0);
}
`,
    }),
  );
  const water = new THREE.Mesh(waterGeo, waterMat);
  water.position.set(0, 0, -4);
  scene.add(water);

  // Reflection streaks: small additive ribbons on the water, one per lantern.
  const streakGeo = track(new THREE.PlaneGeometry(1, 1, 1, 1));
  streakGeo.rotateX(-Math.PI / 2);
  const STREAK_LEN = 3.4;
  function createStreakMaterial(rgb, phase) {
    return track(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uColor: { value: new THREE.Vector3(rgb[0], rgb[1], rgb[2]) },
          uPhase: { value: phase },
          uTime: { value: 0 },
          uMotion: { value: 1 },
          uBright: { value: 1 },
        },
        vertexShader: QUAD_VS,
        fragmentShader: /* glsl */ `
uniform vec3 uColor;
uniform float uPhase;
uniform float uTime;
uniform float uMotion;
uniform float uBright;
varying vec2 vUv;
void main() {
  float s = 1.0 - vUv.y;
  float x = vUv.x - 0.5;
  float az = s * ${STREAK_LEN.toFixed(1)};
  float along = 1.0 - smoothstep(0.0, 1.0, s);
  along *= along;
  float front = smoothstep(0.0, 0.05, s);
  float spreadW = 0.10 + 0.085 * az;
  float wob = sin(az * 2.5 + uTime * 1.15 * uMotion + uPhase) * (0.03 + 0.035 * az);
  float dx = abs(x * 1.55 - wob) / spreadW;
  float across = 1.0 - smoothstep(0.0, 1.0, dx);
  across *= across;
  float tri = fract(az * 0.82 + uPhase * 0.37 - uTime * 0.13 * uMotion + x * 0.55);
  float brk = 1.0 - abs(tri * 2.0 - 1.0);
  brk = 0.26 + 0.74 * smoothstep(0.16, 0.76, brk);
  float a = across * along * front * brk * uBright;
  gl_FragColor = vec4(uColor * 0.62, clamp(a, 0.0, 1.0));
}
`,
      }),
    );
  }

  // Lanterns: shared geometry, soft per-stop colour, glow sprites.
  const glowTex = track(createGlowTexture(THREE, 128));
  const bodyGeo = track(new THREE.SphereGeometry(0.29, 20, 14));
  bodyGeo.scale(1, 0.86, 1);
  const capGeo = track(new THREE.CylinderGeometry(0.090, 0.122, 0.060, 12));
  const pickGeo = track(new THREE.SphereGeometry(0.48, 10, 8));
  const capMat = track(new THREE.MeshBasicMaterial({ color: '#2a1f19' }));
  const pickMat = track(new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));

  function createBodyMaterial(rgb) {
    return track(
      new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Vector3(rgb[0], rgb[1], rgb[2]) },
          uBright: { value: 1 },
        },
        vertexShader: /* glsl */ `
varying vec3 vNormalV;
varying vec2 vUv;
void main() {
  vNormalV = normalize(normalMatrix * normal);
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`,
        fragmentShader: /* glsl */ `
uniform vec3 uColor;
uniform float uBright;
varying vec3 vNormalV;
varying vec2 vUv;
void main() {
  vec3 n = normalize(vNormalV);
  vec3 lightDir = normalize(vec3(0.25, 0.5, 0.8));
  float lit = 0.60 + 0.40 * max(dot(n, lightDir), 0.0);
  float facing = max(dot(n, vec3(0.0, 0.0, 1.0)), 0.0);
  float core = pow(facing, 1.4);
  vec3 c = mix(uColor * 0.44, uColor * 1.04 + vec3(0.06, 0.05, 0.03), core * 0.92);
  c *= lit;
  float ribs = 0.94 + 0.06 * sin(vUv.x * 50.265);
  float vEdge = smoothstep(0.0, 0.16, vUv.y) * smoothstep(0.0, 0.16, 1.0 - vUv.y);
  c *= ribs * (0.70 + 0.30 * vEdge);
  gl_FragColor = vec4(c * uBright, 1.0);
}
`,
      }),
    );
  }

  const slots = lanternSlots(STOPS.length);
  const lanterns = [];
  const pickMeshes = [];

  for (let i = 0; i < STOPS.length; i++) {
    const stop = STOPS[i];
    const slot = slots[i];
    const rgb = softColorVec(stop.hue);

    const group = new THREE.Group();
    group.position.set(slot.x, 0.9, slot.z);

    const bodyMat = createBodyMaterial(rgb);
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    group.add(body);

    const cap = new THREE.Mesh(capGeo, capMat);
    cap.position.y = 0.29 * 0.86 + 0.025;
    group.add(cap);

    const pick = new THREE.Mesh(pickGeo, pickMat);
    pick.visible = false;
    pick.userData.stopId = stop.id;
    group.add(pick);
    pickMeshes.push(pick);

    const outerColor = new THREE.Color().setRGB(rgb[0], rgb[1], rgb[2], THREE.SRGBColorSpace);
    const outerMat = track(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: outerColor,
        transparent: true,
        opacity: 0.34,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const outerSprite = new THREE.Sprite(outerMat);
    outerSprite.position.set(0, 0.01, 0.34);
    outerSprite.scale.setScalar(2.0);
    group.add(outerSprite);

    const innerMat = track(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: new THREE.Color('#ffe8c8'),
        transparent: true,
        opacity: 0.34,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const innerSprite = new THREE.Sprite(innerMat);
    innerSprite.position.set(0, 0.02, 0.38);
    innerSprite.scale.setScalar(0.72);
    group.add(innerSprite);

    scene.add(group);

    const streakMat = createStreakMaterial(rgb, slot.phase);
    const streak = new THREE.Mesh(streakGeo, streakMat);
    streak.position.set(slot.x, 0.02, slot.z + STREAK_LEN * 0.5);
    streak.scale.set(1.55 * slot.scale, 1, STREAK_LEN);
    streak.renderOrder = 1;
    scene.add(streak);

    lanterns.push({
      stop,
      slot,
      group,
      bodyMat,
      outerMat,
      innerMat,
      outerSprite,
      innerSprite,
      streak,
      streakMat,
      hover: 0,
      near: 0,
      offX: 0,
      vOff: 0,
      rotX: 0,
      vRotX: 0,
      rotZ: 0,
      vRotZ: 0,
    });
  }

  // Fireflies: tiny warm points drifting over the water, scattered by the pointer.
  const fireflyGeo = track(new THREE.BufferGeometry());
  {
    const positions = new Float32Array(MAX_FIREFLIES * 3);
    const sizes = new Float32Array(MAX_FIREFLIES);
    const phases = new Float32Array(MAX_FIREFLIES);
    const warms = new Float32Array(MAX_FIREFLIES);
    for (let i = 0; i < MAX_FIREFLIES; i++) {
      positions[i * 3] = (rng() - 0.5) * 9.4;
      positions[i * 3 + 1] = 0.32 + rng() * 1.55;
      positions[i * 3 + 2] = -1.7 + rng() * 4.4;
      sizes[i] = 0.75 + rng() * 0.62;
      phases[i] = rng();
      warms[i] = rng();
    }
    fireflyGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    fireflyGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    fireflyGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    fireflyGeo.setAttribute('aWarm', new THREE.BufferAttribute(warms, 1));
    fireflyGeo.setDrawRange(0, FIREFLY_COUNTS[quality]);
  }
  const fireflyMat = track(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uSpeed: { value: 1 },
        uPixelRatio: { value: dpr },
        uBright: { value: 1 },
        uPointerXZ: { value: new THREE.Vector2(0, 0) },
        uScatter: { value: 0 },
        uSpreadX: { value: 1 },
      },
      vertexShader: /* glsl */ `
attribute float aSize;
attribute float aPhase;
attribute float aWarm;
uniform float uTime;
uniform float uSpeed;
uniform float uPixelRatio;
uniform float uBright;
uniform vec2 uPointerXZ;
uniform float uScatter;
uniform float uSpreadX;
varying float vAlpha;
varying float vWarm;
void main() {
  float t = uTime * uSpeed;
  vec3 base;
  base.x = position.x * uSpreadX + sin(t * (0.42 + aWarm * 0.28) + aPhase * 25.13) * 0.50 * uSpreadX;
  base.y = position.y + sin(t * (0.56 + aPhase * 0.34) + aWarm * 21.4) * 0.20;
  base.z = position.z + cos(t * (0.34 + aWarm * 0.25) + aPhase * 19.7) * 0.42;
  vec2 pd = base.xz - uPointerXZ;
  float d = length(pd);
  float push = (1.0 - smoothstep(0.15, 1.05, d)) * uScatter;
  vec2 nd = pd / max(d, 0.001);
  base.xz += nd * push * 0.95;
  base.y += push * 0.32;
  float blink = 0.45 + 0.55 * (0.5 + 0.5 * sin(t * (1.1 + aPhase * 0.9) + aWarm * 6.2831853));
  vAlpha = blink * uBright * 0.85;
  vWarm = aWarm;
  vec4 mv = modelViewMatrix * vec4(base, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uPixelRatio * max(1.5, aSize * (46.0 / max(-mv.z, 1.0)));
}
`,
      fragmentShader: /* glsl */ `
varying float vAlpha;
varying float vWarm;
void main() {
  float r = length(gl_PointCoord - vec2(0.5)) * 2.0;
  float a = smoothstep(1.0, 0.0, r);
  a = a * a * a;
  vec3 col = mix(vec3(0.95, 0.88, 0.66), vec3(0.86, 0.95, 0.74), vWarm * 0.55);
  gl_FragColor = vec4(col, a * vAlpha);
}
`,
    }),
  );
  const fireflies = new THREE.Points(fireflyGeo, fireflyMat);
  fireflies.frustumCulled = false;
  scene.add(fireflies);

  let elapsed = 0;
  let intro = 0;
  let entered = false;
  let presses = 0;
  let moves = 0;
  let wheels = 0;

  let baseCamZ = BASE_CAM_Z;
  let baseCamY = LOOK_Y + CAM_PITCH_TAN * BASE_CAM_Z;
  let spread = 1;

  let pointerNx = 0;
  let pointerNy = 0;
  let pointerActive = false;
  let pointerSpeed = 0;
  let lastRawNx = 0;
  let lastRawNy = 0;
  let lastMoveElapsed = -10;
  let lastRayNx = 0;
  let lastRayNy = 0;
  let raycastCount = 0;

  let internalHovered = null;
  let domHovered = null;

  let parX = 0;
  let parY = 0;
  let wakeStrength = 0;
  let scatter = 0;
  let starBoost = 0;
  let pointerWaterX = 0;
  let pointerWaterZ = 0;
  let airX = 0;
  let airY = 0;

  const rings = Array.from({ length: MAX_RINGS }, () => ({ x: 0, z: 0, age: -1, strength: 0 }));

  let lastReduced = null;

  const _ndc = new THREE.Vector2();
  const _pv = new THREE.Vector3();
  const raycaster = new THREE.Raycaster();

  function applyCounts(reduced) {
    starGeo.setDrawRange(0, STAR_COUNTS[quality]);
    let ff = FIREFLY_COUNTS[quality];
    if (reduced) ff = Math.max(1, Math.floor(ff * 0.25));
    fireflyGeo.setDrawRange(0, ff);
    lastReduced = reduced;
  }

  function syncLayout() {
    const aspect = width / height;
    const extraZ = clamp(1.15 - aspect, 0, 0.72) * 4.2;
    baseCamZ = BASE_CAM_Z + extraZ;
    baseCamY = LOOK_Y + CAM_PITCH_TAN * baseCamZ;
    const halfW = Math.tan((FOV * 0.5 * Math.PI) / 180) * aspect * baseCamZ;
    spread = Math.min(1, Math.max(0.18, (halfW * 0.88 - 0.32) / 5.25));
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    camera.position.set(0, baseCamY, baseCamZ);
    camera.lookAt(0, LOOK_Y, 0);
    camera.updateMatrixWorld();
    fireflyMat.uniforms.uSpreadX.value = spread;
  }

  function effectiveHovered() {
    return domHovered ?? internalHovered ?? null;
  }

  function pickHoverId(nx, ny) {
    _ndc.set(nx, ny);
    raycaster.setFromCamera(_ndc, camera);
    const hits = raycaster.intersectObjects(pickMeshes, false);
    if (hits.length > 0) {
      const id = hits[0].object.userData.stopId;
      if (id) return id;
    }
    return null;
  }

  function dropRing(x, z, strength) {
    let target = rings[0];
    let bestAge = -1;
    for (let i = 0; i < MAX_RINGS; i++) {
      const r = rings[i];
      if (r.age < 0) {
        target = r;
        bestAge = -1;
        break;
      }
      if (r.age > bestAge) {
        bestAge = r.age;
        target = r;
      }
    }
    target.x = x;
    target.z = z;
    target.age = 0;
    target.strength = strength;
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
    fireflyMat.uniforms.uPixelRatio.value = dpr;
    syncLayout();
    applyCounts(isReduced());
    update(0, 0);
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
    const cx = Number.isFinite(nx) ? clamp(nx, -1.5, 1.5) : 0;
    const cy = Number.isFinite(ny) ? clamp(ny, -1.5, 1.5) : 0;
    pointerNx = cx;
    pointerNy = cy;
    pointerActive = true;
    const speed = Math.hypot(Number(vx) || 0, Number(vy) || 0);
    if (speed > pointerSpeed) pointerSpeed = speed;

    const rawDx = Math.abs(cx - lastRawNx);
    const rawDy = Math.abs(cy - lastRawNy);
    if (rawDx + rawDy > 0.0008) {
      lastRawNx = cx;
      lastRawNy = cy;
      lastMoveElapsed = elapsed;
    }

    raycastCount += 1;
    const fresh = elapsed - lastMoveElapsed < 0.45 || raycastCount === 1;
    const movedFromRay = Math.hypot(cx - lastRayNx, cy - lastRayNy);
    if (fresh && (raycastCount % 2 === 0 || movedFromRay > 0.01)) {
      internalHovered = pickHoverId(cx, cy);
      lastRayNx = cx;
      lastRayNy = cy;
    }
  }

  function pointerLeave() {
    pointerActive = false;
    pointerSpeed = 0;
    internalHovered = null;
  }

  function pointerPress(nx, ny) {
    presses += 1;
    const cx = clamp(Number.isFinite(nx) ? nx : 0, -1.5, 1.5);
    const cy = clamp(Number.isFinite(ny) ? ny : 0, -1.5, 1.5);
    const hit = pickHoverId(cx, cy);
    if (hit) return hit;
    const origin = raycaster.ray.origin;
    const dir = raycaster.ray.direction;
    const reduced = isReduced();
    if (dir.y < -1e-4) {
      const tw = -origin.y / dir.y;
      if (tw > 0 && tw < 160) {
        const x = clamp(origin.x + dir.x * tw, -20, 20);
        const z = clamp(origin.z + dir.z * tw, -16, 8);
        dropRing(x, z, reduced ? 0.62 : 1.0);
      }
    }
    return undefined;
  }

  function wheel(_delta, _nx, _ny) {
    wheels += 1;
  }

  function setHovered(id) {
    domHovered = typeof id === 'string' && STOPS.some((stop) => stop.id === id) ? id : null;
  }

  function getHovered() {
    return effectiveHovered();
  }

  function portalPosition(id) {
    for (let i = 0; i < lanterns.length; i++) {
      const L = lanterns[i];
      if (L.stop.id === id) {
        camera.updateMatrixWorld();
        _pv.copy(L.group.position).project(camera);
        return {
          x: (_pv.x * 0.5 + 0.5) * width,
          y: (-_pv.y * 0.5 + 0.5) * height,
        };
      }
    }
    return null;
  }

  function diagnostics() {
    return {
      id: 'hub',
      presses,
      moves,
      wheels,
      hovered: effectiveHovered(),
      lanterns: STOPS.length,
      reduced: isReduced(),
      quality,
    };
  }

  function update(dtArg, elapsedArg) {
    const dt = clamp(Number.isFinite(dtArg) ? dtArg : 0, 0, 0.05);
    elapsed = Number.isFinite(elapsedArg) ? elapsedArg : elapsed + dt;
    const reduced = isReduced();
    if (reduced !== lastReduced) applyCounts(reduced);
    const motion = reduced ? 0.5 : 1;
    const tAmb = elapsed * motion;

    intro = damp(intro, entered ? 1 : 0, 2.4, dt);

    // --- camera: breathing bob + pointer parallax (off when reduced) ---
    const parTargetX = pointerActive && !reduced ? pointerNx * 0.05 : 0;
    const parTargetY = pointerActive && !reduced ? pointerNy * 0.03 : 0;
    parX = damp(parX, parTargetX, 2, dt);
    parY = damp(parY, parTargetY, 2, dt);
    const bob = reduced ? 0 : Math.sin(tAmb * (TAU / 7)) * 0.05;
    camera.position.set(parX, baseCamY + bob + parY, baseCamZ);
    camera.lookAt(0, LOOK_Y, 0);
    camera.updateMatrixWorld();

    // --- pointer rays ---
    _ndc.set(pointerNx, pointerNy);
    raycaster.setFromCamera(_ndc, camera);
    const origin = raycaster.ray.origin;
    const dir = raycaster.ray.direction;
    let onWater = false;
    if (dir.y < -1e-4) {
      const tw = -origin.y / dir.y;
      if (tw > 0) {
        pointerWaterX = clamp(origin.x + dir.x * tw, -20, 20);
        pointerWaterZ = clamp(origin.z + dir.z * tw, -16, 8);
        onWater = pointerActive;
      }
    }
    let airValid = false;
    if (dir.z < -1e-4) {
      const tz = -origin.z / dir.z;
      if (tz > 0) {
        airX = origin.x + dir.x * tz;
        airY = origin.y + dir.y * tz;
        airValid = true;
      }
    }

    const pointerOnWater = pointerActive && onWater;
    const wakeTarget = pointerOnWater
      ? (0.5 + clamp(pointerSpeed * 0.3, 0, 0.5)) * (reduced ? 0.4 : 1)
      : 0;
    wakeStrength = damp(wakeStrength, wakeTarget, 2.2, dt);
    pointerSpeed = damp(pointerSpeed, 0, 4, dt);
    scatter = damp(scatter, pointerOnWater && !reduced ? 1 : 0, 1.6, dt);

    // --- sky / stars / mist uniforms ---
    auroraMat.uniforms.uOpacity.value = 0.9 * (0.78 + 0.22 * intro);
    aurora.position.x = Math.sin(tAmb * 0.035) * 3.2 + Math.sin(tAmb * 0.013 + 1.2) * 2.4;

    _pv.set(pointerNx, pointerNy, 0.5).unproject(camera).sub(camera.position).normalize();
    starMat.uniforms.uTime.value = elapsed;
    starMat.uniforms.uTwinkle.value = reduced ? 0.45 : 1;
    starMat.uniforms.uBright.value = 0.75 + 0.25 * intro;
    starBoost = damp(starBoost, pointerActive ? 1 : 0, 1.5, dt);
    starMat.uniforms.uPointerBoost.value = starBoost * (reduced ? 0.35 : 1);
    starMat.uniforms.uPointerDir.value.copy(_pv);
    stars.rotation.y = tAmb * 0.0007;

    mistFar.mat.uniforms.uTime.value = elapsed;
    mistFar.mat.uniforms.uMotion.value = motion;
    mistFar.mat.uniforms.uOpacity.value = 1.45 * (0.72 + 0.28 * intro);
    mistNear.mat.uniforms.uTime.value = elapsed;
    mistNear.mat.uniforms.uMotion.value = motion;
    mistNear.mat.uniforms.uOpacity.value = 0.68 * (0.72 + 0.28 * intro);

    // --- water uniforms ---
    const wu = waterMat.uniforms;
    wu.uTime.value = elapsed;
    wu.uMotion.value = motion;
    wu.uReduced.value = reduced ? 1 : 0;
    wu.uWakePos.value.set(pointerWaterX, pointerWaterZ);
    wu.uWake.value = wakeStrength;
    const ringLife = reduced ? 3.4 : RING_LIFE;
    let anyRing = 0;
    for (let i = 0; i < MAX_RINGS; i++) {
      const r = rings[i];
      if (r.age >= 0) {
        r.age += dt;
        if (r.age > ringLife) {
          r.age = -1;
          ringUniforms[i].set(0, 0, -1, 0);
        } else {
          ringUniforms[i].set(r.x, r.z, r.age, r.strength);
          anyRing = 1;
        }
      }
    }
    wu.uRingActive.value = anyRing;

    // --- fireflies ---
    const fu = fireflyMat.uniforms;
    fu.uTime.value = elapsed;
    fu.uSpeed.value = motion;
    fu.uBright.value = 0.35 + 0.65 * intro;
    fu.uPointerXZ.value.set(pointerWaterX, pointerWaterZ);
    fu.uScatter.value = scatter;

    // --- lanterns ---
    const eff = effectiveHovered();
    for (let i = 0; i < lanterns.length; i++) {
      const L = lanterns[i];
      const slot = L.slot;
      L.hover = damp(L.hover, eff === L.stop.id ? 1 : 0, 5.5, dt);

      let near = 0;
      let dx = 0;
      let dy = 0;
      if (airValid && pointerActive) {
        dx = airX - slot.x * spread;
        dy = airY - 0.9;
        const dist = Math.hypot(dx, dy * 0.9);
        near = clamp((2.0 - dist) / 1.4, 0, 1);
        near = near * near * (3 - 2 * near);
      }
      L.near = damp(L.near, near, 4, dt);

      const bobY = Math.sin(tAmb * 0.6 + slot.phase) * 0.05;
      const driftX = Math.sin(tAmb * 0.21 + slot.phase * 0.7) * 0.12;
      const yaw = Math.sin(tAmb * 0.25 + slot.phase * 1.3) * 0.32;

      const leanAmt = reduced ? 0 : L.near;
      const tOffX = clamp(dx, -2.0, 2.0) * 0.19 * leanAmt;
      const tRotZ = -clamp(dx, -2.0, 2.0) * 0.19 * leanAmt;
      const tRotX = clamp(dy, -2.0, 2.0) * 0.13 * leanAmt;
      L.vOff += ((tOffX - L.offX) * 6.6 - L.vOff * 3.3) * dt;
      L.offX += L.vOff * dt;
      L.vRotZ += ((tRotZ - L.rotZ) * 6.6 - L.vRotZ * 3.3) * dt;
      L.rotZ += L.vRotZ * dt;
      L.vRotX += ((tRotX - L.rotX) * 6.6 - L.vRotX * 3.3) * dt;
      L.rotX += L.vRotX * dt;

      const px = slot.x * spread + driftX + L.offX;
      L.group.position.set(px, 0.9 + bobY, slot.z);
      L.group.rotation.set(L.rotX, yaw + L.rotZ * 0.55, L.rotZ);
      L.group.scale.setScalar(slot.scale * (1 + 0.055 * L.hover));

      const nearLift = L.near * (reduced ? 0.16 : 0.08);
      L.outerMat.opacity = (0.34 + 0.24 * L.hover + 0.04 * L.near) * intro;
      L.innerMat.opacity = (0.34 + 0.18 * L.hover) * intro;
      L.bodyMat.uniforms.uBright.value = (0.80 + 0.20 * intro) * (1 + 0.32 * L.hover + nearLift);
      L.outerSprite.scale.setScalar(2.0 * (1 + 0.26 * L.hover + 0.08 * L.near));
      L.innerSprite.scale.setScalar(0.72 * (1 + 0.16 * L.hover));

      L.streak.position.x = px;
      L.streakMat.uniforms.uTime.value = elapsed;
      L.streakMat.uniforms.uMotion.value = motion;
      L.streakMat.uniforms.uBright.value = (0.82 + 0.18 * intro) * (1 + 0.85 * L.hover + 0.3 * L.near);
    }
  }

  function dispose() {
    for (const resource of disposables) {
      if (resource && typeof resource.dispose === 'function') {
        resource.dispose();
      }
    }
    disposables.clear();
    pickMeshes.length = 0;
    lanterns.length = 0;
  }

  // resize() primes positions/matrices so picking and portalPosition work before frame 1.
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
    palette: { hue: HUB.hue, veil: HUB.veil },
    portalPosition,
    setHovered,
    getHovered,
  };
}
