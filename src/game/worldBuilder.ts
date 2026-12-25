import {
  Color3,
  DynamicTexture,
  Mesh,
  MeshBuilder,
  Quaternion,
  Scene,
  ShaderMaterial,
  StandardMaterial,
  TransformNode,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import type { StaticColliderSpec } from './joltWorld';
import { createStoneMaterial } from './shaders';
import type { BiomeId, LocationDef, WingProfile } from './types';

function makeMat(
  scene: Scene,
  name: string,
  hex: string,
  roughness = 0.78,
  emissiveHex?: string,
  emissiveStrength = 1,
): StandardMaterial {
  const mat = new StandardMaterial(name, scene);
  mat.diffuseColor = Color3.FromHexString(hex);
  const spec = Math.max(0.02, (1 - roughness) * 0.24);
  mat.specularColor = new Color3(spec, spec, spec);
  mat.specularPower = 18 + (1 - roughness) * 48;
  if (emissiveHex) {
    mat.emissiveColor = Color3.FromHexString(emissiveHex).scale(emissiveStrength);
  }
  return mat;
}

export interface GliderRig {
  root: TransformNode;
  leftTip: TransformNode;
  rightTip: TransformNode;
  thrusterGlow: StandardMaterial;
  dispose: () => void;
}

export function buildGliderRig(scene: Scene, profile: WingProfile): GliderRig {
  const root = new TransformNode(`glider_${profile.id}`, scene);

  const hullMat = makeMat(scene, `hull_${profile.id}`, profile.color, 0.56);
  hullMat.ambientColor = new Color3(0.32, 0.36, 0.44);
  const trimMat = makeMat(scene, `trim_${profile.id}`, profile.trimColor, 0.48, profile.trimColor, 0.14);
  const canopyMat = makeMat(scene, `canopy_${profile.id}`, '#16202e', 0.22);
  canopyMat.specularColor = new Color3(0.65, 0.68, 0.72);
  canopyMat.specularPower = 84;

  const thrusterGlow = new StandardMaterial(`thruster_${profile.id}`, scene);
  thrusterGlow.diffuseColor = Color3.FromHexString(profile.trimColor);
  thrusterGlow.emissiveColor = Color3.FromHexString('#ffd08a');
  thrusterGlow.disableLighting = true;

  const halfSpan = profile.wingspan * 0.5;
  const sweep = profile.id === 'kestrel' ? -1.05 : profile.id === 'albatross' ? -0.28 : -0.62;
  const chord = profile.id === 'albatross' ? 0.96 : profile.id === 'kestrel' ? 1.32 : 1.12;

  const fuselage = MeshBuilder.CreateSphere(
    'fuselage',
    { diameterX: 0.62, diameterY: 0.48, diameterZ: 3.5, segments: 14 },
    scene,
  );
  fuselage.position.z = 0.22;
  fuselage.material = hullMat;
  fuselage.parent = root;

  const boom = MeshBuilder.CreateCylinder(
    'boom',
    { diameterTop: 0.14, diameterBottom: 0.36, height: 1.5, tessellation: 12 },
    scene,
  );
  boom.rotation.x = -Math.PI * 0.5;
  boom.position.z = -1.2;
  boom.material = hullMat;
  boom.parent = root;

  const canopy = MeshBuilder.CreateSphere(
    'canopy',
    { diameterX: 0.48, diameterY: 0.36, diameterZ: 1.4, segments: 12 },
    scene,
  );
  canopy.position.set(0, 0.16, 0.52);
  canopy.material = canopyMat;
  canopy.parent = root;

  const nose = MeshBuilder.CreateSphere(
    'nose',
    { diameterX: 0.36, diameterY: 0.26, diameterZ: 0.78, segments: 10 },
    scene,
  );
  nose.position.set(0, 0.0, 1.72);
  nose.material = trimMat;
  nose.parent = root;

  for (const side of [-1, 1]) {
    const innerSpan = halfSpan * 0.56;
    const outerSpan = halfSpan * 0.48;
    const sweepAngle = profile.id === 'kestrel' ? 0.38 : profile.id === 'albatross' ? 0.1 : 0.22;

    const innerWing = MeshBuilder.CreateBox(
      side < 0 ? 'wingIn_L' : 'wingIn_R',
      { width: innerSpan, height: 0.095, depth: chord },
      scene,
    );
    innerWing.position.set(side * (innerSpan * 0.5 + 0.16), 0.09, sweep * 0.28 + 0.12);
    innerWing.rotation.y = side * sweepAngle;
    innerWing.rotation.z = side * 0.055;
    innerWing.material = hullMat;
    innerWing.parent = root;

    const outerWing = MeshBuilder.CreateBox(
      side < 0 ? 'wingOut_L' : 'wingOut_R',
      { width: outerSpan, height: 0.075, depth: chord * 0.68 },
      scene,
    );
    outerWing.position.set(
      side * (innerSpan + outerSpan * 0.45 + 0.08),
      0.16,
      sweep * 0.76 - 0.04,
    );
    outerWing.rotation.y = side * (sweepAngle + 0.1);
    outerWing.rotation.z = side * 0.1;
    outerWing.material = hullMat;
    outerWing.parent = root;

    const stripe = MeshBuilder.CreateBox(
      side < 0 ? 'stripe_L' : 'stripe_R',
      { width: halfSpan * 0.96, height: 0.1, depth: 0.17 },
      scene,
    );
    stripe.position.set(side * (halfSpan * 0.49 + 0.14), 0.125, sweep * 0.45 + chord * 0.35);
    stripe.rotation.y = side * (sweepAngle + 0.04);
    stripe.rotation.z = side * 0.07;
    stripe.material = trimMat;
    stripe.parent = root;

    const winglet = MeshBuilder.CreateBox(
      side < 0 ? 'winglet_L' : 'winglet_R',
      { width: 0.07, height: profile.id === 'kestrel' ? 0.64 : 0.48, depth: 0.52 },
      scene,
    );
    winglet.position.set(
      side * (halfSpan + 0.02),
      0.39,
      sweep - (profile.id === 'kestrel' ? 0.55 : 0.18),
    );
    winglet.rotation.z = side * -0.28;
    winglet.rotation.x = -0.2;
    winglet.material = trimMat;
    winglet.parent = root;
  }

  for (const side of [-1, 1]) {
    const tail = MeshBuilder.CreateBox(
      side < 0 ? 'tail_L' : 'tail_R',
      { width: 1.05, height: 0.055, depth: 0.44 },
      scene,
    );
    tail.position.set(side * 0.46, 0.34, -1.62);
    tail.rotation.z = side * 0.5;
    tail.rotation.y = side * 0.18;
    tail.material = hullMat;
    tail.parent = root;
  }

  const jet = MeshBuilder.CreateCylinder(
    'jet',
    { diameter: 0.3, diameterBottom: 0.16, height: 0.45, tessellation: 14 },
    scene,
  );
  jet.rotation.x = Math.PI * 0.5;
  jet.position.set(0, 0.02, -1.92);
  jet.material = thrusterGlow;
  jet.parent = root;

  const leftTip = new TransformNode('leftTip', scene);
  leftTip.position.set(-halfSpan - 0.08, 0.36, sweep - 0.25);
  leftTip.parent = root;

  const rightTip = new TransformNode('rightTip', scene);
  rightTip.position.set(halfSpan + 0.08, 0.36, sweep - 0.25);
  rightTip.parent = root;

  return {
    root,
    leftTip,
    rightTip,
    thrusterGlow,
    dispose: () => {
      root.dispose(false, true);
      hullMat.dispose();
      trimMat.dispose();
      canopyMat.dispose();
      thrusterGlow.dispose();
    },
  };
}

export interface BuiltLandmark {
  root: TransformNode;
  colliders: StaticColliderSpec[];
  /** Only set when this call created its own materials (no shared set was passed in). */
  disposeMaterials?: () => void;
}

/**
 * Dispose a streamed landmark instance when it leaves streaming range.
 *
 * Always passes `disposeMaterialAndTextures=false`: landmark meshes are styled with
 * the shared per-biome materials, and those materials carry the shared shadow map in
 * their texture set. Babylon's mesh disposal with the flag set would call
 * `material.dispose(false, true)`, which disposes `uShadowMap` — the single shadow
 * render target every shadow-sampling material in the world depends on. Once it is
 * gone, `ShaderMaterial.isReady()` stays false for terrain, foliage and landmarks
 * and the entire world silently stops rendering.
 *
 * Geometry and per-instance nodes are still released; the shared materials are
 * owned by the engine and disposed with it.
 */
export function disposeLandmarkInstance(root: TransformNode): void {
  root.dispose(false, false);
}

/**
 * Shared per-biome landmark materials. One set is created per biome and reused by
 * every landmark of that biome, so the world-space stone texture varies by location
 * instead of by mesh, and nothing is allocated per streamed cell.
 */
export interface LandmarkMaterials {
  /** Unhewn natural rock — spires, standing stones, monolith slabs. */
  stone: ShaderMaterial;
  /** Coursed masonry — arches, aqueducts, shrines, walls, tiered bodies. */
  masonry: ShaderMaterial;
  /** Dressed fine stone — trim, eaves, lintels, domes. */
  accent: ShaderMaterial;
  /** Emissive glow — lanterns, rune seams, heart crystals. */
  glow: StandardMaterial;
  dispose: () => void;
}

const STONE_COLORS: Record<BiomeId, { main: string; accent: string; glow: string }> = {
  redwood: { main: '#5d5a52', accent: '#424d3d', glow: '#ffd699' },
  autumn: { main: '#726658', accent: '#7c4c36', glow: '#ffcf82' },
  highlands: { main: '#8c897d', accent: '#5a6654', glow: '#ffe18c' },
  canyons: { main: '#9b5235', accent: '#b77f51', glow: '#ffd57e' },
  glacier: { main: '#8aa4b8', accent: '#cddae4', glow: '#9ee8ff' },
  caldera: { main: '#252126', accent: '#4a2c22', glow: '#ff7034' },
  archipelago: { main: '#bfb8af', accent: '#993732', glow: '#ffc2d1' },
  karst: { main: '#767c71', accent: '#455748', glow: '#d7ffdb' },
};

export function createLandmarkMaterials(scene: Scene, biome: BiomeId): LandmarkMaterials {
  const palette = STONE_COLORS[biome];
  const stone = createStoneMaterial(scene, `lm_rock_${biome}`, {
    albedo: palette.main,
    scale: 0.7,
    detail: 1,
    course: 0,
    roughness: 0.95,
  });
  const masonry = createStoneMaterial(scene, `lm_masonry_${biome}`, {
    albedo: palette.main,
    scale: 0.95,
    detail: 1,
    course: 1.0,
    roughness: 0.86,
  });
  const accent = createStoneMaterial(scene, `lm_accent_${biome}`, {
    albedo: palette.accent,
    scale: 1.5,
    detail: 0.7,
    course: 0,
    roughness: 0.6,
  });
  const glow = new StandardMaterial(`lm_glow_${biome}`, scene);
  glow.diffuseColor = Color3.FromHexString(palette.glow);
  glow.emissiveColor = Color3.FromHexString(palette.glow).scale(0.85);
  glow.disableLighting = true;
  return {
    stone,
    masonry,
    accent,
    glow,
    dispose: () => {
      stone.dispose();
      masonry.dispose();
      accent.dispose();
      glow.dispose();
    },
  };
}

export function buildLandmarkMesh(
  scene: Scene,
  loc: LocationDef,
  yaw: number,
  shared?: LandmarkMaterials,
): BuiltLandmark {
  const root = new TransformNode(`loc_${loc.id}`, scene);
  root.position.set(loc.x, loc.y, loc.z);
  root.rotation.y = yaw;

  const own = shared ?? createLandmarkMaterials(scene, loc.biome);
  const stoneMat = own.masonry;
  const roughMat = own.stone;
  const accentMat = own.accent;
  const glowMat = own.glow;

  const colliders: StaticColliderSpec[] = [];
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const addLocalBoxCollider = (suffix: string, lx: number, ly: number, lz: number, hx: number, hy: number, hz: number) => {
    colliders.push({
      id: `loc_${loc.id}_${suffix}`,
      x: loc.x + lx * cos + lz * sin,
      y: loc.y + ly,
      z: loc.z - lx * sin + lz * cos,
      hx,
      hy,
      hz,
      rotY: yaw,
    });
  };

  if (loc.kind === 'arch') {
    const segments = 15;
    const radiusX = 28;
    const radiusY = 34;
    for (let i = 0; i < segments; i++) {
      const t = (i / (segments - 1)) * Math.PI;
      const ax = Math.cos(t) * radiusX;
      const ay = Math.sin(t) * radiusY;
      const block = MeshBuilder.CreateBox(
        `arch_seg_${i}`,
        {
          width: i === Math.floor(segments / 2) ? 7.8 : 9.2,
          height: 6.8 + Math.abs(Math.cos(t)) * 3.2,
          depth: 9.5 + Math.abs(Math.cos(t)) * 3.5,
        },
        scene,
      );
      block.position.set(ax, ay + 4, 0);
      block.rotation.z = t - Math.PI * 0.5;
      block.material = stoneMat;
      block.parent = root;
    }
    for (const side of [-1, 1]) {
      const base = MeshBuilder.CreateCylinder(
        `arch_base_${side}`,
        { diameterTop: 12, diameterBottom: 19, height: 22, tessellation: 8 },
        scene,
      );
      base.position.set(side * radiusX, -2, 0);
      base.material = stoneMat;
      base.parent = root;
      addLocalBoxCollider(side < 0 ? 'l' : 'r', side * radiusX, 12, 0, 5.5, 22, 6);
    }
    addLocalBoxCollider('top', 0, radiusY + 4, 0, radiusX * 0.72, 4.2, 5.5);

    const lantern = MeshBuilder.CreateSphere('lantern', { diameter: 2.6, segments: 10 }, scene);
    lantern.position.set(0, radiusY - 1.5, 0);
    lantern.material = glowMat;
    lantern.parent = root;
  } else if (loc.kind === 'shrine') {
    for (const side of [-1, 1]) {
      const pillar = MeshBuilder.CreateCylinder(
        'pillar',
        { diameterTop: 3.1, diameterBottom: 4.1, height: 44, tessellation: 12 },
        scene,
      );
      pillar.position.set(side * 20, 18, 0);
      pillar.rotation.z = side * 0.04;
      pillar.material = accentMat;
      pillar.parent = root;
      addLocalBoxCollider(side < 0 ? 'pl' : 'pr', side * 20, 18, 0, 2.2, 22, 2.2);

      const plinth = MeshBuilder.CreateCylinder(
        'plinth',
        { diameter: 6.2, height: 8, tessellation: 10 },
        scene,
      );
      plinth.position.set(side * 20, -1, 0);
      plinth.material = stoneMat;
      plinth.parent = root;
    }
    for (let i = -3; i <= 3; i++) {
      const x = i * 8.2;
      const curveY = i * i * 0.42;
      const seg = MeshBuilder.CreateBox('topSeg', { width: 9.2, height: 2.8, depth: 5.4 }, scene);
      seg.position.set(x, 40.5 + curveY, 0);
      seg.rotation.z = i * 0.075;
      seg.material = i === -3 || i === 3 ? stoneMat : accentMat;
      seg.parent = root;
    }
    addLocalBoxCollider('tb', 0, 40.5, 0, 28, 2.2, 3);

    const nuki = MeshBuilder.CreateBox('nuki', { width: 46, height: 2.2, depth: 3.2 }, scene);
    nuki.position.set(0, 32, 0);
    nuki.material = accentMat;
    nuki.parent = root;

    const plaque = MeshBuilder.CreateBox('plaque', { width: 4.4, height: 7.5, depth: 1.8 }, scene);
    plaque.position.set(0, 36.2, 0);
    plaque.material = stoneMat;
    plaque.parent = root;

    const orb = MeshBuilder.CreateSphere('orb', { diameter: 2.2, segments: 10 }, scene);
    orb.position.set(0, 28, 0);
    orb.material = glowMat;
    orb.parent = root;
  } else if (loc.kind === 'aqueduct') {
    for (let i = -2; i <= 2; i++) {
      const pier = MeshBuilder.CreateBox(`pier_${i}`, { width: 6.2, height: 46, depth: 8.8 }, scene);
      pier.position.set(i * 22, 16, 0);
      pier.material = stoneMat;
      pier.parent = root;
      addLocalBoxCollider(`p${i}`, i * 22, 16, 0, 3.1, 23, 4.4);

      if (i < 2) {
        for (let s = 0; s < 5; s++) {
          const t = (s / 4) * Math.PI;
          const ax = i * 22 + 11 + Math.cos(t) * 8.5;
          const ay = 26 + Math.sin(t) * 8.2;
          const ab = MeshBuilder.CreateBox(`aq_a_${i}_${s}`, { width: 4.8, height: 3.2, depth: 8.4 }, scene);
          ab.position.set(ax, ay, 0);
          ab.rotation.z = t - Math.PI * 0.5;
          ab.material = stoneMat;
          ab.parent = root;
        }
        const lamp = MeshBuilder.CreateSphere(`aq_l_${i}`, { diameter: 1.9, segments: 8 }, scene);
        lamp.position.set(i * 22 + 11, 32, 0);
        lamp.material = glowMat;
        lamp.parent = root;
      }
    }
    const deck = MeshBuilder.CreateBox('deck', { width: 108, height: 6.2, depth: 9.8 }, scene);
    deck.position.set(0, 38, 0);
    deck.material = accentMat;
    deck.parent = root;
    addLocalBoxCollider('dk', 0, 38, 0, 54, 3.1, 4.9);
  } else if (loc.kind === 'spire') {
    const h = 72;
    const spire = MeshBuilder.CreateCylinder(
      'spire',
      { diameterTop: 2.4, diameterBottom: 15.5, height: h, tessellation: 8 },
      scene,
    );
    spire.position.set(0, h * 0.5 - 12, 0);
    spire.material = roughMat;
    spire.parent = root;
    addLocalBoxCollider('sp', 0, h * 0.5 - 12, 0, 5.5, h * 0.5, 5.5);

    const ring1 = MeshBuilder.CreateTorus('halo1', { diameter: 16, thickness: 0.9, tessellation: 24 }, scene);
    ring1.position.set(0, h - 20, 0);
    ring1.material = accentMat;
    ring1.parent = root;

    const tip = MeshBuilder.CreateSphere('tip', { diameter: 3.4, segments: 10 }, scene);
    tip.position.set(0, h - 10, 0);
    tip.material = glowMat;
    tip.parent = root;
  } else if (loc.kind === 'pagoda') {
    // Fantasy tiered pagoda: square bodies with flared pyramid eaves + glowing finial
    let py = -2;
    const tiers = 4;
    const baseW = 17;
    for (let t = 0; t < tiers; t++) {
      const bodyW = baseW - t * 3.4;
      const bodyH = 10.5 - t * 1.1;
      const body = MeshBuilder.CreateBox(`pg_body_${t}`, { width: bodyW, height: bodyH, depth: bodyW }, scene);
      body.position.set(0, py + bodyH / 2, 0);
      body.material = t % 2 === 0 ? stoneMat : accentMat;
      body.parent = root;
      py += bodyH;

      const roof = MeshBuilder.CreateCylinder(
        `pg_roof_${t}`,
        { diameterTop: bodyW * 0.34, diameterBottom: bodyW * 1.62, height: 5.2, tessellation: 4 },
        scene,
      );
      roof.rotation.y = Math.PI / 4;
      roof.position.set(0, py + 2.1, 0);
      roof.material = accentMat;
      roof.parent = root;
      py += 3.6;
    }
    addLocalBoxCollider('pg', 0, py * 0.4, 0, baseW * 0.5, py * 0.55, baseW * 0.5);

    const finial = MeshBuilder.CreateSphere('pg_finial', { diameter: 3.4, segments: 10 }, scene);
    finial.position.set(0, py + 2.6, 0);
    finial.material = glowMat;
    finial.parent = root;
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const lantern = MeshBuilder.CreateSphere(`pg_lantern_${i}`, { diameter: 2.1, segments: 8 }, scene);
      lantern.position.set(Math.cos(a) * (baseW * 0.72), 8.5, Math.sin(a) * (baseW * 0.72));
      lantern.material = glowMat;
      lantern.parent = root;
    }
  } else if (loc.kind === 'henge') {
    // Ring of rune-carved standing stones with lintels and a heart crystal
    const count = 7;
    const ringR = 23;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const sx = Math.cos(a) * ringR;
      const sz = Math.sin(a) * ringR;
      const h = 13.5;
      const stone = MeshBuilder.CreateBox(`hg_${i}`, { width: 7.4, height: h, depth: 4.6 }, scene);
      stone.position.set(sx, h / 2 - 2.4, sz);
      stone.rotation.y = -a + ((i * 53) % 7) * 0.03 - 0.09;
      stone.rotation.z = ((i * 37) % 5) * 0.02 - 0.04;
      stone.material = i % 3 === 0 ? accentMat : roughMat;
      stone.parent = root;
      addLocalBoxCollider(`hg${i}`, sx, h / 2 - 2.4, sz, 3.7, h / 2, 2.4);

      if (i % 2 === 0) {
        // lintel to the next stone in the ring
        const am = ((i + 0.5) / count) * Math.PI * 2;
        const chord = 2 * ringR * Math.sin(Math.PI / count);
        const lintel = MeshBuilder.CreateBox(`hg_lintel_${i}`, { width: chord + 3.5, height: 3.1, depth: 4.4 }, scene);
        lintel.position.set(Math.cos(am) * ringR * Math.cos(Math.PI / count), h - 3.4, Math.sin(am) * ringR * Math.cos(Math.PI / count));
        lintel.rotation.y = -(am + Math.PI / 2);
        lintel.material = roughMat;
        lintel.parent = root;
      }
    }
    const altar = MeshBuilder.CreateBox('hg_altar', { width: 9, height: 3.4, depth: 6.4 }, scene);
    altar.position.set(0, -0.7, 0);
    altar.material = accentMat;
    altar.parent = root;

    const heart = MeshBuilder.CreateSphere('hg_heart', { diameter: 3.6, segments: 12 }, scene);
    heart.position.set(0, 5.4, 0);
    heart.material = glowMat;
    heart.parent = root;
  } else if (loc.kind === 'observatory') {
    // Domed observatory: stone drum + hemisphere dome + telescope piercing the sky
    const drum = MeshBuilder.CreateCylinder(
      'ob_drum',
      { diameterTop: 27, diameterBottom: 31, height: 15, tessellation: 18 },
      scene,
    );
    drum.position.set(0, 5.5, 0);
    drum.material = stoneMat;
    drum.parent = root;
    addLocalBoxCollider('ob', 0, 5.5, 0, 14, 9.5, 14);

    const dome = MeshBuilder.CreateSphere('ob_dome', { diameter: 27, segments: 18, slice: 0.5 }, scene);
    dome.position.set(0, 13, 0);
    dome.material = accentMat;
    dome.parent = root;

    const rim = MeshBuilder.CreateTorus('ob_rim', { diameter: 27.6, thickness: 1.4, tessellation: 32 }, scene);
    rim.position.set(0, 13, 0);
    rim.material = stoneMat;
    rim.parent = root;

    const tube = MeshBuilder.CreateCylinder(
      'ob_tube',
      { diameterTop: 3.2, diameterBottom: 4.6, height: 18, tessellation: 10 },
      scene,
    );
    tube.rotation.x = 0.82;
    tube.position.set(0, 19.5, 4.6);
    tube.material = stoneMat;
    tube.parent = root;

    const lens = MeshBuilder.CreateSphere('ob_lens', { diameter: 3.4, segments: 10 }, scene);
    lens.position.set(0, 25.6, 11.4);
    lens.material = glowMat;
    lens.parent = root;

    const door = MeshBuilder.CreateBox('ob_door', { width: 5.4, height: 8.6, depth: 1.6 }, scene);
    door.position.set(0, 3.4, 15.2);
    door.material = glowMat;
    door.parent = root;
  } else if (loc.kind === 'monolith') {
    // Fantasy rune monoliths: great tilted slabs with glowing seams and floating shards
    const slabs = [
      { x: 0, z: 0, w: 11, h: 48, d: 5.5, ry: 0.32, rz: 0.07 },
      { x: -15, z: 9, w: 7.5, h: 31, d: 4.4, ry: -0.48, rz: -0.12 },
      { x: 13, z: -11, w: 6.4, h: 25, d: 3.8, ry: 0.94, rz: 0.14 },
    ];
    for (let i = 0; i < slabs.length; i++) {
      const s = slabs[i];
      const slab = MeshBuilder.CreateBox(`mn_slab_${i}`, { width: s.w, height: s.h, depth: s.d }, scene);
      slab.position.set(s.x, s.h / 2 - 3.2, s.z);
      slab.rotation.set(0, s.ry, s.rz);
      slab.material = roughMat;
      slab.parent = root;
      addLocalBoxCollider(`mn${i}`, s.x, s.h / 2 - 3.2, s.z, s.w * 0.62, s.h / 2, s.d * 0.62 + s.w * 0.28);

      // Glowing rune seam running up the slab face
      const rune = MeshBuilder.CreateBox(`mn_rune_${i}`, { width: 1.5, height: s.h * 0.66, depth: 0.5 }, scene);
      rune.position.set(0, s.h * 0.06, s.d / 2 + 0.25);
      rune.material = glowMat;
      rune.parent = slab;

      if (i === 0) {
        // Levitating cap fragment + orbiting shards above the tallest slab
        const cap = MeshBuilder.CreateBox('mn_cap', { width: 9.5, height: 3.4, depth: 5 }, scene);
        cap.position.set(0.8, s.h - 0.6, -0.4);
        cap.rotation.set(0.16, 0.5, 0.1);
        cap.material = accentMat;
        cap.parent = root;

        for (let k = 0; k < 3; k++) {
          const shard = MeshBuilder.CreateBox(`mn_shard_${k}`, { width: 1.9, height: 3.6, depth: 1.2 }, scene);
          const a = (k / 3) * Math.PI * 2;
          shard.position.set(Math.cos(a) * 7.5, s.h + 5 + k * 2.4, Math.sin(a) * 7.5);
          shard.rotation.set(0.4 + k * 0.5, a, 0.3 - k * 0.25);
          shard.material = k === 1 ? glowMat : accentMat;
          shard.parent = root;
        }
      }
    }
  } else {
    const tower = MeshBuilder.CreateCylinder(
      'tower',
      { diameterTop: 7.2, diameterBottom: 13.5, height: 50, tessellation: 10 },
      scene,
    );
    tower.position.set(0, 19, 0);
    tower.material = stoneMat;
    tower.parent = root;
    addLocalBoxCollider('tw', 0, 19, 0, 5.5, 25, 5.5);

    const crown = MeshBuilder.CreateCylinder(
      'crown',
      { diameterTop: 12.2, diameterBottom: 8.6, height: 6.5, tessellation: 10 },
      scene,
    );
    crown.position.set(0, 44, 0);
    crown.material = accentMat;
    crown.parent = root;

    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      if (i === 2) continue;
      const merlon = MeshBuilder.CreateBox(`merlon_${i}`, { width: 2.6, height: 3.2 + (i % 2) * 1.6, depth: 2.2 }, scene);
      merlon.position.set(Math.cos(a) * 4.8, 48.2, Math.sin(a) * 4.8);
      merlon.rotation.y = -a;
      merlon.material = stoneMat;
      merlon.parent = root;
    }

    const brazier = MeshBuilder.CreateSphere('brazier', { diameter: 2.6, segments: 10 }, scene);
    brazier.position.set(0, 48.5, 0);
    brazier.material = glowMat;
    brazier.parent = root;
  }

  return {
    root,
    colliders,
    disposeMaterials: shared ? undefined : () => own.dispose(),
  };
}

