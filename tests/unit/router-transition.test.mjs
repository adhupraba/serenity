import test from 'node:test';
import assert from 'node:assert/strict';
import { createRouter } from '../../js/router.js';
import { createTransition } from '../../js/transition.js';
import { getStop } from '../../js/scenes/manifest.js';

function fakeWindow(initialHash = '') {
  let hash = initialHash;
  const listeners = new Map();
  const replaceCalls = [];
  const location = {
    pathname: '/',
    search: '',
    get hash() {
      return hash;
    },
    set hash(value) {
      hash = value.startsWith('#') ? value : `#${value}`;
      Promise.resolve().then(() => {
        for (const fn of [...(listeners.get('hashchange') || [])]) fn({ type: 'hashchange' });
      });
    },
  };
  const history = {
    replaceState(state, title, url) {
      replaceCalls.push([state, title, url]);
      const index = String(url).indexOf('#');
      hash = index >= 0 ? String(url).slice(index) : '';
    },
  };
  return {
    location,
    history,
    replaceCalls,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      if (listeners.has(type)) listeners.get(type).delete(fn);
    },
  };
}

const sleep = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

async function settle(transition) {
  for (let i = 0; i < 100; i += 1) {
    await sleep(0);
    if (!transition.isBusy()) return;
  }
  throw new Error('transition did not settle');
}

function makeHandle(id) {
  return {
    id,
    disposed: 0,
    enter() {},
    dispose() {
      this.disposed += 1;
    },
  };
}

function wireNavigation({ win, loadScene }) {
  const events = [];
  const errors = [];
  const router = createRouter({ win });
  const transition = createTransition({
    veilEl: null,
    stage: null,
    loadScene,
    shouldReduceMotion: () => true,
    hooks: {
      onError(route, error) {
        errors.push({ route, error });
        // Mirrors main.js onError: stay where we are, or fall back to the hub.
        const prev = transition.currentRoute();
        const target = prev && prev.view === 'stop' ? prev : { view: 'hub' };
        router.reconcile(target);
      },
    },
  });
  const targetOf = (r) => (r.view === 'stop' ? { view: 'stop', stop: r.stop } : { view: 'hub' });
  const idOf = (route) => (route && route.view === 'stop' && route.stop ? route.stop.id : 'hub');
  router.onChange((r, meta) => {
    const target = targetOf(r);
    events.push({ target, meta });
    if (meta.reason === 'init') {
      transition.go(target, { instant: true });
      return;
    }
    const curr = transition.currentRoute();
    if (curr && idOf(curr) === idOf(target) && !transition.isBusy()) return;
    transition.go(target, { origin: meta.origin });
  });
  return { router, transition, events, errors };
}

test('hub -> stop load failure: one go emit, URL reconciled to hub, then retry works', async () => {
  const win = fakeWindow('#/');
  const handleHub = makeHandle('hub');
  const handleHush = makeHandle('hush');
  let failHush = true;
  const { router, transition, events, errors } = wireNavigation({
    win,
    loadScene: async (route) => {
      if (route.view === 'hub') return handleHub;
      if (failHush) throw new Error('module missing');
      return handleHush;
    },
  });
  router.start();
  await settle(transition);
  assert.equal(transition.currentRoute().view, 'hub');
  assert.equal(events.length, 1, 'init emit only');

  router.go({ view: 'stop', stop: getStop('hush') }, { origin: { x: 1, y: 2 } });
  assert.equal(win.location.hash, '#/hush');
  assert.equal(events.length, 2, 'one go emit');
  assert.equal(events[1].meta.reason, 'go');
  await settle(transition);

  assert.equal(errors.length, 1);
  assert.equal(errors[0].route.stop.id, 'hush');
  assert.equal(transition.currentRoute().view, 'hub', 'stayed on hub');
  assert.equal(win.location.hash, '#/', 'hash restored to hub');
  assert.equal(router.current().hash, '#/', 'router current hash matches');
  assert.equal(events.length, 2, 'reconcile does not emit');
  assert.ok(win.replaceCalls.some((call) => call[2] === '/#/'), 'used history.replaceState');

  await sleep(0); // queued hashchange echo for the failed go
  assert.equal(events.length, 2, 'echo stays silent');

  failHush = false;
  router.go({ view: 'stop', stop: getStop('hush') }, { origin: null });
  assert.equal(events.length, 3, 'retry emits once');
  assert.equal(win.location.hash, '#/hush');
  await settle(transition);
  assert.equal(transition.currentRoute().stop.id, 'hush');
  assert.equal(handleHush.disposed, 0);
  await sleep(0);
  assert.equal(events.length, 3, 'retry echo stays silent');
  router.dispose();
});

test('stop -> hub load failure: redirect retries, URL reconciles to the stop shown', async () => {
  const win = fakeWindow('#/');
  const handles = { hub: makeHandle('hub'), hush: makeHandle('hush') };
  let failHub = false;
  const { router, transition, events, errors } = wireNavigation({
    win,
    loadScene: async (route) => {
      if (route.view === 'hub') {
        if (failHub) throw new Error('hub missing');
        return handles.hub;
      }
      return handles.hush;
    },
  });
  router.start();
  await settle(transition);
  router.go({ view: 'stop', stop: getStop('hush') }, { origin: null });
  await settle(transition);
  assert.equal(transition.currentRoute().stop.id, 'hush');
  const before = events.length;

  failHub = true;
  router.go({ view: 'hub' }, { origin: null });
  assert.equal(win.location.hash, '#/');
  assert.equal(events.length, before + 1, 'go emit');
  await settle(transition);

  assert.equal(errors.length, 1);
  assert.equal(transition.currentRoute().stop.id, 'hush', 'still on the stop');
  assert.equal(win.location.hash, '#/hush', 'hash matches the displayed stop');
  assert.equal(events.length, before + 1, 'no extra emit on reconcile');
  await sleep(0);
  assert.equal(events.length, before + 1, 'echo silent');

  // Esc / brand / Next can navigate again (retry works once the hub loads).
  failHub = false;
  router.go({ view: 'hub' }, { origin: null });
  assert.equal(events.length, before + 2, 'retry emits once');
  await settle(transition);
  assert.equal(transition.currentRoute().view, 'hub');
  assert.equal(win.location.hash, '#/');
  await sleep(0);
  assert.equal(events.length, before + 2);
  router.dispose();
});
