// Pure helpers for the drift-off timer. No DOM or timers here.

export function driftPhase(remainingMs) {
  const remaining = Number(remainingMs);
  if (!Number.isFinite(remaining) || remaining <= 0) return 'done';
  if (remaining <= 60000) return 'fading';
  return 'calm';
}

export function clampTimerMinutes(value, allowed = [0, 5, 10, 15, 30]) {
  const minutes = Number(value);
  if (!Number.isFinite(minutes)) return 0;
  return Array.isArray(allowed) && allowed.includes(minutes) ? minutes : 0;
}

export function nextRemaining(remainingMs, elapsedMs) {
  const remaining = Number(remainingMs);
  const elapsed = Number(elapsedMs);
  if (!Number.isFinite(remaining)) return 0;
  return Math.max(0, remaining - (Number.isFinite(elapsed) ? elapsed : 0));
}
