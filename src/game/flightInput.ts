/**
 * FlightInput — input handling for the glider.
 *
 * Owns every device listener that feeds the flight controls and exposes a
 * single frame-rate-independent snapshot (`FlightControls`) that the physics
 * step consumes each tick. UI keys (pause, camera cycle, mute…) stay in the
 * engine so gameplay input and interface input never collide.
 *
 * Steering model: a **virtual joystick**. Pointer-lock mouse deltas accumulate
 * into a stick position that *stays where you leave it* — like a real stick —
 * with a center deadzone. Release-and-forget: bank the wing, let go of the
 * mouse, and the glider keeps turning until you push the stick back to center.
 * `C` recentres the stick (and the freelook camera).
 *
 * Controls (per spec):
 *   Mouse X/Y      → virtual stick (bank / pitch), Y-axis invertible
 *   W / S          → pitch override (dive / pull up)
 *   A / D          → rudder micro-adjustments (no banking)
 *   Space (hold)   → dive tuck (low drag, higher terminal speed)
 *   Shift (hold)   → airbrake / flare
 *   B (hold)       → boost thrust (game's energy meter)
 *   RMB / LAlt     → freelook orbit, springs back on release
 *   C              → recenter stick + camera
 */

import { clamp, expAlpha } from './mathUtils';

/** Pointer pixels needed for a full stick deflection (~155 px). */
const STICK_SENS = 0.0065;
/** Center deadzone as a fraction of the stick's full throw. */
const STICK_DEADZONE = 0.08;
/** 1/s response of the smoothed stick toward its raw position. */
const STICK_SMOOTH = 12;
/** Ignore absurd pointer deltas (alt-tab spikes, driver glitches). */
const MAX_POINTER_DELTA = 60;
const INVERT_Y_STORAGE_KEY = 'cloudline.invertY';

export interface FlightControls {
  /** Smoothed stick X, -1 = full left bank … +1 = full right bank. */
  stickX: number;
  /** Smoothed stick Y, +1 = full dive … -1 = full climb. */
  stickY: number;
  /** W/S pitch override: +1 = dive, -1 = pull up. */
  pitchOverride: number;
  /** A/D rudder: -1 = left yaw … +1 = right yaw (never banks the wing). */
  rudder: number;
  /** Space held: dive tuck. */
  tuck: boolean;
  /** Shift held: airbrake / landing flare. */
  airbrake: boolean;
  /** B held (or touch button): boost thrust. */
  boost: boolean;
  /** True while RMB/Left-Alt freelook is held. */
  freelookActive: boolean;
  /** Pointer delta to apply to the freelook orbit this frame (px). */
  lookDX: number;
  lookDY: number;
}

function applyDeadzone(v: number): number {
  const m = Math.abs(v);
  if (m < STICK_DEADZONE) return 0;
  const sign = v < 0 ? -1 : 1;
  return sign * ((m - STICK_DEADZONE) / (1 - STICK_DEADZONE));
}

