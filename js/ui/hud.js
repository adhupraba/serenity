import { $, on, setHidden } from '../util/dom.js';

const HUB_TITLE = 'Serenity — a place to linger';
const SOUND_LABELS = {
  on: 'Sound on',
  off: 'Sound off',
  locked: 'Tap for sound',
};
const IDLE_DELAY_MS = 5000;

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

// HUD chrome: top bar, stop HUD content, intro card, help popover and idle dim.
// All DOM lookups happen inside the factory so the module is import-safe in Node.
export function createHud({ stops = [], actions = {} } = {}) {
  const doc = document;
  const body = doc.body;
  const root = doc.documentElement;

  const brand = $('#brand');
  const soundToggle = $('#sound-toggle');
  const soundLabel = $('#sound-label');
  const helpToggle = $('#help-toggle');
  const help = $('#help');
  const helpClose = $('#help-close');
  const calmToggle = $('#calm-motion-toggle');
  const creditsList = $('#credits-list');
  const hub = $('#hub');
  const hubTitle = $('#hub-title');
  const hubHint = $('#hub-hint');
  const stopHud = $('#stop-hud');
  const introCard = $('#intro-card');
  const introTitle = $('#intro-title');
  const introLine = $('#intro-line');
  const stopTitle = $('#stop-title');
  const stopLine = $('#stop-line');
  const nextStopEl = $('#next-stop');
  const live = $('#live');
  const breatheToggle = $('#breathe-toggle');
  const helpBackground = ['#stage', '#hud-top', '#hub', '#stop-hud', '#breathe-halo', '#wake-hint', '#drift-menu']
    .map((sel) => $(sel))
    .filter(Boolean);

  void hubTitle;

  function setBackgroundInert(inert) {
    for (const el of helpBackground) {
      if (!el) continue;
      if (inert) {
        el.setAttribute('inert', '');
        try {
          el.inert = true;
        } catch {
          // ignore
        }
      } else {
        el.removeAttribute('inert');
        try {
          el.inert = false;
        } catch {
          // ignore
        }
      }
    }
  }

  const originalHint = hubHint ? hubHint.textContent : '';
  const unsubs = [];
  const listen = (target, type, fn, opts) => {
    if (!target) return;
    unsubs.push(on(target, type, fn, opts));
  };

  const raf = typeof requestAnimationFrame === 'function'
    ? (fn) => requestAnimationFrame(fn)
    : (fn) => setTimeout(fn, 16);
  const cancelRaf = typeof cancelAnimationFrame === 'function'
    ? (id) => cancelAnimationFrame(id)
    : (id) => clearTimeout(id);

  let introFrame = 0;
  let introRevealTimer = 0;
  let introTimer = 0;
  let introFadeTimer = 0;
  let breatheOfferTimer = 0;
  let noticeTimer = 0;
  let idleTimer = 0;
  let pauseCount = 0;
  let helpPaused = false;

  // ---- Intro card ----

  function clearIntroTimers() {
    if (introFrame) {
      cancelRaf(introFrame);
      introFrame = 0;
    }
    if (introRevealTimer) {
      clearTimeout(introRevealTimer);
      introRevealTimer = 0;
    }
    if (introTimer) {
      clearTimeout(introTimer);
      introTimer = 0;
    }
    if (introFadeTimer) {
      clearTimeout(introFadeTimer);
      introFadeTimer = 0;
    }
  }

  function clearBreatheOffer() {
    if (breatheOfferTimer) {
      clearTimeout(breatheOfferTimer);
      breatheOfferTimer = 0;
    }
    if (breatheToggle) breatheToggle.classList.remove('is-offered');
  }

  function hideIntroCard() {
    clearIntroTimers();
    if (introCard) {
      introCard.classList.remove('is-visible');
      introCard.hidden = true;
    }
  }

  function showIntroCard(stop) {
    if (!introCard || !stop) return;
    clearIntroTimers();
    clearBreatheOffer();
    if (breatheToggle && stop.id === 'cloudfield') {
      // Cloudfield offers the breathing guide first (spec §7.5).
      breatheToggle.classList.add('is-offered');
      breatheOfferTimer = setTimeout(() => {
        breatheOfferTimer = 0;
        if (breatheToggle) breatheToggle.classList.remove('is-offered');
      }, 4600);
    }
    if (introTitle) introTitle.textContent = stop.title ?? '';
    if (introLine) introLine.textContent = stop.line ?? '';
    introCard.hidden = false;
    introCard.classList.remove('is-visible');
    void introCard.offsetWidth;

    let revealed = false;
    const reveal = () => {
      if (revealed) return;
      revealed = true;
      if (introFrame) {
        cancelRaf(introFrame);
        introFrame = 0;
      }
      if (introRevealTimer) {
        clearTimeout(introRevealTimer);
        introRevealTimer = 0;
      }
      if (introCard.hidden) return;
      introCard.classList.add('is-visible');
      introTimer = setTimeout(() => {
        introTimer = 0;
        introCard.classList.remove('is-visible');
        introFadeTimer = setTimeout(() => {
          introFadeTimer = 0;
          introCard.hidden = true;
        }, 700);
      }, 3500);
    };

    introFrame = raf(() => {
      introFrame = 0;
      reveal();
    });
    // If frames are throttled (hidden or headless tab), still reveal shortly.
    introRevealTimer = setTimeout(reveal, 150);
  }

  // ---- View / stop HUD ----

  function setView({ view = 'hub', stop = null, nextStop = null } = {}) {
    const onStop = view === 'stop' && Boolean(stop);
    hideIntroCard();
    clearBreatheOffer();
    if (body) body.dataset.view = onStop ? 'stop' : 'hub';

    if (onStop) {
      setHidden(hub, true);
      setHidden(stopHud, false);
      if (stopTitle) stopTitle.textContent = stop.title ?? '';
      if (stopLine) stopLine.textContent = stop.line ?? '';
      if (nextStop && nextStopEl) {
        nextStopEl.textContent = `Next · ${nextStop.title ?? ''}`;
        nextStopEl.href = `#/${nextStop.id}`;
      }
      if (brand) {
        brand.textContent = '← Serenity';
        brand.setAttribute('aria-label', 'Back to Serenity');
      }
      doc.title = `${stop.title ?? 'Serenity'} — Serenity`;
    } else {
      setHidden(stopHud, true);
      setHidden(hub, false);
      if (brand) {
        brand.textContent = 'Serenity';
        brand.removeAttribute('aria-label');
      }
      doc.title = HUB_TITLE;
    }
  }

  function setSoundState(state) {
    if (soundToggle) {
      soundToggle.dataset.soundState = state;
      soundToggle.setAttribute('aria-pressed', state === 'on' ? 'true' : 'false');
    }
    if (soundLabel) soundLabel.textContent = SOUND_LABELS[state] ?? SOUND_LABELS.off;
  }

  // ---- Help popover ----

  function populateCredits() {
    if (!creditsList) return;
    creditsList.textContent = '';
    const credited = (stops || []).filter((stop) => stop?.audio?.title);
    if (!credited.length) {
      const item = doc.createElement('li');
      item.textContent = 'Sounds are woven live in your browser.';
      creditsList.appendChild(item);
      return;
    }
    for (const stop of credited) {
      const { title, artist, license } = stop.audio;
      const item = doc.createElement('li');
      const strong = doc.createElement('strong');
      strong.textContent = title ?? '';
      item.appendChild(strong);
      item.appendChild(doc.createTextNode(` — ${artist || 'unknown artist'} `));
      if (license) {
        const span = doc.createElement('span');
        span.className = 'credit-license';
        span.textContent = `(${license})`;
        item.appendChild(span);
      }
      creditsList.appendChild(item);
    }
  }

  function isHelpOpen() {
    return popoverIsOpen(help);
  }

  function openHelp() {
    showPopoverSafe(help);
    setBackgroundInert(true);
    if (helpToggle) helpToggle.setAttribute('aria-expanded', 'true');
    pauseForHelp();
    populateCredits();
    if (helpClose) helpClose.focus();
  }

  function closeHelp() {
    hidePopoverSafe(help);
    setBackgroundInert(false);
    if (helpToggle) helpToggle.setAttribute('aria-expanded', 'false');
    resumeForHelp();
    if (helpToggle) helpToggle.focus();
  }

  function toggleHelp() {
    if (isHelpOpen()) closeHelp();
    else openHelp();
  }

  // ---- Calm motion switch ----

  function setCalmMotion(enabled) {
    if (!calmToggle) return;
    const on_ = Boolean(enabled);
    calmToggle.setAttribute('aria-checked', String(on_));
    calmToggle.classList.toggle('is-on', on_);
  }

  // ---- Idle dim ----

  function clearIdleTimer() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = 0;
    }
  }

  function isHudControlFocused() {
    const active = doc.activeElement;
    if (!active || active === body || active === root) return false;
    if (typeof active.matches !== 'function' || typeof active.closest !== 'function') return false;
    if (!active.closest('#hud-top, #stop-hud, #help, #drift-menu')) return false;
    return active.matches('a[href], button, input, select, textarea, [role="switch"], [role="radio"], [contenteditable="true"]');
  }

  function applyIdle() {
    idleTimer = 0;
    if (pauseCount > 0) return;
    if (isHudControlFocused()) return;
    if (body) body.classList.add('is-idle');
  }

  function scheduleIdle() {
    clearIdleTimer();
    if (pauseCount > 0) return;
    idleTimer = setTimeout(applyIdle, IDLE_DELAY_MS);
  }

  function onActivity() {
    if (body) body.classList.remove('is-idle');
    scheduleIdle();
  }

  function pauseIdleDim(paused) {
    if (paused) pauseCount += 1;
    else pauseCount = Math.max(0, pauseCount - 1);
    if (pauseCount > 0) {
      clearIdleTimer();
      if (body) body.classList.remove('is-idle');
    } else {
      scheduleIdle();
    }
  }

  function pauseForHelp() {
    if (helpPaused) return;
    helpPaused = true;
    pauseIdleDim(true);
  }

  function resumeForHelp() {
    if (!helpPaused) return;
    helpPaused = false;
    pauseIdleDim(false);
  }

  // ---- Misc ----

  function beginBusy() {
    if (body) body.dataset.transitioning = 'true';
  }

  function endBusy() {
    if (body) delete body.dataset.transitioning;
  }

  function announce(text) {
    if (!live) return;
    live.textContent = '';
    live.textContent = String(text ?? '');
  }

  function flashNotice(text) {
    if (!hubHint) return;
    if (noticeTimer) {
      clearTimeout(noticeTimer);
      noticeTimer = 0;
    }
    hubHint.textContent = String(text ?? '');
    noticeTimer = setTimeout(() => {
      noticeTimer = 0;
      if (hubHint) hubHint.textContent = originalHint;
    }, 6000);
  }

  // ---- Listeners ----

  listen(window, 'pointermove', onActivity, { passive: true });
  listen(window, 'pointerdown', onActivity, { passive: true });
  listen(window, 'keydown', onActivity, { passive: true });
  listen(window, 'focusin', onActivity, { passive: true });

  listen(soundToggle, 'click', () => {
    if (typeof actions.onSoundToggle === 'function') actions.onSoundToggle();
  });

  listen(helpToggle, 'click', () => toggleHelp());
  listen(helpClose, 'click', () => closeHelp());

  listen(help, 'toggle', (event) => {
    const open = event && typeof event.newState === 'string'
      ? event.newState === 'open'
      : isHelpOpen();
    if (helpToggle) helpToggle.setAttribute('aria-expanded', String(open));
    setBackgroundInert(open);
    if (open) {
      pauseForHelp();
    } else {
      resumeForHelp();
      const active = doc.activeElement;
      const focusLost = !active
        || active === body
        || active === root
        || (help && typeof help.contains === 'function' && help.contains(active));
      if (focusLost) {
        if (helpToggle) helpToggle.focus();
      }
    }
  });

  // Keep Tab cycling inside the open help dialog (the rest of the page is inert).
  listen(help, 'keydown', (event) => {
    if (event.key !== 'Tab' || !isHelpOpen() || !help) return;
    const focusables = [...help.querySelectorAll('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])')]
      .filter((el) => typeof el.getClientRects !== 'function' || el.getClientRects().length > 0);
    if (!focusables.length) return;
    const first = focusables[0];
    const lastEl = focusables[focusables.length - 1];
    const active = doc.activeElement;
    if (event.shiftKey) {
      if (active === first || !help.contains(active)) {
        event.preventDefault();
        lastEl.focus();
      }
    } else if (active === lastEl) {
      event.preventDefault();
      first.focus();
    }
  });

  listen(calmToggle, 'click', () => {
    if (!calmToggle) return;
    const current = calmToggle.getAttribute('aria-checked') === 'true';
    if (typeof actions.onCalmMotionToggle === 'function') {
      actions.onCalmMotionToggle(!current);
    }
  });

  populateCredits();
  scheduleIdle();

  function dispose() {
    clearIntroTimers();
    clearBreatheOffer();
    setBackgroundInert(false);
    if (noticeTimer) {
      clearTimeout(noticeTimer);
      noticeTimer = 0;
      if (hubHint) hubHint.textContent = originalHint;
    }
    clearIdleTimer();
    for (const off of unsubs.splice(0)) {
      try {
        off();
      } catch {
        // ignore teardown errors
      }
    }
    if (body) body.classList.remove('is-idle');
  }

  return {
    setView,
    showIntroCard,
    setSoundState,
    openHelp,
    closeHelp,
    toggleHelp,
    isHelpOpen,
    setCalmMotion,
    pauseIdleDim,
    beginBusy,
    endBusy,
    announce,
    flashNotice,
    dispose,
  };
}
