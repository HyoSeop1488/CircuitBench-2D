# Product Requirements Document (PRD): CircuitBench 2D

**Document Version:** 1.1  
**Status:** Draft — Pending Review & Approval  
**Companion Specifications:** [DESIGN.md](./DESIGN.md) · [AGENTS.md](../AGENTS.md) · [PROGRESS.md](./PROGRESS.md)  
**Target Platform:** Modern Web Browsers (Chrome, Firefox, Safari, Edge) with Tauri v2 Desktop Packaging Readiness  

---

## 1. Executive Summary & Product Vision

### 1.1 Purpose & Problem Statement
University students preparing for Basic Science hardware practical examinations in AC/DC circuits face a significant preparation bottleneck: physical benchtop laboratory equipment—specifically digital storage oscilloscopes (e.g., Rigol DS1054Z), precision function generators, regulated DC power supplies, and custom op-amp buffer boards—is far too expensive for home practice. As a result, students often enter practical exams with limited hands-on fluency in:

1. **Physical breadboard wiring** and translating schematic diagrams onto solderless terminal strips without shorts or floating nodes.
2. **Pre-lab component characterization** using a handheld digital multimeter—most critically measuring real-world parasitic parameters such as an inductor's internal winding resistance ($R_{\text{inductor}}$) before building a circuit.
3. **Instrument front-panel operation**, including oscilloscope trigger stabilization, `Volts/Div` and `Time/Div` scaling, `AC/DC/GND` coupling, and single-supply DC offset configuration ($V_{\text{offset}}$) to prevent op-amp rail clipping.
4. **Quantitative phase-shift measurement**, using oscilloscope vertical time cursors (`Cursor 1` & `Cursor 2`) to extract time delay ($\Delta\tau$) and phase angle ($\varphi = 360^\circ \times f \times \Delta\tau$) and identify whether a voltage waveform is **Leading** or **Lagging**.
5. **Real-world safety and measurement constraints**, especially the **Common-Ground Oscilloscope Rule** that dictates why the current-sensing resistor $R$ must be placed on the `GND` side of a series network.

### 1.2 Product Vision
Build a physically accurate, zero-bloat, browser-based **Virtual AC/DC Electronics Lab Workbench** where **every single button, rotary knob, slide switch, banana jack, BNC connector, and breadboard hole works functionally rather than cosmetically**. Powered by a hybrid **Rust + WebAssembly** physics engine (with an automatic TypeScript fallback for restricted environments), the workbench delivers deterministic 60 FPS oscilloscope rendering, realistic hardware edge cases, guided exam presets, and a fault-injection troubleshooting simulator.

### 1.3 Target Audience & Personas
- **Primary Persona — Undergraduate Lab Student:** Needs a realistic home workbench to rehearse exam wiring, multimeter checks, knob tuning, and $\Delta\tau / \varphi$ calculations ahead of a timed practical exam.
- **Secondary Persona — Lab Instructor / Teaching Assistant:** Needs a reliable visual teaching aid to demonstrate common student mistakes (e.g., $V_{\text{offset}} = 0\text{ V}$ rail clipping, ground-loop shorts, unmeasured $R_{\text{inductor}}$ skewing phase shift, untriggered jittering scope traces) and share reproducible exam presets.

---

## 2. Functional Research & Simulator Benchmarking

To ensure authentic operational fidelity rather than toy animations, every subsystem in this product is benchmarked against established browser-based electronics simulators and real benchtop hardware manuals.

### 2.1 Comparative Simulator Benchmark Matrix

| Subsystem | Benchmarked Reference(s) | Strengths Adopted | Gaps Addressed by This Workbench |
| :--- | :--- | :--- | :--- |
| **Digital Oscilloscope** | **CircuitBread (Rigol DS1054Z Simulator)**, **Physics Zone Virtual Oscilloscope** | Authentic `Vertical` / `Horizontal` / `Trigger` separation, 1-2-5 scale stepping, edge trigger stabilization, `AC/DC/GND` coupling, `AUTO` autoset, `RUN/STOP` & `SINGLE` capture, `Math -> FFT` spectrum view, automated `Measure` telemetry, cursor deltas. | Most web scopes use fixed synthetic test signals rather than solving live user-wired breadboard circuits; few enforce the **Common-Ground Oscilloscope Rule** or couple real single-supply buffer clipping into the trace. |
| **Function Generator & Power Supply** | Benchtop DDS Generators, **DCACLab** | Continuous phase-coherent frequency sweeps, `Coarse`/`Fine` tuning, `AM` modulation, `OUTPUT` high-Z isolation, `CV/CC` current-limit protection. | Educational simulators rarely combine AM envelope synthesis with linear circuit filtering (e.g., RC low-pass carrier vs. envelope extraction + FFT sideband inspection) or model realistic power-supply foldback under faults. |
| **Breadboard, Live Workbench & Multimeter** | **CRUMB (`crumbsim.com`)**, **Tinkercad Circuits**, **DCACLab**, **Falstad Circuit Simulator** | Modular Component API + companion-model solver, **live parameter hot-reload** (E24 value edits & probe moves without halting simulation), visual 5-hole terminal strips & power-rail continuity highlighting, guided interactive validation, realistic fault troubleshooting, handheld DMM with continuity/auto-ranging & live-circuit safety checks. | Tinkercad lacks realistic inductor winding resistance ($R_{\text{inductor}}$) randomization, E24 live hot-reload without restarting simulation, and deep AC oscilloscope cursor/FFT training; Falstad omits physical breadboard wiring and realistic lab front panels; CRUMB lacks university-specific `NE5532` Buffer Board & Basic Science exam-tier auto-validation. |

---

### 2.2 Oscilloscope Operational Mechanics (CircuitBread Rigol DS1054Z & Physics Zone Benchmark)

Every oscilloscope control must execute the exact signal-processing algorithm specified below:

#### 2.2.1 Rising / Falling Edge Trigger Stabilization
Without triggering, periodic waveforms scroll or jitter horizontally across the screen. The acquisition engine operates on an oversampled internal time-domain buffer of length $N_{\text{acq}} \ge 4 \times N_{\text{disp}}$ (where $N_{\text{disp}} = 2048$ rendered samples across the 12 horizontal divisions):
1. **Trigger Source Selection:** Reads the post-coupling sample stream $y_{\text{trig}}[n]$ of the selected channel (`CH1`–`CH4`).
2. **Hysteresis-Hardened Edge Detection:** To prevent noise-induced false triggers near threshold $V_{\text{trig}}$, define hysteresis band $\Delta V_{\text{hyst}} = 0.02 \times \text{Volts/Div}_{\text{trig}}$:
   - **Rising Edge (`↑`):** Armed once $y_{\text{trig}}[n] \le V_{\text{trig}} - \Delta V_{\text{hyst}}$; fires at the first index $k$ where $y_{\text{trig}}[k-1] < V_{\text{trig}} \le y_{\text{trig}}[k]$.
   - **Falling Edge (`↓`):** Armed once $y_{\text{trig}}[n] \ge V_{\text{trig}} + \Delta V_{\text{hyst}}$; fires at the first index $k$ where $y_{\text{trig}}[k-1] > V_{\text{trig}} \ge y_{\text{trig}}[k]$.
