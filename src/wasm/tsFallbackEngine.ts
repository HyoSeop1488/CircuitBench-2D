import type {
  BufferBoardConfig,
  ChannelConfig,
  ChannelMeasurements,
  CouplingMode,
  DiagnosticWarning,
  EngineBackend,
  FftPeak,
  FftScaleMode,
  ISimulationEngine,
  MultimeterReading,
  NetlistPayload,
  OscilloscopeConfig,
  OscilloscopeFrameView,
  PowerSupplyConfig,
  SignalGenConfig,
  TriggerSlope,
} from './engineBridge';

const SAMPLES_PER_CHANNEL = 2048;
const FFT_BINS = 1024;
const TOTAL_BUFFER_FLOATS = 5 * SAMPLES_PER_CHANNEL + FFT_BINS;
const MULTIMETER_SNAPSHOT_LEN = 256;

const VOLTS_PER_DIV_STEPS = [
  0.02, 0.05, 0.1, 0.2, 0.5, 1.0, 2.0, 5.0, 10.0, 20.0, 50.0,
] as const;

const TIME_PER_DIV_STEPS = [
  5e-6, 10e-6, 20e-6, 50e-6, 100e-6, 200e-6, 500e-6, 1e-3, 2e-3, 5e-3, 10e-3, 20e-3, 50e-3,
] as const;

const TWO_PI = 2 * Math.PI;
const ACQ_OVERSAMPLE = 4 * SAMPLES_PER_CHANNEL; // 8192

interface CompiledComponent {
  id: string;
  kind: 'resistor' | 'capacitor' | 'inductor';
  nodeA: number;
  nodeB: number;
  value: number; // R (Ohm), C (F), or L (H)
  seriesResistance: number; // For inductors
}

interface CompHistoryState {
  vPrev: number;
  iPrev: number;
}

class UnionFind {
  private parent = new Map<number, number>();
  private rank = new Map<number, number>();

  add(x: number): void {
    if (!this.parent.has(x)) {
      this.parent.set(x, x);
      this.rank.set(x, 0);
    }
  }

  find(x: number): number {
    this.add(x);
    let root = x;
    while (this.parent.get(root)! !== root) {
      root = this.parent.get(root)!;
    }
    let cur = x;
    while (cur !== root) {
      const nxt = this.parent.get(cur)!;
      this.parent.set(cur, root);
      cur = nxt;
    }
    return root;
  }

  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return;
    const rA = this.rank.get(ra)!;
    const rB = this.rank.get(rb)!;
    if (rA < rB) {
      this.parent.set(ra, rb);
    } else if (rA > rB) {
      this.parent.set(rb, ra);
    } else {
      this.parent.set(rb, ra);
      this.rank.set(ra, rA + 1);
    }
  }

  keys(): number[] {
    return Array.from(this.parent.keys());
  }
}

interface CompiledNetlist {
  numNodes: number;
  rawToCanonical: Map<number, number>;
  components: CompiledComponent[];
  sigGenOutNode: number | null;
  psuPosNode: number | null;
  psuNegNode: number | null;
  scopeSignalNodes: [number | null, number | null, number | null, number | null];
  scopeFloatingChannels: [boolean, boolean, boolean, boolean];
  warnings: DiagnosticWarning[];
}

function compileNetlist(payload: NetlistPayload): CompiledNetlist {
  const uf = new UnionFind();
  uf.add(0);

  for (const g of payload.groundNodes ?? []) {
    uf.union(0, g);
  }
  if (payload.psuNegNode !== undefined && payload.psuNegNode !== null) {
    uf.union(0, payload.psuNegNode);
  }
  for (const [a, b] of payload.wires ?? []) {
    uf.union(a, b);
  }
  for (const comp of payload.components ?? []) {
    uf.add(comp.nodeA);
    uf.add(comp.nodeB);
    if (comp.kind === 'wire') {
      uf.union(comp.nodeA, comp.nodeB);
    }
  }
  if (payload.sigGenOutNode !== null && payload.sigGenOutNode !== undefined) {
    uf.add(payload.sigGenOutNode);
  }
  if (payload.psuPosNode !== null && payload.psuPosNode !== undefined) {
    uf.add(payload.psuPosNode);
  }
  for (const probe of payload.scopeProbes ?? []) {
    if (probe.signalNode !== null) uf.add(probe.signalNode);
    if (probe.groundNode !== null) uf.add(probe.groundNode);
  }

  const gndRoot = uf.find(0);
  const allRaw = uf.keys().sort((a, b) => a - b);
  const rootToCanon = new Map<number, number>([[gndRoot, 0]]);
  let nextId = 1;
  const rawToCanonical = new Map<number, number>();
  for (const raw of allRaw) {
    const r = uf.find(raw);
    let canon = rootToCanon.get(r);
    if (canon === undefined) {
      canon = nextId++;
      rootToCanon.set(r, canon);
    }
    rawToCanonical.set(raw, canon);
  }

  const numNodes = nextId - 1;
  const resolve = (raw: number | null | undefined): number | null => {
    if (raw === null || raw === undefined) return null;
    return rawToCanonical.get(raw) ?? null;
  };

  const components: CompiledComponent[] = [];
  for (const comp of payload.components ?? []) {
    const na = rawToCanonical.get(comp.nodeA) ?? 0;
    const nb = rawToCanonical.get(comp.nodeB) ?? 0;
    if (na === nb) continue;
    if (comp.kind === 'resistor') {
      components.push({
        id: comp.id,
        kind: 'resistor',
        nodeA: na,
        nodeB: nb,
        value: Math.max(comp.value, 1e-6),
        seriesResistance: 0,
      });
    } else if (comp.kind === 'capacitor') {
      components.push({
        id: comp.id,
        kind: 'capacitor',
        nodeA: na,
        nodeB: nb,
        value: Math.max(comp.value, 1e-15),
        seriesResistance: 0,
      });
    } else if (comp.kind === 'inductor') {
      components.push({
        id: comp.id,
        kind: 'inductor',
        nodeA: na,
        nodeB: nb,
        value: Math.max(comp.value, 1e-12),
        seriesResistance: Math.max(comp.seriesResistance ?? 15.0, 1e-4),
      });
    }
  }

  const warnings: DiagnosticWarning[] = [];
  const scopeSignalNodes: [number | null, number | null, number | null, number | null] = [
    null,
    null,
    null,
    null,
  ];
  const scopeGroundNodes: [number | null, number | null, number | null, number | null] = [
    null,
    null,
    null,
    null,
  ];
  for (const p of payload.scopeProbes ?? []) {
    if (p.channel >= 0 && p.channel < 4) {
      scopeSignalNodes[p.channel] = resolve(p.signalNode);
      scopeGroundNodes[p.channel] = resolve(p.groundNode);
    }
  }

  const hasBenchGround =
    (payload.groundNodes?.length ?? 0) > 0 ||
    (payload.psuNegNode !== null && payload.psuNegNode !== undefined) ||
    scopeGroundNodes.some((g) => g === 0);

  const nonZeroGnds: Array<[number, number]> = [];
  for (let ch = 0; ch < 4; ch++) {
    const g = scopeGroundNodes[ch];
    if (g !== null && g !== 0) {
      nonZeroGnds.push([ch, g]);
    }
  }

  if (nonZeroGnds.length > 0 && (hasBenchGround || nonZeroGnds.length > 1)) {
    const affected: number[] = [];
    for (const [ch, node] of nonZeroGnds) {
      components.push({
        id: `__common_gnd_short_ch${ch + 1}`,
        kind: 'resistor',
        nodeA: node,
        nodeB: 0,
        value: 0.1,
        seriesResistance: 0,
      });
      if (!affected.includes(node)) affected.push(node);
    }
    if (!affected.includes(0)) affected.push(0);
    warnings.push({
      code: 'COMMON_GROUND_SHORT',
      severity: 'danger',
      message:
        'Common-Ground Short detected: oscilloscope ground clips are internally bonded to bench GND (Node 0). Place the sense resistor on the GND side or use MATH (CH1 - CH2).',
      affectedNodes: affected,
    });
  }

  const adj = new Map<number, number[]>();
  for (const c of components) {
    if (!adj.has(c.nodeA)) adj.set(c.nodeA, []);
    if (!adj.has(c.nodeB)) adj.set(c.nodeB, []);
    adj.get(c.nodeA)!.push(c.nodeB);
    adj.get(c.nodeB)!.push(c.nodeA);
  }
  const reachable = new Set<number>([0]);
  const queue = [0];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const nxt of adj.get(cur) ?? []) {
      if (!reachable.has(nxt)) {
        reachable.add(nxt);
        queue.push(nxt);
      }
    }
  }

  const sigGenCanon = resolve(payload.sigGenOutNode);
  const anySig = scopeSignalNodes.some((s) => s !== null);
  const anyGnd = scopeGroundNodes.some((g) => g !== null);
  const scopeFloatingChannels: [boolean, boolean, boolean, boolean] = [
    false,
    false,
    false,
    false,
  ];
  const floatingNodes: number[] = [];

  if ((payload.scopeProbes?.length ?? 0) > 0 && anySig && !anyGnd) {
    for (let ch = 0; ch < 4; ch++) {
      const sig = scopeSignalNodes[ch];
      if (sig !== null) {
        scopeFloatingChannels[ch] = true;
        if (!floatingNodes.includes(sig)) floatingNodes.push(sig);
      }
    }
  }

  for (let ch = 0; ch < 4; ch++) {
    const sig = scopeSignalNodes[ch];
    if (sig !== null && sig !== 0 && !reachable.has(sig) && sigGenCanon !== sig) {
      scopeFloatingChannels[ch] = true;
      if (!floatingNodes.includes(sig)) floatingNodes.push(sig);
    }
  }

  if (floatingNodes.length > 0) {
    warnings.push({
      code: 'FLOATING_GROUND',
      severity: 'warning',
      message:
        'Floating GND reference detected: attach an oscilloscope black ground clip and verify the circuit return path to bench GND.',
      affectedNodes: floatingNodes,
    });
  }

  return {
    numNodes,
    rawToCanonical,
    components,
    sigGenOutNode: sigGenCanon,
    psuPosNode: resolve(payload.psuPosNode),
    psuNegNode: resolve(payload.psuNegNode),
    scopeSignalNodes,
    scopeFloatingChannels,
    warnings,
  };
}

function solveRealSystem(n: number, mat: Float64Array, rhs: Float64Array): Float64Array {
  const nodal = new Float64Array(n + 1);
  if (n === 0) return nodal;

  const a = new Float64Array(mat);
  const b = new Float64Array(rhs);

  for (let k = 0; k < n; k++) {
    let pivotRow = k;
    let maxVal = Math.abs(a[k * n + k]);
    for (let i = k + 1; i < n; i++) {
      const v = Math.abs(a[i * n + k]);
      if (v > maxVal) {
        maxVal = v;
        pivotRow = i;
      }
    }
    if (maxVal < 1e-18) return nodal;
    if (pivotRow !== k) {
      for (let j = k; j < n; j++) {
        const tmp = a[k * n + j];
        a[k * n + j] = a[pivotRow * n + j];
        a[pivotRow * n + j] = tmp;
      }
      const tb = b[k];
      b[k] = b[pivotRow];
      b[pivotRow] = tb;
    }
    const pivot = a[k * n + k];
    const bk = b[k];
    for (let i = k + 1; i < n; i++) {
      const factor = a[i * n + k] / pivot;
      if (Math.abs(factor) < 1e-30) continue;
      a[i * n + k] = 0;
      for (let j = k + 1; j < n; j++) {
        a[i * n + j] -= factor * a[k * n + j];
      }
      b[i] -= factor * bk;
    }
  }

  for (let i = n - 1; i >= 0; i--) {
    let sum = b[i];
    for (let j = i + 1; j < n; j++) {
      sum -= a[i * n + j] * nodal[j + 1];
    }
    nodal[i + 1] = sum / a[i * n + i];
  }
  return nodal;
}

