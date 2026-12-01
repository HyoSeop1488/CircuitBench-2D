import { resolveCableVisual, resolvePortDescriptor } from '../registry/equipmentRegistry';
import {
  generateInductorResistance,
  type OscilloscopeConfig,
  type PowerSupplyConfig,
  type SignalGenConfig,
} from '../wasm/engineBridge';
import type {
  InstrumentInstance,
  MultimeterMode,
  PlacedPassiveComponent,
  WorkbenchCable,
} from './workbenchStore';

export type ExamPresetId =
  | 'series-rc'
  | 'series-rl'
  | 'series-rlc'
  | 'am-lowpass'
  | 'pulse-transient';

export type PresetSubMode = 'pre-wired' | 'build';
export type PulseVariant = 'rc' | 'rl' | 'rlc';

export interface ExamPresetMetadata {
  id: ExamPresetId;
  number: 1 | 2 | 3 | 4 | 5;
  name: string;
  shortLabel: string;
  summary: string;
  buildChecklist: string[];
}

export interface PresetConfiguration {
  cables: WorkbenchCable[];
  placedComponents: PlacedPassiveComponent[];
  psu: PowerSupplyConfig;
  sigGen: SignalGenConfig;
  scope: OscilloscopeConfig;
  bufferSwitchRoute: 'VIN1' | 'VIN2';
  dmmMode: MultimeterMode;
}

export interface CircuitBenchSnapshotV1 {
  schemaVersion: 1;
  app: 'CircuitBench 2D';
  savedAt: string;
  activeMode: 'sandbox' | 'preset';
  activePresetId: ExamPresetId | null;
  presetSubMode: PresetSubMode;
  pulseVariant: PulseVariant;
  instruments: InstrumentInstance[];
  cables: WorkbenchCable[];
  placedComponents: PlacedPassiveComponent[];
  psu: PowerSupplyConfig;
  sigGen: SignalGenConfig;
  scope: OscilloscopeConfig;
  bufferSwitchRoute: 'VIN1' | 'VIN2';
  dmmMode: MultimeterMode;
}

