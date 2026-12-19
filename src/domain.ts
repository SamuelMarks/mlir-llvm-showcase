// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Core strongly-typed domain model, compilation artifact contracts, bidirectional
 * line-correlation lookups, and step-debugger state types for Passglass.
 *
 * @module src/domain
 */

import { err, ok, type Result } from "./errors.ts";

/** Supported compiler language identifiers (`coblang`, `rook`, `olang`). */
export type LanguageId = "coblang" | "rook" | "olang";

/** Formal CODASYL/ANSI/ISO COBOL standards and enterprise vendor dialects supported by `coblang`. */
export type CobolStandardId =
  | "cobol60"
  | "cobol61"
  | "cobol61ext"
  | "cobol65"
  | "cobol68"
  | "cobol74"
  | "cobol85"
  | "cobol2002"
  | "cobol2014"
  | "cobol2023"
  | "ibm"
  | "mf"
  | "gnu"
  | "acu"
  | "bs2000"
  | "xopen";

/** R 4.x language versions supported by `rook`. */
export type RStandardId = "r4.0" | "r4.1" | "r4.2" | "r4.3" | "r4.4" | "r4.5" | "r4.6";

/** OCaml 5.x language versions supported by `olang`. */
export type OcamlStandardId =
  | "ocaml5.0"
  | "ocaml5.1"
  | "ocaml5.2"
  | "ocaml5.3"
  | "ocaml5.4"
  | "ocaml5.5";

/** Union of all 29 selectable target standards across COBOL, R, and OCaml. */
export type TargetStandardId = CobolStandardId | RStandardId | OcamlStandardId;

/** Selectable assembly formats in the Executable ASM inspector tab. */
export type AsmTargetId = "wat" | "x86_64" | "aarch64";

/** Compiler optimization pass pipeline levels (`-O0` through `-O3`). */
export type OptLevel = "O0" | "O1" | "O2" | "O3";

/** Selectable MLIR lowering tier in the MLIR inspector tab (`high` dialect vs `lowered` IR). */
export type MlirStageId = "high" | "lowered";

/** Backend readiness classification for a compiler language or the overall workspace. */
export type BackendStatusKind = "live-wasm" | "standalone" | "all-live-wasm";

/** Upper-right compiler output inspector tab identifiers. */
export type InspectorTabId = "mlir" | "llvm-ir" | "asm";

/** Bottom execution, diagnostics, and interactive debugger tab identifiers. */
export type BottomTabId = "output" | "diagnostics" | "debugger";

/** Mobile single-pane switcher tab identifiers (`<= 900px` viewports). */
export type MobilePaneId = "editor" | "inspector" | "console";

/** User color-theme preference. */
export type ThemePreference = "system" | "dark" | "light";

/** Severity classification of a structured compiler diagnostic. */
export type DiagnosticSeverity = "error" | "warning" | "info";

/** Inclusive 1-based `[startLine, endLine]` line interval. */
export type LineRange = readonly [number, number];

/** Structured compiler diagnostic localized to a 1-based source span. */
export interface CompilerDiagnostic {
  /** Diagnostic severity (`"error"`, `"warning"`, or `"info"`). */
  readonly severity: DiagnosticSeverity;
  /** Compiler error/warning code (e.g. `"COB-ERA-2023"`, `"R-STD-4.1"`, `"OCAML-STD-5.3"`). */
  readonly code: string;
  /** Human-readable diagnostic message. */
  readonly message: string;
  /** 1-based starting line number. */
  readonly line: number;
  /** 1-based starting UTF-16 column number. */
  readonly column: number;
  /** 1-based ending line number. */
  readonly endLine: number;
  /** 1-based ending UTF-16 column number. */
  readonly endColumn: number;
}

/** Bidirectional provenance mapping one 1-based source line to MLIR, LLVM IR, and ASM line ranges. */
export interface LineCorrelation {
  /** 1-based source editor line number. */
  readonly sourceLine: number;
  /** Inclusive 1-based `[startLine, endLine]` range in the emitted MLIR text. */
  readonly mlirRange: LineRange;
  /** Inclusive 1-based `[startLine, endLine]` range in the emitted LLVM IR text. */
  readonly llvmRange: LineRange;
  /** Inclusive 1-based `[startLine, endLine]` range in the emitted Assembly text. */
  readonly asmRange: LineRange;
}

