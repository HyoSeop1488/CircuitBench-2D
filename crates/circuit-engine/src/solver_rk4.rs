use crate::component::ComponentBox;

#[derive(Debug, Clone, Copy)]
pub enum SeriesTopology {
    Rc { r: f64, c: f64 },
    Rl { r_sense: f64, r_inductor: f64, l: f64 },
    Rlc { r_sense: f64, r_inductor: f64, l: f64, c: f64 },
}

#[derive(Debug, Clone, Copy, Default)]
pub struct Rk4State {
    pub v_c: f64,
    pub i_l: f64,
}

#[derive(Debug, Clone, Copy, Default)]
pub struct SeriesOutputs {
    pub v_r: f64,
    pub v_c: f64,
    pub v_l: f64,
    pub current: f64,
}

#[derive(Debug, Clone, Copy)]
pub enum SeriesElementKind {
    Resistor(f64),
    Capacitor(f64),
    Inductor { l: f64, r_l: f64 },
}

#[derive(Debug, Clone, Copy)]
pub struct SeriesChainLink {
    pub node_from: usize,
    pub node_to: usize,
    pub kind: SeriesElementKind,
}

#[derive(Debug, Clone)]
pub struct DetectedSeriesCircuit {
    pub drive_node: usize,
    pub chain: Vec<SeriesChainLink>,
    pub topology: SeriesTopology,
    pub r_source: f64,
}

impl SeriesTopology {
    pub fn tau_min(&self) -> f64 {
        match *self {
            Self::Rc { r, c } => (r.max(1e-3) * c.max(1e-12)).max(1e-9),
            Self::Rl {
                r_sense,
                r_inductor,
                l,
            } => (l.max(1e-12) / (r_sense + r_inductor).max(1e-3)).max(1e-9),
            Self::Rlc {
                r_sense,
                r_inductor,
                l,
                c,
            } => {
                let r_tot = (r_sense + r_inductor).max(1e-3);
                let tau_rl = l.max(1e-12) / r_tot;
                let tau_rc = r_tot * c.max(1e-12);
                let tau_lc = (l.max(1e-12) * c.max(1e-12)).sqrt();
                tau_rl.min(tau_rc).min(tau_lc).max(1e-9)
            }
        }
    }

    pub fn deriv(&self, state: Rk4State, v_in: f64) -> Rk4State {
        match *self {
            Self::Rc { r, c } => {
                let dv_c = (v_in - state.v_c) / (r.max(1e-3) * c.max(1e-12));
                Rk4State {
                    v_c: dv_c,
                    i_l: 0.0,
                }
            }
            Self::Rl {
                r_sense,
                r_inductor,
                l,
            } => {
                let r_tot = (r_sense + r_inductor).max(1e-3);
                let di_l = (v_in - r_tot * state.i_l) / l.max(1e-12);
                Rk4State {
                    v_c: 0.0,
                    i_l: di_l,
                }
            }
            Self::Rlc {
                r_sense,
                r_inductor,
                l,
                c,
            } => {
                let r_tot = (r_sense + r_inductor).max(1e-3);
                let dv_c = state.i_l / c.max(1e-12);
                let di_l = (v_in - state.v_c - r_tot * state.i_l) / l.max(1e-12);
                Rk4State {
                    v_c: dv_c,
                    i_l: di_l,
                }
            }
        }
    }

    pub fn outputs(&self, state: Rk4State, v_in: f64) -> SeriesOutputs {
        match *self {
            Self::Rc { r, .. } => {
                let v_r = v_in - state.v_c;
                SeriesOutputs {
                    v_r,
                    v_c: state.v_c,
                    v_l: 0.0,
                    current: v_r / r.max(1e-3),
                }
            }
            Self::Rl {
                r_sense,
                r_inductor,
                ..
            } => {
                let v_r = state.i_l * r_sense;
                let v_l = v_in - state.i_l * (r_sense + r_inductor);
                SeriesOutputs {
                    v_r,
                    v_c: 0.0,
                    v_l,
                    current: state.i_l,
                }
            }
            Self::Rlc {
                r_sense,
                r_inductor,
                ..
            } => {
                let v_r = state.i_l * r_sense;
                let v_l = v_in - state.v_c - state.i_l * (r_sense + r_inductor);
                SeriesOutputs {
                    v_r,
                    v_c: state.v_c,
                    v_l,
                    current: state.i_l,
                }
            }
        }
    }
}

