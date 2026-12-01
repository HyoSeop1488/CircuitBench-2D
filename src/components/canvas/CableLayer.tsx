import React, { useState } from 'react';
import { Scissors } from 'lucide-react';
import {
  getPortWorldPosition,
  useWorkbenchStore,
} from '../../store/workbenchStore';
import { computeCableBezier } from './cableMath';

export const CableLayer: React.FC = () => {
  const instruments = useWorkbenchStore((s) => s.instruments);
  const cables = useWorkbenchStore((s) => s.cables);
  const pendingCable = useWorkbenchStore((s) => s.pendingCable);
  const removeCable = useWorkbenchStore((s) => s.removeCable);
  const latestFrame = useWorkbenchStore((s) => s.latestFrame);

  const [hoveredCableId, setHoveredCableId] = useState<string | null>(null);

  const warnings = latestFrame?.warnings ?? [];
  const hasGroundShort = warnings.some((w) => w.code === 'COMMON_GROUND_SHORT');
  const hasFloatingGround = warnings.some((w) => w.code === 'FLOATING_GROUND');

  const pendingStart = pendingCable
    ? getPortWorldPosition(instruments, pendingCable.from)
    : null;
  const pendingGeom =
    pendingCable && pendingStart
      ? computeCableBezier(
          pendingStart.x,
          pendingStart.y,
          pendingStart.exitNormal,
          pendingCable.cursorWorldX,
          pendingCable.cursorWorldY,
          [0, 1],
        )
      : null;

  return (
    <svg
      className="pointer-events-none absolute left-0 top-0 overflow-visible"
      width="1"
      height="1"
      style={{ zIndex: 900 }}
    >
      {cables.map((cable) => {
        const p1 = getPortWorldPosition(instruments, cable.from);
        const p2 = getPortWorldPosition(instruments, cable.to);
        if (!p1 || !p2) return null;

        const geom = computeCableBezier(p1.x, p1.y, p1.exitNormal, p2.x, p2.y, p2.exitNormal);
        const isHovered = hoveredCableId === cable.id;
        const strokeWidth =
          cable.style === 'bnc' || cable.style === 'bnc-probe'
            ? 3.5
            : cable.style === 'jumper'
              ? 2
              : 3;

        const isScopeGndCable =
          (cable.from.instanceId === 'scope-1' && cable.from.portId.endsWith('-gnd')) ||
          (cable.to.instanceId === 'scope-1' && cable.to.portId.endsWith('-gnd'));

        return (
          <g key={cable.id}>
            {/* Subtle drop shadow under cable */}
            <path
              d={geom.pathD}
              fill="none"
              stroke="rgba(0,0,0,0.55)"
              strokeWidth={strokeWidth + 2}
              strokeLinecap="round"
            />
            {/* Fault warning halo for Common-Ground Short or Floating GND */}
            {isScopeGndCable && (hasGroundShort || hasFloatingGround) && (
              <path
                d={geom.pathD}
                fill="none"
                stroke={hasGroundShort ? '#EF4444' : '#F59E0B'}
                strokeWidth={strokeWidth + 4}
                strokeDasharray="6 4"
                strokeLinecap="round"
                opacity={0.8}
              />
            )}
            {/* Hover highlight halo */}
            {isHovered && (
              <path
                d={geom.pathD}
                fill="none"
                stroke="#6E6A8C"
                strokeWidth={strokeWidth + 4}
                strokeLinecap="round"
                opacity={0.75}
              />
            )}
            {/* Visible insulated cable path */}
            <path
              d={geom.pathD}
              fill="none"
              stroke={cable.color}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
            />
            {/* Endpoint connector plugs */}
            {(cable.style === 'bnc' || cable.style === 'bnc-probe') && (
              <>
                <circle cx={p1.x} cy={p1.y} r={5} fill="#CBD5E1" stroke="#363445" strokeWidth={1} />
                <circle cx={p2.x} cy={p2.y} r={5} fill="#CBD5E1" stroke="#363445" strokeWidth={1} />
              </>
            )}
            {(cable.style === 'banana-red' || cable.style === 'banana-black') && (
              <>
                <circle cx={p1.x} cy={p1.y} r={4.5} fill={cable.color} stroke="#F4F4F6" strokeWidth={0.8} />
                <circle cx={p2.x} cy={p2.y} r={4.5} fill={cable.color} stroke="#F4F4F6" strokeWidth={0.8} />
              </>
            )}
            {cable.style === 'alligator-gnd' && (
              <>
                <rect
                  x={p1.x - 4}
                  y={p1.y - 4}
                  width={8}
                  height={8}
                  rx={2}
                  fill="#18181B"
                  stroke="#A1A1AA"
                  strokeWidth={1}
                />
                <rect
                  x={p2.x - 4}
                  y={p2.y - 4}
                  width={8}
                  height={8}
                  rx={2}
                  fill="#18181B"
                  stroke="#A1A1AA"
                  strokeWidth={1}
                />
              </>
            )}
            {/* Invisible generous hit stroke for right-click & hover snip */}
            <path
              d={geom.pathD}
              fill="none"
              stroke="transparent"
              strokeWidth={16}
              strokeLinecap="round"
              style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
              onMouseEnter={() => setHoveredCableId(cable.id)}
              onMouseLeave={() =>
                setHoveredCableId((cur) => (cur === cable.id ? null : cur))
              }
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                removeCable(cable.id);
              }}
            />
            {/* Floating midpoint snip button on hover */}
            {isHovered && (
              <foreignObject
                x={geom.midX - 13}
                y={geom.midY - 13}
                width={26}
                height={26}
                style={{ pointerEvents: 'auto', overflow: 'visible' }}
                onMouseEnter={() => setHoveredCableId(cable.id)}
                onMouseLeave={() =>
                  setHoveredCableId((cur) => (cur === cable.id ? null : cur))
                }
              >
                <button
                  type="button"
                  title="Disconnect cable (or right-click wire)"
                  onClick={(e) => {
                    e.stopPropagation();
                    removeCable(cable.id);
                  }}
                  className="flex h-6 w-6 items-center justify-center rounded-full border border-structural bg-chassis text-textSecondary shadow-md transition-colors hover:border-status-danger hover:bg-status-danger hover:text-white"
                >
                  <Scissors className="h-3.5 w-3.5" />
                </button>
              </foreignObject>
            )}
          </g>
        );
      })}

      {/* Live pending wire preview */}
      {pendingGeom && pendingStart && (
        <g>
          <path
            d={pendingGeom.pathD}
            fill="none"
            stroke="#6E6A8C"
            strokeWidth={3}
            strokeDasharray="6 4"
            strokeLinecap="round"
          />
          <circle
            cx={pendingCable!.cursorWorldX}
            cy={pendingCable!.cursorWorldY}
            r={4.5}
            fill="#6E6A8C"
            stroke="#F4F4F6"
            strokeWidth={1}
          />
        </g>
      )}
    </svg>
  );
};
