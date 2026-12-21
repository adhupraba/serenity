import test from 'node:test';
import assert from 'node:assert/strict';
import { HUB, STOPS, getStop, nextStop, stopIndex } from '../../js/scenes/manifest.js';

const HEX = /^#[0-9a-f]{6}$/i;

test('STOPS has the five stops in exact id order with unique ids', () => {
  assert.deepEqual(
    STOPS.map((stop) => stop.id),
    ['stillwater', 'cloudfield', 'hush', 'quietgarden', 'silentink'],
  );
  assert.equal(new Set(STOPS.map((stop) => stop.id)).size, STOPS.length);
});

test('every stop has complete, well-formed fields', () => {
  for (const stop of STOPS) {
    assert.equal(typeof stop.title, 'string');
    assert.ok(stop.title.length > 0, `${stop.id} has empty title`);
    assert.equal(typeof stop.line, 'string');
    assert.ok(stop.line.length > 0, `${stop.id} has empty line`);
    assert.match(stop.hue, HEX, `${stop.id} hue`);
    assert.ok(Array.isArray(stop.veil));
    assert.equal(stop.veil.length, 2, `${stop.id} veil length`);
    for (const color of stop.veil) assert.match(color, HEX, `${stop.id} veil color`);
    assert.equal(stop.module, `./${stop.id}.js`);
    assert.ok(['pond', 'air', 'ember', 'wind', 'bell'].includes(stop.bed), `${stop.id} bed`);
    assert.equal(stop.audio.src, `./audio/${stop.id}.mp3`);
    assert.equal(stop.audio.title, null);
    assert.equal(stop.audio.artist, null);
    assert.equal(stop.audio.license, null);
    assert.equal(stop.audio.source, null);
  }
});

test('only stillwater uses time of day', () => {
  const withTime = STOPS.filter((stop) => stop.timeOfDay === true).map((stop) => stop.id);
  assert.deepEqual(withTime, ['stillwater']);
  for (const stop of STOPS) assert.equal(typeof stop.timeOfDay, 'boolean');
});

test('HUB has the expected shape', () => {
  assert.equal(HUB.id, 'hub');
  assert.equal(HUB.title, 'Serenity');
  assert.equal(HUB.line, 'a place to linger');
  assert.match(HUB.hue, HEX);
  assert.equal(HUB.veil.length, 2);
  for (const color of HUB.veil) assert.match(color, HEX);
});

test('manifest lookup helpers behave as specified', () => {
  assert.equal(getStop('hush').title, 'Hush');
  assert.equal(getStop('nope'), null);
  assert.equal(stopIndex('stillwater'), 0);
  assert.equal(stopIndex('silentink'), 4);
  assert.equal(stopIndex('nope'), -1);
  assert.equal(nextStop('hush').id, 'quietgarden');
  assert.equal(nextStop('silentink').id, 'stillwater');
  assert.equal(nextStop(null).id, 'stillwater');
  assert.equal(nextStop(undefined).id, 'stillwater');
  assert.equal(nextStop('nope').id, 'stillwater');
});

test('STOPS and HUB are frozen', () => {
  assert.ok(Object.isFrozen(STOPS));
  assert.ok(Object.isFrozen(HUB));
});
