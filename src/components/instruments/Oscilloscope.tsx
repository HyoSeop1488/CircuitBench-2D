import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  type ScopeActiveMenu,
  useWorkbenchStore,
} from '../../store/workbenchStore';
import {
  type CouplingMode,
  type MathOperation,
  type OscilloscopeConfig,
  type OscilloscopeFrameView,
  TIME_PER_DIV_STEPS,
  VOLTS_PER_DIV_STEPS,
} from '../../wasm/engineBridge';
import { RotaryKnob } from '../controls/RotaryKnob';
import {
  autoAlignZeroCrossings,
  clampDiv,
  computeCursorMetrics,
  type CursorSnapMode,
  formatFreqShort,
  formatTimeShort,
  formatVoltsShort,
  SCOPE_DIVS_X,
  snapCursorDiv,
} from './scopeCursorMath';

const CANVAS_W = 472;
const CANVAS_H = 244;

const CH_COLORS = ['#FACC15', '#22D3EE', '#E879F9', '#3B82F6'] as const;
const MATH_COLOR = '#C084FC';
const TRIG_COLOR = '#FB923C';

function getTraceArray(frame: OscilloscopeFrameView | null, ch: 0 | 1 | 2 | 3): Float32Array {
  if (!frame) return new Float32Array(0);
  if (ch === 0) return frame.ch1;
  if (ch === 1) return frame.ch2;
  if (ch === 2) return frame.ch3;
  return frame.ch4;
}

function drawGrid(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  cols: number,
  rows: number,
): void {
  const dx = w / cols;
  const dy = h / rows;

  ctx.strokeStyle = '#1F1E28';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let c = 1; c < cols; c++) {
    const gx = Math.round(x + c * dx) + 0.5;
    ctx.moveTo(gx, y);
    ctx.lineTo(gx, y + h);
  }
  for (let r = 1; r < rows; r++) {
    const gy = Math.round(y + r * dy) + 0.5;
    ctx.moveTo(x, gy);
    ctx.lineTo(x + w, gy);
  }
  ctx.stroke();

  // Center crosshairs + 0.2-div subdivision ticks
  const cx = Math.round(x + w * 0.5) + 0.5;
  const cy = Math.round(y + h * 0.5) + 0.5;
  ctx.strokeStyle = '#2F2D3D';
  ctx.beginPath();
  ctx.moveTo(cx, y);
  ctx.lineTo(cx, y + h);
  ctx.moveTo(x, cy);
  ctx.lineTo(x + w, cy);

  const totalSubX = cols * 5;
  for (let i = 0; i <= totalSubX; i++) {
    const tx = x + (i / totalSubX) * w;
    ctx.moveTo(tx, cy - 2);
    ctx.lineTo(tx, cy + 2);
  }
  const totalSubY = rows * 5;
  for (let i = 0; i <= totalSubY; i++) {
    const ty = y + (i / totalSubY) * h;
    ctx.moveTo(cx - 2, ty);
    ctx.lineTo(cx + 2, ty);
  }
  ctx.stroke();
}

