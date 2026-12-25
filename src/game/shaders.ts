import { Color3, Effect, Matrix, Scene, ShaderMaterial, Texture, Vector2, Vector3 } from '@babylonjs/core';

// ==================== SOFT DIRECTIONAL SHADOW-MAP PCF (shared by terrain & foliage) ====================
// Samples the Babylon ShadowGenerator depth target directly: depth is stored per
// pixel (float/half-float texture; RGBA-packed only on hardware without float
// render targets — uShadowPacked selects between the two encodings at runtime).
// A 9-tap Poisson disk at ~2 texel radius gives a soft, natural penumbra.
const SHADOW_PCF_GLSL = `
  uniform sampler2D uShadowMap;
  uniform mat4 uShadowMatrix;
  uniform vec2 uShadowDepthValues;
  uniform float uShadowBias;
  uniform float uShadowTexel;
  uniform float uShadowPacked;
  uniform float uShadowStrength;

  float shadowUnpack(vec4 c) {
    return dot(c, vec4(1.0 / (255.0 * 255.0 * 255.0), 1.0 / (255.0 * 255.0), 1.0 / 255.0, 1.0));
  }

  float shadowRead(vec2 uv) {
    vec4 s = texture2D(uShadowMap, uv);
    return mix(s.x, shadowUnpack(s), uShadowPacked);
  }

  // 1.0 = fully lit, 0.0 = fully shadowed
  float softShadow(vec3 worldPos) {
    if (uShadowStrength < 0.01) return 1.0;
    vec4 clip = uShadowMatrix * vec4(worldPos, 1.0);
    if (clip.w <= 0.00001) return 1.0;
    vec3 ndc = clip.xyz / clip.w;
    vec2 uv = ndc.xy * 0.5 + 0.5;
    if (uv.x < 0.004 || uv.x > 0.996 || uv.y < 0.004 || uv.y > 0.996) return 1.0;
    float ref = (ndc.z + uShadowDepthValues.x) / uShadowDepthValues.y + uShadowBias;
    if (ref > 1.0 || ref < 0.0) return 1.0;
    float r = uShadowTexel * 2.1;
    float lit = step(ref, shadowRead(uv));
    lit += step(ref, shadowRead(uv + vec2( 0.94201624, -0.39906216) * r));
    lit += step(ref, shadowRead(uv + vec2(-0.94201624, -0.39906216) * r));
    lit += step(ref, shadowRead(uv + vec2(-0.09418410, -0.92938870) * r));
    lit += step(ref, shadowRead(uv + vec2( 0.34495938,  0.29387760) * r));
    lit += step(ref, shadowRead(uv + vec2(-0.91588581,  0.45771432) * r));
    lit += step(ref, shadowRead(uv + vec2(-0.81544232, -0.87912464) * r));
    lit += step(ref, shadowRead(uv + vec2(-0.38277543,  0.27676845) * r));
    lit += step(ref, shadowRead(uv + vec2( 0.97484398,  0.75648379) * r));
    lit /= 9.0;
    return mix(1.0, lit, uShadowStrength);
  }
`;

const SHADOW_UNIFORM_NAMES = [
  'uShadowMap',
  'uShadowMatrix',
  'uShadowDepthValues',
  'uShadowBias',
  'uShadowTexel',
  'uShadowPacked',
  'uShadowStrength',
];

export interface ShadowUniformState {
  map: Texture;
  matrix: Matrix;
  depthValues: Vector2;
  bias: number;
  texel: number;
  packed: boolean;
  strength: number;
}

/** Bind the full shadow uniform block (map + matrix + encoding) to a material. */
export function bindShadowUniforms(mat: ShaderMaterial, state: ShadowUniformState): void {
  mat.setTexture('uShadowMap', state.map);
  mat.setMatrix('uShadowMatrix', state.matrix);
  mat.setVector2('uShadowDepthValues', state.depthValues);
  mat.setFloat('uShadowBias', state.bias);
  mat.setFloat('uShadowTexel', state.texel);
  mat.setFloat('uShadowPacked', state.packed ? 1 : 0);
  mat.setFloat('uShadowStrength', state.strength);
}

/** Per-frame refresh of the cheap shadow uniforms (matrix/encoding/strength). */
export function updateShadowUniforms(
  mat: ShaderMaterial,
  matrix: Matrix,
  depthValues: Vector2,
  bias: number,
  texel: number,
  packed: boolean,
  strength: number,
): void {
  mat.setMatrix('uShadowMatrix', matrix);
  mat.setVector2('uShadowDepthValues', depthValues);
  mat.setFloat('uShadowBias', bias);
  mat.setFloat('uShadowTexel', texel);
  mat.setFloat('uShadowPacked', packed ? 1 : 0);
  mat.setFloat('uShadowStrength', strength);
}

// ==================== DYNAMIC DAY-NIGHT ATMOSPHERIC SKY SHADER ====================
Effect.ShadersStore['cloudlineSkyVertexShader'] = `
  precision highp float;
  attribute vec3 position;
  uniform mat4 worldViewProjection;
  varying vec3 vWorldDir;
  void main() {
    vWorldDir = normalize(position + vec3(0.0, 0.0001, 0.0));
    gl_Position = worldViewProjection * vec4(position, 1.0);
  }
`;

