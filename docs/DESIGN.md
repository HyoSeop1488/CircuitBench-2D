# Technical & UI/UX Design Document (`DESIGN.md`): CircuitBench 2D

**Document Version:** 1.1  
**Status:** Draft — Pending Review & Approval  
**Companion Specifications:** [PRD.md](./PRD.md) · [AGENTS.md](../AGENTS.md) · [PROGRESS.md](./PROGRESS.md)  
**Design System:** Cal.com / Cal Sans UI Dark Architecture × Rigol DS1054Z Tactile Hardware Controls  

---

## 1. Visual Design Philosophy & Aesthetic Direction

### 1.1 Core Philosophy
The interface fuses **Cal.com's Cal Sans UI** architectural restraint—crisp `1px` structural borders, layered dark charcoal elevation, uncluttered modular toolbars, geometric display typography, and strict color sparsity—with **tactile benchtop instrumentation** modeled after the **Rigol DS1054Z** digital storage oscilloscope.

- **No generic neon-glow or skeuomorphic bloat:** Chassis surfaces remain matte, structured, and high-contrast so that **functional lab signals**—oscilloscope traces (`CH1`–`CH4`), power LEDs, `CV`/`CC` indicators, and live wire connections—are the only vivid chromatic elements on screen.
- **Hardware clarity at dense scales:** Every front-panel label uses crisp micro-typography (`Inter`) paired with strictly tabular monospaced readouts (`JetBrains Mono`) so rapidly updating voltage, frequency, $\Delta\tau$, and $\varphi$ numbers never jitter horizontally.
- **Physical authenticity where pedagogically meaningful:** The **Custom Buffer Circuit Board** faithfully preserves its recognizable blue PCB / light-pink module visual identity, green `VIN1`/`VIN2` slide switch, and glowing `NE5532` LED so students build direct spatial muscle memory for the real exam bench.

---

## 2. Design Token System (Cal Sans UI Dark Palette)

### 2.1 Typography Tokens

| Role | Font Family | Loading Strategy | Weight(s) | Tracking / Numeric Rules |
| :--- | :--- | :--- | :--- | :--- |
| **Display & Instrument Headings** | `Cal Sans`, `Plus Jakarta Sans`, `Inter`, sans-serif | `cal-sans` npm package (bundled WOFF2) + Fontshare CDN fallback | `600` (SemiBold) | `-0.02em` to `-0.03em` tight architectural tracking; used for app title, modal titles, instrument model badges (`DS-1054W`, `FG-1000`, `PSU-3005`, `BUF-5532`) |
| **UI Controls & Panel Labels** | `Inter`, system-ui, sans-serif | `@fontsource/inter` / Google Fonts | `400`, `500`, `600` | `0em` body, `+0.06em` uppercase micro-labels (`10px–11px` section headers like `VERTICAL`, `HORIZONTAL`, `TRIGGER`) |
| **Telemetry & Digital Readouts** | `JetBrains Mono`, ui-monospace, monospace | `@fontsource/jetbrains-mono` | `400`, `500`, `600` | Mandatory `font-variant-numeric: tabular-nums;` for all `V`, `A`, `Hz`, `Ω`, `Δτ`, and `φ` displays |

### 2.2 Color Tokens

#### Surfaces & Structural Chrome (Cal Sans UI Dark)
| Token | Hex | Usage |
| :--- | :--- | :--- |
| `--bg-canvas` | `#111113` | Deep workbench 2D canvas background |
| `--bg-canvas-dot` | `#24232E` | Subtle 24px spatial dot-grid pattern on canvas |
| `--bg-toolbar` | `#18181B` | Top application header, side drawer, status footer |
| `--surface-chassis` | `#1C1B20` | Primary instrument chassis & elevated hardware panels |
| `--surface-bezel` | `#2E2C3B` | Secondary control bezels, recessed knob wells, active cards |
| `--surface-screen` | `#0B0B0E` | Deep obsidian oscilloscope & signal-generator OLED screen wells |
| `--border-structural` | `#363445` | Crisp `1px` borders, instrument chassis outlines, panel dividers |
| `--border-subtle` | `#272633` | Internal section dividers inside hardware faceplates |
| `--accent-primary` | `#5E5B78` | Muted Slate-Indigo: primary UI accent, active softkeys, selected tabs |
| `--accent-primary-hover` | `#6E6A8C` | Hover/focus rings, breadboard continuity bus highlight (`rgba(110,106,140,0.35)`) |

#### Text & Semantic Status
| Token | Hex | Usage |
| :--- | :--- | :--- |
| `--text-primary` | `#F4F4F6` | High-contrast headings, active telemetry readouts |
| `--text-secondary` | `#A1A1AA` | Knob labels, secondary metadata, inactive softkeys |
| `--text-muted` | `#71717A` | Disabled states, subtle silkscreen grid markings |
| `--status-nominal` | `#10B981` | `POWER ON`, `OUTPUT ON`, `CV` mode, `TD` (Triggered), `NE5532` LED active |
| `--status-warning` | `#F59E0B` | `CC` current limit foldback, `WAIT` armed trigger, rail-clipping alert |
| `--status-danger` | `#EF4444` | `STOP` latch, **Common-Ground Short Warning**, `ERR: LIVE` multimeter alert |

