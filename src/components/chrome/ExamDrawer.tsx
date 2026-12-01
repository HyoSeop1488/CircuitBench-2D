import React from 'react';
import { Award, CheckCircle2, Circle, RotateCcw, X } from 'lucide-react';
import { EXAM_TIER_ORDER } from '../../store/examTiers';
import { useWorkbenchStore } from '../../store/workbenchStore';

export const ExamDrawer: React.FC = () => {
  const examDrawerOpen = useWorkbenchStore((s) => s.examDrawerOpen);
  const examTiers = useWorkbenchStore((s) => s.examTiers);
  const setExamDrawerOpen = useWorkbenchStore((s) => s.setExamDrawerOpen);
  const resetExamProgress = useWorkbenchStore((s) => s.resetExamProgress);
  const loadPreset = useWorkbenchStore((s) => s.loadPreset);
  const injectRandomFault = useWorkbenchStore((s) => s.injectRandomFault);

  if (!examDrawerOpen) return null;

  const tiers = EXAM_TIER_ORDER.map((id) => examTiers.tiers[id]);
  const completedCount = tiers.filter((t) => t.completed).length;
  const activeTierId = tiers.find((t) => !t.completed)?.id ?? null;

  return (
    <aside
      aria-label="Guided Exam Tiers"
      className="absolute bottom-0 right-0 top-0 z-40 flex w-[304px] flex-col border-l border-structural bg-toolbar shadow-2xl"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-subtle px-3 py-2.5">
        <div className="flex items-center gap-2">
          <Award className="h-4 w-4 text-scope-ch1" />
          <h2 className="font-display text-sm font-semibold tracking-[-0.02em] text-textPrimary">
            Guided Exam Tiers
          </h2>
          <span className="font-mono-tabular rounded-full bg-status-nominal/20 px-2 py-0.5 text-[10px] font-semibold text-status-nominal">
            {completedCount}/6
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={resetExamProgress}
            title="Reset milestone checks"
            className="rounded p-1 text-textMuted hover:bg-bezel hover:text-textPrimary"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setExamDrawerOpen(false)}
            aria-label="Close Exam Drawer"
            className="rounded p-1 text-textMuted hover:bg-bezel hover:text-textPrimary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* 6-Segment Progress Bar */}
      <div className="grid grid-cols-6 gap-1 border-b border-subtle px-3 py-2">
        {tiers.map((t) => (
          <div
            key={t.id}
            className={`h-1.5 rounded-full transition-colors ${
              t.completed
                ? 'bg-status-nominal'
                : t.id === activeTierId
                  ? 'bg-accent-hover'
                  : 'bg-bezel'
            }`}
          />
        ))}
      </div>

      {/* Scrollable Tier Cards */}
      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        {tiers.map((tier) => {
          const isCurrent = tier.id === activeTierId;
          return (
            <div
              key={tier.id}
              className={`rounded-card border p-2.5 transition-colors ${
                tier.completed
                  ? 'border-status-nominal/50 bg-chassis'
                  : isCurrent
                    ? 'border-accent-hover bg-chassis'
                    : 'border-structural bg-chassis/75'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="font-mono-tabular text-[9.5px] font-semibold uppercase tracking-wider text-textMuted">
                    Tier {tier.tierNumber}
                  </span>
                  <h3 className="font-display text-xs font-semibold text-textPrimary">
                    {tier.title}
                  </h3>
                </div>
                {tier.completed ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-status-nominal" />
                ) : (
                  <Circle className="h-4 w-4 shrink-0 text-textMuted" />
                )}
              </div>

              <p className="mt-1 text-[11px] leading-snug text-textSecondary">
                {tier.objective}
              </p>

              <div className="mt-2 flex items-center justify-between gap-2">
                <span
                  className={`font-mono-tabular truncate rounded px-1.5 py-0.5 text-[10px] font-medium ${
                    tier.completed
                      ? 'bg-status-nominal/15 text-status-nominal'
                      : 'bg-screen text-textSecondary'
                  }`}
                >
                  {tier.completed && tier.completedSummary
                    ? `✓ ${tier.completedSummary}`
                    : tier.liveReadout}
                </span>

                {!tier.completed && (
                  <button
                    type="button"
                    onClick={() => {
                      if (tier.recommendedPreset === 'fault') {
                        injectRandomFault();
                      } else if (tier.id === 'tier-2-inductor-dmm') {
                        loadPreset('series-rl', 'build');
                      } else {
                        loadPreset(tier.recommendedPreset, 'pre-wired');
                      }
                    }}
                    className="shrink-0 rounded border border-structural bg-bezel px-1.5 py-0.5 text-[9.5px] font-semibold text-textPrimary hover:border-accent-hover"
                  >
                    {tier.recommendedPreset === 'fault'
                      ? 'Fault →'
                      : tier.id === 'tier-2-inductor-dmm'
                        ? 'Prep RL →'
                        : 'Load →'}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
};