Effect.ShadersStore['cloudlineSkyFragmentShader'] = `
  precision highp float;
  varying vec3 vWorldDir;
  uniform vec3 uZenithColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uGroundColor;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  uniform float uNightAmount;
  uniform float uTime;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 3; i++) {
      v += a * vnoise(p);
      p = rot * p * 2.07;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vWorldDir + vec3(0.0, 0.0001, 0.0));
    vec3 sunD = normalize(uSunDir + vec3(0.0, 0.0001, 0.0));
    float h = dir.y;

    float upper = pow(max(h, 0.0001), 0.52);
    vec3 sky = mix(uHorizonColor, uZenithColor, upper);

    // Subtle realistic atmospheric horizon haze + solar azimuth warmth
    float band = exp(-abs(h) * 8.2);
    float sunGlowHorizon = pow(max(dot(vec3(dir.x, 0.0, dir.z), vec3(sunD.x, 0.0, sunD.z)), 0.0001), 2.5);
    sky = mix(sky, mix(uHorizonColor, uSunColor, 0.36 + sunGlowHorizon * 0.38), band * 0.68);

    if (h < 0.0) {
      sky = mix(uHorizonColor, uGroundColor, pow(clamp(-h * 2.8, 0.0001, 1.0), 0.72));
    }

    // Mie sun scattering halo + soft crisp solar disc
    float sunDot = max(dot(dir, sunD), 0.0);
    float dayVis = 1.0 - smoothstep(0.62, 0.96, uNightAmount);
    float wideGlow = pow(max(sunDot, 0.0001), 5.0) * 0.34 * dayVis;
    float midGlow = pow(max(sunDot, 0.0001), 44.0) * 0.52 * dayVis;
    float sunDisc = smoothstep(0.9972, 0.9990, dot(dir, sunD)) * dayVis;
    sky += uSunColor * (wideGlow + midGlow + sunDisc * 1.6);

    // Silver moon opposite sun at dusk/night
    vec3 moonD = -sunD;
    float moonVis = smoothstep(0.35, 0.9, uNightAmount);
    float moonDot = max(dot(dir, moonD), 0.0);
    float moonHalo = pow(max(moonDot, 0.0001), 26.0) * 0.24 * moonVis;
    float moonDisc = smoothstep(0.9982, 0.9990, dot(dir, moonD)) * moonVis;
    sky += vec3(0.76, 0.86, 1.0) * (moonHalo + moonDisc * 1.15);

    // Crisp twinkling starfield above horizon at night
    if (h > 0.06 && uNightAmount > 0.22) {
      vec2 suv = floor(dir.xz / max(h, 0.08) * 155.0);
      float st = hash21(suv);
      if (st > 0.9925) {
        float twinkle = 0.65 + 0.35 * sin(uTime * 2.6 + st * 90.0);
        float starMask = smoothstep(0.06, 0.32, h) * smoothstep(0.22, 0.88, uNightAmount);
        sky += vec3(0.88, 0.93, 1.0) * twinkle * starMask * 0.92;
      }
    }

    // Layered high-altitude stratus/cirrus wisps & distant atmospheric cloud deck
    if (h > 0.015) {
      vec2 cuv = dir.xz / (h + 0.14) * 1.45 + vec2(uTime * 0.0036, uTime * 0.0014);
      float c1 = fbm(cuv);
      float c2 = fbm(cuv * 2.35 - vec2(uTime * 0.0022, 0.001));
      float cloud = smoothstep(0.45, 0.8, c1 * 0.68 + c2 * 0.38);
      float horizonFade = smoothstep(0.015, 0.22, h);
      vec3 cloudShadow = mix(uZenithColor * 0.78, uHorizonColor * 0.88, 0.62);
      vec3 cloudLit = mix(vec3(0.94, 0.93, 0.9), uSunColor * 1.14, 0.45 + pow(max(sunDot, 0.0001), 3.0) * 0.34);
      cloudLit = mix(cloudLit, vec3(0.38, 0.48, 0.64), uNightAmount * 0.8);
      vec3 cloudCol = mix(cloudShadow, cloudLit, smoothstep(0.4, 0.76, c2) * 0.7 + pow(max(sunDot, 0.0001), 2.0) * 0.3);
      sky = mix(sky, cloudCol, cloud * horizonFade * mix(0.68, 0.34, uNightAmount));
    }

    gl_FragColor = vec4(clamp(sky, 0.0, 2.0), 1.0);
  }
`;

// ==================== NATURAL MICRO-BUMP FOREST FLOOR & TERRAIN SHADER ====================
Effect.ShadersStore['cloudlineTerrainVertexShader'] = `
  precision highp float;
  attribute vec3 position;
  attribute vec3 normal;
  attribute vec4 color;
  uniform mat4 world;
  uniform mat4 worldViewProjection;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying vec3 vColor;
  void main() {
    vec4 wp = world * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormal = normalize(mat3(world) * normal + vec3(0.0, 0.0001, 0.0));
    vColor = color.rgb;
    gl_Position = worldViewProjection * vec4(position, 1.0);
  }
`;

