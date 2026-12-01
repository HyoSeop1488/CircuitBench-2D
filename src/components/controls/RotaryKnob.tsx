import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  applyVerticalDragDelta,
  clampKnobValue,
  formatEngineeringValue,
  normalizedToValue,
  parseEngineeringValue,
  pointerAngleToNormalized,
  stepKnobValue,
  valueToNormalized,
} from './knobMath';

export interface RotaryKnobProps {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  steps?: readonly number[];
  logarithmic?: boolean;
  unit?: string;
  formatValue?: (value: number) => string;
  size?: number;
  accentColor?: string;
  dragMode?: 'vertical' | 'circular';
  defaultValue?: number;
  onReset?: () => void;
  disabled?: boolean;
  ariaLabel?: string;
}

function polarPoint(cx: number, cy: number, r: number, angleDeg: number): [number, number] {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
}

function describeArc(
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number,
): string {
  if (Math.abs(endAngle - startAngle) < 0.5) return '';
  const [sx, sy] = polarPoint(cx, cy, r, startAngle);
  const [ex, ey] = polarPoint(cx, cy, r, endAngle);
  const largeArc = Math.abs(endAngle - startAngle) > 180 ? 1 : 0;
  return `M ${sx.toFixed(2)} ${sy.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${ex.toFixed(2)} ${ey.toFixed(2)}`;
}

