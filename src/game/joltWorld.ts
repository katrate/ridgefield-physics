import JoltFactory from 'jolt-physics/wasm-compat';
import { sampleHeight, WATER_LEVEL } from './biomes';

type JoltModule = Awaited<ReturnType<typeof JoltFactory>>;
type BodyID = InstanceType<JoltModule['BodyID']>;

const LAYER_STATIC = 0;
const LAYER_MOVING = 1;
const NUM_OBJECT_LAYERS = 2;

const HEIGHTFIELD_SAMPLES = 64;
const HEIGHTFIELD_STEP = 5.0; // 63 * 5 = 315m collision patch around glider
const HEIGHTFIELD_HALF = ((HEIGHTFIELD_SAMPLES - 1) * HEIGHTFIELD_STEP) * 0.5;

export interface StaticColliderSpec {
  id: string;
  x: number;
  y: number;
  z: number;
  hx: number;
  hy: number;
  hz: number;
  rotY?: number;
}

// StaticColliderSpec with the Y-rotation precomputed for per-frame collision scans.
interface RotatedColliderSpec extends StaticColliderSpec {
  cos: number;
  sin: number;
}

export interface DebrisState {
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  active: boolean;
}

export interface GliderPose {
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  vx: number;
  vy: number;
  vz: number;
}

export interface CollisionCheckResult {
  collided: boolean;
  hitName: string;
  normalX: number;
  normalY: number;
  normalZ: number;
  groundY: number;
}

export class JoltTerrainWorld {
  private jolt: JoltModule | null = null;
  private joltInterface: InstanceType<JoltModule['JoltInterface']> | null = null;
  private physicsSystem: InstanceType<JoltModule['PhysicsSystem']> | null = null;
  private bodyInterface: InstanceType<JoltModule['BodyInterface']> | null = null;

  private terrainBodyId: BodyID | null = null;
  private patchCenterX = Number.POSITIVE_INFINITY;
  private patchCenterZ = Number.POSITIVE_INFINITY;

  private gliderBodyId: BodyID | null = null;
  private staticColliders = new Map<string, BodyID>();
  private staticSpecs: RotatedColliderSpec[] = [];

  private debrisBodyIds: BodyID[] = [];
  private ready = false;
  private crashed = false;

  public get isReady(): boolean {
    return this.ready;
  }

  // IMPORTANT: Emscripten returns a shared temporary BodyID pointer from CreateAndAddBody().
  // Always clone it by value via GetIndexAndSequenceNumber() so each body keeps its own unique handle!
  private createOwnedBodyId(
    bodySettings: InstanceType<JoltModule['BodyCreationSettings']>,
    activation: number,
  ): BodyID | null {
    const jolt = this.jolt;
    const bodyInterface = this.bodyInterface;
    if (!jolt || !bodyInterface) return null;
    const temp = bodyInterface.CreateAndAddBody(bodySettings, activation);
    const raw = temp.GetIndexAndSequenceNumber();
    if (raw === 0xffffffff) return null;
    return new jolt.BodyID(raw);
  }

  private safeRemoveAndDestroy(id: BodyID | null): void {
    const jolt = this.jolt;
    const bodyInterface = this.bodyInterface;
    if (!jolt || !bodyInterface || !id) return;
    try {
      if (bodyInterface.IsAdded(id)) {
        bodyInterface.RemoveBody(id);
        bodyInterface.DestroyBody(id);
      }
    } catch {
      // Safeguard against duplicate removal
    }
    try {
      jolt.destroy(id);
    } catch {
      // Ignore already freed handle
    }
  }