#### High-Contrast Oscilloscope Channel & Measurement Signals
| Token | Hex | Usage |
| :--- | :--- | :--- |
| `--scope-ch1` | `#FACC15` | `CH1` trace, `CH1` button LED, ground marker, measure pill (Yellow) |
| `--scope-ch2` | `#22D3EE` | `CH2` trace, `CH2` button LED, ground marker, measure pill (Cyan) |
| `--scope-ch3` | `#E879F9` | `CH3` trace, `CH3` button LED, ground marker, measure pill (Magenta) |
| `--scope-ch4` | `#3B82F6` | `CH4` trace, `CH4` button LED, ground marker, measure pill (Blue) |
| `--scope-math` | `#C084FC` | `MATH (CH1±CH2)` trace & bezel indicator (Violet) |
| `--scope-trigger` | `#FB923C` | Trigger level dashed reference line & right-edge arrow (Orange) |
| `--scope-cursor-1` | `#E2E8F0` | Vertical `Cursor 1` dashed line & grab handle |
| `--scope-cursor-2` | `#94A3B8` | Vertical `Cursor 2` dashed line & grab handle |
| `--scope-graticule` | `#272732` | 12×8 division major grid lines (`1px`); center axes `#3E3D52` with 0.2-div tick marks |

#### Authentic Hardware Accent Tokens (Physical Modules)
| Token | Hex | Usage |
| :--- | :--- | :--- |
| `--pcb-blue` | `#1D3B60` | Custom Buffer Board left PCB substrate (silkscreen `#93C5FD`) |
| `--pcb-pink` | `#EBB9BE` | Custom Buffer Board right output module (dark silkscreen `#3A1F27`) |
| `--switch-green` | `#22C55E` | Buffer Board interactive `VIN1` / `VIN2` slide switch actuator |
| `--breadboard-body` | `#E7E5E4` | Matte off-white solderless breadboard body (framed inside a `#1C1B20` Cal bezel) |
| `--port-red` | `#DC2626` | Positive banana jack (`+`), red probe tip |
| `--port-black` | `#18181B` | Ground/negative banana jack (`-`), black ground clip (ring `#52525B`) |
| `--port-silver` | `#CBD5E1` | Brushed nickel BNC connector collar |

### 2.3 CSS Custom Properties & Radii / Elevation Rules
```css
:root {
  --font-display: "Cal Sans", "Plus Jakarta Sans", "Inter", sans-serif;
  --font-sans: "Inter", system-ui, sans-serif;
  --font-mono: "JetBrains Mono", ui-monospace, monospace;

  --radius-chassis: 12px;
  --radius-card: 8px;
  --radius-control: 6px;
  --radius-pill: 9999px;

  --shadow-chassis: 0 12px 32px rgba(0, 0, 0, 0.45), 0 0 0 1px #363445;
  --shadow-knob: 0 4px 10px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.08);
  --transition-snappy: 120ms cubic-bezier(0.2, 0, 0, 1);
}
```

---

## 3. Workbench Spatial Layout & 2D Pan/Zoom Canvas

### 3.1 Top Application Bar (`48px` height, `#18181B`, bottom border `1px solid #363445`)
Clean Cal.com-style command bar organized left-to-right:
1. **Brand & Title (`Cal Sans`):** Minimal waveform glyph + `CircuitBench 2D`
2. **Mode & Preset Selector (Segmented Control + Dropdown):** `Sandbox` | `Exam Presets ▾` (Series RC, Series RL, Series RLC Resonance, AM Low-Pass Filter, Pulse Transient) + sub-toggle `Pre-Wired` / `Build from Scratch`
3. **Lab Actions:**
   - `Exam Tiers` toggle pill (opens collapsible right-side **Guided Exam Prep Drawer** with live auto-validation progress count, e.g., `2/6`)
   - `Inject Fault` (accent outline button; switches to `Verify Fix` + `Hint` when fault mode is active)
   - `Multimeter` toggle pill (shows/hides handheld DMM on canvas)
   - `Components` drawer toggle (adds customizable E24 R, C, L to bench)
   - `Auto-Arrange` (resets instruments to clean ergonomic bench layout)
4. **Right Utility Telemetry:**
   - Engine Mode Pill: `⚡ WASM` (emerald dot) or `TS Engine` (slate-indigo dot) + live FPS indicator (optional hover)
   - Zoom Controls: `- | 100% | + | Fit`

### 3.2 Infinite 2D Pan/Zoom Workbench Canvas
- **Viewport Controls:**
  - Drag empty canvas background (or hold `Space + Drag` / Middle-Mouse Drag) to pan smoothly (`transform: translate3d(x, y, 0) scale(z)`).
  - `Ctrl/Cmd + Scroll` (or pinch-to-zoom) zooms between `0.40x` and `2.00x` centered on cursor coordinates.
- **Freely Draggable Instruments:**
  - Every instrument chassis (Oscilloscope, Signal Generator, DC Power Supply, Custom Buffer Board, Solderless Breadboard, Virtual Multimeter) has a subtle top grip header bar (`#1C1B20` with model title in `Cal Sans`).
  - Dragging brings the instrument to the top `z-index` layer (`pointer-events` isolated so knob dragging never drags the chassis).
  - All attached 2D Cubic Bezier cables recompute endpoints dynamically at 60 FPS as instruments move.
- **Default Ergonomic Bench Arrangement (`1440×900` Fit):**
  - **Top-Left:** DC Power Supply (`PSU-3005`) stacked above Function / Signal Generator (`FG-1000`).
  - **Top-Right:** 4-Channel Digital Oscilloscope (`DS-1054W`, largest focal instrument).
  - **Bottom-Left:** Custom Buffer Circuit Board (`BUF-5532`, positioned right next to Power Supply & Signal Generator for short, clean power/BNC runs).
  - **Bottom-Center/Right:** 830-Point Solderless Breadboard + Passive Component Dock + toggleable Virtual Multimeter.

