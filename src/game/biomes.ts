import type { BiomeDefinition, BiomeId, LocationDef } from './types';

export const WATER_LEVEL = 2;

export const BIOMES: Record<BiomeId, BiomeDefinition> = {
  redwood: {
    id: 'redwood',
    skyTop: [0.15, 0.36, 0.68],
    skyHorizon: [0.92, 0.85, 0.74],
    fogColor: [0.72, 0.81, 0.82],
    sunColor: [1.0, 0.88, 0.66],
    ambientColor: [0.46, 0.62, 0.72],
    waterColor: [0.06, 0.35, 0.42],
    fogDensity: 0.00084,
    thermalStrength: 1.0,
    treeDensity: 1.55,
  },
  autumn: {
    id: 'autumn',
    skyTop: [0.22, 0.38, 0.72],
    skyHorizon: [0.99, 0.81, 0.62],
    fogColor: [0.89, 0.79, 0.69],
    sunColor: [1.0, 0.84, 0.58],
    ambientColor: [0.64, 0.58, 0.66],
    waterColor: [0.11, 0.39, 0.48],
    fogDensity: 0.00072,
    thermalStrength: 1.1,
    treeDensity: 1.38,
  },
  highlands: {
    id: 'highlands',
    skyTop: [0.16, 0.42, 0.78],
    skyHorizon: [0.94, 0.86, 0.75],
    fogColor: [0.78, 0.85, 0.86],
    sunColor: [1.0, 0.9, 0.7],
    ambientColor: [0.54, 0.69, 0.84],
    waterColor: [0.08, 0.46, 0.55],
    fogDensity: 0.00066,
    thermalStrength: 1.05,
    treeDensity: 0.85,
  },
  canyons: {
    id: 'canyons',
    skyTop: [0.21, 0.41, 0.75],
    skyHorizon: [0.99, 0.75, 0.5],
    fogColor: [0.93, 0.73, 0.54],
    sunColor: [1.0, 0.82, 0.55],
    ambientColor: [0.68, 0.55, 0.52],
    waterColor: [0.14, 0.46, 0.48],
    fogDensity: 0.00076,
    thermalStrength: 1.4,
    treeDensity: 0.25,
  },
  glacier: {
    id: 'glacier',
    skyTop: [0.12, 0.27, 0.6],
    skyHorizon: [0.84, 0.91, 0.99],
    fogColor: [0.78, 0.88, 0.97],
    sunColor: [1.0, 0.95, 0.9],
    ambientColor: [0.6, 0.75, 0.95],
    waterColor: [0.08, 0.34, 0.53],
    fogDensity: 0.00072,
    thermalStrength: 0.95,
    treeDensity: 0.48,
  },
  caldera: {
    id: 'caldera',
    skyTop: [0.12, 0.09, 0.17],
    skyHorizon: [0.8, 0.36, 0.19],
    fogColor: [0.54, 0.27, 0.18],
    sunColor: [1.0, 0.62, 0.32],
    ambientColor: [0.46, 0.34, 0.35],
    waterColor: [0.78, 0.22, 0.06],
    fogDensity: 0.0009,
    thermalStrength: 1.75,
    treeDensity: 0.22,
  },
  archipelago: {
    id: 'archipelago',
    skyTop: [0.23, 0.44, 0.78],
    skyHorizon: [0.99, 0.84, 0.82],
    fogColor: [0.91, 0.84, 0.85],
    sunColor: [1.0, 0.88, 0.78],
    ambientColor: [0.74, 0.68, 0.82],
    waterColor: [0.07, 0.56, 0.65],
    fogDensity: 0.00064,
    thermalStrength: 1.15,
    treeDensity: 0.92,
  },
  karst: {
    id: 'karst',
    skyTop: [0.19, 0.42, 0.71],
    skyHorizon: [0.88, 0.93, 0.9],
    fogColor: [0.79, 0.89, 0.87],
    sunColor: [1.0, 0.93, 0.78],
    ambientColor: [0.56, 0.72, 0.74],
    waterColor: [0.09, 0.5, 0.48],
    fogDensity: 0.00096,
    thermalStrength: 1.25,
    treeDensity: 1.18,
  },
};

export const BIOME_ORDER: BiomeId[] = [
  'redwood',
  'autumn',
  'highlands',
  'canyons',
  'glacier',
  'caldera',
  'archipelago',
  'karst',
];