Effect.ShadersStore['cloudlineTerrainFragmentShader'] = `
  precision highp float;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying vec3 vColor;

  uniform vec3 uCamPos;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uAmbientColor;
  uniform vec3 uFogColor;
  uniform vec3 uHorizonColor;
  uniform float uFogDensity;
  uniform float uNightAmount;
  uniform float uTime;
  uniform float uLavaGlow;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.5);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float rockHeight(vec2 p) {
    return vnoise(p * 0.09) * 0.6 + vnoise(p * 0.28 + vec2(13.1, 7.7)) * 0.4;
  }

${SHADOW_PCF_GLSL}

  void main() {
    vec3 N = normalize(vNormal + vec3(0.0, 0.0001, 0.0));
    vec3 L = normalize(uSunDir + vec3(0.0, 0.0001, 0.0));
    vec3 V = normalize(uCamPos - vWorldPos + vec3(0.0, 0.0001, 0.0));

    float dist = length(uCamPos - vWorldPos);
    float slope = 1.0 - clamp(N.y, 0.0, 1.0);

    // Lightweight procedural micro-bump & grain (reused for albedo, slope strata & forest dapple)
    float g1 = vnoise(vWorldPos.xz * 0.055);
    float g2 = vnoise(vWorldPos.xz * 0.23 + vec2(17.3, 9.1));
    float h0 = g1 * 0.6 + g2 * 0.4;
    if (dist < 620.0) {
      float eps = mix(0.6, 2.0, clamp(dist / 620.0, 0.0, 1.0));
      float hx = rockHeight(vWorldPos.xz + vec2(eps, 0.0));
      float hz = rockHeight(vWorldPos.xz + vec2(0.0, eps));
      float bumpStrength = mix(0.28, 0.78, smoothstep(0.16, 0.58, slope)) * (1.0 - smoothstep(280.0, 620.0, dist));
      N = normalize(N + vec3((h0 - hx) * bumpStrength, 0.0, (h0 - hz) * bumpStrength));
    }

    float strata = sin(vWorldPos.y * 0.72 + g1 * 3.1) * 0.5 + 0.5;
    float detail = mix(0.7, 1.22, h0);

    vec3 albedo = vColor * detail;

    // Cliff strata bands and weathered rock crevices
    float cliffMask = smoothstep(0.16, 0.52, slope);
    albedo *= mix(1.0, 0.68 + strata * 0.42, cliffMask * 0.85);

    // Grounded damp soil near waterline
    float wet = 1.0 - smoothstep(1.8, 5.5, vWorldPos.y);
    albedo *= mix(1.0, 0.62, wet * 0.78);

    // Canopy shadow dapple on forested hillsides
    float forestDapple = (1.0 - cliffMask) * smoothstep(3.5, 42.0, vWorldPos.y);
    albedo *= mix(1.0, mix(0.66, 1.06, smoothstep(0.28, 0.72, h0)), forestDapple * 0.68);

    // Matte natural diffuse lighting (Oren-Nayar-inspired soft shadow wrap, NO plastic shine)
    float ndl = dot(N, L);
    float wrapDiff = clamp((ndl + 0.18) / 1.18, 0.0001, 1.0);
    float sunLight = pow(wrapDiff, 1.28);

    // Soft directional shadows cast by streamed props, landmarks & the glider
    float shadow = softShadow(vWorldPos);

    float hemiMix = N.y * 0.5 + 0.5;
    vec3 hemiLight = mix(uAmbientColor * 0.44, uAmbientColor * 1.12, hemiMix);
    float valleyAO = mix(0.64, 1.04, smoothstep(0.0, 68.0, vWorldPos.y));

    vec3 lit = albedo * (hemiLight * 0.86 + uSunColor * sunLight * 1.22 * shadow) * valleyAO;

    // Subtle atmospheric backlit rim on ridges
    float rim = pow(max(1.0 - max(dot(N, V), 0.0), 0.0001), 3.8);
    float sunFace = smoothstep(-0.1, 0.88, dot(-V, L));
    lit += uSunColor * rim * sunFace * 0.14 * (1.0 - uNightAmount * 0.7);

    // Specular strictly on wet shoreline rocks & crisp snow/glacier ice
    float snowMask = smoothstep(0.76, 0.9, dot(vColor, vec3(0.333)));
    float specMask = max(snowMask * 0.25, wet * 0.35);
    if (specMask > 0.02) {
      vec3 H = normalize(L + V + vec3(0.0, 0.0001, 0.0));
      lit += uSunColor * pow(max(dot(N, H), 0.0001), 64.0) * specMask * shadow;
    }

    // Glowing magma rivers in Caldera (vivid at dusk/night)
    float lavaMask = smoothstep(0.42, 0.78, vColor.r - vColor.b) * (1.0 - smoothstep(3.0, 18.0, vWorldPos.y)) * uLavaGlow;
    if (lavaMask > 0.01) {
      float pulse = 0.88 + 0.3 * sin(uTime * 1.9 + vWorldPos.x * 0.08 + vWorldPos.z * 0.07);
      lit += vec3(1.2, 0.38, 0.08) * lavaMask * pulse * (1.2 + uNightAmount * 0.8);
    }

    // Lush valley ground mist + true exponential aerial perspective
    float lowMist = (1.0 - smoothstep(5.0, 56.0, vWorldPos.y)) * (1.0 - exp(-dist * 0.0024)) * 0.48;
    float fogFactor = 1.0 - exp(-pow(max(dist * uFogDensity, 0.0001), 1.65));
    float totalHaze = clamp(max(fogFactor, lowMist), 0.0, 1.0);

    float sunView = pow(max(dot(normalize(vWorldPos - uCamPos + vec3(0.0, 0.0001, 0.0)), L), 0.0001), 3.6);
    vec3 aerialColor = mix(uFogColor, mix(uHorizonColor, uSunColor, 0.42), sunView * 0.56 * (1.0 - uNightAmount * 0.55));

    vec3 finalCol = clamp(mix(lit, aerialColor, totalHaze), 0.0, 2.0);
    gl_FragColor = vec4(finalCol, 1.0);
  }
`;

// ==================== AAA MATTE FOLIAGE, BARK & BOULDER SHADER (MATCHES TERRAIN HAZE!) ====================
Effect.ShadersStore['cloudlineFoliageVertexShader'] = `
  precision highp float;
  attribute vec3 position;
  attribute vec3 normal;
  attribute vec2 uv;
  attribute vec4 color;
  // instancesDeclaration already declares "uniform mat4 world;" (WORLD_UBO is never
  // defined here); declaring it again is a hard GLSL redefinition error that fails
  // the whole foliage effect, leaving every tree, bush and boulder invisible.
  #include<instancesDeclaration>
  uniform mat4 viewProjection;
  uniform float uTime;
  uniform float uWindStrength;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  varying vec3 vNormal;
  varying vec2 vUv;
  varying vec3 vColor;
  void main() {
    #include<instancesVertex>
    vec4 wp = finalWorld * vec4(position, 1.0);
    // Natural wind sway anchored near trunk base + gentle crown breeze flutter
    if (uWindStrength > 0.001) {
      float heightMask = clamp((position.y - 1.2) * 0.06, 0.0, 1.0);
      float swayPhase = uTime * 1.15 + wp.x * 0.085 + wp.z * 0.072;
      float flutter = sin(uTime * 2.7 + position.x * 1.9 + position.z * 2.1 + wp.y * 0.8) * 0.14;
      wp.x += (sin(swayPhase) + flutter) * uWindStrength * heightMask;
      wp.z += (cos(swayPhase * 0.83) + flutter * 0.8) * uWindStrength * 0.72 * heightMask;
      wp.y += sin(uTime * 2.1 + position.x * 1.3 - position.z * 1.5) * uWindStrength * 0.06 * heightMask;
    }
    vWorldPos = wp.xyz;
    vLocalPos = position;
    vNormal = normalize(mat3(finalWorld) * normal + vec3(0.0, 0.0001, 0.0));
    vUv = uv;
    vColor = color.rgb;
    gl_Position = viewProjection * wp;
  }
`;

