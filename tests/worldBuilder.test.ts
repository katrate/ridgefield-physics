// Headless world-builder tests — Babylon NullEngine, no WebGL required.
import { NullEngine, Scene } from '@babylonjs/core';
import type { BaseTexture } from '@babylonjs/core';
import {
  buildBlossomTreeTemplate,
  buildLandmarkMesh,
  buildTreeTemplate,
  createLandmarkMaterials,
  disposeLandmarkInstance,
} from '../src/game/worldBuilder';
import type { BiomeId, LocationDef } from '../src/game/types';

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) { passed++; console.log(`PASS ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}

const engine = new NullEngine();
const scene = new Scene(engine);

const ALL_KINDS: LocationDef['kind'][] = [
  'arch', 'spire', 'aqueduct', 'shrine', 'ruin',
  'pagoda', 'henge', 'observatory', 'monolith',
];

const ALL_BIOMES: BiomeId[] = [
  'redwood', 'autumn', 'highlands', 'canyons',
  'glacier', 'caldera', 'archipelago', 'karst',
];

// --- 1. every landmark kind builds geometry + colliders -------------------
for (const kind of ALL_KINDS) {
  const loc: LocationDef = { id: `t_${kind}`, biome: 'redwood', x: 10, y: 5, z: -3, kind };
  const built = buildLandmarkMesh(scene, loc, 0.7);
  const meshes = built.root.getChildMeshes();
  check(`${kind} builds geometry`, meshes.length > 0, `${meshes.length} meshes`);

  check(`${kind} registers a collider`, built.colliders.length > 0, `${built.colliders.length} colliders`);
  const valid = built.colliders.every(
    (c) =>
      Number.isFinite(c.x + c.y + c.z) &&
      Number.isFinite(c.hx + c.hy + c.hz) &&
      c.hx > 0 && c.hy > 0 && c.hz > 0,
  );
  check(`${kind} collider extents are finite and positive`, valid);

  const unstyled = meshes.filter((m) => !m.material);
  check(`${kind} styles every mesh`, unstyled.length === 0, `${unstyled.length} unstyled`);
}

// --- 2. space-colonization blossom trees ---------------------------------
for (const biome of ALL_BIOMES) {
  const tpl = buildBlossomTreeTemplate(scene, biome, `bl_${biome}`);
  check(`blossom tree builds a trunk for ${biome}`, !!tpl.trunk && tpl.trunk.getTotalVertices() > 60,
    tpl.trunk ? `${tpl.trunk.getTotalVertices()} verts` : 'null');
  check(`blossom tree builds blossom foliage for ${biome}`, !!tpl.foliage && tpl.foliage.getTotalVertices() > 200,
    tpl.foliage ? `${tpl.foliage.getTotalVertices()} verts` : 'null');
}

// --- 3. growth is deterministic per biome (seeded) ------------------------
{
  const a = buildBlossomTreeTemplate(scene, 'caldera', 'det_a');
  const b = buildBlossomTreeTemplate(scene, 'caldera', 'det_b');
  const av = a.trunk && a.foliage ? a.trunk.getTotalVertices() + a.foliage.getTotalVertices() : -1;
  const bv = b.trunk && b.foliage ? b.trunk.getTotalVertices() + b.foliage.getTotalVertices() : -1;
  check('blossom growth is deterministic for a given biome', av === bv && av > 0, `${av} vs ${bv}`);
}

// --- 4. blossom trees differ from the standard tree skeleton --------------
{
  const std = buildTreeTemplate(scene, 'redwood', 'std_redwood');
  const bloom = buildBlossomTreeTemplate(scene, 'redwood', 'bloom_redwood');
  const sv = std.trunk ? std.trunk.getTotalVertices() : 0;
  const bv = bloom.trunk ? bloom.trunk.getTotalVertices() : 0;
  check('space-colonization skeleton differs from the standard tree', sv !== bv, `std ${sv} vs blossom ${bv}`);
}

// --- 5. shared landmark materials (texture mapping path) ------------------
{
  const shared = createLandmarkMaterials(scene, 'canyons');
  check('landmark material set exposes 3 stone variants + glow',
    shared.stone !== shared.masonry && shared.masonry !== shared.accent && !!shared.glow);
  check('rock and masonry use different texel densities / courses',
    shared.stone !== shared.masonry);

  const locA: LocationDef = { id: 'sh_a', biome: 'canyons', x: 0, y: 0, z: 0, kind: 'pagoda' };
  const locB: LocationDef = { id: 'sh_b', biome: 'canyons', x: 40, y: 0, z: 12, kind: 'henge' };
  const a = buildLandmarkMesh(scene, locA, 0.3, shared);
  const b = buildLandmarkMesh(scene, locB, 1.1, shared);

  const matsOf = (built: ReturnType<typeof buildLandmarkMesh>) =>
    new Set(built.root.getChildMeshes().map((m) => m.material));
  const setA = matsOf(a);
  const setB = matsOf(b);
  const allShared = [...setA, ...setB].every((m) => m === shared.stone || m === shared.masonry || m === shared.accent || m === shared.glow);
  check('streamed landmarks reuse the shared textured materials', allShared, `${setA.size} + ${setB.size} materials`);
  check('shared materials are not disposed by individual landmarks',
    a.disposeMaterials === undefined && b.disposeMaterials === undefined);

  const own = buildLandmarkMesh(scene, locA, 0.3);
  check('standalone builds still create (and own) their materials', typeof own.disposeMaterials === 'function');
  own.root.dispose(false, true);
  own.disposeMaterials?.();

  shared.dispose();
}

// --- 6. streaming a landmark OUT must not kill shared materials/shadow map ---
// Regression: the unload path used to dispose the instance root with
// disposeMaterialAndTextures=true, which disposed the shared per-biome materials
// and, through their texture set, the world's single shadow map (uShadowMap).
// Every shadow-sampling ShaderMaterial then reported isReady()===false and the
// whole world (terrain, foliage, landmarks) stopped rendering.
{
  const shared = createLandmarkMaterials(scene, 'autumn');
  // Stand-in for the shadow map, bound exactly like bindShadowUniforms() does.
  const shadowState = { disposed: false };
  const shadowMap = { dispose: () => { shadowState.disposed = true; } } as unknown as BaseTexture;
  const shadowMats = [shared.stone, shared.masonry, shared.accent];
  for (const m of shadowMats) m.setTexture('uShadowMap', shadowMap);

  const loc: LocationDef = { id: 'un_a', biome: 'autumn', x: 5, y: 0, z: 5, kind: 'ruin' };
  const leaving = buildLandmarkMesh(scene, loc, 0.4, shared);
  const staying = buildLandmarkMesh(scene, { ...loc, id: 'un_b', x: 60 }, 0.9, shared);
  check('two landmarks share one material set before unload',
    leaving.root.getChildMeshes().length > 0 && staying.root.getChildMeshes().length > 0);

  disposeLandmarkInstance(leaving.root);

  check('landmark unload disposes the instance meshes',
    leaving.root.getChildMeshes().length === 0,
    `${leaving.root.getChildMeshes().length} left`);
  check('landmark unload never disposes the shared shadow map',
    shadowState.disposed === false);
  check('shared materials keep their shadow-map binding after unload',
    shadowMats.every((m) => m.getActiveTextures().some((t) => t === shadowMap)),
    `${shared.stone.getActiveTextures().length} active textures`);

  const survivorMeshes = staying.root.getChildMeshes();
  const survivorsStyled = survivorMeshes.length > 0 && survivorMeshes.every(
    (m) => m.material === shared.stone || m.material === shared.masonry
      || m.material === shared.accent || m.material === shared.glow,
  );
  check('the landmark that stays keeps its shared materials', survivorsStyled,
    `${survivorMeshes.length} meshes, styled ${survivorMeshes.filter((m) => !!m.material).length}`);
  const fresh = buildLandmarkMesh(scene, { ...loc, id: 'un_c', x: 120 }, 0.2, shared);
  check('a new landmark can still be built on the surviving materials',
    fresh.root.getChildMeshes().length > 0 && fresh.root.getChildMeshes().every((m) => !!m.material));

  disposeLandmarkInstance(fresh.root);
  disposeLandmarkInstance(staying.root);
  shared.dispose();
}

engine.dispose();

console.log(`\n=== ${passed}/${passed + failed} passed ===`);
if (failed > 0) throw new Error(`${failed} world-builder checks failed`);
