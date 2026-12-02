export interface ColorBand {
  name: string;
  hex: string;
}

const DIGIT_BANDS: readonly ColorBand[] = [
  { name: 'Black', hex: '#18181B' },
  { name: 'Brown', hex: '#8B4513' },
  { name: 'Red', hex: '#DC2626' },
  { name: 'Orange', hex: '#F97316' },
  { name: 'Yellow', hex: '#EAB308' },
  { name: 'Green', hex: '#16A34A' },
  { name: 'Blue', hex: '#2563EB' },
  { name: 'Violet', hex: '#9333EA' },
  { name: 'Grey', hex: '#71717A' },
  { name: 'White', hex: '#F4F4F6' },
];

const SILVER_BAND: ColorBand = { name: 'Silver', hex: '#CBD5E1' };
const GOLD_BAND: ColorBand = { name: 'Gold', hex: '#D4AF37' };

function getMultiplierBand(exp: number): ColorBand {
  if (exp === -2) return SILVER_BAND;
  if (exp === -1) return GOLD_BAND;
  const clamped = Math.max(0, Math.min(7, exp));
  return DIGIT_BANDS[clamped];
}

/**
 * Computes IEC 60062 4-band color rings for a nominal resistance in Ohms.
 * Supports 0.10 Ω up to 99 MΩ (Band 4: Gold 5% default or Brown 1%).
 */
export function computeResistor4Bands(
  ohms: number,
  tolerancePct: 1 | 5 = 5,
): [ColorBand, ColorBand, ColorBand, ColorBand] {
  const tolBand = tolerancePct === 1 ? DIGIT_BANDS[1] : GOLD_BAND;
  if (!Number.isFinite(ohms) || ohms <= 0) {
    return [DIGIT_BANDS[0], DIGIT_BANDS[0], DIGIT_BANDS[0], tolBand];
  }

  const clampedOhms = Math.max(0.1, Math.min(99_000_000, ohms));
  const rawExp = Math.floor(Math.log10(clampedOhms));
  let multExp = rawExp - 1;
  let mantissa = Math.round(clampedOhms / 10 ** multExp);

  if (mantissa >= 100) {
    mantissa = Math.round(mantissa / 10);
    multExp += 1;
  }
  if (mantissa < 10) {
    mantissa *= 10;
    multExp -= 1;
  }

  const d1 = Math.max(0, Math.min(9, Math.floor(mantissa / 10)));
  const d2 = Math.max(0, Math.min(9, mantissa % 10));
  return [DIGIT_BANDS[d1], DIGIT_BANDS[d2], getMultiplierBand(multExp), tolBand];
}

function formatCleanNumber(n: number, maxDecimals = 2): string {
  const fixed = n.toFixed(maxDecimals);
  return fixed.replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1');
}

/**
 * Formats user-facing nominal label for Breadboard passives.
 * Deliberately omits inductor internal winding resistance (`seriesResistance`).
 */
export function formatPassiveLabel(
  typeId: 'resistor' | 'capacitor' | 'inductor',
  value: number,
): string {
  if (!Number.isFinite(value)) return '---';
  if (typeId === 'resistor') {
    if (value >= 1e6) return `${formatCleanNumber(value / 1e6)} MΩ`;
    if (value >= 1e3) return `${formatCleanNumber(value / 1e3)} kΩ`;
    return `${formatCleanNumber(value)} Ω`;
  }
  if (typeId === 'capacitor') {
    if (value >= 1 - 1e-9) return `${formatCleanNumber(value)} F`;
    if (value >= 1e-3 * (1 - 1e-9)) return `${formatCleanNumber(value * 1e3)} mF`;
    if (value >= 0.1e-6 * (1 - 1e-9)) return `${formatCleanNumber(value * 1e6)} µF`;
    if (value >= 1e-9 * (1 - 1e-9)) return `${formatCleanNumber(value * 1e9)} nF`;
    return `${formatCleanNumber(value * 1e12)} pF`;
  }
  if (value >= 1) return `${formatCleanNumber(value)} H`;
  if (value >= 1e-3) return `${formatCleanNumber(value * 1e3)} mH`;
  return `${formatCleanNumber(value * 1e6)} µH`;
}
