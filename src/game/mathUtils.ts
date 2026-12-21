/** Tiny shared math helpers used by the flight modules. */

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Frame-rate-independent exponential smoothing factor.
 * Returns how far to move toward a target this frame for a given response
 * rate (higher = snappier). Unlike `min(1, dt * rate)` this converges at the
 * same wall-clock speed on 30/60/144 Hz displays.
 */
export function expAlpha(rate: number, dt: number): number {
  return 1 - Math.exp(-rate * dt);
}