function solveComplexSystem(
  n: number,
  reMat: Float64Array,
  imMat: Float64Array,
  reRhs: Float64Array,
  imRhs: Float64Array,
): { re: Float64Array; im: Float64Array } {
  const reOut = new Float64Array(n + 1);
  const imOut = new Float64Array(n + 1);
  if (n === 0) return { re: reOut, im: imOut };

  const ar = new Float64Array(reMat);
  const ai = new Float64Array(imMat);
  const br = new Float64Array(reRhs);
  const bi = new Float64Array(imRhs);

  for (let k = 0; k < n; k++) {
    let pivotRow = k;
    let maxNorm = Math.hypot(ar[k * n + k], ai[k * n + k]);
    for (let i = k + 1; i < n; i++) {
      const norm = Math.hypot(ar[i * n + k], ai[i * n + k]);
      if (norm > maxNorm) {
        maxNorm = norm;
        pivotRow = i;
      }
    }
    if (maxNorm < 1e-18) return { re: reOut, im: imOut };
    if (pivotRow !== k) {
      for (let j = k; j < n; j++) {
        const tr = ar[k * n + j];
        const ti = ai[k * n + j];
        ar[k * n + j] = ar[pivotRow * n + j];
        ai[k * n + j] = ai[pivotRow * n + j];
        ar[pivotRow * n + j] = tr;
        ai[pivotRow * n + j] = ti;
      }
      const tbr = br[k];
      const tbi = bi[k];
      br[k] = br[pivotRow];
      bi[k] = bi[pivotRow];
      br[pivotRow] = tbr;
      bi[pivotRow] = tbi;
    }

    const pr = ar[k * n + k];
    const pi = ai[k * n + k];
    const pDen = pr * pr + pi * pi;
    const bkr = br[k];
    const bki = bi[k];

    for (let i = k + 1; i < n; i++) {
      const ir = ar[i * n + k];
      const ii = ai[i * n + k];
      const fr = (ir * pr + ii * pi) / pDen;
      const fi = (ii * pr - ir * pi) / pDen;
      if (Math.hypot(fr, fi) < 1e-30) continue;
      ar[i * n + k] = 0;
      ai[i * n + k] = 0;
      for (let j = k + 1; j < n; j++) {
        const kr = ar[k * n + j];
        const ki = ai[k * n + j];
        ar[i * n + j] -= fr * kr - fi * ki;
        ai[i * n + j] -= fr * ki + fi * kr;
      }
      br[i] -= fr * bkr - fi * bki;
      bi[i] -= fr * bki + fi * bkr;
    }
  }

  for (let i = n - 1; i >= 0; i--) {
    let sr = br[i];
    let si = bi[i];
    for (let j = i + 1; j < n; j++) {
      const aijR = ar[i * n + j];
      const aijI = ai[i * n + j];
      const xjR = reOut[j + 1];
      const xjI = imOut[j + 1];
      sr -= aijR * xjR - aijI * xjI;
      si -= aijR * xjI + aijI * xjR;
    }
    const dr = ar[i * n + i];
    const di = ai[i * n + i];
    const den = dr * dr + di * di;
    reOut[i + 1] = (sr * dr + si * di) / den;
    imOut[i + 1] = (si * dr - sr * di) / den;
  }

  return { re: reOut, im: imOut };
}

function addComplexStamp(
  n: number,
  reMat: Float64Array,
  imMat: Float64Array,
  rowNode: number,
  colNode: number,
  gr: number,
  gi: number,
): void {
  if (rowNode <= 0 || colNode <= 0 || rowNode > n || colNode > n) return;
  const idx = (rowNode - 1) * n + (colNode - 1);
  reMat[idx] += gr;
  imMat[idx] += gi;
}

function addComplexTwoTerminal(
  n: number,
  reMat: Float64Array,
  imMat: Float64Array,
  a: number,
  b: number,
  gr: number,
  gi: number,
): void {
  addComplexStamp(n, reMat, imMat, a, a, gr, gi);
  addComplexStamp(n, reMat, imMat, b, b, gr, gi);
  addComplexStamp(n, reMat, imMat, a, b, -gr, -gi);
  addComplexStamp(n, reMat, imMat, b, a, -gr, -gi);
}

function addRealStamp(
  n: number,
  mat: Float64Array,
  rowNode: number,
  colNode: number,
  val: number,
): void {
  if (rowNode <= 0 || colNode <= 0 || rowNode > n || colNode > n) return;
  mat[(rowNode - 1) * n + (colNode - 1)] += val;
}

function addRealTwoTerminal(
  n: number,
  mat: Float64Array,
  a: number,
  b: number,
  g: number,
): void {
  addRealStamp(n, mat, a, a, g);
  addRealStamp(n, mat, b, b, g);
  addRealStamp(n, mat, a, b, -g);
  addRealStamp(n, mat, b, a, -g);
}

function applyCoupling(
  raw: Float64Array,
  dt: number,
  coupling: CouplingMode,
  inverted: boolean,
): Float64Array {
  const sign = inverted ? -1 : 1;
  const out = new Float64Array(raw.length);
  if (coupling === 'GND') {
    return out;
  }
  if (coupling === 'DC') {
    for (let i = 0; i < raw.length; i++) {
      out[i] = raw[i] * sign;
    }
    return out;
  }
  if (raw.length === 0) return out;

  // AC coupling: detect integer periods to compute bias-free DC offset before 10 Hz HPF
  let vMax = -Infinity;
  let vMin = Infinity;
  for (let i = 0; i < raw.length; i++) {
    const v = raw[i];
    if (v > vMax) vMax = v;
    if (v < vMin) vMin = v;
  }
  const vpp = vMax - vMin;
  const mid = 0.5 * (vMax + vMin);
  const hyst = 0.05 * vpp;
  const crossings: number[] = [];

  if (vpp >= 0.005) {
    let armed = false;
    for (let i = 1; i < raw.length; i++) {
      const prev = raw[i - 1];
      const curr = raw[i];
      if (curr <= mid - hyst) {
        armed = true;
      } else if (armed && prev < mid && curr >= mid) {
        const denom = curr - prev;
        const frac =
          Math.abs(denom) > 1e-12 ? Math.min(1, Math.max(0, (mid - prev) / denom)) : 0;
        crossings.push(i - 1 + frac);
        armed = false;
      }
    }
  }

  let periodStart = 0;
  let periodEnd = 0;
  let hasIntegerPeriods = false;
  if (crossings.length >= 2) {
    const s = Math.min(raw.length, Math.max(0, Math.round(crossings[0])));
    const e = Math.min(raw.length, Math.max(0, Math.round(crossings[crossings.length - 1])));
    if (e > s) {
      periodStart = s;
      periodEnd = e;
      hasIntegerPeriods = true;
    }
  }

  let sum = 0;
  if (hasIntegerPeriods) {
    for (let i = periodStart; i < periodEnd; i++) sum += raw[i];
  } else {
    for (let i = 0; i < raw.length; i++) sum += raw[i];
  }
  const dcMean = hasIntegerPeriods
    ? sum / (periodEnd - periodStart)
    : sum / raw.length;

  const tau = 1 / (TWO_PI * 10.0);
  const alpha = tau / (tau + Math.max(dt, 1e-9));
  let yPrev = raw[0] - dcMean;
  let xPrev = yPrev;
  out[0] = yPrev;
  for (let i = 1; i < raw.length; i++) {
    const x = raw[i] - dcMean;
    const y = alpha * (yPrev + x - xPrev);
    out[i] = y;
    yPrev = y;
    xPrev = x;
  }

  let outDc = 0;
  if (hasIntegerPeriods) {
    let outSum = 0;
    for (let i = periodStart; i < periodEnd; i++) outSum += out[i];
    outDc = outSum / (periodEnd - periodStart);
  }
  for (let i = 0; i < out.length; i++) {
    out[i] = (out[i] - outDc) * sign;
  }
  return out;
}

function findTriggerOffset(
  samples: Float64Array,
  level: number,
  voltsPerDiv: number,
  slope: TriggerSlope,
  searchStart: number,
  searchEnd: number,
): number | null {
  const end = Math.min(searchEnd, samples.length);
  if (end <= searchStart + 1) return null;
  const hyst = Math.max(0.02 * Math.abs(voltsPerDiv), 1e-4);
  let armed = false;

  for (let i = searchStart; i < end; i++) {
    const curr = samples[i];
    if (slope === 'rising') {
      if (curr <= level - hyst) {
        armed = true;
      } else if (armed && i > searchStart) {
        const prev = samples[i - 1];
        if (prev < level && curr >= level) {
          const denom = curr - prev;
          const alpha =
            Math.abs(denom) > 1e-12
              ? Math.min(1, Math.max(0, (level - prev) / denom))
              : 0;
          return i - 1 + alpha;
        }
      }
    } else {
      if (curr >= level + hyst) {
        armed = true;
      } else if (armed && i > searchStart) {
        const prev = samples[i - 1];
        if (prev > level && curr <= level) {
          const denom = curr - prev;
          const alpha =
            Math.abs(denom) > 1e-12
              ? Math.min(1, Math.max(0, (level - prev) / denom))
              : 0;
          return i - 1 + alpha;
        }
      }
    }
  }
  return null;
}

function sliceInterpolated(raw: Float64Array, startIdx: number, out: Float32Array): void {
  if (raw.length === 0) {
    out.fill(0);
    return;
  }
  const last = raw.length - 1;
  for (let i = 0; i < out.length; i++) {
    const pos = Math.min(last, Math.max(0, startIdx + i));
    const idx0 = Math.floor(pos);
    const idx1 = Math.min(idx0 + 1, last);
    const u = pos - idx0;

    const y0 = raw[idx0];
    const y1 = raw[idx1];
    const ym1 = raw[Math.max(0, idx0 - 1)];
    const y2 = raw[Math.min(last, idx1 + 1)];

    const d01 = Math.abs(y1 - y0);
    const dAdj = Math.abs(y0 - ym1) + Math.abs(y2 - y1);

    if (idx0 === 0 || idx1 === last || d01 > 1.8 * dAdj + 1e-6) {
      out[i] = y0 * (1 - u) + y1 * u;
    } else {
      const a = -0.5 * ym1 + 1.5 * y0 - 1.5 * y1 + 0.5 * y2;
      const b = ym1 - 2.5 * y0 + 2.0 * y1 - 0.5 * y2;
      const c = -0.5 * ym1 + 0.5 * y1;
      out[i] = ((a * u + b) * u + c) * u + y0;
    }
  }
}

function measureChannel(samples: Float32Array, dt: number): ChannelMeasurements {
  if (samples.length === 0) {
    return {
      vMax: null,
      vMin: null,
      vpp: null,
      vRms: null,
      frequencyHz: null,
      periodSec: null,
    };
  }
  let vMax = -Infinity;
  let vMin = Infinity;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    if (v > vMax) vMax = v;
    if (v < vMin) vMin = v;
  }
  const vpp = vMax - vMin;
  const mid = 0.5 * (vMax + vMin);
  const hyst = 0.05 * vpp;
  const crossings: number[] = [];
  if (vpp >= 0.005) {
    let armed = false;
    for (let i = 1; i < samples.length; i++) {
      const prev = samples[i - 1];
      const curr = samples[i];
      if (curr <= mid - hyst) {
        armed = true;
      } else if (armed && prev < mid && curr >= mid) {
        const denom = curr - prev;
        const alpha =
          Math.abs(denom) > 1e-12
            ? Math.min(1, Math.max(0, (mid - prev) / denom))
            : 0;
        crossings.push(i - 1 + alpha);
        armed = false;
      }
    }
  }

  let periodSec: number | null = null;
  let frequencyHz: number | null = null;
  let vRms: number;

  if (crossings.length >= 2) {
    const periods: number[] = [];
    for (let i = 1; i < crossings.length; i++) {
      const p = (crossings[i] - crossings[i - 1]) * dt;
      if (p > 0) periods.push(p);
    }
    periods.sort((a, b) => a - b);
    if (periods.length > 0) {
      periodSec = periods[Math.floor(periods.length / 2)];
      frequencyHz = 1 / periodSec;
    }
    const start = Math.round(crossings[0]);
    const end = Math.round(crossings[crossings.length - 1]);
    if (end > start) {
      let sumSq = 0;
      for (let i = start; i < end; i++) sumSq += samples[i] * samples[i];
      vRms = Math.sqrt(sumSq / (end - start));
    } else {
      let sumSq = 0;
      for (let i = 0; i < samples.length; i++) sumSq += samples[i] * samples[i];
      vRms = Math.sqrt(sumSq / samples.length);
    }
  } else {
    let sumSq = 0;
    for (let i = 0; i < samples.length; i++) sumSq += samples[i] * samples[i];
    vRms = Math.sqrt(sumSq / samples.length);
  }

  return { vMax, vMin, vpp, vRms, frequencyHz, periodSec };
}

function pickTimePerDiv(freqHz: number): number {
  if (!Number.isFinite(freqHz) || freqHz <= 0) return 500e-6;
  const targetPerDiv = 2.5 / freqHz / 12;
  let best: number = TIME_PER_DIV_STEPS[5];
  let bestErr = Infinity;
  for (const step of TIME_PER_DIV_STEPS) {
    const cycles = 12 * step * freqHz;
    const penalty = cycles >= 2 && cycles <= 4 ? 0 : 10;
    const err = Math.abs(step - targetPerDiv) / Math.max(targetPerDiv, 1e-9) + penalty;
    if (err < bestErr) {
      bestErr = err;
      best = step;
    }
  }
  return best;
}

