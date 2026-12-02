import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, Search, Trash2, X } from 'lucide-react';
import {
  BREADBOARD_COLS,
  BREADBOARD_RAIL_SLOTS,
  BREADBOARD_SVG_HEIGHT,
  BREADBOARD_SVG_OFFSET_Y,
  BREADBOARD_WIDTH,
  breadboardHolePos,
  breadboardRailPos,
  getBreadboardBusId,
  getEquipmentPlugin,
  getPassiveComponentPlugin,
  resolvePortDescriptor,
  type PassiveComponentTypeId,
} from '../../registry/equipmentRegistry';
import {
  type PlacedPassiveComponent,
  type PlacingComponentDraft,
  useWorkbenchStore,
} from '../../store/workbenchStore';
import { parseEngineeringValue } from '../controls/knobMath';
import { computeResistor4Bands, formatPassiveLabel } from './resistorColorCode';

interface BreadboardHole {
  portId: string;
  busId: string;
  label: string;
  x: number; // local SVG coords inside body (0..580)
  y: number; // local SVG coords inside body (0..226)
  worldOffsetX: number; // relative to chassis top-left
  worldOffsetY: number;
  kind: 'strip' | 'rail-pos' | 'rail-neg';
}

const ROWS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'] as const;
const COL_NUMBERS = [1, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60] as const;

const ALL_BREADBOARD_HOLES: BreadboardHole[] = (() => {
  const holes: BreadboardHole[] = [];

  for (const side of ['top', 'bot'] as const) {
    for (const pol of ['pos', 'neg'] as const) {
      for (let slot = 1; slot <= BREADBOARD_RAIL_SLOTS; slot++) {
        const portId = `bb-rail-${side}-${pol}-${slot}`;
        const pos = breadboardRailPos(side, pol, slot);
        holes.push({
          portId,
          busId: getBreadboardBusId(portId),
          label: `${side === 'top' ? 'Top' : 'Bottom'} ${pol === 'pos' ? '+' : '-'} (${slot})`,
          x: pos.offsetX,
          y: pos.offsetY - BREADBOARD_SVG_OFFSET_Y,
          worldOffsetX: pos.offsetX,
          worldOffsetY: pos.offsetY,
          kind: pol === 'pos' ? 'rail-pos' : 'rail-neg',
        });
      }
    }
  }

  for (const row of ROWS) {
    for (let col = 1; col <= BREADBOARD_COLS; col++) {
      const portId = `bb-${row}-${col}`;
      const pos = breadboardHolePos(row, col);
      holes.push({
        portId,
        busId: getBreadboardBusId(portId),
        label: `${row.toUpperCase()}${col}`,
        x: pos.offsetX,
        y: pos.offsetY - BREADBOARD_SVG_OFFSET_Y,
        worldOffsetX: pos.offsetX,
        worldOffsetY: pos.offsetY,
        kind: 'strip',
      });
    }
  }

  return holes;
})();

const QUICK_SPAWN_CHIPS: Array<{
  label: string;
  typeId: 'resistor' | 'capacitor' | 'inductor';
  value: number;
}> = [
  { label: '+220Ω', typeId: 'resistor', value: 220 },
  { label: '+330Ω', typeId: 'resistor', value: 330 },
  { label: '+1kΩ', typeId: 'resistor', value: 1000 },
  { label: '+0.1µF', typeId: 'capacitor', value: 0.1e-6 },
  { label: '+1µF', typeId: 'capacitor', value: 1.0e-6 },
  { label: '+3.3mH', typeId: 'inductor', value: 3.3e-3 },
  { label: '+6.6mH', typeId: 'inductor', value: 6.6e-3 },
];

function getCompParamKey(
  typeId: PlacedPassiveComponent['typeId'],
): 'resistance' | 'capacitance' | 'inductance' {
  const meta = getPassiveComponentPlugin(typeId)?.passiveMeta;
  if (meta) return meta.paramKey;
  if (typeId === 'resistor') return 'resistance';
  if (typeId === 'capacitor') return 'capacitance';
  return 'inductance';
}

function formatHoleShort(portId: string): string {
  return resolvePortDescriptor('breadboard', portId)?.label ?? portId.replace('bb-', '');
}