// ==================== PROCEDURAL FURROWED BARK TEXTURE ====================
export interface BotanicalTextures {
  bark: DynamicTexture;
  dispose: () => void;
}

function seededRand(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export function createBotanicalTextures(scene: Scene): BotanicalTextures {
  // Furrowed realistic tree bark (canopy silhouettes are now true sculpted 3D foliage with procedural leaf breakup)
  const bark = new DynamicTexture('tex_bark', { width: 128, height: 256 }, scene, true);
  {
    const ctx = bark.getContext() as CanvasRenderingContext2D;
    ctx.fillStyle = '#9a9a9a';
    ctx.fillRect(0, 0, 128, 256);
    const rand = seededRand(505);
    for (let i = 0; i < 95; i++) {
      const x = rand() * 128;
      const w = 1.5 + rand() * 4.2;
      const v = Math.floor(72 + rand() * 138);
      ctx.fillStyle = `rgba(${v},${v},${v},0.78)`;
      ctx.fillRect(x, 0, w, 256);
    }
    bark.update(true);
  }

  return {
    bark,
    dispose: () => {
      bark.dispose();
    },
  };
}

function paintVertexColors(mesh: Mesh, bottomHex: string, topHex: string, jitter = 0.14): Mesh {
  const positions = mesh.getVerticesData('position');
  if (!positions) return mesh;
  const count = positions.length / 3;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < count; i++) {
    const y = positions[i * 3 + 1];
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const span = Math.max(0.001, maxY - minY);
  const c0 = Color3.FromHexString(bottomHex);
  const c1 = Color3.FromHexString(topHex);
  const colors = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    const t = Math.max(0, Math.min(1, (y - minY) / span));
    const shade = 1 - jitter * 0.5 + jitter * (0.5 + 0.5 * Math.sin(x * 1.9 + z * 2.3 + y * 0.7));
    colors[i * 4] = (c0.r + (c1.r - c0.r) * t) * shade;
    colors[i * 4 + 1] = (c0.g + (c1.g - c0.g) * t) * shade;
    colors[i * 4 + 2] = (c0.b + (c1.b - c0.b) * t) * shade;
    colors[i * 4 + 3] = 1;
  }
  mesh.setVerticesData('color', colors);
  return mesh;
}

