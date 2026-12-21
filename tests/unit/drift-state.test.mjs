import test from 'node:test';
import assert from 'node:assert/strict';
import {
  driftPhase,
  clampTimerMinutes,
  nextRemaining,
} from '../../js/ui/drift-state.js';

test('driftPhase classifies remaining time', () => {
  assert.equal(driftPhase(120000), 'calm');
  assert.equal(driftPhase(60001), 'calm');
  assert.equal(driftPhase(60000), 'fading');
  assert.equal(driftPhase(1), 'fading');
  assert.equal(driftPhase(0), 'done');
  assert.equal(driftPhase(-5), 'done');
});

test('clampTimerMinutes accepts only allowed values', () => {
  assert.equal(clampTimerMinutes(10), 10);
  assert.equal(clampTimerMinutes(7), 0);
  assert.equal(clampTimerMinutes('15'), 15);
  assert.equal(clampTimerMinutes('x'), 0);
  assert.equal(clampTimerMinutes(-5), 0);
  assert.deepEqual(
    [0, 5, 10, 15, 30].map((minutes) => clampTimerMinutes(minutes)),
    [0, 5, 10, 15, 30],
  );
  assert.equal(clampTimerMinutes(5, [0, 1, 2]), 0);
  assert.equal(clampTimerMinutes(2, [0, 1, 2]), 2);
});

test('nextRemaining counts down and never drops below zero', () => {
  assert.equal(nextRemaining(5000, 1200), 3800);
  assert.equal(nextRemaining(500, 1200), 0);
  assert.equal(nextRemaining(1000, 1000), 0);
});
