pub mod buffer_model;
pub mod component;
pub mod fft;
pub mod multimeter;
pub mod netlist;
pub mod scope_dsp;
pub mod solver_mna;
pub mod solver_phasor;
pub mod solver_rk4;

use std::f64::consts::PI;

use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

use crate::buffer_model::{
    clip_sample, evaluate_buffer, will_waveform_clip, BufferBoardConfig, BufferEvalState,
};
use crate::component::{add_rhs_real, ComponentBox, IntegrationMode, ParamKey, RealMatrix, Resistor};
use crate::fft::{FftAnalyzer, FftPeak, FFT_BINS};
use crate::multimeter::{generate_inductor_resistance, probe_multimeter};
use crate::netlist::{CompiledNetlist, DiagnosticWarning, NetlistPayload};
use crate::scope_dsp::{
    apply_coupling, compute_autoset, find_trigger_offset, measure_channel, slice_interpolated,
    AcquisitionState, ChannelMeasurements, CouplingMode, MathOperation, OscilloscopeConfig,
    TriggerMode, SAMPLES_PER_CHANNEL,
};
use crate::solver_mna::{step_mna, MnaTransientState, TransientSource};
use crate::solver_phasor::{evaluate_am_nodes, evaluate_sine_nodes, BufferPhasorStamp};
use crate::solver_rk4::{
    detect_canonical_series, eval_square_finite_rise, evaluate_chain_nodes, step_rk4, Rk4State,
};

