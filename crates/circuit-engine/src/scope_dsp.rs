use serde::{Deserialize, Serialize};

use crate::fft::FftScaleMode;

pub const SAMPLES_PER_CHANNEL: usize = 2048;

pub const VOLTS_PER_DIV_STEPS: [f64; 11] = [
    0.02, 0.05, 0.1, 0.2, 0.5, 1.0, 2.0, 5.0, 10.0, 20.0, 50.0,
];

pub const TIME_PER_DIV_STEPS: [f64; 13] = [
    5e-6, 10e-6, 20e-6, 50e-6, 100e-6, 200e-6, 500e-6, 1e-3, 2e-3, 5e-3, 10e-3, 20e-3, 50e-3,
];

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
pub enum CouplingMode {
    DC,
    AC,
    GND,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum TriggerSlope {
    Rising,
    Falling,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum TriggerMode {
    Auto,
    Normal,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
pub enum AcquisitionState {
    RUN,
    STOP,
    #[serde(rename = "SINGLE_WAIT")]
    SingleWait,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
pub enum MathOperation {
    OFF,
    #[serde(rename = "CH1_PLUS_CH2")]
    Ch1PlusCh2,
    #[serde(rename = "CH1_MINUS_CH2")]
    Ch1MinusCh2,
    FFT,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelConfig {
    pub enabled: bool,
    pub volts_per_div: f64,
    pub vertical_offset_div: f64,
    pub coupling: CouplingMode,
    pub probe_attenuation: u8,
    pub inverted: bool,
}

impl Default for ChannelConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            volts_per_div: 2.0,
            vertical_offset_div: 0.0,
            coupling: CouplingMode::DC,
            probe_attenuation: 1,
            inverted: false,
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OscilloscopeConfig {
    pub time_per_div: f64,
    pub horizontal_offset_sec: f64,
    pub channels: [ChannelConfig; 4],
    pub trigger_source: usize,
    pub trigger_slope: TriggerSlope,
    pub trigger_level_volts: f64,
    pub trigger_mode: TriggerMode,
    pub acquisition: AcquisitionState,
    pub math_op: MathOperation,
    pub math_volts_per_div: f64,
    pub math_offset_div: f64,
    pub fft_source: usize,
    pub fft_scale: FftScaleMode,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ChannelMeasurements {
    pub v_max: Option<f64>,
    pub v_min: Option<f64>,
    pub vpp: Option<f64>,
    pub v_rms: Option<f64>,
    pub frequency_hz: Option<f64>,
    pub period_sec: Option<f64>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutosetPatch {
    pub time_per_div: f64,
    pub horizontal_offset_sec: f64,
    pub trigger_source: usize,
    pub trigger_slope: TriggerSlope,
    pub trigger_level_volts: f64,
    pub trigger_mode: TriggerMode,
    pub channels: [ChannelConfig; 4],
}

/// Applies input coupling (DC pass-through, 10 Hz integer-period-settled AC HPF, or GND clamp) and polarity inversion.
pub fn apply_coupling(
    raw: &[f64],
    dt: f64,
    coupling: CouplingMode,
    inverted: bool,
) -> Vec<f64> {
    let sign = if inverted { -1.0 } else { 1.0 };
    match coupling {
        CouplingMode::GND => vec![0.0; raw.len()],
        CouplingMode::DC => raw.iter().map(|&v| v * sign).collect(),
        CouplingMode::AC => {
            if raw.is_empty() {
                return Vec::new();
            }
            let mut v_max = f64::NEG_INFINITY;
            let mut v_min = f64::INFINITY;
            for &v in raw {
                if v > v_max {
                    v_max = v;
                }
                if v < v_min {
                    v_min = v;
                }
            }
            let vpp = v_max - v_min;
            let mid = 0.5 * (v_max + v_min);
            let hyst = 0.05 * vpp;

            let mut crossings: Vec<f64> = Vec::new();
            if vpp >= 0.005 {
                let mut armed = false;
                for i in 1..raw.len() {
                    let prev = raw[i - 1];
                    let curr = raw[i];
                    if curr <= mid - hyst {
                        armed = true;
                    } else if armed && prev < mid && curr >= mid {
                        let denom = curr - prev;
                        let alpha = if denom.abs() > 1e-12 {
                            ((mid - prev) / denom).clamp(0.0, 1.0)
                        } else {
                            0.0
                        };
                        crossings.push(((i - 1) as f64) + alpha);
                        armed = false;
                    }
                }
            }

            let period_bounds = if crossings.len() >= 2 {
                let start = (crossings[0].round() as usize).min(raw.len());
                let end = (crossings[crossings.len() - 1].round() as usize).min(raw.len());
                if end > start {
                    Some((start, end))
                } else {
                    None
                }
            } else {
                None
            };

            let dc_mean = if let Some((s, e)) = period_bounds {
                raw[s..e].iter().sum::<f64>() / ((e - s) as f64)
            } else {
                raw.iter().sum::<f64>() / (raw.len() as f64)
            };

            let tau = 1.0 / (2.0 * std::f64::consts::PI * 10.0);
            let alpha = tau / (tau + dt.max(1e-9));
            let mut out = Vec::with_capacity(raw.len());
            let mut y_prev = raw[0] - dc_mean;
            let mut x_prev = y_prev;
            out.push(y_prev);
            for &sample in raw.iter().skip(1) {
                let x = sample - dc_mean;
                let y = alpha * (y_prev + x - x_prev);
                out.push(y);
                y_prev = y;
                x_prev = x;
            }

            if let Some((s, e)) = period_bounds {
                let out_dc = out[s..e].iter().sum::<f64>() / ((e - s) as f64);
                for v in &mut out {
                    *v = (*v - out_dc) * sign;
                }
            } else if sign < 0.0 {
                for v in &mut out {
                    *v = -*v;
                }
            }
            out
        }
    }
}

/// Searches for a hysteresis-hardened rising or falling edge trigger crossing within `[search_start, search_end)`.
/// Returns fractional sample index `(k - 1) + alpha` with linear sub-sample interpolation.
pub fn find_trigger_offset(
    samples: &[f64],
    level: f64,
    volts_per_div: f64,
    slope: TriggerSlope,
    search_start: usize,
    search_end: usize,
) -> Option<f64> {
    let end = search_end.min(samples.len());
    if end <= search_start + 1 {
        return None;
    }

    let hyst = (0.02 * volts_per_div.abs()).max(1e-4);
    let mut armed = false;

    for i in search_start..end {
        let curr = samples[i];
        match slope {
            TriggerSlope::Rising => {
                if curr <= level - hyst {
                    armed = true;
                } else if armed && i > search_start {
                    let prev = samples[i - 1];
                    if prev < level && curr >= level {
                        let denom = curr - prev;
                        let alpha = if denom.abs() > 1e-12 {
                            ((level - prev) / denom).clamp(0.0, 1.0)
                        } else {
                            0.0
                        };
                        return Some(((i - 1) as f64) + alpha);
                    }
                }
            }
            TriggerSlope::Falling => {
                if curr >= level + hyst {
                    armed = true;
                } else if armed && i > search_start {
                    let prev = samples[i - 1];
                    if prev > level && curr <= level {
                        let denom = curr - prev;
                        let alpha = if denom.abs() > 1e-12 {
                            ((level - prev) / denom).clamp(0.0, 1.0)
                        } else {
                            0.0
                        };
                        return Some(((i - 1) as f64) + alpha);
                    }
                }
            }
        }
    }
    None
}

/// Extracts `out.len()` interpolated samples starting at fractional index `start_idx`.
/// Uses Catmull-Rom cubic interpolation on smooth waveforms (preserving high-frequency FFT
/// flatness) and falls back to linear interpolation across step discontinuities (zero overshoot).
pub fn slice_interpolated(raw: &[f64], start_idx: f64, out: &mut [f32]) {
    if raw.is_empty() {
        out.fill(0.0);
        return;
    }
    let last = raw.len() - 1;
    let max_idx = last as f64;
    for (i, dst) in out.iter_mut().enumerate() {
        let pos = (start_idx + (i as f64)).clamp(0.0, max_idx);
        let idx0 = pos.floor() as usize;
        let idx1 = (idx0 + 1).min(last);
        let u = pos - (idx0 as f64);

        let y0 = raw[idx0];
        let y1 = raw[idx1];
        let ym1 = raw[idx0.saturating_sub(1)];
        let y2 = raw[(idx1 + 1).min(last)];

        let d01 = (y1 - y0).abs();
        let d_adj = (y0 - ym1).abs() + (y2 - y1).abs();

        let v = if idx0 == 0 || idx1 == last || d01 > 1.8 * d_adj + 1e-6 {
            y0 * (1.0 - u) + y1 * u
        } else {
            let a = -0.5 * ym1 + 1.5 * y0 - 1.5 * y1 + 0.5 * y2;
            let b = ym1 - 2.5 * y0 + 2.0 * y1 - 0.5 * y2;
            let c = -0.5 * ym1 + 0.5 * y1;
            ((a * u + b) * u + c) * u + y0
        };
        *dst = v as f32;
    }
}

/// Computes Vmax, Vmin, Vpp, integer-cycle Vrms, Period, and Frequency on a captured trace.
pub fn measure_channel(samples: &[f32], dt: f64) -> ChannelMeasurements {
    if samples.is_empty() {
        return ChannelMeasurements::default();
    }

    let mut v_max = f64::NEG_INFINITY;
    let mut v_min = f64::INFINITY;
    for &s in samples {
        let v = s as f64;
        if v > v_max {
            v_max = v;
        }
        if v < v_min {
            v_min = v;
        }
    }
    let vpp = v_max - v_min;
    let mid = 0.5 * (v_max + v_min);
    let hyst = 0.05 * vpp;

    let mut crossings: Vec<f64> = Vec::new();
    if vpp >= 0.005 {
        let mut armed = false;
        for i in 1..samples.len() {
            let prev = samples[i - 1] as f64;
            let curr = samples[i] as f64;
            if curr <= mid - hyst {
                armed = true;
            } else if armed && prev < mid && curr >= mid {
                let denom = curr - prev;
                let alpha = if denom.abs() > 1e-12 {
                    ((mid - prev) / denom).clamp(0.0, 1.0)
                } else {
                    0.0
                };
                crossings.push(((i - 1) as f64) + alpha);
                armed = false;
            }
        }
    }

    let (period_sec, frequency_hz, v_rms) = if crossings.len() >= 2 {
        let mut periods: Vec<f64> = crossings
            .windows(2)
            .map(|w| (w[1] - w[0]) * dt)
            .filter(|&p| p > 0.0)
            .collect();
        periods.sort_by(|a, b| a.total_cmp(b));
        let med_period = if periods.is_empty() {
            None
        } else {
            Some(periods[periods.len() / 2])
        };

        let start = crossings.first().copied().unwrap_or(0.0).round() as usize;
        let end = crossings.last().copied().unwrap_or(0.0).round() as usize;
        let rms = if end > start {
            let sum_sq: f64 = samples[start..end]
                .iter()
                .map(|&s| (s as f64) * (s as f64))
                .sum();
            Some((sum_sq / ((end - start) as f64)).sqrt())
        } else {
            let sum_sq: f64 = samples.iter().map(|&s| (s as f64) * (s as f64)).sum();
            Some((sum_sq / (samples.len() as f64)).sqrt())
        };

        (
            med_period,
            med_period.map(|p| 1.0 / p),
            rms,
        )
    } else {
        let sum_sq: f64 = samples.iter().map(|&s| (s as f64) * (s as f64)).sum();
        (None, None, Some((sum_sq / (samples.len() as f64)).sqrt()))
    };

    ChannelMeasurements {
        v_max: Some(v_max),
        v_min: Some(v_min),
        vpp: Some(vpp),
        v_rms,
        frequency_hz,
        period_sec,
    }
}

pub fn pick_volts_per_div(vpp: f64, target_divs: f64) -> f64 {
    let min_step = vpp / target_divs.max(1.0);
    for &step in &VOLTS_PER_DIV_STEPS {
        if step >= min_step {
            return step;
        }
    }
    *VOLTS_PER_DIV_STEPS.last().unwrap_or(&50.0)
}

pub fn pick_time_per_div(freq_hz: f64) -> f64 {
    if freq_hz <= 0.0 || !freq_hz.is_finite() {
        return 500e-6;
    }
    let target_span = 2.5 / freq_hz;
    let target_per_div = target_span / 12.0;
    let mut best = TIME_PER_DIV_STEPS[5];
    let mut best_err = f64::INFINITY;
    for &step in &TIME_PER_DIV_STEPS {
        let cycles = (12.0 * step) * freq_hz;
        let penalty = if (2.0..=4.0).contains(&cycles) { 0.0 } else { 10.0 };
        let err = (step - target_per_div).abs() / target_per_div.max(1e-9) + penalty;
        if err < best_err {
            best_err = err;
            best = step;
        }
    }
    best
}

/// Computes deterministic 5-step AUTO autoset configuration from probe traces.
pub fn compute_autoset(
    scope: &OscilloscopeConfig,
    probe_traces: &[Vec<f32>; 4],
    dt_probe: f64,
    hint_freq_hz: Option<f64>,
    am_envelope_freq_hz: Option<f64>,
) -> AutosetPatch {
    let mut channels = scope.channels.clone();
    let mut active_indices: Vec<usize> = Vec::new();
    let mut meas: [ChannelMeasurements; 4] = Default::default();

    for i in 0..4 {
        if channels[i].enabled {
            let m = measure_channel(&probe_traces[i], dt_probe);
            let vpp = m.vpp.unwrap_or(0.0);
            let vmean = m.v_max.zip(m.v_min).map(|(mx, mn)| 0.5 * (mx + mn)).unwrap_or(0.0);
            if vpp > 0.01 || vmean.abs() > 0.05 {
                active_indices.push(i);
            }
            meas[i] = m;
        }
    }

    if active_indices.is_empty() {
        active_indices.push(0);
    }

    let multi = active_indices.len() > 1;
    let target_divs = if multi { 4.5 } else { 5.0 };

    for &idx in &active_indices {
        let m = &meas[idx];
        let vpp = m.vpp.unwrap_or(1.0).max(0.01);
        let v_div = pick_volts_per_div(vpp, target_divs);
        channels[idx].volts_per_div = v_div;
        let v_mid = match (m.v_max, m.v_min) {
            (Some(mx), Some(mn)) => 0.5 * (mx + mn),
            _ => 0.0,
        };
        channels[idx].vertical_offset_div = if channels[idx].coupling == CouplingMode::AC {
            0.0
        } else {
            (-v_mid / v_div).clamp(-3.5, 3.5)
        };
    }

    let trig_src = active_indices
        .iter()
        .copied()
        .find(|&idx| meas[idx].vpp.unwrap_or(0.0) > 0.01)
        .unwrap_or(active_indices[0]);

    let detected_freq = am_envelope_freq_hz
        .or(meas[trig_src].frequency_hz)
        .or(hint_freq_hz)
        .unwrap_or(1000.0);

    let time_per_div = pick_time_per_div(detected_freq);
    let trig_level = match (meas[trig_src].v_max, meas[trig_src].v_min) {
        (Some(mx), Some(mn)) => 0.5 * (mx + mn),
        _ => 0.0,
    };

    AutosetPatch {
        time_per_div,
        horizontal_offset_sec: 0.0,
        trigger_source: trig_src,
        trigger_slope: TriggerSlope::Rising,
        trigger_level_volts: trig_level,
        trigger_mode: TriggerMode::Auto,
        channels,
    }
}

fn find_rising_midpoint_crossings(samples: &[f32]) -> Vec<f64> {
    if samples.len() < 4 {
        return Vec::new();
    }
    let mut v_max = f64::NEG_INFINITY;
    let mut v_min = f64::INFINITY;
    for &s in samples {
        let v = s as f64;
        if v > v_max {
            v_max = v;
        }
        if v < v_min {
            v_min = v;
        }
    }
    let vpp = v_max - v_min;
    if vpp < 0.005 {
        return Vec::new();
    }
    let mid = 0.5 * (v_max + v_min);
    let hyst = 0.05 * vpp;
    let mut crossings = Vec::new();
    let mut armed = false;
    for i in 1..samples.len() {
        let prev = samples[i - 1] as f64;
        let curr = samples[i] as f64;
        if curr <= mid - hyst {
            armed = true;
        } else if armed && prev < mid && curr >= mid {
            let denom = curr - prev;
            let alpha = if denom.abs() > 1e-12 {
                ((mid - prev) / denom).clamp(0.0, 1.0)
            } else {
                0.0
            };
            crossings.push(((i - 1) as f64) + alpha);
            armed = false;
        }
    }
    crossings
}

/// Measures phase shift of `ch2` relative to `ch1` in degrees `[-180, +180]`.
/// Positive means `ch2` crosses zero earlier than `ch1` ("Leading"), negative means "Lagging".
pub fn measure_phase_shift_deg(
    ch1: &[f32],
    ch2: &[f32],
    dt: f64,
    freq_hz: f64,
) -> Option<(f64, &'static str)> {
    let c1 = find_rising_midpoint_crossings(ch1);
    let c2 = find_rising_midpoint_crossings(ch2);
    if c1.is_empty() || c2.is_empty() || freq_hz <= 0.0 {
        return None;
    }

    let period_samples = 1.0 / (freq_hz * dt);
    let mut sum_sin = 0.0;
    let mut sum_cos = 0.0;
    let mut count = 0usize;

    for &t1 in &c1 {
        let mut best_diff = f64::INFINITY;
        for &t2 in &c2 {
            let mut diff = t1 - t2; // > 0 when ch2 crosses earlier (ch2 leads ch1)
            while diff > 0.5 * period_samples {
                diff -= period_samples;
            }
            while diff < -0.5 * period_samples {
                diff += period_samples;
            }
            if diff.abs() < best_diff.abs() {
                best_diff = diff;
            }
        }
        if best_diff.is_finite() {
            let rad = 2.0 * std::f64::consts::PI * (best_diff / period_samples);
            sum_sin += rad.sin();
            sum_cos += rad.cos();
            count += 1;
        }
    }

    if count == 0 {
        return None;
    }

    let deg = sum_sin.atan2(sum_cos).to_degrees();
    let label = if deg > 0.25 {
        "Leading"
    } else if deg < -0.25 {
        "Lagging"
    } else {
        "In Phase"
    };
    Some((deg, label))
}
