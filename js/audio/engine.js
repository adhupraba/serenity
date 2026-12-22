// Serenity Web Audio engine.
// One AudioContext and one master graph stay alive for the whole session.
// Nothing is created until unlock() is called from a user gesture.

import { BED_NAMES, createBed } from './beds.js';

export const MASTER_GAIN = 0.55;
export const CROSSFADE_SEC = 2.4;
export const TRACK_WAIT_MS = 1200;

const LATE_TRACK_WINDOW_MS = 1200;
const TRACK_CACHE_MAX = 2;
const INITIAL_FADE_SEC = 1.5;
const LATE_TRACK_FADE_SEC = 1.2;
const MASTER_RAMP_SEC = 0.4;
const STOP_FADE_SEC = 0.6;
// A blocked resume() (autoplay policy, e.g. a touch pointerdown that fires
// before the browser grants activation) can return a promise that never
// settles. Cap the wait so unlock() stays retryable and never wedges callers.
export const RESUME_WAIT_MS = 400;
const LATE_TRACK_BED = 'air';

export function equalPowerGains(t) {
  const x = Math.min(1, Math.max(0, Number(t) || 0));
  const angle = (x * Math.PI) / 2;
  return [Math.cos(angle), Math.sin(angle)];
}

export function equalPowerCurve(steps = 32) {
  const n = Math.max(2, Math.floor(Number(steps) || 32));
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    curve[i] = Math.sin((i / (n - 1)) * (Math.PI / 2));
  }
  return curve;
}

function reversedCurve(curve) {
  const out = new Float32Array(curve.length);
  for (let i = 0; i < curve.length; i++) out[i] = curve[curve.length - 1 - i];
  return out;
}

function clampCurve(curve, scale) {
  const out = new Float32Array(curve.length);
  const s = Math.min(1, Math.max(0, scale));
  for (let i = 0; i < curve.length; i++) out[i] = curve[i] * s;
  return out;
}

