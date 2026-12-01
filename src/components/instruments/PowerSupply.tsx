import React from 'react';
import { Power } from 'lucide-react';
import { useWorkbenchStore } from '../../store/workbenchStore';
import { RotaryKnob } from '../controls/RotaryKnob';

export const PowerSupply: React.FC<{ instanceId: string }> = () => {
  const psu = useWorkbenchStore((s) => s.psu);
  const actualV = useWorkbenchStore((s) => s.latestFrame?.psuActualVolts ?? 0);
  const actualA = useWorkbenchStore((s) => s.latestFrame?.psuActualAmps ?? 0);
  const mode = useWorkbenchStore((s) => s.latestFrame?.psuMode ?? 'OFF');
  const updatePsu = useWorkbenchStore((s) => s.updatePsu);

  return (
    <div className="relative flex h-[calc(100%-30px)] items-center justify-between px-3 py-2">
      {/* Dual tabular OLED telemetry display */}
      <div className="flex h-[96px] w-[132px] flex-col justify-between rounded-control border border-structural bg-screen px-2.5 py-2">
        <div className="flex items-center justify-between">
          <span className="text-[9px] font-semibold uppercase tracking-[0.06em] text-textMuted">
            CH1 OUT
          </span>
          <span
            className={`rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wide ${
              mode === 'CC'
                ? 'bg-status-warning/20 text-status-warning'
                : mode === 'CV'
                  ? 'bg-status-nominal/20 text-status-nominal'
                  : 'bg-bezel text-textMuted'
            }`}
          >
            {mode}
          </span>
        </div>

        <div>
          <div className="font-mono-tabular text-lg font-semibold leading-tight text-textPrimary">
            {actualV.toFixed(2)} <span className="text-xs font-normal text-textSecondary">V</span>
          </div>
          <div
            className={`font-mono-tabular text-sm font-medium leading-tight ${
              mode === 'CC' ? 'text-status-warning' : 'text-textSecondary'
            }`}
          >
            {actualA.toFixed(3)} <span className="text-[11px]">A</span>
          </div>
        </div>

        <div className="font-mono-tabular flex justify-between border-t border-subtle pt-1 text-[9px] text-textMuted">
          <span>Set {psu.voltageSet.toFixed(1)}V</span>
          <span>Lim {psu.currentLimitAmps.toFixed(2)}A</span>
        </div>
      </div>

      {/* Rotary Controls */}
      <div className="flex items-center gap-2.5">
        <RotaryKnob
          label="Voltage"
          value={psu.voltageSet}
          min={0}
          max={30}
          step={0.1}
          defaultValue={15}
          unit="V"
          size={40}
          accentColor="#10B981"
          onChange={(v) => updatePsu({ voltageSet: v })}
        />
        <RotaryKnob
          label="Current"
          value={psu.currentLimitAmps}
          min={0.01}
          max={3.0}
          step={0.01}
          defaultValue={0.5}
          unit="A"
          size={40}
          accentColor="#F59E0B"
          onChange={(v) => updatePsu({ currentLimitAmps: v })}
        />
      </div>

      {/* Power toggle + right-side Banana Jack silkscreen aligned above (304, 82) and (336, 82) */}
      <div className="flex h-full w-[68px] flex-col items-end justify-between py-0.5">
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => updatePsu({ powerOn: !psu.powerOn })}
          className={`flex items-center gap-1 rounded-control border px-2 py-1 text-[10px] font-semibold transition-colors ${
            psu.powerOn
              ? 'border-status-nominal bg-status-nominal/20 text-status-nominal shadow-[0_0_8px_rgba(16,185,129,0.2)]'
              : 'border-structural bg-bezel text-textSecondary hover:text-textPrimary'
          }`}
        >
          <Power className="h-3 w-3" />
          <span>{psu.powerOn ? 'ON' : 'OFF'}</span>
        </button>

        {/* Silkscreen labels centered above psu-pos (304) and psu-neg (336) */}
        <div className="pointer-events-none relative h-9 w-full">
          <span
            className="absolute -translate-x-1/2 text-[9px] font-bold text-[#EF4444]"
            style={{ left: 24, top: 2 }}
          >
            +V
          </span>
          <span
            className="absolute -translate-x-1/2 text-[9px] font-bold text-textSecondary"
            style={{ left: 56, top: 2 }}
          >
            -GND
          </span>
        </div>
      </div>
    </div>
  );
};
