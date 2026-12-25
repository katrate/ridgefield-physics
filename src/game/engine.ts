import {
  AbstractMesh,
  Color3,
  Color4,
  DefaultRenderingPipeline,
  DirectionalLight,
  DynamicTexture,
  Engine,
  FreeCamera,
  HemisphericLight,
  ImageProcessingConfiguration,
  Mesh,
  MeshBuilder,
  ParticleSystem,
  Quaternion,
  RenderTargetTexture,
  Scene,
  ShaderMaterial,
  ShadowGenerator,
  StandardMaterial,
  TransformNode,
  Vector2,
  Vector3,
  VertexBuffer,
  VertexData,
} from '@babylonjs/core';
import { DynamicTerrain } from './dynamicTerrain';
import { FlightAudio } from './audio';
import {
  bindShadowUniforms,
  createCloudMaterial,
  createFoliageMaterial,
  createSkyMaterial,
  createTerrainMaterial,
  createWaterMaterial,
  updateShadowUniforms,
} from './shaders';
import {
  BIOMES,
  findRandomSpawn,
  getBlendedAtmosphere,
  getCellCoordsForWorld,
  getForestCluster,
  getLocationInCell,
  getLocationsNear,
  hash2,
  sampleHeight,
  sampleTerrain,
  WATER_LEVEL,
} from './biomes';
import { JoltTerrainWorld } from './joltWorld';
import { FlightInput } from './flightInput';
import { stepFlightModel, type FlightState } from './flightPhysics';
import { expAlpha } from './mathUtils';
import { FlightCamera, type CameraFrame } from './flightCamera';
import type {
  BiomeId,
  CameraMode,
  GameMode,
  HudSnapshot,
  LocationDef,
  WingId,
  WingProfile,
} from './types';
import { WING_PROFILES } from './types';
import {
  type BotanicalTextures,
  buildBlossomTreeTemplate,
  buildBoulderMesh,
  buildFernMesh,
  buildGliderRig,
  buildLandmarkMesh,
  buildTreeTemplate,
  createBotanicalTextures,
  createLandmarkMaterials,
  disposeLandmarkInstance,
  type GliderRig,
  type LandmarkMaterials,
  type TreeTemplate,
} from './worldBuilder';

const WING_STORAGE_KEY = 'cloudline_wing_v1';

const MAP_SUB = 84;
const MAP_STEP = 20;
const TERRAIN_SUB = 64;

const PROP_CELL_SIZE = 180;
const PROP_CELL_RADIUS = 2; // 5x5 cells covering 900m x 900m smoothly without frame hitches

const DAY_CYCLE_SECONDS = 360;

// Scenic starting times weighted toward dramatic natural lighting (Dawn, Morning, Golden Hour, Dusk)
const SCENIC_TIMES = [0.27, 0.34, 0.67, 0.72, 0.75, 0.8];

const TRAIL_POINT_COUNT = 22;

// World streaming budgets: how many prop cells / landmarks may be built in one
// frame. The start-of-flight budget is higher for a quick first view; the fill
// budget spreads the remainder across frames so Start Flight never freezes.
const STREAM_START_BUDGET = 6;
// Landmarks are only kept inside this radius. The terrain mesh extends exactly
// ±(MAP_SUB-1)/2*MAP_STEP = 830 m from the camera, so anything built beyond it
// would float in mid-air with no ground underneath. 760 m leaves a 70 m margin
// for fog to hide the terrain's far edge.
const LANDMARK_MAX_DIST = 760;
const LANDMARK_MAX_DIST_SQ = LANDMARK_MAX_DIST * LANDMARK_MAX_DIST;
// Extra aerial perspective on top of the per-biome fog densities, so the
// terrain edge dissolves into haze instead of ending in a visible cliff line.
const FOG_SCALE = 1.5;
const STREAM_FILL_BUDGET = 4;
const LANDMARK_START_BUDGET = 6;
const LANDMARK_FILL_BUDGET = 5;

// Shared trail tints (never mutated; copied into the material only on change).
const TRAIL_COLOR_CRUISE = new Color3(1, 0.97, 0.92);
const TRAIL_COLOR_SKIM = new Color3(1, 0.8, 0.42);
const TRAIL_COLOR_THERMAL = new Color3(0.68, 0.94, 1);

// Night/dusk palette for the atmosphere blend. Hoisted out of updateAtmosphere
// so the per-frame blend does not allocate a dozen tuples every tick.
const NIGHT_TOP: [number, number, number] = [0.03, 0.06, 0.14];
const NIGHT_HORIZON: [number, number, number] = [0.09, 0.14, 0.26];
const NIGHT_FOG: [number, number, number] = [0.08, 0.12, 0.22];
const NIGHT_LIGHT: [number, number, number] = [0.54, 0.67, 0.92];
const NIGHT_AMBIENT: [number, number, number] = [0.22, 0.3, 0.48];
const DUSK_HORIZON: [number, number, number] = [0.95, 0.56, 0.35];
const DUSK_SUN: [number, number, number] = [1.0, 0.64, 0.36];

