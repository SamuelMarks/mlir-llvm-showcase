// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Pure-TypeScript WebAssembly linear-memory C-ABI adapter (`passglass_*` protocol),
 * per-compiler JSON schema normalizer (`coblang_wasm`, `rook_wasm`, `olang_frontend_wasm`),
 * `passglass_alloc` / `passglass_free` zero-leak verifier, and `128 MiB` heap high-water
 * instance recycling guard.
 *
 * @module src/worker/wasm-bridge
 */

import {
  atOrFallback,
  findCorrelationForSourceLine,
  type AsmTargetId,
  type CompileArtifact,
  type CompilerDiagnostic,
  type DebugSnapshot,
  type DebugStackFrame,
  type DebugStopReason,
  type DebugVariable,
  type DiagnosticSeverity,
  type ExecutionResult,
  type LanguageId,
  type LineCorrelation,
  type LineRange,
} from "../domain.ts";
import { err, extractCaughtMessage, ok, type Result } from "../errors.ts";
import { decodeHexWasmBytes, executeGuestWasmSandbox } from "./guest-runner.ts";
import type {
  CompileRequest,
  CompilerBackendPort,
  DebugCommandRequest,
  RunRequest,
} from "./protocol.ts";

/** Canonical linear-memory ABI protocol version expected from sibling compiler WASM modules. */
export const PASSGLASS_WASM_ABI_VERSION = 1;

/** Default guest linear-memory ceiling (`128 MiB` = `134,217,728` bytes) triggering clean re-instantiation. */
export const MAX_GUEST_LINEAR_MEMORY_BYTES = 134_217_728;

/** Strongly-typed export table contract for a `passglass_*`-compliant compiler `.wasm` module. */
export interface PassglassWasmExports {
  /** Linear memory shared between host TypeScript and guest Rust compiler. */
  readonly memory: WebAssembly.Memory;
  /**
   * Returns the active `PASSGLASS_WASM_ABI_VERSION` (`1`).
   *
   * @returns Protocol version integer (`1`).
   */
  passglass_abi_version(): number;
  /**
   * Allocates `len` bytes in guest linear memory, returning byte offset (`0` on OOM).
   *
   * @param len - Number of UTF-8 input bytes to allocate.
   * @returns Non-zero linear-memory byte offset, or `0` on allocation failure.
   */
  passglass_alloc(len: number): number;
  /**
   * Releases a previously allocated `[ptr, len)` guest input buffer.
   *
   * @param ptr - Linear-memory byte offset returned by `passglass_alloc`.
   * @param len - Byte length of the allocated region.
   */
  passglass_free(ptr: number, len: number): void;
  /**
   * Compiles UTF-8 JSON request at `[ptr, len)`, returning `0` status or byte length.
   *
   * @param ptr - Linear-memory byte offset of the JSON request.
   * @param len - Byte length of the JSON request.
   * @returns Status code (`0` on success, or response byte length in `olang`).
   */
  passglass_compile_json(ptr: number, len: number): number;
  /**
   * Executes UTF-8 JSON run request at `[ptr, len)`, returning `0` status or byte length.
   *
   * @param ptr - Linear-memory byte offset of the JSON request.
   * @param len - Byte length of the JSON request.
   * @returns Status code (`0` on success, or response byte length in `olang`).
   */
  passglass_run_json(ptr: number, len: number): number;
  /**
   * Executes UTF-8 JSON debug request at `[ptr, len)`, returning `0` status or byte length.
   *
   * @param ptr - Linear-memory byte offset of the JSON request.
   * @param len - Byte length of the JSON request.
   * @returns Status code (`0` on success, or response byte length in `olang`).
   */
  passglass_debug_json(ptr: number, len: number): number;
  /**
   * Returns linear-memory byte offset of the last UTF-8 JSON response buffer.
   *
   * @returns Byte offset inside `memory.buffer`.
   */
  passglass_result_ptr(): number;
  /**
   * Returns byte length of the last UTF-8 JSON response buffer.
   *
   * @returns Response byte length.
   */
  passglass_result_len(): number;
}

/** Optional lifecycle and memory-guard hooks for {@link WasmLinearMemoryBridge}. */
export interface WasmBridgeOptions {
  /** Maximum guest linear-memory size in bytes before automatic instance reset (`128 MiB` default). */
  readonly maxLinearMemoryBytes?: number;
  /** Callback producing a fresh `PassglassWasmExports` instance when memory exceeds `maxLinearMemoryBytes`. */
  readonly reinstantiateFn?: () => Promise<Result<PassglassWasmExports>>;
}

/**
 * Checks whether an instantiated `WebAssembly.Exports` record satisfies {@link PassglassWasmExports}.
 *
 * @param exportsObj - Raw `instance.exports` object.
 * @returns `true` if every required `passglass_*` export and `memory` is present.
 */
export function isPassglassWasmExports(
  exportsObj: WebAssembly.Exports,
): exportsObj is WebAssembly.Exports & PassglassWasmExports {
  return (
    exportsObj["memory"] instanceof WebAssembly.Memory &&
    typeof exportsObj["passglass_abi_version"] === "function" &&
    typeof exportsObj["passglass_alloc"] === "function" &&
    typeof exportsObj["passglass_free"] === "function" &&
    typeof exportsObj["passglass_compile_json"] === "function" &&
    typeof exportsObj["passglass_run_json"] === "function" &&
    typeof exportsObj["passglass_debug_json"] === "function" &&
    typeof exportsObj["passglass_result_ptr"] === "function" &&
    typeof exportsObj["passglass_result_len"] === "function"
  );
}

/**
 * Instantiates a compiler `.wasm` binary buffer and verifies its `passglass_*` ABI handshake.
 *
 * @param language - Target compiler language tag for diagnostics.
 * @param wasmBytes - Raw `.wasm` module bytes.
 * @returns `Ok(PassglassWasmExports)` or `Err(WasmLoadFailed | WasmAbiFault)`.
 */
export async function instantiatePassglassWasm(
  language: LanguageId,
  wasmBytes: BufferSource,
): Promise<Result<PassglassWasmExports>> {
  let instantiated: WebAssembly.WebAssemblyInstantiatedSource;
  try {
    instantiated = await WebAssembly.instantiate(wasmBytes, {});
  } catch (caught: unknown) {
    return err({ kind: "WasmLoadFailed", language, detail: extractCaughtMessage(caught) });
  }

  const rawExports = instantiated.instance.exports;
  if (!isPassglassWasmExports(rawExports)) {
    return err({
      kind: "WasmAbiFault",
      language,
      detail: "WASM module is missing required passglass_* linear-memory exports.",
    });
  }

  const version = rawExports.passglass_abi_version();
  if (version !== PASSGLASS_WASM_ABI_VERSION) {
    return err({
      kind: "WasmAbiFault",
      language,
      detail: `ABI version mismatch: expected ${PASSGLASS_WASM_ABI_VERSION}, received ${version}.`,
    });
  }

  return ok(rawExports);
}

/**
 * Executes a standalone guest `.wasm` program produced by one of the compilers,
 * capturing WASI Preview 1 (`wasi_snapshot_preview1`) and freestanding `env` stdio in memory.
 *
 * @param language - Target compiler language tag for diagnostics.
 * @param wasmBytes - Emitted guest `.wasm` binary bytes.
 * @returns `Ok(ExecutionResult)` or `Err(WasmAbiFault)`.
 */
