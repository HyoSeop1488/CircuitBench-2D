import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Award,
  Bug,
  CheckCircle2,
  ChevronDown,
  Download,
  HelpCircle,
  LayoutGrid,
  Maximize2,
  Minus,
  Plus,
  Undo2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { EXAM_TIER_ORDER } from '../../store/examTiers';
import {
  EXAM_PRESET_LIST,
  type ExamPresetId,
  type PulseVariant,
} from '../../store/presets';
import { downloadTextFile, pickTextFile } from '../../store/storageAdapter';
import { useWorkbenchStore } from '../../store/workbenchStore';

export interface TopToolbarProps {
  onFitBench: () => void;
  onStatusToast: (msg: string, tone: 'success' | 'error' | 'info') => void;
}

export const TopToolbar: React.FC<TopToolbarProps> = ({
  onFitBench,
  onStatusToast,
}) => {
  const viewport = useWorkbenchStore((s) => s.viewport);
  const engineBackend = useWorkbenchStore((s) => s.engineBackend);
  const activeMode = useWorkbenchStore((s) => s.activeMode);
  const activePresetId = useWorkbenchStore((s) => s.activePresetId);
  const presetSubMode = useWorkbenchStore((s) => s.presetSubMode);
  const pulseVariant = useWorkbenchStore((s) => s.pulseVariant);
  const activeFault = useWorkbenchStore((s) => s.activeFault);
  const examDrawerOpen = useWorkbenchStore((s) => s.examDrawerOpen);
  const examTiers = useWorkbenchStore((s) => s.examTiers);
  const cableUndoStack = useWorkbenchStore((s) => s.cableUndoStack);
  const dmmVisible = useWorkbenchStore(
    (s) => s.instruments.find((i) => i.id === 'dmm-1')?.visible ?? false,
  );

  const loadSandbox = useWorkbenchStore((s) => s.loadSandbox);
  const loadPreset = useWorkbenchStore((s) => s.loadPreset);
  const setPulseVariant = useWorkbenchStore((s) => s.setPulseVariant);
  const exportCircuitJson = useWorkbenchStore((s) => s.exportCircuitJson);
  const importCircuitJson = useWorkbenchStore((s) => s.importCircuitJson);
  const injectRandomFault = useWorkbenchStore((s) => s.injectRandomFault);
  const revealFaultHint = useWorkbenchStore((s) => s.revealFaultHint);
  const verifyActiveFault = useWorkbenchStore((s) => s.verifyActiveFault);
  const clearFaultSession = useWorkbenchStore((s) => s.clearFaultSession);
  const toggleExamDrawer = useWorkbenchStore((s) => s.toggleExamDrawer);
  const toggleInstrumentVisibility = useWorkbenchStore((s) => s.toggleInstrumentVisibility);
  const undoCable = useWorkbenchStore((s) => s.undoCable);
  const autoArrange = useWorkbenchStore((s) => s.autoArrange);
  const setViewport = useWorkbenchStore((s) => s.setViewport);
  const resetZoom = useWorkbenchStore((s) => s.resetZoom);

  const [presetMenuOpen, setPresetMenuOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!presetMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setPresetMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [presetMenuOpen]);

  const completedTiers = EXAM_TIER_ORDER.filter(
    (id) => examTiers.tiers[id].completed,
  ).length;
  const activePresetMeta = EXAM_PRESET_LIST.find((p) => p.id === activePresetId);
  const isWasm = engineBackend === 'wasm';

  const handleSaveJson = () => {
    const json = exportCircuitJson();
    const slug = activePresetId ?? 'sandbox';
    downloadTextFile(`circuitbench-${slug}.json`, json);
    onStatusToast(`Saved circuitbench-${slug}.json`, 'success');
  };

  const handleLoadJson = async () => {
    const raw = await pickTextFile();
    if (raw === null) return;
    const res = importCircuitJson(raw);
    if (res.ok) {
      onStatusToast('Loaded circuit snapshot JSON', 'success');
    } else {
      onStatusToast(res.error, 'error');
    }
  };

  const selectPreset = (presetId: ExamPresetId) => {
    loadPreset(presetId, presetSubMode);
    setPresetMenuOpen(false);
  };

  return (
    <header className="relative z-40 flex h-12 shrink-0 items-center justify-between border-b border-structural bg-toolbar px-3">
      {/* Brand + Sandbox / Exam Presets + JSON */}
      <div className="flex items-center gap-2">
        <div className="flex items-center gap-2 pr-1">
          <div className="flex h-7 w-7 items-center justify-center rounded-control border border-structural bg-bezel">
            <Activity className="h-4 w-4 text-scope-ch1" />
          </div>
          <span className="font-display text-sm font-semibold tracking-[-0.02em] text-textPrimary sm:text-base">
            CircuitBench 2D
          </span>
        </div>

        {/* Sandbox Mode Toggle */}
        <button
          type="button"
          onClick={() => {
            loadSandbox();
            setPresetMenuOpen(false);
          }}
          className={`rounded-control border px-2 py-1 text-xs font-medium transition-colors ${
            activeMode === 'sandbox'
              ? 'border-accent-hover bg-accent/40 text-textPrimary'
              : 'border-structural bg-chassis text-textSecondary hover:text-textPrimary'
          }`}
        >
          Sandbox
        </button>

        {/* Curriculum Exam Presets Dropdown */}
        <div ref={dropdownRef} className="relative">
          <button
            type="button"
            onClick={() => setPresetMenuOpen((o) => !o)}
            className={`flex items-center gap-1.5 rounded-control border px-2.5 py-1 text-xs font-medium transition-colors ${
              activeMode === 'preset'
                ? 'border-accent-hover bg-accent/40 text-textPrimary'
                : 'border-structural bg-chassis text-textSecondary hover:text-textPrimary'
            }`}
          >
            <span>
              {activePresetMeta ? activePresetMeta.shortLabel : 'Exam Presets'}
            </span>
            <ChevronDown className="h-3.5 w-3.5 opacity-80" />
          </button>

          {presetMenuOpen && (
            <div className="absolute left-0 top-10 z-50 w-[348px] rounded-card border border-structural bg-chassis p-2.5 shadow-2xl">
              {/* Sub-mode Toggle: Pre-Wired vs Build from Scratch */}
              <div className="mb-2 flex items-center justify-between gap-1 rounded-control border border-subtle bg-toolbar p-1">
                {(['pre-wired', 'build'] as const).map((sub) => {
                  const active = presetSubMode === sub;
                  return (
                    <button
                      key={sub}
                      type="button"
                      onClick={() => {
                        if (activePresetId) {
                          loadPreset(activePresetId, sub);
                        } else {
                          useWorkbenchStore.setState({ presetSubMode: sub });
                        }
                      }}
                      className={`flex-1 rounded py-1 text-[11px] font-semibold transition-colors ${
                        active
                          ? 'bg-accent text-textPrimary'
                          : 'text-textSecondary hover:text-textPrimary'
                      }`}
                    >
                      {sub === 'pre-wired' ? 'Pre-Wired Practice' : 'Build from Scratch'}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-col gap-1">
                {EXAM_PRESET_LIST.map((preset) => {
                  const selected = activeMode === 'preset' && activePresetId === preset.id;
                  return (
                    <div
                      key={preset.id}
                      className={`rounded-control border transition-colors ${
                        selected
                          ? 'border-accent-hover bg-bezel'
                          : 'border-subtle bg-toolbar/50 hover:border-structural'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => selectPreset(preset.id)}
                        className="w-full px-2.5 py-1.5 text-left"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-display text-xs font-semibold text-textPrimary">
                            {preset.number}. {preset.name}
                          </span>
                          {selected && (
                            <span className="rounded bg-accent/40 px-1.5 py-0.5 text-[9px] font-semibold text-textPrimary">
                              ACTIVE
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[10.5px] leading-snug text-textSecondary">
                          {preset.summary}
                        </p>
                      </button>

                      {preset.id === 'pulse-transient' && (
                        <div className="flex items-center gap-1 border-t border-subtle px-2.5 py-1">
                          <span className="text-[9.5px] text-textMuted">Load:</span>
                          {(['rc', 'rl', 'rlc'] as PulseVariant[]).map((v) => (
                            <button
                              key={v}
                              type="button"
                              onClick={() => {
                                setPulseVariant(v);
                                loadPreset('pulse-transient', presetSubMode, { pulseVariant: v });
                                setPresetMenuOpen(false);
                              }}
                              className={`font-mono-tabular rounded border px-1.5 py-0.5 text-[9.5px] font-semibold uppercase ${
                                pulseVariant === v
                                  ? 'border-accent-hover bg-accent text-textPrimary'
                                  : 'border-structural bg-chassis text-textSecondary hover:text-textPrimary'
                              }`}
                            >
                              {v}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Sandbox Save / Load JSON */}
        <div className="hidden items-center rounded-control border border-structural bg-chassis md:flex">
          <button
            type="button"
            onClick={handleSaveJson}
            title="Export circuit configuration as JSON"
            className="flex items-center gap-1 px-2 py-1 text-xs font-medium text-textSecondary hover:text-textPrimary"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Save</span>
          </button>
          <button
            type="button"
            onClick={handleLoadJson}
            title="Import circuit configuration from JSON"
            className="flex items-center gap-1 border-l border-subtle px-2 py-1 text-xs font-medium text-textSecondary hover:text-textPrimary"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Load</span>
          </button>
        </div>
      </div>

      {/* Center / Right Utility & Lab Controls */}
      <div className="flex items-center gap-1.5">
        {/* Guided Exam Tiers Drawer Toggle */}
        <button
          type="button"
          onClick={toggleExamDrawer}
          className={`flex items-center gap-1.5 rounded-control border px-2.5 py-1 text-xs font-medium transition-colors ${
            examDrawerOpen
              ? 'border-accent-hover bg-accent/40 text-textPrimary'
              : 'border-structural bg-chassis text-textSecondary hover:text-textPrimary'
          }`}
        >
          <Award className="h-3.5 w-3.5 text-scope-ch1" />
          <span className="hidden lg:inline">Exam Tiers</span>
          <span className="font-mono-tabular rounded bg-bezel px-1.5 py-0.5 text-[10px] font-semibold text-textPrimary">
            {completedTiers}/6
          </span>
        </button>

        {/* Fault Finding Simulator Controls */}
        {activeFault ? (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={verifyActiveFault}
              className="flex items-center gap-1 rounded-control border border-status-nominal bg-status-nominal/20 px-2.5 py-1 text-xs font-semibold text-status-nominal hover:bg-status-nominal/30"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Verify Fix</span>
            </button>
            <button
              type="button"
              onClick={revealFaultHint}
              title="Reveal troubleshooting hint"
              className="flex items-center gap-1 rounded-control border border-status-warning/50 bg-status-warning/15 px-2 py-1 text-xs font-medium text-status-warning hover:bg-status-warning/25"
            >
              <HelpCircle className="h-3.5 w-3.5" />
              <span>Hint</span>
            </button>
            <button
              type="button"
              onClick={clearFaultSession}
              title="Dismiss fault & restore circuit"
              className="rounded-control border border-structural bg-chassis p-1 text-textMuted hover:text-textPrimary"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => injectRandomFault()}
            className="flex items-center gap-1.5 rounded-control border border-accent/60 bg-chassis px-2.5 py-1 text-xs font-medium text-textPrimary transition-colors hover:border-accent-hover hover:bg-accent/25"
          >
            <Bug className="h-3.5 w-3.5 text-scope-trigger" />
            <span className="hidden md:inline">Inject Fault</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => toggleInstrumentVisibility('dmm-1')}
          className={`flex items-center gap-1 rounded-control border px-2 py-1 text-xs font-medium transition-colors ${
            dmmVisible
              ? 'border-accent-hover bg-accent/30 text-textPrimary'
              : 'border-structural bg-chassis text-textSecondary hover:text-textPrimary'
          }`}
          title="Toggle Virtual Multimeter"
        >
          <Wrench className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Multimeter</span>
        </button>

        <button
          type="button"
          onClick={undoCable}
          disabled={cableUndoStack.length === 0}
          title="Undo Wire Disconnect (Ctrl+Z)"
          className="flex items-center gap-1 rounded-control border border-structural bg-chassis px-2 py-1 text-xs font-medium text-textSecondary transition-colors hover:text-textPrimary disabled:opacity-40"
        >
          <Undo2 className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Undo</span>
        </button>

        <button
          type="button"
          onClick={autoArrange}
          title="Reset ergonomic instrument layout"
          className="flex items-center gap-1 rounded-control border border-structural bg-chassis px-2 py-1 text-xs font-medium text-textSecondary transition-colors hover:text-textPrimary"
        >
          <LayoutGrid className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Arrange</span>
        </button>

        <div className="hidden items-center rounded-control border border-structural bg-chassis text-xs sm:flex">
          <button
            type="button"
            aria-label="Zoom out"
            onClick={() => setViewport({ zoom: viewport.zoom / 1.15 })}
            className="px-1.5 py-1 text-textSecondary hover:text-textPrimary"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={resetZoom}
            className="font-mono-tabular border-x border-subtle px-2 py-1 text-[11px] text-textPrimary"
            title="Reset zoom to 100%"
          >
            {Math.round(viewport.zoom * 100)}%
          </button>
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => setViewport({ zoom: viewport.zoom * 1.15 })}
            className="px-1.5 py-1 text-textSecondary hover:text-textPrimary"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label="Fit bench"
            onClick={onFitBench}
            className="border-l border-subtle px-1.5 py-1 text-textSecondary hover:text-textPrimary"
            title="Fit bench in viewport"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>

        <div
          className="flex items-center gap-1.5 rounded-full border border-structural bg-chassis px-2.5 py-1 text-[11px] font-medium text-textPrimary"
          title="Active Simulation Backend"
        >
          <span
            className={`h-2 w-2 rounded-full ${
              engineBackend === null
                ? 'bg-textMuted'
                : isWasm
                  ? 'bg-status-nominal'
                  : 'bg-accent-hover'
            }`}
          />
          <span className="font-mono-tabular">
            {engineBackend === null ? 'Booting…' : isWasm ? '⚡ WASM' : 'TS Engine'}
          </span>
        </div>
      </div>
    </header>
  );
};