function pickVoltsPerDiv(vpp: number, targetDivs: number): number {
  const minStep = vpp / Math.max(targetDivs, 1);
  for (const step of VOLTS_PER_DIV_STEPS) {
    if (step >= minStep) return step;
  }
  return VOLTS_PER_DIV_STEPS[VOLTS_PER_DIV_STEPS.length - 1];
}

interface Rk4State {
  vC: number;
  iL: number;
}

type SeriesTopology =
  | { tag: 'rc'; r: number; c: number }
  | { tag: 'rl'; rSense: number; rInductor: number; l: number }
  | { tag: 'rlc'; rSense: number; rInductor: number; l: number; c: number };

interface SeriesChainLink {
  nodeFrom: number;
  nodeTo: number;
  comp: CompiledComponent;
}

interface DetectedSeriesCircuit {
  driveNode: number;
  chain: SeriesChainLink[];
  topology: SeriesTopology;
  rSource: number;
}

function topologyTauMin(topo: SeriesTopology): number {
  if (topo.tag === 'rc') {
    return Math.max(Math.max(topo.r, 1e-3) * Math.max(topo.c, 1e-12), 1e-9);
  }
  if (topo.tag === 'rl') {
    return Math.max(Math.max(topo.l, 1e-12) / Math.max(topo.rSense + topo.rInductor, 1e-3), 1e-9);
  }
  const rTot = Math.max(topo.rSense + topo.rInductor, 1e-3);
  const tauRl = Math.max(topo.l, 1e-12) / rTot;
  const tauRc = rTot * Math.max(topo.c, 1e-12);
  const tauLc = Math.sqrt(Math.max(topo.l, 1e-12) * Math.max(topo.c, 1e-12));
  return Math.max(Math.min(tauRl, tauRc, tauLc), 1e-9);
}

function topologyDeriv(topo: SeriesTopology, s: Rk4State, vIn: number): Rk4State {
  if (topo.tag === 'rc') {
    return {
      vC: (vIn - s.vC) / (Math.max(topo.r, 1e-3) * Math.max(topo.c, 1e-12)),
      iL: 0,
    };
  }
  if (topo.tag === 'rl') {
    const rTot = Math.max(topo.rSense + topo.rInductor, 1e-3);
    return { vC: 0, iL: (vIn - rTot * s.iL) / Math.max(topo.l, 1e-12) };
  }
  const rTot = Math.max(topo.rSense + topo.rInductor, 1e-3);
  return {
    vC: s.iL / Math.max(topo.c, 1e-12),
    iL: (vIn - s.vC - rTot * s.iL) / Math.max(topo.l, 1e-12),
  };
}

function stepRk4(
  topo: SeriesTopology,
  state: Rk4State,
  t0: number,
  dt: number,
  vInFn: (t: number) => number,
): void {
  if (dt <= 0) return;
  const maxH = Math.max(topologyTauMin(topo) / 20, 1e-9);
  const subSteps = Math.min(2000, Math.max(1, Math.ceil(dt / maxH)));
  const h = dt / subSteps;

  let t = t0;
  for (let i = 0; i < subSteps; i++) {
    const k1 = topologyDeriv(topo, state, vInFn(t));
    const k2 = topologyDeriv(
      topo,
      { vC: state.vC + 0.5 * h * k1.vC, iL: state.iL + 0.5 * h * k1.iL },
      vInFn(t + 0.5 * h),
    );
    const k3 = topologyDeriv(
      topo,
      { vC: state.vC + 0.5 * h * k2.vC, iL: state.iL + 0.5 * h * k2.iL },
      vInFn(t + 0.5 * h),
    );
    const k4 = topologyDeriv(
      topo,
      { vC: state.vC + h * k3.vC, iL: state.iL + h * k3.iL },
      vInFn(t + h),
    );
    state.vC += (h / 6) * (k1.vC + 2 * k2.vC + 2 * k3.vC + k4.vC);
    state.iL += (h / 6) * (k1.iL + 2 * k2.iL + 2 * k3.iL + k4.iL);
    t += h;
  }
}

function detectCanonicalSeries(
  numNodes: number,
  components: CompiledComponent[],
  driveNode: number,
  rSource: number,
): DetectedSeriesCircuit | null {
  if (driveNode <= 0 || driveNode > numNodes || components.length === 0) return null;
  const adj: Array<Array<{ next: number; idx: number }>> = Array.from(
    { length: numNodes + 1 },
    () => [],
  );
  for (let i = 0; i < components.length; i++) {
    const c = components[i];
    if (c.id.startsWith('__common_gnd_short_')) return null;
    if (c.nodeA > numNodes || c.nodeB > numNodes || c.nodeA === c.nodeB) return null;
    adj[c.nodeA].push({ next: c.nodeB, idx: i });
    adj[c.nodeB].push({ next: c.nodeA, idx: i });
  }
  if (adj[driveNode].length !== 1 || adj[0].length !== 1) return null;

  const visited = new Uint8Array(numNodes + 1);
  const chain: SeriesChainLink[] = [];
  let curr = driveNode;
  let prevIdx = -1;

  while (curr !== 0) {
    visited[curr] = 1;
    const neighbors = adj[curr];
    const expectedDeg = curr === driveNode ? 1 : 2;
    if (neighbors.length !== expectedDeg) return null;
    const edge = neighbors.find((e) => e.idx !== prevIdx);
    if (!edge) return null;
    if (edge.next !== 0 && visited[edge.next]) return null;
    chain.push({ nodeFrom: curr, nodeTo: edge.next, comp: components[edge.idx] });
    curr = edge.next;
    prevIdx = edge.idx;
  }

  if (chain.length !== components.length) return null;

  let rRes = 0;
  let rInd = 0;
  let totalL = 0;
  let capVal = 0;
  let numC = 0;
  let numL = 0;

  for (const link of chain) {
    const c = link.comp;
    if (c.kind === 'resistor') rRes += c.value;
    else if (c.kind === 'capacitor') {
      numC++;
      capVal = c.value;
    } else {
      numL++;
      totalL += c.value;
      rInd += c.seriesResistance;
    }
  }
  if (numC > 1 || numC + numL === 0) return null;

  const topology: SeriesTopology =
    numC === 1 && numL === 0
      ? { tag: 'rc', r: rSource + rRes, c: capVal }
      : numC === 0
        ? { tag: 'rl', rSense: rSource + rRes, rInductor: rInd, l: totalL }
        : { tag: 'rlc', rSense: rSource + rRes, rInductor: rInd, l: totalL, c: capVal };

  return { driveNode, chain, topology, rSource };
}

function evalChainNodes(
  detected: DetectedSeriesCircuit,
  state: Rk4State,
  vSrc: number,
  nodal: Float64Array,
): void {
  nodal.fill(0);
  const d = topologyDeriv(detected.topology, state, vSrc);
  const current =
    detected.topology.tag === 'rc'
      ? (vSrc - state.vC) / Math.max(detected.topology.r, 1e-3)
      : state.iL;
  const diDt = d.iL;

  let vAcc = 0;
  for (let i = detected.chain.length - 1; i >= 0; i--) {
    const link = detected.chain[i];
    const c = link.comp;
    let dv = 0;
    if (c.kind === 'resistor') dv = current * c.value;
    else if (c.kind === 'capacitor') dv = state.vC;
    else dv = current * c.seriesResistance + c.value * diDt;
    vAcc += dv;
    if (link.nodeFrom < nodal.length) nodal[link.nodeFrom] = vAcc;
  }
}

function evalSquareFiniteRise(phi: number, vPeak: number, freqHz: number): number {
  const trFrac = Math.min(50e-9 * Math.max(freqHz, 1e-3), 0.02);
  const half = Math.max(Math.PI * trFrac, 1e-6);
  if (phi < half) return vPeak * (phi / half);
  if (phi < Math.PI - half) return vPeak;
  if (phi <= Math.PI + half) return vPeak * ((Math.PI - phi) / half);
  if (phi < TWO_PI - half) return -vPeak;
  return vPeak * ((phi - TWO_PI) / half);
}

function computeMnaSubsteps(components: CompiledComponent[], dt: number, freqHz: number): number {
  let hasReactive = false;
  let minL = Infinity;
  let minC = Infinity;
  let minR = Infinity;

  for (const c of components) {
    if (c.kind === 'resistor') {
      if (c.value > 0) minR = Math.min(minR, c.value);
    } else if (c.kind === 'capacitor') {
      hasReactive = true;
      minC = Math.min(minC, c.value);
    } else {
      hasReactive = true;
      minL = Math.min(minL, c.value);
      if (c.seriesResistance > 0) minR = Math.min(minR, c.seriesResistance);
    }
  }
  if (!hasReactive) return 1;

  const rRef = Number.isFinite(minR) ? minR : 100;
  let tauMin = Infinity;
  if (Number.isFinite(minC)) tauMin = Math.min(tauMin, rRef * minC);
  if (Number.isFinite(minL)) tauMin = Math.min(tauMin, minL / Math.max(rRef, 1));
  if (Number.isFinite(minC) && Number.isFinite(minL)) {
    tauMin = Math.min(tauMin, Math.sqrt(minL * minC));
  }
  const periodSub = 1 / (48 * Math.max(freqHz, 1));
  const targetH = Math.max(Math.min(tauMin / 6, periodSub), 1e-8);
  return Math.min(8, Math.max(1, Math.ceil(dt / targetH)));
}

class Radix2FftAnalyzer {
  private readonly N = SAMPLES_PER_CHANNEL; // 2048
  private readonly BINS = FFT_BINS; // 1024
  private readonly hann = new Float32Array(this.N);
  private readonly coherentGain: number;
  private readonly re = new Float64Array(this.N);
  private readonly im = new Float64Array(this.N);
  private readonly vrmsBins = new Float32Array(this.BINS);

  constructor() {
    let sum = 0;
    for (let n = 0; n < this.N; n++) {
      const w = 0.5 * (1 - Math.cos((TWO_PI * n) / (this.N - 1)));
      this.hann[n] = w;
      sum += w;
    }
    this.coherentGain = sum / this.N;
  }

  computeSpectrum(
    samples: Float32Array,
    sampleRateHz: number,
    scale: FftScaleMode,
    outBins: Float32Array,
  ): FftPeak[] {
    const N = this.N;
    for (let i = 0; i < N; i++) {
      this.re[i] = (i < samples.length ? samples[i] : 0) * this.hann[i];
      this.im[i] = 0;
    }

    // In-place radix-2 Cooley-Tukey DIT FFT
    let j = 0;
    for (let i = 0; i < N; i++) {
      if (i < j) {
        const tr = this.re[i];
        const ti = this.im[i];
        this.re[i] = this.re[j];
        this.im[i] = this.im[j];
        this.re[j] = tr;
        this.im[j] = ti;
      }
      let m = N >> 1;
      while (m >= 1 && j >= m) {
        j -= m;
        m >>= 1;
      }
      j += m;
    }

    for (let size = 2; size <= N; size <<= 1) {
      const half = size >> 1;
      const stepAngle = -TWO_PI / size;
      const wStepR = Math.cos(stepAngle);
      const wStepI = Math.sin(stepAngle);
      for (let start = 0; start < N; start += size) {
        let wr = 1;
        let wi = 0;
        for (let k = 0; k < half; k++) {
          const evenIdx = start + k;
          const oddIdx = evenIdx + half;
          const oddR = this.re[oddIdx];
          const oddI = this.im[oddIdx];
          const tR = wr * oddR - wi * oddI;
          const tI = wr * oddI + wi * oddR;

          this.re[oddIdx] = this.re[evenIdx] - tR;
          this.im[oddIdx] = this.im[evenIdx] - tI;
          this.re[evenIdx] += tR;
          this.im[evenIdx] += tI;

          const nextWr = wr * wStepR - wi * wStepI;
          wi = wr * wStepI + wi * wStepR;
          wr = nextWr;
        }
      }
    }

    const norm = N * this.coherentGain;
    for (let k = 0; k < this.BINS; k++) {
      const mag = Math.hypot(this.re[k], this.im[k]);
      const vrms = k === 0 ? mag / norm : (mag * Math.SQRT2) / norm;
      this.vrmsBins[k] = vrms;
      outBins[k] = scale === 'dBV' ? 20 * Math.log10(Math.max(vrms, 1e-7)) : vrms;
    }

    return this.findTopPeaks(outBins, sampleRateHz);
  }

