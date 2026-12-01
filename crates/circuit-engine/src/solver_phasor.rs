use num_complex::Complex64;

use crate::component::{add_rhs_complex, ComplexMatrix, ComponentBox};

#[derive(Debug, Clone, Copy)]
pub struct SourceStamp {
    pub node_pos: usize,
    pub impedance_ohms: f64,
    pub phasor_volts: Complex64,
}

#[derive(Debug, Clone, Copy)]
pub struct BufferPhasorStamp {
    pub powered: bool,
    pub signal_in_node: Option<usize>,
    pub active_out_node: Option<usize>,
    pub inactive_out_node: Option<usize>,
}

/// Solves nodal voltages Y(j*omega) * V = I for all canonical nodes 0..=num_nodes.
pub fn solve_ac_nodes(
    num_nodes: usize,
    components: &[ComponentBox],
    sources: &[SourceStamp],
    buffer_stamp: Option<BufferPhasorStamp>,
    omega: f64,
) -> Vec<Complex64> {
    if num_nodes == 0 {
        return vec![Complex64::new(0.0, 0.0)];
    }

    let mut y = ComplexMatrix::new(num_nodes);
    let mut rhs = vec![Complex64::new(0.0, 0.0); num_nodes];

    for comp in components {
        comp.as_stamp().stamp_phasor(omega, &mut y, &mut rhs);
    }

    for src in sources {
        if src.node_pos >= 1 && src.node_pos <= num_nodes {
            let ys = Complex64::new(1.0 / src.impedance_ohms.max(1e-6), 0.0);
            y.add(src.node_pos, src.node_pos, ys);
            add_rhs_complex(&mut rhs, src.node_pos, ys * src.phasor_volts);
        }
    }

    if let Some(buf) = buffer_stamp {
        if let Some(sig_in) = buf.signal_in_node {
            // High input impedance (1 MOhm) presented to the Signal Generator.
            y.add(sig_in, sig_in, Complex64::new(1e-6, 0.0));
        }
        if let Some(active_out) = buf.active_out_node {
            if buf.powered {
                if let Some(sig_in) = buf.signal_in_node {
                    // Unilateral unity-gain VCVS with 1 Ohm output impedance.
                    let g_out = Complex64::new(1.0, 0.0);
                    y.add(active_out, active_out, g_out);
                    y.add(active_out, sig_in, -g_out);
                } else {
                    // Input floating -> output held near 0 V with 100 kOhm pulldown.
                    y.add(active_out, active_out, Complex64::new(1e-5, 0.0));
                }
            } else {
                // Unpowered buffer output drops to 0.0 V via 100 Ohm clamp.
                y.add(active_out, active_out, Complex64::new(0.01, 0.0));
            }
        }
        if let Some(inactive_out) = buf.inactive_out_node {
            y.add(inactive_out, inactive_out, Complex64::new(1e-5, 0.0));
        }
    }

    // Minimal gmin conductance to prevent singularity on isolated floating nodes.
    let gmin = Complex64::new(1e-12, 0.0);
    for node in 1..=num_nodes {
        y.add(node, node, gmin);
    }

    y.solve_nodal(&rhs)
        .unwrap_or_else(|| vec![Complex64::new(0.0, 0.0); num_nodes + 1])
}

/// Evaluates sinusoidal steady-state node voltages across `times_sec`.
/// Convention: source is v(t) = v_offset + v_peak * sin(omega * t + theta_0).
pub fn evaluate_sine_nodes(
    num_nodes: usize,
    components: &[ComponentBox],
    sig_gen_node: Option<usize>,
    sig_gen_r_out: f64,
    psu_node: Option<usize>,
    psu_volts: f64,
    buffer_stamp: Option<BufferPhasorStamp>,
    v_offset: f64,
    v_peak: f64,
    freq_hz: f64,
    theta_0: f64,
    times_sec: &[f64],
) -> Vec<Vec<f64>> {
    // 1. DC operating point (omega = 0)
    let mut dc_sources = Vec::new();
    if let Some(n) = sig_gen_node {
        dc_sources.push(SourceStamp {
            node_pos: n,
            impedance_ohms: sig_gen_r_out,
            phasor_volts: Complex64::new(v_offset, 0.0),
        });
    }
    if let Some(n) = psu_node {
        dc_sources.push(SourceStamp {
            node_pos: n,
            impedance_ohms: 0.01,
            phasor_volts: Complex64::new(psu_volts, 0.0),
        });
    }
    let dc_nodes = solve_ac_nodes(num_nodes, components, &dc_sources, buffer_stamp, 0.0);

    // 2. AC phasor (omega = 2 * pi * f)
    // sin(phi) = Re(-j * e^{j*phi})
    let omega = 2.0 * std::f64::consts::PI * freq_hz.max(1e-3);
    let mut ac_sources = Vec::new();
    if let Some(n) = sig_gen_node {
        ac_sources.push(SourceStamp {
            node_pos: n,
            impedance_ohms: sig_gen_r_out,
            phasor_volts: Complex64::new(0.0, -v_peak),
        });
    }
    let ac_nodes = solve_ac_nodes(num_nodes, components, &ac_sources, buffer_stamp, omega);

    let mut out = vec![vec![0.0; times_sec.len()]; num_nodes + 1];
    for (ti, &t) in times_sec.iter().enumerate() {
        let phase = omega * t + theta_0;
        let rot = Complex64::new(phase.cos(), phase.sin());
        for node in 1..=num_nodes {
            let v_dc = dc_nodes[node].re;
            let v_ac = (ac_nodes[node] * rot).re;
            out[node][ti] = v_dc + v_ac;
        }
    }
    out
}

