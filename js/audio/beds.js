// Serenity procedural fallback beds.
// Each bed is a tiny self-contained Web Audio graph connected into the
// engine's per-source gain node. Beds never assume the context stays open:
// every node operation is guarded so a context closing mid-fade never throws.

export const BED_NAMES = Object.freeze(['pond', 'air', 'ember', 'wind', 'bell']);

function rand(rng, min, max) {
  return min + rng() * (max - min);
}

function pick(rng, list) {
  const i = Math.min(list.length - 1, Math.max(0, Math.floor(rng() * list.length)));
  return list[i];
}

function clampRng(rng) {
  const fn = typeof rng === 'function' ? rng : Math.random;
  return () => {
    const v = Number(fn());
    if (!Number.isFinite(v)) return 0;
    if (v < 0) return 0;
    if (v >= 1) return 0.999999;
    return v;
  };
}

function makeNoiseBuffer(ctx, rng, seconds, kind = 'white') {
  const sr = ctx.sampleRate || 44100;
  const length = Math.max(1, Math.floor(sr * seconds));
  const fade = Math.min(Math.floor(sr * 0.05), Math.floor(length / 4));
  const rawLen = length + fade;
  const raw = new Float32Array(rawLen);
  for (let i = 0; i < rawLen; i++) raw[i] = rng() * 2 - 1;

  if (kind === 'pink') {
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < rawLen; i++) {
      const w = raw[i];
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      raw[i] = (b0 + b1 + b2 + w * 0.1848) * 0.22;
    }
  } else if (kind === 'brown') {
    let last = 0;
    for (let i = 0; i < rawLen; i++) {
      last = (last + 0.02 * raw[i]) / 1.02;
      raw[i] = last * 3.2;
    }
  }

  const data = new Float32Array(length);
  let peak = 0;
  for (let i = 0; i < length; i++) {
    let v;
    if (fade > 0 && i < fade) {
      const a = i / fade;
      v = raw[i] * a + raw[length + i] * (1 - a);
    } else {
      v = raw[i];
    }
    data[i] = v;
    const av = Math.abs(v);
    if (av > peak) peak = av;
  }
  // Normalise lightly so every bed sits at a predictable, gentle level.
  if (peak > 0) {
    const scale = 0.8 / peak;
    for (let i = 0; i < length; i++) data[i] *= scale;
  }

  const buffer = ctx.createBuffer(1, length, sr);
  const channel = buffer.getChannelData(0);
  if (channel && typeof channel.set === 'function') channel.set(data);
  else if (channel) for (let i = 0; i < length; i++) channel[i] = data[i];
  return buffer;
}

function inertBed() {
  return {
    stop() {},
    dispose() {},
  };
}

