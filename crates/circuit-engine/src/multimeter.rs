use num_complex::Complex64;
use serde::{Deserialize, Serialize};

use crate::component::{add_rhs_complex, add_rhs_real, ComplexMatrix, ComponentBox, RealMatrix};
use crate::netlist::CompiledNetlist;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MultimeterReading {
    pub display_value: String,
    pub unit: String,
    pub continuity_beep: bool,
    pub live_circuit_blocked: bool,
}

/// Deterministic PRNG (xorshift64) mapping a session seed to R_inductor in [6.0, 30.0] Ohm.
pub fn generate_inductor_resistance(seed: u64) -> f64 {
    let mut x = if seed == 0 { 0x9E37_79B9_7F4A_7C15 } else { seed };
    x ^= x << 13;
    x ^= x >> 7;
    x ^= x << 17;
    let unit = ((x >> 11) as f64) / ((1u64 << 53) as f64);
    6.0 + unit * 24.0
}

pub fn format_resistance(ohms: f64) -> (String, String) {
    if !ohms.is_finite() || ohms > 40.0e6 {
        ("OL".to_string(), "".to_string())
    } else if ohms >= 1.0e6 {
        (format!("{:.3}", ohms / 1.0e6), "MΩ".to_string())
    } else if ohms >= 1.0e3 {
        (format!("{:.3}", ohms / 1.0e3), "kΩ".to_string())
    } else {
        (format!("{:.2}", ohms), "Ω".to_string())
    }
}

pub fn format_capacitance(farads: f64) -> (String, String) {
    if !farads.is_finite() || farads < 1e-12 {
        ("0.00".to_string(), "nF".to_string())
    } else if farads >= 1.0e-3 {
        (format!("{:.3}", farads * 1.0e3), "mF".to_string())
    } else if farads >= 1.0e-6 {
        (format!("{:.3}", farads * 1.0e6), "µF".to_string())
    } else {
        (format!("{:.2}", farads * 1.0e9), "nF".to_string())
    }
}

pub fn format_inductance(henries: f64) -> (String, String) {
    if !henries.is_finite() || henries < 1e-8 {
        ("0.0".to_string(), "µH".to_string())
    } else if henries >= 1.0 {
        (format!("{:.3}", henries), "H".to_string())
    } else if henries >= 1.0e-3 {
        (format!("{:.3}", henries * 1.0e3), "mH".to_string())
    } else {
        (format!("{:.1}", henries * 1.0e6), "µH".to_string())
    }
}

pub fn format_voltage(volts: f64) -> (String, String) {
    if volts.abs() < 1.0 {
        (format!("{:.1}", volts * 1.0e3), "mV".to_string())
    } else {
        (format!("{:.3}", volts), "V".to_string())
    }
}

/// Computes equivalent DC resistance between canonical nodes `node_a` and `node_b`
/// (treating inductors as their internal series winding resistance R_inductor).
fn measure_dc_resistance(
    netlist: &CompiledNetlist,
    node_a: usize,
    node_b: usize,
) -> Option<f64> {
    if node_a == node_b {
        return Some(0.0);
    }
    // Shift canonical nodes 0..=num_nodes to 1..=(num_nodes + 1) so Node 0 is solvable too.
    let n = netlist.num_nodes + 1;
    let a = node_a + 1;
    let b = node_b + 1;

    let mut g = RealMatrix::new(n);
    let mut rhs = vec![0.0; n];

    for comp in &netlist.components {
        match comp {
            ComponentBox::Resistor(r) => {
                g.add_two_terminal(r.node_a + 1, r.node_b + 1, 1.0 / r.resistance.max(1e-6));
            }
            ComponentBox::Inductor(l) => {
                g.add_two_terminal(
                    l.node_a + 1,
                    l.node_b + 1,
                    1.0 / l.series_resistance.max(1e-4),
                );
            }
            ComponentBox::Capacitor(_) => {}
        }
    }

    // Clamp probe B to 0 V reference and inject 1 A into probe A.
    g.add(b, b, 1e12);
    for node in 1..=n {
        g.add(node, node, 1e-12);
    }
    add_rhs_real(&mut rhs, a, 1.0);

    let nodal = g.solve_nodal(&rhs)?;
    let r_eq = nodal[a] - nodal[b];
    if r_eq > 1e8 || !r_eq.is_finite() {
        None
    } else {
        Some(r_eq.max(0.0))
    }
}

