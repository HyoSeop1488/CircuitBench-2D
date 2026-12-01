export interface CableBezierGeometry {
  pathD: string;
  cx1: number;
  cy1: number;
  cx2: number;
  cy2: number;
  midX: number;
  midY: number;
  sag: number;
}

/**
 * Computes a gravity-drooping 2D Cubic Bezier curve between two port coordinates
 * matching DESIGN.md §5.2: S(d) = min(140, 24 + 0.28 * d).
 */
export function computeCableBezier(
  x1: number,
  y1: number,
  n1: [number, number],
  x2: number,
  y2: number,
  n2: [number, number],
): CableBezierGeometry {
  const d = Math.hypot(x2 - x1, y2 - y1);
  const sag = Math.min(140, 24 + 0.28 * d);

  const cx1 = x1 + n1[0] * 28;
  const cy1 = y1 + sag + n1[1] * 14;
  const cx2 = x2 + n2[0] * 28;
  const cy2 = y2 + sag + n2[1] * 14;

  const midX = 0.125 * (x1 + 3 * cx1 + 3 * cx2 + x2);
  const midY = 0.125 * (y1 + 3 * cy1 + 3 * cy2 + y2);

  const pathD = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${cx1.toFixed(1)} ${cy1.toFixed(1)}, ${cx2.toFixed(1)} ${cy2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
  return { pathD, cx1, cy1, cx2, cy2, midX, midY, sag };
}