export function createBed(name, ctx, destination, { rng = Math.random } = {}) {
  if (!ctx || typeof ctx.createGain !== 'function' || typeof ctx.createOscillator !== 'function') {
    return inertBed();
  }
  if (!BED_NAMES.includes(name)) return inertBed();
  try {
    if (ctx.state === 'closed') return inertBed();
  } catch {
    return inertBed();
  }

  const random = clampRng(rng);
  const nodes = new Set();
  const sources = new Set();
  const timeouts = new Set();
  const intervals = new Set();
  let fadeTimer = null;
  let stopped = false;
  let disposed = false;

  let startTime = 0;
  try {
    startTime = ctx.currentTime || 0;
  } catch {
    startTime = 0;
  }

  let bedGain = null;
  try {
    bedGain = ctx.createGain();
    bedGain.gain.value = 0;
    bedGain.connect(destination);
    nodes.add(bedGain);
  } catch {
    return inertBed();
  }

  const levels = {
    pond: 0.5,
    air: 0.42,
    ember: 0.44,
    wind: 0.4,
    bell: 0.42,
  };
  const finalLevel = levels[name] ?? 0.4;
  let bedRampStart = startTime;
  let bedRampEnd = startTime;

  function alive() {
    if (stopped || disposed) return false;
    try {
      return ctx.state !== 'closed';
    } catch {
      return false;
    }
  }

  function makeGain(level = 0) {
    const g = ctx.createGain();
    g.gain.value = level;
    nodes.add(g);
    return g;
  }

  function makeFilter(type, freq, q) {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    nodes.add(f);
    return f;
  }

  function makeOsc(type, freq, detune = 0, when = startTime) {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = freq;
    if (detune) osc.detune.value = detune;
    nodes.add(osc);
    sources.add(osc);
    try {
      osc.start(when);
    } catch {
      // Context may have closed between creation and start.
    }
    return osc;
  }

  function addLfo(freq, depth, targetParam, type = 'sine') {
    const lfo = ctx.createOscillator();
    lfo.type = type;
    lfo.frequency.value = freq;
    const depthGain = ctx.createGain();
    depthGain.gain.value = depth;
    lfo.connect(depthGain);
    depthGain.connect(targetParam);
    nodes.add(lfo);
    nodes.add(depthGain);
    sources.add(lfo);
    try {
      lfo.start(startTime);
    } catch {
      // Ignore a closed context.
    }
    return lfo;
  }

  function makeNoiseSource(kind, seconds, buffer = null) {
    const buf = buffer || makeNoiseBuffer(ctx, random, seconds, kind);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    nodes.add(src);
    sources.add(src);
    try {
      src.start(startTime, rand(random, 0, seconds * 0.4));
    } catch {
      try {
        src.start(startTime);
      } catch {
        // Ignore.
      }
    }
    return { src, buffer: buf };
  }

  function trackTransient(source, others = []) {
    nodes.add(source);
    sources.add(source);
    for (const n of others) nodes.add(n);
    source.onended = () => {
      sources.delete(source);
      nodes.delete(source);
      try {
        source.disconnect();
      } catch {
        // Ignore.
      }
      for (const n of others) {
        nodes.delete(n);
        try {
          n.disconnect();
        } catch {
          // Ignore.
        }
      }
    };
  }

  function scheduleTimeout(fn, delayMs) {
    let id = null;
    id = setTimeout(() => {
      timeouts.delete(id);
      if (stopped || disposed) return;
      try {
        fn();
      } catch {
        // A closed context or failed node creation must never escape a timer.
      }
    }, Math.max(1, delayMs));
    timeouts.add(id);
    return id;
  }

  function scheduleInterval(fn, ms) {
    const id = setInterval(() => {
      if (stopped || disposed) return;
      try {
        if (ctx.state === 'closed') return;
        fn();
      } catch {
        // Ignore.
      }
    }, Math.max(50, ms));
    intervals.add(id);
    return id;
  }

  function playTone(freq, level, decay, { type = 'sine', attack = 0.02, when = null, detune = 0, connectTo = bedGain } = {}) {
    if (!alive()) return;
    const t = when == null ? ctx.currentTime : when;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = freq;
    if (detune) osc.detune.value = detune;
    const env = ctx.createGain();
    env.gain.value = 0;
    const peak = Math.max(0.0002, level);
    try {
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(peak, t + attack);
      env.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    } catch {
      env.gain.value = peak;
    }
    osc.connect(env);
    env.connect(connectTo);
    trackTransient(osc, [env]);
    try {
      osc.start(t);
      osc.stop(t + attack + decay + 0.06);
    } catch {
      // Ignore.
    }
  }

  function playPluck(freq, level = 0.045, decay = 1.6) {
    if (!alive()) return;
    const t = ctx.currentTime;
    const env = ctx.createGain();
    env.gain.value = 0;
    try {
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(level, t + 0.012);
      env.gain.exponentialRampToValueAtTime(0.0001, t + 0.012 + decay);
    } catch {
      env.gain.value = level;
    }
    env.connect(bedGain);
    nodes.add(env);

    const tri = ctx.createOscillator();
    tri.type = 'triangle';
    tri.frequency.value = freq;
    tri.connect(env);

    const partialGain = ctx.createGain();
    partialGain.gain.value = 0.28;
    const partial = ctx.createOscillator();
    partial.type = 'sine';
    partial.frequency.value = freq * 2;
    partial.connect(partialGain);
    partialGain.connect(env);
    nodes.add(partialGain);

    trackTransient(tri, [env, partial, partialGain]);
    nodes.add(partial);
    sources.add(partial);
    partial.onended = () => {
      sources.delete(partial);
      nodes.delete(partial);
      nodes.delete(partialGain);
      try {
        partial.disconnect();
      } catch {
        // Ignore.
      }
      try {
        partialGain.disconnect();
      } catch {
        // Ignore.
      }
    };
    try {
      tri.start(t);
      tri.stop(t + 0.012 + decay + 0.06);
      partial.start(t);
      partial.stop(t + 0.012 + decay + 0.06);
    } catch {
      // Ignore.
    }
  }

  // Schedules a repeating random event: fn() runs, then schedules next after rng delay.
  function scheduleRandomLoop(fn, minSec, maxSec, { firstMin = minSec, firstMax = maxSec } = {}) {
    const wait = (lo, hi) => rand(random, lo, hi) * 1000;
    function next(lo, hi) {
      scheduleTimeout(() => {
        if (!alive()) return;
        try {
          fn();
        } catch {
          // Ignore.
        }
        if (alive()) next(minSec, maxSec);
      }, wait(lo, hi));
    }
    next(firstMin, firstMax);
  }

  const builders = {
    pond() {
      // Three detuned pad oscillators through a slowly breathing lowpass.
      const padFilter = makeFilter('lowpass', 950, 0.6);
      addLfo(0.06, 450, padFilter.frequency);
      const padGain = makeGain(0.8);
      padFilter.connect(padGain);
      padGain.connect(bedGain);
      for (const [freq, type, level] of [
        [146.83, 'sine', 0.13],
        [220, 'triangle', 0.085],
        [369.99, 'sine', 0.06],
      ]) {
        const osc = makeOsc(type, freq, rand(random, -3, 3));
        const g = makeGain(level);
        osc.connect(g);
        g.connect(padFilter);
      }

      // Filtered-noise swells.
      const { src: noise } = makeNoiseSource('white', 4);
      const band = makeFilter('bandpass', 600, 0.4);
      const swell = makeGain(0.05);
      addLfo(0.08, 0.04, swell.gain);
      noise.connect(band);
      band.connect(swell);
      swell.connect(bedGain);

      // Sparse soft bell pings.
      scheduleRandomLoop(() => {
        playTone(pick(random, [587.33, 739.99, 880]), 0.05, 2.5, { attack: 0.03 });
      }, 9, 16);
    },

    air() {
      // Warm two-octave pad through a slow-moving lowpass.
      const padFilter = makeFilter('lowpass', 1000, 0.7);
      addLfo(0.04, 400, padFilter.frequency);
      const padGain = makeGain(0.8);
      padFilter.connect(padGain);
      padGain.connect(bedGain);
      for (const [freq, type, level] of [
        [261.63, 'sine', 0.085],
        [392, 'triangle', 0.06],
        [587.33, 'sine', 0.04],
      ]) {
        const osc = makeOsc(type, freq, rand(random, -4, 4));
        const g = makeGain(level);
        osc.connect(g);
        g.connect(padFilter);
      }

      // Looping bandpass noise gusts.
      const { src: noise } = makeNoiseSource('white', 4);
      const band = makeFilter('bandpass', 900, 0.5);
      const gust = makeGain(0.065);
      addLfo(0.05, 0.06, gust.gain);
      noise.connect(band);
      band.connect(gust);
      gust.connect(bedGain);
    },

    ember() {
      // Very low drone.
      const droneGain = makeGain(0.9);
      droneGain.connect(bedGain);
      for (const [freq, level] of [
        [82.41, 0.1],
        [123.47, 0.06],
      ]) {
        const osc = makeOsc('sine', freq, rand(random, -2, 2));
        const g = makeGain(level);
        osc.connect(g);
        g.connect(droneGain);
      }

      // Brown-ish filtered noise crackle bed.
      const { src: crackle, buffer: brownBuffer } = makeNoiseSource('brown', 3);
      const crackleFilter = makeFilter('bandpass', 900, 0.3);
      const crackleGain = makeGain(0.045);
      crackle.connect(crackleFilter);
      crackleFilter.connect(crackleGain);
      crackleGain.connect(bedGain);

      // Gentle hiss.
      const { src: hiss } = makeNoiseSource('white', 2);
      const hp = makeFilter('highpass', 3000, 0.7);
      const hissGain = makeGain(0.015);
      hiss.connect(hp);
      hp.connect(hissGain);
      hissGain.connect(bedGain);

      // Look-ahead crackle bursts.
      let nextBurst = startTime + rand(random, 1, 4);
      scheduleInterval(() => {
        if (!alive()) return;
        const now = ctx.currentTime;
        const lookahead = 0.6;
        let guard = 0;
        while (nextBurst < now + lookahead && guard++ < 8) {
          const t = Math.max(nextBurst, now + 0.01);
          const dur = rand(random, 0.04, 0.11);
          const src = ctx.createBufferSource();
          src.buffer = brownBuffer;
          src.loop = false;
          const env = ctx.createGain();
          env.gain.value = 0;
          const peak = rand(random, 0.5, 1.15);
          try {
            env.gain.setValueAtTime(0.0001, t);
            env.gain.linearRampToValueAtTime(peak, t + 0.008);
            env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
          } catch {
            env.gain.value = peak;
          }
          src.connect(env);
          env.connect(crackleFilter);
          trackTransient(src, [env]);
          try {
            src.start(t, rand(random, 0, 2.5), dur + 0.02);
            src.stop(t + dur + 0.03);
          } catch {
            // Ignore.
          }
          nextBurst += rand(random, 1, 4);
        }
      }, 250);
    },

    wind() {
      // Pink-noise gusts through two slow-moving bandpass filters.
      const { src: pink } = makeNoiseSource('pink', 4);
      const f1 = makeFilter('bandpass', 420, 0.5);
      const g1 = makeGain(0.06);
      addLfo(0.06, 0.045, g1.gain);
      pink.connect(f1);
      f1.connect(g1);
      g1.connect(bedGain);

      const f2 = makeFilter('bandpass', 1100, 0.6);
      const g2 = makeGain(0.04);
      addLfo(0.09, 0.03, g2.gain);
      pink.connect(f2);
      f2.connect(g2);
      g2.connect(bedGain);

      // Soft plucks.
      scheduleRandomLoop(() => {
        playPluck(pick(random, [293.66, 329.63, 369.99, 440, 493.88]), 0.045, 1.6);
      }, 5, 11);

      // Occasional high chime.
      scheduleRandomLoop(() => {
        playTone(pick(random, [1174.66, 1318.51, 1567.98]), 0.03, 2.4, { attack: 0.025 });
      }, 14, 26);
    },

    bell() {
      // Sustained soft chord with slow tremolo.
      const chordGain = makeGain(1);
      addLfo(0.07, 0.22, chordGain.gain);
      chordGain.connect(bedGain);
      for (const [freq, level] of [
        [220, 0.08],
        [329.63, 0.058],
        [554.37, 0.042],
        [830.61, 0.026],
      ]) {
        const osc = makeOsc('sine', freq, rand(random, -2, 2));
        const g = makeGain(level);
        osc.connect(g);
        g.connect(chordGain);
      }

      // Random bell partials.
      scheduleRandomLoop(() => {
        const fund = pick(random, [440, 554.37, 659.25, 830.61]);
        for (const [ratio, level, decay] of [
          [1, 0.05, 3],
          [2.76, 0.022, 3],
          [5.4, 0.009, 3],
        ]) {
          playTone(fund * ratio, level, decay, { attack: 0.015, when: ctx.currentTime });
        }
      }, 4, 9);
    },
  };

  try {
    // Initial gentle fade-in of the whole bed.
    const g = bedGain.gain;
    const now = Number(ctx.currentTime) || startTime;
    bedRampStart = now;
    bedRampEnd = now + 0.8;
    g.setValueAtTime(0, now);
    g.linearRampToValueAtTime(finalLevel, now + 0.8);
  } catch {
    // Ignore automation failures on exotic contexts.
  }

  try {
    builders[name]();
  } catch {
    // A failure during graph construction leaves an inert, cleanable bed.
    teardown();
    return inertBed();
  }

  function clearTimers() {
    for (const id of timeouts) clearTimeout(id);
    timeouts.clear();
    for (const id of intervals) clearInterval(id);
    intervals.clear();
    if (fadeTimer !== null) {
      clearTimeout(fadeTimer);
      fadeTimer = null;
    }
  }

  function teardown() {
    if (disposed) return;
    disposed = true;
    stopped = true;
    clearTimers();
    for (const src of [...sources]) {
      try {
        src.stop();
      } catch {
        // Already stopped or context closed.
      }
    }
    for (const node of [...nodes]) {
      try {
        node.disconnect();
      } catch {
        // Ignore.
      }
    }
    try {
      if (bedGain) bedGain.disconnect();
    } catch {
      // Ignore.
    }
    sources.clear();
    nodes.clear();
  }

  function stop(fadeSec = 0.8) {
    if (stopped || disposed) return;
    stopped = true;
    const sec = Math.max(0, Number(fadeSec) || 0);
    if (sec <= 0) {
      teardown();
      return;
    }
    for (const id of timeouts) clearTimeout(id);
    timeouts.clear();
    for (const id of intervals) clearInterval(id);
    intervals.clear();
    try {
      const now = Number(ctx.currentTime) || 0;
      const p = bedGain.gain;
      // AudioParam.value does not report live automation in browsers, so
      // derive the current fade-in level from the known linear ramp.
      let current = finalLevel;
      if (now <= bedRampStart) current = 0;
      else if (now < bedRampEnd) {
        current = finalLevel * ((now - bedRampStart) / (bedRampEnd - bedRampStart));
      }
      if (!Number.isFinite(current)) current = 0;
      try {
        if (typeof p.cancelAndHoldAtTime === 'function') p.cancelAndHoldAtTime(now);
        else if (typeof p.cancelScheduledValues === 'function') p.cancelScheduledValues(now);
      } catch {
        // Ignore.
      }
      try {
        p.setValueAtTime(current, now);
        p.linearRampToValueAtTime(0, now + sec);
      } catch {
        try {
          p.value = 0;
        } catch {
          // Ignore.
        }
      }
    } catch {
      // Context may be closed; teardown below still cleans up.
    }
    fadeTimer = setTimeout(() => {
      fadeTimer = null;
      teardown();
    }, sec * 1000 + 30);
  }

  function dispose() {
    teardown();
  }

  return { stop, dispose };
}
