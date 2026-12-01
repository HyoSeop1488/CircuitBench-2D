use std::collections::HashMap;

use crate::component::{add_rhs_real, ComponentBox, ComponentState, IntegrationMode, RealMatrix};

#[derive(Debug, Clone, Default)]
pub struct MnaTransientState {
    pub component_states: HashMap<String, ComponentState>,
}

impl MnaTransientState {
    pub fn reset(&mut self) {
        self.component_states.clear();
    }
}

#[derive(Debug, Clone, Copy)]
pub struct TransientSource {
    pub node_pos: usize,
    pub impedance_ohms: f64,
    pub voltage: f64,
}

/// Executes one MNA transient step using Trapezoidal or Backward-Euler companion models.
/// Returns nodal voltages of length `num_nodes + 1` (index 0 = 0.0 V).
pub fn step_mna(
    num_nodes: usize,
    components: &[ComponentBox],
    state: &mut MnaTransientState,
    sources: &[TransientSource],
    dt: f64,
    mode: IntegrationMode,
) -> Vec<f64> {
    if num_nodes == 0 {
        return vec![0.0];
    }

    let mut g = RealMatrix::new(num_nodes);
    let mut rhs = vec![0.0; num_nodes];

    for comp in components {
        let id = comp.as_stamp().id();
        let prev = state.component_states.get(id).copied().unwrap_or_default();
        comp.as_stamp()
            .stamp_mna_transient(dt, mode, &prev, &mut g, &mut rhs);
    }

    for src in sources {
        if src.node_pos >= 1 && src.node_pos <= num_nodes {
            let gs = 1.0 / src.impedance_ohms.max(1e-6);
            g.add(src.node_pos, src.node_pos, gs);
            add_rhs_real(&mut rhs, src.node_pos, gs * src.voltage);
        }
    }

    for node in 1..=num_nodes {
        g.add(node, node, 1e-12);
    }

    let nodal = g.solve_nodal(&rhs).unwrap_or_else(|| vec![0.0; num_nodes + 1]);

    for comp in components {
        let id = comp.as_stamp().id().to_string();
        let entry = state.component_states.entry(id).or_default();
        comp.as_stamp().update_state(dt, mode, &nodal, entry);
    }

    nodal
}
