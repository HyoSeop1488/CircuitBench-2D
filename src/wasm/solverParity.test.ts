import { describe, expect, it } from 'vitest';
import {
  BUFFER_LAYOUT,
  BufferBoardConfig,
  createSimulationEngine,
  generateInductorResistance,
  OscilloscopeConfig,
  PowerSupplyConfig,
  SignalGenConfig,
} from './engineBridge';

function makeScope(overrides?: Partial<OscilloscopeConfig>): OscilloscopeConfig {
  return {
    timePerDiv: 500e-6,
    horizontalOffsetSec: 0,
    channels: [
      {
        enabled: true,
        voltsPerDiv: 2,
        verticalOffsetDiv: 0,
        coupling: 'AC',
        probeAttenuation: 1,
        inverted: false,
      },
      {
        enabled: true,
        voltsPerDiv: 2,
        verticalOffsetDiv: 0,
        coupling: 'AC',
        probeAttenuation: 1,
        inverted: false,
      },
      {
        enabled: false,
        voltsPerDiv: 2,
        verticalOffsetDiv: 0,
        coupling: 'DC',
        probeAttenuation: 1,
        inverted: false,
      },
      {
        enabled: false,
        voltsPerDiv: 2,
        verticalOffsetDiv: 0,
        coupling: 'DC',
        probeAttenuation: 1,
        inverted: false,
      },
    ],
    triggerSource: 0,
    triggerSlope: 'rising',
    triggerLevelVolts: 0,
    triggerMode: 'auto',
    acquisition: 'RUN',
    mathOp: 'OFF',
    mathVoltsPerDiv: 2,
    mathOffsetDiv: 0,
    fftSource: 0,
    fftScale: 'dBV',
    ...overrides,
  };
}

function makeSigGen(overrides?: Partial<SignalGenConfig>): SignalGenConfig {
  return {
    outputEnabled: true,
    waveform: 'sine',
    frequencyHz: 1000,
    amplitudeVpp: 4,
    dcOffsetVolts: 4,
    amModIndex: 0.5,
    amModFreqHz: 1000,
    outputImpedanceOhms: 0.1,
    ...overrides,
  };
}

function makePsu(overrides?: Partial<PowerSupplyConfig>): PowerSupplyConfig {
  return {
    powerOn: true,
    voltageSet: 15,
    currentLimitAmps: 0.5,
    ...overrides,
  };
}

function makeBuffer(overrides?: Partial<BufferBoardConfig>): BufferBoardConfig {
  return {
    switchRoute: 'VIN1',
    vccNodeId: null,
    gndNodeId: null,
    signalInNodeId: null,
    vout1NodeId: null,
    vout2NodeId: null,
    ...overrides,
  };
}

function findRisingCrossings(samples: Float32Array): number[] {
  let vMax = -Infinity;
  let vMin = Infinity;
  for (let i = 0; i < samples.length; i++) {
    if (samples[i] > vMax) vMax = samples[i];
    if (samples[i] < vMin) vMin = samples[i];
  }
  const vpp = vMax - vMin;
  if (vpp < 0.005) return [];
  const mid = 0.5 * (vMax + vMin);
  const hyst = 0.05 * vpp;
  const crossings: number[] = [];
  let armed = false;
  for (let i = 1; i < samples.length; i++) {
    const prev = samples[i - 1];
    const curr = samples[i];
    if (curr <= mid - hyst) {
      armed = true;
    } else if (armed && prev < mid && curr >= mid) {
      const denom = curr - prev;
      const alpha = Math.abs(denom) > 1e-12 ? Math.min(1, Math.max(0, (mid - prev) / denom)) : 0;
      crossings.push(i - 1 + alpha);
      armed = false;
    }
  }
  return crossings;
}

function measurePhaseShiftDeg(
  ch1: Float32Array,
  ch2: Float32Array,
  dt: number,
  freqHz: number,
): { deg: number; label: 'Leading' | 'Lagging' | 'In Phase' } {
  const c1 = findRisingCrossings(ch1);
  const c2 = findRisingCrossings(ch2);
  const periodSamples = 1 / (freqHz * dt);
  let sumSin = 0;
  let sumCos = 0;
  for (const t1 of c1) {
    let bestDiff = Infinity;
    for (const t2 of c2) {
      let diff = t1 - t2;
      while (diff > 0.5 * periodSamples) diff -= periodSamples;
      while (diff < -0.5 * periodSamples) diff += periodSamples;
      if (Math.abs(diff) < Math.abs(bestDiff)) bestDiff = diff;
    }
    if (Number.isFinite(bestDiff)) {
      const rad = 2 * Math.PI * (bestDiff / periodSamples);
      sumSin += Math.sin(rad);
      sumCos += Math.cos(rad);
    }
  }
  const deg = (Math.atan2(sumSin, sumCos) * 180) / Math.PI;
  const label = deg > 0.25 ? 'Leading' : deg < -0.25 ? 'Lagging' : 'In Phase';
  return { deg, label };
}

