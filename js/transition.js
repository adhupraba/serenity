// Mist-veil transition orchestrator.
// One transition at a time; overlapping requests queue and only the newest
// pending request runs once the active one settles.
// This module touches no DOM at import time so it stays import-safe in Node.

export const COVER_MS = 850;
export const REVEAL_MS = 1050;
export const REDUCED_MS = 175;
export const EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';

const DEFAULT_VA = '#0E1626';
const DEFAULT_VB = '#263A5C';

function routeId(route) {
  if (!route || route.view !== 'stop' || !route.stop) return 'hub';
  return typeof route.stop === 'string' ? route.stop : route.stop.id ?? 'hub';
}

function sameRoute(a, b) {
  if (!a || !b) return false;
  if (a.view !== b.view) return false;
  if (a.view === 'hub') return true;
  return routeId(a) === routeId(b);
}

function htmlRoot() {
  if (typeof document === 'undefined' || !document) return null;
  return document.documentElement ?? null;
}

export function createTransition({ veilEl = null, stage = null, loadScene, shouldReduceMotion, hooks = {} } = {}) {
  let currentRoute = null;
  let currentScene = null;
  let busy = false;
  let pending = null;

  function callHook(name, ...args) {
    const fn = hooks && hooks[name];
    if (typeof fn !== 'function') return;
    try {
      fn(...args);
    } catch {
      // A hook failure must never leave the veil stuck or the queue wedged.
    }
  }

  function reducedNow() {
    try {
      return Boolean(typeof shouldReduceMotion === 'function' && shouldReduceMotion());
    } catch {
      return false;
    }
  }

  function setVeilColors(veil) {
    if (!veilEl || !veilEl.style) return;
    veilEl.style.setProperty('--va', veil?.[0] ?? DEFAULT_VA);
    veilEl.style.setProperty('--vb', veil?.[1] ?? DEFAULT_VB);
  }

  function setVeilOrigin(origin) {
    if (!veilEl || !veilEl.style) return;
    const ox = origin && Number.isFinite(Number(origin.x)) ? `${Number(origin.x)}px` : '50%';
    const oy = origin && Number.isFinite(Number(origin.y)) ? `${Number(origin.y)}px` : '50%';
    veilEl.style.setProperty('--ox', ox);
    veilEl.style.setProperty('--oy', oy);
  }

  async function playVeil(keyframes, duration) {
    if (!veilEl || typeof veilEl.animate !== 'function') return;
    let animation = null;
    try {
      animation = veilEl.animate(keyframes, {
        duration,
        easing: EASING,
        fill: 'forwards',
      });
    } catch {
      return;
    }
    if (animation && animation.finished && typeof animation.finished.then === 'function') {
      try {
        await animation.finished;
      } catch {
        // Cancelled animations reject; the transition still needs to settle.
      }
    }
    // With fill:'forwards' a finished animation keeps overriding inline styles;
    // cancel it now that the caller immediately commits the final inline state.
    try {
      if (animation && typeof animation.cancel === 'function') animation.cancel();
    } catch {
      // ignore
    }
  }

  function prepareVeil(opts) {
    if (!veilEl) return;
    setVeilOrigin(opts.origin);
    setVeilColors(opts.fromVeil);
    veilEl.hidden = false;
    if (veilEl.style) veilEl.style.visibility = 'visible';
  }

  async function coverVeil(opts, instant, reduced) {
    prepareVeil(opts);
    if (instant) {
      if (veilEl && veilEl.style) veilEl.style.opacity = '1';
      return;
    }
    if (!reduced) {
      const root = htmlRoot();
      if (root && root.classList) root.classList.add('is-veiling');
    }
    if (!veilEl) return;
    if (reduced) {
      await playVeil([{ opacity: 0 }, { opacity: 1 }], REDUCED_MS);
    } else {
      const ox = (opts.origin && Number.isFinite(Number(opts.origin.x)) ? `${Number(opts.origin.x)}px` : '50%');
      const oy = (opts.origin && Number.isFinite(Number(opts.origin.y)) ? `${Number(opts.origin.y)}px` : '50%');
      await playVeil(
        [
          { clipPath: `circle(0% at ${ox} ${oy})`, opacity: 0 },
          { clipPath: `circle(150% at ${ox} ${oy})`, opacity: 1 },
        ],
        COVER_MS,
      );
    }
    if (veilEl.style) veilEl.style.opacity = '1';
  }

  async function revealVeil(instant, reduced) {
    if (!veilEl) {
      const root = htmlRoot();
      if (root && root.classList) root.classList.remove('is-veiling');
      return;
    }
    if (!instant) {
      if (reduced) {
        await playVeil([{ opacity: 1 }, { opacity: 0 }], REDUCED_MS);
      } else {
        await playVeil([{ opacity: 1 }, { opacity: 0 }], REVEAL_MS);
      }
    }
    if (veilEl.style) {
      veilEl.style.opacity = '0';
      veilEl.style.visibility = 'hidden';
    }
    veilEl.hidden = true;
    const root = htmlRoot();
    if (root && root.classList) root.classList.remove('is-veiling');
  }

  async function perform(route, opts) {
    const instant = Boolean(opts.instant);
    const reduced = reducedNow();
    let veilShown = false;
    let veilSettled = false;

    try {
      callHook('beforeCover', route);

      await coverVeil(opts, instant, reduced);
      veilShown = true;

      let nextScene = null;
      try {
        nextScene = await loadScene(route);
      } catch (error) {
        callHook('onError', route, error);
        await revealVeil(instant, reduced);
        veilSettled = true;
        return;
      }

      try {
        if (stage && typeof stage.setScene === 'function') {
          stage.setScene(nextScene, { resetClock: true });
        }
      } catch (error) {
        // A throwing swap must fail like a load failure: notify the caller,
        // clean up the new scene if the stage never took it, and lift the veil.
        if (nextScene && nextScene !== currentScene) {
          try {
            if (typeof nextScene.dispose === 'function') nextScene.dispose();
          } catch {
            // ignore disposal failure
          }
        }
        callHook('onError', route, error);
        await revealVeil(instant, reduced);
        veilSettled = true;
        return;
      }
      if (nextScene && typeof nextScene.enter === 'function') {
        try {
          nextScene.enter();
        } catch {
          // A failing enter() must not wedge the transition.
        }
      }

      const prevRoute = currentRoute;
      const prevScene = currentScene;
      callHook('onSwap', prevRoute, route, nextScene);

      currentRoute = route;
      currentScene = nextScene;

      if (prevScene && prevScene !== nextScene) {
        try {
          if (typeof prevScene.dispose === 'function') prevScene.dispose();
        } catch {
          // Disposal should never trap the caller.
        }
      }

      if (opts.toVeil) setVeilColors(opts.toVeil);

      await revealVeil(instant, reduced);
      veilSettled = true;

      callHook('afterEntered', route, nextScene);
    } finally {
      if (veilShown && !veilSettled) {
        try {
          await revealVeil(true, reduced);
        } catch {
          // ignore cleanup failure
        }
      }
    }
  }

  async function runChain(route, opts) {
    busy = true;
    try {
      await perform(route, opts);
      while (pending) {
        const next = pending;
        pending = null;
        try {
          if (currentRoute && sameRoute(next.route, currentRoute)) continue;
          await perform(next.route, next.opts);
        } finally {
          next.resolve();
        }
      }
    } finally {
      busy = false;
      // Anything still queued when the chain unwinds is resolved so callers
      // never hang (e.g. a cancellation raced the final loop check).
      if (pending) {
        const left = pending;
        pending = null;
        left.resolve();
      }
    }
  }

  function go(route, options = {}) {
    const opts = {
      origin: options && options.origin ? options.origin : null,
      instant: Boolean(options && options.instant),
      fromVeil: options && options.fromVeil ? options.fromVeil : null,
      toVeil: options && options.toVeil ? options.toVeil : null,
    };

    if (busy) {
      return new Promise((resolve) => {
        if (pending) {
          const superseded = pending;
          pending = null;
          superseded.resolve();
        }
        pending = { route, opts, resolve };
      });
    }

    if (currentRoute && sameRoute(route, currentRoute)) {
      return Promise.resolve();
    }

    return runChain(route, opts);
  }

  function cancelPending() {
    if (!pending) return;
    const dropped = pending;
    pending = null;
    dropped.resolve();
  }

  return {
    go,
    cancelPending,
    isBusy() {
      return busy;
    },
    currentRoute() {
      return currentRoute;
    },
  };
}
