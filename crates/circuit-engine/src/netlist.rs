use std::collections::{HashMap, HashSet, VecDeque};

use serde::{Deserialize, Serialize};

use crate::component::{Capacitor, ComponentBox, Inductor, ParamKey, Resistor};

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum NetlistComponentKind {
    Resistor,
    Capacitor,
    Inductor,
    Wire,
    VoltageSource,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetlistComponent {
    pub id: String,
    pub kind: NetlistComponentKind,
    pub node_a: usize,
    pub node_b: usize,
    pub value: f64,
    #[serde(default)]
    pub series_resistance: Option<f64>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScopeProbeBinding {
    pub channel: usize,
    pub signal_node: Option<usize>,
    pub ground_node: Option<usize>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct NetlistPayload {
    #[serde(default)]
    pub wires: Vec<[usize; 2]>,
    #[serde(default)]
    pub ground_nodes: Vec<usize>,
    pub sig_gen_out_node: Option<usize>,
    pub psu_pos_node: Option<usize>,
    pub psu_neg_node: Option<usize>,
    #[serde(default)]
    pub components: Vec<NetlistComponent>,
    #[serde(default)]
    pub scope_probes: Vec<ScopeProbeBinding>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticWarning {
    pub code: String,
    pub severity: String,
    pub message: String,
    pub affected_nodes: Vec<usize>,
}

/// Disjoint-set (Union-Find) data structure for breadboard bus & wire graph merging.
#[derive(Debug, Clone)]
pub struct UnionFind {
    parent: HashMap<usize, usize>,
    rank: HashMap<usize, usize>,
}

impl UnionFind {
    pub fn new() -> Self {
        Self {
            parent: HashMap::new(),
            rank: HashMap::new(),
        }
    }

    pub fn add(&mut self, x: usize) {
        if !self.parent.contains_key(&x) {
            self.parent.insert(x, x);
            self.rank.insert(x, 0);
        }
    }

    pub fn find(&mut self, x: usize) -> usize {
        self.add(x);
        let p = self.parent[&x];
        if p != x {
            let root = self.find(p);
            self.parent.insert(x, root);
            return root;
        }
        p
    }

    pub fn union(&mut self, a: usize, b: usize) {
        let ra = self.find(a);
        let rb = self.find(b);
        if ra == rb {
            return;
        }
        let rank_a = self.rank[&ra];
        let rank_b = self.rank[&rb];
        if rank_a < rank_b {
            self.parent.insert(ra, rb);
        } else if rank_a > rank_b {
            self.parent.insert(rb, ra);
        } else {
            self.parent.insert(rb, ra);
            self.rank.insert(ra, rank_a + 1);
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct CompiledNetlist {
    pub num_nodes: usize,
    pub raw_to_canonical: HashMap<usize, usize>,
    pub components: Vec<ComponentBox>,
    pub sig_gen_out_node: Option<usize>,
    pub psu_pos_node: Option<usize>,
    pub psu_neg_node: Option<usize>,
    pub scope_signal_nodes: [Option<usize>; 4],
    pub scope_floating_channels: [bool; 4],
    pub warnings: Vec<DiagnosticWarning>,
}

impl CompiledNetlist {
    pub fn compile(payload: &NetlistPayload) -> Self {
        let mut uf = UnionFind::new();
        uf.add(0);

        for &g in &payload.ground_nodes {
            uf.union(0, g);
        }
        if let Some(neg) = payload.psu_neg_node {
            uf.union(0, neg);
        }
        for &[a, b] in &payload.wires {
            uf.union(a, b);
        }
        for comp in &payload.components {
            uf.add(comp.node_a);
            uf.add(comp.node_b);
            if comp.kind == NetlistComponentKind::Wire {
                uf.union(comp.node_a, comp.node_b);
            }
        }
        if let Some(n) = payload.sig_gen_out_node {
            uf.add(n);
        }
        if let Some(n) = payload.psu_pos_node {
            uf.add(n);
        }
        for probe in &payload.scope_probes {
            if let Some(s) = probe.signal_node {
                uf.add(s);
            }
            if let Some(g) = probe.ground_node {
                uf.add(g);
            }
        }

        let gnd_root = uf.find(0);
        let mut all_nodes: Vec<usize> = uf.parent.keys().copied().collect();
        all_nodes.sort_unstable();

        let mut root_to_canonical: HashMap<usize, usize> = HashMap::new();
        root_to_canonical.insert(gnd_root, 0);
        let mut next_id = 1usize;

        let mut raw_to_canonical = HashMap::new();
        for raw in all_nodes {
            let root = uf.find(raw);
            let canon = *root_to_canonical.entry(root).or_insert_with(|| {
                let id = next_id;
                next_id += 1;
                id
            });
            raw_to_canonical.insert(raw, canon);
        }

        let num_nodes = next_id - 1;
        let resolve = |raw: Option<usize>| -> Option<usize> {
            raw.and_then(|r| raw_to_canonical.get(&r).copied())
        };

        let mut components = Vec::new();
        for comp in &payload.components {
            let na = raw_to_canonical.get(&comp.node_a).copied().unwrap_or(0);
            let nb = raw_to_canonical.get(&comp.node_b).copied().unwrap_or(0);
            if na == nb {
                continue;
            }
            match comp.kind {
                NetlistComponentKind::Resistor => {
                    components.push(ComponentBox::Resistor(Resistor {
                        id: comp.id.clone(),
                        node_a: na,
                        node_b: nb,
                        resistance: comp.value.max(1e-6),
                    }));
                }
                NetlistComponentKind::Capacitor => {
                    components.push(ComponentBox::Capacitor(Capacitor {
                        id: comp.id.clone(),
                        node_a: na,
                        node_b: nb,
                        capacitance: comp.value.max(1e-15),
                    }));
                }
                NetlistComponentKind::Inductor => {
                    components.push(ComponentBox::Inductor(Inductor {
                        id: comp.id.clone(),
                        node_a: na,
                        node_b: nb,
                        inductance: comp.value.max(1e-12),
                        series_resistance: comp.series_resistance.unwrap_or(15.0).max(1e-4),
                    }));
                }
                NetlistComponentKind::Wire | NetlistComponentKind::VoltageSource => {}
            }
        }

        let mut warnings = Vec::new();
        let mut scope_signal_nodes = [None, None, None, None];
        let mut scope_ground_nodes = [None, None, None, None];

        for probe in &payload.scope_probes {
            if probe.channel < 4 {
                scope_signal_nodes[probe.channel] = resolve(probe.signal_node);
                scope_ground_nodes[probe.channel] = resolve(probe.ground_node);
            }
        }

        // Common-Ground Oscilloscope Rule enforcement:
        // All CH1-CH4 black ground clips share bench common GND (Node 0).
        // If any ground clip lands on a non-GND node while GND already exists (or another clip differs),
        // inject a real 0.1 Ohm short into the netlist and emit COMMON_GROUND_SHORT.
        let has_bench_ground = !payload.ground_nodes.is_empty()
            || payload.psu_neg_node.is_some()
            || scope_ground_nodes.iter().any(|g| *g == Some(0));

        let non_zero_gnds: Vec<(usize, usize)> = scope_ground_nodes
            .iter()
            .enumerate()
            .filter_map(|(ch, g)| g.filter(|&node| node != 0).map(|node| (ch, node)))
            .collect();

        if !non_zero_gnds.is_empty() && (has_bench_ground || non_zero_gnds.len() > 1) {
            let mut shorted_nodes = Vec::new();
            for (ch, node) in non_zero_gnds {
                components.push(ComponentBox::Resistor(Resistor {
                    id: format!("__common_gnd_short_ch{}", ch + 1),
                    node_a: node,
                    node_b: 0,
                    resistance: 0.1,
                }));
                if !shorted_nodes.contains(&node) {
                    shorted_nodes.push(node);
                }
            }
            if !shorted_nodes.contains(&0) {
                shorted_nodes.push(0);
            }
            warnings.push(DiagnosticWarning {
                code: "COMMON_GROUND_SHORT".to_string(),
                severity: "danger".to_string(),
                message: "Common-Ground Short detected: oscilloscope ground clips are internally bonded to bench GND (Node 0). Place the sense resistor on the GND side or use MATH (CH1 - CH2).".to_string(),
                affected_nodes: shorted_nodes,
            });
        }

        // Build adjacency list from Node 0 through components to detect electrically floating nodes.
        let mut adj: HashMap<usize, Vec<usize>> = HashMap::new();
        for comp in &components {
            let (na, nb) = comp.as_stamp().nodes();
            adj.entry(na).or_default().push(nb);
            adj.entry(nb).or_default().push(na);
        }
        let mut reachable_from_gnd: HashSet<usize> = HashSet::new();
        let mut queue = VecDeque::new();
        reachable_from_gnd.insert(0);
        queue.push_back(0);
        while let Some(curr) = queue.pop_front() {
            if let Some(neighbors) = adj.get(&curr) {
                for &next in neighbors {
                    if reachable_from_gnd.insert(next) {
                        queue.push_back(next);
                    }
                }
            }
        }

        let any_active_signal_probe = scope_signal_nodes.iter().any(|s| s.is_some());
        let any_scope_ground_clip = scope_ground_nodes.iter().any(|g| g.is_some());
        let mut scope_floating_channels = [false; 4];
        let mut floating_nodes = Vec::new();

        if !payload.scope_probes.is_empty() && any_active_signal_probe && !any_scope_ground_clip {
            for ch in 0..4 {
                if let Some(sig) = scope_signal_nodes[ch] {
                    scope_floating_channels[ch] = true;
                    if !floating_nodes.contains(&sig) {
                        floating_nodes.push(sig);
                    }
                }
            }
        }

        let sig_gen_canon = resolve(payload.sig_gen_out_node);

        for ch in 0..4 {
            if let Some(sig) = scope_signal_nodes[ch] {
                if sig != 0 && !reachable_from_gnd.contains(&sig) && sig_gen_canon != Some(sig) {
                    scope_floating_channels[ch] = true;
                    if !floating_nodes.contains(&sig) {
                        floating_nodes.push(sig);
                    }
                }
            }
        }

        if !floating_nodes.is_empty() {
            warnings.push(DiagnosticWarning {
                code: "FLOATING_GROUND".to_string(),
                severity: "warning".to_string(),
                message: "Floating GND reference detected: attach an oscilloscope black ground clip and verify the circuit return path to bench GND.".to_string(),
                affected_nodes: floating_nodes,
            });
        }

        let psu_pos_node = resolve(payload.psu_pos_node);
        let psu_neg_node = resolve(payload.psu_neg_node);

        Self {
            num_nodes,
            raw_to_canonical,
            components,
            sig_gen_out_node: sig_gen_canon,
            psu_pos_node,
            psu_neg_node,
            scope_signal_nodes,
            scope_floating_channels,
            warnings,
        }
    }

    pub fn resolve_node(&self, raw: Option<usize>) -> Option<usize> {
        raw.and_then(|r| self.raw_to_canonical.get(&r).copied())
    }

    /// Patches a single component value in-place without reconstructing the netlist or clearing state.
    pub fn patch_param(&mut self, component_id: &str, param: ParamKey, value: f64) -> bool {
        let mut updated = false;
        for comp in &mut self.components {
            if comp.as_stamp().id() == component_id {
                if comp.as_stamp_mut().hot_reload_param(param, value) {
                    updated = true;
                }
            }
        }
        updated
    }
}
