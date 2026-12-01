# AGENTS.md — CircuitBench 2D Authoritative Agent Guide

> **Audience:** Any AI coding agent or contributor starting a session in this repository.  
> **Rule #1:** Read this file and [`docs/PROGRESS.md`](./docs/PROGRESS.md) **before** modifying any file or running scaffolding commands.

---

## 1. Project Identity & Core Purpose

- **Project Name:** **CircuitBench 2D**
- **Mission:** A high-performance, modular 2D interactive electronics laboratory web simulator built for university students preparing for **Basic Science AC/DC hardware practical exams** at home, where physical lab instruments (oscilloscopes, signal generators, DC power supplies, and custom op-amp buffer boards) are too expensive to own.
- **Core Standard:** Every button, rotary knob, slide switch, banana jack, BNC port, and breadboard hole must work **functionally, not cosmetically**.
- **Authoritative Specification Documents:**
  - [`docs/PRD.md`](./docs/PRD.md) — Functional requirements, **Functional Research & Simulator Benchmarking** (CircuitBread Rigol DS1054Z, Physics Zone, Tinkercad Circuits, DCACLab, Falstad, and **CRUMB / `crumbsim.com`**), electrical physics & DSP/FFT formulas, curriculum exam presets, **Guided Exam Tiers with Live Validation**, fault-injection troubleshooting mode, and verifiable acceptance criteria (`AC-01`–`AC-12`).
  - [`docs/DESIGN.md`](./docs/DESIGN.md) — **Cal.com / Cal Sans UI** dark design tokens, typography, Rigol DS1054Z hardware front-panel blueprints (including `Math -> FFT` spectrum view), interactive Cubic Bezier cable & rotary knob mechanics, zero-copy Rust-to-TypeScript shared memory layout (waveform + FFT buffers), `ISimulationEngine` interface (with live parameter hot-reload), Guided Exam Drawer UI, and `equipmentRegistry.ts` plugin architecture.
  - [`docs/PROGRESS.md`](./docs/PROGRESS.md) — Live session handoff tracker, milestone checklist, architectural decisions, known issues, and next actionable step.
- **Canonical Paths & Naming:** The authoritative application title is **CircuitBench 2D**, all specification and handoff docs live in `docs/` (`docs/PRD.md`, `docs/DESIGN.md`, `docs/PROGRESS.md`), and the Rust physics/DSP/FFT crate path is `crates/circuit-engine`.

---

## 2. Mandatory Session Lifecycle Protocol (Anti-Amnesia Rules)

### 2.1 On Session Start (Before Touching Any Code)
1. **Read `AGENTS.md`** to internalize architecture invariants, design tokens, and hardware physics rules.
2. **Read [`docs/PROGRESS.md`](./docs/PROGRESS.md)** to inspect completed milestones (`[x]`), in-progress tasks, technical workarounds, known issues, and the exact **Next Actionable Step**.
3. **Consult [`docs/PRD.md`](./docs/PRD.md) and [`docs/DESIGN.md`](./docs/DESIGN.md)** for the exact equations, visual tokens, port coordinates, and interface types governing the active milestone—never guess specs from memory.
4. **Verify Toolchain State** (if building Rust/Wasm): check `rustc --version`, `wasm-pack --version`, and `node -v`. If `wasm-pack` or `wasm32-unknown-unknown` is unavailable, keep the TypeScript fallback solver fully operational via `src/wasm/engineBridge.ts`.

### 2.2 During Execution
- Never stub out interactive hardware controls as no-ops; wire every control directly into store state and the solver bridge.
- Maintain strict **API and numerical parity** between `crates/circuit-engine` (Rust/Wasm) and `src/wasm/tsFallbackEngine.ts` (TypeScript fallback), including `Math -> FFT` spectrum computation and live parameter hot-reload.
- Keep all instruments, modules, and passives registered via `src/registry/equipmentRegistry.ts` rather than hardcoding component switch-statements across the UI.

### 2.3 On Session End / Task Completion
1. **Run Verification Checks:** Execute `cargo test` (if Rust files changed), `wasm-pack build` (when available), `npx tsc --noEmit`, and `npm run build` / frontend tests.
2. **Update [`docs/PROGRESS.md`](./docs/PROGRESS.md):**
   - Check off completed deliverables (`[x]`).
   - Log any architectural decisions, trade-offs, or environment workarounds (e.g., Wasm fallback usage).
   - Document any known issues or edge cases left open.
   - Write the **exact next actionable step** (file paths + goal) so the next session resumes with zero context loss.

---

## 3. Tech Stack & Hybrid Rust/Wasm Architecture