/// Detects whether all components form a canonical single-loop series RC, RL, or RLC chain
/// from `drive_node` down to `Node 0` (GND). Returns `None` for parallel/ladder/shorted nets.
pub fn detect_canonical_series(
    num_nodes: usize,
    components: &[ComponentBox],
    drive_node: usize,
    r_source: f64,
) -> Option<DetectedSeriesCircuit> {
    if drive_node == 0 || drive_node > num_nodes || components.is_empty() {
        return None;
    }

    let mut adj: Vec<Vec<(usize, usize)>> = vec![Vec::new(); num_nodes + 1];
    for (idx, comp) in components.iter().enumerate() {
        let (na, nb) = comp.as_stamp().nodes();
        if comp.as_stamp().id().starts_with("__common_gnd_short_") {
            return None;
        }
        if na > num_nodes || nb > num_nodes || na == nb {
            return None;
        }
        adj[na].push((nb, idx));
        adj[nb].push((na, idx));
    }

    if adj[drive_node].len() != 1 || adj[0].len() != 1 {
        return None;
    }

    let mut visited = vec![false; num_nodes + 1];
    let mut chain = Vec::with_capacity(components.len());
    let mut curr = drive_node;
    let mut prev_comp: Option<usize> = None;

    while curr != 0 {
        visited[curr] = true;
        let neighbors = &adj[curr];
        let expected_deg = if curr == drive_node { 1 } else { 2 };
        if neighbors.len() != expected_deg {
            return None;
        }

        let &(next_node, comp_idx) = neighbors
            .iter()
            .find(|&&(_, idx)| Some(idx) != prev_comp)?;

        if next_node != 0 && visited[next_node] {
            return None;
        }

        let kind = match &components[comp_idx] {
            ComponentBox::Resistor(r) => SeriesElementKind::Resistor(r.resistance),
            ComponentBox::Capacitor(c) => SeriesElementKind::Capacitor(c.capacitance),
            ComponentBox::Inductor(l) => SeriesElementKind::Inductor {
                l: l.inductance,
                r_l: l.series_resistance,
            },
        };

        chain.push(SeriesChainLink {
            node_from: curr,
            node_to: next_node,
            kind,
        });

        curr = next_node;
        prev_comp = Some(comp_idx);
    }

    if chain.len() != components.len() {
        return None;
    }

    let mut r_resistors = 0.0;
    let mut r_inductors = 0.0;
    let mut total_l = 0.0;
    let mut cap_val = 0.0;
    let mut num_c = 0usize;
    let mut num_l = 0usize;

    for link in &chain {
        match link.kind {
            SeriesElementKind::Resistor(r) => r_resistors += r,
            SeriesElementKind::Capacitor(c) => {
                num_c += 1;
                cap_val = c;
            }
            SeriesElementKind::Inductor { l, r_l } => {
                num_l += 1;
                total_l += l;
                r_inductors += r_l;
            }
        }
    }

    if num_c > 1 || (num_c + num_l) == 0 {
        return None;
    }

    let topology = if num_c == 1 && num_l == 0 {
        SeriesTopology::Rc {
            r: r_source + r_resistors,
            c: cap_val,
        }
    } else if num_c == 0 && num_l >= 1 {
        SeriesTopology::Rl {
            r_sense: r_source + r_resistors,
            r_inductor: r_inductors,
            l: total_l,
        }
    } else {
        SeriesTopology::Rlc {
            r_sense: r_source + r_resistors,
            r_inductor: r_inductors,
            l: total_l,
            c: cap_val,
        }
    };

    Some(DetectedSeriesCircuit {
        drive_node,
        chain,
        topology,
        r_source,
    })
}