function mix3(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function lerpToward(cur: Color3, target: [number, number, number], blend: number): void {
  cur.r += (target[0] - cur.r) * blend;
  cur.g += (target[1] - cur.g) * blend;
  cur.b += (target[2] - cur.b) * blend;
}

const BOOST_GLOW_COLOR = new Color3(1, 0.85, 0.42);
const trimGlowCache = new Map<string, Color3>();

/** Parsed once per wing colour instead of on every frame. */
function getTrimGlowColor(hex: string): Color3 {
  let cached = trimGlowCache.get(hex);
  if (!cached) {
    cached = Color3.FromHexString(hex).scale(0.5);
    trimGlowCache.set(hex, cached);
  }
  return cached;
}

interface ThermalColumn {
  id: string;
  root: TransformNode;
  x: number;
  z: number;
  baseY: number;
  height: number;
  radius: number;
  strength: number;
  rings: Mesh[];
}

interface StreamedCell {
  key: string;
  root: TransformNode;
  thermals: ThermalColumn[];
}

interface TrailSegment {
  /** Fixed-length ring buffer of wingtip samples (no shift()/per-frame growth). */
  points: Vector3[];
  /** Index of the oldest sample in `points`. */
  head: number;
  /** Scratch paths for ribbon building, allocated once with `points`. */
  upper: Vector3[];
  lower: Vector3[];
  mesh: Mesh | null;
}

function loadSelectedWing(): WingId {
  try {
    const raw = localStorage.getItem(WING_STORAGE_KEY);
    if (raw === 'swift' || raw === 'albatross' || raw === 'kestrel') {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return 'swift';
}

function saveSelectedWing(id: WingId): void {
  try {
    localStorage.setItem(WING_STORAGE_KEY, id);
  } catch {
    // ignore storage errors
  }
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function getTimeOfDayLabel(tod: number): string {
  if (tod < 0.18 || tod >= 0.9) return 'Night';
  if (tod < 0.29) return 'Dawn';
  if (tod < 0.42) return 'Morning';
  if (tod < 0.64) return 'Midday';
  if (tod < 0.79) return 'Golden Hour';
  return 'Dusk';
}

export class CloudlineEngine {
  private canvas: HTMLCanvasElement;
  private onHud: (snapshot: HudSnapshot) => void;
  private engine: Engine;
  private scene: Scene;
  private camera: FreeCamera;
  private sun: DirectionalLight;
  private hemi: HemisphericLight;
  private water: Mesh;
  private waterMat: ShaderMaterial;
  private skyDome: Mesh;
  private skyDomeMat: ShaderMaterial;
  private cloudMat: ShaderMaterial;
  private cloudClusters: TransformNode[] = [];
  private airParticles: ParticleSystem | null = null;
  private airParticleTexture: DynamicTexture | null = null;
  private sunDir = new Vector3(0.46, 0.28, 0.82).normalize();

  // Official Babylon.js DynamicTerrain
  private terrain: DynamicTerrain | null = null;
  private terrainMat: ShaderMaterial;
  private mapData: Float32Array;
  private mapColors: Float32Array;
  private lastTerrainPosX = Number.POSITIVE_INFINITY;
  private lastTerrainPosZ = Number.POSITIVE_INFINITY;
  private terrainNormalsDirty = true;

  // Botanical procedural textures & matte terrain-matched foliage shaders
  private botanicalTex: BotanicalTextures;
  private barkMat: ShaderMaterial;
  private rockMat: ShaderMaterial;
  private coniferMat: ShaderMaterial;
  private broadleafMat: ShaderMaterial;
  private blossomMat: ShaderMaterial;
  private bambooMat: ShaderMaterial;
  private fernMat: ShaderMaterial;
  private naturalMats: ShaderMaterial[] = [];

  // Jolt Physics WASM world
  private joltWorld = new JoltTerrainWorld();
  private audio = new FlightAudio();

  // Glider state & visuals
  private gliderRig: GliderRig;
  private debrisMeshes: Mesh[] = [];
  private leftTrail: TrailSegment = { points: [], head: 0, upper: [], lower: [], mesh: null };
  private rightTrail: TrailSegment = { points: [], head: 0, upper: [], lower: [], mesh: null };
  private trailMat: StandardMaterial;
  private thermalMat: StandardMaterial;

  private streamedCells = new Map<string, StreamedCell>();
  private landmarkCells = new Map<
    string,
    { root: TransformNode; loc: LocationDef; prefix: string; colliders: import('./joltWorld').StaticColliderSpec[] }
  >();
  private treeTemplates = new Map<BiomeId, TreeTemplate>();
  private blossomTemplates = new Map<BiomeId, TreeTemplate>();
  private boulderTemplates = new Map<BiomeId, Mesh>();
  // Shared per-biome structure materials (procedural stone/masonry shaders) —
  // created lazily as each biome's landmarks stream in, then driven per frame
  // alongside the foliage shaders.
  private landmarkMats = new Map<BiomeId, LandmarkMaterials>();
  private landmarkShaderMats: ShaderMaterial[] = [];
  private fernTemplate: Mesh;

  // Flight physics state (owned by flightPhysics.ts — see FlightState)
  private pos = new Vector3(0, 86, 0);
  private flight: FlightState = {
    yaw: 0,
    pitch: -0.05,
    roll: 0,
    speed: 38,
    boost: 100,
    tuck: 0,
    brake: 0,
    lift: 1,
  };
  /** World-space velocity of the glider (m/s) — feeds camera look-ahead. */
  private velocity = new Vector3();
  /** Extra vertical speed (m/s) granted by thermal updrafts. */
  private vyExtra = 0;

  private mode: GameMode = 'title';
  private cameraMode: CameraMode = 'chase';
  private activeWing: WingId = 'swift';

  private inThermal = false;
  private skimming = false;
  private skimAudioCooldown = 0;
  private shakeAmount = 0;
  private crashReason: string | null = null;
  private glContextLost = false;
  private lastDiscoveryChime = 0;
  /** True while a fresh spawn is still streaming in its props/landmarks. */
  private worldFillPending = false;
  private hudEmitAccum = 0;
  private worldTime = 0;
  private timeOfDay = 0.72;
  private disposed = false;

  // Input / camera controllers (see flightInput.ts, flightCamera.ts)
  private readonly flightInput: FlightInput;
  private readonly flightCamera: FlightCamera;
  private readonly camFrame: CameraFrame = {
    dt: 0,
    mode: 'chase',
    crashed: false,
    gliderPos: new Vector3(),
    yaw: 0,
    pitch: 0,
    roll: 0,
    velocity: new Vector3(),
    speed: 0,
    cruiseSpeed: 36,
    maxSpeed: 88,
    shake: 0,
    lookDX: 0,
    lookDY: 0,
    freelookActive: false,
  };
  /** DOM dot inside the center reticle; written imperatively (no React render). */
  private steerReticle: HTMLElement | null = null;
  private lastReticleX = 0;
  private lastReticleY = 0;

  private pointerLocked = false;
  private boundPointerLockChange: () => void;

  // Smooth atmosphere tracking
  private curSkyTop = new Color3(0.15, 0.36, 0.68);
  private curSkyHorizon = new Color3(0.92, 0.85, 0.74);
  private curFog = new Color3(0.72, 0.81, 0.82);
  private curSun = new Color3(1.0, 0.88, 0.66);
  private curAmbient = new Color3(0.46, 0.62, 0.72);
  private curWater = new Color3(0.06, 0.35, 0.42);
  private curNightAmount = 0;

  // Scratch objects reused by updateAtmosphere so the frame loop stays allocation-free.
  private scratchSkySunDir = new Vector3();
  private scratchDeepWater = new Color3();
  private scratchShallowWater = new Color3();
  private scratchShadowCol = new Color3();
  private scratchGroundTint = new Color3();
  private lastParticleBiome: string | null = null;

  // Soft directional shadow mapping (custom 9-tap PCF sampled inside our ShaderMaterials)
  private shadowGen: ShadowGenerator | null = null;
  private shadowMapSize = 2048;
  private readonly shadowDepthValues = new Vector2(1, 2);
  private shadowPacked = 0;
  private shadowPackedResolved = false;

  // HDR post pipeline: bloom + FXAA + grain + sharpen on top of the scene's ACES tonemapping
  private postPipeline: DefaultRenderingPipeline | null = null;

  // Event handler refs
  private boundResize: () => void;
  private boundKeyDown: (e: KeyboardEvent) => void;
  private boundContextLost: (e: Event) => void;
  private boundContextRestored: () => void;

  constructor(canvas: HTMLCanvasElement, onHud: (snapshot: HudSnapshot) => void) {
    this.canvas = canvas;
    this.onHud = onHud;
    this.activeWing = loadSelectedWing();

    // Dev-only introspection handle (tree-shaken out of production builds)
    if (import.meta.env.DEV) {
      (window as unknown as { __cloudline?: CloudlineEngine }).__cloudline = this;
    }

    // Pick a genuine random spawn location and scenic time of day on load
    const initialSpawn = findRandomSpawn();
    this.pos.set(initialSpawn.x, initialSpawn.y, initialSpawn.z);
    this.flight.yaw = initialSpawn.yaw;
    this.timeOfDay = SCENIC_TIMES[Math.floor(Math.random() * SCENIC_TIMES.length)];

    this.engine = new Engine(canvas, true, {
      preserveDrawingBuffer: false,
      stencil: false,
      antialias: true,
      powerPreference: 'high-performance',
    });
    // Render at native 1x CSS pixel resolution (never supersample >1x!)
    this.engine.setHardwareScalingLevel(Math.max(1, (window.devicePixelRatio || 1) > 2 ? 1.25 : 1));

    this.scene = new Scene(this.engine);
    this.scene.clearColor = new Color4(0.72, 0.81, 0.82, 1);
    this.scene.fogMode = Scene.FOGMODE_EXP2;
    this.scene.fogColor = this.curFog.clone();
    this.scene.fogDensity = 0.00084 * FOG_SCALE;

    this.camera = new FreeCamera(
      'mainCam',
      new Vector3(
        this.pos.x - Math.sin(this.flight.yaw) * 16,
        this.pos.y + 6,
        this.pos.z - Math.cos(this.flight.yaw) * 16,
      ),
      this.scene,
    );
    this.camera.minZ = 0.6;
    this.camera.maxZ = 3200;
    this.camera.fov = 0.9;

    this.hemi = new HemisphericLight('hemi', new Vector3(0, 1, 0), this.scene);
    this.hemi.intensity = 0.86;
    this.hemi.diffuse = this.curAmbient.clone();
    this.hemi.groundColor = new Color3(0.2, 0.2, 0.18);

    this.sun = new DirectionalLight('sun', this.sunDir.scale(-1), this.scene);
    this.sun.intensity = 1.6;
    this.sun.diffuse = this.curSun.clone();
    this.sun.specular = new Color3(0.85, 0.78, 0.66);

    // --- Soft directional shadow mapping -------------------------------------
    // The depth target is sampled by hand inside our terrain/foliage ShaderMaterials
    // (9-tap Poisson PCF), so the generator keeps a plain color depth encoding:
    // no hardware PCF compare, no ESM encoding.
    const coarsePointer =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches;
    this.shadowMapSize = coarsePointer ? 1024 : 2048;
    this.shadowGen = new ShadowGenerator(this.shadowMapSize, this.sun);
    this.shadowGen.usePercentageCloserFiltering = false;
    this.shadowGen.useContactHardeningShadow = false;
    this.shadowGen.usePoissonSampling = false;
    this.shadowGen.useExponentialShadowMap = false;
    this.shadowGen.bias = 0.0006;
    const shadowMap = this.shadowGen.getShadowMap();
    if (shadowMap) {
      shadowMap.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONEVERYFRAME;
    }
    // Fixed ortho frustum that follows the player (see updateAtmosphere): stable
    // texel density, no shimmer while prop cells stream in and out.
    this.sun.autoUpdateExtends = false;
    this.sun.orthoLeft = -560;
    this.sun.orthoRight = 560;
    this.sun.orthoTop = 560;
    this.sun.orthoBottom = -560;
    // Fixed depth range around the player instead of the camera's full 0.6..3200
    // span — better depth precision means a much smaller shadow bias.
    this.sun.shadowMinZ = 1;
    this.sun.shadowMaxZ = 1600;

    this.scene.imageProcessingConfiguration.toneMappingEnabled = true;
    this.scene.imageProcessingConfiguration.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
    this.scene.imageProcessingConfiguration.contrast = 1.1;
    this.scene.imageProcessingConfiguration.exposure = 1.05;
    this.scene.imageProcessingConfiguration.vignetteEnabled = true;
    this.scene.imageProcessingConfiguration.vignetteWeight = 1.05;
    this.scene.imageProcessingConfiguration.vignetteStretch = 0.5;
    this.scene.imageProcessingConfiguration.vignetteColor = new Color4(0.04, 0.06, 0.1, 0);

    // ACES Filmic tone mapping + vignette run through the scene's image processing
    // configuration; the pipeline below adds bloom, FXAA, film grain & sharpening
    // on top (HDR half-float buffers so emissive/sun highlights actually bloom).
    this.postPipeline = new DefaultRenderingPipeline('cloudlinePost', true, this.scene, [this.camera]);
    this.postPipeline.fxaaEnabled = true;
    this.postPipeline.bloomEnabled = true;
    this.postPipeline.bloomThreshold = 0.85;
    this.postPipeline.bloomWeight = 0.5;
    this.postPipeline.bloomKernel = 64;
    this.postPipeline.bloomScale = 0.4;
    this.postPipeline.grainEnabled = true;
    this.postPipeline.grain.intensity = 4.5;
    this.postPipeline.grain.animated = false;
    this.postPipeline.sharpenEnabled = true;
    this.postPipeline.sharpen.edgeAmount = 0.18;

    this.skyDome = MeshBuilder.CreateSphere(
      'skyDome',
      { diameter: 2800, segments: 28, sideOrientation: Mesh.BACKSIDE },
      this.scene,
    );
    this.skyDomeMat = createSkyMaterial(this.scene);
    this.skyDome.material = this.skyDomeMat;
    this.skyDome.infiniteDistance = true;
    this.skyDome.isPickable = false;

    this.water = MeshBuilder.CreateGround('water', { width: 3200, height: 3200, subdivisions: 2 }, this.scene);
    this.water.position.y = WATER_LEVEL;
    this.waterMat = createWaterMaterial(this.scene);
    this.water.material = this.waterMat;
    this.water.isPickable = false;

    this.terrainMat = createTerrainMaterial(this.scene);
    this.cloudMat = createCloudMaterial(this.scene);

    // Create painted botanical textures and matte terrain-matched shaders (zero plastic specular!)
    this.botanicalTex = createBotanicalTextures(this.scene);
    this.barkMat = createFoliageMaterial(this.scene, 'mat_bark', {
      tex: this.botanicalTex.bark,
      leafDetail: 0,
      windStrength: 0,
      translucency: 0,
      backFaceCulling: true,
    });
    this.rockMat = createFoliageMaterial(this.scene, 'mat_rock', {
      leafDetail: 0.3,
      windStrength: 0,
      translucency: 0,
      backFaceCulling: true,
    });
    this.coniferMat = createFoliageMaterial(this.scene, 'mat_conifer', {
      leafDetail: 1.0,
      windStrength: 0.34,
      translucency: 0.34,
      backFaceCulling: false,
    });
    this.broadleafMat = createFoliageMaterial(this.scene, 'mat_broadleaf', {
      leafDetail: 1.0,
      windStrength: 0.44,
      translucency: 0.42,
      backFaceCulling: true,
    });
    this.blossomMat = createFoliageMaterial(this.scene, 'mat_blossom', {
      leafDetail: 1.0,
      windStrength: 0.48,
      translucency: 0.48,
      backFaceCulling: true,
    });
    this.bambooMat = createFoliageMaterial(this.scene, 'mat_bamboo', {
      leafDetail: 0.9,
      windStrength: 0.56,
      translucency: 0.44,
      backFaceCulling: false,
    });
    this.fernMat = createFoliageMaterial(this.scene, 'mat_fern', {
      leafDetail: 0.75,
      windStrength: 0.24,
      translucency: 0.38,
      backFaceCulling: false,
    });
    this.naturalMats = [
      this.barkMat,
      this.rockMat,
      this.coniferMat,
      this.broadleafMat,
      this.blossomMat,
      this.bambooMat,
      this.fernMat,
    ];

    // Bind the soft-shadow uniform block to every material that receives shadows
    this.bindShadowBlock([this.terrainMat, ...this.naturalMats]);

    this.fernTemplate = buildFernMesh(this.scene, 'tpl_fern');
    this.fernTemplate.material = this.fernMat;
    this.fernTemplate.setEnabled(false);

    this.trailMat = new StandardMaterial('trailMat', this.scene);
    this.trailMat.emissiveColor = new Color3(1, 0.96, 0.88);
    this.trailMat.diffuseColor = new Color3(1, 0.96, 0.88);
    this.trailMat.disableLighting = true;
    this.trailMat.backFaceCulling = false;
    this.trailMat.alpha = 0.26;

    this.thermalMat = new StandardMaterial('thermalMat', this.scene);
    this.thermalMat.emissiveColor = new Color3(0.92, 0.97, 1.0);
    this.thermalMat.disableLighting = true;
    this.thermalMat.alpha = 0.12;

    this.buildCloudDeck();
    this.initAmbientParticles();

    this.mapData = new Float32Array(MAP_SUB * MAP_SUB * 3);
    this.mapColors = new Float32Array(MAP_SUB * MAP_SUB * 3);
    this.initDynamicTerrain();

    this.gliderRig = buildGliderRig(this.scene, this.getWingProfile());
    // The glider casts its own shadow on the terrain below (StandardMaterial path)
    for (const m of this.gliderRig.root.getChildMeshes()) {
      this.addShadowCaster(m);
    }

    const debrisMat = new StandardMaterial('debrisMat', this.scene);
    debrisMat.diffuseColor = new Color3(0.68, 0.46, 0.28);
    debrisMat.specularColor = new Color3(0.08, 0.08, 0.08);
    for (let i = 0; i < 12; i++) {
      const m = MeshBuilder.CreateBox(`debris_${i}`, { width: 0.9, height: 0.32, depth: 1.3 }, this.scene);
      m.material = debrisMat;
      m.setEnabled(false);
      m.isPickable = false;
      this.debrisMeshes.push(m);
    }

    this.updateStreamedWorld(this.pos.x, this.pos.z, 25);
    this.updateLandmarks(this.pos.x, this.pos.z);
    this.updateAtmosphere(1);

    void this.joltWorld
      .init()
      .then(() => {
        if (this.disposed) return;
        this.joltWorld.resetGlider(this.pos.x, this.pos.y, this.pos.z);
        for (const entry of this.landmarkCells.values()) {
          for (const c of entry.colliders) {
            this.joltWorld.addStaticCollider(c);
          }
        }
      })
      .catch((err: unknown) => {
        // Flight still works (collision is analytic) — debris/bounce just won't run.
        console.error('Jolt physics failed to initialize; crash debris disabled.', err);
      });

    this.boundResize = () => this.engine.resize();
    this.boundKeyDown = (e: KeyboardEvent) => this.handleKeyDown(e);
    this.boundContextLost = (e: Event) => {
      // preventDefault() is required or the browser never restores the context.
      e.preventDefault();
      this.glContextLost = true;
      console.warn('WebGL context lost — waiting for the browser to restore it.');
      this.emitHud();
    };
    this.boundContextRestored = () => {
      this.glContextLost = false;
      this.engine.resize();
      this.emitHud();
    };

    // FlightInput owns every flight-axis listener (mouse/keyboard steering);
    // the engine keeps only pointer-lock UX and UI keys.
    this.flightInput = new FlightInput(
      canvas,
      () => this.mode === 'playing',
      () => {
        this.audio.unlock();
        this.requestMouseLock();
      },
    );
    this.flightCamera = new FlightCamera(this.camera);
    this.boundPointerLockChange = () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
      this.flightInput.onPointerLockChanged(this.pointerLocked);
      this.emitHud();
    };

    window.addEventListener('resize', this.boundResize);
    window.addEventListener('keydown', this.boundKeyDown);
    document.addEventListener('pointerlockchange', this.boundPointerLockChange);
    canvas.addEventListener('webglcontextlost', this.boundContextLost);
    canvas.addEventListener('webglcontextrestored', this.boundContextRestored);

    this.scene.registerBeforeRender(() => this.tick());
    this.engine.runRenderLoop(() => {
      if (!this.disposed) {
        this.scene.render();
      }
    });

    this.emitHud();
  }

  private getWingProfile() {
    return WING_PROFILES.find((w) => w.id === this.activeWing) ?? WING_PROFILES[0];
  }

  // Stacked wispy horizontal cloud layers using soft noise-eroded shader (cached array, zero GC churn!)
  private buildCloudDeck(): TransformNode {
    const group = new TransformNode('clouds', this.scene);
    this.cloudClusters = [];
    for (let i = 0; i < 24; i++) {
      const cluster = new TransformNode(`cloud_${i}`, this.scene);
      const layers = 2;
      const size = 260 + Math.random() * 240;
      for (let p = 0; p < layers; p++) {
        const sheet = MeshBuilder.CreateGround(
          `puff_${i}_${p}`,
          {
            width: size * (1 - p * 0.18),
            height: size * (0.65 + Math.random() * 0.3),
            subdivisions: 1,
          },
          this.scene,
        );
        sheet.position.set(
          (Math.random() - 0.5) * 40,
          p * (12 + Math.random() * 8),
          (Math.random() - 0.5) * 40,
        );
        sheet.rotation.y = Math.random() * Math.PI * 2;
        sheet.material = this.cloudMat;
        sheet.parent = cluster;
        sheet.isPickable = false;
      }
      cluster.position.set(
        this.pos.x + (Math.random() - 0.5) * 2100,
        225 + Math.random() * 140,
        this.pos.z + (Math.random() - 0.5) * 2100,
      );
      cluster.parent = group;
      this.cloudClusters.push(cluster);
    }
    return group;
  }

  private initAmbientParticles(): void {
    const tex = new DynamicTexture('airMoteTex', { width: 64, height: 64 }, this.scene, false);
    const ctx = tex.getContext();
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.45, 'rgba(255,250,235,0.65)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
    tex.update();
    this.airParticleTexture = tex;

    const ps = new ParticleSystem('airMotes', 120, this.scene);
    ps.particleTexture = tex;
    ps.emitter = this.camera.position;
    ps.minEmitBox = new Vector3(-55, -24, -10);
    ps.maxEmitBox = new Vector3(55, 28, 70);
    ps.color1 = new Color4(1, 0.96, 0.85, 0.65);
    ps.color2 = new Color4(1, 1, 1, 0.45);
    ps.colorDead = new Color4(1, 1, 1, 0);
    ps.minSize = 0.2;
    ps.maxSize = 0.58;
    ps.minLifeTime = 1.8;
    ps.maxLifeTime = 3.8;
    ps.emitRate = 28;
    ps.direction1 = new Vector3(-3, -1.5, -2);
    ps.direction2 = new Vector3(3, 1.5, 2);
    ps.minEmitPower = 1;
    ps.maxEmitPower = 3.0;
    ps.updateSpeed = 0.02;
    ps.start();
    this.airParticles = ps;
  }

  private fillFlatMapData(): void {
    const half = (MAP_SUB - 1) * 0.5 * MAP_STEP;
    for (let j = 0; j < MAP_SUB; j++) {
      const z = -half + j * MAP_STEP;
      for (let i = 0; i < MAP_SUB; i++) {
        const x = -half + i * MAP_STEP;
        const idx = (j * MAP_SUB + i) * 3;
        this.mapData[idx] = x;
        this.mapData[idx + 1] = 0;
        this.mapData[idx + 2] = z;
        this.mapColors[idx] = 0.16;
        this.mapColors[idx + 1] = 0.26;
        this.mapColors[idx + 2] = 0.15;
      }
    }
  }

  private recomputeTerrainMeshNormals(): void {
    if (!this.terrain) return;
    const mesh = this.terrain.mesh;
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    const indices = mesh.getIndices();
    if (!positions || !indices) return;
    let normals = mesh.getVerticesData(VertexBuffer.NormalKind);
    if (!normals || normals.length !== positions.length) {
      normals = new Float32Array(positions.length);
    }
    VertexData.ComputeNormals(positions, indices, normals);
    mesh.updateVerticesData(VertexBuffer.NormalKind, normals);
  }

  private shiftDynamicTerrainIfNeeded(): void {
    if (!this.terrain) return;
    const p = this.terrain.mesh.position;
    if (
      this.terrainNormalsDirty ||
      Math.abs(p.x - this.lastTerrainPosX) > 0.01 ||
      Math.abs(p.z - this.lastTerrainPosZ) > 0.01
    ) {
      this.lastTerrainPosX = p.x;
      this.lastTerrainPosZ = p.z;
      this.terrainNormalsDirty = false;
      this.recomputeTerrainMeshNormals();
    }
  }

  private initDynamicTerrain(): void {
    this.fillFlatMapData();

    const terrain = new DynamicTerrain(
      'endlessTerrain',
      {
        mapData: this.mapData,
        mapColors: this.mapColors,
        mapSubX: MAP_SUB,
        mapSubZ: MAP_SUB,
        terrainSub: TERRAIN_SUB,
      },
      this.scene,
    );
    this.terrain = terrain;

    terrain.useCustomVertexFunction = true;
    terrain.updateVertex = (vertex: { position: Vector3; color: Color4 }) => {
      const wx = terrain.mesh.position.x + vertex.position.x;
      const wz = terrain.mesh.position.z + vertex.position.z;
      const s = sampleTerrain(wx, wz);
      vertex.position.y = s.height;
      vertex.color.set(s.r, s.g, s.b, 1.0);
    };
    terrain.LODLimits = [];
    terrain.cameraLODCorrection = 0;
    terrain.subToleranceX = 2;
    terrain.subToleranceZ = 2;
    terrain.refreshEveryFrame = false;
    terrain.mesh.material = this.terrainMat;
    terrain.mesh.isPickable = false;
    terrain.update(true);
    this.recomputeTerrainMeshNormals();
    this.lastTerrainPosX = terrain.mesh.position.x;
    this.lastTerrainPosZ = terrain.mesh.position.z;
    this.terrainNormalsDirty = false;
  }

  private addShadowCaster(mesh: AbstractMesh): void {
    const rl = this.shadowGen?.getShadowMap()?.renderList;
    if (!rl) return;
    if (rl.indexOf(mesh) === -1) rl.push(mesh);
  }

  private removeShadowCasters(root: TransformNode): void {
    const rl = this.shadowGen?.getShadowMap()?.renderList;
    if (!rl) return;
    for (const m of root.getChildMeshes()) {
      const i = rl.indexOf(m);
      if (i >= 0) rl.splice(i, 1);
    }
  }

  private updateStreamedWorld(px: number, pz: number, maxNewPerFrame = 1): number {
    const [ccx, ccz] = getCellCoordsForWorld(px, pz, PROP_CELL_SIZE);
    const keep = new Set<string>();
    let built = 0;

    for (let dz = -PROP_CELL_RADIUS; dz <= PROP_CELL_RADIUS; dz++) {
      for (let dx = -PROP_CELL_RADIUS; dx <= PROP_CELL_RADIUS; dx++) {
        const cx = ccx + dx;
        const cz = ccz + dz;
        const key = `${cx}_${cz}`;
        keep.add(key);
        if (!this.streamedCells.has(key) && built < maxNewPerFrame) {
          this.streamedCells.set(key, this.createPropCell(cx, cz, key));
          built++;
        }
      }
    }

    for (const [key, cell] of this.streamedCells.entries()) {
      if (!keep.has(key)) {
        // Prop instances share engine-lifetime materials (bark/rock/foliage/thermal).
        // Disposing with disposeMaterialAndTextures=true would destroy those shared
        // materials and the bark DynamicTexture for the whole world, so only the
        // instance nodes are disposed here.
        this.removeShadowCasters(cell.root);
        cell.root.dispose(false, false);
        this.streamedCells.delete(key);
      }
    }

    // How many of the desired cells are still missing (for progressive fill).
    let missing = 0;
    for (const key of keep) {
      if (!this.streamedCells.has(key)) missing++;
    }
    return missing;
  }

  /** Bind the shared soft-shadow uniform block to freshly created ShaderMaterials. */
  private bindShadowBlock(mats: ShaderMaterial[]): void {
    if (!this.shadowGen) return;
    const sm = this.shadowGen.getShadowMap();
    if (!sm) return;
    for (const mat of mats) {
      bindShadowUniforms(mat, {
        map: sm,
        matrix: this.shadowGen.getTransformMatrix(),
        depthValues: this.shadowDepthValues,
        bias: this.shadowGen.bias,
        texel: 1 / this.shadowMapSize,
        packed: false,
        strength: 1,
      });
    }
  }

  /**
   * Per-biome structure materials — one shared set (unhewn rock, coursed masonry,
   * dressed accent, emissive glow) reused by every landmark of that biome, so the
   * streamed cells allocate no materials of their own and the world-space stone
   * texture varies by location rather than by mesh.
   */
  private getLandmarkMaterials(biome: BiomeId): LandmarkMaterials {
    let mats = this.landmarkMats.get(biome);
    if (!mats) {
      mats = createLandmarkMaterials(this.scene, biome);
      this.landmarkMats.set(biome, mats);
      const shaderMats = [mats.stone, mats.masonry, mats.accent];
      this.landmarkShaderMats.push(...shaderMats);
      this.bindShadowBlock(shaderMats);
    }
    return mats;
  }

  private getFoliageMaterialForBiome(biome: BiomeId): ShaderMaterial {
    if (biome === 'autumn') return this.broadleafMat;
    if (biome === 'archipelago') return this.blossomMat;
    if (biome === 'karst') return this.bambooMat;
    return this.coniferMat;
  }

  private getTreeTemplate(biome: BiomeId): TreeTemplate {
    let tpl = this.treeTemplates.get(biome);
    if (!tpl) {
      tpl = buildTreeTemplate(this.scene, biome, `tpl_tree_${biome}`);
      if (tpl.trunk) {
        tpl.trunk.material = biome === 'canyons' || biome === 'caldera' ? this.rockMat : this.barkMat;
        tpl.trunk.setEnabled(false);
      }
      if (tpl.foliage) {
        tpl.foliage.material = this.getFoliageMaterialForBiome(biome);
        tpl.foliage.setEnabled(false);
      }
      this.treeTemplates.set(biome, tpl);
    }
    return tpl;
  }

  // Space-colonization grown blossom tree — a subset of forest slots grow one
  // of these instead of the biome's standard tree for variety.
  private getBlossomTemplate(biome: BiomeId): TreeTemplate {
    let tpl = this.blossomTemplates.get(biome);
    if (!tpl) {
      tpl = buildBlossomTreeTemplate(this.scene, biome, `tpl_bloom_${biome}`);
      if (tpl.trunk) {
        tpl.trunk.material = this.barkMat;
        tpl.trunk.setEnabled(false);
      }
      if (tpl.foliage) {
        tpl.foliage.material = this.blossomMat;
        tpl.foliage.setEnabled(false);
      }
      this.blossomTemplates.set(biome, tpl);
    }
    return tpl;
  }

  private getBoulderTemplate(biome: BiomeId): Mesh {
    let b = this.boulderTemplates.get(biome);
    if (!b) {
      b = buildBoulderMesh(this.scene, biome, `tpl_boulder_${biome}`);
      b.material = this.rockMat;
      b.setEnabled(false);
      this.boulderTemplates.set(biome, b);
    }
    return b;
  }

  private createPropCell(cx: number, cz: number, key: string): StreamedCell {
    const root = new TransformNode(`cell_${key}`, this.scene);
    const thermals: ThermalColumn[] = [];

    const baseX = cx * PROP_CELL_SIZE;
    const baseZ = cz * PROP_CELL_SIZE;

    // 1. Lush organic botanical forests (tuned slot count for steady 60fps gliding)
    const treeSlots = 28;
    for (let i = 0; i < treeSlots; i++) {
      const rx = hash2(cx * 31 + i * 7, cz * 17 - i * 11);
      const rz = hash2(cx * 13 - i * 19, cz * 43 + i * 5);
      const wx = baseX + rx * PROP_CELL_SIZE;
      const wz = baseZ + rz * PROP_CELL_SIZE;
      const s = sampleTerrain(wx, wz);

      if (s.height <= WATER_LEVEL + 1.8 || s.slope > 0.74) continue;

      const cluster = getForestCluster(wx, wz);
      const density = BIOMES[s.biome].treeDensity;
      const keepProb = Math.min(0.98, cluster * density * 0.82);
      if (hash2(wx * 0.13 + i, wz * 0.17 - i) > keepProb) continue;

      // ~1 in 4 forest trees is a space-colonization blossom tree
      const tpl = hash2(wx * 0.41 + 7.3, wz * 0.37 - 2.1) < 0.26
        ? this.getBlossomTemplate(s.biome)
        : this.getTreeTemplate(s.biome);
      const sizeRoll = hash2(wx, wz);
      const sc = s.biome === 'redwood'
        ? 0.92 + sizeRoll * 0.95
        : 0.86 + sizeRoll * 1.15;
      const sy = sc * (0.88 + hash2(wz, wx) * 0.42);
      const py = s.height - 0.85 * sc;
      const rxRot = (hash2(i * 3, cx) - 0.5) * 0.1;
      const ryRot = hash2(i, cx + cz) * Math.PI * 2;
      const rzRot = (hash2(cz, i * 5) - 0.5) * 0.1;

      if (tpl.trunk) {
        const ti = tpl.trunk.createInstance(`tr_${key}_${i}`);
        ti.scaling.set(sc, sy, sc);
        ti.position.set(wx, py, wz);
        ti.rotation.set(rxRot, ryRot, rzRot);
        ti.parent = root;
        ti.isPickable = false;
        this.addShadowCaster(ti);
      }
      if (tpl.foliage) {
        const fi = tpl.foliage.createInstance(`fl_${key}_${i}`);
        fi.scaling.set(sc, sy, sc);
        fi.position.set(wx, py, wz);
        fi.rotation.set(rxRot, ryRot, rzRot);
        fi.parent = root;
        fi.isPickable = false;
        this.addShadowCaster(fi);
      }

      if ((s.biome === 'redwood' || s.biome === 'highlands' || s.biome === 'karst' || s.biome === 'autumn') && i % 5 === 0) {
        const fern = this.fernTemplate.createInstance(`fern_${key}_${i}`);
        const fsc = 0.85 + hash2(wz * 0.4, wx * 0.4) * 0.85;
        fern.scaling.set(fsc, fsc, fsc);
        fern.position.set(wx + (hash2(i, wx) - 0.5) * 7, s.height - 0.2, wz + (hash2(wz, i) - 0.5) * 7);
        fern.rotation.y = hash2(i * 7, cz) * Math.PI * 2;
        fern.parent = root;
        fern.isPickable = false;
        this.addShadowCaster(fern);
      }
    }

    // 2. Craggy vertex-displaced matte boulders
    const boulderSlots = 9;
    for (let i = 0; i < boulderSlots; i++) {
      const rx = hash2(cx * 59 + i * 13, cz * 29 + i * 7);
      const rz = hash2(cx * 23 - i * 11, cz * 67 - i * 3);
      const wx = baseX + rx * PROP_CELL_SIZE;
      const wz = baseZ + rz * PROP_CELL_SIZE;
      const s = sampleTerrain(wx, wz);
      if (s.height <= WATER_LEVEL - 0.6 || s.slope > 0.95) continue;

      const tpl = this.getBoulderTemplate(s.biome);
      const inst = tpl.createInstance(`boulder_${key}_${i}`);
      const sc = 0.55 + hash2(wx * 0.7, wz * 0.9) * 1.65;
      inst.scaling.set(sc * (0.85 + hash2(i, wz) * 0.45), sc * (0.7 + hash2(wx, i) * 0.45), sc);
      inst.position.set(wx, s.height - 0.65 * sc, wz);
      inst.rotation.set(
        (hash2(cx, i) - 0.5) * 0.25,
        hash2(i * 11, cz) * Math.PI * 2,
        (hash2(i, cz + cx) - 0.5) * 0.25,
      );
      inst.parent = root;
      inst.isPickable = false;
      this.addShadowCaster(inst);
    }

    // 3. Delicate airy spiraling wind thermals
    const thermRoll = hash2(cx * 73 + 5, cz * 97 - 11);
    if (thermRoll > 0.62) {
      const tx = baseX + (0.25 + hash2(cx + 3, cz) * 0.5) * PROP_CELL_SIZE;
      const tz = baseZ + (0.25 + hash2(cx, cz + 9) * 0.5) * PROP_CELL_SIZE;
      const ty = Math.max(WATER_LEVEL, sampleHeight(tx, tz));
      const atm = getBlendedAtmosphere(tx, tz);
      const height = 145 + atm.thermalStrength * 30;
      const radius = 28;

      const tRoot = new TransformNode(`therm_${key}`, this.scene);
      tRoot.position.set(tx, ty, tz);
      tRoot.parent = root;

      const tRings: Mesh[] = [];
      for (let r = 0; r < 5; r++) {
        const torus = MeshBuilder.CreateTorus(
          `tr_${key}_${r}`,
          { diameter: radius * 1.3 * (0.85 + r * 0.08), thickness: 0.2, tessellation: 24 },
          this.scene,
        );
        torus.position.y = (r / 5) * height;
        torus.material = this.thermalMat;
        torus.parent = tRoot;
        torus.isPickable = false;
        tRings.push(torus);
      }

      thermals.push({
        id: `th_${key}`,
        root: tRoot,
        x: tx,
        z: tz,
        baseY: ty,
        height,
        radius,
        strength: 18 * atm.thermalStrength,
        rings: tRings,
      });
    }

    return { key, root, thermals };
  }

  private updateLandmarks(px: number, pz: number, maxNew = Number.POSITIVE_INFINITY): number {
    // Only keep landmarks that sit on the terrain mesh (see LANDMARK_MAX_DIST).
    const nearby = getLocationsNear(px, pz, 2).filter((loc) => {
      const dx = loc.x - px;
      const dz = loc.z - pz;
      return dx * dx + dz * dz <= LANDMARK_MAX_DIST_SQ;
    });
    const keep = new Set<string>();
    let builtCount = 0;

    for (const loc of nearby) {
      keep.add(loc.id);
      if (!this.landmarkCells.has(loc.id)) {
        if (builtCount >= maxNew) continue;
        builtCount++;
        const yaw = hash2(loc.x * 0.013, loc.z * 0.017) * Math.PI;
        const built = buildLandmarkMesh(this.scene, loc, yaw, this.getLandmarkMaterials(loc.biome));
        for (const m of built.root.getChildMeshes()) {
          // Landmarks use StandardMaterial, so Babylon's native shadow path both
          // casts and receives once receiveShadows is on.
          m.receiveShadows = true;
          this.addShadowCaster(m);
        }
        this.landmarkCells.set(loc.id, {
          root: built.root,
          loc,
          prefix: `loc_${loc.id}_`,
          colliders: built.colliders,
        });
        if (this.mode === 'playing' && performance.now() - this.lastDiscoveryChime > 3500) {
          this.lastDiscoveryChime = performance.now();
          this.audio.playDiscovery();
        }
        if (this.joltWorld.isReady) {
          for (const c of built.colliders) {
            this.joltWorld.addStaticCollider(c);
          }
        }
      }
    }

    for (const [id, entry] of this.landmarkCells.entries()) {
      if (!keep.has(id)) {
        this.removeShadowCasters(entry.root);
        // Never dispose with materials/textures: the shared per-biome materials also
        // hold the world's single shadow map (uShadowMap), and killing it permanently
        // marks every shadow-sampling ShaderMaterial as not ready — the whole world
        // stops rendering. See disposeLandmarkInstance().
        disposeLandmarkInstance(entry.root);
        this.joltWorld.removeStaticCollidersByPrefix(entry.prefix);
        this.landmarkCells.delete(id);
      }
    }

    let missing = 0;
    for (const id of keep) {
      if (!this.landmarkCells.has(id)) missing++;
    }
    return missing;
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const code = e.code;
    this.audio.unlock();

    if (code === 'KeyC') {
      // Spec: recenter the virtual stick and reset the freelook camera.
      this.flightInput.recenter();
      this.flightCamera.recenter();
    } else if (code === 'KeyV') {
      this.cycleCamera();
    } else if (code === 'KeyY') {
      this.toggleInvertY();
    } else if (code === 'KeyM') {
      this.toggleMute();
    } else if (code === 'KeyP' || code === 'Escape') {
      if (this.mode === 'playing') this.setPaused(true);
      else if (this.mode === 'paused') this.setPaused(false);
    } else if (code === 'KeyR' && !e.repeat && (this.mode === 'playing' || this.mode === 'crashed')) {
      this.startFlight();
    }
  }

  public startFlight(): void {
    this.audio.unlock();
    this.mode = 'starting';
    this.crashReason = null;

    // Drop focus from any clicked UI button so Space/Enter never re-triggers it
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }

    // Clear all held keys and pointer states so restarts never carry stale turn/bank input
    this.flightInput.reset();
    this.flightCamera.recenter();

    // Random spawn location, heading, and natural daylight phase on every flight!
    const spawn = findRandomSpawn();
    this.pos.set(spawn.x, spawn.y, spawn.z);
    const wing = this.getWingProfile();
    Object.assign(this.flight, {
      yaw: spawn.yaw,
      pitch: -0.04,
      roll: 0,
      speed: wing.cruiseSpeed + 6,
      boost: 100,
      tuck: 0,
      brake: 0,
      lift: 1,
    });
    this.timeOfDay = SCENIC_TIMES[Math.floor(Math.random() * SCENIC_TIMES.length)];

    this.vyExtra = 0;
    this.velocity.set(0, 0, 0);
    this.inThermal = false;
    this.skimming = false;
    this.shakeAmount = 0;

    this.clearTrails();
    for (const m of this.debrisMeshes) m.setEnabled(false);

    // Immediately orient glider & camera level behind the new spawn so frame 1 is dead-center
    this.syncGliderMesh();
    this.flightCamera.reset(this.pos, this.flight.yaw, this.flight.pitch);

    this.terrainNormalsDirty = true;
    this.terrain?.update(true);
    this.shiftDynamicTerrainIfNeeded();
    // Build only a slice of the world synchronously: the rest streams in over the
    // next few frames (see tick) while the "Preparing flight" state is visible,
    // instead of freezing the Start Flight click for ~1 second.
    const missingProps = this.updateStreamedWorld(this.pos.x, this.pos.z, STREAM_START_BUDGET);
    const missingLandmarks = this.updateLandmarks(this.pos.x, this.pos.z, LANDMARK_START_BUDGET);
    this.joltWorld.rebuildTerrainPatch(this.pos.x, this.pos.z);
    this.joltWorld.resetGlider(this.pos.x, this.pos.y, this.pos.z);
    this.requestMouseLock();

    this.worldFillPending = missingProps > 0 || missingLandmarks > 0;
    this.mode = this.worldFillPending ? 'starting' : 'playing';

    this.emitHud();
  }

  public requestMouseLock(): void {
    try {
      if (document.pointerLockElement === this.canvas) return;
      const req = this.canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
      if (req && typeof req.catch === 'function') {
        req.catch(() => {
          // Fallback hover/drag steering remains active if pointer lock is blocked
        });
      }
    } catch {
      // ignore
    }
  }

  public releaseMouseLock(): void {
    try {
      if (document.pointerLockElement) {
        document.exitPointerLock?.();
      }
    } catch {
      // ignore
    }
  }

  public setPaused(paused: boolean): void {
    if (this.mode === 'title' || this.mode === 'crashed' || this.mode === 'starting') return;
    this.mode = paused ? 'paused' : 'playing';
    if (paused) {
      this.releaseMouseLock();
    } else {
      this.requestMouseLock();
    }
    this.emitHud();
  }

  public returnToTitle(): void {
    this.mode = 'title';
    this.worldFillPending = false;
    this.releaseMouseLock();
    this.flightInput.reset();
    this.flightCamera.recenter();
    this.crashReason = null;
    this.clearTrails();
    for (const m of this.debrisMeshes) m.setEnabled(false);
    const spawn = findRandomSpawn();
    this.pos.set(spawn.x, spawn.y, spawn.z);
    this.flight.yaw = spawn.yaw;
    this.flight.pitch = -0.05;
    this.flight.roll = 0;
    this.flight.speed = this.getWingProfile().cruiseSpeed;
    this.flight.lift = 1;
    this.velocity.set(0, 0, 0);
    this.emitHud();
  }

  public selectWing(id: WingId): void {
    this.activeWing = id;
    saveSelectedWing(id);
    const oldRig = this.gliderRig;
    this.removeShadowCasters(oldRig.root);
    this.gliderRig = buildGliderRig(this.scene, this.getWingProfile());
    this.gliderRig.root.position.copyFrom(oldRig.root.position);
    if (oldRig.root.rotationQuaternion) {
      this.gliderRig.root.rotationQuaternion = oldRig.root.rotationQuaternion.clone();
    }
    oldRig.dispose();
    for (const m of this.gliderRig.root.getChildMeshes()) {
      this.addShadowCaster(m);
    }
    this.emitHud();
  }

  public cycleCamera(): void {
    const order: CameraMode[] = ['chase', 'scenic', 'wing'];
    const idx = order.indexOf(this.cameraMode);
    this.cameraMode = order[(idx + 1) % order.length];
    this.emitHud();
  }

  public toggleMute(): void {
    this.audio.unlock();
    this.audio.setMuted(!this.audio.isMuted);
    this.emitHud();
  }

  public setTouchSteer(active: boolean, nx: number, ny: number): void {
    this.flightInput.setTouchSteer(active, nx, ny);
  }

  public setTouchBoost(active: boolean): void {
    this.audio.unlock();
    this.flightInput.setTouchBoost(active);
  }

  public toggleInvertY(): void {
    this.flightInput.toggleInvertY();
    this.emitHud();
  }

  private clearTrails(): void {
    if (this.leftTrail.mesh) {
      this.leftTrail.mesh.dispose();
      this.leftTrail.mesh = null;
    }
    if (this.rightTrail.mesh) {
      this.rightTrail.mesh.dispose();
      this.rightTrail.mesh = null;
    }
    this.leftTrail.points = [];
    this.rightTrail.points = [];
    this.leftTrail.upper = [];
    this.leftTrail.lower = [];
    this.rightTrail.upper = [];
    this.rightTrail.lower = [];
    this.leftTrail.head = 0;
    this.rightTrail.head = 0;
  }

  private updateTrailRibbon(trail: TrailSegment, tipPos: Vector3, active: boolean): void {
    if (!active) return;
    const maxPts = TRAIL_POINT_COUNT;
    if (trail.points.length === 0) {
      for (let i = 0; i < maxPts; i++) {
        trail.points.push(tipPos.clone());
        trail.upper.push(new Vector3());
        trail.lower.push(new Vector3());
      }
      trail.head = 0;
    } else {
      // Ring buffer: overwrite the oldest sample in place instead of clone+shift.
      trail.points[trail.head].copyFrom(tipPos);
      trail.head = (trail.head + 1) % maxPts;
    }

    const widthScale = this.skimming ? 1.55 : 0.85;
    for (let i = 0; i < maxPts; i++) {
      const p = trail.points[(trail.head + i) % maxPts];
      const w = (i / (maxPts - 1)) * widthScale;
      trail.upper[i].set(p.x, p.y + 0.13 * w, p.z);
      trail.lower[i].set(p.x, p.y - 0.13 * w, p.z);
    }

    if (!trail.mesh) {
      trail.mesh = MeshBuilder.CreateRibbon(
        'wingTrailRibbon',
        { pathArray: [trail.upper, trail.lower], sideOrientation: Mesh.DOUBLESIDE, updatable: true },
        this.scene,
      );
      trail.mesh.material = this.trailMat;
      trail.mesh.isPickable = false;
    } else {
      MeshBuilder.CreateRibbon('wingTrailRibbon', {
        pathArray: [trail.upper, trail.lower],
        instance: trail.mesh,
      });
    }

    // Only touch the material when the state actually changes (was: 3 allocations/frame).
    const target = this.skimming
      ? TRAIL_COLOR_SKIM
      : this.inThermal
        ? TRAIL_COLOR_THERMAL
        : TRAIL_COLOR_CRUISE;
    const emissive = this.trailMat.emissiveColor;
    if (emissive.r !== target.r || emissive.g !== target.g || emissive.b !== target.b) {
      emissive.copyFrom(target);
    }
    const targetAlpha = this.skimming ? 0.42 : 0.2;
    if (this.trailMat.alpha !== targetAlpha) this.trailMat.alpha = targetAlpha;
  }

  private tick(): void {
    const dt = Math.min(this.engine.getDeltaTime() / 1000, 0.05);
    if (dt <= 0) return;

    if (this.mode === 'paused') {
      this.audio.updateFlight(0, 0, false, false, false);
      return;
    }

    this.worldTime += dt;
    this.timeOfDay = (this.timeOfDay + dt / DAY_CYCLE_SECONDS) % 1;
    const wing = this.getWingProfile();

    if (this.mode === 'title') {
      const targetGround = Math.max(WATER_LEVEL, sampleHeight(this.pos.x, this.pos.z));
      const f = this.flight;
      f.yaw += Math.sin(this.worldTime * 0.2) * 0.14 * dt;
      f.roll = -Math.sin(this.worldTime * 0.2) * 0.26;
      const desiredY = Math.max(targetGround + 42, 78 + Math.sin(this.worldTime * 0.4) * 14);
      f.pitch = Math.max(-0.22, Math.min(0.24, (desiredY - this.pos.y) * 0.02));
      f.speed = wing.cruiseSpeed * 0.88;

      const fx = Math.sin(f.yaw) * Math.cos(f.pitch);
      const fy = Math.sin(f.pitch);
      const fz = Math.cos(f.yaw) * Math.cos(f.pitch);
      this.pos.x += fx * f.speed * dt;
      this.pos.y += fy * f.speed * dt;
      this.pos.z += fz * f.speed * dt;
      this.velocity.set(fx * f.speed, fy * f.speed, fz * f.speed);

      this.syncGliderMesh();
      this.updateCamera(dt, false);
      this.audio.updateFlight(0, 0, false, false, false);
    } else if (this.mode === 'playing') {
      this.stepActiveFlight(dt, wing);
    } else if (this.mode === 'crashed') {
      this.joltWorld.step(dt);
      const pose = this.joltWorld.getGliderPose();
      if (pose) {
        this.pos.set(pose.x, pose.y, pose.z);
        this.gliderRig.root.position.copyFrom(this.pos);
        if (!this.gliderRig.root.rotationQuaternion) {
          this.gliderRig.root.rotationQuaternion = new Quaternion();
        }
        this.gliderRig.root.rotationQuaternion.set(pose.qx, pose.qy, pose.qz, pose.qw);
      }
      const debris = this.joltWorld.getDebrisStates();
      for (let i = 0; i < Math.min(debris.length, this.debrisMeshes.length); i++) {
        const d = debris[i];
        const m = this.debrisMeshes[i];
        m.setEnabled(true);
        m.position.set(d.x, d.y, d.z);
        if (!m.rotationQuaternion) m.rotationQuaternion = new Quaternion();
        m.rotationQuaternion.set(d.qx, d.qy, d.qz, d.qw);
      }
      this.shakeAmount = Math.max(0, this.shakeAmount - dt * 2.5);
      this.updateCamera(dt, true);
      this.audio.updateFlight(0, 0, false, false, false);
    }

    if (this.terrain) {
      this.terrain.update(false);
    }
    this.shiftDynamicTerrainIfNeeded();
    // The Jolt heightfield is only queried by crash debris, and both crash paths
    // (checkFlightCollision -> triggerCrash) rebuild the patch themselves, so the
    // per-tick rebuild here was pure waste (4096 sampleHeight calls per patch).
    const filling = this.worldFillPending;
    const missingProps = this.updateStreamedWorld(
      this.pos.x,
      this.pos.z,
      filling ? STREAM_FILL_BUDGET : 1,
    );
    const missingLandmarks = this.updateLandmarks(
      this.pos.x,
      this.pos.z,
      filling ? LANDMARK_FILL_BUDGET : Number.POSITIVE_INFINITY,
    );
    if (filling && this.mode === 'starting' && missingProps === 0 && missingLandmarks === 0) {
      this.worldFillPending = false;
      this.mode = 'playing';
      this.emitHud();
    }
    this.updateAtmosphere(dt);
    this.animateWorldProps(dt);

    this.hudEmitAccum += dt;
    if (this.hudEmitAccum >= 0.06) {
      this.hudEmitAccum = 0;
      this.emitHud();
    }
  }

  private stepActiveFlight(dt: number, wing: WingProfile): void {
    // Input → physics: a single step produces attitude, energy, stall and sink.
    const controls = this.flightInput.sample(dt);
    const diag = stepFlightModel(this.flight, controls, wing, dt);

    // Mirror the virtual-stick position onto the center reticle. This is a
    // direct DOM transform write so the HUD never re-renders at mouse rate.
    // The element mounts/unmounts with React, so re-query lazily.
    if (!this.steerReticle || !document.contains(this.steerReticle)) {
      this.steerReticle = document.getElementById('steer-reticle');
      // Fresh element (pause → resume remounts it): the cached values would
      // otherwise skip the first write and leave the dot centred while the
      // stick is still deflected.
      this.lastReticleX = Number.NaN;
      this.lastReticleY = Number.NaN;
    }
    const reticle = this.steerReticle;
    if (reticle) {
      const rx = Math.round(controls.stickX * 30);
      const ry = Math.round(controls.stickY * 30);
      if (rx !== this.lastReticleX || ry !== this.lastReticleY) {
        this.lastReticleX = rx;
        this.lastReticleY = ry;
        reticle.style.setProperty('--sx', `${rx}px`);
        reticle.style.setProperty('--sy', `${ry}px`);
      }
    }

    // ------------------------------------------------------------- thermals
    let activeThermalStrength = 0;
    for (const cell of this.streamedCells.values()) {
      for (const th of cell.thermals) {
        const horiz = Math.hypot(this.pos.x - th.x, this.pos.z - th.z);
        if (horiz < th.radius && this.pos.y >= th.baseY - 4 && this.pos.y <= th.baseY + th.height) {
          activeThermalStrength = Math.max(activeThermalStrength, th.strength);
        }
      }
    }
    this.inThermal = activeThermalStrength > 0;
    if (this.inThermal) {
      this.vyExtra += (activeThermalStrength - this.vyExtra) * expAlpha(3.5, dt);
      this.flight.boost = Math.min(100, this.flight.boost + 18 * dt);
    } else {
      this.vyExtra *= Math.exp(-2.4 * dt);
    }

    // ------------------------------------------------------- position step
    const f = this.flight;
    const fx = Math.sin(f.yaw) * Math.cos(f.pitch);
    const fy = Math.sin(f.pitch);
    const fz = Math.cos(f.yaw) * Math.cos(f.pitch);
    const vx = fx * f.speed;
    const vy = fy * f.speed - diag.sink + this.vyExtra;
    const vz = fz * f.speed;
    this.velocity.set(vx, vy, vz);

    this.pos.x += vx * dt;
    this.pos.y += vy * dt;
    this.pos.z += vz * dt;

    if (this.pos.y > 320) {
      this.pos.y = 320;
      if (f.pitch > 0) f.pitch *= 0.85;
    }

    const col = this.joltWorld.checkFlightCollision(this.pos.x, this.pos.y, this.pos.z, 1.45);
    const agl = Math.max(0, this.pos.y - col.groundY);

    if (col.collided) {
      this.mode = 'crashed';
      this.releaseMouseLock();
      this.crashReason = col.hitName;
      this.shakeAmount = 1.1;
      this.audio.playImpact(Math.min(1.5, f.speed / 55));
      this.joltWorld.triggerCrash(
        this.pos.x,
        this.pos.y,
        this.pos.z,
        vx,
        vy,
        vz,
        col.normalX,
        col.normalY,
        col.normalZ,
      );
      this.emitHud();
      return;
    }

    this.skimming = agl < 11.5 && f.speed > 26;
    if (this.skimming) {
      f.boost = Math.min(100, f.boost + 24 * dt);
      this.skimAudioCooldown -= dt;
      if (this.skimAudioCooldown <= 0) {
        this.skimAudioCooldown = 0.55;
        this.audio.playSkim();
      }
    }

    this.syncGliderMesh();
    const q = this.gliderRig.root.rotationQuaternion;
    if (q) {
      this.joltWorld.syncGliderKinematic(this.pos.x, this.pos.y, this.pos.z, q.x, q.y, q.z, q.w);
    }
    this.joltWorld.step(dt);

    const glowTarget = diag.boosting ? BOOST_GLOW_COLOR : getTrimGlowColor(wing.trimColor);
    const glow = this.gliderRig.thrusterGlow.emissiveColor;
    if (glow.r !== glowTarget.r || glow.g !== glowTarget.g || glow.b !== glowTarget.b) {
      glow.copyFrom(glowTarget);
    }

    this.updateTrailRibbon(this.leftTrail, this.gliderRig.leftTip.getAbsolutePosition(), true);
    this.updateTrailRibbon(this.rightTrail, this.gliderRig.rightTip.getAbsolutePosition(), true);

    // Boost rumble + a light buffet while the wing is stalled.
    if (diag.boosting) this.shakeAmount = Math.max(this.shakeAmount, 0.14);
    if (diag.stalled) this.shakeAmount = Math.max(this.shakeAmount, 0.1);
    this.shakeAmount = Math.max(0, this.shakeAmount - dt * 1.9);
    this.updateCamera(dt, false);

    const speedNorm = (f.speed - 18) / (wing.maxSpeed - 18);
    this.audio.updateFlight(speedNorm, f.roll, this.inThermal, diag.boosting, true);
  }

  private syncGliderMesh(): void {
    this.gliderRig.root.position.copyFrom(this.pos);
    const f = this.flight;
    const q = Quaternion.RotationYawPitchRoll(f.yaw, -f.pitch, f.roll);
    this.gliderRig.root.rotationQuaternion = q;
  }

  private updateCamera(dt: number, crashed: boolean): void {
    const f = this.flight;
    const wing = this.getWingProfile();
    const frame = this.camFrame;
    frame.dt = dt;
    frame.mode = this.cameraMode;
    frame.crashed = crashed;
    frame.gliderPos.copyFrom(this.pos);
    frame.yaw = f.yaw;
    frame.pitch = f.pitch;
    frame.roll = f.roll;
    frame.velocity.copyFrom(this.velocity);
    frame.speed = f.speed;
    frame.cruiseSpeed = wing.cruiseSpeed;
    frame.maxSpeed = wing.maxSpeed;
    frame.shake = this.shakeAmount;
    const controls = this.flightInput.controls;
    frame.lookDX = crashed ? 0 : controls.lookDX;
    frame.lookDY = crashed ? 0 : controls.lookDY;
    frame.freelookActive = controls.freelookActive && !crashed;
    this.flightCamera.update(frame);

    this.gliderRig.root.setEnabled(this.cameraMode !== 'wing' || crashed);
  }

  private updateAtmosphere(dt: number): void {
    const atm = getBlendedAtmosphere(this.pos.x, this.pos.z);
    const blend = Math.min(1, dt * 1.4);

    const sunAngle = (this.timeOfDay - 0.25) * Math.PI * 2;
    const rawElev = Math.sin(sunAngle);
    const sunAz = 0.58 + Math.cos(sunAngle) * 0.72;
    const lightElev = rawElev >= -0.05 ? Math.max(0.08, rawElev) : Math.max(0.24, -rawElev * 0.78);
    this.sunDir.set(Math.sin(sunAz) * Math.cos(lightElev * 1.15), lightElev, Math.cos(sunAz) * Math.cos(lightElev * 1.15)).normalize();
    this.sun.direction.set(-this.sunDir.x, -this.sunDir.y, -this.sunDir.z);

    const skySunDir = this.scratchSkySunDir
      .set(Math.sin(sunAz) * 0.92, rawElev * 0.88, Math.cos(sunAz) * 0.92)
      .normalize();

    const nightTarget = 1 - smoothstep(-0.18, 0.16, rawElev);
    const sunsetFactor = (1 - smoothstep(0.0, 0.34, Math.abs(rawElev))) * (1 - nightTarget * 0.45);
    this.curNightAmount += (nightTarget - this.curNightAmount) * Math.min(1, dt * 2);

    const lerpC = (cur: Color3, arr: [number, number, number]) => lerpToward(cur, arr, blend);

    const targetTop = mix3(atm.skyTop, NIGHT_TOP, this.curNightAmount);
    const targetHor = mix3(mix3(atm.skyHorizon, DUSK_HORIZON, sunsetFactor * 0.64), NIGHT_HORIZON, this.curNightAmount);
    const targetFog = mix3(mix3(atm.fogColor, DUSK_HORIZON, sunsetFactor * 0.35), NIGHT_FOG, this.curNightAmount);
    const targetSun = mix3(mix3(atm.sunColor, DUSK_SUN, sunsetFactor * 0.68), NIGHT_LIGHT, this.curNightAmount);
    const targetAmb = mix3(atm.ambientColor, NIGHT_AMBIENT, this.curNightAmount * 0.88);

    lerpC(this.curSkyTop, targetTop);
    lerpC(this.curSkyHorizon, targetHor);
    lerpC(this.curFog, targetFog);
    lerpC(this.curSun, targetSun);
    lerpC(this.curAmbient, targetAmb);
    lerpC(this.curWater, atm.waterColor);

    this.scene.fogColor.copyFrom(this.curFog);
    this.scene.clearColor.set(this.curFog.r, this.curFog.g, this.curFog.b, 1);
    this.scene.fogDensity += (atm.fogDensity * FOG_SCALE - this.scene.fogDensity) * blend;

    this.sun.diffuse.copyFrom(this.curSun);
    this.sun.intensity = 1.62 - this.curNightAmount * 0.92;
    this.hemi.diffuse.copyFrom(this.curAmbient);
    this.hemi.intensity = 0.86 - this.curNightAmount * 0.34;

    // Keep the shadow frustum centred on the player and refresh the PCF uniforms.
    // (getViewMatrix follows sun.direction; position only anchors the ortho box.)
    if (this.shadowGen) {
      const back = 560;
      this.sun.position.set(
        this.pos.x - this.sun.direction.x * back,
        this.pos.y - this.sun.direction.y * back,
        this.pos.z - this.sun.direction.z * back,
      );
      const sm = this.shadowGen.getShadowMap();
      if (sm) {
        if (!this.shadowPackedResolved) {
          const internalTex = (sm as unknown as { _texture?: { type?: number } })._texture;
          if (internalTex && typeof internalTex.type === 'number') {
            // TEXTURETYPE_UNSIGNED_BYTE (0) means the depth is RGBA-packed in the map
            this.shadowPacked = internalTex.type === 0 ? 1 : 0;
            this.shadowPackedResolved = true;
          }
        }
        const minZ = this.sun.getDepthMinZ(this.camera);
        this.shadowDepthValues.set(minZ, minZ + this.sun.getDepthMaxZ(this.camera));
        const strength = 1 - this.curNightAmount * 0.88;
        const matrix = this.shadowGen.getTransformMatrix();
        const bias = this.shadowGen.bias;
        const texel = 1 / this.shadowMapSize;
        const packed = this.shadowPacked === 1;
        for (const mat of [this.terrainMat, ...this.naturalMats, ...this.landmarkShaderMats]) {
          updateShadowUniforms(mat, matrix, this.shadowDepthValues, bias, texel, packed, strength);
        }
      }
    }

    this.skyDomeMat.setColor3('uZenithColor', this.curSkyTop);
    this.skyDomeMat.setColor3('uHorizonColor', this.curSkyHorizon);
    this.scratchGroundTint.set(this.curFog.r * 0.82, this.curFog.g * 0.82, this.curFog.b * 0.82);
    this.skyDomeMat.setColor3('uGroundColor', this.scratchGroundTint);
    this.skyDomeMat.setColor3('uSunColor', this.curSun);
    this.skyDomeMat.setVector3('uSunDir', skySunDir);
    this.skyDomeMat.setFloat('uNightAmount', this.curNightAmount);
    this.skyDomeMat.setFloat('uTime', this.worldTime);

    this.terrainMat.setVector3('uCamPos', this.camera.position);
    this.terrainMat.setVector3('uSunDir', this.sunDir);
    this.terrainMat.setColor3('uSunColor', this.curSun);
    this.terrainMat.setColor3('uAmbientColor', this.curAmbient);
    this.terrainMat.setColor3('uFogColor', this.curFog);
    this.terrainMat.setColor3('uHorizonColor', this.curSkyHorizon);
    this.terrainMat.setFloat('uFogDensity', this.scene.fogDensity);
    this.terrainMat.setFloat('uNightAmount', this.curNightAmount);
    this.terrainMat.setFloat('uTime', this.worldTime);
    this.terrainMat.setFloat('uLavaGlow', atm.primary === 'caldera' ? 1.0 : 0.16);

    // Keep all botanical foliage, bark, ferns, and boulders synced pixel-for-pixel with terrain lighting & valley mist!
    for (const mat of [...this.naturalMats, ...this.landmarkShaderMats]) {
      mat.setVector3('uCamPos', this.camera.position);
      mat.setVector3('uSunDir', this.sunDir);
      mat.setColor3('uSunColor', this.curSun);
      mat.setColor3('uAmbientColor', this.curAmbient);
      mat.setColor3('uFogColor', this.curFog);
      mat.setColor3('uHorizonColor', this.curSkyHorizon);
      mat.setFloat('uFogDensity', this.scene.fogDensity);
      mat.setFloat('uNightAmount', this.curNightAmount);
      mat.setFloat('uTime', this.worldTime);
    }

    this.scratchDeepWater.set(this.curWater.r * 0.52, this.curWater.g * 0.62, this.curWater.b * 0.72);
    this.scratchShallowWater.set(
      Math.min(1, this.curWater.r * 1.45),
      Math.min(1, this.curWater.g * 1.32),
      Math.min(1, this.curWater.b * 1.2),
    );
    this.waterMat.setVector3('uCamPos', this.camera.position);
    this.waterMat.setVector3('uSunDir', this.sunDir);
    this.waterMat.setColor3('uSunColor', this.curSun);
    this.waterMat.setColor3('uWaterDeep', this.scratchDeepWater);
    this.waterMat.setColor3('uWaterShallow', this.scratchShallowWater);
    this.waterMat.setColor3('uHorizonColor', this.curSkyHorizon);
    this.waterMat.setColor3('uZenithColor', this.curSkyTop);
    this.waterMat.setColor3('uFogColor', this.curFog);
    this.waterMat.setFloat('uFogDensity', this.scene.fogDensity);
    this.waterMat.setFloat('uTime', this.worldTime);

    this.scratchShadowCol.set(
      this.curAmbient.r * 0.9,
      this.curAmbient.g * 0.94,
      Math.min(1, this.curAmbient.b * 1.04),
    );
    this.cloudMat.setVector3('uCamPos', this.camera.position);
    this.cloudMat.setVector3('uSunDir', this.sunDir);
    this.cloudMat.setColor3('uSunColor', this.curSun);
    this.cloudMat.setColor3('uShadowColor', this.scratchShadowCol);
    this.cloudMat.setColor3('uFogColor', this.curFog);
    this.cloudMat.setFloat('uFogDensity', this.scene.fogDensity);

    if (this.airParticles && this.lastParticleBiome !== atm.primary) {
      // Particle tint only changes when the biome does — do not rebuild Color4s every frame.
      this.lastParticleBiome = atm.primary;
      if (atm.primary === 'archipelago') {
        this.airParticles.color1 = new Color4(1.0, 0.72, 0.82, 0.8);
        this.airParticles.color2 = new Color4(1.0, 0.88, 0.93, 0.58);
      } else if (atm.primary === 'autumn') {
        this.airParticles.color1 = new Color4(0.92, 0.52, 0.18, 0.78);
        this.airParticles.color2 = new Color4(0.96, 0.74, 0.3, 0.55);
      } else if (atm.primary === 'caldera') {
        this.airParticles.color1 = new Color4(1.0, 0.48, 0.16, 0.88);
        this.airParticles.color2 = new Color4(1.0, 0.76, 0.28, 0.65);
      } else if (atm.primary === 'glacier') {
        this.airParticles.color1 = new Color4(0.92, 0.97, 1.0, 0.8);
        this.airParticles.color2 = new Color4(0.8, 0.92, 1.0, 0.52);
      } else if (atm.primary === 'redwood' || atm.primary === 'karst') {
        this.airParticles.color1 = new Color4(0.88, 0.96, 0.9, 0.42);
        this.airParticles.color2 = new Color4(1.0, 0.98, 0.9, 0.3);
      } else {
        this.airParticles.color1 = new Color4(1.0, 0.95, 0.78, 0.58);
        this.airParticles.color2 = new Color4(1.0, 1.0, 1.0, 0.38);
      }
    }

    this.water.position.x = this.pos.x;
    this.water.position.z = this.pos.z;

    for (let i = 0; i < this.cloudClusters.length; i++) {
      const c = this.cloudClusters[i];
      if (c.position.x - this.pos.x < -1050) c.position.x += 2100;
      if (c.position.x - this.pos.x > 1050) c.position.x -= 2100;
      if (c.position.z - this.pos.z < -1050) c.position.z += 2100;
      if (c.position.z - this.pos.z > 1050) c.position.z -= 2100;
      c.position.x += dt * 4.5;
    }
  }

  private animateWorldProps(dt: number): void {
    for (const cell of this.streamedCells.values()) {
      for (const th of cell.thermals) {
        for (let r = 0; r < th.rings.length; r++) {
          const m = th.rings[r];
          m.position.y += dt * 20;
          if (m.position.y > th.height) m.position.y -= th.height;
          m.rotation.y += dt * 1.1;
        }
      }
    }
  }

  private emitHud(): void {
    const groundY = Math.max(WATER_LEVEL, sampleHeight(this.pos.x, this.pos.z));
    const heading = ((Math.round((this.flight.yaw * 180) / Math.PI) % 360) + 360) % 360;

    this.onHud({
      mode: this.mode,
      speedKmh: Math.round(this.flight.speed * 3.6),
      altitude: Math.round(this.pos.y),
      agl: Math.max(0, Math.round(this.pos.y - groundY)),
      boost: Math.round(this.flight.boost),
      stalled: this.mode === 'playing' && this.flight.lift < 0.75,
      invertY: this.flightInput.isInvertedY,
      tucked: this.flight.tuck > 0.5,
      braking: this.flight.brake > 0.5,
      headingDeg: heading,
      inThermal: this.inThermal,
      skimming: this.skimming,
      cameraMode: this.cameraMode,
      muted: this.audio.isMuted,
      activeWing: this.activeWing,
      timeOfDayLabel: getTimeOfDayLabel(this.timeOfDay),
      crashReason: this.crashReason,
      pointerLocked: this.pointerLocked,
      contextLost: this.glContextLost,
    });
  }

  public dispose(): void {
    this.disposed = true;
    window.removeEventListener('resize', this.boundResize);
    window.removeEventListener('keydown', this.boundKeyDown);
    document.removeEventListener('pointerlockchange', this.boundPointerLockChange);
    this.canvas.removeEventListener('webglcontextlost', this.boundContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.boundContextRestored);
    this.flightInput.dispose();

    this.clearTrails();
    for (const tpl of this.treeTemplates.values()) {
      tpl.trunk?.dispose();
      tpl.foliage?.dispose();
    }
    for (const tpl of this.blossomTemplates.values()) {
      tpl.trunk?.dispose();
      tpl.foliage?.dispose();
    }
    for (const m of this.boulderTemplates.values()) m.dispose();
    this.fernTemplate.dispose();
    this.botanicalTex.dispose();
    for (const mat of this.naturalMats) mat.dispose();
    for (const mats of this.landmarkMats.values()) mats.dispose();
    this.airParticles?.dispose();
    this.airParticleTexture?.dispose();
    this.gliderRig.dispose();
    this.postPipeline?.dispose();
    this.shadowGen?.dispose();
    this.joltWorld.dispose();
    this.audio.dispose();
    this.scene.dispose();
    this.engine.dispose();
  }
}

export { getLocationInCell };
