import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Award,
  Bug,
  CheckCircle2,
  ChevronDown,
  Crosshair,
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
import {
  getPassiveComponentPlugin,
  listPassiveComponentPlugins,
  type PassiveComponentTypeId,
  type PassiveEquipmentPlugin,
} from '../../registry/equipmentRegistry';
import { EXAM_TIER_ORDER } from '../../store/examTiers';
import {
  EXAM_PRESET_LIST,
  type ExamPresetId,
  type PulseVariant,
} from '../../store/presets';
import { downloadTextFile, pickTextFile } from '../../store/storageAdapter';
import { useWorkbenchStore } from '../../store/workbenchStore';
import { parseEngineeringValue } from '../controls/knobMath';
import { computeResistor4Bands, formatPassiveLabel } from '../instruments/resistorColorCode';

export interface PassiveCatalogParseResult {
  value: number | null;
  error: string | null;
}

export function parsePassiveCatalogValue(
  typeId: PassiveComponentTypeId,
  raw: string,
): PassiveCatalogParseResult {
  const plugin = getPassiveComponentPlugin(typeId);
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      value: null,
      error: `Enter a value (${plugin?.passiveMeta.placeholder ?? 'e.g. 4.7k'})`,
    };
  }
  const parsed = parseEngineeringValue(trimmed);
  if (parsed === null || !Number.isFinite(parsed) || parsed <= 0) {
    return {
      value: null,
      error: `Invalid value — try ${plugin?.passiveMeta.placeholder.replace(/^e\.g\.\s*/i, '') ?? '4.7k, 220, 0.47u, 10m'}`,
    };
  }
  if (plugin) {
    const { minValue, maxValue } = plugin.passiveMeta;
    if (parsed < minValue || parsed > maxValue) {
      return {
        value: null,
        error: `Out of range (${formatPassiveLabel(typeId, minValue)} – ${formatPassiveLabel(typeId, maxValue)})`,
      };
    }
  }
  return { value: parsed, error: null };
}

export interface ComponentCatalogPopoverProps {
  plugins: PassiveEquipmentPlugin[];
  selectedTypeId: PassiveComponentTypeId;
  valueInput: string;
  onSelectType: (typeId: PassiveComponentTypeId) => void;
  onValueInputChange: (next: string) => void;
  onAutoPlace: (typeId: PassiveComponentTypeId, value: number) => void;
  onPickHoles: (typeId: PassiveComponentTypeId, value: number) => void;
  onClose: () => void;
}