// Sculpted drooping, scalloped conifer bough whorl (zero flat rectangles, true 3D volume from every angle!)
function createOrganicBoughWhorl(
  scene: Scene,
  name: string,
  cy: number,
  radius: number,
  height: number,
  droop: number,
  lobes: number,
  seed: number,
  innerHex: string,
  midHex: string,
  tipHex: string,
): Mesh {
  const segs = 16;
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const cIn = Color3.FromHexString(innerHex);
  const cMid = Color3.FromHexString(midHex);
  const cTip = Color3.FromHexString(tipHex);

  const pushVert = (x: number, y: number, z: number, u: number, v: number, col: Color3, shade: number) => {
    positions.push(x, y, z);
    uvs.push(u, v);
    colors.push(col.r * shade, col.g * shade, col.b * shade, 1);
  };

  // Ring 0: top apex collar (slightly irregular)
  const apexIdx = 0;
  pushVert(0, cy + height * 0.62, 0, 0.5, 1.0, cTip, 1.04);

  // Rings 1..3: upper shoulder, scalloped outer branch tips, tucked shadowed underside
  const ringStarts: number[] = [];
  const ringDefs = [
    { rScale: 0.44, yBase: cy + height * 0.28, scallop: 0.14, droopScale: 0.12, v: 0.72, col: cMid, shade: 0.96 },
    { rScale: 1.0, yBase: cy - height * 0.18, scallop: 0.26, droopScale: 1.0, v: 0.34, col: cTip, shade: 1.0 },
    { rScale: 0.28, yBase: cy - height * 0.46, scallop: 0.12, droopScale: 0.25, v: 0.05, col: cIn, shade: 0.72 },
  ];

  for (let r = 0; r < ringDefs.length; r++) {
    ringStarts.push(positions.length / 3);
    const d = ringDefs[r];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const lobeWave =
        Math.sin(a * lobes + seed * 1.7) * 0.62 +
        Math.cos(a * (lobes + 2) - seed * 2.3) * 0.28 +
        Math.sin(a * 3 + seed * 0.9) * 0.22;
      const rad = radius * d.rScale * (1 + d.scallop * lobeWave);
      const yJitter =
        d.droopScale * droop * (-0.55 - 0.55 * lobeWave) +
        Math.sin(a * (lobes - 1) + seed * 3.1) * height * 0.06;
      const x = Math.cos(a) * rad;
      const z = Math.sin(a) * rad;
      const y = d.yBase + yJitter;
      // Brighten outer branch tips, shade tucked recesses
      const tipLight = r === 1 ? 0.88 + 0.22 * (lobeWave * 0.5 + 0.5) : 1.0;
      const col = r === 1 && lobeWave < -0.15 ? cMid : d.col;
      pushVert(x, y, z, i / segs, d.v, col, d.shade * tipLight);
    }
  }

  // Bottom center cap closing the underside cleanly
  const botIdx = positions.length / 3;
  pushVert(0, cy - height * 0.36, 0, 0.5, 0.0, cIn, 0.62);

  // Build side triangles (Babylon.js LHS outward winding: cross(v1-v2, v3-v2) points outward)
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs;
    indices.push(apexIdx, ringStarts[0] + i, ringStarts[0] + j);
    indices.push(ringStarts[0] + i, ringStarts[1] + i, ringStarts[1] + j);
    indices.push(ringStarts[0] + i, ringStarts[1] + j, ringStarts[0] + j);
    indices.push(ringStarts[1] + i, ringStarts[2] + i, ringStarts[2] + j);
    indices.push(ringStarts[1] + i, ringStarts[2] + j, ringStarts[1] + j);
    indices.push(botIdx, ringStarts[2] + j, ringStarts[2] + i);
  }

  const normals = new Float32Array(positions.length);
  VertexData.ComputeNormals(positions, indices, normals);
  // Guarantee normals face outward away from whorl center (immune to winding ambiguity)
  for (let i = 0; i < positions.length; i += 3) {
    const dx = positions[i];
    const dy = positions[i + 1] - cy;
    const dz = positions[i + 2];
    const dot = normals[i] * dx + normals[i + 1] * dy + normals[i + 2] * dz;
    if (dot < 0) {
      normals[i] = -normals[i];
      normals[i + 1] = -normals[i + 1];
      normals[i + 2] = -normals[i + 2];
    }
  }

  const mesh = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;
  vd.uvs = uvs;
  vd.colors = colors;
  vd.applyToMesh(mesh);
  return mesh;
}

