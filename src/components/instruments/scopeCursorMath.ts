export const SCOPE_DIVS_X = 12;
export const SCOPE_DIVS_Y = 8;

export type CursorSnapMode = 'off' | 'zero-crossing' | 'peak';

export interface CursorMetrics {
  t1Sec: number;
  t2Sec: number;
  deltaTauSec: number;
  invDeltaTauHz: number | null;
  v1Volts: number;
  v2Volts: number;
  deltaVVolts: number;
  phaseSignedDeg: number | null;
  phaseAbsDeg: number | null;
  phaseRelation: 'Leading' | 'Lagging' | 'In Phase' | null;
}

export function clampDiv(div: number): number {
  return Math.max(0, Math.min(SCOPE_DIVS_X, div));
}

export function divToTimeSec(
  div: number,
  timePerDiv: number,
  horizontalOffsetSec: number,
): number {
  return (div - SCOPE_DIVS_X * 0.5) * timePerDiv + horizontalOffsetSec;
}

export function sampleIndexAtDiv(div: number, sampleCount: number): number {
  if (sampleCount <= 1) return 0;
  const norm = clampDiv(div) / SCOPE_DIVS_X;
  return Math.max(0, Math.min(sampleCount - 1, norm * (sampleCount - 1)));
}

export function sampleTraceAtDiv(samples: Float32Array, div: number): number {
  if (samples.length === 0) return 0;
  if (samples.length === 1) return samples[0];
  const fIdx = sampleIndexAtDiv(div, samples.length);
  const i0 = Math.floor(fIdx);
  const i1 = Math.min(samples.length - 1, i0 + 1);
  const frac = fIdx - i0;
  return samples[i0] * (1 - frac) + samples[i1] * frac;
}

function computeTraceStats(samples: Float32Array): {
  min: number;
  max: number;
  vpp: number;
  mid: number;
} {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const vpp = max - min;
  const rawMid = 0.5 * (max + min);
  const mid = Math.abs(rawMid) < 0.05 * Math.max(vpp, 1e-6) ? 0 : rawMid;
  return { min, max, vpp, mid };
}

function findCrossingsInRange(
  samples: Float32Array,
  threshold: number,
  iStart: number,
  iEnd: number,
  risingOnly: boolean,
): number[] {
  const crossings: number[] = [];
  const last = Math.min(samples.length - 2, iEnd);
  for (let i = Math.max(0, iStart); i <= last; i++) {
    const y0 = samples[i];
    const y1 = samples[i + 1];
    const isRising = y0 < threshold && y1 >= threshold;
    const isFalling = y0 > threshold && y1 <= threshold;
    if (isRising || (!risingOnly && isFalling)) {
      const denom = y1 - y0;
      const frac = Math.abs(denom) > 1e-12 ? (threshold - y0) / denom : 0;
      const exactIdx = i + Math.max(0, Math.min(1, frac));
      crossings.push((exactIdx / (samples.length - 1)) * SCOPE_DIVS_X);
    }
  }
  return crossings;
}

export function snapCursorDiv(
  samples: Float32Array,
  targetDiv: number,
  mode: CursorSnapMode,
  searchHalfDiv = 0.75,
): number {
  const clampedTarget = clampDiv(targetDiv);
  if (mode === 'off' || samples.length < 2) {
    return clampedTarget;
  }

  const { vpp, mid } = computeTraceStats(samples);
  if (vpp < 1e-4) {
    return clampedTarget;
  }

  const minDiv = clampDiv(clampedTarget - searchHalfDiv);
  const maxDiv = clampDiv(clampedTarget + searchHalfDiv);
  const iStart = Math.floor((minDiv / SCOPE_DIVS_X) * (samples.length - 1));
  const iEnd = Math.ceil((maxDiv / SCOPE_DIVS_X) * (samples.length - 1));

  if (mode === 'zero-crossing') {
    let candidates = findCrossingsInRange(samples, mid, iStart, iEnd, true);
    if (candidates.length === 0) {
      candidates = findCrossingsInRange(samples, mid, iStart, iEnd, false);
    }
    if (candidates.length === 0) return clampedTarget;

    let bestDiv = candidates[0];
    let bestDist = Math.abs(bestDiv - clampedTarget);
    for (let k = 1; k < candidates.length; k++) {
      const dist = Math.abs(candidates[k] - clampedTarget);
      if (dist < bestDist) {
        bestDist = dist;
        bestDiv = candidates[k];
      }
    }
    return bestDiv;
  }

  // 'peak' mode: snap to local extremum farthest from midpoint within search window
  let bestIdx = Math.round(sampleIndexAtDiv(clampedTarget, samples.length));
  let bestExcursion = -1;
  for (let i = Math.max(0, iStart); i <= Math.min(samples.length - 1, iEnd); i++) {
    const exc = Math.abs(samples[i] - mid);
    if (exc > bestExcursion) {
      bestExcursion = exc;
      bestIdx = i;
    }
  }
  return (bestIdx / (samples.length - 1)) * SCOPE_DIVS_X;
}

