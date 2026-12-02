import type React from 'react';
import { generateInductorResistance, NetlistComponent } from '../wasm/engineBridge';

export type ConnectorType =
  | 'bnc'
  | 'banana-red'
  | 'banana-black'
  | 'alligator'
  | 'header-pin'
  | 'breadboard-hole';

export type CableStyle =
  | 'bnc'
  | 'bnc-probe'
  | 'banana-red'
  | 'banana-black'
  | 'alligator-gnd'
  | 'jumper';

export interface PortDescriptor {
  id: string;
  label: string;
  connectorType: ConnectorType;
  offsetX: number; // local coords relative to chassis top-left
  offsetY: number;
  exitNormal: [number, number];
  isGroundClip?: boolean;
  color?: string;
}

export type PassiveComponentTypeId = 'resistor' | 'capacitor' | 'inductor';

export type PassiveParamKey = 'resistance' | 'capacitance' | 'inductance';

export interface PassiveCatalogMeta {
  paramKey: PassiveParamKey;
  unit: string;
  unitName: string;
  defaultValue: number;
  minValue: number;
  maxValue: number;
  placeholder: string;
  symbolPrefix: 'R' | 'C' | 'L';
}

export interface EquipmentPlugin<TState = Record<string, unknown>> {
  typeId: string;
  displayName: string;
  modelBadge?: string;
  category: 'instrument' | 'module' | 'passive' | 'probe';
  defaultSize: { width: number; height: number };
  ports: PortDescriptor[];
  e24Presets?: number[];
  hotReloadable?: boolean;
  passiveMeta?: PassiveCatalogMeta;
  createInitialState: (seed?: number) => TState;
  toNetlistElements: (
    instanceId: string,
    state: TState,
    portNodeMap: Record<string, number>,
  ) => NetlistComponent[];
  PanelComponent?: React.FC<{ instanceId: string; state: TState }>;
}

export interface PassiveEquipmentPlugin extends EquipmentPlugin {
  typeId: PassiveComponentTypeId;
  category: 'passive';
  e24Presets: number[];
  passiveMeta: PassiveCatalogMeta;
}

export const E24_BASE = [
  1.0, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2.0, 2.2, 2.4, 2.7, 3.0, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6,
  6.2, 6.8, 7.5, 8.2, 9.1,
] as const;

export function generateE24Series(minVal: number, maxVal: number): number[] {
  const out: number[] = [];
  if (minVal <= 0 || maxVal < minVal) return out;
  const minDec = Math.floor(Math.log10(minVal));
  const maxDec = Math.ceil(Math.log10(maxVal));
  for (let d = minDec; d <= maxDec; d++) {
    const scale = 10 ** d;
    for (const base of E24_BASE) {
      const val = Number((base * scale).toPrecision(3));
      if (val >= minVal * (1 - 1e-9) && val <= maxVal * (1 + 1e-9)) {
        out.push(val);
      }
    }
  }
  return out;
}

export const RESISTOR_E24_PRESETS = [
  100, 220, 330, 470, 680, 1000, 2200, 4700, 10_000, 47_000, 100_000,
];

export const CAPACITOR_E24_PRESETS = [
  1e-9, 10e-9, 47e-9, 0.1e-6, 0.22e-6, 0.47e-6, 1.0e-6, 10e-6,
];

export const INDUCTOR_E24_PRESETS = [
  100e-6, 1.0e-3, 3.3e-3, 6.6e-3, 10e-3, 33e-3, 100e-3,
];

export const BREADBOARD_WIDTH = 580;
export const BREADBOARD_HEIGHT = 272;
export const BREADBOARD_SVG_OFFSET_Y = 62; // 30px chassis title bar + 32px quick-spawn toolbar
export const BREADBOARD_SVG_HEIGHT = BREADBOARD_HEIGHT - BREADBOARD_SVG_OFFSET_Y; // 210px
export const BREADBOARD_PAD_LEFT = 34;
export const BREADBOARD_COL_PITCH = 8.2;
export const BREADBOARD_COLS = 63;
export const BREADBOARD_RAIL_SLOTS = 50;
export const BREADBOARD_ROW_MAP: Record<string, number> = {
  a: 112,
  b: 122,
  c: 132,
  d: 142,
  e: 152,
  f: 172,
  g: 182,
  h: 192,
  i: 202,
  j: 212,
};

