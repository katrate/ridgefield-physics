/**
 * FlightPhysics — frame-rate-independent flight model for the glider.
 *
 * A single pure-ish step function: it reads the control snapshot from
 * `FlightInput`, mutates the persistent `FlightState`, and returns diagnostics
 * the engine needs (sink rate, stall state, boost state). No allocations, no
 * DOM, no Babylon imports — trivially unit-testable.
 *
 * The model delivers the feel requested in the spec:
 *   • Energy management  — diving converts altitude into airspeed, climbing
 *     spends it; hold the nose up and you bleed into a stall.
 *   • Bank-to-turn       — rolling banks the wing, and a banked wing turns
 *     (coordinated turn ∝ sin(bank)); neutral stick auto-levels.
 *   • Stall & recovery  — below the stall speed lift fades, the nose pitches
 *     down by itself and authority returns as speed builds. It never freezes.
 *   • Dive tuck (Space)  — less drag → higher terminal velocity.
 *   • Airbrake/flare (Shift) — more drag, and at low speeds it lowers the
 *     stall speed and cuts sink so you can grease a landing.
 */

import type { FlightControls } from './flightInput';
import type { WingProfile } from './types';
import { clamp, clamp01, expAlpha } from './mathUtils';

/**
 * Recommended starting tuning — playtest with these, then nudge.
 * All rates are 1/s (exponential) or rad/s so they are frame-rate independent.
 */
export const FLIGHT_TUNING = {
  // --- Energy ---------------------------------------------------------------
  /** Arcade-scaled gravity (m/s²) exchanged with airspeed along the nose axis. */
  gravity: 26,
  /** Drag coefficient applied to (speed − cruise) / glideRatio. */
  dragCoeff: 0.14,
  /** Hard floor so a deep stall can still fly out of it (m/s). */
  minSpeed: 8,
  /** Boost thrust meter: drain 100 % in ~4 s, passive regen in ~30 s. */
  boostDrain: 26,
  boostRegen: 3.4,
  /** Dive tuck: drag ×0.55 and +12 % top speed; ~0.4 s to tuck in. */
  tuckDrag: 0.55,
  tuckSpeedBonus: 0.12,
  tuckRate: 5,
  /** Airbrake: drag ×2.8; ~0.33 s to deploy. */
  brakeDrag: 2.8,
  brakeRate: 6,
  /** Landing flare effectiveness at low speed (0.35 = 35 % less sink). */
  flareSinkFactor: 0.35,
  /** …and it lowers the effective stall speed by up to 30 %. */
  flareStallReduction: 0.3,

  // --- Attitude -------------------------------------------------------------
  /** Maximum bank angle: 70°. */
  maxBank: 1.22,
  /** 1/s response of the roll angle to the bank command (and auto-level). */
  rollRate: 4.2,
  /** rad/s of pitch authority at full stick deflection. */
  pitchRate: 1.15,
  /** rad/s of pitch authority for the W/S override. */
  keyPitchRate: 1.25,
  /** rad/s of rudder yaw — deliberately weak so A/D never substitutes for banking. */
  rudderRate: 0.42,
  /** Absolute attitude clamps (rad). */
  pitchMin: -1.05,
  pitchMax: 0.92,

  // --- Bank-to-turn ---------------------------------------------------------
  /** Slow-speed turns tighten, fast turns widen: clamp(cruise / speed). */
  turnSpeedMin: 0.7,
  turnSpeedMax: 1.35,

  // --- Stall ----------------------------------------------------------------
  /** Stall speed as a fraction of cruise (Swift: 36 → ~17 m/s). */
  stallSpeedFraction: 0.47,
  /** Lift fades to zero over 45 % of the stall speed below the stall point. */
  stallBlend: 0.45,
  /** 1/s smoothing of the lift factor (softens stall entry/recovery). */
  liftSmoothRate: 5,
  /** Nose-down pitch rate (rad/s) at full stall — the automatic recovery. */
  stallNoseDown: 0.65,
  /** Player nose-up authority kept while stalled (0.45 = 45 %). */
  stallPitchAuthority: 0.45,
  /**
   * Static longitudinal stability: with pitch input neutral the nose eases
   * back toward level at this rate (1/s). Keeps "release W" from meaning
   * "keep diving into the ground" while still letting you hold an attitude
   * as long as you hold the key.
   */
  pitchTrimRate: 0.3,
  /** Attitude the trim settles at: a hair below level for a natural glide. */
  pitchTrimTarget: -0.035,
  /** Extra sink multiplier once lift reaches zero (beyond the base sink). */
  stallSinkBonus: 1.45,

  // --- Sink -----------------------------------------------------------------
  /** Level-flight sink at full lift: baseSink = baseSinkPerGlide / glideRatio. */
  baseSinkPerGlide: 2.6,
  sinkAtFullLift: 0.75,
} as const;

/** Persistent flight state owned by the engine, mutated by `stepFlightModel`. */
export interface FlightState {
  yaw: number;
  pitch: number;
  roll: number;
  speed: number;
  boost: number; // 0..100 meter
  /** Smoothed 0..1 discrete controls (dive tuck / airbrake). */
  tuck: number;
  brake: number;
  /** Smoothed 0..1 lift factor; 0 = fully stalled. */
  lift: number;
}