// Irregular multi-lobed organic 3D leaf cluster (flattened shaded underside, bumped crown — never a smooth sphere!)
function createOrganicLeafCluster(
  scene: Scene,
  name: string,
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
  rz: number,
  seed: number,
  bottomHex: string,
  midHex: string,
  topHex: string,
  subdivisions = 2,
): Mesh {
  const cluster = MeshBuilder.CreateIcoSphere(name, { radius: 1.0, subdivisions, flat: false }, scene);
  const pos = cluster.getVerticesData('position');
  const count = pos ? pos.length / 3 : 0;
  const c0 = Color3.FromHexString(bottomHex);
  const c1 = Color3.FromHexString(midHex);
  const c2 = Color3.FromHexString(topHex);
  const colors = new Float32Array(count * 4);

  if (pos) {
    const out = new Float32Array(pos.length);
    for (let i = 0; i < count; i++) {
      const vx = pos[i * 3];
      const vy = pos[i * 3 + 1];
      const vz = pos[i * 3 + 2];
      // Multi-frequency organic foliage lobing (pinches crevices, puffs leaf tufts)
      const lobe =
        0.84 +
        0.16 * Math.sin(vx * 3.1 + vz * 2.4 + seed) +
        0.13 * Math.cos(vz * 3.7 - vy * 2.8 + seed * 1.9) +
        0.09 * Math.sin(vy * 4.3 + vx * 2.2 - seed * 0.7);
      // Gently flatten underside so canopies sit naturally over limbs
      const ySquash = vy < 0 ? 0.62 : 1.02;
      out[i * 3] = vx * rx * lobe;
      out[i * 3 + 1] = vy * ry * lobe * ySquash;
      out[i * 3 + 2] = vz * rz * lobe;

      // Ambient occlusion: deep underside & crevices -> rich mid -> warm sunlit upper outer tips
      const hT = Math.max(0, Math.min(1, vy * 0.55 + 0.5));
      const bumpAO = 0.78 + 0.28 * Math.max(0, Math.min(1, (lobe - 0.62) / 0.55));
      let r: number;
      let g: number;
      let b: number;
      if (hT < 0.5) {
        const k = hT * 2;
        r = c0.r + (c1.r - c0.r) * k;
        g = c0.g + (c1.g - c0.g) * k;
        b = c0.b + (c1.b - c0.b) * k;
      } else {
        const k = (hT - 0.5) * 2;
        r = c1.r + (c2.r - c1.r) * k;
        g = c1.g + (c2.g - c1.g) * k;
        b = c1.b + (c2.b - c1.b) * k;
      }
      colors[i * 4] = r * bumpAO;
      colors[i * 4 + 1] = g * bumpAO;
      colors[i * 4 + 2] = b * bumpAO;
      colors[i * 4 + 3] = 1;
    }
    cluster.updateVerticesData('position', out);
    cluster.createNormals(false);
    cluster.setVerticesData('color', colors);
  }
  cluster.position.set(cx, cy, cz);
  return cluster;
}

