import { createPrefs } from './prefs.js';
import { STOPS, HUB, getStop, nextStop, stopIndex } from './scenes/manifest.js';
import { createRouter } from './router.js';
import { createStage } from './stage.js';
import { createAudioEngine } from './audio/engine.js';
import { createTransition } from './transition.js';
import { createHubUI } from './ui/hubUI.js';
import { createHud } from './ui/hud.js';
import { createRituals } from './ui/rituals.js';
import { timeOfDayForHour } from './util/day-time.js';
import { createRng } from './util/math.js';
import { $, on } from './util/dom.js';

// ---------------------------------------------------------------------------
// Error capture (included in window.__serenity.diagnostics().errors)
// ---------------------------------------------------------------------------

const pageErrors = [];
window.addEventListener('error', (event) => {
  pageErrors.push(String(event.message || event.error || 'error'));
});
window.addEventListener('unhandledrejection', (event) => {
  pageErrors.push(String(event.reason?.message || event.reason || 'rejection'));
});

// ---------------------------------------------------------------------------
// Preferences, reduced motion, identity
// ---------------------------------------------------------------------------

let storage = null;
try {
  storage = window.localStorage;
  storage.getItem('serenity.sound');
} catch {
  storage = null;
}
const prefs = createPrefs(storage);

const mq = typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : null;

function reducedMotion() {
  return prefs.calmMotion() || Boolean(mq && mq.matches);
}

const bootId = Math.random().toString(36).slice(2) + Date.now().toString(36);

// ---------------------------------------------------------------------------
// Orchestrator state
// ---------------------------------------------------------------------------

let state = 'loading';
let activeRoute = null;
let routeKey = 'hub';
let currentHandle = null;
let hubScene = null;
let currentStop = null;
let domHoveredId = null;
let domHoverPos = null;
let currentHoveredId = null;
let soundEnabled = prefs.soundOn();
let unlocked = false;
let unlockOffs = [];
let pillUnlockGesture = false;
let lastPause = false;

let hudRef = null;
let hubUIRef = null;
let ritualsRef = null;
let stageRef = null;
let audioRef = null;
let transitionRef = null;

function routeOf(routerRoute) {
  return routerRoute && routerRoute.view === 'stop'
    ? { view: 'stop', stop: routerRoute.stop }
    : { view: 'hub' };
}

function routeId(route) {
  return route && route.view === 'stop' && route.stop ? route.stop.id : 'hub';
}

function veilOf(route) {
  const stop = route && route.view === 'stop' ? route.stop : null;
  if (stop && Array.isArray(stop.veil)) return stop.veil;
  return HUB.veil;
}

function hueOf(route) {
  const stop = route && route.view === 'stop' ? route.stop : null;
  return (stop && stop.hue) || HUB.hue;
}

function envFor(stop) {
  return stageRef.createEnv({
    timeOfDay: stop && stop.timeOfDay ? timeOfDayForHour(new Date().getHours()) : null,
    rng: createRng(stop ? stop.id : 'hub'),
    sfx: (name) => audioRef.sfx(name),
  });
}

async function loadScene(route) {
  if (!stageRef.available) return null;
  if (route.view === 'hub') {
    const mod = await import('./scenes/hub.js');
    return mod.default(envFor(null));
  }
  const stop = route.stop;
  const href = new URL(stop.module, new URL('./scenes/manifest.js', import.meta.url)).href;
  const mod = await import(href);
  return mod.default(envFor(stop));
}

// ---------------------------------------------------------------------------
// Sound pill + first-gesture unlock
// ---------------------------------------------------------------------------

function currentSoundState() {
  if (!soundEnabled) return 'off';
  if (routeKey !== 'hub' && !unlocked) return 'locked';
  return 'on';
}

function syncSound() {
  audioRef.setEnabled(soundEnabled);
  hudRef.setSoundState(currentSoundState());
}

function removeUnlockListeners() {
  for (const off of unlockOffs.splice(0)) {
    try {
      off();
    } catch {
      // ignore
    }
  }
}