  public async init(): Promise<void> {
    if (this.ready) return;
    const jolt = await JoltFactory();
    this.jolt = jolt;

    const settings = new jolt.JoltSettings();
    settings.mMaxBodies = 1024;
    settings.mMaxBodyPairs = 1024;
    settings.mMaxContactConstraints = 1024;

    const objectFilter = new jolt.ObjectLayerPairFilterTable(NUM_OBJECT_LAYERS);
    objectFilter.EnableCollision(LAYER_STATIC, LAYER_MOVING);
    objectFilter.EnableCollision(LAYER_MOVING, LAYER_MOVING);

    const bpStatic = new jolt.BroadPhaseLayer(LAYER_STATIC);
    const bpMoving = new jolt.BroadPhaseLayer(LAYER_MOVING);
    const bpInterface = new jolt.BroadPhaseLayerInterfaceTable(NUM_OBJECT_LAYERS, 2);
    bpInterface.MapObjectToBroadPhaseLayer(LAYER_STATIC, bpStatic);
    bpInterface.MapObjectToBroadPhaseLayer(LAYER_MOVING, bpMoving);

    const objVsBp = new jolt.ObjectVsBroadPhaseLayerFilterTable(
      bpInterface,
      2,
      objectFilter,
      NUM_OBJECT_LAYERS,
    );

    settings.mBroadPhaseLayerInterface = bpInterface;
    settings.mObjectLayerPairFilter = objectFilter;
    settings.mObjectVsBroadPhaseLayerFilter = objVsBp;

    const joltInterface = new jolt.JoltInterface(settings);
    this.joltInterface = joltInterface;
    this.physicsSystem = joltInterface.GetPhysicsSystem();
    this.bodyInterface = this.physicsSystem.GetBodyInterface();

    const gravity = new jolt.Vec3(0, -18.5, 0);
    this.physicsSystem.SetGravity(gravity);
    jolt.destroy(gravity);

    jolt.destroy(bpStatic);
    jolt.destroy(bpMoving);
    jolt.destroy(settings);

    // Create glider rigid body as Dynamic first so mass/inertia are computed validly,
    // then switch to Kinematic while flying under aerodynamic control.
    const halfExtents = new jolt.Vec3(1.9, 0.35, 1.0);
    const gliderShapeSettings = new jolt.BoxShapeSettings(halfExtents, 0.05);
    const gliderShapeResult = gliderShapeSettings.Create();
    const gliderShape = gliderShapeResult.Get();

    const pos = new jolt.RVec3(0, 86, 0);
    const rot = new jolt.Quat(0, 0, 0, 1);
    const bodySettings = new jolt.BodyCreationSettings(
      gliderShape,
      pos,
      rot,
      jolt.EMotionType_Dynamic,
      LAYER_MOVING,
    );
    bodySettings.mFriction = 0.48;
    bodySettings.mRestitution = 0.32;
    bodySettings.mLinearDamping = 0.18;
    bodySettings.mAngularDamping = 0.28;

    this.gliderBodyId = this.createOwnedBodyId(bodySettings, jolt.EActivation_Activate);
    if (this.gliderBodyId) {
      this.bodyInterface.SetMotionType(
        this.gliderBodyId,
        jolt.EMotionType_Kinematic,
        jolt.EActivation_DontActivate,
      );
    }

    jolt.destroy(halfExtents);
    jolt.destroy(pos);
    jolt.destroy(rot);
    jolt.destroy(bodySettings);
    jolt.destroy(gliderShapeSettings);

    this.rebuildTerrainPatch(0, 0);
    this.ready = true;
  }

  public rebuildTerrainPatch(centerX: number, centerZ: number): void {
    const jolt = this.jolt;
    const bodyInterface = this.bodyInterface;
    if (!jolt || !bodyInterface) return;

    const snap = HEIGHTFIELD_STEP * 4;
    const cx = Math.round(centerX / snap) * snap;
    const cz = Math.round(centerZ / snap) * snap;

    if (
      this.terrainBodyId &&
      Math.hypot(cx - this.patchCenterX, cz - this.patchCenterZ) < 60
    ) {
      return;
    }

    this.patchCenterX = cx;
    this.patchCenterZ = cz;

    const originX = cx - HEIGHTFIELD_HALF;
    const originZ = cz - HEIGHTFIELD_HALF;

    const samples = new Float32Array(HEIGHTFIELD_SAMPLES * HEIGHTFIELD_SAMPLES);
    let idx = 0;
    for (let z = 0; z < HEIGHTFIELD_SAMPLES; z++) {
      const wz = originZ + z * HEIGHTFIELD_STEP;
      for (let x = 0; x < HEIGHTFIELD_SAMPLES; x++) {
        const wx = originX + x * HEIGHTFIELD_STEP;
        samples[idx++] = Math.max(WATER_LEVEL - 2, sampleHeight(wx, wz));
      }
    }

    const hfSettings = new jolt.HeightFieldShapeSettings();
    hfSettings.mSampleCount = HEIGHTFIELD_SAMPLES;
    hfSettings.mBlockSize = 2;
    hfSettings.mBitsPerSample = 8;

    const offset = new jolt.Vec3(originX, 0, originZ);
    const scale = new jolt.Vec3(HEIGHTFIELD_STEP, 1.0, HEIGHTFIELD_STEP);
    hfSettings.mOffset = offset;
    hfSettings.mScale = scale;

    const total = samples.length;
    hfSettings.mHeightSamples.resize(total);
    const ptr = jolt.getPointer(hfSettings.mHeightSamples.data());
    jolt.HEAPF32.set(samples, ptr >> 2);

    const shapeResult = hfSettings.Create();
    if (!shapeResult.HasError()) {
      const shape = shapeResult.Get();

      if (this.terrainBodyId) {
        this.safeRemoveAndDestroy(this.terrainBodyId);
        this.terrainBodyId = null;
      }

      const pos = new jolt.RVec3(0, 0, 0);
      const rot = new jolt.Quat(0, 0, 0, 1);
      const bodySettings = new jolt.BodyCreationSettings(
        shape,
        pos,
        rot,
        jolt.EMotionType_Static,
        LAYER_STATIC,
      );
      bodySettings.mFriction = 0.65;
      bodySettings.mRestitution = 0.28;

      this.terrainBodyId = this.createOwnedBodyId(bodySettings, jolt.EActivation_DontActivate);

      jolt.destroy(pos);
      jolt.destroy(rot);
      jolt.destroy(bodySettings);
    }

    jolt.destroy(offset);
    jolt.destroy(scale);
    jolt.destroy(hfSettings);
  }

