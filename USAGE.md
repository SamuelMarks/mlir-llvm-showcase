<!-- SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception -->

# Passglass Usage Manual

This manual covers installing, building, running, exploring, time-travel debugging, sharing, and certifying **Passglass** — the zero-server WebAssembly compiler explorer for **`coblang`** (COBOL), **`rook`** (R), and **`olang`** (OCaml).

For internal system design, linear-memory C-ABI diagrams, and MLIR/LLVM pipeline details, see [`ARCHITECTURE.md`](ARCHITECTURE.md).

---

## Table of Contents

1. [Installation, WASM Staging, & Static Deployment](#1-installation-wasm-staging--static-deployment)
2. [Workspace Interface Tour](#2-workspace-interface-tour)
3. [Exploring the 3 Compilers & 29 Target Standards](#3-exploring-the-3-compilers--29-target-standards)
4. [Curated Example Walkthroughs (`12` Examples)](#4-curated-example-walkthroughs-12-examples)
5. [Interactive Source-to-ASM & Time-Travel Debugging](#5-interactive-source-to-asm--time-travel-debugging)
6. [Uploading Local Source Files & Drag-and-Drop](#6-uploading-local-source-files--drag-and-drop)
7. [Sharing Reproducible Examples via Base64URL Links](#7-sharing-reproducible-examples-via-base64url-links)
8. [Keyboard Navigation, Accessibility, & Mobile Layout](#8-keyboard-navigation-accessibility--mobile-layout)
9. [Developer Quality Gates & Troubleshooting](#9-developer-quality-gates--troubleshooting)

---

## 1. Installation, WASM Staging, & Static Deployment

### 1.1 Environment Prerequisites

- **Node.js `22.6+`**: Managed natively by **`libscript`** (supports native TypeScript execution via `--experimental-strip-types`). Do **not** use `mise` or `fnm` configuration files in this repository.
- **Rust + `wasm32-unknown-unknown`** *(optional — only needed when rebuilding `.wasm` compiler binaries from sibling checkouts `../rook`, `../olang`, and `../coblang`)*:
  ```bash
  rustup target add wasm32-unknown-unknown
  ```
- **Binaryen `wasm-opt`** *(optional — automatically detected on `PATH` or in `../coblang/.wasm-cache/binaryen` by `scripts/build-wasm.sh` for `-Oz` post-link shrinking)*.

### 1.2 Installing & Starting the Dev Server

```bash
# Install development and test tooling (0 runtime npm dependencies)
npm install

# Start Vite 8 dev server with instant HMR
npm run dev
```

Open the printed local URL (typically `http://localhost:5173`) in any modern evergreen browser (Chromium, Firefox, or Safari with WebAssembly SIMD128 and tail-call support).

### 1.3 Rebuilding & Staging Live Compiler `.wasm` Assets

Staged compiler binaries live in `public/wasm/` alongside `public/wasm/manifest.json`. To rebuild all three compilers from sibling directories (`../rook`, `../olang`, `../coblang`) without modifying any sibling `Cargo.toml`:

```bash
# Rebuild, optimize (-Oz), ABI-verify, and stage all 3 compilers
npm run build:wasm

# Rebuild only a single sibling compiler during iterative compiler work
./scripts/build-wasm.sh --only=coblang
./scripts/build-wasm.sh --only=rook
./scripts/build-wasm.sh --only=olang
```

Check the **Backend Status Badge** in the top-right corner of the bottom console pane to confirm active WASM status:

| Badge Text | Meaning |
| :--- | :--- |
| **`100% Live WASM`** | All three staged binaries (`coblang_wasm.wasm`, `rook_wasm.wasm`, `olang_frontend_wasm.wasm`) passed `manifest.json` and `passglass_abi_version() === 1` verification. |
| **`Live WASM (<langs>)`** | A subset of `.wasm` binaries are staged; remaining languages fall back automatically to the deterministic `StandalonePreviewBackend`. |
| **`Standalone Preview`** | Running without `public/wasm/*.wasm` assets (e.g., unit tests or lightweight UI preview); curated examples and multi-target lowering remain interactive. |

### 1.4 Static Production Build & Zero-Server Hosting

```bash
# Typecheck and bundle static assets into dist/
npm run build

# Locally serve dist/ to verify production behavior
npm run preview
```

Because Passglass has **no backend server**, deploying to production consists solely of serving the generated `dist/` folder over HTTPS from any static host or CDN:
- Configure `Content-Type: application/wasm` for `*.wasm` files so browsers use zero-copy `WebAssembly.compileStreaming`. (If a static host omits `application/wasm`, `WasmModuleLoader` automatically falls back to `Response.arrayBuffer()` compilation without error.)
- Enable HTTP `gzip` or `br` (Brotli) static compression: all three compiler `.wasm` binaries compress by `> 60%` (`~829 KB`–`1.87 MB` gzipped).

---

## 2. Workspace Interface Tour

Passglass organizes the desktop screen into three resizable regions plus a persistent top control bar:

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ Passglass  [Language] [Target Standard] [Example] [Opt]  Upload Share Run... │
├─────────────────────────────────────┬────────────────────────────────────────┤
│ Source Editor     [Authority Badge] │ [MLIR] [LLVM IR] [Executable ASM]      │
│  1 │ >>SOURCE FORMAT IS FREE        │   [Pass Badges] [MLIR Stage] [ASM] Copy│
│ ●2 │ IDENTIFICATION DIVISION.       │  1 │ module attributes { ... } {       │
│  3 │ ...                            │  2 │   %0 = cobol.decimal_mul ...      │
├─────────────────────────────────────┴────────────────────────────────────────┤
│ [Execution Output] [Diagnostics (0)] [Step Debugger]      [100% Live WASM]   │
│ Exit 0 • 1.4 ms                                                              │
│ BALANCE:   $13,093.75                                                        │
└──────────────────────────────────────────────────────────────────────────────┘
```

### 2.1 Top Header Controls

- **Language (`#language-select`)**: Switches between **`COBOL (coblang)`**, **`R (rook)`**, and **`OCaml (olang)`**. Switching languages automatically loads that language's default standard and default curated example, updates the pipeline subtitle (`HIR → cobol.* MLIR → LLVM 23`, etc.), and triggers live compilation.
- **Target Standard (`#standard-select`)**: Selects any of the active language's formal historical/ISO standards or vendor dialects (`29` total). Updates the `#standard-authority-badge` in the editor header (for example, `ISO/IEC 1989:2023`, `CODASYL 1960`, `R Core 4.6`, `OCaml 5.5`) and recompiles immediately.
- **Example (`#example-select`)**: Loads any of the `12` built-in runnable examples, pre-populating its target standard and suggested gutter breakpoint.
- **Opt (`#opt-select`)**: Selects `-O0`, `-O1`, `-O2`, or `-O3` (default `-O3`) optimization passes across the MLIR and LLVM lowering pipelines.
- **Upload**: Opens the native file picker for `.cob`, `.cbl`, `.cpy`, `.r`, `.R`, `.ml`, `.mli`, and `.txt` source files.
- **Share**: Serializes your current workspace into a `#s=b64u...` or `#s=z64u...` URL fragment and copies the full shareable URL to your clipboard.
- **Run (`Ctrl+Enter` / `Cmd+Enter`)**: Compiles and executes the program inside the Web Worker WASI sandbox and focuses the **Execution Output** (or **Diagnostics** on compile error) tab.
- **Debug (`F5`)**: Starts an interactive source-to-assembly debug session and opens the **Step Debugger** tab.
- **Theme**: Toggles between high-contrast **Dark** and **Light** themes (`<html data-theme="dark|light">`).

### 2.2 Source Editor Pane

- **Real-Time Debounced Compilation**: Typing in the editor re-tokenizes the syntax overlay immediately (`0 ms` lag) and dispatches a background Web Worker compile after a brief debounce (`120 ms`), keeping MLIR, LLVM IR, Assembly, and Diagnostics continuously up to date.
- **Line Gutter & Breakpoints**: Click any line number in the left gutter (or press `F9` with the cursor on that line) to toggle a red breakpoint marker (`●`).
- **Tab Mode Indicator**: Displays `Tab: Indent (Esc moves focus)` or `Tab: Focus navigation` so keyboard users always know whether `Tab` will insert spaces or advance focus.

### 2.3 Lowered Compiler Representations (IR Inspector Pane)

- **Representation Tabs**:
  - **`MLIR`**: Domain-specific Multi-Level Intermediate Representation emitted by the compiler.
  - **`LLVM IR`**: Opaque-pointer (`ptr`) LLVM IR produced after MLIR lowering and optimization passes.
  - **`Executable ASM`**: Target instruction stream emitted from LLVM IR.
- **`MLIR: Lowered` / `MLIR: High-Level` Toggle (`#mlir-stage-toggle-btn`)**: Switches the MLIR pane between high-level domain dialects (`cobol.*`, `hlrir`, `hloml`) and lowered mid-level dialects (`scf`/`arith`, `linalg`/`vector`, `oml`).
- **Optimization Pass Badges (`#pass-badges-bar`)**: Displays the active compiler optimization passes applied at the current `-O0`..`-O3` tier.
- **`ASM` Target Dropdown (`#asm-target-select`)**:
  - **`WebAssembly (.wat)`** — `wasm32` SIMD128 + `return_call` text format (`1:1` with browser guest execution)
  - **`x86_64 (SysV AVX2)`** — 64-bit `x86-64-v3` assembly with `ymm` AVX2/FMA vector instructions
  - **`AArch64 (ARM64 NEON)`** — 64-bit `ARMv8.4-A` AAPCS64 assembly with `128-bit` NEON SIMD registers
- **`Copy` Button**: Copies the currently visible MLIR, LLVM IR, or Assembly listing directly to the clipboard.
- **Bidirectional Hover Provenance**: Hovering over any line in the Source Editor highlights the exact lowered lines in MLIR, LLVM IR, and ASM; hovering over any lowered IR/ASM instruction highlights its originating source line.

### 2.4 Bottom Console Pane

- **`Execution Output`**: Displays exit status, wall-clock execution duration in milliseconds, captured `stdout`/`stderr`, rendered `24 x 80` COBOL `SCREEN SECTION` frames (when written), and inline `<svg>` vector plot previews (for `rook` plotting calls).
- **`Diagnostics`**: Lists structured compiler warnings and errors with severity badges, error codes (e.g., `E0009`), and `[Line:Col]` coordinates. **Clicking any diagnostic row** jumps the Source Editor caret directly to that line and column.
- **`Step Debugger`**: Houses the interactive stepping toolbar (`Start`, `Continue`, `Step Over`, `Step Into`, `Step Out`, `Step Back`, `Stop`), the **Variables & Storage** inspector table, and the **Call / Perform Stack & Active ASM** (`IP → ...`) card.

---

## 3. Exploring the 3 Compilers & 29 Target Standards

### 3.1 `coblang` — 16 Chronological & Enterprise COBOL Dialects

| Standard ID | Dropdown Label | Era / Authority | Notable Gated Capabilities |
| :--- | :--- | :--- | :--- |
| `cobol2023` | `COBOL-2023 (ISO/IEC 1989:2023)` | ISO/IEC 1989:2023 | UTF-8 `PIC U(n)`, `JSON GENERATE`/`PARSE`, `ASYNC`, `XOR`, `COMMIT` |
| `cobol2014` | `COBOL-2014 (ISO/IEC 1989:2014)` | ISO/IEC 1989:2014 | Dynamic-capacity tables, IEEE 754 `FLOAT-DECIMAL-16/34` |
| `cobol2002` | `COBOL-2002 (ISO/IEC 1989:2002)` | ISO/IEC 1989:2002 | `>>SOURCE FORMAT IS FREE`, `CLASS-ID`, `USAGE BIT`/`NATIONAL`, `ALLOCATE`/`FREE` |
| `cobol85` | `COBOL-85 (ANS X3.23-1985)` | ANSI / ISO 1989:1985 | `END-IF`/`END-PERFORM`, `EVALUATE`, inline `PERFORM`, `INITIALIZE`, 42 intrinsics |
| `cobol74` | `COBOL-74 (ANS X3.23-1974)` | ANS X3.23-1974 | `INSPECT TALLYING/REPLACING`, `STRING`/`UNSTRING`, `MERGE`, `FILE STATUS` |
| `cobol68` | `COBOL-68 (ANS X3.23-1968)` | ANS X3.23-1968 | First ANSI COBOL standard, inter-program `CALL USING` |
| `cobol65` | `COBOL-65 (CODASYL 1965)` | CODASYL 1965 | `COPY` libraries, `OCCURS INDEXED BY`, `SEARCH` and binary `SEARCH ALL` |
| `cobol61ext` | `COBOL-61 Extended (CODASYL 1962)` | CODASYL 1962 | Built-in `SORT`, `CORRESPONDING`, declarative `REPORT WRITER` |
| `cobol61` | `COBOL-61 (CODASYL 1961)` | CODASYL 1961 | Standardized `PICTURE` (`PIC`) clauses, `66 RENAMES`, `REDEFINES` |
| `cobol60` | `COBOL-60 (CODASYL April 1960)` | CODASYL 1960 | Original 4-division layout, pre-`PIC` `SIZE`/`CLASS`/`POINT LOCATION`, `EXAMINE` |
| `ibm` | `IBM Enterprise COBOL` | Vendor Dialect | IBM z/OS `COMP-3`/`COMP-5` conventions, `EXEC SQL`/`CICS` tolerance |
| `mf` | `Micro Focus COBOL` | Vendor Dialect | `$SET` directives, `SSRANGE`, `EXTFH` compatibility |
| `gnu` | `GnuCOBOL Extended` | Vendor Dialect | Relaxed `cobc` syntax and extended intrinsic functions |
| `acu` | `ACUCOBOL-GT` | Vendor Dialect | Radix literals (`B#`, `O#`, `X#`, `H#`) and ODO group length rules |
| `bs2000` | `Siemens BS2000 COBOL` | Vendor Dialect | BS2000 mainframe compatibility profile |
| `xopen` | `X/Open CAE COBOL` | X/Open Portability | Cross-vendor portable enterprise COBOL profile |

> **Try Chronological Era Gating**: Load **Compound Interest & COMP-3 FastDecimal** (`cobol2023`, which begins with `>>SOURCE FORMAT IS FREE`), then switch **Target Standard** to **`COBOL-85`**. Observe `coblang` immediately report a structured era diagnostic in the **Diagnostics** tab because free reference format was introduced in `COBOL-2002`. Next, load **COBOL-85 Table Binary SEARCH ALL** to inspect authentic 80-column ANSI Fixed Reference Format (7-space Area A/B margin).

### 3.2 `rook` — 7 Modern R 4.x Standards

| Standard ID | Dropdown Label | Notable Gated Capabilities |
| :--- | :--- | :--- |
| `r4.6` | `R 4.6 (Strict Modern R)` | Full R 4.6 stdlib, static best-practice diagnostics, whole-vector SIMD128 fusion |
| `r4.5` | `R 4.5` | Fine-grained `use()` package imports and `grepv()` value matching |
| `r4.4` | `R 4.4` | `%||%` null-coalescing operator, `Tailcall()`, `sort_by()`, and `declare()` |
| `r4.3` | `R 4.3` | Pipe placeholder extraction chains (`_$col`, `_[i]`, `_[[i]]`) and strict scalar `&&`/`||` |
| `r4.2` | `R 4.2` | Named `_` placeholder in native `\|>` pipe RHS calls |
| `r4.1` | `R 4.1` | Native `\|>` forward pipe operator and `\(x)` shorthand lambdas |
| `r4.0` | `R 4.0` | Balanced raw strings `r"(...)"`, reference-counted Copy-On-Modify |

> **Try R Standard & Optimization Comparison**: Load **R 4.6 Fused SIMD128 Pipe & OLS Slope** at **`-O3`** and inspect **`Executable ASM`**: switch between **`.wat`** (`f64x2.mul` / `v128`), **`x86_64`** (`vmulpd` / `ymm` AVX2), and **`AArch64`** (`fmul.2d` NEON). Then switch **Target Standard** to **`R 4.0`** to see `rook` flag the `|>` pipe operator as an `R 4.1+` feature.

### 3.3 `olang` — 6 Multicore & Algebraic-Effects OCaml 5.x Standards

| Standard ID | Dropdown Label | Notable Gated Capabilities |
| :--- | :--- | :--- |
| `ocaml5.5` | `OCaml 5.5 (5.5.2)` | Polymorphic parameters, modular explicits, generative `let type`, `Printf.Args` |
| `ocaml5.4` | `OCaml 5.4` | Labeled tuples `(~x:1, ~y:2)`, immutable `iarray` (`[: ... :]`), `[@atomic]` fields |
| `ocaml5.3` | `OCaml 5.3` | First-class `match ... with effect` handler syntax and UTF-8 identifiers |
| `ocaml5.2` | `OCaml 5.2` | `Dynarray` standard module, GADT refinements, local open patterns |
| `ocaml5.1` | `OCaml 5.1` | Tail Modulo Cons (`[@tail_mod_cons]`) improvements and GC tuning |
| `ocaml5.0` | `OCaml 5.0` | Multicore `Domain`, `Atomic`, and `Effect.Deep` / `Effect.Shallow` |

> **Try High-Level vs Lowered Effect Fusion**: Load **OCaml 5.5 Algebraic Effects -> SSA Fusion**, click the **`MLIR`** tab, and toggle **`MLIR: High-Level`** vs **`MLIR: Lowered`**. In `hloml`, observe structured effect operations; after `-O3` fusion into `oml` and LLVM 23 IR, observe the entire local effect handler collapse into direct register arithmetic without heap continuation allocations.

---

## 4. Curated Example Walkthroughs (`12` Examples)

Every example in the **Example** dropdown is pre-configured with an instructive default breakpoint line so you can press **`F5`** immediately after selecting it:

1. **`cobol-compound-interest`** (`coblang` / `cobol2023`, BP line `11`): Demonstrates `COMP-3` packed-decimal multiplication lowered to inline `i128` split-64 integer math (`FastDecimal`) and zero-heap `$Z,ZZZ,ZZ9.99` `PICTURE` editing.
2. **`cobol-1960-heritage`** (`coblang` / `cobol60`, BP line `10`): Showcases authentic April 1960 CODASYL COBOL using pre-`PICTURE` `SIZE` and `CLASS` data descriptors and `PERFORM ... THRU` paragraph ranges promoted to SSA functions.
3. **`cobol-binary-search`** (`coblang` / `cobol85`, BP line `13`): Fixed-format ANSI `COBOL-85` `OCCURS ... ASCENDING KEY ... INDEXED BY` table searched via `SEARCH ALL`, lowered to an `SCF` binary search loop.
4. **`cobol-2023-json-utf8`** (`coblang` / `cobol2023`, BP line `11`): ISO `COBOL-2023` character-capacity UTF-8 strings (`PIC U(24)`) serialized via stack-buffered `JSON GENERATE`.
5. **`r-simd-linear-model`** (`rook` / `r4.6`, BP line `3`): Fuses a multi-stage `|>` vector centering and OLS slope calculation into a single `vector<4xf64>` SIMD128 reduction loop with zero intermediate vector allocations.
6. **`r-mandelbrot-vector`** (`rook` / `r4.5`, BP line `4`): Unboxed vectorized escape-time norm-squared kernel producing a logical mask sum without boxing per-element R `SEXP` cells.
7. **`r-s3-dataframe`** (`rook` / `r4.4`, BP line `3`): Columnar Copy-On-Modify `data.frame` filtering combined with `R 4.4`'s `%||%` null-coalescing default operator.
8. **`r-closures-fib`** (`rook` / `r4.0`, BP line `5`): Scalar integer iterative Fibonacci loop whose loop-carried state is unboxed into register SSA `phi` nodes.
9. **`ocaml-algebraic-effects`** (`olang` / `ocaml5.5`, BP line `7`): Defines and handles a typed algebraic `effect` using `OCaml 5.3+` `match ... with effect` syntax, fused at `-O3` into zero-allocation SSA control flow.
10. **`ocaml-gadt-eval`** (`olang` / `ocaml5.2`, BP line `8`): Type-safe GADT expression evaluator (`type _ expr = ...`) where refined branch equalities unbox `int` and `bool` payloads cleanly.
11. **`ocaml-tailrec-sort`** (`olang` / `ocaml5.0`, BP line `3`): Tail-recursive accumulator loop lowered directly to WebAssembly `return_call` (in `.wat`) and native tail `jmp`/`b` (in `x86_64`/`AArch64`).
12. **`ocaml-54-iarray-tuples`** (`olang` / `ocaml5.5`, BP line `3`): Combines `OCaml 5.4` labeled tuples `(~sum, ~count)` with immutable arrays (`[: ... :]`) for stack allocation and bounds-check elision.

---

## 5. Interactive Source-to-ASM & Time-Travel Debugging

Passglass correlates live execution state simultaneously across **Source**, **MLIR**, **LLVM IR**, and **Executable ASM**.

### 5.1 Step-by-Step Debugging Workflow

1. **Set Breakpoints**:
   - Click one or more line numbers in the Source Editor gutter, **or** move the text cursor to a line and press **`F9`**.
   - Active breakpoints display a red gutter indicator and `aria-pressed="true"`.
2. **Start Session (`F5` or `Debug` button)**:
   - Passglass compiles the program at the selected standard/optimization level, opens the **Step Debugger** tab in the bottom console, and pauses at program entry or your first hit breakpoint.
   - Look at all four views: the active execution line is highlighted simultaneously in the **Source Editor**, **MLIR**, **LLVM IR**, and **Executable ASM**, and `#dbg-active-asm` shows the exact assembly instruction under the instruction pointer (`IP → ...`).
3. **Step Forward**:
   - **`Continue (F8)`**: Runs until the next breakpoint or program termination.
   - **`Step Over (F10)`**: Advances one source statement in the current frame, stepping over nested function/paragraph calls.
   - **`Step Into (F11)`**: Steps into called functions, closures, effect handlers, or `PERFORM`ed COBOL paragraphs.
   - **`Step Out (Shift+F10)`**: Finishes the current stack frame and pauses at the caller.
4. **Step Backward in Time (`Step Back` / `Shift+F11`)**:
   - Rewinds execution by one deterministic step:
     - **`coblang`** rewinds `HirDebugSession` working-storage state.
     - **`rook`** restores periodic `RSession` checkpoints and replays deterministically to `step - 1`.
     - **`olang`** restores copy-on-write `TimeTravelDebugger` heap snapshots — rewinding both local bindings and emitted `stdout`!
5. **Hot-Patch Breakpoints While Paused**:
   - Toggle gutter breakpoints (`F9` or click) at any point while paused. Passglass immediately dispatches `sync_breakpoints` to the active worker debug session so pressing **`Continue (F8)`** honors your newly added or removed breakpoints without restarting.
6. **Stop Session**:
   - Click **`Stop`** in the debugger toolbar (or press **`Run`** / edit source code) to end the debug session and clear step highlights.

### 5.2 Reading Language-Rich `Variables & Storage`

The **Variables & Storage** table adapts its four columns (`Name`, `Type / PIC`, `Value`, `Storage`) to each compiler's runtime representation:

- **COBOL (`coblang`)**:
  - Group and elementary `WORKING-STORAGE` items render with hierarchical indentation reflecting `01` → `05` → `10` level nesting.
  - **`Type / PIC`** shows exact COBOL `PICTURE` and `USAGE` clauses (`PIC S9(7)V99 COMP-3`, `PIC $Z,ZZZ,ZZ9.99`).
  - **`Storage`** reveals raw `COMP-3` packed-BCD nibbles (e.g., `0x01 0x25 0x00 0x00 0x0C` with trailing sign nibble `C`/`D`/`F`) and zoned-decimal byte layouts.
- **R (`rook`)**:
  - **`Type / PIC`** includes R mode and explicit dimensions (`double [1:4]`, `integer [1:8]`, `data.frame [3 x 2]`).
  - **`Storage`** displays Copy-On-Modify aliasing badges (`COW shared (ref=2)` vs `unique (ref=1)`).
  - Multi-element vectors and `data.frame`s render an interactive `<details>` summary so you can expand individual element values inline.
- **OCaml (`olang`)**:
  - **`Type / PIC`** displays inferred Hindley-Milner and GADT types (`int`, `int list`, `bool expr`, `(sum:int * count:int)`).
  - The debugger status bar (`#dbg-coordinates`) displays the current time-travel position (`step N / history M`) alongside stop reason (`breakpoint`, `step`, `entry`, `exit`).

---

## 6. Uploading Local Source Files & Drag-and-Drop

You can load source files from disk either by clicking **`Upload`** in the top toolbar or by **dragging and dropping** a file directly onto the Source Editor pane (`#editor-dropzone` highlights while hovering).

### Extension-Based Compiler Auto-Detection

| File Extension (Case-Insensitive) | Selected Compiler | Default Target Standard Applied |
| :--- | :--- | :--- |
| `.cob`, `.cbl`, `.cpy` | `COBOL (coblang)` | `cobol2023` |
| `.r`, `.R` | `R (rook)` | `r4.6` |
| `.ml`, `.mli` | `OCaml (olang)` | `ocaml5.5` |
| `.txt` *(or unknown extension)* | Retains currently active compiler | Retains active compiler's default standard |

### Safety & Encoding Normalization Rules

1. **Size Limit (`<= 1 MiB`)**: Files larger than `1,048,576` bytes (`MAX_UPLOAD_FILE_BYTES`) or empty (`0` bytes) are rejected cleanly before reading into the editor, displaying a dismissible alert banner without altering your current code.
2. **Strict UTF-8 Validation**: Files are decoded with `TextDecoder("utf-8", { fatal: true })`; binary files (such as `.wasm`, `.o`, or `.pdf`) are rejected with a descriptive UTF-8 validation alert.
3. **Line-Ending Normalization**: Windows (`\r\n`) and classic Mac (`\r`) line endings are normalized to `\n` so 1-based editor breakpoints and compiler `LineCorrelation` maps align identically across operating systems.

---

## 7. Sharing Reproducible Examples via Base64URL Links

Passglass enables 100% serverless reproducible sharing of code and debug setups:

1. Configure your desired **Language**, **Target Standard**, **Opt** level, **ASM** architecture, **Breakpoints**, and **Source Code**.
2. Click **`Share`** in the top toolbar.
3. Passglass updates your browser's URL hash (`window.location.hash`) and copies the full URL to your clipboard.
4. Anyone opening that URL immediately restores the exact language, target standard, optimization tier, assembly view, active gutter breakpoints, and source code, and compiles it locally in their own browser's WebAssembly worker.

### Wire Format Details (`#s=b64u.` & `#s=z64u.`)

- **`#s=b64u.<payload>`**: Unpadded RFC 4648 URL-safe Base64 encoding of `ShareStateV1` JSON (`{"v":1,"lang":...,"std":...,"asm":...,"opt":...,"bp":[...],"code":...}`) used automatically when the serialized JSON is `<= 1,536` bytes.
- **`#s=z64u.<payload>`**: Raw-deflate (`CompressionStream("deflate-raw")`) compressed URL-safe Base64 encoding engaged automatically when the JSON exceeds `1,536` bytes, keeping multi-hundred-line COBOL/R/OCaml links compact.
- **Privacy & Security**: Because URL fragments (`#...`) are never transmitted in HTTP requests, shared source code never leaves the browser. On load, compressed `#s=z64u.` links enforce a hard `1 MiB` streaming decompression cap (`MAX_DECOMPRESSED_SHARE_BYTES`) and strict schema validation.

---

## 8. Keyboard Navigation, Accessibility, & Mobile Layout

### 8.1 Complete Keyboard Reference

| Context | Key Combination | Behavior |
| :--- | :--- | :--- |
| **Global** | `Ctrl+Enter` / `Cmd+Enter` | Compile and run active program in WASM |
| **Global / Editor** | `F9` | Toggle breakpoint on current editor line (live-syncs if paused) |
| **Global / Debugger** | `F5` | Start interactive source-to-ASM debug session |
| **Global / Debugger** | `F8` | Continue debug execution to next breakpoint or exit |
| **Global / Debugger** | `F10` | Step Over |
| **Global / Debugger** | `F11` | Step Into |
| **Global / Debugger** | `Shift+F10` | Step Out |
| **Global / Debugger** | `Shift+F11` | Step Back (time-travel rewind) |
| **Source Editor** | `Tab` *(default Indent mode)* | Inserts 2 spaces at the caret |
| **Source Editor** | `Escape` | Releases `Tab` capture (`Tab: Focus navigation`) so the next `Tab` / `Shift+Tab` moves focus out of the editor (WCAG 2.1.2) |
| **Tablists** (`MLIR/LLVM/ASM`, `Output/Diag/Debug`, Mobile) | `ArrowLeft` / `ArrowRight` / `Home` / `End` | Moves focus and activates tabs via WAI-ARIA roving `tabindex` |
| **Vertical Splitter** (`#vertical-splitter`) | `ArrowLeft` / `ArrowRight` | Resizes Source Editor vs IR Inspector width in `5%` steps (`25%`–`75%`) |
| **Horizontal Splitter** (`#horizontal-splitter`) | `ArrowUp` / `ArrowDown` | Resizes upper workspace vs bottom console height in `4%` steps (`20%`–`60%`) |

### 8.2 Screen Readers, Contrast, & Reduced Motion

- **Skip Navigation**: Press `Tab` on initial page load to reveal the **"Skip to code editor"** link jumping straight to `#source-editor-textarea`.
- **Live Status Announcements**: An off-screen polite live region (`#a11y-announcer`) announces compilation status, program execution completion, uploaded filenames, copied share links, theme changes, and step-debugger line coordinates without stealing focus.
- **High-Contrast Themes & Reduced Motion**: Both `dark` and `light` themes maintain WCAG AA contrast ratios across all syntax token classes, active step highlights, and diagnostic pills. When the OS sets `prefers-reduced-motion: reduce`, automatic active-line scrolling switches from smooth animation to instant positioning.

### 8.3 Mobile & Narrow-Viewport Workflow (`<= 900px`)

On phones, tablets, or narrow split-screen windows (`<= 900px` wide):
- A dedicated **Mobile Workspace Switcher** (`Source` | `MLIR / LLVM / ASM` | `Output & Debug`) appears beneath the header.
- Pressing **Run** or **Debug** automatically switches the mobile view to **`Output & Debug`** so execution output or step controls are immediately visible, while keeping **`MLIR / LLVM / ASM`** and **`Source`** one tap away (`>= 44x44 CSS px` touch targets).

---

## 9. Developer Quality Gates & Troubleshooting

### 9.1 Running Quality & Certification Gates

```bash
# Run all gates end-to-end (lint + hygiene + typecheck + 100% docs + 100% coverage + build)
npm run check

# Individual targeted checks:
npm run lint            # ESLint 9 strictTypeChecked + scripts/check-hygiene.ts
npm run typecheck       # tsc --noEmit
npm run check:docs      # 100.00% AST TSDoc & SPDX header verification
npm run test:coverage   # Vitest + Istanbul (100% Stmts / Branch / Funcs / Lines)
npm run shields         # Synchronize README.md doc & test coverage badges

# Run all 14 pre-commit hooks across the entire repository
pre-commit run --all-files

# Cross-platform Makefile & Windows make.bat targets (1:1 parity):
make help             # List all local, WASM, static-deploy, and Docker targets (Windows: make.bat help)
make build_wasm_local # Rebuild & stage public/wasm/*.wasm (supports ONLY=coblang|rook|olang)
make build_local      # Rebuild WASM modules + Vite 8 production bundle
make serve_local      # Rebuild WASM modules + serve Vite on PORT=8083
make check            # Run full quality gate suite
make test_docker      # Build, run, smoke-test, extract, and clean Alpine & Debian NGINX containers
```

### 9.2 Troubleshooting Guide

- **Banner displays `Worker operation for '<lang>' timed out after 5000 ms`**:
  - You wrote or ran a guest program containing an unbounded loop (e.g., `PERFORM UNTIL 1 = 0` or `while (TRUE) {}`). `CompilerWorkerClient` automatically terminated the wedged Web Worker thread and spawned a clean replacement worker — simply fix the loop condition and press **Run** again.
- **Bottom console badge shows `Standalone Preview` instead of `100% Live WASM`**:
  - One or more `.wasm` files in `public/wasm/` are missing or out of sync with `public/wasm/manifest.json`. Run `npm run build:wasm` to rebuild and stage all three binaries and regenerate `manifest.json`.
- **Banner displays `Clipboard access unavailable`**:
  - Browsers restrict `navigator.clipboard.writeText` on non-localhost insecure (`http://`) origins. Even when clipboard write is blocked, clicking **Share** still updates your browser's address-bar URL `#s=...` fragment so you can copy it manually from the address bar.
- **Long interactive sessions & memory usage**:
  - No browser reload is needed during heavy compilation sessions: whenever a compiler `.wasm` instance grows beyond `128 MiB` (`MAX_GUEST_LINEAR_MEMORY_BYTES`), `WasmLinearMemoryBridge` transparently recycles the instance from its cached `WebAssembly.Module` in `< 2 ms`.