  private findTopPeaks(scaledBins: Float32Array, sampleRateHz: number): FftPeak[] {
    let maxVrms = 0;
    for (let k = 2; k < this.BINS; k++) {
      if (this.vrmsBins[k] > maxVrms) maxVrms = this.vrmsBins[k];
    }
    if (maxVrms < 1e-4) return [];

    const threshold = maxVrms * 0.02;
    const candidates: Array<{ bin: number; val: number }> = [];
    for (let k = 2; k < this.BINS - 1; k++) {
      const cur = this.vrmsBins[k];
      if (cur >= threshold && cur >= this.vrmsBins[k - 1] && cur > this.vrmsBins[k + 1]) {
        candidates.push({ bin: k, val: cur });
      }
    }

    candidates.sort((a, b) => b.val - a.val);
    const picked: number[] = [];
    for (const c of candidates) {
      if (picked.every((p) => Math.abs(p - c.bin) >= 2)) {
        picked.push(c.bin);
        if (picked.length === 3) break;
      }
    }
    picked.sort((a, b) => a - b);

    const df = sampleRateHz / this.N;
    const labels: Array<'f1' | 'f2' | 'f3'> = ['f1', 'f2', 'f3'];
    return picked.map((bin, i) => ({
      label: labels[i],
      frequencyHz: bin * df,
      magnitude: scaledBins[bin] ?? 0,
      binIndex: bin,
    }));
  }
}

export class TsFallbackEngine implements ISimulationEngine {
  readonly backend: EngineBackend = 'ts-fallback';

  private readonly outputBuffer = new Float32Array(TOTAL_BUFFER_FLOATS);
  private readonly ch1View: Float32Array;
  private readonly ch2View: Float32Array;
  private readonly ch3View: Float32Array;
  private readonly ch4View: Float32Array;
  private readonly mathView: Float32Array;
  private readonly fftView: Float32Array;

  private netlist: CompiledNetlist = compileNetlist({
    wires: [],
    groundNodes: [0],
    sigGenOutNode: null,
    components: [],
    scopeProbes: [],
  });
  private compStates = new Map<string, CompHistoryState>();
  private rk4State: Rk4State = { vC: 0, iL: 0 };
  private hasSettledTransient = false;
  private fftAnalyzer = new Radix2FftAnalyzer();
  private thetaC = 0;
  private thetaMod = 0;
  private freeRunPhase = 0;
  private hasCapturedFrame = false;
  private switchRouteOverride: 'VIN1' | 'VIN2' | null = null;
  private lastCfgSwitchRoute: 'VIN1' | 'VIN2' = 'VIN1';
  private liveNodeSnapshots: Float64Array[] = [new Float64Array(MULTIMETER_SNAPSHOT_LEN)];

  constructor() {
    const n = SAMPLES_PER_CHANNEL;
    this.ch1View = this.outputBuffer.subarray(0, n);
    this.ch2View = this.outputBuffer.subarray(n, 2 * n);
    this.ch3View = this.outputBuffer.subarray(2 * n, 3 * n);
    this.ch4View = this.outputBuffer.subarray(3 * n, 4 * n);
    this.mathView = this.outputBuffer.subarray(4 * n, 5 * n);
    this.fftView = this.outputBuffer.subarray(5 * n, 5 * n + FFT_BINS);
  }

  async init(): Promise<void> {
    // No async resources required for pure-TS engine.
  }

  updateNetlist(netlistJson: string): void {
    const parsed = JSON.parse(netlistJson) as NetlistPayload;
    this.netlist = compileNetlist(parsed);
    this.compStates.clear();
    this.rk4State = { vC: 0, iL: 0 };
    this.hasSettledTransient = false;
    this.liveNodeSnapshots = Array.from(
      { length: this.netlist.numNodes + 1 },
      () => new Float64Array(MULTIMETER_SNAPSHOT_LEN),
    );
  }

  patchComponentParam(
    componentId: string,
    param: 'resistance' | 'capacitance' | 'inductance' | 'switchRoute',
    value: number,
  ): void {
    if (!Number.isFinite(value) || value < 0) return;
    if (param === 'switchRoute') {
      this.switchRouteOverride = value < 0.5 ? 'VIN1' : 'VIN2';
      return;
    }
    for (const c of this.netlist.components) {
      if (c.id !== componentId) continue;
      if (param === 'resistance') {
        if (c.kind === 'resistor' && value > 0) c.value = value;
        else if (c.kind === 'inductor') c.seriesResistance = value;
      } else if (param === 'capacitance' && c.kind === 'capacitor' && value > 0) {
        c.value = value;
      } else if (param === 'inductance' && c.kind === 'inductor' && value > 0) {
        c.value = value;
      }
    }
  }

  stepAndCapture(
    dtWallSec: number,
    scope: OscilloscopeConfig,
    sigGen: SignalGenConfig,
    psu: PowerSupplyConfig,
    buffer: BufferBoardConfig,
  ): OscilloscopeFrameView {
    const N = SAMPLES_PER_CHANNEL;
    const dtDisp = (12 * Math.max(scope.timePerDiv, 1e-6)) / N;
    const sampleRateHz = 1 / dtDisp;
    const fftSpanHz = 0.5 * sampleRateHz;

    const effectiveBuf = this.syncSwitchRoute(buffer);
    const { psuV, psuA, psuMode, bufState, warnings } = this.evalPowerAndBuffer(
      psu,
      sigGen,
      effectiveBuf,
    );

    if (scope.acquisition === 'STOP' && this.hasCapturedFrame) {
      this.recomputeMath(scope);
      const { measurements, fftPeaks } = this.computeMeasurementsAndFft(
        scope,
        dtDisp,
        sampleRateHz,
      );
      return this.buildFrameView(
        fftSpanHz,
        fftPeaks,
        'STOP',
        measurements,
        psuV,
        psuA,
        psuMode,
        bufState.powered,
        warnings,
      );
    }

    const dtAdv = Math.min(Math.max(dtWallSec, 0), 0.05);
    this.thetaC = (this.thetaC + TWO_PI * sigGen.frequencyHz * dtAdv) % TWO_PI;
    this.thetaMod = (this.thetaMod + TWO_PI * sigGen.amModFreqHz * dtAdv) % TWO_PI;
    this.freeRunPhase = (this.freeRunPhase + dtAdv * 30) % 1;

    const resolvedBuf = this.resolveBuffer(effectiveBuf);
    const vPeak = 0.5 * sigGen.amplitudeVpp;
    const envAmp =
      sigGen.waveform === 'am'
        ? vPeak * (1 + Math.min(1, Math.max(0, sigGen.amModIndex)))
        : vPeak;
    const vInMin = sigGen.dcOffsetVolts - envAmp;
    const vInMax = sigGen.dcOffsetVolts + envAmp;

    const clips =
      sigGen.outputEnabled &&
      resolvedBuf.signalInNodeId !== null &&
      bufState.powered &&
      (vInMin < bufState.vMinRail - 1e-6 || vInMax > bufState.vMaxRail + 1e-6);

    if (clips) {
      warnings.push({
        code: 'BUFFER_RAIL_CLIPPING',
        severity: 'warning',
        message: `NE5532 Buffer rail clipping: signal [${vInMin.toFixed(2)} V, ${vInMax.toFixed(2)} V] exceeds single-supply swing [0.00 V, ${bufState.vMaxRail.toFixed(2)} V]. Set DC Offset to 4–5 V.`,
        affectedNodes:
          resolvedBuf.signalInNodeId !== null ? [resolvedBuf.signalInNodeId] : [],
      });
    }

    const { channels: rawChannels, nodalSeries } = this.simulateRawChannels(
      scope,
      sigGen,
      resolvedBuf,
      bufState,
      psuV,
      dtDisp,
      dtAdv,
      ACQ_OVERSAMPLE,
    );

    const coupled: [Float64Array, Float64Array, Float64Array, Float64Array] = [
      applyCoupling(rawChannels[0], dtDisp, scope.channels[0].coupling, scope.channels[0].inverted),
      applyCoupling(rawChannels[1], dtDisp, scope.channels[1].coupling, scope.channels[1].inverted),
      applyCoupling(rawChannels[2], dtDisp, scope.channels[2].coupling, scope.channels[2].inverted),
      applyCoupling(rawChannels[3], dtDisp, scope.channels[3].coupling, scope.channels[3].inverted),
    ];

    const trigCh = Math.min(Math.max(scope.triggerSource, 0), 3);
    const centerSample = N * 0.5 + scope.horizontalOffsetSec / dtDisp;
    const searchStart = Math.floor(N / 2);
    const searchEnd = ACQ_OVERSAMPLE - N - Math.floor(N / 2);
    const kTrig = findTriggerOffset(
      coupled[trigCh],
      scope.triggerLevelVolts,
      scope.channels[trigCh].voltsPerDiv,
      scope.triggerSlope,
      searchStart,
      searchEnd,
    );

    const chViews = [this.ch1View, this.ch2View, this.ch3View, this.ch4View];
    let extractStartIdx = 0;
    let triggerStatus: 'TD' | 'AUTO' | 'WAIT' | 'STOP';

    if (kTrig !== null) {
      const startIdx = Math.min(Math.max(kTrig - centerSample, 0), ACQ_OVERSAMPLE - N);
      extractStartIdx = Math.round(startIdx);
      for (let ch = 0; ch < 4; ch++) {
        sliceInterpolated(coupled[ch], startIdx, chViews[ch]);
      }
      this.hasCapturedFrame = true;
      triggerStatus = scope.acquisition === 'SINGLE_WAIT' ? 'STOP' : 'TD';
    } else if (scope.acquisition === 'SINGLE_WAIT') {
      triggerStatus = 'WAIT';
    } else if (scope.triggerMode === 'normal') {
      triggerStatus = 'WAIT';
    } else {
      const freeStart = Math.min(
        Math.max(this.freeRunPhase * (ACQ_OVERSAMPLE - N), 0),
        ACQ_OVERSAMPLE - N,
      );
      extractStartIdx = Math.round(freeStart);
      for (let ch = 0; ch < 4; ch++) {
        sliceInterpolated(coupled[ch], freeStart, chViews[ch]);
      }
      this.hasCapturedFrame = true;
      triggerStatus = 'AUTO';
    }

    if (scope.acquisition === 'STOP') {
      triggerStatus = 'STOP';
    }

    this.updateLiveMultimeterSnapshots(
      scope,
      sigGen,
      resolvedBuf,
      bufState,
      psuV,
      extractStartIdx,
      nodalSeries,
    );
    this.recomputeMath(scope);
    const { measurements, fftPeaks } = this.computeMeasurementsAndFft(
      scope,
      dtDisp,
      sampleRateHz,
    );

    return this.buildFrameView(
      fftSpanHz,
      fftPeaks,
      triggerStatus,
      measurements,
      psuV,
      psuA,
      psuMode,
      bufState.powered,
      warnings,
    );
  }