function loadInvertY(): boolean {
  try {
    return window.localStorage.getItem(INVERT_Y_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export class FlightInput {
  /** Latest sampled snapshot — persistent object, safe to hold across frames. */
  readonly controls: FlightControls = {
    stickX: 0,
    stickY: 0,
    pitchOverride: 0,
    rudder: 0,
    tuck: false,
    airbrake: false,
    boost: false,
    freelookActive: false,
    lookDX: 0,
    lookDY: 0,
  };

  private readonly keys = new Set<string>();
  private stickRawX = 0;
  private stickRawY = 0;
  private touchActive = false;
  private touchX = 0;
  private touchY = 0;
  private boostTouch = false;
  private dragging = false;
  private rmbHeld = false;
  private pointerLocked = false;
  private skipLockEvents = 0;
  private pendingLookX = 0;
  private pendingLookY = 0;
  private invertY = loadInvertY();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    /** Only steer while this returns true (i.e. mode === 'playing'). */
    private readonly isActive: () => boolean,
    /** Called on primary mouse press so the engine can request pointer lock. */
    private readonly onPrimaryDown: () => void,
  ) {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('mouseup', this.onMouseUp);
    canvas.addEventListener('mousemove', this.onMouseMove);
    canvas.addEventListener('mousedown', this.onMouseDown);
    canvas.addEventListener('mouseleave', this.onMouseLeave);
    canvas.addEventListener('contextmenu', this.onContextMenu);
  }

  public get isInvertedY(): boolean {
    return this.invertY;
  }

  public toggleInvertY(): void {
    this.invertY = !this.invertY;
    try {
      window.localStorage.setItem(INVERT_Y_STORAGE_KEY, this.invertY ? '1' : '0');
    } catch {
      // Private browsing — the toggle still applies for this session.
    }
  }

  /** Re-centre the virtual stick (bound to `C`). */
  public recenter(): void {
    this.stickRawX = 0;
    this.stickRawY = 0;
    this.pendingLookX = 0;
    this.pendingLookY = 0;
    this.controls.stickX = 0;
    this.controls.stickY = 0;
  }

  /** Clear all transient input state — called on every new flight. */
  public reset(): void {
    this.keys.clear();
    this.skipLockEvents = 0;
    this.stickRawX = 0;
    this.stickRawY = 0;
    this.controls.stickX = 0;
    this.controls.stickY = 0;
    this.touchActive = false;
    this.touchX = 0;
    this.touchY = 0;
    this.boostTouch = false;
    this.dragging = false;
    this.rmbHeld = false;
    this.pendingLookX = 0;
    this.pendingLookY = 0;
    this.controls.freelookActive = false;
    this.controls.lookDX = 0;
    this.controls.lookDY = 0;
  }

  public setTouchSteer(active: boolean, nx: number, ny: number): void {
    this.touchActive = active;
    this.touchX = clamp(nx, -1, 1);
    this.touchY = clamp(ny, -1, 1);
  }

  public setTouchBoost(active: boolean): void {
    this.boostTouch = active;
  }

  public onPointerLockChanged(locked: boolean): void {
    this.pointerLocked = locked;
    this.dragging = false;
    // Browsers fire a synthetic jump right when lock engages — swallow it.
    this.skipLockEvents = locked ? 2 : 0;
  }

  /**
   * Build this frame's control snapshot. Call once per tick while playing.
   * All smoothing is exponential so the feel is identical at any frame rate.
   */
  sample(dt: number): FlightControls {
    const c = this.controls;
    const k = this.keys;

    c.pitchOverride = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    c.rudder = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    c.tuck = k.has('Space');
    c.airbrake = k.has('ShiftLeft') || k.has('ShiftRight');
    c.boost = k.has('KeyB') || this.boostTouch;

    // Stick target: touch input is absolute (already deadzoned by the UI),
    // mouse input accumulates into the persistent virtual stick.
    let targetX: number;
    let targetY: number;
    if (this.touchActive) {
      targetX = this.touchX;
      targetY = this.touchY;
    } else {
      targetX = applyDeadzone(this.stickRawX);
      targetY = applyDeadzone(this.stickRawY);
    }
    // Invert applies to whichever device feeds the stick — the toggle is in
    // the HUD on mobile too, so it must not be mouse-only.
    if (this.invertY) targetY = -targetY;

    const a = expAlpha(STICK_SMOOTH, dt);
    c.stickX += (targetX - c.stickX) * a;
    c.stickY += (targetY - c.stickY) * a;

    c.freelookActive = this.rmbHeld || k.has('AltLeft');
    c.lookDX = this.pendingLookX;
    c.lookDY = this.pendingLookY;
    this.pendingLookX = 0;
    this.pendingLookY = 0;
    return c;
  }

  // ------------------------------------------------------------------ events

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    const code = e.code;
    if (this.isActive()) {
      // Stop the page scrolling / arrows caretting while flying.
      if (code === 'Space' || code.startsWith('Arrow')) e.preventDefault();
      // Best-effort: keep the browser's Alt menu from opening during freelook.
      if (code === 'AltLeft') e.preventDefault();
    }
    this.keys.add(code);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    if (this.isActive() && e.code === 'AltLeft') e.preventDefault();
    this.keys.delete(e.code);
  };

  private readonly onMouseMove = (e: MouseEvent): void => {
    // Consume the post-lock synthetic jumps first: they can arrive while the
    // world is still streaming (mode !== 'playing'), and dropping them after
    // the isActive() guard would swallow the first real moves of the flight.
    if (this.skipLockEvents > 0) {
      this.skipLockEvents -= 1;
      return;
    }
    if (!this.isActive()) return;
    const mx = clamp(e.movementX, -MAX_POINTER_DELTA, MAX_POINTER_DELTA);
    const my = clamp(e.movementY, -MAX_POINTER_DELTA, MAX_POINTER_DELTA);

    if (this.rmbHeld || this.keys.has('AltLeft')) {
      // Freelook: deltas orbit the camera, never the glider.
      this.pendingLookX += mx;
      this.pendingLookY += my;
      return;
    }
    if (this.pointerLocked || this.dragging) {
      this.stickRawX = clamp(this.stickRawX + mx * STICK_SENS, -1, 1);
      this.stickRawY = clamp(this.stickRawY + my * STICK_SENS, -1, 1);
    }
  };

  private readonly onMouseDown = (e: MouseEvent): void => {
    if (!this.isActive()) return;
    if (e.button === 0) {
      this.dragging = true;
      this.onPrimaryDown();
    } else if (e.button === 2) {
      e.preventDefault();
      this.rmbHeld = true;
    }
  };

  private readonly onMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) this.dragging = false;
    else if (e.button === 2) this.rmbHeld = false;
  };

  private readonly onMouseLeave = (): void => {
    this.dragging = false;
  };

  private readonly onContextMenu = (e: Event): void => {
    // RMB is freelook — never show the browser menu over the canvas… but only
    // while flying; the title screen keeps its normal context menu.
    if (this.isActive() || this.rmbHeld) e.preventDefault();
  };

  private readonly onBlur = (): void => {
    this.keys.clear();
    this.dragging = false;
    this.rmbHeld = false;
    this.touchActive = false;
    this.boostTouch = false;
  };

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('mouseup', this.onMouseUp);
    this.canvas.removeEventListener('mousemove', this.onMouseMove);
    this.canvas.removeEventListener('mousedown', this.onMouseDown);
    this.canvas.removeEventListener('mouseleave', this.onMouseLeave);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
  }
}
