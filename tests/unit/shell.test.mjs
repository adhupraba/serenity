import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const readBytes = (rel) => fs.readFileSync(path.join(root, rel));
const exists = (rel) => fs.existsSync(path.join(root, rel));

const html = read('index.html');

test('index.html defines every canonical id', () => {
  const ids = [
    'stage', 'atmosphere', 'sleep-dim', 'veil', 'hud-top', 'brand',
    'sound-toggle', 'sound-label', 'help-toggle', 'hub', 'hub-title',
    'hub-hint', 'stop-list', 'hub-label', 'hub-label-title', 'hub-label-line',
    'stop-hud', 'intro-card', 'intro-title', 'intro-line', 'stop-title',
    'stop-line', 'ritual-bar', 'breathe-toggle', 'drift-toggle', 'drift-status',
    'next-stop', 'drift-menu', 'breathe-halo', 'breathe-caption', 'help',
    'help-close', 'calm-motion-toggle', 'credits-list', 'wake-hint', 'live',
  ];
  for (const id of ids) {
    assert.match(html, new RegExp(`\\bid="${id}"`), `missing id="${id}"`);
  }
});

test('drift-menu has exactly five radio buttons with expected minutes', () => {
  const menuMatch = html.match(/<div id="drift-menu"[\s\S]*?<\/div>\s*<\/div>/);
  assert.ok(menuMatch, 'drift-menu block not found');
  const menu = menuMatch[0];
  const radios = menu.match(/<button\b[^>]*role="radio"[^>]*>/g) || [];
  assert.equal(radios.length, 5);
  const minutes = radios.map((tag) => tag.match(/data-minutes="([^"]+)"/)?.[1]);
  assert.deepEqual(minutes, ['0', '5', '10', '15', '30']);
  assert.equal((menu.match(/aria-checked="true"/g) || []).length, 1);
});

test('body carries view, quality and webgl datasets', () => {
  const bodyTag = html.match(/<body\b[^>]*>/)?.[0];
  assert.ok(bodyTag);
  assert.match(bodyTag, /data-view="hub"/);
  assert.match(bodyTag, /data-quality="2"/);
  assert.match(bodyTag, /data-webgl="on"/);
});

test('import map maps three to vendored module', () => {
  const match = html.match(/<script type="importmap">([\s\S]*?)<\/script>/);
  assert.ok(match, 'import map missing');
  const map = JSON.parse(match[1]);
  assert.equal(map.imports?.three, './vendor/three/three.module.min.js');
});

test('vendored three.js r170 is complete and self-contained', () => {
  assert.ok(exists('vendor/three/three.module.min.js'));
  const bytes = readBytes('vendor/three/three.module.min.js');
  assert.ok(bytes.length > 600000, `size was ${bytes.length}`);
  const src = bytes.toString('utf8');
  assert.ok(src.includes('const t="170"'));
  assert.doesNotMatch(src, /from\s*["']\.\//);
  assert.ok((src.match(/WebGLRenderer/g) || []).length >= 1);
  assert.ok(exists('vendor/three/LICENSE'));
  assert.ok(readBytes('vendor/three/LICENSE').length > 0);
  assert.equal(read('vendor/three/VERSION').trim(), '0.170.0');
});

test('linked stylesheets exist and fonts are self-hosted valid woff2', () => {
  const hrefs = [...html.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(hrefs, [
    './css/base.css', './css/veil.css', './css/hub.css',
    './css/rituals.css', './css/hud.css',
  ]);
  for (const href of hrefs) {
    assert.ok(exists(href.replace(/^\.\//, '')), `missing ${href}`);
  }
  const base = read('css/base.css');
  for (const font of ['../fonts/instrument-serif-latin.woff2', '../fonts/dm-sans-latin.woff2']) {
    assert.ok(base.includes(font), `base.css should reference ${font}`);
    const p = path.join(root, 'css', font);
    assert.ok(fs.existsSync(p), `missing ${font}`);
    const bytes = fs.readFileSync(p);
    assert.ok(bytes.length > 0);
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'wOF2');
  }
  for (const license of ['fonts/OFL-InstrumentSerif.txt', 'fonts/OFL-DMSans.txt']) {
    assert.ok(exists(license));
    assert.ok(readBytes(license).length > 0);
  }
});

test('package.json is module-typed and dependency-free', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.type, 'module');
  assert.equal('dependencies' in pkg, false);
  assert.equal('devDependencies' in pkg, false);
});

test('index.html has no remote href/src URLs', () => {
  const attrs = [...html.matchAll(/(?:href|src)="([^"]*)"/g)].map((m) => m[1]);
  const favicon = attrs.filter((value) => value.startsWith('data:image/svg+xml,'));
  assert.equal(favicon.length, 1, 'expected the inline data: favicon');
  for (const value of attrs) {
    if (value.startsWith('data:')) continue; // inline favicon; its SVG xmlns is an identifier, not a request
    assert.ok(!/^(?:https?:)?\/\//i.test(value), `remote URL in attribute: ${value}`);
    assert.ok(!value.includes('http://') && !value.includes('https://'), `remote URL in attribute: ${value}`);
  }
});

test('stylesheets contain no remote url() references', () => {
  const cssFiles = ['css/base.css', 'css/veil.css', 'css/hub.css', 'css/rituals.css', 'css/hud.css'];
  for (const file of cssFiles) {
    const src = read(file);
    const urls = [...src.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)].map((m) => m[2].trim());
    for (const value of urls) {
      if (value.startsWith('data:')) continue;
      assert.ok(!/^(?:https?:)?\/\//i.test(value), `remote url() in ${file}: ${value}`);
      assert.ok(!value.includes('http://') && !value.includes('https://'), `remote url() in ${file}: ${value}`);
    }
  }
});

test('JavaScript sources contain no runtime http(s) URLs (manifest credit metadata excepted)', () => {
  const jsFiles = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.name.endsWith('.js')) jsFiles.push(p);
    }
  };
  walk(path.join(root, 'js'));
  assert.ok(jsFiles.length > 0, 'expected JS sources to scan');
  for (const file of jsFiles) {
    let src = fs.readFileSync(file, 'utf8');
    // Manifest credit `source` fields are metadata displayed in credits, never fetched.
    if (file.endsWith(`scenes${path.sep}manifest.js`)) {
      src = src.replace(/source:\s*'https?:\/\/[^']*'/g, "source: ''");
    }
    // Inline SVG data URIs carry the xmlns identifier, not a network request.
    src = src.replace(/data:[^'"`\s)]+/g, '');
    src = src.replace(/xmlns='http:\/\/www\.w3\.org\/2000\/svg'/g, '');
    const urls = src.match(/https?:\/\/[^\s'"`)]+/g) || [];
    assert.deepEqual(urls, [], `remote URL strings in ${path.relative(root, file)}`);
  }
});

test('stubs and main exist', () => {
  assert.ok(read('js/main.js').trim().length > 0, 'js/main.js should not be empty');
  for (const file of ['css/veil.css', 'css/hub.css', 'css/hud.css', 'css/rituals.css']) {
    assert.ok(exists(file), `missing ${file}`);
    assert.ok(read(file).trim().length > 0, `${file} should not be empty`);
  }
});