Effect.ShadersStore['cloudlineFoliageFragmentShader'] = `
  precision highp float;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  varying vec3 vNormal;
  varying vec2 vUv;
  varying vec3 vColor;

  uniform sampler2D uTex;
  uniform float uUseTex;
  uniform float uAlphaCutoff;
  uniform float uLeafDetail;
  uniform vec3 uCamPos;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uAmbientColor;
  uniform vec3 uFogColor;
  uniform vec3 uHorizonColor;
  uniform float uFogDensity;
  uniform float uNightAmount;
  uniform float uTranslucency;
  uniform vec3 uEmissive;

  // Fast 3D trigonometric hash for crisp matte leaf/needle breakup with zero texture swimming
  float leafClusterNoise(vec3 p) {
    float a = sin(p.x * 2.1 + sin(p.z * 1.7 + p.y * 1.3));
    float b = cos(p.z * 2.5 - sin(p.x * 1.9 - p.y * 2.2));
    float c = sin(p.y * 3.1 + p.x * 1.6 - p.z * 1.4);
    return (a + b + c) * 0.16666 + 0.5;
  }

${SHADOW_PCF_GLSL}

  void main() {
    vec4 texCol = vec4(1.0);
    if (uUseTex > 0.5) {
      texCol = texture2D(uTex, vUv);
      if (uAlphaCutoff > 0.01 && texCol.a < uAlphaCutoff) {
        discard;
      }
    }

    vec3 N = normalize(vNormal + vec3(0.0, 0.0001, 0.0));
    vec3 L = normalize(uSunDir + vec3(0.0, 0.0001, 0.0));
    vec3 V = normalize(uCamPos - vWorldPos + vec3(0.0, 0.0001, 0.0));
    if (!gl_FrontFacing) N = -N;

    float dist = length(uCamPos - vWorldPos);

    // Subtle per-tree world variation so groves look richly varied, never cloned
    float treeHash = fract(sin(dot(floor(vWorldPos.xz * 0.11), vec2(12.9898, 78.233))) * 43758.5453);
    float treeVar = 0.87 + 0.26 * treeHash;
    vec3 albedo = vColor * texCol.rgb * treeVar;

    // Multi-scale procedural leaf/needle stipple & crevice occlusion (eliminates smooth plastic look!)
    if (uLeafDetail > 0.01) {
      float detailFade = 1.0 - smoothstep(220.0, 560.0, dist);
      float macro = leafClusterNoise(vLocalPos * 1.15 + treeHash * 6.28);
      float micro = leafClusterNoise(vLocalPos * 3.9 + vec3(2.3, -1.7, 4.1));
      float dapple = mix(0.84, 1.14, macro * 0.65 + micro * 0.35);
      // Warm sunlit tips vs slightly cooler shaded inner crevices
      float crevice = smoothstep(0.2, 0.82, macro);
      albedo *= mix(1.0, dapple, uLeafDetail * (0.45 + 0.55 * detailFade));
      albedo *= mix(vec3(0.86, 0.90, 0.96), vec3(1.04, 1.02, 0.94), crevice * uLeafDetail * 0.55);

      // Gentle perturbed shading normal so curved crowns read as tufted overlapping leaves
      vec3 leafPerturb = vec3(macro - 0.5, (micro - 0.5) * 0.7, (macro - micro) * 0.85);
      N = normalize(N + leafPerturb * (0.46 * uLeafDetail * detailFade) + vec3(0.0, 0.0001, 0.0));
    }

    // Soft wrap diffuse lighting — zero plastic specular sheen!
    float ndl = dot(N, L);
    float wrapDiff = clamp((ndl + 0.45) / 1.45, 0.0001, 1.0);
    float hemiMix = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 hemi = mix(uAmbientColor * 0.44, uAmbientColor * 1.18, hemiMix);

    // Soft directional shadows shared with the terrain (trees shadow each other)
    float shadow = softShadow(vWorldPos);

    vec3 lit = albedo * (hemi * 0.9 + uSunColor * wrapDiff * 1.12 * shadow);

    // Subtle sunlit foliage rim glow & subsurface scattering filtering through leaves/needles
    if (uTranslucency > 0.01) {
      float back = pow(max(dot(-V, L), 0.0001), 2.3);
      float edge = pow(max(1.0 - max(dot(N, V), 0.0), 0.0001), 2.4);
      float sunUp = clamp(L.y * 2.5 + 0.35, 0.0, 1.0) * (1.0 - uNightAmount * 0.78);
      lit += albedo * uSunColor * (back * 0.95 * shadow + edge * 0.24) * uTranslucency * sunUp;
    }
    lit += uEmissive;

    // Exact same valley ground mist + aerial perspective haze as terrain so forests melt seamlessly into hills
    float lowMist = (1.0 - smoothstep(5.0, 56.0, vWorldPos.y)) * (1.0 - exp(-dist * 0.0024)) * 0.48;
    float fogFactor = 1.0 - exp(-pow(max(dist * uFogDensity, 0.0001), 1.65));
    float totalHaze = clamp(max(fogFactor, lowMist), 0.0, 1.0);

    float sunView = pow(max(dot(normalize(vWorldPos - uCamPos + vec3(0.0, 0.0001, 0.0)), L), 0.0001), 3.6);
    vec3 aerialColor = mix(uFogColor, mix(uHorizonColor, uSunColor, 0.42), sunView * 0.56 * (1.0 - uNightAmount * 0.55));

    vec3 finalCol = clamp(mix(lit, aerialColor, totalHaze), 0.0, 2.0);
    gl_FragColor = vec4(finalCol, 1.0);
  }
`;

// ==================== ANIMATED SHIMMERING WATER SHADER ====================
Effect.ShadersStore['cloudlineWaterVertexShader'] = `
  precision highp float;
  attribute vec3 position;
  uniform mat4 world;
  uniform mat4 worldViewProjection;
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = world * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = worldViewProjection * vec4(position, 1.0);
  }
`;