function hash2(ix: number, iz: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function noise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fade(fx);
  const uz = fade(fz);

  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);

  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz) * 2 - 1;
}

export function fbm(x: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += noise2D(x * freq, z * freq) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

export function ridged(x: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(noise2D(x * freq, z * freq));
    sum += n * n * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.07;
  }
  return sum / norm;
}

export interface BiomeWeights {
  redwood: number;
  autumn: number;
  highlands: number;
  canyons: number;
  glacier: number;
  caldera: number;
  archipelago: number;
  karst: number;
  primary: BiomeId;
}

// True seamless procedural biome distribution across infinite terrain (no fixed spawn hub)
export function getBiomeWeights(x: number, z: number): BiomeWeights {
  const warpX = fbm(x * 0.0005 + 11.4, z * 0.0005 - 7.1, 2) * 340;
  const warpZ = fbm(x * 0.0005 - 19.2, z * 0.0005 + 23.7, 2) * 340;
  const sx = x + warpX;
  const sz = z + warpZ;

  const temp = fbm(sx * 0.00046 + 3.1, sz * 0.00046 + 1.9, 2);
  const moist = fbm(sx * 0.00046 - 14.3, sz * 0.00046 + 9.2, 2);
  const mystic = fbm(sx * 0.00042 + 41.7, sz * 0.00042 - 28.4, 2);

  let wRed = Math.exp(-((temp + 0.08) ** 2 + (moist - 0.24) ** 2) * 4.2);
  let wAut = Math.exp(-((temp + 0.02) ** 2 + (moist + 0.1) ** 2) * 4.4);
  let wHigh = Math.exp(-((temp - 0.18) ** 2 + (moist - 0.06) ** 2) * 4.4);
  let wCan = Math.exp(-((temp - 0.48) ** 2 + (moist + 0.42) ** 2) * 4.2);
  let wGlac = Math.exp(-((temp + 0.52) ** 2 + (moist - 0.08) ** 2) * 4.3);
  let wArch = Math.exp(-((temp - 0.24) ** 2 + (moist - 0.58) ** 2) * 4.4);
  let wCald = smoothstep(0.22, 0.56, mystic) * 1.55;
  let wKarst = smoothstep(0.2, 0.54, -mystic) * 1.55;

  wRed = Math.pow(Math.max(wRed, 0.0001), 1.65);
  wAut = Math.pow(Math.max(wAut, 0.0001), 1.65);
  wHigh = Math.pow(Math.max(wHigh, 0.0001), 1.65);
  wCan = Math.pow(Math.max(wCan, 0.0001), 1.65);
  wGlac = Math.pow(Math.max(wGlac, 0.0001), 1.65);
  wArch = Math.pow(Math.max(wArch, 0.0001), 1.65);
  wCald = Math.pow(Math.max(wCald, 0.0001), 1.65);
  wKarst = Math.pow(Math.max(wKarst, 0.0001), 1.65);

  const total = wRed + wAut + wHigh + wCan + wGlac + wArch + wCald + wKarst;
  const weights: BiomeWeights = {
    redwood: wRed / total,
    autumn: wAut / total,
    highlands: wHigh / total,
    canyons: wCan / total,
    glacier: wGlac / total,
    caldera: wCald / total,
    archipelago: wArch / total,
    karst: wKarst / total,
    primary: 'redwood',
  };

  let best = -1;
  for (const id of BIOME_ORDER) {
    if (weights[id] > best) {
      best = weights[id];
      weights.primary = id;
    }
  }
  return weights;
}

// Organic forest clustering noise (0..1) so trees form dense groves & natural clearings
export function getForestCluster(x: number, z: number): number {
  return clamp(fbm(x * 0.0065 + 7.2, z * 0.0065 - 12.8, 3) * 0.72 + 0.54, 0, 1);
}

function heightRedwood(x: number, z: number): number {
  const valley = smoothstep(-0.38, 0.42, fbm(x * 0.0021 + 2, z * 0.0021 - 4, 4));
  const ridge = ridged(x * 0.0017 - 7, z * 0.0017 + 3, 3) * 44;
  const floor = fbm(x * 0.0085, z * 0.0085, 2) * 8;
  return 5 + valley * 86 + ridge + floor;
}

