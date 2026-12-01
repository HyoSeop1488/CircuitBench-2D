import { computeCursorMetrics } from '../components/instruments/scopeCursorMath';
import { getBreadboardBusId } from '../registry/equipmentRegistry';
import type {
  MultimeterReading,
  OscilloscopeConfig,
  OscilloscopeFrameView,
  SignalGenConfig,
} from '../wasm/engineBridge';
import type { ExamPresetId } from './presets';
import type {
  MultimeterMode,
  PlacedPassiveComponent,
  ScopeCursorState,
  WorkbenchCable,
} from './workbenchStore';

export type ExamTierId =
  | 'tier-1-power-buffer'
  | 'tier-2-inductor-dmm'
  | 'tier-3-cutoff-phase'
  | 'tier-4-rlc-resonance'
  | 'tier-5-am-fft'
  | 'tier-6-fault-mastery';

export interface ExamTierStatus {
  id: ExamTierId;
  tierNumber: 1 | 2 | 3 | 4 | 5 | 6;
  title: string;
  objective: string;
  recommendedPreset: ExamPresetId | 'fault';
  completed: boolean;
  liveReadout: string;
  completedSummary: string | null;
}

export interface ExamTierProgressState {
  tier1StableSec: number;
  tiers: Record<ExamTierId, ExamTierStatus>;
}

export interface ExamValidationContext {
  cables: WorkbenchCable[];
  placedComponents: PlacedPassiveComponent[];
  sigGen: SignalGenConfig;
  scope: OscilloscopeConfig;
  scopeCursors: ScopeCursorState;
  dmmMode: MultimeterMode;
  dmmReading: MultimeterReading;
  latestFrame: OscilloscopeFrameView | null;
  faultsSolvedCount: number;
}

export const EXAM_TIER_ORDER: readonly ExamTierId[] = [
  'tier-1-power-buffer',
  'tier-2-inductor-dmm',
  'tier-3-cutoff-phase',
  'tier-4-rlc-resonance',
  'tier-5-am-fft',
  'tier-6-fault-mastery',
] as const;

export function createInitialExamTierProgress(): ExamTierProgressState {
  return {
    tier1StableSec: 0,
    tiers: {
      'tier-1-power-buffer': {
        id: 'tier-1-power-buffer',
        tierNumber: 1,
        title: 'Bench Power & Buffer Setup',
        objective: 'Power BUF-5532 at +15 V with FG-1000 ON and zero rail clipping for ≥ 1 s.',
        recommendedPreset: 'series-rc',
        completed: false,
        liveReadout: 'BUF LED: OFF · 0.00 V',
        completedSummary: null,
      },
      'tier-2-inductor-dmm': {
        id: 'tier-2-inductor-dmm',
        tierNumber: 2,
        title: 'Pre-Lab Inductor Verification',
        objective: 'Measure hidden winding R_inductor in DMM Ω mode across an unpowered inductor.',
        recommendedPreset: 'series-rl',
        completed: false,
        liveReadout: 'Probe L1 with DMM (Ω)',
        completedSummary: null,
      },
      'tier-3-cutoff-phase': {
        id: 'tier-3-cutoff-phase',
        tierNumber: 3,
        title: 'RC / RL Cut-Off Phase (φ = ±45°)',
        objective: 'Tune to fc, align C1/C2 to rising crossings, and measure |φ| ∈ [43°, 47°].',
        recommendedPreset: 'series-rc',
        completed: false,
        liveReadout: 'Enable C1/C2 cursors',
        completedSummary: null,
      },
      'tier-4-rlc-resonance': {
        id: 'tier-4-rlc-resonance',
        tierNumber: 4,
        title: 'Series RLC Resonance (φ = 0°)',
        objective: 'Sweep f0 until C1/C2 alignment gives |φ| ≤ 1.5° and VR peaks within 2.5%.',
        recommendedPreset: 'series-rlc',
        completed: false,
        liveReadout: 'Wire R+L+C · Sweep f0',
        completedSummary: null,
      },
      'tier-5-am-fft': {
        id: 'tier-5-am-fft',
        tierNumber: 5,
        title: 'AM Filter & Math -> FFT Spectrum',
        objective: 'Activate Math -> FFT on AM signal to lock f1, f2, f3 sideband/carrier peaks.',
        recommendedPreset: 'am-lowpass',
        completed: false,
        liveReadout: 'Switch MATH → FFT',
        completedSummary: null,
      },
      'tier-6-fault-mastery': {
        id: 'tier-6-fault-mastery',
        tierNumber: 6,
        title: 'Troubleshooting Mastery',
        objective: 'Diagnose and fix 3 randomized injected hardware/wiring faults.',
        recommendedPreset: 'fault',
        completed: false,
        liveReadout: '0 / 3 faults verified',
        completedSummary: null,
      },
    },
  };
}