// Gracefully arched, tapered 3D frond blade (for bamboo plumes and lush forest ferns — zero rectangular quads!)
function createArchingFrond(
  scene: Scene,
  name: string,
  ox: number,
  oy: number,
  oz: number,
  yaw: number,
  length: number,
  width: number,
  rise: number,
  droop: number,
  baseHex: string,
  tipHex: string,
): Mesh {
  const segs = 4;
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const c0 = Color3.FromHexString(baseHex);
  const c1 = Color3.FromHexString(tipHex);
  const dirX = Math.cos(yaw);
  const dirZ = Math.sin(yaw);
  const rightX = -dirZ;
  const rightZ = dirX;

  for (let s = 0; s <= segs; s++) {
    const t = s / segs;
    const dist = length * t;
    const y = oy + rise * t - droop * t * t;
    const halfW = width * 0.5 * Math.sin(Math.pow(t, 0.72) * Math.PI * 0.96 + 0.08) * (1 - t * 0.35);
    const colR = c0.r + (c1.r - c0.r) * t;
    const colG = c0.g + (c1.g - c0.g) * t;
    const colB = c0.b + (c1.b - c0.b) * t;

    const bx = ox + dirX * dist;
    const bz = oz + dirZ * dist;
    // Left edge, raised center spine (subtle V-fold), right edge
    positions.push(bx - rightX * halfW, y - halfW * 0.18, bz - rightZ * halfW);
    uvs.push(0, t);
    colors.push(colR * 0.92, colG * 0.92, colB * 0.92, 1);

    positions.push(bx, y + halfW * 0.14, bz);
    uvs.push(0.5, t);
    colors.push(colR * 1.05, colG * 1.05, colB * 1.05, 1);

    positions.push(bx + rightX * halfW, y - halfW * 0.18, bz + rightZ * halfW);
    uvs.push(1, t);
    colors.push(colR * 0.92, colG * 0.92, colB * 0.92, 1);
  }

  for (let s = 0; s < segs; s++) {
    const r0 = s * 3;
    const r1 = (s + 1) * 3;
    indices.push(r0, r0 + 1, r1 + 1);
    indices.push(r0, r1 + 1, r1);
    indices.push(r0 + 1, r0 + 2, r1 + 2);
    indices.push(r0 + 1, r1 + 2, r1 + 1);
  }

  const normals = new Float32Array(positions.length);
  VertexData.ComputeNormals(positions, indices, normals);
  for (let i = 0; i < normals.length; i += 3) {
    if (normals[i + 1] < 0) {
      normals[i] = -normals[i];
      normals[i + 1] = -normals[i + 1];
      normals[i + 2] = -normals[i + 2];
    }
  }

  const mesh = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;
  vd.uvs = uvs;
  vd.colors = colors;
  vd.applyToMesh(mesh);
  return mesh;
}