function heightAutumn(x: number, z: number): number {
  const hills = smoothstep(-0.4, 0.5, fbm(x * 0.0024 - 5, z * 0.0024 + 9, 4));
  const knolls = ridged(x * 0.0028 + 11, z * 0.0028 - 6, 2) * 24;
  return 6 + hills * 78 + knolls + fbm(x * 0.01, z * 0.01, 2) * 6;
}

function heightHighlands(x: number, z: number): number {
  const broad = fbm(x * 0.0022, z * 0.0022, 4);
  const detail = fbm(x * 0.009, z * 0.009, 2) * 9;
  const valley = smoothstep(-0.35, 0.45, broad);
  return 6 + valley * 82 + ridged(x * 0.0018 + 5, z * 0.0018 - 3, 2) * 32 + detail;
}

function heightCanyons(x: number, z: number): number {
  const mesaBase = fbm(x * 0.0026 + 12, z * 0.0026 - 8, 3);
  const raw = clamp((mesaBase + 0.65) * 0.85, 0, 1);
  const steps = 4.5;
  const terraced = Math.floor(raw * steps) / steps + smoothstep(0.16, 0.82, (raw * steps) % 1) / steps;
  const carved = ridged(x * 0.0036 - 4, z * 0.0036 + 7, 2) * 28;
  return 4 + terraced * 118 + carved * smoothstep(0.35, 0.8, raw) + fbm(x * 0.012, z * 0.012, 2) * 4.5;
}

function heightGlacier(x: number, z: number): number {
  const peak = ridged(x * 0.0024 + 21, z * 0.0024 - 14, 4);
  const range = smoothstep(-0.2, 0.6, fbm(x * 0.0012, z * 0.0012, 2));
  const detail = ridged(x * 0.008, z * 0.008, 2) * 18;
  return 10 + peak * (102 + range * 72) + detail;
}

function heightCaldera(x: number, z: number): number {
  const rim = ridged(x * 0.0028 - 9, z * 0.0028 + 15, 3);
  const crater = Math.sin(x * 0.0031 + fbm(x * 0.002, z * 0.002, 2) * 2.4) *
    Math.cos(z * 0.0031 - fbm(z * 0.002, x * 0.002, 2) * 2.2);
  const lavaFloor = smoothstep(-0.18, 0.32, Math.abs(crater));
  const spires = Math.pow(ridged(x * 0.0055, z * 0.0055, 2), 2.4) * 76;
  return 1.5 + lavaFloor * rim * 96 + spires;
}

function heightArchipelago(x: number, z: number): number {
  const islands = fbm(x * 0.0034 + 31, z * 0.0034 + 17, 3);
  const shape = smoothstep(0.02, 0.56, islands);
  const hill = ridged(x * 0.0046, z * 0.0046, 2) * 28;
  return -12 + shape * 78 + (shape > 0.15 ? hill + Math.sin(shape * Math.PI * 3) * 2.2 : 0);
}

function heightKarst(x: number, z: number): number {
  // Dramatic slender emerald limestone karst towers rising out of misty turquoise lakes
  const towerNoise = Math.pow(clamp(ridged(x * 0.0044 + 8, z * 0.0044 - 11, 3), 0, 1), 2.35);
  const base = smoothstep(-0.2, 0.35, fbm(x * 0.002, z * 0.002, 2));
  return -4 + towerNoise * 138 + base * 16 + fbm(x * 0.011, z * 0.011, 2) * 4;
}

function sampleHeightWithWeights(x: number, z: number, w: BiomeWeights): number {
  let h = 0;
  if (w.redwood > 0.005) h += w.redwood * heightRedwood(x, z);
  if (w.autumn > 0.005) h += w.autumn * heightAutumn(x, z);
  if (w.highlands > 0.005) h += w.highlands * heightHighlands(x, z);
  if (w.canyons > 0.005) h += w.canyons * heightCanyons(x, z);
  if (w.glacier > 0.005) h += w.glacier * heightGlacier(x, z);
  if (w.caldera > 0.005) h += w.caldera * heightCaldera(x, z);
  if (w.archipelago > 0.005) h += w.archipelago * heightArchipelago(x, z);
  if (w.karst > 0.005) h += w.karst * heightKarst(x, z);
  return h;
}