3. **Sub-Sample Linear Interpolation (Zero-Jitter Lock):** Compute the fractional crossing offset:
   $$\alpha = \frac{V_{\text{trig}} - y_{\text{trig}}[k-1]}{y_{\text{trig}}[k] - y_{\text{trig}}[k-1]} \in [0, 1]$$
   Shift the display extraction window by $(k - 1 + \alpha)$ aligned to the horizontal trigger position ($t = 0$ at center graticule $+ \Delta t_{\text{horiz\_pos}}$). All active channels (`CH1`–`CH4`) are sliced at the **exact same trigger timestamp** so inter-channel phase relationships remain 100% locked.
4. **Sweep Modes (`AUTO` vs `NORMAL`):**
   - **`AUTO`:** If no valid edge crossing occurs within the trigger search timeout ($100\text{ ms}$ equivalent), the scope executes an untriggered free-run sweep (producing realistic horizontal drift/rolling so the student sees why their trigger level is out of range) and displays status `AUTO` (instead of `TD` — Triggered).
   - **`NORMAL`:** Holds the last valid triggered buffer and displays `WAIT` until a valid crossing occurs.
5. **50% Shortcut:** Pressing/double-clicking the `Trigger Level` knob sets $V_{\text{trig}} = \frac{V_{\max} + V_{\min}}{2}$ of the trigger source channel.

#### 2.2.2 `AUTO` (Autoset) Heuristic Scaling Algorithm
Pressing `AUTO` runs a deterministic 5-step heuristic over all active (enabled) channels with detected signal activity ($V_{pp} > 10\text{ mV}$ or $|V_{\text{dc}}| > 50\text{ mV}$):
1. **Signal Characterization:** Capture a wide-bandwidth probe frame and compute $V_{\min}, V_{\max}, V_{pp} = V_{\max} - V_{\min}$, $V_{\text{mean}}$, and fundamental frequency $f$ (via hysteresis zero-crossing interval median + autocorrelation tie-breaker for AM/square waveforms).
2. **Vertical Scale (`Volts/Div`) Selection:** Choose the smallest discrete step in the 1-2-5 sequence (`20mV, 50mV, 100mV, 200mV, 500mV, 1V, 2V, 5V, 10V, 20V, 50V`) such that the waveform occupies **45%–70%** of the allocated vertical height (up to 6 divisions in single-channel mode, or 3.5 divisions per channel in multi-channel mode to avoid overlap).
3. **Vertical Position Centering:**
   - In single-channel mode: set vertical position offset so $V_{\text{mean}}$ (for `DC` coupling) or `0 V` (for `AC` coupling) sits on the center horizontal axis (`0 div`).
   - In dual-channel mode: optionally center both on `0 div` (ideal for phase comparison) or separate cleanly if DC offsets differ drastically, keeping both traces fully inside the `±4 div` viewport.
4. **Horizontal Scale (`Time/Div`) Selection:** Compute target total horizontal span $T_{\text{span}} = \frac{2.5}{f}$ (displaying ~2.5 complete cycles across 12 divisions) and select the closest discrete 1-2-5 step (`5µs` to `50ms/div`) satisfying $2 \le \frac{12 \times \text{Time/Div}}{T} \le 4$. For AM signals, prefer showing 2–3 modulation envelope cycles if $f_{\text{mod}}$ is dominant, or carrier cycles when carrier dominates.
5. **Trigger Auto-Lock:** Set Trigger Source to the lowest-numbered active channel with AC swing (`CH1` preferred), Slope to `Rising`, Mode to `AUTO`, Horizontal Position to `0 s`, and Trigger Level to $(V_{\max} + V_{\min})/2$.

#### 2.2.3 Input Coupling (`DC` / `AC` / `GND`)
- **`DC` Coupling:** Direct pass-through of both DC bias and AC components: $y_{\text{out}}[n] = v_{\text{in}}[n]$.
- **`AC` Coupling:** Removes the DC component via a physical 1st-order high-pass RC filter model ($f_c = 10\text{ Hz}$, $\tau = \frac{1}{2\pi \cdot 10} \approx 15.9\text{ ms}$):
  - In **Complex Phasor steady-state mode:** Exact suppression of the $\omega = 0$ DC term while applying the complex transfer factor $H_{\text{AC}}(j\omega) = \frac{j\omega\tau}{1 + j\omega\tau}$ to AC components.
  - In **Time-Domain (RK4 / MNA) mode:** Bilinear-transformed 1st-order digital high-pass filter $y[n] = \alpha (y[n-1] + x[n] - x[n-1])$ where $\alpha = \frac{\tau}{\tau + \Delta t}$, pre-settled to steady-state DC mean for periodic signals so switching `DC → AC` snaps cleanly without a 5-second visual drift.
- **`GND` Coupling:** Disconnects the input trace from the circuit node and clamps $y_{\text{out}}[n] \equiv 0.0\text{ V}$. The trace draws a flat line at the channel's `Vertical Position` marker, allowing students to visually verify and zero the `0 V` reference baseline.

#### 2.2.4 Acquisition Control (`RUN/STOP` & `SINGLE`)
- **`RUN`:** Engine computes and pushes fresh triggered buffers every animation frame (up to 60 FPS). Status badge: `TD` (green) when triggered, `AUTO` (cyan) in auto free-run, `WAIT` (amber) in Normal untriggered.
- **`STOP`:** Freezes the current acquisition memory snapshot in place. While frozen, the student can still adjust `Cursor 1`/`Cursor 2`, toggle `Measure` readouts, toggle `MATH`, and inspect the captured trace without losing it. Status badge: `STOP` (red).
- **`SINGLE`:** Clears the display trigger latch, enters armed state (`WAIT`), waits for the next single valid trigger edge event (e.g., a pulse transient or power-on step), captures one complete buffer, and immediately transitions to `STOP`.

#### 2.2.5 Multi-Channel (`CH1`–`CH4`), `MATH` & `Math -> FFT` Spectrum View
- Supports 2 default active channels (`CH1`, `CH2`) expandable up to 4 simultaneous channels (`CH1`–`CH4`), each with independent `Volts/Div`, `Vertical Position`, `Coupling (AC/DC/GND)`, `Probe Attenuation (1X / 10X)`, and `Invert`.
- **`MATH` Time-Domain Operations:** Computes point-by-point waveform arithmetic directly in the engine buffer:
  - `CH1 + CH2`: $y_{\text{math}}[n] = y_1[n] + y_2[n]$
  - `CH1 - CH2`: $y_{\text{math}}[n] = y_1[n] - y_2[n]$ (critical in labs for computing differential voltage across an ungrounded component such as $V_C = V_{\text{total}} - V_R$ or $V_L = V_{\text{total}} - V_R$ without violating the Common-Ground Oscilloscope Rule!).
  - Math trace supports its own `Volts/Div` and `Vertical Position`.
- **`Math -> FFT` Spectrum Analysis (Benchmarked against DS1054Z & CRUMB):**
  - Executed natively in Rust via the **`rustfft`** crate (and mirrored via a radix-2 Cooley-Tukey FFT in `TsFallbackEngine` for full fallback parity).
  - Applies a **Hann window** $w[n] = 0.5\left(1 - \cos\left(\frac{2\pi n}{N-1}\right)\right)$ to the selected channel's $N = 2048$ captured samples ($f_s = \frac{N}{12 \times \text{Time/Div}}$) to minimize spectral leakage, then computes the single-sided magnitude spectrum across `1024` frequency bins ($0 \le f \le f_s/2$) scaled in `dBV` ($20 \log_{10}(V_{\text{rms}}(f) / 1\text{ V})$) or linear `Vrms`.
  - **Automated Spectral Peak Markers:** Detects and annotates the top 3 spectral peaks directly on the FFT canvas—specifically highlighting the three AM sideband/carrier peaks:
    - Lower sideband: $f_1 = |f_{\text{mod}} - f|$ (i.e., $f_c - f_{\text{mod}}$)
    - Carrier frequency: $f_2 = f$ ($f_c$)
    - Upper sideband: $f_3 = f_{\text{mod}} + f$ ($f_c + f_{\text{mod}}$)
  - Enables students to directly observe sideband and carrier attenuation during the **RC Low-Pass Filter on AM Signal** experiment.