/// Evaluates all node voltages `0..=num_nodes` along a canonical series chain from `Node 0` upward.
pub fn evaluate_chain_nodes(
    detected: &DetectedSeriesCircuit,
    state: Rk4State,
    v_src: f64,
    num_nodes: usize,
) -> Vec<f64> {
    let mut nodal = vec![0.0; num_nodes + 1];
    let d = detected.topology.deriv(state, v_src);
    let outs = detected.topology.outputs(state, v_src);
    let current = outs.current;
    let di_dt = d.i_l;

    let mut v_acc = 0.0;
    for link in detected.chain.iter().rev() {
        let dv = match link.kind {
            SeriesElementKind::Resistor(r) => current * r,
            SeriesElementKind::Capacitor(_) => state.v_c,
            SeriesElementKind::Inductor { l, r_l } => current * r_l + l * di_dt,
        };
        v_acc += dv;
        if link.node_from <= num_nodes {
            nodal[link.node_from] = v_acc;
        }
    }
    nodal
}

/// Evaluates a square wave with realistic finite rise/fall time (~50 ns, clamped to 2% of period).
#[inline]
pub fn eval_square_finite_rise(phi: f64, v_peak: f64, freq_hz: f64) -> f64 {
    let pi = std::f64::consts::PI;
    let two_pi = 2.0 * pi;
    let tr_frac = (50e-9 * freq_hz.max(1e-3)).min(0.02);
    let half = (pi * tr_frac).max(1e-6);

    if phi < half {
        v_peak * (phi / half)
    } else if phi < pi - half {
        v_peak
    } else if phi <= pi + half {
        v_peak * ((pi - phi) / half)
    } else if phi < two_pi - half {
        -v_peak
    } else {
        v_peak * ((phi - two_pi) / half)
    }
}

/// Advances state-space RK4 over `dt` using stable internal sub-steps h <= tau_min / 20.
pub fn step_rk4<F: Fn(f64) -> f64>(
    topo: &SeriesTopology,
    state: &mut Rk4State,
    t0: f64,
    dt: f64,
    v_in_fn: F,
) -> SeriesOutputs {
    if dt <= 0.0 {
        return topo.outputs(*state, v_in_fn(t0));
    }
    let max_h = (topo.tau_min() / 20.0).max(1e-9);
    let sub_steps = ((dt / max_h).ceil() as usize).clamp(1, 2000);
    let h = dt / (sub_steps as f64);

    let mut t = t0;
    for _ in 0..sub_steps {
        let s = *state;
        let k1 = topo.deriv(s, v_in_fn(t));
        let k2 = topo.deriv(
            Rk4State {
                v_c: s.v_c + 0.5 * h * k1.v_c,
                i_l: s.i_l + 0.5 * h * k1.i_l,
            },
            v_in_fn(t + 0.5 * h),
        );
        let k3 = topo.deriv(
            Rk4State {
                v_c: s.v_c + 0.5 * h * k2.v_c,
                i_l: s.i_l + 0.5 * h * k2.i_l,
            },
            v_in_fn(t + 0.5 * h),
        );
        let k4 = topo.deriv(
            Rk4State {
                v_c: s.v_c + h * k3.v_c,
                i_l: s.i_l + h * k3.i_l,
            },
            v_in_fn(t + h),
        );

        state.v_c += (h / 6.0) * (k1.v_c + 2.0 * k2.v_c + 2.0 * k3.v_c + k4.v_c);
        state.i_l += (h / 6.0) * (k1.i_l + 2.0 * k2.i_l + 2.0 * k3.i_l + k4.i_l);
        t += h;
    }

    topo.outputs(*state, v_in_fn(t0 + dt))
}