/// Evaluates AM steady-state node voltages via 4-tone complex linear superposition:
/// w = 0, w_c, w_c - w_mod, w_c + w_mod (PRD §2.3.3).
pub fn evaluate_am_nodes(
    num_nodes: usize,
    components: &[ComponentBox],
    sig_gen_node: Option<usize>,
    sig_gen_r_out: f64,
    psu_node: Option<usize>,
    psu_volts: f64,
    buffer_stamp: Option<BufferPhasorStamp>,
    v_offset: f64,
    v_carrier_peak: f64,
    mod_index: f64,
    f_carrier_hz: f64,
    f_mod_hz: f64,
    theta_c0: f64,
    theta_m0: f64,
    times_sec: &[f64],
) -> Vec<Vec<f64>> {
    let omega_c = 2.0 * std::f64::consts::PI * f_carrier_hz.max(1.0);
    let omega_m = 2.0 * std::f64::consts::PI * f_mod_hz.max(0.1);
    let omega_low = (omega_c - omega_m).abs().max(1e-3);
    let omega_high = omega_c + omega_m;

    let mut dc_sources = Vec::new();
    if let Some(n) = sig_gen_node {
        dc_sources.push(SourceStamp {
            node_pos: n,
            impedance_ohms: sig_gen_r_out,
            phasor_volts: Complex64::new(v_offset, 0.0),
        });
    }
    if let Some(n) = psu_node {
        dc_sources.push(SourceStamp {
            node_pos: n,
            impedance_ohms: 0.01,
            phasor_volts: Complex64::new(psu_volts, 0.0),
        });
    }
    let dc_nodes = solve_ac_nodes(num_nodes, components, &dc_sources, buffer_stamp, 0.0);

    let make_tone = |phasor: Complex64, omega: f64| -> Vec<Complex64> {
        let mut s = Vec::new();
        if let Some(n) = sig_gen_node {
            s.push(SourceStamp {
                node_pos: n,
                impedance_ohms: sig_gen_r_out,
                phasor_volts: phasor,
            });
        }
        solve_ac_nodes(num_nodes, components, &s, buffer_stamp, omega)
    };

    // v_c * sin(w_c*t) -> phasor -j * v_c
    let carrier_nodes = make_tone(Complex64::new(0.0, -v_carrier_peak), omega_c);
    // +0.5 * m * v_c * cos((w_c - w_m)*t) -> phasor +0.5 * m * v_c
    let sideband_amp = 0.5 * mod_index * v_carrier_peak;
    let low_nodes = make_tone(Complex64::new(sideband_amp, 0.0), omega_low);
    // -0.5 * m * v_c * cos((w_c + w_m)*t) -> phasor -0.5 * m * v_c
    let high_nodes = make_tone(Complex64::new(-sideband_amp, 0.0), omega_high);

    let mut out = vec![vec![0.0; times_sec.len()]; num_nodes + 1];
    for (ti, &t) in times_sec.iter().enumerate() {
        let pc = omega_c * t + theta_c0;
        let pm = omega_m * t + theta_m0;
        let pl = pc - pm;
        let ph = pc + pm;

        let rot_c = Complex64::new(pc.cos(), pc.sin());
        let rot_l = Complex64::new(pl.cos(), pl.sin());
        let rot_h = Complex64::new(ph.cos(), ph.sin());

        for node in 1..=num_nodes {
            let v = dc_nodes[node].re
                + (carrier_nodes[node] * rot_c).re
                + (low_nodes[node] * rot_l).re
                + (high_nodes[node] * rot_h).re;
            out[node][ti] = v;
        }
    }
    out
}
