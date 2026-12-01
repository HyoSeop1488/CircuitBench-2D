use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BufferBoardConfig {
    pub switch_route: String,
    pub vcc_node_id: Option<usize>,
    pub gnd_node_id: Option<usize>,
    pub signal_in_node_id: Option<usize>,
    pub vout1_node_id: Option<usize>,
    pub vout2_node_id: Option<usize>,
}

impl Default for BufferBoardConfig {
    fn default() -> Self {
        Self {
            switch_route: "VIN1".to_string(),
            vcc_node_id: None,
            gnd_node_id: None,
            signal_in_node_id: None,
            vout1_node_id: None,
            vout2_node_id: None,
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct BufferEvalState {
    pub powered: bool,
    pub v_cc: f64,
    pub v_min_rail: f64,
    pub v_max_rail: f64,
    pub route_is_vin1: bool,
}

/// Evaluates NE5532 single-supply buffer power gating and swing rails.
/// Requires PSU ON, valid +Vcc and GND node connections, and Vcc >= 4.5 V.
pub fn evaluate_buffer(
    config: &BufferBoardConfig,
    psu_actual_volts: f64,
    psu_power_on: bool,
) -> BufferEvalState {
    let has_power_wiring = config.vcc_node_id.is_some() && config.gnd_node_id.is_some();
    let powered = psu_power_on && has_power_wiring && psu_actual_volts >= 4.5;
    let v_cc = if powered { psu_actual_volts } else { 0.0 };
    let v_max_rail = if powered { (v_cc - 1.5).max(0.0) } else { 0.0 };
    let route_is_vin1 = config.switch_route != "VIN2";
    BufferEvalState {
        powered,
        v_cc,
        v_min_rail: 0.0,
        v_max_rail,
        route_is_vin1,
    }
}

/// Applies NE5532 single-supply rail clipping [0.0 V, V_cc - 1.5 V].
#[inline]
pub fn clip_sample(v_in: f64, state: &BufferEvalState) -> (f64, bool) {
    if !state.powered {
        return (0.0, false);
    }
    let clipped = v_in < (state.v_min_rail - 1e-6) || v_in > (state.v_max_rail + 1e-6);
    (v_in.clamp(state.v_min_rail, state.v_max_rail), clipped)
}

#[inline]
pub fn will_waveform_clip(v_min: f64, v_max: f64, state: &BufferEvalState) -> bool {
    if !state.powered {
        return false;
    }
    v_min < (state.v_min_rail - 1e-6) || v_max > (state.v_max_rail + 1e-6)
}