export function createAudioEngine({
  fetchImpl = globalThis.fetch?.bind(globalThis),
  Ctx = globalThis.AudioContext || globalThis.webkitAudioContext,
  createBedImpl = createBed,
  trackWaitMs = TRACK_WAIT_MS,
  crossfadeSec = CROSSFADE_SEC,
  masterGain = MASTER_GAIN,
  resumeWaitMs = RESUME_WAIT_MS,
  rng = Math.random,
} = {}) {
  const supported = Boolean(Ctx);
  let ctx = null;
  let master = null;
  let lowpass = null;
  let sfxGain = null;
  let unlocked = false;
  let enabled = true;
  let sleeping = false;
  let mode = 'off';
  let currentStop = null;
  let activeSource = null;
  let inflightStop = null;
  let masterRamp = null;
  let wasRunningBeforeHide = false;
  let isHidden = false;
  let disposed = false;
  let token = 0;
  let noiseBuffer = null;

  const liveSources = new Set();
  const pendingTimers = new Set();
  const cleanupTimers = new Set();
  // Decoded PCM buffers are large (~60–75 MB per track), so only keep a small
  // LRU: the incoming/active track plus the previous one.
  const trackCache = new Map();
  const settledTracks = new WeakSet();

  // ---- small helpers -----------------------------------------------------

  function isOpen() {
    if (!ctx) return false;
    try {
      return ctx.state !== 'closed';
    } catch {
      return false;
    }
  }

  // AudioParam.value does not report the live automated value in browsers, so
  // the master gain keeps its own analytic ramp state (linear ramps only).
  function masterValueAt(now) {
    if (!master) return 0;
    if (!masterRamp) {
      const v = Number(master.gain.value);
      return Number.isFinite(v) ? v : 0;
    }
    if (now <= masterRamp.start) return masterRamp.from;
    if (now >= masterRamp.end) return masterRamp.to;
    const k = (now - masterRamp.start) / (masterRamp.end - masterRamp.start);
    return masterRamp.from + (masterRamp.to - masterRamp.from) * k;
  }

  function rampGain(param, value, seconds) {
    if (!param || !ctx) return;
    const now = Number(ctx.currentTime) || 0;
    const current = masterValueAt(now);
    const dur = Math.max(0, Number(seconds) || 0);
    const target = Number(value) || 0;
    try {
      try {
        if (typeof param.cancelAndHoldAtTime === 'function') param.cancelAndHoldAtTime(now);
        else if (typeof param.cancelScheduledValues === 'function') param.cancelScheduledValues(now);
      } catch {
        // ignore
      }
      try {
        param.setValueAtTime(current, now);
        if (dur > 0) param.linearRampToValueAtTime(target, now + dur);
        else param.value = target;
      } catch {
        try {
          param.value = target;
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
    masterRamp = { from: current, to: target, start: now, end: now + dur };
  }

  function applyMaster(seconds) {
    if (!master) return;
    const target = enabled && !sleeping ? masterGain : 0;
    rampGain(master.gain, target, seconds);
  }

  function ensureContext() {
    if (ctx || disposed) return ctx;
    if (!Ctx) return null;
    try {
      ctx = new Ctx();
    } catch {
      ctx = null;
      return null;
    }
    try {
      // iOS Safari: declare playback audio so music is not muted by the
      // hardware ring/silent switch (AudioSession API, Safari 17+).
      const session = globalThis.navigator && globalThis.navigator.audioSession;
      if (session && typeof session === 'object') session.type = 'playback';
    } catch {
      // ignore — unsupported or restricted
    }
    try {
      master = ctx.createGain();
      const initialMaster = enabled && !sleeping ? masterGain : 0;
      master.gain.value = initialMaster;
      const initialNow = Number(ctx.currentTime) || 0;
      masterRamp = { from: initialMaster, to: initialMaster, start: initialNow, end: initialNow };

      lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.value = 14000;
      lowpass.Q.value = 0.5;

      sfxGain = ctx.createGain();
      sfxGain.gain.value = 0.5;

      lowpass.connect(master);
      master.connect(ctx.destination);
      sfxGain.connect(master);
    } catch {
      try {
        const p = ctx.close();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch {
        // ignore
      }
      ctx = null;
      master = null;
      lowpass = null;
      sfxGain = null;
      masterRamp = null;
      return null;
    }
    return ctx;
  }

  function baseFadeSec() {
    return activeSource ? crossfadeSec : INITIAL_FADE_SEC;
  }

  // ---- race timers -------------------------------------------------------

  function clearPendingTimers() {
    for (const id of pendingTimers) clearTimeout(id);
    pendingTimers.clear();
  }

  function addPendingTimer(fn, ms) {
    const id = setTimeout(() => {
      pendingTimers.delete(id);
      if (disposed) return;
      fn();
    }, ms);
    pendingTimers.add(id);
    return id;
  }

  function clearCleanupTimers() {
    for (const id of cleanupTimers) clearTimeout(id);
    cleanupTimers.clear();
  }

  // ---- source lifecycle --------------------------------------------------

  function rampSourceIn(gain, now, seconds) {
    const dur = Math.max(0.001, Number(seconds) || 0.001);
    try {
      gain.gain.setValueAtTime(0, now);
      if (typeof gain.gain.setValueCurveAtTime === 'function') {
        gain.gain.setValueCurveAtTime(equalPowerCurve(32), now, dur);
      } else {
        gain.gain.linearRampToValueAtTime(1, now + dur);
      }
    } catch {
      try {
        gain.gain.value = 1;
      } catch {
        // ignore
      }
    }
  }

  function cleanupSource(src) {
    if (!src || src.cleaned) return;
    src.cleaned = true;
    liveSources.delete(src);
    if (src.kind === 'track') {
      try {
        src.node.stop();
      } catch {
        // already stopped or closed
      }
      try {
        src.node.disconnect();
      } catch {
        // ignore
      }
    } else if (src.kind === 'bed') {
      try {
        src.bed.dispose();
      } catch {
        // ignore
      }
    }
    try {
      src.gain.disconnect();
    } catch {
      // ignore
    }
    if (activeSource === src) {
      activeSource = null;
      mode = 'off';
    }
  }

  function scheduleSourceStop(src, seconds) {
    const sec = Math.max(0, Number(seconds) || 0);
    if (sec <= 0) {
      cleanupSource(src);
      return;
    }
    const id = setTimeout(() => {
      cleanupTimers.delete(id);
      cleanupSource(src);
    }, sec * 1000 + 40);
    cleanupTimers.add(id);
    src.cleanupTimer = id;
  }

  function fadeOutSource(src, seconds) {
    if (!src) return;
    if (src.fadingOut || src.cleaned) return;
    src.fadingOut = true;
    const sec = Math.max(0, Number(seconds) || 0);
    try {
      if (ctx && isOpen()) {
        const now = Number(ctx.currentTime) || 0;
        const p = src.gain.gain;
        // Source gains ramp in on the equal-power curve; work out the current
        // gain analytically instead of trusting AudioParam.value.
        const elapsed = now - (src.startTime || 0);
        const dur = Number(src.fadeDur) || 0;
        let current = 1;
        if (dur > 0 && elapsed < dur) {
          const k = Math.min(1, Math.max(0, elapsed / dur));
          current = Math.sin(k * (Math.PI / 2));
        } else if (elapsed < 0) {
          current = 0;
        }
        current = Math.min(1, Math.max(0, current));
        const curve = equalPowerCurve(32);
        const down = clampCurve(reversedCurve(curve), current);
        try {
          if (typeof p.cancelAndHoldAtTime === 'function') p.cancelAndHoldAtTime(now);
          else if (typeof p.cancelScheduledValues === 'function') p.cancelScheduledValues(now);
        } catch {
          // ignore
        }
        try {
          p.setValueAtTime(current, now);
          if (sec > 0 && typeof p.setValueCurveAtTime === 'function') {
            p.setValueCurveAtTime(down, now, sec);
          } else if (sec > 0) {
            p.linearRampToValueAtTime(0, now + sec);
          } else {
            p.value = 0;
          }
        } catch {
          try {
            if (sec > 0) p.linearRampToValueAtTime(0, now + sec);
            else p.value = 0;
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // context closed mid-fade
    }
    scheduleSourceStop(src, sec);
  }

  function startTrackSource(buffer, fadeSec, stopId = null) {
    if (!ctx || !isOpen() || !lowpass) return false;
    let src = null;
    let gain = null;
    let node = null;
    try {
      const now = ctx.currentTime;
      const prev = activeSource;
      gain = ctx.createGain();
      gain.gain.value = 0;
      gain.connect(lowpass);
      rampSourceIn(gain, now, fadeSec);

      node = ctx.createBufferSource();
      node.buffer = buffer;
      node.loop = true;
      node.connect(gain);
      node.start(now);

      src = { kind: 'track', stopId, node, gain, startTime: now, fadeDur: fadeSec, fadingOut: false, cleaned: false };
      liveSources.add(src);
      activeSource = src;
      mode = 'track';
      if (prev && prev !== src) fadeOutSource(prev, fadeSec);
      return true;
    } catch {
      if (src) {
        cleanupSource(src);
      } else {
        if (node) {
          try {
            node.stop();
          } catch {
            // ignore
          }
          try {
            node.disconnect();
          } catch {
            // ignore
          }
        }
        if (gain) {
          try {
            gain.disconnect();
          } catch {
            // ignore
          }
        }
      }
      return false;
    }
  }

  function startBedSource(name, fadeSec, stopId = null) {
    if (!ctx || !isOpen() || !lowpass) return false;
    let gain = null;
    let bed = null;
    try {
      const now = ctx.currentTime;
      const prev = activeSource;
      gain = ctx.createGain();
      gain.gain.value = 0;
      gain.connect(lowpass);
      rampSourceIn(gain, now, fadeSec);

      const bedName = BED_NAMES.includes(name) ? name : LATE_TRACK_BED;
      bed = createBedImpl(bedName, ctx, gain, { rng });
      if (!bed) {
        try {
          gain.disconnect();
        } catch {
          // ignore
        }
        return false;
      }

      const src = { kind: 'bed', stopId, bed, gain, startTime: now, fadeDur: fadeSec, fadingOut: false, cleaned: false };
      liveSources.add(src);
      activeSource = src;
      mode = 'bed';
      if (prev && prev !== src) fadeOutSource(prev, fadeSec);
      return true;
    } catch {
      if (bed && typeof bed.dispose === 'function') {
        try {
          bed.dispose();
        } catch {
          // ignore
        }
      }
      if (gain) {
        try {
          gain.disconnect();
        } catch {
          // ignore
        }
      }
      return false;
    }
  }

  // ---- track loading -----------------------------------------------------

  function decode(ctxToUse, data) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const ok = (buf) => {
        if (!settled) {
          settled = true;
          resolve(buf);
        }
      };
      const fail = (err) => {
        if (!settled) {
          settled = true;
          reject(err || new Error('decode failed'));
        }
      };
      try {
        const result = ctxToUse.decodeAudioData(data, ok, fail);
        if (result && typeof result.then === 'function') {
          result.then(ok, fail);
        }
      } catch (error) {
        fail(error);
      }
    });
  }

  function touchTrackCache(src, promise) {
    if (trackCache.get(src) !== promise) return;
    trackCache.delete(src);
    trackCache.set(src, promise);
  }

  function evictTrackCache() {
    while (trackCache.size > TRACK_CACHE_MAX) {
      let victim = null;
      // Prefer dropping an old resolved buffer; keep in-flight fetches alive if possible.
      for (const [key, promise] of trackCache) {
        if (settledTracks.has(promise)) {
          victim = key;
          break;
        }
      }
      if (victim === null) victim = trackCache.keys().next().value;
      trackCache.delete(victim);
    }
  }

  function loadTrack(stop) {
    const audio = stop && stop.audio;
    const src = audio && typeof audio.src === 'string' ? audio.src : '';
    if (!src) return Promise.reject(new Error('no track'));
    if (trackCache.has(src)) {
      const cached = trackCache.get(src);
      touchTrackCache(src, cached);
      return cached;
    }
    if (!ctx) return Promise.reject(new Error('no context'));
    const promise = (async () => {
      if (typeof fetchImpl !== 'function') throw new Error('no fetch');
      const response = await fetchImpl(src);
      if (!response) throw new Error('no response');
      if (response.ok === false) throw new Error(`track fetch failed (${response.status})`);
      if (typeof response.arrayBuffer !== 'function') throw new Error('no arrayBuffer');
      const data = await response.arrayBuffer();
      if (!ctx || ctx.state === 'closed') throw new Error('context closed');
      const buffer = await decode(ctx, data);
      if (!buffer) throw new Error('no audio buffer');
      return buffer;
    })();
    trackCache.set(src, promise);
    evictTrackCache();
    promise.then(
      () => {
        settledTracks.add(promise);
      },
      () => {
        if (trackCache.get(src) === promise) trackCache.delete(src);
      },
    );
    return promise;
  }

  // ---- stop / track / bed orchestration ----------------------------------

  function beginStop(stop, myToken) {
    if (disposed || !ctx || !isOpen() || !unlocked || !enabled || !stop) return;
    inflightStop = stop;
    const audio = stop.audio;
    const src = audio && typeof audio.src === 'string' && audio.src ? audio.src : '';
    const bedName = BED_NAMES.includes(stop.bed) ? stop.bed : LATE_TRACK_BED;

    const live = () =>
      myToken === token &&
      !disposed &&
      currentStop === stop &&
      enabled &&
      unlocked &&
      isOpen();

    if (!src || typeof fetchImpl !== 'function') {
      startBedSource(bedName, baseFadeSec(), stop.id);
      if (inflightStop === stop) inflightStop = null;
      return;
    }

    let settled = false; // false | 'track' | 'bed' | 'timeout' | 'expired'
    let waitTimer = null;
    let lateTimer = null;

    const clearInflight = () => {
      if (inflightStop === stop) inflightStop = null;
    };

    const clearRace = () => {
      if (waitTimer !== null) {
        clearTimeout(waitTimer);
        pendingTimers.delete(waitTimer);
        waitTimer = null;
      }
      if (lateTimer !== null) {
        clearTimeout(lateTimer);
        pendingTimers.delete(lateTimer);
        lateTimer = null;
      }
    };

    const startResultTrack = (buffer) => {
      if (settled === 'timeout') {
        // Late arrival inside the graceful window: crossfade bed -> track.
        settled = 'track';
        clearRace();
        clearInflight();
        startTrackSource(buffer, LATE_TRACK_FADE_SEC, stop.id);
      } else {
        settled = 'track';
        clearRace();
        clearInflight();
        startTrackSource(buffer, baseFadeSec(), stop.id);
      }
    };

    const startResultBed = () => {
      settled = 'bed';
      clearRace();
      clearInflight();
      startBedSource(bedName, baseFadeSec(), stop.id);
    };

    const promise = loadTrack(stop);

    waitTimer = addPendingTimer(() => {
      waitTimer = null;
      if (!live() || settled) return;
      settled = 'timeout';
      clearInflight();
      startBedSource(bedName, baseFadeSec(), stop.id);
      if (!live()) return;
      lateTimer = addPendingTimer(() => {
        lateTimer = null;
        if (myToken === token && settled === 'timeout') {
          settled = 'expired';
          clearInflight();
        }
      }, LATE_TRACK_WINDOW_MS);
    }, Math.max(0, Number(trackWaitMs) || 0));

    promise.then(
      (buffer) => {
        if (!live()) return;
        if (settled === 'track' || settled === 'bed' || settled === 'expired') return;
        startResultTrack(buffer);
      },
      () => {
        if (!live()) return;
        if (settled) return;
        startResultBed();
      },
    );
  }

  function startCurrentIfNeeded() {
    if (disposed || !ctx || !isOpen() || !unlocked || !enabled) return;
    if (!currentStop) return;
    if (activeSource && activeSource.stopId === currentStop.id) return;
    if (inflightStop === currentStop) return;
    clearPendingTimers();
    const myToken = ++token;
    beginStop(currentStop, myToken);
  }

  // ---- public API --------------------------------------------------------

  async function unlock() {
    if (!supported || disposed) return false;
    if (!ensureContext()) return false;
    if (!ctx || ctx.state === 'closed') return false;
    if (ctx.state !== 'running') {
      // Call resume() synchronously (this is what must happen inside the user
      // gesture) but never wait forever: some browsers answer a blocked
      // resume with a promise that only settles once activation arrives.
      let timer = null;
      try {
        const p = ctx.resume();
        await Promise.race([
          Promise.resolve(p).then(() => undefined, () => undefined),
          new Promise((resolve) => {
            timer = setTimeout(resolve, Math.max(0, Number(resumeWaitMs) || 0));
          }),
        ]);
      } catch {
        // ignore — treated as not yet unlocked below
      } finally {
        if (timer !== null) clearTimeout(timer);
      }
    }
    if (disposed || !ctx) return false;
    if (ctx.state !== 'running') return false;
    unlocked = true;
    if (isHidden) {
      try {
        wasRunningBeforeHide = true;
        const p = ctx.suspend();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch {
        // ignore
      }
    }
    startCurrentIfNeeded();
    return true;
  }

  function setEnabled(value) {
    const next = Boolean(value);
    if (next === enabled) {
      // Still make sure master gain matches the desired state.
      if (ctx) applyMaster(MASTER_RAMP_SEC);
      if (next) startCurrentIfNeeded();
      return;
    }
    enabled = next;
    if (!next) {
      // Abort any in-flight track race so a stale attempt cannot block the
      // restart on re-enable. The resolved track buffer (if any) stays cached
      // and wins on the next attempt; otherwise the race starts fresh.
      if (inflightStop || pendingTimers.size > 0) {
        clearPendingTimers();
        token++;
        inflightStop = null;
      }
    }
    if (ctx) applyMaster(MASTER_RAMP_SEC);
    if (next) startCurrentIfNeeded();
  }

  async function setStop(stop) {
    if (disposed) return;
    if (stop == null) {
      stopCurrent(STOP_FADE_SEC);
      return;
    }
    if (currentStop && currentStop.id === stop.id) return;

    clearPendingTimers();
    const myToken = ++token;
    currentStop = stop;
    inflightStop = null;

    if (!unlocked || !ctx || !isOpen() || !enabled) {
      if (activeSource) {
        const prev = activeSource;
        activeSource = null;
        mode = 'off';
        fadeOutSource(prev, STOP_FADE_SEC);
      }
      return;
    }
    beginStop(stop, myToken);
  }

  function preload(stop) {
    if (!supported || !ctx || disposed || !isOpen()) return;
    const audio = stop && stop.audio;
    const src = audio && typeof audio.src === 'string' ? audio.src : '';
    if (!src) return;
    loadTrack(stop).catch(() => {});
  }

  function stopCurrent(fadeSec = STOP_FADE_SEC) {
    if (disposed) return;
    clearPendingTimers();
    token++;
    currentStop = null;
    inflightStop = null;
    const prev = activeSource;
    activeSource = null;
    mode = 'off';
    if (prev) fadeOutSource(prev, fadeSec);
  }

  function stopEngine({ fadeSec = 0.4 } = {}) {
    stopCurrent(Math.max(0, Number(fadeSec) || 0));
  }

  function getNoiseBuffer() {
    if (noiseBuffer) return noiseBuffer;
    const sr = ctx.sampleRate || 44100;
    const length = Math.max(1, Math.floor(sr * 1));
    const buffer = ctx.createBuffer(1, length, sr);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) channel[i] = rng() * 2 - 1;
    noiseBuffer = buffer;
    return buffer;
  }

  function playSfxChime(now) {
    const partials = [
      [660, 0.11],
      [660 * 2.01, 0.035],
      [660 * 3.02, 0.015],
    ];
    for (const [freq, level] of partials) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const env = ctx.createGain();
      env.gain.value = 0;
      env.gain.setValueAtTime(level, now);
      env.gain.exponentialRampToValueAtTime(0.0001, now + 1.8);
      osc.connect(env);
      env.connect(sfxGain);
      osc.start(now);
      osc.stop(now + 1.86);
      osc.onended = () => {
        try {
          osc.disconnect();
        } catch {
          // ignore
        }
        try {
          env.disconnect();
        } catch {
          // ignore
        }
      };
    }
  }

  function playSfxCrackle(now) {
    const buffer = getNoiseBuffer();
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1600;
    filter.Q.value = 0.8;
    filter.connect(sfxGain);

    let remaining = 3;
    const maybeDisconnectFilter = () => {
      remaining -= 1;
      if (remaining <= 0) {
        try {
          filter.disconnect();
        } catch {
          // ignore
        }
      }
    };

    const main = ctx.createBufferSource();
    main.buffer = buffer;
    const mainGain = ctx.createGain();
    mainGain.gain.value = 0;
    mainGain.gain.setValueAtTime(0.1, now);
    mainGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
    main.connect(mainGain);
    mainGain.connect(filter);
    main.start(now, rng() * 0.5, 0.47);
    main.stop(now + 0.47);
    main.onended = () => {
      try {
        main.disconnect();
      } catch {
        // ignore
      }
      try {
        mainGain.disconnect();
      } catch {
        // ignore
      }
      maybeDisconnectFilter();
    };

    for (let i = 0; i < 2; i++) {
      const delay = 0.06 + rng() * 0.08;
      const when = now + delay;
      const dur = 0.025;
      const grain = ctx.createBufferSource();
      grain.buffer = buffer;
      const env = ctx.createGain();
      env.gain.value = 0;
      env.gain.setValueAtTime(0.045, when);
      env.gain.exponentialRampToValueAtTime(0.0001, when + dur);
      grain.connect(env);
      env.connect(filter);
      grain.start(when, rng() * 0.9, dur + 0.005);
      grain.stop(when + dur + 0.02);
      grain.onended = () => {
        try {
          grain.disconnect();
        } catch {
          // ignore
        }
        try {
          env.disconnect();
        } catch {
          // ignore
        }
        maybeDisconnectFilter();
      };
    }
  }

  function sfx(name) {
    if (!supported || !ctx || !isOpen() || !unlocked || !enabled || !sfxGain) return;
    if (name !== 'chime' && name !== 'crackle') return;
    try {
      if (ctx.state === 'closed') return;
      const now = ctx.currentTime;
      if (name === 'chime') playSfxChime(now);
      else playSfxCrackle(now);
    } catch {
      // Never throw if the context is closed or suspended.
    }
  }

  function sleepFade(seconds) {
    sleeping = true;
    if (ctx && master) rampGain(master.gain, 0, seconds);
  }

  function wakeFade(seconds) {
    sleeping = false;
    if (ctx && master) rampGain(master.gain, enabled ? masterGain : 0, seconds);
  }

  function setHidden(hidden) {
    if (disposed) return;
    isHidden = Boolean(hidden);
    if (!ctx) return; // remembered and enforced when unlock() creates the context
    try {
      if (hidden) {
        if (ctx.state === 'running') {
          wasRunningBeforeHide = true;
          const p = ctx.suspend();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        }
      } else if (unlocked && wasRunningBeforeHide) {
        wasRunningBeforeHide = false;
        const p = ctx.resume();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
    } catch {
      // ignore
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    clearPendingTimers();
    clearCleanupTimers();
    token++;
    currentStop = null;
    inflightStop = null;
    const all = [...liveSources];
    activeSource = null;
    mode = 'off';
    for (const src of all) cleanupSource(src);
    liveSources.clear();
    try {
      if (sfxGain) sfxGain.disconnect();
    } catch {
      // ignore
    }
    try {
      if (lowpass) lowpass.disconnect();
    } catch {
      // ignore
    }
    try {
      if (master) master.disconnect();
    } catch {
      // ignore
    }
    try {
      if (ctx && ctx.state !== 'closed') {
        const p = ctx.close();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
    } catch {
      // ignore
    }
    ctx = null;
    master = null;
    lowpass = null;
    sfxGain = null;
    masterRamp = null;
    unlocked = false;
    wasRunningBeforeHide = false;
    noiseBuffer = null;
    trackCache.clear();
  }

  function diagnostics() {
    let contextState = 'none';
    if (ctx) {
      try {
        contextState = ctx.state;
      } catch {
        contextState = 'none';
      }
    }
    return {
      supported,
      unlocked,
      enabled,
      context: contextState,
      mode,
      stopId: currentStop ? currentStop.id : null,
      sleeping,
    };
  }

  return {
    get supported() {
      return supported;
    },
    get unlocked() {
      return unlocked;
    },
    get enabled() {
      return enabled;
    },
    isEnabled() {
      return enabled;
    },
    diagnostics,
    unlock,
    setEnabled,
    setStop,
    preload,
    stop: stopEngine,
    sfx,
    sleepFade,
    wakeFade,
    setHidden,
    dispose,
  };
}