  runAutoset(
    scope: OscilloscopeConfig,
    sigGen: SignalGenConfig,
    psu: PowerSupplyConfig,
    buffer: BufferBoardConfig,
  ): Partial<OscilloscopeConfig> {
    const savedRk4 = { ...this.rk4State };
    const savedCompStates = new Map<string, CompHistoryState>();
    for (const [k, v] of this.compStates) savedCompStates.set(k, { ...v });
    const savedSettled = this.hasSettledTransient;

    const N = SAMPLES_PER_CHANNEL;
    const amEnvFreq =
      sigGen.outputEnabled && sigGen.waveform === 'am' && sigGen.amModIndex > 0.05
        ? Math.min(Math.max(sigGen.amModFreqHz, 20), 20_000)
        : null;
    const probeFreq = amEnvFreq ?? Math.min(Math.max(sigGen.frequencyHz, 20), 1e6);
    const dtProbe = (12 * pickTimePerDiv(probeFreq)) / N;
    const effectiveBuf = this.effectiveBufferConfig(buffer);
    const { psuV, bufState } = this.evalPowerAndBuffer(psu, sigGen, effectiveBuf);
    const resolvedBuf = this.resolveBuffer(effectiveBuf);
    const { channels: raw } = this.simulateRawChannels(
      scope,
      sigGen,
      resolvedBuf,
      bufState,
      psuV,
      dtProbe,
      0,
      N,
    );

    this.rk4State = savedRk4;
    this.compStates = savedCompStates;
    this.hasSettledTransient = savedSettled;

    const channels = scope.channels.map((c) => ({ ...c })) as [
      ChannelConfig,
      ChannelConfig,
      ChannelConfig,
      ChannelConfig,
    ];
    const meas: ChannelMeasurements[] = [];
    const active: number[] = [];

    for (let ch = 0; ch < 4; ch++) {
      if (channels[ch].enabled) {
        const coupled = applyCoupling(
          raw[ch],
          dtProbe,
          channels[ch].coupling,
          channels[ch].inverted,
        );
        const f32 = new Float32Array(coupled);
        const m = measureChannel(f32, dtProbe);
        meas[ch] = m;
        const vpp = m.vpp ?? 0;
        const vMean = m.vMax !== null && m.vMin !== null ? 0.5 * (m.vMax + m.vMin) : 0;
        if (vpp > 0.01 || Math.abs(vMean) > 0.05) {
          active.push(ch);
        }
      } else {
        meas[ch] = {
          vMax: null,
          vMin: null,
          vpp: null,
          vRms: null,
          frequencyHz: null,
          periodSec: null,
        };
      }
    }

    if (active.length === 0) active.push(0);
    const targetDivs = active.length > 1 ? 4.5 : 5.0;
    for (const idx of active) {
      const m = meas[idx];
      const vpp = Math.max(m.vpp ?? 1.0, 0.01);
      const vDiv = pickVoltsPerDiv(vpp, targetDivs);
      channels[idx].voltsPerDiv = vDiv;
      const vMid = m.vMax !== null && m.vMin !== null ? 0.5 * (m.vMax + m.vMin) : 0;
      channels[idx].verticalOffsetDiv =
        channels[idx].coupling === 'AC'
          ? 0
          : Math.min(3.5, Math.max(-3.5, -vMid / vDiv));
    }

    const trigSrc = (active.find((idx) => (meas[idx].vpp ?? 0) > 0.01) ?? active[0]) as
      | 0
      | 1
      | 2
      | 3;
    const freq =
      amEnvFreq ?? meas[trigSrc].frequencyHz ?? (sigGen.outputEnabled ? sigGen.frequencyHz : 1000);
    const trigLevel =
      meas[trigSrc].vMax !== null && meas[trigSrc].vMin !== null
        ? 0.5 * (meas[trigSrc].vMax! + meas[trigSrc].vMin!)
        : 0;

    return {
      timePerDiv: pickTimePerDiv(freq),
      horizontalOffsetSec: 0,
      triggerSource: trigSrc,
      triggerSlope: 'rising',
      triggerLevelVolts: trigLevel,
      triggerMode: 'auto',
      channels,
    };
  }

  probeMultimeter(
    mode: 'OHM' | 'CAP' | 'IND' | 'VDC' | 'VAC' | 'CONT',
    rawNodeA: number | null,
    rawNodeB: number | null,
  ): MultimeterReading {
    const na = rawNodeA !== null ? (this.netlist.rawToCanonical.get(rawNodeA) ?? null) : null;
    const nb = rawNodeB !== null ? (this.netlist.rawToCanonical.get(rawNodeB) ?? null) : null;

    if (na === null || nb === null) {
      if (mode === 'OHM' || mode === 'CONT') {
        return { displayValue: 'OL', unit: '', continuityBeep: false, liveCircuitBlocked: false };
      }
      if (mode === 'CAP') {
        return { displayValue: '0.00', unit: 'nF', continuityBeep: false, liveCircuitBlocked: false };
      }
      if (mode === 'IND') {
        return { displayValue: '0.0', unit: 'µH', continuityBeep: false, liveCircuitBlocked: false };
      }
      return { displayValue: '0.000', unit: 'V', continuityBeep: false, liveCircuitBlocked: false };
    }

    const { dcMean: vDcDiff, acRms: vAcRmsDiff } = this.differentialSnapshotStats(na, nb);
    const vDiff = Math.abs(vDcDiff) + vAcRmsDiff;

    if ((mode === 'OHM' || mode === 'CAP' || mode === 'IND' || mode === 'CONT') && vDiff > 0.2) {
      return {
        displayValue: 'ERR: LIVE',
        unit: '',
        continuityBeep: false,
        liveCircuitBlocked: true,
      };
    }

    if (mode === 'OHM' || mode === 'CONT') {
      const rEq = this.measureDcResistance(na, nb);
      if (rEq === null) {
        return { displayValue: 'OL', unit: '', continuityBeep: false, liveCircuitBlocked: false };
      }
      const [displayValue, unit] = formatResistance(rEq);
      return {
        displayValue,
        unit,
        continuityBeep: mode === 'CONT' && rEq < 50,
        liveCircuitBlocked: false,
      };
    }

    if (mode === 'CAP') {
      const omega = TWO_PI * 1000;
      const z = this.measureAcImpedance(na, nb, 1000);
      let cEst = 0;
      if (z) {
        const den = z.re * z.re + z.im * z.im;
        const yIm = den > 0 ? -z.im / den : 0;
        if (yIm > 0) cEst = yIm / omega;
      }
      const [displayValue, unit] = formatCapacitance(cEst);
      return { displayValue, unit, continuityBeep: false, liveCircuitBlocked: false };
    }

    if (mode === 'IND') {
      const omega = TWO_PI * 1000;
      const z = this.measureAcImpedance(na, nb, 1000);
      const lEst = z && z.im > 0 ? z.im / omega : 0;
      const [displayValue, unit] = formatInductance(lEst);
      return { displayValue, unit, continuityBeep: false, liveCircuitBlocked: false };
    }

    if (mode === 'VDC') {
      const [displayValue, unit] = formatVoltage(vDcDiff);
      return { displayValue, unit, continuityBeep: false, liveCircuitBlocked: false };
    }

    const [displayValue, unit] = formatVoltage(vAcRmsDiff);
    return { displayValue, unit, continuityBeep: false, liveCircuitBlocked: false };
  }

  dispose(): void {
    this.compStates.clear();
  }

  private syncSwitchRoute(cfg: BufferBoardConfig): BufferBoardConfig {
    if (cfg.switchRoute !== this.lastCfgSwitchRoute) {
      this.lastCfgSwitchRoute = cfg.switchRoute;
      this.switchRouteOverride = null;
    }
    return this.effectiveBufferConfig(cfg);
  }

  private effectiveBufferConfig(cfg: BufferBoardConfig): BufferBoardConfig {
    if (this.switchRouteOverride) {
      return { ...cfg, switchRoute: this.switchRouteOverride };
    }
    return cfg;
  }

  private buildProbeLoads(scope: OscilloscopeConfig): CompiledComponent[] {
    const loads: CompiledComponent[] = [];
    for (let ch = 0; ch < 4; ch++) {
      const chan = scope.channels[ch];
      if (!chan.enabled || chan.coupling === 'GND') continue;
      const node = this.netlist.scopeSignalNodes[ch];
      if (node !== null && node > 0) {
        loads.push({
          id: `__scope_probe_load_${ch + 1}`,
          kind: 'resistor',
          nodeA: node,
          nodeB: 0,
          value: chan.probeAttenuation >= 10 ? 10e6 : 1e6,
          seriesResistance: 0,
        });
      }
    }
    return loads;
  }

  private resolveBuffer(cfg: BufferBoardConfig): BufferBoardConfig {
    const res = (raw: number | null): number | null =>
      raw !== null ? (this.netlist.rawToCanonical.get(raw) ?? null) : null;
    return {
      switchRoute: cfg.switchRoute,
      vccNodeId: res(cfg.vccNodeId),
      gndNodeId: res(cfg.gndNodeId),
      signalInNodeId: res(cfg.signalInNodeId),
      vout1NodeId: res(cfg.vout1NodeId),
      vout2NodeId: res(cfg.vout2NodeId),
    };
  }

  private evalPowerAndBuffer(
    psu: PowerSupplyConfig,
    sigGen: SignalGenConfig,
    rawBuf: BufferBoardConfig,
  ) {
    const warnings = [...this.netlist.warnings];
    const resolvedBuf = this.resolveBuffer(rawBuf);
    const hasPowerWiring = resolvedBuf.vccNodeId !== null && resolvedBuf.gndNodeId !== null;

    if (!psu.powerOn) {
      if (sigGen.outputEnabled && resolvedBuf.signalInNodeId !== null) {
        warnings.push({
          code: 'BUFFER_UNPOWERED',
          severity: 'warning',
          message:
            'Buffer Board (BUF-5532) unpowered: NE5532 LED is OFF and Vout1/Vout2 read 0.0 V.',
          affectedNodes: [],
        });
      }
      return {
        psuV: 0,
        psuA: 0,
        psuMode: 'OFF' as const,
        bufState: {
          powered: false,
          vCc: 0,
          vMinRail: 0,
          vMaxRail: 0,
          routeIsVin1: resolvedBuf.switchRoute !== 'VIN2',
        },
        warnings,
      };
    }

    const iQuiescent = hasPowerWiring ? 0.012 : 0;
    let iLoadAtVset = iQuiescent;
    if (this.netlist.psuPosNode !== null) {
      if (this.netlist.psuPosNode === 0) {
        iLoadAtVset = psu.voltageSet / 0.01;
      } else {
        const rLoad = this.estimateDcLoadResistance(this.netlist.psuPosNode);
        iLoadAtVset = psu.voltageSet / Math.max(rLoad, 0.01) + iQuiescent;
      }
    }

    let psuV = psu.voltageSet;
    let psuA = iLoadAtVset;
    let psuMode: 'CV' | 'CC' = 'CV';

    if (iLoadAtVset > psu.currentLimitAmps) {
      const rEff = psu.voltageSet > 0 ? psu.voltageSet / Math.max(iLoadAtVset, 1e-6) : 0;
      psuV = Math.min(psu.currentLimitAmps * rEff, psu.voltageSet);
      psuA = psu.currentLimitAmps;
      psuMode = 'CC';
      warnings.push({
        code: 'PSU_CC_LIMIT',
        severity: 'warning',
        message: `DC Power Supply in CC foldback: load exceeded ${psu.currentLimitAmps.toFixed(2)} A limit; output folded to ${psuV.toFixed(2)} V.`,
        affectedNodes: this.netlist.psuPosNode !== null ? [this.netlist.psuPosNode] : [],
      });
    }

    const powered = psu.powerOn && hasPowerWiring && psuV >= 4.5;
    if (!powered && sigGen.outputEnabled && resolvedBuf.signalInNodeId !== null) {
      warnings.push({
        code: 'BUFFER_UNPOWERED',
        severity: 'warning',
        message:
          'Buffer Board (BUF-5532) unpowered or Vcc < 4.5 V: outputs drop to 0.0 V.',
        affectedNodes: [],
      });
    }

    return {
      psuV,
      psuA,
      psuMode,
      bufState: {
        powered,
        vCc: powered ? psuV : 0,
        vMinRail: 0,
        vMaxRail: powered ? Math.max(psuV - 1.5, 0) : 0,
        routeIsVin1: resolvedBuf.switchRoute !== 'VIN2',
      },
      warnings,
    };
  }

  private estimateDcLoadResistance(psuPos: number): number {
    const n = this.netlist.numNodes;
    if (n === 0) return 1e9;
    const mat = new Float64Array(n * n);
    const rhs = new Float64Array(n);
    for (const c of this.netlist.components) {
      if (c.kind === 'resistor') {
        addRealTwoTerminal(n, mat, c.nodeA, c.nodeB, 1 / Math.max(c.value, 1e-6));
      } else if (c.kind === 'inductor') {
        addRealTwoTerminal(n, mat, c.nodeA, c.nodeB, 1 / Math.max(c.seriesResistance, 1e-4));
      }
    }
    for (let node = 1; node <= n; node++) addRealStamp(n, mat, node, node, 1e-12);
    addRealStamp(n, mat, psuPos, psuPos, 100);
    rhs[psuPos - 1] += 100;
    const nodal = solveRealSystem(n, mat, rhs);
    const v = Math.min(Math.max(nodal[psuPos], 0), 1);
    const iDrawn = (1 - v) / 0.01;
    return iDrawn > 1e-9 ? Math.max(v / iDrawn, 0.01) : 1e9;
  }

