export function $(sel, root = document) {
  return root.querySelector(sel);
}

export function $$(sel, root = document) {
  return Array.from(root.querySelectorAll(sel));
}

export function prefersReducedMotion(mm = globalThis.matchMedia) {
  if (typeof mm !== 'function') return false;
  try {
    return Boolean(mm('(prefers-reduced-motion: reduce)')?.matches);
  } catch {
    return false;
  }
}

export function formatTime(seconds) {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const minutes = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function setHidden(node, hidden) {
  if (node) node.hidden = Boolean(hidden);
}

export function on(target, type, fn, opts) {
  if (!target || typeof target.addEventListener !== 'function') return () => {};
  target.addEventListener(type, fn, opts);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    target.removeEventListener(type, fn, opts);
  };
}
