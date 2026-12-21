import * as THREE from 'three';
import { STOPS, getStop } from '../../js/scenes/manifest.js';
import { createRng, clamp, damp } from '../../js/util/math.js';

const params = new URLSearchParams(window.location.search);
const sceneParam = params.get('scene') || 'hub';
const TOD = new Set(['dawn', 'day', 'dusk', 'night']);
const todParam = TOD.has(params.get('tod')) ? params.get('tod') : null;
const qualityRaw = Number.parseInt(params.get('quality') ?? '2', 10);
const quality = Number.isFinite(qualityRaw) ? clamp(qualityRaw, 0, 2) : 2;
const reduced = params.get('reduced') === '1' || params.get('reduced') === 'true';
const coarsePointer = params.get('coarse') === '1' || params.get('coarse') === 'true';

const state = {
  width: window.innerWidth,
  height: window.innerHeight,
  frames: 0,
  drawCalls: 0,
  triangles: 0,
  picked: null,
};
const sfx = [];

const probe = {
  ready: false,
  errors: [],
  scene: null,
  picked: null,
  diagnostics() {
    const handle = probe.scene;
    const sceneDiagnostics =
      handle && typeof handle.diagnostics === 'function' ? handle.diagnostics() : {};
    const hovered =
      handle && typeof handle.getHovered === 'function' ? handle.getHovered() : null;
    return {
      scene: sceneParam,
      width: state.width,
      height: state.height,
      frames: state.frames,
      drawCalls: state.drawCalls,
      triangles: state.triangles,
      sfxCount: sfx.length,
      lastSfx: sfx.length ? sfx[sfx.length - 1] : null,
      picked: probe.picked,
      hovered,
      ...sceneDiagnostics,
    };
  },
};
window.__probe = probe;

function pushError(error) {
  const message =
    error && typeof error === 'object' && error.stack
      ? String(error.stack)
      : String(error?.message ?? error ?? 'Unknown error');
  probe.errors.push(message);
}

window.addEventListener('error', (event) => {
  pushError(event.error ?? event.message ?? 'Unknown error');
});
window.addEventListener('unhandledrejection', (event) => {
  pushError(event.reason ?? 'Unhandled rejection');
});

