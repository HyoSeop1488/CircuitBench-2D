import { getBreadboardBusId, resolvePortDescriptor } from '../registry/equipmentRegistry';
import type {
  OscilloscopeConfig,
  OscilloscopeFrameView,
  PowerSupplyConfig,
  SignalGenConfig,
} from '../wasm/engineBridge';
import type { ExamPresetId } from './presets';
import type { PlacedPassiveComponent, WorkbenchCable } from './workbenchStore';

export type FaultId =
  | 'buffer-power-off'
  | 'floating-gnd-clip'
  | 'wrong-vin-switch'
  | 'voffset-zero-clipping'
  | 'common-ground-short'
  | 'open-breadboard-pin'
  | 'scope-misconfig';

export const ALL_FAULT_IDS: readonly FaultId[] = [
  'buffer-power-off',
  'floating-gnd-clip',
  'wrong-vin-switch',
  'voffset-zero-clipping',
  'common-ground-short',
  'open-breadboard-pin',
  'scope-misconfig',
] as const;

export interface ActiveFaultSession {
  faultId: FaultId;
  title: string;
  hint: string;
  explanation: string;
  hintRevealed: boolean;
  injectedAt: number;
  baselinePresetId: ExamPresetId;
  targetComponentId?: string;
}

export interface FaultVerificationResult {
  fixed: boolean;
  faultId: FaultId;
  title: string;
  message: string;
}

export interface FaultWorkbenchSnapshot {
  cables: WorkbenchCable[];
  placedComponents: PlacedPassiveComponent[];
  psu: PowerSupplyConfig;
  sigGen: SignalGenConfig;
  scope: OscilloscopeConfig;
  bufferSwitchRoute: 'VIN1' | 'VIN2';
}

export interface FaultVerificationContext extends FaultWorkbenchSnapshot {
  latestFrame: OscilloscopeFrameView | null;
}

export function pickRandomFaultId(excludeId?: FaultId | null, seed?: number): FaultId {
  const candidates = excludeId ? ALL_FAULT_IDS.filter((f) => f !== excludeId) : [...ALL_FAULT_IDS];
  const raw =
    seed !== undefined
      ? Math.abs(Math.trunc(seed))
      : Math.floor(Math.random() * candidates.length * 17);
  return candidates[raw % candidates.length];
}

function shiftBreadboardCol(portId: string, usedCols: Set<number>): string | null {
  const m = /^bb-([a-j])-(\d+)$/.exec(portId);
  if (!m) return null;
  const row = m[1];
  const col = Number(m[2]);
  for (const delta of [1, -1, 2, -2]) {
    const nextCol = col + delta;
    if (nextCol >= 1 && nextCol <= 63 && !usedCols.has(nextCol)) {
      return `bb-${row}-${nextCol}`;
    }
  }
  return null;
}