### 3.3 Guided Exam Tiers Drawer (Live Validation Panel)
- **Container:** Collapsible right-edge Cal.com drawer (`304px` width, `#18181B` surface, `1px solid #363445` left border, overlays or docks cleanly without resetting canvas pan/zoom).
- **Tier Cards (`#1C1B20`, active tier highlighted with `#5E5B78` border):**
  - Displays Tier title (`Cal Sans`), objective summary (`Inter`), and live numeric comparison pills (`JetBrains Mono`), e.g.:
    - `R_inductor Probed: 14.2 Ω` → emerald check `✓`
    - `Target φ: 45.0° ± 2° | Live: 44.7° LAG` → emerald check `✓`
    - `RLC Resonance | Live φ: 0.4° (Aligned)` → emerald check `✓`
    - `AM FFT Peaks: f1=49.0kHz · f2=50.0kHz · f3=51.0kHz` → emerald check `✓`
  - **Auto-Check Behavior:** Subscribes to throttled (`10 Hz`) `OscilloscopeFrameView` and `MultimeterReading` telemetry from the Zustand store so milestones check off automatically the instant physical targets are met.

---

## 4. Hardware Front-Panel Layouts & Port Specifications

### 4.1 Digital Oscilloscope (`DS-1054W` — Rigol DS1054Z Inspired)
Dimensions: `760px × 410px` (logical canvas units). Clean dark chassis `#1C1B20` with `1px solid #363445`.

```text
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ DS-1054W  DIGITAL OSCILLOSCOPE   4-CH 100MHz                     [AUTO] [RUN/STOP] [SGL]│
├───────────────────────────────────────────────────┬──────┬─────────────────────────────┤
│ ┌─[TD]──H: 200µs/div──D: 0.00s──T: CH1 ↑ 4.00V──┐ │ [F1] │  UTILITY                    │
│ │   │   │   │   │   │  ┆  │   │   │   │   │   │ │ │ Menu │  [MEASURE] [CURSOR] [MATH]  │
│ │───┼───┼───┼───┼───┼──┼──┼───┼───┼───┼───┼───│ │ │ Soft │ ─────────────────────────── │
│ │   │   │  C1   │   │  ┆  │  C2   │   │   │   │ │ │ [F2] │  VERTICAL                   │
│ │ 1▶│~~~│~~~│~~~│~~~│~~┆~~│~~~│~~~│~~~│~~~│~~~│◀T │ keys │  [CH1] [CH2] [CH3] [CH4]    │
│ │ 2▶│~~~│~~~│~~~│~~~│~~┆~~│~~~│~~~│~~~│~~~│~~~│ │ │ [F3] │   ( Pos )     ( V/Div )     │
│ │───┼───┼───┼───┼───┼──┼──┼───┼───┼───┼───┼───│ │ │      │  [DC/AC/GND]  [1X/10X]      │
│ │   │   │   │   │   │  ┆  │   │   │   │   │   │ │ │ [F4] │ ─────────────────────────── │
│ │───┴───┴───┴───┴───┴──┴──┴───┴───┴───┴───┴───│ │ │      │  HORIZONTAL                 │
│ │ CH1: 2.0V/DC  CH2: 1.0V/AC  M: CH1-CH2      │ │ │ [F5] │   ( Pos )     ( T/Div )     │
│ │ Vpp:4.00V Freq:1.00kHz | Δτ:125µs φ:45.0°LAG│ │ │      │ ─────────────────────────── │
│ └─────────────────────────────────────────────┘ │ │      │  TRIGGER                    │
│                                                   │ │      │   ( Level )  [Src][↑/↓]   │
├───────────────────────────────────────────────────┴──────┴─────────────────────────────┤
│   (◉ CH1) [⏚]     (◉ CH2) [⏚]     (◉ CH3) [⏚]     (◉ CH4) [⏚]        [Cal 1kHz ◉]      │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Canvas Display (`480px × 320px` crisp 12×8 grid, `40px/div` at 1x, DPR-scaled for Retina displays):**
  - Renders 12×8 graticule with 0.2-div center axis ticks, zero-reference flags (`1▶`, `2▶`, `3▶`, `4▶`) on the left gutter, trigger level arrow (`◀T`) and horizontal trigger point (`▼`) on top/right gutters.
  - Sub-pixel smooth `CanvasRenderingContext2D` strokes (`1.75px` width + subtle phosphor glow `shadowBlur: 4`).
  - Draggable **Vertical Time Cursors (`C1`, `C2`)** with top drag-handle pills and live HUD card showing `t1`, `t2`, `Δτ`, `1/Δτ`, and `φ = 360° × f × Δτ (Leading / Lagging)`.
  - **`Math -> FFT` Spectrum View:** Pressing `MATH` and selecting softkey `F3 [FFT]` splits the lower 4 divisions (or full-screen spectrum toggle) into a calibrated frequency-domain analyzer (`--scope-math` `#C084FC` trace with subtle vertical fill) displaying `0 Hz` to `f_s / 2` (or zoomed span around carrier), `dBV` / `Vrms` vertical scale, and automated peak callout badges labeling `f1 = |f_mod - f|`, `f2 = f`, and `f3 = f_mod + f` during AM Low-Pass Filter experiments.
- **Dynamic Softkeys (`F1`–`F5`):** Strictly aligned horizontally to the 5 contextual menu cards on the right edge of the scope screen (switching dynamically when `CH1–4`, `MEASURE`, `CURSOR`, `MATH` (`CH1+CH2` / `CH1-CH2` / `FFT` / `Src` / `dBV|Vrms`), or `TRIGGER` is pressed).
- **Bottom BNC Ports:** Each channel provides a **Signal BNC socket** (spawns a Red probe clip) and an adjacent **Common-Ground lug** `[⏚]` (spawns a Black alligator ground clip, visually linked by a subtle printed ground bus line across `CH1`–`CH4` to remind students of the **Common-Ground Oscilloscope Rule**).