export function sampleHeight(x: number, z: number): number {
  return sampleHeightWithWeights(x, z, getBiomeWeights(x, z));
}

export interface TerrainSample {
  height: number;
  r: number;
  g: number;
  b: number;
  biome: BiomeId;
  slope: number;
}

export function sampleTerrain(x: number, z: number): TerrainSample {
  const w = getBiomeWeights(x, z);
  const h = sampleHeightWithWeights(x, z, w);
  const hx = sampleHeightWithWeights(x + 8, z, w);
  const hz = sampleHeightWithWeights(x, z + 8, w);
  const slope = Math.hypot((hx - h) / 8, (hz - h) / 8);
  const micro = fbm(x * 0.032, z * 0.032, 1) * 0.035;

  let r = 0;
  let g = 0;
  let b = 0;

  if (w.redwood > 0.005) {
    const rock = smoothstep(0.4, 0.85, slope);
    const high = smoothstep(66, 118, h);
    const shore = 1 - smoothstep(WATER_LEVEL + 0.5, WATER_LEVEL + 7.2, h);
    let cr = lerp(0.12, 0.21, high);
    let cg = lerp(0.2, 0.24, high);
    let cb = lerp(0.11, 0.14, high);
    const needles = smoothstep(0.12, 0.68, fbm(x * 0.015, z * 0.015, 2));
    cr = lerp(cr, 0.23, needles * 0.48);
    cg = lerp(cg, 0.17, needles * 0.48);
    cb = lerp(cb, 0.1, needles * 0.48);
    cr = lerp(cr, 0.3, rock);
    cg = lerp(cg, 0.29, rock);
    cb = lerp(cb, 0.27, rock);
    cr = lerp(cr, 0.38, shore);
    cg = lerp(cg, 0.34, shore);
    cb = lerp(cb, 0.26, shore);
    r += w.redwood * cr;
    g += w.redwood * cg;
    b += w.redwood * cb;
  }

  if (w.autumn > 0.005) {
    const patch = smoothstep(-0.35, 0.55, fbm(x * 0.011, z * 0.011, 2));
    const rock = smoothstep(0.42, 0.88, slope);
    let cr = lerp(0.27, 0.45, patch);
    let cg = lerp(0.25, 0.24, patch);
    let cb = lerp(0.11, 0.09, patch);
    cr = lerp(cr, 0.35, rock);
    cg = lerp(cg, 0.32, rock);
    cb = lerp(cb, 0.29, rock);
    r += w.autumn * cr;
    g += w.autumn * cg;
    b += w.autumn * cb;
  }

  if (w.highlands > 0.005) {
    const rock = smoothstep(0.42, 0.86, slope);
    const high = smoothstep(68, 108, h);
    const beach = 1 - smoothstep(WATER_LEVEL + 1, WATER_LEVEL + 8.5, h);
    let cr = lerp(0.17, 0.31, high);
    let cg = lerp(0.29, 0.35, high);
    let cb = lerp(0.14, 0.19, high);
    cr = lerp(cr, 0.37, rock);
    cg = lerp(cg, 0.36, rock);
    cb = lerp(cb, 0.34, rock);
    cr = lerp(cr, 0.54, beach);
    cg = lerp(cg, 0.49, beach);
    cb = lerp(cb, 0.37, beach);
    r += w.highlands * cr;
    g += w.highlands * cg;
    b += w.highlands * cb;
  }

  if (w.canyons > 0.005) {
    const band = Math.sin(h * 0.42 + fbm(x * 0.01, z * 0.01, 2) * 2.8) * 0.5 + 0.5;
    let cr = lerp(0.46, 0.64, band);
    let cg = lerp(0.21, 0.36, band);
    let cb = lerp(0.13, 0.21, band);
    const cap = 1 - smoothstep(0.25, 0.55, slope);
    cr = lerp(cr, 0.58, cap * 0.36);
    cg = lerp(cg, 0.41, cap * 0.36);
    cb = lerp(cb, 0.26, cap * 0.36);
    r += w.canyons * cr;
    g += w.canyons * cg;
    b += w.canyons * cb;
  }

  if (w.glacier > 0.005) {
    const snow = smoothstep(0.84, 0.38, slope) * smoothstep(26, 65, h);
    const ice = smoothstep(10, 42, h) * (1 - snow);
    let cr = lerp(0.24, 0.41, ice);
    let cg = lerp(0.28, 0.52, ice);
    let cb = lerp(0.35, 0.64, ice);
    cr = lerp(cr, 0.84, snow);
    cg = lerp(cg, 0.87, snow);
    cb = lerp(cb, 0.92, snow);
    r += w.glacier * cr;
    g += w.glacier * cg;
    b += w.glacier * cb;
  }

  if (w.caldera > 0.005) {
    const lava = 1 - smoothstep(WATER_LEVEL + 2.5, WATER_LEVEL + 13, h);
    const ember = smoothstep(0.3, 0.8, ridged(x * 0.025, z * 0.025, 2));
    let cr = lerp(0.11, 0.2, smoothstep(25, 95, h));
    let cg = lerp(0.1, 0.17, smoothstep(25, 95, h));
    let cb = lerp(0.12, 0.17, smoothstep(25, 95, h));
    cr = lerp(cr, 0.98, lava * (0.65 + ember * 0.35));
    cg = lerp(cg, lerp(0.24, 0.54, ember), lava * 0.92);
    cb = lerp(cb, 0.05, lava * 0.9);
    r += w.caldera * cr;
    g += w.caldera * cg;
    b += w.caldera * cb;
  }

  if (w.archipelago > 0.005) {
    const sand = 1 - smoothstep(WATER_LEVEL + 1, WATER_LEVEL + 8, h);
    const blossom = smoothstep(24, 52, h) * (0.4 + 0.6 * Math.max(0, noise2D(x * 0.015, z * 0.015)));
    let cr = 0.18;
    let cg = 0.33;
    let cb = 0.2;
    cr = lerp(cr, 0.68, blossom * 0.45);
    cg = lerp(cg, 0.46, blossom * 0.45);
    cb = lerp(cb, 0.52, blossom * 0.45);
    cr = lerp(cr, 0.72, sand);
    cg = lerp(cg, 0.66, sand);
    cb = lerp(cb, 0.52, sand);
    const cliff = smoothstep(0.55, 1.05, slope);
    cr = lerp(cr, 0.39, cliff);
    cg = lerp(cg, 0.38, cliff);
    cb = lerp(cb, 0.36, cliff);
    r += w.archipelago * cr;
    g += w.archipelago * cg;
    b += w.archipelago * cb;
  }

  if (w.karst > 0.005) {
    const cliff = smoothstep(0.42, 0.82, slope);
    const crown = smoothstep(42, 86, h) * (1 - cliff);
    let cr = lerp(0.14, 0.23, crown);
    let cg = lerp(0.28, 0.36, crown);
    let cb = lerp(0.2, 0.21, crown);
    cr = lerp(cr, 0.42, cliff);
    cg = lerp(cg, 0.44, cliff);
    cb = lerp(cb, 0.4, cliff);
    r += w.karst * cr;
    g += w.karst * cg;
    b += w.karst * cb;
  }

  return {
    height: h,
    r: clamp(r + micro, 0.04, 1),
    g: clamp(g + micro, 0.04, 1),
    b: clamp(b + micro, 0.04, 1),
    biome: w.primary,
    slope,
  };
}

