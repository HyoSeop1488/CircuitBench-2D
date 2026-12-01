export const BUFFER_LAYOUT = {
  SAMPLES_PER_CHANNEL: 2048,
  NUM_TRACE_CHANNELS: 5,
  FFT_BINS: 1024,
  TOTAL_BUFFER_FLOATS: 5 * 2048 + 1024, // 11,264 floats = 44 KB
} as const;

export const VOLTS_PER_DIV_STEPS = [
  0.02, 0.05, 0.1, 0.2, 0.5, 1.0, 2.0, 5.0, 10.0, 20.0, 50.0,
] as const;

export const TIME_PER_DIV_STEPS = [
  5e-6, 10e-6, 20e-6, 50e-6, 100e-6, 200e-6, 500e-6, 1e-3, 2e-3, 5e-3, 10e-3, 20e-3, 50e-3,
] as const;

export type EngineBackend = 'wasm' | 'ts-fallback';
export type WaveformType = 'sine' | 'square' | 'triangle' | 'am';
export type CouplingMode = 'DC' | 'AC' | 'GND';
export type TriggerSlope = 'rising' | 'falling';
export type TriggerMode = 'auto' | 'normal';
export type AcquisitionState = 'RUN' | 'STOP' | 'SINGLE_WAIT';
export type MathOperation = 'OFF' | 'CH1_PLUS_CH2' | 'CH1_MINUS_CH2' | 'FFT';
export type FftScaleMode = 'dBV' | 'Vrms';

export interface ChannelConfig {
  enabled: boolean;
  voltsPerDiv: number; // 0.02 .. 50
  verticalOffsetDiv: number; // -4.0 .. +4.0
  coupling: CouplingMode;
  probeAttenuation: 1 | 10;
  inverted: boolean;
}

export interface OscilloscopeConfig {
  timePerDiv: number; // 5e-6 .. 50e-3
  horizontalOffsetSec: number;
  channels: [ChannelConfig, ChannelConfig, ChannelConfig, ChannelConfig];
  triggerSource: 0 | 1 | 2 | 3;
  triggerSlope: TriggerSlope;
  triggerLevelVolts: number;
  triggerMode: TriggerMode;
  acquisition: AcquisitionState;
  mathOp: MathOperation;
  mathVoltsPerDiv: number;
  mathOffsetDiv: number;
  fftSource: 0 | 1 | 2 | 3;
  fftScale: FftScaleMode;
}

export interface SignalGenConfig {
  outputEnabled: boolean;
  waveform: WaveformType;
  frequencyHz: number;
  amplitudeVpp: number;
  dcOffsetVolts: number;
  amModIndex: number; // 0.0 .. 1.0
  amModFreqHz: number;
  outputImpedanceOhms: number; // default 50
}

export interface PowerSupplyConfig {
  powerOn: boolean;
  voltageSet: number; // 0.0 .. 30.0 (default 15.0)
  currentLimitAmps: number; // 0.01 .. 3.00 (default 0.50)
}

export interface BufferBoardConfig {
  switchRoute: 'VIN1' | 'VIN2';
  vccNodeId: number | null;
  gndNodeId: number | null;
  signalInNodeId: number | null;
  vout1NodeId: number | null;
  vout2NodeId: number | null;
}

export interface ChannelMeasurements {
  vMax: number | null;
  vMin: number | null;
  vpp: number | null;
  vRms: number | null;
  frequencyHz: number | null;
  periodSec: number | null;
}

export interface FftPeak {
  label: 'f1' | 'f2' | 'f3';
  frequencyHz: number;
  magnitude: number; // dBV or Vrms matching fftScale
  binIndex: number;
}

export interface DiagnosticWarning {
  code:
    | 'COMMON_GROUND_SHORT'
    | 'FLOATING_GROUND'
    | 'BUFFER_RAIL_CLIPPING'
    | 'PSU_CC_LIMIT'
    | 'BUFFER_UNPOWERED';
  severity: 'warning' | 'danger';
  message: string;
  affectedNodes: number[];
}

export interface OscilloscopeFrameView {
  samplesPerChannel: number;
  ch1: Float32Array;
  ch2: Float32Array;
  ch3: Float32Array;
  ch4: Float32Array;
  math: Float32Array;
  fftBins: Float32Array; // 1024 positive-frequency magnitude bins (zero-copy)
  fftSpanHz: number; // Nyquist span f_s / 2
  fftPeaks: FftPeak[]; // Top spectral peaks (e.g. AM f1, f2, f3)
  triggerStatus: 'TD' | 'AUTO' | 'WAIT' | 'STOP';
  measurements: [
    ChannelMeasurements,
    ChannelMeasurements,
    ChannelMeasurements,
    ChannelMeasurements,
  ];
  psuActualVolts: number;
  psuActualAmps: number;
  psuMode: 'OFF' | 'CV' | 'CC';
  bufferPowerLedOn: boolean;
  warnings: DiagnosticWarning[];
}

