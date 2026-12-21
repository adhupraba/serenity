// Maps a local hour (0–23, fractional allowed) to a calm time-of-day key.
export function timeOfDayForHour(hour) {
  const value = Number(hour);
  if (!Number.isFinite(value)) return 'night';
  const h = ((Math.floor(value) % 24) + 24) % 24;
  if (h >= 5 && h <= 7) return 'dawn';
  if (h >= 8 && h <= 16) return 'day';
  if (h >= 17 && h <= 19) return 'dusk';
  return 'night';
}