Effect.ShadersStore['cloudlineWaterFragmentShader'] = `
  precision highp float;
  varying vec3 vWorldPos;

  uniform vec3 uCamPos;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uWaterDeep;
  uniform vec3 uWaterShallow;
  uniform vec3 uHorizonColor;
  uniform vec3 uZenithColor;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform float uTime;

  float wave(vec2 p, float t) {
    float w = sin(p.x * 0.08 + t * 1.15) * cos(p.y * 0.065 - t * 0.9);
    w += sin((p.x * 0.14 - p.y * 0.11) + t * 1.7) * 0.5;
    w += cos((p.x * 0.27 + p.y * 0.23) - t * 2.15) * 0.25;
    return w;
  }

  void main() {
    vec2 p = vWorldPos.xz;
    float e = 0.8;
    float h0 = wave(p, uTime);
    float hx = wave(p + vec2(e, 0.0), uTime);
    float hz = wave(p + vec2(0.0, e), uTime);
    vec3 N = normalize(vec3((h0 - hx) * 0.32, 1.0, (h0 - hz) * 0.32));

    vec3 V = normalize(uCamPos - vWorldPos + vec3(0.0, 0.0001, 0.0));
    vec3 L = normalize(uSunDir + vec3(0.0, 0.0001, 0.0));
    vec3 R = reflect(-V, N);

    float fresnel = pow(max(1.0 - max(dot(N, V), 0.0), 0.0001), 3.6);
    vec3 skyRefl = mix(uHorizonColor, uZenithColor, clamp(R.y * 0.85, 0.0, 1.0));

    vec3 H = normalize(L + V + vec3(0.0, 0.0001, 0.0));
    float spec = pow(max(dot(N, H), 0.0001), 190.0) * 1.8 + pow(max(dot(N, H), 0.0001), 28.0) * 0.2;

    float shimmer = smoothstep(-0.2, 1.1, h0) * 0.14;
    vec3 baseWater = mix(uWaterDeep, uWaterShallow, clamp(fresnel * 0.65 + shimmer, 0.0, 1.0));
    vec3 col = mix(baseWater, skyRefl, fresnel * 0.68) + uSunColor * spec;

    float dist = length(uCamPos - vWorldPos);
    float fogFactor = 1.0 - exp(-pow(max(dist * uFogDensity * 0.98, 0.0001), 1.65));
    col = clamp(mix(col, mix(uFogColor, uHorizonColor, 0.5), clamp(fogFactor, 0.0, 1.0)), 0.0, 2.0);

    gl_FragColor = vec4(col, 0.93);
  }
`;

// ==================== SOFT FEATHERED VOLUMETRIC-FEEL CLOUD SHADER ====================
Effect.ShadersStore['cloudlineCloudVertexShader'] = `
  precision highp float;
  attribute vec3 position;
  attribute vec3 normal;
  attribute vec2 uv;
  uniform mat4 world;
  uniform mat4 worldViewProjection;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying vec2 vUv;
  void main() {
    vec4 wp = world * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormal = normalize(mat3(world) * normal + vec3(0.0, 0.0001, 0.0));
    vUv = uv;
    gl_Position = worldViewProjection * vec4(position, 1.0);
  }
`;

Effect.ShadersStore['cloudlineCloudFragmentShader'] = `
  precision highp float;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying vec2 vUv;
  uniform vec3 uCamPos;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uShadowColor;
  uniform vec3 uFogColor;
  uniform float uFogDensity;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.5);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  void main() {
    vec3 N = normalize(vNormal + vec3(0.0, 0.0001, 0.0));
    vec3 L = normalize(uSunDir + vec3(0.0, 0.0001, 0.0));
    vec3 V = normalize(uCamPos - vWorldPos + vec3(0.0, 0.0001, 0.0));

    // Soft radial + wispy fBM erosion so clouds look airy and fluffy, never hard plastic spheres
    vec2 d = (vUv - 0.5) * 2.0;
    float radial = 1.0 - smoothstep(0.25, 0.98, length(d));
    float wisp = vnoise(vWorldPos.xz * 0.018) * 0.65 + vnoise(vWorldPos.xz * 0.052) * 0.35;
    float shape = radial * smoothstep(0.2, 0.78, wisp + radial * 0.35);
    if (shape < 0.02) discard;

    float top = clamp(wisp * 0.65 + radial * 0.45, 0.0, 1.0);
    float sunWrap = clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
    float silver = pow(max(dot(-V, L), 0.0001), 3.0) * 0.45;
    vec3 base = mix(uShadowColor * 0.92, mix(vec3(0.95, 0.94, 0.91), uSunColor, 0.38), top * 0.62 + sunWrap * 0.42);
    base += uSunColor * silver;

    float dist = length(uCamPos - vWorldPos);
    float fog = clamp(1.0 - exp(-pow(max(dist * uFogDensity * 0.72, 0.0001), 1.85)), 0.0, 1.0);
    vec3 col = mix(base, uFogColor, fog * 0.72);
    float alpha = shape * mix(0.66, 0.0, smoothstep(0.65, 1.0, fog));
    gl_FragColor = vec4(clamp(col, 0.0, 2.0), alpha);
  }
`;

export function createSkyMaterial(scene: Scene): ShaderMaterial {
  const mat = new ShaderMaterial(
    'cloudlineSkyMat',
    scene,
    { vertex: 'cloudlineSky', fragment: 'cloudlineSky' },
    {
      attributes: ['position'],
      uniforms: [
        'worldViewProjection',
        'uZenithColor',
        'uHorizonColor',
        'uGroundColor',
        'uSunColor',
        'uSunDir',
        'uNightAmount',
        'uTime',
      ],
    },
  );
  mat.backFaceCulling = false;
  mat.disableDepthWrite = true;
  mat.setColor3('uZenithColor', new Color3(0.15, 0.36, 0.68));
  mat.setColor3('uHorizonColor', new Color3(0.92, 0.85, 0.74));
  mat.setColor3('uGroundColor', new Color3(0.55, 0.68, 0.76));
  mat.setColor3('uSunColor', new Color3(1.0, 0.88, 0.66));
  mat.setVector3('uSunDir', new Vector3(0.45, 0.28, 0.85));
  mat.setFloat('uNightAmount', 0);
  mat.setFloat('uTime', 0);
  return mat;
}