function drawWaveform(
  ctx: CanvasRenderingContext2D,
  samples: Float32Array,
  voltsPerDiv: number,
  offsetDiv: number,
  areaH: number,
  color: string,
): void {
  if (samples.length < 2) return;
  const midY = areaH * 0.5;
  const pxPerDivY = areaH / 8;
  const n = samples.length;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.75;
  ctx.lineJoin = 'round';
  ctx.shadowColor = color;
  ctx.shadowBlur = 4;
  ctx.beginPath();

  for (let i = 0; i < n; i++) {
    const px = (i / (n - 1)) * CANVAS_W;
    const divY = samples[i] / Math.max(voltsPerDiv, 1e-6) + offsetDiv;
    const py = midY - divY * pxPerDivY;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();
  ctx.restore();
}

function drawFftSpectrum(
  ctx: CanvasRenderingContext2D,
  frame: OscilloscopeFrameView,
  scope: OscilloscopeConfig,
  topY: number,
  areaH: number,
  autoZoom: boolean,
): void {
  const bins = frame.fftBins;
  const fullSpan = Math.max(frame.fftSpanHz, 1);

  let viewMaxHz = fullSpan;
  if (autoZoom && frame.fftPeaks.length > 0) {
    const highestPeakHz = frame.fftPeaks.reduce((m, p) => Math.max(m, p.frequencyHz), 0);
    const zoomed = Math.max(highestPeakHz * 1.45, 5_000);
    if (zoomed < fullSpan * 0.72) {
      viewMaxHz = zoomed;
    }
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, topY, CANVAS_W, areaH);
  ctx.clip();

  ctx.fillStyle = '#08080B';
  ctx.fillRect(0, topY, CANVAS_W, areaH);
  drawGrid(ctx, 0, topY, CANVAS_W, areaH, 10, 4);

  const isDb = scope.fftScale === 'dBV';
  const dbMin = -80;
  const dbMax = 20;

  let maxVrms = 1.0;
  if (!isDb) {
    let peakV = 0.01;
    const maxBinIdx = Math.min(bins.length - 1, Math.ceil((viewMaxHz / fullSpan) * bins.length));
    for (let b = 0; b <= maxBinIdx; b++) {
      if (bins[b] > peakV) peakV = bins[b];
    }
    maxVrms = Math.max(peakV * 1.15, 0.1);
  }

  const valToY = (mag: number): number => {
    const norm = isDb
      ? Math.max(0, Math.min(1, (mag - dbMin) / (dbMax - dbMin)))
      : Math.max(0, Math.min(1, mag / maxVrms));
    return topY + areaH - 6 - norm * (areaH - 14);
  };

  // Horizontal peak-preserving downsampling across pixel columns so thin tones stay crisp
  ctx.beginPath();
  ctx.moveTo(0, topY + areaH);
  const pathPts: Array<[number, number]> = [];
  for (let px = 0; px < CANVAS_W; px++) {
    const f0 = (px / CANVAS_W) * viewMaxHz;
    const f1 = ((px + 1) / CANVAS_W) * viewMaxHz;
    const b0 = Math.max(0, Math.min(bins.length - 1, Math.floor((f0 / fullSpan) * bins.length)));
    const b1 = Math.max(b0, Math.min(bins.length - 1, Math.ceil((f1 / fullSpan) * bins.length)));
    let colVal = isDb ? dbMin : 0;
    for (let b = b0; b <= b1; b++) {
      if (bins[b] > colVal) colVal = bins[b];
    }
    const py = valToY(colVal);
    pathPts.push([px, py]);
    ctx.lineTo(px, py);
  }
  ctx.lineTo(CANVAS_W, topY + areaH);
  ctx.closePath();
  ctx.fillStyle = 'rgba(192, 132, 252, 0.16)';
  ctx.fill();

  ctx.strokeStyle = MATH_COLOR;
  ctx.lineWidth = 1.5;
  ctx.shadowColor = MATH_COLOR;
  ctx.shadowBlur = 4;
  ctx.beginPath();
  for (let i = 0; i < pathPts.length; i++) {
    const [px, py] = pathPts[i];
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();
  ctx.shadowBlur = 0;

  // Annotated spectral peaks (f1, f2, f3)
  ctx.font = '600 9px "JetBrains Mono", monospace';
  for (const pk of frame.fftPeaks) {
    if (pk.frequencyHz > viewMaxHz) continue;
    const px = (pk.frequencyHz / viewMaxHz) * CANVAS_W;
    const py = valToY(pk.magnitude);
    ctx.fillStyle = '#FACC15';
    ctx.beginPath();
    ctx.arc(px, py, 3, 0, Math.PI * 2);
    ctx.fill();

    const text = `${pk.label} ${formatFreqShort(pk.frequencyHz)}`;
    const tw = ctx.measureText(text).width + 8;
    const bx = Math.max(2, Math.min(CANVAS_W - tw - 2, px - tw * 0.5));
    const by = Math.max(topY + 3, py - 18);
    ctx.fillStyle = 'rgba(24, 24, 27, 0.88)';
    ctx.strokeStyle = '#5E5B78';
    ctx.lineWidth = 1;
    ctx.fillRect(bx, by, tw, 13);
    ctx.strokeRect(bx, by, tw, 13);
    ctx.fillStyle = '#F4F4F6';
    ctx.fillText(text, bx + 4, by + 9.5);
  }

  // Axis range hints
  ctx.fillStyle = '#71717A';
  ctx.font = '500 8.5px "JetBrains Mono", monospace';
  ctx.fillText('0 Hz', 4, topY + areaH - 3);
  ctx.fillText(formatFreqShort(viewMaxHz * 0.5), CANVAS_W * 0.46, topY + areaH - 3);
  ctx.fillText(formatFreqShort(viewMaxHz), CANVAS_W - 56, topY + areaH - 3);
  ctx.fillText(
    isDb ? 'CH' + (scope.fftSource + 1) + ' dBV' : 'CH' + (scope.fftSource + 1) + ' Vrms',
    4,
    topY + 11,
  );
  ctx.restore();
}

export const Oscilloscope: React.FC<{ instanceId: string }> = () => {
  const scope = useWorkbenchStore((s) => s.scope);
  const latestFrame = useWorkbenchStore((s) => s.latestFrame);
  const scopeActiveMenu = useWorkbenchStore((s) => s.scopeActiveMenu);
  const scopeSelectedChannel = useWorkbenchStore((s) => s.scopeSelectedChannel);
  const scopeMeasureChannel = useWorkbenchStore((s) => s.scopeMeasureChannel);
  const scopeFftFullscreen = useWorkbenchStore((s) => s.scopeFftFullscreen);
  const scopeCursors = useWorkbenchStore((s) => s.scopeCursors);

  const updateScope = useWorkbenchStore((s) => s.updateScope);
  const updateScopeChannel = useWorkbenchStore((s) => s.updateScopeChannel);
  const runScopeAutoset = useWorkbenchStore((s) => s.runScopeAutoset);
  const setScopeActiveMenu = useWorkbenchStore((s) => s.setScopeActiveMenu);
  const setScopeSelectedChannel = useWorkbenchStore((s) => s.setScopeSelectedChannel);
  const setScopeMeasureChannel = useWorkbenchStore((s) => s.setScopeMeasureChannel);
  const setScopeFftFullscreen = useWorkbenchStore((s) => s.setScopeFftFullscreen);
  const updateScopeCursors = useWorkbenchStore((s) => s.updateScopeCursors);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const [fftAutoZoom, setFftAutoZoom] = useState(true);
  const draggingCursorRef = useRef<1 | 2 | null>(null);

  // 60 FPS canvas render loop reading latest zero-copy Float32Array views
  useEffect(() => {
    let rafId = 0;

    const renderFrame = () => {
      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = window.devicePixelRatio || 1;
        const targetW = Math.round(CANVAS_W * dpr);
        const targetH = Math.round(CANVAS_H * dpr);
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          const st = useWorkbenchStore.getState();
          const f = st.latestFrame;
          const sc = st.scope;
          const cursors = st.scopeCursors;
          const fftFull = st.scopeFftFullscreen;

          ctx.fillStyle = '#0B0B0E';
          ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

          const isFft = sc.mathOp === 'FFT';
          const timeH = isFft ? (fftFull ? 0 : Math.round(CANVAS_H * 0.52)) : CANVAS_H;

          if (timeH > 0) {
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, 0, CANVAS_W, timeH);
            ctx.clip();

            drawGrid(ctx, 0, 0, CANVAS_W, timeH, 12, 8);

            const midY = timeH * 0.5;
            const pxPerDivY = timeH / 8;

            if (f) {
              const chArr = [f.ch1, f.ch2, f.ch3, f.ch4];
              for (let ch = 0; ch < 4; ch++) {
                const cfg = sc.channels[ch];
                if (!cfg.enabled) continue;
                drawWaveform(ctx, chArr[ch], cfg.voltsPerDiv, cfg.verticalOffsetDiv, timeH, CH_COLORS[ch]);
              }
              if (sc.mathOp === 'CH1_PLUS_CH2' || sc.mathOp === 'CH1_MINUS_CH2') {
                drawWaveform(
                  ctx,
                  f.math,
                  sc.mathVoltsPerDiv,
                  sc.mathOffsetDiv,
                  timeH,
                  MATH_COLOR,
                );
              }
            }

            // Left-gutter zero-ground flags 1▶..4▶
            ctx.font = '700 8.5px "JetBrains Mono", monospace';
            for (let ch = 0; ch < 4; ch++) {
              const cfg = sc.channels[ch];
              if (!cfg.enabled) continue;
              const yGnd = Math.max(8, Math.min(timeH - 8, midY - cfg.verticalOffsetDiv * pxPerDivY));
              ctx.fillStyle = CH_COLORS[ch];
              ctx.fillText(`${ch + 1}▶`, 2, yGnd + 3);
            }

            // Trigger level horizontal dashed line + right-gutter ◀T + top ▼
            const trigChCfg = sc.channels[sc.triggerSource];
            const yTrig = Math.max(
              6,
              Math.min(
                timeH - 6,
                midY -
                  (sc.triggerLevelVolts / Math.max(trigChCfg.voltsPerDiv, 1e-6) +
                    trigChCfg.verticalOffsetDiv) *
                    pxPerDivY,
              ),
            );
            ctx.save();
            ctx.strokeStyle = 'rgba(251, 146, 60, 0.45)';
            ctx.lineWidth = 1;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo(0, yTrig);
            ctx.lineTo(CANVAS_W - 14, yTrig);
            ctx.stroke();
            ctx.restore();

            ctx.fillStyle = TRIG_COLOR;
            ctx.fillText('◀T', CANVAS_W - 16, yTrig + 3);

            const xTrig = Math.max(
              6,
              Math.min(
                CANVAS_W - 6,
                CANVAS_W * 0.5 + (sc.horizontalOffsetSec / Math.max(sc.timePerDiv, 1e-9)) * (CANVAS_W / 12),
              ),
            );
            ctx.beginPath();
            ctx.moveTo(xTrig - 4, 0);
            ctx.lineTo(xTrig + 4, 0);
            ctx.lineTo(xTrig, 6);
            ctx.closePath();
            ctx.fill();

            ctx.restore();
          }

          if (isFft && f) {
            const fftTop = fftFull ? 0 : timeH + 1;
            if (!fftFull) {
              ctx.fillStyle = '#363445';
              ctx.fillRect(0, timeH, CANVAS_W, 1);
            }
            drawFftSpectrum(ctx, f, sc, fftTop, CANVAS_H - fftTop, fftAutoZoom);
          }

          // Vertical Time Cursors (C1, C2)
          if (cursors.enabled && timeH > 0) {
            const x1 = (cursors.c1Div / SCOPE_DIVS_X) * CANVAS_W;
            const x2 = (cursors.c2Div / SCOPE_DIVS_X) * CANVAS_W;

            ctx.save();
            ctx.setLineDash([4, 3]);
            ctx.lineWidth = 1.2;

            ctx.strokeStyle = '#F4F4F6';
            ctx.beginPath();
            ctx.moveTo(x1, 0);
            ctx.lineTo(x1, timeH);
            ctx.stroke();

            ctx.strokeStyle = '#22D3EE';
            ctx.beginPath();
            ctx.moveTo(x2, 0);
            ctx.lineTo(x2, timeH);
            ctx.stroke();
            ctx.restore();
          }
        }
      }
      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [fftAutoZoom]);

  const selChCfg = scope.channels[scopeSelectedChannel];
  const trigStatus = latestFrame?.triggerStatus ?? 'AUTO';
  const measData = latestFrame?.measurements[scopeMeasureChannel];

  const cursorMetrics = useMemo(() => {
    if (!scopeCursors.enabled) return null;
    const tA = getTraceArray(latestFrame, scopeCursors.sourceA);
    const tB = getTraceArray(latestFrame, scopeCursors.sourceB);
    const freqHz =
      latestFrame?.measurements[scopeCursors.sourceA].frequencyHz ??
      latestFrame?.measurements[scopeCursors.sourceB].frequencyHz ??
      null;
    return computeCursorMetrics(
      scopeCursors.c1Div,
      scopeCursors.c2Div,
      scope.timePerDiv,
      scope.horizontalOffsetSec,
      tA,
      tB,
      freqHz,
    );
  }, [scopeCursors, latestFrame, scope.timePerDiv, scope.horizontalOffsetSec]);

  const snapTrigger50Pct = () => {
    const t = getTraceArray(useWorkbenchStore.getState().latestFrame, scope.triggerSource);
    if (t.length === 0) {
      updateScope({ triggerLevelVolts: 0 });
      return;
    }
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < t.length; i++) {
      if (t[i] < min) min = t[i];
      if (t[i] > max) max = t[i];
    }
    updateScope({ triggerLevelVolts: Number((0.5 * (min + max)).toFixed(3)) });
  };

  const updateCursorFromClientX = (which: 1 | 2, clientX: number, disableSnap: boolean) => {
    const rect = overlayRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const rawDiv = clampDiv(((clientX - rect.left) / rect.width) * SCOPE_DIVS_X);
    const frame = useWorkbenchStore.getState().latestFrame;
    const trace = getTraceArray(
      frame,
      which === 1 ? scopeCursors.sourceA : scopeCursors.sourceB,
    );
    const mode: CursorSnapMode = disableSnap ? 'off' : scopeCursors.snapMode;
    const snapped = snapCursorDiv(trace, rawDiv, mode);
    updateScopeCursors(which === 1 ? { c1Div: snapped } : { c2Div: snapped });
  };

  const softkeys = useMemo((): Array<{
    label: string;
    value: string;
    active?: boolean;
    onClick: () => void;
  }> => {
    if (
      scopeActiveMenu === 'CH1' ||
      scopeActiveMenu === 'CH2' ||
      scopeActiveMenu === 'CH3' ||
      scopeActiveMenu === 'CH4'
    ) {
      const ch = Number(scopeActiveMenu[2]) - 1 as 0 | 1 | 2 | 3;
      const cfg = scope.channels[ch];
      const couplings: CouplingMode[] = ['DC', 'AC', 'GND'];
      return [
        {
          label: 'Display',
          value: cfg.enabled ? 'ON' : 'OFF',
          active: cfg.enabled,
          onClick: () => updateScopeChannel(ch, { enabled: !cfg.enabled }),
        },
        {
          label: 'Coupling',
          value: cfg.coupling,
          onClick: () => {
            const idx = couplings.indexOf(cfg.coupling);
            updateScopeChannel(ch, { coupling: couplings[(idx + 1) % 3] });
          },
        },
        {
          label: 'Probe',
          value: `${cfg.probeAttenuation}X`,
          onClick: () =>
            updateScopeChannel(ch, { probeAttenuation: cfg.probeAttenuation === 1 ? 10 : 1 }),
        },
        {
          label: 'Invert',
          value: cfg.inverted ? 'ON' : 'OFF',
          active: cfg.inverted,
          onClick: () => updateScopeChannel(ch, { inverted: !cfg.inverted }),
        },
        {
          label: 'Trigger',
          value: scope.triggerSource === ch ? 'ACTIVE' : `Set CH${ch + 1}`,
          active: scope.triggerSource === ch,
          onClick: () => updateScope({ triggerSource: ch }),
        },
      ];
    }

    if (scopeActiveMenu === 'MEASURE') {
      return [
        {
          label: 'Source',
          value: `CH${scopeMeasureChannel + 1}`,
          active: true,
          onClick: () =>
            setScopeMeasureChannel(((scopeMeasureChannel + 1) % 4) as 0 | 1 | 2 | 3),
        },
        {
          label: 'Vpp',
          value: formatVoltsShort(measData?.vpp ?? null),
          onClick: () => setScopeMeasureChannel(((scopeMeasureChannel + 1) % 4) as 0 | 1 | 2 | 3),
        },
        {
          label: 'Vrms',
          value: formatVoltsShort(measData?.vRms ?? null),
          onClick: () => {},
        },
        {
          label: 'Freq',
          value: formatFreqShort(measData?.frequencyHz ?? null),
          onClick: () => {},
        },
        {
          label: 'AutoSet',
          value: 'RUN',
          onClick: runScopeAutoset,
        },
      ];
    }

    if (scopeActiveMenu === 'CURSOR') {
      const snaps: CursorSnapMode[] = ['zero-crossing', 'peak', 'off'];
      return [
        {
          label: 'Cursors',
          value: scopeCursors.enabled ? 'ON' : 'OFF',
          active: scopeCursors.enabled,
          onClick: () => updateScopeCursors({ enabled: !scopeCursors.enabled }),
        },
        {
          label: 'C1 Src',
          value: `CH${scopeCursors.sourceA + 1}`,
          onClick: () =>
            updateScopeCursors({ sourceA: ((scopeCursors.sourceA + 1) % 4) as 0 | 1 | 2 | 3 }),
        },
        {
          label: 'C2 Src',
          value: `CH${scopeCursors.sourceB + 1}`,
          onClick: () =>
            updateScopeCursors({ sourceB: ((scopeCursors.sourceB + 1) % 4) as 0 | 1 | 2 | 3 }),
        },
        {
          label: 'Snap',
          value:
            scopeCursors.snapMode === 'zero-crossing'
              ? 'Zero'
              : scopeCursors.snapMode === 'peak'
                ? 'Peak'
                : 'Off',
          onClick: () => {
            const next = snaps[(snaps.indexOf(scopeCursors.snapMode) + 1) % snaps.length];
            updateScopeCursors({ snapMode: next });
          },
        },
        {
          label: 'Auto 0-X',
          value: 'ALIGN',
          onClick: () => {
            const f = useWorkbenchStore.getState().latestFrame;
            const aligned = autoAlignZeroCrossings(
              getTraceArray(f, scopeCursors.sourceA),
              getTraceArray(f, scopeCursors.sourceB),
            );
            updateScopeCursors({ enabled: true, c1Div: aligned.c1Div, c2Div: aligned.c2Div });
          },
        },
      ];
    }

    if (scopeActiveMenu === 'MATH') {
      const toggleMath = (op: MathOperation) =>
        updateScope({ mathOp: scope.mathOp === op ? 'OFF' : op });
      return [
        {
          label: 'CH1+CH2',
          value: scope.mathOp === 'CH1_PLUS_CH2' ? 'ON' : 'OFF',
          active: scope.mathOp === 'CH1_PLUS_CH2',
          onClick: () => toggleMath('CH1_PLUS_CH2'),
        },
        {
          label: 'CH1-CH2',
          value: scope.mathOp === 'CH1_MINUS_CH2' ? 'ON' : 'OFF',
          active: scope.mathOp === 'CH1_MINUS_CH2',
          onClick: () => toggleMath('CH1_MINUS_CH2'),
        },
        {
          label: 'FFT',
          value: scope.mathOp === 'FFT' ? 'ON' : 'OFF',
          active: scope.mathOp === 'FFT',
          onClick: () => toggleMath('FFT'),
        },
        {
          label: 'FFT Src',
          value: `CH${scope.fftSource + 1}`,
          onClick: () => updateScope({ fftSource: ((scope.fftSource + 1) % 4) as 0 | 1 | 2 | 3 }),
        },
        {
          label: 'Unit',
          value: scope.fftScale,
          active: scope.mathOp === 'FFT',
          onClick: () =>
            updateScope({ fftScale: scope.fftScale === 'dBV' ? 'Vrms' : 'dBV' }),
        },
      ];
    }

    // TRIGGER menu
    return [
      {
        label: 'Source',
        value: `CH${scope.triggerSource + 1}`,
        active: true,
        onClick: () =>
          updateScope({ triggerSource: ((scope.triggerSource + 1) % 4) as 0 | 1 | 2 | 3 }),
      },
      {
        label: 'Slope',
        value: scope.triggerSlope === 'rising' ? 'Rising ↑' : 'Falling ↓',
        onClick: () =>
          updateScope({ triggerSlope: scope.triggerSlope === 'rising' ? 'falling' : 'rising' }),
      },
      {
        label: 'Sweep',
        value: scope.triggerMode.toUpperCase(),
        onClick: () =>
          updateScope({ triggerMode: scope.triggerMode === 'auto' ? 'normal' : 'auto' }),
      },
      {
        label: 'Level',
        value: '50%Mid',
        onClick: snapTrigger50Pct,
      },
      {
        label: 'Single',
        value: 'ARM',
        active: scope.acquisition === 'SINGLE_WAIT',
        onClick: () => updateScope({ acquisition: 'SINGLE_WAIT' }),
      },
    ];
  }, [
    scopeActiveMenu,
    scope,
    scopeMeasureChannel,
    measData,
    scopeCursors,
    updateScope,
    updateScopeChannel,
    setScopeMeasureChannel,
    runScopeAutoset,
    updateScopeCursors,
  ]);

  const gndWarning = latestFrame?.warnings.find(
    (w) => w.code === 'COMMON_GROUND_SHORT' || w.code === 'FLOATING_GROUND',
  );

  return (
    <div className="relative flex h-[calc(100%-30px)] flex-col justify-between select-none">
      {/* Main Display + Softkeys + Front Controls */}
      <div className="flex h-[346px] gap-2 p-2 pb-1">
        {/* DS1054Z Screen Well */}
        <div className="flex w-[476px] shrink-0 flex-col justify-between overflow-hidden rounded-control border border-structural bg-screen">
          {/* Top Status HUD */}
          <div className="flex h-[22px] items-center justify-between border-b border-subtle/60 px-2 text-[10px]">
            <div className="flex items-center gap-2">
              <span
                className={`font-mono-tabular rounded px-1.5 py-0.5 text-[9px] font-bold ${
                  trigStatus === 'TD'
                    ? 'bg-status-nominal/20 text-status-nominal'
                    : trigStatus === 'STOP'
                      ? 'bg-status-danger/20 text-status-danger'
                      : trigStatus === 'WAIT'
                        ? 'bg-status-warning/20 text-status-warning'
                        : 'bg-accent/30 text-scope-ch2'
                }`}
              >
                {trigStatus}
              </span>
              <span className="font-mono-tabular text-textSecondary">
                H: {formatTimeShort(scope.timePerDiv)}/div
              </span>
              <span className="font-mono-tabular text-scope-trigger">
                T: CH{scope.triggerSource + 1} {scope.triggerSlope === 'rising' ? '↑' : '↓'}{' '}
                {scope.triggerLevelVolts.toFixed(2)}V
              </span>
            </div>

            {scope.mathOp === 'FFT' && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => setScopeFftFullscreen(!scopeFftFullscreen)}
                  className="rounded border border-subtle bg-bezel px-1.5 py-0.5 text-[8.5px] font-semibold text-scope-math hover:border-accent-hover"
                >
                  {scopeFftFullscreen ? 'Split' : 'Full'}
                </button>
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => setFftAutoZoom((z) => !z)}
                  className="rounded border border-subtle bg-bezel px-1.5 py-0.5 text-[8.5px] font-semibold text-textSecondary hover:text-textPrimary"
                >
                  {fftAutoZoom ? 'PeakZoom' : 'FullSpan'}
                </button>
              </div>
            )}
          </div>

          {/* 12x8 Phosphor Canvas + Interactive Time Cursors */}
          <div
            ref={overlayRef}
            className="relative mx-auto"
            style={{ width: CANVAS_W, height: CANVAS_H }}
            onPointerDown={(e) => {
              if (!scopeCursors.enabled) return;
              e.stopPropagation();
              const rect = overlayRef.current?.getBoundingClientRect();
              if (!rect) return;
              const div = clampDiv(((e.clientX - rect.left) / rect.width) * SCOPE_DIVS_X);
              const which: 1 | 2 =
                draggingCursorRef.current ??
                (Math.abs(div - scopeCursors.c1Div) <= Math.abs(div - scopeCursors.c2Div) ? 1 : 2);
              draggingCursorRef.current = which;
              e.currentTarget.setPointerCapture(e.pointerId);
              updateCursorFromClientX(which, e.clientX, e.altKey);
            }}
            onPointerMove={(e) => {
              if (!draggingCursorRef.current) return;
              e.stopPropagation();
              updateCursorFromClientX(draggingCursorRef.current, e.clientX, e.altKey);
            }}
            onPointerUp={(e) => {
              if (draggingCursorRef.current) {
                e.stopPropagation();
                draggingCursorRef.current = null;
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                }
              }
            }}
          >
            <canvas
              ref={canvasRef}
              style={{ width: CANVAS_W, height: CANVAS_H }}
              className="block"
            />

            {/* Draggable C1 & C2 top pill handles */}
            {scopeCursors.enabled && !(scope.mathOp === 'FFT' && scopeFftFullscreen) && (
              <>
                <div
                  style={{ left: `${(scopeCursors.c1Div / SCOPE_DIVS_X) * 100}%` }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    draggingCursorRef.current = 1;
                    overlayRef.current?.setPointerCapture(e.pointerId);
                  }}
                  className="font-mono-tabular absolute top-1 -translate-x-1/2 cursor-ew-resize rounded bg-[#F4F4F6] px-1 py-0.5 text-[8.5px] font-bold text-[#0B0B0E] shadow"
                >
                  C1
                </div>
                <div
                  style={{ left: `${(scopeCursors.c2Div / SCOPE_DIVS_X) * 100}%` }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    draggingCursorRef.current = 2;
                    overlayRef.current?.setPointerCapture(e.pointerId);
                  }}
                  className="font-mono-tabular absolute top-1 -translate-x-1/2 cursor-ew-resize rounded bg-scope-ch2 px-1 py-0.5 text-[8.5px] font-bold text-[#0B0B0E] shadow"
                >
                  C2
                </div>
              </>
            )}
          </div>

          {/* Bottom Channel Pills + Measure / Cursor / Warning Telemetry */}
          <div className="flex flex-col gap-0.5 border-t border-subtle/60 px-2 py-1">
            <div className="flex items-center justify-between gap-1 text-[9.5px]">
              <div className="flex items-center gap-1.5">
                {scope.channels.map((cfg, i) => (
                  <button
                    key={i}
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => setScopeSelectedChannel(i as 0 | 1 | 2 | 3)}
                    style={{
                      color: cfg.enabled ? CH_COLORS[i] : '#71717A',
                      borderColor: scopeSelectedChannel === i ? CH_COLORS[i] : '#272633',
                    }}
                    className="font-mono-tabular rounded border bg-chassis/80 px-1.5 py-0.5 font-semibold"
                  >
                    CH{i + 1} {cfg.enabled ? `${cfg.voltsPerDiv}V/${cfg.coupling}` : 'OFF'}
                    {cfg.probeAttenuation === 10 && cfg.enabled ? ' 10X' : ''}
                  </button>
                ))}
              </div>
              {scope.mathOp !== 'OFF' && (
                <span className="font-mono-tabular rounded border border-scope-math/40 bg-scope-math/10 px-1.5 py-0.5 font-semibold text-scope-math">
                  M: {scope.mathOp === 'CH1_PLUS_CH2' ? '1+2' : scope.mathOp === 'CH1_MINUS_CH2' ? '1−2' : 'FFT'}
                </span>
              )}
            </div>

            {cursorMetrics ? (
              <div className="font-mono-tabular flex items-center justify-between text-[9.5px] text-textPrimary">
                <span className="text-textSecondary">
                  C1:{formatTimeShort(cursorMetrics.t1Sec)} · C2:{formatTimeShort(cursorMetrics.t2Sec)}
                </span>
                <span>
                  Δτ:{formatTimeShort(cursorMetrics.deltaTauSec)}{' '}
                  {cursorMetrics.invDeltaTauHz ? `(${formatFreqShort(cursorMetrics.invDeltaTauHz)})` : ''}
                </span>
                <span className="flex items-center gap-1 font-semibold">
                  <span>
                    φ:{' '}
                    {cursorMetrics.phaseAbsDeg !== null
                      ? `${cursorMetrics.phaseAbsDeg.toFixed(1)}°`
                      : '----'}
                  </span>
                  {cursorMetrics.phaseRelation && (
                    <span
                      className={`rounded px-1 text-[8.5px] ${
                        cursorMetrics.phaseRelation === 'Leading'
                          ? 'bg-status-nominal/20 text-status-nominal'
                          : cursorMetrics.phaseRelation === 'Lagging'
                            ? 'bg-status-warning/20 text-status-warning'
                            : 'bg-accent/30 text-scope-ch2'
                      }`}
                    >
                      {cursorMetrics.phaseRelation}
                    </span>
                  )}
                </span>
              </div>
            ) : (
              <div className="font-mono-tabular flex items-center justify-between text-[9.5px] text-textSecondary">
                <span>
                  <strong style={{ color: CH_COLORS[scopeMeasureChannel] }}>
                    CH{scopeMeasureChannel + 1}
                  </strong>{' '}
                  Vpp:{formatVoltsShort(measData?.vpp ?? null)}
                </span>
                <span>Vrms:{formatVoltsShort(measData?.vRms ?? null)}</span>
                <span>Max:{formatVoltsShort(measData?.vMax ?? null)}</span>
                <span>f:{formatFreqShort(measData?.frequencyHz ?? null)}</span>
              </div>
            )}

            {gndWarning && (
              <div className="truncate rounded bg-status-danger/20 px-1.5 py-0.5 text-[9px] font-semibold text-status-danger">
                {gndWarning.message}
              </div>
            )}
          </div>
        </div>

        {/* Dynamic F1-F5 Softkeys */}
        <div className="flex w-[84px] shrink-0 flex-col justify-between py-0.5">
          <div className="font-mono-tabular rounded border border-structural bg-bezel py-0.5 text-center text-[9.5px] font-bold text-textPrimary">
            {scopeActiveMenu}
          </div>
          {softkeys.map((sk, idx) => (
            <button
              key={sk.label + idx}
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={sk.onClick}
              className={`flex flex-col items-start rounded-control border px-1.5 py-1 text-left transition-colors ${
                sk.active
                  ? 'border-accent-hover bg-accent/60 text-textPrimary'
                  : 'border-structural bg-bezel/80 text-textSecondary hover:border-accent-hover hover:text-textPrimary'
              }`}
            >
              <div className="flex w-full items-center justify-between text-[8px] font-semibold uppercase tracking-wide opacity-80">
                <span>F{idx + 1}</span>
                <span>{sk.label}</span>
              </div>
              <span className="font-mono-tabular w-full truncate text-[10px] font-semibold text-textPrimary">
                {sk.value}
              </span>
            </button>
          ))}
        </div>

        {/* Right Rigol Front Panel Controls */}
        <div className="flex min-w-0 flex-1 flex-col justify-between rounded-control border border-subtle bg-toolbar/50 p-1.5">
          {/* Acquisition & Menu Buttons */}
          <div className="flex flex-col gap-1">
            <div className="grid grid-cols-3 gap-1">
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={runScopeAutoset}
                className="rounded border border-accent-hover bg-accent/70 py-1 text-[9.5px] font-bold text-textPrimary hover:bg-accent"
              >
                AUTO
              </button>
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() =>
                  updateScope({
                    acquisition: scope.acquisition === 'STOP' ? 'RUN' : 'STOP',
                  })
                }
                className={`rounded border py-1 text-[9.5px] font-bold ${
                  scope.acquisition === 'STOP'
                    ? 'border-status-danger bg-status-danger/20 text-status-danger'
                    : 'border-status-nominal bg-status-nominal/20 text-status-nominal'
                }`}
              >
                {scope.acquisition === 'STOP' ? 'RUN' : 'STOP'}
              </button>
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => updateScope({ acquisition: 'SINGLE_WAIT' })}
                className={`rounded border py-1 text-[9px] font-bold ${
                  scope.acquisition === 'SINGLE_WAIT'
                    ? 'border-status-warning bg-status-warning/20 text-status-warning'
                    : 'border-structural bg-bezel text-textSecondary hover:text-textPrimary'
                }`}
              >
                SINGLE
              </button>
            </div>

            <div className="grid grid-cols-4 gap-1">
              {(
                [
                  { id: 'MEASURE', label: 'MEAS' },
                  { id: 'CURSOR', label: 'CURS' },
                  { id: 'MATH', label: 'MATH' },
                  { id: 'TRIGGER', label: 'TRIG' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => {
                    setScopeActiveMenu(m.id as ScopeActiveMenu);
                    if (m.id === 'CURSOR' && !scopeCursors.enabled) {
                      updateScopeCursors({ enabled: true });
                    }
                  }}
                  className={`rounded border py-0.5 text-[8.5px] font-bold ${
                    scopeActiveMenu === m.id
                      ? 'border-accent-hover bg-accent text-textPrimary'
                      : 'border-structural bg-bezel text-textSecondary hover:text-textPrimary'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {/* VERTICAL Channel Bar + Pos & V/Div */}
          <div className="rounded border border-subtle bg-chassis/60 p-1">
            <div className="mb-1 flex items-center justify-between gap-1">
              {([0, 1, 2, 3] as const).map((ch) => {
                const selected = scopeSelectedChannel === ch;
                const enabled = scope.channels[ch].enabled;
                return (
                  <button
                    key={ch}
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => {
                      if (!enabled) updateScopeChannel(ch, { enabled: true });
                      setScopeSelectedChannel(ch);
                    }}
                    style={{
                      borderColor: selected ? CH_COLORS[ch] : '#363445',
                      color: enabled ? CH_COLORS[ch] : '#71717A',
                    }}
                    className={`font-mono-tabular flex-1 rounded border py-0.5 text-[9px] font-bold ${
                      selected ? 'bg-bezel' : 'bg-chassis'
                    }`}
                  >
                    CH{ch + 1}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center justify-around">
              <RotaryKnob
                label="V-Pos"
                value={selChCfg.verticalOffsetDiv}
                min={-4}
                max={4}
                step={0.1}
                defaultValue={0}
                formatValue={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}d`}
                size={31}
                accentColor={CH_COLORS[scopeSelectedChannel]}
                onChange={(v) => updateScopeChannel(scopeSelectedChannel, { verticalOffsetDiv: v })}
              />
              <RotaryKnob
                label={`CH${scopeSelectedChannel + 1} V/d`}
                value={selChCfg.voltsPerDiv}
                steps={VOLTS_PER_DIV_STEPS}
                defaultValue={2}
                unit="V"
                size={31}
                accentColor={CH_COLORS[scopeSelectedChannel]}
                onChange={(v) => updateScopeChannel(scopeSelectedChannel, { voltsPerDiv: v })}
              />
            </div>
          </div>

          {/* HORIZONTAL & TRIGGER */}
          <div className="flex flex-col gap-1 rounded border border-subtle bg-chassis/60 p-1">
            <div className="grid grid-cols-3 items-end gap-0.5">
              <RotaryKnob
                label="H-Pos"
                value={scope.horizontalOffsetSec}
                min={-6 * scope.timePerDiv}
                max={6 * scope.timePerDiv}
                step={scope.timePerDiv * 0.1}
                defaultValue={0}
                formatValue={(v) => formatTimeShort(v)}
                size={29}
                onChange={(v) => updateScope({ horizontalOffsetSec: v })}
              />
              <RotaryKnob
                label="T/Div"
                value={scope.timePerDiv}
                steps={TIME_PER_DIV_STEPS}
                defaultValue={500e-6}
                unit="s"
                size={31}
                onChange={(v) => updateScope({ timePerDiv: v })}
              />
              <RotaryKnob
                label="Trig"
                value={scope.triggerLevelVolts}
                min={-20}
                max={20}
                step={0.1}
                unit="V"
                size={31}
                accentColor={TRIG_COLOR}
                onReset={snapTrigger50Pct}
                onChange={(v) => updateScope({ triggerLevelVolts: v })}
              />
            </div>

            <div className="flex gap-1">
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() =>
                  updateScope({
                    triggerSource: ((scope.triggerSource + 1) % 4) as 0 | 1 | 2 | 3,
                  })
                }
                className="font-mono-tabular flex-1 rounded border border-structural bg-bezel py-0.5 text-[8px] font-semibold text-textPrimary"
              >
                Src:CH{scope.triggerSource + 1}
              </button>
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() =>
                  updateScope({
                    triggerSlope: scope.triggerSlope === 'rising' ? 'falling' : 'rising',
                  })
                }
                className="font-mono-tabular rounded border border-structural bg-bezel px-1.5 py-0.5 text-[8px] font-bold text-scope-trigger"
              >
                {scope.triggerSlope === 'rising' ? '↑' : '↓'}
              </button>
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() =>
                  updateScope({
                    triggerMode: scope.triggerMode === 'auto' ? 'normal' : 'auto',
                  })
                }
                className="font-mono-tabular rounded border border-structural bg-bezel px-1.5 py-0.5 text-[8px] font-semibold text-textSecondary hover:text-textPrimary"
              >
                {scope.triggerMode === 'auto' ? 'AUTO' : 'NORM'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom BNC Bay & Printed Common-Ground Bus (Node 0) */}
      <div className="relative h-[54px] border-t border-subtle bg-toolbar/60">
        {/* Continuous dashed common-ground bus linking CH1-CH4 [⏚] lugs at x=132, 272, 412, 552 */}
        <svg
          className="pointer-events-none absolute inset-0"
          width={780}
          height={54}
          viewBox="0 0 780 54"
        >
          <line
            x1={132}
            y1={38}
            x2={552}
            y2={38}
            stroke="#52525B"
            strokeWidth={1.5}
            strokeDasharray="4 3"
          />
          {[132, 272, 412, 552].map((gx) => (
            <line key={gx} x1={gx} y1={32} x2={gx} y2={38} stroke="#52525B" strokeWidth={1.5} />
          ))}
        </svg>

        {([0, 1, 2, 3] as const).map((ch) => {
          const baseX = 92 + ch * 140;
          return (
            <div
              key={ch}
              style={{ left: baseX - 18, width: 78 }}
              className="pointer-events-none absolute top-1 flex items-center justify-between text-[8.5px] font-bold"
            >
              <span style={{ color: CH_COLORS[ch] }}>CH{ch + 1} BNC</span>
              <span className="text-textMuted">⏚</span>
            </div>
          );
        })}

        <div className="pointer-events-none absolute bottom-1 right-3 flex items-center gap-3 text-[8.5px] text-textMuted">
          <span className="font-mono-tabular">COMMON GND BUS (NODE 0)</span>
          <span className="rounded border border-subtle bg-chassis px-1.5 py-0.5 font-mono-tabular text-[8px] text-textSecondary">
            CAL 1kHz 3Vpp
          </span>
        </div>
      </div>
    </div>
  );
};