function addBranchLimb(
  scene: Scene,
  trunkParts: Mesh[],
  name: string,
  baseY: number,
  yaw: number,
  tilt: number,
  len: number,
  rBot: number,
  rTop: number,
  c0: string,
  c1: string,
): void {
  const limb = MeshBuilder.CreateCylinder(
    name,
    { diameterTop: rTop * 2, diameterBottom: rBot * 2, height: len, tessellation: 5 },
    scene,
  );
  limb.position.set(Math.cos(yaw) * Math.sin(tilt) * len * 0.48, baseY + Math.cos(tilt) * len * 0.46, Math.sin(yaw) * Math.sin(tilt) * len * 0.48);
  limb.rotation.set(0, -yaw, -tilt);
  paintVertexColors(limb, c0, c1, 0.14);
  trunkParts.push(limb);
}

export interface TreeTemplate {
  trunk: Mesh | null;
  foliage: Mesh | null;
}

// Sculpted botanical 3D trees: furrowed bark trunk + forked limbs + organic volumetric crowns (zero rectangular cards!)
export function buildTreeTemplate(scene: Scene, biome: BiomeId, name: string): TreeTemplate {
  const trunkParts: Mesh[] = [];
  const leafParts: Mesh[] = [];
  const rand = seededRand(
    biome === 'redwood' ? 11 :
    biome === 'autumn' ? 22 :
    biome === 'highlands' ? 33 :
    biome === 'canyons' ? 44 :
    biome === 'glacier' ? 55 :
    biome === 'caldera' ? 66 :
    biome === 'archipelago' ? 77 : 88,
  );

  if (biome === 'redwood') {
    const trunk = MeshBuilder.CreateCylinder(`${name}_tr`, { diameterTop: 0.45, diameterBottom: 3.1, height: 34, tessellation: 8 }, scene);
    trunk.position.y = 16.5;
    paintVertexColors(trunk, '#2e1810', '#5b3120', 0.18);
    trunkParts.push(trunk);

    const tiers = [
      { y: 12.2, r: 8.6, h: 6.2, droop: 1.9, lobes: 7 },
      { y: 17.6, r: 7.4, h: 5.8, droop: 1.65, lobes: 7 },
      { y: 22.8, r: 5.9, h: 5.4, droop: 1.35, lobes: 6 },
      { y: 27.6, r: 4.3, h: 4.9, droop: 1.0, lobes: 6 },
      { y: 31.8, r: 2.7, h: 5.0, droop: 0.6, lobes: 5 },
    ];
    for (let l = 0; l < tiers.length; l++) {
      const tr = tiers[l];
      const whorl = createOrganicBoughWhorl(
        scene,
        `${name}_w_${l}`,
        tr.y,
        tr.r,
        tr.h,
        tr.droop,
        tr.lobes,
        l * 2.13 + 0.4,
        '#0c1e14',
        '#1b3a25',
        l === tiers.length - 1 ? '#36613e' : '#2a5233',
      );
      whorl.rotation.y = l * 0.62;
      leafParts.push(whorl);
    }
  } else if (biome === 'autumn') {
    const trunk = MeshBuilder.CreateCylinder(`${name}_tr`, { diameterTop: 0.52, diameterBottom: 1.65, height: 10.2, tessellation: 7 }, scene);
    trunk.position.y = 5.0;
    paintVertexColors(trunk, '#2c2019', '#4c392b', 0.16);
    trunkParts.push(trunk);

    const palettes: [string, string, string][] = [
      ['#471a0c', '#983d16', '#cf6e22'],
      ['#59250f', '#b5561a', '#dfa02e'],
      ['#3d180e', '#7e2f14', '#b84c1d'],
      ['#5c3511', '#b4741d', '#e2b63a'],
    ];

    // Visible forked woody limbs supporting satellite foliage crowns
    for (let b = 0; b < 3; b++) {
      const a = (b / 3) * Math.PI * 2 + 0.35;
      addBranchLimb(scene, trunkParts, `${name}_lb_${b}`, 7.4, a, 0.58 + rand() * 0.18, 4.4, 0.34, 0.16, '#2e221b', '#4d3a2c');
    }

    // Main irregular central crown + 5 varied satellite lobes
    const [b0, b1, b2] = palettes[0];
    leafParts.push(createOrganicLeafCluster(scene, `${name}_c0`, 0, 13.0, 0, 4.4, 3.3, 4.1, 1.2, b0, b1, b2, 2));
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + rand() * 0.35;
      const dist = 2.8 + rand() * 1.4;
      const cy = 10.2 + (rand() - 0.35) * 2.8;
      const [c0, c1, c2] = palettes[(i + 1) % palettes.length];
      leafParts.push(
        createOrganicLeafCluster(
          scene,
          `${name}_lf_${i}`,
          Math.cos(a) * dist,
          cy,
          Math.sin(a) * dist,
          2.9 + rand() * 1.1,
          2.3 + rand() * 0.8,
          2.7 + rand() * 1.1,
          i * 3.1 + 0.7,
          c0,
          c1,
          c2,
          2,
        ),
      );
    }
  } else if (biome === 'highlands') {
    const trunk = MeshBuilder.CreateCylinder(`${name}_tr`, { diameterTop: 0.3, diameterBottom: 1.45, height: 18.5, tessellation: 7 }, scene);
    trunk.position.y = 9.0;
    paintVertexColors(trunk, '#2d2017', '#503727', 0.18);
    trunkParts.push(trunk);

    const tiers = [
      { y: 6.2, r: 5.5, h: 4.5, droop: 1.25, lobes: 7 },
      { y: 10.1, r: 4.5, h: 4.2, droop: 1.05, lobes: 6 },
      { y: 13.8, r: 3.3, h: 3.9, droop: 0.8, lobes: 6 },
      { y: 17.2, r: 2.0, h: 4.2, droop: 0.45, lobes: 5 },
    ];
    for (let l = 0; l < tiers.length; l++) {
      const tr = tiers[l];
      const whorl = createOrganicBoughWhorl(
        scene,
        `${name}_w_${l}`,
        tr.y,
        tr.r,
        tr.h,
        tr.droop,
        tr.lobes,
        l * 2.4 + 1.1,
        '#102418',
        '#1f442a',
        l === tiers.length - 1 ? '#3b6a40' : '#2d5834',
      );
      whorl.rotation.y = l * 0.58;
      leafParts.push(whorl);
    }
  } else if (biome === 'glacier') {
    const trunk = MeshBuilder.CreateCylinder(`${name}_tr`, { diameterTop: 0.28, diameterBottom: 1.32, height: 16.5, tessellation: 7 }, scene);
    trunk.position.y = 8.1;
    paintVertexColors(trunk, '#292629', '#484346', 0.16);
    trunkParts.push(trunk);

    const tiers = [
      { y: 5.6, r: 4.9, h: 4.2, droop: 1.35, lobes: 7 },
      { y: 9.2, r: 3.9, h: 3.9, droop: 1.1, lobes: 6 },
      { y: 12.6, r: 2.8, h: 3.6, droop: 0.85, lobes: 6 },
      { y: 15.6, r: 1.7, h: 3.9, droop: 0.45, lobes: 5 },
    ];
    for (let l = 0; l < tiers.length; l++) {
      const tr = tiers[l];
      const whorl = createOrganicBoughWhorl(
        scene,
        `${name}_w_${l}`,
        tr.y,
        tr.r,
        tr.h,
        tr.droop,
        tr.lobes,
        l * 1.9 + 0.8,
        '#192b36',
        '#3a5668',
        l > 0 ? '#cddfe9' : '#9fb8c9',
      );
      whorl.rotation.y = l * 0.65;
      leafParts.push(whorl);
    }
  } else if (biome === 'archipelago') {
    const trunk = MeshBuilder.CreateCylinder(`${name}_tr`, { diameterTop: 0.44, diameterBottom: 1.4, height: 7.6, tessellation: 7 }, scene);
    trunk.position.y = 3.7;
    trunk.rotation.z = 0.16;
    paintVertexColors(trunk, '#34231e', '#593d33', 0.16);
    trunkParts.push(trunk);

    for (let b = 0; b < 3; b++) {
      const a = (b / 3) * Math.PI * 2 + 0.25;
      addBranchLimb(scene, trunkParts, `${name}_lb_${b}`, 5.9, a, 0.72 + rand() * 0.15, 3.6, 0.26, 0.12, '#3a2722', '#5b4036');
    }

    // Layered airy cherry blossom cloud pads
    const pads = [
      { x: -0.4, y: 9.2, z: 0.2, rx: 3.6, ry: 1.65, rz: 3.3 },
      { x: 2.3, y: 8.1, z: 1.1, rx: 2.7, ry: 1.3, rz: 2.5 },
      { x: -2.4, y: 8.3, z: -0.8, rx: 2.8, ry: 1.35, rz: 2.4 },
      { x: 0.2, y: 7.6, z: -2.4, rx: 2.5, ry: 1.25, rz: 2.3 },
      { x: -0.9, y: 7.5, z: 2.5, rx: 2.4, ry: 1.2, rz: 2.2 },
    ];
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      leafParts.push(
        createOrganicLeafCluster(scene, `${name}_bl_${i}`, p.x, p.y, p.z, p.rx, p.ry, p.rz, i * 2.7 + 0.5, '#864058', '#cb7895', '#f0bfd0', 2),
      );
    }
  } else if (biome === 'karst') {
    const stalks = [
      { x: 0, z: 0, h: 19, lean: 0.06 },
      { x: 1.35, z: 0.85, h: 15.5, lean: -0.1 },
      { x: -1.25, z: -0.75, h: 17.2, lean: 0.09 },
    ];
    for (let i = 0; i < stalks.length; i++) {
      const s = stalks[i];
      const stem = MeshBuilder.CreateCylinder(`${name}_b${i}`, { diameterTop: 0.26, diameterBottom: 0.52, height: s.h, tessellation: 6 }, scene);
      stem.position.set(s.x, s.h * 0.5, s.z);
      stem.rotation.z = s.lean;
      paintVertexColors(stem, '#24462a', '#598a44', 0.18);
      trunkParts.push(stem);

      const topX = s.x - Math.sin(s.lean) * s.h * 0.48;
      // Airy tuft of sculpted arching bamboo fronds + small feathered crown cap
      leafParts.push(createOrganicLeafCluster(scene, `${name}_bc_${i}`, topX, s.h - 0.5, s.z, 2.3, 1.45, 2.2, i * 3.3, '#1a3b22', '#336334', '#588c48', 1));
      for (let f = 0; f < 5; f++) {
        const a = (f / 5) * Math.PI * 2 + i * 0.9;
        leafParts.push(
          createArchingFrond(scene, `${name}_bf_${i}_${f}`, topX, s.h - 1.2 + (f % 2) * 0.8, s.z, a, 3.8 + rand() * 0.9, 1.25, 1.4, 2.1, '#1e4226', '#568d46'),
        );
      }
    }
  } else if (biome === 'canyons') {
    // Rugged faceted sandstone hoodoo spire
    const h1 = createDisplacedRock(scene, `${name}_r1`, 2.4, 4.6, 2.2, 2, '#692f1a', '#a85936');
    h1.position.y = 4.2;
    trunkParts.push(h1);

    const cap = createDisplacedRock(scene, `${name}_cap`, 2.9, 1.3, 2.6, 1, '#854025', '#be7348');
    cap.position.y = 8.4;
    trunkParts.push(cap);
  } else {
    // Caldera jagged volcanic basalt spire
    const s1 = createDisplacedRock(scene, `${name}_b1`, 2.2, 6.2, 2.0, 2, '#171316', '#332b30');
    s1.position.y = 5.4;
    trunkParts.push(s1);
    const s2 = createDisplacedRock(scene, `${name}_b2`, 1.4, 3.6, 1.3, 1, '#1d1619', '#4a2b20');
    s2.position.set(1.5, 2.8, -0.5);
    s2.rotation.z = -0.22;
    trunkParts.push(s2);
  }

  const trunk = trunkParts.length > 0 ? Mesh.MergeMeshes(trunkParts, true, true, undefined, false, false) : null;
  if (trunk) {
    trunk.name = `${name}_trunk`;
    trunk.isPickable = false;
  }

  const foliage = leafParts.length > 0 ? Mesh.MergeMeshes(leafParts, true, true, undefined, false, false) : null;
  if (foliage) {
    foliage.name = `${name}_foliage`;
    foliage.isPickable = false;
  }

  return { trunk, foliage };
}

