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
const ALLOWED_LICENSES = new Map([
  ['CC0 1.0', 'https://creativecommons.org/publicdomain/zero/1.0/'],
  ['CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0/'],
]);

function creditsText() {
  return existsSync(CREDITS_PATH) ? readFileSync(CREDITS_PATH, 'utf8') : '';
}

function audioOf(stop) {
  return stop && stop.audio && typeof stop.audio === 'object' ? stop.audio : null;
}

// Bed-only stops are allowed to use either documented shape (spec §7.10):
// `audio: null`, or an audio object whose four credit fields are all null.
function isBedOnly(stop) {
  const audio = audioOf(stop);
  if (audio === null) return true;
  return META_KEYS.every((key) => audio[key] === null);
}

test('each stop has all four audio metadata fields filled or all four null', () => {
  for (const stop of STOPS) {
    if (isBedOnly(stop)) continue;
    const audio = audioOf(stop);
    assert.ok(audio, `${stop.id} audio object`);
    const values = META_KEYS.map((key) => audio[key]);
    const nullCount = values.filter((value) => value === null).length;
    assert.ok(nullCount === 0 || nullCount === META_KEYS.length, `${stop.id} mixes null and non-null audio metadata`);
    assert.ok(audio.src, `${stop.id} audio.src`);
  }
});

test('every stop with a bundled track has a valid mp3 and complete credits', () => {
  for (const stop of STOPS) {
    if (isBedOnly(stop)) continue;
    const audio = audioOf(stop);

    for (const key of META_KEYS) {
      const value = audio[key];
      assert.equal(typeof value, 'string', `${stop.id} audio.${key} must be a string`);
      assert.ok(value.trim().length > 0, `${stop.id} audio.${key} must be non-empty`);
    }

    assert.ok(ALLOWED_LICENSES.has(audio.license), `${stop.id} license "${audio.license}" is not in the allowed set`);
    assert.equal(audio.src, `./audio/${stop.id}.mp3`, `${stop.id} audio.src`);
    const file = path.join(ROOT, 'audio', `${stop.id}.mp3`);
    assert.ok(existsSync(file), `missing audio/${stop.id}.mp3`);
    const size = statSync(file).size;
    assert.ok(size > MIN_BYTES, `audio/${stop.id}.mp3 is too small (${size} bytes)`);
    assert.ok(size <= MAX_BYTES, `audio/${stop.id}.mp3 is too large (${size} bytes)`);
  }
});

test('every bundled track appears in CREDITS.md with its title, artist, source, license URL and modifications', () => {
  const credits = creditsText();
  assert.ok(credits.length > 0, 'CREDITS.md is missing');
  for (const stop of STOPS) {
    if (isBedOnly(stop)) continue;
    const audio = audioOf(stop);
    assert.ok(credits.includes(audio.title), `CREDITS.md is missing title for ${stop.id}`);
    assert.ok(credits.includes(audio.artist), `CREDITS.md is missing artist for ${stop.id}`);
    assert.ok(credits.includes(audio.source), `CREDITS.md is missing source URL for ${stop.id}`);
    assert.ok(credits.includes(audio.license), `CREDITS.md is missing license for ${stop.id}`);
    const licenseUrl = ALLOWED_LICENSES.get(audio.license);
    assert.ok(licenseUrl, `${stop.id} license "${audio.license}" has no known URL`);
    assert.ok(credits.includes(licenseUrl), `CREDITS.md is missing license URL ${licenseUrl} for ${stop.id}`);
    if (audio.license.startsWith('CC BY')) {
      assert.match(credits, /Modifications:/, `CREDITS.md must document modifications for CC BY track ${stop.id}`);
    }
  }
});

test('any stop without a bundled track is documented as a procedural-bed fallback', () => {
  const credits = creditsText();
  for (const stop of STOPS) {
    if (!isBedOnly(stop)) continue;
    assert.ok(
      credits.toLowerCase().includes(stop.id.toLowerCase()),
      `CREDITS.md must explain the missing track for ${stop.id}`,
    );
    assert.match(credits, /procedural bed|bed only|bed-only|fallback/i, `CREDITS.md must explain the fallback for ${stop.id}`);
    assert.ok(!existsSync(path.join(ROOT, 'audio', `${stop.id}.mp3`)), `unexpected mp3 exists for bed-only stop ${stop.id}`);
  }
});

test('both documented bed-only entry shapes pass the validation logic (fixtures only)', () => {
  // Shape-level fixtures only — no stop is added to the manifest.
  const fixtures = [
    { id: 'fixture', bed: 'wind', audio: null },
    {
      id: 'fixture',
      bed: 'wind',
      audio: { src: './audio/fixture.mp3', title: null, artist: null, license: null, source: null },
    },
  ];
  for (const fixture of fixtures) {
    assert.equal(isBedOnly(fixture), true);
    assert.equal(existsSync(path.join(ROOT, 'audio', `${fixture.id}.mp3`)), false);
  }
  assert.equal(
    isBedOnly({ id: 'fixture', audio: { src: './audio/fixture.mp3', title: 'T', artist: null, license: null, source: null } }),
    false,
    'mixed null and non-null credits must not count as bed-only',
  );
});

test('CREDITS.md credits fonts and three.js with license references', () => {
  const credits = creditsText();
  assert.match(credits, /Instrument Serif/);
  assert.match(credits, /DM Sans/);
  assert.match(credits, /SIL Open Font License|OFL/i);
  assert.match(credits, /three\.js/i);
  assert.match(credits, /MIT/i);
});
