import { useEffect, useCallback, useRef, useState } from 'react';
import {
  Camera,
  Compass,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  Wind,
} from 'lucide-react';
import type { CloudlineEngine } from './game/engine';
import { type HudSnapshot, WING_PROFILES } from './game/types';
import { ControlsPanel } from './components/ControlsPanel';

const INITIAL_HUD: HudSnapshot = {
  mode: 'title',
  speedKmh: 0,
  altitude: 86,
  agl: 50,
  boost: 100,
  stalled: false,
  invertY: false,
  tucked: false,
  braking: false,
  headingDeg: 0,
  inThermal: false,
  skimming: false,
  cameraMode: 'chase',
  muted: false,
  activeWing: 'swift',
  timeOfDayLabel: 'Golden Hour',
  crashReason: null,
  pointerLocked: false,
  contextLost: false,
};

function formatHeadingCardinal(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(deg / 45) % 8];
}

/** Snapshots are always new objects; skip the React render when nothing changed. */
function hudChanged(prev: HudSnapshot, next: HudSnapshot): boolean {
  for (const key of Object.keys(next) as (keyof HudSnapshot)[]) {
    if (prev[key] !== next[key]) return true;
  }
  return false;
}

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<CloudlineEngine | null>(null);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [webglError, setWebglError] = useState(false);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [engineReady, setEngineReady] = useState(false);
  const lastHudRef = useRef<HudSnapshot>(INITIAL_HUD);

  const touchOriginRef = useRef<{ x: number; y: number } | null>(null);
  const touchIdRef = useRef<number | null>(null);

  // Coarse-pointer devices (phones/tablets) get touch steering and ask for
  // fullscreen + a landscape lock; laptops enter fullscreen when the pointer
  // is captured instead.
  const isTouchDevice =
    typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    let engine: CloudlineEngine | null = null;

    // The engine (Babylon + Jolt + all shaders) is ~11 MB of module graph, so it is
    // loaded in the background while the title screen renders immediately.
    import('./game/engine')
      .then(({ CloudlineEngine: Engine }) => {
        if (cancelled) return;
        engine = new Engine(canvas, (snapshot) => {
          if (!hudChanged(lastHudRef.current, snapshot)) return;
          lastHudRef.current = snapshot;
          setHud(snapshot);
        });
        engineRef.current = engine;
        setEngineReady(true);
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        console.error('Cloudline engine failed to load:', err);
        setEngineError(message);
        setWebglError(true);
      });

    return () => {
      cancelled = true;
      engine?.dispose();
      engineRef.current = null;
    };
  }, []);

  // ------------------------------------------------------ screen presentation
  // Phones render a tall portrait box that wastes most of the display and
  // cramps the HUD, so a flight asks for fullscreen + a landscape lock.
  // Laptops instead go fullscreen at the moment the pointer is captured.
  // Neither API is universal (iOS Safari has no document fullscreen and no
  // orientation lock), so every rejection is non-fatal and the rotate prompt
  // shown during play covers whatever the browser refused.
  const [shortView, setShortView] = useState(false);
  const [portrait, setPortrait] = useState(false);
  const enteredFullscreenRef = useRef(false);

  useEffect(() => {
    const height = window.matchMedia('(max-height: 560px)');
    const orient = window.matchMedia('(orientation: portrait)');
    const sync = () => {
      setShortView(height.matches);
      setPortrait(orient.matches);
    };
    sync();
    height.addEventListener('change', sync);
    orient.addEventListener('change', sync);
    return () => {
      height.removeEventListener('change', sync);
      orient.removeEventListener('change', sync);
    };
  }, []);

  const enterImmersive = useCallback(async (lockLandscape: boolean): Promise<void> => {
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
        enteredFullscreenRef.current = true;
      }
    } catch {
      return; // refused (no user gesture / unsupported) — keep playing windowed
    }
    if (!lockLandscape) return;
    try {
      // Requires fullscreen on Android Chrome; throws everywhere it is unsupported.
      await screen.orientation.lock('landscape');
    } catch {
      // Nothing to do — the rotate prompt below tells the player instead.
    }
  }, []);

  const exitImmersive = useCallback(() => {
    if (!enteredFullscreenRef.current) return;
    enteredFullscreenRef.current = false;
    try {
      screen.orientation.unlock();
    } catch {
      // Nothing was locked.
    }
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    }
  }, []);

  /** Start (or restart) a flight, entering the immersive presentation first. */
  const startFlightImmersive = useCallback(() => {
    if (isTouchDevice) void enterImmersive(true);
    engineRef.current?.startFlight();
  }, [enterImmersive, isTouchDevice]);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (hud.mode !== 'playing' || touchIdRef.current !== null) return;
    const t = e.changedTouches[0] ?? e.touches[0];
    if (!t) return;
    touchIdRef.current = t.identifier;
    touchOriginRef.current = { x: t.clientX, y: t.clientY };
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (hud.mode !== 'playing' || touchIdRef.current === null || !touchOriginRef.current || !engineRef.current)
      return;
    const id = touchIdRef.current;
    let t: React.Touch | undefined;
    for (let i = 0; i < e.touches.length; i++) {
      if (e.touches[i].identifier === id) {
        t = e.touches[i];
        break;
      }
    }
    if (!t) return;

    const rect = e.currentTarget.getBoundingClientRect();
    // Viewport-relative travel so steering feel matches screen size, plus a
    // deadzone so a resting thumb does not drift the heading.
    const divisor = Math.max(56, Math.min(rect.width, rect.height) * 0.22);
    const rawDx = (t.clientX - touchOriginRef.current.x) / divisor;
    const rawDy = (t.clientY - touchOriginRef.current.y) / divisor;
    const magnitude = Math.hypot(rawDx, rawDy);
    const deadzone = 0.07;
    if (magnitude < deadzone) {
      engineRef.current.setTouchSteer(true, 0, 0);
      return;
    }
    const scale = (magnitude - deadzone) / ((1 - deadzone) * magnitude);
    engineRef.current.setTouchSteer(true, rawDx * scale, rawDy * scale);
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (touchIdRef.current === null) return;
    const id = touchIdRef.current;
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === id) {
        touchOriginRef.current = null;
        touchIdRef.current = null;
        engineRef.current?.setTouchSteer(false, 0, 0);
        return;
      }
    }
  };

  // A crash or pause can unmount the touch surface mid-gesture, so the
  // touchend handler never runs and the stale identifier would block every
  // future touch. Clear it whenever we leave active flight.
  useEffect(() => {
    if (hud.mode === 'playing') return;
    touchIdRef.current = null;
    touchOriginRef.current = null;
    engineRef.current?.setTouchSteer(false, 0, 0);
    engineRef.current?.setTouchBoost(false);
    // Back at the menu → hand the whole screen (and the orientation) back.
    if (hud.mode === 'title') exitImmersive();
  }, [hud.mode, exitImmersive]);

  const selectedWing = WING_PROFILES.find((w) => w.id === hud.activeWing) ?? WING_PROFILES[0];

  if (webglError) {
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center bg-slate-900 px-6 text-center text-slate-100">
        <h1 className="font-display text-3xl font-semibold tracking-tight">Cloudline</h1>
        <p className="mt-3 max-w-md text-sm text-slate-300">
          WebGL could not initialize in this browser context. Please enable hardware acceleration or use a modern desktop browser to glide across the 3D terrain.
        </p>
        {engineError && (
          <p className="mt-4 max-w-md rounded-lg border border-white/10 bg-slate-950/60 px-3 py-2 font-mono-num text-xs text-amber-200/90 break-words">
            {engineError}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="relative h-dvh w-screen overflow-hidden bg-[#182430]">
      <canvas
        ref={canvasRef}
        onPointerDown={() => {
          // Clicking the canvas is exactly the moment the engine captures the
          // pointer, so that is when a laptop should take the whole screen.
          // Fires before the engine's mousedown → fullscreen, then pointer lock.
          if (hud.mode === 'playing') void enterImmersive(isTouchDevice);
        }}
        className={`block h-full w-full outline-none ${hud.mode === 'playing' && hud.pointerLocked ? 'cursor-none' : 'cursor-crosshair'}`}
        aria-label="Cloudline 3D gliding terrain viewport"
      />

      {/* Touch Steering Surface during active flight */}
      {hud.mode === 'playing' && (
        <div
          className="pointer-events-auto absolute inset-0 z-10 touch-none md:pointer-events-none"
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
        />
      )}

      {/* ==================== TITLE SCREEN ==================== */}
      {hud.mode === 'title' && (
        <div
          className={`pointer-events-none absolute inset-0 z-20 flex flex-col justify-between bg-gradient-to-b from-slate-950/35 via-transparent to-slate-950/55 ${
            shortView ? 'gap-3 px-4 py-3' : 'gap-0 px-6 py-8 md:px-12 md:py-10'
          }`}
        >
          <div className="flex items-start justify-between gap-6">
            <div>
              <h1
                className={`font-display font-semibold tracking-tight text-white drop-shadow-[0_2px_18px_rgba(0,0,0,0.45)] ${
                  shortView ? 'text-4xl' : 'text-5xl md:text-7xl'
                }`}
              >
                Cloudline
              </h1>
              <p
                className={`max-w-md font-medium text-white/85 drop-shadow-[0_1px_10px_rgba(0,0,0,0.5)] ${
                  shortView ? 'mt-1 text-xs' : 'mt-2 text-sm md:text-base'
                }`}
              >
                Endless gliding across open wilderness
              </p>
            </div>

            <div className="pointer-events-auto flex items-center gap-2">
              <button
                type="button"
                onClick={() => engineRef.current?.toggleMute()}
                aria-label={hud.muted ? 'Unmute audio' : 'Mute audio'}
                className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/20 bg-slate-950/45 text-white backdrop-blur-md transition hover:bg-slate-950/65 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                {hud.muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div
            className={`items-start justify-between md:flex-wrap md:items-end ${
              shortView ? 'flex flex-row gap-4' : 'flex flex-col gap-6 md:flex-row'
            }`}
          >
            <div className="pointer-events-auto flex flex-col gap-3.5">
              <div className="flex flex-wrap items-center gap-1 rounded-xl border border-white/15 bg-slate-950/50 p-1 backdrop-blur-md">
                {WING_PROFILES.map((wing) => {
                  const active = hud.activeWing === wing.id;
                  return (
                    <button
                      key={wing.id}
                      type="button"
                      onClick={() => engineRef.current?.selectWing(wing.id)}
                      className={`rounded-lg px-4 py-2 text-xs font-medium transition whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-white text-slate-950 shadow-sm'
                          : 'text-white/80 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      {wing.name}
                    </button>
                  );
                })}
              </div>

              <div className="text-xs text-white/85 drop-shadow-[0_1px_6px_rgba(0,0,0,0.6)]">
                {selectedWing.role}
              </div>

              <div>
                <button
                  type="button"
                  onClick={startFlightImmersive}
                  disabled={!engineReady}
                  className={`inline-flex h-12 items-center gap-2.5 rounded-xl px-8 text-sm font-semibold shadow-lg shadow-slate-950/30 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-200 whitespace-nowrap shrink-0 ${
                    engineReady
                      ? 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                      : 'cursor-wait bg-amber-400/50 text-slate-950/70'
                  }`}
                >
                  <Play className="h-4 w-4 fill-current" />
                  {engineReady ? 'Start Flight' : 'Preparing world…'}
                </button>
              </div>
            </div>

            <ControlsPanel touch={isTouchDevice} compact={shortView} />
          </div>
        </div>
      )}

      {/* ==================== MINIMAL ACTIVE FLIGHT HUD ==================== */}
      {(hud.mode === 'playing' || hud.mode === 'paused' || hud.mode === 'starting') && (
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col justify-between p-4 md:p-6">
          {/* Virtual-stick reticle: the ring is fixed at screen center, the dot
              shows where the stick is deflected (driven by --sx/--sy). */}
          {hud.mode === 'playing' && (
            <div
              id="steer-reticle"
              className="pointer-events-none fixed left-1/2 top-1/2 h-16 w-16 -translate-x-1/2 -translate-y-1/2"
              aria-hidden="true"
            >
              <div className="absolute inset-0 rounded-full border border-white/35" />
              <div className="absolute left-1/2 top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/60 bg-white/25 shadow-sm" />
              {/* Amber stick dot: no Tailwind `translate` utility here — v4 emits
                  the standalone CSS `translate` property, which composes with (and
                  would double up) the inline `transform` below, which already
                  carries the -50% centring itself. */}
              <div
                className="absolute left-1/2 top-1/2 h-2 w-2 rounded-full bg-amber-300/90 shadow-[0_0_6px_rgba(251,191,36,0.7)]"
                style={{ transform: 'translate(calc(-50% + var(--sx, 0px)), calc(-50% + var(--sy, 0px)))' }}
              />
            </div>
          )}

          {/* Stall warning */}
          {hud.mode === 'playing' && hud.stalled && (
            <div
              role="status"
              className="fixed left-1/2 top-[38%] -translate-x-1/2 rounded-lg border border-red-400/50 bg-red-600/30 px-4 py-1.5 text-xs font-bold tracking-[0.2em] text-red-100 backdrop-blur-md"
            >
              STALL — DROP THE NOSE
            </div>
          )}

          {/* Portrait fallback: shown only when the browser refused the
              landscape lock (iOS Safari has no orientation API at all). */}
          {hud.mode === 'playing' && isTouchDevice && portrait && (
            <div
              role="status"
              className="fixed top-14 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-lg border border-white/25 bg-sky-950/70 px-3 py-1.5 text-[11px] font-medium text-white/90 backdrop-blur-md"
            >
              <RotateCw className="h-3.5 w-3.5 shrink-0" />
              Rotate your device to landscape
            </div>
          )}

          {/* Discreet pointer lock prompt when flying unlocked on desktop */}
          {hud.mode === 'playing' && !hud.pointerLocked && (
            <button
              type="button"
              onClick={() => {
                void enterImmersive(false);
                engineRef.current?.requestMouseLock();
              }}
              className="pointer-events-auto fixed bottom-6 left-1/2 hidden -translate-x-1/2 rounded-lg border border-white/20 bg-slate-950/55 px-3.5 py-1.5 text-[11px] font-medium text-white/90 backdrop-blur-md transition hover:bg-slate-950/75 md:block"
            >
              Click to capture mouse · Esc to release
            </button>
          )}

          {/* Slim Heading & Time of Day Strip (no biome spoilers) */}
          <div className="flex flex-col items-center gap-2">
            <div className="flex items-center gap-2 rounded-lg border border-white/15 bg-slate-950/35 px-3.5 py-1.5 text-[11px] font-medium text-white/90 backdrop-blur-md">
              <Compass className="h-3 w-3 opacity-80" />
              <span className="font-mono-num">{hud.headingDeg}°</span>
              <span>{formatHeadingCardinal(hud.headingDeg)}</span>
              <span className="opacity-45" aria-hidden="true">·</span>
              <span className="text-white/75">{hud.timeOfDayLabel}</span>
            </div>

            {(hud.inThermal || hud.skimming) && (
              <div className="flex items-center gap-3 text-xs font-medium text-white drop-shadow-[0_1px_6px_rgba(0,0,0,0.65)]">
                {hud.inThermal && (
                  <span className="inline-flex items-center gap-1 text-sky-200">
                    <Wind className="h-3.5 w-3.5" />
                    Thermal lift
                  </span>
                )}
                {hud.skimming && (
                  <span className="text-amber-200">Ridge skim</span>
                )}
              </div>
            )}
          </div>

          {/* Bottom Flight Readouts & Quick Controls */}
          <div className="flex items-end justify-between gap-4">
            <div className="rounded-xl border border-white/15 bg-slate-950/40 px-4 py-3 text-white backdrop-blur-md">
              <div className="flex items-baseline gap-5">
                <div>
                  <div className="font-mono-num text-2xl font-medium leading-none">
                    {hud.speedKmh}
                  </div>
                  <div className="mt-1 text-[11px] text-white/65">km/h</div>
                </div>
                <div>
                  <div className="font-mono-num text-2xl font-medium leading-none">
                    {hud.altitude}
                  </div>
                  <div className="mt-1 text-[11px] text-white/65">alt m</div>
                </div>
                <div>
                  <div
                    className={`font-mono-num text-2xl font-medium leading-none ${
                      hud.agl < 15 ? 'text-amber-300' : ''
                    }`}
                  >
                    {hud.agl}
                  </div>
                  <div className="mt-1 text-[11px] text-white/65">agl m</div>
                </div>
              </div>

              <div className="mt-2.5 flex items-center gap-2.5">
                <span className="text-[11px] text-white/65">Boost</span>
                <div className="h-1.5 w-28 overflow-hidden rounded-full bg-white/15">
                  <div
                    className={`h-full rounded-full transition-all duration-100 ${
                      hud.boost > 25 ? 'bg-amber-300' : 'bg-orange-400'
                    }`}
                    style={{ width: `${hud.boost}%` }}
                  />
                </div>
                {hud.tucked && (
                  <span className="rounded border border-sky-300/40 bg-sky-500/25 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-sky-100">
                    TUCK
                  </span>
                )}
                {hud.braking && (
                  <span className="rounded border border-rose-300/40 bg-rose-500/25 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-rose-100">
                    AIRBRAKE
                  </span>
                )}
              </div>
            </div>

            {/* Mobile Boost button */}
            <button
              type="button"
              onTouchStart={(e) => {
                e.stopPropagation();
                engineRef.current?.setTouchBoost(true);
              }}
              onTouchEnd={(e) => {
                e.stopPropagation();
                engineRef.current?.setTouchBoost(false);
              }}
              onTouchCancel={() => engineRef.current?.setTouchBoost(false)}
              className="pointer-events-auto flex h-12 items-center rounded-xl border border-amber-300/40 bg-amber-400/25 px-5 text-xs font-semibold text-amber-100 backdrop-blur-md md:hidden"
            >
              Boost
            </button>

            <div className="pointer-events-auto flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => engineRef.current?.cycleCamera()}
                title="Switch camera (V)"
                aria-label="Switch camera view"
                className="flex h-9 items-center gap-1.5 rounded-lg border border-white/15 bg-slate-950/40 px-2.5 text-[11px] font-medium text-white backdrop-blur-md transition hover:bg-slate-950/70"
              >
                <Camera className="h-3.5 w-3.5" />
                <span className="hidden capitalize sm:inline">{hud.cameraMode}</span>
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.toggleInvertY()}
                title="Invert Y axis (Y)"
                aria-label="Invert Y axis"
                aria-pressed={hud.invertY}
                className={`flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-slate-950/40 text-[11px] font-semibold backdrop-blur-md transition hover:bg-slate-950/70 ${
                  hud.invertY ? 'text-amber-300 border-amber-300/50' : 'text-white'
                }`}
              >
                Y
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.toggleMute()}
                title="Toggle audio (M)"
                aria-label={hud.muted ? 'Unmute audio' : 'Mute audio'}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-slate-950/40 text-white backdrop-blur-md transition hover:bg-slate-950/70"
              >
                {hud.muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.setPaused(hud.mode !== 'paused')}
                title="Pause (P)"
                aria-label={hud.mode === 'paused' ? 'Resume flight' : 'Pause flight'}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-slate-950/40 text-white backdrop-blur-md transition hover:bg-slate-950/70"
              >
                {hud.mode === 'paused' ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== PREPARING FLIGHT ==================== */}
      {hud.mode === 'starting' && (
        <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center">
          <div className="flex items-center gap-3 rounded-xl border border-white/15 bg-slate-950/60 px-5 py-3 text-sm font-medium text-white backdrop-blur-md">
            <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/30 border-t-amber-300" />
            Preparing flight…
          </div>
        </div>
      )}

      {/* ==================== PAUSE OVERLAY ==================== */}
      {hud.mode === 'paused' && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-slate-950/45 px-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-white/15 bg-slate-900/90 p-6 text-white shadow-2xl">
            <h2 className="font-display text-2xl font-semibold">Flight Paused</h2>
            <div className="mt-6 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => engineRef.current?.setPaused(false)}
                className="flex h-11 items-center justify-center gap-2 rounded-xl bg-amber-400 text-sm font-semibold text-slate-950 transition hover:bg-amber-300"
              >
                <Play className="h-4 w-4 fill-current" />
                Resume Flight
              </button>
              <button
                type="button"
                onClick={startFlightImmersive}
                className="flex h-11 items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 text-sm font-medium text-white transition hover:bg-white/10"
              >
                <RotateCcw className="h-4 w-4" />
                Restart
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.returnToTitle()}
                className="flex h-10 items-center justify-center rounded-xl text-xs font-medium text-slate-300 transition hover:text-white"
              >
                Return to Title
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== CRASH OVERLAY ==================== */}
      {hud.mode === 'crashed' && (
        <div className="absolute inset-0 z-30 flex items-end justify-center bg-gradient-to-t from-slate-950/75 via-slate-950/25 to-transparent p-6 pb-10">
          <div className="w-full max-w-md rounded-2xl border border-white/15 bg-slate-950/75 p-6 text-white shadow-2xl backdrop-blur-md">
            <div className="text-xs font-medium text-amber-300">
              Wing down · {hud.crashReason ?? 'Impact'}
            </div>
            <h2 className="mt-1 font-display text-3xl font-semibold">Take Off Again</h2>

            <div className="mt-5 flex items-center gap-3">
              <button
                type="button"
                onClick={startFlightImmersive}
                className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-amber-400 px-5 text-sm font-semibold text-slate-950 transition hover:bg-amber-300 whitespace-nowrap"
              >
                <RotateCcw className="h-4 w-4" />
                Fly Again
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.returnToTitle()}
                className="flex h-11 items-center justify-center rounded-xl border border-white/15 bg-white/5 px-5 text-sm font-medium text-white transition hover:bg-white/10 whitespace-nowrap"
              >
                Change Wing
              </button>
            </div>
          </div>
        </div>
      )}
      {/* ==================== CONTEXT LOST OVERLAY ==================== */}
      {hud.contextLost && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-slate-950/85 px-6 text-center backdrop-blur-sm">
          <div className="max-w-sm">
            <div className="text-xs font-medium text-amber-300">Graphics pipeline paused</div>
            <h2 className="mt-1 font-display text-2xl font-semibold text-white">Connection to the GPU was lost</h2>
            <p className="mt-2 text-sm text-slate-300">
              Your browser dropped the WebGL context — this happens after heavy tab switching or a GPU reset.
              It usually recovers by itself; reload if the view stays frozen.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 inline-flex h-11 items-center justify-center rounded-xl bg-amber-400 px-6 text-sm font-semibold text-slate-950 transition hover:bg-amber-300"
            >
              Reload
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