#### 2.2.6 Automated `Measure` Softkey Calculations
Computed on the active captured buffer of the selected measurement source channel:
- **$V_{\max}$:** $\max_n y[n]$
- **$V_{\min}$:** $\min_n y[n]$
- **$V_{pp}$:** $V_{\max} - V_{\min}$
- **$V_{\text{rms}}$:** Computed strictly over an **integer number of complete detected periods** $[n_{\text{start}}, n_{\text{end}})$ within the display window to eliminate partial-cycle bias (falling back to the full display buffer if $< 1$ period is visible):
  $$V_{\text{rms}} = \sqrt{\frac{1}{M} \sum_{n=n_{\text{start}}}^{n_{\text{end}}-1} y[n]^2}$$
- **Period ($T$) & Frequency ($f$):** Median time interval between consecutive rising-edge midpoint crossings with hysteresis; $f = 1/T$. If fewer than 1 full period exists in the capture window or $V_{pp} < 5\text{ mV}$, readouts display `"----"` (authentic to Rigol DS1054Z behavior).

---

### 2.3 Signal Generator & DC Power Supply Mechanics

#### 2.3.1 Continuous Phase-Coherent Frequency Sweep
Adjusting the `Coarse`, `Fine Tune`, or decade `Range` controls must **never** cause phase jumps or visual glitches. The generator maintains an internal phase accumulator:
$$\theta_c[n] = \left(\theta_c[n-1] + 2\pi f_c[n] \cdot \Delta t\right) \bmod 2\pi$$
$$\theta_{\text{mod}}[n] = \left(\theta_{\text{mod}}[n-1] + 2\pi f_{\text{mod}}[n] \cdot \Delta t\right) \bmod 2\pi$$

#### 2.3.2 `Coarse` + `Fine Tune` Resolution & Decade Ranges
- **Decade Range Selector:** `100 Hz` (`10 Hz–100 Hz`), `1 kHz` (`100 Hz–1 kHz`), `10 kHz` (`1 kHz–10 kHz`), `100 kHz` (`10 kHz–100 kHz`), `1 MHz` (`100 kHz–1 MHz`).
- **`Coarse` Knob:** Sweeps continuously across the active decade (`0.1 × Range` to `1.0 × Range`) with step resolution `0.01 × Range` (e.g., `10 Hz` steps in `1 kHz` range, `100 Hz` steps in `10 kHz` range).
- **`Fine Tune` Knob:** Provides a `±5%` vernier trim around the `Coarse` setting with `0.05%` resolution (enabling precise tuning onto sharp Series RLC resonance peaks where $\varphi = 0.0^\circ$).
- **Direct Numeric Entry:** Clicking the frequency readout allows typing exact values (e.g., `6.19 kHz`) which automatically selects the matching decade and positions both knobs.

#### 2.3.3 Waveform Synthesis & AM Modulation Envelope
Let $V_c = \frac{V_{pp}}{2}$ be peak carrier amplitude, $f_c$ be carrier frequency, and $V_{\text{offset}}$ be DC offset:
- **Sine:** $v(t) = V_c \sin(\theta_c(t)) + V_{\text{offset}}$
- **Square:** $v(t) = V_c \cdot \text{sgn}(\sin(\theta_c(t))) + V_{\text{offset}}$ (with realistic finite rise/fall time $t_r \approx 50\text{ ns}$ to prevent numerical Gibbs instability)
- **Triangle:** $v(t) = \frac{2 V_c}{\pi} \arcsin(\sin(\theta_c(t))) + V_{\text{offset}}$
- **AM Modulated:**
  $$v(t) = \left[V_c + m_{\text{ind}} \cdot V_c \cdot \sin(2\pi f_{\text{mod}} t)\right] \cdot \sin(2\pi f_c t) + V_{\text{offset}}$$
  - Carrier amplitude $V_c = V_{pp,\text{carrier}} / 2$
  - Adjustable modulation index $m_{\text{ind}} \in [0.00, 1.00]$ (default `0.50`, i.e., 50%)
  - Adjustable modulating frequency $f_{\text{mod}} \in [50\text{ Hz}, 20\text{ kHz}]$ (constrained or warned when $f_{\text{mod}} \ge 0.25 f_c$)
  - Algebraic decomposition for linear AC Phasor superposition:
    $$v(t) = V_{\text{offset}} + V_c \sin(\omega_c t) + \frac{m_{\text{ind}} V_c}{2}\cos((\omega_c - \omega_{\text{mod}})t) - \frac{m_{\text{ind}} V_c}{2}\cos((\omega_c + \omega_{\text{mod}})t)$$

#### 2.3.4 `OUTPUT ON/OFF` High-Impedance Isolation
- **`OUTPUT OFF`:** Output BNC center pin disconnects via an open relay ($R_{\text{out}} = 10\text{ M}\Omega$, $V_{\text{src}} = 0\text{ V}$). Circuit nodes driven only by the generator float to `0 V` (or bleed via connected pulldowns).
- **`OUTPUT ON`:** Connects active source with standard $50\,\Omega$ output impedance (selectable between `50 Ω` realistic lab output and `High-Z` calibrated display, displaying amplitude accurately into high-Z inputs like the `NE5532` Buffer Board).

#### 2.3.5 DC Power Supply `CV/CC` Protection Behavior
- Adjustable voltage $V_{\text{set}} \in [0.0\text{ V}, 30.0\text{ V}]$ (`0.1 V` coarse / `0.01 V` fine; **lab default `15.0 V`**).
- Adjustable current limit $I_{\text{limit}} \in [0.01\text{ A}, 3.00\text{ A}]$ (default `0.50 A`).
- **`POWER OFF`:** Terminals isolated (open circuit, `0.00 V`, `0.000 A`).
- **`POWER ON`:**
  - **Constant Voltage (`CV`):** When steady-state load current $I_{\text{load}} \le I_{\text{limit}}$, supply holds $V_{\text{out}} = V_{\text{set}}$ and illuminates the green `CV` indicator.
  - **Constant Current (`CC`):** When $I_{\text{load}} > I_{\text{limit}}$ (e.g., short-circuiting `+` and `-` rails on the breadboard), the supply clamps current at $I_{\text{out}} = I_{\text{limit}}$, folds voltage down to $V_{\text{out}} = I_{\text{limit}} \cdot R_{\text{load}}$, and illuminates the amber `CC` warning indicator.

---

### 2.4 Breadboard, Probe, & Multimeter Mechanics (Tinkercad, DCACLab & Falstad Benchmark)