/// Computes small-signal complex impedance Z_ab at test frequency `f_test = 1 kHz`.
fn measure_ac_impedance(
    netlist: &CompiledNetlist,
    node_a: usize,
    node_b: usize,
    freq_hz: f64,
) -> Option<Complex64> {
    if node_a == node_b {
        return Some(Complex64::new(0.0, 0.0));
    }
    let n = netlist.num_nodes + 1;
    let a = node_a + 1;
    let b = node_b + 1;
    let omega = 2.0 * std::f64::consts::PI * freq_hz;

    let mut y = ComplexMatrix::new(n);
    let mut rhs = vec![Complex64::new(0.0, 0.0); n];

    for comp in &netlist.components {
        match comp {
            ComponentBox::Resistor(r) => {
                let g = Complex64::new(1.0 / r.resistance.max(1e-6), 0.0);
                y.add_two_terminal(r.node_a + 1, r.node_b + 1, g);
            }
            ComponentBox::Capacitor(c) => {
                let yc = Complex64::new(0.0, omega * c.capacitance.max(1e-15));
                y.add_two_terminal(c.node_a + 1, c.node_b + 1, yc);
            }
            ComponentBox::Inductor(l) => {
                let z = Complex64::new(l.series_resistance.max(1e-4), omega * l.inductance.max(1e-12));
                y.add_two_terminal(l.node_a + 1, l.node_b + 1, Complex64::new(1.0, 0.0) / z);
            }
        }
    }

    y.add(b, b, Complex64::new(1e12, 0.0));
    for node in 1..=n {
        y.add(node, node, Complex64::new(1e-12, 0.0));
    }
    add_rhs_complex(&mut rhs, a, Complex64::new(1.0, 0.0));

    let nodal = y.solve_nodal(&rhs)?;
    let z_eq = nodal[a] - nodal[b];
    if z_eq.norm() > 1e8 || !z_eq.re.is_finite() || !z_eq.im.is_finite() {
        None
    } else {
        Some(z_eq)
    }
}

fn differential_dc_and_ac_rms(
    snapshots: &[Vec<f64>],
    node_a: usize,
    node_b: usize,
) -> (f64, f64) {
    let snap_a = snapshots.get(node_a);
    let snap_b = snapshots.get(node_b);
    let len = match (snap_a, snap_b) {
        (Some(a), Some(b)) => a.len().min(b.len()),
        (Some(a), None) if node_b == 0 => a.len(),
        (None, Some(b)) if node_a == 0 => b.len(),
        _ => 0,
    };
    if len == 0 {
        return (0.0, 0.0);
    }

    let mut sum = 0.0;
    for i in 0..len {
        let va = snap_a.and_then(|s| s.get(i).copied()).unwrap_or(0.0);
        let vb = snap_b.and_then(|s| s.get(i).copied()).unwrap_or(0.0);
        sum += va - vb;
    }
    let dc_mean = sum / (len as f64);

    let mut sq = 0.0;
    for i in 0..len {
        let va = snap_a.and_then(|s| s.get(i).copied()).unwrap_or(0.0);
        let vb = snap_b.and_then(|s| s.get(i).copied()).unwrap_or(0.0);
        let d = (va - vb) - dc_mean;
        sq += d * d;
    }
    let ac_rms = (sq / (len as f64)).sqrt();
    (dc_mean, ac_rms)
}