export function getBlendedAtmosphere(x: number, z: number) {
  const w = getBiomeWeights(x, z);
  const blend3 = (key: 'skyTop' | 'skyHorizon' | 'fogColor' | 'sunColor' | 'ambientColor' | 'waterColor'): [number, number, number] => {
    const out: [number, number, number] = [0, 0, 0];
    for (const id of BIOME_ORDER) {
      const wt = w[id];
      const v = BIOMES[id][key];
      out[0] += v[0] * wt;
      out[1] += v[1] * wt;
      out[2] += v[2] * wt;
    }
    return out;
  };
  let fogDensity = 0;
  let thermalStrength = 0;
  for (const id of BIOME_ORDER) {
    fogDensity += BIOMES[id].fogDensity * w[id];
    thermalStrength += BIOMES[id].thermalStrength * w[id];
  }
  return {
    primary: w.primary,
    biome: BIOMES[w.primary],
    skyTop: blend3('skyTop'),
    skyHorizon: blend3('skyHorizon'),
    fogColor: blend3('fogColor'),
    sunColor: blend3('sunColor'),
    ambientColor: blend3('ambientColor'),
    waterColor: blend3('waterColor'),
    fogDensity,
    thermalStrength,
  };
}

const LOCATION_KINDS: Record<BiomeId, LocationDef['kind'][]> = {
  redwood: ['arch', 'ruin', 'aqueduct', 'henge'],
  autumn: ['aqueduct', 'ruin', 'arch', 'pagoda'],
  highlands: ['aqueduct', 'arch', 'ruin', 'observatory'],
  canyons: ['arch', 'spire', 'ruin', 'monolith'],
  glacier: ['spire', 'arch', 'ruin', 'observatory'],
  caldera: ['spire', 'arch', 'ruin', 'monolith'],
  archipelago: ['shrine', 'arch', 'spire', 'pagoda'],
  karst: ['shrine', 'arch', 'spire', 'henge'],
};