describe('Phase 2 Physics, Scope DSP, FFT & Rust↔TS Parity', () => {
  it('Preset 1: Series RC cut-off gain, +45 deg Leading phase, MATH (CH1-CH2), and differential VAC', async () => {
    const engine = await createSimulationEngine({ forceFallback: true });
    const r = 1000;
    const c = 0.1e-6;
    const fc = 1 / (2 * Math.PI * r * c);

    engine.updateNetlist(
      JSON.stringify({
        wires: [],
        groundNodes: [0],
        sigGenOutNode: 1,
        components: [
          { id: 'C1', kind: 'capacitor', nodeA: 1, nodeB: 2, value: c },
          { id: 'R1', kind: 'resistor', nodeA: 2, nodeB: 0, value: r },
        ],
        scopeProbes: [
          { channel: 0, signalNode: 1, groundNode: 0 },
          { channel: 1, signalNode: 2, groundNode: 0 },
        ],
      }),
    );

    const scope = makeScope({ timePerDiv: 200e-6, mathOp: 'CH1_MINUS_CH2' });
    const frame = engine.stepAndCapture(
      0.016,
      scope,
      makeSigGen({ frequencyHz: fc }),
      makePsu(),
      makeBuffer(),
    );

    expect(frame.triggerStatus).toBe('TD');
    const vpp1 = frame.measurements[0].vpp!;
    const vpp2 = frame.measurements[1].vpp!;
    expect(Math.abs(vpp2 / vpp1 - Math.SQRT1_2) / Math.SQRT1_2).toBeLessThan(0.005);

    const dtDisp = (12 * scope.timePerDiv) / BUFFER_LAYOUT.SAMPLES_PER_CHANNEL;
    const phase = measurePhaseShiftDeg(frame.ch1, frame.ch2, dtDisp, fc);
    expect(phase.label).toBe('Leading');
    expect(Math.abs(phase.deg - 45.0)).toBeLessThan(0.5);

    // Differential VAC across C1 equals V_in,rms / sqrt(2) = 1.000 V
    const vcRead = engine.probeMultimeter('VAC', 1, 2);
    const vcVal = parseFloat(vcRead.displayValue);
    const vcRms = vcRead.unit === 'mV' ? vcVal * 1e-3 : vcVal;
    expect(Math.abs(vcRms - 1.0)).toBeLessThan(0.005);

    // MATH (CH1 - CH2) equals V_C
    let mathMin = Infinity;
    let mathMax = -Infinity;
    for (let i = 0; i < frame.math.length; i++) {
      if (frame.math[i] < mathMin) mathMin = frame.math[i];
      if (frame.math[i] > mathMax) mathMax = frame.math[i];
    }
    expect(Math.abs(mathMax - mathMin - vpp2)).toBeLessThan(0.03);
    engine.dispose();
  });

  it('Preset 2: Series RL hidden R_inductor probing, ERR: LIVE, and Lagging phase accuracy', async () => {
    const rInd = generateInductorResistance(42);
    expect(rInd).toBeGreaterThanOrEqual(6);
    expect(rInd).toBeLessThanOrEqual(30);

    const engine = await createSimulationEngine({ forceFallback: true });
    const rSense = 220;
    const lVal = 3.3e-3;
    const fTest = 10_000;
    const omega = 2 * Math.PI * fTest;

    engine.updateNetlist(
      JSON.stringify({
        wires: [],
        groundNodes: [0],
        sigGenOutNode: 1,
        components: [
          { id: 'L1', kind: 'inductor', nodeA: 1, nodeB: 2, value: lVal, seriesResistance: rInd },
          { id: 'R1', kind: 'resistor', nodeA: 2, nodeB: 0, value: rSense },
        ],
        scopeProbes: [
          { channel: 0, signalNode: 1, groundNode: 0 },
          { channel: 1, signalNode: 2, groundNode: 0 },
        ],
      }),
    );

    const scope = makeScope({ timePerDiv: 20e-6 });
    engine.stepAndCapture(
      0.016,
      scope,
      makeSigGen({ outputEnabled: false }),
      makePsu({ powerOn: false }),
      makeBuffer(),
    );

    const ohm = engine.probeMultimeter('OHM', 1, 2);
    expect(ohm.liveCircuitBlocked).toBe(false);
    expect(Math.abs(parseFloat(ohm.displayValue) - rInd)).toBeLessThan(0.05);

    const ind = engine.probeMultimeter('IND', 1, 2);
    expect(ind.unit).toBe('mH');
    expect(Math.abs(parseFloat(ind.displayValue) - 3.3)).toBeLessThan(0.05);

    const frame = engine.stepAndCapture(
      0.016,
      scope,
      makeSigGen({ frequencyHz: fTest }),
      makePsu({ powerOn: false }),
      makeBuffer(),
    );
    const liveErr = engine.probeMultimeter('OHM', 1, 2);
    expect(liveErr.liveCircuitBlocked).toBe(true);
    expect(liveErr.displayValue).toBe('ERR: LIVE');

    const rTot = rSense + rInd;
    const expectedRatio = rSense / Math.hypot(rTot, omega * lVal);
    const actualRatio = frame.measurements[1].vpp! / frame.measurements[0].vpp!;
    expect(Math.abs(actualRatio - expectedRatio) / expectedRatio).toBeLessThan(0.005);

    const dtDisp = (12 * scope.timePerDiv) / BUFFER_LAYOUT.SAMPLES_PER_CHANNEL;
    const phase = measurePhaseShiftDeg(frame.ch1, frame.ch2, dtDisp, fTest);
    const expectedLag = (-Math.atan2(omega * lVal, rTot) * 180) / Math.PI;
    expect(phase.label).toBe('Lagging');
    expect(Math.abs(phase.deg - expectedLag)).toBeLessThan(0.5);
    engine.dispose();
  });

  it('Preset 3: Series RLC resonance (phi = 0 deg) and capacitive-to-inductive phase inversion', async () => {
    const engine = await createSimulationEngine({ forceFallback: true });
    const rSense = 220;
    const lEach = 3.3e-3;
    const rIndEach = 8.0;
    const cVal = 0.1e-6;
    const f0 = 1 / (2 * Math.PI * Math.sqrt(2 * lEach * cVal));

    engine.updateNetlist(
      JSON.stringify({
        wires: [],
        groundNodes: [0],
        sigGenOutNode: 1,
        components: [
          { id: 'L1', kind: 'inductor', nodeA: 1, nodeB: 2, value: lEach, seriesResistance: rIndEach },
          { id: 'L2', kind: 'inductor', nodeA: 2, nodeB: 3, value: lEach, seriesResistance: rIndEach },
          { id: 'C1', kind: 'capacitor', nodeA: 3, nodeB: 4, value: cVal },
          { id: 'R1', kind: 'resistor', nodeA: 4, nodeB: 0, value: rSense },
        ],
        scopeProbes: [
          { channel: 0, signalNode: 1, groundNode: 0 },
          { channel: 1, signalNode: 4, groundNode: 0 },
        ],
      }),
    );

    const scopeRes = makeScope({ timePerDiv: 50e-6 });
    const fRes = engine.stepAndCapture(
      0.016,
      scopeRes,
      makeSigGen({ frequencyHz: f0, dcOffsetVolts: 5 }),
      makePsu(),
      makeBuffer(),
    );
    const dtRes = (12 * scopeRes.timePerDiv) / BUFFER_LAYOUT.SAMPLES_PER_CHANNEL;
    const pRes = measurePhaseShiftDeg(fRes.ch1, fRes.ch2, dtRes, f0);
    expect(Math.abs(pRes.deg)).toBeLessThan(0.5);
    const expectedRatio = rSense / (rSense + 2 * rIndEach);
    const actualRatio = fRes.measurements[1].vpp! / fRes.measurements[0].vpp!;
    expect(Math.abs(actualRatio - expectedRatio) / expectedRatio).toBeLessThan(0.005);

    const scopeLow = makeScope({ timePerDiv: 100e-6 });
    const fLow = engine.stepAndCapture(
      0.016,
      scopeLow,
      makeSigGen({ frequencyHz: 3000, dcOffsetVolts: 5 }),
      makePsu(),
      makeBuffer(),
    );
    expect(
      measurePhaseShiftDeg(
        fLow.ch1,
        fLow.ch2,
        (12 * scopeLow.timePerDiv) / BUFFER_LAYOUT.SAMPLES_PER_CHANNEL,
        3000,
      ).label,
    ).toBe('Leading');

    const scopeHigh = makeScope({ timePerDiv: 20e-6 });
    const fHigh = engine.stepAndCapture(
      0.016,
      scopeHigh,
      makeSigGen({ frequencyHz: 12_000, dcOffsetVolts: 5 }),
      makePsu(),
      makeBuffer(),
    );
    expect(
      measurePhaseShiftDeg(
        fHigh.ch1,
        fHigh.ch2,
        (12 * scopeHigh.timePerDiv) / BUFFER_LAYOUT.SAMPLES_PER_CHANNEL,
        12_000,
      ).label,
    ).toBe('Lagging');
    engine.dispose();
  });

  it('Preset 4: AM Low-Pass Filter, Math -> FFT dBV/Vrms accuracy & AM envelope Autoset', async () => {
    const engine = await createSimulationEngine({ forceFallback: true });
    engine.updateNetlist(
      JSON.stringify({
        wires: [],
        groundNodes: [0],
        sigGenOutNode: 1,
        components: [
          { id: 'R1', kind: 'resistor', nodeA: 1, nodeB: 2, value: 330 },
          { id: 'C1', kind: 'capacitor', nodeA: 2, nodeB: 0, value: 0.1e-6 },
        ],
        scopeProbes: [
          { channel: 0, signalNode: 1, groundNode: 0 },
          { channel: 1, signalNode: 2, groundNode: 0 },
        ],
      }),
    );

    const sigGen = makeSigGen({
      waveform: 'am',
      frequencyHz: 50_000,
      amModFreqHz: 1000,
      amModIndex: 0.5,
      dcOffsetVolts: 5,
    });
    const scopeDbv = makeScope({ timePerDiv: 500e-6, mathOp: 'FFT', fftSource: 0, fftScale: 'dBV' });
    const fDbv = engine.stepAndCapture(0.016, scopeDbv, sigGen, makePsu(), makeBuffer());
    expect(fDbv.fftPeaks.map((p) => p.label)).toEqual(['f1', 'f2', 'f3']);
    expect(Math.abs(fDbv.fftPeaks[1].magnitude - 3.01)).toBeLessThan(0.25);
    expect(fDbv.measurements[1].vpp! / fDbv.measurements[0].vpp!).toBeLessThan(0.15);

    const scopeVrms = makeScope({
      timePerDiv: 500e-6,
      mathOp: 'FFT',
      fftSource: 0,
      fftScale: 'Vrms',
    });
    const fVrms = engine.stepAndCapture(0.016, scopeVrms, sigGen, makePsu(), makeBuffer());
    expect(Math.abs(fVrms.fftPeaks[1].magnitude - Math.SQRT2)).toBeLessThan(0.04);

    const autoPatch = engine.runAutoset(scopeDbv, sigGen, makePsu(), makeBuffer());
    const envCycles = 12 * autoPatch.timePerDiv! * sigGen.amModFreqHz;
    expect(envCycles).toBeGreaterThanOrEqual(2);
    expect(envCycles).toBeLessThanOrEqual(4);
    engine.dispose();
  });

  it('Preset 5: Pulse Transient RK4 vs MNA parity and analytical 63.2% RC step rise', async () => {
    const rk4Eng = await createSimulationEngine({ forceFallback: true });
    const mnaEng = await createSimulationEngine({ forceFallback: true });
    const r = 1000;
    const c = 0.2e-6;

    rk4Eng.updateNetlist(
      JSON.stringify({
        wires: [],
        groundNodes: [0],
        sigGenOutNode: 1,
        components: [
          { id: 'R1', kind: 'resistor', nodeA: 1, nodeB: 2, value: r },
          { id: 'C1', kind: 'capacitor', nodeA: 2, nodeB: 0, value: c },
        ],
        scopeProbes: [
          { channel: 0, signalNode: 1, groundNode: 0 },
          { channel: 1, signalNode: 2, groundNode: 0 },
        ],
      }),
    );

    mnaEng.updateNetlist(
      JSON.stringify({
        wires: [],
        groundNodes: [0],
        sigGenOutNode: 1,
        components: [
          { id: 'R1', kind: 'resistor', nodeA: 1, nodeB: 2, value: r },
          { id: 'C1', kind: 'capacitor', nodeA: 2, nodeB: 0, value: c },
          { id: 'Rbleed', kind: 'resistor', nodeA: 2, nodeB: 0, value: 1e8 },
        ],
        scopeProbes: [
          { channel: 0, signalNode: 1, groundNode: 0 },
          { channel: 1, signalNode: 2, groundNode: 0 },
        ],
      }),
    );

    const scope = makeScope({
      timePerDiv: 500e-6,
      triggerLevelVolts: 4.0,
      channels: [
        {
          enabled: true,
          voltsPerDiv: 2,
          verticalOffsetDiv: 0,
          coupling: 'DC',
          probeAttenuation: 1,
          inverted: false,
        },
        {
          enabled: true,
          voltsPerDiv: 2,
          verticalOffsetDiv: 0,
          coupling: 'DC',
          probeAttenuation: 1,
          inverted: false,
        },
        {
          enabled: false,
          voltsPerDiv: 2,
          verticalOffsetDiv: 0,
          coupling: 'DC',
          probeAttenuation: 1,
          inverted: false,
        },
        {
          enabled: false,
          voltsPerDiv: 2,
          verticalOffsetDiv: 0,
          coupling: 'DC',
          probeAttenuation: 1,
          inverted: false,
        },
      ],
    });
    const sigGen = makeSigGen({ waveform: 'square', frequencyHz: 500, amplitudeVpp: 4, dcOffsetVolts: 4 });

    const fRk4 = rk4Eng.stepAndCapture(0, scope, sigGen, makePsu(), makeBuffer());
    const fMna = mnaEng.stepAndCapture(0, scope, sigGen, makePsu(), makeBuffer());

    expect(fRk4.triggerStatus).toBe('TD');
    expect(fMna.triggerStatus).toBe('TD');
    const rmsRk4 = fRk4.measurements[1].vRms!;
    const rmsMna = fMna.measurements[1].vRms!;
    expect(Math.abs(rmsRk4 - rmsMna) / rmsRk4).toBeLessThan(0.005);

    const dtDisp = (12 * scope.timePerDiv) / BUFFER_LAYOUT.SAMPLES_PER_CHANNEL;
    const tauSamples = Math.round((r * c) / dtDisp);
    const vEdge = fRk4.ch2[1024];
    const vTau = fRk4.ch2[1024 + tauSamples];
    const frac = (vTau - vEdge) / (6.0 - vEdge);
    expect(Math.abs(frac - (1 - Math.exp(-1)))).toBeLessThan(0.02);

    rk4Eng.dispose();
    mnaEng.dispose();
  });

  it('Buffer VIN1/VIN2 hot-reload, PSU CC foldback, Scope modes, and DMM CONT/CAP/VDC/OL', async () => {
    const engine = await createSimulationEngine({ forceFallback: true });
    engine.updateNetlist(
      JSON.stringify({
        wires: [],
        groundNodes: [0],
        sigGenOutNode: 1,
        psuPosNode: 2,
        psuNegNode: 0,
        components: [
          { id: 'R1', kind: 'resistor', nodeA: 3, nodeB: 0, value: 33 },
          { id: 'R2', kind: 'resistor', nodeA: 4, nodeB: 0, value: 1000 },
          { id: 'C1', kind: 'capacitor', nodeA: 5, nodeB: 0, value: 0.1e-6 },
        ],
        scopeProbes: [
          { channel: 0, signalNode: 3, groundNode: 0 },
          { channel: 1, signalNode: 4, groundNode: 0 },
        ],
      }),
    );

    const scopeDc = makeScope({
      triggerLevelVolts: 4,
      channels: [
        {
          enabled: true,
          voltsPerDiv: 2,
          verticalOffsetDiv: 0,
          coupling: 'DC',
          probeAttenuation: 1,
          inverted: false,
        },
        {
          enabled: true,
          voltsPerDiv: 2,
          verticalOffsetDiv: 0,
          coupling: 'DC',
          probeAttenuation: 1,
          inverted: false,
        },
        {
          enabled: false,
          voltsPerDiv: 2,
          verticalOffsetDiv: 0,
          coupling: 'DC',
          probeAttenuation: 1,
          inverted: false,
        },
        {
          enabled: false,
          voltsPerDiv: 2,
          verticalOffsetDiv: 0,
          coupling: 'DC',
          probeAttenuation: 1,
          inverted: false,
        },
      ],
    });
    const buf = makeBuffer({
      switchRoute: 'VIN1',
      vccNodeId: 2,
      gndNodeId: 0,
      signalInNodeId: 1,
      vout1NodeId: 3,
      vout2NodeId: 4,
    });

    // Unpowered checks: CONT beep (< 50 Ohm), CAP (100 nF), OL
    engine.stepAndCapture(
      0.016,
      scopeDc,
      makeSigGen({ outputEnabled: false }),
      makePsu({ powerOn: false }),
      buf,
    );
    const cont = engine.probeMultimeter('CONT', 3, 0);
    expect(cont.continuityBeep).toBe(true);
    const cap = engine.probeMultimeter('CAP', 5, 0);
    expect(cap.unit).toBe('nF');
    expect(Math.abs(parseFloat(cap.displayValue) - 100)).toBeLessThan(2);
    expect(engine.probeMultimeter('OHM', null, 0).displayValue).toBe('OL');

    // VIN1 vs VIN2 switchRoute hot-reload
    const sigGen = makeSigGen({ outputImpedanceOhms: 50 });
    const f1 = engine.stepAndCapture(0.016, scopeDc, sigGen, makePsu(), buf);
    expect(f1.measurements[0].vpp!).toBeGreaterThan(3.8);
    expect(f1.measurements[1].vpp!).toBeLessThan(0.05);

    engine.patchComponentParam('BUF', 'switchRoute', 1);
    const f2 = engine.stepAndCapture(0.016, scopeDc, sigGen, makePsu(), buf);
    expect(f2.measurements[0].vpp!).toBeLessThan(0.05);
    expect(f2.measurements[1].vpp!).toBeGreaterThan(3.8);

    // Scope GND coupling + SINGLE_WAIT + VDC readout
    const vdc = engine.probeMultimeter('VDC', 4, 0);
    expect(Math.abs(parseFloat(vdc.displayValue) - 4.0)).toBeLessThan(0.05);

    const fSgl = engine.stepAndCapture(
      0.016,
      { ...scopeDc, acquisition: 'SINGLE_WAIT', triggerSource: 1 },
      sigGen,
      makePsu(),
      buf,
    );
    expect(fSgl.triggerStatus).toBe('STOP');

    const scopeGnd = makeScope({
      channels: [
        scopeDc.channels[0],
        { ...scopeDc.channels[1], coupling: 'GND' },
        scopeDc.channels[2],
        scopeDc.channels[3],
      ],
    });
    const fGnd = engine.stepAndCapture(0.016, scopeGnd, sigGen, makePsu(), buf);
    expect(fGnd.measurements[1].vpp!).toBeLessThan(1e-6);

    // PSU CC foldback under 5 Ohm load
    engine.updateNetlist(
      JSON.stringify({
        wires: [],
        groundNodes: [0],
        psuPosNode: 1,
        psuNegNode: 0,
        components: [{ id: 'Rshort', kind: 'resistor', nodeA: 1, nodeB: 0, value: 5 }],
        scopeProbes: [{ channel: 0, signalNode: 1, groundNode: 0 }],
      }),
    );
    const fCc = engine.stepAndCapture(0.016, scopeDc, sigGen, makePsu(), makeBuffer());
    expect(fCc.psuMode).toBe('CC');
    expect(fCc.warnings.some((w) => w.code === 'PSU_CC_LIMIT')).toBe(true);
    expect(Math.abs(fCc.psuActualAmps - 0.5)).toBeLessThan(0.01);
    expect(Math.abs(fCc.psuActualVolts - 2.5)).toBeLessThan(0.05);

    // Floating GND warning
    engine.updateNetlist(
      JSON.stringify({
        wires: [],
        groundNodes: [0],
        sigGenOutNode: 1,
        components: [{ id: 'R1', kind: 'resistor', nodeA: 1, nodeB: 0, value: 1000 }],
        scopeProbes: [{ channel: 0, signalNode: 1, groundNode: null }],
      }),
    );
    const fFloat = engine.stepAndCapture(0.016, scopeDc, sigGen, makePsu(), makeBuffer());
    expect(fFloat.warnings.some((w) => w.code === 'FLOATING_GROUND')).toBe(true);
    engine.dispose();
  });
});