### 4.2 Function / Signal Generator (`FG-1000`)
Dimensions: `360px × 210px`.
- **Top OLED Readout (`#0B0B0E` with `1px solid #363445`):**
  - Large `JetBrains Mono` Frequency display (click to type exact Hz/kHz/MHz) + Waveform badge (`SINE`, `SQR`, `TRI`, `AM`).
  - Secondary telemetry row: `Vpp: 4.00 V` | `Offset: +4.00 V` | `AM: 50% @ 1.0 kHz` (when in AM mode) | `OUT: ON/OFF` pill.
- **Control Grid:**
  - Waveform buttons: `[Sine]` `[Square]` `[Triangle]` `[AM]`
  - Decade Range selector: `[100Hz]` `[1kHz]` `[10kHz]` `[100kHz]` `[1MHz]`
  - 4 Tactile Rotary Knobs: `Coarse Freq`, `Fine Tune`, `Amplitude (Vpp)`, `DC Offset` (plus contextual `AM Depth` & `AM Freq` sliders/mini-knobs revealed cleanly when `AM` is active).
  - Illuminated `[OUTPUT]` button + Front `BNC` jack (center signal + shield `GND`).

### 4.3 DC Power Supply (`PSU-3005`)
Dimensions: `360px × 145px`.
- **Dual Tabular Digital Readouts:** `15.00 V` (primary white `#F4F4F6`) and `0.024 A` (secondary cyan/amber `#A1A1AA` / `#F59E0B`), paired with live `CV` (emerald pill) and `CC` (amber pill) status indicators.
- **Controls:** `Voltage` rotary knob (`0.0–30.0 V`), `Current Limit` rotary knob (`0.01–3.00 A`), illuminated `[POWER]` button.
- **Ports:** Right-aligned Red `+` banana jack (`#DC2626`) and Black `-` banana jack (`#18181B`).

### 4.4 Custom Buffer Circuit Board (`BUF-5532`)
Dimensions: `320px × 175px`, housed inside a clean Cal.com matte mounting tray (`#1C1B20` border `#363445`) holding the two authentic PCB assemblies side-by-side:

```text
┌────────────────────────────────────────────────────────┐
│ BUF-5532   NE5532 SINGLE-SUPPLY BUFFER BOARD           │
├──────────────────────────┬─────────────────────────────┤
│  ╔════════════════════╗  │  ╔═══════════════════════╗  │
│  ║  BLUE PCB (#1D3B60)║  │  ║ PINK MODULE (#EBB9BE) ║  │
│  ║                    ║  │  ║                       ║  │
│  ║  [ ● ]  (-) Black  ║  │  ║   ┌───────────┐       ║  │
│  ║                    ║  │  ║   │ ▓ VIN1    │ Green ║  │
│  ║  ( ◉ )  Signal In  ║──┼──║   │ ░ VIN2    │ Slide ║  │
│  ║         (Silver)   ║  │  ║   └───────────┘       ║  │
│  ║                    ║  │  ║  [NE5532 IC]  ● PWR   ║  │
│  ║  [ ● ]  (+) Red    ║  │  ║                       ║  │
│  ║                    ║  │  ║  (o)Vout1 (o)GND (o)V2║  │
│  ╚════════════════════╝  │  ╚═══════════════════════╝  │
└──────────────────────────┴─────────────────────────────┘
```

- **Left Blue PCB:** Vertical column of 3 ports—top Black Banana Jack (`-` / `GND`), middle Silver BNC Jack (`Signal In`), bottom Red Banana Jack (`+` / `+15 V`).
- **Right Light-Pink Module:** Interactive tactile Green Slide Switch (`VIN1` / `VIN2` with crisp sliding transition & state highlight), DIP-8 `NE5532` IC graphic, active Power LED (unlit dark `#3F3F46` when unpowered; glowing Emerald `#10B981` when `+V_cc ≥ 4.5 V`), and 3 clearly silkscreened output header pins (`Vout 1`, `GND`, `Vout 2`) that accept jumper pins or oscilloscope alligator clips.

### 4.5 Solderless Breadboard, Passives & Virtual Multimeter
- **830-Point Breadboard (`580px × 215px`):**
  - Framed inside a Cal-styled bezel with subtle column numbers (`1`–`63`) and row labels (`a–e`, `f–j`, `+`, `-`).
  - **Continuity Hover Highlight:** Hovering any tie-point illuminates all 5 holes in that vertical bus (or the entire horizontal power rail) with `--accent-primary-hover` (`#6E6A8C` @ 35% opacity) and a crisp `#6E6A8C` ring.
  - **Placed Components & Live Parameter Hot-Reload Popover:**
    - Clicking any placed passive opens a compact Cal-styled floating inspector pill (`#1C1B20`, `1px solid #363445`) featuring **E24 standard quick-preset chips** (e.g., `220 Ω`, `330 Ω`, `470 Ω`, `1 kΩ`, `2.2 kΩ`, `4.7 kΩ`) plus a custom numeric input. Every edit immediately invokes `engine.patchComponentParam(...)` so the 60 FPS oscilloscope updates live with zero simulation pause or reset.
    - *Resistors:* Axial ceramic body with programmatically computed 4-band IEC 60062 color rings updating in real time during hot-reload.
    - *Capacitors:* Disc ceramic (`0.1 µF`) or radial cylinder (`1.0 µF`) with readable capacitance code and live E24/decade hot-reload.
    - *Inductors:* Coiled bobbin/toroid visual showing nominal inductance (`3.3 mH`) while **hiding** its session-randomized $R_{\text{inductor}}$ so the student must probe it with the Multimeter.
