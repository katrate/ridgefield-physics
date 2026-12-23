// Headless world-builder tests — Babylon NullEngine, no WebGL required.
import { NullEngine, Scene } from '@babylonjs/core';
import { buildBlossomTreeTemplate, buildLandmarkMesh, buildTreeTemplate } from '../src/game/worldBuilder';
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

engine.dispose();

console.log(`\n=== ${passed}/${passed + failed} passed ===`);
if (failed > 0) throw new Error(`${failed} world-builder checks failed`);