  public addStaticCollider(spec: StaticColliderSpec): void {
    const jolt = this.jolt;
    const bodyInterface = this.bodyInterface;
    if (!jolt || !bodyInterface || this.staticColliders.has(spec.id)) return;

    const half = new jolt.Vec3(spec.hx, spec.hy, spec.hz);
    const shapeSettings = new jolt.BoxShapeSettings(half, 0.05);
    const res = shapeSettings.Create();
    if (!res.HasError()) {
      const shape = res.Get();
      const pos = new jolt.RVec3(spec.x, spec.y, spec.z);
      const ry = (spec.rotY ?? 0) * 0.5;
      const rot = new jolt.Quat(0, Math.sin(ry), 0, Math.cos(ry));
      const bSettings = new jolt.BodyCreationSettings(
        shape,
        pos,
        rot,
        jolt.EMotionType_Static,
        LAYER_STATIC,
      );
      bSettings.mFriction = 0.55;
      bSettings.mRestitution = 0.3;
      const id = this.createOwnedBodyId(bSettings, jolt.EActivation_DontActivate);
      if (id) {
        this.staticColliders.set(spec.id, id);
        // Precompute the rotation used by checkFlightCollision's per-frame scan.
        const yaw = -(spec.rotY ?? 0);
        this.staticSpecs.push({ ...spec, cos: Math.cos(yaw), sin: Math.sin(yaw) });
      }
      jolt.destroy(pos);
      jolt.destroy(rot);
      jolt.destroy(bSettings);
    }
    jolt.destroy(half);
    jolt.destroy(shapeSettings);
  }

  public removeStaticCollidersByPrefix(prefix: string): void {
    const bodyInterface = this.bodyInterface;
    if (!bodyInterface) return;

    for (const [key, id] of this.staticColliders.entries()) {
      if (key.startsWith(prefix)) {
        this.safeRemoveAndDestroy(id);
        this.staticColliders.delete(key);
      }
    }
    this.staticSpecs = this.staticSpecs.filter((s) => !s.id.startsWith(prefix));
  }

  public syncGliderKinematic(
    x: number,
    y: number,
    z: number,
    qx: number,
    qy: number,
    qz: number,
    qw: number,
  ): void {
    const jolt = this.jolt;
    const bodyInterface = this.bodyInterface;
    if (!jolt || !bodyInterface || !this.gliderBodyId || this.crashed) return;
    if (!bodyInterface.IsAdded(this.gliderBodyId)) return;

    const pos = new jolt.RVec3(x, y, z);
    const rot = new jolt.Quat(qx, qy, qz, qw);
    bodyInterface.SetPositionAndRotation(this.gliderBodyId, pos, rot, jolt.EActivation_Activate);
    jolt.destroy(pos);
    jolt.destroy(rot);
  }

