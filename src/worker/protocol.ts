// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Hexagonal `CompilerBackendPort` contract and JSON-serializable Web Worker RPC
 * message envelopes for Passglass.
 *
 * @module src/worker/protocol
 */

import type {
  AsmTargetId,
  CompileArtifact,
  DebugAction,
  DebugSnapshot,
  ExecutionResult,
  LanguageId,
  OptLevel,
  TargetStandardId,
} from "../domain.ts";
import type { Result } from "../errors.ts";

/** Parameters required to compile and lower a source buffer across MLIR, LLVM IR, and ASM. */
export interface CompileRequest {
  /** Selected compiler language (`"coblang"`, `"rook"`, or `"olang"`). */
  readonly language: LanguageId;
  /** Enforced chronological target standard or dialect. */
  readonly standard: TargetStandardId;
  /** Requested assembly output format (`"wat"`, `"x86_64"`, or `"aarch64"`). */
  readonly asmTarget: AsmTargetId;
  /** Optimization pipeline level (`"O0"`..`"O3"`). */
  readonly optLevel: OptLevel;
  /** Raw UTF-8 source code text. */
  readonly code: string;
}

/** Parameters required to compile and execute a program to completion. */
export interface RunRequest {
  /** Selected compiler language. */
  readonly language: LanguageId;
  /** Enforced target standard or dialect. */
  readonly standard: TargetStandardId;
  /** Optimization pipeline level (`"O0"`..`"O3"`). */
  readonly optLevel: OptLevel;
  /** Raw UTF-8 source code text. */
  readonly code: string;
}

/** Parameters driving an interactive source-to-ASM breakpoint debug session. */
export interface DebugCommandRequest {
  /** Selected compiler language. */
  readonly language: LanguageId;
  /** Enforced target standard or dialect. */
  readonly standard: TargetStandardId;
  /** Active assembly view format so active ASM lines correlate accurately. */
  readonly asmTarget: AsmTargetId;
  /** Optimization pipeline level (`"O0"`..`"O3"`). */
  readonly optLevel: OptLevel;
  /** Raw UTF-8 source code text. */
  readonly code: string;
  /** Sorted 1-based editor breakpoint line numbers. */
  readonly breakpoints: readonly number[];
  /** Transport step command (`"start"`, `"continue"`, `"step_into"`, `"step_over"`, `"step_out"`, `"step_back"`, `"stop"`). */
  readonly action: DebugAction;
}

/** Hexagonal port implemented by both `WasmLinearMemoryBridge` and `StandaloneCompilerBackend`. */
export interface CompilerBackendPort {
  /**
   * Compiles `request.code` and returns MLIR, LLVM IR, ASM, diagnostics, and `LineCorrelation` records.
   *
   * @param request - Compilation parameters.
   * @returns `Ok(CompileArtifact)` or `Err(PassglassError)`.
   */
  compile(request: CompileRequest): Promise<Result<CompileArtifact>>;

  /**
   * Executes `request.code` to completion and captures `stdout`/`stderr`.
   *
   * @param request - Execution parameters.
   * @returns `Ok(ExecutionResult)` or `Err(PassglassError)`.
   */
  run(request: RunRequest): Promise<Result<ExecutionResult>>;

  /**
   * Advances or initializes an interactive source-to-ASM debug session.
   *
   * @param request - Debug transport command and active breakpoints.
   * @returns `Ok(DebugSnapshot)` or `Err(PassglassError)`.
   */
  debugCommand(request: DebugCommandRequest): Promise<Result<DebugSnapshot>>;
}

/** Discriminated RPC request message sent from main thread to Compiler Web Worker. */
export type WorkerRequestMessage =
  | {
      /** Monotonic correlation identifier. */
      readonly requestId: number;
      /** Operation tag (`"compile"`). */
      readonly type: "compile";
      /** Compilation request payload. */
      readonly payload: CompileRequest;
    }
  | {
      /** Monotonic correlation identifier. */
      readonly requestId: number;
      /** Operation tag (`"run"`). */
      readonly type: "run";
      /** Execution request payload. */
      readonly payload: RunRequest;
    }
  | {
      /** Monotonic correlation identifier. */
      readonly requestId: number;
      /** Operation tag (`"debug"`). */
      readonly type: "debug";
      /** Debug command payload. */
      readonly payload: DebugCommandRequest;
    };

/** Discriminated RPC response message posted back from Compiler Web Worker to main thread. */
export type WorkerResponseMessage =
  | {
      /** Matching request correlation identifier. */
      readonly requestId: number;
      /** Operation tag (`"compile"`). */
      readonly type: "compile";
      /** Compilation outcome. */
      readonly result: Result<CompileArtifact>;
    }
  | {
      /** Matching request correlation identifier. */
      readonly requestId: number;
      /** Operation tag (`"run"`). */
      readonly type: "run";
      /** Execution outcome. */
      readonly result: Result<ExecutionResult>;
    }
  | {
      /** Matching request correlation identifier. */
      readonly requestId: number;
      /** Operation tag (`"debug"`). */
      readonly type: "debug";
      /** Debug command outcome. */
      readonly result: Result<DebugSnapshot>;
    };