const MACRO_CELL = 520;

// Pure function of (cx, cz) but expensive: each call runs the full climate field
// twice (biome weights + height). It is called 25x per frame by getLocationsNear,
// so results are memoized. Values are treated as immutable by all callers.
const LOCATION_CACHE_LIMIT = 4096;
const locationCache = new Map<string, LocationDef | null>();

function locationKey(cx: number, cz: number): string {
  return `${cx}_${cz}`;
}

export function getLocationInCell(cx: number, cz: number): LocationDef | null {
  const key = locationKey(cx, cz);
  const cached = locationCache.get(key);
  if (cached !== undefined) return cached;

  const isStarter = cx === 0 && cz === 1;
  const h = hash2(cx * 17 + 3, cz * 29 - 7);
  if (!isStarter && h < 0.4) {
    cacheLocation(key, null);
    return null;
  }

  const jx = isStarter ? 0.5 : 0.22 + hash2(cx + 11, cz - 5) * 0.56;
  const jz = isStarter ? 0.14 : 0.22 + hash2(cx - 19, cz + 13) * 0.56;
  const x = (cx + jx - 0.5) * MACRO_CELL;
  const z = (cz + jz - 0.5) * MACRO_CELL;
  const biome = getBiomeWeights(x, z).primary;
  const groundY = Math.max(WATER_LEVEL, sampleHeight(x, z));

  const kinds = LOCATION_KINDS[biome];
  const kindIdx = Math.floor(hash2(cx * 53 + 2, cz * 61 + 9) * kinds.length);

  const loc: LocationDef = {
    id: key,
    biome,
    x,
    y: groundY,
    z,
    kind: isStarter ? 'arch' : kinds[kindIdx],
  };
  cacheLocation(key, loc);
  return loc;
}

function cacheLocation(key: string, value: LocationDef | null): void {
  if (locationCache.size >= LOCATION_CACHE_LIMIT) locationCache.clear();
  locationCache.set(key, value);
}

export function getLocationsNear(x: number, z: number, cellRadius = 2): LocationDef[] {
  const cx = Math.floor(x / MACRO_CELL + 0.5);
  const cz = Math.floor(z / MACRO_CELL + 0.5);
  const out: LocationDef[] = [];
  for (let dz = -cellRadius; dz <= cellRadius; dz++) {
    for (let dx = -cellRadius; dx <= cellRadius; dx++) {
      const loc = getLocationInCell(cx + dx, cz + dz);
      if (loc) out.push(loc);
    }
  }
  return out;
}

export function findRandomSpawn(): { x: number; y: number; z: number; yaw: number; biome: BiomeId } {
  const spread = 16000;
  let best = { x: 0, y: 92, z: 0, yaw: Math.random() * Math.PI * 2, biome: 'redwood' as BiomeId };
  for (let i = 0; i < 24; i++) {
    const x = (Math.random() - 0.5) * 2 * spread;
    const z = (Math.random() - 0.5) * 2 * spread;
    const h = sampleHeight(x, z);
    const w = getBiomeWeights(x, z);
    best = { x, y: Math.max(h + 58, 76), z, yaw: Math.random() * Math.PI * 2, biome: w.primary };
    // Prefer dramatic dry land / coastal ridge over deep flat ocean
    if (h > WATER_LEVEL + 6) {
      return best;
    }
  }
  return best;
}

export function getCellCoordsForWorld(x: number, z: number, cellSize: number): [number, number] {
  return [Math.floor(x / cellSize), Math.floor(z / cellSize)];
}

export { hash2 };
