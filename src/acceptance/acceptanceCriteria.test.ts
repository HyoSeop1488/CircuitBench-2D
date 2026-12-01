import { describe, expect, it } from 'vitest';
import {
  autoAlignZeroCrossings,
  computeCursorMetrics,
} from '../components/instruments/scopeCursorMath';
import { useWorkbenchStore } from '../store/workbenchStore';
import { BUFFER_LAYOUT, createSimulationEngine } from '../wasm/engineBridge';

function findFirstRisingCenterCrossing(trace: Float32Array, mid = 0): number | null {
  for (let i = 1000; i < Math.min(trace.length - 1, 1060); i++) {
    if (trace[i] < mid && trace[i + 1] >= mid) {
      const denom = trace[i + 1] - trace[i];
      const frac = Math.abs(denom) > 1e-12 ? (mid - trace[i]) / denom : 0;
      return i + frac;
    }
  }
  return null;
}

describe('Final Release Audit — Acceptance Criteria AC-01 through AC-12 & Performance Budgets', () => {
  it('AC-01: locks triggered waveforms (< 1 px jitter) from 100 Hz to 100 kHz, drifts on AUTO, freezes on NORMAL WAIT', async () => {
    const store = useWorkbenchStore;
    store.getState().autoArrange();
    await store.getState().initEngine({ forceFallback: true });
    store.getState().loadPreset('series-rc', 'pre-wired', { seed: 11 });

    const sweepConfigs: Array<[number, number]> = [
      [100, 5e-3],
      [1_000, 500e-6],
      [10_000, 50e-6],
      [100_000, 5e-6],
    ];

    for (const [freqHz, timePerDiv] of sweepConfigs) {
      store.getState().updateSigGen({ frequencyHz: freqHz });
      store.getState().updateScope({ timePerDiv, triggerLevelVolts: 0, triggerMode: 'auto' });

      const crossings: number[] = [];
      for (let k = 0; k < 3; k++) {
        const frame = store.getState().stepSimulation(0.016)!;
        expect(frame.triggerStatus).toBe('TD');
        const cx = findFirstRisingCenterCrossing(frame.ch1, 0);
        expect(cx).not.toBeNull();
        crossings.push(cx!);
      }
      const maxDriftSamples = Math.max(...crossings) - Math.min(...crossings);
      const maxDriftPx = (maxDriftSamples / BUFFER_LAYOUT.SAMPLES_PER_CHANNEL) * 472;
      expect(maxDriftPx).toBeLessThan(1.0);
    }

    // Trigger level outside bounds -> AUTO drifts, NORMAL waits with frozen buffer
    store.getState().updateSigGen({ frequencyHz: 1_000 });
    store.getState().updateScope({ timePerDiv: 200e-6, triggerLevelVolts: 12.0, triggerMode: 'auto' });
    const fAuto1 = store.getState().stepSimulation(0.016)!;
    const snap1 = Float32Array.from(fAuto1.ch1);
    const fAuto2 = store.getState().stepSimulation(0.016)!;
    expect(fAuto2.triggerStatus).toBe('AUTO');
    const diffAuto = fAuto2.ch1.reduce((m, v, idx) => Math.max(m, Math.abs(v - snap1[idx])), 0);
    expect(diffAuto).toBeGreaterThan(0.05);

    store.getState().updateScope({ triggerMode: 'normal' });
    const fWait1 = store.getState().stepSimulation(0.016)!;
    expect(fWait1.triggerStatus).toBe('WAIT');
    const frozen = Float32Array.from(fWait1.ch1);
    const fWait2 = store.getState().stepSimulation(0.016)!;
    expect(fWait2.triggerStatus).toBe('WAIT');
    const diffWait = fWait2.ch1.reduce((m, v, idx) => Math.max(m, Math.abs(v - frozen[idx])), 0);
    expect(diffWait).toBe(0);

    store.getState().disposeEngine();
  });

  it('AC-02: AUTO autoset scales 20 mVpp..20 Vpp and 50 Hz..200 kHz into 45%-70% height within < 150 ms', async () => {
    const store = useWorkbenchStore;
    await store.getState().initEngine({ forceFallback: true });
    store.getState().loadPreset('series-rc', 'pre-wired', { seed: 22 });

    // Dual-channel 4 Vpp @ 1 kHz -> 1.0 V/div (4.0 / 8.0 = 50% vertical span) & 2..4 horizontal cycles
    store.getState().updateSigGen({ amplitudeVpp: 4.0, dcOffsetVolts: 4.0, frequencyHz: 1_000 });
    const t0 = performance.now();
    store.getState().runScopeAutoset();
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(150);

    const sc = store.getState().scope;
    expect(sc.channels[0].voltsPerDiv).toBe(1.0);
    const heightRatio4V = 4.0 / (8 * sc.channels[0].voltsPerDiv);
    expect(heightRatio4V).toBeGreaterThanOrEqual(0.45);
    expect(heightRatio4V).toBeLessThanOrEqual(0.7);
    const cycles1k = 12 * sc.timePerDiv * 1_000;
    expect(cycles1k).toBeGreaterThanOrEqual(2);
    expect(cycles1k).toBeLessThanOrEqual(4);

    // 20 mVpp @ 50 Hz -> lowest 20 mV/div scale and 2..4 cycles
    store.getState().updateSigGen({ amplitudeVpp: 0.02, dcOffsetVolts: 4.0, frequencyHz: 50 });
    store.getState().runScopeAutoset();
    const sc20m = store.getState().scope;
    expect(sc20m.channels[0].voltsPerDiv).toBe(0.02);
    const cycles50 = 12 * sc20m.timePerDiv * 50;
    expect(cycles50).toBeGreaterThanOrEqual(2);
    expect(cycles50).toBeLessThanOrEqual(4);

    // 20 Vpp @ 200 kHz (14 V Vcc single-supply? keep PSU at 24 V so 20 Vpp @ +12V offset is unclipped!)
    store.getState().updatePsu({ voltageSet: 24.0 });
    store.getState().updateScopeChannel(1, { enabled: false });
    store.getState().updateSigGen({ amplitudeVpp: 20.0, dcOffsetVolts: 11.0, frequencyHz: 200_000 });
    store.getState().runScopeAutoset();
    const sc20V = store.getState().scope;
    const heightRatio20V = 20.0 / (8 * sc20V.channels[0].voltsPerDiv);
    expect(heightRatio20V).toBeGreaterThanOrEqual(0.45);
    expect(heightRatio20V).toBeLessThanOrEqual(0.7);

    store.getState().disposeEngine();
  });

  it('AC-03, AC-04 & AC-05: verifies Coupling, MATH (CH1-CH2), Cursors phase accuracy (±1°), and Common-Ground Short', async () => {
    const store = useWorkbenchStore;
    await store.getState().initEngine({ forceFallback: true });
    store.getState().loadPreset('series-rc', 'pre-wired', { seed: 33 });

    // AC-03: DC (offset 5 V) -> AC removes DC -> GND clamps to 0 V
    store.getState().updateSigGen({ frequencyHz: 1_000, dcOffsetVolts: 5.0 });
    store.getState().updateScopeChannel(0, { coupling: 'DC' });
    const fDc = store.getState().stepSimulation(0.016)!;
    const midDc = 0.5 * (fDc.measurements[0].vMax! + fDc.measurements[0].vMin!);
    expect(midDc).toBeCloseTo(5.0, 1);

    store.getState().updateScopeChannel(0, { coupling: 'AC' });
    store.getState().updateScopeChannel(1, { coupling: 'AC' });
    store.getState().updateScope({ mathOp: 'CH1_MINUS_CH2' });
    const fAc = store.getState().stepSimulation(0.016)!;
    const midAc = 0.5 * (fAc.measurements[0].vMax! + fAc.measurements[0].vMin!);
    expect(Math.abs(midAc)).toBeLessThan(0.02);

    // MATH (CH1 - CH2) equals capacitor voltage V_C in Series RC
    const omega = 2 * Math.PI * 1_000;
    const xc = 1 / (omega * 0.1e-6);
    const z = Math.hypot(1_000, xc);
    const expectedVcVpp = (fAc.measurements[0].vpp! * xc) / z;
    let maxM = -Infinity;
    let minM = Infinity;
    for (const v of fAc.math) {
      if (v > maxM) maxM = v;
      if (v < minM) minM = v;
    }
    const mathVpp = maxM - minM;
    expect(Math.abs(mathVpp - expectedVcVpp) / expectedVcVpp).toBeLessThan(0.015);

    // AC-04: Cursors measure analytical phase within ±1.0°
    const aligned = autoAlignZeroCrossings(fAc.ch1, fAc.ch2);
    const metrics = computeCursorMetrics(
      aligned.c1Div,
      aligned.c2Div,
      store.getState().scope.timePerDiv,
      0,
      fAc.ch1,
      fAc.ch2,
      1_000,
    );
    const expectedRcPhase = (Math.atan2(xc, 1_000) * 180) / Math.PI;
    expect(metrics.phaseRelation).toBe('Leading');
    expect(Math.abs(metrics.phaseAbsDeg! - expectedRcPhase)).toBeLessThan(1.0);

    // GND coupling zeroes channel
    store.getState().updateScopeChannel(1, { coupling: 'GND' });
    const fGnd = store.getState().stepSimulation(0.016)!;
    expect(fGnd.measurements[1].vpp!).toBeLessThan(1e-6);

    // AC-05: Common-Ground Short Detection
    store.getState().updateScopeChannel(1, { coupling: 'AC' });
    const ch2Gnd = store
      .getState()
      .cables.find((c) => c.from.portId === 'ch2-gnd' || c.to.portId === 'ch2-gnd')!;
    store.getState().removeCable(ch2Gnd.id);
    store.getState().startCable({ instanceId: 'scope-1', portId: 'ch2-gnd' }, 0, 0);
    store.getState().completeCable({ instanceId: 'breadboard-1', portId: 'bb-e-20' });
    const fShort = store.getState().stepSimulation(0.016)!;
    expect(fShort.warnings.some((w) => w.code === 'COMMON_GROUND_SHORT')).toBe(true);
    expect(fShort.measurements[1].vpp!).toBeLessThan(0.02);

    store.getState().disposeEngine();
  });

  it('AC-06: enforces NE5532 rail clipping, VIN1/VIN2 switching, and multi-hop breadboard +15 V unplug detection', async () => {
    const store = useWorkbenchStore;
    await store.getState().initEngine({ forceFallback: true });
    store.getState().loadPreset('series-rc', 'pre-wired', { seed: 44 });

    // Rewire PSU +15V through breadboard + rail (`psu-pos -> top-pos-1`, `top-pos-5 -> buf-pos`)
    const psuPosCable = store
      .getState()
      .cables.find((c) => c.from.portId === 'psu-pos' || c.to.portId === 'psu-pos')!;
    store.getState().removeCable(psuPosCable.id);
    store.getState().startCable({ instanceId: 'psu-1', portId: 'psu-pos' }, 0, 0);
    store.getState().completeCable({ instanceId: 'breadboard-1', portId: 'bb-rail-top-pos-1' });
    store.getState().startCable({ instanceId: 'breadboard-1', portId: 'bb-rail-top-pos-5' }, 0, 0);
    store.getState().completeCable({ instanceId: 'buffer-1', portId: 'buf-pos' });

    const fPowered = store.getState().stepSimulation(0.016)!;
    expect(fPowered.bufferPowerLedOn).toBe(true);
    expect(fPowered.measurements[0].vpp!).toBeGreaterThan(3.8);

    // Unplug ONLY `psu-pos` while `buf-pos` remains wired to the breadboard rail -> must turn LED OFF & drop to 0V!
    const psuToRail = store
      .getState()
      .cables.find((c) => c.from.portId === 'psu-pos' || c.to.portId === 'psu-pos')!;
    store.getState().removeCable(psuToRail.id);
    const fUnplugged = store.getState().stepSimulation(0.016)!;
    expect(fUnplugged.bufferPowerLedOn).toBe(false);
    expect(fUnplugged.measurements[0].vpp!).toBeLessThan(0.02);

    // Restore multi-hop wire and test VIN1->VIN2 switch isolation & 0 V lower-rail clipping
    store.getState().startCable({ instanceId: 'psu-1', portId: 'psu-pos' }, 0, 0);
    store.getState().completeCable({ instanceId: 'breadboard-1', portId: 'bb-rail-top-pos-1' });
    store.getState().setBufferSwitchRoute('VIN2');
    const fVin2 = store.getState().stepSimulation(0.016)!;
    expect(fVin2.bufferPowerLedOn).toBe(true);
    expect(fVin2.measurements[0].vpp!).toBeLessThan(0.05);

    store.getState().setBufferSwitchRoute('VIN1');
    store.getState().updateScopeChannel(0, { coupling: 'DC' });
    store.getState().updateSigGen({ dcOffsetVolts: 0.0, amplitudeVpp: 4.0 });
    const fClip = store.getState().stepSimulation(0.016)!;
    expect(fClip.warnings.some((w) => w.code === 'BUFFER_RAIL_CLIPPING')).toBe(true);
    expect(fClip.measurements[0].vMin!).toBeGreaterThanOrEqual(-0.02);
    expect(fClip.measurements[0].vMax!).toBeCloseTo(2.0, 1);

    store.getState().disposeEngine();
  });

  it('AC-07, AC-08, AC-09, AC-10, AC-11 & AC-12: verifies DMM R_inductor, AM/FFT peaks, Fallback boot, Faults, Exam Tiers & 60 FPS Zero-Alloc Budget', async () => {
    // AC-09: Default boot selects TsFallbackEngine cleanly when compiled .wasm is absent
    const standalone = await createSimulationEngine();
    expect(standalone.backend).toBe('ts-fallback');
    standalone.dispose();

    const store = useWorkbenchStore;
    store.getState().resetExamProgress();
    await store.getState().initEngine();
    expect(store.getState().engineBackend).toBe('ts-fallback');

    // AC-07: Series RL hidden R_inductor measurement, ERR: LIVE guard, and Lagging phase with R+R_inductor
    store.getState().loadPreset('series-rl', 'build', { seed: 607 });
    const l1 = store.getState().placedComponents.find((c) => c.id === 'L1')!;
    const rInd = l1.state.seriesResistance;
    expect(rInd).toBeGreaterThanOrEqual(6);
    expect(rInd).toBeLessThanOrEqual(30);

    store.getState().snapDmmProbesToComponent('L1');
    store.getState().setDmmMode('OHM');
    store.getState().stepSimulation(0.12);
    expect(Number(store.getState().dmmReading.displayValue)).toBeCloseTo(rInd, 1);
    expect(store.getState().examTiers.tiers['tier-2-inductor-dmm'].completed).toBe(true);

    store.getState().loadPreset('series-rl', 'pre-wired', { seed: 607 });
    store.getState().snapDmmProbesToComponent('L1');
    store.getState().setDmmMode('OHM');
    const fRlLive = store.getState().stepSimulation(0.016)!;
    expect(store.getState().dmmReading.liveCircuitBlocked).toBe(true);
    expect(store.getState().dmmReading.displayValue).toBe('ERR: LIVE');

    // Compute exact expected Lagging phase using R + R_inductor
    const alignedRl = autoAlignZeroCrossings(fRlLive.ch1, fRlLive.ch2);
    const metricsRl = computeCursorMetrics(
      alignedRl.c1Div,
      alignedRl.c2Div,
      store.getState().scope.timePerDiv,
      0,
      fRlLive.ch1,
      fRlLive.ch2,
      10_000,
    );
    const expectedRlLag = (Math.atan2(2 * Math.PI * 10_000 * 3.3e-3, 220 + rInd) * 180) / Math.PI;
    expect(metricsRl.phaseRelation).toBe('Lagging');
    expect(Math.abs(metricsRl.phaseAbsDeg! - expectedRlLag)).toBeLessThan(1.0);

    // AC-08 & AC-11: AM synthesis + Low-Pass carrier attenuation + Math -> FFT f1/f2/f3 ±1 bin
    store.getState().loadPreset('am-lowpass', 'pre-wired', { seed: 608 });
    store.getState().updateScope({ mathOp: 'FFT', fftSource: 0, fftScale: 'dBV' });
    const fAmFirst = store.getState().stepSimulation(0.12)!;
    expect(fAmFirst.measurements[0].vpp!).toBeGreaterThan(5.85);
    expect(fAmFirst.measurements[0].vpp!).toBeLessThan(6.1);
    expect(fAmFirst.measurements[1].vpp! / fAmFirst.measurements[0].vpp!).toBeCloseTo(0.096, 1);
    expect(fAmFirst.fftBins.length).toBe(BUFFER_LAYOUT.FFT_BINS);
    expect(store.getState().examTiers.tiers['tier-5-am-fft'].completed).toBe(true);

    const binHz = fAmFirst.fftSpanHz / BUFFER_LAYOUT.FFT_BINS;
    const freqs = fAmFirst.fftPeaks.map((p) => p.frequencyHz).sort((a, b) => a - b);
    expect(Math.abs(freqs[0] - 49_000)).toBeLessThanOrEqual(binHz * 1.1);
    expect(Math.abs(freqs[1] - 50_000)).toBeLessThanOrEqual(binHz * 1.1);
    expect(Math.abs(freqs[2] - 51_000)).toBeLessThanOrEqual(binHz * 1.1);

    // AC-12 Performance & Zero-Alloc Audit: 120 frames across live E24 hot-reload + active FFT
    const getHeapUsed = () =>
      (
        globalThis as {
          process?: { memoryUsage?: () => { heapUsed: number } };
        }
      ).process?.memoryUsage?.().heapUsed ?? 0;

    const firstCh1Ref = fAmFirst.ch1;
    const firstFftRef = fAmFirst.fftBins;
    const rPresets = [100, 220, 330, 470, 1_000];
    const heapBefore = getHeapUsed();
    const tBenchStart = performance.now();

    for (let i = 0; i < 120; i++) {
      if (i % 20 === 0) {
        store.getState().hotReloadComponentParam('R1', 'resistance', rPresets[(i / 20) % rPresets.length]);
      }
      const frame = store.getState().stepSimulation(0.016)!;
      expect(frame.ch1).toBe(firstCh1Ref);
      expect(frame.fftBins).toBe(firstFftRef);
    }

    const totalBenchMs = performance.now() - tBenchStart;
    const avgFrameMs = totalBenchMs / 120;
    expect(avgFrameMs).toBeLessThan(16.67); // 60 FPS frame budget
    if (heapBefore > 0) {
      const heapDeltaMb = (getHeapUsed() - heapBefore) / (1024 * 1024);
      expect(heapDeltaMb).toBeLessThan(20);
    }
    expect(store.getState().examTiers.tiers['tier-1-power-buffer'].completed).toBe(true);

    // AC-10: Inject Fault + Verify Fix round-trip
    store.getState().loadPreset('series-rc', 'pre-wired', { seed: 610 });
    store.getState().injectRandomFault({ faultId: 'voffset-zero-clipping' });
    expect(store.getState().verifyActiveFault()!.fixed).toBe(false);
    store.getState().updateSigGen({ dcOffsetVolts: 4.0 });
    expect(store.getState().verifyActiveFault()!.fixed).toBe(true);
    expect(store.getState().faultsSolvedCount).toBe(1);

    store.getState().disposeEngine();
  });
});
