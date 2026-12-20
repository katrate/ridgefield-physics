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
- **Procedural landmarks** — arches, spires, aqueducts, shrines and ruins stream in and
  out as you fly, with a discovery chime when you find one.
- **Day/night cycle** — a full 360 s cycle drives the sky shader, fog, sun and water.

Everything — terrain, meshes, textures, sound — is generated at runtime. There are no
downloaded art assets.

### Controls (desktop)

| Input | Action |
| --- | --- |
| Mouse | Pitch & look (click the canvas to capture the pointer) |
| `W` `A` `S` `D` | Forward / strafe |
| `Space` | Boost |
| `C` | Cycle camera (chase · scenic · wing) |
| `P` / `Esc` | Pause |
| `R` | Restart |
| `M` | Mute |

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

## Development

```bash
npm install          # dependencies
npm run dev          # dev server on http://localhost:3000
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
    ├── engine.ts        # game loop, flight model, streaming, camera, atmosphere
    ├── biomes.ts        # pure procedural math: noise, climate, height, spawn
    ├── joltWorld.ts     # Jolt WASM wrapper: collision queries, crash debris
    ├── worldBuilder.ts  # procedural mesh generation (glider, landmarks, trees)
    ├── dynamicTerrain.ts# vendored Babylon.js DynamicTerrain extension
    ├── shaders.ts       # GLSL sources + material factories
    ├── audio.ts         # procedural Web Audio graph
    └── types.ts         # shared types and wing profiles
```

## Repository

https://github.com/katrate/ridgefield-physics
