import { create } from 'zustand';
import {
  arePortsCompatible,
  getBreadboardBusId,
  getEquipmentPlugin,
  getPassiveComponentPlugin,
  resolveCableVisual,
  resolvePortDescriptor,
  type CableStyle,
  type PassiveComponentTypeId,
} from '../registry/equipmentRegistry';
import {
  type BufferBoardConfig,
  createSimulationEngine,
  type EngineBackend,
  generateInductorResistance,
  type ISimulationEngine,
  type MultimeterReading,
  type NetlistComponent,
  type NetlistPayload,
  type OscilloscopeConfig,
  type OscilloscopeFrameView,
  type PowerSupplyConfig,
  type ScopeProbeBinding,
  type SignalGenConfig,
} from '../wasm/engineBridge';
import {
  createInitialExamTierProgress,
  evaluateExamTiers,
  type ExamTierProgressState,
} from './examTiers';
import {
  type ActiveFaultSession,
  createFaultMutation,
  type FaultId,
  type FaultVerificationResult,
  type FaultWorkbenchSnapshot,
  pickRandomFaultId,
  verifyFaultFix,
} from './faults';
import {
  buildPresetConfiguration,
  createBaseScopeConfig,
  type ExamPresetId,
  parseWorkbenchJson,
  type PresetSubMode,
  type PulseVariant,
  serializeWorkbenchJson,
} from './presets';

export interface InstrumentInstance {
  id: string;
  typeId: string;
  x: number;
  y: number;
  zIndex: number;
  visible: boolean;
}

export interface PortEndpoint {
  instanceId: string;
  portId: string;
}

export interface WorkbenchCable {
  id: string;
  from: PortEndpoint;
  to: PortEndpoint;
  style: CableStyle;
  color: string;
}

export interface PendingCable {
  from: PortEndpoint;
  cursorWorldX: number;
  cursorWorldY: number;
}

export interface PlacedPassiveComponent {
  id: string;
  typeId: PassiveComponentTypeId;
  breadboardId: string;
  pinA: string;
  pinB: string;
  state: Record<string, number>;
}

export interface PlacingComponentDraft {
  typeId: PassiveComponentTypeId;
  value: number;
  pinA: string | null;
}

export interface ViewportState {
  panX: number;
  panY: number;
  zoom: number;
}

export type MultimeterMode = 'OHM' | 'CAP' | 'IND' | 'VDC' | 'VAC' | 'CONT';

export type ScopeActiveMenu =
  | 'CH1'
  | 'CH2'
  | 'CH3'
  | 'CH4'
  | 'MEASURE'
  | 'CURSOR'
  | 'MATH'
  | 'TRIGGER';

export interface ScopeCursorState {
  enabled: boolean;
  c1Div: number;
  c2Div: number;
  sourceA: 0 | 1 | 2 | 3;
  sourceB: 0 | 1 | 2 | 3;
  snapMode: 'off' | 'zero-crossing' | 'peak';
}

export interface CompiledNetlistBundle {
  payload: NetlistPayload;
  bufferConfig: BufferBoardConfig;
  dmmNodeA: number | null;
  dmmNodeB: number | null;
  portNodeMap: Map<string, number>;
}

export const DEFAULT_BENCH_LAYOUT: InstrumentInstance[] = [
  { id: 'psu-1', typeId: 'power-supply', x: 32, y: 20, zIndex: 1, visible: true },
  { id: 'siggen-1', typeId: 'signal-generator', x: 32, y: 188, zIndex: 2, visible: true },
  { id: 'buffer-1', typeId: 'buffer-board', x: 32, y: 448, zIndex: 3, visible: true },
  { id: 'scope-1', typeId: 'oscilloscope', x: 420, y: 20, zIndex: 4, visible: true },
  { id: 'breadboard-1', typeId: 'breadboard', x: 420, y: 466, zIndex: 5, visible: true },
  { id: 'dmm-1', typeId: 'multimeter', x: 1020, y: 466, zIndex: 6, visible: true },
];

export const DEFAULT_PSU_CONFIG: PowerSupplyConfig = {
  powerOn: true,
  voltageSet: 15.0,
  currentLimitAmps: 0.5,
};

export const DEFAULT_SIG_GEN_CONFIG: SignalGenConfig = {
  outputEnabled: true,
  waveform: 'sine',
  frequencyHz: 1000,
  amplitudeVpp: 4.0,
  dcOffsetVolts: 4.0,
  amModIndex: 0.5,
  amModFreqHz: 1000,
  outputImpedanceOhms: 50,
};

export const DEFAULT_SCOPE_CONFIG: OscilloscopeConfig = {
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
};