  private solveAcNodes(
    omega: number,
    sources: Array<{ nodePos: number; rOut: number; reV: number; imV: number }>,
    bufInfo: {
      powered: boolean;
      signalIn: number | null;
      activeOut: number | null;
      inactiveOut: number | null;
    } | null,
    extraComponents: CompiledComponent[] = [],
  ): { re: Float64Array; im: Float64Array } {
    const n = this.netlist.numNodes;
    if (n === 0) return { re: new Float64Array(1), im: new Float64Array(1) };

    const reMat = new Float64Array(n * n);
    const imMat = new Float64Array(n * n);
    const reRhs = new Float64Array(n);
    const imRhs = new Float64Array(n);

    for (const list of [this.netlist.components, extraComponents]) {
      for (const c of list) {
        if (c.kind === 'resistor') {
          addComplexTwoTerminal(n, reMat, imMat, c.nodeA, c.nodeB, 1 / Math.max(c.value, 1e-6), 0);
        } else if (c.kind === 'capacitor') {
          addComplexTwoTerminal(
            n,
            reMat,
            imMat,
            c.nodeA,
            c.nodeB,
            0,
            omega * Math.max(c.value, 1e-15),
          );
        } else if (c.kind === 'inductor') {
          const rL = Math.max(c.seriesResistance, 1e-4);
          const xL = omega * Math.max(c.value, 1e-12);
          const den = rL * rL + xL * xL;
          addComplexTwoTerminal(n, reMat, imMat, c.nodeA, c.nodeB, rL / den, -xL / den);
        }
      }
    }

    for (const s of sources) {
      if (s.nodePos >= 1 && s.nodePos <= n) {
        const ys = 1 / Math.max(s.rOut, 1e-6);
        addComplexStamp(n, reMat, imMat, s.nodePos, s.nodePos, ys, 0);
        reRhs[s.nodePos - 1] += ys * s.reV;
        imRhs[s.nodePos - 1] += ys * s.imV;
      }
    }

    if (bufInfo) {
      if (bufInfo.signalIn !== null) {
        addComplexStamp(n, reMat, imMat, bufInfo.signalIn, bufInfo.signalIn, 1e-6, 0);
      }
      if (bufInfo.activeOut !== null) {
        if (bufInfo.powered) {
          if (bufInfo.signalIn !== null) {
            addComplexStamp(n, reMat, imMat, bufInfo.activeOut, bufInfo.activeOut, 1.0, 0);
            addComplexStamp(n, reMat, imMat, bufInfo.activeOut, bufInfo.signalIn, -1.0, 0);
          } else {
            addComplexStamp(n, reMat, imMat, bufInfo.activeOut, bufInfo.activeOut, 1e-5, 0);
          }
        } else {
          addComplexStamp(n, reMat, imMat, bufInfo.activeOut, bufInfo.activeOut, 0.01, 0);
        }
      }
      if (bufInfo.inactiveOut !== null) {
        addComplexStamp(n, reMat, imMat, bufInfo.inactiveOut, bufInfo.inactiveOut, 1e-5, 0);
      }
    }

    for (let node = 1; node <= n; node++) {
      addComplexStamp(n, reMat, imMat, node, node, 1e-12, 0);
    }

    return solveComplexSystem(n, reMat, imMat, reRhs, imRhs);
  }

  private simulateRawChannels(
    scope: OscilloscopeConfig,
    sigGen: SignalGenConfig,
    resolvedBuf: BufferBoardConfig,
    bufState: {
      powered: boolean;
      vCc: number;
      vMinRail: number;
      vMaxRail: number;
      routeIsVin1: boolean;
    },
    psuV: number,
    dt: number,
    dtAdv: number,
    numSamples: number,
  ): {
    channels: [Float64Array, Float64Array, Float64Array, Float64Array];
    nodalSeries: Float64Array[];
  } {
    const activeOut = bufState.routeIsVin1 ? resolvedBuf.vout1NodeId : resolvedBuf.vout2NodeId;
    const inactiveOut = bufState.routeIsVin1 ? resolvedBuf.vout2NodeId : resolvedBuf.vout1NodeId;
    const sigGenROut = sigGen.outputEnabled ? Math.max(sigGen.outputImpedanceOhms, 0.1) : 1e7;
    const vPeak = sigGen.outputEnabled ? 0.5 * sigGen.amplitudeVpp : 0;
    const vOffset = sigGen.outputEnabled ? sigGen.dcOffsetVolts : 0;
    const envAmp =
      sigGen.waveform === 'am'
        ? vPeak * (1 + Math.min(1, Math.max(0, sigGen.amModIndex)))
        : vPeak;
    const willClip =
      sigGen.outputEnabled &&
      resolvedBuf.signalInNodeId !== null &&
      bufState.powered &&
      (vOffset - envAmp < bufState.vMinRail - 1e-6 ||
        vOffset + envAmp > bufState.vMaxRail + 1e-6);

    const usePhasor = !willClip && (sigGen.waveform === 'sine' || sigGen.waveform === 'am');
    const n = this.netlist.numNodes;
    const nodalSeries: Float64Array[] = Array.from(
      { length: n + 1 },
      () => new Float64Array(numSamples),
    );
    const probeLoads = this.buildProbeLoads(scope);

    if (usePhasor) {
      const bufInfo =
        resolvedBuf.signalInNodeId !== null || activeOut !== null || inactiveOut !== null
          ? {
              powered: bufState.powered,
              signalIn: resolvedBuf.signalInNodeId,
              activeOut,
              inactiveOut,
            }
          : null;

      const dcSources: Array<{ nodePos: number; rOut: number; reV: number; imV: number }> = [];
      if (this.netlist.sigGenOutNode !== null) {
        dcSources.push({
          nodePos: this.netlist.sigGenOutNode,
          rOut: sigGenROut,
          reV: vOffset,
          imV: 0,
        });
      }
      if (this.netlist.psuPosNode !== null) {
        dcSources.push({ nodePos: this.netlist.psuPosNode, rOut: 0.01, reV: psuV, imV: 0 });
      }
      const dcNodes = this.solveAcNodes(0, dcSources, bufInfo, probeLoads);

      if (sigGen.waveform === 'sine') {
        const omega = TWO_PI * Math.max(sigGen.frequencyHz, 1e-3);
        const acSources =
          this.netlist.sigGenOutNode !== null
            ? [{ nodePos: this.netlist.sigGenOutNode, rOut: sigGenROut, reV: 0, imV: -vPeak }]
            : [];
        const acNodes = this.solveAcNodes(omega, acSources, bufInfo, probeLoads);

        for (let ti = 0; ti < numSamples; ti++) {
          const phase = omega * ti * dt + this.thetaC;
          const cosP = Math.cos(phase);
          const sinP = Math.sin(phase);
          for (let node = 1; node <= n; node++) {
            nodalSeries[node][ti] =
              dcNodes.re[node] + (acNodes.re[node] * cosP - acNodes.im[node] * sinP);
          }
        }
      } else {
        const omegaC = TWO_PI * Math.max(sigGen.frequencyHz, 1);
        const omegaM = TWO_PI * Math.max(sigGen.amModFreqHz, 0.1);
        const omegaLow = Math.max(Math.abs(omegaC - omegaM), 1e-3);
        const omegaHigh = omegaC + omegaM;
        const mInd = Math.min(1, Math.max(0, sigGen.amModIndex));
        const sbAmp = 0.5 * mInd * vPeak;

        const carrierNodes = this.solveAcNodes(
          omegaC,
          this.netlist.sigGenOutNode !== null
            ? [{ nodePos: this.netlist.sigGenOutNode, rOut: sigGenROut, reV: 0, imV: -vPeak }]
            : [],
          bufInfo,
          probeLoads,
        );
        const lowNodes = this.solveAcNodes(
          omegaLow,
          this.netlist.sigGenOutNode !== null
            ? [{ nodePos: this.netlist.sigGenOutNode, rOut: sigGenROut, reV: sbAmp, imV: 0 }]
            : [],
          bufInfo,
          probeLoads,
        );
        const highNodes = this.solveAcNodes(
          omegaHigh,
          this.netlist.sigGenOutNode !== null
            ? [{ nodePos: this.netlist.sigGenOutNode, rOut: sigGenROut, reV: -sbAmp, imV: 0 }]
            : [],
          bufInfo,
          probeLoads,
        );

        for (let ti = 0; ti < numSamples; ti++) {
          const t = ti * dt;
          const pc = omegaC * t + this.thetaC;
          const pm = omegaM * t + this.thetaMod;
          const pl = pc - pm;
          const ph = pc + pm;
          const cc = Math.cos(pc);
          const sc = Math.sin(pc);
          const cl = Math.cos(pl);
          const sl = Math.sin(pl);
          const ch = Math.cos(ph);
          const sh = Math.sin(ph);

          for (let node = 1; node <= n; node++) {
            nodalSeries[node][ti] =
              dcNodes.re[node] +
              (carrierNodes.re[node] * cc - carrierNodes.im[node] * sc) +
              (lowNodes.re[node] * cl - lowNodes.im[node] * sl) +
              (highNodes.re[node] * ch - highNodes.im[node] * sh);
          }
        }
      }
    } else {
      const driveNode = activeOut ?? this.netlist.sigGenOutNode;
      const rDrive = activeOut !== null ? (bufState.powered ? 1.0 : 100.0) : sigGenROut;
      const canUseRk4 =
        driveNode !== null &&
        !(this.netlist.psuPosNode !== null && this.netlist.psuPosNode !== 0 && this.netlist.psuPosNode !== driveNode);
      const detected = canUseRk4
        ? detectCanonicalSeries(n, this.netlist.components, driveNode, rDrive)
        : null;

      if (detected) {
        this.simulateRk4Series(
          sigGen,
          sigGenROut,
          resolvedBuf,
          bufState,
          activeOut !== null,
          detected,
          dt,
          dtAdv,
          numSamples,
          nodalSeries,
        );
      } else {
        this.simulateMnaTransient(
          probeLoads,
          sigGen,
          sigGenROut,
          resolvedBuf,
          bufState,
          activeOut,
          inactiveOut,
          psuV,
          dt,
          dtAdv,
          numSamples,
          nodalSeries,
        );
      }
    }

    const channels: [Float64Array, Float64Array, Float64Array, Float64Array] = [
      new Float64Array(numSamples),
      new Float64Array(numSamples),
      new Float64Array(numSamples),
      new Float64Array(numSamples),
    ];
    for (let ch = 0; ch < 4; ch++) {
      const node = this.netlist.scopeSignalNodes[ch];
      if (node !== null && node < nodalSeries.length) {
        channels[ch].set(nodalSeries[node]);
      }
      if (this.netlist.scopeFloatingChannels[ch]) {
        for (let i = 0; i < numSamples; i++) {
          channels[ch][i] += 0.35 * Math.sin(TWO_PI * 60 * i * dt);
        }
      }
    }
    return { channels, nodalSeries };
  }

  private simulateRk4Series(
    sigGen: SignalGenConfig,
    sigGenROut: number,
    resolvedBuf: BufferBoardConfig,
    bufState: { powered: boolean; vMinRail: number; vMaxRail: number },
    viaBuffer: boolean,
    detected: DetectedSeriesCircuit,
    dt: number,
    dtAdv: number,
    numSamples: number,
    nodalSeries: Float64Array[],
  ): void {
    const n = this.netlist.numNodes;
    const evalDrive = (t: number): { vSig: number; vDrive: number } => {
      const vSig = this.evalSigGenInstant(sigGen, t);
      if (!viaBuffer) return { vSig, vDrive: vSig };
      if (!bufState.powered || resolvedBuf.signalInNodeId === null) {
        return { vSig, vDrive: 0 };
      }
      const vIn =
        this.netlist.sigGenOutNode === resolvedBuf.signalInNodeId
          ? vSig * (1e6 / (1e6 + sigGenROut))
          : 0;
      const clipped = Math.min(Math.max(vIn, bufState.vMinRail), bufState.vMaxRail);
      return { vSig, vDrive: clipped };
    };

    if (!this.hasSettledTransient) {
      const period = 1 / Math.max(sigGen.frequencyHz, 1);
      const warmupDur = Math.max(Math.min(4 * period, 20 * dt * numSamples), dt * 128);
      const warmupSteps = Math.min(2048, Math.max(128, Math.ceil(warmupDur / dt)));
      const hWarm = warmupDur / warmupSteps;
      for (let i = 0; i < warmupSteps; i++) {
        const t0 = -warmupDur + i * hWarm;
        stepRk4(detected.topology, this.rk4State, t0, hWarm, (tt) => evalDrive(tt).vDrive);
      }
      this.hasSettledTransient = true;
    } else if (dtAdv > 0) {
      const period = 1 / Math.max(sigGen.frequencyHz, 1);
      const syncDur = Math.min(dtAdv, 4 * period);
      const syncSteps = Math.min(512, Math.max(1, Math.ceil(syncDur / dt)));
      const hSync = syncDur / syncSteps;
      for (let i = 0; i < syncSteps; i++) {
        const t0 = -syncDur + i * hSync;
        stepRk4(detected.topology, this.rk4State, t0, hSync, (tt) => evalDrive(tt).vDrive);
      }
    }

    const acqState: Rk4State = { ...this.rk4State };
    const nodalScratch = new Float64Array(n + 1);
    for (let stepIdx = 0; stepIdx < numSamples; stepIdx++) {
      const t = stepIdx * dt;
      const { vSig, vDrive } = evalDrive(t);
      evalChainNodes(detected, acqState, vDrive, nodalScratch);
      for (let node = 1; node <= n; node++) {
        nodalSeries[node][stepIdx] = nodalScratch[node];
      }
      if (viaBuffer && resolvedBuf.signalInNodeId !== null && resolvedBuf.signalInNodeId <= n) {
        nodalSeries[resolvedBuf.signalInNodeId][stepIdx] = vSig * (1e6 / (1e6 + sigGenROut));
      }
      if (stepIdx + 1 < numSamples) {
        stepRk4(detected.topology, acqState, t, dt, (tt) => evalDrive(tt).vDrive);
      }
    }
  }

