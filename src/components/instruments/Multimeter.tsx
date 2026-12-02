import React from 'react';
import { Volume2 } from 'lucide-react';
import { type MultimeterMode, useWorkbenchStore } from '../../store/workbenchStore';

const DIAL_MODES: Array<{
  mode: MultimeterMode;
  glyph: string;
  label: string;
  angleDeg: number;
}> = [
  { mode: 'OHM', glyph: 'Ω', label: 'Resistance', angleDeg: -120 },
  { mode: 'CAP', glyph: 'C', label: 'Capacitance', angleDeg: -72 },
  { mode: 'IND', glyph: 'L', label: 'Inductance', angleDeg: -24 },
  { mode: 'VDC', glyph: 'V⎓', label: 'DC Volts', angleDeg: 24 },
  { mode: 'VAC', glyph: 'V~', label: 'AC Volts', angleDeg: 72 },
  { mode: 'CONT', glyph: '🔊', label: 'Continuity', angleDeg: 120 },
];

export const Multimeter: React.FC<{ instanceId: string }> = () => {
  const dmmMode = useWorkbenchStore((s) => s.dmmMode);
  const dmmReading = useWorkbenchStore((s) => s.dmmReading);
  const cables = useWorkbenchStore((s) => s.cables);
  const placedComponents = useWorkbenchStore((s) => s.placedComponents);
  const setDmmMode = useWorkbenchStore((s) => s.setDmmMode);
  const snapDmmProbesToComponent = useWorkbenchStore((s) => s.snapDmmProbesToComponent);
  const disconnectDmmProbes = useWorkbenchStore((s) => s.disconnectDmmProbes);

  const activeInfo = DIAL_MODES.find((d) => d.mode === dmmMode) ?? DIAL_MODES[0];

  const redCable = cables.find(
    (c) =>
      (c.from.instanceId === 'dmm-1' && c.from.portId === 'dmm-red') ||
      (c.to.instanceId === 'dmm-1' && c.to.portId === 'dmm-red'),
  );
  const comCable = cables.find(
    (c) =>
      (c.from.instanceId === 'dmm-1' && c.from.portId === 'dmm-com') ||
      (c.to.instanceId === 'dmm-1' && c.to.portId === 'dmm-com'),
  );

  const cycleDialWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const cur = DIAL_MODES.findIndex((m) => m.mode === dmmMode);
    const dir = e.deltaY < 0 ? -1 : 1;
    const next = (cur + dir + DIAL_MODES.length) % DIAL_MODES.length;
    setDmmMode(DIAL_MODES[next].mode);
  };

  return (
    <div className="relative flex h-[calc(100%-30px)] flex-col justify-between p-2.5 pb-[62px]">
      {/* Auto-Ranging LCD Well */}
      <div
        className={`rounded-control border px-2.5 py-2 ${
          dmmReading.liveCircuitBlocked
            ? 'border-status-danger bg-status-danger/10'
            : 'border-structural bg-screen'
        }`}
      >
        <div className="flex items-center justify-between text-[9px] font-semibold uppercase tracking-wider text-textSecondary">
          <span>{activeInfo.label}</span>
          <div className="flex items-center gap-1">
            {dmmReading.continuityBeep && (
              <span className="flex items-center gap-0.5 rounded bg-status-nominal/20 px-1 py-0.5 text-[8px] font-bold text-status-nominal">
                <Volume2 className="h-2.5 w-2.5" /> BEEP
              </span>
            )}
            <span className="font-mono-tabular text-textMuted">AUTO</span>
          </div>
        </div>

        <div
          className={`font-mono-tabular mt-1 flex items-baseline justify-end gap-1.5 text-2xl font-semibold ${
            dmmReading.liveCircuitBlocked ? 'text-status-danger' : 'text-textPrimary'
          }`}
        >
          <span>{dmmReading.displayValue}</span>
          <span className="text-xs font-medium text-textSecondary">{dmmReading.unit}</span>
        </div>

        {dmmReading.liveCircuitBlocked && (
          <div className="mt-1 text-[9px] font-medium text-status-danger">
            Live voltage detected — disconnect power or probe off-circuit
          </div>
        )}
      </div>

      {/* 6-Position Clickable Rotary Dial */}
      <div
        className="relative mx-auto flex h-[106px] w-[180px] items-center justify-center"
        onWheel={cycleDialWheel}
      >
        {/* Mode pills arranged radially around the central dial */}
        {DIAL_MODES.map((m) => {
          const rad = ((m.angleDeg - 90) * Math.PI) / 180;
          const x = 90 + Math.cos(rad) * 58;
          const y = 58 + Math.sin(rad) * 41;
          const active = m.mode === dmmMode;
          return (
            <button
              key={m.mode}
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => setDmmMode(m.mode)}
              title={m.label}
              style={{ left: x, top: y }}
              className={`font-mono-tabular absolute -translate-x-1/2 -translate-y-1/2 rounded border px-1.5 py-0.5 text-[10px] font-bold transition-colors ${
                active
                  ? 'border-accent-hover bg-accent text-textPrimary shadow-sm'
                  : 'border-structural bg-bezel text-textSecondary hover:text-textPrimary'
              }`}
            >
              {m.glyph}
            </button>
          );
        })}

        {/* Central Rotating Dial Knob */}
        <div
          className="relative mt-3 flex h-12 w-12 items-center justify-center rounded-full border border-structural bg-bezel shadow-inner"
          title="Scroll mouse wheel or click mode glyphs"
        >
          <div
            className="h-9 w-2 rounded-full bg-[#363445] transition-transform duration-150"
            style={{ transform: `rotate(${activeInfo.angleDeg}deg)` }}
          >
            <div className="mx-auto mt-0.5 h-3.5 w-1.5 rounded-full bg-textPrimary" />
          </div>
        </div>
      </div>

      {/* Probe Target Snap Strip (probes loose/placed passives cleanly) */}
      <div className="flex items-center gap-1">
        <select
          aria-label="Quick probe component"
          value=""
          onPointerDown={(e) => e.stopPropagation()}
          onChange={(e) => {
            if (e.target.value) snapDmmProbesToComponent(e.target.value);
          }}
          className="min-w-0 flex-1 rounded border border-structural bg-bezel px-1.5 py-1 text-[10px] text-textPrimary outline-none hover:border-accent-hover"
        >
          <option value="" disabled>
            {redCable || comCable ? 'Probes wired — snap to…' : 'Snap probes to part…'}
          </option>
          {placedComponents.map((c) => (
            <option key={c.id} value={c.id}>
              Probe {c.id} ({c.typeId})
            </option>
          ))}
        </select>
        {(redCable || comCable) && (
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={disconnectDmmProbes}
            className="rounded border border-structural bg-chassis px-1.5 py-1 text-[9px] font-semibold text-textSecondary hover:border-status-danger hover:text-status-danger"
          >
            Unplug
          </button>
        )}
      </div>

      {/* Banana jack silkscreen centered cleanly above (72, 304) and (138, 304) */}
      <div className="pointer-events-none absolute bottom-[44px] left-0 right-0 h-3 text-[9px] font-bold">
        <span className="absolute left-[72px] -translate-x-1/2 whitespace-nowrap text-[#EF4444]">
          V Ω mA
        </span>
        <span className="absolute left-[138px] -translate-x-1/2 whitespace-nowrap text-textSecondary">
          COM
        </span>
      </div>
    </div>
  );
};
