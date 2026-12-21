import * as THREE from 'three';
import { createRng, clamp, damp } from './util/math.js';
import { pickInitialTier, dprForTier, createQualityMonitor } from './quality.js';

const PRESS_THRESHOLD = 10;
const WARMUP_FRAMES = 30;

function normalizedFromClient(clientX, clientY) {
  return {
    x: (clientX / Math.max(1, window.innerWidth)) * 2 - 1,
    y: -((clientY / Math.max(1, window.innerHeight)) * 2 - 1),
  };
}

export function createStage({
  canvas = null,
  onPressResult = null,
  onQualityChange = null,
  onTick = null,
} = {}) {
  const targetCanvas = canvas ?? document.getElementById('stage');
  const body = document.body;

  const coarsePointer =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)').matches
      : false;

  let override = null;
  try {
    const raw = new URLSearchParams(window.location.search).get('quality');
    if (raw !== null && raw.trim() !== '') {
      const parsed = Number(raw);
      if (parsed === 0 || parsed === 1 || parsed === 2) override = parsed;
    }
  } catch {
    override = null;
  }

  let tier = pickInitialTier({
    coarsePointer,
    hardwareConcurrency: navigator.hardwareConcurrency,
    deviceMemory: navigator.deviceMemory,
    override,
  });
  const monitor = createQualityMonitor({ initialTier: tier });

  let width = window.innerWidth;
  let height = window.innerHeight;
  let currentDpr = dprForTier(tier, window.devicePixelRatio || 1);

  let available = false;
  let renderer = null;

  if (targetCanvas) {
    try {
      const probe = document.createElement('canvas').getContext('webgl2');
      if (probe) {
        // Release the feature-probe context before creating the real renderer.
        try {
          const lose = probe.getExtension('WEBGL_lose_context');
          if (lose && typeof lose.loseContext === 'function') lose.loseContext();
        } catch {
          // ignore probe teardown errors
        }
        renderer = new THREE.WebGLRenderer({
          canvas: targetCanvas,
          antialias: true,
          alpha: false,
          powerPreference: 'high-performance',
        });
        available = true;
      }
    } catch {
      renderer = null;
      available = false;
    }
  }

  if (available) {
    renderer.setPixelRatio(currentDpr);
    renderer.setSize(width, height, false);
    body.dataset.webgl = 'on';
  } else {
    renderer = null;
    body.dataset.webgl = 'off';
  }
  body.dataset.quality = String(tier);

  let handle = null;
  let reducedMotion = false;
  let scaleTarget = 1;
  let scaleCurrent = 1;
  let elapsed = 0;
  let last = null;
  let warmup = 0;
  let press = null;
  let disposed = false;
  let running = false;
  let rafId = 0;
  let resizeRaf = 0;

  const pointer = {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    has: false,
    rawX: 0,
    rawY: 0,
    prevX: 0,
    prevY: 0,
  };

  function clearPress() {
    press = null;
  }

  function applyTier(next) {
    const clamped = clamp(Math.round(Number(next) || 0), 0, 2);
    tier = clamped;
    currentDpr = dprForTier(tier, window.devicePixelRatio || 1);
    monitor.setTier(tier);
    if (renderer) {
      renderer.setPixelRatio(currentDpr);
      renderer.setSize(width, height, false);
    }
    body.dataset.quality = String(tier);
    if (handle) {
      handle.resize?.(width, height, currentDpr, tier);
      handle.setQuality?.(tier);
    }
    onQualityChange?.(tier);
  }

  function applyResize() {
    resizeRaf = 0;
    if (disposed || !available) return;
    width = window.innerWidth;
    height = window.innerHeight;
    currentDpr = dprForTier(tier, window.devicePixelRatio || 1);
    if (renderer) {
      renderer.setPixelRatio(currentDpr);
      renderer.setSize(width, height, false);
    }
    handle?.resize?.(width, height, currentDpr, tier);
  }

  function requestResize() {
    if (disposed) return;
    if (resizeRaf) return;
    resizeRaf = requestAnimationFrame(applyResize);
  }

  function onWindowPointerMove(e) {
    if (disposed) return;
    const type = e.pointerType || 'mouse';
    // Ignore secondary touch pointers while a primary touch press is active.
    if (type !== 'mouse' && e.isPrimary === false && press) return;
    const { x, y } = normalizedFromClient(e.clientX, e.clientY);
    pointer.rawX = x;
    pointer.rawY = y;
    if (!pointer.has) {
      pointer.has = true;
      pointer.x = pointer.prevX = x;
      pointer.y = pointer.prevY = y;
      pointer.vx = 0;
      pointer.vy = 0;
    }
    if (press && press.id === e.pointerId) {
      const dx = e.clientX - press.x;
      const dy = e.clientY - press.y;
      if (Math.hypot(dx, dy) > PRESS_THRESHOLD) press.moved = true;
    }
  }

  function onCanvasPointerDown(e) {
    if (disposed) return;
    if (press) return;
    const type = e.pointerType || 'mouse';
    if (type === 'mouse' && e.button !== 0) return;
    if (type !== 'mouse' && e.isPrimary === false) return;
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    try {
      targetCanvas.setPointerCapture?.(e.pointerId);
    } catch {
      // Pointer capture is best-effort; releases outside still arrive via window.
    }
  }

  function onWindowPointerUp(e) {
    if (disposed) return;
    if (!press || press.id !== e.pointerId) return;
    const current = press;
    press = null;
    const dx = e.clientX - current.x;
    const dy = e.clientY - current.y;
    if (current.moved || Math.hypot(dx, dy) > PRESS_THRESHOLD) return;
    if (!handle) return;
    const { x: nx, y: ny } = normalizedFromClient(e.clientX, e.clientY);
    const result = handle.pointerPress?.(nx, ny);
    if (result != null) {
      onPressResult?.(result, { nx, ny, px: e.clientX, py: e.clientY });
    }
  }

  function onWindowPointerCancel(e) {
    if (press && press.id === e.pointerId) press = null;
  }

  function onWindowPointerOut(e) {
    if (disposed) return;
    if (e.relatedTarget === null) {
      pointer.has = false;
      handle?.pointerLeave?.();
    }
  }

  function onWindowWheel(e) {
    if (disposed || coarsePointer || !handle) return;
    const target = e.target;
    if (target instanceof Element && target.closest('button, a, [popover]')) return;
    const delta = clamp(e.deltaY / 100, -1, 1);
    handle.wheel?.(delta, pointer.x, pointer.y);
  }

  function onVisibilityChange() {
    if (disposed) return;
    if (document.hidden) {
      stopLoop();
      last = null;
      press = null;
    } else {
      last = null;
      startLoop();
    }
  }

  function frame() {
    rafId = 0;
    if (disposed) {
      running = false;
      return;
    }
    if (document.hidden) {
      running = false;
      last = null;
      return;
    }

    const now = performance.now();
    let rawDt = 0;
    if (last === null) {
      rawDt = 0;
      last = now;
    } else {
      rawDt = clamp((now - last) / 1000, 0, 0.05);
      last = now;
    }

    scaleCurrent = damp(scaleCurrent, scaleTarget, 2, rawDt);
    const dt = rawDt * scaleCurrent;
    elapsed += dt;

    if (pointer.has) {
      pointer.x = damp(pointer.x, pointer.rawX, 10, rawDt);
      pointer.y = damp(pointer.y, pointer.rawY, 10, rawDt);
      const rawVx = rawDt > 0 ? (pointer.x - pointer.prevX) / rawDt : 0;
      const rawVy = rawDt > 0 ? (pointer.y - pointer.prevY) / rawDt : 0;
      pointer.vx = clamp(damp(pointer.vx, rawVx, 10, rawDt), -6, 6);
      pointer.vy = clamp(damp(pointer.vy, rawVy, 10, rawDt), -6, 6);
      pointer.prevX = pointer.x;
      pointer.prevY = pointer.y;
      if (handle) {
        handle.pointerMove?.(pointer.x, pointer.y, pointer.vx, pointer.vy);
      }
    }

    const activeHandle = handle;
    const activeRenderer = renderer;
    if (activeHandle && activeRenderer) {
      activeHandle.update?.(dt, elapsed);
      if (!disposed && handle === activeHandle && renderer === activeRenderer) {
        activeRenderer.render(activeHandle.scene, activeHandle.camera);

        if (warmup > 0) {
          warmup -= 1;
        } else if (rawDt > 0) {
          const nextTier = monitor.sample(rawDt * 1000);
          if (nextTier !== null) applyTier(nextTier);
        }
      }
    }

    if (!disposed) onTick?.(rawDt);

    if (!disposed && !document.hidden) {
      rafId = requestAnimationFrame(frame);
    } else {
      running = false;
    }
  }

  function startLoop() {
    if (disposed || running) return;
    running = true;
    rafId = requestAnimationFrame(frame);
  }

  function stopLoop() {
    running = false;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  // The tick loop also runs without WebGL so lightweight onTick consumers
  // (hub hover label, idle-dim pause) keep working; scene work stays skipped.
  document.addEventListener('visibilitychange', onVisibilityChange);
  if (available) {
    window.addEventListener('pointermove', onWindowPointerMove, { passive: true });
    window.addEventListener('pointerup', onWindowPointerUp, { passive: true });
    window.addEventListener('pointercancel', onWindowPointerCancel, { passive: true });
    window.addEventListener('pointerout', onWindowPointerOut, { passive: true });
    window.addEventListener('wheel', onWindowWheel, { passive: true });
    window.addEventListener('resize', requestResize);
    targetCanvas.addEventListener('pointerdown', onCanvasPointerDown, { passive: true });
  }
  startLoop();

  return {
    get available() {
      return available;
    },
    get renderer() {
      return renderer;
    },
    width() {
      return width;
    },
    height() {
      return height;
    },
    dpr() {
      return currentDpr;
    },
    quality() {
      return tier;
    },
    getTimeScale() {
      return scaleCurrent;
    },
    isReducedMotion() {
      return reducedMotion;
    },
    coarsePointer,
    getScene() {
      return handle;
    },
    getPointer() {
      return {
        x: pointer.x,
        y: pointer.y,
        vx: pointer.vx,
        vy: pointer.vy,
        has: pointer.has,
      };
    },
    setScene(nextHandle, { resetClock = true } = {}) {
      if (disposed) return;
      if (!available) {
        handle = null;
        return;
      }
      handle = nextHandle ?? null;
      clearPress();
      if (handle && resetClock) last = null;
      elapsed = 0;
      warmup = handle ? WARMUP_FRAMES : 0;
      monitor.reset();
    },
    setTimeScale(target) {
      if (Number.isFinite(target)) scaleTarget = Math.max(0, target);
    },
    setReducedMotion(bool) {
      reducedMotion = Boolean(bool);
      if (handle) handle.setReducedMotion?.(reducedMotion);
    },
    setQuality(nextTier) {
      if (disposed) return;
      if (nextTier === null || nextTier === undefined || nextTier === '') return;
      if (!Number.isFinite(Number(nextTier))) return;
      applyTier(nextTier);
    },
    createEnv({ timeOfDay = null, rng = createRng('serenity'), sfx = () => {} } = {}) {
      return {
        get width() {
          return width;
        },
        get height() {
          return height;
        },
        get dpr() {
          return currentDpr;
        },
        get quality() {
          return tier;
        },
        coarsePointer,
        rng,
        timeOfDay,
        isReducedMotion: () => reducedMotion,
        getTimeScale: () => scaleCurrent,
        sfx,
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      stopLoop();
      if (resizeRaf) {
        cancelAnimationFrame(resizeRaf);
        resizeRaf = 0;
      }
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (available) {
        window.removeEventListener('pointermove', onWindowPointerMove);
        window.removeEventListener('pointerup', onWindowPointerUp);
        window.removeEventListener('pointercancel', onWindowPointerCancel);
        window.removeEventListener('pointerout', onWindowPointerOut);
        window.removeEventListener('wheel', onWindowWheel);
        window.removeEventListener('resize', requestResize);
        targetCanvas?.removeEventListener('pointerdown', onCanvasPointerDown);
      }
      if (handle) {
        try {
          handle.dispose?.();
        } catch {
          // Disposal should never trap the caller.
        }
        handle = null;
      }
      press = null;
      if (renderer) {
        try {
          renderer.dispose();
        } catch {
          // Ignore renderer teardown errors.
        }
        renderer = null;
      }
    },
  };
}