function renderPassiveBodyGraphic(
  typeId: PassiveComponentTypeId,
  nominalVal: number,
  dist: number,
) {
  if (typeId === 'resistor') {
    const [b1, b2, b3, b4] = computeResistor4Bands(nominalVal);
    const bw = Math.max(22, Math.min(34, dist * 0.65));
    return (
      <>
        <rect
          x={-bw * 0.5}
          y={-5}
          width={bw}
          height={10}
          rx={3.5}
          fill="#E6D3A7"
          stroke="#9C8454"
          strokeWidth={0.9}
        />
        <rect x={-bw * 0.34} y={-5} width={2.6} height={10} fill={b1.hex} />
        <rect x={-bw * 0.14} y={-5} width={2.6} height={10} fill={b2.hex} />
        <rect x={bw * 0.06} y={-5} width={2.6} height={10} fill={b3.hex} />
        <rect x={bw * 0.28} y={-5} width={2.2} height={10} fill={b4.hex} />
      </>
    );
  }
  if (typeId === 'capacitor') {
    return nominalVal < 0.5e-6 ? (
      <>
        <ellipse cx={0} cy={0} rx={7} ry={6.5} fill="#D97706" stroke="#92400E" strokeWidth={0.9} />
        <line x1={-3} y1={0} x2={3} y2={0} stroke="#FEF3C7" strokeWidth={0.9} />
      </>
    ) : (
      <>
        <rect x={-9} y={-6} width={18} height={12} rx={2.5} fill="#2E2C3B" stroke="#71717A" strokeWidth={0.9} />
        <rect x={4} y={-6} width={3} height={12} fill="#CBD5E1" />
      </>
    );
  }
  return (
    <>
      <rect x={-13} y={-6} width={26} height={12} rx={3} fill="#3F3F46" stroke="#18181B" strokeWidth={0.9} />
      <line x1={-8} y1={-5.5} x2={-8} y2={5.5} stroke="#D97706" strokeWidth={2.2} />
      <line x1={-3} y1={-5.5} x2={-3} y2={5.5} stroke="#F59E0B" strokeWidth={2.2} />
      <line x1={2} y1={-5.5} x2={2} y2={5.5} stroke="#D97706" strokeWidth={2.2} />
      <line x1={7} y1={-5.5} x2={7} y2={5.5} stroke="#F59E0B" strokeWidth={2.2} />
    </>
  );
}

export interface BreadboardPlacementBannerProps {
  draft: PlacingComponentDraft;
  hoveredSameBus?: boolean;
  onCancel: () => void;
}

export const BreadboardPlacementBanner: React.FC<BreadboardPlacementBannerProps> = ({
  draft,
  hoveredSameBus = false,
  onCancel,
}) => (
  <div
    data-testid="breadboard-placement-banner"
    className="flex w-full items-center justify-between gap-2 text-[10px]"
  >
    <div className="flex min-w-0 items-center gap-1.5 truncate">
      <span className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-scope-ch2" />
      <span className="truncate font-semibold text-scope-ch2">
        Placing {formatPassiveLabel(draft.typeId, draft.value)}{' '}
        {getPassiveComponentPlugin(draft.typeId)?.displayName ?? draft.typeId}:{' '}
        {draft.pinA
          ? `Pin A (${formatHoleShort(draft.pinA)}) → Click Pin B hole`
          : 'Click Pin A hole on BB-830'}
      </span>
      {hoveredSameBus && (
        <span className="shrink-0 rounded bg-status-warning/20 px-1 py-0.5 text-[9px] font-semibold text-status-warning">
          same strip
        </span>
      )}
    </div>
    <button
      type="button"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onCancel();
      }}
      className="shrink-0 rounded border border-structural bg-chassis px-2 py-0.5 text-[10px] text-textPrimary hover:border-status-danger"
    >
      Cancel (Esc)
    </button>
  </div>
);

