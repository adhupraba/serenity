import test from 'node:test';
import assert from 'node:assert/strict';
import { STOPS, getStop } from '../../js/scenes/manifest.js';
import { parseHash, routeHref, createRouter } from '../../js/router.js';

function fakeWindow(initialHash = '') {
  let hash = initialHash;
  const listeners = new Map();
  const scheduled = [];
  const replaceCalls = [];
  const location = {
    pathname: '/',
    search: '',
    get hash() {
      return hash;
    },
    set hash(value) {
      hash = value.startsWith('#') ? value : `#${value}`;
      // Browsers fire hashchange asynchronously; mirror that with a microtask.
      scheduled.push(
        Promise.resolve().then(() => {
          for (const fn of [...(listeners.get('hashchange') || [])]) {
            fn({ type: 'hashchange' });
          }
        }),
      );
    },
  };
  const history = {
    replaceState(state, title, url) {
      replaceCalls.push([state, title, url]);
      const index = String(url).indexOf('#');
      hash = index >= 0 ? String(url).slice(index) : '';
    },
  };
  function addEventListener(type, fn) {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(fn);
  }
  function removeEventListener(type, fn) {
    if (listeners.has(type)) listeners.get(type).delete(fn);
  }
  return {
    location,
    history,
    addEventListener,
    removeEventListener,
    replaceCalls,
    scheduled,
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

test('parseHash resolves hub, stops, and unknown hashes', () => {
  assert.equal(parseHash('', STOPS).view, 'hub');
  const root = parseHash('#/', STOPS);
  assert.equal(root.view, 'hub');
  assert.equal('unknown' in root, false);
  assert.equal(parseHash('/').view, 'hub');
  assert.equal('unknown' in parseHash('/'), false);
  assert.equal(parseHash('#/hush', STOPS).stop.id, 'hush');
  assert.equal(parseHash('#/hush', STOPS).view, 'stop');
  assert.equal(parseHash('#/hush/', STOPS).stop.id, 'hush');
  assert.deepEqual(parseHash('#/nope', STOPS), { view: 'hub', unknown: true });
  assert.equal(parseHash('#hush', STOPS).unknown, true);
  assert.equal(parseHash('#hush', STOPS).view, 'hub');
});

test('routeHref formats hub and stop routes', () => {
  assert.equal(routeHref({ view: 'hub' }), '#/');
  assert.equal(routeHref({ view: 'stop', stop: getStop('hush') }), '#/hush');
  assert.equal(routeHref({ view: 'stop', stop: 'hush' }), '#/hush');
  assert.equal(routeHref(getStop('cloudfield')), '#/cloudfield');
});

test('start attaches the listener, emits init once, and current includes hash', () => {
  const win = fakeWindow('#/');
  const router = createRouter({ win });
  const events = [];
  router.onChange((route, meta) => events.push({ route, meta }));
  const initial = router.start();
  assert.equal(initial.view, 'hub');
  assert.equal(events.length, 1);
  assert.equal(events[0].route.view, 'hub');
  assert.deepEqual(events[0].meta, { origin: null, reason: 'init' });
  assert.equal(win.listenerCount('hashchange'), 1);
  assert.deepEqual(router.current(), { view: 'hub', hash: '#/' });
  router.dispose();
});

test('start with an unknown hash emits init before replacing with #/', () => {
  const win = fakeWindow('#/nope');
  const router = createRouter({ win });
  const events = [];
  router.onChange((route, meta) => events.push({ route, meta }));
  const initial = router.start();
  assert.deepEqual(initial, { view: 'hub', unknown: true });
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].route, { view: 'hub', unknown: true });
  assert.deepEqual(events[0].meta, { origin: null, reason: 'init' });
  assert.equal(win.location.hash, '#/');
  assert.deepEqual(win.replaceCalls, [[null, '', '/#/']]);
  router.dispose();
});

test('go sets the hash, emits once with origin, and ignores the hashchange echo', async () => {
  const win = fakeWindow('#/');
  const router = createRouter({ win });
  const events = [];
  router.onChange((route, meta) => events.push({ route, meta }));
  router.start();
  events.length = 0;

  const origin = { x: 12, y: 34 };
  router.go({ view: 'stop', stop: getStop('hush') }, { origin });
  assert.equal(win.location.hash, '#/hush');
  assert.equal(events.length, 1);
  assert.equal(events[0].route.view, 'stop');
  assert.equal(events[0].route.stop.id, 'hush');
  assert.deepEqual(events[0].meta, { origin, reason: 'go' });

  await Promise.resolve();
  assert.equal(events.length, 1, 'queued hashchange echo must not emit again');

  router.go({ view: 'stop', stop: getStop('hush') }, { origin: null });
  assert.equal(events.length, 1, 'same-route go must not emit again');
  await Promise.resolve();
  assert.equal(events.length, 1);
  router.dispose();
});

