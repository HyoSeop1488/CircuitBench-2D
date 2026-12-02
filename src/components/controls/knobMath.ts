export interface KnobScaleOptions {
  min?: number;
  max?: number;
  step?: number;
  steps?: readonly number[];
  logarithmic?: boolean;
}

const SI_PREFIXES: Record<string, number> = {
  G: 1e9,
  M: 1e6,
  k: 1e3,
  K: 1e3,
  m: 1e-3,
  u: 1e-6,
  µ: 1e-6,
  μ: 1e-6,
  n: 1e-9,
  p: 1e-12,
};

const ENG_REGEX =
  /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*([GMkKmuµμnp])?(?:\s*(?:Hz|hz|Ohm|ohm|Ω|V|v|A|s|F|f|H|h|%|\/div|div))?\s*$/;

export function parseEngineeringValue(raw: string): number | null {
  const match = ENG_REGEX.exec(raw);
  if (!match) return null;
  const base = Number(match[1]);
  if (!Number.isFinite(base)) return null;
  const prefix = match[2];
  const scale = prefix ? (SI_PREFIXES[prefix] ?? 1) : 1;
  const out = base * scale;
  return Number.isFinite(out) ? out : null;
}

export function formatEngineeringValue(value: number, unit = '', decimals = 2): string {
  if (!Number.isFinite(value)) return `---${unit ? ` ${unit}` : ''}`;
  const abs = Math.abs(value);
  if (abs === 0) return `0${unit ? ` ${unit}` : ''}`;

  let scaled = value;
  let prefix = '';
  if (abs >= 1e6) {
    scaled = value / 1e6;
    prefix = 'M';
  } else if (abs >= 1e3) {
    scaled = value / 1e3;
    prefix = 'k';
  } else if (abs >= 1) {
    scaled = value;
    prefix = '';
  } else if (abs >= 1e-3) {
    scaled = value * 1e3;
    prefix = 'm';
  } else if (abs >= 1e-6) {
    scaled = value * 1e6;
    prefix = 'µ';
  } else if (abs >= 1e-9) {
    scaled = value * 1e9;
    prefix = 'n';
  }

  const fixed = Number(scaled.toFixed(decimals));
  const numStr = Number.isInteger(fixed) ? fixed.toString() : fixed.toFixed(decimals).replace(/\.?0+$/, '');
  return `${numStr}${prefix || unit ? ` ${prefix}${unit}` : ''}`;
}

export function clampKnobValue(value: number, opts: KnobScaleOptions): number {
  if (opts.steps && opts.steps.length > 0) {
    let best = opts.steps[0];
    let bestDist = Math.abs(value - best);
    for (let i = 1; i < opts.steps.length; i++) {
      const dist = Math.abs(value - opts.steps[i]);
      if (dist < bestDist) {
        bestDist = dist;
        best = opts.steps[i];
      }
    }
    return best;
  }
  const min = opts.min ?? 0;
  const max = opts.max ?? 100;
  let clamped = Math.min(max, Math.max(min, value));
  if (opts.step && opts.step > 0 && !opts.logarithmic) {
    const snapped = min + Math.round((clamped - min) / opts.step) * opts.step;
    clamped = Math.min(max, Math.max(min, Number(snapped.toPrecision(12))));
  }
  return clamped;
}

export function valueToNormalized(value: number, opts: KnobScaleOptions): number {
  if (opts.steps && opts.steps.length > 1) {
    let bestIdx = 0;
    let bestDist = Math.abs(value - opts.steps[0]);
    for (let i = 1; i < opts.steps.length; i++) {
      const dist = Math.abs(value - opts.steps[i]);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    return bestIdx / (opts.steps.length - 1);
  }
  const min = opts.min ?? 0;
  const max = opts.max ?? 100;
  if (max <= min) return 0;
  if (opts.logarithmic && min > 0) {
    const clamped = Math.min(max, Math.max(min, value));
    return Math.log(clamped / min) / Math.log(max / min);
  }
  return Math.min(1, Math.max(0, (value - min) / (max - min)));
}

export function normalizedToValue(norm: number, opts: KnobScaleOptions): number {
  const n = Math.min(1, Math.max(0, norm));
  if (opts.steps && opts.steps.length > 0) {
    const idx = Math.round(n * (opts.steps.length - 1));
    return opts.steps[Math.min(opts.steps.length - 1, Math.max(0, idx))];
  }
  const min = opts.min ?? 0;
  const max = opts.max ?? 100;
  if (opts.logarithmic && min > 0 && max > min) {
    return min * (max / min) ** n;
  }
  const raw = min + n * (max - min);
  return clampKnobValue(raw, opts);
}

export function applyVerticalDragDelta(
  startNorm: number,
  deltaY: number,
  shiftKey: boolean,
  pixelsPerFullSweep = 140,
): number {
  const sensitivity = shiftKey ? 0.1 : 1.0;
  const next = startNorm + ((-deltaY / pixelsPerFullSweep) * sensitivity);
  return Math.min(1, Math.max(0, next));
}

export function stepKnobValue(
  current: number,
  deltaSteps: number,
  opts: KnobScaleOptions,
  fine = false,
): number {
  if (opts.steps && opts.steps.length > 0) {
    let idx = 0;
    let bestDist = Math.abs(current - opts.steps[0]);
    for (let i = 1; i < opts.steps.length; i++) {
      const dist = Math.abs(current - opts.steps[i]);
      if (dist < bestDist) {
        bestDist = dist;
        idx = i;
      }
    }
    const nextIdx = Math.min(opts.steps.length - 1, Math.max(0, idx + Math.sign(deltaSteps) * Math.max(1, Math.abs(Math.round(deltaSteps)))));
    return opts.steps[nextIdx];
  }

  const min = opts.min ?? 0;
  const max = opts.max ?? 100;
  const mult = fine ? 0.1 : 1.0;

  if (opts.logarithmic && min > 0 && max > min) {
    const curNorm = valueToNormalized(current, opts);
    return normalizedToValue(curNorm + deltaSteps * 0.02 * mult, opts);
  }
  const stepSize = opts.step && opts.step > 0 ? opts.step : (max - min) / 100;
  return clampKnobValue(current + deltaSteps * stepSize * mult, { ...opts, step: fine ? undefined : opts.step });
}

export function pointerAngleToNormalized(dx: number, dy: number): number {
  const angleDeg = (Math.atan2(dx, -dy) * 180) / Math.PI;
  const clamped = Math.min(135, Math.max(-135, angleDeg));
  return (clamped + 135) / 270;
}