export function breadboardHolePos(row: string, col: number): { offsetX: number; offsetY: number } {
  return {
    offsetX: Math.round(BREADBOARD_PAD_LEFT + (col - 1) * BREADBOARD_COL_PITCH),
    offsetY: BREADBOARD_ROW_MAP[row] ?? 112,
  };
}

export function breadboardRailPos(
  side: 'top' | 'bot',
  polarity: 'pos' | 'neg',
  slot: number,
): { offsetX: number; offsetY: number } {
  const group = Math.floor((slot - 1) / 5);
  const idx = (slot - 1) % 5;
  const x = Math.round(44 + group * 49.2 + idx * 8.2);
  const y =
    side === 'top'
      ? polarity === 'pos'
        ? 82
        : 93
      : polarity === 'pos'
        ? 232
        : 243;
  return { offsetX: x, offsetY: y };
}

/** Maps any breadboard tie-point portId to its electrically shorted bus identifier. */
export function getBreadboardBusId(portId: string): string {
  const railMatch = /^bb-rail-(top|bot)-(pos|neg)(?:-\d+)?$/.exec(portId);
  if (railMatch) {
    return `bb-rail-${railMatch[1]}-${railMatch[2]}`;
  }
  const holeMatch = /^bb-([a-j])-(\d+)$/.exec(portId);
  if (holeMatch) {
    const row = holeMatch[1];
    const col = Number(holeMatch[2]);
    const half = row <= 'e' ? 'top' : 'bot';
    return `bb-bus-${half}-${col}`;
  }
  return portId;
}

const BREADBOARD_STATIC_PORTS: PortDescriptor[] = [
  {
    id: 'bb-rail-top-pos',
    label: '+ Rail (Top)',
    connectorType: 'breadboard-hole',
    ...breadboardRailPos('top', 'pos', 1),
    exitNormal: [0, -1],
    color: '#EF4444',
  },
  {
    id: 'bb-rail-top-neg',
    label: '- GND Rail (Top)',
    connectorType: 'breadboard-hole',
    ...breadboardRailPos('top', 'neg', 1),
    exitNormal: [0, -1],
    isGroundClip: true,
    color: '#71717A',
  },
  {
    id: 'bb-a-10',
    label: 'Strip 10 (a–e)',
    connectorType: 'breadboard-hole',
    ...breadboardHolePos('a', 10),
    exitNormal: [0, -1],
  },
  {
    id: 'bb-e-10',
    label: 'Strip 10 (e)',
    connectorType: 'breadboard-hole',
    ...breadboardHolePos('e', 10),
    exitNormal: [0, 1],
  },
  {
    id: 'bb-a-20',
    label: 'Strip 20 (a–e)',
    connectorType: 'breadboard-hole',
    ...breadboardHolePos('a', 20),
    exitNormal: [0, -1],
  },
  {
    id: 'bb-e-20',
    label: 'Strip 20 (e)',
    connectorType: 'breadboard-hole',
    ...breadboardHolePos('e', 20),
    exitNormal: [0, 1],
  },
  {
    id: 'bb-a-30',
    label: 'Strip 30 (a–e)',
    connectorType: 'breadboard-hole',
    ...breadboardHolePos('a', 30),
    exitNormal: [0, -1],
  },
  {
    id: 'bb-e-30',
    label: 'Strip 30 (e)',
    connectorType: 'breadboard-hole',
    ...breadboardHolePos('e', 30),
    exitNormal: [0, 1],
  },
  {
    id: 'bb-rail-bot-pos',
    label: '+ Rail (Bottom)',
    connectorType: 'breadboard-hole',
    ...breadboardRailPos('bot', 'pos', 1),
    exitNormal: [0, 1],
    color: '#EF4444',
  },
  {
    id: 'bb-rail-bot-neg',
    label: '- GND Rail (Bottom)',
    connectorType: 'breadboard-hole',
    ...breadboardRailPos('bot', 'neg', 1),
    exitNormal: [0, 1],
    isGroundClip: true,
    color: '#71717A',
  },
];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const pluginRegistry = new Map<string, EquipmentPlugin<any>>();