- **Virtual Multimeter (`210px × 300px`):**
  - Draggable handheld DMM styled in dark Cal chassis (`#1C1B20`) with crisp recessed LCD (`#0B0B0E`, `JetBrains Mono` 4.5-digit auto-ranging readout + unit glyph `Ω`, `kΩ`, `µF`, `mH`, `V⎓`, `V~`, `OL`, `ERR: LIVE`).
  - 6-position clickable/rotatable mode selector (`Ω`, `C`, `L`, `V⎓`, `V~`, `🔊 Continuity`).
  - Red (`VΩmA`) & Black (`COM`) ports + draggable Red/Black probe tips that snap onto breadboard holes, buffer pins, or loose tray components.

---

## 5. Tactile Controls & Interactive 2D Cable Mechanics

### 5.1 Rotary Knob UX Specification
Every rotary knob (`Volts/Div`, `Time/Div`, `Position`, `Trigger Level`, `Coarse`, `Fine Tune`, `Amplitude`, `Offset`, `Voltage`, `Current`) uses a unified `RotaryKnob` component:
- **Visual Construction:** Circular SVG dial (`36px`–`48px`) in `#2E2C3B` with `1px solid #363445`, radial position tick arc in `#6E6A8C` (or channel color for active vertical knob), crisp white indicator notch, and subtle tactile knurling ticks.
- **Multi-Modal Input:**
  1. **Vertical Click-Drag (Primary):** Dragging upward increases value; dragging downward decreases (`140px` vertical travel = full sweep or 10 discrete detents). Works reliably on laptop trackpads and mice.
  2. **Circular Drag (Optional toggle / outer-ring feel):** Supports angular dragging for users who prefer rotary motion.
  3. **Precision Modifier:** Holding `Shift` while dragging reduces sensitivity by `0.1×` for fine tuning.
  4. **Mouse Wheel:** Hovering a knob and scrolling steps cleanly by 1 detent (for discrete 1-2-5 scales) or 1 fine increment (for continuous knobs) without zooming the workbench canvas.
  5. **Direct Numeric Entry:** Double-clicking the knob's value badge opens an inline `JetBrains Mono` popover input accepting engineering suffixes (`k`, `m`, `u`/`µ`, `n`, e.g., `6.19k` → `6190 Hz`).
  6. **Push-to-Action:** Center-clicking (or pressing `0` while focused) on `Position` knobs resets offset to `0`; on `Trigger Level` knob snaps trigger to `50%` of the active signal.
- **Accessibility:** Full `role="slider"`, `aria-valuemin`, `aria-valuemax`, `aria-valuenow`, `aria-valuetext`, and keyboard `ArrowUp`/`ArrowDown`/`PageUp`/`PageDown` navigation.

### 5.2 Interactive 2D Cubic Bezier Cable System
Rendered in a dedicated full-canvas SVG overlay layer synchronized with the 2D pan/zoom transform:

1. **Click-to-Wire Workflow:**
   - **Step 1 (Pick Source):** Hovering any port highlights compatible target ports across the bench with a subtle pulsing `#6E6A8C` ring. Clicking the source port starts a live wire preview.
   - **Step 2 (Live Bezier Preview):** A smooth Cubic Bezier curve connects the source port `(x1, y1)` to the live cursor `(x2, y2)` with realistic gravity sag:
     $$d = \sqrt{(x_2 - x_1)^2 + (y_2 - y_1)^2}, \quad S(d) = \min(140,\; 24 + 0.28 \cdot d)$$
     Control points: $C_1 = (x_1 + n_{1x}\cdot 28,\; y_1 + S(d))$, $C_2 = (x_2 + n_{2x}\cdot 28,\; y_2 + S(d))$, where $\vec{n}$ is the port exit normal.
   - **Step 3 (Snap & Latch):** Clicking a compatible target port commits the connection, triggers netlist recompilation in `< 1 ms`, and renders the connector artwork at both endpoints. Pressing `Esc` or right-clicking empty canvas cancels the pending cable.
2. **Connector Visual Archetypes:**
   - **BNC Cable:** Coaxial charcoal sheath (`#3F3F46`, `3.5px` stroke) with metallic silver barrel collars (`#CBD5E1`) at ends. For Scope Probes, a BNC barrel splits cleanly at a Y-junction into a channel-colored signal alligator clip + black ground alligator clip.
   - **Banana Cables:** High-visibility red (`#EF4444`) or black (`#27272A` with `#71717A` highlight) `3px` cable with molded banana plug boots.
   - **Breadboard Jumpers:** Crisp `2px` color-coded insulated wires with metallic pin tips seated cleanly into breadboard holes.
3. **Clean Disconnect UX:**
   - **Right-click** anywhere along a cable path immediately unplugs it with a subtle undo toast (`Ctrl+Z` restores).
   - **Hover Disconnect Pill:** Hovering over a cable's midpoint thickens the hit-stroke highlight and surfaces a small floating `×` / snip icon button (`#1C1B20` with `#EF4444` hover) for one-click removal (trackpad-friendly).
4. **Fault & Warning Overlays:**
   - **Common-Ground Short:** Animates a pulsing `#EF4444` dashed warning halo over the two conflicting ground clips and opens a concise Cal-styled diagnostic card explaining the shorted component and how to fix it.
   - **Floating `GND` Clip:** Highlights an unattached black ground clip with an amber pulsing ring (`#F59E0B`) and `FLOATING_GROUND` telemetry cue when a scope probe signal clip is wired without a ground reference.

---

## 6. Zero-Copy Rust-to-TypeScript Architecture & Wasm Fallback

### 6.1 End-to-End Dataflow Architecture

