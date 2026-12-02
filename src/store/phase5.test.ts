import { describe, expect, it } from 'vitest';
import {
  autoAlignZeroCrossings,
  computeCursorMetrics,
} from '../components/instruments/scopeCursorMath';
import { EXAM_TIER_ORDER } from './examTiers';
import { ALL_FAULT_IDS } from './faults';
import { useWorkbenchStore } from './workbenchStore';

describe('Phase 5 Presets, Sandbox JSON, Guided Exam Tiers & Fault Simulator', () => {
  it('loads all 5 curriculum exam presets (Pre-Wired & Build) and matches AC/FFT/Transient physics', async () => {
    const store = useWorkbenchStore;
    store.getState().autoArrange();
    store.getState().resetExamProgress();
    await store.getState().initEngine({ forceFallback: true });

    // Preset 1: Series RC (Pre-Wired) at cutoff fc -> +45 deg Leading & 0.707 gain
    store.getState().loadPreset('series-rc', 'pre-wired', { seed: 42 });
    const fcRc = 1 / (2 * Math.PI * 1000 * 0.1e-6);
    store.getState().updateSigGen({ frequencyHz: fcRc });
    const fRc = store.getState().stepSimulation(0.016)!;
    expect(fRc.bufferPowerLedOn).toBe(true);
    expect(fRc.warnings).toHaveLength(0);
    expect(fRc.triggerStatus).toBe('TD');
    const rcRatio = fRc.measurements[1].vpp! / fRc.measurements[0].vpp!;
    expect(Math.abs(rcRatio - Math.SQRT1_2) / Math.SQRT1_2).toBeLessThan(0.01);

    // Preset 2: Series RL (Build from Scratch -> probe hidden R_inductor -> Pre-Wired Lagging)
    store.getState().loadPreset('series-rl', 'build', { seed: 99 });
    expect(store.getState().cables).toHaveLength(0);
    expect(store.getState().placedComponents.map((c) => c.id)).toContain('L1');
    const l1 = store.getState().placedComponents.find((c) => c.id === 'L1')!;
    const hiddenR = l1.state.seriesResistance;
    expect(hiddenR).toBeGreaterThanOrEqual(6);
    expect(hiddenR).toBeLessThanOrEqual(30);

    expect(store.getState().snapDmmProbesToComponent('L1')).toBe(true);
    store.getState().setDmmMode('OHM');
    store.getState().stepSimulation(0.016);
    expect(store.getState().dmmReading.liveCircuitBlocked).toBe(false);
    expect(Number(store.getState().dmmReading.displayValue)).toBeCloseTo(hiddenR, 1);

    store.getState().loadPreset('series-rl', 'pre-wired', { seed: 99 });
    const fRl = store.getState().stepSimulation(0.016)!;
    expect(fRl.warnings).toHaveLength(0);
    const alignedRl = autoAlignZeroCrossings(fRl.ch1, fRl.ch2);
    const metricsRl = computeCursorMetrics(
      alignedRl.c1Div,
      alignedRl.c2Div,
      store.getState().scope.timePerDiv,
      0,
      fRl.ch1,
      fRl.ch2,
      fRl.measurements[0].frequencyHz,
    );
    expect(metricsRl.phaseRelation).toBe('Lagging');

    // Preset 3: Series RLC Resonance (L1+L2 = 6.6 mH, C = 0.1 uF) -> phi ~ 0 deg
    store.getState().loadPreset('series-rlc', 'pre-wired', { seed: 123 });
    const f0 = 1 / (2 * Math.PI * Math.sqrt(6.6e-3 * 0.1e-6));
    store.getState().updateSigGen({ frequencyHz: f0 });
    const fRlc = store.getState().stepSimulation(0.016)!;
    expect(fRlc.warnings).toHaveLength(0);
    const alignedRlc = autoAlignZeroCrossings(fRlc.ch1, fRlc.ch2);
    const metricsRlc = computeCursorMetrics(
      alignedRlc.c1Div,
      alignedRlc.c2Div,
      store.getState().scope.timePerDiv,
      0,
      fRlc.ch1,
      fRlc.ch2,
      fRlc.measurements[0].frequencyHz,
    );
    expect(metricsRlc.phaseAbsDeg!).toBeLessThan(1.0);

    // Preset 4: AM Low-Pass Filter + Math -> FFT f1, f2, f3 peak verification
    store.getState().loadPreset('am-lowpass', 'pre-wired', { seed: 77 });
    store.getState().updateScope({ mathOp: 'FFT', fftSource: 0, fftScale: 'dBV' });
    const fAm = store.getState().stepSimulation(0.016)!;
    // 6.0 Vpp AM input attenuated by ~0.096x across 330 Ohm / 0.1 uF (~0.57 Vpp)
    expect(fAm.measurements[1].vpp!).toBeGreaterThan(0.45);
    expect(fAm.measurements[1].vpp!).toBeLessThan(0.65);
    expect(fAm.measurements[1].vpp! / fAm.measurements[0].vpp!).toBeLessThan(0.11);
    const peakFreqs = fAm.fftPeaks.map((p) => p.frequencyHz).sort((a, b) => a - b);
    expect(peakFreqs).toHaveLength(3);
    expect(Math.abs(peakFreqs[0] - 49_000)).toBeLessThan(400);
    expect(Math.abs(peakFreqs[1] - 50_000)).toBeLessThan(400);
    expect(Math.abs(peakFreqs[2] - 51_000)).toBeLessThan(400);

    // Preset 5: Pulse / Square-Wave Transient (RC, RL, RLC variants)
    for (const variant of ['rc', 'rl', 'rlc'] as const) {
      store.getState().loadPreset('pulse-transient', 'pre-wired', {
        seed: 55,
        pulseVariant: variant,
      });
      const fPulse = store.getState().stepSimulation(0.016)!;
      expect(fPulse.warnings).toHaveLength(0);
      expect(fPulse.triggerStatus).toBe('TD');
      expect(fPulse.measurements[0].vpp!).toBeGreaterThan(3.5);
      expect(fPulse.measurements[1].vpp!).toBeGreaterThan(1.0);
    }

    store.getState().disposeEngine();
  });

  it('supports Sandbox JSON export/import round-trip and validates corrupt JSON safely', async () => {
    const store = useWorkbenchStore;
    await store.getState().initEngine({ forceFallback: true });
    store.getState().loadPreset('series-rl', 'pre-wired', { seed: 202 });
    const prevCount = store.getState().cables.length;
    const prevL1 = store.getState().placedComponents.find((c) => c.id === 'L1')!.state
      .seriesResistance;

    const json = store.getState().exportCircuitJson();
    store.getState().loadSandbox();
    expect(store.getState().activeMode).toBe('sandbox');
    expect(store.getState().cables).toHaveLength(0);
    expect(store.getState().placedComponents).toHaveLength(0);

    const badRes = store.getState().importCircuitJson('{not-json');
    expect(badRes.ok).toBe(false);

    const okRes = store.getState().importCircuitJson(json);
    expect(okRes.ok).toBe(true);
    expect(store.getState().cables).toHaveLength(prevCount);
    expect(
      store.getState().placedComponents.find((c) => c.id === 'L1')!.state.seriesResistance,
    ).toBeCloseTo(prevL1, 6);

    store.getState().disposeEngine();
  });

  it('injects and verifies fixes across all 7 Fault Finding Simulator scenarios', async () => {
    const store = useWorkbenchStore;
    store.getState().resetExamProgress();
    await store.getState().initEngine({ forceFallback: true });

    for (const faultId of ALL_FAULT_IDS) {
      store.getState().loadPreset('series-rc', 'pre-wired', { seed: 300 });
      store.getState().injectRandomFault({ faultId, seed: 302 }); // seed % 3 === 2 exercises PSU cable removal too

      const session = store.getState().activeFault!;
      expect(session.faultId).toBe(faultId);
      store.getState().revealFaultHint();
      expect(store.getState().activeFault!.hintRevealed).toBe(true);

      // Should fail verification while broken
      const failRes = store.getState().verifyActiveFault()!;
      expect(failRes.fixed).toBe(false);

      // Apply appropriate physical repair
      if (faultId === 'buffer-power-off') {
        store.getState().updatePsu({ powerOn: true, voltageSet: 15.0 });
        const hasPosCable = store
          .getState()
          .cables.some(
            (c) =>
              (c.from.instanceId === 'psu-1' && c.from.portId === 'psu-pos') ||
              (c.to.instanceId === 'psu-1' && c.to.portId === 'psu-pos'),
          );
        if (!hasPosCable) {
          store.getState().startCable({ instanceId: 'psu-1', portId: 'psu-pos' }, 0, 0);
          store.getState().completeCable({ instanceId: 'buffer-1', portId: 'buf-pos' });
        }
      } else if (faultId === 'floating-gnd-clip') {
        store.getState().startCable({ instanceId: 'scope-1', portId: 'ch1-gnd' }, 0, 0);
        store.getState().completeCable({ instanceId: 'breadboard-1', portId: 'bb-rail-top-neg-10' });
        store.getState().startCable({ instanceId: 'scope-1', portId: 'ch2-gnd' }, 0, 0);
        store.getState().completeCable({ instanceId: 'breadboard-1', portId: 'bb-rail-top-neg-22' });
      } else if (faultId === 'wrong-vin-switch') {
        store.getState().setBufferSwitchRoute('VIN1');
      } else if (faultId === 'voffset-zero-clipping') {
        store.getState().updateSigGen({ dcOffsetVolts: 4.0 });
      } else if (faultId === 'common-ground-short') {
        const ch2GndCable = store
          .getState()
          .cables.find((c) => c.from.portId === 'ch2-gnd' || c.to.portId === 'ch2-gnd')!;
        store.getState().removeCable(ch2GndCable.id);
        store.getState().startCable({ instanceId: 'scope-1', portId: 'ch2-gnd' }, 0, 0);
        store.getState().completeCable({ instanceId: 'breadboard-1', portId: 'bb-rail-top-neg-22' });
      } else if (faultId === 'open-breadboard-pin') {
        const targetId = session.targetComponentId!;
        const comp = store.getState().placedComponents.find((c) => c.id === targetId)!;
        store.getState().movePlacedComponentPins(targetId, 'bb-c-10', comp.pinB);
      } else if (faultId === 'scope-misconfig') {
        store.getState().updateScopeChannel(1, { coupling: 'AC' });
        store.getState().updateScope({ triggerLevelVolts: 0, triggerMode: 'auto' });
      }

      const passRes = store.getState().verifyActiveFault()!;
      expect(passRes.fixed).toBe(true);
      expect(store.getState().activeFault).toBeNull();
    }

    expect(store.getState().faultsSolvedCount).toBe(ALL_FAULT_IDS.length);

    // Dismissing an active fault (X button) must restore pre-fault state cleanly
    for (const faultId of ['scope-misconfig', 'floating-gnd-clip', 'open-breadboard-pin'] as const) {
      store.getState().loadPreset('series-rc', 'pre-wired', { seed: 311 });
      const beforeCables = store.getState().cables.length;
      const beforePinA = store.getState().placedComponents[0].pinA;
      const beforeTrig = store.getState().scope.triggerLevelVolts;
      const beforeCh2Coupling = store.getState().scope.channels[1].coupling;

      store.getState().injectRandomFault({ faultId, seed: 312 });
      expect(store.getState().activeFault?.faultId).toBe(faultId);

      store.getState().clearFaultSession();
      expect(store.getState().activeFault).toBeNull();
      expect(store.getState().preFaultSnapshot).toBeNull();
      expect(store.getState().cables).toHaveLength(beforeCables);
      expect(store.getState().placedComponents[0].pinA).toBe(beforePinA);
      expect(store.getState().scope.triggerLevelVolts).toBe(beforeTrig);
      expect(store.getState().scope.channels[1].coupling).toBe(beforeCh2Coupling);
      expect(store.getState().latestFrame?.warnings ?? []).toHaveLength(0);
    }

    store.getState().disposeEngine();
  });

  it('auto-validates and latches all 6 Guided Exam Tiers from live telemetry', async () => {
    const store = useWorkbenchStore;
    store.getState().resetExamProgress();
    await store.getState().initEngine({ forceFallback: true });

    // Tier 1 + Tier 3: Series RC at cutoff with cursors + 1.1s runtime
    store.getState().loadPreset('series-rc', 'pre-wired', { seed: 41 });
    const fc = 1 / (2 * Math.PI * 1000 * 0.1e-6);
    store.getState().updateSigGen({ frequencyHz: fc });
    for (let i = 0; i < 12; i++) {
      store.getState().stepSimulation(0.1);
    }
    const fRc = store.getState().latestFrame!;
    const alignRc = autoAlignZeroCrossings(fRc.ch1, fRc.ch2);
    store.getState().updateScopeCursors({
      enabled: true,
      c1Div: alignRc.c1Div,
      c2Div: alignRc.c2Div,
      sourceA: 0,
      sourceB: 1,
    });
    store.getState().evaluateExamTiersNow(0);
    expect(store.getState().examTiers.tiers['tier-1-power-buffer'].completed).toBe(true);
    expect(store.getState().examTiers.tiers['tier-3-cutoff-phase'].completed).toBe(true);

    // Tier 2: Pre-lab RL inductor check with DMM OHM mode
    store.getState().loadPreset('series-rl', 'build', { seed: 88 });
    store.getState().snapDmmProbesToComponent('L1');
    store.getState().setDmmMode('OHM');
    store.getState().stepSimulation(0.12);
    expect(store.getState().examTiers.tiers['tier-2-inductor-dmm'].completed).toBe(true);

    // Tier 4: Series RLC Resonance
    store.getState().loadPreset('series-rlc', 'pre-wired', { seed: 89 });
    const f0 = 1 / (2 * Math.PI * Math.sqrt(6.6e-3 * 0.1e-6));
    store.getState().updateSigGen({ frequencyHz: f0 });
    const fRlc = store.getState().stepSimulation(0.12)!;
    const alignRlc = autoAlignZeroCrossings(fRlc.ch1, fRlc.ch2);
    store.getState().updateScopeCursors({
      enabled: true,
      c1Div: alignRlc.c1Div,
      c2Div: alignRlc.c2Div,
      sourceA: 0,
      sourceB: 1,
    });
    store.getState().evaluateExamTiersNow(0);
    expect(store.getState().examTiers.tiers['tier-4-rlc-resonance'].completed).toBe(true);

    // Tier 5: AM Low-Pass + Math -> FFT peak detection
    store.getState().loadPreset('am-lowpass', 'pre-wired', { seed: 91 });
    store.getState().updateScope({ mathOp: 'FFT', fftSource: 0, fftScale: 'dBV' });
    store.getState().stepSimulation(0.12);
    expect(store.getState().examTiers.tiers['tier-5-am-fft'].completed).toBe(true);

    // Tier 6: Solve 3 randomized faults
    for (const faultId of ['wrong-vin-switch', 'voffset-zero-clipping', 'scope-misconfig'] as const) {
      store.getState().loadPreset('series-rc', 'pre-wired', { seed: 500 + faultId.length });
      store.getState().injectRandomFault({ faultId });
      if (faultId === 'wrong-vin-switch') {
        store.getState().setBufferSwitchRoute('VIN1');
      } else if (faultId === 'voffset-zero-clipping') {
        store.getState().updateSigGen({ dcOffsetVolts: 4.0 });
      } else {
        store.getState().updateScopeChannel(1, { coupling: 'AC' });
        store.getState().updateScope({ triggerLevelVolts: 0, triggerMode: 'auto' });
      }
      expect(store.getState().verifyActiveFault()!.fixed).toBe(true);
    }

    // All 6 Guided Exam Tiers must be completed and latched!
    for (const id of EXAM_TIER_ORDER) {
      expect(store.getState().examTiers.tiers[id].completed).toBe(true);
    }

    store.getState().disposeEngine();
  });
});