  private simulateMnaTransient(
    probeLoads: CompiledComponent[],
    sigGen: SignalGenConfig,
    sigGenROut: number,
    resolvedBuf: BufferBoardConfig,
    bufState: { powered: boolean; vMinRail: number; vMaxRail: number },
    activeOut: number | null,
    inactiveOut: number | null,
    psuV: number,
    dt: number,
    dtAdv: number,
    numSamples: number,
    nodalSeries: Float64Array[],
  ): void {
    const n = this.netlist.numNodes;
    if (n === 0) return;

    const augComps = [...this.netlist.components, ...probeLoads];
    if (resolvedBuf.signalInNodeId !== null) {
      augComps.push({
        id: '__buf_rin',
        kind: 'resistor',
        nodeA: resolvedBuf.signalInNodeId,
        nodeB: 0,
        value: 1e6,
        seriesResistance: 0,
      });
    }
    if (inactiveOut !== null) {
      augComps.push({
        id: '__buf_inact_pd',
        kind: 'resistor',
        nodeA: inactiveOut,
        nodeB: 0,
        value: 100_000,
        seriesResistance: 0,
      });
    }

    const subSteps = computeMnaSubsteps(augComps, dt, sigGen.frequencyHz);
    const hSub = dt / subSteps;
    const gMat = new Float64Array(n * n);
    const rhs = new Float64Array(n);

    let prevVSig = 0;
    let prevVIn = 0;

    const runStep = (
      stateMap: Map<string, CompHistoryState>,
      t: number,
      stepH: number,
      first: boolean,
    ): Float64Array => {
      const h = Math.max(stepH, 1e-12);
      const vSig = this.evalSigGenInstant(sigGen, t);
      const isDisc =
        first || Math.abs(vSig - prevVSig) > 0.25 * Math.max(sigGen.amplitudeVpp, 0.1);
      prevVSig = vSig;

      let vBufOut = 0;
      let rBufOut = 100;
      if (bufState.powered && resolvedBuf.signalInNodeId !== null) {
        const vInEst =
          this.netlist.sigGenOutNode === resolvedBuf.signalInNodeId
            ? vSig * (1e6 / (1e6 + sigGenROut))
            : prevVIn;
        vBufOut = Math.min(Math.max(vInEst, bufState.vMinRail), bufState.vMaxRail);
        rBufOut = 1.0;
      } else if (bufState.powered) {
        rBufOut = 100_000;
      }

      gMat.fill(0);
      rhs.fill(0);

      for (const comp of augComps) {
        let st = stateMap.get(comp.id);
        if (!st) {
          st = { vPrev: 0, iPrev: 0 };
          stateMap.set(comp.id, st);
        }
        if (comp.kind === 'resistor') {
          addRealTwoTerminal(n, gMat, comp.nodeA, comp.nodeB, 1 / Math.max(comp.value, 1e-6));
        } else if (comp.kind === 'capacitor') {
          const gc = isDisc ? comp.value / h : (2 * comp.value) / h;
          const iEq = isDisc ? gc * st.vPrev : gc * st.vPrev + st.iPrev;
          addRealTwoTerminal(n, gMat, comp.nodeA, comp.nodeB, gc);
          if (comp.nodeA > 0) rhs[comp.nodeA - 1] += iEq;
          if (comp.nodeB > 0) rhs[comp.nodeB - 1] -= iEq;
        } else {
          const l = comp.value;
          const rL = comp.seriesResistance;
          const lFactor = isDisc ? l / h : (2 * l) / h;
          const gEq = 1 / (rL + lFactor);
          const iEq = isDisc
            ? gEq * lFactor * st.iPrev
            : gEq * (st.vPrev + (lFactor - rL) * st.iPrev);
          addRealTwoTerminal(n, gMat, comp.nodeA, comp.nodeB, gEq);
          if (comp.nodeA > 0) rhs[comp.nodeA - 1] -= iEq;
          if (comp.nodeB > 0) rhs[comp.nodeB - 1] += iEq;
        }
      }

      if (this.netlist.sigGenOutNode !== null && this.netlist.sigGenOutNode > 0) {
        const gs = 1 / Math.max(sigGenROut, 1e-6);
        addRealStamp(n, gMat, this.netlist.sigGenOutNode, this.netlist.sigGenOutNode, gs);
        rhs[this.netlist.sigGenOutNode - 1] += gs * vSig;
      }
      if (this.netlist.psuPosNode !== null && this.netlist.psuPosNode > 0) {
        addRealStamp(n, gMat, this.netlist.psuPosNode, this.netlist.psuPosNode, 100);
        rhs[this.netlist.psuPosNode - 1] += 100 * psuV;
      }
      if (activeOut !== null && activeOut > 0) {
        const gb = 1 / rBufOut;
        addRealStamp(n, gMat, activeOut, activeOut, gb);
        rhs[activeOut - 1] += gb * vBufOut;
      }
      for (let node = 1; node <= n; node++) {
        addRealStamp(n, gMat, node, node, 1e-12);
      }

      const nodal = solveRealSystem(n, gMat, rhs);

      for (const comp of augComps) {
        const st = stateMap.get(comp.id)!;
        const vNext = nodal[comp.nodeA] - nodal[comp.nodeB];
        if (comp.kind === 'resistor') {
          st.vPrev = vNext;
          st.iPrev = vNext / Math.max(comp.value, 1e-6);
        } else if (comp.kind === 'capacitor') {
          const gc = isDisc ? comp.value / h : (2 * comp.value) / h;
          const prevV = st.vPrev;
          const iEq = isDisc ? gc * prevV : gc * prevV + st.iPrev;
          st.vPrev = vNext;
          st.iPrev = isDisc ? gc * (vNext - prevV) : gc * vNext - iEq;
        } else {
          const l = comp.value;
          const rL = comp.seriesResistance;
          const lFactor = isDisc ? l / h : (2 * l) / h;
          const gEq = 1 / (rL + lFactor);
          const iEq = isDisc
            ? gEq * lFactor * st.iPrev
            : gEq * (st.vPrev + (lFactor - rL) * st.iPrev);
          st.vPrev = vNext;
          st.iPrev = gEq * vNext + iEq;
        }
      }

      if (resolvedBuf.signalInNodeId !== null) {
        prevVIn = nodal[resolvedBuf.signalInNodeId] ?? 0;
      }
      return nodal;
    };

    if (!this.hasSettledTransient) {
      const warmupSteps = Math.min(Math.floor(numSamples / 2), 1536);
      for (let i = 0; i < warmupSteps; i++) {
        const t = (i - warmupSteps) * dt;
        for (let s = 0; s < subSteps; s++) {
          runStep(this.compStates, t + s * hSub, hSub, i === 0 && s === 0);
        }
      }
      this.hasSettledTransient = true;
    } else if (dtAdv > 0) {
      const period = 1 / Math.max(sigGen.frequencyHz, 1);
      const syncDur = Math.min(dtAdv, 4 * period);
      const syncSteps = Math.min(256, Math.max(1, Math.ceil(syncDur / dt)));
      const hSync = syncDur / syncSteps;
      for (let i = 0; i < syncSteps; i++) {
        runStep(this.compStates, -syncDur + i * hSync, hSync, false);
      }
    }

    const acqMap = new Map<string, CompHistoryState>();
    for (const [k, v] of this.compStates) acqMap.set(k, { ...v });

    for (let stepIdx = 0; stepIdx < numSamples; stepIdx++) {
      const t = stepIdx * dt;
      let nodal!: Float64Array;
      for (let s = 0; s < subSteps; s++) {
        nodal = runStep(acqMap, t + s * hSub, hSub, false);
      }
      for (let node = 1; node <= n; node++) {
        nodalSeries[node][stepIdx] = nodal[node];
      }
    }
  }

  private evalSigGenInstant(sigGen: SignalGenConfig, t: number): number {
    if (!sigGen.outputEnabled) return 0;
    const vC = 0.5 * sigGen.amplitudeVpp;
    const rawPhase = (TWO_PI * sigGen.frequencyHz * t + this.thetaC) % TWO_PI;
    const phiC = rawPhase < 0 ? rawPhase + TWO_PI : rawPhase;
    let ac = 0;
    if (sigGen.waveform === 'sine') {
      ac = vC * Math.sin(phiC);
    } else if (sigGen.waveform === 'square') {
      ac = evalSquareFiniteRise(phiC, vC, sigGen.frequencyHz);
    } else if (sigGen.waveform === 'triangle') {
      ac = ((2 * vC) / Math.PI) * Math.asin(Math.sin(phiC));
    } else {
      const phiM = TWO_PI * sigGen.amModFreqHz * t + this.thetaMod;
      const mInd = Math.min(1, Math.max(0, sigGen.amModIndex));
      ac = vC * (1 + mInd * Math.sin(phiM)) * Math.sin(phiC);
    }
    return sigGen.dcOffsetVolts + ac;
  }

  private differentialSnapshotStats(nodeA: number, nodeB: number): { dcMean: number; acRms: number } {
    const snapA = this.liveNodeSnapshots[nodeA];
    const snapB = this.liveNodeSnapshots[nodeB];
    const len =
      snapA && snapB
        ? Math.min(snapA.length, snapB.length)
        : snapA && nodeB === 0
          ? snapA.length
          : snapB && nodeA === 0
            ? snapB.length
            : 0;
    if (len === 0) return { dcMean: 0, acRms: 0 };

    let sum = 0;
    for (let i = 0; i < len; i++) {
      sum += (snapA?.[i] ?? 0) - (snapB?.[i] ?? 0);
    }
    const dcMean = sum / len;
    let sq = 0;
    for (let i = 0; i < len; i++) {
      const d = (snapA?.[i] ?? 0) - (snapB?.[i] ?? 0) - dcMean;
      sq += d * d;
    }
    return { dcMean, acRms: Math.sqrt(sq / len) };
  }