```mermaid
flowchart LR
    subgraph UI["React + TypeScript Workbench UI"]
        State["Zustand / Store<br/>(Netlist, E24 Hot-Reload, Cables)"]
        Canvas["Oscilloscope Canvas<br/>(60 FPS Waveforms + FFT)"]
        DMM["Multimeter, Exam Tiers & Fault HUD"]
    end

    subgraph Bridge["src/wasm/engineBridge.ts (ISimulationEngine)"]
        Loader["Wasm Bootstrap +<br/>Auto Fallback Selector"]
        WasmAdapter["WasmEngineAdapter<br/>(Zero-Copy Float32Array View)"]
        TsFallback["TsFallbackEngine<br/>(Pure TS Solver + FFT Parity)"]
    end

    subgraph Rust["Rust Core: crates/circuit-engine (wasm32-unknown-unknown)"]
        Netlist["Union-Find Netlist<br/>+ Live Hot-Reload + Fault Guard"]
        Dispatcher["Hybrid Solver Dispatcher"]
        Phasor["Complex Phasor<br/>(num-complex)"]
        RK4["State-Space RK4"]
        MNA["Companion-Model MNA<br/>(G_eq, I_eq)"]
        ScopeDSP["Coupling + Trigger Lock<br/>+ Math + Measure DSP"]
        FftMod["Hann Window + FFT<br/>(rustfft + Peak Finder)"]
        Mem[("Wasm Linear Memory<br/>Shared Output Buffer (44 KB)")]
    end

    State -->|"Netlist & Live Param Patches"| Loader
    Loader -->|"Primary"| WasmAdapter
    Loader -.->|"If Wasm Unavailable"| TsFallback
    WasmAdapter --> Netlist
    Netlist --> Dispatcher
    Dispatcher --> Phasor & RK4 & MNA
    Phasor & RK4 & MNA --> ScopeDSP
    ScopeDSP --> FftMod
    ScopeDSP & FftMod -->|"In-Place Write"| Mem
    Mem -->|"Zero-Copy Float32Array Subarrays"| Canvas
    TsFallback -->|"Identical Float32Array Contract"| Canvas
    WasmAdapter & TsFallback --> DMM
```

### 6.2 Zero-Copy Shared Memory Buffer Layout (`WasmEngineAdapter`)
To sustain 60 FPS with zero per-frame JS garbage collection, Rust allocates a single contiguous buffer (`Vec<f32>`) inside Wasm linear memory and exposes its pointer and strides once at initialization:

- **Time-Domain Samples per Trace:** `N_SAMPLES = 2048` (`Float32`, 4 bytes each = `8 KB` per trace).
- **Frequency-Domain FFT Bins:** `N_FFT_BINS = 1024` (`Float32`, positive frequencies `0 .. f_s/2` = `4 KB`).
- **Contiguous Memory Map (`5 × 2048 + 1024 = 11,264 floats` = `44 KB` total):**
  - `[0 .. 2048)` → `CH1` post-coupling, post-trigger voltage samples (Volts)
  - `[2048 .. 4096)` → `CH2` samples (Volts)
  - `[4096 .. 6144)` → `CH3` samples (Volts)
  - `[6144 .. 8192)` → `CH4` samples (Volts)
  - `[8192 .. 10240)` → `MATH (CH1 ± CH2)` samples (Volts)
  - `[10240 .. 11264)` → `FFT` single-sided magnitude spectrum (`dBV` or `Vrms`)
- **Detachment-Safe Accessor:** Before reading on each `requestAnimationFrame` tick, `WasmEngineAdapter` checks `this.cachedBuffer !== wasmMemory.buffer` (which occurs only if Wasm linear memory grows) and recreates the `Float32Array` sub-views only on growth; otherwise it reads directly from existing views with **zero allocations**.

### 6.3 Abstract Engine Interface Contract (`src/wasm/engineBridge.ts`)

