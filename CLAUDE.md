# CLAUDE.md — Factory Planning and Training (v1.0)

## 1. Project Identity & Language Rules
- **Project Name:** `Factory Planning and Training` (do NOT use brand names like "Apex" or "Valvue" anywhere).
- **Language & Tone:** Plain, practical **British manufacturing engineering terminology** (`£`, `metres`, `spaghetti diagram`, `Takt`, `SMED`, `Kanban`, `PFMEA`, `TPM`, `OTIF`, `RFT`). Zero retail terms, zero AI buzzwords, and zero dark sci-fi UI themes.
- **Visual Style:** Calm, uncluttered light engineering workspace (`#F8FAFC` background, `#FFFFFF` cards, `#111827` charcoal text, `#CBD5E1` borders, `#1E3A8A` deep navy accent).

## 2. Offline-First 3-App Architecture (`dist-offline/`)
Build 3 self-contained single-file HTML applications that work 100% offline (`file://` or USB stick, zero internet/CDN dependencies):
1. `dist-offline/index.html` — **Main SQCDP Factory Model** (expandable `45m × 30m` to `60m × 40m` multi-product floorplan with mirrored `Cell 1–4` drill-down, embedded Process Routes `.json/.csv`, `0–3` Skills Matrix, PFMEA `RPN` + `Action Priority H/M/L`, Milestone Gantt `Wk 0–28+`, active `DECDIC` gate dials, and built-in Lite DES + 500-run Monte Carlo).
2. `dist-offline/lean-workbench.html` — **Lean Analysis & Cell Design Workbench** (syncs via `BroadcastChannel('fpt-factory-sync')` + JSON token fallback; 5 visual boards: P&Q Typology, VSM & Bottlenecks, Kanban/Buffer Queue Sandbox `B1–B4`, Muther/From-To & Cell Layout, Yamazumi Takt Balance).
3. `dist-offline/facilitator-pm.html` — **Facilitator PM & 1-to-1 Group Console** (optional `PIN 4321`, auto-routes `Group{N}_G{gate}.json` into 4 isolated 1-to-1 group slots, generates 3-bullet coaching feedback, issues 4-digit gate unlock codes, and exports G6 Cohort PDF / CSV / Siemens Tecnomatix JSON).

## 3. Core Engineering & Governance Rules (`DECDIC` 6-Gate Lifecycle)
- **The 6 `DECDIC` Gates:**
  1. **G1 Define:** Charter, Scenario (`A–H`), `P&Q` typology, `VSM` bottleneck (`96%`), Shift Pattern, 5S %, Transfer Batch (`1–25`), Pull Mode.
  2. **G2 Evaluate (Machine & Footprint Lock):** Lock Machine Provenance (`UKR/FRS/JPN/GER`), Automation, TPM (`0%–15%`), and **Factory Footprint Growth Tier** (`Standard 45m×30m` vs. `Annex 52m×35m +£65k/+2w` vs. `Expanded Bay 60m×40m +£130k/+4w`); outputs `MachineRFQSpec.json`.
  3. **G3 Concept (Concept Freeze):** Arrange `Cell 1–4` on chosen floorplan (`≤ 26m` travel, zero exclusion-zone clashes), size Buffers `B1–B4` (`0–25`), apply PFMEA `O/D` controls (`Severity` fixed), lock major packages (`SMED`, `MES`, `Poka-Yoke`, `FAT Expediting`).
  4. **G4 Detail (Final Engineering Lock):** Yamazumi balance (`2–5` ops, `PFD 5–18%`), final buffers, Cross-Training (`0–100%`), Ergonomic Assists / Local Fixtures.
  5. **G5 Implementation (DES Stress Test & Commissioning):** Commissioning Float (`0–6w`), Built-In Lite DES + 500-Run Monte Carlo across all 4 product routes + optional Siemens Tecnomatix export.
  6. **G6 Consolidate (Handover & Through-Life Sign-Off):** Standard work handover, hidden risk reveal, **Years 1–3 Through-Life Trajectory** (validating whether chosen factory footprint absorbs Year-2 volume/NPI growth), and **3-Part Final Score (`Match / Beat`)**.
- **Post-Freeze Penalties & PFMEA:** Post-G3 changes incur `+£15k–£45k` & `+1–2w` penalties. PFMEA process controls reduce `O` and `D` only—`S` stays fixed unless a product design concession is explicitly triggered.
- **3-Part Final Score (`Match / Beat`):** `30%` On-Time & On-Budget Delivery + `35%` Day-1 Charter Fit + `35%` 3-Year Through-Life Performance.

## 4. Versioning & Code Structure
- App version `v1.0`; passport data contract `FactoryPassportSchema/v1`.
- `src/core/` modules stay ≤ 350 lines per file and ≤ 40 lines per function, with British manufacturing names and a plain-English comment above every calculation (checked by `scripts/codeSize.mjs` in the test suite).

## 5. Verification Standard
- Every pull/commit must pass `npx tsc --noEmit` and `npm test` (Vitest) with zero errors.
- `npm run build:offline` must produce all three `dist-offline/` bundles cleanly.