export function createFaultMutation(
  faultId: FaultId,
  input: FaultWorkbenchSnapshot,
  baselinePresetId: ExamPresetId,
  seed = Date.now(),
): { patch: Partial<FaultWorkbenchSnapshot>; session: ActiveFaultSession } {
  const cables = input.cables.map((c) => ({ ...c, from: { ...c.from }, to: { ...c.to } }));
  const placedComponents = input.placedComponents.map((p) => ({
    ...p,
    state: { ...p.state },
  }));
  const psu = { ...input.psu };
  const sigGen = { ...input.sigGen };
  const scope: OscilloscopeConfig = {
    ...input.scope,
    channels: input.scope.channels.map((ch) => ({ ...ch })) as OscilloscopeConfig['channels'],
  };
  let bufferSwitchRoute = input.bufferSwitchRoute;

  const baseMeta: Omit<ActiveFaultSession, 'faultId'> = {
    title: 'Unknown Fault',
    hint: '',
    explanation: '',
    hintRevealed: false,
    injectedAt: Date.now(),
    baselinePresetId,
  };

  if (faultId === 'buffer-power-off') {
    const mode = Math.abs(Math.trunc(seed)) % 3;
    let nextCables = cables;
    if (mode === 0) {
      psu.powerOn = false;
    } else if (mode === 1) {
      psu.powerOn = true;
      psu.voltageSet = 2.0;
    } else {
      psu.powerOn = true;
      psu.voltageSet = 15.0;
      nextCables = cables.filter(
        (c) =>
          !(
            (c.from.instanceId === 'psu-1' && c.from.portId === 'psu-pos') ||
            (c.to.instanceId === 'psu-1' && c.to.portId === 'psu-pos')
          ),
      );
    }

    return {
      patch: { psu, cables: nextCables },
      session: {
        ...baseMeta,
        faultId,
        title: 'Unpowered NE5532 Buffer Rail',
        hint: 'Check the green NE5532 power LED on BUF-5532, PSU POWER switch, 15.0 V voltage dial, and the red +V cable.',
        explanation:
          'Single-supply NE5532 requires PSU POWER ON, Vcc ≥ 4.5 V (15.0 V nominal), and a +15 V cable to light the LED and drive outputs.',
      },
    };
  }

  if (faultId === 'floating-gnd-clip') {
    // Detach oscilloscope ground alligator clips so probes float without common ground return
    const nextCables = cables.filter(
      (c) =>
        !(
          (c.from.instanceId === 'scope-1' && c.from.portId.endsWith('-gnd')) ||
          (c.to.instanceId === 'scope-1' && c.to.portId.endsWith('-gnd'))
        ),
    );
    return {
      patch: { cables: nextCables },
      session: {
        ...baseMeta,
        faultId,
        title: 'Floating Oscilloscope GND Reference',
        hint: 'Inspect the black GND alligator clips under CH1/CH2 — connect them back to the breadboard top (-) GND rail.',
        explanation:
          'Without a connected oscilloscope GND reference clip, probed nodes pick up high-impedance floating hum and show inaccurate amplitudes.',
      },
    };
  }

  if (faultId === 'wrong-vin-switch') {
    bufferSwitchRoute = bufferSwitchRoute === 'VIN1' ? 'VIN2' : 'VIN1';
    return {
      patch: { bufferSwitchRoute },
      session: {
        ...baseMeta,
        faultId,
        title: 'Wrong Buffer Output Switch Position',
        hint: 'Look closely at the green VIN1/VIN2 slide switch on BUF-5532 vs. which output pin (Vout 1 or Vout 2) goes to the breadboard.',
        explanation:
          'BUF-5532 LED stays lit when powered, but flipping the green switch to VIN2 routes the signal away from Vout 1 (leaving Vout 1 pulled down to 0 V).',
      },
    };
  }

  if (faultId === 'voffset-zero-clipping') {
    sigGen.dcOffsetVolts = 0.0;
    sigGen.amplitudeVpp = Math.max(sigGen.amplitudeVpp, 4.0);
    return {
      patch: { sigGen },
      session: {
        ...baseMeta,
        faultId,
        title: 'Single-Supply Lower-Rail Clipping',
        hint: 'Inspect CH1 bottom half-cycle for flat clipping at 0.0 V and check FG-1000 DC Offset.',
        explanation:
          'With BUF-5532 powered from 0 V to +15 V, setting FG-1000 DC Offset to 0 V clips the negative half-cycle flat at 0.0 V. Restore +4.0 V or +5.0 V offset.',
      },
    };
  }

  if (faultId === 'common-ground-short') {
    // Move CH2 GND clip onto the ungrounded CH2 signal column to create a real common-ground short
    const ch2SigCable = cables.find(
      (c) =>
        (c.from.instanceId === 'scope-1' && c.from.portId === 'ch2-sig') ||
        (c.to.instanceId === 'scope-1' && c.to.portId === 'ch2-sig'),
    );
    const ch2Target = ch2SigCable
      ? ch2SigCable.from.instanceId === 'scope-1'
        ? ch2SigCable.to
        : ch2SigCable.from
      : { instanceId: 'breadboard-1', portId: 'bb-b-20' };

    const sigColMatch = /^bb-([a-j])-(\d+)$/.exec(ch2Target.portId);
    const shortPortId = sigColMatch ? `bb-e-${sigColMatch[2]}` : 'bb-e-20';
    const shortDesc = resolvePortDescriptor('breadboard', shortPortId);

    const hasCh2Gnd = cables.some(
      (c) =>
        (c.from.instanceId === 'scope-1' && c.from.portId === 'ch2-gnd') ||
        (c.to.instanceId === 'scope-1' && c.to.portId === 'ch2-gnd'),
    );

    const nextCables = hasCh2Gnd
      ? cables.map((c) => {
          if (c.from.instanceId === 'scope-1' && c.from.portId === 'ch2-gnd') {
            return { ...c, to: { instanceId: 'breadboard-1', portId: shortPortId } };
          }
          if (c.to.instanceId === 'scope-1' && c.to.portId === 'ch2-gnd') {
            return { ...c, from: { instanceId: 'breadboard-1', portId: shortPortId } };
          }
          return c;
        })
      : [
          ...cables,
          {
            id: `fault-gnd-short-${seed}`,
            from: { instanceId: 'scope-1', portId: 'ch2-gnd' },
            to: { instanceId: 'breadboard-1', portId: shortPortId },
            style: 'alligator-gnd' as const,
            color: shortDesc?.color ?? '#27272A',
          },
        ];

    return {
      patch: { cables: nextCables },
      session: {
        ...baseMeta,
        faultId,
        title: 'Common-Ground Probe Short',
        hint: 'Follow CH2 black GND clip on the breadboard — move it back onto the GND (-) rail.',
        explanation:
          'Oscilloscope GND clips are internally bonded to Node 0. Clipping CH2 GND onto an ungrounded component node shorts that branch to GND.',
      },
    };
  }

  if (faultId === 'open-breadboard-pin' && placedComponents.length > 0) {
    const usedCols = new Set<number>();
    for (const comp of placedComponents) {
      for (const p of [comp.pinA, comp.pinB]) {
        const m = /^bb-([a-j])-(\d+)$/.exec(p);
        if (m) usedCols.add(Number(m[2]));
      }
    }
    const targetComp = placedComponents[0];
    const shiftedPin = shiftBreadboardCol(targetComp.pinA, usedCols);
    if (shiftedPin) {
      targetComp.pinA = shiftedPin;
      return {
        patch: { placedComponents },
        session: {
          ...baseMeta,
          faultId,
          targetComponentId: targetComp.id,
          title: 'Open Breadboard Component Lead',
          hint: `Inspect component ${targetComp.id} pins on the breadboard — one lead is shifted by 1 column off the driven bus.`,
          explanation:
            `Moving ${targetComp.id} onto an adjacent unpopulated column opens the series loop. Use "Move Pins" on ${targetComp.id} to seat it back on the active bus.`,
        },
      };
    }
  }

  // Fallback / Fault 7: Misconfigured Scope Trigger & Channel Coupling
  scope.triggerLevelVolts = 14.5;
  scope.triggerMode = 'normal';
  scope.channels[1].coupling = 'GND';
  return {
    patch: { scope },
    session: {
      ...baseMeta,
      faultId: 'scope-misconfig',
      title: 'Misconfigured Scope Trigger & CH2 Coupling',
      hint: 'Check CH2 input coupling (switch from GND to AC/DC) and bring Trigger Level back inside the waveform (center-click Trig knob or press AUTO).',
      explanation:
        'A 14.5 V Normal trigger level freezes acquisition waiting for an unreachable edge, while CH2 GND coupling clamps the second trace flat at 0 V.',
    },
  };
}