### 3.1 Physics, DSP & FFT Core (`crates/circuit-engine`)
- **Language & Crates:** Rust (`wasm-bindgen`, `wasm-pack`, `num-complex`, `rustfft`, `serde`) compiled to target `wasm32-unknown-unknown`.
- **Hybrid Numerical Solvers (3-Tier Architecture):**
  1. **Complex Phasor Solver:** Evaluates AC steady-state frequency response ($Z = R_{\text{total}} + j(\omega L - \frac{1}{\omega C})$, nodal admittance matrix $\mathbf{Y}(\omega)\mathbf{V} = \mathbf{I}$) and **AM modulated multi-frequency linear superposition** ($\omega = 0$, $\omega_c$, $\omega_c - \omega_{\text{mod}}$, $\omega_c + \omega_{\text{mod}}$) with zero transient latency during live frequency sweeps.
  2. **4th-Order Runge-Kutta (RK4) Solver:** High-accuracy time-domain ODE solver for canonical state-space experiment presets (Series RC, Series RL, Series RLC, Square/Pulse Transient Response, and single-supply clipped buffer excitations).
  3. **Trapezoidal Companion-Model MNA Solver:** Modified Nodal Analysis using equivalent conductance companion models ($G_C = \frac{2C}{h}$, $G_L = \frac{h}{2L}$) paired with modular `ComponentStamp` definitions in `equipmentRegistry.ts` for arbitrary user-wired breadboard netlists—unconditionally A-stable on stiff circuits, with 1-step Backward Euler damping on hard step discontinuities to prevent numerical ringing.
- **Spectrum Analysis (`rustfft`):** Computes Hann-windowed 2048-point FFTs for the oscilloscope `Math -> FFT` softkey mode, exposing `1024` positive frequency magnitude bins and automated spectral peak detection ($f_1 = |f_{\text{mod}} - f|$, $f_2 = f$, $f_3 = f_{\text{mod}} + f$) for the AM Low-Pass Filter experiment.
- **Live Parameter Hot-Reload:** Changing R/C/L values (including E24 presets), turning frequency/offset knobs, or moving probe clips patches the Rust netlist/parameters in-place without pausing or resetting the 60 FPS simulation.
- **Zero-Copy Shared Memory Contract:**
  - Rust owns a contiguous `Vec<f32>` output buffer (`5 × 2048 + 1024 = 11,264 floats` = `CH1`, `CH2`, `CH3`, `CH4`, `MATH`, plus `FFT` magnitude bins) inside Wasm linear memory and exposes its pointer and strides to JS.
  - TypeScript reads directly via `Float32Array` linear memory views—**strictly forbidden** to serialize per-frame waveform or FFT arrays through JSON or allocate fresh JS arrays on every `requestAnimationFrame` tick.
  - Always check `cachedBuffer !== wasmMemory.buffer` before reading to safely re-wrap the view if Wasm linear memory grows.

### 3.2 Frontend Application (`src/`)
- **Core Stack:** React 18, TypeScript (strict mode), Vite, Tailwind CSS, Zustand state management.
- **Rendering:**
  - **HTML5 Canvas 2D** for the 12×8 division 60 FPS oscilloscope graticule, phosphor traces, trigger indicators, and draggable vertical time cursors (`Cursor 1` & `Cursor 2`).
  - **SVG Overlay Layer** for interactive 2D Cubic Bezier cables (`BNC`, `Red/Black Banana Plugs`, `Alligator Clips`, `Jumper Pins`) synchronized to the pan/zoom canvas transform.
- **Desktop Packaging Readiness:** Keep compute 100% client-side with `< 150 MB` RAM footprint and file I/O abstracted behind a thin adapter for future **Tauri v2** desktop builds.

### 3.3 Wasm Build Fallback Rule (`src/wasm/engineBridge.ts`)
- All UI and store modules must interact **exclusively** with the `ISimulationEngine` interface exported from `src/wasm/engineBridge.ts`.
- On startup, `engineBridge.ts` attempts to load the compiled Wasm bundle; if `.wasm` compilation or loading is unavailable (e.g., restricted IDE sandbox), it automatically falls back to `TsFallbackEngine` (`src/wasm/tsFallbackEngine.ts`) implementing the same Phasor, RK4, Trapezoidal MNA, and Scope DSP contract.
- The active backend (`WASM` vs `TS Engine`) must be visibly indicated by a compact status pill in the top toolbar.

---

## 4. Strict UI/UX & Hardware Physics Rules (Never Violate)

