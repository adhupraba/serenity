export const PREF_KEYS = {
  sound: 'serenity.sound',
  motion: 'serenity.motion',
};

function read(storage, key) {
  try {
    if (!storage || typeof storage.getItem !== 'function') return null;
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function write(storage, key, value) {
  try {
    if (storage && typeof storage.setItem === 'function') storage.setItem(key, value);
  } catch {
    // Private mode or blocked storage: keep the in-session default.
  }
}

export function createPrefs(storage) {
  return {
    soundOn() {
      return read(storage, PREF_KEYS.sound) !== 'off';
    },
    setSoundOn(bool) {
      write(storage, PREF_KEYS.sound, bool ? 'on' : 'off');
    },
    calmMotion() {
      return read(storage, PREF_KEYS.motion) === 'calm';
    },
    setCalmMotion(bool) {
      write(storage, PREF_KEYS.motion, bool ? 'calm' : 'auto');
    },
  };
}