export interface MultimeterReading {
  displayValue: string; // e.g. "18.42" | "OL" | "ERR: LIVE"
  unit: string; // e.g. "Ω" | "kΩ" | "µF" | "mH" | "V"
  continuityBeep: boolean;
  liveCircuitBlocked: boolean;
}

export type NetlistComponentKind =
  | 'resistor'
  | 'capacitor'
  | 'inductor'
  | 'wire'
  | 'voltage-source';

export interface NetlistComponent {
  id: string;
  kind: NetlistComponentKind;
  nodeA: number;
  nodeB: number;
  value: number;
  seriesResistance?: number;
}

export interface ScopeProbeBinding {
  channel: 0 | 1 | 2 | 3;
  signalNode: number | null;
  groundNode: number | null;
}

export interface NetlistPayload {
  wires: [number, number][];
  groundNodes: number[];
  sigGenOutNode: number | null;
  psuPosNode?: number | null;
  psuNegNode?: number | null;
  components: NetlistComponent[];
  scopeProbes: ScopeProbeBinding[];
}

export interface ISimulationEngine {
  readonly backend: EngineBackend;
  init(): Promise<void>;
  updateNetlist(netlistJson: string): void;
  /**
   * Live Parameter Hot-Reload (CRUMB benchmark):
   * Patches a single passive/module value (e.g., E24 resistance/capacitance/inductance)
   * directly inside the active solver without pausing or resetting DDS phase/reactive state.
   */
  patchComponentParam(
    componentId: string,
    param: 'resistance' | 'capacitance' | 'inductance' | 'switchRoute',
    value: number,
  ): void;
  stepAndCapture(
    dtWallSec: number,
    scope: OscilloscopeConfig,
    sigGen: SignalGenConfig,
    psu: PowerSupplyConfig,
    buffer: BufferBoardConfig,
  ): OscilloscopeFrameView;
  runAutoset(
    scope: OscilloscopeConfig,
    sigGen: SignalGenConfig,
    psu: PowerSupplyConfig,
    buffer: BufferBoardConfig,
  ): Partial<OscilloscopeConfig>;
  probeMultimeter(
    mode: 'OHM' | 'CAP' | 'IND' | 'VDC' | 'VAC' | 'CONT',
    nodeA: number | null,
    nodeB: number | null,
  ): MultimeterReading;
  dispose(): void;
}

interface WasmCircuitEngineInstance {
  output_buffer_ptr(): number;
  output_buffer_len(): number;
  samples_per_channel(): number;
  fft_bins(): number;
  update_netlist(netlistJson: string): boolean;
  patch_component_param(componentId: string, param: string, value: number): boolean;
  step_and_capture(
    dtWallSec: number,
    scopeJson: string,
    sigGenJson: string,
    psuJson: string,
    bufferJson: string,
  ): string;
  run_autoset(
    scopeJson: string,
    sigGenJson: string,
    psuJson: string,
    bufferJson: string,
  ): string;
  probe_multimeter(mode: string, nodeA: number, nodeB: number): string;
  free(): void;
}

interface WasmModuleExports {
  default: () => Promise<{ memory?: WebAssembly.Memory }>;
  memory?: WebAssembly.Memory;
  CircuitEngine: new () => WasmCircuitEngineInstance;
}

interface FrameMetadataJson {
  samplesPerChannel: number;
  fftSpanHz: number;
  fftPeaks: FftPeak[];
  triggerStatus: 'TD' | 'AUTO' | 'WAIT' | 'STOP';
  measurements: [
    ChannelMeasurements,
    ChannelMeasurements,
    ChannelMeasurements,
    ChannelMeasurements,
  ];
  psuActualVolts: number;
  psuActualAmps: number;
  psuMode: 'OFF' | 'CV' | 'CC';
  bufferPowerLedOn: boolean;
  warnings: DiagnosticWarning[];
}

// Vite optional module glob prevents build failure when wasm-pack output is not present.
const optionalWasmPkg = import.meta.glob('./pkg/circuit_engine.js');

export class WasmEngineAdapter implements ISimulationEngine {
  readonly backend: EngineBackend = 'wasm';
  private engine: WasmCircuitEngineInstance | null = null;
  private wasmMemory: WebAssembly.Memory | null = null;
  private cachedBuffer: ArrayBuffer | null = null;
  private ch1!: Float32Array;
  private ch2!: Float32Array;
  private ch3!: Float32Array;
  private ch4!: Float32Array;
  private math!: Float32Array;
  private fftBins!: Float32Array;

  async init(): Promise<void> {
    const loader = optionalWasmPkg['./pkg/circuit_engine.js'];
    if (!loader) {
      throw new Error('Compiled Wasm package ./pkg/circuit_engine.js is unavailable.');
    }
    const mod = (await loader()) as unknown as WasmModuleExports;
    const initOutput = await mod.default();
    const memory = initOutput?.memory ?? mod.memory;
    if (!memory || typeof mod.CircuitEngine !== 'function') {
      throw new Error('Invalid Wasm module exports: missing memory or CircuitEngine.');
    }
    this.wasmMemory = memory;
    this.engine = new mod.CircuitEngine();
    this.ensureViews();
  }

