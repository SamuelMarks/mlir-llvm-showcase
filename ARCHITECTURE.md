<!-- SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception -->

# Passglass Architecture

**Passglass** is a zero-server, 100% client-side WebAssembly compiler explorer and interactive source-to-assembly time-travel debugger for three clean-room Rust MLIR/LLVM compilers:

- **`coblang`** (`coblang_wasm.wasm`) — COBOL across 16 chronological formal standards (`COBOL-60` through `COBOL-2023`) and enterprise vendor dialects (`IBM`, `Micro Focus`, `GnuCOBOL`, `ACUCOBOL-GT`, `Siemens BS2000`, `X/Open CAE`).
- **`rook`** (`rook_wasm.wasm`) — R across 7 modern standards (`R 4.0` through `R 4.6`) with whole-vector `linalg`/`vector` MLIR fusion and SIMD128 lowering.
- **`olang`** (`olang_frontend_wasm.wasm`) — OCaml across 6 multicore/effects standards (`OCaml 5.0` through `OCaml 5.5.2`) with embedded virtual Stdlib `.ocmi` artifacts, algebraic effect fusion, and WebAssembly tail-call (`return_call`) codegen.

Every stage of compilation, IR lowering, guest `.wasm` execution, WASI virtual file I/O, breakpoint synchronization, and forward/reverse step debugging executes locally inside an isolated browser **Web Worker** with **zero backend servers** and **zero runtime npm dependencies** (`"dependencies": {}`).

---

## Table of Contents

