import { on, setHidden } from '../util/dom.js';

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function finiteOr(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

// Builds the hub stop links and drives the floating stop label.
// Queries nothing at module scope so it stays import-safe in Node.
export function createHubUI({
  listEl,
  labelEl,
  labelTitleEl,
  labelLineEl,
  stops = [],
  onSelect,
  onHover,
} = {}) {
  const unsubs = [];
  const items = [];
  const linksById = new Map();
  let labelVisible = false;
  let hoveredChipId = null;

  const listen = (target, type, fn, opts) => {
    if (!target) return;
    unsubs.push(on(target, type, fn, opts));
  };

  if (listEl) {
    listEl.textContent = '';
    for (const stop of stops || []) {
      if (!stop || !stop.id) continue;
      const li = document.createElement('li');
      const link = document.createElement('a');
      link.href = `#/${stop.id}`;
      link.dataset.stop = stop.id;
      link.style.setProperty('--hue', stop.hue || '#E8C9A0');
      link.setAttribute('aria-label', `${stop.title ?? stop.id} — ${stop.line ?? ''}`);

      const dot = document.createElement('span');
      dot.className = 'chip-dot';
      dot.setAttribute('aria-hidden', 'true');

      const title = document.createElement('span');
      title.className = 'chip-title';
      title.textContent = stop.title ?? stop.id;

      link.append(dot, title);
      li.appendChild(link);
      listEl.appendChild(li);

      items.push(li);
      linksById.set(stop.id, link);

      const chipPoint = () => {
        const rect = link.getBoundingClientRect();
        return {
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        };
      };
      const activate = (origin) => {
        if (typeof onSelect === 'function') onSelect(stop, origin);
      };

      listen(link, 'click', (event) => {
        // Let modified clicks (e.g. Ctrl/Cmd-click for a new tab) use the real link.
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        // Keyboard-activated clicks (Enter) and synthetic clicks have detail 0
        // and should bloom the veil from screen centre, not the chip.
        const keyboard = event.detail === 0;
        activate(keyboard ? null : chipPoint());
      });
      listen(link, 'keydown', (event) => {
        // Anchors activate on Enter natively; make Space behave the same way.
        if (event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        if (event.key === ' ' || event.key === 'Spacebar') {
          event.preventDefault();
          activate(null);
        }
      });
      listen(link, 'mouseenter', () => {
        if (typeof onHover === 'function') onHover(stop.id);
      });
      listen(link, 'mouseleave', () => {
        if (typeof onHover === 'function') onHover(null);
      });
      listen(link, 'focus', () => {
        if (typeof onHover === 'function') onHover(stop.id);
      });
      listen(link, 'blur', () => {
        if (typeof onHover === 'function') onHover(null);
      });
    }
  }

  function setLabelShown(shown) {
    const body = labelEl?.ownerDocument?.body;
    if (body && body.classList) body.classList.toggle('has-hub-label', shown);
  }

  function showLabel(stop, { x, y, anchor = 'chip' } = {}) {
    if (!labelEl) return;
    if (!stop) {
      setHidden(labelEl, true);
      setLabelShown(false);
      labelVisible = false;
      return;
    }
    if (labelTitleEl) labelTitleEl.textContent = stop.title ?? '';
    if (labelLineEl) labelLineEl.textContent = stop.line ?? '';

    // Reveal first so the pill can be measured (hidden elements report 0×0).
    setHidden(labelEl, false);
    const vw = finiteOr(window.innerWidth, 1024);
    const vh = finiteOr(window.innerHeight, 768);
    const w = finiteOr(labelEl.offsetWidth, 0) || 220;
    const h = finiteOr(labelEl.offsetHeight, 0) || 40;
    // The pill sits 22px above its anchor (see #hub-label transform in hub.css).
    const gap = 22;
    const pad = 10;
    const half = w / 2;
    const minX = Math.min(half + pad, vw / 2);
    const maxX = Math.max(vw - half - pad, minX);
    const minY = Math.min(h + gap + pad, vh / 2);
    let maxY = Math.max(vh - 12, minY);
    // Chip-anchored labels on wrapped rows must stay above the whole stop list
    // (a lower-row chip's centre would otherwise place the pill over row 1).
    // On a single row this bound keeps the default anchor untouched.
    if (anchor !== 'lantern' && listEl && typeof listEl.getBoundingClientRect === 'function') {
      const listRect = listEl.getBoundingClientRect();
      if (Number.isFinite(listRect.top) && listRect.height > 0) {
        const ceiling = listRect.top + gap;
        maxY = Math.max(minY, Math.min(maxY, ceiling));
      }
    }
    const rawX = finiteOr(x, vw / 2);
    const rawY = finiteOr(y, vh * 0.42);
    const cx = clamp(rawX, minX, maxX);
    const cy = clamp(rawY, minY, maxY);

    labelEl.style.left = `${cx}px`;
    labelEl.style.top = `${cy}px`;
    setLabelShown(true);
    labelVisible = true;
  }

  function setHoveredChip(id) {
    const next = typeof id === 'string' && linksById.has(id) ? id : null;
    if (next === hoveredChipId) return;
    if (hoveredChipId) {
      const prev = linksById.get(hoveredChipId);
      prev?.classList?.remove('is-hover');
    }
    hoveredChipId = next;
    if (hoveredChipId) {
      const el = linksById.get(hoveredChipId);
      el?.classList?.add('is-hover');
    }
  }

  function focusStop(id) {
    const link = linksById.get(id);
    if (!link) return false;
    link.focus();
    return true;
  }

  function dispose() {
    setHoveredChip(null);
    if (labelEl) setHidden(labelEl, true);
    labelVisible = false;
    setLabelShown(false);
    for (const off of unsubs.splice(0)) {
      try {
        off();
      } catch {
        // ignore teardown errors
      }
    }
    for (const li of items) {
      if (li && typeof li.remove === 'function') li.remove();
    }
    items.length = 0;
    linksById.clear();
  }

  return { showLabel, focusStop, setHoveredChip, dispose };
}
