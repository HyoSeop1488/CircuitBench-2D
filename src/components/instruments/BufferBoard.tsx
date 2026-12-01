import React from 'react';
import { useWorkbenchStore } from '../../store/workbenchStore';

export const BufferBoard: React.FC<{ instanceId: string }> = () => {
  const bufferSwitchRoute = useWorkbenchStore((s) => s.bufferSwitchRoute);
  const setBufferSwitchRoute = useWorkbenchStore((s) => s.setBufferSwitchRoute);
  const ledOn = useWorkbenchStore((s) => s.latestFrame?.bufferPowerLedOn ?? false);
  const isClipping = useWorkbenchStore(
    (s) => s.latestFrame?.warnings.some((w) => w.code === 'BUFFER_RAIL_CLIPPING') ?? false,
  );

  return (
    <div className="relative h-[calc(100%-30px)] w-full select-none p-2">
      {/* Subtle copper bridge trace connecting Blue Input PCB to Pink Buffer PCB */}
      <div
        className="pointer-events-none absolute top-[76px] h-[3px] bg-[#D97706]/80"
        style={{ left: 148, width: 16 }}
      />

      {/* Left Blue Input PCB (#1D3B60) — aligns with ports at offsetX=28, y_panel=36/78/120 */}
      <div
        className="absolute rounded-control border border-[#2B507E] bg-[#1D3B60] shadow-inner"
        style={{ left: 10, top: 8, width: 142, height: 134 }}
      >
        <div className="flex items-center justify-between border-b border-[#2B507E]/80 px-2 py-1">
          <span className="font-mono-tabular text-[9px] font-bold tracking-wider text-[#93C5FD]">
            PWR / IN STAGE
          </span>
          <span className="text-[8px] font-semibold text-[#BFDBFE]/80">PCB-A</span>
        </div>

        {/* Silkscreen markings aligned right of the left ports (x_local = 18 inside Blue PCB -> x = 28 chassis) */}
        <div className="pointer-events-none relative h-[110px] w-full font-mono-tabular text-[9px] font-bold">
          <div
            className="absolute flex items-center gap-1.5 text-[#A1A1AA]"
            style={{ left: 32, top: 3 }}
          >
            <span className="h-[1px] w-2 bg-[#93C5FD]/60" />
            <span>(-) GND</span>
          </div>
          <div
            className="absolute flex items-center gap-1.5 text-[#F4F4F6]"
            style={{ left: 32, top: 45 }}
          >
            <span className="h-[1px] w-2 bg-[#93C5FD]/80" />
            <span>SIGNAL IN</span>
          </div>
          <div
            className="absolute flex items-center gap-1.5 text-[#FCA5A5]"
            style={{ left: 32, top: 87 }}
          >
            <span className="h-[1px] w-2 bg-[#FCA5A5]/70" />
            <span>(+) +15V</span>
          </div>
        </div>
      </div>

      {/* Right Light-Pink Output Module (#EBB9BE) — aligns with header pins at offsetX=204/244/284, y_panel=122 */}
      <div
        className="absolute flex flex-col justify-between rounded-control border border-[#C9949A] bg-[#EBB9BE] px-2.5 py-1.5 text-[#3A1F27] shadow-inner"
        style={{ left: 158, top: 8, width: 152, height: 134 }}
      >
        {/* Top Row: NE5532 silkscreen + Active Power LED */}
        <div className="flex items-center justify-between">
          <span className="font-display text-[10px] font-bold tracking-tight">
            NE5532 BUFFER
          </span>
          <div className="flex items-center gap-1.5">
            {isClipping && (
              <span className="rounded bg-[#DC2626] px-1 py-0.5 text-[8px] font-bold text-white">
                CLIP
              </span>
            )}
            <span
              className={`h-3 w-3 rounded-full border border-black/30 transition-all ${
                ledOn
                  ? 'bg-[#10B981] shadow-[0_0_9px_#10B981]'
                  : 'bg-[#3F3F46]'
              }`}
              title={ledOn ? 'Power LED ON (Vcc ≥ 4.5V)' : 'Power LED OFF'}
            />
          </div>
        </div>

        {/* Interactive Green Slide Switch (VIN1 / VIN2) */}
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => setBufferSwitchRoute(bufferSwitchRoute === 'VIN1' ? 'VIN2' : 'VIN1')}
          title="Slide switch routes Signal In to Vout 1 (VIN1) or Vout 2 (VIN2)"
          className="relative flex h-6 w-full items-center justify-between rounded border border-[#166534] bg-[#22C55E] px-2 text-[9px] font-bold text-[#052E16] shadow-inner"
        >
          <span className={bufferSwitchRoute === 'VIN1' ? 'opacity-100' : 'opacity-50'}>VIN1</span>
          <span
            className="absolute top-0.5 h-[18px] w-[52px] rounded-sm border border-[#18181B]/40 bg-[#F4F4F6] shadow transition-all duration-150"
            style={{
              left: bufferSwitchRoute === 'VIN1' ? 'calc(50% - 2px)' : '3px',
            }}
          />
          <span className={bufferSwitchRoute === 'VIN2' ? 'opacity-100' : 'opacity-50'}>VIN2</span>
        </button>

        {/* DIP-8 NE5532 Chip Graphic */}
        <div className="mx-auto flex items-center gap-2">
          <div className="relative flex h-6 w-16 items-center justify-center rounded-sm border border-[#18181B] bg-[#27272A] shadow">
            <span className="absolute -left-0.5 top-1/2 h-2 w-1 -translate-y-1/2 rounded-r-full bg-[#71717A]" />
            <span className="font-mono-tabular text-[8px] font-bold tracking-wider text-[#E4E4E7]">
              NE5532P
            </span>
          </div>
          <span className="font-mono-tabular text-[8px] font-bold text-[#5C2B36]">
            0..+Vcc
          </span>
        </div>

        {/* Bottom output header silkscreen aligned above (204, 122), (244, 122), (284, 122) */}
        <div className="pointer-events-none relative h-5 w-full">
          <span
            className={`font-mono-tabular absolute -translate-x-1/2 whitespace-nowrap rounded px-1 text-[8px] font-bold ${
              bufferSwitchRoute === 'VIN1' && ledOn
                ? 'bg-[#3A1F27] text-[#FACC15]'
                : 'text-[#3A1F27]'
            }`}
            style={{ left: 36, top: 0 }}
          >
            Vout 1
          </span>
          <span
            className="font-mono-tabular absolute -translate-x-1/2 text-[8px] font-bold text-[#3A1F27]"
            style={{ left: 76, top: 0 }}
          >
            GND
          </span>
          <span
            className={`font-mono-tabular absolute -translate-x-1/2 whitespace-nowrap rounded px-1 text-[8px] font-bold ${
              bufferSwitchRoute === 'VIN2' && ledOn
                ? 'bg-[#3A1F27] text-[#22D3EE]'
                : 'text-[#3A1F27]'
            }`}
            style={{ left: 116, top: 0 }}
          >
            Vout 2
          </span>
        </div>
      </div>
    </div>
  );
};
