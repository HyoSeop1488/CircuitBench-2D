import React, { useEffect, useRef, useState } from 'react';
import { Power } from 'lucide-react';
import { useWorkbenchStore } from '../../store/workbenchStore';
import { type WaveformType } from '../../wasm/engineBridge';
import { parseEngineeringValue } from '../controls/knobMath';
import { RotaryKnob } from '../controls/RotaryKnob';
import {
  computeFrequencyFromControls,
  DECADE_RANGES,
  type DecadeRangeHz,
  decomposeFrequencyToControls,
  formatDecadeLabel,
  formatFrequencyDisplay,
} from './signalGenMath';

const WAVEFORMS: Array<{ id: WaveformType; label: string; short: string }> = [
  { id: 'sine', label: 'Sine', short: 'SINE' },
  { id: 'square', label: 'Square', short: 'SQR' },
  { id: 'triangle', label: 'Triangle', short: 'TRI' },
  { id: 'am', label: 'AM', short: 'AM' },
];

export const SignalGenerator: React.FC<{ instanceId: string }> = () => {
  const sigGen = useWorkbenchStore((s) => s.sigGen);
  const updateSigGen = useWorkbenchStore((s) => s.updateSigGen);

  const initialDecomp = decomposeFrequencyToControls(sigGen.frequencyHz);
  const [decadeMaxHz, setDecadeMaxHz] = useState<DecadeRangeHz>(initialDecomp.decadeMaxHz);
  const [coarseFraction, setCoarseFraction] = useState<number>(initialDecomp.coarseFraction);
  const [finePercent, setFinePercent] = useState<number>(initialDecomp.finePercent);

  const [editingFreq, setEditingFreq] = useState(false);
  const [freqDraft, setFreqDraft] = useState('');
  const freqInputRef = useRef<HTMLInputElement>(null);

  // Sync decade + knobs cleanly when frequency changes externally (e.g. presets or typed input)
  useEffect(() => {
    const controlled = computeFrequencyFromControls(decadeMaxHz, coarseFraction, finePercent);
    const tol = Math.max(0.5, sigGen.frequencyHz * 0.002);
    if (Math.abs(sigGen.frequencyHz - controlled) > tol) {
      const next = decomposeFrequencyToControls(sigGen.frequencyHz);
      setDecadeMaxHz(next.decadeMaxHz);
      setCoarseFraction(next.coarseFraction);
      setFinePercent(next.finePercent);
    }
  }, [sigGen.frequencyHz, decadeMaxHz, coarseFraction, finePercent]);

  useEffect(() => {
    if (editingFreq) {
      freqInputRef.current?.focus();
      freqInputRef.current?.select();
    }
  }, [editingFreq]);

  const applyDecadeCoarseFine = (nextDecade: DecadeRangeHz, nextCoarse: number, nextFine: number) => {
    setDecadeMaxHz(nextDecade);
    setCoarseFraction(nextCoarse);
    setFinePercent(nextFine);
    updateSigGen({
      frequencyHz: computeFrequencyFromControls(nextDecade, nextCoarse, nextFine),
    });
  };

  const commitTypedFrequency = () => {
    const parsed = parseEngineeringValue(freqDraft);
    if (parsed !== null && parsed > 0) {
      const clamped = Math.max(10, Math.min(1_000_000, parsed));
      const decomp = decomposeFrequencyToControls(clamped);
      setDecadeMaxHz(decomp.decadeMaxHz);
      setCoarseFraction(decomp.coarseFraction);
      setFinePercent(decomp.finePercent);
      updateSigGen({ frequencyHz: clamped });
    }
    setEditingFreq(false);
  };

  const freqFmt = formatFrequencyDisplay(sigGen.frequencyHz);
  const wfShort = WAVEFORMS.find((w) => w.id === sigGen.waveform)?.short ?? 'SINE';
  const amFreqRatioWarn =
    sigGen.waveform === 'am' && sigGen.amModFreqHz >= 0.25 * sigGen.frequencyHz;

  return (
    <div className="relative flex h-[calc(100%-30px)] flex-col justify-between p-2">
      {/* Recessed OLED Telemetry Display */}
      <div className="rounded-control border border-structural bg-screen px-2.5 py-1.5">
        <div className="flex items-center justify-between gap-2">
          {editingFreq ? (
            <input
              ref={freqInputRef}
              type="text"
              value={freqDraft}
              onPointerDown={(e) => e.stopPropagation()}
              onChange={(e) => setFreqDraft(e.target.value)}
              onBlur={commitTypedFrequency}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitTypedFrequency();
                else if (e.key === 'Escape') setEditingFreq(false);
              }}
              placeholder="e.g. 6.19k"
              className="font-mono-tabular w-32 rounded border border-accent-hover bg-bezel px-1.5 py-0.5 text-sm font-semibold text-textPrimary outline-none"
            />
          ) : (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => {
                setFreqDraft(String(Math.round(sigGen.frequencyHz * 100) / 100));
                setEditingFreq(true);
              }}
              title="Click to enter exact frequency (e.g. 6.19kHz or 50k)"
              className="group flex items-baseline gap-1 text-left"
            >
              <span className="font-mono-tabular text-base font-semibold text-textPrimary group-hover:text-scope-ch2">
                {freqFmt.value}
              </span>
              <span className="font-mono-tabular text-[11px] font-medium text-scope-ch2">
                {freqFmt.unit}
              </span>
            </button>
          )}

          <div className="flex items-center gap-1.5">
            <span className="font-mono-tabular rounded bg-bezel px-1.5 py-0.5 text-[10px] font-semibold text-accent-hover">
              {wfShort}
            </span>
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() =>
                updateSigGen({
                  outputImpedanceOhms: sigGen.outputImpedanceOhms > 1 ? 0 : 50,
                })
              }
              title="Toggle 50Ω source impedance vs Hi-Z calibrated output"
              className="font-mono-tabular rounded border border-subtle bg-chassis px-1.5 py-0.5 text-[9px] font-semibold text-textSecondary hover:border-accent-hover hover:text-textPrimary"
            >
              {sigGen.outputImpedanceOhms > 1 ? '50Ω' : 'Hi-Z'}
            </button>
            <span
              className={`font-mono-tabular rounded px-1.5 py-0.5 text-[9px] font-bold ${
                sigGen.outputEnabled
                  ? 'bg-status-nominal/20 text-status-nominal'
                  : 'bg-bezel text-textMuted'
              }`}
            >
              {sigGen.outputEnabled ? 'OUT ON' : 'OFF'}
            </span>
          </div>
        </div>

        <div className="font-mono-tabular mt-0.5 flex items-center justify-between text-[10px] text-textSecondary">
          <span>
            Vpp:{' '}
            <strong className="font-medium text-textPrimary">
              {sigGen.amplitudeVpp.toFixed(1)}V
            </strong>{' '}
            · Off:{' '}
            <strong className="font-medium text-textPrimary">
              {sigGen.dcOffsetVolts >= 0 ? '+' : ''}
              {sigGen.dcOffsetVolts.toFixed(1)}V
            </strong>
          </span>
          {sigGen.waveform === 'am' && (
            <span className={amFreqRatioWarn ? 'text-status-warning' : 'text-scope-math'}>
              AM {Math.round(sigGen.amModIndex * 100)}% @{' '}
              {sigGen.amModFreqHz >= 1000
                ? `${(sigGen.amModFreqHz / 1000).toFixed(1)}kHz`
                : `${sigGen.amModFreqHz.toFixed(0)}Hz`}
            </span>
          )}
        </div>
      </div>

      {/* Waveform + Decade Selectors */}
      <div className="flex flex-col gap-1">
        <div className="grid grid-cols-4 gap-1">
          {WAVEFORMS.map((wf) => (
            <button
              key={wf.id}
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => updateSigGen({ waveform: wf.id })}
              className={`rounded border py-0.5 text-[10px] font-semibold transition-colors ${
                sigGen.waveform === wf.id
                  ? 'border-accent-hover bg-accent text-textPrimary'
                  : 'border-structural bg-bezel text-textSecondary hover:text-textPrimary'
              }`}
            >
              {wf.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-5 gap-1">
          {DECADE_RANGES.map((d) => (
            <button
              key={d}
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => applyDecadeCoarseFine(d, coarseFraction, finePercent)}
              className={`font-mono-tabular rounded border py-0.5 text-[9px] font-semibold transition-colors ${
                decadeMaxHz === d
                  ? 'border-scope-ch2/60 bg-scope-ch2/15 text-scope-ch2'
                  : 'border-structural bg-chassis text-textSecondary hover:text-textPrimary'
              }`}
            >
              {formatDecadeLabel(d)}
            </button>
          ))}
        </div>
      </div>

      {/* Contextual AM Modulation Strip */}
      {sigGen.waveform === 'am' && (
        <div className="flex items-center justify-between gap-2 rounded-control border border-subtle bg-bezel/40 px-2 py-1 text-[10px]">
          <label
            className="flex items-center gap-1.5 text-textSecondary"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <span className="font-medium text-scope-math">Depth</span>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={Math.round(sigGen.amModIndex * 100)}
              onChange={(e) => updateSigGen({ amModIndex: Number(e.target.value) / 100 })}
              className="h-1 w-16 accent-[#C084FC]"
            />
            <span className="font-mono-tabular w-7 text-right text-textPrimary">
              {Math.round(sigGen.amModIndex * 100)}%
            </span>
          </label>
          <label
            className="flex items-center gap-1.5 text-textSecondary"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <span className="font-medium text-scope-math">f_mod</span>
            <input
              type="range"
              min={50}
              max={20000}
              step={50}
              value={sigGen.amModFreqHz}
              onChange={(e) => updateSigGen({ amModFreqHz: Number(e.target.value) })}
              className="h-1 w-20 accent-[#C084FC]"
            />
            <span className="font-mono-tabular w-12 text-right text-textPrimary">
              {sigGen.amModFreqHz >= 1000
                ? `${(sigGen.amModFreqHz / 1000).toFixed(1)}k`
                : `${sigGen.amModFreqHz}Hz`}
            </span>
          </label>
        </div>
      )}

      {/* Rotary Knobs (left/center) + OUTPUT toggle & bottom-right port silkscreen */}
      <div className="flex items-end justify-between gap-1.5">
        <div className="flex items-end gap-1.5">
          <RotaryKnob
            label="Coarse"
            value={coarseFraction}
            min={0.1}
            max={1.0}
            step={0.01}
            defaultValue={0.5}
            formatValue={(v) => `${Math.round(v * 100)}%`}
            size={36}
            accentColor="#22D3EE"
            onChange={(c) => applyDecadeCoarseFine(decadeMaxHz, c, finePercent)}
          />
          <RotaryKnob
            label="Fine"
            value={finePercent}
            min={-5}
            max={5}
            step={0.05}
            defaultValue={0}
            formatValue={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`}
            size={36}
            accentColor="#6E6A8C"
            onChange={(f) => applyDecadeCoarseFine(decadeMaxHz, coarseFraction, f)}
          />
          <RotaryKnob
            label="Ampl"
            value={sigGen.amplitudeVpp}
            min={0.1}
            max={20}
            step={0.1}
            defaultValue={4}
            unit="V"
            size={36}
            accentColor="#FACC15"
            onChange={(v) => updateSigGen({ amplitudeVpp: v })}
          />
          <RotaryKnob
            label="Offset"
            value={sigGen.dcOffsetVolts}
            min={-10}
            max={10}
            step={0.1}
            defaultValue={4}
            unit="V"
            size={36}
            onChange={(v) => updateSigGen({ dcOffsetVolts: v })}
          />
        </div>

        {/* Right corner aligned above sig-out (306, 184) and sig-gnd (336, 184) */}
        <div className="flex w-[74px] flex-col items-end justify-between gap-2 pb-5">
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => updateSigGen({ outputEnabled: !sigGen.outputEnabled })}
            className={`flex w-full items-center justify-center gap-1 rounded-control border py-1 text-[10px] font-semibold transition-colors ${
              sigGen.outputEnabled
                ? 'border-status-nominal bg-status-nominal/20 text-status-nominal shadow-[0_0_8px_rgba(16,185,129,0.2)]'
                : 'border-structural bg-bezel text-textSecondary hover:text-textPrimary'
            }`}
          >
            <Power className="h-3 w-3" />
            <span>{sigGen.outputEnabled ? 'OUT' : 'OFF'}</span>
          </button>

          <div className="pointer-events-none flex w-full justify-between px-1 text-[8px] font-bold uppercase text-textSecondary">
            <span>50Ω</span>
            <span>GND</span>
          </div>
        </div>
      </div>
    </div>
  );
};
