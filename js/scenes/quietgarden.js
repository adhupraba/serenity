import * as THREE from 'three';
import { clamp, lerp, damp, smoothstep, TAU } from '../util/math.js';
import { createCanvasTexture } from '../util/shaders.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const BED_W = 12;
const BED_D = 8;
const TRAIL_LIFE = 20;
const MAX_SEGMENTS = 520;
const FOV = 36;
const STONE_COUNT = 6;

const TRAIL_SIZES = [384, 576, 768];
const DUST_COUNTS = [44, 78, 116];
const FALL_COUNTS = [6, 10, 14];
const CANOPY_CARDS = 96;
const SAND_LEAF_COUNT = 8;
const PUFF_COUNT = 6;

const BG_COLOR = '#F1E5D2';
const FOG_COLOR = '#F0E3CF';

// ---------------------------------------------------------------------------
// Small pure helpers
// ---------------------------------------------------------------------------

function easeTo(cur, target, lambda, dt) {
  if (dt <= 0) return cur;
  const v = damp(cur, target, lambda, dt);
  return Math.abs(v - target) < 0.0008 ? target : v;
}

function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function hexToLinear(hex) {
  const v = Number.parseInt(String(hex).replace('#', ''), 16);
  return [
    srgbToLinear(((v >> 16) & 255) / 255),
    srgbToLinear(((v >> 8) & 255) / 255),
    srgbToLinear((v & 255) / 255),
  ];
}

function hash01(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function inBed(x, z, margin = 0.08) {
  return Math.abs(x) <= BED_W / 2 - margin && Math.abs(z) <= BED_D / 2 - margin;
}

// Textures are authored in display sRGB and stored pre-linearised, so the
// software rasteriser never pays for hardware sRGB decode per sample.
const LIN_LUT = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  LIN_LUT[i] = Math.round(srgbToLinear(i / 255) * 255);
}

function createLinearTexture(W, H, draw) {
  const texture = createCanvasTexture(THREE, W, H, draw, { srgb: false });
  const ctx = texture.image.getContext('2d');
  const img = ctx.getImageData(0, 0, W, H);
  const data = img.data;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = LIN_LUT[data[i]];
    data[i + 1] = LIN_LUT[data[i + 1]];
    data[i + 2] = LIN_LUT[data[i + 2]];
  }
  ctx.putImageData(img, 0, 0);
  texture.needsUpdate = true;
  return texture;
}

// ---------------------------------------------------------------------------
// Layout (used by both baked sand texture and 3D objects)
// ---------------------------------------------------------------------------

const STONE_SPECS = [
  { group: 0, x: -2.60, y: 0.00, z: 0.40, r: 0.84, h: 0.62, sx: 1.12, sz: 0.92, yaw: 0.45, tone: '#bdb5aa', seed: 0.7 },
  { group: 0, x: -2.74, y: 0.47, z: 0.30, r: 0.56, h: 0.44, sx: 1.02, sz: 0.90, yaw: -0.35, tone: '#aca49a', seed: 1.9 },
  { group: 0, x: -2.52, y: 0.75, z: 0.44, r: 0.34, h: 0.30, sx: 1.05, sz: 0.95, yaw: 0.85, tone: '#c3bbb0', seed: 2.6 },
  { group: 1, x: 2.90, y: 0.00, z: 1.90, r: 0.66, h: 0.50, sx: 1.20, sz: 0.90, yaw: -0.55, tone: '#b3aba1', seed: 3.4 },
  { group: 1, x: 3.12, y: 0.37, z: 1.78, r: 0.38, h: 0.30, sx: 1.05, sz: 0.92, yaw: 0.25, tone: '#bfb7ac', seed: 4.1 },
  { group: 2, x: 1.20, y: 0.00, z: -2.20, r: 0.58, h: 0.42, sx: 1.26, sz: 0.86, yaw: 0.92, tone: '#a59e94', seed: 5.3 },
];

// Ring radii and phase offsets for the raked rings around each stone group.
const RING_GROUPS = [
  { x: -2.60, z: 0.40, R: 1.58, off: 0.05 },
  { x: 2.90, z: 1.90, R: 1.22, off: 0.14 },
  { x: 1.20, z: -2.20, R: 1.00, off: 0.22 },
];

const MOSS_SPECS = [
  { x: -4.55, z: -3.05, r: 1.06, h: 0.30, sx: 1.0, sz: 0.82, tone: '#959f84', seed: 0.4 },
  { x: -3.72, z: -2.62, r: 0.62, h: 0.19, sx: 1.1, sz: 0.9, tone: '#9ea88c', seed: 1.7 },
  { x: -5.18, z: -2.38, r: 0.52, h: 0.17, sx: 0.95, sz: 1.05, tone: '#8f997d', seed: 2.3 },
  { x: 5.30, z: -3.32, r: 0.56, h: 0.18, sx: 1.05, sz: 0.85, tone: '#8d987c', seed: 2.9 },
  { x: -5.22, z: 3.30, r: 0.56, h: 0.17, sx: 1.1, sz: 0.86, tone: '#a2ab91', seed: 3.8 },
  { x: 5.18, z: 3.00, r: 0.74, h: 0.22, sx: 1.0, sz: 0.86, tone: '#97a186', seed: 4.6 },
  { x: 4.56, z: 3.36, r: 0.44, h: 0.15, sx: 1.1, sz: 0.9, tone: '#89947a', seed: 4.9 },
  { x: -4.38, z: 2.42, r: 0.46, h: 0.15, sx: 1.0, sz: 1.1, tone: '#8c967d', seed: 5.5 },
  { x: 0.05, z: -3.38, r: 0.42, h: 0.14, sx: 1.15, sz: 0.85, tone: '#9da78d', seed: 6.2 },
  { x: -1.18, z: 3.36, r: 0.38, h: 0.13, sx: 1.1, sz: 0.9, tone: '#8f9a7f', seed: 7.4 },
];

// Maple canopy clusters (world space anchor + radius) and branch tips.
const CLUSTER_SPECS = [
  { x: -4.05, y: 3.34, z: -2.86, r: 0.92, n: 20, phase: 0.3 },
  { x: -3.12, y: 3.42, z: -3.14, r: 0.82, n: 17, phase: 1.4 },
  { x: -3.04, y: 2.98, z: -2.40, r: 0.78, n: 17, phase: 2.5 },
  { x: -4.98, y: 3.00, z: -2.10, r: 0.70, n: 14, phase: 3.6 },
  { x: -4.60, y: 3.52, z: -3.28, r: 0.70, n: 14, phase: 4.7 },
  { x: -3.56, y: 2.74, z: -1.78, r: 0.64, n: 14, phase: 5.5 },
];

const TRUNK_SEGMENTS = [
  [-4.55, -0.06, -3.05, -4.50, 1.05, -3.02, 0.17, 0.13],
  [-4.50, 1.05, -3.02, -4.26, 2.05, -2.92, 0.13, 0.095],
  [-4.26, 2.05, -2.92, -4.05, 2.88, -2.85, 0.095, 0.055],
  [-4.28, 1.86, -2.95, -3.14, 2.88, -2.50, 0.070, 0.028],
  [-4.34, 1.98, -2.95, -4.98, 2.82, -2.14, 0.064, 0.026],
  [-4.16, 2.46, -2.88, -3.12, 3.36, -3.18, 0.054, 0.022],
  [-4.22, 2.58, -2.88, -4.62, 3.40, -3.26, 0.050, 0.022],
  [-4.22, 2.32, -2.86, -3.58, 2.70, -1.82, 0.048, 0.020],
  [-4.06, 2.82, -2.86, -4.06, 3.08, -2.86, 0.050, 0.022],
];

const LEAF_TINTS = ['#c97a5b', '#bd6a50', '#d18a66', '#b2604a', '#cd8260', '#b96f55', '#c48262'];
const SAND_LEAF_TINTS = ['#b9755a', '#ab654e', '#c18764', '#a05e4a', '#bd805f'];

// ---------------------------------------------------------------------------
// Procedural canvas textures
// ---------------------------------------------------------------------------