### 4.1 Visual System — Cal.com / Cal Sans UI × Rigol DS1054Z
Never introduce generic neon slop, heavy drop shadows, or untokenized hex colors. Adhere strictly to [`docs/DESIGN.md`](./docs/DESIGN.md) tokens:
- **Surfaces & Borders:**
  - Deep Workbench Canvas: `#111113` (subtle `#24232E` dot-grid) | Top Chrome: `#18181B`
  - Primary Instrument Chassis: `#1C1B20`
  - Secondary Control Bezels & Active Cards: `#2E2C3B`
  - Deep Obsidian Screen Wells: `#0B0B0E`
  - Primary UI Accent / Active Softkeys / Focus: Muted Slate-Indigo `#5E5B78` (hover `#6E6A8C`)
  - Crisp `1px` Structural Borders & Dividers: `#363445`
- **Typography:**
  - Display & Hardware Model Labels: `Cal Sans` (`Plus Jakarta Sans`, `Inter` fallback)
  - UI Controls & Micro-Labels: `Inter`
  - Telemetry & Digital Readouts: `JetBrains Mono` with `font-variant-numeric: tabular-nums`
- **Oscilloscope Channel Palette:**
  - `CH1` Yellow `#FACC15` | `CH2` Cyan `#22D3EE` | `CH3` Magenta `#E879F9` | `CH4` Blue `#3B82F6` | `MATH` `#C084FC` | Trigger `#FB923C`

### 4.2 Cable, Knob & Workbench Interaction Rules
- **Pan/Zoom Workbench:** All instruments and boards are freely draggable on an infinite 2D pan/zoom canvas; cables dynamically recompute Cubic Bezier curves as chassis move.
- **Cable Connection Flow:** **Click source port → live drooping Cubic Bezier preview follows cursor → click compatible target port** to latch (`Esc` cancels). Support `BNC`, `Red/Black Banana Plugs`, `Alligator Clips`, and `Jumper Pins`.
- **Cable Disconnect Flow:** **Right-click** any cable OR hover its midpoint and click the floating **snip/disconnect icon** to unplug cleanly.
- **Rotary Knobs (`RotaryKnob.tsx`):** Must support vertical click-drag (primary), optional circular drag, scroll-wheel stepping, `Shift + Drag` `0.1×` precision, double-click inline numeric entry (supporting `k`/`m`/`µ`/`n` suffixes), and center-click hardware shortcuts (reset `Position` to `0`, snap `Trigger Level` to `50%`).

### 4.3 Hardware Physics Fidelity Rules
1. **Common-Ground Oscilloscope Rule:** Ground clips of `CH1`–`CH4` are internally bonded to bench common `GND` (`Node 0`). Connecting any channel's ground clip to a non-GND node while another ground reference is present **must** inject a real low-resistance short (`0.1 Ω`) into the netlist AND surface a high-visibility **Common-Ground Short Warning** explaining why the sense resistor $R$ must be placed on the `GND` side (or to use `MATH (CH1 - CH2)`).
2. **Custom Buffer Circuit Board (`NE5532`):**
   - Visual identity: Left blue PCB (`#1D3B60`, vertical Black `-` banana, Silver `Signal In` BNC, Red `+` banana) + Right light-pink module (`#EBB9BE`, interactive green `VIN1`/`VIN2` slide switch, `NE5532` power LED, `Vout 1`/`GND`/`Vout 2` pins).
   - Single-supply (`0 V` to `+15 V`) unity-gain voltage follower routing `Signal In` to `Vout 1` (`VIN1`) or `Vout 2` (`VIN2`).
   - If the DC Power Supply is OFF, unplugged, or `< 4.5 V`, the `NE5532` LED turns OFF and outputs drop to `0.0 V`.
   - Negative swings below `0.0 V` **must clip cleanly at `0.0 V`** (and positive swings clip at $V_{cc} - 1.5\text{ V}$), demonstrating physically why Basic Science exam presets require `Voffset = 4 V` or `5 V`.
3. **Non-Ideal Inductors & Virtual Multimeter:**
   - Every spawned inductor (`3.3 mH`, or `6.6 mH` in series) receives a **session-randomized internal winding resistance `R_inductor` between `6.0 Ω` and `30.0 Ω`**.
   - Never display `R_inductor` on the inductor body label—students must measure it in `Ω` mode with the Virtual Multimeter before calculating RL cut-off frequencies ($f_c$) and phase shifts ($\varphi$).
   - Probing `Ω`, `C`, or `L` across a live energized circuit must block the measurement and display `ERR: LIVE`.
