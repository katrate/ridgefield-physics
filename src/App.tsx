import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Compass,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
  Wind,
} from 'lucide-react';
import { CloudlineEngine } from './game/engine';
import { type HudSnapshot, WING_PROFILES } from './game/types';

const INITIAL_HUD: HudSnapshot = {
  mode: 'title',
  speedKmh: 0,
  altitude: 86,
  agl: 50,
  boost: 100,
  headingDeg: 0,
  inThermal: false,
  skimming: false,
  cameraMode: 'chase',
  muted: false,
  activeWing: 'swift',
  timeOfDayLabel: 'Golden Hour',
  crashReason: null,
  pointerLocked: false,
};

function formatHeadingCardinal(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(deg / 45) % 8];
}

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<CloudlineEngine | null>(null);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [webglError, setWebglError] = useState(false);

  const touchOriginRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      const engine = new CloudlineEngine(canvas, (snapshot) => {
        setHud(snapshot);
      });
      engineRef.current = engine;
      return () => {
        engine.dispose();
        engineRef.current = null;
      };
    } catch {
      setWebglError(true);
    }
  }, []);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (hud.mode !== 'playing') return;
    const t = e.touches[0];
    touchOriginRef.current = { x: t.clientX, y: t.clientY };
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (hud.mode !== 'playing' || !touchOriginRef.current || !engineRef.current) return;
    const t = e.touches[0];
    const dx = (t.clientX - touchOriginRef.current.x) / 72;
    const dy = (t.clientY - touchOriginRef.current.y) / 72;
    engineRef.current.setTouchSteer(true, dx, dy);
  };

  const handleTouchEnd = () => {
    touchOriginRef.current = null;
    engineRef.current?.setTouchSteer(false, 0, 0);
  };

  const selectedWing = WING_PROFILES.find((w) => w.id === hud.activeWing) ?? WING_PROFILES[0];

  if (webglError) {
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center bg-slate-900 px-6 text-center text-slate-100">
        <h1 className="font-display text-3xl font-semibold tracking-tight">Cloudline</h1>
        <p className="mt-3 max-w-md text-sm text-slate-300">
          WebGL could not initialize in this browser context. Please enable hardware acceleration or use a modern desktop browser to glide across the 3D terrain.
        </p>
      </div>
    );
  }

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#182430]">
      <canvas
        ref={canvasRef}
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
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col justify-between bg-gradient-to-b from-slate-950/35 via-transparent to-slate-950/55 px-6 py-8 md:px-12 md:py-10">
          <div className="flex items-start justify-between gap-6">
            <div>
              <h1 className="font-display text-5xl font-semibold tracking-tight text-white drop-shadow-[0_2px_18px_rgba(0,0,0,0.45)] md:text-7xl">
                Cloudline
              </h1>
              <p className="mt-2 max-w-md text-sm font-medium text-white/85 drop-shadow-[0_1px_10px_rgba(0,0,0,0.5)] md:text-base">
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

          <div className="flex flex-col items-start justify-between gap-6 md:flex-row md:items-end">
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
                  onClick={() => engineRef.current?.startFlight()}
                  className="inline-flex h-12 items-center gap-2.5 rounded-xl bg-amber-400 px-8 text-sm font-semibold text-slate-950 shadow-lg shadow-slate-950/30 transition hover:bg-amber-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-200 whitespace-nowrap shrink-0"
                >
                  <Play className="h-4 w-4 fill-current" />
                  Start Flight
                </button>
              </div>
            </div>

            <div className="text-xs text-white/75 drop-shadow-[0_1px_6px_rgba(0,0,0,0.6)]">
              Mouse pitch &amp; look <span className="mx-1.5" aria-hidden="true">·</span> WASD move <span className="mx-1.5" aria-hidden="true">·</span> Space boost <span className="mx-1.5" aria-hidden="true">·</span> C camera <span className="mx-1.5" aria-hidden="true">·</span> M audio
            </div>
          </div>
        </div>
      )}

      {/* ==================== MINIMAL ACTIVE FLIGHT HUD ==================== */}
      {(hud.mode === 'playing' || hud.mode === 'paused') && (
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col justify-between p-4 md:p-6">
          {/* Subtle center aim dot */}
          {hud.mode === 'playing' && (
            <div className="pointer-events-none fixed left-1/2 top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/60 bg-white/25 shadow-sm" />
          )}

          {/* Discreet pointer lock prompt when flying unlocked on desktop */}
          {hud.mode === 'playing' && !hud.pointerLocked && (
            <button
              type="button"
              onClick={() => engineRef.current?.requestMouseLock()}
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
                title="Switch camera (C)"
                aria-label="Switch camera view"
                className="flex h-9 items-center gap-1.5 rounded-lg border border-white/15 bg-slate-950/40 px-2.5 text-[11px] font-medium text-white backdrop-blur-md transition hover:bg-slate-950/70"
              >
                <Camera className="h-3.5 w-3.5" />
                <span className="hidden capitalize sm:inline">{hud.cameraMode}</span>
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
                onClick={() => engineRef.current?.startFlight()}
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
                onClick={() => engineRef.current?.startFlight()}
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
    </div>
  );
}
