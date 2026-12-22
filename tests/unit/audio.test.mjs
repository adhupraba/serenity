import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MASTER_GAIN,
  CROSSFADE_SEC,
  TRACK_WAIT_MS,
  equalPowerGains,
  equalPowerCurve,
  createAudioEngine,
} from '../../js/audio/engine.js';
import { BED_NAMES, createBed } from '../../js/audio/beds.js';

// ---------------------------------------------------------------------------
// Deterministic RNG and small async helpers
// ---------------------------------------------------------------------------

function seededRng(seed = 1) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const settle = () => sleep(5);

function makeStop(id, bed, src = `./audio/${id}.mp3`) {
  if (src === null) return { id, bed, audio: null };
  return { id, bed, audio: { src } };
}

// ---------------------------------------------------------------------------
// Minimal fake Web Audio graph
// ---------------------------------------------------------------------------

class FakeParam {
  constructor(value = 0) {
    this.value = value;
    this.calls = [];
  }
  setValueAtTime(v, t) {
    this.calls.push(['setValueAtTime', v, t]);
    this.value = v;
    return this;
  }
  linearRampToValueAtTime(v, t) {
    this.calls.push(['linearRampToValueAtTime', v, t]);
    this.value = v;
    return this;
  }
  exponentialRampToValueAtTime(v, t) {
    if (v === 0) throw new RangeError('exponential ramp target cannot be 0');
    this.calls.push(['exponentialRampToValueAtTime', v, t]);
    this.value = v;
    return this;
  }
  setValueCurveAtTime(curve, t, d) {
    this.calls.push(['setValueCurveAtTime', Array.from(curve), t, d]);
    this.value = curve[curve.length - 1];
    return this;
  }
  setTargetAtTime(v, t, c) {
    this.calls.push(['setTargetAtTime', v, t, c]);
    return this;
  }
  cancelScheduledValues(t) {
    this.calls.push(['cancelScheduledValues', t]);
    return this;
  }
  cancelAndHoldAtTime(t) {
    this.calls.push(['cancelAndHoldAtTime', t]);
    return this;
  }
  curveCalls() {
    return this.calls.filter((c) => c[0] === 'setValueCurveAtTime');
  }
  rampCalls(name) {
    return this.calls.filter((c) => c[0] === name);
  }
}

class FakeNode {
  constructor(ctx, kind) {
    this.ctx = ctx;
    this.kind = kind;
    this.connected = [];
    this.disconnected = false;
    ctx.nodes.push(this);
  }
  connect(dest) {
    this.connected.push(dest);
    return dest;
  }
  disconnect() {
    this.disconnected = true;
    this.connected = [];
  }
}

class FakeGain extends FakeNode {
  constructor(ctx) {
    super(ctx, 'gain');
    this.gain = new FakeParam(ctx.nextGainValue);
    ctx.nextGainValue = 1;
    ctx.gains.push(this);
  }
}

class FakeFilter extends FakeNode {
  constructor(ctx) {
    super(ctx, 'filter');
    this.type = 'lowpass';
    this.frequency = new FakeParam(350);
    this.Q = new FakeParam(1);
    this.detune = new FakeParam(0);
    ctx.filters.push(this);
  }
}

class FakeBufferSource extends FakeNode {
  constructor(ctx) {
    super(ctx, 'bufferSource');
    this.buffer = null;
    this.loop = false;
    this.onended = null;
    this.started = false;
    this.stopped = false;
    this.startCalls = [];
    this.stopCalls = [];
    ctx.bufferSources.push(this);
  }
  start(when = 0, offset = 0, duration) {
    if (this.ctx.failSourceStart) throw new Error('source start failed');
    this.started = true;
    this.startCalls.push([when, offset, duration]);
  }
  stop(when = 0) {
    this.stopped = true;
    this.stopCalls.push(when);
    if (typeof this.onended === 'function') this.onended();
  }
}

class FakeOscillator extends FakeNode {
  constructor(ctx) {
    super(ctx, 'oscillator');
    this.type = 'sine';
    this.frequency = new FakeParam(440);
    this.detune = new FakeParam(0);
    this.onended = null;
    this.started = false;
    this.stopped = false;
    this.startCalls = [];
    this.stopCalls = [];
    ctx.oscillators.push(this);
  }
  start(when = 0) {
    this.started = true;
    this.startCalls.push(when);
  }
  stop(when = 0) {
    this.stopped = true;
    this.stopCalls.push(when);
    if (typeof this.onended === 'function') this.onended();
  }
}

class FakeBuffer {
  constructor(channels, length, sampleRate) {
    this.numberOfChannels = channels;
    this.length = length;
    this.sampleRate = sampleRate;
    this.duration = length / sampleRate;
    this._channels = Array.from({ length: channels }, () => new Float32Array(length));
  }
  getChannelData(i) {
    return this._channels[i];
  }
}

