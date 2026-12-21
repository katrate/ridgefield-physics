/**
 * FlightCamera — smoothing layer between the glider and the Babylon camera.
 *
 * Everything here is frame-rate independent (exponential springs, never
 * `dt * rate` lerps), and the module owns three things the spec calls out:
 *
 *   1. Damped chase — the camera trails on an exponential spring and inherits
 *      only 35 % of the glider's roll so the horizon stays readable.
 *   2. Velocity look-ahead — during a turn the look target leans along the
 *      velocity vector so you see where you're going, not where you were.
 *   3. Dynamic FOV — 65° at cruise widening to 85° in a high-speed dive.
 *
 * Plus the freelook orbit (RMB / Left-Alt): the camera swings around the
 * glider while held and springs smoothly back to the chase anchor on release.
 */

import { FreeCamera, Vector3 } from '@babylonjs/core';
import { sampleHeight, WATER_LEVEL } from './biomes';
import type { CameraMode } from './types';
import { clamp, clamp01, expAlpha } from './mathUtils';

const DEG2RAD = Math.PI / 180;

/** Recommended starting tuning for the camera. */
export const CAMERA_TUNING = {
  /** 1/s exponential position damping (higher = stiffer follow). */
  followRate: 8.5,
  /** Slower, floatier follow while watching the crash debris. */
  crashFollowRate: 3.5,
  /** Fraction of the glider's roll inherited by the horizon (spec: 35 %). */
  rollInheritChase: 0.35,
  rollInheritScenic: 0.12,
  rollInheritWing: 0.72,
  /** Seconds of velocity to lean the look target into during turns. */
  lookaheadSeconds: 0.22,
  /** Spec FOV range: 65° at cruise → 85° in a dive. */
  fovCruiseDeg: 65,
  fovDiveDeg: 85,
  /** 1/s smoothing of the FOV. */
  fovRate: 4.2,
  /** Radians of orbit per pointer pixel while freelooking. */
  lookSens: 0.0034,
  /** Orbit elevation limits (rad): slightly below to high above the glider. */
  orbitPitchMin: -0.45,
  orbitPitchMax: 1.2,
  /** 1/s exponential return of the orbit after freelook is released. */
  orbitRecenterRate: 5,
  /** Orbit (rad) before the look target locks onto the glider itself. */
  orbitLookBlend: 0.25,
  /** Minimum camera height above terrain/water (m). */
  groundClearance: 2.5,
} as const;

export interface CameraFrame {
  dt: number;
  mode: CameraMode;
  crashed: boolean;
  gliderPos: Vector3;
  yaw: number;
  pitch: number;
  roll: number;
  /** World-space velocity (m/s) for look-ahead. */
  velocity: Vector3;
  speed: number;
  cruiseSpeed: number;
  maxSpeed: number;
  /** Impact shake magnitude, 0..1. */
  shake: number;
  /** Freelook input accumulated this frame (pointer px). */
  lookDX: number;
  lookDY: number;
  freelookActive: boolean;
}

export class FlightCamera {
  private orbitYaw = 0;
  private orbitPitch = 0;
  private readonly scratch = new Vector3();
  private readonly look = new Vector3();

  constructor(private readonly camera: FreeCamera) {}

  /** Snap the camera behind the glider — used at the start of every flight. */
  public reset(gliderPos: Vector3, yaw: number, pitch: number): void {
    this.orbitYaw = 0;
    this.orbitPitch = 0;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    this.camera.position.set(
      gliderPos.x - fx * 13.5,
      gliderPos.y + 4.4 - pitch * 2.8,
      gliderPos.z - fz * 13.5,
    );
    this.camera.setTarget(
      this.look.set(gliderPos.x + fx * 22, gliderPos.y + Math.sin(pitch) * 14, gliderPos.z + fz * 22),
    );
    this.camera.rotation.z = 0;
  }

  /** Instantly zero the freelook orbit (`C` recenter) — position springs back. */
  public recenter(): void {
    this.orbitYaw = 0;
    this.orbitPitch = 0;
  }

