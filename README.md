# Cloudline

**Endless gliding across open wilderness.** A single-page browser game: you fly a
motorless glider over an infinite procedurally-generated world, hunting for lift to
stay airborne as long as you can.

![status](https://img.shields.io/badge/build-passing-brightgreen)

## The game

- **Three wings** — *Swift* (balanced carver), *Albatross* (long-range floater),
  *Kestrel* (fast diver). Each has its own cruise speed, turn rate, glide ratio and
  boost power. Your choice is saved between visits.
- **Eight biomes** — redwood forest, autumn highlands, canyons, glacier, caldera,
  archipelago, karst and open highlands, blended continuously by a climate field, each
  with its own palette, fog, thermal strength and foliage.
- **Lift economy** — boost recharges by *ridge-skimming* (flying fast and low over
  terrain) and by circling inside *thermal columns*. Run out of energy and you sink into
  the trees.
- **Crash & debris** — touching terrain or a stone structure ends the flight; the
  glider tumbles through real Jolt-physics debris.
- **Procedural landmarks** — arches, spires, aqueducts, shrines, ruins, tiered pagodas,
  rune-stone circles, domed observatories and glowing monoliths stream in and out as you
  fly, with a discovery chime when you find one. Every structure is drawn with a
  world-space stone shader — mineral mottling, recessed masonry courses, bump relief,
  crevice occlusion and a roughness-driven sheen — so nothing is a flat coloured block.
- **Procedural forests** — most trees follow a hand-tuned skeleton, but roughly a quarter
  of each forest grows with a **space-colonization** algorithm instead: attractor points
  fill the crown, branches fork toward them until every one is consumed, and each free
  tip gets a puff of **blossom** foliage tinted to its biome.
- **Day/night cycle** — a full 360 s cycle drives the sky shader, fog, sun and water.

Everything — terrain, meshes, textures, sound — is generated at runtime. There are no
downloaded art assets.

### Controls (desktop)

Steering uses a **virtual joystick**: moving the mouse deflects a stick that *stays
where you leave it* (bank the wing, let go, keep turning) — the center reticle dot
shows the stick position. Push the mouse back toward center to level out.

| Input | Action |
| --- | --- |
| Mouse X/Y | Virtual stick — bank / pitch (click the canvas to capture the pointer) |
| `W` / `S` | Pitch override — dive / pull up |
| `A` / `D` | Rudder micro-adjust (yaws without banking) |
| `Space` (hold) | Dive tuck — less drag, higher top speed |
| `Shift` (hold) | Airbrake / flare — more drag, better low-speed lift for landings |
| `B` (hold) | Boost thrust (energy meter) |
| `RMB` / `Left Alt` (hold) | Freelook orbit — springs back on release |
| `C` | Recenter the stick + reset the camera |
| `Y` | Invert the mouse Y axis (persisted) |
| `V` | Cycle camera (chase · scenic · wing) |
| `P` / `Esc` | Pause |
| `R` | Restart |
| `M` | Mute |

### Flight model

The glider runs an energy model (see `src/game/flightPhysics.ts`): diving converts
altitude into airspeed and climbing spends it, a banked wing turns (coordinated turn
∝ sin(bank)) and auto-levels when the stick is neutral, and pulling up too hard at
low speed bleeds into a **stall** — the nose drops on its own and authority returns
as speed builds. Tuning lives in the exported `FLIGHT_TUNING` / `CAMERA_TUNING`
tables; every rate is expressed in 1/s or rad/s so the feel is identical at any
frame rate. The camera is a damped chase that inherits 35 % of the glider's roll,
leans into turns with velocity look-ahead, and widens its FOV from 65° to 85° with
speed.

### Scene hierarchy & colliders

```
Scene
├── mainCam (FreeCamera)          ← smoothed by flightCamera.ts each tick
├── gliderRig.root (TransformNode)← yaw/pitch/roll written by syncGliderMesh()
│   ├── leftTip / rightTip        ← trail-ribbon anchors
│   └── thrusterGlow              ← emissive feedback for boost
├── DynamicTerrain                ← streamed heightfield (±830 m around camera)
├── landmarks / props (per cell)  ← streamed within LANDMARK_MAX_DIST
└── JoltTerrainWorld (WASM)       ← analytic heightfield + landmark colliders
```

Collision is **not** mesh-based: `JoltTerrainWorld.checkFlightCollision(x, y, z, r)`
samples the same heightfield plus each landmark's bounding shape, so you can add a
new collider by registering it with the Jolt world (see `joltWorld.ts`) rather than
adding render geometry.

### Controls (mobile)

Drag anywhere to steer (drag further for a tighter turn), hold **Boost** to surge, and
use the on-screen buttons for camera, audio and pause.

## Tech stack

- **React 19 + Vite 8** — UI, HUD and input overlay
- **Babylon.js 9** — rendering; a vendored copy of the official
  `DynamicTerrain` extension streams the infinite heightfield
- **Jolt Physics (WASM)** — heightfield/landmark collision and crash debris simulation
- **Custom GLSL** — sky dome, terrain, water, clouds and foliage shaders
- **Web Audio** — fully procedural wind, thermal and impact sound (no audio files)
- **Tailwind CSS 4** — HUD styling

### Rendering

Everything is lit through the standard-material pipeline plus custom GLSL, with a
`DefaultRenderingPipeline` on top:

- **Procedural surface detail** — noise-derived normal, roughness and ambient-occlusion
  maps for terrain, foliage and stone (no texture downloads)
- **Textured structures** — a dedicated stone shader for landmarks: seamless world-space
  mineral mottling, mesh-local masonry courses with staggered joints, a gradient-derived
  bump normal, crevice AO, damp-weathering streaks and roughness-driven specular. One
  shared material set per biome (rock · masonry · dressed accent · emissive), so streamed
  cells allocate nothing.
- **Soft directional shadows** — one shadow map with a shared 9-tap Poisson PCF block
  injected into the terrain and foliage shaders; sun diffuse, specular and subsurface
  back-light are all shadowed, and the ortho frustum follows the player
- **Subsurface scattering** — back-light transmission through leaf and blossom canopies
- **Water** — planar reflections, caustics and a fresnel rim
- **Atmosphere** — volumetric fog, emissive bloom on glow materials, and ACES filmic
  tonemapping with FXAA, grain and a light sharpen pass

## Development

```bash
npm install          # dependencies
npm run dev          # dev server on http://localhost:3000
npm test             # unit tests: flight model + world builder (tsc → node, no framework)
npm run build        # production build to dist/
npm run lint         # type check (tsc --noEmit, strict)
```

Requires Node.js 20+.

### Project layout

```
src/
├── App.tsx              # React shell: canvas, HUD, overlays, touch input
├── main.tsx             # entry point
└── game/
    ├── engine.ts        # game loop, streaming, atmosphere, glue between modules
    ├── flightInput.ts   # virtual stick, key/mouse/touch bindings, freelook
    ├── flightPhysics.ts # energy model, bank-to-turn, stall, FLIGHT_TUNING
    ├── flightCamera.ts  # damped chase, roll inherit, look-ahead, CAMERA_TUNING
    ├── mathUtils.ts     # clamp / frame-rate-independent exponential smoothing
    ├── biomes.ts        # pure procedural math: noise, climate, height, spawn
    ├── joltWorld.ts     # Jolt WASM wrapper: collision queries, crash debris
    ├── worldBuilder.ts  # procedural mesh generation (glider, landmarks, trees)
    ├── dynamicTerrain.ts# vendored Babylon.js DynamicTerrain extension
    ├── shaders.ts       # GLSL sources + material factories
    ├── audio.ts         # procedural Web Audio graph
    └── types.ts         # shared types and wing profiles
tests/
├── flightPhysics.test.ts# 28 deterministic checks on the flight model
└── worldBuilder.test.ts # 31 headless (NullEngine) checks on landmarks + trees
```

## Repository

https://github.com/katrate/ridgefield-physics