export function registerEquipmentPlugin<TState>(plugin: EquipmentPlugin<TState>): void {
  pluginRegistry.set(plugin.typeId, plugin);
}

export function registerEquipmentPanel<TState>(
  typeId: string,
  panel: React.FC<{ instanceId: string; state: TState }>,
): void {
  const existing = pluginRegistry.get(typeId);
  if (existing) {
    existing.PanelComponent = panel as EquipmentPlugin['PanelComponent'];
  }
}

export function getEquipmentPlugin(typeId: string): EquipmentPlugin | undefined {
  return pluginRegistry.get(typeId);
}

export function listEquipmentPlugins(): EquipmentPlugin[] {
  return Array.from(pluginRegistry.values());
}

export function listPassiveComponentPlugins(): PassiveEquipmentPlugin[] {
  return listEquipmentPlugins().filter(
    (p): p is PassiveEquipmentPlugin =>
      p.category === 'passive' && Boolean(p.passiveMeta) && Array.isArray(p.e24Presets),
  );
}

export function getPassiveComponentPlugin(
  typeId: PassiveComponentTypeId,
): PassiveEquipmentPlugin | undefined {
  const plugin = pluginRegistry.get(typeId);
  if (
    plugin &&
    plugin.category === 'passive' &&
    plugin.passiveMeta &&
    Array.isArray(plugin.e24Presets)
  ) {
    return plugin as PassiveEquipmentPlugin;
  }
  return undefined;
}

/** Resolves either a static plugin port or any dynamic 830-point breadboard tie-point ID. */
export function resolvePortDescriptor(typeId: string, portId: string): PortDescriptor | null {
  const plugin = pluginRegistry.get(typeId);
  if (!plugin) return null;
  const direct = plugin.ports.find((p) => p.id === portId);
  if (direct) return direct;

  if (typeId === 'breadboard') {
    const holeMatch = /^bb-([a-j])-(\d+)$/.exec(portId);
    if (holeMatch) {
      const row = holeMatch[1];
      const col = Number(holeMatch[2]);
      if (col >= 1 && col <= 63) {
        return {
          id: portId,
          label: `${row.toUpperCase()}${col}`,
          connectorType: 'breadboard-hole',
          ...breadboardHolePos(row, col),
          exitNormal: row <= 'e' ? [0, -1] : [0, 1],
        };
      }
    }
    const railMatch = /^bb-rail-(top|bot)-(pos|neg)-(\d+)$/.exec(portId);
    if (railMatch) {
      const side = railMatch[1] as 'top' | 'bot';
      const pol = railMatch[2] as 'pos' | 'neg';
      const slot = Number(railMatch[3]);
      if (slot >= 1 && slot <= 50) {
        return {
          id: portId,
          label: `${side === 'top' ? 'Top' : 'Bottom'} ${pol === 'pos' ? '+' : '-'} Rail (${slot})`,
          connectorType: 'breadboard-hole',
          ...breadboardRailPos(side, pol, slot),
          exitNormal: side === 'top' ? [0, -1] : [0, 1],
          isGroundClip: pol === 'neg',
          color: pol === 'pos' ? '#EF4444' : '#71717A',
        };
      }
    }
  }

  return null;
}

export function arePortsCompatible(a: PortDescriptor, b: PortDescriptor): boolean {
  const ta = a.connectorType;
  const tb = b.connectorType;

  // Prevent accidental direct red/black banana short clicks across bench jack colors.
  if (
    (ta === 'banana-red' && tb === 'banana-black') ||
    (ta === 'banana-black' && tb === 'banana-red')
  ) {
    return false;
  }

  if (ta === 'breadboard-hole' || tb === 'breadboard-hole') {
    return true;
  }
  if (ta === 'header-pin' || tb === 'header-pin') {
    return true;
  }
  if (ta === 'bnc' || tb === 'bnc') {
    return ta === tb || ta === 'alligator' || tb === 'alligator';
  }
  if (ta === 'alligator' && tb === 'alligator') {
    return true;
  }
  return ta === tb;
}

