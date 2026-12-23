export type BiomeId =
  | 'redwood'
  | 'autumn'
  | 'highlands'
  | 'canyons'
  | 'glacier'
  | 'caldera'
  | 'archipelago'
  | 'karst';

export type WingId = 'swift' | 'albatross' | 'kestrel';

export type GameMode = 'title' | 'starting' | 'playing' | 'paused' | 'crashed';

export type CameraMode = 'chase' | 'scenic' | 'wing';

export interface BiomeDefinition {
  id: BiomeId;
  skyTop: [number, number, number];
  skyHorizon: [number, number, number];
  fogColor: [number, number, number];
  sunColor: [number, number, number];
  ambientColor: [number, number, number];
  waterColor: [number, number, number];
  fogDensity: number;
  thermalStrength: number;
  treeDensity: number;
}

export interface WingProfile {
  id: WingId;
  name: string;
  role: string;
  color: string;
  trimColor: string;
  cruiseSpeed: number;
  maxSpeed: number;
  turnRate: number;
  glideRatio: number;
  boostPower: number;
  wingspan: number;
}

export interface LocationDef {
  id: string;
  biome: BiomeId;
  x: number;
  y: number;
  z: number;
  kind: 'arch' | 'spire' | 'aqueduct' | 'shrine' | 'ruin' | 'pagoda' | 'henge' | 'observatory' | 'monolith';
}

export interface HudSnapshot {
  mode: GameMode;
  speedKmh: number;
  altitude: number;
  agl: number;
  boost: number; // 0..100
  /** True while the wing has lost lift (stall warning). */
  stalled: boolean;
  /** Current Y-axis inversion setting for the virtual stick. */
  invertY: boolean;
  /** Dive tuck held (Space) — drag reduced, top speed raised. */
  tucked: boolean;
  /** Airbrake / flare held (Shift) — drag raised, low-speed lift helped. */
  braking: boolean;
  headingDeg: number;
  inThermal: boolean;
  skimming: boolean;
  cameraMode: CameraMode;
  muted: boolean;
  activeWing: WingId;
  timeOfDayLabel: string;
  crashReason: string | null;
  pointerLocked: boolean;
  contextLost: boolean;
}

export const WING_PROFILES: WingProfile[] = [
  {
    id: 'swift',
    name: 'Swift',
    role: 'Balanced carver',
    color: '#eceff3',
    trimColor: '#d97a3a',
    cruiseSpeed: 36,
    maxSpeed: 88,
    turnRate: 1.55,
    glideRatio: 1.04,
    boostPower: 28,
    wingspan: 5.2,
  },
  {
    id: 'albatross',
    name: 'Albatross',
    role: 'Long-range floater',
    color: '#e6ecf2',
    trimColor: '#3d998d',
    cruiseSpeed: 31,
    maxSpeed: 78,
    turnRate: 1.25,
    glideRatio: 1.42,
    boostPower: 24,
    wingspan: 6.9,
  },
  {
    id: 'kestrel',
    name: 'Kestrel',
    role: 'Fast diver',
    color: '#252c36',
    trimColor: '#e5a73d',
    cruiseSpeed: 44,
    maxSpeed: 108,
    turnRate: 1.72,
    glideRatio: 0.94,
    boostPower: 36,
    wingspan: 4.5,
  },
];