pub fn probe_multimeter(
    mode: &str,
    raw_node_a: Option<usize>,
    raw_node_b: Option<usize>,
    netlist: &CompiledNetlist,
    live_node_snapshots: &[Vec<f64>],
) -> MultimeterReading {
    let node_a = netlist.resolve_node(raw_node_a);
    let node_b = netlist.resolve_node(raw_node_b);

    let (Some(na), Some(nb)) = (node_a, node_b) else {
        return match mode {
            "OHM" | "CONT" => MultimeterReading {
                display_value: "OL".to_string(),
                unit: "".to_string(),
                continuity_beep: false,
                live_circuit_blocked: false,
            },
            "CAP" => MultimeterReading {
                display_value: "0.00".to_string(),
                unit: "nF".to_string(),
                continuity_beep: false,
                live_circuit_blocked: false,
            },
            "IND" => MultimeterReading {
                display_value: "0.0".to_string(),
                unit: "µH".to_string(),
                continuity_beep: false,
                live_circuit_blocked: false,
            },
            _ => MultimeterReading {
                display_value: "0.000".to_string(),
                unit: "V".to_string(),
                continuity_beep: false,
                live_circuit_blocked: false,
            },
        };
    };

    let (v_dc_diff, v_ac_rms_diff) = differential_dc_and_ac_rms(live_node_snapshots, na, nb);
    let v_diff_live = v_dc_diff.abs() + v_ac_rms_diff;

    // Live-circuit protection on passive measurements (PRD §2.4.3).
    if matches!(mode, "OHM" | "CAP" | "IND" | "CONT") && v_diff_live > 0.2 {
        return MultimeterReading {
            display_value: "ERR: LIVE".to_string(),
            unit: "".to_string(),
            continuity_beep: false,
            live_circuit_blocked: true,
        };
    }

    match mode {
        "OHM" | "CONT" => {
            if let Some(r_eq) = measure_dc_resistance(netlist, na, nb) {
                let (val, unit) = format_resistance(r_eq);
                let beep = mode == "CONT" && r_eq < 50.0;
                MultimeterReading {
                    display_value: val,
                    unit,
                    continuity_beep: beep,
                    live_circuit_blocked: false,
                }
            } else {
                MultimeterReading {
                    display_value: "OL".to_string(),
                    unit: "".to_string(),
                    continuity_beep: false,
                    live_circuit_blocked: false,
                }
            }
        }
        "CAP" => {
            let f_test = 1000.0;
            let omega = 2.0 * std::f64::consts::PI * f_test;
            let c_est = measure_ac_impedance(netlist, na, nb, f_test)
                .map(|z| {
                    let y = Complex64::new(1.0, 0.0) / z;
                    if y.im > 0.0 { y.im / omega } else { 0.0 }
                })
                .unwrap_or(0.0);
            let (val, unit) = format_capacitance(c_est);
            MultimeterReading {
                display_value: val,
                unit,
                continuity_beep: false,
                live_circuit_blocked: false,
            }
        }
        "IND" => {
            let f_test = 1000.0;
            let omega = 2.0 * std::f64::consts::PI * f_test;
            let l_est = measure_ac_impedance(netlist, na, nb, f_test)
                .map(|z| if z.im > 0.0 { z.im / omega } else { 0.0 })
                .unwrap_or(0.0);
            let (val, unit) = format_inductance(l_est);
            MultimeterReading {
                display_value: val,
                unit,
                continuity_beep: false,
                live_circuit_blocked: false,
            }
        }
        "VDC" => {
            let (val, unit) = format_voltage(v_dc_diff);
            MultimeterReading {
                display_value: val,
                unit,
                continuity_beep: false,
                live_circuit_blocked: false,
            }
        }
        "VAC" => {
            let (val, unit) = format_voltage(v_ac_rms_diff);
            MultimeterReading {
                display_value: val,
                unit,
                continuity_beep: false,
                live_circuit_blocked: false,
            }
        }
        _ => MultimeterReading {
            display_value: "OL".to_string(),
            unit: "".to_string(),
            continuity_beep: false,
            live_circuit_blocked: false,
        },
    }
}