  private updateLiveMultimeterSnapshots(
    scope: OscilloscopeConfig,
    sigGen: SignalGenConfig,
    resolvedBuf: BufferBoardConfig,
    bufState: { powered: boolean; vMinRail: number; vMaxRail: number; routeIsVin1: boolean },
    psuV: number,
    extractStartIdx: number,
    nodalSeries: Float64Array[],
  ): void {
    const n = this.netlist.numNodes;
    if (this.liveNodeSnapshots.length !== n + 1) {
      this.liveNodeSnapshots = Array.from(
        { length: n + 1 },
        () => new Float64Array(MULTIMETER_SNAPSHOT_LEN),
      );
    }

    const vPeak = sigGen.outputEnabled ? 0.5 * sigGen.amplitudeVpp : 0;
    const vOffset = sigGen.outputEnabled ? sigGen.dcOffsetVolts : 0;
    const envAmp =
      sigGen.waveform === 'am'
        ? vPeak * (1 + Math.min(1, Math.max(0, sigGen.amModIndex)))
        : vPeak;
    const willClip =
      sigGen.outputEnabled &&
      resolvedBuf.signalInNodeId !== null &&
      bufState.powered &&
      (vOffset - envAmp < bufState.vMinRail - 1e-6 ||
        vOffset + envAmp > bufState.vMaxRail + 1e-6);

    if (!willClip && (sigGen.waveform === 'sine' || sigGen.waveform === 'am')) {
      const minFreq = Math.max(
        sigGen.waveform === 'am'
          ? Math.min(sigGen.frequencyHz, sigGen.amModFreqHz)
          : sigGen.frequencyHz,
        1,
      );
      const dtSnap = 1 / minFreq / MULTIMETER_SNAPSHOT_LEN;
      const activeOut = bufState.routeIsVin1 ? resolvedBuf.vout1NodeId : resolvedBuf.vout2NodeId;
      const inactiveOut = bufState.routeIsVin1 ? resolvedBuf.vout2NodeId : resolvedBuf.vout1NodeId;
      const sigGenROut = sigGen.outputEnabled ? Math.max(sigGen.outputImpedanceOhms, 0.1) : 1e7;
      const probeLoads = this.buildProbeLoads(scope);
      const bufInfo =
        resolvedBuf.signalInNodeId !== null || activeOut !== null || inactiveOut !== null
          ? {
              powered: bufState.powered,
              signalIn: resolvedBuf.signalInNodeId,
              activeOut,
              inactiveOut,
            }
          : null;

      const dcSources: Array<{ nodePos: number; rOut: number; reV: number; imV: number }> = [];
      if (this.netlist.sigGenOutNode !== null) {
        dcSources.push({
          nodePos: this.netlist.sigGenOutNode,
          rOut: sigGenROut,
          reV: vOffset,
          imV: 0,
        });
      }
      if (this.netlist.psuPosNode !== null) {
        dcSources.push({ nodePos: this.netlist.psuPosNode, rOut: 0.01, reV: psuV, imV: 0 });
      }
      const dcNodes = this.solveAcNodes(0, dcSources, bufInfo, probeLoads);

      if (sigGen.waveform === 'sine') {
        const omega = TWO_PI * Math.max(sigGen.frequencyHz, 1e-3);
        const acNodes = this.solveAcNodes(
          omega,
          this.netlist.sigGenOutNode !== null
            ? [{ nodePos: this.netlist.sigGenOutNode, rOut: sigGenROut, reV: 0, imV: -vPeak }]
            : [],
          bufInfo,
          probeLoads,
        );
        for (let k = 0; k < MULTIMETER_SNAPSHOT_LEN; k++) {
          const phase = omega * k * dtSnap + this.thetaC;
          const cp = Math.cos(phase);
          const sp = Math.sin(phase);
          for (let node = 1; node <= n; node++) {
            this.liveNodeSnapshots[node][k] =
              dcNodes.re[node] + (acNodes.re[node] * cp - acNodes.im[node] * sp);
          }
        }
      } else {
        const omegaC = TWO_PI * Math.max(sigGen.frequencyHz, 1);
        const omegaM = TWO_PI * Math.max(sigGen.amModFreqHz, 0.1);
        const omegaLow = Math.max(Math.abs(omegaC - omegaM), 1e-3);
        const omegaHigh = omegaC + omegaM;
        const mInd = Math.min(1, Math.max(0, sigGen.amModIndex));
        const sbAmp = 0.5 * mInd * vPeak;

        const carrierNodes = this.solveAcNodes(
          omegaC,
          this.netlist.sigGenOutNode !== null
            ? [{ nodePos: this.netlist.sigGenOutNode, rOut: sigGenROut, reV: 0, imV: -vPeak }]
            : [],
          bufInfo,
          probeLoads,
        );
        const lowNodes = this.solveAcNodes(
          omegaLow,
          this.netlist.sigGenOutNode !== null
            ? [{ nodePos: this.netlist.sigGenOutNode, rOut: sigGenROut, reV: sbAmp, imV: 0 }]
            : [],
          bufInfo,
          probeLoads,
        );
        const highNodes = this.solveAcNodes(
          omegaHigh,
          this.netlist.sigGenOutNode !== null
            ? [{ nodePos: this.netlist.sigGenOutNode, rOut: sigGenROut, reV: -sbAmp, imV: 0 }]
            : [],
          bufInfo,
          probeLoads,
        );

        for (let k = 0; k < MULTIMETER_SNAPSHOT_LEN; k++) {
          const t = k * dtSnap;
          const pc = omegaC * t + this.thetaC;
          const pm = omegaM * t + this.thetaMod;
          const pl = pc - pm;
          const ph = pc + pm;
          const cc = Math.cos(pc);
          const sc = Math.sin(pc);
          const cl = Math.cos(pl);
          const sl = Math.sin(pl);
          const ch = Math.cos(ph);
          const sh = Math.sin(ph);
          for (let node = 1; node <= n; node++) {
            this.liveNodeSnapshots[node][k] =
              dcNodes.re[node] +
              (carrierNodes.re[node] * cc - carrierNodes.im[node] * sc) +
              (lowNodes.re[node] * cl - lowNodes.im[node] * sl) +
              (highNodes.re[node] * ch - highNodes.im[node] * sh);
          }
        }
      }
      return;
    }

    const stride = SAMPLES_PER_CHANNEL / MULTIMETER_SNAPSHOT_LEN;
    for (let node = 1; node <= n; node++) {
      const series = nodalSeries[node];
      if (!series) continue;
      for (let k = 0; k < MULTIMETER_SNAPSHOT_LEN; k++) {
        const idx = Math.min(series.length - 1, extractStartIdx + k * stride);
        this.liveNodeSnapshots[node][k] = series[idx] ?? 0;
      }
    }
  }

  private recomputeMath(scope: OscilloscopeConfig): void {
    const N = SAMPLES_PER_CHANNEL;
    if (scope.mathOp === 'CH1_PLUS_CH2') {
      for (let i = 0; i < N; i++) {
        this.mathView[i] = this.ch1View[i] + this.ch2View[i];
      }
    } else if (scope.mathOp === 'CH1_MINUS_CH2') {
      for (let i = 0; i < N; i++) {
        this.mathView[i] = this.ch1View[i] - this.ch2View[i];
      }
    } else {
      this.mathView.fill(0);
    }
  }

  private computeMeasurementsAndFft(
    scope: OscilloscopeConfig,
    dtDisp: number,
    sampleRateHz: number,
  ): {
    measurements: [
      ChannelMeasurements,
      ChannelMeasurements,
      ChannelMeasurements,
      ChannelMeasurements,
    ];
    fftPeaks: FftPeak[];
  } {
    const chViews = [this.ch1View, this.ch2View, this.ch3View, this.ch4View];
    const empty: ChannelMeasurements = {
      vMax: null,
      vMin: null,
      vpp: null,
      vRms: null,
      frequencyHz: null,
      periodSec: null,
    };
    const measurements: [
      ChannelMeasurements,
      ChannelMeasurements,
      ChannelMeasurements,
      ChannelMeasurements,
    ] = [{ ...empty }, { ...empty }, { ...empty }, { ...empty }];

    for (let ch = 0; ch < 4; ch++) {
      if (scope.channels[ch].enabled) {
        measurements[ch] = measureChannel(chViews[ch], dtDisp);
      }
    }

    let fftPeaks: FftPeak[] = [];
    if (scope.mathOp === 'FFT') {
      const src = chViews[Math.min(Math.max(scope.fftSource, 0), 3)];
      fftPeaks = this.fftAnalyzer.computeSpectrum(src, sampleRateHz, scope.fftScale, this.fftView);
    } else {
      this.fftView.fill(0);
    }

    return { measurements, fftPeaks };
  }

  private measureDcResistance(nodeA: number, nodeB: number): number | null {
    if (nodeA === nodeB) return 0;
    const n = this.netlist.numNodes + 1;
    const a = nodeA + 1;
    const b = nodeB + 1;
    const mat = new Float64Array(n * n);
    const rhs = new Float64Array(n);

    for (const c of this.netlist.components) {
      if (c.kind === 'resistor') {
        addRealTwoTerminal(n, mat, c.nodeA + 1, c.nodeB + 1, 1 / Math.max(c.value, 1e-6));
      } else if (c.kind === 'inductor') {
        addRealTwoTerminal(
          n,
          mat,
          c.nodeA + 1,
          c.nodeB + 1,
          1 / Math.max(c.seriesResistance, 1e-4),
        );
      }
    }
    addRealStamp(n, mat, b, b, 1e12);
    for (let node = 1; node <= n; node++) addRealStamp(n, mat, node, node, 1e-12);
    rhs[a - 1] += 1.0;

    const nodal = solveRealSystem(n, mat, rhs);
    const rEq = nodal[a] - nodal[b];
    if (!Number.isFinite(rEq) || rEq > 1e8) return null;
    return Math.max(rEq, 0);
  }

  private measureAcImpedance(
    nodeA: number,
    nodeB: number,
    freqHz: number,
  ): { re: number; im: number } | null {
    if (nodeA === nodeB) return { re: 0, im: 0 };
    const n = this.netlist.numNodes + 1;
    const a = nodeA + 1;
    const b = nodeB + 1;
    const omega = TWO_PI * freqHz;
    const reMat = new Float64Array(n * n);
    const imMat = new Float64Array(n * n);
    const reRhs = new Float64Array(n);
    const imRhs = new Float64Array(n);

    for (const c of this.netlist.components) {
      if (c.kind === 'resistor') {
        addComplexTwoTerminal(n, reMat, imMat, c.nodeA + 1, c.nodeB + 1, 1 / Math.max(c.value, 1e-6), 0);
      } else if (c.kind === 'capacitor') {
        addComplexTwoTerminal(
          n,
          reMat,
          imMat,
          c.nodeA + 1,
          c.nodeB + 1,
          0,
          omega * Math.max(c.value, 1e-15),
        );
      } else {
        const rL = Math.max(c.seriesResistance, 1e-4);
        const xL = omega * Math.max(c.value, 1e-12);
        const den = rL * rL + xL * xL;
        addComplexTwoTerminal(n, reMat, imMat, c.nodeA + 1, c.nodeB + 1, rL / den, -xL / den);
      }
    }

    addComplexStamp(n, reMat, imMat, b, b, 1e12, 0);
    for (let node = 1; node <= n; node++) addComplexStamp(n, reMat, imMat, node, node, 1e-12, 0);
    reRhs[a - 1] += 1.0;

    const nodal = solveComplexSystem(n, reMat, imMat, reRhs, imRhs);
    const reZ = nodal.re[a] - nodal.re[b];
    const imZ = nodal.im[a] - nodal.im[b];
    if (!Number.isFinite(reZ) || !Number.isFinite(imZ) || Math.hypot(reZ, imZ) > 1e8) {
      return null;
    }
    return { re: reZ, im: imZ };
  }

  private buildFrameView(
    fftSpanHz: number,
    fftPeaks: FftPeak[],
    triggerStatus: 'TD' | 'AUTO' | 'WAIT' | 'STOP',
    measurements: [
      ChannelMeasurements,
      ChannelMeasurements,
      ChannelMeasurements,
      ChannelMeasurements,
    ],
    psuActualVolts: number,
    psuActualAmps: number,
    psuMode: 'OFF' | 'CV' | 'CC',
    bufferPowerLedOn: boolean,
    warnings: DiagnosticWarning[],
  ): OscilloscopeFrameView {
    return {
      samplesPerChannel: SAMPLES_PER_CHANNEL,
      ch1: this.ch1View,
      ch2: this.ch2View,
      ch3: this.ch3View,
      ch4: this.ch4View,
      math: this.mathView,
      fftBins: this.fftView,
      fftSpanHz,
      fftPeaks,
      triggerStatus,
      measurements,
      psuActualVolts,
      psuActualAmps,
      psuMode,
      bufferPowerLedOn,
      warnings,
    };
  }
}

function formatResistance(ohms: number): [string, string] {
  if (!Number.isFinite(ohms) || ohms > 40e6) return ['OL', ''];
  if (ohms >= 1e6) return [(ohms / 1e6).toFixed(3), 'MΩ'];
  if (ohms >= 1e3) return [(ohms / 1e3).toFixed(3), 'kΩ'];
  return [ohms.toFixed(2), 'Ω'];
}

function formatCapacitance(farads: number): [string, string] {
  if (!Number.isFinite(farads) || farads < 1e-12) return ['0.00', 'nF'];
  if (farads >= 1e-3) return [(farads * 1e3).toFixed(3), 'mF'];
  if (farads >= 1e-6) return [(farads * 1e6).toFixed(3), 'µF'];
  return [(farads * 1e9).toFixed(2), 'nF'];
}

function formatInductance(henries: number): [string, string] {
  if (!Number.isFinite(henries) || henries < 1e-8) return ['0.0', 'µH'];
  if (henries >= 1) return [henries.toFixed(3), 'H'];
  if (henries >= 1e-3) return [(henries * 1e3).toFixed(3), 'mH'];
  return [(henries * 1e6).toFixed(1), 'µH'];
}

function formatVoltage(volts: number): [string, string] {
  if (Math.abs(volts) < 1) return [(volts * 1e3).toFixed(1), 'mV'];
  return [volts.toFixed(3), 'V'];
}
