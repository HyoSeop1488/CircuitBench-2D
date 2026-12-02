import React, { useEffect, useRef, useState } from 'react';
import { GripHorizontal } from 'lucide-react';
import {
  arePortsCompatible,
  getEquipmentPlugin,
  type PortDescriptor,
  resolvePortDescriptor,
} from '../../registry/equipmentRegistry';
import {
  type InstrumentInstance,
  useWorkbenchStore,
} from '../../store/workbenchStore';
import { CableLayer } from './CableLayer';

function PortAnchor({
  instanceId,
  port,
  compatible,
  isPendingSource,
  isConnected,
  faultStatus,
  onPortClick,
}: {
  instanceId: string;
  port: PortDescriptor;
  compatible: boolean;
  isPendingSource: boolean;
  isConnected: boolean;
  faultStatus: 'danger' | 'warning' | null;
  onPortClick: (e: React.MouseEvent, instanceId: string, portId: string) => void;
}) {
  const isBnc = port.connectorType === 'bnc';
  const isRedBanana = port.connectorType === 'banana-red';
  const isBlackBanana = port.connectorType === 'banana-black';
  const isGround = port.isGroundClip;

  return (
    <button
      type="button"
      title={`${port.label}${isConnected ? ' (connected)' : ''}`}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => onPortClick(e, instanceId, port.id)}
      style={{
        left: port.offsetX,
        top: port.offsetY,
        transform: 'translate(-50%, -50%)',
      }}
      className="group absolute z-20 flex flex-col items-center focus:outline-none"
    >
      {/* Compatibility / active / fault ring */}
      {(compatible || isPendingSource || faultStatus) && (
        <span
          className={`pointer-events-none absolute -inset-1.5 rounded-full border-2 ${
            faultStatus === 'danger'
              ? 'animate-pulse border-status-danger'
              : faultStatus === 'warning'
                ? 'animate-pulse border-status-warning'
                : isPendingSource
                  ? 'border-textPrimary'
                  : 'animate-pulse border-accent-hover'
          }`}
        />
      )}

      {isBnc ? (
        <span className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-[#CBD5E1] bg-[#272633] shadow-inner transition-transform group-hover:scale-110">
          <span
            className="h-2.5 w-2.5 rounded-full border border-[#111113]"
            style={{ backgroundColor: port.color ?? '#CBD5E1' }}
          />
        </span>
      ) : isRedBanana || isBlackBanana ? (
        <span
          className={`flex h-5 w-5 items-center justify-center rounded-full border-2 transition-transform group-hover:scale-110 ${
            isRedBanana
              ? 'border-[#F87171] bg-[#DC2626]'
              : 'border-[#52525B] bg-[#18181B]'
          }`}
        >
          <span className="h-2 w-2 rounded-full bg-[#0B0B0E]" />
        </span>
      ) : isGround ? (
        <span className="flex h-5 w-5 items-center justify-center rounded border border-[#52525B] bg-[#18181B] font-mono text-[10px] font-bold text-textSecondary transition-transform group-hover:scale-110">
          ⏚
        </span>
      ) : (
        <span
          className="flex h-4 w-4 items-center justify-center rounded-full border border-structural bg-bezel transition-transform group-hover:scale-110"
          style={{
            boxShadow: isConnected ? `0 0 0 2px ${port.color ?? '#6E6A8C'}` : undefined,
          }}
        >
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: port.color ?? '#CBD5E1' }}
          />
        </span>
      )}
    </button>
  );
}

const InstrumentSurface: React.FC<{ inst: InstrumentInstance }> = ({ inst }) => {
  const plugin = getEquipmentPlugin(inst.typeId);
  if (plugin?.PanelComponent) {
    const Panel = plugin.PanelComponent;
    return <Panel instanceId={inst.id} state={{}} />;
  }
  return (
    <div className="flex h-[calc(100%-30px)] items-center justify-center p-3 text-xs text-textMuted">
      Unregistered panel: {inst.typeId}
    </div>
  );
};