// ==================== SPACE-COLONIZATION GROWN BLOSSOM TREES ====================
// Classic space colonization: attractor points fill the crown ellipsoid, branch
// nodes grow toward their nearest influencing attractor until every attractor is
// consumed. The result is an organic, naturally forking skeleton — then a puff
// of blossom foliage is grown on every free branch tip.

interface SpaceNode {
  pos: Vector3;
  parent: number;
}

interface SkeletonOpts {
  trunkHeight: number;
  crownRadius: number;
  crownHeight: number;
  attractors: number;
  influenceRadius: number;
  killRadius: number;
  step: number;
  maxNodes: number;
  maxIter: number;
}

function growSpaceColonizedSkeleton(rand: () => number, opts: SkeletonOpts): SpaceNode[] {
  const { trunkHeight, crownRadius, crownHeight } = opts;

  // Attractors fill an ellipsoid crown floating above the trunk
  const attractors: Vector3[] = [];
  for (let i = 0; i < opts.attractors; i++) {
    let x = 0;
    let y = 0;
    let z = 0;
    do {
      x = rand() * 2 - 1;
      y = rand() * 2 - 1;
      z = rand() * 2 - 1;
    } while (x * x + y * y + z * z > 1);
    attractors.push(
      new Vector3(x * crownRadius, trunkHeight + (y * 0.5 + 0.42) * crownHeight, z * crownRadius),
    );
  }

  // Seed with a slightly wandering trunk chain so growth starts from real height
  const nodes: SpaceNode[] = [{ pos: new Vector3(0, -0.9, 0), parent: -1 }];
  const trunkSteps = Math.max(3, Math.round(trunkHeight / (opts.step * 1.35)));
  for (let i = 1; i <= trunkSteps; i++) {
    const t = i / trunkSteps;
    nodes.push({
      pos: new Vector3((rand() - 0.5) * 0.42 * (1 - t * 0.5), -0.9 + trunkHeight * t, (rand() - 0.5) * 0.42 * (1 - t * 0.5)),
      parent: i - 1,
    });
  }

  const consumed = new Array<boolean>(attractors.length).fill(false);
  const pull = new Map<number, Vector3>();
  const scratch = new Vector3();

  for (let iter = 0; iter < opts.maxIter; iter++) {
    pull.clear();
    let remaining = 0;

    for (let a = 0; a < attractors.length; a++) {
      if (consumed[a]) continue;
      remaining++;
      const target = attractors[a];

      // Nearest node inside the influence radius steers toward this attractor
      let best = -1;
      let bestD = opts.influenceRadius * opts.influenceRadius;
      for (let n = 0; n < nodes.length; n++) {
        const p = nodes[n].pos;
        const dx = target.x - p.x;
        const dy = target.y - p.y;
        const dz = target.z - p.z;
        const d = dx * dx + dy * dy + dz * dz;
        if (d < bestD) {
          bestD = d;
          best = n;
        }
      }
      if (best < 0) continue;
      if (bestD < opts.killRadius * opts.killRadius) {
        consumed[a] = true;
        continue;
      }

      scratch.copyFrom(target).subtractInPlace(nodes[best].pos).normalize();
      let acc = pull.get(best);
      if (!acc) {
        acc = new Vector3();
        pull.set(best, acc);
      }
      acc.addInPlace(scratch);
    }

    if (remaining === 0 || pull.size === 0) break;

    // One growth step per influenced node
    pull.forEach((dir, ni) => {
      if (nodes.length >= opts.maxNodes) return;
      dir.normalize();
      dir.x += (rand() - 0.5) * 0.34;
      dir.y += (rand() - 0.5) * 0.18 + 0.07;
      dir.z += (rand() - 0.5) * 0.34;
      dir.normalize();
      const node = nodes[ni];
      nodes.push({ pos: node.pos.add(dir.scale(opts.step)), parent: ni });
    });
  }

  return nodes;
}

const BLOSSOM_PALETTES: Record<BiomeId, [string, string, string]> = {
  redwood: ['#7a3050', '#e07a9a', '#ffd9e6'],
  autumn: ['#8a4030', '#e89a6a', '#ffe0c8'],
  highlands: ['#6a4a7a', '#c79ad8', '#f0e0ff'],
  canyons: ['#8a4a30', '#e8a86a', '#ffe8d0'],
  glacier: ['#5a7a9a', '#c0dcf0', '#ffffff'],
  caldera: ['#7a2030', '#e86a5a', '#ffd0c0'],
  archipelago: ['#864058', '#cb7895', '#f0bfd0'],
  karst: ['#4a6a4a', '#90c890', '#e0ffe0'],
};