test('go to an unknown stop emits once and redirects the echo to #/ silently', async () => {
  const win = fakeWindow('#/');
  const router = createRouter({ win });
  const events = [];
  router.onChange((route, meta) => events.push({ route, meta }));
  router.start();
  events.length = 0;

  const origin = { x: 5, y: 6 };
  router.go({ view: 'stop', stop: { id: 'nope' } }, { origin });
  assert.equal(win.location.hash, '#/nope');
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].route, { view: 'hub', unknown: true });
  assert.deepEqual(events[0].meta, { origin, reason: 'go' });

  await Promise.resolve();
  assert.equal(events.length, 1, 'hashchange echo for unknown go must not emit again');
  assert.equal(win.location.hash, '#/');
  await Promise.resolve();
  assert.equal(events.length, 1);
  router.dispose();
});

test('start is idempotent', async () => {
  const win = fakeWindow('#/');
  const router = createRouter({ win });
  const events = [];
  router.onChange((route, meta) => events.push({ route, meta }));

  const first = router.start();
  const second = router.start();
  assert.equal(first.view, 'hub');
  assert.equal(second, first);
  assert.equal(events.length, 1);
  assert.equal(win.listenerCount('hashchange'), 1);

  win.location.hash = '#/hush';
  await Promise.resolve();
  assert.equal(events.length, 2);
  assert.equal(events[1].meta.reason, 'pop');
  router.dispose();
});

test('external hash changes emit once with reason pop and origin null', async () => {
  const win = fakeWindow('#/');
  const router = createRouter({ win });
  const events = [];
  router.onChange((route, meta) => events.push({ route, meta }));
  router.start();
  events.length = 0;

  win.location.hash = '#/cloudfield';
  await Promise.resolve();
  assert.equal(events.length, 1);
  assert.equal(events[0].route.view, 'stop');
  assert.equal(events[0].route.stop.id, 'cloudfield');
  assert.deepEqual(events[0].meta, { origin: null, reason: 'pop' });
  router.dispose();
});

test('unknown hash on hashchange emits hub unknown and replaces hash with #/', async () => {
  const win = fakeWindow('#/');
  const router = createRouter({ win });
  const events = [];
  router.onChange((route, meta) => events.push({ route, meta }));
  router.start();
  events.length = 0;

  win.location.hash = '#/nope';
  await Promise.resolve();
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].route, { view: 'hub', unknown: true });
  assert.deepEqual(events[0].meta, { origin: null, reason: 'pop' });
  assert.equal(win.location.hash, '#/');
  assert.deepEqual(win.replaceCalls, [[null, '', '/#/']]);
  await Promise.resolve();
  assert.equal(events.length, 1);
  router.dispose();
});

test('unknown hash replacement falls back to location.hash without history', async () => {
  const win = fakeWindow('#/');
  win.history.replaceState = undefined;
  const router = createRouter({ win });
  const events = [];
  router.onChange((route, meta) => events.push({ route, meta }));
  router.start();
  events.length = 0;

  win.location.hash = '#/nope';
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].route, { view: 'hub', unknown: true });
  assert.equal(win.location.hash, '#/');
  router.dispose();
});

test('onChange unsubscribe stops delivery', async () => {
  const win = fakeWindow('#/');
  const router = createRouter({ win });
  const seen = [];
  const unsubscribe = router.onChange((route) => seen.push(route));
  router.start();
  assert.equal(seen.length, 1);
  unsubscribe();
  win.location.hash = '#/hush';
  await Promise.resolve();
  assert.equal(seen.length, 1);
  router.dispose();
});

test('dispose removes the hashchange listener and clears listeners', async () => {
  const win = fakeWindow('#/');
  const router = createRouter({ win });
  const seen = [];
  router.onChange((route) => seen.push(route));
  router.start();
  assert.equal(win.listenerCount('hashchange'), 1);
  router.dispose();
  assert.equal(win.listenerCount('hashchange'), 0);
  win.location.hash = '#/hush';
  await Promise.resolve();
  assert.equal(seen.length, 1);
});