1. [Architectural Tenets](#1-architectural-tenets)
2. [High-Level System Topology](#2-high-level-system-topology)
3. [Multi-Compiler MLIR & LLVM Lowering Pipelines](#3-multi-compiler-mlir--llvm-lowering-pipelines)
4. [WebAssembly Linear-Memory C-ABI (`passglass_*`)](#4-webassembly-linear-memory-c-abi-passglass_)
5. [In-Browser Guest `.wasm` Execution Sandbox](#5-in-browser-guest-wasm-execution-sandbox)
6. [Interactive Source-to-ASM Time-Travel Debugger](#6-interactive-source-to-asm-time-travel-debugger)
7. [Zero-Framework UI, Synchronized Highlighters, & Accessibility](#7-zero-framework-ui-synchronized-highlighters--accessibility)
8. [Reproducible Zero-Server Codecs & Security Model](#8-reproducible-zero-server-codecs--security-model)
9. [Unified Error Model (`PassglassError`)](#9-unified-error-model-passglasserror)
10. [Module Map & Quality Gate Pipeline](#10-module-map--quality-gate-pipeline)

---

## 1. Architectural Tenets

Passglass enforces seven structural invariants at build time and via pre-commit hooks:

1. **Zero Server, 100% Client-Side WASM**: Static HTML, CSS, ES modules, and `.wasm` binaries can be hosted on any static file server or CDN without server-side execution endpoints, databases, or telemetry.
2. **Zero Runtime Frameworks**: Built strictly in vanilla TypeScript (`ES2023`, `strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`), semantic HTML5, and modern CSS Grid/Custom Properties bundled with **Vite 8** (Rolldown + Oxc). `package.json` enforces `"dependencies": {}`.
3. **Hexagonal Ports & Adapters**: UI controllers and state management never touch `WebAssembly.Instance` or `Worker` globals directly. All compilation, execution, and debug operations traverse typed structural ports (`CompilerBackendPort` and `WorkerTransport`).
4. **Main-Thread Responsiveness & Watchdog Isolation**: All compiler frontends, MLIR optimization passes, LLVM code generation, and guest program runs execute off the UI thread inside a dedicated Web Worker supervised by a `5,000 ms` watchdog timer that terminates and respawns wedged workers cleanly.
5. **Total Error Handling (`Result<T, PassglassError>`)**: Fallible boundaries return explicit `{ ok: true, value: T } | { ok: false, error: PassglassError }` discriminated unions. Non-null assertions (`!`), `any`, unsafe `as` casts, and untyped exception propagation across subsystem boundaries are statically banned.
6. **XSS-Proof DOM Construction**: All syntax highlighting, diagnostic lists, call stacks, and variable trees construct DOM subtrees exclusively via `document.createElement`, `document.createTextNode`, and `node.textContent`. `.innerHTML` and `.outerHTML` are banned across `src/` by both ESLint and `scripts/check-hygiene.ts`.
7. **100% Documentation & 100% Test Coverage**: Every file, module, interface, type alias, class, property, function, method, and parameter in `src/` and `scripts/` carries AST-verified TSDoc (`100.00%`), and Vitest + Istanbul enforces `100.00%` statement, branch, function, and line coverage across `src/`.

---

## 2. High-Level System Topology

Passglass separates the browser main thread (DOM rendering, keyboard navigation, URL/file codecs, and immutable state management) from the dedicated compiler Web Worker thread (streaming `.wasm` instantiation, linear-memory C-ABI marshaling, and WASI Preview 1 guest execution).

```mermaid
flowchart TD
  subgraph MainThread["Browser Main Thread (UI & State)"]
    Toolbar["Header Controls (Language, Standard, Example, Opt, Upload, Share, Run, Debug, Theme)"]
    Editor["SourceEditorController (Textarea + Tokenized Overlay + Breakpoint Gutter)"]
    Inspector["IrInspectorController (High/Lowered MLIR, LLVM IR, WAT / x86_64 / AArch64 ASM)"]
    Console["ConsoleController & DebuggerPanelController (Stdout, Diagnostics, Variables, Call Stack)"]
    Codecs["Client Codecs (#s=b64u / #s=z64u URL Hash & <= 1 MiB UTF-8 File Upload)"]
    Store["AppStateController (Immutable AppState Snapshot & Listener Bus)"]
    RpcClient["CompilerWorkerClient (Correlated Request IDs & 5000 ms Watchdog)"]

    Toolbar --> Store
    Editor --> Store
    Codecs --> Store
    Store --> Editor
    Store --> Inspector
    Store --> Console
    Store <--> RpcClient
  end

  subgraph WorkerThread["Dedicated Web Worker (src/worker/compiler.worker.ts)"]
    Router["CompilerWorkerRouter (Per-Language Backend Dispatch & Fallback)"]
    Loader["WasmModuleLoader (manifest.json Verifier + compileStreaming + Module Cache)"]
    Bridge["WasmLinearMemoryBridge (passglass_* C-ABI + 128 MiB Heap Recycling Guard)"]
    Sandbox["executeGuestWasmSandbox (WASI Preview 1 + MemoryVfs + 24x80 Screen + SIMD Views)"]
    Preview["StandalonePreviewBackend (Deterministic Offline Catalog Fallback)"]

    Router --> Loader
    Loader --> Bridge
    Bridge --> Sandbox
    Router -. "Fallback if .wasm asset absent" .-> Preview
  end

  subgraph WasmAssets["Staged Static Compiler Assets (public/wasm/)"]
    Manifest["manifest.json (ABI v1, SHA-256, Git Commit, Raw/Gzip Sizes)"]
    CobWasm["coblang_wasm.wasm (1.99 MB raw / 829 KB gzip)"]
    RookWasm["rook_wasm.wasm (4.89 MB raw / 1.87 MB gzip)"]
    OlangWasm["olang_frontend_wasm.wasm (2.46 MB raw / 947 KB gzip)"]
  end

  RpcClient -- "postMessage(WorkerRequestMessage)" --> Router
  Router -- "postMessage(WorkerResponseMessage)" --> RpcClient
  Loader --> Manifest
  Loader --> CobWasm
  Loader --> RookWasm
  Loader --> OlangWasm
```

### Main-Thread to Worker Separation

| Subsystem | Thread | Responsibility |
| :--- | :--- | :--- |
| `PassglassApp` (`src/ui/app.ts`) | Main | Wires header controls, splitters, mobile pane tabs, URL `#s=...` hydration, and global `F5`–`F11` / `Ctrl+Enter` shortcuts. |
| `AppStateController` (`src/state/store.ts`) | Main | Owns the single immutable `AppState` value; emits snapshots synchronously to pure view subscribers. |
| `CompilerWorkerClient` (`src/worker/client.ts`) | Main | Assigns monotonic `requestId`s, enforces `DEFAULT_WORKER_TIMEOUT_MS` (`5,000 ms`), and calls `terminate()` + respawns the `WorkerTransport` on timeout. |
| `CompilerWorkerRouter` (`src/worker/router.ts`) | Worker | Routes `compile`, `run`, and `debug` envelopes to the language's live `WasmLinearMemoryBridge` (or `StandalonePreviewBackend` when running without staged binaries). |
| `WasmModuleLoader` (`src/worker/wasm-loader.ts`) | Worker | Validates `public/wasm/manifest.json`, compiles each `.wasm` binary once via `WebAssembly.compileStreaming` (with `ArrayBuffer` fallback), caches the compiled `WebAssembly.Module`, and computes the UI readiness badge (`"100% Live WASM"`, `"Live WASM"`, or `"Standalone Preview"`). |
| `WasmLinearMemoryBridge` (`src/worker/wasm-bridge.ts`) | Worker | Marshals UTF-8 JSON across `passglass_alloc` / `passglass_free`, normalizes per-compiler schemas into unified domain artifacts, tracks active `DebugSessionId`s, and recycles instances above `128 MiB`. |
| `executeGuestWasmSandbox` (`src/worker/guest-runner.ts`) | Worker | Instantiates and runs user programs compiled to standalone `.wasm` modules inside an isolated WASI Preview 1 + `MemoryVfs` sandbox. |

---

## 3. Multi-Compiler MLIR & LLVM Lowering Pipelines

Passglass showcases three distinct domain-specific MLIR dialect stacks that converge on opaque-pointer LLVM IR and emit executable WebAssembly (`.wat` / `.wasm`), `x86_64` (SysV AVX2), and `AArch64` (AAPCS64 NEON) assembly alongside bidirectional 1-based `LineCorrelation` provenance tables.

```mermaid
flowchart LR
  subgraph CoblangPipeline["coblang (COBOL-60..2023 + 6 Vendor Dialects)"]
    C1["Fixed / Free Lexer & Era Gate (16 Standards)"] --> C2["COBOL HIR & HirDebugSession"]
    C2 --> C3["High-Level cobol.* MLIR (PIC, COMP-3, SEARCH ALL, JSON)"]
    C3 --> C4["Lowered SCF / Arith / Func MLIR (i128 Split-64 FastDecimal)"]
  end

  subgraph RookPipeline["rook (R 4.0..4.6)"]
    R1["R 4.x Parser & Version-Gated Sema (7 Standards)"] --> R2["HLRIR & WasmDebugSession"]
    R2 --> R3["Bufferized RIR (COW Refcount Elision & Pipe Fusion)"]
    R3 --> R4["Lowered linalg / vector<4xf64> MLIR"]
  end

  subgraph OlangPipeline["olang (OCaml 5.0..5.5.2)"]
    O1["OCaml 5.x Parser & HM + GADT + Effect Typer (80-Unit Virtual Stdlib)"] --> O2["TypedModule & TimeTravelDebugger"]
    O2 --> O3["High-Level hloml MLIR (Effect-to-SSA Fusion & GADT Unboxing)"]
    O3 --> O4["Lowered oml GC / Runtime MLIR"]
  end

  C4 --> LLVM["Opaque-Pointer LLVM IR (-O0 .. -O3 Optimization Passes)"]
  R4 --> LLVM
  O4 --> LLVM

  LLVM --> WAT["WebAssembly (.wat Text + Sandboxed Guest .wasm Binary)"]
  LLVM --> X86["x86_64 Assembly (SysV ABI, AVX2 / FMA)"]
  LLVM --> ARM["AArch64 Assembly (AAPCS64 ABI, 128-bit NEON)"]
```

### Per-Compiler Pipeline Characteristics

#### 1. `coblang` (`coblang-wasm` -> `coblang_wasm.wasm`)
- **Standards & Dialects (`16`)**:
  - *10 Chronological Standards*: `cobol60` (CODASYL April 1960), `cobol61`, `cobol61ext`, `cobol65`, `cobol68`, `cobol74`, `cobol85`, `cobol2002`, `cobol2014`, `cobol2023` (ISO/IEC 1989:2023).
  - *6 Enterprise Vendor Dialects*: `ibm` (IBM Enterprise COBOL), `mf` (Micro Focus), `gnu` (GnuCOBOL), `acu` (ACUCOBOL-GT), `bs2000` (Siemens BS2000), `xopen` (X/Open CAE).
- **MLIR & LLVM Highlights**:
  - Strict chronological era gating (for example, rejecting `>>SOURCE FORMAT IS FREE` under `COBOL-85` with `E0009` because free reference format arrived in `COBOL-2002`, while permitting pre-`PICTURE` `SIZE`/`CLASS` clauses under `COBOL-60`).
  - `COMP-3` packed decimal arithmetic lowered via inline `i128` split-64 `FastDecimal` operations without heap bigints, zero-allocation `PICTURE` formatted editing, `OCCURS ASCENDING KEY` `SEARCH ALL` lowered to branch-predicted `scf.while` binary search, and `COBOL-2023` `PIC U(n)` UTF-8 + `JSON GENERATE`.
- **Guest `.wasm` & Debugger**:
  - Emits base64-encoded standalone WASI `.wasm` (`executableWasmBase64`) importing `wasi_snapshot_preview1.fd_write`.
  - `HirDebugSession` supports forward stepping, reverse `step_back`, live `sync_breakpoints`, and hierarchical `01` -> `05` -> `10` `WORKING-STORAGE` inspection including raw `COMP-3` BCD and zoned-decimal hex nibbles.

#### 2. `rook` (`rook-wasm` -> `rook_wasm.wasm`)
- **Standards (`7`)**: `r4.0`, `r4.1` (native `|>` pipe and `\(x)` lambdas), `r4.2` (`_` pipe placeholder), `r4.3` (`_$col` extraction chains and strict scalar `&&`/`||`), `r4.4` (`%||%` null-coalescing and `Tailcall()`), `r4.5` (`use()` and `grepv()`), and `r4.6` (Strict Modern R with whole-vector SIMD128 fusion).
- **MLIR & LLVM Highlights**:
  - Lowers R AST through `HLRIR` into bufferized `RIR` (eliminating redundant Copy-On-Modify allocations when reference counts are provably unique) and `linalg` / `vector<4xf64>` MLIR kernels.
  - Emits WebAssembly `v128` SIMD128 instructions (`f64x2.mul`, `f64x2.add`), `x86_64` `vmulpd`/`vfmadd231pd` (`ymm` AVX2/FMA), and `AArch64` `fmul.2d`/`fmla.2d` (128-bit NEON).
- **Guest Execution & Debugger**:
  - Supports zero-copy `Float64Array` / `Int32Array` typed views over guest linear memory and SVG vector plot previews.
  - `WasmDebugSession` uses `RSession` periodic checkpointing for deterministic `step_back`, exposes vector dimensions (`double [1:4]`, `data.frame [3 x 2]`), Copy-On-Modify (`COW shared` / `unique`) refcount badges, and expandable element previews.

#### 3. `olang` (`olang-frontend-wasm` -> `olang_frontend_wasm.wasm`)
- **Standards (`6`)**: `ocaml5.0` (Domains, Atomics, `Effect.Deep`/`Shallow`), `ocaml5.1` (`[@tail_mod_cons]`), `ocaml5.2` (`Dynarray`, GADT refinements), `ocaml5.3` (first-class `match ... with effect` syntax), `ocaml5.4` (labeled tuples `(~x, ~y)` and immutable `iarray` `[: ... :]`), and `ocaml5.5` (`5.5.2` polymorphic parameters, modular explicits, generative `let type`).
- **MLIR & LLVM Highlights**:
  - Embeds an `80`-unit virtual OCaml Standard Library (`.ocmi` interface artifacts) directly inside `olang_frontend_wasm.wasm` for zero-filesystem typechecking in the browser.
  - `hloml` high-level dialect fuses non-escaping `match ... with effect` algebraic effect handlers directly into zero-allocation SSA control flow (eliminating continuation fiber heap frames), refines GADT type equalities to unbox `int`/`bool` branches without tag checks, stack-allocates non-escaping labeled tuples, and lowers tail calls directly to WebAssembly `return_call` and native `jmp`/`b`.
- **Guest `.wasm` & Debugger**:
  - Emits hex-encoded standalone `.wasm` (`wasmHex`) exporting `<Unit>__wasm_entry(i64)` (invoked with `1n` = OCaml `Val_unit`) and `[@@wasm_export]` functions, importing `env.host_write_stdout`.
  - `TimeTravelDebugger` captures copy-on-write heap checkpoints on every step, rewinding both Hindley-Milner typed bindings and cumulative `stdout` deterministically on `step_back`.

---

## 4. WebAssembly Linear-Memory C-ABI (`passglass_*`)

All three Rust compiler `.wasm` binaries expose an identical, `wasm-bindgen`-free C-ABI (`PASSGLASS_WASM_ABI_VERSION = 1`) defined by `PassglassWasmExports` in `src/worker/wasm-bridge.ts`. Avoiding external JS glue generators keeps the host-guest contract auditable, deterministic, and independent of bundler runtime plugins.

### Exported C-ABI Surface

| Export Symbol | Signature | Contract |
| :--- | :--- | :--- |
| `memory` | `WebAssembly.Memory` | Guest linear memory shared between `WasmLinearMemoryBridge` and the Rust allocator. |
| `passglass_abi_version` | `() -> i32` | Returns `1` (`PASSGLASS_WASM_ABI_VERSION`). Validated at module load time before any allocation. |
| `passglass_alloc` | `(len: i32) -> i32` | Allocates `len` bytes in the guest heap and returns a non-zero byte offset (`0` on OOM). |
| `passglass_free` | `(ptr: i32, len: i32) -> ()` | Releases a guest request buffer previously allocated via `passglass_alloc`. Always invoked inside a `finally` block. |
| `passglass_compile_json` | `(ptr: i32, len: i32) -> i32` | Parses UTF-8 JSON compile request at `[ptr, ptr + len)` and populates the guest response buffer. |
| `passglass_run_json` | `(ptr: i32, len: i32) -> i32` | Parses UTF-8 JSON run request at `[ptr, ptr + len)` and populates the guest response buffer. |
| `passglass_debug_json` | `(ptr: i32, len: i32) -> i32` | Advances or creates a stateful debug session and populates the guest response buffer. |
| `passglass_result_ptr` | `() -> i32` | Byte offset of the last UTF-8 JSON response slice inside `memory.buffer`. |
| `passglass_result_len` | `() -> i32` | Byte length of the last UTF-8 JSON response slice inside `memory.buffer`. |

### End-to-End C-ABI Call & Memory Recycling Lifecycle

```mermaid
sequenceDiagram
  autonumber
  participant UI as AppStateController (Main)
  participant Client as CompilerWorkerClient (Main)
  participant Router as CompilerWorkerRouter (Worker)
  participant Loader as WasmModuleLoader (Worker)
  participant Bridge as WasmLinearMemoryBridge (Worker)
  participant Guest as Compiler .wasm (Linear Memory)

  UI->>Client: compile(CompileRequest)
  Client->>Router: postMessage({ kind: "compile", requestId, payload })
  Router->>Loader: ensureBridge(language)

  alt First use of language in Worker
    Loader->>Loader: Verify manifest.json (schemaVersion=1, abiVersion=1)
    Loader->>Loader: WebAssembly.compileStreaming(wasmUrl) & cache WebAssembly.Module
    Loader->>Guest: WebAssembly.instantiate(cachedModule)
    Loader->>Guest: passglass_abi_version() == 1
  end

  Router->>Bridge: compile(payload)
  Bridge->>Guest: passglass_alloc(utf8Req.byteLength)
  Guest-->>Bridge: reqPtr (non-zero offset)
  Bridge->>Guest: Uint8Array(memory.buffer, reqPtr, len).set(utf8Req)

  Bridge->>Guest: passglass_compile_json(reqPtr, len)
  Guest-->>Bridge: statusOrLen
  Note over Bridge,Guest: Guaranteed try / finally deallocation of request slice
  Bridge->>Guest: passglass_free(reqPtr, len)

  Bridge->>Guest: passglass_result_ptr() / passglass_result_len()
  Guest-->>Bridge: resPtr, resLen
  Bridge->>Bridge: TextDecoder("utf-8").decode(memory.buffer[resPtr .. resPtr+resLen])
  Bridge->>Bridge: Normalize compiler JSON schema -> CompileArtifact

  opt memory.buffer.byteLength > 128 MiB (MAX_GUEST_LINEAR_MEMORY_BYTES)
    Bridge->>Loader: reinstantiateFn() from cached WebAssembly.Module (< 2 ms)
    Loader-->>Bridge: Fresh PassglassWasmExports (0 active debug sessions)
  end

  Bridge-->>Router: Ok(CompileArtifact)
  Router-->>Client: postMessage({ kind: "compile", requestId, outcome })
  Client-->>UI: Ok(CompileArtifact)
```

### Per-Compiler Return-Code & Schema Normalization

Because `coblang`, `rook`, and `olang` evolved independently in their sibling repositories, `WasmLinearMemoryBridge` normalizes three return-code and JSON conventions behind a single `CompilerBackendPort`:

| Compiler | C-ABI Return Convention | Lowered Guest Binary Field |MLIR Stage Payload |
| :--- | :--- | :--- | :--- |
| `coblang` | `0` on ok, `1` when structured diagnostic JSON is emitted | `executableWasmBase64` (Base64 WASI `.wasm`) | `highLevelMlir` (`cobol.*`) + `mlir` (lowered) |
| `rook` | `WasmStatusCode` (`0` = Ok, `2` = SyntaxOrSemaError, etc.) with structured JSON | Native `RSession` evaluation + SIMD `.wat` | `hlrir` / `highLevelMlir` + `mlir` (`linalg`/`vector`) |
| `olang` | Returns `resLen` (`=== passglass_result_len()`) on every JSON response | `wasmHex` (hexadecimal standalone `.wasm`) | `hloml` / `highLevelMlir` + `mlir` (`oml`) |

### Deterministic WASM Build & Manifest Pipeline (`scripts/build-wasm.sh`)

`scripts/build-wasm.sh` compiles `../rook`, `../olang`, and `../coblang` targeting `wasm32-unknown-unknown` without mutating any sibling repository's `Cargo.toml`:
1. Injects Cargo release profile environment overrides (`CARGO_PROFILE_RELEASE_OPT_LEVEL=z`, `LTO=fat`, `CODEGEN_UNITS=1`, `PANIC=abort`, `STRIP=symbols`, `DEBUG=0`).
2. Runs Binaryen `wasm-opt -Oz --strip-debug --strip-producers` (preserving SIMD128, tail-call, bulk-memory, and sign-ext features).
3. Verifies every binary exports all 8 `passglass_*` functions plus `memory`, checks `passglass_abi_version() === 1`, enforces `< 3 MiB` gzipped wire budgets per module, and writes `public/wasm/manifest.json` with SHA-256 digests and sibling Git commit SHAs.

---

## 5. In-Browser Guest `.wasm` Execution Sandbox

When a compiler emits a standalone guest `.wasm` module (`coblang`'s `executableWasmBase64` or `olang`'s `wasmHex`), `executeGuestWasmSandbox` (`src/worker/guest-runner.ts`) instantiates and executes that binary inside a clean-room, zero-network capability sandbox inside the Web Worker.

### Host Import Surface Provided to Guest Programs

1. **WASI Preview 1 (`wasi_snapshot_preview1`)**:
   - `args_sizes_get`, `args_get`, `environ_sizes_get`, `environ_get` (deterministic zero-env sandbox defaults)
   - `fd_write` (routes `fd 1` -> `stdout`, `fd 2` -> `stderr`, and `fd >= 3` -> `MemoryVfs` virtual files)
   - `fd_read`, `fd_seek`, `fd_close` (cursor-tracked reads over `MemoryVfs` virtual file descriptors)
   - `clock_time_get` (monotonic millisecond clock converted to nanoseconds)
   - `random_get` (deterministic xorshift fill so reproducible examples behave identically across runs)
   - `proc_exit` (unwinds guest execution cleanly via `WasiProcExitSignal` preserving `exitCode` and all buffered `stdout`/`stderr`)
2. **Freestanding `env` Host Imports**:
   - `host_write_stdout(ptr, len)` and `host_write_stderr(ptr, len)` (used by `olang` freestanding `.wasm` binaries)
   - `host_screen_write(row, col, ptr, len)` (writes positioned text into `CobolScreenBuffer`, a `24 x 80` enterprise `SCREEN SECTION` terminal grid)
3. **Entrypoint Discovery & Language-Specific Data Views**:
   - Automatically dispatches `_start()` (WASI), `main()`, `<Unit>__wasm_entry(1n)` (passing OCaml `Val_unit = 1n` as `i64`), and discovers user-exported `[@@wasm_export]` functions.
   - Formats uncaught OCaml runtime exceptions (`formatOcamlUncaughtException`), renders `rook` zero-copy `Float64Array`/`Int32Array` slices directly over `WebAssembly.Memory` (`viewZeroCopyF64Vector`, `viewZeroCopyI32Vector`), and synthesizes crisp vector `<svg>` plot previews (`buildRookPlotSvgPreview`).

---

## 6. Interactive Source-to-ASM Time-Travel Debugger

Passglass implements stateful, bidirectional source-to-assembly step debugging across all three languages, including deterministic reverse execution (`step_back`) and live breakpoint hot-patching (`sync_breakpoints`) without restarting paused sessions.

```mermaid
stateDiagram-v2
  [*] --> Idle

  Idle --> Paused : start (F5) -> stops at entry or first breakpoint
  Paused --> Paused : step_into (F11)
  Paused --> Paused : step_over (F10)
  Paused --> Paused : step_out (Shift+F10)
  Paused --> Paused : step_back (Shift+F11 time-travel rewind)
  Paused --> Paused : toggleBreakpoint (F9 -> live sync_breakpoints)
  Paused --> Paused : continue (F8 -> hits next breakpoint)

  Paused --> Completed : continue / step reaches program exit
  Paused --> Idle : stop / language or code reset
  Completed --> Paused : step_back (Shift+F11 rewinds from exit)
  Completed --> Idle : stop / new Run (Ctrl+Enter)
```

### 4-Pane Synchronized Provenance (`LineCorrelation`)

Every `CompileArtifact` carries a `lineMap: readonly LineCorrelation[]` array linking 1-based source lines to exact 1-based `[startLine, endLine]` ranges across every lowered representation:

```text
Source Line (L)  <--->  MLIR Range [m0..m1]  <--->  LLVM IR Range [l0..l1]  <--->  ASM Range [a0..a1]
```

- **During Interactive Debugging**: Whenever a `DebugSnapshot` pauses at `sourceLine`, `AppStateController` resolves the matching `LineCorrelation` (preferring compiler-supplied exact `mlirLine` / `llvmLine` / `asmLine` coordinates when present) and simultaneously highlights:
  1. `.code-line--active-step` in the **Source Editor**
  2. `.code-line--active-step` in the **MLIR** tab (updating dynamically when toggling `MLIR: Lowered` vs `MLIR: High-Level`)
  3. `.code-line--active-step` in the **LLVM IR** tab
  4. `.code-line--active-step` in the **Executable ASM** tab (`.wat`, `x86_64`, or `AArch64`), while displaying the live instruction mnemonic (`IP → ...`) in the Step Debugger card.
- **Bidirectional Hover Provenance**: Hovering any line in the Source Editor or any IR/ASM tab highlights all corresponding lowered/source lines across panes via `.code-line--provenance` without mutating debug state.

### Language-Aware Variable & Storage Inspector (`DebuggerPanelController`)

| Compiler | Rich Variable Rendering in `Variables & Storage` Table |
| :--- | :--- |
| `coblang` | Indents hierarchical `WORKING-STORAGE` level numbers (`01` -> `05` -> `10`), displays `PICTURE` clauses (e.g. `PIC S9(7)V99 COMP-3`), formatted decimal values, and raw `COMP-3` packed-BCD / zoned-decimal hexadecimal bytes. |
| `rook` | Displays R vector/matrix/table dimensions (`double [1:4]`, `data.frame [3 x 2]`), Copy-On-Modify reference-count badges (`COW shared` vs `unique`), and native `<details>` disclosures to inspect individual elements. |
| `olang` | Displays inferred Hindley-Milner & GADT types (`int`, `'a list`, `int expr`), algebraic constructor structure, and a live `step N / history M` time-travel checkpoint indicator in `#dbg-coordinates`. |

---

## 7. Zero-Framework UI, Synchronized Highlighters, & Accessibility

### Unidirectional State Dataflow

`AppStateController` (`src/state/store.ts`) acts as a pure, single-source-of-truth state machine. User actions invoke typed methods (`setLanguage`, `setStandard`, `selectExample`, `setCode`, `toggleBreakpoint`, `runProgram`, `startDebugging`, `stepDebugger`, `applySharedState`, `loadUploadedFile`). Each state transition produces a new frozen-by-convention `AppState` record and notifies registered view controllers, which perform targeted DOM updates.

### Six Deterministic Context-Aware Syntax Highlighters

Located in `src/highlight/`, Passglass implements six linear-time, zero-backtracking tokenizers emitting semantic `SyntaxToken` spans (`keyword`, `type`, `dialect-op`, `ssa-val`, `register`, `number`, `string`, `comment`, `attribute`, `operator`, `punctuation`, `directive`, `identifier`):

1. **`cobol.ts`**: Handles both ANSI Fixed Reference Format (columns 1–6 sequence area, column 7 `*`/`/`/`-`/`D` indicator, columns 8–72 Areas A/B, columns 73–80 identification area) and ISO `>>SOURCE FORMAT IS FREE`, `PICTURE` masks, level numbers (`01`–`49`, `66`, `77`, `88`), and 1960–2023 verbs.
2. **`r.ts`**: Tokenizes `R 4.0` balanced raw strings (`r"(...)"`, `r"---(...)---"`), native `|>` pipes, `_` placeholders, `%||%` and `%...%` infix operators, `\(x)` lambdas, backticked symbols, and numeric/complex literals (`1L`, `3.14i`).
3. **`ocaml.ts`**: Tracks arbitrary-depth nested comments (`(* (* ... *) *)`), quoted strings (`{|...|}`), polymorphic variants, attributes (`[@@wasm_export]`, `[@tail_mod_cons]`), `OCaml 5.3` `effect` keywords, and `OCaml 5.4` immutable arrays (`[: ... :]`).
4. **`ir-asm.ts` (`tokenizeMlir`)**: Highlights dialect-prefixed operations (`cobol.decimal_mul`, `hloml.perform`, `linalg.generic`, `vector.fma`), SSA values (`%0`, `%acc`), block arguments (`^bb0`), types (`tensor<4xf64>`, `!cobol.decimal<9,2>`), and `#` attributes.
5. **`ir-asm.ts` (`tokenizeLlvmIr`)**: Highlights opaque-pointer `ptr` instructions, `@global`/`%ssa` symbols, `nuw`/`nsw`/`fast` flags, and metadata (`!dbg`).
6. **`ir-asm.ts` (`tokenizeAsm`)**: Highlights WebAssembly `.wat` S-expressions (`v128.const`, `f64x2.mul`, `return_call`), `x86_64` registers (`%ymm0`, `%rdi`) and AVX2 mnemonics, and `AArch64` registers (`v0.2d`, `x0`, `sp`) and NEON mnemonics.

### Synchronized Editor Overlay & Accessibility (WCAG 2.1 AA)

- **Transparent `<textarea>` Overlay (`src/ui/editor.ts`)**: Native editing, clipboard, IME composition, undo/redo, and mobile virtual keyboards operate on `#source-editor-textarea`, while `#editor-highlight-pre` and `#editor-gutter` mirror scroll offsets and line metrics pixel-for-pixel.
- **WCAG 2.1.2 No-Keyboard-Trap (`Escape` Tab Release)**: Inside the editor, `Tab` indents by 2 spaces by default. Pressing `Escape` switches `#editor-tab-mode-status` to `"Tab: Focus navigation"` so the next `Tab` or `Shift+Tab` moves keyboard focus cleanly out of the editor without trapping keyboard-only users.
- **WAI-ARIA Roving `tabindex` (`src/ui/tabs.ts`)**: All three tablists (IR Inspector, Bottom Console, and Mobile Workspace Switcher) implement full WAI-ARIA `role="tablist"` / `role="tab"` / `role="tabpanel"` semantics with `ArrowLeft`, `ArrowRight`, `Home`, and `End` keyboard roving focus.
- **Screen-Reader Live Announcements & Motion Preferences**: `#a11y-announcer` (`aria-live="polite"`) announces compilation outcomes, uploaded filenames, copied share links, and active debug step coordinates. `scrollActiveStepLineIntoView` inspects `matchMedia("(prefers-reduced-motion: reduce)")` to disable smooth-scroll animations when requested.
- **Responsive Mobile Workspace (`<= 900px`)**: On narrow viewports, CSS Grid collapses the multi-split desktop layout into a touch-friendly (`>= 44x44 CSS px` tap targets) single-pane switcher (`Source` | `MLIR / LLVM / ASM` | `Output & Debug`) with zero horizontal viewport overflow.

---

## 8. Reproducible Zero-Server Codecs & Security Model

### URL-Hash Share Codec (`src/codecs/share-url.ts`)

Clicking **Share** serializes the complete reproducible session into a versioned `ShareStateV1` JSON record inside `window.location.hash` (never sent to any HTTP server):

```json
{
  "v": 1,
  "lang": "coblang",
  "std": "cobol2023",
  "asm": "wat",
  "opt": "O3",
  "bp": [11],
  "code": ">>SOURCE FORMAT IS FREE\n..."
}
```

- **Uncompressed Compact Form (`#s=b64u.<payload>`)**: Used when the UTF-8 JSON payload is `<= 1,536` bytes (`DEFAULT_COMPRESSION_THRESHOLD_BYTES`), encoded via pure-TypeScript unpadded RFC 4648 Section 5 URL-safe Base64 (`[A-Za-z0-9-_]*`).
- **Deflate-Compressed Form (`#s=z64u.<payload>`)**: Automatically engages browser-native `CompressionStream("deflate-raw")` when the JSON exceeds `1,536` bytes (falling back gracefully to `b64u` if unavailable).

### Defense-in-Depth Security Controls

| Threat Vector | Mitigation Implemented in Passglass |
| :--- | :--- |
| **DOM XSS via crafted shared URLs, source code, or compiler diagnostics** | Zero `.innerHTML` / `.outerHTML` sinks anywhere in `src/`; every token and message is inserted via `Text` nodes or `.textContent`. Strict `ShareStateV1` schema & `(lang, std)` cross-validation before state hydration. |
| **`#s=z64u.` Decompression Bomb DoS** | Streaming chunked reader in `decompressDeflateRawBounded` aborts decompression immediately the instant cumulative output exceeds `MAX_DECOMPRESSED_SHARE_BYTES` (`1 MiB` = `1,048,576` bytes), returning `Err(ShareDecompressionFailed)`. |
| **Oversized or Binary File Upload DoS** | `readUploadedSourceFile` (`src/codecs/file-upload.ts`) enforces `0 < byteLength <= 1 MiB` (`MAX_UPLOAD_FILE_BYTES`) before decoding and runs `new TextDecoder("utf-8", { fatal: true })` to reject non-UTF-8 binaries cleanly. |
| **Infinite Loop in Compiler or Guest `.wasm`** | All worker RPC calls run under `CompilerWorkerClient`'s `5,000 ms` watchdog timer; on timeout, `transport.terminate()` kills the hung worker OS thread immediately, spawns a fresh worker, and surfaces `Err(WorkerTimeout)`. |
| **Linear-Memory Exhaustion Across Long Sessions** | `WasmLinearMemoryBridge` checks `memory.buffer.byteLength` after every call and automatically re-instantiates a clean guest heap from the cached `WebAssembly.Module` (`< 2 ms`) whenever memory exceeds `MAX_GUEST_LINEAR_MEMORY_BYTES` (`128 MiB`). |
| **Guest `.wasm` Host Escape** | Guest programs receive no `fetch`, no DOM handles, and no host filesystem access — only clean-room WASI Preview 1 closures scoped to an ephemeral in-memory `MemoryVfs` discarded after execution. |

---

## 9. Unified Error Model (`PassglassError`)

In accordance with Passglass's zero-unwrap, single-error-union standard, every fallible function across `src/` returns `Result<T, PassglassError>` (`src/errors.ts`), where `PassglassError` is a single exhaustive 19-variant discriminated union keyed by `kind`:

```mermaid
classDiagram
  class Result~T~ {
    <<discriminated union>>
    +boolean ok
    +T value
    +PassglassError error
  }

  class PassglassError {
    <<19-variant union on kind>>
    InvalidLanguage
    InvalidStandard
    InvalidAsmTarget
    InvalidOptLevel
    ShareUrlMalformed
    ShareBase64Invalid
    ShareCompressionUnsupported
    ShareDecompressionFailed
    ShareSchemaInvalid
    FileUploadEmpty
    FileUploadTooLarge
    FileUploadInvalidUtf8
    FileUploadReadFailed
    WasmLoadFailed
    WasmAbiFault
    WorkerTimeout
    WorkerProtocolFault
    DebugSessionNotFound
    ClipboardUnavailable
  }

  Result~T~ --> PassglassError : "when ok === false"
```

`formatPassglassError(error: PassglassError): string` performs compile-time exhaustive `switch (error.kind)` matching (`assertNever` default branch) so adding a new error variant without human-readable formatting fails `tsc --noEmit`.

---

## 10. Module Map & Quality Gate Pipeline

### Source & Tooling Directory Map

```text
passglass/
├── index.html                        # Semantic HTML5 shell, WAI-ARIA landmarks, skip-link, live region
├── Makefile                          # POSIX/GNU Make workflows (WASM, build, check, static deploy, Docker)
├── make.bat                          # Windows Batch runner with 1:1 Makefile target parity
├── alpine.Dockerfile                 # Alpine Node 22 full check + NGINX static application/wasm container
├── debian.Dockerfile                 # Debian Bookworm Node 22 full check + NGINX static container
├── package.json                      # Zero runtime dependencies ("dependencies": {}), Vite 8 & Vitest 4 scripts
├── tsconfig.json                     # Strict TypeScript 5.9 (noUncheckedIndexedAccess, exactOptionalPropertyTypes)
├── vite.config.ts                    # Vite 8 (Rolldown + Oxc) + Vitest 100% Istanbul coverage thresholds
├── eslint.config.ts                  # typescript-eslint strictTypeChecked + stylisticTypeChecked
├── .pre-commit-config.yaml           # 14 automated pre-commit hooks
├── public/wasm/                      # Staged live .wasm binaries & integrity manifest
│   ├── manifest.json                 # Schema v1, ABI v1, SHA-256 digests, commit SHAs, raw/gzip byte sizes
│   ├── coblang_wasm.wasm             # COBOL-60..2023 + 6 enterprise dialects compiler & HIR debugger
│   ├── rook_wasm.wasm                # R 4.0..4.6 SIMD128 MLIR/LLVM compiler & RSession debugger
│   └── olang_frontend_wasm.wasm      # OCaml 5.0..5.5.2 virtual-Stdlib MLIR/LLVM compiler & time-travel debugger
├── scripts/
│   ├── build-wasm.sh                 # Reproducible Rust -> wasm32 -> wasm-opt -Oz -> manifest.json pipeline
│   ├── check-doc-coverage.ts         # TypeScript Compiler AST 100% TSDoc & SPDX license header verifier
│   ├── check-hygiene.ts              # Zero-deps, zero-innerHTML, zero-skip-tests, zero-suppressions gate
│   └── update-readme-shields.ts      # Live README.md % doc coverage & % test coverage shield updater
├── src/
│   ├── main.ts                       # Browser bootstrapper mounting PassglassApp on #app
│   ├── errors.ts                     # 19-variant PassglassError union, Result<T>, exhaustive formatter
│   ├── domain.ts                     # Core types (29 standards, CompileArtifact, LineCorrelation, DebugSnapshot)
│   ├── catalog/
│   │   ├── languages.ts              # 3 compilers, 29 target standards, 3 ASM targets, extension inference
│   │   └── examples.ts               # 12 curated runnable examples with multi-target IR & trace segments
│   ├── codecs/
│   │   ├── share-url.ts              # RFC 4648 Base64URL + deflate-raw (#s=b64u / #s=z64u) with 1 MiB bomb cap
│   │   └── file-upload.ts            # <= 1 MiB fatal UTF-8 reader, CRLF normalizer, language detector
│   ├── highlight/
│   │   ├── tokens.ts                 # Token kinds & XSS-safe DocumentFragment line renderer
│   │   ├── cobol.ts                  # Fixed & Free format COBOL tokenizer
│   │   ├── r.ts                      # R 4.x raw-string, pipe, and infix tokenizer
│   │   ├── ocaml.ts                  # OCaml 5.x nested-comment, effect, and attribute tokenizer
│   │   └── ir-asm.ts                 # MLIR, LLVM IR, and WAT / x86_64 / AArch64 assembly tokenizers
│   ├── worker/
│   │   ├── protocol.ts               # CompilerBackendPort & WorkerRequestMessage / WorkerResponseMessage envelopes
│   │   ├── wasm-loader.ts            # Streaming .wasm loader, manifest.json validator, Module cache, badge formatter
│   │   ├── wasm-bridge.ts            # passglass_* linear-memory C-ABI adapter & 128 MiB recycling guard
│   │   ├── guest-runner.ts           # WASI Preview 1, MemoryVfs, 24x80 COBOL screen, zero-copy vectors, SVG plots
│   │   ├── standalone-backend.ts     # Deterministic offline fallback backend & multi-target lowering synthesizer
│   │   ├── router.ts                 # Per-language live WASM / standalone fallback dispatcher
│   │   ├── compiler.worker.ts        # Dedicated Web Worker entrypoint
│   │   └── client.ts                 # Main-thread RPC client, 5000 ms watchdog, in-process JSDOM transport
│   ├── state/
│   │   └── store.ts                  # Immutable AppStateController orchestrating compile, run, and debug flows
│   ├── ui/
│   │   ├── dom-helpers.ts            # Safe DOM lookup & element factory helpers
│   │   ├── tabs.ts                   # WAI-ARIA roving-tabindex TabListController
│   │   ├── editor.ts                 # Synchronized textarea + syntax overlay, Escape Tab release, gutter breakpoints
│   │   ├── ir-inspector.ts           # High/Lowered MLIR toggle, pass badges, hover provenance, reduced-motion scroll
│   │   ├── debugger-panel.ts         # Rich COBOL level trees / COMP-3 hex, R COW & shapes, OCaml HM types
│   │   ├── inspector-and-console.ts  # Diagnostics click-to-line navigation, stdout/SVG output, console controller
│   │   └── app.ts                    # Top-level PassglassApp wiring toolbars, splitters, shortcuts, and URL hash
│   └── styles/
│       └── main.css                  # Design tokens, dark/light high-contrast themes, responsive <= 900px layout
└── tests/                            # 9 Vitest suites (unit, UI E2E, gate scripts, & 3 live .wasm differential suites)
```

### 14-Hook Automated Pre-Commit Pipeline

Every commit passes 14 automated gates configured in `.pre-commit-config.yaml`:

1. `check-merge-conflict`, `check-case-conflict`, `check-yaml`, `check-json`, `mixed-line-ending` (`--fix=lf`), `end-of-file-fixer`, `trailing-whitespace` (7 file-integrity hooks).
2. **`passglass-hygiene`**: Audits `"dependencies": {}`, bans `.innerHTML`/`.outerHTML`, bans `.skip`/`.todo` tests, bans `eslint-disable`/`@ts-ignore`/`@ts-expect-error`, bans `mise`/`fnm` files, and ensures zero remote push commands in scripts/configs.
3. **`passglass-typecheck`**: `tsc --noEmit` under maximum strictness.
4. **`passglass-lint`**: ESLint 9 flat config with `typescript-eslint` `strictTypeChecked` + `stylisticTypeChecked` (`no-explicit-any`, `no-non-null-assertion`, `consistent-type-assertions: { assertionStyle: "never" }`).
5. **`passglass-doc-coverage`**: `scripts/check-doc-coverage.ts` walks the TypeScript AST of every file in `src/` and `scripts/` and requires `100.00%` TSDoc + `@param` + `@returns` + `@module` + `SPDX-License-Identifier` coverage.
6. **`passglass-test-coverage`**: `vitest run --coverage` enforces `100%` statements, `100%` branches, `100%` functions, and `100%` lines across all `src/**/*.ts` modules, including live WebAssembly E2E verification against `coblang_wasm.wasm`, `rook_wasm.wasm`, and `olang_frontend_wasm.wasm`.
7. **`passglass-vite-build`**: Produces the zero-warning static production bundle in `dist/` via Vite 8 (Rolldown).
8. **`readme-coverage-shields`**: Runs `scripts/update-readme-shields.ts` to keep the `% doc coverage` and `% test coverage` badges in `README.md` synchronized with measured AST and Istanbul reports.
