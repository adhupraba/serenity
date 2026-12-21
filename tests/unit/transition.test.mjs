import test from 'node:test';
import assert from 'node:assert/strict';
import { createTransition } from '../../js/transition.js';

const STOP_A = { id: 'stillwater', title: 'Stillwater' };
const STOP_B = { id: 'cloudfield', title: 'Cloudfield' };
const STOP_C = { id: 'hush', title: 'Hush' };
const ROUTE_HUB = { view: 'hub' };
const ROUTE_A = { view: 'stop', stop: STOP_A };
const ROUTE_B = { view: 'stop', stop: STOP_B };
const ROUTE_C = { view: 'stop', stop: STOP_C };

function makeVeil() {
  const props = {};
  const calls = [];
  return {
    style: {
      opacity: '',
      visibility: '',
      setProperty(name, value) {
        props[name] = value;
      },
      getPropertyValue(name) {
        return props[name] ?? '';
      },
    },
    hidden: false,
    _props: props,
    animate(kf, opt) {
      calls.push({ kf, opt });
      return { finished: Promise.resolve(), cancel() {} };
    },
    _calls: calls,
  };
}

function makeStage() {
  const stageCalls = [];
  return {
    available: true,
    stageCalls,
    setScene(handle) {
      stageCalls.push(handle && handle.id);
    },
  };
}

function makeHandle(id) {
  return {
    id,
    disposed: false,
    disposedCount: 0,
    enterCount: 0,
    enter() {
      this.enterCount += 1;
    },
    dispose() {
      this.disposed = true;
      this.disposedCount += 1;
    },
  };
}