#### 2.4.1 Breadboard Internal Bus Continuity Rules
- **Layout:** Full-size 830-tie-point solderless breadboard (`63` columns × `10` terminal rows `a–e` and `f–j`, separated by a central DIP ravine, flanked by top and bottom `+` / `-` power rails).
- **Internal Electrical Buses:**
  - Each column $c \in [1, 63]$ contains two independent 5-hole vertical nodes: `Bus(c, top)` connecting `{a, b, c, d, e}` and `Bus(c, bottom)` connecting `{f, g, h, i, j}`.
  - Top and bottom horizontal power rails (`+` red, `-` blue/black) connect continuously across all holes along their respective rail (with clear visual bus indicator lines; configurable split-rail option if desired in Sandbox).
- **Visual Continuity Hover:** Hovering over any breadboard tie-point highlights all electrically shorted holes in that bus strip (identical to Tinkercad Circuits), preventing accidental row/column confusion.
- **Netlist Compilation:** Every breadboard bus, placed passive component lead, jumper wire, instrument port, and cable connection is merged via a **Disjoint-Set (Union-Find)** graph builder into canonical electrical nodes (`Node 0 = GND`, `Node 1..N`).

#### 2.4.2 Snap-to-Port Cable Routing & Validation
- Cables attach strictly to valid port anchors with connector-type matching:
  - `BNC` ports: Signal Generator Output, Buffer Board `Signal In`, Oscilloscope `CH1`–`CH4`.
  - `Banana` ports: DC Power Supply `+`/`-`, Buffer Board `+`/`-`, Multimeter `VΩmA`/`COM`.
  - `Alligator / Probe` leads: Oscilloscope BNC-to-Alligator breakout leads (Red signal clip + Black ground clip) attach to breadboard tie-points, component leads, or Buffer Board output pins (`Vout 1`, `GND`, `Vout 2`).
  - `Jumper Wires`: Pin-to-pin between any breadboard tie-points or Buffer Board header pins.

#### 2.4.3 Virtual Multimeter Auto-Ranging & Probe Contact States
- **Modes:** Resistance (`Ω`), Capacitance (`C`), Inductance (`L`), DC Voltage (`V⎓`), AC Voltage (`V~` True RMS), Continuity (`🔊` beeps when $R < 50\,\Omega$).
- **Auto-Ranging Display Formatting:**
  - Resistance: `0.00 Ω`–`999.9 Ω` → `1.000 kΩ`–`999.9 kΩ` → `1.000 MΩ`–`40.00 MΩ` → `OL`
  - Capacitance: `0.00 nF`–`999.9 nF` → `1.000 µF`–`999.9 µF` → `1.000 mF`
  - Inductance: `0.0 µH`–`999.9 µH` → `1.000 mH`–`999.9 mH` → `1.000 H`
  - Voltage: `0.0 mV`–`999.9 mV` → `1.000 V`–`99.99 V`
- **Realistic Probe Contact & Safety States:**
  - **Open / Single Probe Connected:** Displays `OL` (in `Ω`/Continuity) or `0.000` (in `V`/`C`/`L`).
  - **Live-Circuit Protection Check:** If the student probes `Ω`, `C`, or `L` across two nodes that are currently energized ($|V_{\text{diff}}| > 0.2\text{ V}$ from an active Power Supply or Signal Generator), the meter refuses an invalid reading and displays `ERR: LIVE` with a helpful tooltip instructing the student to disconnect power or measure the component off-circuit.
  - **Inductor Dual-Parameter Inspection:** Probing an inductor in `L` mode displays its inductance (e.g., `3.30 mH`); probing the *same* inductor in `Ω` mode reveals its **session-randomized internal winding resistance** $R_{\text{inductor}} \in [6.0\,\Omega, 30.0\,\Omega]$ (e.g., `18.4 Ω`), directly replicating the required pre-lab measurement workflow!

### 2.5 CRUMB-Benchmarked Interactive Lab Mechanisms (`crumbsim.com`)
Benchmarked directly against CRUMB's real-time interactive breadboard architecture, CircuitBench 2D mandates five cohesive mechanisms that elevate the simulator from a static circuit player into a live laboratory instrument:
1. **Modular Component API & Companion-Model Solver:** Every component is declared once in `src/registry/equipmentRegistry.ts` and mapped to an equivalent conductance companion-model (`ComponentStamp` in Rust: $G_{\text{eq}}, I_{\text{eq}}$). Arbitrary user-wired breadboard topologies—and future plug-in modules such as the **2-Port Mystery Blackbox** ($R_L = 1\text{ k}\Omega$)—stamp directly into the MNA matrix and solve stably without custom topology hardcoding.
2. **Live Parameter Hot-Reload (Zero Pause / Zero Reset):** Editing passive values (including selecting standard **E24** series resistor/capacitor/inductor presets), turning frequency/amplitude/offset knobs, toggling buffer switches, or relocating oscilloscope probe clips patches the active Rust netlist in-place between animation frames **without pausing, restarting, or clearing the 60 FPS simulation**. DDS phase accumulators and reactive state histories remain continuous across parameter edits.
3. **Oscilloscope `Math -> FFT` Spectrum View:** Native `rustfft`-powered frequency-domain mode inside the DS1054Z `MATH` menu (§2.2.5), enabling live visual verification of AM spectral peaks ($f_1 = |f_{\text{mod}} - f|$, $f_2 = f$, $f_3 = f_{\text{mod}} + f$) and filter roll-off.
4. **Guided Exam Tiers with Live Validation:** A collapsible exam-prep drawer (§5.2 Mode D) continuously monitors real-time simulation telemetry and student actions, automatically validating and checking off practical exam milestones (e.g., pre-lab multimeter measurement of $R_{\text{inductor}}$, hitting $\varphi = \pm 45^\circ$ cut-off in RC/RL, aligning $\varphi = 0^\circ$ zero-crossings in RLC resonance, and identifying AM FFT peaks).
5. **Fault Finding Simulator ("Inject Fault"):** Randomized hidden lab faults (§5.2 Mode C)—specifically including `15 V` Buffer Board power OFF, **floating `GND` clip**, wrong `VIN1`/`VIN2` switch position, and `Voffset = 0 V` lower-rail clipping—paired with automated **Verify Fix** scoring.

---

## 3. Core Instruments & Hardware Module Specifications

### 3.1 2–4 Channel Digital Oscilloscope (Rigol DS1054Z Functional Profile)
- **Display Grid:** `12 horizontal × 8 vertical` divisions rendered on HTML5 Canvas at 60 FPS.
- **Vertical Sensitivity (`Volts/Div`):** `20 mV/div`, `50 mV/div`, `100 mV/div`, `200 mV/div`, `500 mV/div`, `1 V/div`, `2 V/div`, `5 V/div`, `10 V/div`, `20 V/div`, `50 V/div`.
- **Horizontal Timebase (`Time/Div`):** `5 µs/div`, `10 µs/div`, `20 µs/div`, `50 µs/div`, `100 µs/div`, `200 µs/div`, `500 µs/div`, `1 ms/div`, `2 ms/div`, `5 ms/div`, `10 ms/div`, `20 ms/div`, `50 ms/div`.
- **Vertical Time Cursors (`Cursor 1` & `Cursor 2`):**
  - Draggable directly on the oscilloscope canvas (with snap-to-zero-crossing / snap-to-peak assist toggle).
  - Live telemetry readout:
    - $t_1$, $t_2$, and signed time difference $\Delta\tau = t_2 - t_1$ (auto-formatted in `µs` / `ms`).
    - Instantaneous voltages $V(t_1)$ and $V(t_2)$ for the selected channel(s).
    - Phase shift computation using active frequency $f$:
      $$\varphi = 360^\circ \times f \times |\Delta\tau|$$
      Normalized to $[-180^\circ, +180^\circ]$ with explicit **`Leading`** vs **`Lagging`** badge (e.g., when comparing `CH2` relative to `CH1`: if `CH2` reaches its positive zero-crossing *before* `CH1`, `CH2 Leads CH1`; if *after*, `CH2 Lags CH1`).
