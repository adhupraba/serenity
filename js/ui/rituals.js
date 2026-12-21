import { $, $$, formatTime, on, setHidden } from '../util/dom.js';
import { clampTimerMinutes, driftPhase } from './drift-state.js';

const DEFAULT_HUE = '#E8C9A0';
const BREATHE_SWAP_MS = 4000;
const DRIFT_TICK_MS = 250;
const FADE_WINDOW_MS = 60000;

const fallbackOpen = new WeakSet();

function popoverIsOpen(el) {
  if (!el) return false;
  try {
    return el.matches(':popover-open');
  } catch {
    return !el.hidden;
  }
}

function showPopoverSafe(el) {
  if (!el) return;
  if (typeof el.showPopover === 'function') {
    try {
      if (!popoverIsOpen(el)) el.showPopover();
      el.hidden = false;
      fallbackOpen.delete(el);
      return;
    } catch {
      // fall through to the hidden attribute fallback
    }
  }
  el.hidden = false;
  fallbackOpen.add(el);
}

function hidePopoverSafe(el) {
  if (!el) return;
  if (typeof el.hidePopover === 'function' && popoverIsOpen(el)) {
    try {
      el.hidePopover();
      el.hidden = false;
      fallbackOpen.delete(el);
      return;
    } catch {
      // fall through to the hidden attribute fallback
    }
  }
  if (fallbackOpen.has(el) || typeof el.showPopover !== 'function' || !('popover' in el)) {
    el.hidden = true;
    fallbackOpen.delete(el);
  }
}

function isVisible(el) {
  if (!el || el.hidden) return false;
  if (typeof el.closest === 'function' && el.closest('[hidden]')) return false;
  if (typeof el.getClientRects === 'function') return el.getClientRects().length > 0;
  return true;
}

