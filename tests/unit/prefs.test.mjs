import test from 'node:test';
import assert from 'node:assert/strict';
import { PREF_KEYS, createPrefs } from '../../js/prefs.js';

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
  };
}

test('pref keys match the persistence contract', () => {
  assert.deepEqual(PREF_KEYS, { sound: 'serenity.sound', motion: 'serenity.motion' });
});

test('defaults are sound on and calm motion off', () => {
  const prefs = createPrefs(memoryStorage());
  assert.equal(prefs.soundOn(), true);
  assert.equal(prefs.calmMotion(), false);
});

test('sound preference stores on/off and persists across prefs instances', () => {
  const storage = memoryStorage();
  const prefs = createPrefs(storage);
  prefs.setSoundOn(false);
  assert.equal(storage.map.get('serenity.sound'), 'off');
  assert.equal(prefs.soundOn(), false);
  const fresh = createPrefs(storage);
  assert.equal(fresh.soundOn(), false);
  fresh.setSoundOn(true);
  assert.equal(storage.map.get('serenity.sound'), 'on');
  assert.equal(createPrefs(storage).soundOn(), true);
});

test('motion preference stores auto/calm and persists across prefs instances', () => {
  const storage = memoryStorage();
  const prefs = createPrefs(storage);
  prefs.setCalmMotion(true);
  assert.equal(storage.map.get('serenity.motion'), 'calm');
  assert.equal(prefs.calmMotion(), true);
  const fresh = createPrefs(storage);
  assert.equal(fresh.calmMotion(), true);
  fresh.setCalmMotion(false);
  assert.equal(storage.map.get('serenity.motion'), 'auto');
  assert.equal(createPrefs(storage).calmMotion(), false);
});

test('missing storage yields defaults without throwing', () => {
  const prefs = createPrefs(undefined);
  assert.equal(prefs.soundOn(), true);
  assert.equal(prefs.calmMotion(), false);
  assert.doesNotThrow(() => prefs.setSoundOn(false));
  assert.doesNotThrow(() => prefs.setCalmMotion(true));
  assert.equal(prefs.soundOn(), true);
  assert.equal(prefs.calmMotion(), false);
});

test('throwing storage yields defaults and never throws', () => {
  const throwing = {
    getItem() {
      throw new Error('blocked');
    },
    setItem() {
      throw new Error('blocked');
    },
  };
  const prefs = createPrefs(throwing);
  assert.equal(prefs.soundOn(), true);
  assert.equal(prefs.calmMotion(), false);
  assert.doesNotThrow(() => prefs.setSoundOn(false));
  assert.doesNotThrow(() => prefs.setCalmMotion(true));
  assert.equal(prefs.soundOn(), true);
  assert.equal(prefs.calmMotion(), false);
});