- **Common-Ground Oscilloscope Rule (Mandatory Pedagogical Enforcement):**
  - The black ground clips of `CH1`, `CH2`, `CH3`, and `CH4` are internally bonded together to earth/bench common `GND` (`Node 0`).
  - **Electrical Consequence:** If `CH1` GND (or the Buffer Board `GND` / Power Supply `-`) is connected to circuit ground (`Node A`), and the student connects `CH2` GND clip to a *different* electrical node (`Node B`, e.g., between $C$ and $R$ in a series RC circuit to try to measure $V_C$ directly), the simulator creates a low-resistance short (`0.1 Ω`) between `Node A` and `Node B`—physically shorting out the component between them!
  - **Diagnostic Warning:** Simultaneously triggers a high-visibility **Common-Ground Short Warning** banner identifying the shorted nodes/component and explaining why students must either (a) place the sense resistor $R$ on the `GND` side of the circuit, or (b) measure `CH1 = V_total` and `CH2 = V_R` referenced to `GND` and use `MATH (CH1 - CH2)` to observe $V_C$ or $V_L$.

### 3.2 Function / Signal Generator
- Waveforms: `Sine`, `Square`, `Triangle`, `AM Modulated` (with adjustable $m_{\text{ind}}$ and $f_{\text{mod}}$).
- Frequency Range: `10 Hz` to `1 MHz` across 5 decade selectors (`100 Hz`, `1 kHz`, `10 kHz`, `100 kHz`, `1 MHz`) + `Coarse` & `Fine Tune` knobs.
- Amplitude: `0.1 Vpp` to `20.0 Vpp` (`0.1 V` resolution).
- DC Offset: `-10.0 V` to `+10.0 V` (`0.1 V` resolution; exam presets use `4.0 V` or `5.0 V`).
- Controls: `OUTPUT` ON/OFF illuminated toggle, single `BNC` output port.

### 3.3 DC Power Supply
- Voltage: `0.0 V` to `30.0 V` (lab default `15.0 V`).
- Current Limit: `0.01 A` to `3.00 A` (default `0.50 A`) with live `CV` / `CC` protection mode switching.
- Controls: `POWER` ON/OFF switch, `+` (Red) and `-` (Black) banana jacks.

### 3.4 Custom Buffer Circuit Board (`NE5532` Op-Amp Module)
Models the exact two-part custom lab buffer hardware used in Basic Science practical exams:
- **Physical Ports & Controls:**
  - **Left Blue PCB:** Vertical Black banana jack (`-` / `GND`), Silver BNC jack (`Signal In`), Red banana jack (`+` / `+V_cc`).
  - **Right Light-Pink Module:** Interactive Green slide switch (`VIN1` / `VIN2`), `NE5532` active power LED indicator, 3-pin output header (`Vout 1`, `GND`, `Vout 2`).
- **Electrical Model:**
  - **Single-Supply Unity-Gain Voltage Follower:** Powered between `GND` (`0 V`) and `+V_cc` (from DC Power Supply, nominal `+15 V`).
  - **Power Gating:** Active only when $V_{cc} - V_{\text{gnd}} \ge 4.5\text{ V}$ and Power Supply is `ON`. When unpowered or unplugged, the power LED is `OFF` and both outputs (`Vout 1`, `Vout 2`) output `0.0 V`.
  - **Switch Routing:**
    - Switch = `VIN1`: `Signal In` → buffered unity-gain output on `Vout 1` ($R_{\text{out}} = 1\,\Omega$); `Vout 2` disconnected (`100 kΩ` weak pulldown to `GND`).
    - Switch = `VIN2`: `Signal In` → buffered unity-gain output on `Vout 2` ($R_{\text{out}} = 1\,\Omega$); `Vout 1` disconnected (`100 kΩ` weak pulldown to `GND`).
  - **Single-Supply Rail Clipping:**
    $$v_{\text{out}}(t) = \text{clamp}\left(v_{\text{in}}(t),\; V_{\text{gnd}},\; V_{cc} - V_{\text{headroom}}\right)$$
    where $V_{\text{gnd}} = 0.0\text{ V}$ and $V_{\text{headroom}} = 1.5\text{ V}$ (realistic `NE5532` positive swing limit, i.e., `13.5 V` on a `15 V` rail; lower rail clips cleanly at `0.0 V`).
    - *Pedagogical Result:* If a student forgets to set `Voffset` (leaving $V_{\text{offset}} = 0\text{ V}$ on a `4 Vpp` sine wave), the entire negative half-cycle clips flat at `0.0 V`—immediately demonstrating why Basic Science lab instructions mandate $V_{\text{offset}} = 4\text{ V}$ or $5\text{ V}$.
  - **Impedance Isolation:** High input impedance ($1\text{ M}\Omega$) prevents loading the Signal Generator; low output impedance ($1\,\Omega$) drives breadboard RC/RL/RLC loads without amplitude sag.

### 3.5 Solderless Breadboard, Customizable Passives, & Virtual Multimeter
- **Resistors:**
  - Quick-spawn defaults: `220 Ω`, `330 Ω`, `1 kΩ`, plus a **Standard E24 Value Preset Picker** (`10 Ω` to `10 MΩ`, e.g., `100, 110, 120, 130, 150, 160, 180, 200, 220, 240, 270, 300, 330, 360, 390, 430, 470, 510, 560, 620, 680, 750, 820, 910` across decades) that hot-reloads the live solver without resetting the waveform.
  - Dynamically renders accurate 4-band IEC 60062 color rings immediately upon hot-reload.
  - Optional "Exam Tolerance Mode" (realistic ±1% or ±5% manufacturing deviation from nominal label, measurable via Multimeter).
- **Capacitors:**
  - Quick-spawn defaults: `0.1 µF`, `1.0 µF`, plus E24/standard decade presets (`1 nF` to `1000 µF`) with live parameter hot-reload.
- **Inductors:**
  - Quick-spawn defaults: `3.3 mH` (students can place two `3.3 mH` inductors in series on the breadboard to construct `6.6 mH`, or spawn `6.6 mH` directly in Sandbox), plus standard inductance presets (`100 µH` to `100 mH`) with live hot-reload.
  - **Session-Randomized Winding Resistance ($R_{\text{inductor}}$):** Every newly spawned inductor (and every new Exam Preset session) generates a realistic internal series DC resistance $R_{\text{inductor}} \in [6.0\,\Omega, 30.0\,\Omega]$ (uniformly randomized, seeded for reproducibility when debugging/sharing). $R_{\text{inductor}}$ is **not printed on the component body**—students must measure it with the Virtual Multimeter (`Ω` mode) prior to wiring. In the circuit solver, every inductor is modeled as an ideal inductance $L$ in series with $R_{\text{inductor}}$.
- **Virtual Multimeter:** Drag-and-drop handheld instrument capable of probing both unmounted components on the component tray and isolated nodes on the breadboard.

---