async function init() {
  const knownIds = ['hub', ...STOPS.map((stop) => stop.id)];
  if (!knownIds.includes(sceneParam)) {
    throw new Error(`Unknown probe scene: "${sceneParam}" (expected hub or one of ${STOPS.map((s) => s.id).join(', ')})`);
  }
  const stop = getStop(sceneParam);

  const canvas = document.getElementById('probe-canvas');
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);

  const env = {
    width: window.innerWidth,
    height: window.innerHeight,
    dpr: renderer.getPixelRatio(),
    quality,
    coarsePointer,
    rng: createRng(sceneParam),
    timeOfDay: todParam ?? (stop?.timeOfDay ? 'dusk' : null),
    isReducedMotion: () => reduced,
    getTimeScale: () => 1,
    sfx: (name) => {
      sfx.push(name);
    },
  };

  const modulePath =
    sceneParam === 'hub' ? '../../js/scenes/hub.js' : `../../js/scenes/${sceneParam}.js`;
  const mod = await import(modulePath);
  const factory = mod.default ?? mod.createScene;
  if (typeof factory !== 'function') {
    throw new Error(`Scene module ${modulePath} does not export a createScene factory`);
  }

  const handle = factory(env);
  if (!handle || !handle.scene || !handle.camera) {
    throw new Error(`Scene factory for "${sceneParam}" did not return { scene, camera, ... }`);
  }
  probe.scene = handle;

  if (typeof handle.enter === 'function') handle.enter();
  state.width = window.innerWidth;
  state.height = window.innerHeight;
  handle.resize?.(state.width, state.height, renderer.getPixelRatio(), quality);

  // Pointer state, normalized to -1..1 (y up).
  let pointerSeen = false;
  let targetX = 0;
  let targetY = 0;
  let smoothX = 0;
  let smoothY = 0;
  let prevX = 0;
  let prevY = 0;
  let velX = 0;
  let velY = 0;
  let press = null;

  const toNormalized = (clientX, clientY) => ({
    x: (clientX / Math.max(1, window.innerWidth)) * 2 - 1,
    y: -((clientY / Math.max(1, window.innerHeight)) * 2 - 1),
  });

  const updatePointerTarget = (event) => {
    const point = toNormalized(event.clientX, event.clientY);
    targetX = point.x;
    targetY = point.y;
    if (!pointerSeen) {
      pointerSeen = true;
      smoothX = prevX = targetX;
      smoothY = prevY = targetY;
      velX = 0;
      velY = 0;
    }
    return point;
  };

  window.addEventListener(
    'pointermove',
    (event) => {
      updatePointerTarget(event);
      if (press && press.pointerId === event.pointerId) {
        const dx = event.clientX - press.startX;
        const dy = event.clientY - press.startY;
        if (Math.hypot(dx, dy) > 10) press.dragged = true;
      }
    },
    { passive: true },
  );

  window.addEventListener(
    'pointerdown',
    (event) => {
      if (!event.isPrimary) return;
      const type = event.pointerType || 'mouse';
      if (type !== 'mouse' && type !== 'pen' && type !== 'touch') return;
      if (type === 'mouse' && event.button !== 0) return;
      updatePointerTarget(event);
      press = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        dragged: false,
      };
    },
    { passive: true },
  );

  window.addEventListener(
    'pointerup',
    (event) => {
      if (!press || press.pointerId !== event.pointerId) return;
      const current = press;
      press = null;
      updatePointerTarget(event);
      const dx = event.clientX - current.startX;
      const dy = event.clientY - current.startY;
      if (Math.hypot(dx, dy) > 10) current.dragged = true;
      if (!current.dragged && Math.hypot(dx, dy) <= 10) {
        const result = handle.pointerPress?.(targetX, targetY);
        if (typeof result === 'string') {
          state.picked = result;
          probe.picked = result;
        }
      }
    },
    { passive: true },
  );

  window.addEventListener(
    'pointercancel',
    (event) => {
      if (press && press.pointerId === event.pointerId) press = null;
    },
    { passive: true },
  );

  window.addEventListener(
    'pointerout',
    (event) => {
      if (event.relatedTarget === null) {
        press = null;
        handle.pointerLeave?.();
      }
    },
    { passive: true },
  );

  if (!coarsePointer) {
    window.addEventListener(
      'wheel',
      (event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (target && target.closest('[popover], button, a')) return;
        updatePointerTarget(event);
        handle.wheel?.(clamp(event.deltaY / 100, -1, 1), targetX, targetY);
      },
      { passive: true },
    );
  }

  window.addEventListener('resize', () => {
    state.width = window.innerWidth;
    state.height = window.innerHeight;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(state.width, state.height, false);
    handle.resize?.(state.width, state.height, renderer.getPixelRatio(), quality);
  });

  let lastTime = performance.now();
  let elapsed = 0;

  const frame = (now) => {
    try {
      let rawDt = (now - lastTime) / 1000;
      lastTime = now;
      if (!Number.isFinite(rawDt) || rawDt < 0) rawDt = 0;
      const dt = Math.min(rawDt, 0.05);
      elapsed += dt;

      if (pointerSeen) {
        smoothX = damp(smoothX, targetX, 10, dt);
        smoothY = damp(smoothY, targetY, 10, dt);
        const rawVx = dt > 0 ? (smoothX - prevX) / dt : 0;
        const rawVy = dt > 0 ? (smoothY - prevY) / dt : 0;
        velX = damp(velX, rawVx, 10, dt);
        velY = damp(velY, rawVy, 10, dt);
        prevX = smoothX;
        prevY = smoothY;
        handle.pointerMove?.(smoothX, smoothY, velX, velY);
      }

      handle.update?.(dt, elapsed);
      renderer.render(handle.scene, handle.camera);

      state.frames += 1;
      state.drawCalls = renderer.info.render.calls;
      state.triangles = renderer.info.render.triangles;
      if (!probe.ready) probe.ready = true;
    } catch (error) {
      pushError(error);
      console.error(error);
      return;
    }
    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);
}

init().catch((error) => {
  pushError(error);
  console.error(error);
});
