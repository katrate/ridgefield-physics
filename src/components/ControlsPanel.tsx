import type { ReactNode } from 'react';

/**
 * ControlsPanel — the "all controls" bar on the title screen.
 *
 * Static information only (no interactive elements), so it stays
 * `pointer-events-none` and never steals clicks from the menu behind it.
 * Desktop and touch get different lists because the bindings differ.
 */

export type ControlRow = { keys: string[]; action: string };
export type ControlGroup = { label: string; rows: ControlRow[] };

const DESKTOP_GROUPS: ControlGroup[] = [
  {
    label: 'Steering',
    rows: [
      { keys: ['Mouse'], action: 'Virtual stick — bank & pitch (stays where you leave it)' },
      { keys: ['W', 'S'], action: 'Pitch override — dive / pull up' },
      { keys: ['A', 'D'], action: 'Rudder — yaw without banking' },
      { keys: ['C'], action: 'Recenter stick + camera' },
      { keys: ['Y'], action: 'Invert mouse Y axis' },
    ],
  },
  {
    label: 'Energy',
    rows: [
      { keys: ['Space'], action: 'Dive tuck — less drag, higher top speed' },
      { keys: ['Shift'], action: 'Airbrake / flare — slow down, land softly' },
      { keys: ['B'], action: 'Boost thrust' },
    ],
  },
  {
    label: 'Camera & UI',
    rows: [
      { keys: ['RMB'], action: 'Hold to freelook — springs back on release' },
      { keys: ['V'], action: 'Cycle camera' },
      { keys: ['P'], action: 'Pause' },
      { keys: ['R'], action: 'Restart' },
      { keys: ['M'], action: 'Mute' },
    ],
  },
];

const TOUCH_GROUPS: ControlGroup[] = [
  {
    label: 'Steering',
    rows: [
      { keys: ['Drag'], action: 'Steer — drag further for a tighter turn' },
      { keys: ['Hold'], action: 'The stick stays where you leave it' },
    ],
  },
  {
    label: 'Buttons',
    rows: [
      { keys: ['Boost'], action: 'Hold to surge' },
      { keys: ['Cam'], action: 'Cycle camera' },
      { keys: ['Pause'], action: 'Pause the flight' },
    ],
  },
  {
    label: 'Also',
    rows: [
      { keys: ['Y'], action: 'Invert the drag Y axis' },
      { keys: ['Audio'], action: 'Mute / unmute' },
    ],
  },
];

function KeyCap({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded border border-white/25 bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold text-white/90 shadow-[inset_0_-1px_0_rgba(0,0,0,0.4)]">
      {children}
    </kbd>
  );
}

export function ControlsPanel({ touch, compact = false }: { touch: boolean; compact?: boolean }) {
  const groups = touch ? TOUCH_GROUPS : DESKTOP_GROUPS;

  return (
    <section
      aria-label="Controls"
      className={`rounded-xl border border-white/15 bg-slate-950/55 backdrop-blur-md ${
        // Compact = short viewport (phone landscape): fill the remaining row
        // space and shrink instead of wrapping onto a second line.
        compact ? 'min-w-0 flex-1 p-2.5' : 'w-full p-3 md:w-auto md:max-w-3xl md:p-4'
      }`}
    >
      <div className={`flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 ${compact ? 'mb-2' : 'mb-3'}`}>
        <h2 className="text-[10px] font-semibold tracking-[0.28em] text-amber-200/90 uppercase">
          Controls
        </h2>
        {!touch && (
          <span className="text-[10px] text-white/45">
            click the canvas to capture the mouse
          </span>
        )}
      </div>

      <div
        className={`grid gap-x-4 gap-y-2 ${
          compact ? 'grid-cols-2 lg:grid-cols-3' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
        }`}
      >
        {groups.map((group) => (
          <div key={group.label} className="min-w-0">
            <div className="mb-1.5 text-[10px] font-medium tracking-widest text-white/45 uppercase">
              {group.label}
            </div>
            <ul className="space-y-1.5">
              {group.rows.map((row) => (
                <li key={row.action} className="flex items-start gap-2 text-[11px] leading-snug">
                  <span className="flex shrink-0 items-center gap-1 pt-px">
                    {row.keys.map((key, i) => (
                      <span key={key} className="flex items-center gap-1">
                        {i > 0 && <span className="text-white/35">/</span>}
                        <KeyCap>{key}</KeyCap>
                      </span>
                    ))}
                  </span>
                  <span className="min-w-0 flex-1 text-white/80">{row.action}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