  private ensureViews(): void {
    if (!this.engine || !this.wasmMemory) {
      throw new Error('WasmEngineAdapter not initialized.');
    }
    if (this.cachedBuffer === this.wasmMemory.buffer) {
      return;
    }
    this.cachedBuffer = this.wasmMemory.buffer;
    const ptr = this.engine.output_buffer_ptr();
    const n = this.engine.samples_per_channel();
    const fftBinsLen = this.engine.fft_bins();

    const fullView = new Float32Array(
      this.cachedBuffer,
      ptr,
      5 * n + fftBinsLen,
    );
    this.ch1 = fullView.subarray(0, n);
    this.ch2 = fullView.subarray(n, 2 * n);
    this.ch3 = fullView.subarray(2 * n, 3 * n);
    this.ch4 = fullView.subarray(3 * n, 4 * n);
    this.math = fullView.subarray(4 * n, 5 * n);
    this.fftBins = fullView.subarray(5 * n, 5 * n + fftBinsLen);
  }

  updateNetlist(netlistJson: string): void {
    this.engine?.update_netlist(netlistJson);
  }

  patchComponentParam(
    componentId: string,
    param: 'resistance' | 'capacitance' | 'inductance' | 'switchRoute',
    value: number,
  ): void {
    this.engine?.patch_component_param(componentId, param, value);
  }

  stepAndCapture(
    dtWallSec: number,
    scope: OscilloscopeConfig,
    sigGen: SignalGenConfig,
    psu: PowerSupplyConfig,
    buffer: BufferBoardConfig,
  ): OscilloscopeFrameView {
    if (!this.engine) {
      throw new Error('WasmEngineAdapter not initialized.');
    }
    const metaJson = this.engine.step_and_capture(
      dtWallSec,
      JSON.stringify(scope),
      JSON.stringify(sigGen),
      JSON.stringify(psu),
      JSON.stringify(buffer),
    );
    // Refresh views after step in case Wasm memory grew during execution.
    this.ensureViews();
    const meta = JSON.parse(metaJson) as FrameMetadataJson;
    return {
      samplesPerChannel: meta.samplesPerChannel,
      ch1: this.ch1,
      ch2: this.ch2,
      ch3: this.ch3,
      ch4: this.ch4,
      math: this.math,
      fftBins: this.fftBins,
      fftSpanHz: meta.fftSpanHz,
      fftPeaks: meta.fftPeaks,
      triggerStatus: meta.triggerStatus,
      measurements: meta.measurements,
      psuActualVolts: meta.psuActualVolts,
      psuActualAmps: meta.psuActualAmps,
      psuMode: meta.psuMode,
      bufferPowerLedOn: meta.bufferPowerLedOn,
      warnings: meta.warnings,
    };
  }

  runAutoset(
    scope: OscilloscopeConfig,
    sigGen: SignalGenConfig,
    psu: PowerSupplyConfig,
    buffer: BufferBoardConfig,
  ): Partial<OscilloscopeConfig> {
    if (!this.engine) {
      throw new Error('WasmEngineAdapter not initialized.');
    }
    const patchJson = this.engine.run_autoset(
      JSON.stringify(scope),
      JSON.stringify(sigGen),
      JSON.stringify(psu),
      JSON.stringify(buffer),
    );
    return JSON.parse(patchJson) as Partial<OscilloscopeConfig>;
  }

  probeMultimeter(
    mode: 'OHM' | 'CAP' | 'IND' | 'VDC' | 'VAC' | 'CONT',
    nodeA: number | null,
    nodeB: number | null,
  ): MultimeterReading {
    if (!this.engine) {
      throw new Error('WasmEngineAdapter not initialized.');
    }
    const resJson = this.engine.probe_multimeter(
      mode,
      nodeA === null ? -1 : nodeA,
      nodeB === null ? -1 : nodeB,
    );
    return JSON.parse(resJson) as MultimeterReading;
  }

  dispose(): void {
    this.engine?.free();
    this.engine = null;
    this.wasmMemory = null;
    this.cachedBuffer = null;
  }
}

export async function createSimulationEngine(options?: {
  forceFallback?: boolean;
}): Promise<ISimulationEngine> {
  if (!options?.forceFallback) {
    const wasmAdapter = new WasmEngineAdapter();
    try {
      await wasmAdapter.init();
      return wasmAdapter;
    } catch {
      wasmAdapter.dispose();
    }
  }
  const { TsFallbackEngine } = await import('./tsFallbackEngine');
  const fallback = new TsFallbackEngine();
  await fallback.init();
  return fallback;
}

export function generateInductorResistance(seed: number): number {
  const mask = (1n << 64n) - 1n;
  let x = BigInt(Math.trunc(seed)) & mask;
  if (x === 0n) x = 0x9e3779b97f4a7c15n;
  x = (x ^ (x << 13n)) & mask;
  x = (x ^ (x >> 7n)) & mask;
  x = (x ^ (x << 17n)) & mask;
  const unit = Number(x >> 11n) / 9007199254740992; // 2^53
  return 6.0 + unit * 24.0;
}