export function executeStandaloneGuestWasm(
  language: LanguageId,
  wasmBytes: BufferSource,
): Promise<Result<ExecutionResult>> {
  return executeGuestWasmSandbox(wasmBytes, { language });
}

/**
 * Checks whether an unknown parsed JSON value is a non-null plain object record.
 *
 * @param val - Candidate unknown value.
 * @returns `true` when `val` is a plain object.
 */
function isObjectRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

/**
 * Safely reads a string property from a JSON object record, returning `fallback` if absent.
 *
 * @param rec - Plain JSON object record.
 * @param key - Property name to read.
 * @param fallback - Default string returned when `rec[key]` is not a string.
 * @returns String property value or `fallback`.
 */
function propStr(rec: Record<string, unknown>, key: string, fallback = ""): string {
  const val = rec[key];
  return typeof val === "string" ? val : fallback;
}

/**
 * Safely reads a truncated integer property from a JSON object record, returning `fallback` if absent.
 *
 * @param rec - Plain JSON object record.
 * @param key - Property name to read.
 * @param fallback - Default integer returned when `rec[key]` is not a finite number.
 * @returns Truncated integer property value or `fallback`.
 */
function propInt(rec: Record<string, unknown>, key: string, fallback: number): number {
  const val = rec[key];
  return typeof val === "number" && Number.isFinite(val) ? Math.trunc(val) : fallback;
}

/**
 * Safely reads an array property from a JSON object record, returning `[]` if absent.
 *
 * @param rec - Plain JSON object record.
 * @param key - Property name to read.
 * @returns Array property value or empty array.
 */
function propArr(rec: Record<string, unknown>, key: string): readonly unknown[] {
  const val = rec[key];
  return Array.isArray(val) ? val : [];
}

/**
 * Encodes a `Uint8Array` into a standard Base64 string (`executableWasmBase64`).
 *
 * @param bytes - Raw `.wasm` binary bytes.
 * @returns Base64-encoded ASCII string.
 */
function encodeBytesBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

/**
 * Parses a raw line-range representation (`[start, end]` tuple or `{ startLine, endLine }` object)
 * into a validated 1-based {@link LineRange}, or `[1, 1]` fallback when `null`/missing.
 *
 * @param raw - Untrusted JSON range value.
 * @returns Inclusive 1-based `[startLine, endLine]` tuple.
 */
function parseFlexibleRange(raw: unknown): LineRange {
  if (Array.isArray(raw) && typeof raw[0] === "number" && typeof raw[1] === "number") {
    const start = Math.max(1, Math.trunc(raw[0]));
    const end = Math.max(start, Math.trunc(raw[1]));
    return [start, end];
  }
  if (isObjectRecord(raw) && typeof raw["startLine"] === "number") {
    const start = Math.max(1, propInt(raw, "startLine", 1));
    const end = Math.max(start, propInt(raw, "endLine", start));
    return [start, end];
  }
  return [1, 1];
}

/**
 * Parses an array of line-correlation objects returned by `coblang`, `rook`, or `olang`
 * into normalized {@link LineCorrelation} entries for `asmTarget` and `useHighLevelMlir`.
 *
 * @param rawList - Raw JSON `lineCorrelations` or `lineMap` array.
 * @param asmTarget - Active assembly target (`"wat"`, `"x86_64"`, or `"aarch64"`).
 * @param useHighLevelMlir - When `true`, prefers `hlomlRange` over `mlirRange` when present.
 * @returns Ordered {@link LineCorrelation} array.
 */
function parseLineCorrelations(
  rawList: readonly unknown[],
  asmTarget: AsmTargetId,
  useHighLevelMlir: boolean,
): readonly LineCorrelation[] {
  const out: LineCorrelation[] = [];
  for (const item of rawList) {
    if (!isObjectRecord(item) || typeof item["sourceLine"] !== "number") {
      continue;
    }
    const sourceLine = Math.max(1, Math.trunc(item["sourceLine"]));
    const mlirRaw = useHighLevelMlir && item["hlomlRange"] != null ? item["hlomlRange"] : item["mlirRange"];
    const targetKey =
      asmTarget === "wat"
        ? "watRange"
        : asmTarget === "x86_64"
          ? "x86_64AsmRange"
          : "aarch64AsmRange";
    const asmRaw = item[targetKey] !== undefined ? item[targetKey] : item["asmRange"];
    out.push({
      sourceLine,
      mlirRange: parseFlexibleRange(mlirRaw),
      llvmRange: parseFlexibleRange(item["llvmRange"]),
      asmRange: parseFlexibleRange(asmRaw),
    });
  }
  out.sort((a, b) => a.sourceLine - b.sourceLine);
  return out;
}

/**
 * Normalizes a severity string from any compiler into {@link DiagnosticSeverity}.
 *
 * @param raw - Raw severity token (`"error"`, `"warning"`, `"hint"`, `"note"`, `"info"`).
 * @returns Normalized {@link DiagnosticSeverity}.
 */
function normalizeSeverity(raw: unknown): DiagnosticSeverity {
  if (raw === "warning") {
    return "warning";
  }
  if (raw === "info" || raw === "note" || raw === "hint") {
    return "info";
  }
  return "error";
}

/**
 * Normalizes compiler diagnostic arrays across `coblang`, `rook` (`lints` + error), and `olang`.
 *
 * @param rawDiags - Raw `diagnostics` or `lints` array from JSON.
 * @param defaultSeverity - Default severity when an item omits `"severity"` (e.g. `rook` lints).
 * @returns Normalized {@link CompilerDiagnostic} list.
 */
function parseCompilerDiagnostics(
  rawDiags: readonly unknown[],
  defaultSeverity: DiagnosticSeverity = "error",
): readonly CompilerDiagnostic[] {
  const out: CompilerDiagnostic[] = [];
  for (const item of rawDiags) {
    if (!isObjectRecord(item) || typeof item["message"] !== "string") {
      continue;
    }
    const line = Math.max(1, propInt(item, "line", 1));
    const colVal = propInt(item, "column", propInt(item, "col", 1));
    const column = Math.max(1, colVal);
    const endLine = Math.max(line, propInt(item, "endLine", line));
    const endColumn = Math.max(column, propInt(item, "endColumn", column + 1));
    const codeCandidate = propStr(item, "code", propStr(item, "rule", "WASM-DIAG"));
    const severity =
      item["severity"] !== undefined ? normalizeSeverity(item["severity"]) : defaultSeverity;
    out.push({
      severity,
      code: codeCandidate,
      message: item["message"],
      line,
      column,
      endLine,
      endColumn,
    });
  }
  return out;
}

/**
 * Detects active compiler optimization pass badges from emitted MLIR, LLVM IR, and ASM text.
 *
 * @param language - Compiler language identifier.
 * @param highMlir - High-level dialect MLIR text.
 * @param loweredMlir - Lowered MLIR text.
 * @param asm - Target assembly text.
 * @returns Deduplicated array of optimization pass badge labels.
 */