```ts
export type EngineBackend = 'wasm' | 'ts-fallback';
export type WaveformType = 'sine' | 'square' | 'triangle' | 'am';
export type CouplingMode = 'DC' | 'AC' | 'GND';
export type TriggerSlope = 'rising' | 'falling';
export type TriggerMode = 'auto' | 'normal';
export type AcquisitionState = 'RUN' | 'STOP' | 'SINGLE_WAIT';
export type MathOperation = 'OFF' | 'CH1_PLUS_CH2' | 'CH1_MINUS_CH2' | 'FFT';
export type FftScaleMode = 'dBV' | 'Vrms';

export interface ChannelConfig {
  enabled: boolean;
  voltsPerDiv: number;      // 0.02 .. 50
  verticalOffsetDiv: number;// -4.0 .. +4.0
  coupling: CouplingMode;
  probeAttenuation: 1 | 10;
  inverted: boolean;
}

export interface OscilloscopeConfig {
  timePerDiv: number;       // 5e-6 .. 50e-3
  horizontalOffsetSec: number;
  channels: [ChannelConfig, ChannelConfig, ChannelConfig, ChannelConfig];
  triggerSource: 0 | 1 | 2 | 3;
  triggerSlope: TriggerSlope;
  triggerLevelVolts: number;
  triggerMode: TriggerMode;
  acquisition: AcquisitionState;
  mathOp: MathOperation;
  mathVoltsPerDiv: number;
  mathOffsetDiv: number;
  fftSource: 0 | 1 | 2 | 3;
  fftScale: FftScaleMode;
}

export interface SignalGenConfig {
  outputEnabled: boolean;
  waveform: WaveformType;
  frequencyHz: number;
  amplitudeVpp: number;
  dcOffsetVolts: number;
  amModIndex: number;       // 0.0 .. 1.0
  amModFreqHz: number;
  outputImpedanceOhms: number; // default 50
}

export interface PowerSupplyConfig {
  powerOn: boolean;
  voltageSet: number;       // 0.0 .. 30.0 (default 15.0)
  currentLimitAmps: number; // 0.01 .. 3.00 (default 0.50)
}

export interface BufferBoardConfig {
  switchRoute: 'VIN1' | 'VIN2';
  vccNodeId: number | null;
  gndNodeId: number | null;
  signalInNodeId: number | null;
  vout1NodeId: number | null;
  vout2NodeId: number | null;
}

export interface ChannelMeasurements {
  vMax: number | null;
  vMin: number | null;
  vpp: number | null;
  vRms: number | null;
  frequencyHz: number | null;
  periodSec: number | null;
}

export interface FftPeak {
  label: 'f1' | 'f2' | 'f3';
  frequencyHz: number;
  magnitude: number;        // dBV or Vrms matching fftScale
  binIndex: number;
}

export interface DiagnosticWarning {
  code:
    | 'COMMON_GROUND_SHORT'
    | 'FLOATING_GROUND'
    | 'BUFFER_RAIL_CLIPPING'
    | 'PSU_CC_LIMIT'
    | 'BUFFER_UNPOWERED';
  severity: 'warning' | 'danger';
  message: string;
  affectedNodes: number[];
}

export interface OscilloscopeFrameView {
  samplesPerChannel: number;
  ch1: Float32Array;
  ch2: Float32Array;
  ch3: Float32Array;
  ch4: Float32Array;
  math: Float32Array;
  fftBins: Float32Array;    // 1024 positive-frequency magnitude bins (zero-copy)
  fftSpanHz: number;        // Nyquist span f_s / 2
  fftPeaks: FftPeak[];      // Top spectral peaks (e.g. AM f1, f2, f3)
  triggerStatus: 'TD' | 'AUTO' | 'WAIT' | 'STOP';
  measurements: [ChannelMeasurements, ChannelMeasurements, ChannelMeasurements, ChannelMeasurements];
  psuActualVolts: number;
  psuActualAmps: number;
  psuMode: 'OFF' | 'CV' | 'CC';
  bufferPowerLedOn: boolean;
  warnings: DiagnosticWarning[];
}

export interface MultimeterReading {
  displayValue: string;     // e.g. "18.42" | "OL" | "ERR: LIVE"
  unit: string;             // e.g. "Ω" | "kΩ" | "µF" | "mH" | "V"
  continuityBeep: boolean;
  liveCircuitBlocked: boolean;
}

export interface ISimulationEngine {
  readonly backend: EngineBackend;
  init(): Promise<void>;
  updateNetlist(netlistJson: string): void;
  /**
   * Live Parameter Hot-Reload (CRUMB benchmark):
   * Patches a single passive/module value (e.g., E24 resistance/capacitance/inductance)
   * directly inside the active solver without pausing or resetting DDS phase/reactive state.
   */
  patchComponentParam(componentId: string, param: 'resistance' | 'capacitance' | 'inductance' | 'switchRoute', value: number): void;
  stepAndCapture(
    dtWallSec: number,
    scope: OscilloscopeConfig,
    sigGen: SignalGenConfig,
    psu: PowerSupplyConfig,
    buffer: BufferBoardConfig
  ): OscilloscopeFrameView;
  runAutoset(
    scope: OscilloscopeConfig,
    sigGen: SignalGenConfig,
    psu: PowerSupplyConfig,
    buffer: BufferBoardConfig
  ): Partial<OscilloscopeConfig>;
  probeMultimeter(
    mode: 'OHM' | 'CAP' | 'IND' | 'VDC' | 'VAC' | 'CONT',
    nodeA: number | null,
    nodeB: number | null
  ): MultimeterReading;
  dispose(): void;
}
```

---

## 7. Extensible Plugin Registry Architecture

To support future instruments and nonlinear modules cleanly without modifying core canvas or solver orchestration, every bench item registers through a unified plugin contract.

### 7.1 Frontend Component API & Registry (`src/registry/equipmentRegistry.ts`)
Benchmarked against CRUMB's modular component architecture, every instrument, module, and passive declares its ports, E24 hot-reloadable presets, and netlist elements in one self-contained descriptor:
```ts
export interface PortDescriptor {
  id: string;
  label: string;
  connectorType: 'bnc' | 'banana-red' | 'banana-black' | 'alligator' | 'header-pin' | 'breadboard-hole';
  offsetX: number; // local coords relative to chassis top-left
  offsetY: number;
  exitNormal: [number, number];
  isGroundClip?: boolean;
}

export interface EquipmentPlugin<TState = Record<string, unknown>> {
  typeId: string;                     // e.g. 'oscilloscope', 'resistor', 'mystery-blackbox'
  displayName: string;
  category: 'instrument' | 'module' | 'passive' | 'probe';
  defaultSize: { width: number; height: number };
  ports: PortDescriptor[];
  e24Presets?: number[];              // Standard E24 value chips for live parameter hot-reload
  hotReloadable?: boolean;            // True if parameter updates patch Rust in-place without reset
  createInitialState: (seed?: number) => TState;
  toNetlistElements: (instanceId: string, state: TState, portNodeMap: Record<string, number>) => NetlistElement[];
  PanelComponent: React.FC<{ instanceId: string; state: TState }>;
}
```

### 7.2 Rust Companion-Model Handler Trait (`ComponentStamp`)
On the Rust side (`crates/circuit-engine`), every circuit primitive implements a `ComponentStamp` trait producing equivalent conductances ($G_{\text{eq}}$) and history currents ($I_{\text{eq}}$) so arbitrary user-wired breadboard topologies solve with A-stable accuracy:
- `stamp_phasor(&self, omega: f64, y_matrix: &mut ComplexMatrix, rhs: &mut [Complex64])`
- `stamp_mna_transient(&self, dt: f64, prev_state: &ComponentState, g_matrix: &mut RealMatrix, rhs: &mut [f64])` — stamps equivalent conductance companion models ($G_C = \frac{2C}{h}$, $G_L = \frac{h}{2L}$, plus series $R_{\text{inductor}}$) directly into the MNA conductance matrix
- `hot_reload_param(&mut self, param: ParamKey, value: f64)` — updates component values in-place without discarding capacitor voltage / inductor current state continuity
- `update_state(&self, dt: f64, node_voltages: &[f64], state: &mut ComponentState)`