pub const NUM_TRACE_CHANNELS: usize = 5;
pub const TOTAL_BUFFER_FLOATS: usize = NUM_TRACE_CHANNELS * SAMPLES_PER_CHANNEL + FFT_BINS; // 11,264
const ACQ_OVERSAMPLE: usize = 4 * SAMPLES_PER_CHANNEL; // 8,192
const MULTIMETER_SNAPSHOT_LEN: usize = 256;

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum WaveformType {
    Sine,
    Square,
    Triangle,
    Am,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SignalGenConfig {
    pub output_enabled: bool,
    pub waveform: WaveformType,
    pub frequency_hz: f64,
    pub amplitude_vpp: f64,
    pub dc_offset_volts: f64,
    pub am_mod_index: f64,
    pub am_mod_freq_hz: f64,
    pub output_impedance_ohms: f64,
}

impl Default for SignalGenConfig {
    fn default() -> Self {
        Self {
            output_enabled: true,
            waveform: WaveformType::Sine,
            frequency_hz: 1000.0,
            amplitude_vpp: 4.0,
            dc_offset_volts: 4.0,
            am_mod_index: 0.5,
            am_mod_freq_hz: 1000.0,
            output_impedance_ohms: 50.0,
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PowerSupplyConfig {
    pub power_on: bool,
    pub voltage_set: f64,
    pub current_limit_amps: f64,
}

impl Default for PowerSupplyConfig {
    fn default() -> Self {
        Self {
            power_on: true,
            voltage_set: 15.0,
            current_limit_amps: 0.5,
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameMetadata {
    pub samples_per_channel: usize,
    pub fft_span_hz: f64,
    pub fft_peaks: Vec<FftPeak>,
    pub trigger_status: String,
    pub measurements: [ChannelMeasurements; 4],
    pub psu_actual_volts: f64,
    pub psu_actual_amps: f64,
    pub psu_mode: String,
    pub buffer_power_led_on: bool,
    pub warnings: Vec<DiagnosticWarning>,
}

#[wasm_bindgen]
pub struct CircuitEngine {
    output_buffer: Vec<f32>,
    netlist: CompiledNetlist,
    mna_state: MnaTransientState,
    rk4_state: Rk4State,
    has_settled_transient: bool,
    fft: FftAnalyzer,
    theta_c: f64,
    theta_mod: f64,
    free_run_phase: f64,
    has_captured_frame: bool,
    switch_route_override: Option<String>,
    last_cfg_switch_route: String,
    live_node_snapshots: Vec<Vec<f64>>,
}

impl Default for CircuitEngine {
    fn default() -> Self {
        Self::new()
    }
}

#[wasm_bindgen]
impl CircuitEngine {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self {
            output_buffer: vec![0.0f32; TOTAL_BUFFER_FLOATS],
            netlist: CompiledNetlist::default(),
            mna_state: MnaTransientState::default(),
            rk4_state: Rk4State::default(),
            has_settled_transient: false,
            fft: FftAnalyzer::new(),
            theta_c: 0.0,
            theta_mod: 0.0,
            free_run_phase: 0.0,
            has_captured_frame: false,
            switch_route_override: None,
            last_cfg_switch_route: "VIN1".to_string(),
            live_node_snapshots: vec![vec![0.0; MULTIMETER_SNAPSHOT_LEN]],
        }
    }

    pub fn output_buffer_ptr(&self) -> *const f32 {
        self.output_buffer.as_ptr()
    }

    pub fn output_buffer_len(&self) -> usize {
        self.output_buffer.len()
    }

    pub fn samples_per_channel(&self) -> usize {
        SAMPLES_PER_CHANNEL
    }

    pub fn fft_bins(&self) -> usize {
        FFT_BINS
    }

    pub fn update_netlist(&mut self, netlist_json: &str) -> bool {
        let Ok(payload) = serde_json::from_str::<NetlistPayload>(netlist_json) else {
            return false;
        };
        self.netlist = CompiledNetlist::compile(&payload);
        self.mna_state.reset();
        self.rk4_state = Rk4State::default();
        self.has_settled_transient = false;
        self.live_node_snapshots = vec![vec![0.0; MULTIMETER_SNAPSHOT_LEN]; self.netlist.num_nodes + 1];
        true
    }

    /// Patches a single passive/switch parameter in-place without resetting DDS phase or reactive state.
    pub fn patch_component_param(&mut self, component_id: &str, param: &str, value: f64) -> bool {
        let Some(key) = ParamKey::from_str(param) else {
            return false;
        };
        if key == ParamKey::SwitchRoute {
            self.switch_route_override = Some(if value < 0.5 {
                "VIN1".to_string()
            } else {
                "VIN2".to_string()
            });
            return true;
        }
        self.netlist.patch_param(component_id, key, value)
    }

    pub fn step_and_capture(
        &mut self,
        dt_wall_sec: f64,
        scope_json: &str,
        sig_gen_json: &str,
        psu_json: &str,
        buffer_json: &str,
    ) -> String {
        let Ok(scope) = serde_json::from_str::<OscilloscopeConfig>(scope_json) else {
            return "{}".to_string();
        };
        let Ok(sig_gen) = serde_json::from_str::<SignalGenConfig>(sig_gen_json) else {
            return "{}".to_string();
        };
        let Ok(psu) = serde_json::from_str::<PowerSupplyConfig>(psu_json) else {
            return "{}".to_string();
        };
        let Ok(buffer_cfg) = serde_json::from_str::<BufferBoardConfig>(buffer_json) else {
            return "{}".to_string();
        };

        let meta = self.step_internal(dt_wall_sec, &scope, &sig_gen, &psu, &buffer_cfg);
        serde_json::to_string(&meta).unwrap_or_else(|_| "{}".to_string())
    }

    pub fn run_autoset(
        &mut self,
        scope_json: &str,
        sig_gen_json: &str,
        psu_json: &str,
        buffer_json: &str,
    ) -> String {
        let Ok(scope) = serde_json::from_str::<OscilloscopeConfig>(scope_json) else {
            return "{}".to_string();
        };
        let Ok(sig_gen) = serde_json::from_str::<SignalGenConfig>(sig_gen_json) else {
            return "{}".to_string();
        };
        let Ok(psu) = serde_json::from_str::<PowerSupplyConfig>(psu_json) else {
            return "{}".to_string();
        };
        let Ok(buffer_cfg) = serde_json::from_str::<BufferBoardConfig>(buffer_json) else {
            return "{}".to_string();
        };

        let saved_rk4 = self.rk4_state;
        let saved_mna = self.mna_state.clone();
        let saved_settled = self.has_settled_transient;

        let am_env_freq = if sig_gen.output_enabled
            && sig_gen.waveform == WaveformType::Am
            && sig_gen.am_mod_index > 0.05
        {
            Some(sig_gen.am_mod_freq_hz.clamp(20.0, 20_000.0))
        } else {
            None
        };

        let probe_freq = am_env_freq.unwrap_or_else(|| sig_gen.frequency_hz.clamp(20.0, 1e6));
        let probe_t_div = scope_dsp::pick_time_per_div(probe_freq);
        let dt_probe = (12.0 * probe_t_div) / (SAMPLES_PER_CHANNEL as f64);

        let effective_buf = self.effective_buffer_config(&buffer_cfg);
        let (psu_v, _, _, buf_eval, _) =
            self.eval_power_and_buffer(&psu, &sig_gen, &effective_buf);
        let (raw, _) = self.simulate_raw_channels(
            &scope,
            &sig_gen,
            &effective_buf,
            &buf_eval,
            psu_v,
            dt_probe,
            0.0,
            SAMPLES_PER_CHANNEL,
        );

        self.rk4_state = saved_rk4;
        self.mna_state = saved_mna;
        self.has_settled_transient = saved_settled;

        let mut probe_traces: [Vec<f32>; 4] = [
            Vec::with_capacity(SAMPLES_PER_CHANNEL),
            Vec::with_capacity(SAMPLES_PER_CHANNEL),
            Vec::with_capacity(SAMPLES_PER_CHANNEL),
            Vec::with_capacity(SAMPLES_PER_CHANNEL),
        ];
        for ch in 0..4 {
            let coupled = apply_coupling(
                &raw[ch],
                dt_probe,
                scope.channels[ch].coupling,
                scope.channels[ch].inverted,
            );
            probe_traces[ch] = coupled.into_iter().map(|v| v as f32).collect();
        }

        let hint = if sig_gen.output_enabled {
            Some(sig_gen.frequency_hz)
        } else {
            None
        };
        let patch = compute_autoset(&scope, &probe_traces, dt_probe, hint, am_env_freq);
        serde_json::to_string(&patch).unwrap_or_else(|_| "{}".to_string())
    }

    pub fn probe_multimeter(&self, mode: &str, node_a: i32, node_b: i32) -> String {
        let na = if node_a >= 0 { Some(node_a as usize) } else { None };
        let nb = if node_b >= 0 { Some(node_b as usize) } else { None };
        let reading = probe_multimeter(mode, na, nb, &self.netlist, &self.live_node_snapshots);
        serde_json::to_string(&reading).unwrap_or_else(|_| "{}".to_string())
    }
}

pub fn new_inductor_resistance(seed: u64) -> f64 {
    generate_inductor_resistance(seed)
}

impl CircuitEngine {
    fn sync_switch_route(&mut self, cfg: &BufferBoardConfig) -> BufferBoardConfig {
        if cfg.switch_route != self.last_cfg_switch_route {
            self.last_cfg_switch_route = cfg.switch_route.clone();
            self.switch_route_override = None;
        }
        self.effective_buffer_config(cfg)
    }

    fn effective_buffer_config(&self, cfg: &BufferBoardConfig) -> BufferBoardConfig {
        let mut out = cfg.clone();
        if let Some(ref ov) = self.switch_route_override {
            out.switch_route = ov.clone();
        }
        out
    }

    fn resolve_buffer_nodes(&self, cfg: &BufferBoardConfig) -> BufferBoardConfig {
        BufferBoardConfig {
            switch_route: cfg.switch_route.clone(),
            vcc_node_id: self.netlist.resolve_node(cfg.vcc_node_id),
            gnd_node_id: self.netlist.resolve_node(cfg.gnd_node_id),
            signal_in_node_id: self.netlist.resolve_node(cfg.signal_in_node_id),
            vout1_node_id: self.netlist.resolve_node(cfg.vout1_node_id),
            vout2_node_id: self.netlist.resolve_node(cfg.vout2_node_id),
        }
    }

    fn build_probe_loads(&self, scope: &OscilloscopeConfig) -> Vec<ComponentBox> {
        let mut loads = Vec::new();
        for ch in 0..4 {
            let chan = &scope.channels[ch];
            if !chan.enabled || chan.coupling == CouplingMode::GND {
                continue;
            }
            if let Some(node) = self.netlist.scope_signal_nodes[ch] {
                if node > 0 {
                    let r_probe = if chan.probe_attenuation >= 10 {
                        10.0e6
                    } else {
                        1.0e6
                    };
                    loads.push(ComponentBox::Resistor(Resistor {
                        id: format!("__scope_probe_load_{}", ch + 1),
                        node_a: node,
                        node_b: 0,
                        resistance: r_probe,
                    }));
                }
            }
        }
        loads
    }

    fn eval_power_and_buffer(
        &self,
        psu: &PowerSupplyConfig,
        sig_gen: &SignalGenConfig,
        buffer_cfg: &BufferBoardConfig,
    ) -> (f64, f64, String, BufferEvalState, Vec<DiagnosticWarning>) {
        let mut warnings = self.netlist.warnings.clone();
        let resolved_buf = self.resolve_buffer_nodes(buffer_cfg);

        if !psu.power_on {
            let buf_eval = evaluate_buffer(&resolved_buf, 0.0, false);
            if sig_gen.output_enabled && resolved_buf.signal_in_node_id.is_some() {
                warnings.push(DiagnosticWarning {
                    code: "BUFFER_UNPOWERED".to_string(),
                    severity: "warning".to_string(),
                    message: "Buffer Board (BUF-5532) unpowered: NE5532 LED is OFF and Vout1/Vout2 read 0.0 V.".to_string(),
                    affected_nodes: Vec::new(),
                });
            }
            return (0.0, 0.0, "OFF".to_string(), buf_eval, warnings);
        }

        let i_quiescent =
            if resolved_buf.vcc_node_id.is_some() && resolved_buf.gnd_node_id.is_some() {
                0.012
            } else {
                0.0
            };
        let i_load_at_vset = if let Some(psu_pos) = self.netlist.psu_pos_node {
            if psu_pos == 0 {
                psu.voltage_set / 0.01
            } else {
                let r_load = self.estimate_dc_load_resistance(psu_pos);
                (psu.voltage_set / r_load.max(0.01)) + i_quiescent
            }
        } else {
            i_quiescent
        };

        let (psu_v, psu_a, psu_mode) = if i_load_at_vset > psu.current_limit_amps {
            let r_eff = if psu.voltage_set > 0.0 {
                psu.voltage_set / i_load_at_vset.max(1e-6)
            } else {
                0.0
            };
            let v_fold = (psu.current_limit_amps * r_eff).min(psu.voltage_set);
            warnings.push(DiagnosticWarning {
                code: "PSU_CC_LIMIT".to_string(),
                severity: "warning".to_string(),
                message: format!(
                    "DC Power Supply in CC foldback: load exceeded {:.2} A limit; output folded to {:.2} V.",
                    psu.current_limit_amps, v_fold
                ),
                affected_nodes: self.netlist.psu_pos_node.into_iter().collect(),
            });
            (v_fold, psu.current_limit_amps, "CC".to_string())
        } else {
            (psu.voltage_set, i_load_at_vset, "CV".to_string())
        };

        let buf_eval = evaluate_buffer(&resolved_buf, psu_v, psu.power_on);
        if !buf_eval.powered && sig_gen.output_enabled && resolved_buf.signal_in_node_id.is_some() {
            warnings.push(DiagnosticWarning {
                code: "BUFFER_UNPOWERED".to_string(),
                severity: "warning".to_string(),
                message: "Buffer Board (BUF-5532) unpowered or Vcc < 4.5 V: outputs drop to 0.0 V.".to_string(),
                affected_nodes: Vec::new(),
            });
        }

        (psu_v, psu_a, psu_mode, buf_eval, warnings)
    }

    fn estimate_dc_load_resistance(&self, psu_pos: usize) -> f64 {
        let n = self.netlist.num_nodes;
        if n == 0 {
            return 1e9;
        }
        let mut g = RealMatrix::new(n);
        let mut rhs = vec![0.0; n];
        for comp in &self.netlist.components {
            match comp {
                ComponentBox::Resistor(r) => {
                    g.add_two_terminal(r.node_a, r.node_b, 1.0 / r.resistance.max(1e-6));
                }
                ComponentBox::Inductor(l) => {
                    g.add_two_terminal(l.node_a, l.node_b, 1.0 / l.series_resistance.max(1e-4));
                }
                ComponentBox::Capacitor(_) => {}
            }
        }
        for node in 1..=n {
            g.add(node, node, 1e-12);
        }
        g.add(psu_pos, psu_pos, 1.0 / 0.01);
        add_rhs_real(&mut rhs, psu_pos, 1.0 / 0.01);
        if let Some(nodal) = g.solve_nodal(&rhs) {
            let v = nodal[psu_pos].clamp(0.0, 1.0);
            let i_drawn = (1.0 - v) / 0.01;
            if i_drawn > 1e-9 {
                return (v / i_drawn).max(0.01);
            }
        }
        1e9
    }

    pub fn step_internal(
        &mut self,
        dt_wall_sec: f64,
        scope: &OscilloscopeConfig,
        sig_gen: &SignalGenConfig,
        psu: &PowerSupplyConfig,
        buffer_cfg: &BufferBoardConfig,
    ) -> FrameMetadata {
        let dt_disp = (12.0 * scope.time_per_div.max(1e-6)) / (SAMPLES_PER_CHANNEL as f64);
        let sample_rate_hz = 1.0 / dt_disp;
        let fft_span_hz = 0.5 * sample_rate_hz;

        let effective_buf = self.sync_switch_route(buffer_cfg);
        let (psu_v, psu_a, psu_mode, buf_eval, mut warnings) =
            self.eval_power_and_buffer(psu, sig_gen, &effective_buf);

        // If STOP is active and we already have a captured frame, keep waveform frozen.
        if scope.acquisition == AcquisitionState::STOP && self.has_captured_frame {
            self.recompute_math_and_fft(scope);
            let (measurements, fft_peaks) =
                self.compute_measurements_and_fft(scope, dt_disp, sample_rate_hz);
            return FrameMetadata {
                samples_per_channel: SAMPLES_PER_CHANNEL,
                fft_span_hz,
                fft_peaks,
                trigger_status: "STOP".to_string(),
                measurements,
                psu_actual_volts: psu_v,
                psu_actual_amps: psu_a,
                psu_mode,
                buffer_power_led_on: buf_eval.powered,
                warnings,
            };
        }

        // Advance phase-coherent DDS accumulators continuously (zero phase jump on knob sweeps).
        let dt_advance = dt_wall_sec.clamp(0.0, 0.05);
        self.theta_c = (self.theta_c + 2.0 * PI * sig_gen.frequency_hz * dt_advance) % (2.0 * PI);
        self.theta_mod =
            (self.theta_mod + 2.0 * PI * sig_gen.am_mod_freq_hz * dt_advance) % (2.0 * PI);
        self.free_run_phase = (self.free_run_phase + dt_advance * 30.0) % 1.0;

        let resolved_buf = self.resolve_buffer_nodes(&effective_buf);
        let v_peak = 0.5 * sig_gen.amplitude_vpp;
        let env_amp = if sig_gen.waveform == WaveformType::Am {
            v_peak * (1.0 + sig_gen.am_mod_index.clamp(0.0, 1.0))
        } else {
            v_peak
        };
        let v_in_min = sig_gen.dc_offset_volts - env_amp;
        let v_in_max = sig_gen.dc_offset_volts + env_amp;

        let buffer_clips = sig_gen.output_enabled
            && resolved_buf.signal_in_node_id.is_some()
            && buf_eval.powered
            && will_waveform_clip(v_in_min, v_in_max, &buf_eval);

        if buffer_clips {
            warnings.push(DiagnosticWarning {
                code: "BUFFER_RAIL_CLIPPING".to_string(),
                severity: "warning".to_string(),
                message: format!(
                    "NE5532 Buffer rail clipping: signal [{:.2} V, {:.2} V] exceeds single-supply swing [0.00 V, {:.2} V]. Set DC Offset to 4–5 V.",
                    v_in_min, v_in_max, buf_eval.v_max_rail
                ),
                affected_nodes: resolved_buf.signal_in_node_id.into_iter().collect(),
            });
        }

        let (raw_channels, nodal_series) = self.simulate_raw_channels(
            scope,
            sig_gen,
            &effective_buf,
            &buf_eval,
            psu_v,
            dt_disp,
            dt_advance,
            ACQ_OVERSAMPLE,
        );

        let mut coupled: [Vec<f64>; 4] = [Vec::new(), Vec::new(), Vec::new(), Vec::new()];
        for ch in 0..4 {
            coupled[ch] = apply_coupling(
                &raw_channels[ch],
                dt_disp,
                scope.channels[ch].coupling,
                scope.channels[ch].inverted,
            );
        }

        let trig_ch = scope.trigger_source.min(3);
        let center_sample = (SAMPLES_PER_CHANNEL as f64) * 0.5 + scope.horizontal_offset_sec / dt_disp;
        let search_start = (SAMPLES_PER_CHANNEL / 2).max(1);
        let search_end = ACQ_OVERSAMPLE.saturating_sub(SAMPLES_PER_CHANNEL + SAMPLES_PER_CHANNEL / 2);

        let trig_offset = find_trigger_offset(
            &coupled[trig_ch],
            scope.trigger_level_volts,
            scope.channels[trig_ch].volts_per_div,
            scope.trigger_slope,
            search_start,
            search_end,
        );

        let mut extract_start_idx = 0usize;
        let mut trigger_status;
        if let Some(k_trig) = trig_offset {
            let start_idx = (k_trig - center_sample).clamp(0.0, (ACQ_OVERSAMPLE - SAMPLES_PER_CHANNEL) as f64);
            extract_start_idx = start_idx.round() as usize;
            for ch in 0..4 {
                let offset = ch * SAMPLES_PER_CHANNEL;
                slice_interpolated(
                    &coupled[ch],
                    start_idx,
                    &mut self.output_buffer[offset..offset + SAMPLES_PER_CHANNEL],
                );
            }
            self.has_captured_frame = true;
            trigger_status = if scope.acquisition == AcquisitionState::SingleWait {
                "STOP".to_string()
            } else {
                "TD".to_string()
            };
        } else {
            match scope.acquisition {
                AcquisitionState::SingleWait => {
                    trigger_status = "WAIT".to_string();
                }
                AcquisitionState::RUN | AcquisitionState::STOP => {
                    if scope.trigger_mode == TriggerMode::Normal {
                        trigger_status = "WAIT".to_string();
                    } else {
                        let free_start = (self.free_run_phase
                            * ((ACQ_OVERSAMPLE - SAMPLES_PER_CHANNEL) as f64))
                            .clamp(0.0, (ACQ_OVERSAMPLE - SAMPLES_PER_CHANNEL) as f64);
                        extract_start_idx = free_start.round() as usize;
                        for ch in 0..4 {
                            let offset = ch * SAMPLES_PER_CHANNEL;
                            slice_interpolated(
                                &coupled[ch],
                                free_start,
                                &mut self.output_buffer[offset..offset + SAMPLES_PER_CHANNEL],
                            );
                        }
                        self.has_captured_frame = true;
                        trigger_status = "AUTO".to_string();
                    }
                }
            }
            if scope.acquisition == AcquisitionState::STOP {
                trigger_status = "STOP".to_string();
            }
        }

        // Populate exact 256-sample live node snapshots for Multimeter differential VDC/VAC/ERR:LIVE.
        self.update_live_multimeter_snapshots(
            scope,
            sig_gen,
            &effective_buf,
            &buf_eval,
            psu_v,
            extract_start_idx,
            &nodal_series,
        );

        self.recompute_math_and_fft(scope);
        let (measurements, fft_peaks) =
            self.compute_measurements_and_fft(scope, dt_disp, sample_rate_hz);

        FrameMetadata {
            samples_per_channel: SAMPLES_PER_CHANNEL,
            fft_span_hz,
            fft_peaks,
            trigger_status,
            measurements,
            psu_actual_volts: psu_v,
            psu_actual_amps: psu_a,
            psu_mode,
            buffer_power_led_on: buf_eval.powered,
            warnings,
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn simulate_raw_channels(
        &mut self,
        scope: &OscilloscopeConfig,
        sig_gen: &SignalGenConfig,
        buffer_cfg: &BufferBoardConfig,
        buf_eval: &BufferEvalState,
        psu_v: f64,
        dt: f64,
        dt_advance: f64,
        num_samples: usize,
    ) -> ([Vec<f64>; 4], Vec<Vec<f64>>) {
        let resolved_buf = self.resolve_buffer_nodes(buffer_cfg);
        let active_out = if buf_eval.route_is_vin1 {
            resolved_buf.vout1_node_id
        } else {
            resolved_buf.vout2_node_id
        };
        let inactive_out = if buf_eval.route_is_vin1 {
            resolved_buf.vout2_node_id
        } else {
            resolved_buf.vout1_node_id
        };

        let sig_gen_r_out = if sig_gen.output_enabled {
            sig_gen.output_impedance_ohms.max(0.1)
        } else {
            1.0e7
        };

        let v_peak = if sig_gen.output_enabled {
            0.5 * sig_gen.amplitude_vpp
        } else {
            0.0
        };
        let v_offset = if sig_gen.output_enabled {
            sig_gen.dc_offset_volts
        } else {
            0.0
        };

        let env_amp = if sig_gen.waveform == WaveformType::Am {
            v_peak * (1.0 + sig_gen.am_mod_index.clamp(0.0, 1.0))
        } else {
            v_peak
        };
        let will_clip = sig_gen.output_enabled
            && resolved_buf.signal_in_node_id.is_some()
            && buf_eval.powered
            && will_waveform_clip(v_offset - env_amp, v_offset + env_amp, buf_eval);

        let use_phasor = !will_clip && matches!(sig_gen.waveform, WaveformType::Sine | WaveformType::Am);

        let nodal_series = if use_phasor {
            let mut phasor_comps = self.netlist.components.clone();
            phasor_comps.extend(self.build_probe_loads(scope));
            let times: Vec<f64> = (0..num_samples).map(|i| (i as f64) * dt).collect();
            let buf_stamp = if resolved_buf.signal_in_node_id.is_some()
                || active_out.is_some()
                || inactive_out.is_some()
            {
                Some(BufferPhasorStamp {
                    powered: buf_eval.powered,
                    signal_in_node: resolved_buf.signal_in_node_id,
                    active_out_node: active_out,
                    inactive_out_node: inactive_out,
                })
            } else {
                None
            };

            match sig_gen.waveform {
                WaveformType::Sine => evaluate_sine_nodes(
                    self.netlist.num_nodes,
                    &phasor_comps,
                    self.netlist.sig_gen_out_node,
                    sig_gen_r_out,
                    self.netlist.psu_pos_node,
                    psu_v,
                    buf_stamp,
                    v_offset,
                    v_peak,
                    sig_gen.frequency_hz,
                    self.theta_c,
                    &times,
                ),
                WaveformType::Am => evaluate_am_nodes(
                    self.netlist.num_nodes,
                    &phasor_comps,
                    self.netlist.sig_gen_out_node,
                    sig_gen_r_out,
                    self.netlist.psu_pos_node,
                    psu_v,
                    buf_stamp,
                    v_offset,
                    v_peak,
                    sig_gen.am_mod_index.clamp(0.0, 1.0),
                    sig_gen.frequency_hz,
                    sig_gen.am_mod_freq_hz,
                    self.theta_c,
                    self.theta_mod,
                    &times,
                ),
                _ => unreachable!(),
            }
        } else {
            let drive_node_opt = active_out.or(self.netlist.sig_gen_out_node);
            let r_drive = if active_out.is_some() {
                if buf_eval.powered { 1.0 } else { 100.0 }
            } else {
                sig_gen_r_out
            };

            let canonical_series = drive_node_opt.and_then(|dn| {
                // Only dispatch to RK4 when PSU isn't driving a separate node in the passive chain.
                if self.netlist.psu_pos_node.is_some_and(|p| p != 0 && p != dn) {
                    return None;
                }
                detect_canonical_series(self.netlist.num_nodes, &self.netlist.components, dn, r_drive)
            });

            if let Some(detected) = canonical_series {
                self.simulate_rk4_series(
                    sig_gen,
                    sig_gen_r_out,
                    &resolved_buf,
                    buf_eval,
                    active_out.is_some(),
                    &detected,
                    dt,
                    dt_advance,
                    num_samples,
                )
            } else {
                self.simulate_mna_transient_series(
                    scope,
                    sig_gen,
                    sig_gen_r_out,
                    &resolved_buf,
                    buf_eval,
                    active_out,
                    inactive_out,
                    psu_v,
                    dt,
                    dt_advance,
                    num_samples,
                )
            }
        };

        let mut channels: [Vec<f64>; 4] = [
            vec![0.0; num_samples],
            vec![0.0; num_samples],
            vec![0.0; num_samples],
            vec![0.0; num_samples],
        ];
        for ch in 0..4 {
            if let Some(node) = self.netlist.scope_signal_nodes[ch] {
                if node < nodal_series.len() {
                    channels[ch] = nodal_series[node].clone();
                }
            }
            if self.netlist.scope_floating_channels[ch] {
                for (i, sample) in channels[ch].iter_mut().enumerate() {
                    let t = (i as f64) * dt;
                    *sample += 0.35 * (2.0 * PI * 60.0 * t).sin();
                }
            }
        }
        (channels, nodal_series)
    }

    #[allow(clippy::too_many_arguments)]
    fn simulate_rk4_series(
        &mut self,
        sig_gen: &SignalGenConfig,
        sig_gen_r_out: f64,
        resolved_buf: &BufferBoardConfig,
        buf_eval: &BufferEvalState,
        via_buffer: bool,
        detected: &solver_rk4::DetectedSeriesCircuit,
        dt: f64,
        dt_advance: f64,
        num_samples: usize,
    ) -> Vec<Vec<f64>> {
        let num_nodes = self.netlist.num_nodes;
        let mut out = vec![vec![0.0; num_samples]; num_nodes + 1];

        let eval_drive = |t: f64| -> (f64, f64) {
            let v_sig = eval_sig_gen_sample(sig_gen, self.theta_c, self.theta_mod, t);
            if via_buffer {
                if !buf_eval.powered || resolved_buf.signal_in_node_id.is_none() {
                    (v_sig, 0.0)
                } else {
                    let v_in = if self.netlist.sig_gen_out_node == resolved_buf.signal_in_node_id {
                        v_sig * (1.0e6 / (1.0e6 + sig_gen_r_out))
                    } else {
                        0.0
                    };
                    let (clipped, _) = clip_sample(v_in, buf_eval);
                    (v_sig, clipped)
                }
            } else {
                (v_sig, v_sig)
            }
        };

        if !self.has_settled_transient {
            let period = 1.0 / sig_gen.frequency_hz.max(1.0);
            let warmup_dur = (4.0 * period).min(20.0 * dt * (num_samples as f64)).max(dt * 128.0);
            let warmup_steps = ((warmup_dur / dt).ceil() as usize).clamp(128, 2048);
            let h_warm = warmup_dur / (warmup_steps as f64);
            for i in 0..warmup_steps {
                let t0 = -warmup_dur + (i as f64) * h_warm;
                step_rk4(&detected.topology, &mut self.rk4_state, t0, h_warm, |tt| {
                    eval_drive(tt).1
                });
            }
            self.has_settled_transient = true;
        } else if dt_advance > 0.0 {
            let period = 1.0 / sig_gen.frequency_hz.max(1.0);
            let sync_dur = dt_advance.min(4.0 * period);
            let sync_steps = ((sync_dur / dt).ceil() as usize).clamp(1, 512);
            let h_sync = sync_dur / (sync_steps as f64);
            for i in 0..sync_steps {
                let t0 = -sync_dur + (i as f64) * h_sync;
                step_rk4(&detected.topology, &mut self.rk4_state, t0, h_sync, |tt| {
                    eval_drive(tt).1
                });
            }
        }

        let mut acq_state = self.rk4_state;
        for step_idx in 0..num_samples {
            let t = (step_idx as f64) * dt;
            let (v_sig, v_drive) = eval_drive(t);
            let nodal = evaluate_chain_nodes(detected, acq_state, v_drive, num_nodes);
            for node in 1..=num_nodes {
                out[node][step_idx] = nodal[node];
            }
            if let Some(sig_in) = resolved_buf.signal_in_node_id {
                if via_buffer && sig_in <= num_nodes {
                    out[sig_in][step_idx] = v_sig * (1.0e6 / (1.0e6 + sig_gen_r_out));
                }
            }
            if step_idx + 1 < num_samples {
                step_rk4(&detected.topology, &mut acq_state, t, dt, |tt| {
                    eval_drive(tt).1
                });
            }
        }
        out
    }

    #[allow(clippy::too_many_arguments)]
    fn simulate_mna_transient_series(
        &mut self,
        scope: &OscilloscopeConfig,
        sig_gen: &SignalGenConfig,
        sig_gen_r_out: f64,
        resolved_buf: &BufferBoardConfig,
        buf_eval: &BufferEvalState,
        active_out: Option<usize>,
        inactive_out: Option<usize>,
        psu_v: f64,
        dt: f64,
        dt_advance: f64,
        num_samples: usize,
    ) -> Vec<Vec<f64>> {
        let num_nodes = self.netlist.num_nodes;
        let mut out = vec![vec![0.0; num_samples]; num_nodes + 1];

        let mut aug_components = self.netlist.components.clone();
        aug_components.extend(self.build_probe_loads(scope));
        if let Some(sig_in) = resolved_buf.signal_in_node_id {
            aug_components.push(ComponentBox::Resistor(Resistor {
                id: "__buf_rin".to_string(),
                node_a: sig_in,
                node_b: 0,
                resistance: 1.0e6,
            }));
        }
        if let Some(inact) = inactive_out {
            aug_components.push(ComponentBox::Resistor(Resistor {
                id: "__buf_inact_pd".to_string(),
                node_a: inact,
                node_b: 0,
                resistance: 100_000.0,
            }));
        }

        let sub_steps = compute_mna_substeps(&aug_components, dt, sig_gen.frequency_hz);
        let h_sub = dt / (sub_steps as f64);

        let mut prev_v_sig = 0.0;
        let mut prev_v_in = 0.0;

        let mut run_single_step = |state: &mut MnaTransientState, t: f64, h: f64, first: bool| -> Vec<f64> {
            let v_sig = eval_sig_gen_sample(sig_gen, self.theta_c, self.theta_mod, t);
            let is_discontinuity =
                first || (v_sig - prev_v_sig).abs() > 0.25 * sig_gen.amplitude_vpp.max(0.1);
            let mode = if is_discontinuity {
                IntegrationMode::BackwardEuler
            } else {
                IntegrationMode::Trapezoidal
            };
            prev_v_sig = v_sig;

            let (v_buf_out, r_buf_out) = if !buf_eval.powered {
                (0.0, 100.0)
            } else if resolved_buf.signal_in_node_id.is_some() {
                let v_in_est = if self.netlist.sig_gen_out_node == resolved_buf.signal_in_node_id {
                    v_sig * (1.0e6 / (1.0e6 + sig_gen_r_out))
                } else {
                    prev_v_in
                };
                let (clipped, _) = clip_sample(v_in_est, buf_eval);
                (clipped, 1.0)
            } else {
                (0.0, 100_000.0)
            };

            let mut sources = Vec::new();
            if let Some(n) = self.netlist.sig_gen_out_node {
                sources.push(TransientSource {
                    node_pos: n,
                    impedance_ohms: sig_gen_r_out,
                    voltage: v_sig,
                });
            }
            if let Some(n) = self.netlist.psu_pos_node {
                sources.push(TransientSource {
                    node_pos: n,
                    impedance_ohms: 0.01,
                    voltage: psu_v,
                });
            }
            if let Some(n) = active_out {
                sources.push(TransientSource {
                    node_pos: n,
                    impedance_ohms: r_buf_out,
                    voltage: v_buf_out,
                });
            }

            let nodal = step_mna(num_nodes, &aug_components, state, &sources, h, mode);
            if let Some(sig_in) = resolved_buf.signal_in_node_id {
                prev_v_in = nodal.get(sig_in).copied().unwrap_or(0.0);
            }
            nodal
        };

        if !self.has_settled_transient {
            let warmup_steps = (num_samples / 2).min(1536);
            for i in 0..warmup_steps {
                let t = ((i as isize) - (warmup_steps as isize)) as f64 * dt;
                for s in 0..sub_steps {
                    run_single_step(
                        &mut self.mna_state,
                        t + (s as f64) * h_sub,
                        h_sub,
                        i == 0 && s == 0,
                    );
                }
            }
            self.has_settled_transient = true;
        } else if dt_advance > 0.0 {
            let period = 1.0 / sig_gen.frequency_hz.max(1.0);
            let sync_dur = dt_advance.min(4.0 * period);
            let sync_steps = ((sync_dur / dt).ceil() as usize).clamp(1, 256);
            let h_sync = sync_dur / (sync_steps as f64);
            for i in 0..sync_steps {
                let t = -sync_dur + (i as f64) * h_sync;
                run_single_step(&mut self.mna_state, t, h_sync, false);
            }
        }

        let mut acq_mna = self.mna_state.clone();
        for step_idx in 0..num_samples {
            let t = (step_idx as f64) * dt;
            let mut nodal = Vec::new();
            for s in 0..sub_steps {
                nodal = run_single_step(
                    &mut acq_mna,
                    t + (s as f64) * h_sub,
                    h_sub,
                    false,
                );
            }
            for node in 1..=num_nodes {
                out[node][step_idx] = nodal[node];
            }
        }
        out
    }

    #[allow(clippy::too_many_arguments)]
    fn update_live_multimeter_snapshots(
        &mut self,
        scope: &OscilloscopeConfig,
        sig_gen: &SignalGenConfig,
        buffer_cfg: &BufferBoardConfig,
        buf_eval: &BufferEvalState,
        psu_v: f64,
        extract_start_idx: usize,
        nodal_series: &[Vec<f64>],
    ) {
        let n = self.netlist.num_nodes;
        self.live_node_snapshots
            .resize_with(n + 1, || vec![0.0; MULTIMETER_SNAPSHOT_LEN]);
        for row in &mut self.live_node_snapshots {
            row.resize(MULTIMETER_SNAPSHOT_LEN, 0.0);
        }

        let min_freq = if sig_gen.waveform == WaveformType::Am {
            sig_gen.frequency_hz.min(sig_gen.am_mod_freq_hz)
        } else {
            sig_gen.frequency_hz
        }
        .max(1.0);

        let v_peak = if sig_gen.output_enabled {
            0.5 * sig_gen.amplitude_vpp
        } else {
            0.0
        };
        let v_offset = if sig_gen.output_enabled {
            sig_gen.dc_offset_volts
        } else {
            0.0
        };
        let resolved_buf = self.resolve_buffer_nodes(buffer_cfg);
        let env_amp = if sig_gen.waveform == WaveformType::Am {
            v_peak * (1.0 + sig_gen.am_mod_index.clamp(0.0, 1.0))
        } else {
            v_peak
        };
        let will_clip = sig_gen.output_enabled
            && resolved_buf.signal_in_node_id.is_some()
            && buf_eval.powered
            && will_waveform_clip(v_offset - env_amp, v_offset + env_amp, buf_eval);

        // For unclipped linear sine/AM circuits, always sample one exact full cycle via Phasor
        // so multimeter VAC/VDC are 100% independent of oscilloscope Time/Div windowing.
        if !will_clip && matches!(sig_gen.waveform, WaveformType::Sine | WaveformType::Am) {
            let period = 1.0 / min_freq;
            let dt_snap = period / (MULTIMETER_SNAPSHOT_LEN as f64);
            let times: Vec<f64> = (0..MULTIMETER_SNAPSHOT_LEN)
                .map(|k| (k as f64) * dt_snap)
                .collect();
            let active_out = if buf_eval.route_is_vin1 {
                resolved_buf.vout1_node_id
            } else {
                resolved_buf.vout2_node_id
            };
            let inactive_out = if buf_eval.route_is_vin1 {
                resolved_buf.vout2_node_id
            } else {
                resolved_buf.vout1_node_id
            };
            let buf_stamp = if resolved_buf.signal_in_node_id.is_some()
                || active_out.is_some()
                || inactive_out.is_some()
            {
                Some(BufferPhasorStamp {
                    powered: buf_eval.powered,
                    signal_in_node: resolved_buf.signal_in_node_id,
                    active_out_node: active_out,
                    inactive_out_node: inactive_out,
                })
            } else {
                None
            };
            let sig_gen_r_out = if sig_gen.output_enabled {
                sig_gen.output_impedance_ohms.max(0.1)
            } else {
                1.0e7
            };
            let mut comps = self.netlist.components.clone();
            comps.extend(self.build_probe_loads(scope));
            let snap_nodes = match sig_gen.waveform {
                WaveformType::Sine => evaluate_sine_nodes(
                    n,
                    &comps,
                    self.netlist.sig_gen_out_node,
                    sig_gen_r_out,
                    self.netlist.psu_pos_node,
                    psu_v,
                    buf_stamp,
                    v_offset,
                    v_peak,
                    sig_gen.frequency_hz,
                    self.theta_c,
                    &times,
                ),
                WaveformType::Am => evaluate_am_nodes(
                    n,
                    &comps,
                    self.netlist.sig_gen_out_node,
                    sig_gen_r_out,
                    self.netlist.psu_pos_node,
                    psu_v,
                    buf_stamp,
                    v_offset,
                    v_peak,
                    sig_gen.am_mod_index.clamp(0.0, 1.0),
                    sig_gen.frequency_hz,
                    sig_gen.am_mod_freq_hz,
                    self.theta_c,
                    self.theta_mod,
                    &times,
                ),
                _ => unreachable!(),
            };
            self.live_node_snapshots = snap_nodes;
            return;
        }

        let stride = SAMPLES_PER_CHANNEL / MULTIMETER_SNAPSHOT_LEN; // 8
        for node in 1..=n {
            if let Some(series) = nodal_series.get(node) {
                for k in 0..MULTIMETER_SNAPSHOT_LEN {
                    let idx = (extract_start_idx + k * stride).min(series.len().saturating_sub(1));
                    self.live_node_snapshots[node][k] = series.get(idx).copied().unwrap_or(0.0);
                }
            }
        }
    }

    fn recompute_math_and_fft(&mut self, scope: &OscilloscopeConfig) {
        let math_offset = 4 * SAMPLES_PER_CHANNEL;
        match scope.math_op {
            MathOperation::Ch1PlusCh2 => {
                for i in 0..SAMPLES_PER_CHANNEL {
                    self.output_buffer[math_offset + i] =
                        self.output_buffer[i] + self.output_buffer[SAMPLES_PER_CHANNEL + i];
                }
            }
            MathOperation::Ch1MinusCh2 => {
                for i in 0..SAMPLES_PER_CHANNEL {
                    self.output_buffer[math_offset + i] =
                        self.output_buffer[i] - self.output_buffer[SAMPLES_PER_CHANNEL + i];
                }
            }
            MathOperation::OFF | MathOperation::FFT => {
                self.output_buffer[math_offset..math_offset + SAMPLES_PER_CHANNEL].fill(0.0);
            }
        }
    }

    fn compute_measurements_and_fft(
        &mut self,
        scope: &OscilloscopeConfig,
        dt_disp: f64,
        sample_rate_hz: f64,
    ) -> ([ChannelMeasurements; 4], Vec<FftPeak>) {
        let mut meas: [ChannelMeasurements; 4] = Default::default();
        for ch in 0..4 {
            if scope.channels[ch].enabled {
                let start = ch * SAMPLES_PER_CHANNEL;
                meas[ch] = measure_channel(
                    &self.output_buffer[start..start + SAMPLES_PER_CHANNEL],
                    dt_disp,
                );
            }
        }

        let fft_offset = NUM_TRACE_CHANNELS * SAMPLES_PER_CHANNEL;
        let fft_peaks = if scope.math_op == MathOperation::FFT {
            let src_ch = scope.fft_source.min(3);
            let src_start = src_ch * SAMPLES_PER_CHANNEL;
            let src_samples = self.output_buffer[src_start..src_start + SAMPLES_PER_CHANNEL].to_vec();
            let fft_slice = &mut self.output_buffer[fft_offset..fft_offset + FFT_BINS];
            self.fft
                .compute_spectrum(&src_samples, sample_rate_hz, scope.fft_scale, fft_slice)
        } else {
            self.output_buffer[fft_offset..fft_offset + FFT_BINS].fill(0.0);
            Vec::new()
        };

        (meas, fft_peaks)
    }
}

fn compute_mna_substeps(components: &[ComponentBox], dt: f64, freq_hz: f64) -> usize {
    let mut has_reactive = false;
    let mut min_l = f64::INFINITY;
    let mut min_c = f64::INFINITY;
    let mut min_r = f64::INFINITY;

    for comp in components {
        match comp {
            ComponentBox::Resistor(r) => {
                if r.resistance > 0.0 {
                    min_r = min_r.min(r.resistance);
                }
            }
            ComponentBox::Capacitor(c) => {
                has_reactive = true;
                min_c = min_c.min(c.capacitance);
            }
            ComponentBox::Inductor(l) => {
                has_reactive = true;
                min_l = min_l.min(l.inductance);
                if l.series_resistance > 0.0 {
                    min_r = min_r.min(l.series_resistance);
                }
            }
        }
    }

    if !has_reactive {
        return 1;
    }

    let r_ref = if min_r.is_finite() { min_r } else { 100.0 };
    let mut tau_min = f64::INFINITY;
    if min_c.is_finite() {
        tau_min = tau_min.min(r_ref * min_c);
    }
    if min_l.is_finite() {
        tau_min = tau_min.min(min_l / r_ref.max(1.0));
    }
    if min_c.is_finite() && min_l.is_finite() {
        tau_min = tau_min.min((min_l * min_c).sqrt());
    }
    let period_sub = 1.0 / (48.0 * freq_hz.max(1.0));
    let target_h = (tau_min / 6.0).min(period_sub).max(1e-8);
    ((dt / target_h).ceil() as usize).clamp(1, 8)
}

fn eval_sig_gen_sample(
    sig_gen: &SignalGenConfig,
    theta_c0: f64,
    theta_m0: f64,
    t: f64,
) -> f64 {
    if !sig_gen.output_enabled {
        return 0.0;
    }
    let v_c = 0.5 * sig_gen.amplitude_vpp;
    let phi_c = (2.0 * PI * sig_gen.frequency_hz * t + theta_c0).rem_euclid(2.0 * PI);
    let ac = match sig_gen.waveform {
        WaveformType::Sine => v_c * phi_c.sin(),
        WaveformType::Square => eval_square_finite_rise(phi_c, v_c, sig_gen.frequency_hz),
        WaveformType::Triangle => (2.0 * v_c / PI) * phi_c.sin().asin(),
        WaveformType::Am => {
            let phi_m = 2.0 * PI * sig_gen.am_mod_freq_hz * t + theta_m0;
            v_c * (1.0 + sig_gen.am_mod_index.clamp(0.0, 1.0) * phi_m.sin()) * phi_c.sin()
        }
    };
    sig_gen.dc_offset_volts + ac
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fft::FftScaleMode;
    use crate::scope_dsp::{measure_phase_shift_deg, CouplingMode, TriggerSlope};

    fn default_scope() -> OscilloscopeConfig {
        OscilloscopeConfig {
            time_per_div: 500e-6,
            horizontal_offset_sec: 0.0,
            channels: [
                scope_dsp::ChannelConfig {
                    enabled: true,
                    volts_per_div: 2.0,
                    vertical_offset_div: 0.0,
                    coupling: CouplingMode::AC,
                    probe_attenuation: 1,
                    inverted: false,
                },
                scope_dsp::ChannelConfig {
                    enabled: true,
                    volts_per_div: 2.0,
                    vertical_offset_div: 0.0,
                    coupling: CouplingMode::AC,
                    probe_attenuation: 1,
                    inverted: false,
                },
                scope_dsp::ChannelConfig {
                    enabled: false,
                    volts_per_div: 2.0,
                    vertical_offset_div: 0.0,
                    coupling: CouplingMode::DC,
                    probe_attenuation: 1,
                    inverted: false,
                },
                scope_dsp::ChannelConfig {
                    enabled: false,
                    volts_per_div: 2.0,
                    vertical_offset_div: 0.0,
                    coupling: CouplingMode::DC,
                    probe_attenuation: 1,
                    inverted: false,
                },
            ],
            trigger_source: 0,
            trigger_slope: TriggerSlope::Rising,
            trigger_level_volts: 0.0,
            trigger_mode: TriggerMode::Auto,
            acquisition: AcquisitionState::RUN,
            math_op: MathOperation::OFF,
            math_volts_per_div: 2.0,
            math_offset_div: 0.0,
            fft_source: 0,
            fft_scale: FftScaleMode::Dbv,
        }
    }

    #[test]
    fn test_preset1_series_rc_cutoff_phase_and_differential_vac() {
        let r = 1000.0;
        let c = 0.1e-6;
        let fc = 1.0 / (2.0 * PI * r * c);

        let netlist_json = serde_json::json!({
            "wires": [],
            "groundNodes": [0],
            "sigGenOutNode": 1,
            "components": [
                { "id": "C1", "kind": "capacitor", "nodeA": 1, "nodeB": 2, "value": c },
                { "id": "R1", "kind": "resistor", "nodeA": 2, "nodeB": 0, "value": r }
            ],
            "scopeProbes": [
                { "channel": 0, "signalNode": 1, "groundNode": 0 },
                { "channel": 1, "signalNode": 2, "groundNode": 0 }
            ]
        })
        .to_string();

        let mut engine = CircuitEngine::new();
        assert!(engine.update_netlist(&netlist_json));

        let mut scope = default_scope();
        scope.time_per_div = 200e-6;
        scope.math_op = MathOperation::Ch1MinusCh2;
        let sig_gen = SignalGenConfig {
            output_enabled: true,
            waveform: WaveformType::Sine,
            frequency_hz: fc,
            amplitude_vpp: 4.0,
            dc_offset_volts: 4.0,
            output_impedance_ohms: 0.1,
            ..Default::default()
        };
        let psu = PowerSupplyConfig::default();
        let buf = BufferBoardConfig::default();

        let meta = engine.step_internal(0.016, &scope, &sig_gen, &psu, &buf);
        assert_eq!(meta.trigger_status, "TD");

        let vpp1 = meta.measurements[0].vpp.unwrap();
        let vpp2 = meta.measurements[1].vpp.unwrap();
        let ratio = vpp2 / vpp1;
        assert!((ratio - std::f64::consts::FRAC_1_SQRT_2).abs() / std::f64::consts::FRAC_1_SQRT_2 < 0.005);

        let dt_disp = (12.0 * scope.time_per_div) / 2048.0;
        let (deg, label) = measure_phase_shift_deg(
            &engine.output_buffer[0..2048],
            &engine.output_buffer[2048..4096],
            dt_disp,
            fc,
        )
        .unwrap();
        assert_eq!(label, "Leading");
        assert!((deg - 45.0).abs() < 0.5, "Expected +45 deg Leading, got {deg}");

        // Differential VAC across C1 (nodes 1 and 2) = V_in,rms / sqrt(2) = 1.000 V
        let vc_read: multimeter::MultimeterReading =
            serde_json::from_str(&engine.probe_multimeter("VAC", 1, 2)).unwrap();
        let vc_val: f64 = vc_read.display_value.parse().unwrap();
        let vc_rms = if vc_read.unit == "mV" { vc_val * 1e-3 } else { vc_val };
        assert!((vc_rms - 1.0).abs() < 0.005, "Expected Vc_rms=1.000V, got {} {}", vc_read.display_value, vc_read.unit);

        // MATH (CH1 - CH2) equals V_C
        let math_m = measure_channel(&engine.output_buffer[4 * 2048..5 * 2048], dt_disp);
        assert!((math_m.vpp.unwrap() - vpp2).abs() < 0.03);
    }

    #[test]
    fn test_preset2_series_rl_with_hidden_r_inductor_and_phase_lag() {
        let r_ind = new_inductor_resistance(42);
        assert!((6.0..=30.0).contains(&r_ind));

        let r_sense = 220.0;
        let l_val = 3.3e-3;
        let f_test = 10_000.0;
        let omega = 2.0 * PI * f_test;

        let netlist_json = serde_json::json!({
            "wires": [],
            "groundNodes": [0],
            "sigGenOutNode": 1,
            "components": [
                { "id": "L1", "kind": "inductor", "nodeA": 1, "nodeB": 2, "value": l_val, "seriesResistance": r_ind },
                { "id": "R1", "kind": "resistor", "nodeA": 2, "nodeB": 0, "value": r_sense }
            ],
            "scopeProbes": [
                { "channel": 0, "signalNode": 1, "groundNode": 0 },
                { "channel": 1, "signalNode": 2, "groundNode": 0 }
            ]
        })
        .to_string();

        let mut engine = CircuitEngine::new();
        assert!(engine.update_netlist(&netlist_json));

        let sig_off = SignalGenConfig {
            output_enabled: false,
            ..Default::default()
        };
        let psu_off = PowerSupplyConfig {
            power_on: false,
            ..Default::default()
        };
        let mut scope = default_scope();
        scope.time_per_div = 20e-6;
        let buf = BufferBoardConfig::default();
        engine.step_internal(0.016, &scope, &sig_off, &psu_off, &buf);

        let ohm_read: multimeter::MultimeterReading =
            serde_json::from_str(&engine.probe_multimeter("OHM", 1, 2)).unwrap();
        assert!(!ohm_read.live_circuit_blocked);
        let measured_r: f64 = ohm_read.display_value.parse().unwrap();
        assert!((measured_r - r_ind).abs() < 0.05);

        let ind_read: multimeter::MultimeterReading =
            serde_json::from_str(&engine.probe_multimeter("IND", 1, 2)).unwrap();
        assert_eq!(ind_read.unit, "mH");
        let measured_l: f64 = ind_read.display_value.parse().unwrap();
        assert!((measured_l - 3.30).abs() < 0.05);

        let sig_on = SignalGenConfig {
            output_enabled: true,
            waveform: WaveformType::Sine,
            frequency_hz: f_test,
            amplitude_vpp: 4.0,
            dc_offset_volts: 4.0,
            output_impedance_ohms: 0.1,
            ..Default::default()
        };
        let meta = engine.step_internal(0.016, &scope, &sig_on, &psu_off, &buf);

        let live_err: multimeter::MultimeterReading =
            serde_json::from_str(&engine.probe_multimeter("OHM", 1, 2)).unwrap();
        assert!(live_err.live_circuit_blocked);
        assert_eq!(live_err.display_value, "ERR: LIVE");

        let r_tot = r_sense + r_ind;
        let expected_ratio = r_sense / (r_tot * r_tot + (omega * l_val).powi(2)).sqrt();
        let actual_ratio = meta.measurements[1].vpp.unwrap() / meta.measurements[0].vpp.unwrap();
        assert!((actual_ratio - expected_ratio).abs() / expected_ratio < 0.005);

        let dt_disp = (12.0 * scope.time_per_div) / 2048.0;
        let (deg, label) = measure_phase_shift_deg(
            &engine.output_buffer[0..2048],
            &engine.output_buffer[2048..4096],
            dt_disp,
            f_test,
        )
        .unwrap();
        let expected_lag = -((omega * l_val).atan2(r_tot)).to_degrees();
        assert_eq!(label, "Lagging");
        assert!((deg - expected_lag).abs() < 0.5, "Expected {expected_lag} deg, got {deg}");
    }

    #[test]
    fn test_preset3_series_rlc_resonance_and_phase_inversion() {
        let r_sense = 220.0_f64;
        let l_each = 3.3e-3_f64;
        let r_ind_each = 8.0_f64;
        let c_val = 0.1e-6_f64;
        let f0 = 1.0 / (2.0 * PI * ((2.0 * l_each) * c_val).sqrt()); // ~6195.2 Hz

        let netlist_json = serde_json::json!({
            "wires": [],
            "groundNodes": [0],
            "sigGenOutNode": 1,
            "components": [
                { "id": "L1", "kind": "inductor", "nodeA": 1, "nodeB": 2, "value": l_each, "seriesResistance": r_ind_each },
                { "id": "L2", "kind": "inductor", "nodeA": 2, "nodeB": 3, "value": l_each, "seriesResistance": r_ind_each },
                { "id": "C1", "kind": "capacitor", "nodeA": 3, "nodeB": 4, "value": c_val },
                { "id": "R1", "kind": "resistor", "nodeA": 4, "nodeB": 0, "value": r_sense }
            ],
            "scopeProbes": [
                { "channel": 0, "signalNode": 1, "groundNode": 0 },
                { "channel": 1, "signalNode": 4, "groundNode": 0 }
            ]
        })
        .to_string();

        let mut engine = CircuitEngine::new();
        engine.update_netlist(&netlist_json);

        let mut scope = default_scope();
        scope.time_per_div = 50e-6;
        let psu = PowerSupplyConfig::default();
        let buf = BufferBoardConfig::default();

        // At resonance f0: phi = 0 deg, |V_R / V_in| = R / (R + 2*R_ind)
        let sig_res = SignalGenConfig {
            output_enabled: true,
            waveform: WaveformType::Sine,
            frequency_hz: f0,
            amplitude_vpp: 4.0,
            dc_offset_volts: 5.0,
            output_impedance_ohms: 0.1,
            ..Default::default()
        };
        let meta = engine.step_internal(0.016, &scope, &sig_res, &psu, &buf);
        let dt_disp = (12.0 * scope.time_per_div) / 2048.0;
        let (deg_res, _) = measure_phase_shift_deg(
            &engine.output_buffer[0..2048],
            &engine.output_buffer[2048..4096],
            dt_disp,
            f0,
        )
        .unwrap();
        assert!(deg_res.abs() < 0.5, "Resonance phase {deg_res}");
        let expected_peak_ratio = r_sense / (r_sense + 2.0 * r_ind_each);
        let actual_ratio = meta.measurements[1].vpp.unwrap() / meta.measurements[0].vpp.unwrap();
        assert!((actual_ratio - expected_peak_ratio).abs() / expected_peak_ratio < 0.005);

        // Below resonance (3 kHz): Capacitive -> Leading
        scope.time_per_div = 100e-6;
        let sig_low = SignalGenConfig { frequency_hz: 3000.0, ..sig_res.clone() };
        engine.step_internal(0.016, &scope, &sig_low, &psu, &buf);
        let (_, label_low) = measure_phase_shift_deg(
            &engine.output_buffer[0..2048],
            &engine.output_buffer[2048..4096],
            (12.0 * scope.time_per_div) / 2048.0,
            3000.0,
        )
        .unwrap();
        assert_eq!(label_low, "Leading");

        // Above resonance (12 kHz): Inductive -> Lagging
        scope.time_per_div = 20e-6;
        let sig_high = SignalGenConfig { frequency_hz: 12_000.0, ..sig_res };
        engine.step_internal(0.016, &scope, &sig_high, &psu, &buf);
        let (_, label_high) = measure_phase_shift_deg(
            &engine.output_buffer[0..2048],
            &engine.output_buffer[2048..4096],
            (12.0 * scope.time_per_div) / 2048.0,
            12_000.0,
        )
        .unwrap();
        assert_eq!(label_high, "Lagging");
    }

    #[test]
    fn test_preset4_am_lowpass_filter_and_fft_amplitude() {
        let r = 330.0;
        let c = 0.1e-6;
        let fc_carrier = 50_000.0;
        let omega_c = 2.0 * PI * fc_carrier;

        let netlist_json = serde_json::json!({
            "wires": [],
            "groundNodes": [0],
            "sigGenOutNode": 1,
            "components": [
                { "id": "R1", "kind": "resistor", "nodeA": 1, "nodeB": 2, "value": r },
                { "id": "C1", "kind": "capacitor", "nodeA": 2, "nodeB": 0, "value": c }
            ],
            "scopeProbes": [
                { "channel": 0, "signalNode": 1, "groundNode": 0 },
                { "channel": 1, "signalNode": 2, "groundNode": 0 }
            ]
        })
        .to_string();

        let mut engine = CircuitEngine::new();
        engine.update_netlist(&netlist_json);

        let mut scope = default_scope();
        scope.time_per_div = 500e-6; // 6 ms total -> df = 166.67 Hz, Nyquist = 170.67 kHz
        scope.math_op = MathOperation::FFT;
        scope.fft_source = 0;

        let sig_gen = SignalGenConfig {
            output_enabled: true,
            waveform: WaveformType::Am,
            frequency_hz: fc_carrier,
            amplitude_vpp: 4.0,
            dc_offset_volts: 5.0,
            am_mod_index: 0.5,
            am_mod_freq_hz: 1_000.0,
            output_impedance_ohms: 0.1,
        };
        let psu = PowerSupplyConfig::default();
        let buf = BufferBoardConfig::default();

        let meta = engine.step_internal(0.016, &scope, &sig_gen, &psu, &buf);
        assert_eq!(meta.fft_peaks.len(), 3);
        let df = meta.fft_span_hz / (FFT_BINS as f64);
        assert!((meta.fft_peaks[0].frequency_hz - 49_000.0).abs() <= df);
        assert!((meta.fft_peaks[1].frequency_hz - 50_000.0).abs() <= df);
        assert!((meta.fft_peaks[2].frequency_hz - 51_000.0).abs() <= df);

        // Carrier amplitude 2.0 Vp -> Vrms = sqrt(2) = 1.4142 V -> +3.01 dBV
        assert!((meta.fft_peaks[1].magnitude - 3.01).abs() < 0.25);

        // Low-pass filter output Vpp is heavily attenuated compared to input
        let expected_h_c = 1.0 / (1.0 + (omega_c * r * c).powi(2)).sqrt();
        assert!(expected_h_c < 0.12);
        let out_vpp = meta.measurements[1].vpp.unwrap();
        let in_vpp = meta.measurements[0].vpp.unwrap();
        assert!(out_vpp / in_vpp < 0.15);

        // Autoset on AM targets 2-4 envelope cycles (1 kHz)
        let patch_json = engine.run_autoset(
            &serde_json::to_string(&scope).unwrap(),
            &serde_json::to_string(&sig_gen).unwrap(),
            &serde_json::to_string(&psu).unwrap(),
            &serde_json::to_string(&buf).unwrap(),
        );
        let patch: scope_dsp::AutosetPatch = serde_json::from_str(&patch_json).unwrap();
        let env_cycles = 12.0 * patch.time_per_div * sig_gen.am_mod_freq_hz;
        assert!((2.0..=4.0).contains(&env_cycles), "AM autoset envelope cycles={env_cycles}");
    }

    #[test]
    fn test_preset5_pulse_transient_rk4_vs_mna_and_analytical() {
        // RC square wave: R = 1 kOhm, C = 0.2 uF -> tau = 200 us, f = 500 Hz (half period 1 ms = 5*tau)
        let r = 1000.0;
        let c = 0.2e-6;
        let rc_net = serde_json::json!({
            "wires": [],
            "groundNodes": [0],
            "sigGenOutNode": 1,
            "components": [
                { "id": "R1", "kind": "resistor", "nodeA": 1, "nodeB": 2, "value": r },
                { "id": "C1", "kind": "capacitor", "nodeA": 2, "nodeB": 0, "value": c }
            ],
            "scopeProbes": [
                { "channel": 0, "signalNode": 1, "groundNode": 0 },
                { "channel": 1, "signalNode": 2, "groundNode": 0 }
            ]
        })
        .to_string();

        // Adding a high-value parallel bleed resistor (100 MOhm) forces MNA path while preserving RC physics
        let mna_net = serde_json::json!({
            "wires": [],
            "groundNodes": [0],
            "sigGenOutNode": 1,
            "components": [
                { "id": "R1", "kind": "resistor", "nodeA": 1, "nodeB": 2, "value": r },
                { "id": "C1", "kind": "capacitor", "nodeA": 2, "nodeB": 0, "value": c },
                { "id": "Rbleed", "kind": "resistor", "nodeA": 2, "nodeB": 0, "value": 1e8 }
            ],
            "scopeProbes": [
                { "channel": 0, "signalNode": 1, "groundNode": 0 },
                { "channel": 1, "signalNode": 2, "groundNode": 0 }
            ]
        })
        .to_string();

        let mut eng_rk4 = CircuitEngine::new();
        let mut eng_mna = CircuitEngine::new();
        eng_rk4.update_netlist(&rc_net);
        eng_mna.update_netlist(&mna_net);

        let mut scope = default_scope();
        scope.time_per_div = 500e-6;
        scope.channels[0].coupling = CouplingMode::DC;
        scope.channels[1].coupling = CouplingMode::DC;
        scope.trigger_level_volts = 4.0;

        let sig_gen = SignalGenConfig {
            output_enabled: true,
            waveform: WaveformType::Square,
            frequency_hz: 500.0,
            amplitude_vpp: 4.0,
            dc_offset_volts: 4.0,
            output_impedance_ohms: 0.1,
            ..Default::default()
        };
        let psu = PowerSupplyConfig::default();
        let buf = BufferBoardConfig::default();

        let meta_rk4 = eng_rk4.step_internal(0.0, &scope, &sig_gen, &psu, &buf);
        let meta_mna = eng_mna.step_internal(0.0, &scope, &sig_gen, &psu, &buf);

        assert_eq!(meta_rk4.trigger_status, "TD");
        assert_eq!(meta_mna.trigger_status, "TD");

        // Verify RK4 vs MNA RMS agreement < 0.5% on capacitor transient waveform
        let rms_rk4 = meta_rk4.measurements[1].v_rms.unwrap();
        let rms_mna = meta_mna.measurements[1].v_rms.unwrap();
        assert!(
            (rms_rk4 - rms_mna).abs() / rms_rk4 < 0.005,
            "RK4 {rms_rk4} vs MNA {rms_mna}"
        );

        // Verify exponential rise at t = tau (200 us after center rising edge at sample 1024)
        let dt_disp = (12.0 * scope.time_per_div) / 2048.0;
        let tau_samples = (r * c / dt_disp).round() as usize;
        let v_at_edge = eng_rk4.output_buffer[2048 + 1024] as f64;
        let v_at_tau = eng_rk4.output_buffer[2048 + 1024 + tau_samples] as f64;
        // Steady-state square wave between 2.0 V and 6.0 V: after 5*tau starts near 2.027 V, rises 63.21% toward 6.0 V
        let frac = (v_at_tau - v_at_edge) / (6.0 - v_at_edge);
        let expected_frac = 1.0 - (-1.0f64).exp();
        assert!((frac - expected_frac).abs() < 0.02, "RC step fraction {frac} vs {expected_frac}");
    }

    #[test]
    fn test_buffer_modes_psu_cc_scope_controls_and_faults() {
        let netlist_json = serde_json::json!({
            "wires": [],
            "groundNodes": [0],
            "sigGenOutNode": 1,
            "psuPosNode": 2,
            "psuNegNode": 0,
            "components": [
                { "id": "R1", "kind": "resistor", "nodeA": 3, "nodeB": 0, "value": 1000.0 },
                { "id": "R2", "kind": "resistor", "nodeA": 4, "nodeB": 0, "value": 1000.0 }
            ],
            "scopeProbes": [
                { "channel": 0, "signalNode": 3, "groundNode": 0 },
                { "channel": 1, "signalNode": 4, "groundNode": 0 }
            ]
        })
        .to_string();

        let mut engine = CircuitEngine::new();
        engine.update_netlist(&netlist_json);

        let mut scope = default_scope();
        scope.channels[0].coupling = CouplingMode::DC;
        scope.channels[1].coupling = CouplingMode::DC;
        scope.trigger_level_volts = 4.0;

        let sig_gen = SignalGenConfig {
            output_enabled: true,
            waveform: WaveformType::Sine,
            frequency_hz: 1000.0,
            amplitude_vpp: 4.0,
            dc_offset_volts: 4.0,
            output_impedance_ohms: 50.0,
            ..Default::default()
        };
        let psu = PowerSupplyConfig::default();
        let buf = BufferBoardConfig {
            switch_route: "VIN1".to_string(),
            vcc_node_id: Some(2),
            gnd_node_id: Some(0),
            signal_in_node_id: Some(1),
            vout1_node_id: Some(3),
            vout2_node_id: Some(4),
        };

        // 1. VIN1 active -> CH1 has 4 Vpp, CH2 = 0 V
        let m1 = engine.step_internal(0.016, &scope, &sig_gen, &psu, &buf);
        assert!(m1.buffer_power_led_on);
        assert!((m1.measurements[0].vpp.unwrap() - 4.0).abs() < 0.05);
        assert!(m1.measurements[1].vpp.unwrap() < 0.01);

        // 2. Hot-reload switchRoute -> VIN2 (value = 1.0)
        assert!(engine.patch_component_param("BUF", "switchRoute", 1.0));
        let m2 = engine.step_internal(0.016, &scope, &sig_gen, &psu, &buf);
        assert!(m2.measurements[0].vpp.unwrap() < 0.01);
        assert!((m2.measurements[1].vpp.unwrap() - 4.0).abs() < 0.05);

        // 3. PSU < 4.5 V -> Buffer OFF
        let psu_low = PowerSupplyConfig { power_on: true, voltage_set: 3.5, current_limit_amps: 0.5 };
        let m3 = engine.step_internal(0.016, &scope, &sig_gen, &psu_low, &buf);
        assert!(!m3.buffer_power_led_on);
        assert!(m3.warnings.iter().any(|w| w.code == "BUFFER_UNPOWERED"));
        assert!(m3.measurements[1].vpp.unwrap() < 0.01);

        // 4. Positive rail clipping (Voffset = 13.0 V on 15 V supply -> clips at 13.5 V)
        let sig_high_dc = SignalGenConfig { dc_offset_volts: 13.0, ..sig_gen.clone() };
        let m4 = engine.step_internal(0.016, &scope, &sig_high_dc, &psu, &buf);
        assert!(m4.warnings.iter().any(|w| w.code == "BUFFER_RAIL_CLIPPING"));
        assert!(m4.measurements[1].v_max.unwrap() <= 13.52);

        // 5. Scope AC coupling strips +4 V offset cleanly, GND coupling clamps to 0.0 V
        scope.channels[1].coupling = CouplingMode::AC;
        scope.trigger_source = 1;
        scope.trigger_level_volts = 0.0;
        let m5 = engine.step_internal(0.016, &scope, &sig_gen, &psu, &buf);
        assert!(m5.measurements[1].v_max.unwrap().abs() < 2.1);
        assert!(m5.measurements[1].v_min.unwrap() < -1.9);

        scope.channels[1].coupling = CouplingMode::GND;
        let m6 = engine.step_internal(0.016, &scope, &sig_gen, &psu, &buf);
        assert!(m6.measurements[1].vpp.unwrap() < 1e-6);

        // 6. Trigger out-of-range in NORMAL -> WAIT, STOP freeze holds buffer
        scope.channels[1].coupling = CouplingMode::DC;
        scope.trigger_level_volts = 10.0;
        scope.trigger_mode = TriggerMode::Normal;
        let m_wait = engine.step_internal(0.016, &scope, &sig_gen, &psu, &buf);
        assert_eq!(m_wait.trigger_status, "WAIT");

        scope.acquisition = AcquisitionState::STOP;
        let m_stop = engine.step_internal(0.016, &scope, &sig_gen, &psu, &buf);
        assert_eq!(m_stop.trigger_status, "STOP");

        // 7. PSU CC foldback when PSU + has heavy 5 Ohm load with 0.5 A current limit
        let cc_net = serde_json::json!({
            "wires": [],
            "groundNodes": [0],
            "psuPosNode": 1,
            "psuNegNode": 0,
            "components": [
                { "id": "Rshort", "kind": "resistor", "nodeA": 1, "nodeB": 0, "value": 5.0 }
            ],
            "scopeProbes": [
                { "channel": 0, "signalNode": 1, "groundNode": 0 }
            ]
        })
        .to_string();
        engine.update_netlist(&cc_net);
        let m_cc = engine.step_internal(0.016, &scope, &sig_gen, &psu, &BufferBoardConfig::default());
        assert_eq!(m_cc.psu_mode, "CC");
        assert!(m_cc.warnings.iter().any(|w| w.code == "PSU_CC_LIMIT"));
        assert!((m_cc.psu_actual_amps - 0.5).abs() < 0.01);
        assert!((m_cc.psu_actual_volts - 2.5).abs() < 0.05);
    }

    #[test]
    fn test_output_off_single_wait_multimeter_modes_and_ground_faults() {
        let netlist_json = serde_json::json!({
            "wires": [],
            "groundNodes": [0],
            "sigGenOutNode": 1,
            "components": [
                { "id": "R1", "kind": "resistor", "nodeA": 1, "nodeB": 2, "value": 22.0 },
                { "id": "C1", "kind": "capacitor", "nodeA": 2, "nodeB": 0, "value": 0.1e-6 }
            ],
            "scopeProbes": [
                { "channel": 0, "signalNode": 1, "groundNode": 0 },
                { "channel": 1, "signalNode": 2, "groundNode": 0 }
            ]
        })
        .to_string();

        let mut engine = CircuitEngine::new();
        engine.update_netlist(&netlist_json);
        let mut scope = default_scope();
        scope.channels[0].coupling = CouplingMode::DC;
        scope.channels[1].coupling = CouplingMode::DC;
        let psu = PowerSupplyConfig::default();
        let buf = BufferBoardConfig::default();

        // 1. OUTPUT OFF -> Hi-Z isolation, 0 V on circuit, Continuity beep (< 50 Ohm), CAP, OL
        let sig_off = SignalGenConfig {
            output_enabled: false,
            ..Default::default()
        };
        let m_off = engine.step_internal(0.016, &scope, &sig_off, &psu, &buf);
        assert!(m_off.measurements[0].vpp.unwrap() < 1e-6);

        let cont_yes: multimeter::MultimeterReading =
            serde_json::from_str(&engine.probe_multimeter("CONT", 1, 2)).unwrap();
        assert!(cont_yes.continuity_beep);
        assert_eq!(cont_yes.display_value, "22.00");

        let cap_read: multimeter::MultimeterReading =
            serde_json::from_str(&engine.probe_multimeter("CAP", 2, 0)).unwrap();
        assert_eq!(cap_read.unit, "nF");
        let cap_nf: f64 = cap_read.display_value.parse().unwrap();
        assert!((cap_nf - 100.0).abs() < 2.0);

        let ol_read: multimeter::MultimeterReading =
            serde_json::from_str(&engine.probe_multimeter("OHM", -1, 0)).unwrap();
        assert_eq!(ol_read.display_value, "OL");

        // 2. Active DC offset -> VDC readout & SINGLE_WAIT trigger capture
        let sig_on = SignalGenConfig {
            output_enabled: true,
            waveform: WaveformType::Sine,
            frequency_hz: 1000.0,
            amplitude_vpp: 4.0,
            dc_offset_volts: 4.0,
            output_impedance_ohms: 0.1,
            ..Default::default()
        };
        scope.acquisition = AcquisitionState::SingleWait;
        scope.trigger_level_volts = 4.0;
        let m_sgl = engine.step_internal(0.016, &scope, &sig_on, &psu, &buf);
        assert_eq!(m_sgl.trigger_status, "STOP");

        let vdc_read: multimeter::MultimeterReading =
            serde_json::from_str(&engine.probe_multimeter("VDC", 2, 0)).unwrap();
        let vdc: f64 = vdc_read.display_value.parse().unwrap();
        assert!((vdc - 4.0).abs() < 0.05);

        // 3. AUTO free-run drift when trigger is out-of-bounds
        scope.acquisition = AcquisitionState::RUN;
        scope.trigger_mode = TriggerMode::Auto;
        scope.trigger_level_volts = 12.0;
        let m_auto = engine.step_internal(0.016, &scope, &sig_on, &psu, &buf);
        assert_eq!(m_auto.trigger_status, "AUTO");

        // 4. Lower-rail clipping (Voffset = 0 V via Buffer)
        let buf_net = serde_json::json!({
            "wires": [],
            "groundNodes": [0],
            "sigGenOutNode": 1,
            "psuPosNode": 2,
            "psuNegNode": 0,
            "components": [
                { "id": "Rload", "kind": "resistor", "nodeA": 3, "nodeB": 0, "value": 1000.0 }
            ],
            "scopeProbes": [
                { "channel": 0, "signalNode": 3, "groundNode": 0 }
            ]
        })
        .to_string();
        engine.update_netlist(&buf_net);
        let buf_cfg = BufferBoardConfig {
            switch_route: "VIN1".to_string(),
            vcc_node_id: Some(2),
            gnd_node_id: Some(0),
            signal_in_node_id: Some(1),
            vout1_node_id: Some(3),
            vout2_node_id: None,
        };
        let sig_zero_off = SignalGenConfig {
            dc_offset_volts: 0.0,
            output_impedance_ohms: 50.0,
            ..sig_on.clone()
        };
        scope.trigger_level_volts = 0.5;
        let m_clip = engine.step_internal(0.016, &scope, &sig_zero_off, &psu, &buf_cfg);
        assert!(m_clip.warnings.iter().any(|w| w.code == "BUFFER_RAIL_CLIPPING"));
        assert!(m_clip.measurements[0].v_min.unwrap() >= -0.02);

        // 5. Common-Ground Short + Floating GND warnings
        let short_net = serde_json::json!({
            "wires": [],
            "groundNodes": [0],
            "sigGenOutNode": 1,
            "components": [
                { "id": "C1", "kind": "capacitor", "nodeA": 1, "nodeB": 2, "value": 0.1e-6 },
                { "id": "R1", "kind": "resistor", "nodeA": 2, "nodeB": 0, "value": 1000.0 }
            ],
            "scopeProbes": [
                { "channel": 0, "signalNode": 1, "groundNode": 0 },
                { "channel": 1, "signalNode": 2, "groundNode": 2 }
            ]
        })
        .to_string();
        engine.update_netlist(&short_net);
        let m_short = engine.step_internal(0.016, &scope, &sig_on, &psu, &BufferBoardConfig::default());
        assert!(m_short.warnings.iter().any(|w| w.code == "COMMON_GROUND_SHORT"));
        assert!(m_short.measurements[1].vpp.unwrap() < 0.02);

        let float_net = serde_json::json!({
            "wires": [],
            "groundNodes": [0],
            "sigGenOutNode": 1,
            "components": [
                { "id": "R1", "kind": "resistor", "nodeA": 1, "nodeB": 0, "value": 1000.0 }
            ],
            "scopeProbes": [
                { "channel": 0, "signalNode": 1, "groundNode": null }
            ]
        })
        .to_string();
        engine.update_netlist(&float_net);
        let m_float = engine.step_internal(0.016, &scope, &sig_on, &psu, &BufferBoardConfig::default());
        assert!(m_float.warnings.iter().any(|w| w.code == "FLOATING_GROUND"));

        // 6. Hot-reload passive value in-place
        assert!(engine.patch_component_param("R1", "resistance", 2200.0));
        assert_eq!(engine.output_buffer_len(), 11_264);
    }
}