export const ComponentCatalogPopover: React.FC<ComponentCatalogPopoverProps> = ({
  plugins,
  selectedTypeId,
  valueInput,
  onSelectType,
  onValueInputChange,
  onAutoPlace,
  onPickHoles,
  onClose,
}) => {
  const activePlugin =
    plugins.find((p) => p.typeId === selectedTypeId) ?? plugins[0];
  const parsedResult = useMemo(
    () => parsePassiveCatalogValue(activePlugin.typeId, valueInput),
    [activePlugin.typeId, valueInput],
  );
  const resolvedValue = parsedResult.value;
  const previewValue = resolvedValue ?? activePlugin.passiveMeta.defaultValue;
  const resistorBands = useMemo(
    () =>
      activePlugin.typeId === 'resistor'
        ? computeResistor4Bands(previewValue)
        : null,
    [activePlugin.typeId, previewValue],
  );

  const handleAutoSubmit = () => {
    if (resolvedValue !== null) {
      onAutoPlace(activePlugin.typeId, resolvedValue);
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Add Breadboard Component"
      data-testid="components-popover"
      className="absolute left-0 top-10 z-50 w-[348px] rounded-card border border-structural bg-chassis p-3 shadow-2xl"
    >
      {/* Header */}
      <div className="mb-2.5 flex items-center justify-between border-b border-subtle pb-2">
        <div className="flex items-center gap-2">
          <span className="font-display text-xs font-semibold tracking-[-0.01em] text-textPrimary">
            Add Component
          </span>
          <span className="font-mono-tabular rounded border border-subtle bg-bezel px-1.5 py-0.5 text-[9.5px] font-semibold text-textSecondary">
            BB-830
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close components popover"
          className="rounded p-0.5 text-textMuted transition-colors hover:bg-bezel hover:text-textPrimary"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Registry-Driven Passive Type Selector */}
      <div
        role="tablist"
        aria-label="Passive component type"
        className="mb-2.5 grid grid-cols-3 gap-1 rounded-control border border-subtle bg-toolbar p-1"
      >
        {plugins.map((plugin) => {
          const active = plugin.typeId === activePlugin.typeId;
          return (
            <button
              key={plugin.typeId}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`component-type-${plugin.typeId}`}
              onClick={() => onSelectType(plugin.typeId)}
              className={`flex items-center justify-center gap-1 rounded py-1 text-[11px] font-semibold transition-colors ${
                active
                  ? 'bg-accent text-textPrimary'
                  : 'text-textSecondary hover:text-textPrimary'
              }`}
            >
              <span>{plugin.displayName}</span>
              <span className="font-mono-tabular text-[10px] opacity-80">
                ({plugin.passiveMeta.unit})
              </span>
            </button>
          );
        })}
      </div>

      {/* Live Preview Strip (4-Band IEC 60062 Color Rings for Resistors) */}
      <div
        data-testid="component-live-preview"
        className="mb-2.5 rounded-control border border-subtle bg-screen px-2.5 py-2"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            {activePlugin.typeId === 'resistor' && resistorBands ? (
              <svg
                width={88}
                height={26}
                viewBox="0 0 88 26"
                aria-label={`Resistor 4-band color preview: ${resistorBands.map((b) => b.name).join(', ')}`}
                data-testid="resistor-color-preview"
                className="shrink-0"
              >
                <line x1={2} y1={13} x2={86} y2={13} stroke="#94A3B8" strokeWidth={2.2} strokeLinecap="round" />
                <rect
                  x={17}
                  y={4}
                  width={54}
                  height={18}
                  rx={6}
                  fill="#E6D3A7"
                  stroke="#9C8454"
                  strokeWidth={1.1}
                />
                <rect data-band-index={0} data-band-name={resistorBands[0].name} x={25} y={4} width={5.5} height={18} fill={resistorBands[0].hex} />
                <rect data-band-index={1} data-band-name={resistorBands[1].name} x={35.5} y={4} width={5.5} height={18} fill={resistorBands[1].hex} />
                <rect data-band-index={2} data-band-name={resistorBands[2].name} x={46} y={4} width={5.5} height={18} fill={resistorBands[2].hex} />
                <rect data-band-index={3} data-band-name={resistorBands[3].name} x={59} y={4} width={4.5} height={18} fill={resistorBands[3].hex} />
              </svg>
            ) : activePlugin.typeId === 'capacitor' ? (
              <svg width={64} height={26} viewBox="0 0 64 26" className="shrink-0" aria-hidden="true">
                <line x1={2} y1={13} x2={62} y2={13} stroke="#94A3B8" strokeWidth={2.2} strokeLinecap="round" />
                {previewValue < 0.5e-6 ? (
                  <>
                    <ellipse cx={32} cy={13} rx={10} ry={9.5} fill="#D97706" stroke="#92400E" strokeWidth={1.1} />
                    <line x1={27} y1={13} x2={37} y2={13} stroke="#FEF3C7" strokeWidth={1.1} />
                  </>
                ) : (
                  <>
                    <rect x={19} y={4} width={26} height={18} rx={3} fill="#2E2C3B" stroke="#71717A" strokeWidth={1.1} />
                    <rect x={37} y={4} width={4.5} height={18} fill="#CBD5E1" />
                  </>
                )}
              </svg>
            ) : (
              <svg width={76} height={26} viewBox="0 0 76 26" className="shrink-0" aria-hidden="true">
                <line x1={2} y1={13} x2={74} y2={13} stroke="#94A3B8" strokeWidth={2.2} strokeLinecap="round" />
                <rect x={16} y={4} width={44} height={18} rx={4} fill="#3F3F46" stroke="#18181B" strokeWidth={1.1} />
                <line x1={24} y1={4.5} x2={24} y2={21.5} stroke="#D97706" strokeWidth={3.2} />
                <line x1={33} y1={4.5} x2={33} y2={21.5} stroke="#F59E0B" strokeWidth={3.2} />
                <line x1={42} y1={4.5} x2={42} y2={21.5} stroke="#D97706" strokeWidth={3.2} />
                <line x1={51} y1={4.5} x2={51} y2={21.5} stroke="#F59E0B" strokeWidth={3.2} />
              </svg>
            )}
          </div>

          <div className="text-right">
            <div className="text-[9.5px] uppercase tracking-wider text-textMuted">
              {activePlugin.displayName}
            </div>
            <div
              data-testid="component-preview-value"
              className={`font-mono-tabular text-xs font-bold ${
                resolvedValue !== null ? 'text-textPrimary' : 'text-status-warning'
              }`}
            >
              {resolvedValue !== null
                ? formatPassiveLabel(activePlugin.typeId, resolvedValue)
                : 'Invalid'}
            </div>
          </div>
        </div>

        {/* IEC 60062 Color Band Legend for Resistors */}
        {activePlugin.typeId === 'resistor' && resistorBands && (
          <div
            data-testid="resistor-band-legend"
            className="mt-1.5 flex flex-wrap items-center gap-1.5 border-t border-subtle/80 pt-1.5 text-[10px] text-textSecondary"
          >
            {resistorBands.map((band, idx) => (
              <span key={`${band.name}-${idx}`} className="inline-flex items-center gap-1">
                <span
                  className="inline-block h-2 w-2 rounded-full border border-structural"
                  style={{ backgroundColor: band.hex }}
                />
                <span>{band.name}</span>
                {idx < 3 && <span className="text-textMuted">·</span>}
              </span>
            ))}
            <span className="font-mono-tabular ml-auto text-[9.5px] text-textMuted">
              IEC 60062 ±5%
            </span>
          </div>
        )}

        {activePlugin.typeId === 'inductor' && (
          <div className="mt-1.5 border-t border-subtle/80 pt-1.5 text-[9.5px] text-textSecondary">
            Includes hidden winding R_inductor (6–30 Ω) — verify off-circuit in DMM Ω mode.
          </div>
        )}
      </div>

      {/* Standard E24 Quick-Select Value Chips */}
      <div className="mb-2.5">
        <div className="mb-1 flex items-center justify-between text-[10px]">
          <span className="font-medium text-textSecondary">E24 Standard Values</span>
          <span className="font-mono-tabular text-textMuted">
            {activePlugin.passiveMeta.unitName} ({activePlugin.passiveMeta.unit})
          </span>
        </div>
        <div className="flex flex-wrap gap-1">
          {activePlugin.e24Presets.map((presetVal) => {
            const label = formatPassiveLabel(activePlugin.typeId, presetVal);
            const isSelected =
              resolvedValue !== null &&
              Math.abs(resolvedValue - presetVal) <= presetVal * 0.01;
            return (
              <button
                key={presetVal}
                type="button"
                data-testid={`e24-chip-${presetVal}`}
                onClick={() => onValueInputChange(label)}
                className={`font-mono-tabular rounded border px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                  isSelected
                    ? 'border-accent-hover bg-accent text-textPrimary'
                    : 'border-structural bg-bezel text-textSecondary hover:border-accent-hover hover:text-textPrimary'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Custom Value Input (parseEngineeringValue) */}
      <div className="mb-3">
        <label
          htmlFor="component-custom-value"
          className="mb-1 block text-[10px] font-medium text-textSecondary"
        >
          Custom Value ({activePlugin.passiveMeta.unit})
        </label>
        <input
          id="component-custom-value"
          data-testid="component-value-input"
          type="text"
          value={valueInput}
          onChange={(e) => onValueInputChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleAutoSubmit();
            }
          }}
          placeholder={activePlugin.passiveMeta.placeholder}
          className={`font-mono-tabular w-full rounded-control border bg-screen px-2.5 py-1.5 text-xs text-textPrimary outline-none transition-colors ${
            parsedResult.error
              ? 'border-status-warning/70 focus:border-status-warning'
              : 'border-structural focus:border-accent-hover'
          }`}
        />
        {parsedResult.error ? (
          <p className="mt-1 text-[10px] text-status-warning">{parsedResult.error}</p>
        ) : (
          <p className="mt-1 text-[10px] text-textMuted">
            Supports suffixes: p, n, u/µ, m, k, M (e.g. {activePlugin.passiveMeta.placeholder.replace(/^e\.g\.\s*/i, '')})
          </p>
        )}
      </div>

      {/* Two Placement Flow Actions */}
      <div className="grid grid-cols-1 gap-1.5 border-t border-subtle pt-2.5">
        <button
          type="button"
          data-testid="add-component-auto"
          disabled={resolvedValue === null}
          onClick={handleAutoSubmit}
          className="flex w-full items-center justify-center gap-1.5 rounded-control border border-accent-hover bg-accent px-2.5 py-1.5 text-xs font-semibold text-textPrimary transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Add to Breadboard</span>
        </button>
        <button
          type="button"
          data-testid="add-component-pick-holes"
          disabled={resolvedValue === null}
          onClick={() => {
            if (resolvedValue !== null) {
              onPickHoles(activePlugin.typeId, resolvedValue);
            }
          }}
          className="flex w-full items-center justify-center gap-1.5 rounded-control border border-structural bg-bezel px-2.5 py-1.5 text-xs font-medium text-textPrimary transition-colors hover:border-scope-ch2/70 hover:text-textPrimary disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Crosshair className="h-3.5 w-3.5 text-scope-ch2" />
          <span>Pick Holes on Breadboard (Pin A → Pin B)</span>
        </button>
      </div>
    </div>
  );
};

export interface TopToolbarProps {
  onFitBench: () => void;
  onStatusToast: (msg: string, tone: 'success' | 'error' | 'info') => void;
  initialComponentMenuOpen?: boolean;
}

export const TopToolbar: React.FC<TopToolbarProps> = ({
  onFitBench,
  onStatusToast,
  initialComponentMenuOpen = false,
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
  const placingComponentDraft = useWorkbenchStore((s) => s.placingComponentDraft);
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
  const spawnPassiveComponent = useWorkbenchStore((s) => s.spawnPassiveComponent);
  const startPlacingComponent = useWorkbenchStore((s) => s.startPlacingComponent);

  const passivePlugins = useMemo(() => listPassiveComponentPlugins(), []);
  const defaultPassive = passivePlugins[0];

  const [presetMenuOpen, setPresetMenuOpen] = useState(false);
  const [componentMenuOpen, setComponentMenuOpen] = useState(initialComponentMenuOpen);
  const [selectedPassiveType, setSelectedPassiveType] = useState<PassiveComponentTypeId>(
    defaultPassive?.typeId ?? 'resistor',
  );
  const [passiveValueInput, setPassiveValueInput] = useState<string>(() =>
    defaultPassive
      ? formatPassiveLabel(defaultPassive.typeId, defaultPassive.passiveMeta.defaultValue)
      : '1 kΩ',
  );

  const dropdownRef = useRef<HTMLDivElement>(null);
  const componentDropdownRef = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    if (!componentMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        componentDropdownRef.current &&
        !componentDropdownRef.current.contains(e.target as Node)
      ) {
        setComponentMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setComponentMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [componentMenuOpen]);

  const handleSelectPassiveType = (typeId: PassiveComponentTypeId) => {
    setSelectedPassiveType(typeId);
    const plugin = passivePlugins.find((p) => p.typeId === typeId);
    if (plugin) {
      setPassiveValueInput(formatPassiveLabel(plugin.typeId, plugin.passiveMeta.defaultValue));
    }
  };

  const handleAutoPlaceComponent = (typeId: PassiveComponentTypeId, value: number) => {
    const placed = spawnPassiveComponent(typeId, value);
    setComponentMenuOpen(false);
    onStatusToast(
      `Added ${placed.id} (${formatPassiveLabel(typeId, value)}) to BB-830`,
      'success',
    );
  };

  const handlePickHolesComponent = (typeId: PassiveComponentTypeId, value: number) => {
    startPlacingComponent(typeId, value);
    setComponentMenuOpen(false);
  };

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
            setComponentMenuOpen(false);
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
            onClick={() => {
              setPresetMenuOpen((o) => !o);
              setComponentMenuOpen(false);
            }}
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

        {/* + Components Catalog Popover */}
        <div ref={componentDropdownRef} className="relative">
          <button
            type="button"
            data-testid="components-menu-button"
            aria-expanded={componentMenuOpen}
            aria-haspopup="dialog"
            onClick={() => {
              setComponentMenuOpen((o) => !o);
              setPresetMenuOpen(false);
            }}
            className={`flex items-center gap-1 rounded-control border px-2.5 py-1 text-xs font-medium transition-colors ${
              componentMenuOpen || Boolean(placingComponentDraft)
                ? 'border-accent-hover bg-accent/40 text-textPrimary'
                : 'border-structural bg-chassis text-textSecondary hover:text-textPrimary'
            }`}
          >
            <Plus className="h-3.5 w-3.5 text-scope-ch2" />
            <span>Components</span>
            <ChevronDown className="h-3.5 w-3.5 opacity-80" />
          </button>

          {componentMenuOpen && passivePlugins.length > 0 && (
            <ComponentCatalogPopover
              plugins={passivePlugins}
              selectedTypeId={selectedPassiveType}
              valueInput={passiveValueInput}
              onSelectType={handleSelectPassiveType}
              onValueInputChange={setPassiveValueInput}
              onAutoPlace={handleAutoPlaceComponent}
              onPickHoles={handlePickHolesComponent}
              onClose={() => setComponentMenuOpen(false)}
            />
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