## 4. Core Physics & Hybrid Rust + WebAssembly Engine Requirements

### 4.1 Hybrid Rust + Wasm Architecture (`crates/circuit-engine`)
- **Core Language & Crates:** Rust compiled to `wasm32-unknown-unknown` using `wasm-bindgen`, `wasm-pack`, `num-complex`, **`rustfft`**, and `serde`.
- **Memory & Performance Targets:**
  - Zero-copy `Float32Array` views directly over Wasm linear memory for oscilloscope waveform frames (`5 × 2048` floats) and `Math -> FFT` magnitude bins (`1024` floats) with zero per-frame JS heap allocations.
  - Sustained **60 FPS** canvas frame rate across 4 active channels + 1 Math/FFT trace (`2048` samples/trace) including during live parameter hot-reload.
  - Total client RAM footprint `< 150 MB` (suitable for low-spec student laptops and future **Tauri v2** desktop packaging).

### 4.2 Wasm Fallback Strategy (`src/wasm/engineBridge.ts`)
- All UI components and React state interact exclusively with an abstract TypeScript interface `ISimulationEngine` defined in `src/wasm/engineBridge.ts`.
- At boot, `engineBridge.ts` attempts to asynchronously load and initialize the compiled `.wasm` module (`src/wasm/pkg/circuit_engine.js`).
- If `.wasm` compilation or loading is unavailable (e.g., restricted IDE preview sandbox, missing `wasm-pack` toolchain), `engineBridge.ts` transparently instantiates `TsFallbackEngine`—a lightweight, dependency-free TypeScript implementation of the same Phasor, RK4, Trapezoidal MNA, Scope DSP, and radix-2 FFT solvers—displaying a subtle engine mode badge (`WASM` vs `TS Engine`) in the top toolbar so the entire frontend can be built, rendered, and verified immediately.

### 4.3 Three Hybrid Numerical Solvers
The engine selects the optimal solver based on active signal mode and circuit topology:

| Solver | Applicable Domain | Mathematical Formulation | Accuracy & Stability Requirement |
| :--- | :--- | :--- | :--- |
| **1. Complex Phasor Solver** | AC steady-state sinusoidal & AM signals on linear circuits (post-buffer clipping applied in time domain after buffer stage, or full transient fallback if buffer clips) | Nodal admittance matrix $\mathbf{Y}(\omega)\mathbf{V} = \mathbf{I}$ using `num_complex::Complex64`. Series impedance $Z = R_{\text{total}} + j\left(\omega L - \frac{1}{\omega C}\right)$. For AM signals, evaluates linear superposition at $\omega = 0$, $\omega_c$, $\omega_c - \omega_{\text{mod}}$, and $\omega_c + \omega_{\text{mod}}$. | Exact steady-state magnitude & phase (`< 0.05%` error vs analytical formulas) with zero transient settling latency when sweeping frequency knobs. |
| **2. 4th-Order Runge-Kutta (RK4)** | Canonical state-space exam presets (Series RC, Series RL, Series RLC, Square/Pulse Transient Response, and clipped single-supply buffer outputs) | Explicit 4-stage ODE integration of state vector $\mathbf{x} = [v_C,\, i_L]^T$ with fixed sub-step $\Delta t \le \min\left(\frac{T}{400},\, \frac{\tau_{\min}}{20}\right)$ and nonlinear rail-clamped excitation $v_{\text{buf}}(t)$. | `< 0.5%` waveform RMSE vs analytical step/sinusoidal response; accurately captures exponential $\tau = RC$, $\tau = L/R_{\text{total}}$, and RLC underdamped ringing. |
| **3. Trapezoidal Companion-Model MNA** | Arbitrary user-wired breadboard netlists (parallel/series combinations, multi-branch ladders, faults, common-ground shorts, arbitrary component counts) | Modified Nodal Analysis (MNA) stamping resistive conductances, independent voltage sources, VCVS (buffer), and companion models at step $h$: Capacitor $G_C = \frac{2C}{h}$, $I_{\text{eq},C}^n = G_C v_C^n + i_C^n$; Inductor $G_L = \frac{h}{2L}$, $I_{\text{eq},L}^n = i_L^n + G_L v_L^n$. Uses 1-step Backward Euler damping on hard discontinuities (square edges / switch flips) to prevent trapezoidal numerical oscillation. | Unconditionally A-stable on stiff circuits (e.g., `1 Ω` short + `1 MΩ` open simultaneously); `< 1.0%` error on arbitrary transient waveforms; LU decomposition with partial pivoting. |

*Note on Buffer Clipping Interaction:* When the buffer output clips (e.g., $V_{\text{offset}} = 0\text{ V}$), the excitation entering the breadboard is non-sinusoidal. The engine automatically detects rail clipping ($v_{\text{in,min}} < V_{\text{gnd}}$ or $v_{\text{in,max}} > V_{cc} - V_{\text{headroom}}$) and routes the circuit to the time-domain solver (RK4 or Trapezoidal MNA) so the oscilloscope accurately displays the distorted/clipped waveform through the downstream RC/RL/RLC filter!

---

## 5. User Flows, Modes & Curriculum Presets

### 5.1 Primary User Flows

1. **Pre-Lab Component Verification Flow:**
   - Student opens an Exam Preset (e.g., *Series RL*).
   - Student opens the Virtual Multimeter, switches dial to `L` and probes the `3.3 mH` inductor to confirm inductance, then switches to `Ω` to measure its hidden $R_{\text{inductor}}$ (e.g., `14.2 Ω`) and records it in their lab notes (or optional in-app Scratchpad).
2. **Physical Wiring & Power-Up Flow:**
   - Student drags/places components onto the breadboard (or starts from a pre-wired preset to practice instrumentation).
   - Connects DC Power Supply `+`/`-` banana cables to Buffer Board `+`/`-`, sets `15.0 V`, turns `POWER ON` → Buffer `NE5532` emerald LED illuminates.
   - Connects Signal Generator `BNC` to Buffer Board `Signal In`, flips green switch to `VIN1`, sets `Voffset = 4.0 V` and `OUTPUT ON`.
   - Wires `Vout 1` → Reactive Component ($C$ or $L$) → Sense Resistor ($R$) → `GND`.
   - Connects Oscilloscope `CH1` across total input (`Vout 1` and `GND`) and `CH2` across sense resistor (`Node_R` and `GND`).
3. **Tuning & Phase Shift Measurement Flow:**
   - Student presses `AUTO` (or manually tunes `Volts/Div`, `Time/Div`, and `Trigger Level`) to lock both traces stably.
   - Switches `CH1` and `CH2` to `AC Coupling` to center both waveforms cleanly around `0 V` for zero-crossing alignment.
   - Enables **Vertical Time Cursors (`Cursor 1` & `Cursor 2`)**, drags `Cursor 1` to `CH1` rising zero-crossing and `Cursor 2` to `CH2` rising zero-crossing.
   - Reads $\Delta\tau$ and $\varphi = 360^\circ \times f \times \Delta\tau$ (`Leading` or `Lagging`) and verifies against theoretical $\tan\varphi = \frac{X_L - X_C}{R + R_{\text{inductor}}}$.

### 5.2 Operating Modes

#### Mode A: Sandbox Mode
- Blank workbench with all 5 core instruments available (Oscilloscope, Signal Generator, DC Power Supply, Custom Buffer Board, Breadboard + Multimeter).
- Unlimited customizable Resistors, Capacitors, Inductors, and Jumper Wires.
- Save/Load circuit state as JSON for sharing or instructor review.

