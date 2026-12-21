// Deterministic unit test for the flight model — run via esbuild bundle.
import { stepFlightModel, FLIGHT_TUNING, type FlightState } from '../src/game/flightPhysics';
import type { FlightControls } from '../src/game/flightInput';
import type { WingProfile } from '../src/game/types';
import { WING_PROFILES } from '../src/game/types';

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) { passed++; console.log(`PASS ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}

const wing: WingProfile = WING_PROFILES.find((w) => w.id === 'swift')!;

function makeState(over: Partial<FlightState> = {}): FlightState {
  return { yaw: 0, pitch: -0.04, roll: 0, speed: wing.cruiseSpeed + 6, boost: 100, tuck: 0, brake: 0, lift: 1, ...over };
}

function makeInput(over: Partial<FlightControls> = {}): FlightControls {
  return {
    stickX: 0, stickY: 0, pitchOverride: 0, rudder: 0,
    tuck: false, airbrake: false, boost: false,
    freelookActive: false, lookDX: 0, lookDY: 0,
    ...over,
  };
}

/** Step the model at a fixed rate for `seconds`, returning the state. */
function run(state: FlightState, input: FlightControls, seconds: number, hz = 60): FlightState {
  const dt = 1 / hz;
  for (let i = 0; i < Math.round(seconds * hz); i++) stepFlightModel(state, input, wing, dt);
  return state;
}

// --- 1. level cruise is stable -------------------------------------------
{
  const s = run(makeState(), makeInput(), 6);
  check('level cruise holds speed near equilibrium', Math.abs(s.speed - wing.cruiseSpeed) < 12,
    `speed ${s.speed.toFixed(1)} (cruise ${wing.cruiseSpeed})`);
  check('level cruise keeps lift', s.lift > 0.95, `lift ${s.lift.toFixed(2)}`);
}

// --- 2. W (dive) builds speed and loses altitude tendency ------------------
{
  const s = run(makeState(), makeInput({ pitchOverride: 1 }), 3);
  check('W dives: pitch goes negative', s.pitch < -0.5, `pitch ${s.pitch.toFixed(2)} rad`);
  check('W dive builds airspeed', s.speed > wing.cruiseSpeed + 15, `speed ${s.speed.toFixed(1)}`);
}

// --- 3. S (pull up) climbs and spends speed -------------------------------
{
  const s = run(makeState(), makeInput({ pitchOverride: -1 }), 3);
  check('S pulls up: pitch goes positive', s.pitch > 0.3, `pitch ${s.pitch.toFixed(2)} rad`);
  check('S climb bleeds airspeed', s.speed < wing.cruiseSpeed, `speed ${s.speed.toFixed(1)}`);
}

// --- 4. trim: releasing input levels the nose ------------------------------
{
  const s = makeState({ pitch: -0.9 });
  run(s, makeInput(), 8);
  check('neutral input trims nose back toward level', s.pitch > -0.12, `pitch ${s.pitch.toFixed(2)} rad`);
  const s2 = makeState({ pitch: 0.6 });
  run(s2, makeInput(), 8);
  check('trim also eases a nose-high attitude down', s2.pitch < 0.12, `pitch ${s2.pitch.toFixed(2)} rad`);
}

// --- 5. stall: extreme pull-up from low speed loses lift and recovers ------
{
  const s = makeState({ speed: 14, pitch: 0.2, lift: 1 });
  const d = stepFlightModel(s, makeInput({ pitchOverride: -1 }), wing, 1 / 60);
  run(s, makeInput({ pitchOverride: -1 }), 2);
  const stalledMid = 1 - s.lift > 0.4;
  check('low-speed pull-up stalls', stalledMid, `lift ${s.lift.toFixed(2)}`);
  // Release: no input → nose-down recovery + trim
  run(s, makeInput(), 4);
  const d2 = stepFlightModel(s, makeInput(), wing, 1 / 60);
  check('stall recovers with neutral input', s.lift > 0.8 && s.pitch < 0.2,
    `lift ${s.lift.toFixed(2)} pitch ${s.pitch.toFixed(2)} stalledFlag=${d.stalled}/${d2.stalled}`);
}

// --- 6. bank-to-turn + auto-level ----------------------------------------
{
  const s = makeState();
  run(s, makeInput({ stickX: 1 }), 1.5);
  const banked = s.roll;
  const yawAfterBank = s.yaw;
  check('stick right banks the wing', banked < -0.5, `roll ${banked.toFixed(2)} rad`);
  check('banked wing turns', Math.abs(yawAfterBank) > 0.3, `Δyaw ${yawAfterBank.toFixed(2)} rad`);
  run(s, makeInput(), 3);
  check('neutral stick auto-levels', Math.abs(s.roll) < 0.1, `roll ${s.roll.toFixed(2)} rad`);
}

// --- 7. rudder yaws without banking ---------------------------------------
{
  const s = makeState();
  run(s, makeInput({ rudder: 1 }), 2);
  check('rudder yaws', Math.abs(s.yaw) > 0.2, `Δyaw ${s.yaw.toFixed(2)} rad`);
  check('rudder does not bank', Math.abs(s.roll) < 0.05, `roll ${s.roll.toFixed(2)}`);
}

// --- 8. dive tuck: higher terminal speed ----------------------------------
{
  const plain = makeState({ pitch: -0.35 });
  const tucked = makeState({ pitch: -0.35 });
  run(plain, makeInput(), 25);
  run(tucked, makeInput({ tuck: true }), 25);
  check('tuck raises terminal speed in a dive', tucked.speed > plain.speed + 3,
    `tuck ${tucked.speed.toFixed(1)} vs plain ${plain.speed.toFixed(1)}`);
  check('tuck engages smoothly', tucked.tuck > 0.95, `tuck ${tucked.tuck.toFixed(2)}`);
}

// --- 9. airbrake: lower speed + flare effect ------------------------------
{
  const s = makeState({ speed: 45 });
  run(s, makeInput({ airbrake: true }), 4);
  const brakeSpeed = s.speed;
  check('airbrake slows the glider', brakeSpeed < 41 && brakeSpeed > 36,
    `speed ${brakeSpeed.toFixed(1)} from 45 (equilibrium ~38.7)`);
  // Flare only bites in the low-speed regime where a landing actually happens.
  // (Brake fully deployed, single step, so speed can't escape the window first.)
  const low = makeState({ speed: 18, brake: 1 });
  const d = stepFlightModel(low, makeInput({ airbrake: true }), wing, 1 / 60);
  check('airbrake flares at low speed', d.flare > 0.5, `flare ${d.flare.toFixed(2)} at ${low.speed.toFixed(1)} m/s`);
  // …and does nothing at cruise speed (no free lunch).
  const hi = makeState({ speed: 45 });
  run(hi, makeInput({ airbrake: true }), 1);
  const dHi = stepFlightModel(hi, makeInput({ airbrake: true }), wing, 1 / 60);
  check('no flare at high speed', dHi.flare < 0.05, `flare ${dHi.flare.toFixed(2)}`);
}

// --- 10. boost meter drains and regens ------------------------------------
{
  const s = makeState({ boost: 100 });
  run(s, makeInput({ boost: true }), 3);
  const drained = s.boost;
  check('boost drains while held', drained < 40, `boost ${drained.toFixed(0)} after 3 s`);
  run(s, makeInput(), 6);
  check('boost regenerates when idle', s.boost > drained + 10, `boost ${s.boost.toFixed(0)}`);
}

// --- 11. frame-rate independence ------------------------------------------
{
  const a = makeState({ pitch: -0.2 });
  const b = makeState({ pitch: -0.2 });
  const input = makeInput({ pitchOverride: -1, stickX: 0.6 });
  const dtA = 1 / 60;
  const dtB = 1 / 144;
  for (let t = 0; t < 4; t += dtA) stepFlightModel(a, input, wing, dtA);
  for (let t = 0; t < 4; t += dtB) stepFlightModel(b, input, wing, dtB);
  const dp = Math.abs(a.pitch - b.pitch);
  const ds = Math.abs(a.speed - b.speed);
  const dy = Math.abs(a.yaw - b.yaw);
  check('60 Hz vs 144 Hz converge (pitch)', dp < 0.05, `Δ ${dp.toFixed(4)} rad`);
  check('60 Hz vs 144 Hz converge (speed)', ds < 1.5, `Δ ${ds.toFixed(3)} m/s`);
  check('60 Hz vs 144 Hz converge (yaw)', dy < 0.05, `Δ ${dy.toFixed(4)} rad`);
}

// --- 12. sanity: tuning table is coherent ---------------------------------
{
  check('stall speed fraction below cruise', FLIGHT_TUNING.stallSpeedFraction < 1);
  check('max bank < 90°', FLIGHT_TUNING.maxBank < Math.PI / 2);
  check('tuck drag < brake drag', FLIGHT_TUNING.tuckDrag < FLIGHT_TUNING.brakeDrag);
}

console.log(`\n=== ${passed}/${passed + failed} passed ===`);
if (failed) throw new Error(`${failed} test(s) failed`);
