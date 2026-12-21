export const TIERS = [0, 1, 2];

function parseOverride(override) {
  if (override === null || override === undefined) return null;
  if (typeof override === 'string' && override.trim() === '') return null;
  if (typeof override !== 'number' && typeof override !== 'string') return null;
  const value = Number(override);
  if (!Number.isInteger(value) || value < 0 || value > 2) return null;
  return value;
}

export function pickInitialTier({
  coarsePointer = false,
  hardwareConcurrency = 8,
  deviceMemory = 8,
  override = null,
} = {}) {
  const chosen = parseOverride(override);
  if (chosen !== null) return chosen;
  if (coarsePointer || hardwareConcurrency <= 4 || deviceMemory <= 4) return 1;
  return 2;
}

export function dprForTier(tier, devicePixelRatio = 1) {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  if (tier >= 2) return Math.min(dpr, 2);
  if (tier === 1) return Math.min(dpr, 1.5);
  return 1;
}

export function createQualityMonitor({
  windowSize = 90,
  thresholdMs = 22,
  strikesToDrop = 2,
  initialTier = 2,
} = {}) {
  let tier = clampTier(initialTier);
  let sum = 0;
  let count = 0;
  let strikes = 0;

  return {
    sample(frameMs) {
      if (typeof frameMs !== 'number' || !Number.isFinite(frameMs) || frameMs < 0) {
        return null;
      }
      sum += frameMs;
      count += 1;
      if (count < windowSize) return null;

      const avg = sum / windowSize;
      sum = 0;
      count = 0;

      if (avg > thresholdMs) {
        strikes += 1;
        if (strikes >= strikesToDrop && tier > 0) {
          tier -= 1;
          strikes = 0;
          return tier;
        }
      } else {
        strikes = 0;
      }
      return null;
    },

    getTier() {
      return tier;
    },

    setTier(t) {
      tier = clampTier(t);
      sum = 0;
      count = 0;
      strikes = 0;
    },

    reset() {
      sum = 0;
      count = 0;
      strikes = 0;
    },
  };
}

function clampTier(t) {
  const value = Number(t);
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.min(2, Math.max(0, Math.round(value)));
  return TIERS.includes(rounded) ? rounded : 0;
}