export function createTerrainMaterial(scene: Scene): ShaderMaterial {
  const mat = new ShaderMaterial(
    'cloudlineTerrainMat',
    scene,
    { vertex: 'cloudlineTerrain', fragment: 'cloudlineTerrain' },
    {
      attributes: ['position', 'normal', 'color'],
      uniforms: [
        'world',
        'worldViewProjection',
        'uCamPos',
        'uSunDir',
        'uSunColor',
        'uAmbientColor',
        'uFogColor',
        'uHorizonColor',
        'uFogDensity',
        'uNightAmount',
        'uTime',
        'uLavaGlow',
        ...SHADOW_UNIFORM_NAMES,
      ],
      samplers: ['uShadowMap'],
    },
  );
  mat.setVector3('uCamPos', Vector3.Zero());
  mat.setVector3('uSunDir', new Vector3(0.45, 0.28, 0.85));
  mat.setColor3('uSunColor', new Color3(1.0, 0.88, 0.66));
  mat.setColor3('uAmbientColor', new Color3(0.46, 0.62, 0.72));
  mat.setColor3('uFogColor', new Color3(0.72, 0.81, 0.82));
  mat.setColor3('uHorizonColor', new Color3(0.92, 0.85, 0.74));
  mat.setFloat('uFogDensity', 0.0008);
  mat.setFloat('uNightAmount', 0);
  mat.setFloat('uTime', 0);
  mat.setFloat('uLavaGlow', 0.16);
  return mat;
}

export interface FoliageMatOptions {
  tex?: Texture;
  alphaCutoff?: number;
  leafDetail?: number;
  windStrength?: number;
  translucency?: number;
  backFaceCulling?: boolean;
  emissive?: Color3;
}

export function createFoliageMaterial(scene: Scene, name: string, opts: FoliageMatOptions = {}): ShaderMaterial {
  const mat = new ShaderMaterial(
    name,
    scene,
    { vertex: 'cloudlineFoliage', fragment: 'cloudlineFoliage' },
    {
      attributes: ['position', 'normal', 'uv', 'color'],
      uniforms: [
        'world',
        'viewProjection',
        'uTime',
        'uWindStrength',
        'uUseTex',
        'uAlphaCutoff',
        'uLeafDetail',
        'uCamPos',
        'uSunDir',
        'uSunColor',
        'uAmbientColor',
        'uFogColor',
        'uHorizonColor',
        'uFogDensity',
        'uNightAmount',
        'uTranslucency',
        'uEmissive',
        ...SHADOW_UNIFORM_NAMES,
      ],
      samplers: ['uTex', 'uShadowMap'],
    },
  );
  mat.backFaceCulling = opts.backFaceCulling ?? true;
  if (opts.tex) {
    mat.setTexture('uTex', opts.tex);
    mat.setFloat('uUseTex', 1);
  } else {
    mat.setFloat('uUseTex', 0);
  }
  mat.setFloat('uAlphaCutoff', opts.alphaCutoff ?? 0);
  mat.setFloat('uLeafDetail', opts.leafDetail ?? 0);
  mat.setFloat('uWindStrength', opts.windStrength ?? 0);
  mat.setFloat('uTranslucency', opts.translucency ?? 0);
  mat.setColor3('uEmissive', opts.emissive ?? new Color3(0, 0, 0));
  mat.setVector3('uCamPos', Vector3.Zero());
  mat.setVector3('uSunDir', new Vector3(0.45, 0.28, 0.85));
  mat.setColor3('uSunColor', new Color3(1.0, 0.88, 0.66));
  mat.setColor3('uAmbientColor', new Color3(0.46, 0.62, 0.72));
  mat.setColor3('uFogColor', new Color3(0.72, 0.81, 0.82));
  mat.setColor3('uHorizonColor', new Color3(0.92, 0.85, 0.74));
  mat.setFloat('uFogDensity', 0.0008);
  mat.setFloat('uNightAmount', 0);
  mat.setFloat('uTime', 0);
  return mat;
}

// ==================== PROCEDURAL STONE / MASONRY STRUCTURE SHADER ====================
// World-space (seam-free) mineral surface for landmark structures: mottled albedo,
// crevice ambient occlusion, recessed masonry courses, a gradient-derived bump normal
// and roughness-driven specular. Shares the terrain's soft-shadow block and the
// foliage fog/aerial-perspective so buildings sit in the same atmosphere.
Effect.ShadersStore['cloudlineStoneVertexShader'] = `
  precision highp float;
  attribute vec3 position;
  attribute vec3 normal;
  uniform mat4 world;
  uniform mat4 viewProjection;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying vec3 vLocalPos;
  varying vec3 vLocalNormal;
  void main() {
    vec4 wp = world * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vLocalPos = position;
    vLocalNormal = normal;
    vNormal = normalize(mat3(world) * normal + vec3(0.0, 0.0001, 0.0));
    gl_Position = viewProjection * wp;
  }
`;