export const Breadboard: React.FC<{ instanceId: string }> = ({ instanceId }) => {
  const inst = useWorkbenchStore((s) => s.instruments.find((i) => i.id === instanceId));
  const cables = useWorkbenchStore((s) => s.cables);
  const pendingCable = useWorkbenchStore((s) => s.pendingCable);
  const allPlacedComponents = useWorkbenchStore((s) => s.placedComponents);
  const placedComponents = useMemo(
    () => allPlacedComponents.filter((c) => c.breadboardId === instanceId),
    [allPlacedComponents, instanceId],
  );
  const selectedComponentId = useWorkbenchStore((s) => s.selectedComponentId);
  const repinningComponentId = useWorkbenchStore((s) => s.repinningComponentId);
  const repinFirstHole = useWorkbenchStore((s) => s.repinFirstHole);
  const placingComponentDraft = useWorkbenchStore((s) => s.placingComponentDraft);

  const startCable = useWorkbenchStore((s) => s.startCable);
  const completeCable = useWorkbenchStore((s) => s.completeCable);
  const spawnPassiveComponent = useWorkbenchStore((s) => s.spawnPassiveComponent);
  const hotReloadComponentParam = useWorkbenchStore((s) => s.hotReloadComponentParam);
  const setSelectedComponentId = useWorkbenchStore((s) => s.setSelectedComponentId);
  const removePlacedComponent = useWorkbenchStore((s) => s.removePlacedComponent);
  const startRepinComponent = useWorkbenchStore((s) => s.startRepinComponent);
  const selectRepinHole = useWorkbenchStore((s) => s.selectRepinHole);
  const cancelRepinComponent = useWorkbenchStore((s) => s.cancelRepinComponent);
  const selectPlacementHole = useWorkbenchStore((s) => s.selectPlacementHole);
  const cancelPlacingComponent = useWorkbenchStore((s) => s.cancelPlacingComponent);
  const snapDmmProbesToComponent = useWorkbenchStore((s) => s.snapDmmProbesToComponent);

  const [hoveredHole, setHoveredHole] = useState<BreadboardHole | null>(null);
  const [customDraft, setCustomDraft] = useState('');
  const customInputRef = useRef<HTMLInputElement>(null);

  const connectedPorts = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of cables) {
      if (c.from.instanceId === instanceId) map.set(c.from.portId, c.color);
      if (c.to.instanceId === instanceId) map.set(c.to.portId, c.color);
    }
    return map;
  }, [cables, instanceId]);

  const selectedComp = useMemo(
    () => placedComponents.find((c) => c.id === selectedComponentId) ?? null,
    [placedComponents, selectedComponentId],
  );

  useEffect(() => {
    if (selectedComp) {
      const paramKey = getCompParamKey(selectedComp.typeId);
      setCustomDraft(formatPassiveLabel(selectedComp.typeId, selectedComp.state[paramKey] ?? 0));
    }
  }, [selectedComp]);

  const handleHoleClick = (e: React.MouseEvent, hole: BreadboardHole) => {
    e.stopPropagation();
    if (placingComponentDraft) {
      selectPlacementHole(hole.portId, instanceId);
      return;
    }
    if (repinningComponentId) {
      selectRepinHole(hole.portId);
      return;
    }
    if (pendingCable) {
      completeCable({ instanceId, portId: hole.portId });
      return;
    }
    const baseX = inst?.x ?? 0;
    const baseY = inst?.y ?? 0;
    startCable(
      { instanceId, portId: hole.portId },
      baseX + hole.worldOffsetX,
      baseY + hole.worldOffsetY,
    );
  };

  const applyCustomValue = () => {
    if (!selectedComp) return;
    const parsed = parseEngineeringValue(customDraft);
    if (parsed !== null && parsed > 0) {
      hotReloadComponentParam(selectedComp.id, getCompParamKey(selectedComp.typeId), parsed);
    }
  };

  const renderPlacedComponent = (comp: PlacedPassiveComponent) => {
    const pA = resolvePortDescriptor('breadboard', comp.pinA);
    const pB = resolvePortDescriptor('breadboard', comp.pinB);
    if (!pA || !pB) return null;

    const x1 = pA.offsetX;
    const y1 = pA.offsetY - BREADBOARD_SVG_OFFSET_Y;
    const x2 = pB.offsetX;
    const y2 = pB.offsetY - BREADBOARD_SVG_OFFSET_Y;
    const mx = 0.5 * (x1 + x2);
    const my = 0.5 * (y1 + y2);
    const dist = Math.hypot(x2 - x1, y2 - y1);
    let angleDeg = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
    if (angleDeg > 90) angleDeg -= 180;
    if (angleDeg < -90) angleDeg += 180;

    const isSelected = comp.id === selectedComponentId;
    const paramKey = getCompParamKey(comp.typeId);
    const nominalVal = comp.state[paramKey] ?? 0;
    const labelText = `${comp.id} ${formatPassiveLabel(comp.typeId, nominalVal)}`;

    const isPickingHoles = Boolean(placingComponentDraft || repinningComponentId);

    return (
      <g
        key={comp.id}
        data-component-id={comp.id}
        className={isPickingHoles ? 'pointer-events-none opacity-80' : 'cursor-pointer'}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          if (isPickingHoles) return;
          setSelectedComponentId(isSelected ? null : comp.id);
        }}
      >
        {/* Wire leads terminating cleanly at pinA & pinB */}
        <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#94A3B8" strokeWidth={2.2} strokeLinecap="round" />
        <circle cx={x1} cy={y1} r={2.3} fill="#CBD5E1" stroke="#18181B" strokeWidth={0.7} />
        <circle cx={x2} cy={y2} r={2.3} fill="#CBD5E1" stroke="#18181B" strokeWidth={0.7} />

        {/* Component Body */}
        <g transform={`translate(${mx}, ${my}) rotate(${angleDeg})`}>
          {isSelected && (
            <rect
              x={-16}
              y={-9}
              width={32}
              height={18}
              rx={4}
              fill="none"
              stroke="#6E6A8C"
              strokeWidth={1.8}
            />
          )}

          {renderPassiveBodyGraphic(comp.typeId, nominalVal, dist)}
        </g>

        {/* Compact value badge (omits hidden R_inductor!) */}
        <g transform={`translate(${mx}, ${my - 11})`}>
          <rect
            x={-26}
            y={-7}
            width={52}
            height={11}
            rx={3}
            fill="#18181B"
            fillOpacity={0.9}
            stroke={isSelected ? '#6E6A8C' : '#363445'}
            strokeWidth={0.8}
          />
          <text
            x={0}
            y={1}
            textAnchor="middle"
            fill="#F4F4F6"
            fontSize={7.5}
            fontFamily="JetBrains Mono, monospace"
            fontWeight={600}
          >
            {labelText}
          </text>
        </g>
      </g>
    );
  };

  const renderPlacementGhost = () => {
    if (!placingComponentDraft || !placingComponentDraft.pinA || !hoveredHole) return null;
    if (hoveredHole.portId === placingComponentDraft.pinA) return null;
    const pA = resolvePortDescriptor('breadboard', placingComponentDraft.pinA);
    if (!pA) return null;

    const x1 = pA.offsetX;
    const y1 = pA.offsetY - BREADBOARD_SVG_OFFSET_Y;
    const x2 = hoveredHole.x;
    const y2 = hoveredHole.y;
    const mx = 0.5 * (x1 + x2);
    const my = 0.5 * (y1 + y2);
    const dist = Math.hypot(x2 - x1, y2 - y1);
    let angleDeg = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
    if (angleDeg > 90) angleDeg -= 180;
    if (angleDeg < -90) angleDeg += 180;

    const sameBus = getBreadboardBusId(placingComponentDraft.pinA) === hoveredHole.busId;
    const accentStroke = sameBus ? '#F59E0B' : '#22D3EE';
    const previewLabel = formatPassiveLabel(
      placingComponentDraft.typeId,
      placingComponentDraft.value,
    );

    return (
      <g pointerEvents="none" opacity={0.82} data-testid="placement-ghost-preview">
        <line
          x1={x1}
          y1={y1}
          x2={x2}
          y2={y2}
          stroke={accentStroke}
          strokeWidth={2.2}
          strokeDasharray="4 2.5"
          strokeLinecap="round"
        />
        <circle cx={x1} cy={y1} r={3.2} fill={accentStroke} stroke="#0B0B0E" strokeWidth={0.8} />
        <circle cx={x2} cy={y2} r={3.2} fill={accentStroke} stroke="#0B0B0E" strokeWidth={0.8} />
        <g transform={`translate(${mx}, ${my}) rotate(${angleDeg})`}>
          {renderPassiveBodyGraphic(
            placingComponentDraft.typeId,
            placingComponentDraft.value,
            Math.max(dist, 28),
          )}
        </g>
        <g transform={`translate(${mx}, ${my - 12})`}>
          <rect
            x={-28}
            y={-7}
            width={56}
            height={11}
            rx={3}
            fill="#0B0B0E"
            fillOpacity={0.92}
            stroke={accentStroke}
            strokeWidth={0.9}
          />
          <text
            x={0}
            y={1}
            textAnchor="middle"
            fill={accentStroke}
            fontSize={7.5}
            fontFamily="JetBrains Mono, monospace"
            fontWeight={600}
          >
            {previewLabel}
          </text>
        </g>
      </g>
    );
  };

  // Popover coordinates anchored neatly inside breadboard frame
  const popoverGeom = useMemo(() => {
    if (!selectedComp) return null;
    const pA = resolvePortDescriptor('breadboard', selectedComp.pinA);
    const pB = resolvePortDescriptor('breadboard', selectedComp.pinB);
    if (!pA || !pB) return null;
    const mx = 0.5 * (pA.offsetX + pB.offsetX);
    const my = 0.5 * (pA.offsetY + pB.offsetY) - 30;
    const left = Math.max(8, Math.min(316, mx - 128));
    const top = my > 115 ? Math.max(32, my - 110) : Math.min(106, my + 18);
    return { left, top };
  }, [selectedComp]);

  const selectedPlugin = selectedComp ? getEquipmentPlugin(selectedComp.typeId) : undefined;
  const selectedParamKey = selectedComp ? getCompParamKey(selectedComp.typeId) : 'resistance';

  return (
    <div
      className="relative h-[calc(100%-30px)] w-full select-none"
      onClick={() => setSelectedComponentId(null)}
    >
      {/* Top Quick-Spawn Passive Bar (height 32px) */}
      <div
        className={`flex h-8 items-center justify-between border-b px-2.5 transition-colors ${
          placingComponentDraft
            ? 'border-scope-ch2/50 bg-bezel/90'
            : 'border-subtle bg-toolbar/70'
        }`}
      >
        {placingComponentDraft ? (
          <BreadboardPlacementBanner
            draft={placingComponentDraft}
            hoveredSameBus={Boolean(
              placingComponentDraft.pinA &&
                hoveredHole &&
                hoveredHole.portId !== placingComponentDraft.pinA &&
                getBreadboardBusId(placingComponentDraft.pinA) === hoveredHole.busId,
            )}
            onCancel={cancelPlacingComponent}
          />
        ) : repinningComponentId ? (
          <div className="flex w-full items-center justify-between text-[10px]">
            <span className="font-semibold text-scope-ch2">
              Re-pinning {repinningComponentId}:{' '}
              {repinFirstHole ? `Pin A set (${repinFirstHole}) — click Pin B hole` : 'Click Pin A hole'}
            </span>
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                cancelRepinComponent();
              }}
              className="rounded border border-structural bg-bezel px-2 py-0.5 text-[10px] text-textPrimary hover:border-status-danger"
            >
              Cancel
            </button>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-1">
              {QUICK_SPAWN_CHIPS.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    spawnPassiveComponent(chip.typeId, chip.value);
                  }}
                  className="font-mono-tabular rounded border border-structural bg-bezel px-1.5 py-0.5 text-[9.5px] font-semibold text-textSecondary transition-colors hover:border-accent-hover hover:text-textPrimary"
                >
                  {chip.label}
                </button>
              ))}
            </div>
            <span className="font-mono-tabular text-[10px] text-textSecondary">
              {hoveredHole
                ? `${hoveredHole.label} (${hoveredHole.busId.replace('bb-', '')})`
                : `${placedComponents.length} parts · 830 pts`}
            </span>
          </>
        )}
      </div>

      {/* Pixel-Exact 830-Hole SVG Board (aligned with resolvePortDescriptor: y_svg = offsetY - BREADBOARD_SVG_OFFSET_Y) */}
      <svg
        viewBox={`0 0 ${BREADBOARD_WIDTH} ${BREADBOARD_SVG_HEIGHT}`}
        width={BREADBOARD_WIDTH}
        height={BREADBOARD_SVG_HEIGHT}
        className="block"
      >
        {/* Matte cream ABS breadboard substrate seated inside dark chassis with even padding */}
        <rect
          x={10}
          y={8}
          width={560}
          height={190}
          rx={6}
          fill="#E7E5E4"
          stroke={placingComponentDraft ? '#22D3EE' : '#A8A29E'}
          strokeWidth={placingComponentDraft ? 1.8 : 1.2}
        />

        {/* Continuous horizontal power rail polarity stripes */}
        <line x1={38} y1={14} x2={528} y2={14} stroke="#EF4444" strokeWidth={1.6} />
        <line x1={38} y1={37} x2={528} y2={37} stroke="#2563EB" strokeWidth={1.6} />
        <line x1={38} y1={164} x2={528} y2={164} stroke="#EF4444" strokeWidth={1.6} />
        <line x1={38} y1={188} x2={528} y2={188} stroke="#2563EB" strokeWidth={1.6} />

        {/* Power rail +/- glyphs */}
        <text x={24} y={23} fontSize={9} fontWeight={700} fill="#DC2626">+</text>
        <text x={25} y={34} fontSize={9} fontWeight={700} fill="#2563EB">−</text>
        <text x={24} y={173} fontSize={9} fontWeight={700} fill="#DC2626">+</text>
        <text x={25} y={184} fontSize={9} fontWeight={700} fill="#2563EB">−</text>

        {/* Central DIP ravine */}
        <rect x={22} y={96} width={536} height={8} rx={2} fill="#D6D3D1" />

        {/* Row labels a..j */}
        {ROWS.map((r) => {
          const y = breadboardHolePos(r, 1).offsetY - BREADBOARD_SVG_OFFSET_Y + 2.5;
          return (
            <g key={r} fontSize={7.5} fontWeight={700} fill="#52525B" fontFamily="Inter, sans-serif">
              <text x={20} y={y}>{r}</text>
              <text x={553} y={y}>{r}</text>
            </g>
          );
        })}

        {/* Column numbers 1, 5, 10..60 */}
        {COL_NUMBERS.map((col) => {
          const x = breadboardHolePos('a', col).offsetX;
          return (
            <g
              key={col}
              fontSize={6.8}
              fontWeight={600}
              fill="#71717A"
              fontFamily="JetBrains Mono, monospace"
              textAnchor="middle"
            >
              <text x={x} y={45}>{col}</text>
              <text x={x} y={159}>{col}</text>
            </g>
          );
        })}

        {/* All 830 tie-point sockets with hover bus continuity highlighting */}
        {ALL_BREADBOARD_HOLES.map((hole) => {
          const busActive = hoveredHole !== null && hoveredHole.busId === hole.busId;
          const wireColor = connectedPorts.get(hole.portId);
          const isPending =
            (pendingCable?.from.instanceId === instanceId &&
              pendingCable?.from.portId === hole.portId) ||
            repinFirstHole === hole.portId ||
            placingComponentDraft?.pinA === hole.portId;
          const isPlacementHover =
            Boolean(placingComponentDraft) &&
            hoveredHole?.portId === hole.portId &&
            placingComponentDraft?.pinA !== hole.portId;

          return (
            <g key={hole.portId}>
              {busActive && (
                <circle
                  cx={hole.x}
                  cy={hole.y}
                  r={3.9}
                  fill="rgba(110, 106, 140, 0.35)"
                  stroke="#6E6A8C"
                  strokeWidth={0.9}
                  pointerEvents="none"
                />
              )}
              {(isPending || isPlacementHover) && (
                <circle
                  cx={hole.x}
                  cy={hole.y}
                  r={4.2}
                  fill="none"
                  stroke={isPending ? '#22D3EE' : '#FACC15'}
                  strokeWidth={1.4}
                  pointerEvents="none"
                />
              )}
              <rect
                x={hole.x - 1.8}
                y={hole.y - 1.8}
                width={3.6}
                height={3.6}
                rx={0.6}
                fill={wireColor ? wireColor : '#27272A'}
                stroke={wireColor ? '#F4F4F6' : undefined}
                strokeWidth={wireColor ? 0.6 : 0}
                pointerEvents="none"
              />
              <circle
                data-hole-id={hole.portId}
                cx={hole.x}
                cy={hole.y}
                r={4.0}
                fill="transparent"
                className="cursor-crosshair"
                onPointerDown={(e) => e.stopPropagation()}
                onMouseEnter={() => setHoveredHole(hole)}
                onMouseLeave={() =>
                  setHoveredHole((cur) => (cur?.portId === hole.portId ? null : cur))
                }
                onClick={(e) => handleHoleClick(e, hole)}
              />
            </g>
          );
        })}

        {/* Placed passive components rendered directly on breadboard pins */}
        {placedComponents.map(renderPlacedComponent)}

        {/* Interactive Pin A -> Pin B ghost component preview */}
        {renderPlacementGhost()}
      </svg>

      {/* Live Parameter Hot-Reload Inspector Popover */}
      {selectedComp && popoverGeom && selectedPlugin && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          style={{ left: popoverGeom.left, top: popoverGeom.top, width: 256, zIndex: 40 }}
          className="absolute rounded-card border border-structural bg-chassis p-2.5 shadow-2xl"
        >
          <div className="flex items-center justify-between border-b border-subtle pb-1.5">
            <div>
              <span className="font-mono-tabular text-xs font-bold text-textPrimary">
                {selectedComp.id}
              </span>
              <span className="ml-1.5 text-[10px] text-textSecondary">
                {selectedComp.pinA.replace('bb-', '')} ↔ {selectedComp.pinB.replace('bb-', '')}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setSelectedComponentId(null)}
              className="rounded p-0.5 text-textMuted hover:bg-bezel hover:text-textPrimary"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Standard E24 Preset Chips (instant hot-reload without pause) */}
          <div className="mt-2 flex flex-wrap gap-1">
            {(selectedPlugin.e24Presets ?? []).map((val) => {
              const current = selectedComp.state[selectedParamKey] ?? 0;
              const isCurrent = Math.abs(current - val) <= val * 0.01;
              return (
                <button
                  key={val}
                  type="button"
                  onClick={() =>
                    hotReloadComponentParam(selectedComp.id, selectedParamKey, val)
                  }
                  className={`font-mono-tabular rounded border px-1.5 py-0.5 text-[9.5px] font-semibold transition-colors ${
                    isCurrent
                      ? 'border-accent-hover bg-accent text-textPrimary'
                      : 'border-structural bg-bezel text-textSecondary hover:text-textPrimary'
                  }`}
                >
                  {formatPassiveLabel(selectedComp.typeId, val)}
                </button>
              );
            })}
          </div>

          {/* Custom Value Entry */}
          <div className="mt-2 flex items-center gap-1">
            <input
              ref={customInputRef}
              type="text"
              value={customDraft}
              onChange={(e) => setCustomDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') applyCustomValue();
              }}
              placeholder="e.g. 4.7k or 220n"
              className="font-mono-tabular min-w-0 flex-1 rounded border border-structural bg-screen px-2 py-1 text-[11px] text-textPrimary outline-none focus:border-accent-hover"
            />
            <button
              type="button"
              onClick={applyCustomValue}
              className="rounded border border-accent-hover bg-accent px-2 py-1 text-[10px] font-semibold text-textPrimary hover:bg-accent-hover"
            >
              Apply
            </button>
          </div>

          {selectedComp.typeId === 'inductor' && (
            <div className="mt-1.5 rounded bg-bezel/60 px-1.5 py-1 text-[9px] text-textSecondary">
              Winding R_inductor hidden — probe off-circuit in DMM Ω mode
            </div>
          )}

          {/* Action Strip: DMM Probe / Re-pin / Delete */}
          <div className="mt-2 flex items-center justify-between gap-1 border-t border-subtle pt-1.5">
            <button
              type="button"
              onClick={() => snapDmmProbesToComponent(selectedComp.id)}
              className="flex flex-1 items-center justify-center gap-1 rounded border border-structural bg-bezel py-1 text-[10px] font-medium text-textPrimary hover:border-accent-hover"
            >
              <Search className="h-3 w-3 text-scope-ch2" />
              <span>Probe DMM</span>
            </button>
            <button
              type="button"
              onClick={() => startRepinComponent(selectedComp.id)}
              className="flex flex-1 items-center justify-center gap-1 rounded border border-structural bg-bezel py-1 text-[10px] font-medium text-textPrimary hover:border-accent-hover"
            >
              <Crosshair className="h-3 w-3 text-scope-ch1" />
              <span>Move Pins</span>
            </button>
            <button
              type="button"
              onClick={() => removePlacedComponent(selectedComp.id)}
              aria-label={`Remove ${selectedComp.id}`}
              className="flex items-center justify-center rounded border border-structural bg-bezel px-2 py-1 text-textSecondary hover:border-status-danger hover:text-status-danger"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
