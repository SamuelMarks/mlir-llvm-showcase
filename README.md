<!-- SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception -->

# Passglass

![doc coverage](https://img.shields.io/badge/doc_coverage-100%25-brightgreen)
![test coverage](https://img.shields.io/badge/test_coverage-100%25-brightgreen)
![runtime dependencies](https://img.shields.io/badge/runtime_dependencies-0-brightgreen)
![bundler](https://img.shields.io/badge/bundler-Vite_8_(Rolldown_%2B_Oxc)-646CFF)
![license](https://img.shields.io/badge/license-Apache--2.0%20WITH%20LLVM--exception-blue)

**Passglass** is a zero-server, 100% client-side WebAssembly compiler explorer and interactive source-to-assembly time-travel debugger for three clean-room Rust MLIR/LLVM compilers:

- **`coblang`** (`coblang_wasm.wasm`) — **COBOL** (`COBOL-60` through `COBOL-2023` + `IBM`, `Micro Focus`, `GnuCOBOL`, `ACUCOBOL-GT`, `Siemens BS2000`, and `X/Open CAE` enterprise dialects)
- **`rook`** (`rook_wasm.wasm`) — **R** (`R 4.0` through `R 4.6` with whole-vector `linalg`/`vector` MLIR fusion and SIMD128 codegen)
- **`olang`** (`olang_frontend_wasm.wasm`) — **OCaml** (`OCaml 5.0` through `OCaml 5.5.2` with embedded 80-unit virtual Stdlib `.ocmi`, algebraic effect -> SSA fusion, GADT unboxing, and WebAssembly `return_call` tail calls)

Built entirely in **pure vanilla TypeScript, semantic HTML5, and modern CSS** bundled with **Vite 8 (Rolldown + Oxc)** and **zero runtime frameworks or npm dependencies** (`"dependencies": {}`).

---

## Documentation

| Document | Contents |
| :--- | :--- |
| [**`ARCHITECTURE.md`**](ARCHITECTURE.md) | System topology, multi-compiler MLIR/LLVM pipelines, `passglass_*` linear-memory C-ABI, WASI Preview 1 guest sandbox, time-travel debugger state machine, security threat model, and Mermaid diagrams. |
| [**`USAGE.md`**](USAGE.md) | Complete end-to-end operational manual: building live `.wasm` binaries, workspace UI tour, 29 target standards guide, time-travel debugging tutorial, Base64URL sharing, file uploads, accessibility, and CLI quality gates. |
| [**`TODO_PLAN.md`**](TODO_PLAN.md) | Wave 1 engineering checklist: zero-framework frontend, codecs, 6 deterministic highlighters, hexagonal worker engine, and 100% doc/test gates (`186 / 186` `[x]`). |
| [**`PASSGLASS_TODO_PLAN.md`**](PASSGLASS_TODO_PLAN.md) | Wave 2 engineering checklist: live multi-compiler `.wasm` asset pipeline, WASI Preview 1 guest sandbox, and live differential E2E verification (`44 / 44` `[x]`). |

---

## Compiler & Target Standard Matrix

Passglass unifies **3 compilers**, **29 selectable target standards & enterprise dialects**, **4 optimization tiers** (`-O0` through `-O3`), and **3 executable assembly backends** (`WebAssembly .wat`, `x86_64 SysV AVX2`, `AArch64 AAPCS64 NEON`):

| Compiler | Language | Selectable Standards (`29`) | Lowering Pipeline | Staged `.wasm` Binary (Raw / Gzip) |
| :--- | :--- | :--- | :--- | :--- |
| **`coblang`** | COBOL | **10 Chronological**: `cobol60`, `cobol61`, `cobol61ext`, `cobol65`, `cobol68`, `cobol74`, `cobol85`, `cobol2002`, `cobol2014`, `cobol2023`<br>**6 Vendor Dialects**: `ibm`, `mf`, `gnu`, `acu`, `bs2000`, `xopen` | `HIR` → `cobol.*` High-Level MLIR → Lowered SCF/Arith MLIR (`i128` split-64 `FastDecimal`) → LLVM 23 IR → `.wat`/`.wasm`, `x86_64`, `AArch64` | `coblang_wasm.wasm`<br>`1.99 MB` raw / `829 KB` gzip |
| **`rook`** | R | **7 R 4.x Releases**: `r4.0`, `r4.1` (`\|>`, `\(x)`), `r4.2` (`_`), `r4.3` (`_$col`, strict `&&`), `r4.4` (`%\|\|%`, `Tailcall`), `r4.5` (`use`, `grepv`), `r4.6` (Strict SIMD128) | `AST` → `HLRIR` → Bufferized `RIR` (COW refcount elision) → `linalg` / `vector<4xf64>` MLIR → LLVM IR → `.wat` SIMD128, `x86_64` AVX2, `AArch64` NEON | `rook_wasm.wasm`<br>`4.89 MB` raw / `1.87 MB` gzip |
| **`olang`** | OCaml | **6 OCaml 5.x Releases**: `ocaml5.0` (Domains, Effects), `ocaml5.1` (`[@tail_mod_cons]`), `ocaml5.2` (`Dynarray`, GADTs), `ocaml5.3` (`effect` syntax), `ocaml5.4` (labeled tuples, `iarray`), `ocaml5.5` (`5.5.2`) | `TypedModule` (`80`-unit virtual Stdlib) → `hloml` MLIR (effect-to-SSA fusion) → `oml` GC/Runtime MLIR → LLVM 23 IR → `.wat` `return_call`/`.wasm`, `x86_64`, `AArch64` | `olang_frontend_wasm.wasm`<br>`2.46 MB` raw / `947 KB` gzip |

---

## Key Features

### 1. Zero-Server WebAssembly Compilation & Sandboxed Execution
- Compiles, optimizes, lowers, executes, and debugs entirely inside an isolated browser **Web Worker** supervised by a `5,000 ms` watchdog timer and a `128 MiB` linear-memory high-water recycling guard.
- Streams and caches compiled `WebAssembly.Module` instances via `WebAssembly.compileStreaming` verified against `public/wasm/manifest.json` (`PASSGLASS_WASM_ABI_VERSION = 1`).
- Executes emitted guest `.wasm` programs inside a clean-room **WASI Preview 1** (`wasi_snapshot_preview1`) and freestanding `env` sandbox backed by an in-memory `MemoryVfs` (supporting COBOL fixed-width and `LINE SEQUENTIAL` files), a `24 x 80` enterprise `SCREEN SECTION` buffer, zero-copy `Float64Array`/`Int32Array` R vector views, SVG vector plot previews, and OCaml `[@@wasm_export]` discovery.

### 2. Multi-Stage MLIR, LLVM IR, & Assembly Inspector
- Inspect **MLIR**, **LLVM IR**, and **Executable ASM** side-by-side with the source editor.
- Toggle dynamically between **`MLIR: High-Level`** (`cobol.*`, `hlrir`, `hloml`) and **`MLIR: Lowered`** (`scf`/`arith`, `linalg`/`vector`, `oml`) dialect stages and inspect active optimization pass badges.
- Switch assembly output instantly across **WebAssembly (`.wat`)**, **`x86_64` (SysV AVX2/FMA)**, and **`AArch64` (ARM64 NEON)**.
- Hover any line in source or lowered output for **bidirectional line provenance highlighting** across all four representations.

### 3. Interactive Source-to-ASM Time-Travel Step Debugger
- Toggle breakpoints on any source line via gutter click or `F9` — including **live breakpoint synchronization (`sync_breakpoints`) while a debug session is paused**.
- Step forward (`F5` Start, `F8` Continue, `F10` Step Over, `F11` Step Into, `Shift+F10` Step Out) and **backward in time (`Shift+F11` Step Back)** while highlighting the active execution line simultaneously across **Source**, **MLIR**, **LLVM IR**, and **Executable ASM** (`IP → ...`).
- Inspect language-native runtime storage:
  - **COBOL**: Indented `01` → `05` → `10` `WORKING-STORAGE` hierarchy, `PICTURE` masks, decimal values, and raw `COMP-3` packed-BCD / zoned hex nibbles.
  - **R**: Vector and `data.frame` shape headers (`double [1:4]`, `data.frame [3 x 2]`), Copy-On-Modify (`COW shared` / `unique`) refcount badges, and expandable element disclosures.
  - **OCaml**: Inferred Hindley-Milner & GADT types, algebraic value representations, rewound `stdout`, and `step N / history M` checkpoint depth.

### 4. Six Deterministic Context-Aware Syntax Highlighters
- Purpose-built linear-time lexers for **COBOL** (ANSI Fixed Format columns 1–80 & ISO Free Format), **R 4.x** (raw strings, `|>`, `%||%`), **OCaml 5.x** (nested `(* ... *)` comments, quoted `{|...|}`, `effect` handlers, attributes), **MLIR**, **LLVM IR**, and **Assembly** (`.wat`, `x86_64`, `AArch64`).
- Renders exclusively through XSS-safe `DocumentFragment` construction (`0` `.innerHTML` / `.outerHTML` sinks).

### 5. Reproducible Base64URL Sharing & Drag-and-Drop File Upload
- **Share (`#s=b64u.` / `#s=z64u.`)**: Encodes language, target standard, optimization tier, ASM target, active breakpoints, and source code into an unpadded RFC 4648 Base64URL hash fragment, engaging `CompressionStream("deflate-raw")` automatically above `1,536` bytes with a `1 MiB` decompression-bomb cap.
- **Upload / Drag-and-Drop**: Loads local `.cob`, `.cbl`, `.cpy`, `.R`, `.r`, `.ml`, `.mli`, and `.txt` files (`<= 1 MiB`, fatal UTF-8 validation, automatic CRLF normalization, and automatic compiler selection from file extension).

### 6. Keyboard-First Accessibility (WCAG 2.1 AA) & Mobile Responsiveness
- **Keyboard-Trap-Free Editor (WCAG 2.1.2)**: `Tab` indents code by default; pressing `Escape` switches `Tab` to standard focus traversal so keyboard-only users are never trapped.
- **WAI-ARIA Semantics**: Skip-to-editor link, polite `aria-live` status announcer, roving-`tabindex` tablists (`ArrowLeft`/`ArrowRight`/`Home`/`End`), keyboard-resizable vertical/horizontal splitters, high-contrast dark and light themes, and `prefers-reduced-motion` scroll compliance.
- **Responsive Mobile Layout (`<= 900px`)**: Touch-friendly (`>= 44x44 CSS px`) 3-pane workspace switcher (`Source` | `MLIR / LLVM / ASM` | `Output & Debug`) with zero horizontal overflow.

---

## Curated Runnable Examples (`12`)

| Language | Example Title | Default Standard | Default Breakpoint | Compiler / MLIR Showcase |
| :--- | :--- | :--- | :---: | :--- |
| **COBOL** | Compound Interest & `COMP-3` FastDecimal | `cobol2023` | Line `11` | Inline `i128` split-64 `COMP-3` decimal math & zero-alloc `PICTURE` editing |
| **COBOL** | 1960 Heritage CODASYL Fixed-Format | `cobol60` | Line `10` | Pre-`PICTURE` `SIZE`/`CLASS` clauses & `PERFORM ... THRU` promotion |
| **COBOL** | COBOL-85 Table Binary `SEARCH ALL` | `cobol85` | Line `13` | `OCCURS ASCENDING KEY` binary search lowered to branch-predicted `SCF` loops |
| **COBOL** | ISO COBOL-2023 UTF-8 & `JSON GENERATE` | `cobol2023` | Line `11` | Character-capacity `PIC U(n)` UTF-8 items & zero-heap JSON serializer |
| **R** | R 4.6 Fused SIMD128 Pipe & OLS Slope | `r4.6` | Line `3` | Fuses `\|>` whole-vector arithmetic into a single `vector<4xf64>` MLIR kernel |
| **R** | R 4.5 Vectorized Escape-Time Kernel | `r4.5` | Line `4` | Unboxed complex norm-squared SIMD loop with zero-copy logical mask reduction |
| **R** | R 4.4 `data.frame` & Null-Coalescing `%||%` | `r4.4` | Line `3` | Columnar Copy-On-Write `data.frame` storage & `%||%` operator specialization |
| **R** | R 4.0 Unboxed Scalar SSA Accumulator | `r4.0` | Line `5` | Unboxes R integer scalar loop accumulation into register SSA `phi` nodes |
| **OCaml** | OCaml 5.5 Algebraic Effects -> SSA Fusion | `ocaml5.5` | Line `7` | Fuses local `match ... with effect` handlers into zero-allocation SSA control flow |
| **OCaml** | OCaml 5.2 GADT Typed Expression Evaluator | `ocaml5.2` | Line `8` | Refines GADT type equalities to unbox `int` and `bool` branches without tag checks |
| **OCaml** | OCaml 5.0 Tail-Recursive WASM `return_call` | `ocaml5.0` | Line `3` | Lowers tail recursion directly to WebAssembly `return_call` and native `jmp` |
| **OCaml** | OCaml 5.4/5.5 Labeled Tuples & Immutable `iarray` | `ocaml5.5` | Line `3` | Stack-allocates non-escaping labeled tuples & elides `iarray` bounds checks |

---

## Quickstart & Development

### Prerequisites

- **Node.js `22.6+`**: Managed natively via **`libscript`** ( supports native `--experimental-strip-types` execution for TypeScript tooling scripts; do **not** use `mise` or `fnm`).
- **Rust Toolchain + `wasm32-unknown-unknown` target** *(only required when rebuilding `.wasm` binaries from sibling repositories `../rook`, `../olang`, and `../coblang`)*.
- **Binaryen `wasm-opt`** *(optional but recommended by `scripts/build-wasm.sh` for `-Oz` code-size optimization)*.

### Common Commands

```bash
# Install dev/test toolchain dependencies (0 runtime dependencies)
npm install

# (Optional) Rebuild & stage live .wasm binaries + manifest.json from ../rook, ../olang, ../coblang
npm run build:wasm

# Start the Vite 8 local development server with HMR
npm run dev

# Execute the full quality gate suite (ESLint strictTypeChecked, hygiene audit,
# tsc --noEmit, 100% AST TSDoc check, 100% Vitest Istanbul coverage, & Vite 8 build)
npm run check

# Build static production assets into dist/ and preview locally
npm run build
npm run preview

# Or drive builds, WASM staging, quality checks, and Docker containers via Makefile / make.bat:
make check          # (Windows: make.bat check)
make build_local    # (Windows: make.bat build_local)
make serve_local    # (Windows: make.bat serve_local)
make test_docker    # (Windows: make.bat test_docker)
```

### All `package.json` Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Starts the Vite 8 development server. |
| `npm run build:wasm` | Runs `./scripts/build-wasm.sh` (`--only=rook\|olang\|coblang` also supported) to compile, optimize, ABI-verify, and stage `public/wasm/*.wasm` + `manifest.json`. |
| `npm run typecheck` | Runs `tsc --noEmit` with strict indexed-access and exact optional property checks. |
| `npm run lint` | Runs ESLint 9 (`strictTypeChecked` + `stylisticTypeChecked`) and `scripts/check-hygiene.ts`. |
| `npm run check:docs` | Runs `scripts/check-doc-coverage.ts` verifying `100.00%` AST TSDoc and SPDX license header coverage across `src/` and `scripts/`. |
| `npm test` | Runs all 9 Vitest test suites (unit, UI E2E, gate scripts, and live `.wasm` differential suites). |
| `npm run test:coverage` | Runs Vitest with Istanbul enforcing `100%` statement, branch, function, and line coverage across `src/`. |
| `npm run build` | Typechecks and builds the zero-server static bundle into `dist/`. |
| `npm run preview` | Serves the production `dist/` directory locally via Vite. |
| `npm run shields` | Updates the `% doc coverage` and `% test coverage` badges at the top of `README.md` from `coverage/*.json`. |
| `npm run check` | Runs `lint`, `typecheck`, `check:docs`, `test:coverage`, and `build` sequentially. |

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl+Enter` / `Cmd+Enter` | Compile & Run active program in WASM sandbox |
| `F9` | Toggle breakpoint on current editor line (live-syncs if debugger is paused) |
| `F5` | Start interactive source-to-ASM debug session |
| `F8` | Continue execution to next breakpoint or program exit |
| `F10` | Step Over |
| `F11` | Step Into |
| `Shift+F10` | Step Out |
| `Shift+F11` | Step Back (deterministic time-travel rewind) |
| `Escape` *(inside editor)* | Release `Tab` indentation so `Tab` / `Shift+Tab` moves keyboard focus |
| `ArrowLeft` / `ArrowRight` / `Home` / `End` | Navigate WAI-ARIA Inspector, Console, and Mobile tabs or resize focused splitters |

---

## Repository Structure

```text
.
├── ARCHITECTURE.md           # Deep-dive systems architecture & Mermaid diagrams
├── Makefile                  # POSIX/GNU Make runner (WASM, local dev, quality gates, Docker, static deploy)
├── make.bat                  # Windows Batch runner (1:1 target parity with Makefile)
├── README.md                 # Project overview, capability matrix, & quickstart
├── USAGE.md                  # Comprehensive user, debugger, sharing, & CLI manual
├── index.html                # Accessible semantic HTML5 application shell
├── public/wasm/              # Staged compiler .wasm modules & integrity manifest.json
├── scripts/                  # WASM build script, 100% AST doc gate, hygiene audit, shield updater
├── src/
│   ├── catalog/              # 3 languages, 29 standards, 3 ASM targets, 12 curated examples
│   ├── codecs/               # #s=b64u / #s=z64u share URL codec & <= 1 MiB UTF-8 file loader
│   ├── highlight/            # 6 deterministic context-aware tokenizers & safe DOM renderer
│   ├── state/                # Immutable AppStateController unidirectional store
│   ├── styles/               # Dark/light high-contrast themes & responsive CSS Grid
│   ├── ui/                   # Vanilla TypeScript editor, IR inspector, console, & debugger controllers
│   ├── worker/               # Web Worker router, streaming WASM loader, C-ABI bridge, WASI guest runner
│   ├── domain.ts             # Core domain types & LineCorrelation helpers
│   ├── errors.ts             # Unified 19-variant PassglassError union & Result<T> combinators
│   └── main.ts               # Browser entrypoint
└── tests/                    # 9 Vitest suites enforcing 100% stmt/branch/func/line coverage
```

---

## Quality Guarantees

- **100.00% Documentation Coverage**: Every file, module, exported/internal symbol, class member, function, and parameter in `src/` and `scripts/` is verified by `scripts/check-doc-coverage.ts`.
- **100.00% Test Coverage**: `100%` Statements, `100%` Branches, `100%` Functions, and `100%` Lines across all 26 modules in `src/` with zero `.skip` or `.todo` tests.
- **Strict Typing & Unified Errors**: Zero `any`, zero non-null `!` assertions, zero `as` type assertions, zero lint suppressions, and a single exhaustive `PassglassError` discriminated union.
- **14 Pre-Commit Hooks**: Configured in [`.pre-commit-config.yaml`](.pre-commit-config.yaml) (`pre-commit install`).

---

## License

Licensed under the **Apache License, Version 2.0 with LLVM Exceptions** (`Apache-2.0 WITH LLVM-exception`). See [`LICENSE`](LICENSE) for full license text.
