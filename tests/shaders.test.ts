// Headless shader-source guards — no WebGL required.
//
// The foliage vertex shader includes Babylon's `instancesDeclaration` chunk, which
// already declares `uniform mat4 world;` for the non-instanced path (WORLD_UBO is
// never defined for our ShaderMaterials). Declaring it a second time is a hard GLSL
// error ("'world' : redefinition"), so the effect never compiles and every mesh
// using it silently disappears from the world.
import { Effect } from '@babylonjs/core';
import '../src/game/shaders';

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) { passed++; console.log(`PASS ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}

const WORLD_DECL = /uniform\s+mat4\s+world\s*;/;

/** Strip `//` line comments so explanatory notes in the source are not "code". */
function codeOnly(src: string): string {
  return src.split('\n').map((line) => {
    const i = line.indexOf('//');
    return i === -1 ? line : line.slice(0, i);
  }).join('\n');
}

const foliageVert = codeOnly(Effect.ShadersStore['cloudlineFoliageVertexShader'] ?? '');
check('foliage vertex shader is registered', foliageVert.length > 0);
check(
  'foliage vertex shader lets instancesDeclaration own the world uniform',
  foliageVert.includes('#include<instancesDeclaration>') && !WORLD_DECL.test(foliageVert),
  WORLD_DECL.test(foliageVert) ? 'declares world a second time' : 'single declaration via include',
);

// Shaders that do NOT pull in the chunk must declare `world` themselves.
const standaloneWorldShaders = [
  'cloudlineTerrainVertexShader',
  'cloudlineWaterVertexShader',
  'cloudlineCloudVertexShader',
  'cloudlineStoneVertexShader',
];
for (const key of standaloneWorldShaders) {
  const src = codeOnly(Effect.ShadersStore[key] ?? '');
  const includesChunk = src.includes('#include<instancesDeclaration>');
  check(`${key} declares world exactly once`, WORLD_DECL.test(src) !== includesChunk,
    includesChunk ? 'includes instancesDeclaration' : 'standalone declaration');
}

// The shadow-sampling helper is inlined into these fragment shaders, so the shadow
// map uniform and its sampling must survive in the final source.
for (const key of ['cloudlineTerrainFragmentShader', 'cloudlineFoliageFragmentShader']) {
  const src = codeOnly(Effect.ShadersStore[key] ?? '');
  check(`${key} declares and samples uShadowMap`,
    /uniform\s+sampler2D\s+uShadowMap\s*;/.test(src) && /texture2D\(\s*uShadowMap/.test(src));
}

console.log(`\n=== ${passed}/${passed + failed} passed ===`);
if (failed > 0) throw new Error(`${failed} shader-source checks failed`);