// Breathing guide + drift-off timer + sleep state.
// All DOM lookups happen inside the factory so the module is import-safe in Node.
export function createRituals({ stage, audio, announce, onHaloChange } = {}) {
  const doc = document;
  const body = doc.body;
  const halo = $('#breathe-halo');
  const caption = $('#breathe-caption');
  const breatheToggle = $('#breathe-toggle');
  const ritualBar = $('#ritual-bar');
  const driftToggle = $('#drift-toggle');
  const driftMenu = $('#drift-menu');
  const driftStatus = $('#drift-status');
  const wakeHint = $('#wake-hint');
  const sleepDim = $('#sleep-dim');
  const minuteButtons = $$('#drift-menu [data-minutes]');

  const state = {
    breathing: false,
    driftMinutes: 0,
    endsAt: null,
    remainingMs: 0,
    sleeping: false,
    fading: false,
    hiddenRemaining: null,
  };

  let breatheInterval = 0;
  let breathePhase = 'in';
  let driftInterval = 0;
  let fadingTotalMs = 0;
  let enteredViaSkip = false;
  let sleepTransitionTimer = 0;
  const unsubs = [];

  const listen = (target, type, fn, opts) => {
    if (!target) return;
    unsubs.push(on(target, type, fn, opts));
  };

  function isReduced() {
    let reduced = false;
    try {
      reduced = Boolean(stage?.isReducedMotion?.());
    } catch {
      reduced = false;
    }
    return reduced || body?.dataset.calm === 'on';
  }

  // ---- Breathing ----

  function clearBreatheInterval() {
    if (breatheInterval) {
      clearInterval(breatheInterval);
      breatheInterval = 0;
    }
  }

  function startBreathe() {
    state.breathing = true;
    breathePhase = 'in';
    if (caption) caption.textContent = 'breathe in';
    if (halo) {
      halo.classList.toggle('is-still', isReduced());
      setHidden(halo, false);
    }
    if (breatheToggle) breatheToggle.setAttribute('aria-pressed', 'true');
    clearBreatheInterval();
    breatheInterval = setInterval(() => {
      breathePhase = breathePhase === 'in' ? 'out' : 'in';
      if (caption) caption.textContent = breathePhase === 'in' ? 'breathe in' : 'breathe out';
    }, BREATHE_SWAP_MS);
    if (typeof announce === 'function') {
      announce('Breathing guide on. Breathe in… and out, slowly.');
    }
    if (typeof onHaloChange === 'function') onHaloChange(true);
  }

  function stopBreathe() {
    const wasBreathing = state.breathing;
    state.breathing = false;
    clearBreatheInterval();
    if (halo) {
      halo.classList.remove('is-still');
      setHidden(halo, true);
    }
    if (breatheToggle) breatheToggle.setAttribute('aria-pressed', 'false');
    if (caption) caption.textContent = 'breathe in';
    if (wasBreathing && typeof onHaloChange === 'function') onHaloChange(false);
  }

  function toggleBreathe(force) {
    const next = typeof force === 'boolean' ? force : !state.breathing;
    if (next === state.breathing) return;
    if (next) startBreathe();
    else stopBreathe();
  }

  function isBreathing() {
    return state.breathing;
  }

  // ---- Drift-off menu ----

  function isDriftMenuOpen() {
    return popoverIsOpen(driftMenu);
  }

  function openDriftMenu() {
    showPopoverSafe(driftMenu);
    if (driftToggle) driftToggle.setAttribute('aria-expanded', 'true');
  }

  function closeDriftMenu({ restoreFocus = true } = {}) {
    const wasOpen = isDriftMenuOpen();
    hidePopoverSafe(driftMenu);
    if (driftToggle) driftToggle.setAttribute('aria-expanded', 'false');
    if (!restoreFocus || !wasOpen || !driftToggle || !isVisible(driftToggle)) return;
    const active = doc.activeElement;
    if (!active || active === body || active === doc.documentElement || driftMenu?.contains(active)) {
      driftToggle.focus();
    }
  }

  function updateRadios(minutes) {
    for (const button of minuteButtons) {
      const value = Number(button.dataset.minutes);
      button.setAttribute('aria-checked', String(value === minutes));
    }
  }

  // ---- Drift-off countdown / sleep ----

  function clearDriftInterval() {
    if (driftInterval) {
      clearInterval(driftInterval);
      driftInterval = 0;
    }
  }

  function startDriftInterval() {
    clearDriftInterval();
    driftInterval = setInterval(tick, DRIFT_TICK_MS);
  }

  function clearSleepTransitionTimer() {
    if (sleepTransitionTimer) {
      clearTimeout(sleepTransitionTimer);
      sleepTransitionTimer = 0;
    }
  }

  function resetSleepVisuals() {
    clearSleepTransitionTimer();
    state.sleeping = false;
    state.fading = false;
    fadingTotalMs = 0;
    if (wakeHint) wakeHint.hidden = true;
    if (sleepDim) {
      sleepDim.style.transition = '';
      sleepDim.style.opacity = '0';
    }
  }

  function tick() {
    if (state.endsAt === null) return;
    const now = performance.now();
    state.remainingMs = Math.max(0, state.endsAt - now);
    const phase = driftPhase(state.remainingMs);
    const reduced = isReduced();

    if (phase === 'fading') {
      if (driftStatus) {
        driftStatus.textContent = `drifting off in ${formatTime(Math.ceil(state.remainingMs / 1000))}`;
      }
      if (!state.fading) {
        state.fading = true;
        if (!enteredViaSkip || state.remainingMs >= FADE_WINDOW_MS) {
          fadingTotalMs = FADE_WINDOW_MS;
          if (typeof audio?.sleepFade === 'function') audio.sleepFade(60);
        } else {
          fadingTotalMs = Math.max(state.remainingMs, 1);
          if (typeof audio?.sleepFade === 'function') audio.sleepFade(state.remainingMs / 1000);
        }
      }
      const progress = 1 - state.remainingMs / Math.max(1, fadingTotalMs);
      if (typeof stage?.setTimeScale === 'function') {
        stage.setTimeScale(reduced ? 1 : 1 - 0.88 * progress);
      }
      if (sleepDim) sleepDim.style.opacity = String(0.15 * Math.max(0, Math.min(1, progress)));
      return;
    }

    if (phase === 'done') {
      clearDriftInterval();
      state.sleeping = true;
      state.fading = false;
      state.remainingMs = 0;
      enteredViaSkip = false;
      if (driftStatus) driftStatus.textContent = '';
      if (typeof stage?.setTimeScale === 'function') stage.setTimeScale(reduced ? 1 : 0.12);
      if (sleepDim) {
        sleepDim.style.transition = '';
        sleepDim.style.opacity = '0.15';
      }
      if (wakeHint) wakeHint.hidden = false;
      if (typeof announce === 'function') announce('Drifting off.');
      return;
    }

    if (driftStatus) {
      driftStatus.textContent = `drifting off in ${formatTime(Math.ceil(state.remainingMs / 1000))}`;
    }
  }

  function setDriftMinutes(minutes) {
    const m = clampTimerMinutes(minutes);
    const wasFadingOrSleeping = state.fading || state.sleeping;
    clearDriftInterval();
    resetSleepVisuals();
    state.hiddenRemaining = null;
    enteredViaSkip = false;

    if (wasFadingOrSleeping) {
      if (typeof stage?.setTimeScale === 'function') stage.setTimeScale(1);
      if (typeof audio?.wakeFade === 'function') audio.wakeFade(2);
    }

    state.driftMinutes = m;
    updateRadios(m);
    closeDriftMenu();

    if (m === 0) {
      state.endsAt = null;
      state.remainingMs = 0;
      if (driftStatus) driftStatus.textContent = '';
      return;
    }

    const totalMs = m * 60000;
    state.endsAt = performance.now() + totalMs;
    state.remainingMs = totalMs;
    if (driftStatus) driftStatus.textContent = `drifting off in ${formatTime(Math.ceil(totalMs / 1000))}`;
    if (typeof announce === 'function') announce(`Drifting off in ${m} minutes.`);
    startDriftInterval();
    tick();
  }

  function getDriftMinutes() {
    return state.driftMinutes;
  }

  function skipDriftTo(remainingMs) {
    const numeric = Number(remainingMs);
    const rem = Math.max(0, Number.isFinite(numeric) ? numeric : 0);
    const active = state.endsAt !== null || state.sleeping || state.fading || state.driftMinutes > 0;
    if (!active) setDriftMinutes(5);

    const wasFadingOrSleeping = state.fading || state.sleeping;
    clearDriftInterval();
    resetSleepVisuals();
    if (wasFadingOrSleeping) {
      if (typeof stage?.setTimeScale === 'function') stage.setTimeScale(1);
      if (typeof audio?.wakeFade === 'function') audio.wakeFade(2);
    }

    state.driftMinutes = state.driftMinutes || 5;
    state.endsAt = performance.now() + rem;
    state.remainingMs = rem;
    state.hiddenRemaining = null;
    enteredViaSkip = true;
    updateRadios(state.driftMinutes);
    startDriftInterval();
    tick();
  }

  function wake() {
    if (!state.fading && !state.sleeping && state.endsAt === null) return;
    clearDriftInterval();
    state.sleeping = false;
    state.fading = false;
    state.driftMinutes = 0;
    state.endsAt = null;
    state.remainingMs = 0;
    state.hiddenRemaining = null;
    enteredViaSkip = false;
    fadingTotalMs = 0;
    updateRadios(0);
    if (driftStatus) driftStatus.textContent = '';
    if (typeof stage?.setTimeScale === 'function') stage.setTimeScale(1);
    if (typeof audio?.wakeFade === 'function') audio.wakeFade(2);
    if (sleepDim) {
      sleepDim.style.transition = 'opacity 2s linear';
      void sleepDim.offsetWidth;
      sleepDim.style.opacity = '0';
    }
    clearSleepTransitionTimer();
    sleepTransitionTimer = setTimeout(() => {
      sleepTransitionTimer = 0;
      if (sleepDim) sleepDim.style.transition = '';
    }, 2100);
    if (wakeHint) wakeHint.hidden = true;
    if (typeof announce === 'function') announce('Awake.');
  }

  function stopDrift() {
    clearDriftInterval();
    clearSleepTransitionTimer();
    state.sleeping = false;
    state.fading = false;
    state.driftMinutes = 0;
    state.endsAt = null;
    state.remainingMs = 0;
    state.hiddenRemaining = null;
    enteredViaSkip = false;
    fadingTotalMs = 0;
    updateRadios(0);
    if (driftStatus) driftStatus.textContent = '';
    if (typeof stage?.setTimeScale === 'function') stage.setTimeScale(1);
    if (typeof audio?.wakeFade === 'function') audio.wakeFade(0.6);
    if (sleepDim) {
      sleepDim.style.transition = '';
      sleepDim.style.opacity = '0';
    }
    if (wakeHint) wakeHint.hidden = true;
  }

  function setStop(stop) {
    stopBreathe();
    if (state.endsAt !== null || state.sleeping || state.fading) stopDrift();
    // Close the drift menu without pulling focus to the (possibly hidden) toggle.
    if (isDriftMenuOpen()) hidePopoverSafe(driftMenu);
    if (driftToggle) driftToggle.setAttribute('aria-expanded', 'false');
    const hue = (stop && stop.hue) || DEFAULT_HUE;
    if (halo) halo.style.setProperty('--hue', hue);
    if (ritualBar) ritualBar.style.setProperty('--hue', hue);
    if (halo) setHidden(halo, true);
    if (wakeHint) wakeHint.hidden = true;
  }

  function handleVisibility(hidden) {
    if (hidden) {
      if (state.endsAt !== null && !state.sleeping && state.hiddenRemaining === null) {
        state.hiddenRemaining = Math.max(0, state.endsAt - performance.now());
        clearDriftInterval();
      }
      return;
    }
    if (state.hiddenRemaining !== null) {
      const remaining = state.hiddenRemaining;
      state.hiddenRemaining = null;
      state.remainingMs = remaining;
      state.endsAt = performance.now() + remaining;
      startDriftInterval();
      tick();
    }
  }

  function getState() {
    return {
      breathing: state.breathing,
      driftMinutes: state.driftMinutes,
      remainingMs: state.remainingMs,
      sleeping: state.sleeping,
      fading: state.fading,
      menuOpen: isDriftMenuOpen(),
    };
  }

  // ---- Listeners ----

  listen(breatheToggle, 'click', () => toggleBreathe());

  listen(driftToggle, 'click', () => {
    if (isDriftMenuOpen()) closeDriftMenu();
    else openDriftMenu();
  });

  listen(driftMenu, 'toggle', (event) => {
    const open = event && typeof event.newState === 'string'
      ? event.newState === 'open'
      : isDriftMenuOpen();
    if (driftToggle) driftToggle.setAttribute('aria-expanded', String(open));
    if (!open) {
      const active = doc.activeElement;
      const focusLost = !active
        || active === body
        || active === doc.documentElement
        || (driftMenu && typeof driftMenu.contains === 'function' && driftMenu.contains(active));
      if (focusLost && isVisible(driftToggle)) driftToggle.focus();
    }
  });

  for (const button of minuteButtons) {
    listen(button, 'click', () => setDriftMinutes(button.dataset.minutes));
  }

  function dispose() {
    clearBreatheInterval();
    clearDriftInterval();
    clearSleepTransitionTimer();
    for (const off of unsubs.splice(0)) {
      try {
        off();
      } catch {
        // ignore teardown errors
      }
    }
    if (sleepDim) sleepDim.style.transition = '';
  }

  return {
    setStop,
    toggleBreathe,
    isBreathing,
    setDriftMinutes,
    getDriftMinutes,
    stopDrift,
    closeDriftMenu,
    isDriftMenuOpen,
    skipDriftTo,
    handleVisibility,
    wake,
    getState,
    dispose,
  };
}