  public update(f: CameraFrame): void {
    const T = CAMERA_TUNING;
    const dt = f.dt;

    // ---------------------------------------------------------- freelook orbit
    if (f.freelookActive) {
      this.orbitYaw += f.lookDX * T.lookSens;
      this.orbitPitch = clamp(
        this.orbitPitch + f.lookDY * T.lookSens,
        T.orbitPitchMin,
        T.orbitPitchMax,
      );
    } else if (this.orbitYaw !== 0 || this.orbitPitch !== 0) {
      // Released → spring smoothly back to the chase anchor (spec).
      const decay = Math.exp(-T.orbitRecenterRate * dt);
      this.orbitYaw *= decay;
      this.orbitPitch *= decay;
      if (Math.abs(this.orbitYaw) < 1e-4) this.orbitYaw = 0;
      if (Math.abs(this.orbitPitch) < 1e-4) this.orbitPitch = 0;
    }

    // ------------------------------------------------- chase anchor + look aim
    const fx = Math.sin(f.yaw);
    const fz = Math.cos(f.yaw);
    const desired = this.scratch;
    const lookTarget = this.look;

    if (f.crashed) {
      desired.set(f.gliderPos.x - fx * 22, f.gliderPos.y + 12, f.gliderPos.z - fz * 22);
      lookTarget.copyFrom(f.gliderPos);
    } else if (f.mode === 'wing') {
      desired.set(f.gliderPos.x + fx * 1.15, f.gliderPos.y + 0.65, f.gliderPos.z + fz * 1.15);
      lookTarget.set(
        f.gliderPos.x + fx * 80,
        f.gliderPos.y + Math.sin(f.pitch) * 68,
        f.gliderPos.z + fz * 80,
      );
    } else if (f.mode === 'scenic') {
      desired.set(
        f.gliderPos.x - fx * 21,
        f.gliderPos.y + 8.5 - f.pitch * 4,
        f.gliderPos.z - fz * 21,
      );
      lookTarget.set(
        f.gliderPos.x + fx * 28,
        f.gliderPos.y + Math.sin(f.pitch) * 20 - 1.5,
        f.gliderPos.z + fz * 28,
      );
    } else {
      desired.set(
        f.gliderPos.x - fx * 13.5,
        f.gliderPos.y + 4.4 - f.pitch * 2.8,
        f.gliderPos.z - fz * 13.5,
      );
      lookTarget.set(
        f.gliderPos.x + fx * 22,
        f.gliderPos.y + Math.sin(f.pitch) * 14,
        f.gliderPos.z + fz * 22,
      );
    }

    // --------------------------------------- velocity look-ahead during turns
    if (!f.crashed && f.mode !== 'wing') {
      const v = f.velocity;
      const len = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
      if (len > 0.5) {
        const turnIntensity = clamp01(Math.abs(Math.sin(f.roll)) * 1.35);
        const ahead = T.lookaheadSeconds * Math.min(len, f.maxSpeed) * turnIntensity;
        lookTarget.x += (v.x / len) * ahead;
        lookTarget.y += (v.y / len) * ahead * 0.5;
        lookTarget.z += (v.z / len) * ahead;
      }
    }

    // -------------------------------------------------- freelook orbit motion
    if (this.orbitYaw !== 0 || this.orbitPitch !== 0) {
      // Swing the anchor around the glider…
      const dx = desired.x - f.gliderPos.x;
      const dy = desired.y - f.gliderPos.y;
      const dz = desired.z - f.gliderPos.z;
      const hDist = Math.sqrt(dx * dx + dz * dz);
      const dist = Math.sqrt(hDist * hDist + dy * dy);
      const az = Math.atan2(dx, dz) + this.orbitYaw;
      const elev = clamp(Math.atan2(dy, hDist) + this.orbitPitch, -0.35, 1.35);
      const cosE = Math.cos(elev);
      desired.set(
        f.gliderPos.x + Math.sin(az) * cosE * dist,
        f.gliderPos.y + Math.sin(elev) * dist,
        f.gliderPos.z + Math.cos(az) * cosE * dist,
      );
      // …and let the view settle onto the glider itself as the orbit opens up.
      const blend = clamp01(Math.max(Math.abs(this.orbitYaw), Math.abs(this.orbitPitch)) / T.orbitLookBlend);
      if (blend > 0) {
        lookTarget.x += (f.gliderPos.x - lookTarget.x) * blend;
        lookTarget.y += (f.gliderPos.y + 0.5 - lookTarget.y) * blend;
        lookTarget.z += (f.gliderPos.z - lookTarget.z) * blend;
      }
    }

    // Keep the camera out of the dirt.
    const camGround = Math.max(WATER_LEVEL, sampleHeight(desired.x, desired.z));
    if (desired.y < camGround + T.groundClearance) {
      desired.y = camGround + T.groundClearance;
    }

    // ---------------------------------------------------------- damped follow
    const alpha =
      f.mode === 'wing' && !f.crashed ? 1 : expAlpha(f.crashed ? T.crashFollowRate : T.followRate, dt);
    Vector3.LerpToRef(this.camera.position, desired, alpha, this.camera.position);

    if (f.shake > 0.01) {
      this.camera.position.x += (Math.random() - 0.5) * f.shake * 1.4;
      this.camera.position.y += (Math.random() - 0.5) * f.shake * 1.4;
    }

    // ---------------------------------------------------------------- look/roll
    this.camera.setTarget(lookTarget);
    const inherit = f.crashed
      ? 0.14
      : f.mode === 'wing'
        ? T.rollInheritWing
        : f.mode === 'scenic'
          ? T.rollInheritScenic
          : T.rollInheritChase;
    this.camera.rotation.z = f.roll * inherit;

    // -------------------------------------------------------------- dynamic FOV
    const range = Math.max(20, f.maxSpeed * 0.88 - f.cruiseSpeed);
    const diveT = clamp01((f.speed - f.cruiseSpeed) / range);
    const targetFov = (T.fovCruiseDeg + diveT * (T.fovDiveDeg - T.fovCruiseDeg)) * DEG2RAD;
    this.camera.fov += (targetFov - this.camera.fov) * expAlpha(T.fovRate, dt);
  }
}
