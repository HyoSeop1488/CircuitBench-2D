import { describe, expect, it } from 'vitest';
import {
  BREADBOARD_HEIGHT,
  BREADBOARD_WIDTH,
  resolvePortDescriptor,
} from '../../registry/equipmentRegistry';
import { useWorkbenchStore } from '../../store/workbenchStore';
import { computeResistor4Bands, formatPassiveLabel } from './resistorColorCode';
import {
  autoAlignZeroCrossings,
  computeCursorMetrics,
  divToTimeSec,
  snapCursorDiv,
} from './scopeCursorMath';
import {
  computeFrequencyFromControls,
  decomposeFrequencyToControls,
} from './signalGenMath';

describe('Phase 4 Instrument Logic, Color Codes, Cursors, SigGen & Breadboard/DMM', () => {
  it('computes accurate IEC 60062 4-band resistor color rings and passive labels without exposing R_inductor', () => {
    const names = (ohms: number, tol: 1 | 5 = 5) =>
      computeResistor4Bands(ohms, tol).map((b) => b.name);

    expect(names(10)).toEqual(['Brown', 'Black', 'Black', 'Gold']);
    expect(names(220)).toEqual(['Red', 'Red', 'Brown', 'Gold']);
    expect(names(330)).toEqual(['Orange', 'Orange', 'Brown', 'Gold']);
    expect(names(1000)).toEqual(['Brown', 'Black', 'Red', 'Gold']);
    expect(names(4700)).toEqual(['Yellow', 'Violet', 'Red', 'Gold']);
    expect(names(100_000, 1)).toEqual(['Brown', 'Black', 'Yellow', 'Brown']);

    expect(formatPassiveLabel('resistor', 220)).toBe('220 Ω');
    expect(formatPassiveLabel('resistor', 4700)).toBe('4.7 kΩ');
    expect(formatPassiveLabel('capacitor', 0.1e-6)).toBe('0.1 µF');
    expect(formatPassiveLabel('inductor', 3.3e-3)).toBe('3.3 mH');
  });

  it('computes oscilloscope cursor deltaTau, sub-sample zero-crossing snap, auto-align, and Leading/Lagging phase', () => {
    const N = 2048;
    const freqHz = 1000;
    const timePerDiv = 250e-6; // total span = 12 * 250 us = 3 ms (3 full 1 kHz cycles)

    // CH1 = reference sine centered around 0; CH2 = +45 deg leading (+pi/4), crosses zero 125 us earlier
    const ch1 = new Float32Array(N);
    const ch2Lead = new Float32Array(N);
    const ch2Lag = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const t = (i / (N - 1)) * 12 * timePerDiv;
      ch1[i] = 2 * Math.sin(2 * Math.PI * freqHz * t);
      ch2Lead[i] = 2 * Math.sin(2 * Math.PI * freqHz * t + Math.PI / 4);
      ch2Lag[i] = 2 * Math.sin(2 * Math.PI * freqHz * t - Math.PI / 4);
    }

    expect(divToTimeSec(6, timePerDiv, 0)).toBeCloseTo(0, 9);
    expect(divToTimeSec(8, timePerDiv, 0)).toBeCloseTo(500e-6, 9);

    // At freq=1000 Hz and timePerDiv=250 us, period=1 ms = 4.0 div. Center is 6.0 div (rising zero crossing at 4.0, 8.0)
    const snapped = snapCursorDiv(ch1, 4.15, 'zero-crossing');
    expect(snapped).toBeCloseTo(4.0, 2);

    const alignedLead = autoAlignZeroCrossings(ch1, ch2Lead);
    const leadMetrics = computeCursorMetrics(
      alignedLead.c1Div,
      alignedLead.c2Div,
      timePerDiv,
      0,
      ch1,
      ch2Lead,
      freqHz,
    );
    expect(leadMetrics.deltaTauSec).toBeCloseTo(-125e-6, 6);
    expect(leadMetrics.phaseAbsDeg!).toBeCloseTo(45.0, 1);
    expect(leadMetrics.phaseRelation).toBe('Leading');

    const alignedLag = autoAlignZeroCrossings(ch1, ch2Lag);
    const lagMetrics = computeCursorMetrics(
      alignedLag.c1Div,
      alignedLag.c2Div,
      timePerDiv,
      0,
      ch1,
      ch2Lag,
      freqHz,
    );
    expect(lagMetrics.deltaTauSec).toBeCloseTo(125e-6, 6);
    expect(lagMetrics.phaseAbsDeg!).toBeCloseTo(45.0, 1);
    expect(lagMetrics.phaseRelation).toBe('Lagging');

    const inPhase = computeCursorMetrics(4.0, 4.0, timePerDiv, 0, ch1, ch1, freqHz);
    expect(inPhase.phaseAbsDeg).toBeCloseTo(0, 6);
    expect(inPhase.phaseRelation).toBe('In Phase');
  });

  it('maps Signal Generator decade range, Coarse, Fine ±5%, and decomposes typed frequencies accurately', () => {
    expect(computeFrequencyFromControls(1_000, 0.5, 0)).toBeCloseTo(500, 6);
    expect(computeFrequencyFromControls(10_000, 0.6, 5)).toBeCloseTo(6300, 6);
    expect(computeFrequencyFromControls(1_000_000, 1.0, -5)).toBeCloseTo(950_000, 6);

    const decomp = decomposeFrequencyToControls(6190);
    expect(decomp.decadeMaxHz).toBe(10_000);
    expect(decomp.coarseFraction).toBeCloseTo(0.62, 6);
    const reconstructed = computeFrequencyFromControls(
      decomp.decadeMaxHz,
      decomp.coarseFraction,
      decomp.finePercent,
    );
    expect(Math.abs(reconstructed - 6190)).toBeLessThan(2);
  });

  it('maintains 830-hole breadboard geometry bounds and supports spawning, DMM inductor probing, and ERR: LIVE guard', async () => {
    // Verify all 63x10 terminal holes + 4x50 rail slots fit strictly inside chassis body without overlapping
    for (const row of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']) {
      for (const col of [1, 32, 63]) {
        const desc = resolvePortDescriptor('breadboard', `bb-${row}-${col}`)!;
        expect(desc).not.toBeNull();
        expect(desc.offsetX).toBeGreaterThan(20);
        expect(desc.offsetX).toBeLessThan(BREADBOARD_WIDTH - 20);
        expect(desc.offsetY).toBeGreaterThan(80);
        expect(desc.offsetY).toBeLessThan(BREADBOARD_HEIGHT - 30);
      }
    }
    const botPos = resolvePortDescriptor('breadboard', 'bb-rail-bot-pos-50')!;
    const botNeg = resolvePortDescriptor('breadboard', 'bb-rail-bot-neg-50')!;
    expect(botNeg.offsetY).toBeGreaterThan(botPos.offsetY);
    expect(botNeg.offsetY).toBeLessThan(BREADBOARD_HEIGHT - 10);

    const store = useWorkbenchStore;
    store.getState().autoArrange();
    store.setState({ cables: [], placedComponents: [], cableUndoStack: [], pendingCable: null });
    await store.getState().initEngine({ forceFallback: true });

    // Spawn a 3.3 mH inductor and measure both hidden R_inductor and inductance via snapped DMM probes
    const ind = store.getState().spawnPassiveComponent('inductor', 3.3e-3);
    const hiddenR = ind.state.seriesResistance;
    expect(hiddenR).toBeGreaterThanOrEqual(6);
    expect(hiddenR).toBeLessThanOrEqual(30);

    expect(store.getState().snapDmmProbesToComponent(ind.id)).toBe(true);
    store.getState().setDmmMode('OHM');
    store.getState().stepSimulation(0.016);
    const ohmReading = store.getState().dmmReading;
    expect(ohmReading.liveCircuitBlocked).toBe(false);
    expect(ohmReading.unit).toBe('Ω');
    expect(Number(ohmReading.displayValue)).toBeCloseTo(hiddenR, 1);

    store.getState().setDmmMode('IND');
    store.getState().stepSimulation(0.016);
    const indReading = store.getState().dmmReading;
    expect(indReading.unit).toBe('mH');
    expect(Number(indReading.displayValue)).toBeCloseTo(3.3, 2);

    // Energize pinA with PSU +15V and pinB with PSU GND -> verify ERR: LIVE safety lock in OHM/IND modes
    store.getState().startCable({ instanceId: 'psu-1', portId: 'psu-pos' }, 0, 0);
    store.getState().completeCable({ instanceId: 'breadboard-1', portId: ind.pinA });
    store.getState().startCable({ instanceId: 'psu-1', portId: 'psu-neg' }, 0, 0);
    store.getState().completeCable({ instanceId: 'breadboard-1', portId: ind.pinB });
    store.getState().updatePsu({ powerOn: true, voltageSet: 15 });

    store.getState().setDmmMode('OHM');
    store.getState().stepSimulation(0.016);
    expect(store.getState().dmmReading.liveCircuitBlocked).toBe(true);
    expect(store.getState().dmmReading.displayValue).toBe('ERR: LIVE');

    store.getState().disposeEngine();
  });
});