export function detectCompilerPassBadges(
  language: LanguageId,
  highMlir: string,
  loweredMlir: string,
  asm: string,
): readonly string[] {
  const badges: string[] = [];
  const combined = `${highMlir}\n${loweredMlir}\n${asm}`;
  if (language === "coblang") {
    if (/comp-3|bcd|decimal|i64|i128/i.test(combined)) {
      badges.push("FastDecimal Split-64");
    }
    if (/return_call|perform/i.test(combined)) {
      badges.push("PERFORM Promoted");
    }
    if (/pic|edit|display/i.test(combined)) {
      badges.push("Zero-Alloc PIC Edit");
    }
  } else if (language === "rook") {
    if (/vector|v128|f64x2|linalg|ymm|fmla/i.test(combined)) {
      badges.push("linalg Vector<4xf64> Fused");
    }
    if (/cow|retain|release|no_na/i.test(combined)) {
      badges.push("COW Refcount Elided");
    }
  } else {
    if (/effect|perform|continue|handler/i.test(combined)) {
      badges.push("hloml Local Effect Fused");
    }
    if (/return_call|musttail|tail/i.test(combined)) {
      badges.push("WASM return_call TCO");
    }
    if (/iarray|tuple|oml\./i.test(combined)) {
      badges.push("SROA Unboxed Values");
    }
  }
  return badges;
}

/**
 * Extracts expandable child preview tokens from an R vector (`c(1, 2, 3)`)
 * or OCaml list/array preview (`[1; 2; 3]` / `[: 10; 20 :]`).
 *
 * @param preview - Formatted variable value preview string.
 * @returns Up to `8` element strings when compound, or empty array for scalars.
 */