export function resolveCableVisual(
  from: PortDescriptor,
  to: PortDescriptor,
): { style: CableStyle; color: string } {
  if (from.isGroundClip || to.isGroundClip) {
    if (from.connectorType === 'banana-black' || to.connectorType === 'banana-black') {
      return { style: 'banana-black', color: '#3F3F46' };
    }
    return { style: 'alligator-gnd', color: '#27272A' };
  }
  if (from.connectorType === 'banana-red' || to.connectorType === 'banana-red') {
    return { style: 'banana-red', color: '#DC2626' };
  }
  if (from.connectorType === 'banana-black' || to.connectorType === 'banana-black') {
    return { style: 'banana-black', color: '#3F3F46' };
  }
  if (from.connectorType === 'bnc' && to.connectorType === 'bnc') {
    return { style: 'bnc', color: '#52525B' };
  }
  if (from.connectorType === 'bnc' || to.connectorType === 'bnc') {
    return {
      style: 'bnc-probe',
      color: from.color ?? to.color ?? '#FACC15',
    };
  }
  return {
    style: 'jumper',
    color: from.color ?? to.color ?? '#22D3EE',
  };
}

// Register built-in Phase 3 / Phase 4 lab instruments & passives
registerEquipmentPlugin({
  typeId: 'oscilloscope',
  displayName: 'Digital Oscilloscope',
  modelBadge: 'DS-1054W',
  category: 'instrument',
  defaultSize: { width: 780, height: 430 },
  ports: [
    {
      id: 'ch1-sig',
      label: 'CH1 Probe',
      connectorType: 'bnc',
      offsetX: 92,
      offsetY: 408,
      exitNormal: [0, 1],
      color: '#FACC15',
    },
    {
      id: 'ch1-gnd',
      label: 'CH1 GND Clip',
      connectorType: 'alligator',
      offsetX: 132,
      offsetY: 408,
      exitNormal: [0, 1],
      isGroundClip: true,
      color: '#FACC15',
    },
    {
      id: 'ch2-sig',
      label: 'CH2 Probe',
      connectorType: 'bnc',
      offsetX: 232,
      offsetY: 408,
      exitNormal: [0, 1],
      color: '#22D3EE',
    },
    {
      id: 'ch2-gnd',
      label: 'CH2 GND Clip',
      connectorType: 'alligator',
      offsetX: 272,
      offsetY: 408,
      exitNormal: [0, 1],
      isGroundClip: true,
      color: '#22D3EE',
    },
    {
      id: 'ch3-sig',
      label: 'CH3 Probe',
      connectorType: 'bnc',
      offsetX: 372,
      offsetY: 408,
      exitNormal: [0, 1],
      color: '#E879F9',
    },
    {
      id: 'ch3-gnd',
      label: 'CH3 GND Clip',
      connectorType: 'alligator',
      offsetX: 412,
      offsetY: 408,
      exitNormal: [0, 1],
      isGroundClip: true,
      color: '#E879F9',
    },
    {
      id: 'ch4-sig',
      label: 'CH4 Probe',
      connectorType: 'bnc',
      offsetX: 512,
      offsetY: 408,
      exitNormal: [0, 1],
      color: '#3B82F6',
    },
    {
      id: 'ch4-gnd',
      label: 'CH4 GND Clip',
      connectorType: 'alligator',
      offsetX: 552,
      offsetY: 408,
      exitNormal: [0, 1],
      isGroundClip: true,
      color: '#3B82F6',
    },
  ],
  createInitialState: () => ({}),
  toNetlistElements: () => [],
});

registerEquipmentPlugin({
  typeId: 'signal-generator',
  displayName: 'Function Generator',
  modelBadge: 'FG-1000',
  category: 'instrument',
  defaultSize: { width: 360, height: 242 },
  ports: [
    {
      id: 'sig-out',
      label: '50Ω Output BNC',
      connectorType: 'bnc',
      offsetX: 306,
      offsetY: 214,
      exitNormal: [0, 1],
      color: '#CBD5E1',
    },
    {
      id: 'sig-gnd',
      label: 'Output GND Shield',
      connectorType: 'alligator',
      offsetX: 336,
      offsetY: 214,
      exitNormal: [0, 1],
      isGroundClip: true,
    },
  ],
  createInitialState: () => ({}),
  toNetlistElements: () => [],
});

