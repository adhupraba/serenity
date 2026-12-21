import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TIERS,
  pickInitialTier,
  dprForTier,
  createQualityMonitor,
} from '../../js/quality.js';

test('TIERS lists low to high', () => {
  assert.deepEqual(TIERS, [0, 1, 2]);
});

test('pickInitialTier defaults to the high tier', () => {
  assert.equal(pickInitialTier(), 2);
});

test('pickInitialTier drops to medium on coarse pointer or modest hardware', () => {
  assert.equal(pickInitialTier({ coarsePointer: true }), 1);
  assert.equal(pickInitialTier({ hardwareConcurrency: 4 }), 1);
  assert.equal(pickInitialTier({ deviceMemory: 4 }), 1);
});

test('pickInitialTier stays high with capable hardware', () => {
  assert.equal(pickInitialTier({ deviceMemory: 8, hardwareConcurrency: 8 }), 2);
});

test('pickInitialTier honours valid overrides, including numeric strings', () => {
  assert.equal(pickInitialTier({ coarsePointer: true, override: 2 }), 2);
  assert.equal(pickInitialTier({ override: 0 }), 0);
  assert.equal(pickInitialTier({ override: '1', coarsePointer: true }), 1);
  assert.equal(pickInitialTier({ override: '0', deviceMemory: 8 }), 0);
});

test('pickInitialTier ignores invalid overrides and falls back to heuristics', () => {
  assert.equal(pickInitialTier({ override: 3 }), 2);
  assert.equal(pickInitialTier({ override: 3, coarsePointer: true }), 1);
  assert.equal(pickInitialTier({ override: -1, hardwareConcurrency: 4 }), 1);
  assert.equal(pickInitialTier({ override: 'high' }), 2);
  assert.equal(pickInitialTier({ override: null }), 2);
  assert.equal(pickInitialTier({ override: '' }), 2);
});

test('dprForTier caps device pixel ratio per tier', () => {
  assert.equal(dprForTier(2, 3), 2);
  assert.equal(dprForTier(2, 1.25), 1.25);
  assert.equal(dprForTier(1, 3), 1.5);
  assert.equal(dprForTier(0, 3), 1);
});

test('dprForTier defaults devicePixelRatio to 1', () => {
  assert.equal(dprForTier(2), 1);
  assert.equal(dprForTier(1), 1);
  assert.equal(dprForTier(0), 1);
});

test('quality monitor drops a tier after consecutive slow windows', () => {
  const monitor = createQualityMonitor({
    windowSize: 4,
    thresholdMs: 22,
    strikesToDrop: 2,
    initialTier: 2,
  });
  const sampleWindow = (ms) => {
    let result = null;
    for (let i = 0; i < 4; i++) {
      const r = monitor.sample(ms);
      if (r !== null) result = r;
    }
    return result;
  };

  assert.equal(monitor.getTier(), 2);
  assert.equal(sampleWindow(30), null);
  assert.equal(monitor.getTier(), 2);
  assert.equal(sampleWindow(30), 1);
  assert.equal(monitor.getTier(), 1);
  assert.equal(sampleWindow(30), null);
  assert.equal(sampleWindow(30), 0);
  assert.equal(monitor.getTier(), 0);
  for (let i = 0; i < 5; i++) {
    assert.equal(sampleWindow(30), null);
  }
  assert.equal(monitor.getTier(), 0);
});

test('quality monitor clears strikes on a fast window', () => {
  const monitor = createQualityMonitor({
    windowSize: 4,
    thresholdMs: 22,
    strikesToDrop: 2,
    initialTier: 2,
  });
  const sampleWindow = (ms) => {
    let result = null;
    for (let i = 0; i < 4; i++) {
      const r = monitor.sample(ms);
      if (r !== null) result = r;
    }
    return result;
  };

  assert.equal(sampleWindow(30), null);
  assert.equal(sampleWindow(16), null);
  assert.equal(sampleWindow(30), null);
  assert.equal(sampleWindow(30), 1);
});

test('quality monitor ignores non-finite and negative samples', () => {
  const monitor = createQualityMonitor({
    windowSize: 2,
    thresholdMs: 22,
    strikesToDrop: 1,
    initialTier: 2,
  });
  assert.equal(monitor.sample(-5), null);
  assert.equal(monitor.sample(NaN), null);
  assert.equal(monitor.sample(Infinity), null);
  assert.equal(monitor.sample(30), null);
  // Only one valid sample so far; window is not full.
  assert.equal(monitor.getTier(), 2);
  assert.equal(monitor.sample(30), 1);
});

test('quality monitor setTier and reset zero counters', () => {
  const monitor = createQualityMonitor({
    windowSize: 2,
    thresholdMs: 22,
    strikesToDrop: 2,
    initialTier: 2,
  });
  monitor.sample(30);
  monitor.sample(30); // one strike
  monitor.reset();
  monitor.sample(30);
  assert.equal(monitor.sample(30), null); // strike was cleared by reset

  monitor.setTier(1);
  assert.equal(monitor.getTier(), 1);
  monitor.sample(30);
  assert.equal(monitor.sample(30), null); // one strike, not enough to drop
  monitor.sample(30);
  assert.equal(monitor.sample(30), 0);
  assert.equal(monitor.getTier(), 0);
});