export function extractExpandableElements(preview: string): readonly string[] {
  const trimmed = preview.trim();
  const isRVec = trimmed.startsWith("c(") && trimmed.endsWith(")");
  const isBracketed = trimmed.startsWith("[") && trimmed.endsWith("]");
  if (!isRVec && !isBracketed) {
    return [];
  }
  const inner = isRVec ? trimmed.slice(2, -1) : trimmed.replace(/^\[:?|:?\]$/g, "");
  const parts = inner
    .split(/[;,]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return parts.length > 1 ? parts.slice(0, 8) : [];
}

/**
 * Formats an R variable type and dimension header (`double [1:4]`, `data.frame [3 x 2]`, `closure`).
 *
 * @param typeTag - R runtime type tag (`"double"`, `"integer"`, `"data.frame"`, `"closure"`, etc.).
 * @param length - Vector/list element count.
 * @param dims - Optional matrix/data.frame dimensions array.
 * @returns Concise R type header string.
 */
export function formatRookTypeHeader(typeTag: string, length: number, dims: unknown): string {
  if (Array.isArray(dims)) {
    const dimNums = dims.filter((d): d is number => typeof d === "number");
    if (dimNums.length >= 2) {
      return `${typeTag} [${dimNums.join(" x ")}]`;
    }
  }
  if (typeTag === "closure" || typeTag === "NULL") {
    return typeTag;
  }
  return length <= 1 ? `${typeTag} [1]` : `${typeTag} [1:${length}]`;
}

/**
 * Maps a raw stop-reason string from `coblang`, `rook`, or `olang` into {@link DebugStopReason}.
 *
 * @param raw - Raw stop reason or session state string.
 * @param isCompleted - Whether the debug session has terminated.
 * @returns Canonical {@link DebugStopReason}.
 */
export function mapStopReason(raw: unknown, isCompleted: boolean): DebugStopReason {
  if (isCompleted) {
    return "finished";
  }
  const lower = typeof raw === "string" ? raw.toLowerCase() : "";
  if (lower === "initial" || lower === "entry" || lower === "start") {
    return "entry";
  }
  if (lower.includes("breakpoint")) {
    return "breakpoint";
  }
  if (lower.includes("beginning") || lower === "at_start") {
    return "beginning_of_history";
  }
  if (lower.includes("exception") || lower.includes("error") || lower.includes("fault")) {
    return "runtime_error";
  }
  if (lower === "finished" || lower === "completed" || lower === "halted" || lower === "closed") {
    return "finished";
  }
  return "step";
}

/**
 * Extracts the first non-empty assembly instruction line inside `asmRange` from `asmText`.
 *
 * @param asmText - Full target assembly buffer.
 * @param asmRange - 1-based inclusive `[startLine, endLine]` range.
 * @returns Trimmed assembly instruction string (`"nop"` fallback when empty).
 */
export function lookupAsmInstructionAtRange(asmText: string, asmRange: LineRange): string {
  const lines = asmText.split("\n");
  for (let ln = asmRange[0]; ln <= asmRange[1]; ln += 1) {
    const candidate = atOrFallback(lines, ln - 1, "").trim();
    if (candidate.length > 0) {
      return candidate;
    }
  }
  return "nop";
}

/**
 * Hexagonal {@link CompilerBackendPort} adapter driving a live `passglass_*` `.wasm` instance
 * with zero-leak `passglass_alloc`/`passglass_free` tracking, `128 MiB` heap recycling, and
 * stateful `DebugSessionId` management across `coblang`, `rook`, and `olang`.
 */
export class WasmLinearMemoryBridge implements CompilerBackendPort {
  /** Target compiler language owned by this WASM instance. */
  private readonly language: LanguageId;

  /** Guest linear-memory byte threshold triggering clean instance reset. */
  private readonly maxLinearMemoryBytes: number;

  /** Optional factory re-instantiating the WASM module from a cached `WebAssembly.Module`. */
  private readonly reinstantiateFn: (() => Promise<Result<PassglassWasmExports>>) | null;

  /** Verified linear-memory exports from the active compiler `.wasm` instance. */
  private exportsTable: PassglassWasmExports;

  /** Live count of currently allocated `passglass_alloc` buffers (`0` at rest). */
  private activeAllocations = 0;

  /** Maximum observed `memory.buffer.byteLength` across the bridge's lifetime. */
  private heapHighWaterBytes: number;

  /** Count of automatic instance resets performed after exceeding `maxLinearMemoryBytes`. */
  private resetCount = 0;

  /** Active stateful guest debugger session handle (`null` when no debug session is open). */
  private activeSessionId: number | null = null;

  /** Cached assembly text from the latest compile for instruction-pointer (`IP →`) display. */
  private lastCompiledAsm = "";

  /** Cached line-correlation map from the latest compile for fallback debugger lookups. */
  private lastLineMap: readonly LineCorrelation[] = [];

  /** High-water step count observed during the active debug session for history progress display. */
  private maxObservedStepIndex = 1;

  /**
   * Constructs a bridge bound to an instantiated `PassglassWasmExports` table.
   *
   * @param language - Compiler language identifier.
   * @param exportsTable - Verified `passglass_*` export functions and linear memory.
   * @param options - Optional `128 MiB` heap cap and cached-module re-instantiation hook.
   */
  public constructor(
    language: LanguageId,
    exportsTable: PassglassWasmExports,
    options: WasmBridgeOptions = {},
  ) {
    this.language = language;
    this.exportsTable = exportsTable;
    this.maxLinearMemoryBytes = options.maxLinearMemoryBytes ?? MAX_GUEST_LINEAR_MEMORY_BYTES;
    this.reinstantiateFn = options.reinstantiateFn ?? null;
    this.heapHighWaterBytes = exportsTable.memory.buffer.byteLength;
  }

  /**
   * Returns the current number of unfreed `passglass_alloc` buffers (`0` guarantees zero leaks).
   *
   * @returns Count of currently allocated guest request buffers.
   */
  public getActiveAllocations(): number {
    return this.activeAllocations;
  }

  /**
   * Returns the peak guest linear-memory size (`memory.buffer.byteLength`) observed in bytes.
   *
   * @returns High-water guest linear-memory byte size.
   */
  public getHeapHighWaterBytes(): number {
    return this.heapHighWaterBytes;
  }

  /**
   * Returns how many times the WASM instance was recycled due to exceeding `maxLinearMemoryBytes`.
   *
   * @returns Instance reset count.
   */
  public getResetCount(): number {
    return this.resetCount;
  }

  /**
   * Returns the active stateful WASM debugger `sessionId`, or `null` when idle.
   *
   * @returns Numeric guest session handle or `null`.
   */
  public getActiveSessionId(): number | null {
    return this.activeSessionId;
  }

  /**
   * Invokes `passglass_compile_json` across WASM linear memory and normalizes per-language IR artifacts.
   *
   * @param request - Compilation parameters.
   * @returns `Ok(CompileArtifact)` or `Err(WasmAbiFault)`.
   */
  public async compile(request: CompileRequest): Promise<Result<CompileArtifact>> {
    await this.recycleInstanceIfOverMemoryCap();
    const startMs = performance.now();
    const wirePayload = this.buildCompileWirePayload(request);
    const rawRes = this.invokeJsonAbi("compile", wirePayload);
    if (!rawRes.ok) {
      return rawRes;
    }

    const durationMs = Math.max(0.1, performance.now() - startMs);
    const normalized = this.normalizeCompileResponse(request, rawRes.value, durationMs);
    if (normalized.ok && normalized.value.ok) {
      this.lastCompiledAsm = normalized.value.asm;
      this.lastLineMap = normalized.value.lineMap;
    }
    return normalized;
  }

  /**
   * Invokes `passglass_run_json` across WASM linear memory and normalizes execution results.
   *
   * @param request - Execution parameters.
   * @returns `Ok(ExecutionResult)` or `Err(WasmAbiFault)`.
   */
  public async run(request: RunRequest): Promise<Result<ExecutionResult>> {
    await this.recycleInstanceIfOverMemoryCap();
    const startMs = performance.now();
    const wirePayload = this.buildRunWirePayload(request);
    const rawRes = this.invokeJsonAbi("run", wirePayload);
    if (!rawRes.ok) {
      return rawRes;
    }

    const durationMs = Math.max(0.1, performance.now() - startMs);
    return this.normalizeRunResponse(rawRes.value, durationMs);
  }

  /**
   * Invokes `passglass_debug_json` across WASM linear memory, maintaining stateful
   * `sessionId` handles across `start`, `step_*`, `continue`, `sync_breakpoints`, and `stop`.
   *
   * @param request - Debug transport command and breakpoints.
   * @returns `Ok(DebugSnapshot)` or `Err(WasmAbiFault | DebuggerSessionInactive)`.
   */
  public async debugCommand(request: DebugCommandRequest): Promise<Result<DebugSnapshot>> {
    if (request.action === "start") {
      this.closeExistingGuestSessionBestEffort();
      await this.recycleInstanceIfOverMemoryCap();
      if (this.lastCompiledAsm.length === 0) {
        await this.compile({
          language: request.language,
          standard: request.standard,
          asmTarget: request.asmTarget,
          optLevel: request.optLevel,
          code: request.code,
        });
      }
      this.maxObservedStepIndex = 1;
    } else if (request.action === "stop" && this.activeSessionId !== null) {
      this.closeExistingGuestSessionBestEffort();
      const lastCorr = atOrFallback(this.lastLineMap, 0, {
        sourceLine: 1,
        mlirRange: [1, 1],
        llvmRange: [1, 1],
        asmRange: [1, 1],
      });
      return ok({
        active: false,
        stopReason: "finished",
        stepIndex: 0,
        totalSteps: this.maxObservedStepIndex,
        correlation: lastCorr,
        activeAsmInstruction: lookupAsmInstructionAtRange(this.lastCompiledAsm, lastCorr.asmRange),
        variables: [],
        callStack: [],
        stdoutSoFar: "",
      });
    }

    const wirePayload = this.buildDebugWirePayload(request);
    const rawRes = this.invokeJsonAbi("debug", wirePayload);
    if (!rawRes.ok) {
      return rawRes;
    }

    return this.normalizeDebugResponse(request, rawRes.value);
  }

  /**
   * Recycles the WASM instance from the cached `WebAssembly.Module` when no debug session is
   * active and guest linear memory has grown past `this.maxLinearMemoryBytes` (`128 MiB`).
   */
  private async recycleInstanceIfOverMemoryCap(): Promise<void> {
    const currentBytes = this.exportsTable.memory.buffer.byteLength;
    this.heapHighWaterBytes = Math.max(this.heapHighWaterBytes, currentBytes);
    if (
      currentBytes > this.maxLinearMemoryBytes &&
      this.activeSessionId === null &&
      this.reinstantiateFn !== null
    ) {
      const fresh = await this.reinstantiateFn();
      if (fresh.ok) {
        this.exportsTable = fresh.value;
        this.resetCount += 1;
      }
    }
  }

  /**
   * Best-effort cleanup of an active guest debugger session (`close` in `coblang`, `dispose` in `rook`).
   */
  private closeExistingGuestSessionBestEffort(): void {
    const sid = this.activeSessionId;
    this.activeSessionId = null;
    if (sid === null) {
      return;
    }
    if (this.language === "coblang") {
      this.invokeJsonAbi("debug", { action: "close", sessionId: sid });
    } else if (this.language === "rook") {
      this.invokeJsonAbi("debug", { command: "dispose", sessionId: sid });
    }
  }

  /**
   * Builds the per-compiler JSON request payload for `passglass_compile_json`.
   *
   * @param request - Unified {@link CompileRequest}.
   * @returns Compiler-specific JSON request record.
   */
  private buildCompileWirePayload(request: CompileRequest): Record<string, unknown> {
    if (this.language === "coblang") {
      return {
        source: request.code,
        filename: "showcase.cob",
        dialect: request.standard,
        optLevel: request.optLevel,
        asmTarget: request.asmTarget,
      };
    }
    if (this.language === "rook") {
      return {
        source: request.code,
        filename: "showcase.R",
        std: request.standard,
        optLevel: request.optLevel,
      };
    }
    return {
      source: request.code,
      filename: "main.ml",
      standard: request.standard,
      target: request.asmTarget,
    };
  }

  /**
   * Builds the per-compiler JSON request payload for `passglass_run_json`.
   *
   * @param request - Unified {@link RunRequest}.
   * @returns Compiler-specific JSON request record.
   */
  private buildRunWirePayload(request: RunRequest): Record<string, unknown> {
    if (this.language === "coblang") {
      return {
        source: request.code,
        filename: "showcase.cob",
        dialect: request.standard,
        optLevel: request.optLevel,
      };
    }
    if (this.language === "rook") {
      return {
        source: request.code,
        filename: "showcase.R",
        std: request.standard,
      };
    }
    return {
      source: request.code,
      filename: "main.ml",
      standard: request.standard,
    };
  }

  /**
   * Builds the per-compiler JSON request payload for `passglass_debug_json`.
   *
   * @param request - Unified {@link DebugCommandRequest}.
   * @returns Compiler-specific JSON request record.
   */
  private buildDebugWirePayload(request: DebugCommandRequest): Record<string, unknown> {
    const sid = this.activeSessionId ?? 0;
    if (this.language === "coblang") {
      if (request.action === "start") {
        return {
          action: "start",
          source: request.code,
          filename: "showcase.cob",
          dialect: request.standard,
          optLevel: request.optLevel,
          asmTarget: request.asmTarget,
          lineBreakpoints: request.breakpoints,
        };
      }
      return {
        action: request.action === "stop" ? "close" : request.action,
        sessionId: sid,
        lineBreakpoints: request.breakpoints,
      };
    }

    if (this.language === "rook") {
      if (request.action === "start") {
        return {
          command: "start",
          source: request.code,
          filename: "showcase.R",
          std: request.standard,
          optLevel: request.optLevel,
          breakpoints: request.breakpoints,
        };
      }
      return {
        command: request.action === "stop" ? "dispose" : request.action,
        sessionId: sid,
        breakpoints: request.breakpoints,
      };
    }

    if (request.action === "start") {
      return {
        command: "start",
        source: request.code,
        filename: "main.ml",
        standard: request.standard,
        target: request.asmTarget,
        breakpoints: request.breakpoints,
        startMode:
          request.breakpoints.length > 0 ? "run_to_first_breakpoint" : "pause_at_entry",
      };
    }
    return {
      command: request.action === "stop" ? "continue" : request.action,
      sessionId: sid,
      breakpoints: request.breakpoints,
    };
  }

  /**
   * Normalizes raw JSON returned by `passglass_compile_json` across `coblang`, `rook`, `olang`,
   * and generic mock test schemas into a strongly-typed {@link CompileArtifact}.
   *
   * @param request - Original compilation request.
   * @param val - Parsed JSON object returned by WASM.
   * @param elapsedMs - Measured wall-clock compilation latency in milliseconds.
   * @returns `Ok(CompileArtifact)` or `Err(WasmAbiFault)`.
   */
  private normalizeCompileResponse(
    request: CompileRequest,
    val: unknown,
    elapsedMs: number,
  ): Result<CompileArtifact> {
    if (!isObjectRecord(val)) {
      return err({
        kind: "WasmAbiFault",
        language: this.language,
        detail: "Malformed CompileArtifact JSON returned by WASM module.",
      });
    }

    // 1. `olang-frontend-wasm` (`status: "ok" | "error"`, `hlomlMlir`, `omlMlir`, `selectedAsm`, `wasmHex`)
    if (
      (val["status"] === "ok" || val["status"] === "error") &&
      typeof val["hlomlMlir"] === "string" &&
      typeof val["omlMlir"] === "string"
    ) {
      const highMlir = val["hlomlMlir"];
      const loweredMlir = val["omlMlir"];
      const asm = propStr(val, "selectedAsm");
      const rawHex = propStr(val, "wasmHex");
      const decodedHex = rawHex.length > 0 ? decodeHexWasmBytes(rawHex) : null;
      const wasmB64 = decodedHex?.ok === true ? encodeBytesBase64(decodedHex.value) : null;
      const corrs = propArr(val, "lineCorrelations");
      return ok({
        ok: val["status"] === "ok",
        language: request.language,
        standard: request.standard,
        asmTarget: request.asmTarget,
        optLevel: request.optLevel,
        diagnostics: parseCompilerDiagnostics(propArr(val, "diagnostics")),
        mlir: loweredMlir,
        highLevelMlir: highMlir,
        loweredMlir,
        highLevelLineMap: parseLineCorrelations(corrs, request.asmTarget, true),
        passBadges: detectCompilerPassBadges("olang", highMlir, loweredMlir, asm),
        llvmIr: propStr(val, "llvmIr"),
        asm,
        executableWasmBase64: wasmB64,
        lineMap: parseLineCorrelations(corrs, request.asmTarget, false),
        compileDurationMs: elapsedMs,
        backendMode: "wasm",
      });
    }

    // 2. `rook-wasm` (`ok: true`, `hlrir`, `rir`, `mlir`, `llvmIr`, `wat`, `x86_64Asm`, `aarch64Asm`)
    if (val["ok"] === true && typeof val["hlrir"] === "string" && typeof val["rir"] === "string") {
      const highMlir = `// === Stage 1: HLRIR ===\n${val["hlrir"]}\n\n// === Stage 2: Bufferized RIR ===\n${val["rir"]}`;
      const loweredMlir = propStr(val, "mlir");
      const wat = propStr(val, "wat");
      const asm =
        request.asmTarget === "wat"
          ? wat
          : request.asmTarget === "x86_64"
            ? propStr(val, "x86_64Asm", wat)
            : propStr(val, "aarch64Asm", wat);
      return ok({
        ok: true,
        language: request.language,
        standard: request.standard,
        asmTarget: request.asmTarget,
        optLevel: request.optLevel,
        diagnostics: parseCompilerDiagnostics(propArr(val, "lints"), "warning"),
        mlir: loweredMlir,
        highLevelMlir: highMlir,
        loweredMlir,
        passBadges: detectCompilerPassBadges("rook", highMlir, loweredMlir, asm),
        llvmIr: propStr(val, "llvmIr"),
        asm,
        executableWasmBase64: null,
        lineMap: parseLineCorrelations(propArr(val, "lineCorrelations"), request.asmTarget, false),
        compileDurationMs: elapsedMs,
        backendMode: "wasm",
      });
    }

    // 3. `coblang-wasm` or `rook-wasm` compile diagnostic error (`{ ok: false, diagnostics | message }`)
    if (
      val["ok"] === false &&
      (Array.isArray(val["diagnostics"]) || typeof val["message"] === "string")
    ) {
      let diagnostics = parseCompilerDiagnostics(propArr(val, "diagnostics"));
      if (diagnostics.length === 0) {
        const line = Math.max(1, propInt(val, "line", 1));
        const col = Math.max(1, propInt(val, "col", 1));
        diagnostics = [
          {
            severity: "error",
            code: propStr(val, "diagnosticCode", "COMPILE-ERR"),
            message: propStr(val, "message", propStr(val, "error", "Compilation failed.")),
            line,
            column: col,
            endLine: line,
            endColumn: col + 1,
          },
        ];
      }
      return ok({
        ok: false,
        language: request.language,
        standard: request.standard,
        asmTarget: request.asmTarget,
        optLevel: request.optLevel,
        diagnostics,
        mlir: "// Compilation halted due to compiler diagnostics; inspect Diagnostics tab.",
        llvmIr: "; Compilation halted due to compiler diagnostics.",
        asm: ";; Compilation halted due to compiler diagnostics.",
        executableWasmBase64: null,
        lineMap: [],
        compileDurationMs: elapsedMs,
        backendMode: "wasm",
      });
    }

    // 4. `coblang-wasm` success (`lineCorrelations`) or canonical `CompileArtifact` JSON (`lineMap`)
    const rawCorrelations = Array.isArray(val["lineCorrelations"])
      ? val["lineCorrelations"]
      : val["lineMap"];
    if (
      typeof val["ok"] !== "boolean" ||
      typeof val["mlir"] !== "string" ||
      typeof val["llvmIr"] !== "string" ||
      typeof val["asm"] !== "string" ||
      !Array.isArray(val["diagnostics"]) ||
      !Array.isArray(rawCorrelations)
    ) {
      return err({
        kind: "WasmAbiFault",
        language: this.language,
        detail: "Malformed CompileArtifact JSON returned by WASM module.",
      });
    }

    const mlir = val["mlir"];
    const highMlir =
      this.language === "coblang" ? `// Stage 1: High-Level cobol.* Dialect IR\n${mlir}` : mlir;
    const rawB64 = propStr(val, "executableWasmBase64");

    return ok({
      ok: val["ok"],
      language: request.language,
      standard: request.standard,
      asmTarget: request.asmTarget,
      optLevel: request.optLevel,
      diagnostics: parseCompilerDiagnostics(val["diagnostics"]),
      mlir,
      highLevelMlir: highMlir,
      loweredMlir: mlir,
      passBadges: detectCompilerPassBadges(this.language, highMlir, mlir, val["asm"]),
      llvmIr: val["llvmIr"],
      asm: val["asm"],
      executableWasmBase64: rawB64.length > 0 ? rawB64 : null,
      lineMap: parseLineCorrelations(rawCorrelations, request.asmTarget, false),
      compileDurationMs:
        typeof val["compileDurationMs"] === "number" ? val["compileDurationMs"] : elapsedMs,
      backendMode: "wasm",
    });
  }

  /**
   * Normalizes raw JSON returned by `passglass_run_json` across `coblang`, `rook`, `olang`,
   * and canonical mock schemas into an {@link ExecutionResult}.
   *
   * @param val - Parsed JSON object returned by WASM.
   * @param elapsedMs - Measured wall-clock execution duration in milliseconds.
   * @returns `Ok(ExecutionResult)` or `Err(WasmAbiFault)`.
   */
  private normalizeRunResponse(val: unknown, elapsedMs: number): Result<ExecutionResult> {
    if (!isObjectRecord(val)) {
      return err({
        kind: "WasmAbiFault",
        language: this.language,
        detail: "Malformed ExecutionResult JSON returned by WASM module.",
      });
    }

    // 1. `olang-frontend-wasm` (`status: "ok" | "error"`, `stdout`, `stderr`, `diagnostics`)
    if (
      (val["status"] === "ok" || val["status"] === "error") &&
      typeof val["stdout"] === "string" &&
      typeof val["stderr"] === "string"
    ) {
      const okFlag = val["status"] === "ok";
      const diags = parseCompilerDiagnostics(propArr(val, "diagnostics"));
      const diagText = diags.map((d) => `L${d.line}: ${d.message}`).join("\n");
      const stderrText = val["stderr"].length > 0 ? val["stderr"] : okFlag ? "" : diagText;
      return ok({
        ok: okFlag,
        exitCode: okFlag ? 0 : 1,
        stdout: val["stdout"],
        stderr: stderrText,
        durationMs: elapsedMs,
      });
    }

    // 2. `coblang-wasm` (`ok: true, returnCode, stdout, stderr`)
    if (val["ok"] === true && typeof val["returnCode"] === "number") {
      const exitCode = Math.trunc(val["returnCode"]);
      return ok({
        ok: exitCode === 0,
        exitCode,
        stdout: propStr(val, "stdout"),
        stderr: propStr(val, "stderr"),
        durationMs: elapsedMs,
      });
    }

    // 3. `rook-wasm` (`ok: true, statusCode: 0, stdout, value, fuelExhausted`)
    if (val["ok"] === true && typeof val["fuelExhausted"] === "boolean") {
      const exhausted = val["fuelExhausted"];
      const rawStdout = propStr(val, "stdout");
      const lastVal = propStr(val, "value", "NULL");
      const stdout = rawStdout.length > 0 || lastVal === "NULL" ? rawStdout : `${lastVal}\n`;
      return ok({
        ok: !exhausted,
        exitCode: exhausted ? 1 : 0,
        stdout,
        stderr: exhausted ? "R execution step fuel exhausted." : "",
        durationMs: elapsedMs,
      });
    }

    // 4. `coblang-wasm` or `rook-wasm` structured error (`{ ok: false, error | message | rendered }`)
    if (
      val["ok"] === false &&
      (typeof val["error"] === "string" || typeof val["message"] === "string")
    ) {
      const rendered = propStr(val, "rendered");
      const stderrText =
        rendered.length > 0 ? rendered : propStr(val, "message", propStr(val, "error"));
      return ok({
        ok: false,
        exitCode: Math.max(1, propInt(val, "statusCode", 1)),
        stdout: propStr(val, "stdout"),
        stderr: stderrText,
        durationMs: elapsedMs,
      });
    }

    // 5. Canonical `ExecutionResult` JSON
    if (
      typeof val["ok"] !== "boolean" ||
      typeof val["exitCode"] !== "number" ||
      typeof val["stdout"] !== "string" ||
      typeof val["stderr"] !== "string"
    ) {
      return err({
        kind: "WasmAbiFault",
        language: this.language,
        detail: "Malformed ExecutionResult JSON returned by WASM module.",
      });
    }
    return ok({
      ok: val["ok"],
      exitCode: val["exitCode"],
      stdout: val["stdout"],
      stderr: val["stderr"],
      durationMs: typeof val["durationMs"] === "number" ? val["durationMs"] : elapsedMs,
    });
  }

  /**
   * Normalizes raw JSON returned by `passglass_debug_json` across `coblang`, `rook`, `olang`,
   * and canonical mock schemas into a rich {@link DebugSnapshot}.
   *
   * @param request - Original debug command request.
   * @param val - Parsed JSON object returned by WASM.
   * @returns `Ok(DebugSnapshot)` or `Err(WasmAbiFault)`.
   */
  private normalizeDebugResponse(
    request: DebugCommandRequest,
    val: unknown,
  ): Result<DebugSnapshot> {
    if (!isObjectRecord(val)) {
      return err({
        kind: "WasmAbiFault",
        language: this.language,
        detail: "Malformed DebugSnapshot JSON returned by WASM module.",
      });
    }

    // 1. `olang-frontend-wasm` (`status: "ok" | "error"`, `sessionId`, `stopReason`, `stepCount`)
    if (
      (val["status"] === "ok" || val["status"] === "error") &&
      typeof val["sessionId"] === "number" &&
      typeof val["stopReason"] === "string"
    ) {
      if (val["status"] === "error") {
        this.activeSessionId = null;
        return ok({
          active: false,
          stopReason: "runtime_error",
          stepIndex: 0,
          totalSteps: 1,
          correlation: { sourceLine: 1, mlirRange: [1, 1], llvmRange: [1, 1], asmRange: [1, 1] },
          activeAsmInstruction: ";; fix OCaml diagnostics before starting debugger",
          variables: [],
          callStack: [],
          stdoutSoFar: propStr(val, "stdout"),
        });
      }
      const stopTag = val["stopReason"];
      const isDone = stopTag === "finished" || stopTag === "uncaught_exception";
      this.activeSessionId = isDone ? null : val["sessionId"];
      const stepIdx = Math.max(0, propInt(val, "stepCount", 0));
      this.maxObservedStepIndex = Math.max(this.maxObservedStepIndex, stepIdx + 1);
      const curLine = Math.max(1, propInt(val, "currentLine", 1));
      const correlation = this.resolveSnapshotCorrelation(
        val["correlation"],
        curLine,
        request.asmTarget,
      );

      const variables: DebugVariable[] = [];
      for (const rawVar of propArr(val, "variables")) {
        if (isObjectRecord(rawVar) && typeof rawVar["name"] === "string") {
          const scope = rawVar["scope"] === "local" ? "local" : "global";
          const varVal = propStr(rawVar, "value");
          const elements = extractExpandableElements(varVal);
          variables.push({
            name: rawVar["name"],
            typeLabel: propStr(rawVar, "ocamlType", "'a"),
            value: varVal,
            badge: scope,
            storageDetail: `${scope} · step ${stepIdx}`,
            ...(elements.length > 0 ? { elements } : {}),
          });
        }
      }

      const callStack: DebugStackFrame[] = [];
      for (const [idx, frame] of propArr(val, "callStack").entries()) {
        if (isObjectRecord(frame) && typeof frame["funcName"] === "string") {
          const unit = propStr(frame, "unitName");
          const prefix = unit.length > 0 ? `${unit}.` : "";
          callStack.push({
            index: idx,
            functionName: `${prefix}${frame["funcName"]}`,
            sourceLine: Math.max(1, propInt(frame, "line", 1)),
            asmLocation: `${request.asmTarget}:L${correlation.asmRange[0]} (bc pc=${propInt(frame, "pc", 0)})`,
          });
        }
      }

      return ok({
        active: !isDone,
        stopReason: mapStopReason(stopTag, false),
        stepIndex: stepIdx,
        totalSteps: this.maxObservedStepIndex,
        correlation,
        activeAsmInstruction: lookupAsmInstructionAtRange(
          this.lastCompiledAsm,
          correlation.asmRange,
        ),
        variables,
        callStack,
        stdoutSoFar: propStr(val, "stdout"),
      });
    }

    // 2. `coblang-wasm` (`ok: true`, `sessionId`, `halted`, `watches`)
    if (
      val["ok"] === true &&
      typeof val["sessionId"] === "number" &&
      typeof val["halted"] === "boolean"
    ) {
      const halted = val["halted"];
      this.activeSessionId = halted ? null : val["sessionId"];
      const stepIdx = Math.max(0, propInt(val, "statementSteps", propInt(val, "stepCount", 0)));
      this.maxObservedStepIndex = Math.max(this.maxObservedStepIndex, stepIdx + 1);
      const curLine = Math.max(1, propInt(val, "currentLine", 1));
      const correlation = this.resolveSnapshotCorrelation(
        val["activeCorrelation"],
        curLine,
        request.asmTarget,
      );

      const variables: DebugVariable[] = [];
      for (const rawWatch of propArr(val, "watches")) {
        if (isObjectRecord(rawWatch) && typeof rawWatch["name"] === "string") {
          const numVal = rawWatch["numericValue"];
          const rawHex = propStr(rawWatch, "rawHex");
          const byteSize = propInt(rawWatch, "byteSize", 0);
          variables.push({
            name: rawWatch["name"],
            typeLabel: propStr(rawWatch, "picAndUsage", "GROUP"),
            value: propStr(rawWatch, "displayValue"),
            depth: Math.max(0, propInt(rawWatch, "depth", 0)),
            levelNumber: propInt(rawWatch, "level", 1),
            ...(typeof numVal === "string" ? { numericValue: numVal } : {}),
            ...(rawHex.length > 0 ? { rawHex } : {}),
            storageDetail: rawHex.length > 0 ? `0x${rawHex} (${byteSize}B)` : `${byteSize}B`,
          });
        }
      }

      const callStack: DebugStackFrame[] = [];
      for (const [idx, frame] of propArr(val, "callStack").entries()) {
        if (isObjectRecord(frame) && typeof frame["paragraph"] === "string") {
          const thruRaw = propStr(frame, "thruParagraph");
          const thru =
            thruRaw.length > 0 && thruRaw !== frame["paragraph"] ? ` THRU ${thruRaw}` : "";
          callStack.push({
            index: idx,
            functionName: `${frame["paragraph"]}${thru}`,
            sourceLine: Math.max(1, propInt(frame, "targetLine", curLine)),
            asmLocation: `${request.asmTarget}:L${correlation.asmRange[0]}`,
          });
        }
      }
      const curPara = propStr(val, "currentParagraph");
      if (callStack.length === 0 && curPara.length > 0) {
        callStack.push({
          index: 0,
          functionName: curPara,
          sourceLine: correlation.sourceLine,
          asmLocation: `${request.asmTarget}:L${correlation.asmRange[0]}`,
        });
      }

      return ok({
        active: !halted,
        stopReason: mapStopReason(val["stopReason"], halted),
        stepIndex: stepIdx,
        totalSteps: this.maxObservedStepIndex,
        correlation,
        activeAsmInstruction: lookupAsmInstructionAtRange(
          this.lastCompiledAsm,
          correlation.asmRange,
        ),
        variables,
        callStack,
        stdoutSoFar: propStr(val, "stdout"),
      });
    }

    // 3. `rook-wasm` (`ok: true`, `sessionId`, `completed`, `stepOrdinal`)
    if (
      val["ok"] === true &&
      typeof val["sessionId"] === "number" &&
      typeof val["completed"] === "boolean"
    ) {
      const completed = val["completed"] || val["state"] === "disposed";
      this.activeSessionId = completed ? null : val["sessionId"];
      const stepIdx = Math.max(0, propInt(val, "stepOrdinal", 0));
      this.maxObservedStepIndex = Math.max(this.maxObservedStepIndex, stepIdx + 1);
      const curLine = Math.max(1, propInt(val, "sourceLine", 1));
      const correlation = this.resolveSnapshotCorrelation(
        val["highlight"],
        curLine,
        request.asmTarget,
      );

      const variables: DebugVariable[] = [];
      const seenNames = new Set<string>();
      const appendBindings = (items: readonly unknown[], scopeTag: string): void => {
        for (const item of items) {
          if (
            isObjectRecord(item) &&
            typeof item["name"] === "string" &&
            !seenNames.has(item["name"])
          ) {
            seenNames.add(item["name"]);
            const cow = propStr(item, "cowSummary", scopeTag);
            const preview = propStr(item, "preview");
            const elements = extractExpandableElements(preview);
            variables.push({
              name: item["name"],
              typeLabel: formatRookTypeHeader(
                propStr(item, "typeTag", "any"),
                propInt(item, "length", 1),
                item["dims"],
              ),
              value: preview,
              badge: cow,
              storageDetail: cow,
              ...(elements.length > 0 ? { elements } : {}),
            });
          }
        }
      };
      appendBindings(propArr(val, "frameBindings"), "frame");
      appendBindings(propArr(val, "globalBindings"), ".GlobalEnv");

      const callStack: DebugStackFrame[] = [];
      for (const [idx, frame] of propArr(val, "callStack").entries()) {
        if (isObjectRecord(frame) && typeof frame["call"] === "string") {
          callStack.push({
            index: idx,
            functionName: frame["call"],
            sourceLine: Math.max(1, propInt(frame, "line", curLine)),
            asmLocation: `${request.asmTarget}:L${correlation.asmRange[0]}`,
          });
        }
      }
      if (callStack.length === 0) {
        callStack.push({
          index: 0,
          functionName: ".GlobalEnv",
          sourceLine: correlation.sourceLine,
          asmLocation: `${request.asmTarget}:L${correlation.asmRange[0]}`,
        });
      }

      const hitBp = request.breakpoints.includes(correlation.sourceLine);
      const stopReason: DebugStopReason = completed
        ? "finished"
        : stepIdx === 0 && request.action === "start" && !hitBp
          ? "entry"
          : hitBp
            ? "breakpoint"
            : "step";

      return ok({
        active: !completed,
        stopReason,
        stepIndex: stepIdx,
        totalSteps: this.maxObservedStepIndex,
        correlation,
        activeAsmInstruction: lookupAsmInstructionAtRange(
          this.lastCompiledAsm,
          correlation.asmRange,
        ),
        variables,
        callStack,
        stdoutSoFar: propStr(val, "stdoutTotal"),
      });
    }

    // 4. `coblang-wasm` or `rook-wasm` debug start/step error (`{ ok: false, error | message }`)
    if (
      val["ok"] === false &&
      (typeof val["error"] === "string" || typeof val["message"] === "string")
    ) {
      this.activeSessionId = null;
      return ok({
        active: false,
        stopReason: "runtime_error",
        stepIndex: 0,
        totalSteps: 1,
        correlation: { sourceLine: 1, mlirRange: [1, 1], llvmRange: [1, 1], asmRange: [1, 1] },
        activeAsmInstruction: ";; fix compilation or runtime errors before stepping",
        variables: [],
        callStack: [],
        stdoutSoFar: propStr(val, "stdout"),
      });
    }

    // 5. Canonical `DebugSnapshot` JSON
    if (
      typeof val["active"] !== "boolean" ||
      typeof val["stepIndex"] !== "number" ||
      typeof val["totalSteps"] !== "number" ||
      typeof val["stdoutSoFar"] !== "string"
    ) {
      return err({
        kind: "WasmAbiFault",
        language: this.language,
        detail: "Malformed DebugSnapshot JSON returned by WASM module.",
      });
    }
    return ok({
      active: val["active"],
      stopReason: "step",
      stepIndex: val["stepIndex"],
      totalSteps: val["totalSteps"],
      correlation: {
        sourceLine: 1,
        mlirRange: [1, 1],
        llvmRange: [1, 1],
        asmRange: [1, 1],
      },
      activeAsmInstruction: propStr(val, "activeAsmInstruction", "nop"),
      variables: [],
      callStack: [],
      stdoutSoFar: val["stdoutSoFar"],
    });
  }

  /**
   * Resolves a snapshot's active {@link LineCorrelation} from either an inline JSON object,
   * the cached `lastLineMap`, or a 1-based fallback record.
   *
   * @param rawCorr - Optional inline correlation object returned in the debug response.
   * @param currentLine - Paused 1-based source line number.
   * @param asmTarget - Active assembly target format.
   * @returns Resolved {@link LineCorrelation}.
   */
  private resolveSnapshotCorrelation(
    rawCorr: unknown,
    currentLine: number,
    asmTarget: AsmTargetId,
  ): LineCorrelation {
    const parsed = rawCorr != null ? parseLineCorrelations([rawCorr], asmTarget, false) : [];
    return (
      parsed[0] ??
      findCorrelationForSourceLine(this.lastLineMap, currentLine) ?? {
        sourceLine: currentLine,
        mlirRange: [1, 1],
        llvmRange: [1, 1],
        asmRange: [1, 1],
      }
    );
  }

  /**
   * Marshals a request object as UTF-8 into guest WASM memory, invokes the matching
   * entrypoint, guarantees `passglass_free` inside `try / finally`, verifies zero active
   * allocation leaks, and parses the UTF-8 JSON response slice.
   *
   * @param op - ABI operation selector (`"compile"`, `"run"`, or `"debug"`).
   * @param payload - Serializable request record.
   * @returns `Ok(unknown)` parsed JSON response or `Err(WasmAbiFault)`.
   */
  private invokeJsonAbi(
    op: "compile" | "run" | "debug",
    payload: Record<string, unknown>,
  ): Result<unknown> {
    const encoded = new TextEncoder().encode(JSON.stringify(payload));
    const byteLen = encoded.byteLength;
    let ptr = 0;

    try {
      ptr = this.exportsTable.passglass_alloc(byteLen);
      if (ptr === 0) {
        return err({
          kind: "WasmAbiFault",
          language: this.language,
          detail: `passglass_alloc(${byteLen}) returned null pointer (guest OOM).`,
        });
      }
      this.activeAllocations += 1;

      const inSlice = new Uint8Array(this.exportsTable.memory.buffer, ptr, byteLen);
      inSlice.set(encoded);

      const status =
        op === "compile"
          ? this.exportsTable.passglass_compile_json(ptr, byteLen)
          : op === "run"
            ? this.exportsTable.passglass_run_json(ptr, byteLen)
            : this.exportsTable.passglass_debug_json(ptr, byteLen);

      this.heapHighWaterBytes = Math.max(
        this.heapHighWaterBytes,
        this.exportsTable.memory.buffer.byteLength,
      );

      const resPtr = this.exportsTable.passglass_result_ptr();
      const resLen = this.exportsTable.passglass_result_len();

      // `olang` returns `resLen` (`> 0`), whereas `coblang` and `rook` return `0` on OK or
      // non-zero status code alongside a structured `{ ok: false, ... }` JSON diagnostic payload.
      if (status !== 0 && status !== resLen) {
        if (resLen > 0) {
          const errBytes = new Uint8Array(this.exportsTable.memory.buffer, resPtr, resLen);
          const errText = new TextDecoder("utf-8", { fatal: true }).decode(errBytes);
          const maybeParsed: unknown = JSON.parse(errText);
          if (isObjectRecord(maybeParsed) && maybeParsed["ok"] === false) {
            return ok(maybeParsed);
          }
        }
        return err({
          kind: "WasmAbiFault",
          language: this.language,
          detail: `passglass_${op}_json failed with non-zero status code ${status}.`,
        });
      }

      const outBytes = new Uint8Array(this.exportsTable.memory.buffer, resPtr, resLen);
      const outText = new TextDecoder("utf-8", { fatal: true }).decode(outBytes);
      const parsed: unknown = JSON.parse(outText);
      return ok(parsed);
    } catch (caught: unknown) {
      return err({
        kind: "WasmAbiFault",
        language: this.language,
        detail: extractCaughtMessage(caught),
      });
    } finally {
      if (ptr !== 0) {
        this.exportsTable.passglass_free(ptr, byteLen);
        this.activeAllocations -= 1;
      }
    }
  }
}