function isBusPopulatedForOther(
  busId: string,
  selfId: string,
  cables: WorkbenchCable[],
  comps: PlacedPassiveComponent[],
): boolean {
  for (const c of cables) {
    if (c.from.instanceId === 'breadboard-1' && getBreadboardBusId(c.from.portId) === busId) {
      return true;
    }
    if (c.to.instanceId === 'breadboard-1' && getBreadboardBusId(c.to.portId) === busId) {
      return true;
    }
  }
  for (const p of comps) {
    if (p.id === selfId) continue;
    if (getBreadboardBusId(p.pinA) === busId || getBreadboardBusId(p.pinB) === busId) {
      return true;
    }
  }
  return false;
}

export function verifyFaultFix(
  session: ActiveFaultSession,
  ctx: FaultVerificationContext,
): FaultVerificationResult {
  const f = ctx.latestFrame;
  if (!f) {
    return {
      fixed: false,
      faultId: session.faultId,
      title: session.title,
      message: 'Simulation engine has not captured a frame yet.',
    };
  }

  const hasWarning = (code: string) => f.warnings.some((w) => w.code === code);
  const ch1Vpp = f.measurements[0].vpp ?? 0;
  const ch2Vpp = f.measurements[1].vpp ?? 0;

  if (hasWarning('COMMON_GROUND_SHORT')) {
    return {
      fixed: false,
      faultId: session.faultId,
      title: session.title,
      message: 'Common-Ground Short still present — move the offending scope GND clip onto GND (-).',
    };
  }
  if (hasWarning('FLOATING_GROUND')) {
    return {
      fixed: false,
      faultId: session.faultId,
      title: session.title,
      message: 'Floating GND reference still present — attach oscilloscope black GND clip to bench GND.',
    };
  }
  if (hasWarning('BUFFER_UNPOWERED') || !f.bufferPowerLedOn) {
    return {
      fixed: false,
      faultId: session.faultId,
      title: session.title,
      message: 'BUF-5532 power LED is still OFF — restore +15 V PSU power and positive cable.',
    };
  }
  if (hasWarning('BUFFER_RAIL_CLIPPING')) {
    return {
      fixed: false,
      faultId: session.faultId,
      title: session.title,
      message: 'Buffer output is clipping at 0 V — increase Signal Generator DC Offset (e.g. +4 V).',
    };
  }

  if (session.faultId === 'buffer-power-off' && f.psuActualVolts < 14.0) {
    return {
      fixed: false,
      faultId: session.faultId,
      title: session.title,
      message: `PSU output is ${f.psuActualVolts.toFixed(1)} V — raise DC Power Supply to 15.0 V.`,
    };
  }

  if (session.faultId === 'wrong-vin-switch') {
    const activePort = ctx.bufferSwitchRoute === 'VIN1' ? 'buf-vout1' : 'buf-vout2';
    const wired = ctx.cables.some(
      (c) =>
        (c.from.instanceId === 'buffer-1' && c.from.portId === activePort) ||
        (c.to.instanceId === 'buffer-1' && c.to.portId === activePort),
    );
    if (!wired || ch1Vpp < 0.2 || ch2Vpp < 0.05) {
      return {
        fixed: false,
        faultId: session.faultId,
        title: session.title,
        message: `BUF-5532 switch is on ${ctx.bufferSwitchRoute}, which does not match the wired output pin.`,
      };
    }
  }

  if (session.faultId === 'floating-gnd-clip') {
    const anyScopeGnd = ctx.cables.some(
      (c) =>
        (c.from.instanceId === 'scope-1' && c.from.portId.endsWith('-gnd')) ||
        (c.to.instanceId === 'scope-1' && c.to.portId.endsWith('-gnd')),
    );
    if (!anyScopeGnd) {
      return {
        fixed: false,
        faultId: session.faultId,
        title: session.title,
        message: 'Connect a scope black GND clip (ch1-gnd / ch2-gnd) to the breadboard GND rail.',
      };
    }
  }

  if (session.faultId === 'voffset-zero-clipping' && ctx.sigGen.dcOffsetVolts < 2.0) {
    return {
      fixed: false,
      faultId: session.faultId,
      title: session.title,
      message: 'Restore FG-1000 DC Offset (+4.0 V nominal) so negative cycles clear the 0 V rail.',
    };
  }

  if (session.faultId === 'open-breadboard-pin' && session.targetComponentId) {
    const target = ctx.placedComponents.find((p) => p.id === session.targetComponentId);
    if (target) {
      const busAOk = isBusPopulatedForOther(
        getBreadboardBusId(target.pinA),
        target.id,
        ctx.cables,
        ctx.placedComponents,
      );
      const busBOk = isBusPopulatedForOther(
        getBreadboardBusId(target.pinB),
        target.id,
        ctx.cables,
        ctx.placedComponents,
      );
      if (!busAOk || !busBOk) {
        return {
          fixed: false,
          faultId: session.faultId,
          title: session.title,
          message: `Component ${target.id} still has an open lead on the breadboard.`,
        };
      }
    }
  }

  if (ctx.scope.channels[0].coupling === 'GND' || ctx.scope.channels[1].coupling === 'GND') {
    return {
      fixed: false,
      faultId: session.faultId,
      title: session.title,
      message: 'CH1 or CH2 is still set to GND coupling — switch back to AC or DC coupling.',
    };
  }

  if (session.faultId === 'scope-misconfig' && f.triggerStatus !== 'TD') {
    return {
      fixed: false,
      faultId: session.faultId,
      title: session.title,
      message: 'Scope trigger is not locked (WAIT/AUTO) — adjust Trigger Level into the waveform or press AUTO.',
    };
  }

  if (ch1Vpp < 0.2 || ch2Vpp < 0.05) {
    return {
      fixed: false,
      faultId: session.faultId,
      title: session.title,
      message: 'Circuit output signal is still flat on CH1/CH2 — verify buffer switch, wiring, and source output.',
    };
  }

  return {
    fixed: true,
    faultId: session.faultId,
    title: session.title,
    message: `Fixed "${session.title}" cleanly — all waveforms & telemetry nominal!`,
  };
}