export const WorkbenchCanvas: React.FC = () => {
  const viewport = useWorkbenchStore((s) => s.viewport);
  const instruments = useWorkbenchStore((s) => s.instruments);
  const cables = useWorkbenchStore((s) => s.cables);
  const pendingCable = useWorkbenchStore((s) => s.pendingCable);
  const placingComponentDraft = useWorkbenchStore((s) => s.placingComponentDraft);
  const latestFrame = useWorkbenchStore((s) => s.latestFrame);

  const panBy = useWorkbenchStore((s) => s.panBy);
  const zoomAt = useWorkbenchStore((s) => s.zoomAt);
  const moveInstrument = useWorkbenchStore((s) => s.moveInstrument);
  const bringToFront = useWorkbenchStore((s) => s.bringToFront);
  const startCable = useWorkbenchStore((s) => s.startCable);
  const updatePendingCursor = useWorkbenchStore((s) => s.updatePendingCursor);
  const completeCable = useWorkbenchStore((s) => s.completeCable);
  const cancelPendingCable = useWorkbenchStore((s) => s.cancelPendingCable);
  const cancelRepinComponent = useWorkbenchStore((s) => s.cancelRepinComponent);
  const cancelPlacingComponent = useWorkbenchStore((s) => s.cancelPlacingComponent);
  const undoCable = useWorkbenchStore((s) => s.undoCable);

  const containerRef = useRef<HTMLDivElement>(null);
  const [spaceDown, setSpaceDown] = useState(false);

  const panDragRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });

  const chassisDragRef = useRef<{
    id: string | null;
    startClientX: number;
    startClientY: number;
    startInstX: number;
    startInstY: number;
  }>({
    id: null,
    startClientX: 0,
    startClientY: 0,
    startInstX: 0,
    startInstY: 0,
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        cancelPendingCable();
        cancelRepinComponent();
        cancelPlacingComponent();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
          e.preventDefault();
          undoCable();
        }
      } else if (e.code === 'Space') {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'BUTTON') {
          setSpaceDown(true);
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceDown(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [cancelPendingCable, cancelRepinComponent, cancelPlacingComponent, undoCable]);

  const clientToWorld = (clientX: number, clientY: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left - viewport.panX) / viewport.zoom,
      y: (clientY - rect.top - viewport.panY) / viewport.zoom,
    };
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button === 2) {
      cancelPendingCable();
      cancelPlacingComponent();
      return;
    }
    if (e.button === 0 || e.button === 1) {
      panDragRef.current = { active: true, lastX: e.clientX, lastY: e.clientY };
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pendingCable) {
      const world = clientToWorld(e.clientX, e.clientY);
      updatePendingCursor(world.x, world.y);
    }

    if (chassisDragRef.current.id) {
      const dx = (e.clientX - chassisDragRef.current.startClientX) / viewport.zoom;
      const dy = (e.clientY - chassisDragRef.current.startClientY) / viewport.zoom;
      moveInstrument(
        chassisDragRef.current.id,
        Math.round(chassisDragRef.current.startInstX + dx),
        Math.round(chassisDragRef.current.startInstY + dy),
      );
      return;
    }

    if (panDragRef.current.active) {
      const dx = e.clientX - panDragRef.current.lastX;
      const dy = e.clientY - panDragRef.current.lastY;
      panDragRef.current.lastX = e.clientX;
      panDragRef.current.lastY = e.clientY;
      panBy(dx, dy);
    }
  };

  const handleCanvasPointerUp = () => {
    panDragRef.current.active = false;
    chassisDragRef.current.id = null;
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    if (e.ctrlKey || e.metaKey || e.target === containerRef.current) {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.08 : 1 / 1.08;
      zoomAt(viewport.zoom * factor, e.clientX, e.clientY, rect);
    }
  };

  const handlePortClick = (e: React.MouseEvent, instanceId: string, portId: string) => {
    e.stopPropagation();
    if (pendingCable) {
      completeCable({ instanceId, portId });
    } else {
      const world = clientToWorld(e.clientX, e.clientY);
      startCable({ instanceId, portId }, world.x, world.y);
    }
  };

  const pendingSourcePort = (() => {
    if (!pendingCable) return null;
    const inst = instruments.find((i) => i.id === pendingCable.from.instanceId);
    if (!inst) return null;
    return resolvePortDescriptor(inst.typeId, pendingCable.from.portId);
  })();

  const warnings = latestFrame?.warnings ?? [];
  const hasGroundShort = warnings.some((w) => w.code === 'COMMON_GROUND_SHORT');
  const hasFloatingGround = warnings.some((w) => w.code === 'FLOATING_GROUND');

  return (
    <div
      ref={containerRef}
      onPointerDown={handleCanvasPointerDown}
      onPointerMove={handleCanvasPointerMove}
      onPointerUp={handleCanvasPointerUp}
      onPointerCancel={handleCanvasPointerUp}
      onWheel={handleWheel}
      onContextMenu={(e) => {
        if (pendingCable || placingComponentDraft) {
          e.preventDefault();
          cancelPendingCable();
          cancelPlacingComponent();
        }
      }}
      className={`relative flex-1 overflow-hidden bg-canvas select-none ${
        spaceDown || panDragRef.current.active ? 'cursor-grab' : 'cursor-default'
      }`}
      style={{
        backgroundImage: 'radial-gradient(#24232E 1px, transparent 1px)',
        backgroundSize: `${24 * viewport.zoom}px ${24 * viewport.zoom}px`,
        backgroundPosition: `${viewport.panX}px ${viewport.panY}px`,
      }}
    >
      <div
        className="absolute left-0 top-0 origin-top-left"
        style={{
          transform: `translate3d(${viewport.panX}px, ${viewport.panY}px, 0) scale(${viewport.zoom})`,
        }}
      >
        {instruments
          .filter((i) => i.visible)
          .map((inst) => {
            const plugin = getEquipmentPlugin(inst.typeId);
            if (!plugin) return null;

            return (
              <div
                key={inst.id}
                onPointerDown={() => bringToFront(inst.id)}
                style={{
                  left: inst.x,
                  top: inst.y,
                  width: plugin.defaultSize.width,
                  height: plugin.defaultSize.height,
                  zIndex: inst.zIndex,
                }}
                className="absolute rounded-chassis border border-structural bg-chassis shadow-chassis"
              >
                {/* Draggable chassis top grip bar */}
                <div
                  onPointerDown={(e) => {
                    if (e.button !== 0 || spaceDown) return;
                    e.stopPropagation();
                    bringToFront(inst.id);
                    chassisDragRef.current = {
                      id: inst.id,
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      startInstX: inst.x,
                      startInstY: inst.y,
                    };
                  }}
                  className="flex h-[30px] cursor-grab items-center justify-between border-b border-subtle px-3 active:cursor-grabbing"
                >
                  <div className="flex items-center gap-2">
                    {plugin.modelBadge && (
                      <span className="font-display text-xs font-semibold tracking-[-0.02em] text-textPrimary">
                        {plugin.modelBadge}
                      </span>
                    )}
                    <span className="text-[11px] font-medium text-textSecondary">
                      {plugin.displayName}
                    </span>
                  </div>
                  <GripHorizontal className="h-3.5 w-3.5 text-textMuted" />
                </div>

                {/* Instrument body */}
                <InstrumentSurface inst={inst} />

                {/* Interactive port anchors (Breadboard handles its own 830 tie-point anchors) */}
                {inst.typeId !== 'breadboard' &&
                  plugin.ports.map((port) => {
                  const isPendingSource =
                    pendingCable?.from.instanceId === inst.id &&
                    pendingCable?.from.portId === port.id;
                  const compatible =
                    !!pendingSourcePort &&
                    !isPendingSource &&
                    arePortsCompatible(pendingSourcePort, port);
                  const isConnected = cables.some(
                    (c) =>
                      (c.from.instanceId === inst.id && c.from.portId === port.id) ||
                      (c.to.instanceId === inst.id && c.to.portId === port.id),
                  );
                  const isScopeGnd = inst.id === 'scope-1' && port.id.endsWith('-gnd');
                  const faultStatus = isScopeGnd
                    ? hasGroundShort
                      ? 'danger'
                      : hasFloatingGround
                        ? 'warning'
                        : null
                    : null;

                  return (
                    <PortAnchor
                      key={port.id}
                      instanceId={inst.id}
                      port={port}
                      compatible={compatible}
                      isPendingSource={isPendingSource}
                      isConnected={isConnected}
                      faultStatus={faultStatus}
                      onPortClick={handlePortClick}
                    />
                  );
                })}
              </div>
            );
          })}

        <CableLayer />
      </div>
    </div>
  );
};