### 7.3 Future Expansion Blueprint (Zero Core Rewrites)
- **2-Port Mystery Blackbox (`typeId: 'mystery-blackbox'`):** Registers a sealed 2-port module (`In`, `GND`, `Out`) with an integrated or external $R_L = 1\text{ k}\Omega$ load slot; its `toNetlistElements` emits hidden internal `R` + `C` or `R` + `L` stamps while hiding values from the UI inspector, exposing an optional "Check My Linear Regression" verification dialog.
- **Diode / Rectifier (`typeId: 'diode'`):** Registers a Shockley diode companion model linearized via Newton-Raphson iterations inside the Trapezoidal MNA step loop.
- **Potentiometer (`typeId: 'potentiometer'`):** Registers a 3-terminal (`A`, `Wiper`, `B`) dual-resistor stamp $R_1 = \alpha R_{\text{tot}}$, $R_2 = (1-\alpha) R_{\text{tot}}$ driven by a live `RotaryKnob`.
- **Automated Bode Plotter (`typeId: 'bode-plotter'`):** Invokes `stamp_phasor` across a 200-point logarithmic frequency sweep and renders Gain (`dB`) and Phase (`°`) plots in a Cal-styled dual-axis canvas card.

---

## 8. Proposed Implementation Structure & Tauri v2 Readiness

*(For architectural review only — no source files or folders will be created until approval.)*

```text
Lab-Electronics-Simulation/
├── AGENTS.md                       # Authoritative agent rules & session protocol
├── docs/
│   ├── PRD.md                      # Product Requirements & Simulator Benchmarks
│   ├── DESIGN.md                   # Visual Design System & Zero-Copy Technical Spec
│   └── PROGRESS.md                 # Living milestone checklist & session handoff log
├── crates/
│   └── circuit-engine/             # Rust Wasm physics, DSP & FFT crate
│       ├── Cargo.toml              # wasm-bindgen, num-complex, rustfft, serde
│       └── src/
│           ├── lib.rs              # wasm-bindgen exports, hot-reload API & zero-copy buffer
│           ├── netlist.rs          # Union-Find graph, common-ground & floating-GND detector
│           ├── component.rs        # ComponentStamp trait & equivalent companion models
│           ├── solver_phasor.rs    # Complex AC & AM superposition solver
│           ├── solver_rk4.rs       # 4th-Order Runge-Kutta state-space solver
│           ├── solver_mna.rs       # Trapezoidal companion-model MNA + LU solver
│           ├── buffer_model.rs     # NE5532 single-supply rail clipping & switch routing
│           ├── scope_dsp.rs        # AC/DC/GND coupling, edge trigger lock, Autoset, Measure
│           ├── fft.rs              # Hann-windowed rustfft spectrum & AM peak finder (f1/f2/f3)
│           └── multimeter.rs       # Auto-ranging R/C/L/V/Continuity + live-circuit guard
├── src/
│   ├── styles/tokens.css           # Cal Sans UI Dark tokens & typography imports
│   ├── wasm/
│   │   ├── engineBridge.ts         # ISimulationEngine, WasmEngineAdapter, boot selector
│   │   └── tsFallbackEngine.ts     # Pure TS parity fallback (Phasor + RK4 + MNA + DSP + FFT)
│   ├── registry/
│   │   └── equipmentRegistry.ts    # Modular Component API, E24 presets & plugin registry
│   ├── store/
│   │   ├── workbenchStore.ts       # Canvas pan/zoom, cables, breadboard, hot-reload actions
│   │   ├── presets.ts              # 5 Curriculum Exam Presets
│   │   ├── examTiers.ts            # Guided Exam Tiers & real-time milestone validators
│   │   └── faults.ts               # Fault Finding Simulator ("Inject Fault") scenarios
│   ├── components/
│   │   ├── controls/RotaryKnob.tsx # Multi-modal tactile rotary knob
│   │   ├── canvas/CableLayer.tsx   # Interactive 2D Cubic Bezier cables & connectors
│   │   ├── instruments/
│   │   │   ├── Oscilloscope.tsx    # Rigol DS1054Z panel + 60 FPS Canvas + FFT + Cursors
│   │   │   ├── SignalGenerator.tsx # Continuous DDS generator + AM controls
│   │   │   ├── PowerSupply.tsx     # 0-30V CV/CC DC power supply
│   │   │   ├── BufferBoard.tsx     # Blue PCB + Pink Module + VIN1/VIN2 + NE5532 LED
│   │   │   ├── Breadboard.tsx      # 830-pt bus highlights + E24 hot-reload passives
│   │   │   └── Multimeter.tsx      # Handheld auto-ranging DMM + probes
│   │   └── chrome/
│   │       ├── TopToolbar.tsx      # Cal.com mode bar, presets, fault injector, engine badge
│   │       └── ExamDrawer.tsx      # Collapsible Guided Exam Tiers drawer w/ live checks
│   └── App.tsx
└── (future) src-tauri/             # Tauri v2 desktop wrapper (shares exact dist/ & Wasm core)
```

### Tauri v2 Desktop Packaging Readiness
- Zero backend server dependencies; all simulation executes locally in Rust/Wasm (or TS fallback).
- File save/load (circuit JSON exports) abstracted behind a tiny storage adapter compatible with both Browser File API and Tauri `plugin-fs` / `plugin-dialog`.
- Strict `< 150 MB` RAM ceiling and zero-copy typed arrays ensure native-grade desktop responsiveness inside Tauri's WebView.