Effect.ShadersStore['cloudlineStoneFragmentShader'] = `
  precision highp float;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying vec3 vLocalPos;
  varying vec3 vLocalNormal;

  uniform vec3 uCamPos;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uAmbientColor;
  uniform vec3 uFogColor;
  uniform vec3 uHorizonColor;
  uniform float uFogDensity;
  uniform float uNightAmount;
  uniform float uTime;
  uniform vec3 uAlbedo;
  uniform vec3 uEmissive;
  uniform float uScale;      // world metres -> noise cells (texel density)
  uniform float uDetail;     // 0..1 strength of surface relief
  uniform float uCourse;     // metres per masonry course (0 = unhewn rock)
  uniform float uRoughness;  // 0..1, 1 = fully matte

  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }

  float vnoise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = hash31(i);
    float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
    return mix(
      mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
      mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
      f.z
    );
  }

  float fbm2(vec3 p) {
    return vnoise3(p) * 0.62 + vnoise3(p * 2.11 + vec3(7.3, 2.9, 5.7)) * 0.38;
  }

  float fbm3(vec3 p) {
    return vnoise3(p) * 0.6 + vnoise3(p * 2.07 + vec3(9.2, 3.7, 5.1)) * 0.3
         + vnoise3(p * 4.31 + vec3(1.7, 8.4, 3.3)) * 0.1;
  }

  // Value-noise fbm hugs 0.5 with a very narrow spread (~±0.07), which crushes
  // every derived field (tone, AO, veins, bump) into invisibility. Expand the
  // contrast around the midpoint so the surface actually reads as stone.
  float expand(float x, float c) {
    return clamp((x - 0.5) * c + 0.5, 0.0, 1.0);
  }

${SHADOW_PCF_GLSL}

  void main() {
    vec3 N = normalize(vNormal + vec3(0.0, 0.0001, 0.0));
    vec3 L = normalize(uSunDir + vec3(0.0, 0.0001, 0.0));
    vec3 V = normalize(uCamPos - vWorldPos + vec3(0.0, 0.0001, 0.0));
    if (!gl_FrontFacing) N = -N;
    float dist = length(uCamPos - vWorldPos);

    vec3 p = vWorldPos * uScale;

    // --- surface fields: broad mineral mottling, blotches, faint grain, damp streaks ---
    float h = expand(fbm3(p), 1.9);
    float blotch = expand(vnoise3(p * 0.33 + vec3(4.7, 1.9, 8.3)), 1.5);
    float micro = vnoise3(p * 4.6);
    float speck = step(0.978, vnoise3(p * 12.0 + vec3(2.2, 6.1, 0.4)));
    float streak = expand(vnoise3(vec3(vWorldPos.x * 1.25, vWorldPos.y * 0.15, vWorldPos.z * 1.25)), 1.7);

    float tone = clamp(h * 0.6 + blotch * 0.4, 0.0, 1.0);
    vec3 albedo = uAlbedo * (0.74 + 0.4 * tone);
    albedo *= 1.0 + (micro - 0.5) * 0.14 * uDetail;
    albedo = mix(albedo, albedo * 1.14, speck);
    // weathered runoff streaks darken the stone where water has run down it
    albedo = mix(albedo, albedo * vec3(0.86, 0.89, 0.95), smoothstep(0.5, 0.86, streak) * 0.42);

    // thin mineral veins where the macro field crosses mid-grey
    float crack = 1.0 - smoothstep(0.0, 0.04, abs(h - 0.5));
    albedo *= 1.0 - crack * 0.15 * uDetail;

    // --- masonry courses (only when uCourse > 0): recessed bed joints + staggered
    // vertical joints, worked in mesh-local space so courses follow each block ---
    float mortar = 0.0;
    if (uCourse > 0.01) {
      float row = vLocalPos.y / uCourse;
      float fy = fract(row);
      float jointRow = 1.0 - smoothstep(0.0, 0.11, min(fy, 1.0 - fy));
      float hx = abs(vLocalNormal.x) >= abs(vLocalNormal.z) ? vLocalPos.z : vLocalPos.x;
      float off = hash31(vec3(floor(row), 3.7, 1.1)) * 2.0 * uCourse;
      float fx = fract((hx + off) / (uCourse * 1.9));
      float jointCol = 1.0 - smoothstep(0.0, 0.055, min(fx, 1.0 - fx));
      mortar = max(jointRow, jointCol) * uDetail;
      albedo = mix(albedo, uAlbedo * 0.46, mortar * 0.95);
    }

    // --- crevice ambient occlusion from the macro field ---
    float ao = mix(0.7, 1.06, smoothstep(0.2, 0.85, h));
    ao *= 1.0 - mortar * 0.3;
    ao *= 1.0 - crack * 0.15 * uDetail;

    // --- bump normal: world-space gradient of the height field (seam-free) ---
    float e = 0.34;
    float h0 = expand(fbm2(p), 1.9);
    vec3 grad = vec3(
      expand(fbm2(p + vec3(e, 0.0, 0.0)), 1.9) - h0,
      expand(fbm2(p + vec3(0.0, e, 0.0)), 1.9) - h0,
      expand(fbm2(p + vec3(0.0, 0.0, e)), 1.9) - h0
    ) / e;
    vec3 gT = grad - N * dot(grad, N);
    N = normalize(N - gT * (1.05 * uDetail * (1.0 - mortar * 0.85)) + vec3(0.0, 0.0001, 0.0));

    // --- lighting: soft wrap diffuse + hemisphere ambient + shared soft shadows ---
    float ndl = dot(N, L);
    float wrapDiff = clamp((ndl + 0.45) / 1.45, 0.0001, 1.0);
    float hemiMix = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 hemi = mix(uAmbientColor * 0.44, uAmbientColor * 1.18, hemiMix);
    float shadow = softShadow(vWorldPos);

    vec3 lit = albedo * ao * (hemi * 0.82 + uSunColor * wrapDiff * 0.85 * shadow);

    // roughness-driven Blinn-Phong sheen (dressed stone catches the sun, hewn rock does not)
    vec3 H = normalize(L + V + vec3(0.0, 0.0001, 0.0));
    float polish = clamp(1.0 - uRoughness, 0.0, 1.0);
    float spec = pow(max(dot(N, H), 0.0001), mix(9.0, 84.0, polish))
               * mix(0.02, 0.34, polish) * shadow * (1.0 - mortar * 0.75);
    lit += uSunColor * spec;

    // gentle sky fresnel so silhouettes pick out the atmosphere
    float rim = pow(1.0 - max(dot(N, V), 0.0), 3.2);
    lit += mix(uAmbientColor, uSunColor, 0.4) * rim * 0.09 * (0.35 + 0.65 * shadow);

    lit += uEmissive;

    // --- identical valley mist + aerial perspective to terrain/foliage ---
    float lowMist = (1.0 - smoothstep(5.0, 56.0, vWorldPos.y)) * (1.0 - exp(-dist * 0.0024)) * 0.48;
    float fogFactor = 1.0 - exp(-pow(max(dist * uFogDensity, 0.0001), 1.65));
    float totalHaze = clamp(max(fogFactor, lowMist), 0.0, 1.0);
    float sunView = pow(max(dot(normalize(vWorldPos - uCamPos + vec3(0.0, 0.0001, 0.0)), L), 0.0001), 3.6);
    vec3 aerialColor = mix(uFogColor, mix(uHorizonColor, uSunColor, 0.42), sunView * 0.56 * (1.0 - uNightAmount * 0.55));

    vec3 finalCol = clamp(mix(lit, aerialColor, totalHaze), 0.0, 2.0);
    gl_FragColor = vec4(finalCol, 1.0);
  }
`;

