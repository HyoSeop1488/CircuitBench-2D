import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bug,
  CheckCircle2,
  ClipboardList,
  Crosshair,
  RotateCcw,
  X,
} from 'lucide-react';
import { WorkbenchCanvas } from './components/canvas/WorkbenchCanvas';
import { ExamDrawer } from './components/chrome/ExamDrawer';
import { TopToolbar } from './components/chrome/TopToolbar';
import './components/instruments/registerInstruments';
import { formatPassiveLabel } from './components/instruments/resistorColorCode';
import { getPassiveComponentPlugin, resolvePortDescriptor } from './registry/equipmentRegistry';
import { EXAM_PRESET_LIST } from './store/presets';
import { useWorkbenchStore } from './store/workbenchStore';

export default function App() {
  const latestFrame = useWorkbenchStore((s) => s.latestFrame);
  const undoToastCableId = useWorkbenchStore((s) => s.undoToastCableId);
  const activeMode = useWorkbenchStore((s) => s.activeMode);
  const activePresetId = useWorkbenchStore((s) => s.activePresetId);
  const presetSubMode = useWorkbenchStore((s) => s.presetSubMode);
  const activeFault = useWorkbenchStore((s) => s.activeFault);
  const faultFeedback = useWorkbenchStore((s) => s.faultFeedback);
  const placingComponentDraft = useWorkbenchStore((s) => s.placingComponentDraft);

  const initEngine = useWorkbenchStore((s) => s.initEngine);
  const stepSimulation = useWorkbenchStore((s) => s.stepSimulation);
  const disposeEngine = useWorkbenchStore((s) => s.disposeEngine);
  const fitBench = useWorkbenchStore((s) => s.fitBench);
  const undoCable = useWorkbenchStore((s) => s.undoCable);
  const clearUndoToast = useWorkbenchStore((s) => s.clearUndoToast);
  const cancelPlacingComponent = useWorkbenchStore((s) => s.cancelPlacingComponent);

  const [statusToast, setStatusToast] = useState<{
    message: string;
    tone: 'success' | 'error' | 'info';
  } | null>(null);
  const [checklistOpen, setChecklistOpen] = useState(true);

  const mainRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let mounted = true;
    let rafId = 0;
    let lastTs = performance.now();

    initEngine().then(() => {
      if (!mounted) return;
      const tick = (now: number) => {
        if (!mounted) return;
        const dt = Math.min((now - lastTs) / 1000, 0.05);
        if (dt >= 0.016) {
          lastTs = now;
          stepSimulation(dt);
        }
        rafId = requestAnimationFrame(tick);
      };
      stepSimulation(0.016);
      rafId = requestAnimationFrame(tick);
    });

    return () => {
      mounted = false;
      cancelAnimationFrame(rafId);
      disposeEngine();
    };
  }, [initEngine, stepSimulation, disposeEngine]);

  useEffect(() => {
    if (!statusToast) return;
    const id = setTimeout(() => setStatusToast(null), 3500);
    return () => clearTimeout(id);
  }, [statusToast]);

  const topWarning = latestFrame?.warnings[0] ?? null;
  const activePresetMeta =
    activeMode === 'preset'
      ? EXAM_PRESET_LIST.find((p) => p.id === activePresetId) ?? null
      : null;

  return (
    <div className="flex h-full flex-col bg-canvas text-textPrimary">
      <TopToolbar
        onFitBench={() => {
          const rect = mainRef.current?.getBoundingClientRect();
          fitBench(rect?.width ?? 1440, rect?.height ?? 850);
        }}
        onStatusToast={(message, tone) => setStatusToast({ message, tone })}
      />

      {/* Dedicated Non-Overlapping Hardware Diagnostic Warning Strip */}
      {topWarning && (
        <div
          role="status"
          data-warning-code={topWarning.code}
          className={`flex shrink-0 items-center justify-center gap-2 border-b px-4 py-1.5 text-xs ${
            topWarning.severity === 'danger'
              ? 'border-status-danger/60 bg-status-danger/15 text-status-danger'
              : 'border-status-warning/60 bg-status-warning/15 text-status-warning'
          }`}
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span className="font-medium">{topWarning.message}</span>
        </div>
      )}

      <div ref={mainRef} className="relative flex flex-1 overflow-hidden">
        <WorkbenchCanvas />

        <ExamDrawer />

        {/* Interactive Pin A -> Pin B Placement Mode Pill */}
        {placingComponentDraft && (
          <div
            role="status"
            data-testid="placement-mode-banner"
            className="pointer-events-auto absolute bottom-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2.5 rounded-card border border-scope-ch2/60 bg-chassis/95 px-3 py-2 text-xs text-textPrimary shadow-xl"
          >
            <Crosshair className="h-3.5 w-3.5 shrink-0 text-scope-ch2" />
            <span className="font-mono-tabular rounded bg-bezel px-1.5 py-0.5 text-[10px] font-semibold text-scope-ch2">
              {placingComponentDraft.pinA ? 'Step 2/2' : 'Step 1/2'}
            </span>
            <span className="font-medium">
              {formatPassiveLabel(placingComponentDraft.typeId, placingComponentDraft.value)}{' '}
              {getPassiveComponentPlugin(placingComponentDraft.typeId)?.displayName ??
                placingComponentDraft.typeId}
              :{' '}
              <span className="text-textSecondary">
                {placingComponentDraft.pinA
                  ? `Pin A (${
                      resolvePortDescriptor('breadboard', placingComponentDraft.pinA)?.label ??
                      placingComponentDraft.pinA
                    }) → Click Pin B hole on BB-830`
                  : 'Click Pin A hole on BB-830'}
              </span>
            </span>
            <button
              type="button"
              onClick={cancelPlacingComponent}
              className="flex items-center gap-1 rounded border border-structural bg-bezel px-2 py-0.5 text-[11px] font-medium text-textSecondary transition-colors hover:border-status-danger hover:text-textPrimary"
            >
              <X className="h-3 w-3" />
              <span>Cancel (Esc)</span>
            </button>
          </div>
        )}

        {/* Active Fault Finding Banner */}
        {activeFault && (
          <div className="pointer-events-auto absolute bottom-4 left-4 z-30 max-w-sm rounded-card border border-status-warning/60 bg-toolbar/95 p-3 text-xs shadow-xl">
            <div className="flex items-center gap-2 font-display font-semibold text-status-warning">
              <Bug className="h-4 w-4" />
              <span>Fault Simulator Active — Diagnose &amp; Repair</span>
            </div>
            <p className="mt-1 text-[11px] text-textSecondary">
              Inspect waveforms, LED indicators, cables, and DMM resistance, then click{' '}
              <strong className="text-textPrimary">Verify Fix</strong> in the top bar.
            </p>
            {activeFault.hintRevealed && (
              <div className="mt-2 rounded border border-subtle bg-screen px-2 py-1.5 text-[11px] text-textPrimary">
                <span className="font-semibold text-scope-ch1">Hint: </span>
                {activeFault.hint}
              </div>
            )}
          </div>
        )}

        {/* Fault Verification Result Banner */}
        {faultFeedback && !placingComponentDraft && (
          <div
            className={`pointer-events-auto absolute bottom-4 left-1/2 z-30 flex max-w-lg -translate-x-1/2 items-center gap-2 rounded-card border px-3 py-2 text-xs shadow-lg ${
              faultFeedback.fixed
                ? 'border-status-nominal bg-chassis/95 text-status-nominal'
                : 'border-status-warning bg-chassis/95 text-status-warning'
            }`}
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span className="font-medium">{faultFeedback.message}</span>
          </div>
        )}

        {/* Guided Build Checklist Card when in Build-from-Scratch sub-mode */}
        {activePresetMeta && presetSubMode === 'build' && !activeFault && (
          <div className="pointer-events-auto absolute bottom-4 left-4 z-30 w-80 rounded-card border border-structural bg-toolbar/95 p-2.5 text-xs shadow-xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-display text-xs font-semibold text-textPrimary">
                <ClipboardList className="h-3.5 w-3.5 text-scope-ch2" />
                <span>Build Guide · {activePresetMeta.shortLabel}</span>
              </div>
              <button
                type="button"
                onClick={() => setChecklistOpen((o) => !o)}
                className="text-[10px] font-semibold text-textSecondary hover:text-textPrimary"
              >
                {checklistOpen ? 'Hide' : 'Show'}
              </button>
            </div>
            {checklistOpen && (
              <ol className="mt-2 space-y-1 text-[10.5px] leading-snug text-textSecondary">
                {activePresetMeta.buildChecklist.map((step, idx) => (
                  <li key={idx}>
                    <span className="font-mono-tabular font-semibold text-textPrimary">
                      {idx + 1}.
                    </span>{' '}
                    {step}
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}

        {/* Status Toast */}
        {statusToast && (
          <div
            className={`pointer-events-auto absolute bottom-4 right-4 z-50 rounded-card border px-3 py-2 text-xs font-medium shadow-lg ${
              statusToast.tone === 'error'
                ? 'border-status-danger bg-chassis text-status-danger'
                : statusToast.tone === 'info'
                  ? 'border-scope-ch2/70 bg-chassis text-scope-ch2'
                  : 'border-status-nominal bg-chassis text-status-nominal'
            }`}
          >
            {statusToast.message}
          </div>
        )}

        {/* Undo Cable Toast */}
        {undoToastCableId && !statusToast && (
          <div className="absolute bottom-4 right-4 z-50 flex items-center gap-3 rounded-card border border-structural bg-toolbar px-3 py-2 text-xs text-textPrimary shadow-lg">
            <span className="text-textSecondary">Cable disconnected</span>
            <button
              type="button"
              onClick={undoCable}
              className="flex items-center gap-1 font-semibold text-accent-hover hover:text-textPrimary"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Undo (Ctrl+Z)</span>
            </button>
            <button
              type="button"
              onClick={clearUndoToast}
              className="text-textMuted hover:text-textPrimary"
            >
              ×
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