  public resetGlider(x: number, y: number, z: number): void {
    const jolt = this.jolt;
    const bodyInterface = this.bodyInterface;
    this.crashed = false;
    this.clearDebris();
    if (!jolt || !bodyInterface || !this.gliderBodyId) return;
    if (!bodyInterface.IsAdded(this.gliderBodyId)) return;

    bodyInterface.SetMotionType(
      this.gliderBodyId,
      jolt.EMotionType_Kinematic,
      jolt.EActivation_Activate,
    );
    const pos = new jolt.RVec3(x, y, z);
    const rot = new jolt.Quat(0, 0, 0, 1);
    const zero = new jolt.Vec3(0, 0, 0);
    bodyInterface.SetPositionAndRotation(this.gliderBodyId, pos, rot, jolt.EActivation_Activate);
    bodyInterface.SetLinearVelocity(this.gliderBodyId, zero);
    bodyInterface.SetAngularVelocity(this.gliderBodyId, zero);
    jolt.destroy(pos);
    jolt.destroy(rot);
    jolt.destroy(zero);

    this.rebuildTerrainPatch(x, z);
  }

  // Exact collision test against terrain heightfield + registered Jolt landmark boxes
  public checkFlightCollision(
    x: number,
    y: number,
    z: number,
    radius = 1.45,
  ): CollisionCheckResult {
    const rawGround = sampleHeight(x, z);
    const groundY = Math.max(WATER_LEVEL, rawGround);

    if (y - radius <= groundY) {
      const hx = sampleHeight(x + 2, z);
      const hz = sampleHeight(x, z + 2);
      const nx = rawGround - hx;
      const ny = 2;
      const nz = rawGround - hz;
      const len = Math.hypot(nx, ny, nz) || 1;
      return {
        collided: true,
        hitName: rawGround < WATER_LEVEL ? 'Water surface' : 'Terrain ridge',
        normalX: nx / len,
        normalY: ny / len,
        normalZ: nz / len,
        groundY,
      };
    }

    for (let i = 0; i < this.staticSpecs.length; i++) {
      const s = this.staticSpecs[i];
      const dx = x - s.x;
      const dy = y - s.y;
      const dz = z - s.z;
      const cos = s.cos;
      const sin = s.sin;
      const lx = dx * cos - dz * sin;
      const lz = dx * sin + dz * cos;
      if (
        Math.abs(lx) < s.hx + radius * 0.72 &&
        Math.abs(dy) < s.hy + radius * 0.65 &&
        Math.abs(lz) < s.hz + radius * 0.72
      ) {
        return {
          collided: true,
          hitName: 'Stone structure',
          normalX: dx === 0 && dz === 0 ? 0 : dx / (Math.hypot(dx, dy, dz) || 1),
          normalY: 0.35,
          normalZ: dx === 0 && dz === 0 ? -1 : dz / (Math.hypot(dx, dy, dz) || 1),
          groundY,
        };
      }
    }

    return {
      collided: false,
      hitName: '',
      normalX: 0,
      normalY: 1,
      normalZ: 0,
      groundY,
    };
  }