export interface StoneMatOptions {
  /** Base stone colour (hex string, e.g. '#5d5a52'). */
  albedo: string;
  /** World metres per noise cell — higher = finer grain. */
  scale?: number;
  /** Relief strength, 0..1. */
  detail?: number;
  /** Metres per masonry course; 0 leaves the stone unhewn. */
  course?: number;
  /** 0 = polished, 1 = fully matte. */
  roughness?: number;
  /** Emissive tint for glowing rune seams / braziers. */
  emissive?: string;
}

export function createStoneMaterial(scene: Scene, name: string, opts: StoneMatOptions): ShaderMaterial {
  const mat = new ShaderMaterial(
    name,
    scene,
    { vertex: 'cloudlineStone', fragment: 'cloudlineStone' },
    {
      attributes: ['position', 'normal'],
      uniforms: [
        'world',
        'viewProjection',
        'uCamPos',
        'uSunDir',
        'uSunColor',
        'uAmbientColor',
        'uFogColor',
        'uHorizonColor',
        'uFogDensity',
        'uNightAmount',
        'uTime',
        'uAlbedo',
        'uEmissive',
        'uScale',
        'uDetail',
        'uCourse',
        'uRoughness',
        ...SHADOW_UNIFORM_NAMES,
      ],
      samplers: ['uShadowMap'],
    },
  );
  mat.setColor3('uAlbedo', Color3.FromHexString(opts.albedo));
  mat.setColor3(
    'uEmissive',
    opts.emissive ? Color3.FromHexString(opts.emissive).scale(0.85) : new Color3(0, 0, 0),
  );
  mat.setFloat('uScale', opts.scale ?? 2.2);
  mat.setFloat('uDetail', opts.detail ?? 1);
  mat.setFloat('uCourse', opts.course ?? 0);
  mat.setFloat('uRoughness', opts.roughness ?? 0.88);
  mat.setVector3('uCamPos', Vector3.Zero());
  mat.setVector3('uSunDir', new Vector3(0.45, 0.28, 0.85));
  mat.setColor3('uSunColor', new Color3(1.0, 0.88, 0.66));
  mat.setColor3('uAmbientColor', new Color3(0.46, 0.62, 0.72));
  mat.setColor3('uFogColor', new Color3(0.72, 0.81, 0.82));
  mat.setColor3('uHorizonColor', new Color3(0.92, 0.85, 0.74));
  mat.setFloat('uFogDensity', 0.0008);
  mat.setFloat('uNightAmount', 0);
  mat.setFloat('uTime', 0);
  return mat;
}

export function createWaterMaterial(scene: Scene): ShaderMaterial {
  const mat = new ShaderMaterial(
    'cloudlineWaterMat',
    scene,
    { vertex: 'cloudlineWater', fragment: 'cloudlineWater' },
    {
      attributes: ['position'],
      uniforms: [
        'world',
        'worldViewProjection',
        'uCamPos',
        'uSunDir',
        'uSunColor',
        'uWaterDeep',
        'uWaterShallow',
        'uHorizonColor',
        'uZenithColor',
        'uFogColor',
        'uFogDensity',
        'uTime',
      ],
      needAlphaBlending: true,
    },
  );
  mat.setVector3('uCamPos', Vector3.Zero());
  mat.setVector3('uSunDir', new Vector3(0.45, 0.28, 0.85));
  mat.setColor3('uSunColor', new Color3(1.0, 0.88, 0.66));
  mat.setColor3('uWaterDeep', new Color3(0.05, 0.3, 0.42));
  mat.setColor3('uWaterShallow', new Color3(0.14, 0.62, 0.68));
  mat.setColor3('uHorizonColor', new Color3(0.92, 0.85, 0.74));
  mat.setColor3('uZenithColor', new Color3(0.16, 0.36, 0.68));
  mat.setColor3('uFogColor', new Color3(0.72, 0.81, 0.82));
  mat.setFloat('uFogDensity', 0.0008);
  mat.setFloat('uTime', 0);
  return mat;
}

export function createCloudMaterial(scene: Scene): ShaderMaterial {
  const mat = new ShaderMaterial(
    'cloudlineCloudMat',
    scene,
    { vertex: 'cloudlineCloud', fragment: 'cloudlineCloud' },
    {
      attributes: ['position', 'normal', 'uv'],
      uniforms: [
        'world',
        'worldViewProjection',
        'uCamPos',
        'uSunDir',
        'uSunColor',
        'uShadowColor',
        'uFogColor',
        'uFogDensity',
      ],
      needAlphaBlending: true,
    },
  );
  mat.backFaceCulling = false;
  mat.disableDepthWrite = true;
  mat.setVector3('uCamPos', Vector3.Zero());
  mat.setVector3('uSunDir', new Vector3(0.45, 0.28, 0.85));
  mat.setColor3('uSunColor', new Color3(1.0, 0.88, 0.66));
  mat.setColor3('uShadowColor', new Color3(0.64, 0.72, 0.84));
  mat.setColor3('uFogColor', new Color3(0.72, 0.81, 0.82));
  mat.setFloat('uFogDensity', 0.0008);
  return mat;
}
