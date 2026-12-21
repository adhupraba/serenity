// Pure layout helpers for The Harbor hub scene. No three.js imports so the
// placement math can be unit-tested under Node.
//
// Lanterns sit along a shallow arc (one row of up to six); when more than six
// stops exist, further stops wrap into a second, farther row that is slightly
// smaller and offset back toward the horizon.

export const LANTERNS_PER_ROW = 6;

export function lanternSlots(count) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  const slots = [];
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / LANTERNS_PER_ROW);
    const col = i % LANTERNS_PER_ROW;
    const colsInRow = Math.min(LANTERNS_PER_ROW, n - row * LANTERNS_PER_ROW);
    const t = colsInRow === 1 ? 0.5 : col / (colsInRow - 1);
    const x = (t - 0.5) * (10.5 - row * 1.5);
    const z = 0.6 * Math.cos(t * Math.PI) - row * 3.2;
    const scale = 1 - row * 0.18;
    const phase = i * 1.37;
    slots.push({ x, z, scale, phase });
  }
  return slots;
}