/** Complete multi-stage lowering payload produced by compiling source code. */
export interface CompileArtifact {
  /** `true` when zero `"error"`-severity diagnostics occurred. */
  readonly ok: boolean;
  /** Compiler language that produced this artifact. */
  readonly language: LanguageId;
  /** Active target standard enforced during compilation. */
  readonly standard: TargetStandardId;
  /** Target assembly dialect emitted in `asm`. */
  readonly asmTarget: AsmTargetId;
  /** Optimization pipeline level applied during lowering. */
  readonly optLevel: OptLevel;
  /** Ordered list of compiler warnings and errors. */
  readonly diagnostics: readonly CompilerDiagnostic[];
  /** Emitted domain-specific MLIR module text (default active stage). */
  readonly mlir: string;
  /** Optional high-level dialect MLIR (`cobol.*` / `HLRIR`+`RIR` / `hloml`) for multi-level pass inspection. */
  readonly highLevelMlir?: string;
  /** Optional lowered mid/low-level MLIR (`llvm` dialect / `linalg`+`vector` / `oml`). */
  readonly loweredMlir?: string;
  /** Optional line-correlation table specialized for `highLevelMlir`. */
  readonly highLevelLineMap?: readonly LineCorrelation[];
  /** Optional inline optimization pass badges detected during lowering. */
  readonly passBadges?: readonly string[];
  /** Emitted opaque-pointer LLVM IR (`.ll`) module text. */
  readonly llvmIr: string;
  /** Emitted executable assembly (`.wat`, `x86_64`, or `AArch64`) text. */
  readonly asm: string;
  /** Optional Base64-encoded standalone `.wasm` binary when `asmTarget === "wat"`. */
  readonly executableWasmBase64: string | null;
  /** Ordered line-provenance table correlating source lines to MLIR, LLVM IR, and ASM ranges. */
  readonly lineMap: readonly LineCorrelation[];
  /** Wall-clock compilation duration in milliseconds. */
  readonly compileDurationMs: number;
  /** Backend execution engine badge (`"wasm"` or `"standalone"`). */
  readonly backendMode: "wasm" | "standalone";
}

/** Captured result of running a compiled program to completion. */
export interface ExecutionResult {
  /** `true` when the program exited with status `0` and zero uncaught traps. */
  readonly ok: boolean;
  /** Process exit status code (`0` on normal completion). */
  readonly exitCode: number;
  /** Captured standard output text. */
  readonly stdout: string;
  /** Captured standard error text. */
  readonly stderr: string;
  /** Wall-clock execution duration in milliseconds. */
  readonly durationMs: number;
  /** Optional 24x80 `SCREEN SECTION` terminal output block captured from `coblang` guest runs. */
  readonly screenOutput?: string;
  /** Optional SVG plot stream preview captured when `rook` R scripts invoke graphics primitives. */
  readonly svgPlot?: string;
  /** Optional `[@@wasm_export]` function invocation previews captured from `olang` guest `.wasm` modules. */
  readonly exportedSymbols?: readonly string[];
  /** Optional snapshot of virtual files written into `MemoryVfs` during execution. */
  readonly vfsFiles?: Readonly<Record<string, string>>;
}

/** Interactive step-through debugger transport commands. */
export type DebugAction =
  | "start"
  | "continue"
  | "step_into"
  | "step_over"
  | "step_out"
  | "step_back"
  | "sync_breakpoints"
  | "stop";

/** Reason why a step-debugger session is currently paused or terminated. */
export type DebugStopReason =
  | "entry"
  | "step"
  | "breakpoint"
  | "finished"
  | "beginning_of_history"
  | "runtime_error";

/** Single variable binding displayed in the Debugger Variables inspector table. */
export interface DebugVariable {
  /** Variable, `WORKING-STORAGE` field, or lexical binding identifier. */
  readonly name: string;
  /** Static or runtime type / `PICTURE` descriptor. */
  readonly typeLabel: string;
  /** Formatted display value. */
  readonly value: string;
  /** Optional raw storage or memory representation (e.g. `COMP-3` hex nibbles or COW refcount). */
  readonly storageDetail: string | null;
  /** Optional zero-based tree indentation depth (e.g. COBOL `01` -> `05` -> `10` hierarchy). */
  readonly depth?: number;
  /** Optional COBOL Data Division level number (`1`..`49`, `66`, `77`, `88`). */
  readonly levelNumber?: number;
  /** Optional exact decimal numeric value alongside PICTURE formatted display text. */
  readonly numericValue?: string;
  /** Optional raw hexadecimal storage bytes (`COMP-3` BCD nibbles or `USAGE DISPLAY` zoned bytes). */
  readonly rawHex?: string;
  /** Optional COW reference-count or lexical scope pill badge (`COW rc=1`, `local`, `global`). */
  readonly badge?: string;
  /** Optional expandable child elements for R vectors, lists, or OCaml structural values. */
  readonly elements?: readonly string[];
}

/** Single call frame or COBOL `PERFORM` activation frame on the debugger stack. */
export interface DebugStackFrame {
  /** Zero-based frame depth (`0` = innermost executing frame). */
  readonly index: number;
  /** Function, closure, or COBOL paragraph/section name. */
  readonly functionName: string;
  /** 1-based source line within `functionName`. */
  readonly sourceLine: number;
  /** Textual assembly symbol + offset (e.g. `"$compute_cycle+0x14"`). */
  readonly asmLocation: string;
}

