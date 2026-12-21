import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TAU,
  clamp,
  lerp,
  smoothstep,
  damp,
  easeInOutSine,
  easeInOutCubic,
  easeOutCubic,
  hashString,
  mulberry32,
  createRng,
} from '../../js/util/math.js';
import {
  $,
  $$,
  prefersReducedMotion,
  formatTime,
  setHidden,
  on,
} from '../../js/util/dom.js';
import {
  GLSL_NOISE_2D,
  GLSL_NOISE_3D,
  createCanvasTexture,
  createGlowTexture,
} from '../../js/util/shaders.js';

test('TAU is a full turn', () => {
  assert.equal(TAU, Math.PI * 2);
});

test('clamp bounds values', () => {
  assert.equal(clamp(5, 0, 3), 3);
  assert.equal(clamp(-1, 0, 3), 0);
  assert.equal(clamp(2, 0, 3), 2);
});

test('lerp interpolates between endpoints', () => {
  assert.equal(lerp(2, 6, 0.25), 3);
  assert.equal(lerp(2, 6, 0), 2);
  assert.equal(lerp(2, 6, 1), 6);
});

test('smoothstep clamps and eases', () => {
  assert.equal(smoothstep(0, 1, -1), 0);
  assert.equal(smoothstep(0, 1, 2), 1);
  assert.equal(smoothstep(0, 1, 0.5), 0.5);
});

test('damp is consistent across two half steps', () => {
  const twoSteps = damp(damp(0, 10, 2, 0.1), 10, 2, 0.1);
  const oneStep = damp(0, 10, 2, 0.2);
  assert.ok(Math.abs(twoSteps - oneStep) < 1e-9, `difference ${Math.abs(twoSteps - oneStep)}`);
});

test('easing functions hit endpoint and midpoint values', () => {
  const fns = [easeInOutSine, easeInOutCubic, easeOutCubic];
  for (const fn of fns) {
    assert.equal(fn(0), 0);
    assert.equal(fn(1), 1);
  }
  assert.equal(easeInOutSine(0.5), 0.5);
  assert.equal(easeInOutCubic(0.5), 0.5);
  assert.equal(easeOutCubic(0.5), 0.875);
});

test('mulberry32 is deterministic and stays in [0, 1)', () => {
  const a = mulberry32(42);
  const b = mulberry32(42);
  for (let i = 0; i < 50; i++) {
    const x = a();
    const y = b();
    assert.equal(x, y);
    assert.ok(x >= 0 && x < 1, `value out of range: ${x}`);
  }
});

test('hashString is deterministic FNV-1a 32-bit unsigned', () => {
  assert.equal(hashString('stillwater'), hashString('stillwater'));
  const h = hashString('stillwater');
  assert.equal(Number.isInteger(h), true);
  assert.ok(h >= 0 && h <= 2 ** 32 - 1, `out of range: ${h}`);
  assert.notEqual(hashString('stillwater'), hashString('cloudfield'));
  assert.equal(hashString(''), 2166136261);
});

test('createRng repeats for the same seed string', () => {
  const a = createRng('x');
  const b = createRng('x');
  for (let i = 0; i < 10; i++) {
    assert.equal(a(), b());
  }
});

test('dom helpers: $, $$, setHidden, on, prefersReducedMotion, formatTime', () => {
  const node = { id: 'a' };
  const other = { id: 'b' };
  const root = {
    querySelector(sel) {
      return sel === '#a' ? node : null;
    },
    querySelectorAll(sel) {
      return sel === '.x' ? [node, other] : [];
    },
  };
  assert.equal($('#a', root), node);
  assert.equal($('#missing', root), null);
  assert.deepEqual($$('.x', root), [node, other]);
  assert.deepEqual($$('.none', root), []);

  const fakeNode = { hidden: false };
  setHidden(fakeNode, true);
  assert.equal(fakeNode.hidden, true);
  setHidden(fakeNode, false);
  assert.equal(fakeNode.hidden, false);

  const handlers = new Map();
  const target = {
    addEventListener(type, fn, opts) {
      handlers.set(fn, { type, opts });
    },
    removeEventListener(type, fn) {
      if (handlers.get(fn)?.type === type) handlers.delete(fn);
    },
  };
  let calls = 0;
  const fn = () => {
    calls += 1;
  };
  const off = on(target, 'ping', fn, { passive: true });
  assert.equal(handlers.size, 1);
  assert.deepEqual(handlers.get(fn), { type: 'ping', opts: { passive: true } });
  fn();
  assert.equal(calls, 1);
  off();
  off();
  assert.equal(handlers.size, 0);

  assert.equal(prefersReducedMotion(undefined), false);
  assert.equal(prefersReducedMotion(null), false);
  assert.equal(prefersReducedMotion(() => ({ matches: true })), true);
  assert.equal(prefersReducedMotion(() => ({ matches: false })), false);

  assert.equal(formatTime(0), '00:00');
  assert.equal(formatTime(65), '01:05');
  assert.equal(formatTime(3580), '59:40');
  assert.equal(formatTime(3600), '60:00');
});

