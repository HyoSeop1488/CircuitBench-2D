import { describe, expect, it } from 'vitest';
import { computeCableBezier } from '../components/canvas/cableMath';
import {
  applyVerticalDragDelta,
  parseEngineeringValue,
  pointerAngleToNormalized,
  stepKnobValue,
} from '../components/controls/knobMath';
import {
  arePortsCompatible,
  generateE24Series,
  getBreadboardBusId,
  getEquipmentPlugin,
  listEquipmentPlugins,
  resolvePortDescriptor,
} from '../registry/equipmentRegistry';
import { TIME_PER_DIV_STEPS } from '../wasm/engineBridge';
import { useWorkbenchStore } from './workbenchStore';

describe('Phase 3 Registry, Controls, Cables & Workbench Store', () => {
  it('registers all core plugins, E24 presets, hidden R_inductor, breadboard bus continuity, and port rules', () => {
    const plugins = listEquipmentPlugins();
    const ids = plugins.map((p) => p.typeId);
    expect(ids).toEqual(
      expect.arrayContaining([
        'oscilloscope',
        'signal-generator',
        'power-supply',
        'buffer-board',
        'breadboard',
        'multimeter',
        'resistor',
        'capacitor',
        'inductor',
      ]),
    );

    const e24 = generateE24Series(100, 1000);
    expect(e24).toContain(220);
    expect(e24).toContain(330);
    expect(e24).toContain(470);
    expect(e24).toContain(1000);

    const inductorPlugin = getEquipmentPlugin('inductor')!;
    expect(inductorPlugin.hotReloadable).toBe(true);
    const indState = inductorPlugin.createInitialState(77) as {
      inductance: number;
      seriesResistance: number;
    };
    expect(indState.inductance).toBeCloseTo(3.3e-3, 6);
    expect(indState.seriesResistance).toBeGreaterThanOrEqual(6);
    expect(indState.seriesResistance).toBeLessThanOrEqual(30);

    // Breadboard bus continuity across DIP ravine
    expect(getBreadboardBusId('bb-a-10')).toBe('bb-bus-top-10');
    expect(getBreadboardBusId('bb-e-10')).toBe('bb-bus-top-10');
    expect(getBreadboardBusId('bb-f-10')).toBe('bb-bus-bot-10');
    expect(getBreadboardBusId('bb-rail-top-neg-12')).toBe('bb-rail-top-neg');
    expect(resolvePortDescriptor('breadboard', 'bb-c-25')?.offsetX).toBeGreaterThan(100);

    // Compatibility guard prevents red-to-black banana short clicks
    const psuPos = resolvePortDescriptor('power-supply', 'psu-pos')!;
    const psuNeg = resolvePortDescriptor('power-supply', 'psu-neg')!;
    const bufPos = resolvePortDescriptor('buffer-board', 'buf-pos')!;
    expect(arePortsCompatible(psuPos, psuNeg)).toBe(false);
    expect(arePortsCompatible(psuPos, bufPos)).toBe(true);
  });

  it('parses engineering units, applies Shift 0.1x precision, discrete 1-2-5 stepping, and circular angles', () => {
    expect(parseEngineeringValue('6.19k')).toBeCloseTo(6190, 6);
    expect(parseEngineeringValue('6.19 kHz')).toBeCloseTo(6190, 6);
    expect(parseEngineeringValue('200u')).toBeCloseTo(200e-6, 12);
    expect(parseEngineeringValue('200µs')).toBeCloseTo(200e-6, 12);
    expect(parseEngineeringValue('3.3 mH')).toBeCloseTo(3.3e-3, 9);
    expect(parseEngineeringValue('100nF')).toBeCloseTo(100e-9, 12);
    expect(parseEngineeringValue('1.5M')).toBeCloseTo(1.5e6, 3);
    expect(parseEngineeringValue('-4.5V')).toBeCloseTo(-4.5, 6);
    expect(parseEngineeringValue('invalid')).toBeNull();

    const normalUp = applyVerticalDragDelta(0.5, -70, false);
    const fineUp = applyVerticalDragDelta(0.5, -70, true);
    expect(normalUp).toBeCloseTo(1.0, 6);
    expect(fineUp).toBeCloseTo(0.55, 6);

    const stepped = stepKnobValue(500e-6, 1, { steps: TIME_PER_DIV_STEPS });
    expect(stepped).toBe(1e-3);

    expect(pointerAngleToNormalized(-100, 100)).toBeCloseTo(0, 4);
    expect(pointerAngleToNormalized(0, -100)).toBeCloseTo(0.5, 4);
    expect(pointerAngleToNormalized(100, 100)).toBeCloseTo(1, 4);
  });

  it('computes sagging 2D Cubic Bezier geometry and exact midpoint', () => {
    const geom = computeCableBezier(100, 200, [0, 1], 400, 200, [0, -1]);
    expect(geom.sag).toBeCloseTo(Math.min(140, 24 + 0.28 * 300), 6);
    expect(geom.midX).toBeCloseTo(0.125 * (100 + 3 * geom.cx1 + 3 * geom.cx2 + 400), 6);
    expect(geom.midY).toBeCloseTo(0.125 * (200 + 3 * geom.cy1 + 3 * geom.cy2 + 200), 6);
    expect(geom.pathD.startsWith('M 100.0 200.0 C')).toBe(true);
  });

  it('wires PSU -> Buffer -> Breadboard RC -> Scope via store, hot-reloads R, undoes cables, and flags Common-Ground Short', async () => {
    const store = useWorkbenchStore;
    store.getState().autoArrange();
    store.setState({ cables: [], placedComponents: [], cableUndoStack: [], pendingCable: null });

    // Viewport pan/zoom invariance check
    store.getState().zoomAt(5.0, 200, 200, { left: 0, top: 0, width: 1000, height: 800 });
    expect(store.getState().viewport.zoom).toBe(2.0);
    store.getState().zoomAt(0.1, 200, 200, { left: 0, top: 0, width: 1000, height: 800 });
    expect(store.getState().viewport.zoom).toBe(0.4);
    store.getState().resetZoom();
    expect(store.getState().viewport.zoom).toBe(1.0);

    await store.getState().initEngine({ forceFallback: true });

    const connect = (instA: string, portA: string, instB: string, portB: string) => {
      store.getState().startCable({ instanceId: instA, portId: portA }, 0, 0);
      const ok = store.getState().completeCable({ instanceId: instB, portId: portB });
      expect(ok).toBe(true);
    };

    // Power Supply -> Buffer Board -> Breadboard GND rail
    connect('psu-1', 'psu-pos', 'buffer-1', 'buf-pos');
    connect('psu-1', 'psu-neg', 'buffer-1', 'buf-neg');
    connect('siggen-1', 'sig-out', 'buffer-1', 'buf-in');
    connect('siggen-1', 'sig-gnd', 'breadboard-1', 'bb-rail-top-neg');
    connect('buffer-1', 'buf-gnd', 'breadboard-1', 'bb-rail-top-neg');
    connect('buffer-1', 'buf-vout1', 'breadboard-1', 'bb-a-10');

    // Place C1 (0.1 uF) across bus 10 -> bus 20, and R1 (1 kOhm) across bus 20 -> top GND rail
    store.getState().addPlacedComponent({
      id: 'C1',
      typeId: 'capacitor',
      breadboardId: 'breadboard-1',
      pinA: 'bb-e-10',
      pinB: 'bb-a-20',
      state: { capacitance: 0.1e-6 },
    });
    store.getState().addPlacedComponent({
      id: 'R1',
      typeId: 'resistor',
      breadboardId: 'breadboard-1',
      pinA: 'bb-e-20',
      pinB: 'bb-rail-top-neg',
      state: { resistance: 1000 },
    });

    // Scope CH1 across total input (bus 10), CH2 across sense R1 (bus 20)
    connect('scope-1', 'ch1-sig', 'breadboard-1', 'bb-a-10');
    connect('scope-1', 'ch1-gnd', 'breadboard-1', 'bb-rail-top-neg');
    connect('scope-1', 'ch2-sig', 'breadboard-1', 'bb-a-20');
    connect('scope-1', 'ch2-gnd', 'breadboard-1', 'bb-rail-top-neg');

    const fc = 1 / (2 * Math.PI * 1000 * 0.1e-6);
    store.getState().updateSigGen({ frequencyHz: fc, dcOffsetVolts: 4, amplitudeVpp: 4 });
    store.getState().updateScope({ timePerDiv: 200e-6 });

    const frame1 = store.getState().stepSimulation(0.016)!;
    expect(frame1.bufferPowerLedOn).toBe(true);
    expect(frame1.triggerStatus).toBe('TD');
    expect(frame1.warnings).toHaveLength(0);
    const ratio1 = frame1.measurements[1].vpp! / frame1.measurements[0].vpp!;
    expect(Math.abs(ratio1 - Math.SQRT1_2) / Math.SQRT1_2).toBeLessThan(0.01);

    // Live hot-reload R1 -> 3 kOhm without resetting netlist
    store.getState().hotReloadComponentParam('R1', 'resistance', 3000);
    const frame2 = store.getState().stepSimulation(0.016)!;
    const ratio2 = frame2.measurements[1].vpp! / frame2.measurements[0].vpp!;
    expect(ratio2).toBeGreaterThan(0.85);

    // Disconnect CH2 ground cable -> Undo restores it -> Move CH2 ground clip onto bus 20 -> Common-Ground Short!
    const ch2GndCable = store
      .getState()
      .cables.find((c) => c.from.portId === 'ch2-gnd' || c.to.portId === 'ch2-gnd')!;
    const prevCount = store.getState().cables.length;
    store.getState().removeCable(ch2GndCable.id);
    expect(store.getState().cables.length).toBe(prevCount - 1);
    store.getState().undoCable();
    expect(store.getState().cables.length).toBe(prevCount);

    store.getState().removeCable(ch2GndCable.id);
    connect('scope-1', 'ch2-gnd', 'breadboard-1', 'bb-a-20');
    const shortFrame = store.getState().stepSimulation(0.016)!;
    expect(shortFrame.warnings.some((w) => w.code === 'COMMON_GROUND_SHORT')).toBe(true);
    expect(shortFrame.measurements[1].vpp!).toBeLessThan(0.02);

    store.getState().disposeEngine();
  });
});
