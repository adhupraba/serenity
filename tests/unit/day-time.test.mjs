import test from 'node:test';
import assert from 'node:assert/strict';
import { timeOfDayForHour } from '../../js/util/day-time.js';

test('timeOfDayForHour maps boundary hours to four day parts', () => {
  for (const hour of [0, 4, 20, 23]) {
    assert.equal(timeOfDayForHour(hour), 'night', `hour ${hour}`);
  }
  for (const hour of [5, 7]) {
    assert.equal(timeOfDayForHour(hour), 'dawn', `hour ${hour}`);
  }
  for (const hour of [8, 16]) {
    assert.equal(timeOfDayForHour(hour), 'day', `hour ${hour}`);
  }
  for (const hour of [17, 19]) {
    assert.equal(timeOfDayForHour(hour), 'dusk', `hour ${hour}`);
  }
});

test('timeOfDayForHour floors fractional hours', () => {
  assert.equal(timeOfDayForHour(12.5), 'day');
  assert.equal(timeOfDayForHour(7.9), 'dawn');
  assert.equal(timeOfDayForHour(16.99), 'day');
  assert.equal(timeOfDayForHour(19.9), 'dusk');
  assert.equal(timeOfDayForHour(4.99), 'night');
  assert.equal(timeOfDayForHour(20.01), 'night');
});