export const RotaryKnob: React.FC<RotaryKnobProps> = ({
  label,
  value,
  onChange,
  min = 0,
  max = 100,
  step,
  steps,
  logarithmic = false,
  unit = '',
  formatValue,
  size = 44,
  accentColor = '#6E6A8C',
  dragMode = 'vertical',
  defaultValue,
  onReset,
  disabled = false,
  ariaLabel,
}) => {
  const scaleOpts = { min, max, step, steps, logarithmic };
  const norm = valueToNormalized(value, scaleOpts);
  const angleDeg = -135 + norm * 270;

  const [editing, setEditing] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const dragStateRef = useRef<{
    active: boolean;
    startY: number;
    startNorm: number;
    circular: boolean;
  }>({
    active: false,
    startY: 0,
    startNorm: norm,
    circular: false,
  });

  const displayText = formatValue
    ? formatValue(value)
    : formatEngineeringValue(value, unit, 2);

  const minVal = steps && steps.length > 0 ? steps[0] : min;
  const maxVal = steps && steps.length > 0 ? steps[steps.length - 1] : max;

  const triggerReset = useCallback(() => {
    if (disabled) return;
    if (onReset) {
      onReset();
    } else if (defaultValue !== undefined) {
      onChange(clampKnobValue(defaultValue, scaleOpts));
    }
  }, [disabled, onReset, defaultValue, onChange, scaleOpts]);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    e.stopPropagation();
    if (disabled) return;

    // Middle-click / center-click hardware shortcut reset
    if (e.button === 1) {
      e.preventDefault();
      triggerReset();
      return;
    }
    if (e.button !== 0) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    const useCircular = dragMode === 'circular' || e.altKey;
    dragStateRef.current = {
      active: true,
      startY: e.clientY,
      startNorm: valueToNormalized(value, scaleOpts),
      circular: useCircular,
    };
    setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragStateRef.current.active || disabled) return;
    e.stopPropagation();

    let nextNorm: number;
    if (dragStateRef.current.circular && svgRef.current) {
      const rect = svgRef.current.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      nextNorm = pointerAngleToNormalized(e.clientX - cx, e.clientY - cy);
    } else {
      const dy = e.clientY - dragStateRef.current.startY;
      nextNorm = applyVerticalDragDelta(dragStateRef.current.startNorm, dy, e.shiftKey);
      if (e.shiftKey) {
        // Re-anchor smoothly when Shift toggles mid-drag
        dragStateRef.current.startNorm = nextNorm;
        dragStateRef.current.startY = e.clientY;
      }
    }

    const nextVal = normalizedToValue(nextNorm, scaleOpts);
    if (nextVal !== value) {
      onChange(nextVal);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragStateRef.current.active) return;
    e.stopPropagation();
    dragStateRef.current.active = false;
    setIsDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (disabled) return;
    const dir = e.deltaY < 0 ? 1 : -1;
    const next = stepKnobValue(value, dir, scaleOpts, e.shiftKey);
    onChange(next);
  };

  const handleKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
      e.preventDefault();
      onChange(stepKnobValue(value, 1, scaleOpts, e.shiftKey));
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
      e.preventDefault();
      onChange(stepKnobValue(value, -1, scaleOpts, e.shiftKey));
    } else if (e.key === 'PageUp') {
      e.preventDefault();
      onChange(stepKnobValue(value, 5, scaleOpts, e.shiftKey));
    } else if (e.key === 'PageDown') {
      e.preventDefault();
      onChange(stepKnobValue(value, -5, scaleOpts, e.shiftKey));
    } else if (e.key === 'Home') {
      e.preventDefault();
      onChange(minVal);
    } else if (e.key === 'End') {
      e.preventDefault();
      onChange(maxVal);
    } else if (e.key === '0') {
      e.preventDefault();
      triggerReset();
    }
  };

  const commitDraft = () => {
    const parsed = parseEngineeringValue(draftText);
    if (parsed !== null) {
      onChange(clampKnobValue(parsed, scaleOpts));
    }
    setEditing(false);
  };

  const cx = size / 2;
  const cy = size / 2;
  const outerR = size * 0.44;
  const bodyR = size * 0.34;
  const [notchX1, notchY1] = polarPoint(cx, cy, bodyR * 0.35, angleDeg);
  const [notchX2, notchY2] = polarPoint(cx, cy, bodyR * 0.85, angleDeg);

  const trackArc = describeArc(cx, cy, outerR, -135, 135);
  const activeArc = describeArc(cx, cy, outerR, -135, angleDeg);

  const knurlTicks = Array.from({ length: 11 }, (_, idx) => {
    const deg = -135 + (idx / 10) * 270;
    const [x1, y1] = polarPoint(cx, cy, outerR - 1.5, deg);
    const [x2, y2] = polarPoint(cx, cy, outerR + 1.5, deg);
    return { x1, y1, x2, y2 };
  });

  return (
    <div
      className="inline-flex select-none flex-col items-center gap-1"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <span className="text-[10px] font-medium uppercase tracking-[0.06em] text-textSecondary">
        {label}
      </span>

      <svg
        ref={svgRef}
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={ariaLabel ?? label}
        aria-valuemin={minVal}
        aria-valuemax={maxVal}
        aria-valuenow={value}
        aria-valuetext={displayText}
        aria-disabled={disabled}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
        onKeyDown={handleKeyDown}
        className={`rounded-full outline-none transition-transform focus-visible:ring-2 focus-visible:ring-accent-hover ${
          disabled ? 'cursor-not-allowed opacity-50' : isDragging ? 'cursor-grabbing' : 'cursor-ns-resize'
        }`}
        style={{ filter: 'drop-shadow(0 3px 6px rgba(0, 0, 0, 0.5))' }}
      >
        {/* Background track arc */}
        {trackArc && (
          <path
            d={trackArc}
            fill="none"
            stroke="#272633"
            strokeWidth={2.5}
            strokeLinecap="round"
          />
        )}
        {/* Active arc */}
        {activeArc && (
          <path
            d={activeArc}
            fill="none"
            stroke={accentColor}
            strokeWidth={2.5}
            strokeLinecap="round"
          />
        )}
        {/* Perimeter detent ticks */}
        {knurlTicks.map((t, idx) => (
          <line
            key={idx}
            x1={t.x1}
            y1={t.y1}
            x2={t.x2}
            y2={t.y2}
            stroke="#363445"
            strokeWidth={1}
          />
        ))}
        {/* Tactile dial body */}
        <circle
          cx={cx}
          cy={cy}
          r={bodyR}
          fill="#2E2C3B"
          stroke={isDragging ? accentColor : '#363445'}
          strokeWidth={1.25}
        />
        <circle
          cx={cx}
          cy={cy}
          r={bodyR * 0.78}
          fill="#24222F"
          stroke="rgba(255,255,255,0.06)"
          strokeWidth={0.75}
        />
        {/* Indicator notch */}
        <line
          x1={notchX1}
          y1={notchY1}
          x2={notchX2}
          y2={notchY2}
          stroke="#F4F4F6"
          strokeWidth={2}
          strokeLinecap="round"
        />
      </svg>

      {editing ? (
        <input
          ref={inputRef}
          type="text"
          value={draftText}
          onChange={(e) => setDraftText(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') commitDraft();
            else if (e.key === 'Escape') setEditing(false);
          }}
          onBlur={commitDraft}
          className="font-mono-tabular w-20 rounded border border-accent-hover bg-screen px-1.5 py-0.5 text-center text-[11px] text-textPrimary outline-none"
        />
      ) : (
        <button
          type="button"
          onDoubleClick={(e) => {
            e.stopPropagation();
            if (disabled) return;
            setDraftText(String(value));
            setEditing(true);
          }}
          onAuxClick={(e) => {
            if (e.button === 1) {
              e.stopPropagation();
              triggerReset();
            }
          }}
          title="Double-click to type value (supports k/m/µ/n); middle-click to reset"
          className="font-mono-tabular rounded border border-subtle bg-screen px-1.5 py-0.5 text-[11px] font-medium text-textPrimary transition-colors hover:border-accent-hover"
        >
          {displayText}
        </button>
      )}
    </div>
  );
};