function finishUnlock(ok) {
  if (ok) {
    unlocked = true;
    removeUnlockListeners();
    if (soundEnabled && currentStop && routeKey !== 'hub') {
      try {
        const p = audioRef.setStop(currentStop);
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch {
        // ignore
      }
    }
  }
  syncSound();
  return unlocked;
}

function unlockAudio() {
  if (unlocked) return Promise.resolve(true);
  // Enter the engine synchronously so AudioContext creation and resume() run
  // inside the gesture handler itself. Every gesture event calls this again
  // until one succeeds: on touch, pointerdown fires before the browser grants
  // user activation (the first attempt is answered later or never), so the
  // pointerup/touchend/click events that follow must be allowed to retry.
  let attempt;
  try {
    attempt = audioRef.unlock();
  } catch {
    attempt = Promise.resolve(false);
  }
  return Promise.resolve(attempt)
    .catch(() => false)
    .then((ok) => finishUnlock(Boolean(ok)));
}

function onFirstGesture(event) {
  if (unlocked) return;
  // Remember when the unlocking gesture itself is aimed at the sound pill
  // (or the M shortcut) so the follow-up click/keypress keeps sound ON instead
  // of flipping the freshly unlocked state back off.
  if (soundEnabled && routeKey !== 'hub') {
    const key = event && event.type === 'keydown' ? event.key : null;
    const onPill = Boolean(
      event && event.target && typeof event.target.closest === 'function'
        && event.target.closest('#sound-toggle'),
    );
    if (key === 'm' || key === 'M' || onPill) pillUnlockGesture = true;
  }
  unlockAudio();
}

// pointerdown/keydown are the activation-carrying events for mouse and
// keyboard. Touch activation is granted at pointerup/touchend/click (not at
// pointerdown), so those must be listened to as well or mobile never unlocks.
for (const type of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) {
  unlockOffs.push(on(window, type, onFirstGesture, { capture: true, passive: true }));
}

function startCurrentStopForSound() {
  if (!unlocked || !soundEnabled || !currentStop || routeKey === 'hub') return;
  try {
    const p = audioRef.setStop(currentStop);
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch {
    // ignore
  }
}

function toggleSound() {
  const effective = currentSoundState();
  const fromLockedPill = pillUnlockGesture && effective === 'on' && routeKey !== 'hub';
  pillUnlockGesture = false;

  if (effective === 'locked' || fromLockedPill) {
    // A locked pill ("Tap for sound") or the click that completes an unlocking
    // gesture means "turn sound on": keep the preference true and never
    // persist 'off'.
    soundEnabled = true;
    if (unlocked) {
      startCurrentStopForSound();
      syncSound();
      hudRef.announce('Sound on.');
      return;
    }
    Promise.resolve(unlockAudio()).then((ok) => {
      if (!ok) return;
      startCurrentStopForSound();
      syncSound();
      hudRef.announce('Sound on.');
    });
    return;
  }

  soundEnabled = !soundEnabled;
  prefs.setSoundOn(soundEnabled);
  if (soundEnabled && !unlocked && routeKey !== 'hub') unlockAudio();
  if (soundEnabled) startCurrentStopForSound();
  syncSound();
  hudRef.announce(soundEnabled ? 'Sound on.' : 'Sound off.');
}

// ---------------------------------------------------------------------------
// Calm motion
// ---------------------------------------------------------------------------

function applyReducedMotion() {
  const reduced = reducedMotion();
  stageRef.setReducedMotion(reduced);
  document.body.dataset.calm = reduced ? 'on' : 'off';
  hudRef.setCalmMotion(reduced);
  return reduced;
}

function setCalmMotion(checked) {
  const before = reducedMotion();
  prefs.setCalmMotion(Boolean(checked));
  const reduced = applyReducedMotion();
  if (!checked && before && reduced) {
    // The OS reduced-motion preference still forces calm motion; the switch
    // stays checked (effective state) and we say why nothing changed.
    hudRef.announce('Reduced motion is controlled by your system.');
    return;
  }
  hudRef.announce(reduced ? 'Calm motion on.' : 'Calm motion off.');
}

// ---------------------------------------------------------------------------
// Hover label sync + idle-dim pause sync (driven from stage onTick)
// ---------------------------------------------------------------------------

function resetDomHover() {
  domHoveredId = null;
  domHoverPos = null;
  hubScene?.setHovered?.(null);
  hubUIRef?.setHoveredChip?.(null);
}

function syncHoverLabel() {
  if (state !== 'idle' || routeKey !== 'hub') return;
  if (transitionRef && transitionRef.isBusy()) return;
  // hubScene.getHovered() folds in the DOM hover id, so ignore it while a DOM
  // chip owns the hover: canvas hover must anchor at portalPosition, DOM hover
  // at the stored chip-rect centre. Without WebGL there is no hubScene and the
  // DOM chip alone drives the label.
  const canvasHov = hubScene && typeof hubScene.getHovered === 'function' && !domHoveredId
    ? (hubScene.getHovered() ?? null)
    : null;
  const hov = canvasHov ?? domHoveredId ?? null;
  hubUIRef?.setHoveredChip?.(canvasHov ?? null);
  if (hov === currentHoveredId) return;
  currentHoveredId = hov;
  if (!hov) {
    hubUIRef.showLabel(null);
    return;
  }
  const stop = getStop(hov);
  let position = null;
  if (canvasHov) {
    const portal = hubScene.portalPosition?.(hov) ?? null;
    // Float the label clear of the lantern's glow (hub.css lifts it 22px).
    if (portal) position = { x: portal.x, y: portal.y - 30 };
  }
  if (!position) position = domHoverPos;
  if (!position) position = { x: window.innerWidth / 2, y: window.innerHeight * 0.42 };
  hubUIRef.showLabel(stop, {
    x: position.x,
    y: position.y,
    anchor: canvasHov ? 'lantern' : 'chip',
  });
}

function onTick() {
  if (!hudRef || !ritualsRef || !hubUIRef) return;

  const rs = ritualsRef.getState();
  const pause = hudRef.isHelpOpen() || rs.breathing || rs.driftMinutes > 0 || rs.menuOpen;
  if (pause !== lastPause) {
    lastPause = pause;
    hudRef.pauseIdleDim(pause);
  }

  syncHoverLabel();
}

// ---------------------------------------------------------------------------
// Boot: stage, audio, router, UI, rituals, transition
// ---------------------------------------------------------------------------

state = 'loading';

const stage = createStage({
  onPressResult: (stopId, { px, py }) => {
    const stop = getStop(stopId);
    if (!stop) return;
    if (routeKey !== 'hub') return;
    router.go({ view: 'stop', stop }, { origin: { x: px, y: py } });
  },
  onTick,
});
stageRef = stage;

const audio = createAudioEngine();
audioRef = audio;

const router = createRouter();

const hud = createHud({
  stops: STOPS,
  actions: {
    onSoundToggle: () => toggleSound(),
    onCalmMotionToggle: (checked) => setCalmMotion(checked),
  },
});
hudRef = hud;

const hubUI = createHubUI({
  listEl: $('#stop-list'),
  labelEl: $('#hub-label'),
  labelTitleEl: $('#hub-label-title'),
  labelLineEl: $('#hub-label-line'),
  stops: STOPS,
  onSelect: (stop, origin) => router.go({ view: 'stop', stop }, { origin }),
  onHover: (id) => {
    domHoveredId = id;
    if (id) {
      const el = document.querySelector(`[data-stop="${id}"]`);
      if (el && typeof el.getBoundingClientRect === 'function') {
        const rect = el.getBoundingClientRect();
        domHoverPos = {
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        };
      } else {
        domHoverPos = null;
      }
    } else {
      domHoverPos = null;
    }
    hubScene?.setHovered?.(id);
  },
});
hubUIRef = hubUI;

const rituals = createRituals({
  stage,
  audio,
  announce: (text) => hud.announce(text),
});
ritualsRef = rituals;

const hubTitle = $('#hub-title');
if (hubTitle) hubTitle.setAttribute('tabindex', '-1');

const transition = createTransition({
  veilEl: $('#veil'),
  stage,
  loadScene,
  shouldReduceMotion: reducedMotion,
  hooks: {
    beforeCover() {
      state = 'transitioning';
      hud.beginBusy();
      hubUI.showLabel(null);
      resetDomHover();
      currentHoveredId = null;
    },
    onSwap(_prevRoute, route, scene) {
      const stop = route.view === 'stop' ? route.stop : null;
      activeRoute = route;
      routeKey = stop ? stop.id : 'hub';
      currentStop = stop;
      currentHandle = scene;
      hubScene = route.view === 'hub' ? scene : null;
      resetDomHover();
      currentHoveredId = null;

      hubUI.showLabel(null);
      hud.setView({
        view: route.view,
        stop: stop ?? null,
        nextStop: stop ? nextStop(stop.id) : null,
      });

      const body = document.body;
      body.style.setProperty('--hue', hueOf(route));
      const veil = veilOf(route);
      body.style.setProperty('--veil-a', veil[0] ?? HUB.veil[0]);
      body.style.setProperty('--veil-b', veil[1] ?? HUB.veil[1]);
      body.dataset.stop = stop ? stop.id : '';

      rituals.setStop(stop);
      try {
        const p = audio.setStop(stop);
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch {
        // ignore
      }

      if (stop) {
        const titleEl = $('#stop-title');
        if (titleEl && typeof titleEl.focus === 'function') {
          titleEl.focus({ preventScroll: true });
        }
        hud.announce(
          `Entered ${stop.title} — ${stop.line}. ${stopIndex(stop.id) + 1} of ${STOPS.length}.`,
        );
      } else {
        if (hubTitle && typeof hubTitle.focus === 'function') {
          hubTitle.focus({ preventScroll: true });
        }
        hud.announce('Back at Serenity. Choose a place to linger.');
      }

      syncSound();
    },
    afterEntered(route) {
      hud.endBusy();
      if (route.view === 'stop') hud.showIntroCard(route.stop);
      state = 'idle';
    },
    onError(route) {
      hud.endBusy();
      state = 'idle';
      hud.flashNotice('that light drifted out of reach');
      // Stay wherever we actually are (the previous scene is still on screen);
      // if there was none, fall back to the hub. Reconcile the URL silently so
      // it matches what is displayed and the failed route can be retried.
      const prev = transition.currentRoute();
      const target = prev && routeId(prev) !== 'hub' ? prev : { view: 'hub' };
      router.reconcile(target);
      if (routeId(target) === 'hub') {
        hud.announce('That place could not be reached. You are back at Serenity.');
      } else {
        hud.announce('That place could not be reached.');
      }
    },
  },
});
transitionRef = transition;

// Never leave an unhandled transition rejection and never wedge in 'transitioning'.
function guardTransition(promise) {
  if (!promise || typeof promise.catch !== 'function') return promise;
  return promise.catch(() => {
    hud.endBusy();
    if (state === 'transitioning') state = 'idle';
  });
}

router.onChange((r, meta) => {
  const target = routeOf(r);
  const fromVeil = activeRoute ? veilOf(activeRoute) : HUB.veil;
  const toVeil = veilOf(target);

  if (meta && meta.reason === 'init') {
    state = 'transitioning';
    guardTransition(transition.go(target, { instant: true, fromVeil, toVeil }));
    return;
  }

  const curr = transition.currentRoute();
  if (curr && routeId(curr) === routeId(target) && !transition.isBusy()) {
    // Same-route no-op (e.g. unknown hash while already on the hub).
    return;
  }

  state = 'transitioning';
  guardTransition(transition.go(target, {
    origin: meta?.origin ?? null,
    fromVeil,
    toVeil,
  }));
});

// ---------------------------------------------------------------------------
// Visibility, drift wake, shortcuts
// ---------------------------------------------------------------------------

document.addEventListener('visibilitychange', () => {
  const hidden = Boolean(document.hidden);
  audio.setHidden(hidden);
  rituals.handleVisibility(hidden);
});

function onDriftWake() {
  const rs = rituals.getState();
  if (rs.fading || rs.sleeping) rituals.wake();
}
on(window, 'pointerdown', onDriftWake, { capture: true, passive: true });
on(window, 'keydown', onDriftWake, { capture: true, passive: true });

function isEditableTarget(target) {
  if (!target || typeof target.matches !== 'function') return false;
  try {
    return target.matches('input, textarea, select, [contenteditable]');
  } catch {
    return false;
  }
}

// Listen on window so events dispatched on window (keyboard checks) and events
// bubbling up from focused controls both reach the shortcuts.
window.addEventListener('keydown', (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.repeat) return;
  if (isEditableTarget(event.target)) return;

  const key = event.key;
  if (key === 'Escape') {
    if (hud.isHelpOpen()) {
      hud.closeHelp();
      return;
    }
    if (rituals.isDriftMenuOpen()) {
      rituals.closeDriftMenu();
      return;
    }
    if (routeKey !== 'hub') {
      router.go({ view: 'hub' }, { origin: null });
    }
    return;
  }

  // Shift is only meaningful for `?`; Shift+M/B/digits are not plain shortcuts.
  if (event.shiftKey && key !== '?') return;

  if (hud.isHelpOpen()) {
    // While the help popover is open only `?` (toggle closed) and Escape act.
    if (key === '?') hud.toggleHelp();
    return;
  }

  if (rituals.isDriftMenuOpen()) {
    // Gate non-Esc shortcuts while the drift menu is open, like help.
    return;
  }

  if (key === 'm' || key === 'M') {
    toggleSound();
    return;
  }
  if (key === 'b' || key === 'B') {
    if (routeKey !== 'hub') rituals.toggleBreathe();
    return;
  }
  if (key === '?') {
    hud.toggleHelp();
    return;
  }
  if (key >= '1' && key <= '9') {
    if (routeKey !== 'hub') return;
    const stop = STOPS[Number(key) - 1];
    if (!stop) return;
    // Keyboard navigation blooms the veil from screen centre (spec §7.9).
    router.go({ view: 'stop', stop }, { origin: null });
  }
});

// Reduced-motion media query changes apply live.
if (mq) {
  if (typeof mq.addEventListener === 'function') {
    mq.addEventListener('change', applyReducedMotion);
  } else if (typeof mq.addListener === 'function') {
    mq.addListener(applyReducedMotion);
  }
}

// ---------------------------------------------------------------------------
// Debug / diagnostics API, then initial state and router start
// ---------------------------------------------------------------------------

window.__serenity = {
  bootId,
  get state() {
    return state;
  },
  get route() {
    return routeKey;
  },
  get sceneId() {
    const diag = currentHandle && typeof currentHandle.diagnostics === 'function'
      ? currentHandle.diagnostics()
      : null;
    return (diag && diag.id) || routeKey;
  },
  get scene() {
    return currentHandle;
  },
  // Test/debug helper for exercising the drift fade → sleep → wake path.
  rituals: {
    skipDriftTo: (remainingMs) => rituals.skipDriftTo(remainingMs),
  },
  diagnostics() {
    const diag = currentHandle && typeof currentHandle.diagnostics === 'function'
      ? currentHandle.diagnostics()
      : null;
    return {
      view: routeKey === 'hub' ? 'hub' : 'stop',
      webgl: document.body.dataset.webgl ?? 'off',
      quality: stage.quality(),
      dpr: stage.dpr(),
      coarsePointer: stage.coarsePointer,
      reducedMotion: reducedMotion(),
      calmMotion: prefs.calmMotion(),
      timeScale: stage.getTimeScale(),
      state,
      route: routeKey,
      sceneId: (diag && diag.id) || routeKey,
      bootId,
      scene: diag ?? null,
      audio: audio.diagnostics(),
      hud: { sound: currentSoundState() },
      rituals: rituals.getState(),
      hovered: currentHoveredId,
      errors: pageErrors.slice(),
    };
  },
};

applyReducedMotion();
syncSound();
router.start();
