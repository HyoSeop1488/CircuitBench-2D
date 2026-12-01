use std::sync::Arc;

use rustfft::{num_complex::Complex, Fft, FftPlanner};
use serde::{Deserialize, Serialize};

pub const FFT_SIZE: usize = 2048;
pub const FFT_BINS: usize = 1024;

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
pub enum FftScaleMode {
    #[serde(rename = "dBV")]
    Dbv,
    #[serde(rename = "Vrms")]
    Vrms,
}

impl Default for FftScaleMode {
    fn default() -> Self {
        Self::Dbv
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FftPeak {
    pub label: String,
    pub frequency_hz: f64,
    pub magnitude: f64,
    pub bin_index: usize,
}

pub struct FftAnalyzer {
    fft: Arc<dyn Fft<f32>>,
    hann_window: Vec<f32>,
    coherent_gain: f32,
    scratch: Vec<Complex<f32>>,
    bins_buf: Vec<Complex<f32>>,
}

impl FftAnalyzer {
    pub fn new() -> Self {
        let mut planner = FftPlanner::<f32>::new();
        let fft = planner.plan_fft_forward(FFT_SIZE);
        let scratch_len = fft.get_inplace_scratch_len();

        let mut hann_window = Vec::with_capacity(FFT_SIZE);
        let mut sum = 0.0f32;
        let denom = (FFT_SIZE - 1) as f32;
        for n in 0..FFT_SIZE {
            let w = 0.5 * (1.0 - ((2.0 * std::f32::consts::PI * (n as f32)) / denom).cos());
            hann_window.push(w);
            sum += w;
        }
        let coherent_gain = sum / (FFT_SIZE as f32);

        Self {
            fft,
            hann_window,
            coherent_gain,
            scratch: vec![Complex::new(0.0, 0.0); scratch_len],
            bins_buf: vec![Complex::new(0.0, 0.0); FFT_SIZE],
        }
    }

    /// Computes Hann-windowed 2048-point single-sided FFT into `out_bins[0..1024]`.
    /// Returns up to 3 top spectral peaks sorted by ascending frequency (`f1`, `f2`, `f3`).
    pub fn compute_spectrum(
        &mut self,
        samples: &[f32],
        sample_rate_hz: f64,
        scale: FftScaleMode,
        out_bins: &mut [f32],
    ) -> Vec<FftPeak> {
        let n = FFT_SIZE.min(samples.len());
        for i in 0..FFT_SIZE {
            let s = if i < n { samples[i] } else { 0.0 };
            self.bins_buf[i] = Complex::new(s * self.hann_window[i], 0.0);
        }

        self.fft
            .process_with_scratch(&mut self.bins_buf, &mut self.scratch);

        let norm = (FFT_SIZE as f32) * self.coherent_gain;
        let sqrt2 = std::f32::consts::SQRT_2;

        let mut vrms_bins = [0.0f32; FFT_BINS];
        for k in 0..FFT_BINS {
            let mag = self.bins_buf[k].norm();
            let vrms = if k == 0 {
                mag / norm
            } else {
                (mag * sqrt2) / norm
            };
            vrms_bins[k] = vrms;
            if k < out_bins.len() {
                out_bins[k] = match scale {
                    FftScaleMode::Dbv => 20.0 * vrms.max(1e-7).log10(),
                    FftScaleMode::Vrms => vrms,
                };
            }
        }

        find_top_peaks(&vrms_bins, out_bins, sample_rate_hz)
    }
}

impl Default for FftAnalyzer {
    fn default() -> Self {
        Self::new()
    }
}

fn find_top_peaks(vrms_bins: &[f32; FFT_BINS], scaled_bins: &[f32], sample_rate_hz: f64) -> Vec<FftPeak> {
    let mut max_vrms = 0.0f32;
    for &v in &vrms_bins[2..FFT_BINS] {
        if v > max_vrms {
            max_vrms = v;
        }
    }
    if max_vrms < 1e-4 {
        return Vec::new();
    }

    let threshold = max_vrms * 0.02;
    let mut candidates: Vec<(usize, f32)> = Vec::new();

    for k in 2..(FFT_BINS - 1) {
        let cur = vrms_bins[k];
        if cur >= threshold && cur >= vrms_bins[k - 1] && cur > vrms_bins[k + 1] {
            candidates.push((k, cur));
        }
    }

    // Sort descending by Vrms amplitude and enforce >= 2 bin spacing.
    candidates.sort_by(|a, b| b.1.total_cmp(&a.1));
    let mut picked: Vec<usize> = Vec::with_capacity(3);
    for (bin, _) in candidates {
        if picked.iter().all(|&p| p.abs_diff(bin) >= 2) {
            picked.push(bin);
            if picked.len() == 3 {
                break;
            }
        }
    }

    // Sort selected peaks by ascending frequency so f1 <= f2 <= f3.
    picked.sort_unstable();

    let df = sample_rate_hz / (FFT_SIZE as f64);
    let labels = ["f1", "f2", "f3"];

    picked
        .into_iter()
        .enumerate()
        .map(|(idx, bin)| FftPeak {
            label: labels[idx].to_string(),
            frequency_hz: (bin as f64) * df,
            magnitude: scaled_bins.get(bin).copied().unwrap_or(0.0) as f64,
            bin_index: bin,
        })
        .collect()
}