function areNodesConnected(wires: [number, number][], start: number, target: number): boolean {
  if (start === target) return true;
  const visited = new Set<number>([start]);
  const queue = [start];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const [a, b] of wires) {
      const next = a === cur ? b : b === cur ? a : -1;
      if (next !== -1 && !visited.has(next)) {
        if (next === target) return true;
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return false;
}

function canonicalPortKey(instanceId: string, portId: string): string {
  if (instanceId.startsWith('breadboard')) {
    return `${instanceId}:${getBreadboardBusId(portId)}`;
  }
  return `${instanceId}:${portId}`;
}

export function buildNetlistPayload(
  cables: WorkbenchCable[],
  placedComponents: PlacedPassiveComponent[],
  bufferSwitchRoute: 'VIN1' | 'VIN2',
): CompiledNetlistBundle {
  const portNodeMap = new Map<string, number>();
  let nextNode = 1;

  const getOrAllocNode = (instanceId: string, portId: string): number => {
    const key = canonicalPortKey(instanceId, portId);
    const existing = portNodeMap.get(key);
    if (existing !== undefined) return existing;
    const allocated = nextNode++;
    portNodeMap.set(key, allocated);
    return allocated;
  };

  const psuPosNode = getOrAllocNode('psu-1', 'psu-pos');
  const psuNegNode = getOrAllocNode('psu-1', 'psu-neg');
  const sigGenOutNode = getOrAllocNode('siggen-1', 'sig-out');
  const sigGenGndNode = getOrAllocNode('siggen-1', 'sig-gnd');

  const bufVccNode = getOrAllocNode('buffer-1', 'buf-pos');
  const bufNegNode = getOrAllocNode('buffer-1', 'buf-neg');
  const bufInNode = getOrAllocNode('buffer-1', 'buf-in');
  const bufVout1Node = getOrAllocNode('buffer-1', 'buf-vout1');
  const bufGndNode = getOrAllocNode('buffer-1', 'buf-gnd');
  const bufVout2Node = getOrAllocNode('buffer-1', 'buf-vout2');

  const wires: [number, number][] = [[bufNegNode, bufGndNode]];
  const groundNodes = [psuNegNode, sigGenGndNode];

  const scopeBindings: ScopeProbeBinding[] = [
    { channel: 0, signalNode: null, groundNode: null },
    { channel: 1, signalNode: null, groundNode: null },
    { channel: 2, signalNode: null, groundNode: null },
    { channel: 3, signalNode: null, groundNode: null },
  ];

  let dmmNodeA: number | null = null;
  let dmmNodeB: number | null = null;

  for (const cable of cables) {
    const endpoints: [PortEndpoint, PortEndpoint] = [cable.from, cable.to];
    let handledAsProbe = false;

    for (let i = 0; i < 2; i++) {
      const ep = endpoints[i];
      const other = endpoints[1 - i];

      const scopeMatch = /^ch([1-4])-(sig|gnd)$/.exec(ep.portId);
      if (ep.instanceId === 'scope-1' && scopeMatch) {
        const chIdx = Number(scopeMatch[1]) - 1;
        const targetNode = getOrAllocNode(other.instanceId, other.portId);
        if (scopeMatch[2] === 'sig') {
          scopeBindings[chIdx].signalNode = targetNode;
        } else {
          scopeBindings[chIdx].groundNode = targetNode;
        }
        handledAsProbe = true;
        break;
      }

      if (ep.instanceId === 'dmm-1' && (ep.portId === 'dmm-red' || ep.portId === 'dmm-com')) {
        const targetNode = getOrAllocNode(other.instanceId, other.portId);
        if (ep.portId === 'dmm-red') dmmNodeA = targetNode;
        else dmmNodeB = targetNode;
        handledAsProbe = true;
        break;
      }
    }

    if (!handledAsProbe) {
      const nodeA = getOrAllocNode(cable.from.instanceId, cable.from.portId);
      const nodeB = getOrAllocNode(cable.to.instanceId, cable.to.portId);
      if (nodeA !== nodeB) {
        wires.push([nodeA, nodeB]);
      }
    }
  }

  const components: NetlistComponent[] = [];
  for (const comp of placedComponents) {
    const plugin = getEquipmentPlugin(comp.typeId);
    if (!plugin) continue;
    const nodeA = getOrAllocNode(comp.breadboardId, comp.pinA);
    const nodeB = getOrAllocNode(comp.breadboardId, comp.pinB);
    const elements = plugin.toNetlistElements(comp.id, comp.state, {
      'lead-a': nodeA,
      'lead-b': nodeB,
    });
    components.push(...elements);
  }

  const activeScopeProbes = scopeBindings.filter(
    (p) => p.signalNode !== null || p.groundNode !== null,
  );

  // Only route buffer nodes into BufferBoardConfig when connected externally.
  const isPortConnected = (instanceId: string, portId: string): boolean =>
    cables.some(
      (c) =>
        (c.from.instanceId === instanceId && c.from.portId === portId) ||
        (c.to.instanceId === instanceId && c.to.portId === portId),
    );

  const bufferHasPowerWire =
    isPortConnected('psu-1', 'psu-pos') &&
    areNodesConnected(wires, psuPosNode, bufVccNode) &&
    (areNodesConnected(wires, bufGndNode, psuNegNode) ||
      areNodesConnected(wires, bufGndNode, sigGenGndNode));

  const bufferConfig: BufferBoardConfig = {
    switchRoute: bufferSwitchRoute,
    vccNodeId: bufferHasPowerWire ? bufVccNode : null,
    gndNodeId: bufferHasPowerWire ? bufGndNode : null,
    signalInNodeId: isPortConnected('buffer-1', 'buf-in') ? bufInNode : null,
    vout1NodeId: isPortConnected('buffer-1', 'buf-vout1') ? bufVout1Node : null,
    vout2NodeId: isPortConnected('buffer-1', 'buf-vout2') ? bufVout2Node : null,
  };

  return {
    payload: {
      wires,
      groundNodes,
      sigGenOutNode: isPortConnected('siggen-1', 'sig-out') ? sigGenOutNode : null,
      psuPosNode: isPortConnected('psu-1', 'psu-pos') ? psuPosNode : null,
      psuNegNode,
      components,
      scopeProbes: activeScopeProbes,
    },
    bufferConfig,
    dmmNodeA,
    dmmNodeB,
    portNodeMap,
  };
}

export interface WorkbenchState {
  viewport: ViewportState;
  instruments: InstrumentInstance[];
  cables: WorkbenchCable[];
  cableUndoStack: WorkbenchCable[];
  undoToastCableId: string | null;
  pendingCable: PendingCable | null;
  placedComponents: PlacedPassiveComponent[];
  psu: PowerSupplyConfig;
  sigGen: SignalGenConfig;
  scope: OscilloscopeConfig;
  bufferSwitchRoute: 'VIN1' | 'VIN2';
  bufferConfig: BufferBoardConfig;
  dmmMode: MultimeterMode;
  dmmNodeA: number | null;
  dmmNodeB: number | null;
  dmmReading: MultimeterReading;
  scopeActiveMenu: ScopeActiveMenu;
  scopeSelectedChannel: 0 | 1 | 2 | 3;
  scopeMeasureChannel: 0 | 1 | 2 | 3;
  scopeFftFullscreen: boolean;
  scopeCursors: ScopeCursorState;
  selectedComponentId: string | null;
  repinningComponentId: string | null;
  repinFirstHole: string | null;
  placingComponentDraft: PlacingComponentDraft | null;
  nextComponentCounter: number;
  activeMode: 'sandbox' | 'preset';
  activePresetId: ExamPresetId | null;
  presetSubMode: PresetSubMode;
  pulseVariant: PulseVariant;
  activeFault: ActiveFaultSession | null;
  preFaultSnapshot: FaultWorkbenchSnapshot | null;
  faultFeedback: FaultVerificationResult | null;
  faultsSolvedCount: number;
  examDrawerOpen: boolean;
  examTiers: ExamTierProgressState;
  examEvalAccumSec: number;
  engine: ISimulationEngine | null;
  engineBackend: EngineBackend | null;
  latestFrame: OscilloscopeFrameView | null;

  // Viewport actions
  setViewport: (patch: Partial<ViewportState>) => void;
  panBy: (dx: number, dy: number) => void;
  zoomAt: (
    nextZoom: number,
    clientX: number,
    clientY: number,
    containerRect: { left: number; top: number; width: number; height: number },
  ) => void;
  resetZoom: () => void;
  fitBench: (viewportWidth: number, viewportHeight: number) => void;
  autoArrange: () => void;

  // Instrument actions
  moveInstrument: (id: string, x: number, y: number) => void;
  bringToFront: (id: string) => void;
  toggleInstrumentVisibility: (id: string) => void;

  // Cable actions
  startCable: (from: PortEndpoint, cursorWorldX: number, cursorWorldY: number) => void;
  updatePendingCursor: (worldX: number, worldY: number) => void;
  completeCable: (to: PortEndpoint) => boolean;
  cancelPendingCable: () => void;
  removeCable: (cableId: string) => void;
  undoCable: () => void;
  clearUndoToast: () => void;

  // Passive & live hot-reload actions
  addPlacedComponent: (comp: PlacedPassiveComponent) => void;
  removePlacedComponent: (id: string) => void;
  hotReloadComponentParam: (
    id: string,
    param: 'resistance' | 'capacitance' | 'inductance',
    value: number,
  ) => void;
  setSelectedComponentId: (id: string | null) => void;
  spawnPassiveComponent: (
    typeId: PassiveComponentTypeId,
    initialValue: number,
    pins?: { pinA: string; pinB: string; breadboardId?: string },
  ) => PlacedPassiveComponent;
  startPlacingComponent: (typeId: PassiveComponentTypeId, value: number) => void;
  selectPlacementHole: (portId: string, breadboardId?: string) => PlacedPassiveComponent | null;
  cancelPlacingComponent: () => void;
  movePlacedComponentPins: (id: string, pinA: string, pinB: string) => void;
  startRepinComponent: (id: string) => void;
  selectRepinHole: (portId: string) => void;
  cancelRepinComponent: () => void;

  // Instrument controls
  updatePsu: (patch: Partial<PowerSupplyConfig>) => void;
  updateSigGen: (patch: Partial<SignalGenConfig>) => void;
  updateScope: (patch: Partial<OscilloscopeConfig>) => void;
  updateScopeChannel: (
    chIndex: 0 | 1 | 2 | 3,
    patch: Partial<OscilloscopeConfig['channels'][0]>,
  ) => void;
  setScopeActiveMenu: (menu: ScopeActiveMenu) => void;
  setScopeSelectedChannel: (ch: 0 | 1 | 2 | 3) => void;
  setScopeMeasureChannel: (ch: 0 | 1 | 2 | 3) => void;
  setScopeFftFullscreen: (fullscreen: boolean) => void;
  updateScopeCursors: (patch: Partial<ScopeCursorState>) => void;
  setBufferSwitchRoute: (route: 'VIN1' | 'VIN2') => void;
  setDmmMode: (mode: MultimeterMode) => void;
  snapDmmProbesToComponent: (componentId: string) => boolean;
  disconnectDmmProbes: () => void;

  // Phase 5: Presets, Sandbox JSON, Guided Exam Tiers & Fault Simulator
  loadSandbox: () => void;
  loadPreset: (
    presetId: ExamPresetId,
    subMode?: PresetSubMode,
    options?: { seed?: number; pulseVariant?: PulseVariant },
  ) => void;
  setPulseVariant: (variant: PulseVariant) => void;
  exportCircuitJson: () => string;
  importCircuitJson: (rawJson: string) => { ok: true } | { ok: false; error: string };
  injectRandomFault: (options?: { faultId?: FaultId; seed?: number }) => ActiveFaultSession;
  revealFaultHint: () => void;
  verifyActiveFault: () => FaultVerificationResult | null;
  clearFaultSession: () => void;
  toggleExamDrawer: () => void;
  setExamDrawerOpen: (open: boolean) => void;
  resetExamProgress: () => void;
  evaluateExamTiersNow: (dtSec?: number) => void;

  // Engine lifecycle
  initEngine: (options?: { forceFallback?: boolean }) => Promise<void>;
  syncNetlistToEngine: () => void;
  stepSimulation: (dtWallSec: number) => OscilloscopeFrameView | null;
  runScopeAutoset: () => void;
  disposeEngine: () => void;
}

const MIN_ZOOM = 0.4;
const MAX_ZOOM = 2.0;

function clampZoom(z: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
}

export function getPortWorldPosition(
  instruments: InstrumentInstance[],
  endpoint: PortEndpoint,
): { x: number; y: number; exitNormal: [number, number] } | null {
  const inst = instruments.find((i) => i.id === endpoint.instanceId);
  if (!inst) return null;
  const port = resolvePortDescriptor(inst.typeId, endpoint.portId);
  if (!port) return null;
  return {
    x: inst.x + port.offsetX,
    y: inst.y + port.offsetY,
    exitNormal: port.exitNormal,
  };
}

function cloneFaultSnapshot(snap: FaultWorkbenchSnapshot): FaultWorkbenchSnapshot {
  return {
    cables: snap.cables.map((c) => ({ ...c, from: { ...c.from }, to: { ...c.to } })),
    placedComponents: snap.placedComponents.map((p) => ({ ...p, state: { ...p.state } })),
    psu: { ...snap.psu },
    sigGen: { ...snap.sigGen },
    scope: {
      ...snap.scope,
      channels: snap.scope.channels.map((ch) => ({ ...ch })) as OscilloscopeConfig['channels'],
    },
    bufferSwitchRoute: snap.bufferSwitchRoute,
  };
}

// Monotonic sequence guard preventing React StrictMode mount/unmount/remount races.
let engineInitSeq = 0;

export const useWorkbenchStore = create<WorkbenchState>((set, get) => ({
  viewport: { panX: 24, panY: 12, zoom: 1.0 },
  instruments: DEFAULT_BENCH_LAYOUT.map((i) => ({ ...i })),
  cables: [],
  cableUndoStack: [],
  undoToastCableId: null,
  pendingCable: null,
  placedComponents: [],
  psu: { ...DEFAULT_PSU_CONFIG },
  sigGen: { ...DEFAULT_SIG_GEN_CONFIG },
  scope: {
    ...DEFAULT_SCOPE_CONFIG,
    channels: DEFAULT_SCOPE_CONFIG.channels.map((c) => ({ ...c })) as OscilloscopeConfig['channels'],
  },
  bufferSwitchRoute: 'VIN1',
  bufferConfig: {
    switchRoute: 'VIN1',
    vccNodeId: null,
    gndNodeId: null,
    signalInNodeId: null,
    vout1NodeId: null,
    vout2NodeId: null,
  },
  dmmMode: 'OHM',
  dmmNodeA: null,
  dmmNodeB: null,
  dmmReading: {
    displayValue: 'OL',
    unit: '',
    continuityBeep: false,
    liveCircuitBlocked: false,
  },
  scopeActiveMenu: 'CH1',
  scopeSelectedChannel: 0,
  scopeMeasureChannel: 0,
  scopeFftFullscreen: false,
  scopeCursors: {
    enabled: false,
    c1Div: 4.0,
    c2Div: 6.0,
    sourceA: 0,
    sourceB: 1,
    snapMode: 'zero-crossing',
  },
  selectedComponentId: null,
  repinningComponentId: null,
  repinFirstHole: null,
  placingComponentDraft: null,
  nextComponentCounter: 1,
  activeMode: 'sandbox',
  activePresetId: null,
  presetSubMode: 'pre-wired',
  pulseVariant: 'rc',
  activeFault: null,
  preFaultSnapshot: null,
  faultFeedback: null,
  faultsSolvedCount: 0,
  examDrawerOpen: false,
  examTiers: createInitialExamTierProgress(),
  examEvalAccumSec: 0,
  engine: null,
  engineBackend: null,
  latestFrame: null,

  setViewport: (patch) =>
    set((s) => ({
      viewport: {
        ...s.viewport,
        ...patch,
        zoom: patch.zoom !== undefined ? clampZoom(patch.zoom) : s.viewport.zoom,
      },
    })),

  panBy: (dx, dy) =>
    set((s) => ({
      viewport: {
        ...s.viewport,
        panX: s.viewport.panX + dx,
        panY: s.viewport.panY + dy,
      },
    })),

  zoomAt: (nextZoom, clientX, clientY, rect) =>
    set((s) => {
      const clamped = clampZoom(nextZoom);
      const localX = clientX - rect.left;
      const localY = clientY - rect.top;
      const worldX = (localX - s.viewport.panX) / s.viewport.zoom;
      const worldY = (localY - s.viewport.panY) / s.viewport.zoom;
      return {
        viewport: {
          zoom: clamped,
          panX: localX - worldX * clamped,
          panY: localY - worldY * clamped,
        },
      };
    }),

  resetZoom: () =>
    set((s) => ({
      viewport: { ...s.viewport, zoom: 1.0 },
    })),

  fitBench: (viewportWidth, viewportHeight) =>
    set((s) => {
      const visible = s.instruments.filter((i) => i.visible);
      if (visible.length === 0) return s;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const inst of visible) {
        const plugin = getEquipmentPlugin(inst.typeId);
        const w = plugin?.defaultSize.width ?? 320;
        const h = plugin?.defaultSize.height ?? 180;
        minX = Math.min(minX, inst.x);
        minY = Math.min(minY, inst.y);
        maxX = Math.max(maxX, inst.x + w);
        maxY = Math.max(maxY, inst.y + h);
      }
      const pad = 40;
      const spanW = Math.max(1, maxX - minX + pad * 2);
      const spanH = Math.max(1, maxY - minY + pad * 2);
      const zoom = clampZoom(Math.min(viewportWidth / spanW, viewportHeight / spanH, 1.0));
      const panX = (viewportWidth - spanW * zoom) * 0.5 - (minX - pad) * zoom;
      const panY = (viewportHeight - spanH * zoom) * 0.5 - (minY - pad) * zoom;
      return { viewport: { panX, panY, zoom } };
    }),

  autoArrange: () =>
    set((s) => ({
      instruments: DEFAULT_BENCH_LAYOUT.map((def) => {
        const prev = s.instruments.find((i) => i.id === def.id);
        return { ...def, visible: prev?.visible ?? def.visible };
      }),
      viewport: { panX: 24, panY: 12, zoom: 1.0 },
    })),

  moveInstrument: (id, x, y) =>
    set((s) => ({
      instruments: s.instruments.map((inst) => (inst.id === id ? { ...inst, x, y } : inst)),
    })),

  bringToFront: (id) =>
    set((s) => {
      const maxZ = s.instruments.reduce((m, i) => Math.max(m, i.zIndex), 0);
      const target = s.instruments.find((i) => i.id === id);
      if (!target || target.zIndex === maxZ) return s;
      return {
        instruments: s.instruments.map((i) => (i.id === id ? { ...i, zIndex: maxZ + 1 } : i)),
      };
    }),

  toggleInstrumentVisibility: (id) =>
    set((s) => ({
      instruments: s.instruments.map((i) => (i.id === id ? { ...i, visible: !i.visible } : i)),
    })),

  startCable: (from, cursorWorldX, cursorWorldY) =>
    set({
      pendingCable: { from, cursorWorldX, cursorWorldY },
      placingComponentDraft: null,
    }),

  updatePendingCursor: (worldX, worldY) =>
    set((s) =>
      s.pendingCable
        ? { pendingCable: { ...s.pendingCable, cursorWorldX: worldX, cursorWorldY: worldY } }
        : s,
    ),

  completeCable: (to) => {
    const state = get();
    const pending = state.pendingCable;
    if (!pending) return false;
    const from = pending.from;
    if (from.instanceId === to.instanceId && from.portId === to.portId) {
      set({ pendingCable: null });
      return false;
    }

    const fromInst = state.instruments.find((i) => i.id === from.instanceId);
    const toInst = state.instruments.find((i) => i.id === to.instanceId);
    if (!fromInst || !toInst) return false;

    const fromPort = resolvePortDescriptor(fromInst.typeId, from.portId);
    const toPort = resolvePortDescriptor(toInst.typeId, to.portId);
    if (!fromPort || !toPort || !arePortsCompatible(fromPort, toPort)) {
      return false;
    }

    const duplicate = state.cables.some(
      (c) =>
        (c.from.instanceId === from.instanceId &&
          c.from.portId === from.portId &&
          c.to.instanceId === to.instanceId &&
          c.to.portId === to.portId) ||
        (c.from.instanceId === to.instanceId &&
          c.from.portId === to.portId &&
          c.to.instanceId === from.instanceId &&
          c.to.portId === from.portId),
    );
    if (duplicate) {
      set({ pendingCable: null });
      return false;
    }

    const { style, color } = resolveCableVisual(fromPort, toPort);
    const newCable: WorkbenchCable = {
      id: `cable-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      from,
      to,
      style,
      color,
    };

    set({
      cables: [...state.cables, newCable],
      pendingCable: null,
      undoToastCableId: null,
    });
    get().syncNetlistToEngine();
    return true;
  },

  cancelPendingCable: () => set({ pendingCable: null }),

  removeCable: (cableId) => {
    const state = get();
    const target = state.cables.find((c) => c.id === cableId);
    if (!target) return;
    set({
      cables: state.cables.filter((c) => c.id !== cableId),
      cableUndoStack: [...state.cableUndoStack, target],
      undoToastCableId: target.id,
    });
    get().syncNetlistToEngine();
  },

  undoCable: () => {
    const state = get();
    if (state.cableUndoStack.length === 0) return;
    const restored = state.cableUndoStack[state.cableUndoStack.length - 1];
    set({
      cables: [...state.cables, restored],
      cableUndoStack: state.cableUndoStack.slice(0, -1),
      undoToastCableId: null,
    });
    get().syncNetlistToEngine();
  },

  clearUndoToast: () => set({ undoToastCableId: null }),

  addPlacedComponent: (comp) => {
    set((s) => ({ placedComponents: [...s.placedComponents, comp] }));
    get().syncNetlistToEngine();
  },

  removePlacedComponent: (id) => {
    set((s) => ({
      placedComponents: s.placedComponents.filter((c) => c.id !== id),
      selectedComponentId: s.selectedComponentId === id ? null : s.selectedComponentId,
      repinningComponentId: s.repinningComponentId === id ? null : s.repinningComponentId,
      repinFirstHole: s.repinningComponentId === id ? null : s.repinFirstHole,
    }));
    get().syncNetlistToEngine();
  },

  hotReloadComponentParam: (id, param, value) => {
    set((s) => ({
      placedComponents: s.placedComponents.map((c) =>
        c.id === id ? { ...c, state: { ...c.state, [param]: value } } : c,
      ),
    }));
    // Patch active solver in-place without netlist recompilation or resetting DDS/reactive state.
    get().engine?.patchComponentParam(id, param, value);
  },

  setSelectedComponentId: (id) => set({ selectedComponentId: id }),

  spawnPassiveComponent: (typeId, initialValue, pins) => {
    const state = get();
    const plugin = getPassiveComponentPlugin(typeId);
    let counter = state.nextComponentCounter;
    const prefix =
      plugin?.passiveMeta.symbolPrefix ??
      (typeId === 'resistor' ? 'R' : typeId === 'capacitor' ? 'C' : 'L');
    const existingIds = new Set(state.placedComponents.map((c) => c.id));
    while (existingIds.has(`${prefix}${counter}`)) {
      counter++;
    }
    const id = `${prefix}${counter}`;

    let pinA = pins?.pinA ?? 'bb-c-8';
    let pinB = pins?.pinB ?? 'bb-c-12';
    const breadboardId = pins?.breadboardId ?? 'breadboard-1';

    if (!pins) {
      const usedBuses = new Set<string>();
      for (const c of state.placedComponents) {
        usedBuses.add(getBreadboardBusId(c.pinA));
        usedBuses.add(getBreadboardBusId(c.pinB));
      }

      let placedSlotFound = false;
      const candidateRows: Array<{ row: 'c' | 'h' | 'b' | 'g'; half: 'top' | 'bot' }> = [
        { row: 'c', half: 'top' },
        { row: 'h', half: 'bot' },
        { row: 'b', half: 'top' },
        { row: 'g', half: 'bot' },
      ];
      for (const { row, half } of candidateRows) {
        for (let col = 6; col <= 54; col += 6) {
          const busA = `bb-bus-${half}-${col}`;
          const busB = `bb-bus-${half}-${col + 4}`;
          if (!usedBuses.has(busA) && !usedBuses.has(busB)) {
            pinA = `bb-${row}-${col}`;
            pinB = `bb-${row}-${col + 4}`;
            placedSlotFound = true;
            break;
          }
        }
        if (placedSlotFound) break;
      }
    }

    const compState: Record<string, number> =
      typeId === 'resistor'
        ? { resistance: initialValue }
        : typeId === 'capacitor'
          ? { capacitance: initialValue }
          : {
              inductance: initialValue,
              seriesResistance: generateInductorResistance(
                (counter + 1) * 7919 + (Date.now() & 0xffff),
              ),
            };

    const comp: PlacedPassiveComponent = {
      id,
      typeId,
      breadboardId,
      pinA,
      pinB,
      state: compState,
    };

    set({
      placedComponents: [...state.placedComponents, comp],
      selectedComponentId: comp.id,
      placingComponentDraft: null,
      pendingCable: null,
      repinningComponentId: null,
      repinFirstHole: null,
      nextComponentCounter: counter + 1,
    });
    get().syncNetlistToEngine();
    return comp;
  },

  startPlacingComponent: (typeId, value) => {
    if (!Number.isFinite(value) || value <= 0) return;
    set({
      placingComponentDraft: { typeId, value, pinA: null },
      pendingCable: null,
      repinningComponentId: null,
      repinFirstHole: null,
      selectedComponentId: null,
    });
    get().bringToFront('breadboard-1');
  },

  selectPlacementHole: (portId, breadboardId = 'breadboard-1') => {
    const draft = get().placingComponentDraft;
    if (!draft) return null;
    if (!resolvePortDescriptor('breadboard', portId)) return null;

    if (!draft.pinA) {
      set({ placingComponentDraft: { ...draft, pinA: portId } });
      return null;
    }

    if (draft.pinA === portId) {
      return null;
    }

    return get().spawnPassiveComponent(draft.typeId, draft.value, {
      pinA: draft.pinA,
      pinB: portId,
      breadboardId,
    });
  },

  cancelPlacingComponent: () => set({ placingComponentDraft: null }),

  movePlacedComponentPins: (id, pinA, pinB) => {
    set((s) => ({
      placedComponents: s.placedComponents.map((c) => (c.id === id ? { ...c, pinA, pinB } : c)),
      repinningComponentId: null,
      repinFirstHole: null,
    }));
    get().syncNetlistToEngine();
  },

  startRepinComponent: (id) =>
    set({
      repinningComponentId: id,
      repinFirstHole: null,
      pendingCable: null,
      placingComponentDraft: null,
    }),

  selectRepinHole: (portId) => {
    const { repinningComponentId, repinFirstHole } = get();
    if (!repinningComponentId) return;
    if (!repinFirstHole) {
      set({ repinFirstHole: portId });
      return;
    }
    if (repinFirstHole === portId) return;
    get().movePlacedComponentPins(repinningComponentId, repinFirstHole, portId);
  },

  cancelRepinComponent: () => set({ repinningComponentId: null, repinFirstHole: null }),

  updatePsu: (patch) => set((s) => ({ psu: { ...s.psu, ...patch } })),

  updateSigGen: (patch) => set((s) => ({ sigGen: { ...s.sigGen, ...patch } })),

  updateScope: (patch) => set((s) => ({ scope: { ...s.scope, ...patch } })),

  updateScopeChannel: (chIndex, patch) =>
    set((s) => {
      const next = s.scope.channels.map((ch, i) =>
        i === chIndex ? { ...ch, ...patch } : ch,
      ) as OscilloscopeConfig['channels'];
      return { scope: { ...s.scope, channels: next } };
    }),

  setScopeActiveMenu: (menu) => set({ scopeActiveMenu: menu }),

  setScopeSelectedChannel: (ch) =>
    set({
      scopeSelectedChannel: ch,
      scopeActiveMenu: (`CH${ch + 1}`) as ScopeActiveMenu,
    }),

  setScopeMeasureChannel: (ch) => set({ scopeMeasureChannel: ch }),

  setScopeFftFullscreen: (fullscreen) => set({ scopeFftFullscreen: fullscreen }),

  updateScopeCursors: (patch) =>
    set((s) => ({ scopeCursors: { ...s.scopeCursors, ...patch } })),

  setBufferSwitchRoute: (route) => {
    set((s) => ({
      bufferSwitchRoute: route,
      bufferConfig: { ...s.bufferConfig, switchRoute: route },
    }));
    get().engine?.patchComponentParam('buffer-1', 'switchRoute', route === 'VIN1' ? 0 : 1);
  },

  setDmmMode: (mode) => {
    set({ dmmMode: mode });
    const { engine, dmmNodeA, dmmNodeB } = get();
    if (engine) {
      set({ dmmReading: engine.probeMultimeter(mode, dmmNodeA, dmmNodeB) });
      get().evaluateExamTiersNow(0);
    }
  },

  snapDmmProbesToComponent: (componentId) => {
    const state = get();
    const comp = state.placedComponents.find((c) => c.id === componentId);
    if (!comp) return false;
    const isDmmCable = (c: WorkbenchCable) =>
      c.from.instanceId === 'dmm-1' || c.to.instanceId === 'dmm-1';
    const retained = state.cables.filter((c) => !isDmmCable(c));
    const ts = Date.now();
    const redCable: WorkbenchCable = {
      id: `cable-dmm-red-${ts}`,
      from: { instanceId: 'dmm-1', portId: 'dmm-red' },
      to: { instanceId: comp.breadboardId, portId: comp.pinA },
      style: 'banana-red',
      color: '#DC2626',
    };
    const blackCable: WorkbenchCable = {
      id: `cable-dmm-com-${ts}`,
      from: { instanceId: 'dmm-1', portId: 'dmm-com' },
      to: { instanceId: comp.breadboardId, portId: comp.pinB },
      style: 'banana-black',
      color: '#3F3F46',
    };
    set({
      cables: [...retained, redCable, blackCable],
      pendingCable: null,
    });
    get().syncNetlistToEngine();
    const { engine, dmmMode, dmmNodeA, dmmNodeB } = get();
    if (engine) {
      set({ dmmReading: engine.probeMultimeter(dmmMode, dmmNodeA, dmmNodeB) });
      get().evaluateExamTiersNow(0);
    }
    return true;
  },

  disconnectDmmProbes: () => {
    set((s) => ({
      cables: s.cables.filter((c) => c.from.instanceId !== 'dmm-1' && c.to.instanceId !== 'dmm-1'),
    }));
    get().syncNetlistToEngine();
    const { engine, dmmMode, dmmNodeA, dmmNodeB } = get();
    if (engine) {
      set({ dmmReading: engine.probeMultimeter(dmmMode, dmmNodeA, dmmNodeB) });
      get().evaluateExamTiersNow(0);
    }
  },

  loadSandbox: () => {
    set({
      activeMode: 'sandbox',
      activePresetId: null,
      cables: [],
      cableUndoStack: [],
      undoToastCableId: null,
      pendingCable: null,
      placedComponents: [],
      selectedComponentId: null,
      repinningComponentId: null,
      repinFirstHole: null,
      placingComponentDraft: null,
      nextComponentCounter: 1,
      psu: { ...DEFAULT_PSU_CONFIG },
      sigGen: { ...DEFAULT_SIG_GEN_CONFIG },
      scope: createBaseScopeConfig({
        timePerDiv: DEFAULT_SCOPE_CONFIG.timePerDiv,
        channels: DEFAULT_SCOPE_CONFIG.channels.map((c) => ({ ...c })) as OscilloscopeConfig['channels'],
      }),
      bufferSwitchRoute: 'VIN1',
      dmmMode: 'OHM',
      activeFault: null,
      preFaultSnapshot: null,
      faultFeedback: null,
      scopeCursors: {
        enabled: false,
        c1Div: 4.0,
        c2Div: 6.0,
        sourceA: 0,
        sourceB: 1,
        snapMode: 'zero-crossing',
      },
    });
    get().syncNetlistToEngine();
    if (get().engine) {
      get().stepSimulation(0.016);
    }
  },

  loadPreset: (presetId, subMode, options) => {
    const resolvedSubMode = subMode ?? get().presetSubMode;
    const resolvedPulse = options?.pulseVariant ?? get().pulseVariant;
    const cfg = buildPresetConfiguration(presetId, resolvedSubMode, {
      seed: options?.seed,
      pulseVariant: resolvedPulse,
    });

    set({
      activeMode: 'preset',
      activePresetId: presetId,
      presetSubMode: resolvedSubMode,
      pulseVariant: resolvedPulse,
      cables: cfg.cables,
      cableUndoStack: [],
      undoToastCableId: null,
      pendingCable: null,
      placedComponents: cfg.placedComponents,
      selectedComponentId: null,
      repinningComponentId: null,
      repinFirstHole: null,
      placingComponentDraft: null,
      nextComponentCounter: cfg.placedComponents.length + 1,
      psu: cfg.psu,
      sigGen: cfg.sigGen,
      scope: cfg.scope,
      bufferSwitchRoute: cfg.bufferSwitchRoute,
      dmmMode: cfg.dmmMode,
      activeFault: null,
      preFaultSnapshot: null,
      faultFeedback: null,
      scopeActiveMenu: 'CH1',
      scopeSelectedChannel: 0,
      scopeFftFullscreen: false,
      scopeCursors: {
        enabled: false,
        c1Div: 4.0,
        c2Div: 6.0,
        sourceA: 0,
        sourceB: 1,
        snapMode: 'zero-crossing',
      },
    });
    get().syncNetlistToEngine();
    if (get().engine) {
      get().stepSimulation(0.016);
    }
  },

  setPulseVariant: (variant) => {
    set({ pulseVariant: variant });
    if (get().activePresetId === 'pulse-transient') {
      get().loadPreset('pulse-transient', get().presetSubMode, { pulseVariant: variant });
    }
  },

  exportCircuitJson: () => {
    const s = get();
    return serializeWorkbenchJson({
      schemaVersion: 1,
      app: 'CircuitBench 2D',
      savedAt: new Date().toISOString(),
      activeMode: s.activeMode,
      activePresetId: s.activePresetId,
      presetSubMode: s.presetSubMode,
      pulseVariant: s.pulseVariant,
      instruments: s.instruments,
      cables: s.cables,
      placedComponents: s.placedComponents,
      psu: s.psu,
      sigGen: s.sigGen,
      scope: s.scope,
      bufferSwitchRoute: s.bufferSwitchRoute,
      dmmMode: s.dmmMode,
    });
  },

  importCircuitJson: (rawJson) => {
    const res = parseWorkbenchJson(rawJson);
    if (!res.ok) return res;
    const snap = res.snapshot;
    set({
      activeMode: snap.activeMode,
      activePresetId: snap.activePresetId,
      presetSubMode: snap.presetSubMode,
      pulseVariant: snap.pulseVariant,
      instruments: snap.instruments,
      cables: snap.cables,
      cableUndoStack: [],
      undoToastCableId: null,
      pendingCable: null,
      placedComponents: snap.placedComponents,
      selectedComponentId: null,
      repinningComponentId: null,
      repinFirstHole: null,
      placingComponentDraft: null,
      nextComponentCounter: snap.placedComponents.length + 1,
      psu: snap.psu,
      sigGen: snap.sigGen,
      scope: snap.scope,
      bufferSwitchRoute: snap.bufferSwitchRoute,
      dmmMode: snap.dmmMode,
      activeFault: null,
      preFaultSnapshot: null,
      faultFeedback: null,
    });
    get().syncNetlistToEngine();
    if (get().engine) {
      get().stepSimulation(0.016);
    }
    return { ok: true };
  },

  injectRandomFault: (options) => {
    // Ensure a wired circuit exists before injecting a hidden fault
    if (get().cables.length === 0 || get().placedComponents.length === 0) {
      get().loadPreset(get().activePresetId ?? 'series-rc', 'pre-wired', { seed: options?.seed });
    }

    const s = get();
    const baselinePresetId = s.activePresetId ?? 'series-rc';
    const faultId =
      options?.faultId ?? pickRandomFaultId(s.activeFault?.faultId ?? null, options?.seed);

    const baseSnapshot = s.preFaultSnapshot
      ? cloneFaultSnapshot(s.preFaultSnapshot)
      : cloneFaultSnapshot({
          cables: s.cables,
          placedComponents: s.placedComponents,
          psu: s.psu,
          sigGen: s.sigGen,
          scope: s.scope,
          bufferSwitchRoute: s.bufferSwitchRoute,
        });

    const { patch, session } = createFaultMutation(
      faultId,
      baseSnapshot,
      baselinePresetId,
      options?.seed,
    );

    set({
      ...cloneFaultSnapshot(baseSnapshot),
      ...patch,
      activeFault: session,
      preFaultSnapshot: baseSnapshot,
      faultFeedback: null,
      pendingCable: null,
      selectedComponentId: null,
      placingComponentDraft: null,
    });
    get().syncNetlistToEngine();
    if (get().engine) {
      get().stepSimulation(0.016);
    }
    return session;
  },

  revealFaultHint: () =>
    set((s) =>
      s.activeFault ? { activeFault: { ...s.activeFault, hintRevealed: true } } : s,
    ),

  verifyActiveFault: () => {
    if (get().engine) {
      get().stepSimulation(0.016);
    }
    const s = get();
    if (!s.activeFault) return null;

    const result = verifyFaultFix(s.activeFault, {
      cables: s.cables,
      placedComponents: s.placedComponents,
      psu: s.psu,
      sigGen: s.sigGen,
      scope: s.scope,
      bufferSwitchRoute: s.bufferSwitchRoute,
      latestFrame: s.latestFrame,
    });

    if (result.fixed) {
      set({
        activeFault: null,
        preFaultSnapshot: null,
        faultFeedback: result,
        faultsSolvedCount: s.faultsSolvedCount + 1,
      });
      get().evaluateExamTiersNow(0);
    } else {
      set({ faultFeedback: result });
    }
    return result;
  },

  clearFaultSession: () => {
    const snap = get().preFaultSnapshot;
    if (snap) {
      const restored = cloneFaultSnapshot(snap);
      set({
        ...restored,
        activeFault: null,
        preFaultSnapshot: null,
        faultFeedback: null,
        pendingCable: null,
        selectedComponentId: null,
        placingComponentDraft: null,
      });
      get().syncNetlistToEngine();
      if (get().engine) {
        get().stepSimulation(0.016);
      }
    } else {
      set({ activeFault: null, preFaultSnapshot: null, faultFeedback: null });
    }
  },

  toggleExamDrawer: () => set((s) => ({ examDrawerOpen: !s.examDrawerOpen })),

  setExamDrawerOpen: (open) => set({ examDrawerOpen: open }),

  resetExamProgress: () =>
    set({
      examTiers: createInitialExamTierProgress(),
      examEvalAccumSec: 0,
      faultsSolvedCount: 0,
    }),

  evaluateExamTiersNow: (dtSec = 0) => {
    const s = get();
    const nextTiers = evaluateExamTiers(s.examTiers, dtSec, {
      cables: s.cables,
      placedComponents: s.placedComponents,
      sigGen: s.sigGen,
      scope: s.scope,
      scopeCursors: s.scopeCursors,
      dmmMode: s.dmmMode,
      dmmReading: s.dmmReading,
      latestFrame: s.latestFrame,
      faultsSolvedCount: s.faultsSolvedCount,
    });
    set({ examTiers: nextTiers });
  },

  initEngine: async (options) => {
    const seq = ++engineInitSeq;
    const existing = get().engine;
    if (existing) {
      existing.dispose();
      set({ engine: null, engineBackend: null });
    }
    const engine = await createSimulationEngine(options);
    if (seq !== engineInitSeq) {
      engine.dispose();
      return;
    }
    set({ engine, engineBackend: engine.backend });
    get().syncNetlistToEngine();
  },

  syncNetlistToEngine: () => {
    const { cables, placedComponents, bufferSwitchRoute, engine } = get();
    const compiled = buildNetlistPayload(cables, placedComponents, bufferSwitchRoute);
    set({
      bufferConfig: compiled.bufferConfig,
      dmmNodeA: compiled.dmmNodeA,
      dmmNodeB: compiled.dmmNodeB,
    });
    engine?.updateNetlist(JSON.stringify(compiled.payload));
  },

  stepSimulation: (dtWallSec) => {
    const { engine, scope, sigGen, psu, bufferConfig, dmmMode, dmmNodeA, dmmNodeB } = get();
    if (!engine) return null;
    const frame = engine.stepAndCapture(dtWallSec, scope, sigGen, psu, bufferConfig);
    const dmmReading = engine.probeMultimeter(dmmMode, dmmNodeA, dmmNodeB);
    const nextScope =
      scope.acquisition === 'SINGLE_WAIT' && frame.triggerStatus === 'STOP'
        ? { ...scope, acquisition: 'STOP' as const }
        : scope;

    const accum = get().examEvalAccumSec + dtWallSec;
    if (accum >= 0.1) {
      const s = get();
      const nextTiers = evaluateExamTiers(s.examTiers, accum, {
        cables: s.cables,
        placedComponents: s.placedComponents,
        sigGen,
        scope: nextScope,
        scopeCursors: s.scopeCursors,
        dmmMode,
        dmmReading,
        latestFrame: frame,
        faultsSolvedCount: s.faultsSolvedCount,
      });
      set({
        latestFrame: frame,
        dmmReading,
        scope: nextScope,
        examTiers: nextTiers,
        examEvalAccumSec: 0,
      });
    } else {
      set({
        latestFrame: frame,
        dmmReading,
        scope: nextScope,
        examEvalAccumSec: accum,
      });
    }
    return frame;
  },

  runScopeAutoset: () => {
    const { engine, scope, sigGen, psu, bufferConfig } = get();
    if (!engine) return;
    const patch = engine.runAutoset(scope, sigGen, psu, bufferConfig);
    set((s) => ({
      scope: {
        ...s.scope,
        ...patch,
        channels: patch.channels ?? s.scope.channels,
      },
    }));
  },

  disposeEngine: () => {
    engineInitSeq += 1;
    const eng = get().engine;
    eng?.dispose();
    set({ engine: null, engineBackend: null });
  },
}));