const BLOSSOM_BARK: Record<BiomeId, [string, string]> = {
  redwood: ['#2e1810', '#5b3120'],
  autumn: ['#2d2017', '#503727'],
  highlands: ['#2d2017', '#503727'],
  canyons: ['#4a2a18', '#7a4a2c'],
  glacier: ['#292629', '#484346'],
  caldera: ['#171316', '#332b30'],
  archipelago: ['#34231e', '#593d33'],
  karst: ['#24462a', '#4a7040'],
};

export function buildBlossomTreeTemplate(scene: Scene, biome: BiomeId, name: string): TreeTemplate {
  const rand = seededRand(
    (biome.charCodeAt(0) * 7919 + biome.charCodeAt(biome.length - 1) * 104729) % 2147483647,
  );
  const big = biome === 'redwood';
  const skeleton = growSpaceColonizedSkeleton(rand, {
    trunkHeight: big ? 15 : 7.5 + rand() * 3,
    crownRadius: big ? 8.5 : 5.6 + rand() * 1.8,
    crownHeight: big ? 9 : 5.4 + rand() * 1.6,
    attractors: big ? 130 : 96,
    influenceRadius: 7.5,
    killRadius: 2.1,
    step: big ? 1.6 : 1.25,
    maxNodes: 210,
    maxIter: 64,
  });

  // Branch thickness from subtree size: trunk thick, twigs delicate
  const weight = new Array<number>(skeleton.length).fill(1);
  for (let i = skeleton.length - 1; i > 0; i--) weight[skeleton[i].parent] += weight[i];
  const total = weight[0];
  const radiusOf = (i: number): number => 0.055 + 0.52 * Math.sqrt(weight[i] / total);

  const trunkParts: Mesh[] = [];
  const leafParts: Mesh[] = [];
  const up = Vector3.Up();
  const [bark0, bark1] = BLOSSOM_BARK[biome];
  const [bloom0, bloom1, bloom2] = BLOSSOM_PALETTES[biome];

  for (let i = 1; i < skeleton.length; i++) {
    const a = skeleton[skeleton[i].parent].pos;
    const b = skeleton[i].pos;
    const d = b.subtract(a);
    const len = d.length();
    if (len < 1e-4) continue;
    const rA = radiusOf(skeleton[i].parent);
    const rB = radiusOf(i);
    const seg = MeshBuilder.CreateCylinder(
      `${name}_sg_${i}`,
      { diameterTop: rB * 2, diameterBottom: rA * 2, height: len, tessellation: 5 },
      scene,
    );
    seg.position.copyFrom(a.add(d.scale(0.5)));
    const nrm = d.scale(1 / len);
    const axis = Vector3.Cross(up, nrm);
    const angle = Math.acos(Math.max(-1, Math.min(1, Vector3.Dot(up, nrm))));
    if (axis.lengthSquared() > 1e-8) {
      seg.rotationQuaternion = Quaternion.RotationAxis(axis.normalize(), angle);
    } else if (nrm.y < 0) {
      seg.rotationQuaternion = Quaternion.RotationAxis(Vector3.Right(), Math.PI);
    }
    paintVertexColors(seg, bark0, bark1, 0.16);
    trunkParts.push(seg);
  }

  // Blossom puffs on every free branch tip (capped for merge budget)
  const hasChild = new Array<boolean>(skeleton.length).fill(false);
  for (let i = 0; i < skeleton.length; i++) {
    if (skeleton[i].parent >= 0) hasChild[skeleton[i].parent] = true;
  }
  const tips: number[] = [];
  for (let i = 0; i < skeleton.length; i++) {
    if (!hasChild[i] && skeleton[i].parent >= 0) tips.push(i);
  }
  const tipStep = Math.max(1, Math.ceil(tips.length / 42));
  for (let t = 0; t < tips.length; t += tipStep) {
    const p = skeleton[tips[t]].pos;
    const r = 1.5 + rand() * 1.1;
    leafParts.push(
      createOrganicLeafCluster(
        scene,
        `${name}_bl_${t}`,
        p.x,
        p.y + r * 0.25,
        p.z,
        r,
        r * 0.66,
        r,
        rand() * 12,
        bloom0,
        bloom1,
        bloom2,
        2,
      ),
    );
  }
  // A few interior puffs so the crown reads as full from every angle
  for (let i = 6; i < skeleton.length && leafParts.length < 58; i += 3) {
    if (hasChild[i] && rand() < 0.4) {
      const p = skeleton[i].pos;
      const r = 1.05 + rand() * 0.75;
      leafParts.push(
        createOrganicLeafCluster(
          scene,
          `${name}_in_${i}`,
          p.x,
          p.y,
          p.z,
          r,
          r * 0.6,
          r,
          rand() * 12,
          bloom0,
          bloom1,
          bloom2,
          1,
        ),
      );
    }
  }

  const trunk = trunkParts.length > 0 ? Mesh.MergeMeshes(trunkParts, true, true, undefined, false, false) : null;
  if (trunk) {
    trunk.name = `${name}_trunk`;
    trunk.isPickable = false;
  }
  const foliage = leafParts.length > 0 ? Mesh.MergeMeshes(leafParts, true, true, undefined, false, false) : null;
  if (foliage) {
    foliage.name = `${name}_foliage`;
    foliage.isPickable = false;
  }
  return { trunk, foliage };
}

// Organic vertex-displaced fractured rock (never a smooth plastic icosphere!)
function createDisplacedRock(
  scene: Scene,
  name: string,
  sx: number,
  sy: number,
  sz: number,
  subdivisions: number,
  c0: string,
  c1: string,
): Mesh {
  const rock = MeshBuilder.CreateIcoSphere(name, { radius: 1.0, subdivisions, flat: true }, scene);
  const pos = rock.getVerticesData('position');
  if (pos) {
    const out = new Float32Array(pos.length);
    for (let i = 0; i < pos.length; i += 3) {
      const vx = pos[i];
      const vy = pos[i + 1];
      const vz = pos[i + 2];
      const n =
        0.78 +
        0.22 * Math.sin(vx * 3.7 + vy * 2.3) +
        0.14 * Math.cos(vz * 4.1 - vx * 2.9);
      out[i] = vx * sx * n;
      out[i + 1] = vy * sy * (vy < 0 ? 0.65 : n);
      out[i + 2] = vz * sz * n;
    }
    rock.updateVerticesData('position', out);
    rock.createNormals(false);
  }
  paintVertexColors(rock, c0, c1, 0.22);
  rock.isPickable = false;
  return rock;
}

const BOULDER_PALETTES: Record<BiomeId, [string, string]> = {
  redwood: ['#353832', '#2d422a'],
  autumn: ['#474036', '#5f5236'],
  highlands: ['#545550', '#3f5439'],
  canyons: ['#6f3520', '#9f5b38'],
  glacier: ['#516270', '#c0d2de'],
  caldera: ['#191519', '#312628'],
  archipelago: ['#62615c', '#63785f'],
  karst: ['#51584f', '#3d5c40'],
};

export function buildBoulderMesh(scene: Scene, biome: BiomeId, name: string): Mesh {
  const [c0, c1] = BOULDER_PALETTES[biome];
  return createDisplacedRock(scene, name, 3.2, 2.0, 2.7, 2, c0, c1);
}

export function buildFernMesh(scene: Scene, name: string): Mesh {
  const parts: Mesh[] = [];
  const count = 7;
  for (let i = 0; i < count; i++) {
    const yaw = (i / count) * Math.PI * 2 + (i % 2) * 0.18;
    const len = 2.05 + (i % 2) * 0.48;
    parts.push(createArchingFrond(scene, `${name}_${i}`, 0, 0.08, 0, yaw, len, 0.85, 1.55 + (i % 2) * 0.25, 1.15, '#152e1a', '#3d7036'));
  }
  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false);
  if (!merged) return parts[0];
  merged.name = name;
  merged.isPickable = false;
  return merged;
}
