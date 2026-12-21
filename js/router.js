import { STOPS } from './scenes/manifest.js';

function findStop(stops, id) {
  if (!id || !Array.isArray(stops)) return null;
  return stops.find((stop) => stop && stop.id === id) ?? null;
}

export function parseHash(hash, stops = STOPS) {
  let path = typeof hash === 'string' ? hash : '';
  if (path.startsWith('#')) path = path.slice(1);
  if (path.endsWith('/')) path = path.slice(0, -1);
  if (path === '' || path === '/') return { view: 'hub' };
  if (path.startsWith('/')) {
    const stop = findStop(stops, path.slice(1));
    if (stop) return { view: 'stop', stop };
  }
  return { view: 'hub', unknown: true };
}

export function routeHref(route) {
  const target = route && route.view === 'stop' ? route.stop : route;
  const id = typeof target === 'string' ? target : target && target.id;
  if (!id || id === 'hub') return '#/';
  return `#/${id}`;
}

export function createRouter({ win = globalThis.window, stops = STOPS } = {}) {
  const listeners = new Set();
  let started = false;
  let initialRoute = null;
  let lastHash = null;

  function emit(route, meta) {
    for (const fn of [...listeners]) {
      if (listeners.has(fn)) fn(route, meta);
    }
  }

  function replaceHash(href) {
    try {
      if (win.history && typeof win.history.replaceState === 'function') {
        win.history.replaceState(null, '', win.location.pathname + win.location.search + href);
        return;
      }
    } catch {
      // fall through to location.hash
    }
    win.location.hash = href;
  }

  function current() {
    const hash = win.location.hash || '';
    return { ...parseHash(hash, stops), hash };
  }

  function onHashChange() {
    const hash = win.location.hash || '';
    const route = parseHash(hash, stops);
    const same = hash === lastHash;
    if (route.unknown) {
      if (!same) {
        lastHash = hash;
        emit(route, { origin: null, reason: 'pop' });
      }
      replaceHash('#/');
      lastHash = '#/';
      return;
    }
    if (same) return;
    lastHash = hash;
    emit(route, { origin: null, reason: 'pop' });
  }

  function start() {
    if (started) return initialRoute;
    win.addEventListener('hashchange', onHashChange);
    started = true;
    const hash = win.location.hash || '';
    const route = parseHash(hash, stops);
    initialRoute = route;
    lastHash = hash;
    emit(route, { origin: null, reason: 'init' });
    if (route.unknown) {
      replaceHash('#/');
      lastHash = '#/';
    }
    return route;
  }

  function go(route, { origin = null } = {}) {
    const href = routeHref(route);
    if ((win.location.hash || '') !== href) {
      win.location.hash = href;
    }
    if (lastHash === href) return;
    const parsed = parseHash(href, stops);
    lastHash = href;
    emit(parsed, { origin, reason: 'go' });
  }

  // Silently bring the URL + internal hash back in line with the route that is
  // actually displayed (used when a transition fails). Does not emit.
  function reconcile(route) {
    const href = routeHref(route);
    replaceHash(href);
    lastHash = href;
  }

  function onChange(fn) {
    if (typeof fn !== 'function') return () => {};
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }

  function dispose() {
    if (started) {
      win.removeEventListener('hashchange', onHashChange);
      started = false;
    }
    initialRoute = null;
    listeners.clear();
  }

  return { start, onChange, current, go, reconcile, dispose };
}