test('GLSL noise chunks declare their functions', () => {
  assert.match(GLSL_NOISE_2D, /float\s+hash21\s*\(\s*vec2\s+p\s*\)/);
  assert.match(GLSL_NOISE_2D, /float\s+vnoise\s*\(\s*vec2\s+p\s*\)/);
  assert.match(GLSL_NOISE_2D, /float\s+fbm\s*\(\s*vec2\s+p\s*\)/);
  assert.match(GLSL_NOISE_3D, /float\s+hash31\s*\(\s*vec3\s+p\s*\)/);
  assert.match(GLSL_NOISE_3D, /float\s+vnoise3\s*\(\s*vec3\s+p\s*\)/);
  assert.match(GLSL_NOISE_3D, /float\s+fbm3\s*\(\s*vec3\s+p\s*\)/);
});

test('canvas texture helpers use injected THREE and 2D context', () => {
  const gradients = [];
  const rects = [];
  const fillStyles = [];
  let drawCalls = 0;
  const canvas = {
    width: 0,
    height: 0,
    getContext(type) {
      assert.equal(type, '2d');
      return {
        set fillStyle(value) {
          fillStyles.push(value);
        },
        createRadialGradient(...args) {
          const gradient = {
            args,
            stops: [],
            addColorStop(offset, color) {
              this.stops.push([offset, color]);
            },
          };
          gradients.push(gradient);
          return gradient;
        },
        fillRect(...args) {
          rects.push(args);
        },
      };
    },
  };
  class CanvasTexture {
    constructor(image) {
      this.image = image;
      this.colorSpace = null;
      this.needsUpdate = false;
    }
  }
  const fakeTHREE = { CanvasTexture, SRGBColorSpace: 'srgb-space' };
  const previousDocument = globalThis.document;
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      return canvas;
    },
  };
  try {
    let drawn = null;
    const linear = createCanvasTexture(
      fakeTHREE,
      64,
      32,
      (ctx, width, height) => {
        drawCalls += 1;
        drawn = { ctx, width, height };
        ctx.fillRect(0, 0, 1, 1);
      },
      { srgb: false },
    );
    assert.equal(canvas.width, 64);
    assert.equal(canvas.height, 32);
    assert.equal(drawCalls, 1);
    assert.equal(drawn.width, 64);
    assert.equal(drawn.height, 32);
    assert.equal(linear.image, canvas);
    assert.equal(linear.colorSpace, null);
    assert.equal(linear.needsUpdate, true);
    assert.deepEqual(rects, [[0, 0, 1, 1]]);

    const srgb = createCanvasTexture(fakeTHREE, 8, 8, () => {});
    assert.equal(srgb.colorSpace, 'srgb-space');
    assert.equal(srgb.needsUpdate, true);

    const glow = createGlowTexture(fakeTHREE, 128);
    assert.equal(glow.image, canvas);
    assert.equal(glow.needsUpdate, true);
    assert.equal(gradients.length, 1);
    const stops = gradients[0].stops;
    assert.deepEqual(stops.map(([offset]) => offset), [0, 0.25, 0.6, 1]);
    assert.match(stops[0][1], /rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*1\s*\)/);
    assert.match(stops[1][1], /rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*0?\.6\s*\)/);
    assert.match(stops[2][1], /rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*0?\.15\s*\)/);
    assert.match(stops[3][1], /rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*0\s*\)/);
    assert.deepEqual(rects[rects.length - 1], [0, 0, 128, 128]);
    assert.equal(fillStyles[fillStyles.length - 1], gradients[0]);
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});