/**
 * Aligns Cursor 1 to the central rising midpoint crossing of `traceA`, and
 * Cursor 2 to the closest rising midpoint crossing of `traceB`.
 */
export function autoAlignZeroCrossings(
  traceA: Float32Array,
  traceB: Float32Array,
): { c1Div: number; c2Div: number } {
  const defaultOut = { c1Div: 4.0, c2Div: 6.0 };
  if (traceA.length < 2 || traceB.length < 2) return defaultOut;

  const statsA = computeTraceStats(traceA);
  const statsB = computeTraceStats(traceB);
  if (statsA.vpp < 1e-4) return defaultOut;

  const crossingsA = findCrossingsInRange(traceA, statsA.mid, 0, traceA.length - 2, true);
  if (crossingsA.length === 0) return defaultOut;

  let c1Div = crossingsA[0];
  let bestCenterDist = Math.abs(c1Div - SCOPE_DIVS_X * 0.5);
  for (const div of crossingsA) {
    const d = Math.abs(div - SCOPE_DIVS_X * 0.5);
    if (d < bestCenterDist) {
      bestCenterDist = d;
      c1Div = div;
    }
  }

  if (statsB.vpp < 1e-4) return { c1Div, c2Div: c1Div };
  const crossingsB = findCrossingsInRange(traceB, statsB.mid, 0, traceB.length - 2, true);
  if (crossingsB.length === 0) return { c1Div, c2Div: c1Div };

  let c2Div = crossingsB[0];
  let bestDist = Math.abs(c2Div - c1Div);
  for (const div of crossingsB) {
    const d = Math.abs(div - c1Div);
    if (d < bestDist) {
      bestDist = d;
      c2Div = div;
    }
  }

  return { c1Div, c2Div };
}

export function normalizeSignedPhaseDeg(rawDeg: number): number {
  let wrapped = (((rawDeg + 180) % 360) + 360) % 360 - 180;
  if (wrapped <= -180 && rawDeg > 0) wrapped = 180;
  if (Math.abs(wrapped) === 0) return 0;
  return wrapped;
}

export function computeCursorMetrics(
  c1Div: number,
  c2Div: number,
  timePerDiv: number,
  horizontalOffsetSec: number,
  traceA: Float32Array,
  traceB: Float32Array,
  freqHz: number | null,
): CursorMetrics {
  const t1Sec = divToTimeSec(c1Div, timePerDiv, horizontalOffsetSec);
  const t2Sec = divToTimeSec(c2Div, timePerDiv, horizontalOffsetSec);
  const deltaTauSec = t2Sec - t1Sec;
  const invDeltaTauHz = Math.abs(deltaTauSec) > 1e-12 ? 1 / Math.abs(deltaTauSec) : null;
  const v1Volts = sampleTraceAtDiv(traceA, c1Div);
  const v2Volts = sampleTraceAtDiv(traceB, c2Div);
  const deltaVVolts = v2Volts - v1Volts;

  let phaseSignedDeg: number | null = null;
  let phaseAbsDeg: number | null = null;
  let phaseRelation: CursorMetrics['phaseRelation'] = null;

  if (freqHz !== null && Number.isFinite(freqHz) && freqHz > 0) {
    // Positive signed phase when C2 (Channel B) leads C1 (Channel A) in time (t2 < t1).
    const rawPhase = -360 * freqHz * deltaTauSec;
    const wrapped = normalizeSignedPhaseDeg(rawPhase);
    phaseSignedDeg = wrapped;
    phaseAbsDeg = Math.abs(wrapped);
    if (phaseAbsDeg < 0.25) {
      phaseRelation = 'In Phase';
    } else if (wrapped > 0) {
      phaseRelation = 'Leading';
    } else {
      phaseRelation = 'Lagging';
    }
  }

  return {
    t1Sec,
    t2Sec,
    deltaTauSec,
    invDeltaTauHz,
    v1Volts,
    v2Volts,
    deltaVVolts,
    phaseSignedDeg,
    phaseAbsDeg,
    phaseRelation,
  };
}

export function formatTimeShort(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return '----';
  const abs = Math.abs(sec);
  if (abs === 0) return '0.00 µs';
  if (abs < 1e-6) return `${(sec * 1e9).toFixed(1)} ns`;
  if (abs < 1e-3) return `${(sec * 1e6).toFixed(1)} µs`;
  if (abs < 1) return `${(sec * 1e3).toFixed(2)} ms`;
  return `${sec.toFixed(3)} s`;
}

export function formatFreqShort(hz: number | null): string {
  if (hz === null || !Number.isFinite(hz) || hz <= 0) return '----';
  if (hz >= 1e6) return `${(hz / 1e6).toFixed(3)} MHz`;
  if (hz >= 1e3) return `${(hz / 1e3).toFixed(2)} kHz`;
  return `${hz.toFixed(1)} Hz`;
}

export function formatVoltsShort(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '----';
  if (Math.abs(v) < 1) return `${(v * 1e3).toFixed(0)} mV`;
  return `${v.toFixed(2)} V`;
}
