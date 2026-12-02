import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  getBreadboardBusId,
  listPassiveComponentPlugins,
} from '../../registry/equipmentRegistry';
import { useWorkbenchStore } from '../../store/workbenchStore';
import { Breadboard, BreadboardPlacementBanner } from '../instruments/Breadboard';
import {
  ComponentCatalogPopover,
  parsePassiveCatalogValue,
  TopToolbar,
} from './TopToolbar';

describe('TopToolbar + Components Catalog & Interactive Pin A -> Pin B Placement', () => {
  it('drives component catalog metadata (types, units, E24 presets) from equipmentRegistry.ts', () => {
    const passives = listPassiveComponentPlugins();
    expect(passives.map((p) => p.typeId)).toEqual(['resistor', 'capacitor', 'inductor']);

    const resistor = passives.find((p) => p.typeId === 'resistor')!;
    const capacitor = passives.find((p) => p.typeId === 'capacitor')!;
    const inductor = passives.find((p) => p.typeId === 'inductor')!;

    expect(resistor.passiveMeta.unit).toBe('Ω');
    expect(resistor.e24Presets).toContain(4700);
    expect(capacitor.passiveMeta.unit).toBe('F');
    expect(capacitor.e24Presets).toContain(0.47e-6);
    expect(inductor.passiveMeta.unit).toBe('H');
    expect(inductor.e24Presets).toContain(10e-3);
  });

  it('parses engineering values (4.7k, 220, 0.47u, 10m) and rejects invalid or out-of-range inputs', () => {
    expect(parsePassiveCatalogValue('resistor', '4.7k').value).toBeCloseTo(4700, 6);
    expect(parsePassiveCatalogValue('resistor', '220').value).toBeCloseTo(220, 6);
    expect(parsePassiveCatalogValue('resistor', '4.7 kΩ').value).toBeCloseTo(4700, 6);
    expect(parsePassiveCatalogValue('capacitor', '0.47u').value).toBeCloseTo(0.47e-6, 12);
    expect(parsePassiveCatalogValue('capacitor', '0.47µF').value).toBeCloseTo(0.47e-6, 12);
    expect(parsePassiveCatalogValue('capacitor', '100n').value).toBeCloseTo(100e-9, 12);
    expect(parsePassiveCatalogValue('inductor', '10m').value).toBeCloseTo(10e-3, 9);
    expect(parsePassiveCatalogValue('inductor', '3.3 mH').value).toBeCloseTo(3.3e-3, 9);

    expect(parsePassiveCatalogValue('resistor', '').value).toBeNull();
    expect(parsePassiveCatalogValue('resistor', '-100').value).toBeNull();
    expect(parsePassiveCatalogValue('resistor', '0').value).toBeNull();
    expect(parsePassiveCatalogValue('resistor', 'not-a-number').value).toBeNull();
    expect(parsePassiveCatalogValue('capacitor', '500').error).toMatch(/Out of range/i);
  });

  it('renders TopToolbar + Components popover with E24 chips, live 4-band resistor preview, and placement actions', () => {
    useWorkbenchStore.getState().loadSandbox();

    const closedHtml = renderToStaticMarkup(
      React.createElement(TopToolbar, {
        onFitBench: () => {},
        onStatusToast: () => {},
      }),
    );
    expect(closedHtml).toContain('data-testid="components-menu-button"');
    expect(closedHtml).toContain('Components');
    expect(closedHtml).not.toContain('data-testid="components-popover"');

    const openHtml = renderToStaticMarkup(
      React.createElement(TopToolbar, {
        onFitBench: () => {},
        onStatusToast: () => {},
        initialComponentMenuOpen: true,
      }),
    );
    expect(openHtml).toContain('data-testid="components-popover"');
    expect(openHtml).toContain('Resistor');
    expect(openHtml).toContain('Capacitor');
    expect(openHtml).toContain('Inductor');
    expect(openHtml).toContain('4.7 kΩ');
    expect(openHtml).toContain('Add to Breadboard');
    expect(openHtml).toContain('Pick Holes on Breadboard');

    // Verify live 4-band IEC 60062 color-ring preview updates for 4.7k (Yellow · Violet · Red · Gold)
    const plugins = listPassiveComponentPlugins();
    const resistor4k7Html = renderToStaticMarkup(
      React.createElement(ComponentCatalogPopover, {
        plugins,
        selectedTypeId: 'resistor',
        valueInput: '4.7k',
        onSelectType: () => {},
        onValueInputChange: () => {},
        onAutoPlace: () => {},
        onPickHoles: () => {},
        onClose: () => {},
      }),
    );
    expect(resistor4k7Html).toContain('data-testid="resistor-color-preview"');
    expect(resistor4k7Html).toContain('data-band-name="Yellow"');
    expect(resistor4k7Html).toContain('data-band-name="Violet"');
    expect(resistor4k7Html).toContain('data-band-name="Red"');
    expect(resistor4k7Html).toContain('data-band-name="Gold"');
    expect(resistor4k7Html).toContain('4.7 kΩ');

    // Verify Capacitor & Inductor views
    const capHtml = renderToStaticMarkup(
      React.createElement(ComponentCatalogPopover, {
        plugins,
        selectedTypeId: 'capacitor',
        valueInput: '0.47u',
        onSelectType: () => {},
        onValueInputChange: () => {},
        onAutoPlace: () => {},
        onPickHoles: () => {},
        onClose: () => {},
      }),
    );
    expect(capHtml).toContain('0.47 µF');
    expect(capHtml).not.toContain('data-testid="resistor-color-preview"');

    const indHtml = renderToStaticMarkup(
      React.createElement(ComponentCatalogPopover, {
        plugins,
        selectedTypeId: 'inductor',
        valueInput: '10m',
        onSelectType: () => {},
        onValueInputChange: () => {},
        onAutoPlace: () => {},
        onPickHoles: () => {},
        onClose: () => {},
      }),
    );
    expect(indHtml).toContain('10 mH');
    expect(indHtml).toContain('R_inductor');
  });

  it('supports Auto-Place and interactive Pin A -> Pin B placement with Esc/Cancel and live oscilloscope hot-reload', async () => {
    const store = useWorkbenchStore;
    await store.getState().initEngine({ forceFallback: true });
    store.getState().loadPreset('series-rc', 'pre-wired');

    // Baseline Series RC at fc = 1 / (2*pi*1000*0.1uF) ≈ 1591.55 Hz -> |V_R / V_in| = 1/sqrt(2) ≈ 0.7071
    const fc = 1 / (2 * Math.PI * 1000 * 0.1e-6);
    store.getState().updateSigGen({ frequencyHz: fc, amplitudeVpp: 4.0, dcOffsetVolts: 4.0 });
    store.getState().updateScope({ timePerDiv: 200e-6 });

    const baselineFrame = store.getState().stepSimulation(0.016)!;
    expect(baselineFrame.triggerStatus).toBe('TD');
    const ratioBefore =
      baselineFrame.measurements[1].vpp! / baselineFrame.measurements[0].vpp!;
    expect(Math.abs(ratioBefore - Math.SQRT1_2)).toBeLessThan(0.015);

    // 1) Auto-Place custom 4.7 kOhm resistor into a free breadboard slot
    const prevCount = store.getState().placedComponents.length;
    const autoPlaced = store.getState().spawnPassiveComponent('resistor', 4700);
    expect(store.getState().placedComponents.length).toBe(prevCount + 1);
    expect(store.getState().selectedComponentId).toBe(autoPlaced.id);
    expect(autoPlaced.breadboardId).toBe('breadboard-1');
    expect(autoPlaced.state.resistance).toBe(4700);
    expect(getBreadboardBusId(autoPlaced.pinA)).not.toBe(getBreadboardBusId(autoPlaced.pinB));

    // 2) Start Pick Holes mode -> cancel before completing
    store.getState().startPlacingComponent('capacitor', 0.47e-6);
    expect(store.getState().placingComponentDraft).toEqual({
      typeId: 'capacitor',
      value: 0.47e-6,
      pinA: null,
    });
    expect(store.getState().selectedComponentId).toBeNull();

    const boardHtml = renderToStaticMarkup(
      React.createElement(Breadboard, { instanceId: 'breadboard-1' }),
    );
    expect(boardHtml).toContain('data-hole-id="bb-c-20"');
    expect(boardHtml).toContain('data-hole-id="bb-rail-top-neg-20"');

    const bannerStep1 = renderToStaticMarkup(
      React.createElement(BreadboardPlacementBanner, {
        draft: store.getState().placingComponentDraft!,
        onCancel: () => {},
      }),
    );
    expect(bannerStep1).toContain('data-testid="breadboard-placement-banner"');
    expect(bannerStep1).toContain('0.47 µF');
    expect(bannerStep1).toContain('Click Pin A hole');

    store.getState().selectPlacementHole('bb-b-30');
    expect(store.getState().placingComponentDraft?.pinA).toBe('bb-b-30');

    // Clicking the same hole twice is ignored
    expect(store.getState().selectPlacementHole('bb-b-30')).toBeNull();
    expect(store.getState().placingComponentDraft?.pinA).toBe('bb-b-30');

    const bannerStep2 = renderToStaticMarkup(
      React.createElement(BreadboardPlacementBanner, {
        draft: store.getState().placingComponentDraft!,
        hoveredSameBus: true,
        onCancel: () => {},
      }),
    );
    expect(bannerStep2).toContain('Pin A (B30)');
    expect(bannerStep2).toContain('Click Pin B hole');
    expect(bannerStep2).toContain('same strip');

    store.getState().cancelPlacingComponent();
    expect(store.getState().placingComponentDraft).toBeNull();
    expect(store.getState().placedComponents.length).toBe(prevCount + 1);

    // 3) Interactive Pin A -> Pin B placement directly in parallel with R1 (bus 20 <-> top GND rail)
    // Adding a 1 kOhm resistor across bb-c-20 and bb-rail-top-neg-20 halves R_eq from 1 kOhm to 500 Ohm.
    // Expected |V_R / V_in| = 500 / sqrt(500^2 + 1000^2) = 1 / sqrt(5) ≈ 0.4472 without pausing scope.
    store.getState().startPlacingComponent('resistor', 1000);
    expect(store.getState().selectPlacementHole('bb-c-20')).toBeNull();
    const parallelR = store.getState().selectPlacementHole('bb-rail-top-neg-20');

    expect(parallelR).not.toBeNull();
    expect(parallelR!.pinA).toBe('bb-c-20');
    expect(parallelR!.pinB).toBe('bb-rail-top-neg-20');
    expect(parallelR!.state.resistance).toBe(1000);
    expect(store.getState().placingComponentDraft).toBeNull();
    expect(store.getState().selectedComponentId).toBe(parallelR!.id);
    expect(store.getState().scope.acquisition).toBe('RUN');

    const afterFrame = store.getState().stepSimulation(0.016)!;
    expect(afterFrame.triggerStatus).toBe('TD');
    const ratioAfter =
      afterFrame.measurements[1].vpp! / afterFrame.measurements[0].vpp!;
    const expectedRatio = 1 / Math.sqrt(5);
    expect(Math.abs(ratioAfter - expectedRatio)).toBeLessThan(0.015);

    // 4) Interactive placement of a 10 mH inductor still receives hidden R_inductor in [6, 30] Ohm
    store.getState().startPlacingComponent('inductor', 10e-3);
    store.getState().selectPlacementHole('bb-g-35');
    const placedInd = store.getState().selectPlacementHole('bb-g-40');
    expect(placedInd).not.toBeNull();
    expect(placedInd!.state.inductance).toBeCloseTo(10e-3, 9);
    expect(placedInd!.state.seriesResistance).toBeGreaterThanOrEqual(6);
    expect(placedInd!.state.seriesResistance).toBeLessThanOrEqual(30);

    store.getState().disposeEngine();
  });
});
