import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STOPS } from '../../js/scenes/manifest.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CREDITS_PATH = path.join(ROOT, 'CREDITS.md');
const MIN_BYTES = 50 * 1024;
const MAX_BYTES = 6_000_000;
const META_KEYS = ['title', 'artist', 'license', 'source'];

function creditsText() {
  return existsSync(CREDITS_PATH) ? readFileSync(CREDITS_PATH, 'utf8') : '';
}

test('each stop has all four audio metadata fields filled or all four null', () => {
  for (const stop of STOPS) {
    const values = META_KEYS.map((key) => stop.audio[key]);
    const nullCount = values.filter((value) => value === null).length;
    assert.ok(nullCount === 0 || nullCount === META_KEYS.length, `${stop.id} mixes null and non-null audio metadata`);
  }
});

test('every stop with a bundled track has a valid mp3 and complete credits', () => {
  for (const stop of STOPS) {
    if (stop.audio.title === null) continue;

    for (const key of META_KEYS) {
      const value = stop.audio[key];
      assert.equal(typeof value, 'string', `${stop.id} audio.${key} must be a string`);
      assert.ok(value.trim().length > 0, `${stop.id} audio.${key} must be non-empty`);
    }

    assert.equal(stop.audio.src, `./audio/${stop.id}.mp3`, `${stop.id} audio.src`);
    const file = path.join(ROOT, 'audio', `${stop.id}.mp3`);
    assert.ok(existsSync(file), `missing audio/${stop.id}.mp3`);
    const size = statSync(file).size;
    assert.ok(size > MIN_BYTES, `audio/${stop.id}.mp3 is too small (${size} bytes)`);
    assert.ok(size <= MAX_BYTES, `audio/${stop.id}.mp3 is too large (${size} bytes)`);
  }
});

test('every bundled track appears in CREDITS.md with its title, artist and source', () => {
  const credits = creditsText();
  assert.ok(credits.length > 0, 'CREDITS.md is missing');
  for (const stop of STOPS) {
    if (stop.audio.title === null) continue;
    assert.ok(credits.includes(stop.audio.title), `CREDITS.md is missing title for ${stop.id}`);
    assert.ok(credits.includes(stop.audio.artist), `CREDITS.md is missing artist for ${stop.id}`);
    assert.ok(credits.includes(stop.audio.source), `CREDITS.md is missing source URL for ${stop.id}`);
    assert.ok(credits.includes(stop.audio.license), `CREDITS.md is missing license for ${stop.id}`);
  }
});

test('any stop without a bundled track is documented as a procedural-bed fallback', () => {
  const credits = creditsText();
  for (const stop of STOPS) {
    if (stop.audio.title !== null) continue;
    assert.ok(
      credits.toLowerCase().includes(stop.id.toLowerCase()),
      `CREDITS.md must explain the missing track for ${stop.id}`,
    );
    assert.match(credits, /procedural bed|bed only|bed-only|fallback/i, `CREDITS.md must explain the fallback for ${stop.id}`);
    assert.ok(!existsSync(path.join(ROOT, 'audio', `${stop.id}.mp3`)), `unexpected mp3 exists for bed-only stop ${stop.id}`);
  }
});

test('CREDITS.md credits fonts and three.js with license references', () => {
  const credits = creditsText();
  assert.match(credits, /Instrument Serif/);
  assert.match(credits, /DM Sans/);
  assert.match(credits, /SIL Open Font License|OFL/i);
  assert.match(credits, /three\.js/i);
  assert.match(credits, /MIT/i);
});
