import test from 'node:test';
import assert from 'node:assert/strict';
import { lanternSlots } from '../../js/scenes/hub-layout.js';

const EPS = 1e-9;

function close(actual, expected, label, eps = EPS) {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${label}: expected ${actual} to be within ${eps} of ${expected}`,
  );
}

test('lanternSlots(5) lays five lanterns along a single shallow arc', () => {
  const slots = lanternSlots(5);
  assert.equal(slots.length, 5);
  for (const slot of slots) {
    for (const key of ['x', 'z', 'scale', 'phase']) {
      assert.equal(typeof slot[key], 'number');
      assert.ok(Number.isFinite(slot[key]), `${key} is finite`);
    }
    assert.equal(slot.scale, 1);
  }

  // x ascends from -5.25 to +5.25 and is symmetric about the centre.
  close(slots[0].x, -5.25, 'x[0]');
  close(slots[4].x, 5.25, 'x[4]');
  assert.equal(slots[2].x, 0);
  for (let i = 1; i < slots.length; i++) {
    assert.ok(slots[i].x > slots[i - 1].x, `x[${i}] > x[${i - 1}]`);
  }
  for (let i = 0; i < slots.length; i++) {
    close(slots[i].x, -slots[4 - i].x, `x[${i}] symmetric`);
  }

  // z follows z = 0.6 * cos(t * PI) for t = i / 4.
  for (let i = 0; i < 5; i++) {
    const t = i / 4;
    close(slots[i].z, 0.6 * Math.cos(t * Math.PI), `z[${i}]`);
  }
  close(slots[0].z, 0.6, 'z[0]');
  close(slots[2].z, 0, 'z[2]');
  close(slots[4].z, -0.6, 'z[4]');

  assert.deepEqual(
    slots.map((slot) => slot.phase),
    [0, 1.37, 2.74, 4.11, 5.48],
  );
});

test('lanternSlots(7) wraps the seventh lantern into a farther, smaller second row', () => {
  const slots = lanternSlots(7);
  assert.equal(slots.length, 7);
  for (const slot of slots) {
    for (const key of ['x', 'z', 'scale', 'phase']) {
      assert.ok(Number.isFinite(slot[key]), `${key} is finite`);
    }
  }

  // The first six fill a full first row of six.
  close(slots[0].x, -5.25, 'slot 0 x');
  close(slots[5].x, 5.25, 'slot 5 x');
  for (let i = 0; i < 6; i++) {
    const t = i / 5;
    close(slots[i].x, (t - 0.5) * 10.5, `row 0 x[${i}]`);
    close(slots[i].z, 0.6 * Math.cos(t * Math.PI), `row 0 z[${i}]`);
    close(slots[i].scale, 1, `row 0 scale[${i}]`);
  }

  // The second row (only slot 6 here) is centred, shifted back by 3.2, scaled 0.82.
  const second = slots[6];
  close(second.x, 0, 'slot 6 x');
  close(second.z, 0.6 * Math.cos(0.5 * Math.PI) - 3.2, 'slot 6 z');
  close(second.z, -3.2, 'slot 6 z near -3.2', 1e-12);
  close(second.scale, 0.82, 'slot 6 scale');
  close(second.phase, 6 * 1.37, 'slot 6 phase');
  assert.ok(second.z < slots[0].z - 3, 'second row sits behind the first');
  assert.ok(second.scale < 1, 'second row is smaller');
});

test('lanternSlots(1) places a single lantern at the centre', () => {
  const slots = lanternSlots(1);
  assert.equal(slots.length, 1);
  const [slot] = slots;
  assert.equal(slot.x, 0);
  close(slot.z, 0, 'z', EPS);
  assert.equal(slot.scale, 1);
  assert.equal(slot.phase, 0);
});

test('lanternSlots(0) returns an empty array', () => {
  assert.deepEqual(lanternSlots(0), []);
});

test('lanternSlots(12) fills two rows of six with progressively smaller, farther rows', () => {
  const slots = lanternSlots(12);
  assert.equal(slots.length, 12);
  close(slots[6].x, -5.25 + 0.75, 'second row left edge'); // (10.5 - 1.5) / 2 = 4.5
  close(slots[11].x, 4.5, 'second row right edge');
  for (let i = 6; i < 12; i++) {
    close(slots[i].scale, 0.82, `scale[${i}]`);
    assert.ok(slots[i].z < -2.5, `slot ${i} sits in the far row`);
    assert.ok(Number.isFinite(slots[i].phase));
  }
});