4. **Oscilloscope DSP, FFT & Signal Generator Fidelity:**
   - Hysteresis edge trigger with sub-sample linear interpolation (preventing free-running jitter), 1-2-5 `AUTO` autoset, `DC`/`AC`/`GND` coupling, `RUN/STOP` & `SINGLE` buffer freeze, `MATH (CH1±CH2)` and **`Math -> FFT`** spectrum view (Hann-windowed `rustfft` showing AM spectral peaks $f_1 = |f_{\text{mod}} - f|$, $f_2 = f$, $f_3 = f_{\text{mod}} + f$), automated `Measure` (`Vmax`, `Vmin`, `Vpp`, `Vrms`, `Freq`, `Period`), and draggable `Cursor 1`/`Cursor 2` computing $\Delta\tau$ and $\varphi = 360^\circ \times f \times \Delta\tau$ (`Leading` / `Lagging`).
   - Signal Generator uses phase-accumulator DDS sweeps (zero phase discontinuities), `Coarse` + `Fine Tune` across `100 Hz`–`1 MHz`, exact AM synthesis $v(t) = [V_c + m_{\text{ind}} V_c \sin(2\pi f_{\text{mod}} t)]\sin(2\pi f_c t) + V_{\text{offset}}$, and `OUTPUT OFF` high-impedance isolation.
   - DC Power Supply enforces `0.0–30.0 V` (`15.0 V` lab default) and `CV`/`CC` current-limit foldback.
5. **Live Parameter Hot-Reload, Guided Exam Tiers & Fault Simulator:**
   - Editing passive values (including standard E24 presets), rotating knobs, or moving probe clips hot-reloads the Rust netlist seamlessly without pausing or resetting the 60 FPS loop.
   - **Guided Exam Tiers Drawer** auto-validates student milestones in real time (measuring `R_inductor` with the multimeter first, hitting `φ = ±45°` cut-off in RC/RL, aligning `φ = 0°` zero-crossings in RLC resonance, inspecting AM FFT peaks).
   - **Fault Finding Simulator ("Inject Fault")** supports randomized hidden faults including 15 V Buffer Board power off, floating `GND` clip, wrong `VIN1`/`VIN2` switch position, `Voffset = 0 V` lower-rail clipping, common-ground probe shorts, and open breadboard connections.

### 4.4 Plugin Extensibility Rule
- Every instrument, module, and passive component must register via `src/registry/equipmentRegistry.ts` (and implement the Rust `ComponentStamp` trait on the engine side).
- Future additions—including the **2-Port Mystery Blackbox** (with `R_L = 1 kΩ` load resistor for linear-regression parameter identification), diodes, potentiometers, and an automated **Bode Plotter**—must plug in cleanly without editing core canvas or solver loops.

---

## 5. Build, Test, & Code Quality Commands

### 5.1 Rust & WebAssembly (`crates/circuit-engine`)
```bash
# Run native Rust unit & physics accuracy tests (Phasor, RK4, MNA, Buffer, Scope DSP)
cargo test --manifest-path crates/circuit-engine/Cargo.toml

# Lint & format Rust core
cargo clippy --manifest-path crates/circuit-engine/Cargo.toml -- -D warnings
cargo fmt --manifest-path crates/circuit-engine/Cargo.toml --check

# Compile Rust physics core to WebAssembly (ES module target for Vite)
wasm-pack build crates/circuit-engine --target web --out-dir ../../src/wasm/pkg
```
*(Standard `wasm-pack build crates/circuit-engine --target web` outputs to `crates/circuit-engine/pkg`; using `--out-dir ../../src/wasm/pkg` places generated bindings directly where `src/wasm/engineBridge.ts` imports them.)*

### 5.2 Frontend (`src/` — Vite + React + TypeScript)
```bash
# Install dependencies
npm install

# Start local development server (with HMR)
npm run dev

# Strict TypeScript type-checking (zero errors required before finishing a task)
npx tsc --noEmit

# Production build verification
npm run build

# Run frontend unit / solver-parity tests (Vitest)
npm test
```

### 5.3 Clean Repository Folder Conventions
```text
Lab-Electronics-Simulation/
├── AGENTS.md                       # Authoritative agent rules & session protocol (this file)
├── docs/
│   ├── PROGRESS.md                 # Living milestone checklist & session handoff log
│   ├── PRD.md                      # Product Requirements & Simulator Benchmarks
│   └── DESIGN.md                   # Cal Sans UI Design Tokens & Technical Architecture
├── crates/
│   └── circuit-engine/             # Rust Wasm physics & DSP crate (Cargo.toml + src/)
└── src/
    ├── styles/                     # Cal Sans UI tokens.css & Tailwind base
    ├── wasm/                       # engineBridge.ts, tsFallbackEngine.ts, pkg/ (generated)
    ├── registry/                   # equipmentRegistry.ts + plugin descriptors
    ├── store/                      # Zustand workbenchStore.ts, presets.ts, faults.ts
    └── components/                 # controls/, canvas/, instruments/, chrome/
```