export interface FlightDiagnostics {
  /** 0..1 lift — use for sink, turn authority and the stall HUD warning. */
  lift: number;
  /** 1 − lift. */
  stallAmount: number;
  /** True once lift has decayed past the warning threshold. */
  stalled: boolean;
  tuck: number;
  brake: number;
  /** 0..1 effectiveness of the low-speed landing flare. */
  flare: number;
  /** Vertical speed to subtract from climb rate (m/s, always ≥ 0). */
  sink: number;
  /** Applied yaw rate this step (rad/s, + = right). */
  turnRate: number;
  boosting: boolean;
}

export function stepFlightModel(
  state: FlightState,
  input: FlightControls,
  wing: WingProfile,
  dt: number,
): FlightDiagnostics {
  const T = FLIGHT_TUNING;
  const smoothTuck = expAlpha(T.tuckRate, dt);
  const smoothBrake = expAlpha(T.brakeRate, dt);

  // Smoothed discrete controls (frame-rate independent).
  state.tuck += ((input.tuck ? 1 : 0) - state.tuck) * smoothTuck;
  state.brake += ((input.airbrake ? 1 : 0) - state.brake) * smoothBrake;

  // ---------------------------------------------------------------- lift/stall
  const stallSpeed = wing.cruiseSpeed * T.stallSpeedFraction;
  // Flare only bites below ~1.8× stall speed, where a landing actually happens.
  const lowSpeed = clamp01((stallSpeed * 1.8 - state.speed) / (stallSpeed * 0.8));
  const flare = state.brake * lowSpeed;
  const effectiveStall = stallSpeed * (1 - T.flareStallReduction * flare);
  const liftTarget = clamp01(
    (state.speed - effectiveStall * (1 - T.stallBlend)) / (effectiveStall * T.stallBlend),
  );
  state.lift += (liftTarget - state.lift) * expAlpha(T.liftSmoothRate, dt);
  const stallAmount = 1 - state.lift;

  // ---------------------------------------------------------------------- roll
  // Stick right (+X) → right bank, which is a negative roll angle in Babylon.
  // A neutral stick targets zero bank, giving the spec's gentle auto-leveling.
  const bankTarget = -input.stickX * T.maxBank;
  state.roll += (bankTarget - state.roll) * expAlpha(T.rollRate, dt);

  // --------------------------------------------------------------------- pitch
  // Stick +1 = dive, W = dive, S = pull up (spec: "dive / pull up").
  let pitchRate = -(input.stickY * T.pitchRate + input.pitchOverride * T.keyPitchRate);
  if (pitchRate > 0) {
    // In a stall the pilot can no longer force the nose up…
    pitchRate *= 1 - T.stallPitchAuthority * stallAmount;
  }
  // …and the nose drops on its own to rebuild airspeed.
  pitchRate -= T.stallNoseDown * stallAmount;
  state.pitch = clamp(state.pitch + pitchRate * dt, T.pitchMin, T.pitchMax);

  // Neutral stick + no W/S input → static stability trims the nose back toward
  // level (frame-rate independent, and weaker than any pilot input).
  if (Math.abs(input.stickY) < 0.05 && input.pitchOverride === 0) {
    state.pitch += (T.pitchTrimTarget - state.pitch) * expAlpha(T.pitchTrimRate, dt);
  }

  // ----------------------------------------------------------------------- yaw
  // Coordinated bank-to-turn: yaw rate ∝ sin(bank). Right bank is a negative
  // roll angle, hence the leading minus. Turn authority fades with lift so a
  // stalled wing stops responding to bank, and rudder is softened to match.
  const bankCurve = -Math.sin(state.roll) / Math.sin(T.maxBank);
  const speedFactor = clamp(wing.cruiseSpeed / state.speed, T.turnSpeedMin, T.turnSpeedMax);
  const turnRate = wing.turnRate * bankCurve * speedFactor * state.lift;
  const rudderRate = input.rudder * T.rudderRate * (0.4 + 0.6 * state.lift);
  state.yaw += (turnRate + rudderRate) * dt;

  // -------------------------------------------------------------------- energy
  // Dive (negative pitch) adds speed, climb spends it: dV = −g·sin(pitch).
  const gravity = -Math.sin(state.pitch) * T.gravity;
  const dragMul = (1 + (T.tuckDrag - 1) * state.tuck) * (1 + (T.brakeDrag - 1) * state.brake);
  const drag = (((state.speed - wing.cruiseSpeed) * T.dragCoeff) / wing.glideRatio) * dragMul;

  let thrust = 0;
  let boosting = false;
  if (input.boost && state.boost > 0) {
    thrust = wing.boostPower;
    state.boost = Math.max(0, state.boost - T.boostDrain * dt);
    boosting = true;
  } else {
    state.boost = Math.min(100, state.boost + T.boostRegen * dt);
  }

  state.speed += (gravity - drag + thrust) * dt;
  const maxSpeed = wing.maxSpeed * (1 + T.tuckSpeedBonus * state.tuck);
  state.speed = clamp(state.speed, T.minSpeed, maxSpeed);

  // ---------------------------------------------------------------------- sink
  const baseSink = T.baseSinkPerGlide / wing.glideRatio;
  const sinkMul =
    (T.sinkAtFullLift + (1 - state.lift) * T.stallSinkBonus) * (1 - T.flareSinkFactor * flare);
  const sink = baseSink * sinkMul;

  return {
    lift: state.lift,
    stallAmount,
    stalled: stallAmount > 0.25,
    tuck: state.tuck,
    brake: state.brake,
    flare,
    sink,
    turnRate: turnRate + rudderRate,
    boosting,
  };
}