#### Mode B: Curriculum Exam Presets
Each preset can be launched in **"Pre-Wired (Practice Tuning & Measurement)"** or **"Guided Build (Wire from Scratch)"** sub-mode:

| # | Preset Name | Default Parameters | Key Physics & Exam Learning Objective |
| :--- | :--- | :--- | :--- |
| **1** | **Series RC Circuit** | $V_{\text{offset}} = 4.0\text{ V}$, $V_{pp} = 4.0\text{ V}$, $f = 1.0\text{ kHz}$ (sweep `200 Hz–10 kHz`), $R = 1\text{ k}\Omega$, $C = 0.1\,\mu\text{F}$ ($f_c \approx 1.59\text{ kHz}$) | Observe $V_R$ (proportional to current $I$) **leading** $V_{\text{total}}$ by $\varphi = \arctan\left(\frac{1}{\omega R C}\right)$; verify $V_{\text{total}} = \sqrt{V_R^2 + V_C^2}$ via `MATH (CH1 - CH2)`. |
| **2** | **Series RL Circuit (with $R_{\text{inductor}}$)** | $V_{\text{offset}} = 4.0\text{ V}$, $V_{pp} = 4.0\text{ V}$, $f = 10.0\text{ kHz}$, $R = 220\,\Omega$, $L = 3.3\text{ mH}$ (or two in series = `6.6 mH`), hidden $R_{\text{inductor}} \in [6, 30]\,\Omega$ | Measure $R_{\text{inductor}}$ with Multimeter before wiring; observe $V_R$ **lagging** $V_{\text{total}}$ by $\varphi = \arctan\left(\frac{\omega L}{R + R_{\text{inductor}}}\right)$; understand why $V_L$ is not purely $90^\circ$ out of phase with $I$. |
| **3** | **Series RLC Resonance** | $V_{\text{offset}} = 5.0\text{ V}$, $V_{pp} = 4.0\text{ V}$, $R = 220\,\Omega$, $L = 6.6\text{ mH}$ ($2 \times 3.3\text{ mH}$), $C = 0.1\,\mu\text{F}$ ($f_0 = \frac{1}{2\pi\sqrt{LC}} \approx 6.19\text{ kHz}$) | Sweep `Coarse` + `Fine Tune` to locate resonance where $\varphi = 0^\circ$ ($\Delta\tau = 0$), $V_R$ reaches maximum $\frac{R}{R + R_{\text{inductor}}} V_{\text{in}}$, and observe capacitive-to-inductive phase inversion across $f_0$. |
| **4** | **RC Low-Pass Filter on AM Signal** | $V_{\text{offset}} = 5.0\text{ V}$, AM Carrier $f_c = 50\text{ kHz}$, $f_{\text{mod}} = 1.0\text{ kHz}$, $m_{\text{ind}} = 0.50$, $V_{pp,\text{c}} = 4.0\text{ V}$, $R = 330\,\Omega$, $C = 0.1\,\mu\text{F}$ ($f_{\text{cutoff}} \approx 4.82\text{ kHz}$) | Demonstrate frequency-selective filtering on an AM waveform: $f_c \gg f_{\text{cutoff}}$ is heavily attenuated; switch oscilloscope to **`Math -> FFT`** to inspect the three spectral peaks ($f_1 = |f_{\text{mod}} - f|$, $f_2 = f$, $f_3 = f_{\text{mod}} + f$) before and after the RC low-pass stage. |
| **5** | **Pulse / Square-Wave Transient Response** | $V_{\text{offset}} = 4.0\text{ V}$, Square Wave $V_{pp} = 4.0\text{ V}$ (`2 V` to `6 V`), $f = 500\text{ Hz}$, selectable RC ($\tau = RC$), RL ($\tau = L/R_{\text{total}}$), or RLC (underdamped ringing) | Practice `SINGLE` / Edge Triggering to freeze step transitions; measure exponential time constant $\tau$ ($63.2\%$ rise / $36.8\%$ decay) and RLC damped oscillation frequency using vertical cursors. |

