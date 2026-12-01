use num_complex::Complex64;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ParamKey {
    Resistance,
    Capacitance,
    Inductance,
    SwitchRoute,
}

impl ParamKey {
    pub fn from_str(s: &str) -> Option<Self> {
        match s {
            "resistance" => Some(Self::Resistance),
            "capacitance" => Some(Self::Capacitance),
            "inductance" => Some(Self::Inductance),
            "switchRoute" => Some(Self::SwitchRoute),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IntegrationMode {
    Trapezoidal,
    BackwardEuler,
}

#[derive(Debug, Clone, Copy, Default)]
pub struct ComponentState {
    pub v_prev: f64,
    pub i_prev: f64,
}

/// Dense real matrix for MNA transient solves (nodes 1..=n mapped to 0..n).
#[derive(Debug, Clone)]
pub struct RealMatrix {
    pub n: usize,
    pub data: Vec<f64>,
}

impl RealMatrix {
    pub fn new(n: usize) -> Self {
        Self {
            n,
            data: vec![0.0; n * n],
        }
    }

    #[inline]
    pub fn add(&mut self, row_node: usize, col_node: usize, val: f64) {
        if row_node == 0 || col_node == 0 || row_node > self.n || col_node > self.n {
            return;
        }
        let r = row_node - 1;
        let c = col_node - 1;
        self.data[r * self.n + c] += val;
    }

    #[inline]
    pub fn add_two_terminal(&mut self, node_a: usize, node_b: usize, g: f64) {
        self.add(node_a, node_a, g);
        self.add(node_b, node_b, g);
        self.add(node_a, node_b, -g);
        self.add(node_b, node_a, -g);
    }

    /// Solves G * x = rhs via Gaussian elimination with partial pivoting.
    /// Returns nodal vector of length `n + 1` where index 0 is GND (0.0 V).
    pub fn solve_nodal(&self, rhs: &[f64]) -> Option<Vec<f64>> {
        if self.n == 0 {
            return Some(vec![0.0]);
        }
        let n = self.n;
        let mut a = self.data.clone();
        let mut b = rhs[..n].to_vec();

        for k in 0..n {
            let mut pivot_row = k;
            let mut max_val = a[k * n + k].abs();
            for i in (k + 1)..n {
                let v = a[i * n + k].abs();
                if v > max_val {
                    max_val = v;
                    pivot_row = i;
                }
            }
            if max_val < 1e-18 {
                return None;
            }
            if pivot_row != k {
                for j in k..n {
                    a.swap(k * n + j, pivot_row * n + j);
                }
                b.swap(k, pivot_row);
            }
            let pivot = a[k * n + k];
            let bk = b[k];
            for i in (k + 1)..n {
                let factor = a[i * n + k] / pivot;
                if factor.abs() < 1e-30 {
                    continue;
                }
                a[i * n + k] = 0.0;
                for j in (k + 1)..n {
                    let akj = a[k * n + j];
                    a[i * n + j] -= factor * akj;
                }
                b[i] -= factor * bk;
            }
        }

        let mut x = vec![0.0; n];
        for i in (0..n).rev() {
            let mut sum = b[i];
            for j in (i + 1)..n {
                sum -= a[i * n + j] * x[j];
            }
            x[i] = sum / a[i * n + i];
        }

        let mut nodal = Vec::with_capacity(n + 1);
        nodal.push(0.0);
        nodal.extend_from_slice(&x);
        Some(nodal)
    }
}

/// Dense complex admittance matrix for AC phasor analysis (nodes 1..=n mapped to 0..n).
#[derive(Debug, Clone)]
pub struct ComplexMatrix {
    pub n: usize,
    pub data: Vec<Complex64>,
}

impl ComplexMatrix {
    pub fn new(n: usize) -> Self {
        Self {
            n,
            data: vec![Complex64::new(0.0, 0.0); n * n],
        }
    }

    #[inline]
    pub fn add(&mut self, row_node: usize, col_node: usize, val: Complex64) {
        if row_node == 0 || col_node == 0 || row_node > self.n || col_node > self.n {
            return;
        }
        let r = row_node - 1;
        let c = col_node - 1;
        self.data[r * self.n + c] += val;
    }

    #[inline]
    pub fn add_two_terminal(&mut self, node_a: usize, node_b: usize, y: Complex64) {
        self.add(node_a, node_a, y);
        self.add(node_b, node_b, y);
        self.add(node_a, node_b, -y);
        self.add(node_b, node_a, -y);
    }

    /// Solves Y * V = rhs via Gaussian elimination with partial pivoting.
    /// Returns nodal vector of length `n + 1` where index 0 is GND (0 + 0j).
    pub fn solve_nodal(&self, rhs: &[Complex64]) -> Option<Vec<Complex64>> {
        if self.n == 0 {
            return Some(vec![Complex64::new(0.0, 0.0)]);
        }
        let n = self.n;
        let mut a = self.data.clone();
        let mut b = rhs[..n].to_vec();

        for k in 0..n {
            let mut pivot_row = k;
            let mut max_norm = a[k * n + k].norm();
            for i in (k + 1)..n {
                let v = a[i * n + k].norm();
                if v > max_norm {
                    max_norm = v;
                    pivot_row = i;
                }
            }
            if max_norm < 1e-18 {
                return None;
            }
            if pivot_row != k {
                for j in k..n {
                    a.swap(k * n + j, pivot_row * n + j);
                }
                b.swap(k, pivot_row);
            }
            let pivot = a[k * n + k];
            let bk = b[k];
            for i in (k + 1)..n {
                let factor = a[i * n + k] / pivot;
                if factor.norm() < 1e-30 {
                    continue;
                }
                a[i * n + k] = Complex64::new(0.0, 0.0);
                for j in (k + 1)..n {
                    let akj = a[k * n + j];
                    a[i * n + j] -= factor * akj;
                }
                b[i] -= factor * bk;
            }
        }

        let mut x = vec![Complex64::new(0.0, 0.0); n];
        for i in (0..n).rev() {
            let mut sum = b[i];
            for j in (i + 1)..n {
                sum -= a[i * n + j] * x[j];
            }
            x[i] = sum / a[i * n + i];
        }

        let mut nodal = Vec::with_capacity(n + 1);
        nodal.push(Complex64::new(0.0, 0.0));
        nodal.extend_from_slice(&x);
        Some(nodal)
    }
}

#[inline]
pub fn add_rhs_real(rhs: &mut [f64], node: usize, val: f64) {
    if node >= 1 && node <= rhs.len() {
        rhs[node - 1] += val;
    }
}

#[inline]
pub fn add_rhs_complex(rhs: &mut [Complex64], node: usize, val: Complex64) {
    if node >= 1 && node <= rhs.len() {
        rhs[node - 1] += val;
    }
}

/// Companion-model stamp contract implemented by every linear or reactive primitive.
pub trait ComponentStamp {
    fn id(&self) -> &str;
    fn nodes(&self) -> (usize, usize);
    fn stamp_phasor(&self, omega: f64, y_matrix: &mut ComplexMatrix, rhs: &mut [Complex64]);
    fn stamp_mna_transient(
        &self,
        dt: f64,
        mode: IntegrationMode,
        prev_state: &ComponentState,
        g_matrix: &mut RealMatrix,
        rhs: &mut [f64],
    );
    fn hot_reload_param(&mut self, param: ParamKey, value: f64) -> bool;
    fn update_state(
        &self,
        dt: f64,
        mode: IntegrationMode,
        node_voltages: &[f64],
        state: &mut ComponentState,
    );
}

#[derive(Debug, Clone)]
pub struct Resistor {
    pub id: String,
    pub node_a: usize,
    pub node_b: usize,
    pub resistance: f64,
}

impl ComponentStamp for Resistor {
    fn id(&self) -> &str {
        &self.id
    }

    fn nodes(&self) -> (usize, usize) {
        (self.node_a, self.node_b)
    }

    fn stamp_phasor(&self, _omega: f64, y_matrix: &mut ComplexMatrix, _rhs: &mut [Complex64]) {
        let g = 1.0 / self.resistance.max(1e-6);
        y_matrix.add_two_terminal(self.node_a, self.node_b, Complex64::new(g, 0.0));
    }

    fn stamp_mna_transient(
        &self,
        _dt: f64,
        _mode: IntegrationMode,
        _prev_state: &ComponentState,
        g_matrix: &mut RealMatrix,
        _rhs: &mut [f64],
    ) {
        let g = 1.0 / self.resistance.max(1e-6);
        g_matrix.add_two_terminal(self.node_a, self.node_b, g);
    }

    fn hot_reload_param(&mut self, param: ParamKey, value: f64) -> bool {
        if param == ParamKey::Resistance && value.is_finite() && value > 0.0 {
            self.resistance = value;
            true
        } else {
            false
        }
    }

    fn update_state(
        &self,
        _dt: f64,
        _mode: IntegrationMode,
        node_voltages: &[f64],
        state: &mut ComponentState,
    ) {
        let va = node_voltages.get(self.node_a).copied().unwrap_or(0.0);
        let vb = node_voltages.get(self.node_b).copied().unwrap_or(0.0);
        let v = va - vb;
        state.v_prev = v;
        state.i_prev = v / self.resistance.max(1e-6);
    }
}

#[derive(Debug, Clone)]
pub struct Capacitor {
    pub id: String,
    pub node_a: usize,
    pub node_b: usize,
    pub capacitance: f64,
}

impl ComponentStamp for Capacitor {
    fn id(&self) -> &str {
        &self.id
    }

    fn nodes(&self) -> (usize, usize) {
        (self.node_a, self.node_b)
    }

    fn stamp_phasor(&self, omega: f64, y_matrix: &mut ComplexMatrix, _rhs: &mut [Complex64]) {
        let y = Complex64::new(0.0, omega * self.capacitance.max(1e-15));
        y_matrix.add_two_terminal(self.node_a, self.node_b, y);
    }

    fn stamp_mna_transient(
        &self,
        dt: f64,
        mode: IntegrationMode,
        prev_state: &ComponentState,
        g_matrix: &mut RealMatrix,
        rhs: &mut [f64],
    ) {
        let h = dt.max(1e-12);
        let c = self.capacitance.max(1e-15);
        let (gc, i_eq) = match mode {
            IntegrationMode::Trapezoidal => {
                let gc = (2.0 * c) / h;
                (gc, gc * prev_state.v_prev + prev_state.i_prev)
            }
            IntegrationMode::BackwardEuler => {
                let gc = c / h;
                (gc, gc * prev_state.v_prev)
            }
        };
        g_matrix.add_two_terminal(self.node_a, self.node_b, gc);
        add_rhs_real(rhs, self.node_a, i_eq);
        add_rhs_real(rhs, self.node_b, -i_eq);
    }

    fn hot_reload_param(&mut self, param: ParamKey, value: f64) -> bool {
        if param == ParamKey::Capacitance && value.is_finite() && value > 0.0 {
            self.capacitance = value;
            true
        } else {
            false
        }
    }

    fn update_state(
        &self,
        dt: f64,
        mode: IntegrationMode,
        node_voltages: &[f64],
        state: &mut ComponentState,
    ) {
        let h = dt.max(1e-12);
        let c = self.capacitance.max(1e-15);
        let va = node_voltages.get(self.node_a).copied().unwrap_or(0.0);
        let vb = node_voltages.get(self.node_b).copied().unwrap_or(0.0);
        let v_next = va - vb;
        let i_next = match mode {
            IntegrationMode::Trapezoidal => {
                let gc = (2.0 * c) / h;
                let i_eq = gc * state.v_prev + state.i_prev;
                gc * v_next - i_eq
            }
            IntegrationMode::BackwardEuler => {
                let gc = c / h;
                gc * (v_next - state.v_prev)
            }
        };
        state.v_prev = v_next;
        state.i_prev = i_next;
    }
}

/// Real inductor modeled as ideal inductance L in series with hidden winding resistance R_L.
#[derive(Debug, Clone)]
pub struct Inductor {
    pub id: String,
    pub node_a: usize,
    pub node_b: usize,
    pub inductance: f64,
    pub series_resistance: f64,
}

impl ComponentStamp for Inductor {
    fn id(&self) -> &str {
        &self.id
    }

    fn nodes(&self) -> (usize, usize) {
        (self.node_a, self.node_b)
    }

    fn stamp_phasor(&self, omega: f64, y_matrix: &mut ComplexMatrix, _rhs: &mut [Complex64]) {
        let r_l = self.series_resistance.max(1e-4);
        let l = self.inductance.max(1e-12);
        let z = Complex64::new(r_l, omega * l);
        let y = Complex64::new(1.0, 0.0) / z;
        y_matrix.add_two_terminal(self.node_a, self.node_b, y);
    }

    fn stamp_mna_transient(
        &self,
        dt: f64,
        mode: IntegrationMode,
        prev_state: &ComponentState,
        g_matrix: &mut RealMatrix,
        rhs: &mut [f64],
    ) {
        let h = dt.max(1e-12);
        let l = self.inductance.max(1e-12);
        let r_l = self.series_resistance.max(1e-4);
        let (g_eq, i_eq) = match mode {
            IntegrationMode::Trapezoidal => {
                let two_l_h = (2.0 * l) / h;
                let r_eq = r_l + two_l_h;
                let g_eq = 1.0 / r_eq;
                let i_eq = g_eq * (prev_state.v_prev + (two_l_h - r_l) * prev_state.i_prev);
                (g_eq, i_eq)
            }
            IntegrationMode::BackwardEuler => {
                let l_h = l / h;
                let r_eq = r_l + l_h;
                let g_eq = 1.0 / r_eq;
                let i_eq = g_eq * l_h * prev_state.i_prev;
                (g_eq, i_eq)
            }
        };
        g_matrix.add_two_terminal(self.node_a, self.node_b, g_eq);
        add_rhs_real(rhs, self.node_a, -i_eq);
        add_rhs_real(rhs, self.node_b, i_eq);
    }

    fn hot_reload_param(&mut self, param: ParamKey, value: f64) -> bool {
        match param {
            ParamKey::Inductance if value.is_finite() && value > 0.0 => {
                self.inductance = value;
                true
            }
            ParamKey::Resistance if value.is_finite() && value >= 0.0 => {
                self.series_resistance = value;
                true
            }
            _ => false,
        }
    }

    fn update_state(
        &self,
        dt: f64,
        mode: IntegrationMode,
        node_voltages: &[f64],
        state: &mut ComponentState,
    ) {
        let h = dt.max(1e-12);
        let l = self.inductance.max(1e-12);
        let r_l = self.series_resistance.max(1e-4);
        let va = node_voltages.get(self.node_a).copied().unwrap_or(0.0);
        let vb = node_voltages.get(self.node_b).copied().unwrap_or(0.0);
        let v_next = va - vb;
        let (g_eq, i_eq) = match mode {
            IntegrationMode::Trapezoidal => {
                let two_l_h = (2.0 * l) / h;
                let r_eq = r_l + two_l_h;
                let g_eq = 1.0 / r_eq;
                let i_eq = g_eq * (state.v_prev + (two_l_h - r_l) * state.i_prev);
                (g_eq, i_eq)
            }
            IntegrationMode::BackwardEuler => {
                let l_h = l / h;
                let r_eq = r_l + l_h;
                let g_eq = 1.0 / r_eq;
                let i_eq = g_eq * l_h * state.i_prev;
                (g_eq, i_eq)
            }
        };
        state.v_prev = v_next;
        state.i_prev = g_eq * v_next + i_eq;
    }
}

#[derive(Debug, Clone)]
pub enum ComponentBox {
    Resistor(Resistor),
    Capacitor(Capacitor),
    Inductor(Inductor),
}

impl ComponentBox {
    pub fn as_stamp(&self) -> &dyn ComponentStamp {
        match self {
            Self::Resistor(c) => c,
            Self::Capacitor(c) => c,
            Self::Inductor(c) => c,
        }
    }

    pub fn as_stamp_mut(&mut self) -> &mut dyn ComponentStamp {
        match self {
            Self::Resistor(c) => c,
            Self::Capacitor(c) => c,
            Self::Inductor(c) => c,
        }
    }
}