function drawSandTexture(ctx, W, H) {
  const img = ctx.createImageData(W, H);
  const data = img.data;
  const K = TAU / 0.30;
  for (let py = 0; py < H; py++) {
    const wz = ((py + 0.5) / H - 0.5) * BED_D;
    for (let px = 0; px < W; px++) {
      const wx = ((px + 0.5) / W - 0.5) * BED_W;

      // Rake height field: parallel lines along x, concentric rings near groups.
      let phase = wz + 0.10 * Math.sin(wx * 0.55 + 0.4) + 0.03 * Math.sin(wx * 1.3);
      for (let g = 0; g < RING_GROUPS.length; g++) {
        const G = RING_GROUPS[g];
        const dx = wx - G.x;
        const dz = wz - G.z;
        const r = Math.sqrt(dx * dx + dz * dz);
        if (r < G.R + 0.5) {
          const w = smoothstep(G.R + 0.5, G.R - 0.02, r);
          phase = phase * (1 - w) + (r + G.off) * w;
        }
      }
      const c = Math.cos(phase * K);
      const shade = c * 8.5 + Math.max(0, c - 0.2) * 8.5 - Math.max(0, -c - 0.15) * 4.5;

      // Warm low-frequency tonal drift.
      const tone = 0.5 + 0.5 * Math.sin(wx * 0.5 + wz * 0.33 + Math.sin(wz * 0.5 + 1.0) * 0.7);
      const grain = (hash01(px + 0.37, py + 0.71) - 0.5) * 5.5 + (hash01(px * 0.31, py * 0.31) - 0.5) * 4.0;

      let r = 235 + (tone - 0.5) * 8 + shade * 1.0 + grain;
      let g = 224 + (tone - 0.5) * 7 + shade * 0.97 + grain;
      let b = 203 + (tone - 0.5) * 6 + shade * 0.90 + grain;

      // Sun-warm gradient across the bed (back-left a touch brighter).
      const sun = 1 + 0.035 * ((-wx - wz * 0.55) / 8);
      r *= sun; g *= sun; b *= sun;

      // Mossy earth tint beneath moss patches.
      for (let m = 0; m < MOSS_SPECS.length; m++) {
        const M = MOSS_SPECS[m];
        const dx = wx - M.x;
        const dz = wz - M.z;
        const d = Math.sqrt(dx * dx + dz * dz);
        if (d < M.r * 1.3) {
          const w = smoothstep(M.r * 1.3, M.r * 0.5, d) * 0.5;
          r = lerp(r, 138, w);
          g = lerp(g, 146, w);
          b = lerp(b, 108, w);
        }
      }

      // Soft contact shading around every stone.
      let ao = 0;
      for (let s = 0; s < STONE_SPECS.length; s++) {
        const S = STONE_SPECS[s];
        const dx = wx - S.x;
        const dz = wz - S.z;
        const d = Math.sqrt(dx * dx + dz * dz);
        const rad = S.r * Math.max(S.sx, S.sz);
        if (d < rad * 2.2) {
          const w = 1 - smoothstep(rad * 0.75, rad * 1.95, d);
          if (w > ao) ao = w;
        }
      }

      // Baked soft directional shadows for the stone groups and the maple.
      let cast = 0;
      for (let g = 0; g < RING_GROUPS.length; g++) {
        const G = RING_GROUPS[g];
        const ex2 = (wx - (G.x + 0.42)) / (G.R * 1.32);
        const ez2 = (wz - (G.z - 0.30)) / (G.R * 0.92);
        const dd = Math.sqrt(ex2 * ex2 + ez2 * ez2);
        if (dd < 1) {
          const w = 1 - smoothstep(0.3, 1.0, dd);
          if (w > cast) cast = w;
        }
      }
      {
        const ex2 = (wx + 2.95) / 2.95;
        const ez2 = (wz + 3.15) / 1.95;
        const dd = Math.sqrt(ex2 * ex2 + ez2 * ez2);
        if (dd < 1) {
          const w = (1 - smoothstep(0.2, 1.0, dd)) * 0.9;
          if (w > cast) cast = w;
        }
      }

      // Soft shadow inward from the wooden border.
      const ex = Math.min(wx + BED_W / 2, BED_W / 2 - wx);
      const ez = Math.min(wz + BED_D / 2, BED_D / 2 - wz);
      const edge = 1 - smoothstep(0, 0.5, Math.min(ex, ez));

      const dark = (1 - ao * 0.30) * (1 - cast * 0.16) * (1 - edge * 0.20);
      const idx = (py * W + px) * 4;
      data[idx] = clamp(r * dark, 0, 255);
      data[idx + 1] = clamp(g * dark, 0, 255);
      data[idx + 2] = clamp(b * dark, 0, 255);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

function drawStoneTexture(ctx, W, H) {
  ctx.fillStyle = '#e4dfd6';
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 46; i++) {
    const x = hash01(i, 1.3) * W;
    const y = hash01(i, 2.7) * H;
    const r = 10 + hash01(i, 4.1) * 26;
    const light = hash01(i, 6.2) > 0.5;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, light ? 'rgba(255,252,244,0.22)' : 'rgba(96,86,74,0.16)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  }
  for (let i = 0; i < 900; i++) {
    const x = hash01(i, 8.3) * W;
    const y = hash01(i, 9.1) * H;
    const light = hash01(i, 10.7) > 0.5;
    ctx.fillStyle = light ? 'rgba(255,250,240,0.14)' : 'rgba(88,78,66,0.12)';
    ctx.fillRect(x, y, 1.3, 1.3);
  }
}

function drawMossTexture(ctx, W, H) {
  ctx.fillStyle = '#e2e6d4';
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 70; i++) {
    const x = hash01(i, 11.3) * W;
    const y = hash01(i, 12.7) * H;
    const r = 8 + hash01(i, 13.1) * 18;
    const light = hash01(i, 14.4) > 0.48;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, light ? 'rgba(255,255,240,0.16)' : 'rgba(84,100,66,0.13)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  }
  for (let i = 0; i < 420; i++) {
    const x = hash01(i, 12.1) * W;
    const y = hash01(i, 13.9) * H;
    const r = 0.9 + hash01(i, 15.2) * 2.2;
    const light = hash01(i, 16.4) > 0.48;
    ctx.fillStyle = light ? 'rgba(255,255,236,0.14)' : 'rgba(72,88,56,0.12)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  }
}

function drawWoodTexture(ctx, W, H) {
  ctx.fillStyle = '#e0c6a8';
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 70; i++) {
    const y0 = hash01(i, 20.1) * H;
    const amp = 0.6 + hash01(i, 21.3) * 1.6;
    const dark = hash01(i, 22.7) > 0.45;
    ctx.strokeStyle = dark ? 'rgba(96,68,44,0.20)' : 'rgba(255,238,210,0.18)';
    ctx.lineWidth = 0.7 + hash01(i, 23.9) * 1.4;
    ctx.beginPath();
    for (let x = 0; x <= W; x += 16) {
      const y = y0 + Math.sin(x * 0.035 + i * 1.7) * amp;
      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  for (let k = 0; k < 2; k++) {
    const kx = (k === 0 ? 0.28 : 0.74) * W;
    const ky = (k === 0 ? 0.42 : 0.66) * H;
    const g = ctx.createRadialGradient(kx, ky, 0, kx, ky, 7);
    g.addColorStop(0, 'rgba(88,60,38,0.30)');
    g.addColorStop(1, 'rgba(88,60,38,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(kx, ky, 7, 0, TAU);
    ctx.fill();
  }
}

function drawLeafTexture(ctx, W, H) {
  ctx.clearRect(0, 0, W, H);
  const blob = (cx, cy, rx, ry, rot, a) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.scale(rx, ry);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, `rgba(255,255,255,${a})`);
    g.addColorStop(0.52, `rgba(255,255,255,${a * 0.86})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, TAU);
    ctx.fill();
    ctx.restore();
  };
  blob(32, 33, 20, 16.5, 0.35, 0.95);
  blob(23, 28, 12.5, 10, -0.5, 0.82);
  blob(42, 29, 12, 9.5, 0.75, 0.82);
  blob(34, 43, 10, 8, 0.1, 0.72);
  blob(25, 40, 8, 6.5, 0.6, 0.62);
}

function drawCloudShadowTexture(ctx, W, H) {
  ctx.clearRect(0, 0, W, H);
  const blob = (cx, cy, rx, ry, a) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(rx, ry);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, `rgba(255,255,255,${a})`);
    g.addColorStop(0.5, `rgba(255,255,255,${a * 0.55})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, TAU);
    ctx.fill();
    ctx.restore();
  };
  blob(W * 0.40, H * 0.52, W * 0.26, H * 0.30, 0.55);
  blob(W * 0.55, H * 0.46, W * 0.24, H * 0.32, 0.48);
  blob(W * 0.66, H * 0.56, W * 0.18, H * 0.24, 0.42);
  blob(W * 0.28, H * 0.58, W * 0.16, H * 0.22, 0.36);
}

function drawWallTexture(ctx, W, H) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#f3e9da');
  g.addColorStop(0.42, '#efe2ce');
  g.addColorStop(0.64, '#ecdfca');
  g.addColorStop(1, '#eadcc7');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  // Warm sunlight wash from the left.
  const sun = ctx.createRadialGradient(W * 0.26, H * 0.72, 0, W * 0.26, H * 0.72, W * 0.55);
  sun.addColorStop(0, 'rgba(250,224,188,0.55)');
  sun.addColorStop(0.6, 'rgba(246,220,186,0.2)');
  sun.addColorStop(1, 'rgba(246,220,186,0)');
  ctx.fillStyle = sun;
  ctx.fillRect(0, 0, W, H);
  // Soft mist band near the base of the wall.
  for (let i = 0; i < 26; i++) {
    const fx = (i * 0.6180339887) % 1;
    const cy = H * (0.8 + 0.05 * Math.sin(i * 2.3));
    const rx = 40 + 34 * (0.5 + 0.5 * Math.sin(i * 1.7 + 0.4));
    const ry = 10 + 7 * (0.5 + 0.5 * Math.sin(i * 3.1 + 1.2));
    const alpha = 0.10 + 0.09 * (0.5 + 0.5 * Math.sin(i * 4.1 + 0.8));
    ctx.save();
    ctx.translate(fx * W, cy);
    ctx.scale(rx, ry);
    const mg = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    mg.addColorStop(0, `rgba(255,248,236,${alpha})`);
    mg.addColorStop(0.55, `rgba(255,248,236,${alpha * 0.5})`);
    mg.addColorStop(1, 'rgba(255,248,236,0)');
    ctx.fillStyle = mg;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
  // Soft plaster blotches.
  for (let i = 0; i < 28; i++) {
    const x = hash01(i, 31.1) * W;
    const y = hash01(i, 32.7) * H;
    const r = 22 + hash01(i, 33.9) * 58;
    const light = hash01(i, 35.2) > 0.5;
    const bg = ctx.createRadialGradient(x, y, 0, x, y, r);
    bg.addColorStop(0, light ? 'rgba(255,248,238,0.14)' : 'rgba(160,132,100,0.10)');
    bg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  }
}

function drawGroundTexture(ctx, W, H) {
  const g = ctx.createRadialGradient(W * 0.5, H * 0.5, W * 0.05, W * 0.5, H * 0.5, W * 0.58);
  g.addColorStop(0, '#dfcfb6');
  g.addColorStop(0.45, '#e3d4bc');
  g.addColorStop(0.8, '#eadcc7');
  g.addColorStop(1, '#f0e5d5');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 240; i++) {
    const x = hash01(i, 41.3) * W;
    const y = hash01(i, 42.9) * H;
    const r = 1 + hash01(i, 44.1) * 2.2;
    const light = hash01(i, 45.7) > 0.5;
    ctx.fillStyle = light ? 'rgba(255,248,234,0.16)' : 'rgba(138,116,88,0.10)';
    ctx.fillRect(x, y, r, r);
  }
}

// ---------------------------------------------------------------------------
// Procedural geometry helpers
// ---------------------------------------------------------------------------

function makeStoneGeometry(radius, height, seed) {
  const pts = [];
  const N = 14;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const s = Math.pow(Math.max(0, Math.sin(Math.PI * t)), 0.52);
    const wobble = 1 + 0.045 * Math.sin(t * 9.0 + seed * 3.1) + 0.02 * Math.sin(t * 17.0 + seed);
    const rr = Math.max(0.0001, radius * s * wobble);
    pts.push(new THREE.Vector2(rr, height * t));
  }
  return new THREE.LatheGeometry(pts, 22);
}

function makeMossGeometry(seed) {
  const g = new THREE.SphereGeometry(1, 18, 8, 0, TAU, 0, Math.PI / 2);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ang = Math.atan2(z, x);
    const bump = 1 + 0.08 * Math.sin(ang * 3 + seed) + 0.05 * Math.sin(ang * 5 + y * 4 + seed * 2);
    const lift = 0.92 + 0.08 * Math.sin(ang * 2 + seed);
    pos.setXYZ(i, x * bump, y * lift, z * bump);
  }
  g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------------------
// Shaders (custom, built in linear color space and converted at output)
// ---------------------------------------------------------------------------

const CANOPY_VS = /* glsl */ `
attribute vec3 aAnchor;
attribute float aPhase;
attribute vec3 aTint;
uniform float uMotionTime;
uniform float uAmp;
uniform float uWake;
uniform float uPointerOn;
uniform vec2 uPointer;
varying vec2 vUv;
varying vec3 vTint;
varying float vGlow;
void main() {
  vUv = uv;
  vTint = aTint;
  vec4 wp = instanceMatrix * vec4(position, 1.0);
  float t = uMotionTime;
  float ph = aPhase;
  vec3 sway = vec3(
    sin(t * 0.62 + aAnchor.x * 0.8 + aAnchor.z * 0.6) * 0.085 + sin(t * 1.13 + ph * 1.7) * 0.018,
    sin(t * 0.83 + ph * 1.3) * 0.030,
    cos(t * 0.54 + aAnchor.x * 0.5 - aAnchor.z * 0.7) * 0.065
  );
  float d = distance(aAnchor.xz, uPointer);
  float prox = uPointerOn * (1.0 - smoothstep(0.15, 1.5, d));
  float rustle = prox * uWake;
  sway.x += rustle * sin(t * 6.1 + ph * 4.0) * 0.075 * uAmp;
  sway.z += rustle * cos(t * 5.4 + ph * 3.1) * 0.060 * uAmp;
  sway.y += rustle * sin(t * 7.0 + ph * 2.2) * 0.030 * uAmp;
  sway *= uAmp;
  wp.xyz += sway;
  wp.y += rustle * sin(t * 5.6 + ph) * 0.02 * uAmp;
  vGlow = prox * 0.22 + 0.06 * sin(t * 0.9 + ph);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const CANOPY_FS = /* glsl */ `
uniform sampler2D uMap;
varying vec2 vUv;
varying vec3 vTint;
varying float vGlow;
void main() {
  vec4 tex = texture2D(uMap, vUv);
  float a = tex.a;
  if (a < 0.015) discard;
  vec3 col = vTint * (0.84 + 0.28 * tex.r) * (1.0 + vGlow);
  gl_FragColor = vec4(col, a * 0.94);
  #include <colorspace_fragment>
}
`;

const DUST_VS = /* glsl */ `
attribute float aPhase;
attribute float aSize;
uniform float uTime;
uniform float uAmp;
uniform float uWake;
uniform float uPointerOn;
uniform float uPixelRatio;
uniform vec2 uPointer;
varying float vAlpha;
void main() {
  vec3 pos = position;
  pos += vec3(
    sin(uTime * 0.24 + aPhase) * 0.5,
    sin(uTime * 0.37 + aPhase * 1.7) * 0.24,
    cos(uTime * 0.19 + aPhase * 1.3) * 0.42
  ) * uAmp;
  vec2 d = pos.xz - uPointer;
  float dl = length(d);
  float push = (1.0 - smoothstep(0.0, 2.0, dl)) * uWake * uPointerOn;
  pos.xz += (d / max(dl, 0.001)) * push * 0.55;
  pos.y += push * 0.25;
  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aSize * uPixelRatio * (135.0 / max(2.0, -mv.z));
  float tw = 0.5 + 0.5 * sin(uTime * 0.7 + aPhase * 3.0);
  vAlpha = (0.20 + 0.36 * tw) * smoothstep(0.0, 0.5, pos.y);
}
`;

const DUST_FS = /* glsl */ `
uniform vec3 uColor;
varying float vAlpha;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r = length(c);
  float a = smoothstep(0.5, 0.05, r);
  a *= a;
  gl_FragColor = vec4(uColor, a * vAlpha);
  #include <colorspace_fragment>
}
`;

const PUFF_VS = /* glsl */ `
attribute float aAlpha;
attribute float aSize;
uniform float uPixelRatio;
varying float vAlpha;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aSize * uPixelRatio * (95.0 / max(2.0, -mv.z));
  vAlpha = aAlpha;
}
`;

const PUFF_FS = /* glsl */ `
uniform vec3 uColor;
varying float vAlpha;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r = length(c);
  float a = smoothstep(0.5, 0.05, r);
  gl_FragColor = vec4(uColor, a * vAlpha);
  #include <colorspace_fragment>
}
`;

// ---------------------------------------------------------------------------
// Scene factory
// ---------------------------------------------------------------------------

export default function createQuietGarden(env) {
  const rng = typeof env.rng === 'function' ? env.rng : Math.random;
  const width0 = Math.max(1, Number(env.width) || 1);
  const height0 = Math.max(1, Number(env.height) || 1);
  const dpr0 = Math.max(1, Number(env.dpr) || 1);
  const q0 = clamp(Number.isFinite(env.quality) ? Math.round(env.quality) : 2, 0, 2);

  let width = width0;
  let height = height0;
  let dpr = dpr0;
  let quality = q0;

  let reducedOverride = null;
  const isReduced = () => (reducedOverride !== null
    ? reducedOverride
    : Boolean(env.isReducedMotion && env.isReducedMotion()));
  const coarse = Boolean(env.coarsePointer);

  // --- mutable scene state ---
  let initialized = false;
  let lastReduced = isReduced();
  let entered = false;
  let intro = 0;
  let clock = 0;
  let motionTime = 0;
  let amp = lastReduced ? 0.5 : 1;
  let speed = lastReduced ? 0.5 : 1;
  let camEnv = lastReduced ? 0 : 1;
  let wakeEnv = lastReduced ? 0 : 1;
  let trailOpacity = lastReduced ? 0.5 : 1;
  let hoverFade = 0;

  let pointerNx = 0;
  let pointerNy = 0;
  let pointerActive = false;
  let pointerWX = 0;
  let pointerWZ = 0;
  let pointerCanopyX = 0;
  let pointerCanopyZ = 0;
  let hadSand = false;
  let lastSandX = 0;
  let lastSandZ = 0;

  let presses = 0;
  let moves = 0;
  let wheels = 0;
  let chimes = 0;
  let leavesReleased = 0;
  let rakeDistance = 0;
  let lastPressTarget = null;

  let wheelTarget = 0;
  let wheelZoom = 0;

  // --- renderer-facing objects ---
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BG_COLOR);
  scene.fog = new THREE.Fog(FOG_COLOR, 14, 34);
  const camera = new THREE.PerspectiveCamera(FOV, width / height, 0.1, 140);

  const disposables = new Set();
  const track = (resource) => {
    if (resource) disposables.add(resource);
    return resource;
  };

  const raycaster = new THREE.Raycaster();
  const _ndc = new THREE.Vector2();
  const _hitWorld = { x: 0, z: 0, t: 0 };
  const _hitCanopy = { x: 0, z: 0, t: 0 };
  const _hitSand = { x: 0, z: 0, t: 0 };
  const _look = new THREE.Vector3();
  const _proj = new THREE.Vector3();
  const _projEdge = new THREE.Vector3();
  const _dummy = new THREE.Object3D();
  const _tmpColor = new THREE.Color();

  // -------------------------------------------------------------------------
  // Textures
  // -------------------------------------------------------------------------

  const sandTexture = track(createLinearTexture(512, 512, drawSandTexture));

  const stoneTexture = track(createLinearTexture(128, 128, drawStoneTexture));
  stoneTexture.wrapS = stoneTexture.wrapT = THREE.RepeatWrapping;

  const mossTexture = track(createLinearTexture(128, 128, drawMossTexture));
  mossTexture.wrapS = mossTexture.wrapT = THREE.RepeatWrapping;

  const woodTexture = track(createLinearTexture(256, 32, drawWoodTexture));
  woodTexture.wrapS = THREE.RepeatWrapping;
  woodTexture.wrapT = THREE.ClampToEdgeWrapping;

  const leafTexture = track(createLinearTexture(64, 64, drawLeafTexture));
  leafTexture.wrapS = leafTexture.wrapT = THREE.ClampToEdgeWrapping;

  const cloudShadowTexture = track(createLinearTexture(256, 128, drawCloudShadowTexture));
  const wallTexture = track(createLinearTexture(256, 256, drawWallTexture));
  const groundTexture = track(createLinearTexture(256, 256, drawGroundTexture));

  // Dynamic rake trail canvas + texture.
  const trailCanvas = document.createElement('canvas');
  const trailCtx = trailCanvas.getContext('2d');
  const trailTexture = track(new THREE.CanvasTexture(trailCanvas));
  trailTexture.colorSpace = THREE.NoColorSpace;
  trailTexture.minFilter = THREE.LinearFilter;
  trailTexture.magFilter = THREE.LinearFilter;
  trailTexture.generateMipmaps = false;
  trailTexture.wrapS = trailTexture.wrapT = THREE.ClampToEdgeWrapping;
  trailTexture.needsUpdate = true;

  function reallocTrail() {
    const w = TRAIL_SIZES[quality];
    const h = Math.round((w * BED_D) / BED_W);
    if (trailCanvas.width !== w || trailCanvas.height !== h) {
      trailCanvas.width = w;
      trailCanvas.height = h;
      trailDirty = true;
      trailHadInk = false;
      lastTrailDraw = -10;
      trailTexture.needsUpdate = true;
    }
  }

  // -------------------------------------------------------------------------
  // Lighting (2 lights: warm sun + sky/ground hemisphere)
  // -------------------------------------------------------------------------

  const hemi = new THREE.HemisphereLight(0xfff0dc, 0xb6a187, 1.45);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffe2bd, 2.05);
  sun.position.set(-7.5, 12.5, 6.5);
  sun.target.position.set(0, 0, -0.5);
  scene.add(sun);
  scene.add(sun.target);

  // -------------------------------------------------------------------------
  // Backdrop: warm wall gradient, ground, drifting mist
  // -------------------------------------------------------------------------

  const wallGeo = track(new THREE.PlaneGeometry(80, 40));
  const wallMat = track(new THREE.MeshBasicMaterial({ map: wallTexture, fog: true }));
  const wall = new THREE.Mesh(wallGeo, wallMat);
  wall.position.set(0, 12, -11);
  scene.add(wall);

  const groundGeo = track(new THREE.PlaneGeometry(80, 80));
  groundGeo.rotateX(-Math.PI / 2);
  const groundMat = track(new THREE.MeshBasicMaterial({
    map: groundTexture, fog: true,
  }));
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.position.set(0, -0.075, 0);
  scene.add(ground);

  // -------------------------------------------------------------------------
  // Sand bed + dynamic trail overlay
  // -------------------------------------------------------------------------

  const sandGeo = track(new THREE.PlaneGeometry(BED_W, BED_D));
  sandGeo.rotateX(-Math.PI / 2);
  const sandMat = track(new THREE.MeshBasicMaterial({
    map: sandTexture, color: '#f4ecde',
  }));
  const sand = new THREE.Mesh(sandGeo, sandMat);
  sand.position.y = 0;
  scene.add(sand);

  const trailGeo = track(new THREE.PlaneGeometry(BED_W, BED_D));
  trailGeo.rotateX(-Math.PI / 2);
  const trailMat = track(new THREE.MeshBasicMaterial({
    map: trailTexture, transparent: true, opacity: 1, depthWrite: false, fog: false,
  }));
  const trail = new THREE.Mesh(trailGeo, trailMat);
  trail.position.y = 0.012;
  trail.renderOrder = 2;
  scene.add(trail);

  // -------------------------------------------------------------------------
  // Wooden border frame
  // -------------------------------------------------------------------------

  const woodMat = track(new THREE.MeshLambertMaterial({
    map: woodTexture, color: '#b6936f',
  }));
  const railH = 0.34;
  const railT = 0.26;
  const railY = 0.085;
  const longGeo = track(new THREE.BoxGeometry(BED_W + 0.52, railH, railT));
  const shortGeo = track(new THREE.BoxGeometry(railT, railH, BED_D));
  for (const sz of [-1, 1]) {
    const rail = new THREE.Mesh(longGeo, woodMat);
    rail.position.set(0, railY, sz * (BED_D / 2 + railT / 2));
    scene.add(rail);
  }
  for (const sx of [-1, 1]) {
    const rail = new THREE.Mesh(shortGeo, woodMat);
    rail.position.set(sx * (BED_W / 2 + railT / 2), railY, 0);
    scene.add(rail);
  }
  const postGeo = track(new THREE.BoxGeometry(0.32, 0.42, 0.32));
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const post = new THREE.Mesh(postGeo, woodMat);
      post.position.set(sx * (BED_W / 2 + railT / 2), railY + 0.04, sz * (BED_D / 2 + railT / 2));
      scene.add(post);
    }
  }

  // -------------------------------------------------------------------------
  // Cloud shadow drifting over the sand
  // -------------------------------------------------------------------------

  const cloudShadowMat = track(new THREE.MeshBasicMaterial({
    map: cloudShadowTexture, transparent: true, depthWrite: false, color: '#6a5949', opacity: 0.42, fog: false,
  }));
  const cloudShadowGeo = track(new THREE.PlaneGeometry(1, 1));
  cloudShadowGeo.rotateX(-Math.PI / 2);
  const cloudShadow = new THREE.Mesh(cloudShadowGeo, cloudShadowMat);
  cloudShadow.position.set(0, 0.018, -0.2);
  cloudShadow.scale.set(8.2, 1, 4.4);
  cloudShadow.renderOrder = 1;
  scene.add(cloudShadow);

  // -------------------------------------------------------------------------
  // Moss patches
  // -------------------------------------------------------------------------

  const mossList = [];
  for (let i = 0; i < MOSS_SPECS.length; i++) {
    const M = MOSS_SPECS[i];
    const geo = track(makeMossGeometry(M.seed));
    const mat = track(new THREE.MeshLambertMaterial({
      map: mossTexture, color: M.tone,
    }));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(M.x, -0.012, M.z);
    mesh.scale.set(M.r * M.sx, M.h, M.r * M.sz);
    mesh.rotation.y = M.seed * 1.3;
    scene.add(mesh);
    mossList.push({ x: M.x, z: M.z, r: M.r, inside: false });
  }

  // -------------------------------------------------------------------------
  // Stacked stones
  // -------------------------------------------------------------------------

  const stoneMeshes = [];
  const stoneStates = [];
  for (let i = 0; i < STONE_SPECS.length; i++) {
    const S = STONE_SPECS[i];
    const geo = track(makeStoneGeometry(S.r, S.h, S.seed));
    const mat = track(new THREE.MeshLambertMaterial({
      map: stoneTexture,
      color: S.tone,
      emissive: new THREE.Color('#ffd6a4'),
      emissiveIntensity: 0,
    }));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(S.x, S.y, S.z);
    mesh.scale.set(S.sx, 1, S.sz);
    mesh.rotation.y = S.yaw;
    mesh.userData.stoneIndex = i;
    scene.add(mesh);
    stoneMeshes.push(mesh);
    stoneStates.push({
      mesh, mat, baseYaw: S.yaw, x: S.x, z: S.z, radius: S.r * Math.max(S.sx, S.sz),
      rockT: 99, rockAmp: 0, rockDx: 0.2, rockDz: 0.1, flash: 0, hi: 0,
    });
  }

  // -------------------------------------------------------------------------
  // Japanese maple: trunk/branches + instanced leaf clusters
  // -------------------------------------------------------------------------

  const barkMat = track(new THREE.MeshLambertMaterial({ color: '#5f4a3d' }));
  const _up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < TRUNK_SEGMENTS.length; i++) {
    const [ax, ay, az, bx, by, bz, ra, rb] = TRUNK_SEGMENTS[i];
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const geo = track(new THREE.CylinderGeometry(rb, ra, len, 6, 1));
    const mesh = new THREE.Mesh(geo, barkMat);
    mesh.position.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
    _proj.set(dx / len, dy / len, dz / len);
    mesh.quaternion.setFromUnitVectors(_up, _proj);
    scene.add(mesh);
  }

  // Canopy cards
  const canopyGeo = track(new THREE.PlaneGeometry(1, 1));
  const anchorArr = new Float32Array(CANOPY_CARDS * 3);
  const phaseArr = new Float32Array(CANOPY_CARDS);
  const tintArr = new Float32Array(CANOPY_CARDS * 3);
  const canopyMat = track(new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: leafTexture },
      uMotionTime: { value: 0 },
      uAmp: { value: 1 },
      uWake: { value: 1 },
      uPointerOn: { value: 0 },
      uPointer: { value: new THREE.Vector2(999, 999) },
    },
    vertexShader: CANOPY_VS,
    fragmentShader: CANOPY_FS,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
  }));
  const canopy = track(new THREE.InstancedMesh(canopyGeo, canopyMat, CANOPY_CARDS));
  canopy.frustumCulled = false;
  canopy.renderOrder = 6;
  {
    let idx = 0;
    for (let c = 0; c < CLUSTER_SPECS.length; c++) {
      const C = CLUSTER_SPECS[c];
      for (let k = 0; k < C.n && idx < CANOPY_CARDS; k++) {
        // Point in a soft cluster ellipsoid.
        const u = rng();
        const v = rng();
        const theta = u * TAU;
        const rr = Math.cbrt(v) * C.r;
        const yFlat = (rng() - 0.5) * C.r * 1.0;
        const px = C.x + Math.cos(theta) * rr;
        const pz = C.z + Math.sin(theta) * rr * 0.9;
        const py = C.y + yFlat;
        const s = (0.44 + rng() * 0.34) * (0.86 + (1 - rr / C.r) * 0.28);

        _dummy.position.set(px, py, pz);
        _dummy.rotation.set(
          (rng() - 0.5) * 1.5,
          rng() * TAU,
          (rng() - 0.5) * 1.4,
        );
        _dummy.scale.setScalar(s);
        _dummy.updateMatrix();
        canopy.setMatrixAt(idx, _dummy.matrix);

        const tintHex = LEAF_TINTS[Math.floor(rng() * LEAF_TINTS.length) % LEAF_TINTS.length];
        const tint = hexToLinear(tintHex);
        tintArr[idx * 3] = tint[0];
        tintArr[idx * 3 + 1] = tint[1];
        tintArr[idx * 3 + 2] = tint[2];
        anchorArr[idx * 3] = C.x;
        anchorArr[idx * 3 + 1] = C.y;
        anchorArr[idx * 3 + 2] = C.z;
        phaseArr[idx] = rng() * TAU;
        idx += 1;
      }
    }
    // Fill any leftover cards around the last cluster.
    const lastC = CLUSTER_SPECS[0];
    while (idx < CANOPY_CARDS) {
      _dummy.position.set(lastC.x + (rng() - 0.5) * 1.4, lastC.y + (rng() - 0.5) * 1.0, lastC.z + (rng() - 0.5) * 1.4);
      _dummy.rotation.set((rng() - 0.5) * 1.5, rng() * TAU, 0);
      _dummy.scale.setScalar(0.46);
      _dummy.updateMatrix();
      canopy.setMatrixAt(idx, _dummy.matrix);
      const tint = hexToLinear(LEAF_TINTS[idx % LEAF_TINTS.length]);
      tintArr[idx * 3] = tint[0];
      tintArr[idx * 3 + 1] = tint[1];
      tintArr[idx * 3 + 2] = tint[2];
      anchorArr[idx * 3] = lastC.x;
      anchorArr[idx * 3 + 1] = lastC.y;
      anchorArr[idx * 3 + 2] = lastC.z;
      phaseArr[idx] = rng() * TAU;
      idx += 1;
    }
  }
  canopyGeo.setAttribute('aAnchor', new THREE.InstancedBufferAttribute(anchorArr, 3));
  canopyGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phaseArr, 1));
  canopyGeo.setAttribute('aTint', new THREE.InstancedBufferAttribute(tintArr, 3));
  canopy.instanceMatrix.needsUpdate = true;
  scene.add(canopy);

  // -------------------------------------------------------------------------
  // Falling leaves (stateful, eased by amp/speed)
  // -------------------------------------------------------------------------

  const leafQuadGeo = track(new THREE.PlaneGeometry(0.32, 0.20));
  leafQuadGeo.rotateX(-Math.PI / 2);
  const leafMat = track(new THREE.MeshBasicMaterial({
    map: leafTexture, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true,
  }));
  const falling = track(new THREE.InstancedMesh(leafQuadGeo, leafMat, FALL_COUNTS[2]));
  falling.frustumCulled = false;
  falling.renderOrder = 5;
  scene.add(falling);

  const fallLeaves = [];
  function resetFallLeaf(L, initial) {
    const ci = Math.floor(rng() * CLUSTER_SPECS.length) % CLUSTER_SPECS.length;
    const C = CLUSTER_SPECS[ci];
    L.x0 = C.x + (rng() - 0.5) * C.r * 0.9;
    L.z0 = C.z + (rng() - 0.5) * C.r * 0.9;
    L.topY = C.y + 0.1 + (rng() - 0.5) * 0.3;
    L.rate = 1 / (6.2 + rng() * 3.4);
    L.turns = 1.0 + rng() * 0.9;
    L.radius = 0.30 + rng() * 0.42;
    L.phase = rng() * TAU;
    L.spinX = (rng() - 0.5) * 7.5;
    L.spinY = (rng() - 0.5) * 5.5;
    L.spinZ = (rng() - 0.5) * 6.5;
    L.scale = 0.72 + rng() * 0.5;
    L.p = initial ? (fallLeaves.length / FALL_COUNTS[2]) + rng() * 0.04 : 0;
  }
  for (let i = 0; i < FALL_COUNTS[2]; i++) {
    const L = { x0: 0, z0: 0, topY: 3.2, rate: 0.12, turns: 1.3, radius: 0.4, phase: 0, spinX: 2, spinY: 1.5, spinZ: 2, scale: 0.9, p: 0 };
    fallLeaves.push(L);
    resetFallLeaf(L, true);
    const tintHex = LEAF_TINTS[Math.floor(rng() * LEAF_TINTS.length) % LEAF_TINTS.length];
    _tmpColor.set(tintHex);
    falling.setColorAt(i, _tmpColor);
  }
  if (falling.instanceColor) falling.instanceColor.needsUpdate = true;

  // -------------------------------------------------------------------------
  // Fallen leaves resting on the sand (scurry away from pointer)
  // -------------------------------------------------------------------------

  const SAND_LEAF_REST = [
    [3.62, 0.42, 0.4], [0.20, 1.58, 1.9], [-0.92, -0.62, 2.7], [4.32, -1.40, 0.9],
    [1.88, 2.92, 1.2], [-3.92, -1.22, 2.2], [3.30, 3.40, 0.1], [-1.72, -2.58, 1.6],
  ];
  const sandLeaves = track(new THREE.InstancedMesh(leafQuadGeo, leafMat, SAND_LEAF_COUNT));
  sandLeaves.frustumCulled = false;
  sandLeaves.renderOrder = 4;
  scene.add(sandLeaves);
  const sandLeafStates = [];
  for (let i = 0; i < SAND_LEAF_COUNT; i++) {
    const [rx, rz, ry] = SAND_LEAF_REST[i];
    sandLeafStates.push({
      rx, rz, ry, ox: 0, oz: 0, vx: 0, vz: 0, hop: 0.034, scale: 1.05 + rng() * 0.35,
    });
    _tmpColor.set(SAND_LEAF_TINTS[i % SAND_LEAF_TINTS.length]);
    sandLeaves.setColorAt(i, _tmpColor);
  }
  if (sandLeaves.instanceColor) sandLeaves.instanceColor.needsUpdate = true;

  // -------------------------------------------------------------------------
  // Dust motes
  // -------------------------------------------------------------------------

  const dustGeo = track(new THREE.BufferGeometry());
  {
    const pos = new Float32Array(DUST_COUNTS[2] * 3);
    const phase = new Float32Array(DUST_COUNTS[2]);
    const size = new Float32Array(DUST_COUNTS[2]);
    for (let i = 0; i < DUST_COUNTS[2]; i++) {
      pos[i * 3] = -6.2 + rng() * 13.2;
      pos[i * 3 + 1] = 0.25 + rng() * 2.9;
      pos[i * 3 + 2] = -4.2 + rng() * 9.2;
      phase[i] = rng() * TAU;
      size[i] = 0.34 + rng() * 0.5;
    }
    dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    dustGeo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    dustGeo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    dustGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2, 0), 16);
  }
  const dustMat = track(new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uAmp: { value: 1 },
      uWake: { value: 1 },
      uPointerOn: { value: 0 },
      uPixelRatio: { value: dpr },
      uPointer: { value: new THREE.Vector2(999, 999) },
      uColor: { value: new THREE.Color('#ffe8c0') },
    },
    vertexShader: DUST_VS,
    fragmentShader: DUST_FS,
    transparent: true,
    depthWrite: false,
  }));
  const dust = new THREE.Points(dustGeo, dustMat);
  dust.frustumCulled = false;
  dust.renderOrder = 7;
  scene.add(dust);

  // -------------------------------------------------------------------------
  // Shared puff pool (pollen + press dust)
  // -------------------------------------------------------------------------

  const puffGeo = track(new THREE.BufferGeometry());
  const puffPos = new Float32Array(PUFF_COUNT * 3);
  const puffAlpha = new Float32Array(PUFF_COUNT);
  const puffSize = new Float32Array(PUFF_COUNT);
  puffGeo.setAttribute('position', new THREE.BufferAttribute(puffPos, 3).setUsage(THREE.DynamicDrawUsage));
  puffGeo.setAttribute('aAlpha', new THREE.BufferAttribute(puffAlpha, 1).setUsage(THREE.DynamicDrawUsage));
  puffGeo.setAttribute('aSize', new THREE.BufferAttribute(puffSize, 1).setUsage(THREE.DynamicDrawUsage));
  puffGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2, 0), 20);
  const puffMat = track(new THREE.ShaderMaterial({
    uniforms: {
      uPixelRatio: { value: dpr },
      uColor: { value: new THREE.Color('#fff0d2') },
    },
    vertexShader: PUFF_VS,
    fragmentShader: PUFF_FS,
    transparent: true,
    depthWrite: false,
  }));
  const puffPoints = new THREE.Points(puffGeo, puffMat);
  puffPoints.frustumCulled = false;
  puffPoints.renderOrder = 8;
  scene.add(puffPoints);

  const puffs = [];
  for (let i = 0; i < PUFF_COUNT; i++) {
    puffs.push({ x: 0, y: -10, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1, size: 8 });
  }
  let puffWasActive = false;

  function emitPuff(x, y, z, strength) {
    for (let i = 0; i < PUFF_COUNT; i++) {
      const P = puffs[i];
      const a = rng() * TAU;
      const rr = (0.35 + 0.65 * rng()) * 0.34 * strength;
      P.x = x + Math.cos(a) * 0.08 * strength;
      P.z = z + Math.sin(a) * 0.08 * strength;
      P.y = y + 0.06 + rng() * 0.08;
      P.vx = Math.cos(a) * rr;
      P.vz = Math.sin(a) * rr * 0.85;
      P.vy = (0.16 + rng() * 0.24) * strength;
      P.life = (1.7 + rng() * 0.8) * (0.7 + 0.3 * strength);
      P.maxLife = P.life;
      P.size = (5.5 + rng() * 5.5) * (0.65 + 0.35 * strength);
    }
  }

  // -------------------------------------------------------------------------
  // Dynamic rake trail segments
  // -------------------------------------------------------------------------

  const segments = [];
  let segCount = 0;
  let trailDirty = false;
  let trailHadInk = false;
  let lastTrailDraw = -10;

  function pushSegment(x0, z0, x1, z1, t, a) {
    if (segCount >= MAX_SEGMENTS) {
      const drop = 90;
      for (let i = drop; i < segCount; i++) segments[i - drop] = segments[i];
      segCount -= drop;
    }
    let s = segments[segCount];
    if (!s) {
      s = { x0: 0, z0: 0, x1: 0, z1: 0, t: 0, a: 1 };
      segments[segCount] = s;
    }
    s.x0 = x0;
    s.z0 = z0;
    s.x1 = x1;
    s.z1 = z1;
    s.t = t;
    s.a = a;
    segCount += 1;
    trailDirty = true;
  }

  function addSwirl(cx, cz, reduced) {
    const steps = 26;
    const scale = reduced ? 0.6 : 1;
    const alpha = reduced ? 0.65 : 1;
    let px = cx + 0.05 * scale;
    let pz = cz;
    for (let i = 1; i <= steps; i++) {
      const u = i / steps;
      const ang = u * TAU * 1.35 + 0.4;
      const rad = (0.07 + u * 0.36) * scale;
      const x = cx + Math.cos(ang) * rad;
      const z = cz + Math.sin(ang) * rad * 0.86;
      pushSegment(px, pz, x, z, clock, alpha);
      px = x;
      pz = z;
    }
  }

  function redrawTrail() {
    const w = trailCanvas.width;
    const h = trailCanvas.height;
    if (!w || !h) return;
    trailCtx.clearRect(0, 0, w, h);

    // Prune faded segments in place.
    let write = 0;
    for (let i = 0; i < segCount; i++) {
      const s = segments[i];
      if (clock - s.t >= TRAIL_LIFE) continue;
      if (write !== i) segments[write] = s;
      write += 1;
    }
    segCount = write;

    if (segCount > 0) {
      const sx = w / BED_W;
      const sy = h / BED_D;
      trailCtx.lineCap = 'round';
      trailCtx.lineJoin = 'round';
      trailCtx.strokeStyle = 'rgb(26,16,9)';
      for (let pass = 0; pass < 2; pass++) {
        const widthPx = (pass === 0 ? 0.46 : 0.22) * sx;
        const baseAlpha = pass === 0 ? 0.055 : 0.13;
        trailCtx.lineWidth = widthPx;
        for (let i = 0; i < segCount; i++) {
          const s = segments[i];
          const k = clamp(1 - (clock - s.t) / TRAIL_LIFE, 0, 1);
          trailCtx.globalAlpha = baseAlpha * Math.pow(k, 1.3) * s.a;
          trailCtx.beginPath();
          trailCtx.moveTo((s.x0 / BED_W + 0.5) * w, (s.z0 / BED_D + 0.5) * h);
          trailCtx.lineTo((s.x1 / BED_W + 0.5) * w, (s.z1 / BED_D + 0.5) * h);
          trailCtx.stroke();
        }
      }
      trailCtx.globalAlpha = 1;
    }
    trailHadInk = segCount > 0;
    trailDirty = false;
    trailTexture.needsUpdate = true;
  }

  // -------------------------------------------------------------------------
  // Resize / camera
  // -------------------------------------------------------------------------

  function updateCamera() {
    const aspect = width / height;
    const narrow = smoothstep(1.25, 0.55, aspect);
    const distScale = 1 + narrow * 0.95;
    const tx = lerp(0.0, -1.3, narrow);
    const ty = lerp(0.38, 0.6, narrow);
    const tz = lerp(-0.20, 0.15, narrow);
    const pull = 1 - 0.14 * wheelZoom;
    const px = tx + 8.2 * distScale * pull;
    const py = ty + 9.9 * distScale * pull - 1.0 * wheelZoom;
    const pz = tz + 13.6 * distScale * pull;
    const driftX = Math.sin(motionTime * 0.13 + 0.4) * 0.14 * camEnv;
    const driftY = Math.sin(motionTime * 0.21 + 1.2) * 0.07 * camEnv;
    const driftZ = Math.cos(motionTime * 0.11) * 0.10 * camEnv;
    camera.position.set(px + driftX, py + driftY, pz + driftZ);
    _look.set(tx, ty - 0.12 * wheelZoom, tz + 0.16 * wheelZoom);
    camera.lookAt(_look);
    camera.updateMatrixWorld();
    const camDist = Math.hypot(camera.position.x - tx, camera.position.y - ty, camera.position.z - tz);
    scene.fog.near = camDist * 0.78;
    scene.fog.far = camDist * 1.95;
  }

  function applyCounts() {
    const red = isReduced();
    const q = quality;
    const dustCount = Math.max(1, Math.floor(DUST_COUNTS[q] * (red ? 0.25 : 1)));
    dustGeo.setDrawRange(0, dustCount);
    const fallCount = Math.max(1, Math.floor(FALL_COUNTS[q] * (red ? 0.25 : 1)));
    falling.count = fallCount;
    env.quality = q;
  }

  function resize(w, h, dprArg, q) {
    width = Math.max(1, Number(w) || width);
    height = Math.max(1, Number(h) || height);
    if (Number.isFinite(dprArg) && dprArg > 0) dpr = dprArg;
    if (Number.isFinite(q)) {
      const nq = clamp(Math.round(q), 0, 2);
      if (nq !== quality) {
        quality = nq;
        reallocTrail();
      }
    }
    env.width = width;
    env.height = height;
    env.dpr = dpr;
    env.quality = quality;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    dustMat.uniforms.uPixelRatio.value = dpr;
    puffMat.uniforms.uPixelRatio.value = dpr;
    applyCounts();
    updateCamera();
    scene.updateMatrixWorld(true);
  }

  function setQuality(q) {
    if (!Number.isFinite(q)) return;
    const nq = clamp(Math.round(q), 0, 2);
    if (nq === quality) return;
    quality = nq;
    env.quality = nq;
    reallocTrail();
    applyCounts();
  }

  function enter() {
    entered = true;
  }

  // -------------------------------------------------------------------------
  // Pointer ray helpers
  // -------------------------------------------------------------------------

  function planeHit(planeY, out) {
    const o = raycaster.ray.origin;
    const d = raycaster.ray.direction;
    if (Math.abs(d.y) < 1e-5) return -1;
    const t = (planeY - o.y) / d.y;
    if (t <= 0 || t > 400) return -1;
    out.x = o.x + d.x * t;
    out.z = o.z + d.z * t;
    out.t = t;
    return t;
  }

  function setRayFromNormalized(nx, ny) {
    _ndc.set(nx, ny);
    camera.updateMatrixWorld();
    raycaster.setFromCamera(_ndc, camera);
  }

  function pointerMove(nx, ny, vx, vy) {
    moves += 1;
    const cx = Number.isFinite(nx) ? clamp(nx, -1.5, 1.5) : 0;
    const cy = Number.isFinite(ny) ? clamp(ny, -1.5, 1.5) : 0;
    pointerNx = cx;
    pointerNy = cy;
    pointerActive = true;
    void vx; void vy;

    setRayFromNormalized(cx, cy);
    // General pointer position on a mid-height plane for proximity effects.
    if (planeHit(0.4, _hitWorld) > 0) {
      pointerWX = clamp(_hitWorld.x, -40, 40);
      pointerWZ = clamp(_hitWorld.z, -40, 40);
    }
    // Separate canopy-height hit so hovering the maple crown maps onto the crown.
    if (planeHit(3.0, _hitCanopy) > 0) {
      pointerCanopyX = clamp(_hitCanopy.x, -40, 40);
      pointerCanopyZ = clamp(_hitCanopy.z, -40, 40);
    } else {
      pointerCanopyX = pointerWX;
      pointerCanopyZ = pointerWZ;
    }

    // Sand-plane hit for the rake trail.
    const t = planeHit(0, _hitSand);
    if (t > 0 && inBed(_hitSand.x, _hitSand.z)) {
      const sx = _hitSand.x;
      const sz = _hitSand.z;
      if (hadSand) {
        const dx = sx - lastSandX;
        const dz = sz - lastSandZ;
        const dist = Math.sqrt(dx * dx + dz * dz);
        if (dist >= 0.012 && dist < 2.4) {
          pushSegment(lastSandX, lastSandZ, sx, sz, clock, 1);
          rakeDistance += dist;
        }
      }
      lastSandX = sx;
      lastSandZ = sz;
      hadSand = true;

      // Moss brushing raises a slow pollen puff (hover only, not in calm motion).
      if (!coarse) {
        for (let i = 0; i < mossList.length; i++) {
          const M = mossList[i];
          const dx = sx - M.x;
          const dz = sz - M.z;
          const inside = dx * dx + dz * dz < M.r * M.r * 1.05;
          if (inside && !M.inside && !isReduced()) {
            emitPuff(M.x + (rng() - 0.5) * 0.3, 0.12, M.z + (rng() - 0.5) * 0.3, 0.85);
          }
          M.inside = inside;
        }
      }
    } else {
      hadSand = false;
      for (let i = 0; i < mossList.length; i++) mossList[i].inside = false;
    }
  }

  function pointerLeave() {
    pointerActive = false;
    hadSand = false;
    for (let i = 0; i < mossList.length; i++) mossList[i].inside = false;
    for (let i = 0; i < clusters.length; i++) clusters[i].near = false;
  }

  function pointerPress(nx, ny) {
    presses += 1;
    const cx = Number.isFinite(nx) ? clamp(nx, -1.5, 1.5) : 0;
    const cy = Number.isFinite(ny) ? clamp(ny, -1.5, 1.5) : 0;
    const reduced = isReduced();
    camera.updateMatrixWorld();
    scene.updateMatrixWorld(true);
    setRayFromNormalized(cx, cy);

    const hits = raycaster.intersectObjects(stoneMeshes, false);
    if (hits.length > 0) {
      const idx = hits[0].object.userData.stoneIndex;
      const S = stoneStates[idx];
      const spec = STONE_SPECS[idx];
      let dx = 0.3;
      let dz = 0.15;
      const t = planeHit(0, _hitSand);
      if (t > 0) {
        dx = _hitSand.x - spec.x;
        dz = _hitSand.z - spec.z;
        const l = Math.hypot(dx, dz) || 1;
        dx /= l;
        dz /= l;
      }
      S.rockT = 0;
      S.rockAmp = (reduced ? 0.024 : 0.05) * (0.8 + 0.4 * rng());
      S.rockDx = dx;
      S.rockDz = dz;
      S.flash = 1;
      chimes += 1;
      lastPressTarget = 'stone';
      if (typeof env.sfx === 'function') env.sfx('chime');
      return;
    }

    const t = planeHit(0, _hitSand);
    if (t > 0) {
      const x = _hitSand.x;
      const z = _hitSand.z;
      if (inBed(x, z)) {
        addSwirl(x, z, reduced);
        emitPuff(x, 0.05, z, reduced ? 0.55 : 1);
        lastPressTarget = 'sand';
      } else {
        emitPuff(x, 0.05, z, reduced ? 0.4 : 0.75);
        lastPressTarget = 'garden';
      }
    } else {
      lastPressTarget = 'sky';
    }
  }

  function wheel(delta, nx, ny) {
    wheels += 1;
    void nx; void ny;
    if (isReduced()) return;
    const d = clamp(Number.isFinite(delta) ? delta : 0, -1, 1);
    wheelTarget = clamp(wheelTarget + d * 0.17, 0, 1);
  }

  function setReducedMotion(flag) {
    reducedOverride = flag === undefined || flag === null ? null : Boolean(flag);
    applyCounts();
  }

  function canopyProximity() {
    if (!pointerActive || coarse) return 0;
    let best = 0;
    for (let i = 0; i < CLUSTER_SPECS.length; i++) {
      const C = CLUSTER_SPECS[i];
      const dx = pointerCanopyX - C.x;
      const dz = pointerCanopyZ - C.z;
      const p = 1 - smoothstep(0.15, 1.5, Math.sqrt(dx * dx + dz * dz));
      if (p > best) best = p;
    }
    return best * hoverFade;
  }

  function diagnostics() {
    return {
      id: 'quietgarden',
      presses,
      moves,
      wheels,
      chimes,
      leavesReleased,
      rakeDistance,
      stones: STONE_COUNT,
      lastPressTarget,
      canopyProx: Number(canopyProximity().toFixed(4)),
      canopyPointer: [Number(pointerCanopyX.toFixed(2)), Number(pointerCanopyZ.toFixed(2))],
      reduced: isReduced(),
      quality,
    };
  }

  // -------------------------------------------------------------------------
  // Maple cluster proximity (screen-space projection, no raycasting per frame)
  // -------------------------------------------------------------------------

  const clusters = CLUSTER_SPECS.map((C) => ({
    x: C.x, y: C.y, z: C.z, r: C.r, near: false, linger: 0,
  }));
  let releaseCooldown = 0;

  function releaseLeaf(ci) {
    const C = CLUSTER_SPECS[ci];
    const limit = falling.count;
    let pick = 0;
    let bestP = -1;
    for (let i = 0; i < limit; i++) {
      if (fallLeaves[i].p > bestP) {
        bestP = fallLeaves[i].p;
        pick = i;
      }
    }
    const L = fallLeaves[pick];
    L.x0 = C.x + (rng() - 0.5) * C.r * 0.85;
    L.z0 = C.z + (rng() - 0.5) * C.r * 0.85;
    L.topY = C.y + (rng() - 0.3) * 0.25;
    L.rate = 1 / (5.0 + rng() * 2.4);
    L.turns = 1.1 + rng() * 0.8;
    L.radius = 0.26 + rng() * 0.34;
    L.phase = rng() * TAU;
    L.p = 0;
    leavesReleased += 1;
    releaseCooldown = 0.75;
  }

  function updateClusterProximity(dt) {
    const reduced = isReduced();
    if (releaseCooldown > 0) releaseCooldown = Math.max(0, releaseCooldown - dt);
    const aspect = width / height;
    for (let i = 0; i < clusters.length; i++) {
      const C = clusters[i];
      let near = false;
      // Hover-only rustle stays off on coarse pointers, but a finger dragging
      // over the crown is motion wake and may still let a leaf go.
      if (pointerActive && !reduced && (coarse || hoverFade > 0.35)) {
        _proj.set(C.x, C.y, C.z).project(camera);
        _projEdge.set(C.x + C.r, C.y, C.z).project(camera);
        const px = _proj.x;
        const py = _proj.y;
        const rNdc = Math.hypot(_projEdge.x - px, _projEdge.y - py);
        const dn = Math.hypot((pointerNx - px) * aspect, pointerNy - py);
        near = dn < Math.max(rNdc * 1.2, 0.16);
      }
      if (near && !C.near && releaseCooldown <= 0 && rng() < 0.5) {
        releaseLeaf(i);
      }
      C.near = near;
      if (near) {
        C.linger += dt;
        if (C.linger > 0.8 && releaseCooldown <= 0) {
          releaseLeaf(i);
          C.linger = 0;
        }
      } else {
        C.linger = Math.max(0, C.linger - dt * 2.2);
      }
    }
  }

  // -------------------------------------------------------------------------
  // update()
  // -------------------------------------------------------------------------

  function update(dtArg, elapsedArg) {
    const dt = clamp(Number.isFinite(dtArg) ? dtArg : 0, 0, 0.05);
    void elapsedArg;
    clock += dt;

    const reduced = isReduced();
    if (reduced !== lastReduced) {
      lastReduced = reduced;
      applyCounts();
    }

    const ampTarget = reduced ? 0.5 : 1;
    const speedTarget = reduced ? 0.5 : 1;
    const camTarget = reduced ? 0 : 1;
    const wakeTarget = reduced ? 0 : 1;
    const trailTarget = reduced ? 0.5 : 1;
    if (!initialized) {
      initialized = true;
      amp = ampTarget;
      speed = speedTarget;
      camEnv = camTarget;
      wakeEnv = wakeTarget;
      trailOpacity = trailTarget;
      intro = entered ? 1 : 0;
    }
    amp = easeTo(amp, ampTarget, 2.6, dt);
    speed = easeTo(speed, speedTarget, 2.6, dt);
    camEnv = easeTo(camEnv, camTarget, 3.0, dt);
    wakeEnv = easeTo(wakeEnv, wakeTarget, 2.8, dt);
    trailOpacity = easeTo(trailOpacity, trailTarget, 3.0, dt);
    intro = easeTo(intro, entered ? 1 : 0, 2.0, dt);
    hoverFade = easeTo(hoverFade, pointerActive && !coarse ? 1 : 0, 6.0, dt);

    // Eased rate accumulation: calm motion changes speed, never phase.
    motionTime += dt * speed;

    // Wheel camera easing (ignored while calm).
    const zoomTarget = reduced ? 0 : wheelTarget;
    wheelZoom = easeTo(wheelZoom, zoomTarget, 2.4, dt);

    updateCamera();

    // Gentle arrival: light warms up when the stop is entered.
    const lightLift = 0.86 + 0.14 * intro;
    sun.intensity = 2.05 * lightLift;
    hemi.intensity = 1.45 * lightLift;

    // --- sand trail fade/upload ---
    // New strokes upload at ≤ ~9 Hz; once the pointer rests, the 20 s fade
    // tail redraws at ~1.3 Hz so the large canvas is not re-uploaded needlessly.
    trailMat.opacity = trailOpacity;
    const sinceTrail = clock - lastTrailDraw;
    if (trailDirty && sinceTrail >= 0.11) {
      redrawTrail();
      lastTrailDraw = clock;
    } else if (segCount > 0 && sinceTrail >= 0.75) {
      redrawTrail();
      lastTrailDraw = clock;
    }

    // --- cloud shadow drift ---
    cloudShadow.position.x = amp * 4.1 * Math.sin(motionTime * 0.055 + 0.6);
    cloudShadow.position.z = -0.2 + amp * 1.05 * Math.cos(motionTime * 0.043 + 0.2);

    // --- canopy shader uniforms ---
    canopyMat.uniforms.uMotionTime.value = motionTime;
    canopyMat.uniforms.uAmp.value = amp;
    canopyMat.uniforms.uWake.value = wakeEnv;
    canopyMat.uniforms.uPointerOn.value = hoverFade;
    canopyMat.uniforms.uPointer.value.set(pointerCanopyX, pointerCanopyZ);

    // --- dust ---
    dustMat.uniforms.uTime.value = motionTime;
    dustMat.uniforms.uAmp.value = amp;
    dustMat.uniforms.uWake.value = wakeEnv;
    dustMat.uniforms.uPointerOn.value = hoverFade;
    dustMat.uniforms.uPointer.value.set(pointerWX, pointerWZ);

    // --- maple release proximity + lingering ---
    updateClusterProximity(dt);

    // --- falling leaves ---
    for (let i = 0; i < FALL_COUNTS[2]; i++) {
      const L = fallLeaves[i];
      L.p += dt * speed * L.rate;
      if (L.p >= 1) {
        // Respawn at a fresh cluster; keep last fraction for stagger.
        const over = L.p - 1;
        resetFallLeaf(L, false);
        L.p = over * 0.25;
      }
      const p = clamp(L.p, 0, 1);
      const ang = L.phase + p * L.turns * TAU;
      const swirl = Math.sin(Math.PI * p);
      const x = L.x0 + amp * (Math.cos(ang) * L.radius * swirl + 0.55 * p * p);
      const z = L.z0 + amp * (Math.sin(ang) * L.radius * swirl * 0.8 + 0.28 * p * p);
      const y = lerp(L.topY, 0.05, Math.pow(p, 1.15));
      const sc = L.scale * smoothstep(0, 0.05, p) * (1 - smoothstep(0.93, 1, p));
      _dummy.position.set(x, y, z);
      _dummy.rotation.set(p * L.spinX + L.phase, p * L.spinY + L.phase * 1.7, p * L.spinZ);
      _dummy.scale.setScalar(sc);
      _dummy.updateMatrix();
      falling.setMatrixAt(i, _dummy.matrix);
    }
    falling.instanceMatrix.needsUpdate = true;

    // --- fallen leaves on sand: scurry/hop away from pointer, settle home ---
    const wakeOn = wakeEnv * (pointerActive ? 1 : 0);
    for (let i = 0; i < SAND_LEAF_COUNT; i++) {
      const SL = sandLeafStates[i];
      const lx = SL.rx + SL.ox;
      const lz = SL.rz + SL.oz;
      let tOx = 0;
      let tOz = 0;
      let prox = 0;
      if (wakeOn > 0.001) {
        const dx = lx - pointerWX;
        const dz = lz - pointerWZ;
        const d = Math.sqrt(dx * dx + dz * dz);
        prox = (1 - smoothstep(0.3, 1.05, d)) * wakeOn;
        if (prox > 0.001) {
          const inv = 1 / Math.max(d, 0.001);
          tOx = dx * inv * prox * 0.26;
          tOz = dz * inv * prox * 0.26;
        }
      }
      // Damped spring toward pushed offset (or home).
      const k = 30;
      const c = 7.5;
      const ax = (tOx - SL.ox) * k - SL.vx * c;
      const az = (tOz - SL.oz) * k - SL.vz * c;
      SL.vx += ax * dt;
      SL.vz += az * dt;
      SL.ox += SL.vx * dt;
      SL.oz += SL.vz * dt;
      const offLen = Math.hypot(SL.ox, SL.oz);
      if (offLen > 0.34) {
        SL.ox *= 0.34 / offLen;
        SL.oz *= 0.34 / offLen;
      }
      const hopTarget = 0.034 + amp * prox * 0.06 + Math.min(0.05, Math.hypot(SL.vx, SL.vz) * 0.02);
      SL.hop = damp(SL.hop, hopTarget, 12, dt);
      _dummy.position.set(SL.rx + SL.ox, SL.hop, SL.rz + SL.oz);
      _dummy.rotation.set(Math.sin(SL.ry) * 0.07 + SL.vz * 0.3, SL.ry, -SL.vx * 0.3);
      _dummy.scale.set(SL.scale, 1, SL.scale);
      _dummy.updateMatrix();
      sandLeaves.setMatrixAt(i, _dummy.matrix);
    }
    sandLeaves.instanceMatrix.needsUpdate = true;

    // --- stones: damped rock + proximity highlight ---
    for (let i = 0; i < stoneStates.length; i++) {
      const S = stoneStates[i];
      if (S.rockT < 4) {
        S.rockT += dt;
        const envT = Math.exp(-S.rockT * 2.6);
        const osc = Math.sin(S.rockT * 16.5);
        const ang = S.rockAmp * envT * osc;
        S.mesh.rotation.x = S.rockDz * ang;
        S.mesh.rotation.z = -S.rockDx * ang;
        if (S.rockT > 3.6 || (envT < 0.002 && S.rockT > 0.6)) {
          S.rockT = 99;
          S.mesh.rotation.x = 0;
          S.mesh.rotation.z = 0;
        }
      }
      if (S.flash > 0.001) S.flash = Math.max(0, S.flash - dt * 2.4);
      let prox = 0;
      if (hoverFade > 0.001) {
        const dx = S.x - pointerWX;
        const dz = S.z - pointerWZ;
        const d = Math.sqrt(dx * dx + dz * dz);
        prox = hoverFade * (1 - smoothstep(0.35, 1.55 + S.radius * 0.5, d));
      }
      S.hi = damp(S.hi, prox, 7.0, dt);
      S.mat.emissiveIntensity = S.hi * 0.22 + S.flash * 0.22;
    }

    // --- puff pool ---
    let anyPuff = false;
    for (let i = 0; i < PUFF_COUNT; i++) {
      const P = puffs[i];
      if (P.life > 0) {
        anyPuff = true;
        P.life -= dt;
        const drag = Math.exp(-1.5 * dt);
        P.vx *= drag;
        P.vz *= drag;
        P.vy *= Math.exp(-0.9 * dt);
        P.x += P.vx * dt;
        P.y += P.vy * dt;
        P.z += P.vz * dt;
        const u = clamp(1 - P.life / P.maxLife, 0, 1);
        const fadeIn = Math.min(1, u / 0.16);
        const fadeOut = Math.pow(1 - clamp((u - 0.16) / 0.84, 0, 1), 1.5);
        const a = P.life <= 0 ? 0 : fadeIn * fadeOut * 0.64;
        puffPos[i * 3] = P.x;
        puffPos[i * 3 + 1] = P.y;
        puffPos[i * 3 + 2] = P.z;
        puffAlpha[i] = a;
        puffSize[i] = P.size * (0.65 + 0.7 * u);
      } else {
        puffPos[i * 3 + 1] = -10;
        puffAlpha[i] = 0;
        puffSize[i] = 0.001;
      }
    }
    if (anyPuff || puffWasActive) {
      puffGeo.attributes.position.needsUpdate = true;
      puffGeo.attributes.aAlpha.needsUpdate = true;
      puffGeo.attributes.aSize.needsUpdate = true;
      puffWasActive = anyPuff;
    }
  }

  function dispose() {
    for (const resource of disposables) {
      if (resource && typeof resource.dispose === 'function') {
        resource.dispose();
      }
    }
    disposables.clear();
    stoneMeshes.length = 0;
    stoneStates.length = 0;
    segments.length = 0;
    segCount = 0;
    clusters.length = 0;
    fallLeaves.length = 0;
    sandLeafStates.length = 0;
    puffs.length = 0;
    mossList.length = 0;
    trailCanvas.width = 0;
    trailCanvas.height = 0;
  }

  // Prime everything for the initial viewport.
  reallocTrail();
  resize(width0, height0, dpr0, q0);
  redrawTrail();

  return {
    scene,
    camera,
    enter,
    update,
    resize,
    setQuality,
    setReducedMotion,
    pointerMove,
    pointerPress,
    pointerLeave,
    wheel,
    diagnostics,
    dispose,
    palette: { hue: '#C9A27E', veil: ['#F3E7D3', '#C9D3BA'] },
  };
}