export const EXAM_PRESET_LIST: ExamPresetMetadata[] = [
  {
    id: 'series-rc',
    number: 1,
    name: 'Series RC Circuit',
    shortLabel: '1 · Series RC',
    summary: 'C = 0.1 µF, R = 1 kΩ (fc ≈ 1.59 kHz, Voffset = 4.0 V). Measure Leading φ & MATH (CH1−CH2).',
    buildChecklist: [
      'Power BUF-5532: PSU +15V → buf-pos, PSU -GND → buf-neg, POWER ON',
      'Signal Path: FG-1000 OUT → buf-in, FG GND & buf-gnd → Top GND Rail, VIN1 switch active',
      'Breadboard Loop: buf-vout1 → C1 pin (col 10) → sense R1 (col 20→30) → Top GND Rail',
      'Scope Probes: CH1 → Total Vin (col 10) & GND; CH2 → VR (col 20) & GND',
      'Tune frequency to fc ≈ 1.59 kHz, set AC coupling, align cursors C1/C2 to confirm +45° Leading',
    ],
  },
  {
    id: 'series-rl',
    number: 2,
    name: 'Series RL Circuit (Hidden R_inductor)',
    shortLabel: '2 · Series RL',
    summary: 'L = 3.3 mH (hidden winding R_L ∈ [6,30] Ω), R = 220 Ω, Voffset = 4.0 V.',
    buildChecklist: [
      'Pre-Lab Step: Use Multimeter (Ω & L modes) on L1 while unpowered to measure hidden R_inductor',
      'Power BUF-5532 at +15 V and connect FG-1000 (4 Vpp, +4 V offset, 10 kHz) to buf-in (VIN1)',
      'Breadboard Loop: buf-vout1 → L1 (col 10→20) → sense R1 220 Ω (col 20→30) → Top GND Rail',
      'Scope Probes: CH1 → Vin (col 10) & GND; CH2 → VR (col 20) & GND (Lagging phase φ)',
    ],
  },
  {
    id: 'series-rlc',
    number: 3,
    name: 'Series RLC Resonance',
    shortLabel: '3 · RLC Resonance',
    summary: '2 × 3.3 mH (6.6 mH), 0.1 µF, 220 Ω (f0 ≈ 6.19 kHz, Voffset = 5.0 V). Align φ = 0°.',
    buildChecklist: [
      'Pre-Lab Check: Measure both inductors (L1, L2) with DMM Ω mode for total R_inductor',
      'Wire PSU +15 V → Buffer Board (VIN1) and FG-1000 (4 Vpp, +5 V offset) → Signal In',
      'Wire series loop: buf-vout1 → L1 (10→18) → L2 (18→26) → C1 (26→34) → R1 (34→42) → GND',
      'Connect CH1 → Vin (col 10) & CH2 → VR (col 34); sweep Coarse + Fine Tune onto f0 where φ = 0°',
    ],
  },
  {
    id: 'am-lowpass',
    number: 4,
    name: 'RC Low-Pass Filter on AM Signal',
    shortLabel: '4 · AM Low-Pass + FFT',
    summary: 'AM 50 kHz carrier @ 1 kHz mod (m=50%), R = 330 Ω, C = 0.1 µF (fc ≈ 4.82 kHz).',
    buildChecklist: [
      'Power BUF-5532 at +15 V and configure FG-1000 to AM (fc = 50 kHz, fmod = 1 kHz, +5 V offset)',
      'Wire RC Low-Pass: buf-vout1 → R1 330 Ω (10→20) → C1 0.1 µF (20→30) → GND',
      'Probe CH1 → input (col 10) & CH2 → filtered V_C (col 20) with Common GND',
      'Press MATH → F3 [FFT] to inspect f1 = 49 kHz, f2 = 50 kHz, f3 = 51 kHz spectral peaks',
    ],
  },
  {
    id: 'pulse-transient',
    number: 5,
    name: 'Pulse / Square-Wave Transient Response',
    shortLabel: '5 · Pulse Transient',
    summary: '500 Hz 4 Vpp Square Wave (+4 V offset, DC coupled). Capture step τ with SINGLE trigger.',
    buildChecklist: [
      'Power BUF-5532 at +15 V and set FG-1000 Square Wave (500 Hz, 4 Vpp, +4 V offset)',
      'Wire R1 (10→20) & C1 (20→30) to GND (or RL / RLC underdamped ring loop)',
      'Set CH1 & CH2 to DC Coupling, 2 V/div, V-Pos −2 div, Trigger +4.0 V Rising',
      'Press SINGLE to freeze the step edge and measure time constant τ via C1/C2 cursors',
    ],
  },
];

const INSTANCE_TYPE_MAP: Record<string, string> = {
  'psu-1': 'power-supply',
  'siggen-1': 'signal-generator',
  'buffer-1': 'buffer-board',
  'scope-1': 'oscilloscope',
  'breadboard-1': 'breadboard',
  'dmm-1': 'multimeter',
};

function makePresetCable(
  id: string,
  fromInst: string,
  fromPort: string,
  toInst: string,
  toPort: string,
): WorkbenchCable {
  const fromType = INSTANCE_TYPE_MAP[fromInst] ?? fromInst;
  const toType = INSTANCE_TYPE_MAP[toInst] ?? toInst;
  const fromDesc = resolvePortDescriptor(fromType, fromPort);
  const toDesc = resolvePortDescriptor(toType, toPort);
  const visual =
    fromDesc && toDesc
      ? resolveCableVisual(fromDesc, toDesc)
      : { style: 'jumper' as const, color: '#22D3EE' };

  return {
    id,
    from: { instanceId: fromInst, portId: fromPort },
    to: { instanceId: toInst, portId: toPort },
    style: visual.style,
    color: visual.color,
  };
}