/** Complete debugger state snapshot emitted after every step or breakpoint hit. */
export interface DebugSnapshot {
  /** `true` while the debug session remains paused and steppable; `false` after termination/stop. */
  readonly active: boolean;
  /** Reason why execution stopped at this snapshot. */
  readonly stopReason: DebugStopReason;
  /** Zero-based monotonic execution step index in the trace history. */
  readonly stepIndex: number;
  /** Total available steps in the trace (`stepIndex > 0` enables `step_back`). */
  readonly totalSteps: number;
  /** Active cross-stage line correlation highlighting Source, MLIR, LLVM IR, and ASM simultaneously. */
  readonly correlation: LineCorrelation;
  /** Human-readable current assembly instruction text at the instruction pointer. */
  readonly activeAsmInstruction: string;
  /** Visible local/working-storage variables at `stepIndex`. */
  readonly variables: readonly DebugVariable[];
  /** Call / `PERFORM` stack frames from innermost (`0`) to outermost. */
  readonly callStack: readonly DebugStackFrame[];
  /** Cumulative `stdout` emitted up through `stepIndex`. */
  readonly stdoutSoFar: string;
}

/** Ordered tuple of all valid {@link LanguageId} values. */
export const ALL_LANGUAGES: readonly LanguageId[] = ["coblang", "rook", "olang"];

/** Ordered tuple of all valid {@link AsmTargetId} values. */
export const ALL_ASM_TARGETS: readonly AsmTargetId[] = ["wat", "x86_64", "aarch64"];

/** Ordered tuple of all valid {@link OptLevel} values. */
export const ALL_OPT_LEVELS: readonly OptLevel[] = ["O0", "O1", "O2", "O3"];

/**
 * Parses and validates an untrusted string into a {@link LanguageId}.
 *
 * @param raw - Candidate language identifier string.
 * @returns `Ok(LanguageId)` or `Err(InvalidLanguage)`.
 */
export function parseLanguageId(raw: string): Result<LanguageId> {
  if (raw === "coblang" || raw === "rook" || raw === "olang") {
    return ok(raw);
  }
  return err({ kind: "InvalidLanguage", value: raw });
}

/**
 * Parses and validates an untrusted string into an {@link AsmTargetId}.
 *
 * @param raw - Candidate assembly target identifier.
 * @returns `Ok(AsmTargetId)` or `Err(InvalidAsmTarget)`.
 */
export function parseAsmTargetId(raw: string): Result<AsmTargetId> {
  if (raw === "wat" || raw === "x86_64" || raw === "aarch64") {
    return ok(raw);
  }
  return err({ kind: "InvalidAsmTarget", value: raw });
}

/**
 * Parses and validates an untrusted string into an {@link OptLevel}.
 *
 * @param raw - Candidate optimization level string (`"O0"`..`"O3"`).
 * @returns `Ok(OptLevel)` or `Err(InvalidOptLevel)`.
 */
export function parseOptLevel(raw: string): Result<OptLevel> {
  if (raw === "O0" || raw === "O1" || raw === "O2" || raw === "O3") {
    return ok(raw);
  }
  return err({ kind: "InvalidOptLevel", value: raw });
}

/**
 * Safe bounds-checked array lookup returning `fallback` when `index` is out of range.
 *
 * @param items - Read-only array to index.
 * @param index - Zero-based index.
 * @param fallback - Default value returned when `items[index]` is `undefined`.
 * @returns Element at `index` or `fallback`.
 */
export function atOrFallback<T>(items: readonly T[], index: number, fallback: T): T {
  const item = items[index];
  return item !== undefined ? item : fallback;
}

/**
 * Checks whether a 1-based `line` lies inside an inclusive `range`.
 *
 * @param line - 1-based line number to test.
 * @param range - Inclusive `[startLine, endLine]` interval.
 * @returns `true` if `range[0] <= line <= range[1]`.
 */
export function isLineInRange(line: number, range: LineRange): boolean {
  return line >= range[0] && line <= range[1];
}

/**
 * Looks up the {@link LineCorrelation} entry matching a 1-based `sourceLine`.
 *
 * @param lineMap - Ordered line-correlation records from a {@link CompileArtifact}.
 * @param sourceLine - 1-based source editor line number.
 * @returns Matching {@link LineCorrelation}, or `null` when `sourceLine` has no lowered code.
 */
export function findCorrelationForSourceLine(
  lineMap: readonly LineCorrelation[],
  sourceLine: number,
): LineCorrelation | null {
  for (const entry of lineMap) {
    if (entry.sourceLine === sourceLine) {
      return entry;
    }
  }
  return null;
}

/**
 * Reverse-maps a 1-based line number in MLIR, LLVM IR, or ASM back to its {@link LineCorrelation}.
 *
 * @param lineMap - Ordered line-correlation records from a {@link CompileArtifact}.
 * @param tab - Active inspector tab (`"mlir"`, `"llvm-ir"`, or `"asm"`).
 * @param targetLine - 1-based line number inside the inspector view.
 * @returns First matching {@link LineCorrelation}, or `null` if unmapped.
 */
export function findCorrelationForInspectorLine(
  lineMap: readonly LineCorrelation[],
  tab: InspectorTabId,
  targetLine: number,
): LineCorrelation | null {
  for (const entry of lineMap) {
    const range =
      tab === "mlir" ? entry.mlirRange : tab === "llvm-ir" ? entry.llvmRange : entry.asmRange;
    if (isLineInRange(targetLine, range)) {
      return entry;
    }
  }
  return null;
}