function getTraceForChannel(
  frame: OscilloscopeFrameView,
  ch: 0 | 1 | 2 | 3,
): Float32Array {
  if (ch === 0) return frame.ch1;
  if (ch === 1) return frame.ch2;
  if (ch === 2) return frame.ch3;
  return frame.ch4;
}

function getBreadboardEndpointBus(
  cables: WorkbenchCable[],
  instanceId: string,
  portId: string,
): string | null {
  for (const c of cables) {
    if (c.from.instanceId === instanceId && c.from.portId === portId) {
      return c.to.instanceId.startsWith('breadboard')
        ? getBreadboardBusId(c.to.portId)
        : null;
    }
    if (c.to.instanceId === instanceId && c.to.portId === portId) {
      return c.from.instanceId.startsWith('breadboard')
        ? getBreadboardBusId(c.from.portId)
        : null;
    }
  }
  return null;
}

export function evaluateExamTiers(
  prev: ExamTierProgressState,
  dtSec: number,
  ctx: ExamValidationContext,
): ExamTierProgressState {
  const f = ctx.latestFrame;
  const nextTiers: Record<ExamTierId, ExamTierStatus> = {
    'tier-1-power-buffer': { ...prev.tiers['tier-1-power-buffer'] },
    'tier-2-inductor-dmm': { ...prev.tiers['tier-2-inductor-dmm'] },
    'tier-3-cutoff-phase': { ...prev.tiers['tier-3-cutoff-phase'] },
    'tier-4-rlc-resonance': { ...prev.tiers['tier-4-rlc-resonance'] },
    'tier-5-am-fft': { ...prev.tiers['tier-5-am-fft'] },
    'tier-6-fault-mastery': { ...prev.tiers['tier-6-fault-mastery'] },
  };

  // Tier 1: PSU 14.5..15.5V + BUF-5532 LED ON + FG ON + zero clipping/unpowered >= 1 s
  let tier1StableSec = prev.tier1StableSec;
  if (f) {
    const hasClip = f.warnings.some((w) => w.code === 'BUFFER_RAIL_CLIPPING');
    const hasUnpowered = f.warnings.some((w) => w.code === 'BUFFER_UNPOWERED');
    const t1Ok =
      f.bufferPowerLedOn &&
      f.psuActualVolts >= 14.5 &&
      f.psuActualVolts <= 15.5 &&
      ctx.sigGen.outputEnabled &&
      !hasClip &&
      !hasUnpowered;

    tier1StableSec = t1Ok ? Math.min(2, tier1StableSec + Math.max(0, dtSec)) : 0;
    const t1 = nextTiers['tier-1-power-buffer'];
    t1.liveReadout = !f.bufferPowerLedOn
      ? 'BUF LED: OFF'
      : hasClip
        ? 'Rail Clipping (check Voffset)'
        : `Vcc: ${f.psuActualVolts.toFixed(2)} V · ${Math.min(1, tier1StableSec).toFixed(1)}s/1.0s`;

    if (t1Ok && tier1StableSec >= 1.0 && !t1.completed) {
      t1.completed = true;
      t1.completedSummary = `Vcc ${f.psuActualVolts.toFixed(2)} V · Unclipped`;
    }
  }

  // Tier 2: Probe hidden R_inductor off-circuit in DMM OHM mode
  {
    const t2 = nextTiers['tier-2-inductor-dmm'];
    const busRed = getBreadboardEndpointBus(ctx.cables, 'dmm-1', 'dmm-red');
    const busCom = getBreadboardEndpointBus(ctx.cables, 'dmm-1', 'dmm-com');
    const measuredOhms =
      ctx.dmmReading.unit === 'Ω' ? Number(ctx.dmmReading.displayValue) : Number.NaN;

    let matchedInd: PlacedPassiveComponent | null = null;
    if (busRed && busCom && busRed !== busCom) {
      for (const comp of ctx.placedComponents) {
        if (comp.typeId !== 'inductor') continue;
        const bA = getBreadboardBusId(comp.pinA);
        const bB = getBreadboardBusId(comp.pinB);
        if ((busRed === bA && busCom === bB) || (busRed === bB && busCom === bA)) {
          matchedInd = comp;
          break;
        }
      }
    }

    if (ctx.dmmReading.liveCircuitBlocked) {
      t2.liveReadout = 'ERR: LIVE — probe unpowered';
    } else if (
      ctx.dmmMode === 'OHM' &&
      matchedInd &&
      Number.isFinite(measuredOhms)
    ) {
      const hiddenR = matchedInd.state.seriesResistance ?? 0;
      const err = Math.abs(measuredOhms - hiddenR);
      t2.liveReadout = `R_L(${matchedInd.id}): ${measuredOhms.toFixed(2)} Ω`;
      if (err <= 0.5 && !t2.completed) {
        t2.completed = true;
        t2.completedSummary = `${matchedInd.id}: ${measuredOhms.toFixed(2)} Ω`;
      }
    } else {
      t2.liveReadout = `DMM ${ctx.dmmMode}: ${ctx.dmmReading.displayValue} ${ctx.dmmReading.unit}`;
    }
  }

  // Shared circuit & cursor evaluation for Tier 3 & Tier 4
  const hasGroundFault =
    f?.warnings.some(
      (w) => w.code === 'COMMON_GROUND_SHORT' || w.code === 'FLOATING_GROUND',
    ) ?? false;
  const mA = f?.measurements[ctx.scopeCursors.sourceA];
  const mB = f?.measurements[ctx.scopeCursors.sourceB];
  const cursorMetrics =
    f && ctx.scopeCursors.enabled
      ? computeCursorMetrics(
          ctx.scopeCursors.c1Div,
          ctx.scopeCursors.c2Div,
          ctx.scope.timePerDiv,
          ctx.scope.horizontalOffsetSec,
          getTraceForChannel(f, ctx.scopeCursors.sourceA),
          getTraceForChannel(f, ctx.scopeCursors.sourceB),
          mA?.frequencyHz ?? mB?.frequencyHz ?? null,
        )
      : null;

  const zeroCrossAligned = (() => {
    if (!cursorMetrics || !mA || !mB) return false;
    const vppA = mA.vpp ?? 0;
    const vppB = mB.vpp ?? 0;
    if (vppA < 0.2 || vppB < 0.05) return false;
    const midA = 0.5 * ((mA.vMax ?? 0) + (mA.vMin ?? 0));
    const midB = 0.5 * ((mB.vMax ?? 0) + (mB.vMin ?? 0));
    return (
      Math.abs(cursorMetrics.v1Volts - midA) <= 0.25 * vppA &&
      Math.abs(cursorMetrics.v2Volts - midB) <= 0.25 * vppB
    );
  })();

  const hasR = ctx.placedComponents.some((c) => c.typeId === 'resistor');
  const hasC = ctx.placedComponents.some((c) => c.typeId === 'capacitor');
  const hasL = ctx.placedComponents.some((c) => c.typeId === 'inductor');

  // Tier 3: RC / RL Cut-Off Frequency (|φ| ∈ [43°, 47°] with correct Leading/Lagging sign)
  {
    const t3 = nextTiers['tier-3-cutoff-phase'];
    if (f && f.triggerStatus === 'TD' && !hasGroundFault && cursorMetrics && cursorMetrics.phaseAbsDeg !== null) {
      const rel = cursorMetrics.phaseRelation;
      t3.liveReadout = `Live φ: ${cursorMetrics.phaseAbsDeg.toFixed(1)}° ${rel ?? ''}`;
      const isRcOnly = hasR && hasC && !hasL;
      const isRlOnly = hasR && hasL && !hasC;
      const signMatch =
        (isRcOnly && rel === 'Leading') || (isRlOnly && rel === 'Lagging');

      if (
        signMatch &&
        zeroCrossAligned &&
        cursorMetrics.phaseAbsDeg >= 43.0 &&
        cursorMetrics.phaseAbsDeg <= 47.0 &&
        !t3.completed
      ) {
        t3.completed = true;
        t3.completedSummary = `φ = ${cursorMetrics.phaseAbsDeg.toFixed(1)}° ${rel}`;
      }
    } else {
      t3.liveReadout = f?.triggerStatus !== 'TD'
        ? 'Lock trigger (TD) & enable cursors'
        : 'Enable C1/C2 cursors';
    }
  }

  // Tier 4: Series RLC Resonance (|φ| <= 1.5° and VR peak within 2.5% of theoretical R/(R+R_ind))
  {
    const t4 = nextTiers['tier-4-rlc-resonance'];
    const ch1Vpp = f?.measurements[0].vpp ?? 0;
    const ch2Vpp = f?.measurements[1].vpp ?? 0;
    const isRlc = hasR && hasL && hasC;

    if (
      f &&
      isRlc &&
      f.triggerStatus === 'TD' &&
      !hasGroundFault &&
      cursorMetrics &&
      cursorMetrics.phaseAbsDeg !== null &&
      ch1Vpp >= 0.2
    ) {
      const rSum = ctx.placedComponents
        .filter((c) => c.typeId === 'resistor')
        .reduce((acc, c) => acc + (c.state.resistance ?? 0), 0);
      const rIndSum = ctx.placedComponents
        .filter((c) => c.typeId === 'inductor')
        .reduce((acc, c) => acc + (c.state.seriesResistance ?? 0), 0);
      const theoryRatio = rSum / Math.max(rSum + rIndSum, 1e-6);
      const measRatio = ch2Vpp / ch1Vpp;
      const ratioRelErr = Math.abs(measRatio - theoryRatio) / Math.max(theoryRatio, 1e-6);

      t4.liveReadout = `φ: ${cursorMetrics.phaseAbsDeg.toFixed(1)}° · VR/Vin: ${(measRatio * 100).toFixed(1)}% (target ${(theoryRatio * 100).toFixed(1)}%)`;

      if (
        cursorMetrics.phaseAbsDeg <= 1.5 &&
        zeroCrossAligned &&
        ratioRelErr <= 0.025 &&
        !t4.completed
      ) {
        t4.completed = true;
        t4.completedSummary = `f0 ${(mA?.frequencyHz ?? ctx.sigGen.frequencyHz).toFixed(0)} Hz · φ=${cursorMetrics.phaseAbsDeg.toFixed(1)}°`;
      }
    } else if (isRlc) {
      t4.liveReadout = cursorMetrics?.phaseAbsDeg !== null && cursorMetrics?.phaseAbsDeg !== undefined
        ? `Sweep f0 (live φ: ${cursorMetrics.phaseAbsDeg.toFixed(1)}°)`
        : 'Enable C1/C2 & lock trigger';
    } else {
      t4.liveReadout = 'Load Series RLC preset';
    }
  }

  // Tier 5: AM Low-Pass Filter & Math -> FFT peak detection (f1, f2, f3)
  {
    const t5 = nextTiers['tier-5-am-fft'];
    if (
      f &&
      ctx.sigGen.waveform === 'am' &&
      ctx.sigGen.outputEnabled &&
      ctx.scope.mathOp === 'FFT'
    ) {
      const expected = [
        Math.abs(ctx.sigGen.frequencyHz - ctx.sigGen.amModFreqHz),
        ctx.sigGen.frequencyHz,
        ctx.sigGen.frequencyHz + ctx.sigGen.amModFreqHz,
      ].sort((a, b) => a - b);

      const detected = [...f.fftPeaks].sort((a, b) => a.frequencyHz - b.frequencyHz);
      const binWidthHz = f.fftSpanHz / 1024;
      const tolHz = Math.max(binWidthHz * 1.6, 450);

      const matched =
        detected.length >= 3 &&
        expected.every((targetFreq) =>
          detected.some((pk) => Math.abs(pk.frequencyHz - targetFreq) <= tolHz),
        );

      t5.liveReadout =
        detected.length >= 3
          ? `FFT: ${detected.slice(0, 3).map((p) => `${(p.frequencyHz / 1000).toFixed(1)}k`).join(' / ')}`
          : `FFT scanning (${detected.length} peaks)`;

      if (matched && !t5.completed) {
        t5.completed = true;
        t5.completedSummary = `${(expected[0] / 1000).toFixed(1)}k · ${(expected[1] / 1000).toFixed(1)}k · ${(expected[2] / 1000).toFixed(1)}k`;
      }
    } else {
      t5.liveReadout =
        ctx.sigGen.waveform !== 'am'
          ? 'Load AM Low-Pass preset'
          : 'Enable Scope MATH → FFT';
    }
  }

  // Tier 6: Solve 3 randomized injected faults
  {
    const t6 = nextTiers['tier-6-fault-mastery'];
    const solved = Math.min(3, ctx.faultsSolvedCount);
    t6.liveReadout = `${solved} / 3 faults verified`;
    if (ctx.faultsSolvedCount >= 3 && !t6.completed) {
      t6.completed = true;
      t6.completedSummary = `${ctx.faultsSolvedCount} faults diagnosed`;
    }
  }

  return {
    tier1StableSec,
    tiers: nextTiers,
  };
}