registerEquipmentPlugin({
  typeId: 'power-supply',
  displayName: 'DC Power Supply',
  modelBadge: 'PSU-3005',
  category: 'instrument',
  defaultSize: { width: 360, height: 150 },
  ports: [
    {
      id: 'psu-pos',
      label: '+V DC Output',
      connectorType: 'banana-red',
      offsetX: 304,
      offsetY: 112,
      exitNormal: [1, 0],
      color: '#DC2626',
    },
    {
      id: 'psu-neg',
      label: '- GND Return',
      connectorType: 'banana-black',
      offsetX: 336,
      offsetY: 112,
      exitNormal: [1, 0],
      isGroundClip: true,
    },
  ],
  createInitialState: () => ({}),
  toNetlistElements: () => [],
});

registerEquipmentPlugin({
  typeId: 'buffer-board',
  displayName: 'NE5532 Buffer Board',
  modelBadge: 'BUF-5532',
  category: 'module',
  defaultSize: { width: 320, height: 180 },
  hotReloadable: true,
  ports: [
    {
      id: 'buf-neg',
      label: '(-) GND Banana',
      connectorType: 'banana-black',
      offsetX: 28,
      offsetY: 66,
      exitNormal: [-1, 0],
      isGroundClip: true,
    },
    {
      id: 'buf-in',
      label: 'Signal In BNC',
      connectorType: 'bnc',
      offsetX: 28,
      offsetY: 108,
      exitNormal: [-1, 0],
      color: '#CBD5E1',
    },
    {
      id: 'buf-pos',
      label: '(+) +15V Banana',
      connectorType: 'banana-red',
      offsetX: 28,
      offsetY: 150,
      exitNormal: [-1, 0],
      color: '#DC2626',
    },
    {
      id: 'buf-vout1',
      label: 'Vout 1',
      connectorType: 'header-pin',
      offsetX: 204,
      offsetY: 152,
      exitNormal: [0, 1],
      color: '#FACC15',
    },
    {
      id: 'buf-gnd',
      label: 'GND',
      connectorType: 'header-pin',
      offsetX: 244,
      offsetY: 152,
      exitNormal: [0, 1],
      isGroundClip: true,
    },
    {
      id: 'buf-vout2',
      label: 'Vout 2',
      connectorType: 'header-pin',
      offsetX: 284,
      offsetY: 152,
      exitNormal: [0, 1],
      color: '#22D3EE',
    },
  ],
  createInitialState: () => ({ switchRoute: 'VIN1' }),
  toNetlistElements: () => [],
});

registerEquipmentPlugin({
  typeId: 'breadboard',
  displayName: 'Solderless Breadboard',
  modelBadge: 'BB-830',
  category: 'module',
  defaultSize: { width: BREADBOARD_WIDTH, height: BREADBOARD_HEIGHT },
  ports: BREADBOARD_STATIC_PORTS,
  createInitialState: () => ({}),
  toNetlistElements: () => [],
});

registerEquipmentPlugin({
  typeId: 'multimeter',
  displayName: 'Virtual Multimeter',
  modelBadge: 'DMM-4500',
  category: 'probe',
  defaultSize: { width: 210, height: 332 },
  ports: [
    {
      id: 'dmm-red',
      label: 'V Ω mA Red',
      connectorType: 'banana-red',
      offsetX: 72,
      offsetY: 304,
      exitNormal: [0, 1],
      color: '#DC2626',
    },
    {
      id: 'dmm-com',
      label: 'COM Black',
      connectorType: 'banana-black',
      offsetX: 138,
      offsetY: 304,
      exitNormal: [0, 1],
      isGroundClip: true,
    },
  ],
  createInitialState: () => ({ mode: 'OHM' }),
  toNetlistElements: () => [],
});

export interface ResistorState {
  resistance: number;
}