export function createBaseScopeConfig(patch?: Partial<OscilloscopeConfig>): OscilloscopeConfig {
  const base: OscilloscopeConfig = {
    timePerDiv: 500e-6,
    horizontalOffsetSec: 0,
    channels: [
      {
        enabled: true,
        voltsPerDiv: 1,
        verticalOffsetDiv: 0,
        coupling: 'AC',
        probeAttenuation: 1,
        inverted: false,
      },
      {
        enabled: true,
        voltsPerDiv: 1,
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
    mathVoltsPerDiv: 1,
    mathOffsetDiv: 0,
    fftSource: 0,
    fftScale: 'dBV',
  };
  return {
    ...base,
    ...patch,
    channels: (patch?.channels ?? base.channels).map((c) => ({
      ...c,
    })) as OscilloscopeConfig['channels'],
  };
}

function commonBenchCables(ch2SigPort: string, ch2GndRailPort: string): WorkbenchCable[] {
  return [
    makeCableSafe('c-psu-pos', 'psu-1', 'psu-pos', 'buffer-1', 'buf-pos'),
    makeCableSafe('c-psu-neg', 'psu-1', 'psu-neg', 'buffer-1', 'buf-neg'),
    makeCableSafe('c-sig-out', 'siggen-1', 'sig-out', 'buffer-1', 'buf-in'),
    makeCableSafe('c-sig-gnd', 'siggen-1', 'sig-gnd', 'breadboard-1', 'bb-rail-top-neg-2'),
    makeCableSafe('c-buf-gnd', 'buffer-1', 'buf-gnd', 'breadboard-1', 'bb-rail-top-neg-6'),
    makeCableSafe('c-buf-v1', 'buffer-1', 'buf-vout1', 'breadboard-1', 'bb-a-10'),
    makeCableSafe('c-ch1-sig', 'scope-1', 'ch1-sig', 'breadboard-1', 'bb-b-10'),
    makeCableSafe('c-ch1-gnd', 'scope-1', 'ch1-gnd', 'breadboard-1', 'bb-rail-top-neg-10'),
    makeCableSafe('c-ch2-sig', 'scope-1', 'ch2-sig', 'breadboard-1', ch2SigPort),
    makeCableSafe('c-ch2-gnd', 'scope-1', 'ch2-gnd', 'breadboard-1', ch2GndRailPort),
  ];
}

function makeCableSafe(
  id: string,
  fromInst: string,
  fromPort: string,
  toInst: string,
  toPort: string,
): WorkbenchCable {
  return makePresetCable(id, fromInst, fromPort, toInst, toPort);
}

export function buildPresetConfiguration(
  presetId: ExamPresetId,
  subMode: PresetSubMode = 'pre-wired',
  options?: { seed?: number; pulseVariant?: PulseVariant },
): PresetConfiguration {
  const seed = options?.seed ?? (Date.now() & 0xffffff) + 101;
  const pulseVariant = options?.pulseVariant ?? 'rc';
  const isBuild = subMode === 'build';

  const psu: PowerSupplyConfig = {
    powerOn: !isBuild,
    voltageSet: 15.0,
    currentLimitAmps: 0.5,
  };

  let sigGen: SignalGenConfig = {
    outputEnabled: !isBuild,
    waveform: 'sine',
    frequencyHz: 1000,
    amplitudeVpp: 4.0,
    dcOffsetVolts: 4.0,
    amModIndex: 0.5,
    amModFreqHz: 1000,
    outputImpedanceOhms: 50,
  };

  let scope = createBaseScopeConfig();
  let placedComponents: PlacedPassiveComponent[] = [];
  let cables: WorkbenchCable[] = [];

  if (presetId === 'series-rc') {
    sigGen = { ...sigGen, frequencyHz: 1000, amplitudeVpp: 4.0, dcOffsetVolts: 4.0 };
    scope = createBaseScopeConfig({ timePerDiv: 200e-6 });
    placedComponents = [
      {
        id: 'C1',
        typeId: 'capacitor',
        breadboardId: 'breadboard-1',
        pinA: 'bb-c-10',
        pinB: 'bb-c-20',
        state: { capacitance: 0.1e-6 },
      },
      {
        id: 'R1',
        typeId: 'resistor',
        breadboardId: 'breadboard-1',
        pinA: 'bb-d-20',
        pinB: 'bb-d-30',
        state: { resistance: 1000 },
      },
    ];
    if (!isBuild) {
      cables = [
        ...commonBenchCables('bb-b-20', 'bb-rail-top-neg-22'),
        makeCableSafe('c-load-gnd', 'breadboard-1', 'bb-a-30', 'breadboard-1', 'bb-rail-top-neg-30'),
      ];
    }
  } else if (presetId === 'series-rl') {
    sigGen = { ...sigGen, frequencyHz: 10_000, amplitudeVpp: 4.0, dcOffsetVolts: 4.0 };
    scope = createBaseScopeConfig({ timePerDiv: 20e-6 });
    placedComponents = [
      {
        id: 'L1',
        typeId: 'inductor',
        breadboardId: 'breadboard-1',
        pinA: 'bb-c-10',
        pinB: 'bb-c-20',
        state: {
          inductance: 3.3e-3,
          seriesResistance: generateInductorResistance(seed),
        },
      },
      {
        id: 'R1',
        typeId: 'resistor',
        breadboardId: 'breadboard-1',
        pinA: 'bb-d-20',
        pinB: 'bb-d-30',
        state: { resistance: 220 },
      },
    ];
    if (!isBuild) {
      cables = [
        ...commonBenchCables('bb-b-20', 'bb-rail-top-neg-22'),
        makeCableSafe('c-load-gnd', 'breadboard-1', 'bb-a-30', 'breadboard-1', 'bb-rail-top-neg-30'),
      ];
    }
  } else if (presetId === 'series-rlc') {
    sigGen = { ...sigGen, frequencyHz: 5000, amplitudeVpp: 4.0, dcOffsetVolts: 5.0 };
    scope = createBaseScopeConfig({ timePerDiv: 50e-6 });
    placedComponents = [
      {
        id: 'L1',
        typeId: 'inductor',
        breadboardId: 'breadboard-1',
        pinA: 'bb-c-10',
        pinB: 'bb-c-18',
        state: {
          inductance: 3.3e-3,
          seriesResistance: generateInductorResistance(seed),
        },
      },
      {
        id: 'L2',
        typeId: 'inductor',
        breadboardId: 'breadboard-1',
        pinA: 'bb-d-18',
        pinB: 'bb-d-26',
        state: {
          inductance: 3.3e-3,
          seriesResistance: generateInductorResistance(seed + 137),
        },
      },
      {
        id: 'C1',
        typeId: 'capacitor',
        breadboardId: 'breadboard-1',
        pinA: 'bb-c-26',
        pinB: 'bb-c-34',
        state: { capacitance: 0.1e-6 },
      },
      {
        id: 'R1',
        typeId: 'resistor',
        breadboardId: 'breadboard-1',
        pinA: 'bb-d-34',
        pinB: 'bb-d-42',
        state: { resistance: 220 },
      },
    ];
    if (!isBuild) {
      cables = [
        ...commonBenchCables('bb-b-34', 'bb-rail-top-neg-22'),
        makeCableSafe('c-load-gnd', 'breadboard-1', 'bb-a-42', 'breadboard-1', 'bb-rail-top-neg-42'),
      ];
    }
  } else if (presetId === 'am-lowpass') {
    sigGen = {
      ...sigGen,
      waveform: 'am',
      frequencyHz: 50_000,
      amModFreqHz: 1000,
      amModIndex: 0.5,
      amplitudeVpp: 4.0,
      dcOffsetVolts: 5.0,
    };
    scope = createBaseScopeConfig({
      timePerDiv: 500e-6,
      fftSource: 0,
      fftScale: 'dBV',
      mathOp: 'OFF',
    });
    scope.channels[1].voltsPerDiv = 0.2;
    placedComponents = [
      {
        id: 'R1',
        typeId: 'resistor',
        breadboardId: 'breadboard-1',
        pinA: 'bb-c-10',
        pinB: 'bb-c-20',
        state: { resistance: 330 },
      },
      {
        id: 'C1',
        typeId: 'capacitor',
        breadboardId: 'breadboard-1',
        pinA: 'bb-d-20',
        pinB: 'bb-d-30',
        state: { capacitance: 0.1e-6 },
      },
    ];
    if (!isBuild) {
      cables = [
        ...commonBenchCables('bb-b-20', 'bb-rail-top-neg-22'),
        makeCableSafe('c-load-gnd', 'breadboard-1', 'bb-a-30', 'breadboard-1', 'bb-rail-top-neg-30'),
      ];
    }
  } else {
    // Preset 5: Pulse / Square-Wave Transient Response (RC / RL / RLC selectable)
    sigGen = {
      ...sigGen,
      waveform: 'square',
      frequencyHz: 500,
      amplitudeVpp: 4.0,
      dcOffsetVolts: 4.0,
    };
    scope = createBaseScopeConfig({
      timePerDiv: 500e-6,
      triggerSource: 0,
      triggerSlope: 'rising',
      triggerLevelVolts: 4.0,
    });
    scope.channels[0] = {
      enabled: true,
      voltsPerDiv: 2,
      verticalOffsetDiv: -2,
      coupling: 'DC',
      probeAttenuation: 1,
      inverted: false,
    };
    scope.channels[1] = {
      enabled: true,
      voltsPerDiv: 2,
      verticalOffsetDiv: -2,
      coupling: 'DC',
      probeAttenuation: 1,
      inverted: false,
    };

    if (pulseVariant === 'rl') {
      placedComponents = [
        {
          id: 'L1',
          typeId: 'inductor',
          breadboardId: 'breadboard-1',
          pinA: 'bb-c-10',
          pinB: 'bb-c-20',
          state: {
            inductance: 3.3e-3,
            seriesResistance: generateInductorResistance(seed),
          },
        },
        {
          id: 'R1',
          typeId: 'resistor',
          breadboardId: 'breadboard-1',
          pinA: 'bb-d-20',
          pinB: 'bb-d-30',
          state: { resistance: 220 },
        },
      ];
      if (!isBuild) {
        cables = [
          ...commonBenchCables('bb-b-20', 'bb-rail-top-neg-22'),
          makeCableSafe('c-load-gnd', 'breadboard-1', 'bb-a-30', 'breadboard-1', 'bb-rail-top-neg-30'),
        ];
      }
    } else if (pulseVariant === 'rlc') {
      placedComponents = [
        {
          id: 'L1',
          typeId: 'inductor',
          breadboardId: 'breadboard-1',
          pinA: 'bb-c-10',
          pinB: 'bb-c-18',
          state: {
            inductance: 3.3e-3,
            seriesResistance: generateInductorResistance(seed),
          },
        },
        {
          id: 'L2',
          typeId: 'inductor',
          breadboardId: 'breadboard-1',
          pinA: 'bb-d-18',
          pinB: 'bb-d-26',
          state: {
            inductance: 3.3e-3,
            seriesResistance: generateInductorResistance(seed + 137),
          },
        },
        {
          id: 'R1',
          typeId: 'resistor',
          breadboardId: 'breadboard-1',
          pinA: 'bb-c-26',
          pinB: 'bb-c-32',
          state: { resistance: 47 },
        },
        {
          id: 'C1',
          typeId: 'capacitor',
          breadboardId: 'breadboard-1',
          pinA: 'bb-d-32',
          pinB: 'bb-d-40',
          state: { capacitance: 0.1e-6 },
        },
      ];
      if (!isBuild) {
        cables = [
          ...commonBenchCables('bb-b-32', 'bb-rail-top-neg-22'),
          makeCableSafe('c-load-gnd', 'breadboard-1', 'bb-a-40', 'breadboard-1', 'bb-rail-top-neg-40'),
        ];
      }
    } else {
      // RC transient: CH2 probes capacitor V_C step rise across C1 -> GND
      placedComponents = [
        {
          id: 'R1',
          typeId: 'resistor',
          breadboardId: 'breadboard-1',
          pinA: 'bb-c-10',
          pinB: 'bb-c-20',
          state: { resistance: 1000 },
        },
        {
          id: 'C1',
          typeId: 'capacitor',
          breadboardId: 'breadboard-1',
          pinA: 'bb-d-20',
          pinB: 'bb-d-30',
          state: { capacitance: 0.1e-6 },
        },
      ];
      if (!isBuild) {
        cables = [
          ...commonBenchCables('bb-b-20', 'bb-rail-top-neg-22'),
          makeCableSafe('c-load-gnd', 'breadboard-1', 'bb-a-30', 'breadboard-1', 'bb-rail-top-neg-30'),
        ];
      }
    }
  }

  return {
    cables,
    placedComponents,
    psu,
    sigGen,
    scope,
    bufferSwitchRoute: 'VIN1',
    dmmMode: presetId === 'series-rl' && isBuild ? 'OHM' : 'VDC',
  };
}

export function serializeWorkbenchJson(snapshot: CircuitBenchSnapshotV1): string {
  return JSON.stringify(snapshot, null, 2);
}

const VALID_PRESETS: Set<string> = new Set([
  'series-rc',
  'series-rl',
  'series-rlc',
  'am-lowpass',
  'pulse-transient',
]);

export function parseWorkbenchJson(
  raw: string,
): { ok: true; snapshot: CircuitBenchSnapshotV1 } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'Invalid JSON syntax.' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'Circuit file must contain a JSON object.' };
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.schemaVersion !== 1 || obj.app !== 'CircuitBench 2D') {
    return { ok: false, error: 'Unsupported or missing CircuitBench 2D schemaVersion (expected 1).' };
  }
  if (!Array.isArray(obj.cables) || !Array.isArray(obj.placedComponents) || !Array.isArray(obj.instruments)) {
    return { ok: false, error: 'Circuit file is missing instruments, cables, or placedComponents arrays.' };
  }
  if (!obj.psu || typeof obj.psu !== 'object' || !obj.sigGen || typeof obj.sigGen !== 'object' || !obj.scope || typeof obj.scope !== 'object') {
    return { ok: false, error: 'Circuit file is missing psu, sigGen, or scope configuration.' };
  }
  const scopeObj = obj.scope as Record<string, unknown>;
  if (!Array.isArray(scopeObj.channels) || scopeObj.channels.length !== 4) {
    return { ok: false, error: 'Scope configuration must specify 4 channels.' };
  }

  for (const c of obj.cables) {
    if (
      !c ||
      typeof c !== 'object' ||
      !(c as WorkbenchCable).from?.instanceId ||
      !(c as WorkbenchCable).from?.portId ||
      !(c as WorkbenchCable).to?.instanceId ||
      !(c as WorkbenchCable).to?.portId
    ) {
      return { ok: false, error: 'Malformed cable entry in circuit file.' };
    }
  }

  for (const p of obj.placedComponents) {
    if (
      !p ||
      typeof p !== 'object' ||
      !['resistor', 'capacitor', 'inductor'].includes((p as PlacedPassiveComponent).typeId) ||
      !(p as PlacedPassiveComponent).pinA ||
      !(p as PlacedPassiveComponent).pinB
    ) {
      return { ok: false, error: 'Malformed component entry in circuit file.' };
    }
  }

  const activeMode = obj.activeMode === 'preset' ? 'preset' : 'sandbox';
  const activePresetId =
    typeof obj.activePresetId === 'string' && VALID_PRESETS.has(obj.activePresetId)
      ? (obj.activePresetId as ExamPresetId)
      : null;
  const presetSubMode = obj.presetSubMode === 'build' ? 'build' : 'pre-wired';
  const pulseVariant =
    obj.pulseVariant === 'rl' || obj.pulseVariant === 'rlc' ? obj.pulseVariant : 'rc';

  return {
    ok: true,
    snapshot: {
      schemaVersion: 1,
      app: 'CircuitBench 2D',
      savedAt: typeof obj.savedAt === 'string' ? obj.savedAt : new Date().toISOString(),
      activeMode,
      activePresetId,
      presetSubMode,
      pulseVariant,
      instruments: obj.instruments as InstrumentInstance[],
      cables: obj.cables as WorkbenchCable[],
      placedComponents: obj.placedComponents as PlacedPassiveComponent[],
      psu: obj.psu as PowerSupplyConfig,
      sigGen: obj.sigGen as SignalGenConfig,
      scope: obj.scope as OscilloscopeConfig,
      bufferSwitchRoute: obj.bufferSwitchRoute === 'VIN2' ? 'VIN2' : 'VIN1',
      dmmMode:
        obj.dmmMode === 'OHM' ||
        obj.dmmMode === 'CAP' ||
        obj.dmmMode === 'IND' ||
        obj.dmmMode === 'VDC' ||
        obj.dmmMode === 'VAC' ||
        obj.dmmMode === 'CONT'
          ? obj.dmmMode
          : 'VDC',
    },
  };
}