  public triggerCrash(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    nx: number,
    ny: number,
    nz: number,
  ): void {
    const jolt = this.jolt;
    const bodyInterface = this.bodyInterface;
    if (!jolt || !bodyInterface || !this.gliderBodyId || this.crashed) return;

    this.crashed = true;
    this.rebuildTerrainPatch(x, z);

    const dot = vx * nx + vy * ny + vz * nz;
    const rx = (vx - 1.55 * dot * nx) * 0.55;
    const ry = Math.max(4, (vy - 1.55 * dot * ny) * 0.52);
    const rz = (vz - 1.55 * dot * nz) * 0.55;

    const pos = new jolt.RVec3(x + nx * 1.4, Math.max(y + 1.2, sampleHeight(x, z) + 1.4), z + nz * 1.4);
    bodyInterface.SetPosition(this.gliderBodyId, pos, jolt.EActivation_Activate);
    bodyInterface.SetMotionType(
      this.gliderBodyId,
      jolt.EMotionType_Dynamic,
      jolt.EActivation_Activate,
    );

    const vel = new jolt.Vec3(rx, ry, rz);
    const ang = new jolt.Vec3(
      (Math.random() - 0.5) * 9,
      (Math.random() - 0.5) * 7,
      (Math.random() - 0.5) * 11,
    );
    bodyInterface.SetLinearVelocity(this.gliderBodyId, vel);
    bodyInterface.SetAngularVelocity(this.gliderBodyId, ang);

    jolt.destroy(pos);
    jolt.destroy(vel);
    jolt.destroy(ang);

    this.clearDebris();
    const dHalf = new jolt.Vec3(0.45, 0.16, 0.65);
    const dShapeSettings = new jolt.BoxShapeSettings(dHalf, 0.04);
    const dShapeRes = dShapeSettings.Create();
    if (!dShapeRes.HasError()) {
      const dShape = dShapeRes.Get();
      for (let i = 0; i < 12; i++) {
        const dp = new jolt.RVec3(
          x + (Math.random() - 0.5) * 3.0,
          Math.max(y + 1.5, sampleHeight(x, z) + 2.0) + Math.random() * 1.5,
          z + (Math.random() - 0.5) * 3.0,
        );
        const dr = new jolt.Quat(0, 0, 0, 1);
        const bs = new jolt.BodyCreationSettings(
          dShape,
          dp,
          dr,
          jolt.EMotionType_Dynamic,
          LAYER_MOVING,
        );
        bs.mRestitution = 0.42;
        bs.mFriction = 0.5;
        const id = this.createOwnedBodyId(bs, jolt.EActivation_Activate);
        if (id) {
          const dv = new jolt.Vec3(
            rx * 0.8 + (Math.random() - 0.5) * 18,
            ry * 0.7 + 4 + Math.random() * 11,
            rz * 0.8 + (Math.random() - 0.5) * 18,
          );
          const da = new jolt.Vec3(
            (Math.random() - 0.5) * 14,
            (Math.random() - 0.5) * 14,
            (Math.random() - 0.5) * 14,
          );
          bodyInterface.SetLinearVelocity(id, dv);
          bodyInterface.SetAngularVelocity(id, da);
          this.debrisBodyIds.push(id);
          jolt.destroy(dv);
          jolt.destroy(da);
        }
        jolt.destroy(dp);
        jolt.destroy(dr);
        jolt.destroy(bs);
      }
    }
    jolt.destroy(dHalf);
    jolt.destroy(dShapeSettings);
  }

  public step(dt: number): void {
    if (!this.ready || !this.joltInterface) return;
    const clamped = Math.min(Math.max(dt, 1 / 240), 1 / 24);
    this.joltInterface.Step(clamped, 1);
  }

  public getGliderPose(): GliderPose | null {
    const bodyInterface = this.bodyInterface;
    if (!bodyInterface || !this.gliderBodyId || !bodyInterface.IsAdded(this.gliderBodyId)) {
      return null;
    }
    const p = bodyInterface.GetPosition(this.gliderBodyId);
    const r = bodyInterface.GetRotation(this.gliderBodyId);
    const v = bodyInterface.GetLinearVelocity(this.gliderBodyId);
    return {
      x: p.GetX(),
      y: p.GetY(),
      z: p.GetZ(),
      qx: r.GetX(),
      qy: r.GetY(),
      qz: r.GetZ(),
      qw: r.GetW(),
      vx: v.GetX(),
      vy: v.GetY(),
      vz: v.GetZ(),
    };
  }

  public getDebrisStates(): DebrisState[] {
    const bodyInterface = this.bodyInterface;
    if (!bodyInterface) return [];
    const out: DebrisState[] = [];
    for (let i = 0; i < this.debrisBodyIds.length; i++) {
      const id = this.debrisBodyIds[i];
      if (!bodyInterface.IsAdded(id)) continue;
      const p = bodyInterface.GetPosition(id);
      const r = bodyInterface.GetRotation(id);
      out.push({
        x: p.GetX(),
        y: p.GetY(),
        z: p.GetZ(),
        qx: r.GetX(),
        qy: r.GetY(),
        qz: r.GetZ(),
        qw: r.GetW(),
        active: true,
      });
    }
    return out;
  }

  private clearDebris(): void {
    for (const id of this.debrisBodyIds) {
      this.safeRemoveAndDestroy(id);
    }
    this.debrisBodyIds = [];
  }

  public dispose(): void {
    this.clearDebris();
    this.safeRemoveAndDestroy(this.terrainBodyId);
    this.terrainBodyId = null;
    this.safeRemoveAndDestroy(this.gliderBodyId);
    this.gliderBodyId = null;
    for (const id of this.staticColliders.values()) {
      this.safeRemoveAndDestroy(id);
    }
    this.staticColliders.clear();
    this.staticSpecs = [];
    if (this.jolt && this.joltInterface) {
      this.jolt.destroy(this.joltInterface);
      this.joltInterface = null;
    }
    this.ready = false;
  }
}