registerEquipmentPlugin<ResistorState>({
  typeId: 'resistor',
  displayName: 'Resistor',
  category: 'passive',
  defaultSize: { width: 64, height: 24 },
  ports: [
    {
      id: 'lead-a',
      label: 'Lead A',
      connectorType: 'header-pin',
      offsetX: 0,
      offsetY: 12,
      exitNormal: [-1, 0],
    },
    {
      id: 'lead-b',
      label: 'Lead B',
      connectorType: 'header-pin',
      offsetX: 64,
      offsetY: 12,
      exitNormal: [1, 0],
    },
  ],
  e24Presets: RESISTOR_E24_PRESETS,
  hotReloadable: true,
  passiveMeta: {
    paramKey: 'resistance',
    unit: 'Ω',
    unitName: 'Ohms',
    defaultValue: 1000,
    minValue: 0.1,
    maxValue: 100e6,
    placeholder: 'e.g. 4.7k, 220, 10k',
    symbolPrefix: 'R',
  },
  createInitialState: () => ({ resistance: 1000 }),
  toNetlistElements: (instanceId, state, portNodeMap) => [
    {
      id: instanceId,
      kind: 'resistor',
      nodeA: portNodeMap['lead-a'] ?? 0,
      nodeB: portNodeMap['lead-b'] ?? 0,
      value: state.resistance,
    },
  ],
});

export interface CapacitorState {
  capacitance: number;
}

registerEquipmentPlugin<CapacitorState>({
  typeId: 'capacitor',
  displayName: 'Capacitor',
  category: 'passive',
  defaultSize: { width: 48, height: 28 },
  ports: [
    {
      id: 'lead-a',
      label: 'Lead A',
      connectorType: 'header-pin',
      offsetX: 0,
      offsetY: 14,
      exitNormal: [-1, 0],
    },
    {
      id: 'lead-b',
      label: 'Lead B',
      connectorType: 'header-pin',
      offsetX: 48,
      offsetY: 14,
      exitNormal: [1, 0],
    },
  ],
  e24Presets: CAPACITOR_E24_PRESETS,
  hotReloadable: true,
  passiveMeta: {
    paramKey: 'capacitance',
    unit: 'F',
    unitName: 'Farads',
    defaultValue: 0.1e-6,
    minValue: 1e-12,
    maxValue: 1,
    placeholder: 'e.g. 0.47u, 100n, 1u',
    symbolPrefix: 'C',
  },
  createInitialState: () => ({ capacitance: 0.1e-6 }),
  toNetlistElements: (instanceId, state, portNodeMap) => [
    {
      id: instanceId,
      kind: 'capacitor',
      nodeA: portNodeMap['lead-a'] ?? 0,
      nodeB: portNodeMap['lead-b'] ?? 0,
      value: state.capacitance,
    },
  ],
});

export interface InductorState {
  inductance: number;
  seriesResistance: number; // Hidden internal winding resistance (6..30 Ohm)
}

registerEquipmentPlugin<InductorState>({
  typeId: 'inductor',
  displayName: 'Inductor',
  category: 'passive',
  defaultSize: { width: 64, height: 28 },
  ports: [
    {
      id: 'lead-a',
      label: 'Lead A',
      connectorType: 'header-pin',
      offsetX: 0,
      offsetY: 14,
      exitNormal: [-1, 0],
    },
    {
      id: 'lead-b',
      label: 'Lead B',
      connectorType: 'header-pin',
      offsetX: 64,
      offsetY: 14,
      exitNormal: [1, 0],
    },
  ],
  e24Presets: INDUCTOR_E24_PRESETS,
  hotReloadable: true,
  passiveMeta: {
    paramKey: 'inductance',
    unit: 'H',
    unitName: 'Henries',
    defaultValue: 3.3e-3,
    minValue: 1e-9,
    maxValue: 100,
    placeholder: 'e.g. 3.3m, 10m, 470u',
    symbolPrefix: 'L',
  },
  createInitialState: (seed = 1) => ({
    inductance: 3.3e-3,
    seriesResistance: generateInductorResistance(seed),
  }),
  toNetlistElements: (instanceId, state, portNodeMap) => [
    {
      id: instanceId,
      kind: 'inductor',
      nodeA: portNodeMap['lead-a'] ?? 0,
      nodeB: portNodeMap['lead-b'] ?? 0,
      value: state.inductance,
      seriesResistance: state.seriesResistance,
    },
  ],
});