#### Mode C: Fault Finding Simulator ("Inject Fault")
A dedicated **"Inject Fault"** action (benchmarked against CRUMB's practical troubleshooting flows, available on any preset) randomly injects 1 realistic hidden lab fault into the active workbench without disclosing the fault type. Students diagnose and repair the fault using the oscilloscope, multimeter, and visual inspection, then click **"Verify Fix"** for instant validation:
1. **15 V Buffer Board Power OFF:** DC Power Supply turned OFF, voltage dropped below `4.5 V`, or `+15 V` banana cable unplugged → flat `0 V` output trace, unlit `NE5532` emerald LED.
2. **Floating `GND` Clip:** Oscilloscope probe ground clip or circuit return jumper left unconnected (`floating`) → erratic high-impedance hum / invalid floating reference + `FLOATING_GROUND` diagnostic cue once probed.
3. **Wrong `VIN1`/`VIN2` Switch Position:** Green slide switch flipped to `VIN2` while the breadboard circuit is wired to `Vout 1` (or vice versa) → flat `0 V` trace despite an illuminated `NE5532` power LED.
4. **`Voffset = 0 V` Lower-Rail Clipping:** Signal Generator `DC Offset` zeroed (`0.0 V`) on a single-supply AC sine wave → negative half-cycle clips flat at `0.0 V` at the buffer output.
5. **Common-Ground Probe Short:** `CH2` ground clip moved across an ungrounded capacitor/inductor → electrically shorts the bypassed component and surfaces the Common-Ground Short Warning.
6. **Open Breadboard Connection:** One passive component lead shifted by 1 column off the 5-hole vertical bus → open circuit, zero voltage drop across sense resistor $R$.
7. **Misconfigured Scope Trigger / Coupling:** Trigger level pushed outside waveform peak bounds (free-running jitter) or `CH2` left in `GND` coupling mode.

#### Mode D: Guided Exam Tiers with Live Validation (Exam Prep Drawer)
A collapsible **Exam Prep Drawer** provides structured Basic Science practical exam tiers where milestones auto-validate in real time from live simulation state and instrument telemetry—no manual self-ticking required:

| Tier | Exam Milestone | Automated Live Validation Rule |
| :--- | :--- | :--- |
| **Tier 1: Bench Power & Buffer Setup** | Power `BUF-5532` at `+15 V` without clipping | Detects `bufferPowerLedOn === true`, `psuActualVolts ∈ [14.5, 15.5]`, `sigGen.outputEnabled === true`, and zero `BUFFER_RAIL_CLIPPING` warnings for `≥ 1 s`. |
| **Tier 2: Pre-Lab Inductor Check** | Measure hidden `R_inductor` before wiring RL | Detects Virtual Multimeter `Ω` probe contact across the session inductor terminals returning `R_inductor ± 0.5 Ω` while circuit is unpowered (`!liveCircuitBlocked`). |
| **Tier 3: RC / RL Cut-Off Frequency ($\varphi = \pm 45^\circ$)** | Tune signal generator to cut-off $f_c$ and measure $\varphi$ | Detects stable triggered `CH1`/`CH2`, vertical cursors `C1`/`C2` aligned to rising zero-crossings, and measured phase shift $|\varphi| \in [43.0^\circ, 47.0^\circ]$ (`Leading` for RC, `Lagging` for RL using $R + R_{\text{inductor}}$). |
| **Tier 4: Series RLC Resonance ($\varphi = 0^\circ$)** | Sweep `Coarse`/`Fine` onto resonant peak $f_0$ | Detects zero-crossing alignment between `CH1` and `CH2` with $|\varphi| \le 1.5^\circ$ and $V_R$ within `2%` of theoretical maximum $\frac{R}{R + R_{\text{inductor}}} V_{\text{in}}$. |
| **Tier 5: AM Filter & `Math -> FFT` Inspection** | Inspect AM carrier & sidebands via FFT | Detects `scope.mathOp === 'FFT'` active on AM Low-Pass Filter preset with peak markers locked onto $f_1 = |f_{\text{mod}} - f|$, $f_2 = f$, and $f_3 = f_{\text{mod}} + f$. |
| **Tier 6: Troubleshooting Mastery** | Diagnose & fix 3 randomized injected faults | Tracks consecutive successful **Verify Fix** completions across randomized Fault Finding scenarios. |

---

## 6. Extensibility & Plugin Registry Roadmap

The system architecture must decouple core simulation & canvas rendering from concrete equipment definitions via a modular **Equipment & Component Plugin Registry** (`src/registry/equipmentRegistry.ts` paired with a Rust `ComponentStamp` / `InstrumentPlugin` trait).

### 6.1 Required Future-Ready Extension Points
1. **2-Port Mystery Blackbox Module (Priority Next Expansion):**
   - A sealed 2-port hardware enclosure hiding an unknown internal RC or RL topology with unknown component values, paired with an external known load resistor ($R_L = 1\text{ k}\Omega$).
   - Students sweep frequencies, record amplitude ratios $|V_{\text{out}}/V_{\text{in}}|$ and phase shifts $\varphi(f)$, and run linear-regression parameter identification to deduce the hidden circuit topology and component values.
2. **Nonlinear Passive & Semiconductor Library:** Silicon/Schottky diodes (half-wave/full-wave rectifiers, AM envelope detector diode + RC!), LEDs, and interactive rotary **Potentiometers** (3-terminal variable voltage divider).
3. **Automated Bode Plotter Virtual Instrument:** Sweeps frequency logarithmically via the Complex Phasor Solver and plots Gain (`dB`) and Phase (`°`) vs. $\log(f)$ alongside oscilloscope traces.

---

## 7. Non-Functional Requirements & Acceptance Criteria

### 7.1 Performance & Resource Constraints
- **Frame Rate:** `≥ 60 FPS` oscilloscope trace rendering and cable dragging on a mid-range laptop (integrated GPU, 8 GB RAM).
- **Memory Budget:** `< 150 MB` peak browser tab memory; zero-copy `Float32Array` Wasm buffer exchange prevents GC stutter.
- **Startup Time:** Initial interactive load `< 1.5 s` (Wasm bundle `< 400 KB` gzipped).
- **Deterministic Simulation:** Identical netlist + instrument settings produce identical numerical output across both Rust/Wasm and TypeScript Fallback engines within `< 0.5%` relative tolerance.

### 7.2 Verifiable Acceptance Criteria

| ID | Category | Acceptance Criterion |
| :--- | :--- | :--- |
| **AC-01** | **Oscilloscope Triggering** | Sweeping Signal Generator frequency from `100 Hz` to `100 kHz` with `Trigger Level` inside signal bounds keeps the waveform phase-locked at the trigger point with `< 1 px` horizontal jitter; moving `Trigger Level` outside bounds causes realistic free-running drift (`AUTO`) or freeze (`NORMAL`). |
| **AC-02** | **Autoset (`AUTO`)** | Pressing `AUTO` on any active periodic waveform (`20 mVpp`–`20 Vpp`, `50 Hz`–`200 kHz`) scales `Volts/Div` and `Time/Div` so 2–4 cycles span the grid at 45%–70% vertical height and locks the trigger within `< 150 ms`. |
| **AC-03** | **Coupling & Math** | Switching `DC → AC` removes a `5 V` DC offset cleanly; `GND` clamps the trace to `0.0 V` at the channel's vertical position marker; `MATH (CH1 - CH2)` accurately displays $V_C$ or $V_L$ across an ungrounded component. |
| **AC-04** | **Cursors & Phase Shift** | Dragging `Cursor 1` and `Cursor 2` across `CH1` and `CH2` zero crossings computes $\Delta\tau$ and $\varphi = 360^\circ \times f \times \Delta\tau$ matching analytical $\arctan((X_L - X_C)/R_{\text{total}})$ within `±1.0°` and correctly labels `Leading` vs `Lagging`. |
| **AC-05** | **Common-Ground Rule** | Connecting `CH2`'s black ground clip to a non-GND node while `CH1` is grounded electrically shorts the bypassed branch in the solver AND displays the Common-Ground Short Warning banner. |
| **AC-06** | **Buffer Board Physics** | Turning DC Power Supply OFF or unplugging `+15 V` extinguishes the `NE5532` LED and forces `Vout 1/2 = 0 V`; flipping `VIN1`/`VIN2` routes the signal exclusively to the selected pin; setting `Voffset = 0 V` on an AC sine wave clips all negative excursions cleanly at `0.0 V`. |
| **AC-07** | **Inductor $R_{\text{inductor}}$ & DMM** | Every spawned inductor has a hidden session-randomized $R_{\text{inductor}} \in [6, 30]\,\Omega$ measurable via the Virtual Multimeter in `Ω` mode; measuring `Ω`/`C`/`L` on a powered circuit displays `ERR: LIVE`; phase shift in Series RL reflects $R + R_{\text{inductor}}$. |
| **AC-08** | **AM & Filter Physics** | AM generator synthesizes exact $v(t) = [V_c + m_{\text{ind}} V_c \sin(2\pi f_{\text{mod}} t)]\sin(2\pi f_c t) + V_{\text{offset}}$; passing it through the RC Low-Pass Filter preset attenuates the `50 kHz` carrier relative to the `1 kHz` envelope accurately. |
| **AC-09** | **Wasm + TS Fallback** | Disabling `.wasm` loading automatically activates `TsFallbackEngine` via `engineBridge.ts` with zero crashes and full interactive functionality across all presets. |
| **AC-10** | **Troubleshooting Mode** | Clicking **Inject Fault** introduces a randomized hidden fault (15 V Buffer OFF, floating `GND` clip, wrong `VIN1`/`VIN2` switch, `Voffset = 0 V` clipping, ground short, or open breadboard pin); fixing the physical wiring or instrument setting passes **Verify Fix** with diagnostic feedback. |
| **AC-11** | **`Math -> FFT` Spectrum** | Enabling `Math -> FFT` on the AM Low-Pass Filter preset renders a Hann-windowed 1024-bin spectrum (`rustfft` / TS parity) and accurately labels peaks at $f_1 = |f_{\text{mod}} - f|$, $f_2 = f$, and $f_3 = f_{\text{mod}} + f$ within `±1` frequency bin. |
| **AC-12** | **Hot-Reload & Guided Tiers** | Editing an E24 resistor/capacitor/inductor value, turning knobs, or moving a probe clip updates the live 60 FPS waveforms seamlessly without pausing/resetting; completing milestones (measuring `R_inductor`, hitting `φ = ±45°` cut-off, aligning `φ = 0°` resonance) automatically checks them off in the Guided Exam Drawer. |
