export const DECADE_RANGES = [100, 1_000, 10_000, 100_000, 1_000_000] as const;

export type DecadeRangeHz = (typeof DECADE_RANGES)[number];

const MIN_FREQ_HZ = 10;
const MAX_FREQ_HZ = 1_000_000;

export function computeFrequencyFromControls(
  decadeMaxHz: DecadeRangeHz,
  coarseFraction: number,
  finePercent: number,
): number {
  const c = Math.max(0.1, Math.min(1.0, coarseFraction));
  const f = Math.max(-5, Math.min(5, finePercent));
  const raw = decadeMaxHz * c * (1 + f / 100);
  return Math.max(MIN_FREQ_HZ, Math.min(MAX_FREQ_HZ, Number(raw.toPrecision(6))));
}

export function decomposeFrequencyToControls(frequencyHz: number): {
  decadeMaxHz: DecadeRangeHz;
  coarseFraction: number;
  finePercent: number;
} {
  const clamped = Math.max(MIN_FREQ_HZ, Math.min(MAX_FREQ_HZ, frequencyHz));
  let decadeMaxHz: DecadeRangeHz = DECADE_RANGES[DECADE_RANGES.length - 1];
  for (const d of DECADE_RANGES) {
    if (clamped <= d) {
      decadeMaxHz = d;
      break;
    }
  }

  const rawCoarse = clamped / decadeMaxHz;
  const coarseFraction = Math.max(
    0.1,
    Math.min(1.0, Math.round(rawCoarse * 100) / 100),
  );
  const rawFinePct = (clamped / (decadeMaxHz * coarseFraction) - 1) * 100;
  const finePercent = Math.max(
    -5,
    Math.min(5, Math.round(rawFinePct / 0.05) * 0.05),
  );

  return { decadeMaxHz, coarseFraction, finePercent };
}

export function formatFrequencyDisplay(hz: number): { value: string; unit: string } {
  if (!Number.isFinite(hz)) return { value: '---', unit: 'Hz' };
  if (hz >= 1_000_000) {
    return { value: (hz / 1_000_000).toFixed(4), unit: 'MHz' };
  }
  if (hz >= 1_000) {
    return { value: (hz / 1_000).toFixed(3), unit: 'kHz' };
  }
  return { value: hz.toFixed(1), unit: 'Hz' };
}

export function formatDecadeLabel(decadeMaxHz: DecadeRangeHz): string {
  if (decadeMaxHz === 1_000_000) return '1MHz';
  if (decadeMaxHz >= 1_000) return `${decadeMaxHz / 1_000}kHz`;
  return `${decadeMaxHz}Hz`;
}