function makeEnv() {
  const state = {
    instances: [],
    fetchCalls: [],
    decodeCalls: [],
    beds: [],
  };

  class FakeCtx {
    constructor() {
      this.sampleRate = 48000;
      this.state = 'suspended';
      this.currentTime = 0;
      this.destination = { kind: 'destination' };
      this.nodes = [];
      this.gains = [];
      this.filters = [];
      this.bufferSources = [];
      this.oscillators = [];
      this.buffers = [];
      this.nextGainValue = 1;
      this.resumeCalls = 0;
      this.suspendCalls = 0;
      this.closeCalls = 0;
      this.resumeBehavior = 'run'; // 'run' | 'stay' | 'throw'
      this.decodeImpl = null;
      this.failNodeCreation = false;
      this.failSourceStart = false;
      state.instances.push(this);
    }
    createGain() {
      if (this.failNodeCreation) throw new Error('context closed');
      return new FakeGain(this);
    }
    createBiquadFilter() {
      if (this.failNodeCreation) throw new Error('context closed');
      return new FakeFilter(this);
    }
    createBufferSource() {
      if (this.failNodeCreation) throw new Error('context closed');
      return new FakeBufferSource(this);
    }
    createOscillator() {
      if (this.failNodeCreation) throw new Error('context closed');
      return new FakeOscillator(this);
    }
    createBuffer(channels, length, sampleRate) {
      if (this.failNodeCreation) throw new Error('context closed');
      const buf = new FakeBuffer(channels, length, sampleRate);
      this.buffers.push(buf);
      return buf;
    }
    decodeAudioData(data) {
      state.decodeCalls.push(data);
      if (this.decodeImpl) return this.decodeImpl(data);
      return Promise.resolve({ marker: data?.marker ?? data, duration: 2, sampleRate: this.sampleRate });
    }
    async resume() {
      this.resumeCalls += 1;
      if (this.resumeBehavior === 'throw') throw new Error('not allowed');
      if (this.resumeBehavior === 'hang') return new Promise(() => {});
      if (this.resumeBehavior === 'run') {
        if (this.state !== 'closed') this.state = 'running';
      }
    }
    async suspend() {
      this.suspendCalls += 1;
      if (this.state === 'running') this.state = 'suspended';
    }
    async close() {
      this.closeCalls += 1;
      this.state = 'closed';
    }
  }

  function makeBedSpy() {
    return (name, ctx, destination, opts) => {
      const record = {
        name,
        ctx,
        destination,
        opts,
        stopCalls: 0,
        disposeCalls: 0,
        stop(fadeSec) {
          this.stopCalls += 1;
          this.lastFade = fadeSec;
        },
        dispose() {
          this.disposeCalls += 1;
        },
      };
      state.beds.push(record);
      return record;
    };
  }

  function defaultFetch(src, response = { ok: true, marker: src }) {
    return (url) => {
      state.fetchCalls.push(url);
      return Promise.resolve({
        ok: response.ok !== undefined ? response.ok : true,
        status: response.status ?? 200,
        arrayBuffer: async () => ({ marker: response.marker ?? url }),
      });
    };
  }

  return { state, Ctx: FakeCtx, bedSpy: makeBedSpy(), defaultFetch };
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

test('audio constants match the pinned interface', () => {
  assert.equal(MASTER_GAIN, 0.55);
  assert.equal(CROSSFADE_SEC, 2.4);
  assert.equal(TRACK_WAIT_MS, 1200);
});

test('equalPowerGains returns clamped equal-power pairs', () => {
  const near = (a, b) => Math.abs(a - b) < 1e-12;
  const [o0, n0] = equalPowerGains(0);
  assert.ok(near(o0, 1) && near(n0, 0));
  const [o1, n1] = equalPowerGains(1);
  assert.ok(near(o1, 0) && near(n1, 1));
  for (const t of [0, 0.1, 0.25, 0.5, 0.9, 1]) {
    const [oldGain, newGain] = equalPowerGains(t);
    assert.ok(near(oldGain * oldGain + newGain * newGain, 1), `t=${t}`);
    assert.ok(near(oldGain, Math.cos((t * Math.PI) / 2)));
    assert.ok(near(newGain, Math.sin((t * Math.PI) / 2)));
  }
  assert.deepEqual(equalPowerGains(-2), equalPowerGains(0));
  assert.deepEqual(equalPowerGains(4), equalPowerGains(1));
  const [lo, ln] = equalPowerGains(-0.5);
  assert.ok(near(lo, 1) && near(ln, 0));
  const [ho, hn] = equalPowerGains(1.5);
  assert.ok(near(ho, 0) && near(hn, 1));
});

test('equalPowerCurve builds a monotonic 0..1 fade-in curve', () => {
  const curve = equalPowerCurve(32);
  assert.ok(curve instanceof Float32Array);
  assert.equal(curve.length, 32);
  assert.equal(curve[0], 0);
  assert.equal(curve[31], 1);
  for (let i = 0; i < curve.length; i++) {
    const expected = Math.sin((i / (31)) * (Math.PI / 2));
    assert.ok(Math.abs(curve[i] - expected) < 1e-7, `i=${i}`);
    if (i > 0) assert.ok(curve[i] >= curve[i - 1]);
  }
  const reversed = Array.from(curve).reverse();
  // Old gain fades out on the reversed curve while new gain fades in on the
  // forward curve; squared gains should sum to ~1 along the transition.
  for (let i = 1; i < curve.length - 1; i++) {
    const sum = curve[i] * curve[i] + reversed[i] * reversed[i];
    assert.ok(Math.abs(sum - 1) < 1e-6, `i=${i} sum=${sum}`);
  }
  assert.equal(equalPowerCurve().length, 32);
});

test('BED_NAMES deep-equals the five pinned beds', () => {
  assert.deepEqual([...BED_NAMES], ['pond', 'air', 'ember', 'wind', 'bell']);
  assert.equal(BED_NAMES.length, 5);
});

// ---------------------------------------------------------------------------
// Unsupported engine (Ctx: null)
// ---------------------------------------------------------------------------

test('createAudioEngine({ Ctx: null }) is fully supported and inert', async () => {
  const engine = createAudioEngine({ Ctx: null });
  assert.equal(engine.supported, false);
  assert.equal(engine.unlocked, false);
  assert.equal(engine.isEnabled(), true);
  assert.deepEqual(engine.diagnostics(), {
    supported: false,
    unlocked: false,
    enabled: true,
    context: 'none',
    mode: 'off',
    stopId: null,
    sleeping: false,
  });

  const stop = makeStop('stillwater', 'pond');
  assert.equal(await engine.unlock(), false);
  await engine.setStop(stop);
  engine.preload(stop);
  engine.setEnabled(false);
  engine.setEnabled(true);
  engine.sfx('chime');
  engine.sfx('crackle');
  engine.sfx('unknown');
  engine.sleepFade(1);
  engine.wakeFade(1);
  assert.equal(engine.diagnostics().sleeping, false);
  engine.setHidden(true);
  engine.setHidden(false);
  await engine.stop();
  assert.doesNotThrow(() => engine.dispose());
  assert.doesNotThrow(() => engine.dispose());
  assert.deepEqual(engine.diagnostics(), {
    supported: false,
    unlocked: false,
    enabled: true,
    context: 'none',
    mode: 'off',
    stopId: null,
    sleeping: false,
  });
});

// ---------------------------------------------------------------------------
// Engine: context creation, unlock, graph
// ---------------------------------------------------------------------------

test('no AudioContext exists before unlock and setStop stays pending', async () => {
  const env = makeEnv();
  const engine = createAudioEngine({
    Ctx: env.Ctx,
    fetchImpl: () => Promise.reject(new Error('should not fetch before unlock')),
    createBedImpl: env.bedSpy,
  });

  assert.equal(env.state.instances.length, 0);
  await engine.setStop(makeStop('stillwater', 'pond'));
  engine.preload(makeStop('hush', 'ember'));
  assert.equal(env.state.instances.length, 0);
  assert.equal(env.state.fetchCalls.length, 0);
  assert.deepEqual(engine.diagnostics(), {
    supported: true,
    unlocked: false,
    enabled: true,
    context: 'none',
    mode: 'off',
    stopId: 'stillwater',
    sleeping: false,
  });

  const ok = await engine.unlock();
  assert.equal(ok, true);
  assert.equal(engine.unlocked, true);
  assert.equal(env.state.instances.length, 1);
  // The rejected fetch settles on a microtask, then the bed starts.
  await settle();
  assert.equal(engine.diagnostics().context, 'running');
  assert.equal(engine.diagnostics().mode, 'bed');
  assert.equal(env.state.beds.length, 1);
  assert.equal(env.state.beds[0].name, 'pond');

  const ctx = env.state.instances[0];
  // second unlock is idempotent
  assert.equal(await engine.unlock(), true);
  assert.equal(env.state.instances.length, 1);
  assert.equal(env.state.beds.length, 1);
  assert.equal(ctx.resumeCalls >= 1, true);
  engine.dispose();
});

test('unlock returns false when resume rejects and stays retryable', async () => {
  const env = makeEnv();
  let failResume = true;
  class FailingCtx extends env.Ctx {
    async resume() {
      this.resumeCalls += 1;
      if (failResume) throw new Error('not allowed');
      this.state = 'running';
    }
  }
  const engine = createAudioEngine({ Ctx: FailingCtx, fetchImpl: env.defaultFetch() });
  assert.equal(await engine.unlock(), false);
  assert.equal(engine.unlocked, false);
  assert.equal(engine.diagnostics().context, 'suspended');
  failResume = false;
  assert.equal(await engine.unlock(), true);
  assert.equal(engine.unlocked, true);
  assert.equal(engine.diagnostics().context, 'running');
  engine.dispose();
});

test('unlock does not hang when resume() never settles and a later gesture can retry', async () => {
  const env = makeEnv();
  class HangThenRunCtx extends env.Ctx {
    constructor() {
      super();
      this.hang = true;
    }
    async resume() {
      this.resumeCalls += 1;
      if (this.hang) return new Promise(() => {});
      this.state = 'running';
    }
  }
  const engine = createAudioEngine({ Ctx: HangThenRunCtx, fetchImpl: env.defaultFetch(), resumeWaitMs: 25 });
  const started = Date.now();
  assert.equal(await engine.unlock(), false);
  assert.equal(Date.now() - started < 500, true, 'blocked resume must time out promptly');
  assert.equal(engine.unlocked, false);
  assert.equal(engine.diagnostics().context, 'suspended');
  // A later gesture (e.g. touch pointerup/click) retries the same context.
  const ctxReal = env.state.instances[0];
  ctxReal.hang = false;
  assert.equal(await engine.unlock(), true);
  assert.equal(engine.unlocked, true);
  assert.equal(engine.diagnostics().context, 'running');
  assert.equal(ctxReal.resumeCalls >= 2, true);
  engine.dispose();
});

test('unlock stays locked when resume() resolves but the context remains suspended', async () => {
  const env = makeEnv();
  class StaySuspendedCtx extends env.Ctx {
    async resume() {
      this.resumeCalls += 1;
      this.state = 'suspended';
    }
  }
  const engine = createAudioEngine({ Ctx: StaySuspendedCtx, fetchImpl: env.defaultFetch(), resumeWaitMs: 25 });
  assert.equal(await engine.unlock(), false);
  assert.equal(engine.unlocked, false);
  assert.equal(engine.diagnostics().context, 'suspended');
  engine.dispose();
});

test('audio graph: sourceGain -> lowpass(14k, .5) -> master(.55) -> destination, sfxGain(.5) -> master', async () => {
  const env = makeEnv();
  const engine = createAudioEngine({
    Ctx: env.Ctx,
    fetchImpl: env.defaultFetch(),
    createBedImpl: env.bedSpy,
  });
  await engine.unlock();
  await engine.setStop(makeStop('stillwater', 'pond'));
  await settle();

  const ctx = env.state.instances[0];
  const master = ctx.gains.find((g) => g.gain.value === MASTER_GAIN);
  assert.ok(master, 'master gain node exists');
  assert.ok(master.connected.includes(ctx.destination), 'master connects to destination');

  const sfxGain = ctx.gains.find((g) => g.gain.value === 0.5);
  assert.ok(sfxGain, 'sfx gain node exists');
  assert.ok(sfxGain.connected.includes(master), 'sfxGain connects to master');

  const lowpass = ctx.filters.find((f) => f.type === 'lowpass');
  assert.ok(lowpass, 'lowpass filter exists');
  assert.equal(lowpass.frequency.value, 14000);
  assert.equal(lowpass.Q.value, 0.5);
  assert.ok(lowpass.connected.includes(master), 'lowpass connects to master');

  // Track source started with loop = true.
  assert.equal(ctx.bufferSources.length, 1);
  const track = ctx.bufferSources[0];
  assert.equal(track.loop, true);
  assert.equal(track.started, true);
  assert.equal(track.buffer.marker, './audio/stillwater.mp3');
  // Its per-source gain ramps 0 -> 1 with the equal power curve over 1.5 s.
  const sourceGain = ctx.gains.find((g) => g.gain.curveCalls().length > 0 && g.gain.curveCalls()[0][3] === 1.5);
  assert.ok(sourceGain, 'source gain with 1.5 s fade-in');
  const [method, curve, t, dur] = sourceGain.gain.curveCalls()[0];
  assert.equal(method, 'setValueCurveAtTime');
  assert.equal(curve.length, 32);
  assert.equal(curve[0], 0);
  assert.equal(curve[curve.length - 1], 1);
  assert.equal(dur, 1.5);
  assert.ok(sourceGain.connected.includes(lowpass), 'sourceGain feeds lowpass');
  assert.ok(track.connected.includes(sourceGain), 'track feeds sourceGain');

  const d = engine.diagnostics();
  assert.equal(d.mode, 'track');
  assert.equal(d.stopId, 'stillwater');
  assert.equal(d.unlocked, true);
  assert.equal(d.enabled, true);
  assert.equal(d.context, 'running');
  engine.dispose();
});

// ---------------------------------------------------------------------------
// Engine: track vs bed fallback and timing
// ---------------------------------------------------------------------------

test('track fetch failure falls back to the stop bed without unhandled rejection', async () => {
  const env = makeEnv();
  const engine = createAudioEngine({
    Ctx: env.Ctx,
    fetchImpl: () => Promise.reject(new Error('network down')),
    createBedImpl: env.bedSpy,
  });
  await engine.unlock();
  await engine.setStop(makeStop('hush', 'ember'));
  await settle();
  assert.equal(env.state.beds.length, 1);
  assert.equal(env.state.beds[0].name, 'ember');
  const d = engine.diagnostics();
  assert.equal(d.mode, 'bed');
  assert.equal(d.stopId, 'hush');
  assert.equal(env.state.instances[0].bufferSources.length, 0);
  engine.dispose();
});

test('HTTP 404 and invalid bed names fall back to air', async () => {
  const env = makeEnv();
  const engine = createAudioEngine({
    Ctx: env.Ctx,
    fetchImpl: env.defaultFetch('x', { ok: false, status: 404 }),
    createBedImpl: env.bedSpy,
  });
  await engine.unlock();
  await engine.setStop(makeStop('silentink', 'not-a-bed'));
  await settle();
  assert.equal(env.state.beds.length, 1);
  assert.equal(env.state.beds[0].name, 'air');
  assert.equal(engine.diagnostics().mode, 'bed');
  engine.dispose();
});

test('missing audio or missing src skips fetching and starts the bed immediately', async () => {
  const env = makeEnv();
  const engine = createAudioEngine({
    Ctx: env.Ctx,
    fetchImpl: env.defaultFetch(),
    createBedImpl: env.bedSpy,
  });
  await engine.unlock();
  await engine.setStop(makeStop('quietgarden', 'wind', null));
  assert.equal(env.state.fetchCalls.length, 0);
  assert.equal(env.state.beds.length, 1);
  assert.equal(env.state.beds[0].name, 'wind');
  assert.equal(engine.diagnostics().mode, 'bed');
  await engine.setStop({ id: 'empty', bed: 'bell', audio: {} });
  assert.equal(env.state.fetchCalls.length, 0);
  assert.equal(env.state.beds.length, 2);
  assert.equal(env.state.beds[1].name, 'bell');
  engine.dispose();
});

test('slow track: bed starts after trackWaitMs, late track crossfades in over 1.2 s', async () => {
  const env = makeEnv();
  let resolveResponse;
  const fetchImpl = (url) => {
    env.state.fetchCalls.push(url);
    return new Promise((resolve) => {
      resolveResponse = resolve;
    });
  };
  const engine = createAudioEngine({
    Ctx: env.Ctx,
    fetchImpl,
    createBedImpl: env.bedSpy,
    trackWaitMs: 20,
  });
  await engine.unlock();
  await engine.setStop(makeStop('stillwater', 'pond'));
  await sleep(8);
  assert.equal(env.state.beds.length, 0, 'still waiting within the track wait window');
  await sleep(35);
  assert.equal(env.state.beds.length, 1);
  assert.equal(env.state.beds[0].name, 'pond');
  assert.equal(engine.diagnostics().mode, 'bed');

  // Track arrives inside the 1200 ms late window (bed has finished its fade-in).
  env.state.instances[0].currentTime = 2;
  resolveResponse({ ok: true, arrayBuffer: async () => ({ marker: 'late-track' }) });
  await settle();
  assert.equal(engine.diagnostics().mode, 'track');
  const ctx = env.state.instances[0];
  assert.equal(ctx.bufferSources.length, 1);
  assert.equal(ctx.bufferSources[0].buffer.marker, 'late-track');
  assert.equal(ctx.bufferSources[0].loop, true);

  // Track fade-in is 1.2 s; the bed's per-source gain fades out over 1.2 s.
  const trackGain = ctx.gains.find((g) => g.gain.curveCalls().some((c) => c[3] === 1.2 && c[1][c[1].length - 1] === 1));
  assert.ok(trackGain, 'late track source gain has 1.2 s fade-in');
  const bedSourceGain = env.state.beds[0].destination;
  const fadeOut = bedSourceGain.gain.curveCalls().find((c) => c[3] === 1.2);
  assert.ok(fadeOut, 'bed source gain fades out over 1.2 s');
  assert.ok(fadeOut[1][0] > 0.9 && fadeOut[1][fadeOut[1].length - 1] < 0.1, 'bed fade-out uses reversed curve');

  // Disposing cleans up the still-fading bed immediately.
  engine.dispose();
  assert.equal(env.state.beds[0].disposeCalls, 1);
});

test('late track arriving after the 1200 ms window is ignored', async () => {
  const env = makeEnv();
  let resolveResponse;
  const engine = createAudioEngine({
    Ctx: env.Ctx,
    fetchImpl: () =>
      new Promise((resolve) => {
        resolveResponse = resolve;
      }),
    createBedImpl: env.bedSpy,
    trackWaitMs: 10,
  });
  await engine.unlock();
  await engine.setStop(makeStop('cloudfield', 'air'));
  await sleep(30);
  assert.equal(engine.diagnostics().mode, 'bed');
  await sleep(1230);
  resolveResponse({ ok: true, arrayBuffer: async () => ({ marker: 'too-late' }) });
  await settle();
  assert.equal(engine.diagnostics().mode, 'bed');
  assert.equal(env.state.instances[0].bufferSources.length, 0);
  assert.equal(env.state.beds.length, 1);
  engine.dispose();
});

test('fast replace uses crossfadeSec and stops/cleans the old source after the fade', async () => {
  const env = makeEnv();
  const engine = createAudioEngine({
    Ctx: env.Ctx,
    fetchImpl: env.defaultFetch(),
    createBedImpl: env.bedSpy,
    trackWaitMs: 200,
    crossfadeSec: 0.06,
  });
  await engine.unlock();
  const a = makeStop('stillwater', 'pond');
  const b = makeStop('cloudfield', 'air');
  await engine.setStop(a);
  await settle();
  const ctx = env.state.instances[0];
  assert.equal(ctx.bufferSources.length, 1);
  const first = ctx.bufferSources[0];
  ctx.currentTime = 2; // first source has finished its fade-in

  await engine.setStop(b);
  await settle();
  assert.equal(ctx.bufferSources.length, 2);
  assert.equal(ctx.bufferSources[1].buffer.marker, './audio/cloudfield.mp3');
  const gainsWithCurves = ctx.gains.filter((g) => g.gain.curveCalls().length > 0);
  const fadeInB = gainsWithCurves.find((g) => g.gain.curveCalls().some((c) => c[3] === 0.06 && c[1][c[1].length - 1] === 1));
  const fadeOutA = gainsWithCurves.find((g) => g.gain.curveCalls().some((c) => c[3] === 0.06 && c[1][c[1].length - 1] < 0.1));
  assert.ok(fadeInB, 'new source fades in over crossfadeSec');
  assert.ok(fadeOutA, 'old source fades out over crossfadeSec');
  assert.equal(first.stopped, false, 'old source still playing during crossfade');

  await sleep(150);
  assert.equal(first.stopped, true, 'old source stopped after fade');
  assert.equal(ctx.bufferSources[1].stopped, false, 'new source still running');
  assert.equal(fadeOutA.disconnected, true, 'old source gain disconnected');
  assert.equal(engine.diagnostics().mode, 'track');
  engine.dispose();
});

test('rapid setStop calls cancel stale races via a monotonic token', async () => {
  const env = makeEnv();
  const pending = new Map();
  const fetchImpl = (url) => {
    env.state.fetchCalls.push(url);
    return new Promise((resolve, reject) => pending.set(url, { resolve, reject }));
  };
  const engine = createAudioEngine({
    Ctx: env.Ctx,
    fetchImpl,
    createBedImpl: env.bedSpy,
    trackWaitMs: 40,
  });
  await engine.unlock();

  const a = makeStop('stillwater', 'pond');
  const b = makeStop('hush', 'ember');
  await engine.setStop(a);
  await engine.setStop(b);

  // B wins the race.
  pending.get('./audio/hush.mp3').resolve({ ok: true, arrayBuffer: async () => ({ marker: 'B' }) });
  await settle();
  const ctx = env.state.instances[0];
  assert.equal(ctx.bufferSources.length, 1);
  assert.equal(ctx.bufferSources[0].buffer.marker, 'B');
  assert.equal(engine.diagnostics().mode, 'track');
  assert.equal(engine.diagnostics().stopId, 'hush');

  // A resolves late (as a success) and must do nothing.
  pending.get('./audio/stillwater.mp3').resolve({ ok: true, arrayBuffer: async () => ({ marker: 'A' }) });
  await settle();
  assert.equal(ctx.bufferSources.length, 1);
  assert.equal(ctx.bufferSources[0].buffer.marker, 'B');
  assert.equal(env.state.beds.length, 0);

  // A stale rejection also must not start a bed.
  await engine.setStop(makeStop('silentink', 'bell'));
  await engine.setStop(makeStop('cloudfield', 'air', null));
  pending.get('./audio/silentink.mp3').reject(new Error('stale failure'));
  await sleep(60);
  assert.equal(engine.diagnostics().mode, 'bed');
  assert.equal(engine.diagnostics().stopId, 'cloudfield');
  assert.equal(env.state.beds.length, 1);
  assert.equal(env.state.beds[0].name, 'air');
  engine.dispose();
});

test('repeated unlock()/setEnabled(true) while a track fetch is pending do not restart the fallback timer', async () => {
  const env = makeEnv();
  const engine = createAudioEngine({
    Ctx: env.Ctx,
    fetchImpl: () => new Promise(() => {}),
    createBedImpl: env.bedSpy,
    trackWaitMs: 100,
  });
  await engine.unlock();
  await engine.setStop(makeStop('stillwater', 'pond'));
  await sleep(50);
  assert.equal(env.state.beds.length, 0, 'still inside the first wait window');

  // Repeated gestures inside the wait window must not restart the attempt.
  engine.setEnabled(true);
  await engine.unlock();
  engine.setEnabled(true);
  await engine.unlock();
  assert.equal(env.state.beds.length, 0);

  // ~120 ms since the first attempt: the original 100 ms window has elapsed.
  await sleep(70);
  assert.equal(env.state.beds.length, 1, 'bed starts after trackWaitMs from the first attempt');
  assert.equal(env.state.instances[0].bufferSources.length, 0);
  assert.equal(engine.diagnostics().mode, 'bed');

  engine.setEnabled(true);
  await engine.unlock();
  await sleep(10);
  assert.equal(env.state.beds.length, 1, 'only one bed source starts');
  engine.dispose();
});

test('disabling across the timeout window then re-enabling starts the current stop once (bed fallback)', async () => {
  const env = makeEnv();
  const engine = createAudioEngine({
    Ctx: env.Ctx,
    fetchImpl: () => new Promise(() => {}),
    createBedImpl: env.bedSpy,
    trackWaitMs: 30,
  });
  await engine.unlock();
  const stop = makeStop('stillwater', 'pond');
  await engine.setStop(stop);
  await sleep(10);
  engine.setEnabled(false);
  await sleep(60); // old 30 ms timeout window elapses while disabled
  assert.equal(env.state.beds.length, 0, 'disabled engine does not start a bed');
  assert.equal(engine.diagnostics().mode, 'off');

  engine.setEnabled(true);
  await sleep(15);
  assert.equal(env.state.beds.length, 0, 'fresh attempt waits its own trackWaitMs');
  await sleep(35);
  assert.equal(env.state.beds.length, 1, 'current stop starts after re-enable');
  assert.equal(env.state.beds[0].name, 'pond');
  assert.equal(engine.diagnostics().mode, 'bed');
  assert.equal(engine.diagnostics().stopId, 'stillwater');
  assert.equal(env.state.instances[0].bufferSources.length, 0);

  // Same-id setStop stays a no-op and no duplicate source appears.
  await engine.setStop(makeStop('stillwater', 'pond'));
  await sleep(10);
  assert.equal(env.state.beds.length, 1);
  engine.dispose();
});

test('disabling while track loads, track resolving during disabled, re-enable uses cached track (no bed)', async () => {
  const env = makeEnv();
  let resolveFetch;
  const engine = createAudioEngine({
    Ctx: env.Ctx,
    fetchImpl: () =>
      new Promise((resolve) => {
        resolveFetch = resolve;
      }),
    createBedImpl: env.bedSpy,
    trackWaitMs: 100,
  });
  await engine.unlock();
  const stop = makeStop('stillwater', 'pond');
  await engine.setStop(stop);
  await sleep(10);
  engine.setEnabled(false);
  resolveFetch({ ok: true, arrayBuffer: async () => ({ marker: 'during-disabled' }) });
  await settle();
  assert.equal(engine.diagnostics().enabled, false);
  assert.equal(env.state.instances[0].bufferSources.length, 0, 'not started while disabled');
  assert.equal(env.state.beds.length, 0);

  engine.setEnabled(true);
  await settle();
  assert.equal(engine.diagnostics().mode, 'track');
  assert.equal(engine.diagnostics().stopId, 'stillwater');
  assert.equal(env.state.instances[0].bufferSources.length, 1);
  assert.equal(env.state.instances[0].bufferSources[0].buffer.marker, 'during-disabled');
  assert.equal(env.state.beds.length, 0, 'bed fallback never needed');

  // Past the original wait window: still exactly one track source, no bed.
  await sleep(120);
  assert.equal(env.state.beds.length, 0);
  assert.equal(env.state.instances[0].bufferSources.length, 1);
  assert.equal(engine.diagnostics().mode, 'track');
  engine.dispose();
});

test('disabling mid-race after switching stops resumes the new current stop on re-enable', async () => {
  const env = makeEnv();
  const pending = new Map();
  const fetchImpl = (url) => {
    env.state.fetchCalls.push(url);
    if (url.includes('stillwater')) {
      return Promise.resolve({ ok: true, arrayBuffer: async () => ({ marker: 'A' }) });
    }
    return new Promise((resolve) => pending.set(url, resolve));
  };
  const engine = createAudioEngine({
    Ctx: env.Ctx,
    fetchImpl,
    createBedImpl: env.bedSpy,
    trackWaitMs: 30,
    crossfadeSec: 0.05,
  });
  await engine.unlock();
  await engine.setStop(makeStop('stillwater', 'pond'));
  await settle();
  const ctx = env.state.instances[0];
  assert.equal(ctx.bufferSources.length, 1);
  assert.equal(engine.diagnostics().mode, 'track');

  await engine.setStop(makeStop('cloudfield', 'air'));
  engine.setEnabled(false);
  await sleep(60); // old race for B would have timed out while disabled
  assert.equal(env.state.beds.length, 0);
  engine.setEnabled(true);
  await sleep(45); // fresh race for B times out -> bed for cloudfield
  assert.equal(engine.diagnostics().mode, 'bed');
  assert.equal(engine.diagnostics().stopId, 'cloudfield');
  assert.equal(env.state.beds.length, 1);
  assert.equal(env.state.beds[0].name, 'air');
  await sleep(110);
  assert.equal(ctx.bufferSources[0].stopped, true, 'old stop source faded out and cleaned');
  engine.dispose();
});

test('startTrackSource failure path disconnects its freshly created gain node', async () => {
  const env = makeEnv();
  const engine = createAudioEngine({
    Ctx: env.Ctx,
    fetchImpl: env.defaultFetch(),
    createBedImpl: env.bedSpy,
  });
  await engine.unlock();
  const ctx = env.state.instances[0];
  ctx.failSourceStart = true;
  await engine.setStop(makeStop('stillwater', 'pond'));
  await settle();
  assert.equal(ctx.bufferSources.length, 1);
  const failedGain = ctx.gains.find((g) => g.gain.curveCalls().some((c) => c[3] === 1.5));
  assert.ok(failedGain, 'source gain was created');
  assert.equal(failedGain.disconnected, true, 'source gain disconnected on failure');
  assert.equal(ctx.bufferSources[0].disconnected, true, 'failed source node disconnected');
  assert.equal(engine.diagnostics().mode, 'off');
  engine.dispose();
});

test('setStop with the same stop id is a no-op', async () => {
  const env = makeEnv();
  const engine = createAudioEngine({
    Ctx: env.Ctx,
    fetchImpl: env.defaultFetch(),
    createBedImpl: env.bedSpy,
  });
  await engine.unlock();
  await engine.setStop(makeStop('stillwater', 'pond'));
  await settle();
  const ctx = env.state.instances[0];
  assert.equal(ctx.bufferSources.length, 1);
  assert.equal(env.state.fetchCalls.length, 1);
  await engine.setStop(makeStop('stillwater', 'pond'));
  await settle();
  assert.equal(ctx.bufferSources.length, 1);
  assert.equal(env.state.fetchCalls.length, 1);
  assert.equal(engine.diagnostics().mode, 'track');
  engine.dispose();
});

test('preload fetches and caches without playing; later setStop reuses the buffer', async () => {
  const env = makeEnv();
  const engine = createAudioEngine({
    Ctx: env.Ctx,
    fetchImpl: env.defaultFetch(),
    createBedImpl: env.bedSpy,
  });
  await engine.unlock();
  const stop = makeStop('quietgarden', 'wind');
  engine.preload(stop);
  await settle();
  assert.equal(env.state.fetchCalls.length, 1);
  const ctx = env.state.instances[0];
  assert.equal(ctx.bufferSources.length, 0);
  assert.equal(engine.diagnostics().mode, 'off');

  await engine.setStop(stop);
  await settle();
  assert.equal(env.state.fetchCalls.length, 1, 'cached track is not refetched');
  assert.equal(env.state.decodeCalls.length, 1, 'cached track is not redecoded');
  assert.equal(ctx.bufferSources.length, 1);
  assert.equal(engine.diagnostics().mode, 'track');
  engine.dispose();
});

test('decoded-track cache is bounded to two entries; evicted tracks refetch and still play', async () => {
  const env = makeEnv();
  const engine = createAudioEngine({
    Ctx: env.Ctx,
    fetchImpl: env.defaultFetch(),
    createBedImpl: env.bedSpy,
    trackWaitMs: 50,
  });
  await engine.unlock();
  const stops = ['stillwater', 'cloudfield', 'hush', 'quietgarden', 'silentink'].map((id) => makeStop(id, 'pond'));
  for (const stop of stops) {
    await engine.setStop(stop);
    await settle();
    assert.equal(engine.diagnostics().mode, 'track', `${stop.id} plays from track`);
    assert.equal(engine.diagnostics().stopId, stop.id);
  }
  assert.equal(env.state.fetchCalls.length, 5, 'each distinct stop fetched once');
  assert.equal(env.state.decodeCalls.length, 5);
  const ctx = env.state.instances[0];
  assert.equal(ctx.bufferSources.length, 5, 'every visited stop started a source');

  // Only the last two decoded buffers (quietgarden, silentink) remain cached:
  // revisiting stillwater refetches + redecodes, and still plays.
  await engine.setStop(stops[0]);
  await settle();
  assert.equal(env.state.fetchCalls.length, 6, 'evicted track refetched on revisit');
  assert.equal(env.state.decodeCalls.length, 6, 'evicted track redecoded on revisit');
  assert.equal(engine.diagnostics().mode, 'track');
  assert.equal(engine.diagnostics().stopId, 'stillwater');
  assert.equal(ctx.bufferSources.length, 6);
  assert.equal(engine.diagnostics().mode, 'track');

  // The outgoing/previous track (silentink) is still cached: bouncing back is free.
  await engine.setStop(stops[4]);
  await settle();
  assert.equal(env.state.fetchCalls.length, 6, 'previous track reused from cache');
  assert.equal(env.state.decodeCalls.length, 6);
  assert.equal(engine.diagnostics().stopId, 'silentink');
  assert.equal(engine.diagnostics().mode, 'track');

  // Same-stop setStop stays idempotent and never refetches.
  await engine.setStop(stops[4]);
  await settle();
  assert.equal(env.state.fetchCalls.length, 6, 'same-stop setStop does not refetch');
  assert.equal(ctx.bufferSources.length, 7);
  assert.equal(engine.diagnostics().mode, 'track');
  engine.dispose();
});

test('failed track fetch is not cached, so a later attempt can retry', async () => {
  const env = makeEnv();
  let fail = true;
  const fetchImpl = (url) => {
    env.state.fetchCalls.push(url);
    if (fail) return Promise.reject(new Error('offline'));
    return Promise.resolve({ ok: true, arrayBuffer: async () => ({ marker: url }) });
  };
  const engine = createAudioEngine({
    Ctx: env.Ctx,
    fetchImpl,
    createBedImpl: env.bedSpy,
  });
  await engine.unlock();
  const stop = makeStop('stillwater', 'pond');
  await engine.setStop(stop);
  await settle();
  assert.equal(engine.diagnostics().mode, 'bed');
  await engine.setStop(null);
  fail = false;
  await engine.setStop(stop);
  await settle();
  assert.equal(env.state.fetchCalls.length, 2);
  assert.equal(engine.diagnostics().mode, 'track');
  engine.dispose();
});

// ---------------------------------------------------------------------------
// Engine: stop, enabled, sleep, hidden, dispose
// ---------------------------------------------------------------------------

test('setStop(null) fades current source over 0.6 s and clears; stop() uses fadeSec (0.4 default)', async () => {
  const env = makeEnv();
  const engine = createAudioEngine({
    Ctx: env.Ctx,
    fetchImpl: env.defaultFetch(),
    createBedImpl: env.bedSpy,
  });
  await engine.unlock();
  await engine.setStop(makeStop('stillwater', 'pond'));
  await settle();
  const ctx = env.state.instances[0];
  const srcGain = ctx.gains.find((g) => g.gain.curveCalls().some((c) => c[3] === 1.5));
  ctx.currentTime = 2; // current source has reached full gain

  await engine.setStop(null);
  assert.equal(engine.diagnostics().stopId, null);
  assert.equal(engine.diagnostics().mode, 'off');
  const fadeNull = srcGain.gain.curveCalls().find((c) => c[3] === 0.6);
  assert.ok(fadeNull, 'setStop(null) fades over 0.6 s');
  assert.ok(fadeNull[1][0] > 0.9 && fadeNull[1][fadeNull[1].length - 1] < 0.1);

  await engine.setStop(makeStop('hush', 'ember'));
  await settle();
  assert.equal(ctx.bufferSources.length, 2);
  const second = ctx.bufferSources[1];
  const secondGain = second.connected[0];
  ctx.currentTime = 4; // second source has reached full gain
  engine.stop();
  assert.equal(engine.diagnostics().stopId, null);
  assert.equal(engine.diagnostics().mode, 'off');
  const fadeStop = secondGain.gain.curveCalls().find((c) => c[3] === 0.4);
  assert.ok(fadeStop, 'stop() default fade is 0.4 s');
  assert.ok(fadeStop[1][0] > 0.9 && fadeStop[1][fadeStop[1].length - 1] < 0.1);
  engine.dispose();
  assert.equal(second.stopped, true);
});

test('fade-out starts from the analytic mid-fade gain (browser AudioParam.value is not live)', async () => {
  const env = makeEnv();
  const engine = createAudioEngine({
    Ctx: env.Ctx,
    fetchImpl: env.defaultFetch(),
    createBedImpl: env.bedSpy,
  });
  await engine.unlock();
  await engine.setStop(makeStop('stillwater', 'pond'));
  await settle();
  const ctx = env.state.instances[0];
  const srcGain = ctx.gains.find((g) => g.gain.curveCalls().some((c) => c[3] === 1.5));
  ctx.currentTime = 0.75; // halfway through the 1.5 s equal-power fade-in
  await engine.setStop(null);
  const fade = srcGain.gain.curveCalls().find((c) => c[3] === 0.6);
  assert.ok(fade);
  const expected = Math.sin((0.75 / 1.5) * (Math.PI / 2));
  assert.ok(Math.abs(fade[1][0] - expected) < 1e-6, `fade starts at ${fade[1][0]}, expected ${expected}`);
  assert.ok(fade[1][fade[1].length - 1] < 0.1);
  engine.dispose();
});

test('setEnabled(false) ramps master to 0 and (true) resumes the same source; pending stop starts on enable', async () => {
  const env = makeEnv();
  const engine = createAudioEngine({
    Ctx: env.Ctx,
    fetchImpl: env.defaultFetch(),
    createBedImpl: env.bedSpy,
  });
  await engine.unlock();
  await engine.setStop(makeStop('stillwater', 'pond'));
  await settle();
  const ctx = env.state.instances[0];
  const master = ctx.gains.find((g) => g.gain.value === MASTER_GAIN);
  assert.equal(master.gain.value, MASTER_GAIN);

  engine.setEnabled(false);
  assert.equal(engine.diagnostics().enabled, false);
  assert.equal(engine.isEnabled(), false);
  let ramps = master.gain.rampCalls('linearRampToValueAtTime');
  let last = ramps[ramps.length - 1];
  assert.equal(last[1], 0);
  assert.ok(Math.abs(last[2] - 0.4) < 1e-9);
  const firstSource = ctx.bufferSources[0];
  assert.equal(firstSource.stopped, false, 'source keeps running muted');

  engine.setEnabled(true);
  assert.equal(engine.diagnostics().enabled, true);
  ramps = master.gain.rampCalls('linearRampToValueAtTime');
  last = ramps[ramps.length - 1];
  assert.equal(last[1], MASTER_GAIN);
  assert.ok(Math.abs(last[2] - 0.4) < 1e-9);
  assert.equal(ctx.bufferSources.length, 1, 're-enabling resumes same source without restart');
  assert.equal(firstSource.stopped, false);

  // Disable, switch stop while disabled: new stop stays pending until enabled.
  engine.setEnabled(false);
  await engine.setStop(makeStop('cloudfield', 'air'));
  assert.equal(engine.diagnostics().mode, 'off');
  assert.equal(engine.diagnostics().stopId, 'cloudfield');
  await settle();
  assert.equal(ctx.bufferSources.length, 1);
  engine.setEnabled(true);
  await settle();
  assert.equal(ctx.bufferSources.length, 2);
  assert.equal(engine.diagnostics().mode, 'track');
  assert.equal(ctx.bufferSources[1].buffer.marker, './audio/cloudfield.mp3');
  engine.dispose();
});

test('sleepFade and wakeFade set sleeping and target the master gain', async () => {
  const env = makeEnv();
  const engine = createAudioEngine({
    Ctx: env.Ctx,
    fetchImpl: env.defaultFetch(),
    createBedImpl: env.bedSpy,
  });
  await engine.unlock();
  await engine.setStop(makeStop('stillwater', 'pond'));
  await settle();
  const ctx = env.state.instances[0];
  const master = ctx.gains.find((g) => g.gain.value === MASTER_GAIN);

  engine.sleepFade(1.5);
  assert.equal(engine.diagnostics().sleeping, true);
  let ramps = master.gain.rampCalls('linearRampToValueAtTime');
  let last = ramps[ramps.length - 1];
  assert.equal(last[1], 0);
  assert.ok(Math.abs(last[2] - 1.5) < 1e-9);

  engine.wakeFade(2);
  assert.equal(engine.diagnostics().sleeping, false);
  ramps = master.gain.rampCalls('linearRampToValueAtTime');
  last = ramps[ramps.length - 1];
  assert.equal(last[1], MASTER_GAIN);
  assert.ok(Math.abs(last[2] - 2) < 1e-9);

  // Sleeping while disabled wakes to 0.
  engine.setEnabled(false);
  engine.sleepFade(0.5);
  engine.wakeFade(0.5);
  ramps = master.gain.rampCalls('linearRampToValueAtTime');
  last = ramps[ramps.length - 1];
  assert.equal(last[1], 0);
  engine.dispose();
});

test('setHidden(true) before unlock is remembered; the new context stays suspended until shown', async () => {
  const env = makeEnv();
  const engine = createAudioEngine({ Ctx: env.Ctx, fetchImpl: env.defaultFetch() });
  engine.setHidden(true);
  assert.equal(env.state.instances.length, 0);
  assert.equal(await engine.unlock(), true);
  const ctx = env.state.instances[0];
  assert.equal(ctx.state, 'suspended');
  assert.ok(ctx.suspendCalls >= 1, 'new context suspended while tab hidden');
  engine.setHidden(false);
  await settle();
  assert.equal(ctx.state, 'running');
  engine.dispose();
});

test('dispose and ensureContext swallow a rejected ctx.close() promise', async () => {
  const env = makeEnv();
  class RejectCloseCtx extends env.Ctx {
    async close() {
      this.closeCalls += 1;
      this.state = 'closed';
      throw new Error('close failed');
    }
  }
  const engine = createAudioEngine({ Ctx: RejectCloseCtx, fetchImpl: env.defaultFetch() });
  await engine.unlock();
  const ctx = env.state.instances[0];
  assert.doesNotThrow(() => engine.dispose());
  await settle();
  assert.equal(ctx.closeCalls, 1);
  assert.equal(ctx.state, 'closed');

  class BrokenGraphCtx extends RejectCloseCtx {
    createGain() {
      throw new Error('graph failed');
    }
  }
  const broken = createAudioEngine({ Ctx: BrokenGraphCtx, fetchImpl: env.defaultFetch() });
  assert.equal(await broken.unlock(), false);
  await settle();
  const brokenCtx = env.state.instances[1];
  assert.equal(brokenCtx.closeCalls, 1);
  assert.equal(broken.diagnostics().context, 'none');
  broken.dispose();
});

test('setHidden suspends when hidden and resumes only if it was running and unlocked', async () => {
  const env = makeEnv();
  const engine = createAudioEngine({ Ctx: env.Ctx, fetchImpl: env.defaultFetch() });
  engine.setHidden(true); // no context yet: inert
  await engine.unlock();
  const ctx = env.state.instances[0];

  engine.setHidden(true);
  assert.equal(ctx.suspendCalls, 1);
  assert.equal(ctx.state, 'suspended');
  engine.setHidden(false);
  assert.equal(ctx.state, 'running');
  const resumes = ctx.resumeCalls;

  // While already suspended, hiding again should not arm resume-on-show.
  ctx.state = 'suspended';
  engine.setHidden(true);
  engine.setHidden(false);
  assert.equal(ctx.resumeCalls, resumes);
  assert.equal(ctx.state, 'suspended');

  // After dispose setHidden is safe.
  engine.dispose();
  assert.doesNotThrow(() => engine.setHidden(true));
  assert.doesNotThrow(() => engine.setHidden(false));
});

test('dispose stops sources, closes the context and is idempotent', async () => {
  const env = makeEnv();
  const engine = createAudioEngine({
    Ctx: env.Ctx,
    fetchImpl: env.defaultFetch(),
    createBedImpl: env.bedSpy,
  });
  await engine.unlock();
  await engine.setStop(makeStop('stillwater', 'pond'));
  await settle();
  const ctx = env.state.instances[0];
  const source = ctx.bufferSources[0];
  const master = ctx.gains.find((g) => g.gain.value === MASTER_GAIN);

  engine.dispose();
  assert.equal(source.stopped, true);
  assert.equal(source.disconnected, true);
  assert.equal(master.disconnected, true);
  assert.equal(ctx.closeCalls, 1);
  assert.equal(ctx.state, 'closed');
  assert.deepEqual(engine.diagnostics(), {
    supported: true,
    unlocked: false,
    enabled: true,
    context: 'none',
    mode: 'off',
    stopId: null,
    sleeping: false,
  });
  assert.doesNotThrow(() => engine.dispose());
  assert.equal(ctx.closeCalls, 1);
  await engine.setStop(makeStop('hush', 'ember'));
  engine.preload(makeStop('hush', 'ember'));
  engine.setEnabled(false);
  engine.sfx('chime');
  engine.sleepFade(1);
  engine.wakeFade(1);
  assert.equal(await engine.unlock(), false);
  assert.equal(env.state.instances.length, 1);
});

// ---------------------------------------------------------------------------
// Engine: SFX
// ---------------------------------------------------------------------------

test('sfx chime synthesises three decaying sine partials through sfxGain', async () => {
  const env = makeEnv();
  const engine = createAudioEngine({ Ctx: env.Ctx, fetchImpl: env.defaultFetch() });
  engine.sfx('chime'); // locked: ignored
  assert.equal(env.state.instances.length, 0);
  await engine.unlock();
  const ctx = env.state.instances[0];
  const before = ctx.oscillators.length;
  engine.sfx('chime');
  const added = ctx.oscillators.slice(before);
  assert.equal(added.length, 3);
  const expected = [
    [660, 0.11],
    [660 * 2.01, 0.035],
    [660 * 3.02, 0.015],
  ];
  const sfxGain = ctx.gains.find((g) => g.gain.value === 0.5);
  for (let i = 0; i < 3; i++) {
    const osc = added[i];
    assert.equal(osc.type, 'sine');
    assert.ok(Math.abs(osc.frequency.value - expected[i][0]) < 1e-6);
    assert.equal(osc.started, true);
    const envNode = osc.connected[0];
    assert.ok(envNode.connected.includes(sfxGain), 'partial routes into sfxGain');
    assert.equal(envNode.gain.calls[0][0], 'setValueAtTime');
    assert.ok(Math.abs(envNode.gain.calls[0][1] - expected[i][1]) < 1e-9);
    const decay = envNode.gain.rampCalls('exponentialRampToValueAtTime');
    assert.equal(decay.length, 1);
    assert.ok(Math.abs(decay[0][1] - 0.0001) < 1e-12);
    assert.ok(Math.abs(decay[0][2] - 1.8) < 1e-9);
  }
  engine.dispose();
});

test('sfx crackle creates a band-passed noise burst plus two short delayed grains', async () => {
  const env = makeEnv();
  const engine = createAudioEngine({ Ctx: env.Ctx, fetchImpl: env.defaultFetch() });
  await engine.unlock();
  const ctx = env.state.instances[0];
  const beforeSources = ctx.bufferSources.length;
  const beforeFilters = ctx.filters.length;
  engine.sfx('crackle');
  const sources = ctx.bufferSources.slice(beforeSources);
  assert.equal(sources.length, 3, 'one main burst + two grains');
  const filter = ctx.filters[beforeFilters];
  assert.equal(filter.type, 'bandpass');
  assert.equal(filter.frequency.value, 1600);
  assert.equal(filter.Q.value, 0.8);
  for (const src of sources) assert.equal(src.started, true);
  const startTimes = sources.map((s) => s.startCalls[0][0]);
  const now = ctx.currentTime;
  assert.ok(startTimes[1] - now >= 0.06 - 1e-9 && startTimes[1] - now <= 0.141);
  assert.ok(startTimes[2] - now >= 0.06 - 1e-9 && startTimes[2] - now <= 0.141);

  const mainEnv = sources[0].connected[0];
  const setMain = mainEnv.gain.calls.find((c) => c[0] === 'setValueAtTime');
  assert.ok(Math.abs(setMain[1] - 0.1) < 1e-9);
  const decayMain = mainEnv.gain.rampCalls('exponentialRampToValueAtTime')[0];
  assert.ok(Math.abs(decayMain[2] - 0.45) < 1e-9);

  // Unknown names and disabled state are ignored.
  const countBefore = ctx.bufferSources.length + ctx.oscillators.length;
  engine.sfx('nope');
  assert.equal(ctx.bufferSources.length + ctx.oscillators.length, countBefore);
  engine.setEnabled(false);
  engine.sfx('chime');
  assert.equal(ctx.bufferSources.length + ctx.oscillators.length, countBefore);
  engine.dispose();
});

test('sfx never throws when the context is suspended or closed mid-call', async () => {
  const env = makeEnv();
  const engine = createAudioEngine({ Ctx: env.Ctx, fetchImpl: env.defaultFetch() });
  await engine.unlock();
  const ctx = env.state.instances[0];

  ctx.state = 'suspended';
  assert.doesNotThrow(() => engine.sfx('chime'));
  assert.doesNotThrow(() => engine.sfx('crackle'));

  ctx.state = 'running';
  ctx.failNodeCreation = true;
  assert.doesNotThrow(() => engine.sfx('chime'));
  assert.doesNotThrow(() => engine.sfx('crackle'));

  ctx.failNodeCreation = false;
  ctx.state = 'closed';
  const before = ctx.oscillators.length;
  assert.doesNotThrow(() => engine.sfx('chime'));
  assert.equal(ctx.oscillators.length, before);
  assert.doesNotThrow(() => engine.dispose());
});

// ---------------------------------------------------------------------------
// Beds
// ---------------------------------------------------------------------------

test('every bed builds a gentle graph, caps its level at 0.55 and cleans up safely', () => {
  const env = makeEnv();
  for (const name of BED_NAMES) {
    const ctx = new env.Ctx();
    ctx.state = 'running';
    const destination = ctx.createGain();
    const bed = createBed(name, ctx, destination, { rng: seededRng(123) });
    try {
      assert.equal(typeof bed.stop, 'function');
      assert.equal(typeof bed.dispose, 'function');

      const bedGain = ctx.gains[1];
      assert.ok(bedGain.connected.includes(destination), `${name} bedGain connects to destination`);
      const setZero = bedGain.gain.calls.find((c) => c[0] === 'setValueAtTime');
      assert.ok(setZero, `${name} ramps bedGain from 0`);
      const ramp = bedGain.gain.rampCalls('linearRampToValueAtTime')[0];
      assert.ok(ramp, `${name} linear ramp to final level`);
      assert.ok(ramp[1] > 0 && ramp[1] <= 0.55, `${name} final level ${ramp[1]} <= 0.55`);
      assert.ok(Math.abs(ramp[2] - 0.8) < 1e-9, `${name} fade-in is 0.8 s`);

      assert.ok(ctx.oscillators.length > 0, `${name} has oscillators`);
      if (name !== 'bell') {
        assert.ok(ctx.bufferSources.length > 0, `${name} has noise sources`);
      }
      assert.ok(ctx.bufferSources.every((s) => s.loop === true), `${name} noise loops`);

      bed.stop(0.05);
      bed.stop(0.05); // safe to call twice
      bed.dispose();
      bed.dispose();
      assert.equal(bedGain.disconnected, true);
      assert.ok(ctx.oscillators.every((o) => o.stopped), `${name} oscillators stopped`);
    } finally {
      bed.dispose();
    }
  }
});

test('bed sound content matches the pinned recipes', () => {
  const env = makeEnv();
  const build = (name) => {
    const ctx = new env.Ctx();
    ctx.state = 'running';
    const dest = ctx.createGain();
    const bed = createBed(name, ctx, dest, { rng: seededRng(5) });
    return { ctx, dest, bed };
  };

  {
    const { ctx, bed } = build('pond');
    const freqs = ctx.oscillators.map((o) => o.frequency.value);
    for (const f of [146.83, 220, 369.99, 0.06, 0.08]) assert.ok(freqs.some((v) => Math.abs(v - f) < 1e-6), `pond has ${f}`);
    for (const o of ctx.oscillators) {
      if ([146.83, 220, 369.99].some((f) => Math.abs(f - o.frequency.value) < 1e-6)) {
        assert.ok(Math.abs(o.detune.value) <= 3 + 1e-9);
      }
    }
    const band = ctx.filters.find((f) => f.type === 'bandpass');
    assert.equal(band.frequency.value, 600);
    assert.equal(band.Q.value, 0.4);
    bed.dispose();
  }
  {
    const { ctx, bed } = build('air');
    const freqs = ctx.oscillators.map((o) => o.frequency.value);
    for (const f of [261.63, 392, 587.33, 0.04, 0.05]) assert.ok(freqs.some((v) => Math.abs(v - f) < 1e-6), `air has ${f}`);
    const band = ctx.filters.find((f) => f.type === 'bandpass');
    assert.equal(band.frequency.value, 900);
    assert.equal(band.Q.value, 0.5);
    bed.dispose();
  }
  {
    const { ctx, bed } = build('ember');
    const freqs = ctx.oscillators.map((o) => o.frequency.value);
    for (const f of [82.41, 123.47]) assert.ok(freqs.some((v) => Math.abs(v - f) < 1e-6), `ember has ${f}`);
    const band = ctx.filters.find((f) => f.type === 'bandpass');
    assert.equal(band.frequency.value, 900);
    assert.equal(band.Q.value, 0.3);
    const hp = ctx.filters.find((f) => f.type === 'highpass');
    assert.equal(hp.frequency.value, 3000);
    bed.dispose();
  }
  {
    const { ctx, bed } = build('wind');
    const bandFreqs = ctx.filters.filter((f) => f.type === 'bandpass').map((f) => f.frequency.value);
    assert.ok(bandFreqs.includes(420));
    assert.ok(bandFreqs.includes(1100));
    const lfoFreqs = ctx.oscillators.map((o) => o.frequency.value);
    assert.ok(lfoFreqs.includes(0.06));
    assert.ok(lfoFreqs.includes(0.09));
    bed.dispose();
  }
  {
    const { ctx, bed } = build('bell');
    const freqs = ctx.oscillators.map((o) => o.frequency.value);
    for (const f of [220, 329.63, 554.37, 830.61, 0.07]) assert.ok(freqs.some((v) => Math.abs(v - f) < 1e-6), `bell has ${f}`);
    bed.dispose();
  }
});

test('beds are deterministic with a seeded rng and never touch Math.random', () => {
  const env = makeEnv();
  const origRandom = Math.random;
  const checksum = (arr) => {
    let sum = 0;
    for (let i = 0; i < arr.length; i += 97) sum += arr[i] * (i + 1);
    return sum;
  };
  const snapshot = (name) => {
    const ctx = new env.Ctx();
    ctx.state = 'running';
    const dest = ctx.createGain();
    const bed = createBed(name, ctx, dest, { rng: seededRng(99) });
    const data = {
      oscs: ctx.oscillators.map((o) => [o.type, o.frequency.value, o.detune.value]),
      buffers: ctx.buffers.map((b) => [b.length, checksum(b.getChannelData(0))]),
    };
    bed.dispose();
    return data;
  };

  try {
    Math.random = () => {
      throw new Error('Math.random must not be called when rng is provided');
    };
    for (const name of BED_NAMES) {
      const a = snapshot(name);
      const b = snapshot(name);
      assert.deepEqual(a, b, `${name} deterministic`);
    }
  } finally {
    Math.random = origRandom;
  }
});

test('unknown bed names or missing contexts return an inert bed', () => {
  const env = makeEnv();
  const ctx = new env.Ctx();
  const dest = ctx.createGain();
  const inert = createBed('nope', ctx, dest, { rng: seededRng(1) });
  assert.doesNotThrow(() => inert.stop());
  assert.doesNotThrow(() => inert.dispose());
  assert.equal(ctx.oscillators.length, 0);
  assert.equal(ctx.bufferSources.length, 0);

  const inert2 = createBed('pond', null, null, { rng: seededRng(1) });
  assert.doesNotThrow(() => inert2.stop());
  assert.doesNotThrow(() => inert2.dispose());

  ctx.state = 'closed';
  const inert3 = createBed('pond', ctx, dest, { rng: seededRng(1) });
  assert.doesNotThrow(() => inert3.dispose());
});

test('wind pluck cleans up its partial gain node when the transient ends', () => {
  const env = makeEnv();
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;
  const scheduled = [];
  let nextId = 1;
  globalThis.setTimeout = (fn, ms) => {
    scheduled.push({ fn, ms, interval: false });
    return nextId++;
  };
  globalThis.clearTimeout = () => {};
  globalThis.setInterval = (fn, ms) => {
    scheduled.push({ fn, ms, interval: true });
    return nextId++;
  };
  globalThis.clearInterval = () => {};
  try {
    const ctx = new env.Ctx();
    ctx.state = 'running';
    const dest = ctx.createGain();
    const bed = createBed('wind', ctx, dest, { rng: seededRng(11) });
    const pluckTimer = scheduled.find((t) => !t.interval && t.ms >= 5000 && t.ms <= 11000);
    assert.ok(pluckTimer, 'wind schedules a pluck timer');
    const oscBefore = ctx.oscillators.length;
    pluckTimer.fn();
    const newOscs = ctx.oscillators.slice(oscBefore);
    assert.equal(newOscs.length, 2, 'pluck creates triangle + sine partial');
    const partialGain = ctx.gains.find((g) => g.gain.value === 0.28);
    assert.ok(partialGain, 'partial gain created');
    // Fake oscillators fire onended synchronously when stopped, so the pluck
    // transient has already ended and must have released its partial gain.
    for (const osc of newOscs) osc.stop(0);
    assert.equal(partialGain.disconnected, true, 'partialGain disconnected with the pluck transient');
    bed.dispose();
  } finally {
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
    globalThis.setInterval = origSetInterval;
    globalThis.clearInterval = origClearInterval;
  }
});

test('stop()/dispose() clear every bed timer, including ember scheduler and sparse events', () => {
  const env = makeEnv();
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;
  const pendingTimeouts = new Set();
  const pendingIntervals = new Set();
  // Return plain numeric ids so bookkeeping is simple and identical to Node's shape.
  let nextId = 1;
  const idMap = new Map();
  const idMapInt = new Map();
  globalThis.setTimeout = (fn, ms, ...args) => {
    const real = origSetTimeout(fn, ms, ...args);
    const id = nextId++;
    idMap.set(id, real);
    pendingTimeouts.add(id);
    return id;
  };
  globalThis.clearTimeout = (id) => {
    if (idMap.has(id)) {
      pendingTimeouts.delete(id);
      origClearTimeout(idMap.get(id));
      idMap.delete(id);
    } else {
      origClearTimeout(id);
    }
  };
  globalThis.setInterval = (fn, ms, ...args) => {
    const real = origSetInterval(fn, ms, ...args);
    const id = nextId++;
    idMapInt.set(id, real);
    pendingIntervals.add(id);
    return id;
  };
  globalThis.clearInterval = (id) => {
    if (idMapInt.has(id)) {
      pendingIntervals.delete(id);
      origClearInterval(idMapInt.get(id));
      idMapInt.delete(id);
    } else {
      origClearInterval(id);
    }
  };

  try {
    for (const name of BED_NAMES) {
      const ctx = new env.Ctx();
      ctx.state = 'running';
      const dest = ctx.createGain();
      const bed = createBed(name, ctx, dest, { rng: seededRng(3) });
      if (name !== 'air') {
        assert.ok(pendingTimeouts.size + pendingIntervals.size > 0, `${name} scheduled events`);
      }
      bed.dispose();
      assert.equal(pendingTimeouts.size, 0, `${name} timeouts cleared on dispose`);
      assert.equal(pendingIntervals.size, 0, `${name} intervals cleared on dispose`);
    }

    // stop(fadeSec) clears schedulers immediately and tears down after the fade.
    const ctx = new env.Ctx();
    ctx.state = 'running';
    const dest = ctx.createGain();
    const bed = createBed('ember', ctx, dest, { rng: seededRng(3) });
    assert.ok(pendingIntervals.size === 1, 'ember scheduler interval active');
    bed.stop(0.02);
    assert.equal(pendingIntervals.size, 0, 'scheduler cleared on stop');
    // one fade timeout remains for teardown
    assert.equal(pendingTimeouts.size, 1);
  } finally {
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
    globalThis.setInterval = origSetInterval;
    globalThis.clearInterval = origClearInterval;
    for (const id of pendingTimeouts) if (idMap.has(id)) origClearTimeout(idMap.get(id));
    for (const id of pendingIntervals) if (idMapInt.has(id)) origClearInterval(idMapInt.get(id));
  }
});

test('stop(fadeSec) fades bedGain out and disposes after the fade; no throw if ctx closes mid-fade', async () => {
  const env = makeEnv();
  const ctx = new env.Ctx();
  ctx.state = 'running';
  const dest = ctx.createGain();
  const bed = createBed('pond', ctx, dest, { rng: seededRng(4) });
  const bedGain = ctx.gains[1];
  ctx.currentTime = 1; // bed fade-in (0.8 s) has completed
  bed.stop(0.03);
  const fade = bedGain.gain.rampCalls('linearRampToValueAtTime').pop();
  assert.equal(fade[1], 0, 'fade target is 0');
  assert.ok(Math.abs(fade[2] - 1.03) < 1e-9);
  assert.equal(bedGain.disconnected, false, 'still connected during fade');

  // Simulate the context closing mid-fade.
  ctx.state = 'closed';
  ctx.failNodeCreation = true;
  await sleep(90);
  assert.equal(bedGain.disconnected, true, 'disposed after fade even if context closed');
  assert.doesNotThrow(() => bed.dispose());
  assert.doesNotThrow(() => bed.stop(0.1));
});