function makeHooks() {
  const events = [];
  const hookArgs = [];
  const hooks = {
    beforeCover(route) {
      events.push('beforeCover');
      hookArgs.push(['beforeCover', route]);
    },
    onSwap(prevRoute, route, scene) {
      events.push('onSwap');
      hookArgs.push(['onSwap', prevRoute, route, scene]);
    },
    afterEntered(route, scene) {
      events.push('afterEntered');
      hookArgs.push(['afterEntered', route, scene]);
    },
    onError(route, error) {
      events.push('onError');
      hookArgs.push(['onError', route, error]);
    },
  };
  return { hooks, events, hookArgs };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

test('(a) go(stopA) runs hooks in order, loads once, swaps and animates the veil', async () => {
  const veil = makeVeil();
  const stage = makeStage();
  const { hooks, events } = makeHooks();
  const loaderCalls = [];
  const handleA = makeHandle('stillwater');
  const transition = createTransition({
    veilEl: veil,
    stage,
    loadScene: async (route) => {
      loaderCalls.push(route.stop.id);
      return handleA;
    },
    shouldReduceMotion: () => false,
    hooks,
  });

  await transition.go(ROUTE_A, {
    origin: { x: 120, y: 240 },
    fromVeil: ['#111111', '#222222'],
    toVeil: ['#333333', '#444444'],
  });

  assert.deepEqual(loaderCalls, ['stillwater']);
  assert.deepEqual(stage.stageCalls, ['stillwater']);
  assert.deepEqual(events, ['beforeCover', 'onSwap', 'afterEntered']);
  // onSwap receives (prev=null, route, handleA)
  const args = [];
  const recorder = {
    beforeCover(route) {
      args.push(['beforeCover', route]);
    },
    onSwap(...a) {
      args.push(['onSwap', ...a]);
    },
    afterEntered(...a) {
      args.push(['afterEntered', ...a]);
    },
  };
  const t2 = createTransition({
    veilEl: makeVeil(),
    stage: makeStage(),
    loadScene: async () => handleA,
    shouldReduceMotion: () => false,
    hooks: recorder,
  });
  await t2.go(ROUTE_A);
  const swapEntry = args.find((entry) => entry[0] === 'onSwap');
  assert.equal(swapEntry[1], null);
  assert.deepEqual(swapEntry[2], ROUTE_A);
  assert.equal(swapEntry[3], handleA);

  // veil animated: cover (0 -> opaque with clipPath) then reveal (opaque -> 0)
  assert.equal(veil._calls.length, 2);
  const cover = veil._calls[0];
  const reveal = veil._calls[1];
  assert.equal(cover.opt.duration, 850);
  assert.ok(JSON.stringify(cover.kf).includes('clipPath'));
  assert.equal(reveal.opt.duration, 1050);
  assert.equal(veil.style.opacity, '0');
  assert.equal(veil.style.visibility, 'hidden');
  assert.equal(veil.hidden, true);
  assert.equal(veil._props['--ox'], '120px');
  assert.equal(veil._props['--oy'], '240px');

  assert.equal(transition.currentRoute().view, 'stop');
  assert.equal(transition.currentRoute().stop.id, 'stillwater');
  assert.equal(transition.isBusy(), false);
});

test('(b) overlapping requests keep only the latest pending and settle cleanly', async () => {
  const veil = makeVeil();
  const stage = makeStage();
  const { hooks, events } = makeHooks();
  const handleHub = makeHandle('hub');
  const handleA = makeHandle('stillwater');
  const handleB = makeHandle('cloudfield');
  const handleC = makeHandle('hush');
  const loaderCalls = [];
  const aDeferred = deferred();
  const loaders = {
    hub: async () => handleHub,
    stillwater: () => {
      loaderCalls.push('stillwater');
      return aDeferred.promise;
    },
    cloudfield: async () => {
      loaderCalls.push('cloudfield');
      return handleB;
    },
    hush: async () => {
      loaderCalls.push('hush');
      return handleC;
    },
  };
  const transition = createTransition({
    veilEl: veil,
    stage,
    loadScene: (route) => loaders[route.view === 'hub' ? 'hub' : route.stop.id](route),
    shouldReduceMotion: () => false,
    hooks,
  });

  await transition.go(ROUTE_HUB);
  events.length = 0;

  const pA = transition.go(ROUTE_A);
  // Let A reach the deferred loader before queueing the rapid follow-ups.
  await flush();
  const pB = transition.go(ROUTE_B);
  const pC = transition.go(ROUTE_C);
  aDeferred.resolve(handleA);
  await Promise.all([pA, pB, pC]);

  assert.deepEqual(loaderCalls, ['stillwater', 'hush']);
  assert.equal(transition.currentRoute().stop.id, 'hush');
  assert.equal(stage.stageCalls[stage.stageCalls.length - 1], 'hush');
  assert.equal(handleA.disposed, true);
  assert.equal(handleC.disposed, false);
  assert.equal(handleHub.disposed, true);
  assert.equal(transition.isBusy(), false);
  // Swap happened for hub -> A -> C, never B
  const swaps = events.filter((e) => e === 'onSwap').length;
  assert.equal(swaps, 2);
});

test('(c) failing loader rolls back keeping the previous scene untouched, then recovers', async () => {
  const veil = makeVeil();
  const stage = makeStage();
  const { hooks, events, hookArgs } = makeHooks();
  const handleHub = makeHandle('hub');
  const handleB = makeHandle('cloudfield');
  const error = new Error('module missing');
  let fail = false;
  const transition = createTransition({
    veilEl: veil,
    stage,
    loadScene: async (route) => {
      if (route.view === 'hub') return handleHub;
      if (fail) throw error;
      return handleB;
    },
    shouldReduceMotion: () => false,
    hooks,
  });

  await transition.go(ROUTE_HUB);
  fail = true;
  events.length = 0;

  await transition.go(ROUTE_A);

  assert.ok(events.includes('onError'));
  const errorEntry = hookArgs.find((entry) => entry[0] === 'onError');
  assert.deepEqual(errorEntry[1], ROUTE_A);
  assert.equal(errorEntry[2], error);
  // Stage still shows the hub; no setScene(null), hub not disposed.
  assert.deepEqual(stage.stageCalls, ['hub']);
  assert.equal(handleHub.disposed, false);
  assert.equal(transition.isBusy(), false);
  assert.equal(transition.currentRoute().view, 'hub');
  assert.equal(veil.style.opacity, '0');
  assert.equal(veil.style.visibility, 'hidden');
  assert.equal(veil.hidden, true);

  fail = false;
  await transition.go(ROUTE_B);
  assert.equal(transition.currentRoute().stop.id, 'cloudfield');
  assert.deepEqual(stage.stageCalls, ['hub', 'cloudfield']);
  assert.equal(handleHub.disposed, true);
  assert.equal(handleB.disposed, false);
  assert.equal(veil.style.opacity, '0');
  assert.equal(veil.style.visibility, 'hidden');
});

test('(d) go to the current route while idle is a no-op', async () => {
  const veil = makeVeil();
  const stage = makeStage();
  const { hooks, events } = makeHooks();
  const handleHub = makeHandle('hub');
  let loaderCalls = 0;
  const transition = createTransition({
    veilEl: veil,
    stage,
    loadScene: async () => {
      loaderCalls += 1;
      return handleHub;
    },
    shouldReduceMotion: () => false,
    hooks,
  });

  await transition.go(ROUTE_HUB);
  const callsAfterBoot = loaderCalls;
  const eventsAfterBoot = events.length;
  const animAfterBoot = veil._calls.length;

  await transition.go({ view: 'hub' });
  assert.equal(loaderCalls, callsAfterBoot);
  assert.equal(events.length, eventsAfterBoot);
  assert.equal(veil._calls.length, animAfterBoot);
  assert.equal(stage.stageCalls.length, 1);
});

test('(e) reduced motion uses 175ms opacity-only cover and reveal', async () => {
  const veil = makeVeil();
  const stage = makeStage();
  const { hooks } = makeHooks();
  const handleA = makeHandle('stillwater');
  const transition = createTransition({
    veilEl: veil,
    stage,
    loadScene: async () => handleA,
    shouldReduceMotion: () => true,
    hooks,
  });

  await transition.go(ROUTE_A, { origin: { x: 10, y: 20 } });

  assert.equal(veil._calls.length, 2);
  for (const call of veil._calls) {
    assert.equal(call.opt.duration, 175);
    for (const frame of call.kf) {
      assert.equal('clipPath' in frame, false);
      assert.deepEqual(Object.keys(frame), ['opacity']);
    }
  }
  assert.deepEqual(veil._calls[0].kf, [{ opacity: 0 }, { opacity: 1 }]);
  assert.deepEqual(veil._calls[1].kf, [{ opacity: 1 }, { opacity: 0 }]);
  assert.equal(veil.style.opacity, '0');
  assert.equal(veil.style.visibility, 'hidden');
  assert.equal(transition.currentRoute().stop.id, 'stillwater');
});

test('(f) instant skips veil animation but still swaps and runs hooks', async () => {
  const veil = makeVeil();
  const stage = makeStage();
  const { hooks, events } = makeHooks();
  const handleHub = makeHandle('hub');
  const transition = createTransition({
    veilEl: veil,
    stage,
    loadScene: async () => handleHub,
    shouldReduceMotion: () => false,
    hooks,
  });

  await transition.go(ROUTE_HUB, { instant: true });

  assert.equal(veil._calls.length, 0);
  assert.deepEqual(events, ['beforeCover', 'onSwap', 'afterEntered']);
  assert.deepEqual(stage.stageCalls, ['hub']);
  assert.equal(veil.style.opacity, '0');
  assert.equal(veil.style.visibility, 'hidden');
  assert.equal(veil.hidden, true);
  assert.equal(transition.currentRoute().view, 'hub');
});

test('cancelPending drops the queued request and resolves its promise', async () => {
  const veil = makeVeil();
  const stage = makeStage();
  const { hooks, events } = makeHooks();
  const handleA = makeHandle('stillwater');
  const handleB = makeHandle('cloudfield');
  const aDeferred = deferred();
  const loaderCalls = [];
  const transition = createTransition({
    veilEl: veil,
    stage,
    loadScene: (route) => {
      loaderCalls.push(route.stop.id);
      if (route.stop.id === 'stillwater') return aDeferred.promise;
      return Promise.resolve(handleB);
    },
    shouldReduceMotion: () => false,
    hooks,
  });

  const pA = transition.go(ROUTE_A);
  await flush();
  const pB = transition.go(ROUTE_B);
  transition.cancelPending();
  await pB;
  aDeferred.resolve(handleA);
  await pA;

  assert.deepEqual(loaderCalls, ['stillwater']);
  assert.equal(transition.currentRoute().stop.id, 'stillwater');
  assert.equal(transition.isBusy(), false);
  assert.equal(handleB.disposed, false);
  assert.equal(handleA.disposed, false);
  assert.ok(events.includes('afterEntered'));
});

test('veil colour vars use fromVeil during cover and toVeil after the swap', async () => {
  const veil = makeVeil();
  const stage = makeStage();
  const handleA = makeHandle('stillwater');
  const snapshots = {};
  let transition = null;
  const hooks = {
    onSwap() {
      snapshots.onSwap = {
        va: veil._props['--va'],
        vb: veil._props['--vb'],
      };
    },
    afterEntered() {
      snapshots.afterEntered = {
        va: veil._props['--va'],
        vb: veil._props['--vb'],
      };
    },
  };
  transition = createTransition({
    veilEl: veil,
    stage,
    loadScene: async () => handleA,
    shouldReduceMotion: () => false,
    hooks,
  });

  await transition.go(ROUTE_A, {
    fromVeil: ['#101010', '#202020'],
    toVeil: ['#303030', '#404040'],
  });

  // Covering uses departing colours; arriving colours apply after the swap.
  assert.deepEqual(snapshots.onSwap, { va: '#101010', vb: '#202020' });
  assert.deepEqual(snapshots.afterEntered, { va: '#303030', vb: '#404040' });
  assert.equal(veil._props['--va'], '#303030');
  assert.equal(veil._props['--vb'], '#404040');
});

test('loader failure then queued redirect still runs and resolves the pending promise', async () => {
  const veil = makeVeil();
  const stage = makeStage();
  const handleHub = makeHandle('hub');
  const handleB = makeHandle('cloudfield');
  const loaderCalls = [];
  const errors = [];
  let nextRequest = null;
  const deferredA = deferred();
  let resolveB;
  const pendingB = new Promise((resolve) => {
    resolveB = resolve;
  });

  const transition = createTransition({
    veilEl: veil,
    stage,
    loadScene: (route) => {
      const id = route.view === 'hub' ? 'hub' : route.stop.id;
      loaderCalls.push(id);
      if (id === 'hub') return Promise.resolve(handleHub);
      if (id === 'stillwater') return deferredA.promise;
      return pendingB.then(() => handleB);
    },
    shouldReduceMotion: () => false,
    hooks: {
      onError(route, error) {
        errors.push({ route, error });
        // Simulate main's onError redirect queued while the error veil reveals.
        nextRequest = transition.go(ROUTE_B);
      },
    },
  });

  await transition.go(ROUTE_HUB);

  const pA = transition.go(ROUTE_A);
  await flush();
  deferredA.reject(new Error('module missing'));
  // Wait for the queued redirect inside onError to reach its loader.
  for (let i = 0; i < 50 && !loaderCalls.includes('cloudfield'); i++) await flush();
  resolveB();
  const pRedirect = await nextRequest;
  void pRedirect;
  await pA;

  assert.equal(errors.length, 1);
  assert.deepEqual(errors[0].route, ROUTE_A);
  assert.equal(errors[0].error.message, 'module missing');
  assert.deepEqual(loaderCalls, ['hub', 'stillwater', 'cloudfield']);
  assert.equal(transition.currentRoute().stop.id, 'cloudfield');
  assert.deepEqual(stage.stageCalls, ['hub', 'cloudfield']);
  assert.equal(handleHub.disposed, true);
  assert.equal(handleB.disposed, false);
  assert.equal(transition.isBusy(), false);
  assert.equal(veil.style.opacity, '0');
  assert.equal(veil.style.visibility, 'hidden');
});

test('throwing stage.setScene reports onError, disposes the new scene and lifts the veil', async () => {
  const veil = makeVeil();
  const stageCalls = [];
  let throwSwap = false;
  const stage = {
    available: true,
    setScene(handle) {
      if (throwSwap) throw new Error('swap failed');
      stageCalls.push(handle && handle.id);
    },
  };
  const { hooks, hookArgs } = makeHooks();
  const handleHub = makeHandle('hub');
  const handleA = makeHandle('stillwater');
  const transition = createTransition({
    veilEl: veil,
    stage,
    loadScene: async (route) => (route.view === 'hub' ? handleHub : handleA),
    shouldReduceMotion: () => false,
    hooks,
  });

  await transition.go(ROUTE_HUB);
  assert.deepEqual(stageCalls, ['hub']);

  throwSwap = true;
  hookArgs.length = 0;
  await transition.go(ROUTE_A);
  const errorEntry = hookArgs.find((entry) => entry[0] === 'onError');
  assert.ok(errorEntry, 'onError fired for throwing swap');
  assert.deepEqual(errorEntry[1], ROUTE_A);
  assert.equal(errorEntry[2].message, 'swap failed');
  assert.equal(transition.currentRoute().view, 'hub', 'previous route kept');
  assert.equal(transition.isBusy(), false, 'not wedged busy');
  assert.equal(handleA.disposed, true, 'unattached new scene disposed');
  assert.equal(handleHub.disposed, false, 'previous scene untouched');
  assert.equal(veil.style.opacity, '0');
  assert.equal(veil.style.visibility, 'hidden');
  assert.equal(veil.hidden, true);
  assert.equal(veil._calls.length, 4, 'cover + reveal for both attempts');

  throwSwap = false;
  await transition.go(ROUTE_A);
  assert.equal(transition.currentRoute().stop.id, 'stillwater');
  assert.deepEqual(stageCalls, ['hub', 'stillwater']);
  assert.equal(handleHub.disposed, true);
});

test('module is import-safe without DOM globals and missing animate resolves', async () => {
  const stage = makeStage();
  const veil = {
    style: { opacity: '', visibility: '', setProperty() {} },
    hidden: false,
  };
  const transition = createTransition({
    veilEl: veil,
    stage,
    loadScene: async () => makeHandle('hub'),
    shouldReduceMotion: () => false,
  });
  await transition.go(ROUTE_HUB);
  assert.equal(transition.currentRoute().view, 'hub');
  assert.equal(transition.isBusy(), false);
  assert.equal(veil.hidden, true);
  assert.equal(veil.style.opacity, '0');
});
