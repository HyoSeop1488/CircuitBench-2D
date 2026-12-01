import { describe, expect, it } from 'vitest';
import {
  BUFFER_LAYOUT,
  BufferBoardConfig,
  createSimulationEngine,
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

describe('engineBridge & TsFallbackEngine parity', () => {
  it('boots cleanly into TsFallbackEngine when compiled .wasm is absent and exposes zero-copy views', async () => {
    const engine = await createSimulationEngine();
    expect(engine.backend).toBe('ts-fallback');

    engine.updateNetlist(
      JSON.stringify({
        wires: [],
        groundNodes: [0],
        sigGenOutNode: 1,
        components: [{ id: 'R1', kind: 'resistor', nodeA: 1, nodeB: 0, value: 1000 }],
        scopeProbes: [{ channel: 0, signalNode: 1, groundNode: 0 }],
      }),
    );

    const frame = engine.stepAndCapture(
      0.016,
      makeScope(),
      makeSigGen(),
      makePsu(),
      makeBuffer(),
    );

    expect(frame.samplesPerChannel).toBe(BUFFER_LAYOUT.SAMPLES_PER_CHANNEL);
    expect(frame.ch1.length).toBe(2048);
    expect(frame.ch2.length).toBe(2048);
    expect(frame.math.length).toBe(2048);
    expect(frame.fftBins.length).toBe(1024);
    expect(frame.ch1.buffer).toBe(frame.fftBins.buffer);
    expect(frame.triggerStatus).toBe('TD');
    engine.dispose();
  });

  it('matches RC cutoff gain 1/sqrt(2) within 0.5%', async () => {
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

    const frame = engine.stepAndCapture(
      0.016,
      makeScope({ timePerDiv: 200e-6 }),
      makeSigGen({ frequencyHz: fc }),
      makePsu(),
      makeBuffer(),
    );

    const ratio = frame.measurements[1].vpp! / frame.measurements[0].vpp!;
    expect(Math.abs(ratio - Math.SQRT1_2) / Math.SQRT1_2).toBeLessThan(0.005);
    engine.dispose();
  });

  it('computes Math -> FFT spectrum with accurate AM f1, f2, f3 sideband peaks', async () => {
    const engine = await createSimulationEngine({ forceFallback: true });
    engine.updateNetlist(
      JSON.stringify({
        wires: [],
        groundNodes: [0],
        sigGenOutNode: 1,
        components: [{ id: 'R1', kind: 'resistor', nodeA: 1, nodeB: 0, value: 1000 }],
        scopeProbes: [{ channel: 0, signalNode: 1, groundNode: 0 }],
      }),
    );

    const frame = engine.stepAndCapture(
      0.016,
      makeScope({ timePerDiv: 500e-6, mathOp: 'FFT', fftSource: 0 }),
      makeSigGen({
        waveform: 'am',
        frequencyHz: 50_000,
        amModFreqHz: 1_000,
        amModIndex: 0.5,
        dcOffsetVolts: 5,
      }),
      makePsu(),
      makeBuffer(),
    );

    expect(frame.fftPeaks.map((p) => p.label)).toEqual(['f1', 'f2', 'f3']);
    const df = frame.fftSpanHz / BUFFER_LAYOUT.FFT_BINS;
    expect(Math.abs(frame.fftPeaks[0].frequencyHz - 49_000)).toBeLessThanOrEqual(df);
    expect(Math.abs(frame.fftPeaks[1].frequencyHz - 50_000)).toBeLessThanOrEqual(df);
    expect(Math.abs(frame.fftPeaks[2].frequencyHz - 51_000)).toBeLessThanOrEqual(df);
    engine.dispose();
  });

  it('supports live patchComponentParam hot-reload, buffer rail clipping, Common-Ground short, and DMM ERR: LIVE', async () => {
    const engine = await createSimulationEngine({ forceFallback: true });
    engine.updateNetlist(
      JSON.stringify({
        wires: [],
        groundNodes: [0],
        sigGenOutNode: 1,
        psuPosNode: 2,
        psuNegNode: 0,
        components: [
          { id: 'Rtop', kind: 'resistor', nodeA: 3, nodeB: 4, value: 1000 },
          { id: 'Rbot', kind: 'resistor', nodeA: 4, nodeB: 0, value: 1000 },
        ],
        scopeProbes: [
          { channel: 0, signalNode: 3, groundNode: 0 },
          { channel: 1, signalNode: 4, groundNode: 0 },
        ],
      }),
    );

    const scopeDc = makeScope({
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
      triggerLevelVolts: 0.5,
    });

    const buf = makeBuffer({
      switchRoute: 'VIN1',
      vccNodeId: 2,
      gndNodeId: 0,
      signalInNodeId: 1,
      vout1NodeId: 3,
      vout2NodeId: 5,
    });

    const clippedFrame = engine.stepAndCapture(
      0.016,
      scopeDc,
      makeSigGen({ dcOffsetVolts: 0, amplitudeVpp: 4 }),
      makePsu(),
      buf,
    );
    expect(clippedFrame.bufferPowerLedOn).toBe(true);
    expect(clippedFrame.warnings.some((w) => w.code === 'BUFFER_RAIL_CLIPPING')).toBe(true);
    expect(clippedFrame.measurements[0].vMin!).toBeGreaterThanOrEqual(-0.02);

    // Live hot-reload of Rbot from 1 kOhm -> 3 kOhm (divider 0.5 -> 0.75)
    engine.patchComponentParam('Rbot', 'resistance', 3000);
    const reloaded = engine.stepAndCapture(
      0.016,
      scopeDc,
      makeSigGen({ dcOffsetVolts: 4, amplitudeVpp: 4 }),
      makePsu(),
      buf,
    );
    const ratio = reloaded.measurements[1].vpp! / reloaded.measurements[0].vpp!;
    expect(Math.abs(ratio - 0.75)).toBeLessThan(0.02);

    // DMM ERR: LIVE when probing energized nodes
    const liveDmm = engine.probeMultimeter('OHM', 3, 0);
    expect(liveDmm.liveCircuitBlocked).toBe(true);
    expect(liveDmm.displayValue).toBe('ERR: LIVE');

    // Common-Ground Short when CH2 ground clip moves onto Node 4
    engine.updateNetlist(
      JSON.stringify({
        wires: [],
        groundNodes: [0],
        sigGenOutNode: 1,
        components: [
          { id: 'C1', kind: 'capacitor', nodeA: 1, nodeB: 4, value: 0.1e-6 },
          { id: 'R1', kind: 'resistor', nodeA: 4, nodeB: 0, value: 1000 },
        ],
        scopeProbes: [
          { channel: 0, signalNode: 1, groundNode: 0 },
          { channel: 1, signalNode: 4, groundNode: 4 },
        ],
      }),
    );
    const shortFrame = engine.stepAndCapture(
      0.016,
      makeScope(),
      makeSigGen(),
      makePsu(),
      makeBuffer(),
    );
    expect(shortFrame.warnings.some((w) => w.code === 'COMMON_GROUND_SHORT')).toBe(true);
    engine.dispose();
  });
});
