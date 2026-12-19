// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Unit and integration tests for `StandaloneCompilerBackend`, real WebAssembly
 * binary fixtures exercising `WasmLinearMemoryBridge` and `executeStandaloneGuestWasm`,
 * `CompilerWorkerRouter`, `compiler.worker.ts`, and `CompilerWorkerClient`.
 *
 * @module tests/worker-and-wasm.test
 */

import { describe, expect, it } from "vitest";
import { EXAMPLE_CATALOG } from "../src/catalog/examples.ts";
import {
  CompilerWorkerClient,
  createDefaultWorkerFactory,
  createInProcessWorkerTransport,
  type WorkerTransport,
} from "../src/worker/client.ts";
import {
  initializeWorkerGlobalIfDedicated,
  isDedicatedWorkerGlobal,
} from "../src/worker/compiler.worker.ts";
import type { WorkerRequestMessage, WorkerResponseMessage } from "../src/worker/protocol.ts";
import { bindCompilerWorkerScope, CompilerWorkerRouter, type WorkerGlobalEndpoint } from "../src/worker/router.ts";
import {
  atOrFallback,
  StandaloneCompilerBackend,
  validateSourceAgainstStandard,
} from "../src/worker/standalone-backend.ts";
import {
  buildRookPlotSvgPreview,
  CobolScreenBuffer,
  decodeBase64WasmBytes,
  decodeHexWasmBytes,
  executeGuestWasmSandbox,
  formatOcamlUncaughtException,
  MemoryVfs,
  viewZeroCopyF64Vector,
  viewZeroCopyI32Vector,
} from "../src/worker/guest-runner.ts";
import {
  detectCompilerPassBadges,
  executeStandaloneGuestWasm,
  extractExpandableElements,
  formatRookTypeHeader,
  instantiatePassglassWasm,
  lookupAsmInstructionAtRange,
  mapStopReason,
  PASSGLASS_WASM_ABI_VERSION,
  WasmLinearMemoryBridge,
  type PassglassWasmExports,
} from "../src/worker/wasm-bridge.ts";
import {
  formatBackendReadinessBadge,
  parseWasmAssetManifest,
  resolveWasmBinaryUrl,
  WasmModuleLoader,
} from "../src/worker/wasm-loader.ts";

/**
 * Encodes an unsigned integer in WASM ULEB128 format.
 *
 * @param n - Non-negative integer.
 * @returns ULEB128 byte array.
 */
function uleb(n: number): number[] {
  const out: number[] = [];
  let v = n;
  do {
    let byte = v & 0x7f;
    v >>>= 7;
    if (v !== 0) {
      byte |= 0x80;
    }
    out.push(byte);
  } while (v !== 0);
  return out;
}

/**
 * Wraps a WebAssembly binary section (`id`, `payload`).
 *
 * @param id - WASM section ID (`1`..`11`).
 * @param payload - Raw section payload bytes.
 * @returns Complete section bytes.
 */
function wasmSection(id: number, payload: readonly number[]): number[] {
  return [id, ...uleb(payload.length), ...payload];
}

/**
 * Encodes a UTF-8 length-prefixed WebAssembly string name.
 *
 * @param s - ASCII identifier.
 * @returns Length-prefixed byte array.
 */
function wasmStr(s: string): number[] {
  const bytes = Array.from(new TextEncoder().encode(s));
  return [...uleb(bytes.length), ...bytes];
}

/**
 * Builds a minimal valid `.wasm` binary exporting all `passglass_*` ABI symbols
 * with configurable `abiVersion` for real `WebAssembly.instantiate` verification.
 *
 * @param abiVersion - Version integer returned by `passglass_abi_version()`.
 * @returns Valid WebAssembly binary buffer.
 */
function buildMinimalPassglassAbiWasm(abiVersion: number): Uint8Array<ArrayBuffer> {
  // Types:
  // 0: () -> i32  (abi_version, result_ptr, result_len)
  // 1: (i32) -> i32 (alloc)
  // 2: (i32, i32) -> () (free)
  // 3: (i32, i32) -> i32 (compile_json, run_json, debug_json)
  const typeSec = wasmSection(1, [
    4,
    0x60, 0, 1, 0x7f,
    0x60, 1, 0x7f, 1, 0x7f,
    0x60, 2, 0x7f, 0x7f, 0,
    0x60, 2, 0x7f, 0x7f, 1, 0x7f,
  ]);
  // 8 functions: [0:type0, 1:type1, 2:type2, 3:type3, 4:type3, 5:type3, 6:type0, 7:type0]
  const funcSec = wasmSection(3, [8, 0, 1, 2, 3, 3, 3, 0, 0]);
  // 1 page linear memory
  const memSec = wasmSection(5, [1, 0x00, 1]);
  const exportsList = [
    [...wasmStr("memory"), 0x02, 0],
    [...wasmStr("passglass_abi_version"), 0x00, 0],
    [...wasmStr("passglass_alloc"), 0x00, 1],
    [...wasmStr("passglass_free"), 0x00, 2],
    [...wasmStr("passglass_compile_json"), 0x00, 3],
    [...wasmStr("passglass_run_json"), 0x00, 4],
    [...wasmStr("passglass_debug_json"), 0x00, 5],
    [...wasmStr("passglass_result_ptr"), 0x00, 6],
    [...wasmStr("passglass_result_len"), 0x00, 7],
  ];
  const exportSec = wasmSection(7, [exportsList.length, ...exportsList.flat()]);
  const body = (instrs: readonly number[]): number[] => {
    const raw = [0, ...instrs, 0x0b];
    return [...uleb(raw.length), ...raw];
  };
  const codeSec = wasmSection(10, [
    8,
    ...body([0x41, ...uleb(abiVersion)]), // abi_version
    ...body([0x41, 16]), // alloc -> 16
    ...body([]), // free -> nop
    ...body([0x41, 0]), // compile_json -> 0
    ...body([0x41, 0]), // run_json -> 0
    ...body([0x41, 0]), // debug_json -> 0
    ...body([0x41, 0]), // result_ptr -> 0
    ...body([0x41, 2]), // result_len -> 2 ("{}")
  ]);
  // Data segment writing "{}" at offset 0
  const dataSec = wasmSection(11, [1, 0, 0x41, 0, 0x0b, 2, 0x7b, 0x7d]);
  return new Uint8Array([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    ...typeSec,
    ...funcSec,
    ...memSec,
    ...exportSec,
    ...codeSec,
    ...dataSec,
  ]);
}

/**
 * Builds a minimal guest `.wasm` executable calling `env.host_write_stdout` and
 * `env.host_write_stderr`, then returning `exitCode` (or trapping when `trap === true`).
 *
 * @param exitCode - Integer returned from `_start`.
 * @param trap - When `true`, emits an `unreachable` instruction.
 * @returns Valid guest `.wasm` binary buffer.
 */
function buildGuestExecutableWasm(exitCode: number, trap: boolean): Uint8Array<ArrayBuffer> {
  const typeSec = wasmSection(1, [
    2,
    0x60, 2, 0x7f, 0x7f, 0, // (i32, i32) -> ()
    0x60, 0, 1, 0x7f, // () -> i32
  ]);
  const importSec = wasmSection(2, [
    2,
    ...wasmStr("env"),
    ...wasmStr("host_write_stdout"),
    0x00,
    0,
    ...wasmStr("env"),
    ...wasmStr("host_write_stderr"),
    0x00,
    0,
  ]);
  const funcSec = wasmSection(3, [1, 1]);
  const memSec = wasmSection(5, [1, 0x00, 1]);
  const exportSec = wasmSection(7, [
    2,
    ...wasmStr("memory"),
    0x02,
    0,
    ...wasmStr("_start"),
    0x00,
    2,
  ]);
  const startBody = trap
    ? [0, 0x00, 0x0b]
    : [
        0,
        0x41, 0, 0x41, 2, 0x10, 0, // host_write_stdout(0, 2) -> "OK"
        0x41, 2, 0x41, 0, 0x10, 1, // host_write_stderr(2, 0) -> "" (tests len <= 0)
        0x41, 2, 0x41, 3, 0x10, 1, // host_write_stderr(2, 3) -> "ERR"
        0x41, ...uleb(exitCode),
        0x0b,
      ];
  const codeSec = wasmSection(10, [1, ...uleb(startBody.length), ...startBody]);
  const dataSec = wasmSection(11, [1, 0, 0x41, 0, 0x0b, 5, 0x4f, 0x4b, 0x45, 0x52, 0x52]);
  return new Uint8Array([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    ...typeSec,
    ...importSec,
    ...funcSec,
    ...memSec,
    ...exportSec,
    ...codeSec,
    ...dataSec,
  ]);
}

describe("StandaloneCompilerBackend standard checks, lowering, and time-travel debugger", () => {
  it("enforces chronological target standard diagnostics across COBOL, R, and OCaml", () => {
    expect(atOrFallback([10, 20], 1, 99)).toBe(20);
    expect(atOrFallback([10, 20], 5, 99)).toBe(99);
    expect(validateSourceAgainstStandard("coblang", "cobol2023", "   ").length).toBe(1);

    const cobModern = [
      ">>SOURCE FORMAT IS FREE",
      "*>-comment line ignored",
      "01 X PIC U(8).",
      "IF 1 = 1 END-IF",
      "JSON GENERATE X FROM Y",
    ].join("\n");
    const cob60Diags = validateSourceAgainstStandard("coblang", "cobol60", cobModern);
    expect(cob60Diags.some((d) => d.code === "COB-ERA-1961")).toBe(true);
    expect(cob60Diags.some((d) => d.code === "COB-ERA-1985")).toBe(true);
    expect(cob60Diags.some((d) => d.code === "COB-ERA-2002")).toBe(true);
    expect(cob60Diags.some((d) => d.code === "COB-ERA-2023")).toBe(true);

    const rModern = ["# comment", "use('stats')", "x <- NULL %||% (1:4 |> (\\(v) v)())"].join("\n");
    const r40Diags = validateSourceAgainstStandard("rook", "r4.0", rModern);
    expect(r40Diags.some((d) => d.code === "R-STD-4.1")).toBe(true);
    expect(r40Diags.some((d) => d.code === "R-STD-4.4")).toBe(true);
    expect(r40Diags.some((d) => d.code === "R-STD-4.5")).toBe(true);

    // Cross-standard branch fallback safety
    expect(validateSourceAgainstStandard("rook", "cobol60", "x <- 1")).toEqual([]);
    expect(validateSourceAgainstStandard("olang", "r4.6", "let x = 1")).toEqual([]);

    const mlModern = [
      "let type t",
      "let xs : int iarray = [: 1; 2 :]",
      "let p = (~a:1, ~b:2)",
      "match f () with | v -> v | effect E, k -> continue k 0",
    ].join("\n");
    const ml50Diags = validateSourceAgainstStandard("olang", "ocaml5.0", mlModern);
    expect(ml50Diags.some((d) => d.code === "OCAML-STD-5.3")).toBe(true);
    expect(ml50Diags.some((d) => d.code === "OCAML-STD-5.4")).toBe(true);
    expect(ml50Diags.some((d) => d.code === "OCAML-STD-5.5")).toBe(true);

    // Check remaining version ranks (r4.1, r4.2, r4.3, r4.4, r4.5; ocaml5.1, 5.2, 5.3, 5.4)
    for (const rStd of ["r4.1", "r4.2", "r4.3", "r4.4", "r4.5", "r4.6"] as const) {
      expect(validateSourceAgainstStandard("rook", rStd, "x <- 1")).toEqual([]);
    }
    for (const oStd of ["ocaml5.1", "ocaml5.2", "ocaml5.3", "ocaml5.4", "ocaml5.5"] as const) {
      expect(validateSourceAgainstStandard("olang", oStd, "let x = 1")).toEqual([]);
    }
  });

  it("compiles, runs, and step-debugs curated and custom programs across all ASM targets", async () => {
    const backend = new StandaloneCompilerBackend();

    expect(
      (
        await backend.compile({
          language: "rook",
          standard: "cobol60",
          asmTarget: "wat",
          optLevel: "O2",
          code: "x <- 1",
        })
      ).ok,
    ).toBe(false);

    expect(
      (
        await backend.run({
          language: "rook",
          standard: "cobol60",
          optLevel: "O2",
          code: "x <- 1",
        })
      ).ok,
    ).toBe(false);

    const errCompile = await backend.compile({
      language: "rook",
      standard: "r4.0",
      asmTarget: "wat",
      optLevel: "O3",
      code: "1:3 |> sum()",
    });
    expect(errCompile.ok && !errCompile.value.ok).toBe(true);

    const errRun = await backend.run({
      language: "rook",
      standard: "r4.0",
      optLevel: "O3",
      code: "1:3 |> sum()",
    });
    expect(errRun.ok && !errRun.value.ok && errRun.value.exitCode === 1).toBe(true);

    // Custom code synthesis across wat, x86_64, aarch64 + comment-only fallback
    for (const asmTarget of ["wat", "x86_64", "aarch64"] as const) {
      const customRes = await backend.compile({
        language: "olang",
        standard: "ocaml5.5",
        asmTarget,
        optLevel: "O2",
        code: '(* header *)\nlet x = 10\nprint_endline "hello custom"',
      });
      expect(customRes.ok && customRes.value.ok).toBe(true);
    }

    const customSilentRun = await backend.run({
      language: "coblang",
      standard: "cobol2023",
      optLevel: "O1",
      code: "*> only comment",
    });
    expect(customSilentRun.ok && customSilentRun.value.stdout.includes("exited with code 0")).toBe(
      true,
    );

    const customPrintRun = await backend.run({
      language: "rook",
      standard: "r4.6",
      optLevel: "O3",
      code: 'cat("custom out")',
    });
    expect(customPrintRun.ok && customPrintRun.value.stdout).toBe("custom out\n");

    // Step debugger lifecycle
    expect(
      (
        await backend.debugCommand({
          language: "coblang",
          standard: "r4.6",
          asmTarget: "wat",
          optLevel: "O3",
          code: "x",
          breakpoints: [],
          action: "start",
        })
      ).ok,
    ).toBe(false);

    expect(
      (
        await backend.debugCommand({
          language: "coblang",
          standard: "cobol2023",
          asmTarget: "wat",
          optLevel: "O3",
          code: "DISPLAY 'HI'",
          breakpoints: [],
          action: "step_into",
        })
      ).ok,
    ).toBe(false);

    const badDbgStart = await backend.debugCommand({
      language: "rook",
      standard: "r4.0",
      asmTarget: "wat",
      optLevel: "O3",
      code: "1 |> print()",
      breakpoints: [],
      action: "start",
    });
    expect(badDbgStart.ok && badDbgStart.value.stopReason === "runtime_error").toBe(true);

    const exCode = EXAMPLE_CATALOG[0].code;

    // Start without matching breakpoint -> stops at entry (step 0)
    const s0 = await backend.debugCommand({
      language: "coblang",
      standard: "cobol2023",
      asmTarget: "wat",
      optLevel: "O3",
      code: exCode,
      breakpoints: [12],
      action: "start",
    });
    expect(s0.ok && s0.value.stopReason === "breakpoint" && s0.value.stepIndex === 2).toBe(true);

    const back1 = await backend.debugCommand({
      language: "coblang",
      standard: "cobol2023",
      asmTarget: "wat",
      optLevel: "O3",
      code: exCode,
      breakpoints: [6],
      action: "step_back",
    });
    expect(back1.ok && back1.value.stepIndex === 1).toBe(true);

    const backToBp = await backend.debugCommand({
      language: "coblang",
      standard: "cobol2023",
      asmTarget: "wat",
      optLevel: "O3",
      code: exCode,
      breakpoints: [6],
      action: "step_back",
    });
    expect(backToBp.ok && backToBp.value.stopReason === "breakpoint").toBe(true);

    const backAtZero = await backend.debugCommand({
      language: "coblang",
      standard: "cobol2023",
      asmTarget: "wat",
      optLevel: "O3",
      code: exCode,
      breakpoints: [],
      action: "step_back",
    });
    expect(backAtZero.ok && backAtZero.value.stopReason === "beginning_of_history").toBe(true);

    // Step forward hitting breakpoint vs normal step
    const stepBp = await backend.debugCommand({
      language: "coblang",
      standard: "cobol2023",
      asmTarget: "wat",
      optLevel: "O3",
      code: exCode,
      breakpoints: [11],
      action: "step_into",
    });
    expect(stepBp.ok && stepBp.value.stopReason === "breakpoint").toBe(true);

    // Dynamic sync_breakpoints while paused (both hitting current line & non-hitting)
    const syncHit = await backend.debugCommand({
      language: "coblang",
      standard: "cobol2023",
      asmTarget: "wat",
      optLevel: "O3",
      code: exCode,
      breakpoints: [11],
      action: "sync_breakpoints",
    });
    expect(syncHit.ok && syncHit.value.stopReason === "breakpoint").toBe(true);
    const syncStep = await backend.debugCommand({
      language: "coblang",
      standard: "cobol2023",
      asmTarget: "wat",
      optLevel: "O3",
      code: exCode,
      breakpoints: [99],
      action: "sync_breakpoints",
    });
    expect(syncStep.ok && syncStep.value.stopReason === "step").toBe(true);

    // Continue hitting breakpoint on line 13, then continue to finish
    const contHit = await backend.debugCommand({
      language: "coblang",
      standard: "cobol2023",
      asmTarget: "wat",
      optLevel: "O3",
      code: exCode,
      breakpoints: [13],
      action: "continue",
    });
    expect(contHit.ok && contHit.value.stopReason === "breakpoint").toBe(true);

    // Step past last index finishes session
    const stepPastEnd = await backend.debugCommand({
      language: "coblang",
      standard: "cobol2023",
      asmTarget: "wat",
      optLevel: "O3",
      code: exCode,
      breakpoints: [],
      action: "step_over",
    });
    expect(stepPastEnd.ok && !stepPastEnd.value.active && stepPastEnd.value.stopReason === "finished").toBe(
      true,
    );

    // Test step_out, continue-to-end, and explicit stop
    await backend.debugCommand({
      language: "coblang",
      standard: "cobol2023",
      asmTarget: "wat",
      optLevel: "O3",
      code: exCode,
      breakpoints: [],
      action: "start",
    });
    const stepNormal = await backend.debugCommand({
      language: "coblang",
      standard: "cobol2023",
      asmTarget: "wat",
      optLevel: "O3",
      code: exCode,
      breakpoints: [],
      action: "step_over",
    });
    expect(stepNormal.ok && stepNormal.value.stopReason === "step").toBe(true);

    const contEnd = await backend.debugCommand({
      language: "coblang",
      standard: "cobol2023",
      asmTarget: "wat",
      optLevel: "O3",
      code: exCode,
      breakpoints: [],
      action: "continue",
    });
    expect(contEnd.ok && !contEnd.value.active).toBe(true);

    await backend.debugCommand({
      language: "coblang",
      standard: "cobol2023",
      asmTarget: "wat",
      optLevel: "O3",
      code: exCode,
      breakpoints: [],
      action: "start",
    });
    const stepOutRes = await backend.debugCommand({
      language: "coblang",
      standard: "cobol2023",
      asmTarget: "wat",
      optLevel: "O3",
      code: exCode,
      breakpoints: [],
      action: "step_out",
    });
    expect(stepOutRes.ok && !stepOutRes.value.active).toBe(true);

    await backend.debugCommand({
      language: "coblang",
      standard: "cobol2023",
      asmTarget: "wat",
      optLevel: "O3",
      code: exCode,
      breakpoints: [],
      action: "start",
    });
    const stopped = await backend.debugCommand({
      language: "coblang",
      standard: "cobol2023",
      asmTarget: "wat",
      optLevel: "O3",
      code: exCode,
      breakpoints: [],
      action: "stop",
    });
    expect(stopped.ok && !stopped.value.active).toBe(true);
  });
});

describe("Real WebAssembly linear-memory bridge and guest execution", () => {
  it("instantiates real .wasm binaries, checks ABI handshakes, and executes guest .wasm modules", async () => {
    expect((await instantiatePassglassWasm("rook", new Uint8Array([0, 1, 2]))).ok).toBe(false);

    // Valid empty WASM module missing passglass_* exports
    const emptyWasm = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
    expect((await instantiatePassglassWasm("rook", emptyWasm)).ok).toBe(false);

    // Wrong ABI version
    const wrongVerWasm = buildMinimalPassglassAbiWasm(99);
    expect((await instantiatePassglassWasm("rook", wrongVerWasm)).ok).toBe(false);

    // Valid ABI version 1
    const validAbiWasm = buildMinimalPassglassAbiWasm(PASSGLASS_WASM_ABI_VERSION);
    const abiExports = await instantiatePassglassWasm("rook", validAbiWasm);
    expect(abiExports.ok).toBe(true);
    if (abiExports.ok) {
      // Minimal WASM returns "{}" which fails schema validation cleanly
      const minimalBridge = new WasmLinearMemoryBridge("rook", abiExports.value);
      expect(
        (
          await minimalBridge.compile({
            language: "rook",
            standard: "r4.6",
            asmTarget: "wat",
            optLevel: "O3",
            code: "1",
          })
        ).ok,
      ).toBe(false);
      expect(
        (
          await minimalBridge.run({
            language: "rook",
            standard: "r4.6",
            optLevel: "O3",
            code: "1",
          })
        ).ok,
      ).toBe(false);
      expect(
        (
          await minimalBridge.debugCommand({
            language: "rook",
            standard: "r4.6",
            asmTarget: "wat",
            optLevel: "O3",
            code: "1",
            breakpoints: [],
            action: "start",
          })
        ).ok,
      ).toBe(false);
    }

    // Execute standalone guest .wasm (exit 0, exit 2, empty module without _start, and trap)
    const guestOk = await executeStandaloneGuestWasm("coblang", buildGuestExecutableWasm(0, false));
    expect(guestOk.ok && guestOk.value.ok && guestOk.value.stdout === "OK" && guestOk.value.stderr === "ERR").toBe(
      true,
    );

    const guestExit2 = await executeStandaloneGuestWasm(
      "coblang",
      buildGuestExecutableWasm(2, false),
    );
    expect(guestExit2.ok && !guestExit2.value.ok && guestExit2.value.exitCode === 2).toBe(true);

    const guestNoStart = await executeStandaloneGuestWasm("coblang", emptyWasm);
    expect(guestNoStart.ok && guestNoStart.value.exitCode === 0).toBe(true);

    const guestTrap = await executeStandaloneGuestWasm(
      "coblang",
      buildGuestExecutableWasm(0, true),
    );
    expect(guestTrap.ok).toBe(false);

    // Guest .wasm exporting void _start (() -> ())
    const voidStartWasm = new Uint8Array([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
      ...wasmSection(1, [1, 0x60, 0, 0]),
      ...wasmSection(3, [1, 0]),
      ...wasmSection(7, [1, ...wasmStr("_start"), 0x00, 0]),
      ...wasmSection(10, [1, 2, 0, 0x0b]),
    ]);
    const guestVoid = await executeStandaloneGuestWasm("coblang", voidStartWasm);
    expect(guestVoid.ok && guestVoid.value.exitCode === 0).toBe(true);
  });

  it("handles valid JSON responses, OOM alloc=0, non-zero status codes, and traps in WasmLinearMemoryBridge", async () => {
    const memory = new WebAssembly.Memory({ initial: 1 });
    const resultPtr = 512;
    let resultLen = 0;
    let allocPtr = 64;
    let statusOverride = 0;
    let throwInCompile = false;
    let nextResponseJson = "";

    const writeResponse = (): number => {
      if (throwInCompile) {
        throw new Error("simulated wasm host trap");
      }
      const bytes = new TextEncoder().encode(nextResponseJson);
      new Uint8Array(memory.buffer, resultPtr, bytes.byteLength).set(bytes);
      resultLen = bytes.byteLength;
      return statusOverride;
    };

    const mockExports: PassglassWasmExports = {
      memory,
      passglass_abi_version: () => 1,
      passglass_alloc: () => allocPtr,
      passglass_free: () => undefined,
      passglass_compile_json: () => writeResponse(),
      passglass_run_json: () => writeResponse(),
      passglass_debug_json: () => writeResponse(),
      passglass_result_ptr: () => resultPtr,
      passglass_result_len: () => resultLen,
    };

    const bridge = new WasmLinearMemoryBridge("olang", mockExports);

    nextResponseJson = JSON.stringify({
      ok: true,
      mlir: "module {}",
      llvmIr: "define void @f()",
      asm: "(module)",
      executableWasmBase64: "AA==",
      diagnostics: [],
      lineMap: [],
      compileDurationMs: 3.5,
    });
    const cRes = await bridge.compile({
      language: "olang",
      standard: "ocaml5.5",
      asmTarget: "wat",
      optLevel: "O3",
      code: "let x = 1",
    });
    expect(cRes.ok && cRes.value.backendMode === "wasm" && cRes.value.executableWasmBase64 === "AA==").toBe(
      true,
    );

    // Optional fields omitted branch
    nextResponseJson = JSON.stringify({
      ok: true,
      mlir: "module {}",
      llvmIr: "define void @f()",
      asm: "(module)",
      diagnostics: [],
      lineMap: [],
    });
    const cRes2 = await bridge.compile({
      language: "olang",
      standard: "ocaml5.5",
      asmTarget: "wat",
      optLevel: "O3",
      code: "let x = 1",
    });
    expect(cRes2.ok && cRes2.value.executableWasmBase64 === null).toBe(true);

    nextResponseJson = JSON.stringify({
      ok: true,
      exitCode: 0,
      stdout: "42\n",
      stderr: "",
      durationMs: 1.2,
    });
    const rRes = await bridge.run({
      language: "olang",
      standard: "ocaml5.5",
      optLevel: "O3",
      code: "let x = 1",
    });
    expect(rRes.ok && rRes.value.stdout === "42\n").toBe(true);

    nextResponseJson = JSON.stringify({
      ok: true,
      exitCode: 0,
      stdout: "42\n",
      stderr: "",
    });
    expect(
      (
        await bridge.run({
          language: "olang",
          standard: "ocaml5.5",
          optLevel: "O3",
          code: "let x = 1",
        })
      ).ok,
    ).toBe(true);

    nextResponseJson = JSON.stringify({
      active: true,
      stepIndex: 0,
      totalSteps: 2,
      activeAsmInstruction: "i64.add",
      stdoutSoFar: "",
    });
    const dRes = await bridge.debugCommand({
      language: "olang",
      standard: "ocaml5.5",
      asmTarget: "wat",
      optLevel: "O3",
      code: "let x = 1",
      breakpoints: [],
      action: "start",
    });
    expect(dRes.ok && dRes.value.activeAsmInstruction === "i64.add").toBe(true);

    nextResponseJson = JSON.stringify({
      active: false,
      stepIndex: 1,
      totalSteps: 2,
      stdoutSoFar: "done",
    });
    expect(
      (
        await bridge.debugCommand({
          language: "olang",
          standard: "ocaml5.5",
          asmTarget: "wat",
          optLevel: "O3",
          code: "let x = 1",
          breakpoints: [],
          action: "stop",
        })
      ).ok,
    ).toBe(true);

    // OOM allocPtr = 0
    allocPtr = 0;
    expect(
      (
        await bridge.run({
          language: "olang",
          standard: "ocaml5.5",
          optLevel: "O3",
          code: "let x = 1",
        })
      ).ok,
    ).toBe(false);

    // Non-zero status code on both run and debugCommand
    allocPtr = 64;
    statusOverride = 4;
    expect(
      (
        await bridge.run({
          language: "olang",
          standard: "ocaml5.5",
          optLevel: "O3",
          code: "let x = 1",
        })
      ).ok,
    ).toBe(false);
    expect(
      (
        await bridge.debugCommand({
          language: "olang",
          standard: "ocaml5.5",
          asmTarget: "wat",
          optLevel: "O3",
          code: "let x = 1",
          breakpoints: [],
          action: "start",
        })
      ).ok,
    ).toBe(false);

    // Invalid JSON output
    statusOverride = 0;
    nextResponseJson = "{bad-json";
    expect(
      (
        await bridge.run({
          language: "olang",
          standard: "ocaml5.5",
          optLevel: "O3",
          code: "let x = 1",
        })
      ).ok,
    ).toBe(false);

    // Raw string exception branch
    throwInCompile = true;
    expect(
      (
        await bridge.compile({
          language: "olang",
          standard: "ocaml5.5",
          asmTarget: "wat",
          optLevel: "O3",
          code: "let x = 1",
        })
      ).ok,
    ).toBe(false);
    expect(resultPtr).toBe(512);
  });
});

describe("CompilerWorkerRouter, DedicatedWorker entrypoint, and CompilerWorkerClient", () => {
  it("routes across custom language backends, binds worker globals, and recovers from timeouts and errors", async () => {
    const router = new CompilerWorkerRouter();
    const customBackend = new StandaloneCompilerBackend();
    router.registerLanguageBackend("rook", customBackend);

    const posted: WorkerResponseMessage[] = [];
    const fakeScope: WorkerGlobalEndpoint = {
      onmessage: null,
      postMessage: (msg) => {
        posted.push(msg);
      },
    };
    bindCompilerWorkerScope(fakeScope);
    bindCompilerWorkerScope(fakeScope, router);
    fakeScope.onmessage?.(
      new MessageEvent<WorkerRequestMessage>("message", {
        data: {
          requestId: 7,
          type: "run",
          payload: { language: "rook", standard: "r4.6", optLevel: "O3", code: 'cat("ok")' },
        },
      }),
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(posted[0]?.requestId).toBe(7);

    // DedicatedWorkerGlobal detection on DOM vs Worker-like object
    expect(isDedicatedWorkerGlobal(globalThis)).toBe(false);
    expect(initializeWorkerGlobalIfDedicated()).toBe(false);
    expect(initializeWorkerGlobalIfDedicated(globalThis)).toBe(false);

    const workerGlobalMsgs: WorkerResponseMessage[] = [];
    const mockDedicatedGlobal: WorkerGlobalEndpoint = {
      onmessage: null,
      postMessage: (m) => {
        workerGlobalMsgs.push(m);
      },
    };
    expect(initializeWorkerGlobalIfDedicated(mockDedicatedGlobal)).toBe(true);
    mockDedicatedGlobal.onmessage?.(
      new MessageEvent<WorkerRequestMessage>("message", {
        data: {
          requestId: 99,
          type: "compile",
          payload: {
            language: "olang",
            standard: "ocaml5.5",
            asmTarget: "wat",
            optLevel: "O3",
            code: "let x = 1",
          },
        },
      }),
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(workerGlobalMsgs[0]?.requestId).toBe(99);

    // createDefaultWorkerFactory without & with global Worker constructor
    // In-process transport terminated mid-flight AND post-termination postMessage no-op
    const midFlight = createInProcessWorkerTransport();
    midFlight.postMessage({
      requestId: 2,
      type: "run",
      payload: { language: "olang", standard: "ocaml5.5", optLevel: "O3", code: "let x = 1" },
    });
    midFlight.terminate();
    midFlight.postMessage({
      requestId: 3,
      type: "run",
      payload: { language: "olang", standard: "ocaml5.5", optLevel: "O3", code: "let x = 1" },
    });
    await new Promise((r) => setTimeout(r, 10));

    // Default constructor argument coverage
    const defaultArgsClient = new CompilerWorkerClient();
    defaultArgsClient.dispose();

    class FakeBrowserWorker implements WorkerTransport {
      public onmessage: ((event: MessageEvent<WorkerResponseMessage>) => void) | null = null;
      public onerror: ((event: ErrorEvent) => void) | null = null;
      public postMessage(): void {
        // intentional no-op
      }
      public terminate(): void {
        // intentional no-op
      }
    }
    Object.defineProperty(globalThis, "Worker", {
      value: FakeBrowserWorker,
      configurable: true,
      writable: true,
    });
    try {
      const spawned = createDefaultWorkerFactory()();
      expect(spawned).toBeInstanceOf(FakeBrowserWorker);
    } finally {
      Reflect.deleteProperty(globalThis, "Worker");
    }

    // Normal CompilerWorkerClient operations
    const normalClient = new CompilerWorkerClient(() => createInProcessWorkerTransport());
    expect(
      (
        await normalClient.compile({
          language: "coblang",
          standard: "cobol2023",
          asmTarget: "wat",
          optLevel: "O3",
          code: EXAMPLE_CATALOG[0].code,
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await normalClient.run({
          language: "rook",
          standard: "r4.6",
          optLevel: "O3",
          code: 'cat("hi")',
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await normalClient.debugCommand({
          language: "olang",
          standard: "ocaml5.5",
          asmTarget: "wat",
          optLevel: "O3",
          code: "let x = 1",
          breakpoints: [],
          action: "start",
        })
      ).ok,
    ).toBe(true);
    normalClient.dispose();

    // Watchdog timeout, mismatched tags, unknown requestId, and worker.onerror recovery
    let mode: "hang" | "mismatch" | "error" = "hang";
    let activeMockTransport: WorkerTransport | null = null;
    const faultClient = new CompilerWorkerClient(() => {
      const t: WorkerTransport = {
        onmessage: null,
        onerror: null,
        postMessage(req: WorkerRequestMessage): void {
          if (mode === "hang") {
            return;
          }
          if (mode === "error") {
            t.onerror?.(
              new ErrorEvent("error", {
                message: req.requestId % 2 === 0 ? "explicit fault" : "",
              }),
            );
            return;
          }
          // Send unknown requestId first, then mismatched response tag
          t.onmessage?.(
            new MessageEvent<WorkerResponseMessage>("message", {
              data: {
                requestId: 99999,
                type: "run",
                result: { ok: false, error: { kind: "WorkerProtocolFault", detail: "stray" } },
              },
            }),
          );
          const wrongType = req.type === "compile" ? "run" : "compile";
          if (wrongType === "run") {
            t.onmessage?.(
              new MessageEvent<WorkerResponseMessage>("message", {
                data: {
                  requestId: req.requestId,
                  type: "run",
                  result: {
                    ok: true,
                    value: { ok: true, exitCode: 0, stdout: "", stderr: "", durationMs: 1 },
                  },
                },
              }),
            );
          } else {
            t.onmessage?.(
              new MessageEvent<WorkerResponseMessage>("message", {
                data: {
                  requestId: req.requestId,
                  type: "compile",
                  result: {
                    ok: false,
                    error: { kind: "WorkerProtocolFault", detail: "mismatch" },
                  },
                },
              }),
            );
          }
        },
        terminate(): void {
          // no-op
        },
      };
      activeMockTransport = t;
      return t;
    }, 25);

    const p1 = faultClient.compile({
      language: "coblang",
      standard: "cobol2023",
      asmTarget: "wat",
      optLevel: "O3",
      code: "x",
    });
    const p2 = faultClient.run({
      language: "coblang",
      standard: "cobol2023",
      optLevel: "O3",
      code: "x",
    });
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(!r1.ok && r1.error.kind === "WorkerTimeout").toBe(true);
    expect(!r2.ok && r2.error.kind === "WorkerTimeout").toBe(true);

    mode = "mismatch";
    expect(
      (
        await faultClient.compile({
          language: "coblang",
          standard: "cobol2023",
          asmTarget: "wat",
          optLevel: "O3",
          code: "x",
        })
      ).ok,
    ).toBe(false);
    expect(
      (
        await faultClient.run({
          language: "coblang",
          standard: "cobol2023",
          optLevel: "O3",
          code: "x",
        })
      ).ok,
    ).toBe(false);
    expect(
      (
        await faultClient.debugCommand({
          language: "coblang",
          standard: "cobol2023",
          asmTarget: "wat",
          optLevel: "O3",
          code: "x",
          breakpoints: [],
          action: "start",
        })
      ).ok,
    ).toBe(false);

    mode = "error";
    expect(
      (
        await faultClient.run({
          language: "coblang",
          standard: "cobol2023",
          optLevel: "O3",
          code: "x",
        })
      ).ok,
    ).toBe(false);
    expect(
      (
        await faultClient.debugCommand({
          language: "coblang",
          standard: "cobol2023",
          asmTarget: "wat",
          optLevel: "O3",
          code: "x",
          breakpoints: [],
          action: "start",
        })
      ).ok,
    ).toBe(false);

    mode = "hang";
    void faultClient.run({
      language: "coblang",
      standard: "cobol2023",
      optLevel: "O3",
      code: "x",
    });
    expect(activeMockTransport).not.toBeNull();
    faultClient.dispose();
  });

  it("exercises WasmModuleLoader validation, streaming fallback, cache, router autoload/fallback, and 128 MiB instance recycling", async () => {
    expect(parseWasmAssetManifest(null).ok).toBe(false);
    expect(parseWasmAssetManifest({ schemaVersion: 2 }).ok).toBe(false);
    expect(
      parseWasmAssetManifest({ schemaVersion: 1, generatedAt: "now", abiVersion: 99 }).ok,
    ).toBe(false);
    expect(
      parseWasmAssetManifest({
        schemaVersion: 1,
        generatedAt: "now",
        abiVersion: 1,
        compilers: [],
      }).ok,
    ).toBe(false);
    expect(
      parseWasmAssetManifest({
        schemaVersion: 1,
        generatedAt: "now",
        abiVersion: 1,
        compilers: { coblang: "bad" },
      }).ok,
    ).toBe(false);
    expect(
      parseWasmAssetManifest({
        schemaVersion: 1,
        generatedAt: "now",
        abiVersion: 1,
        compilers: { coblang: { crateName: "c", byteLength: 0 } },
      }).ok,
    ).toBe(false);
    expect(
      parseWasmAssetManifest({
        schemaVersion: 1,
        generatedAt: "now",
        abiVersion: 1,
        compilers: {
          coblang: {
            crateName: "c",
            wasmFile: "c.wasm",
            url: "/c.wasm",
            abiVersion: 2,
            version: "0.1.0",
            gitCommit: "abc",
            byteLength: 10,
            sha256: "00",
          },
        },
      }).ok,
    ).toBe(false);

    const validManifestRes = parseWasmAssetManifest({
      schemaVersion: 1,
      generatedAt: "now",
      abiVersion: 1,
      compilers: {
        unknown_lang_ignored: { anything: true },
        rook: {
          crateName: "rook-wasm",
          wasmFile: "rook_wasm.wasm",
          url: "/wasm/rook_wasm.wasm",
          abiVersion: 1,
          version: "0.0.1",
          gitCommit: "abc",
          byteLength: 128,
          sha256: "ff",
        },
      },
    });
    expect(validManifestRes.ok).toBe(true);

    expect(resolveWasmBinaryUrl("./wasm/manifest.json", "https://cdn.example/a.wasm", "a.wasm")).toBe(
      "https://cdn.example/a.wasm",
    );
    expect(resolveWasmBinaryUrl("http://cdn.example/manifest.json", "/a.wasm", "a.wasm")).toBe(
      "http://cdn.example/a.wasm",
    );
    expect(resolveWasmBinaryUrl("manifest.json", "a.wasm", "a.wasm")).toBe("a.wasm");

    expect(formatBackendReadinessBadge(new Set(["coblang", "rook", "olang"]), "coblang")).toBe(
      "100% Live WASM",
    );
    expect(formatBackendReadinessBadge(new Set(["rook"]), "rook")).toBe("Live WASM");
    expect(formatBackendReadinessBadge(new Set(["rook"]), "olang")).toBe("Standalone Preview");

    // Default constructor options + compileStreaming global absent branch
    const savedCompileStreaming = WebAssembly.compileStreaming;
    Reflect.deleteProperty(WebAssembly, "compileStreaming");
    try {
      const noStreamLoader = new WasmModuleLoader({
        fetchFn: () => Promise.reject(new Error("network down")),
      });
      expect((await noStreamLoader.loadManifest()).ok).toBe(false);
    } finally {
      WebAssembly.compileStreaming = savedCompileStreaming;
    }

    // Default fetchFn fallback branch
    const savedFetch = globalThis.fetch;
    globalThis.fetch = (): Promise<Response> =>
      Promise.resolve(new Response("err", { status: 500 }));
    try {
      const defaultLoader = new WasmModuleLoader();
      expect((await defaultLoader.compileLanguageModule("coblang")).ok).toBe(false);
    } finally {
      globalThis.fetch = savedFetch;
    }

    // Invalid manifest JSON schema via HTTP 200
    const badSchemaLoader = new WasmModuleLoader({
      fetchFn: () =>
        Promise.resolve(
          new Response(JSON.stringify({ schemaVersion: 99 }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        ),
    });
    expect((await badSchemaLoader.instantiateLanguageExports("coblang")).ok).toBe(false);

    // Loader with staged coblang (HTTP 404), staged rook (corrupt WASM), staged olang (missing exports / wrong ABI / throw)
    const emptyWasm = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
    const wrongAbiWasm = buildMinimalPassglassAbiWasm(9);
    const validAbiWasm = buildMinimalPassglassAbiWasm(1);
    let olangBin: Uint8Array = emptyWasm;

    const multiCaseManifest = {
      schemaVersion: 1,
      abiVersion: 1,
      generatedAt: "now",
      compilers: {
        coblang: {
          crateName: "c",
          wasmFile: "missing.wasm",
          url: "/missing.wasm",
          abiVersion: 1,
          version: "1",
          gitCommit: "g",
          byteLength: 8,
          sha256: "s",
        },
        olang: {
          crateName: "o",
          wasmFile: "o.wasm",
          url: "/o.wasm",
          abiVersion: 1,
          version: "1",
          gitCommit: "g",
          byteLength: 8,
          sha256: "s",
        },
      },
    };

    const makeLoader = (
      streamingThrow: boolean,
    ): WasmModuleLoader =>
      new WasmModuleLoader({
        manifestUrl: "./wasm/manifest.json",
        ...(streamingThrow
          ? {
              compileStreamingFn: (): Promise<WebAssembly.Module> =>
                Promise.reject(new Error("bad MIME")),
            }
          : {}),
        fetchFn: (url: string): Promise<Response> => {
          if (url.endsWith("manifest.json")) {
            return Promise.resolve(new Response(JSON.stringify(multiCaseManifest), { status: 200 }));
          }
          if (url.endsWith("missing.wasm")) {
            return Promise.resolve(new Response("nope", { status: 404 }));
          }
          return Promise.resolve(new Response(new Uint8Array(olangBin), { status: 200 }));
        },
      });

    // Unstaged `rook`, 404 `coblang`, corrupt `olang`, missing exports `olang`, wrong ABI `olang`, valid `olang` via streaming fallback
    const l1 = makeLoader(true);
    expect((await l1.compileLanguageModule("rook")).ok).toBe(false);
    expect((await l1.compileLanguageModule("coblang")).ok).toBe(false);
    olangBin = new Uint8Array([1, 2, 3]);
    expect((await l1.compileLanguageModule("olang")).ok).toBe(false);

    olangBin = emptyWasm;
    expect((await makeLoader(true).instantiateLanguageExports("olang")).ok).toBe(false);

    olangBin = wrongAbiWasm;
    expect((await makeLoader(true).instantiateLanguageExports("olang")).ok).toBe(false);

    // WebAssembly.instantiate trap via start section calling unreachable
    const trapOnStartWasm = new Uint8Array([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
      ...wasmSection(1, [1, 0x60, 0, 0]),
      ...wasmSection(3, [1, 0]),
      ...wasmSection(8, [0]), // start function 0
      ...wasmSection(10, [1, 3, 0, 0x00, 0x0b]), // unreachable
    ]);
    olangBin = trapOnStartWasm;
    expect((await makeLoader(false).instantiateLanguageExports("olang")).ok).toBe(false);

    olangBin = validAbiWasm;
    const okLoader = makeLoader(true);
    const expOk = await okLoader.instantiateLanguageExports("olang");
    expect(expOk.ok).toBe(true);
    expect(okLoader.getVerifiedLanguages().has("olang")).toBe(true);

    // Router with failing loader falls back to StandaloneCompilerBackend; router with working loader triggers reinstantiateFn on memory cap
    const fallbackRouter = new CompilerWorkerRouter(new StandaloneCompilerBackend(), l1);
    const fbResp = await fallbackRouter.handleMessage({
      requestId: 1,
      type: "run",
      payload: { language: "rook", standard: "r4.6", optLevel: "O2", code: 'cat("fb")' },
    });
    expect(fbResp.type === "run" && fbResp.result.ok).toBe(true);

    // Test 128 MiB instance recycling (`maxLinearMemoryBytes: 16`) with both Ok and Err reinstantiateFn
    if (expOk.ok) {
      let allowReinst = true;
      const recyclableBridge = new WasmLinearMemoryBridge("olang", expOk.value, {
        maxLinearMemoryBytes: 16,
        reinstantiateFn: () =>
          allowReinst
            ? okLoader.instantiateLanguageExports("olang")
            : Promise.resolve({
                ok: false,
                error: { kind: "WasmLoadFailed", language: "olang", detail: "fail" },
              }),
      });
      await recyclableBridge.compile({
        language: "olang",
        standard: "ocaml5.5",
        asmTarget: "wat",
        optLevel: "O2",
        code: "let x = 1",
      });
      expect(recyclableBridge.getResetCount()).toBe(1);

      allowReinst = false;
      await recyclableBridge.compile({
        language: "olang",
        standard: "ocaml5.5",
        asmTarget: "wat",
        optLevel: "O2",
        code: "let x = 1",
      });
      expect(recyclableBridge.getResetCount()).toBe(1);
    }

    // Exercise router's internal reinstantiateFn lambda by setting maxLinearMemoryBytes = 16 and handling a compile RPC
    const liveRouter = new CompilerWorkerRouter(new StandaloneCompilerBackend(), okLoader, 16);
    await liveRouter.preloadAllLanguages();
    await liveRouter.handleMessage({
      requestId: 2,
      type: "compile",
      payload: {
        language: "olang",
        standard: "ocaml5.5",
        asmTarget: "wat",
        optLevel: "O2",
        code: "let x = 1",
      },
    });
  });

  it("exercises full WASI Preview 1 syscall table, MemoryVfs, CobolScreenBuffer, zero-copy views, SVG plot, and WasmLinearMemoryBridge normalizer branches", async () => {
    // MemoryVfs edge branches
    const vfs = new MemoryVfs();
    vfs.writeFile("/raw.bin", new Uint8Array([1, 2, 3]));
    expect(vfs.readFileBytes("/raw.bin")?.byteLength).toBe(3);
    expect(vfs.readFileBytes("/nope")).toBeNull();
    expect(vfs.readFileText("/nope")).toBeNull();
    expect(vfs.readSequentialRecords("/nope", "line")).toEqual([]);
    vfs.writeFile("/nonl.txt", "lineA\nlineB");
    expect(vfs.readSequentialRecords("/nonl.txt", "line")).toEqual(["lineA", "lineB"]);
    expect(vfs.writeDescriptor(999, new Uint8Array([1]))).toBe(false);
    expect(vfs.readDescriptor(999, 4)).toBeNull();
    const fd3 = vfs.openDescriptor("/io.dat");
    const fdExisting = vfs.openDescriptor("/io.dat");
    expect(fdExisting).toBeGreaterThan(fd3);
    expect(vfs.writeDescriptor(fd3, new TextEncoder().encode("HELLO"))).toBe(true);
    expect(new TextDecoder().decode(vfs.readDescriptor(fdExisting, 5) ?? new Uint8Array())).toBe(
      "HELLO",
    );

    const screen = new CobolScreenBuffer();
    screen.writeAt(1, 1, "");
    expect(screen.hasContent()).toBe(false);

    expect(decodeHexWasmBytes("").ok).toBe(false);
    expect(decodeHexWasmBytes("abc").ok).toBe(false);
    expect(decodeHexWasmBytes("zz").ok).toBe(false);
    expect(decodeBase64WasmBytes("   ").ok).toBe(false);
    expect(decodeBase64WasmBytes("%%%not_base64%%%").ok).toBe(false);

    const smallMem = new WebAssembly.Memory({ initial: 1 });
    expect(viewZeroCopyF64Vector(smallMem, 3, 2).ok).toBe(false);
    expect(viewZeroCopyF64Vector(smallMem, 0, 100000).ok).toBe(false);
    expect(viewZeroCopyI32Vector(smallMem, 2, 2).ok).toBe(false);
    expect(viewZeroCopyI32Vector(smallMem, -4, 2).ok).toBe(false);

    expect(buildRookPlotSvgPreview("x <- 1:4", [1, 2, 3])).toBeNull();
    expect(buildRookPlotSvgPreview("plot(x)", [Number.NaN])).toBeNull();
    expect(buildRookPlotSvgPreview("hist(x)", [5, 5, 5])).toContain("<svg");
    expect(buildRookPlotSvgPreview("lines(x)", [9, 3, 7])).toContain("<polyline");
    expect(formatOcamlUncaughtException("Fatal error: exception Exit")).toBe(
      "Fatal error: exception Exit",
    );

    // Build a real WASI Preview 1 guest .wasm exercising ALL 9 WASI syscalls + host_screen_write + extra exported symbol + proc_exit(7)
    // Types:
    // 0: (i32, i32, i32, i32) -> i32  (fd_write, fd_read, host_screen_write)
    // 1: (i32, i32) -> i32            (environ_sizes_get, environ_get, args_sizes_get, args_get, random_get)
    // 2: (i32, i64, i32) -> i32       (clock_time_get)
    // 3: (i32) -> ()                  (proc_exit)
    // 4: () -> i32                    (_start, extra_export)
    const typeSec = wasmSection(1, [
      5,
      0x60, 4, 0x7f, 0x7f, 0x7f, 0x7f, 1, 0x7f,
      0x60, 2, 0x7f, 0x7f, 1, 0x7f,
      0x60, 3, 0x7f, 0x7e, 0x7f, 1, 0x7f,
      0x60, 1, 0x7f, 0,
      0x60, 0, 1, 0x7f,
    ]);
    const impList = [
      [...wasmStr("wasi_snapshot_preview1"), ...wasmStr("fd_write"), 0x00, 0], // fn 0
      [...wasmStr("wasi_snapshot_preview1"), ...wasmStr("fd_read"), 0x00, 0], // fn 1
      [...wasmStr("wasi_snapshot_preview1"), ...wasmStr("environ_sizes_get"), 0x00, 1], // fn 2
      [...wasmStr("wasi_snapshot_preview1"), ...wasmStr("environ_get"), 0x00, 1], // fn 3
      [...wasmStr("wasi_snapshot_preview1"), ...wasmStr("args_sizes_get"), 0x00, 1], // fn 4
      [...wasmStr("wasi_snapshot_preview1"), ...wasmStr("args_get"), 0x00, 1], // fn 5
      [...wasmStr("wasi_snapshot_preview1"), ...wasmStr("clock_time_get"), 0x00, 2], // fn 6
      [...wasmStr("wasi_snapshot_preview1"), ...wasmStr("random_get"), 0x00, 1], // fn 7
      [...wasmStr("wasi_snapshot_preview1"), ...wasmStr("proc_exit"), 0x00, 3], // fn 8
      [...wasmStr("env"), ...wasmStr("host_screen_write"), 0x00, 0], // fn 9
    ];
    const importSec = wasmSection(2, [impList.length, ...impList.flat()]);
    const funcSec = wasmSection(3, [2, 4, 4]); // fn 10 (_start), fn 11 (my_wasm_export)
    const memSec = wasmSection(5, [1, 0x00, 1]);
    const exportSec = wasmSection(7, [
      3,
      ...wasmStr("memory"), 0x02, 0,
      ...wasmStr("_start"), 0x00, 10,
      ...wasmStr("my_wasm_export"), 0x00, 11,
    ]);
    // Memory layout at offset 0: iovec = { ptr: 16, len: 4 } -> [16,0,0,0, 4,0,0,0] + "DATA" at 16
    const i32c = (val: number): number[] => {
      const out: number[] = [];
      let v = val;
      let more = true;
      while (more) {
        let byte = v & 0x7f;
        v >>= 7;
        const signBit = (byte & 0x40) !== 0;
        if ((v === 0 && !signBit) || (v === -1 && signBit)) {
          more = false;
        } else {
          byte |= 0x80;
        }
        out.push(byte);
      }
      return [0x41, ...out];
    };
    const startInstrs = [
      0,
      // fd_write(1, 0, 1, 32) -> stdout "DATA"
      ...i32c(1), ...i32c(0), ...i32c(1), ...i32c(32), 0x10, 0, 0x1a,
      // fd_write(2, 0, 1, 32) -> stderr "DATA"
      ...i32c(2), ...i32c(0), ...i32c(1), ...i32c(32), 0x10, 0, 0x1a,
      // fd_write(3, 0, 1, 32) -> vfs fd 3
      ...i32c(3), ...i32c(0), ...i32c(1), ...i32c(32), 0x10, 0, 0x1a,
      // fd_write(99, 0, 1, 32) -> EBADF
      ...i32c(99), ...i32c(0), ...i32c(1), ...i32c(32), 0x10, 0, 0x1a,
      // fd_read(0, 0, 1, 32) -> stdin
      ...i32c(0), ...i32c(0), ...i32c(1), ...i32c(32), 0x10, 1, 0x1a,
      // fd_read(3, 0, 1, 32) -> vfs fd 3
      ...i32c(3), ...i32c(0), ...i32c(1), ...i32c(32), 0x10, 1, 0x1a,
      // fd_read(99, 0, 1, 32) -> EBADF
      ...i32c(99), ...i32c(0), ...i32c(1), ...i32c(32), 0x10, 1, 0x1a,
      // environ_sizes_get(64, 68) & environ_get(72, 96)
      ...i32c(64), ...i32c(68), 0x10, 2, 0x1a,
      ...i32c(72), ...i32c(96), 0x10, 3, 0x1a,
      // args_sizes_get(128, 132) & args_get(136, 160)
      ...i32c(128), ...i32c(132), 0x10, 4, 0x1a,
      ...i32c(136), ...i32c(160), 0x10, 5, 0x1a,
      // clock_time_get(0, 1000n, 200)
      ...i32c(0), 0x42, 0xe8, 0x07, ...i32c(200), 0x10, 6, 0x1a,
      // random_get(220, 8)
      ...i32c(220), ...i32c(8), 0x10, 7, 0x1a,
      // host_screen_write(2, 4, 16, 4)
      ...i32c(2), ...i32c(4), ...i32c(16), ...i32c(4), 0x10, 9, 0x1a,
      // proc_exit(7)
      ...i32c(7), 0x10, 8,
      ...i32c(0),
      0x0b,
    ];
    const extraInstrs = [0, 0x41, 42, 0x0b];
    const codeSec = wasmSection(10, [
      2,
      ...uleb(startInstrs.length),
      ...startInstrs,
      ...uleb(extraInstrs.length),
      ...extraInstrs,
    ]);
    const dataPayload = [
      16, 0, 0, 0, 4, 0, 0, 0, // iovec at 0 -> ptr=16, len=4
      0, 0, 0, 0, 0, 0, 0, 0,
      0x44, 0x41, 0x54, 0x41, // "DATA" at 16
    ];
    const dataSec = wasmSection(11, [1, 0, 0x41, 0, 0x0b, dataPayload.length, ...dataPayload]);
    const wasiGuestWasm = new Uint8Array([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
      ...typeSec,
      ...importSec,
      ...funcSec,
      ...memSec,
      ...exportSec,
      ...codeSec,
      ...dataSec,
    ]);

    const sandboxVfs = new MemoryVfs();
    sandboxVfs.openDescriptor("/out.txt"); // fd = 3
    const wasiRes = await executeGuestWasmSandbox(wasiGuestWasm, {
      language: "coblang",
      stdin: "IN12",
      args: ["prog", "--fast"],
      envVars: ["TZ=UTC"],
      vfs: sandboxVfs,
    });
    expect(wasiRes.ok).toBe(true);
    if (wasiRes.ok) {
      expect(wasiRes.value.exitCode).toBe(7);
      expect(wasiRes.value.screenOutput).toContain("[COBOL 24x80 SCREEN SECTION]");
      expect(wasiRes.value.exportedSymbols).toContain("my_wasm_export");
      expect(wasiRes.value.vfsFiles?.["/out.txt"]).toBe("DATA");
    }

    // Explicit non-callable entrySymbol & olang trap formatting
    const nonCallableEntry = await executeGuestWasmSandbox(wasiGuestWasm, {
      language: "coblang",
      entrySymbol: "memory",
    });
    expect(nonCallableEntry.ok && nonCallableEntry.value.exitCode === 0).toBe(true);

    const olangTrap = await executeGuestWasmSandbox(buildGuestExecutableWasm(0, true), {
      language: "olang",
    });
    expect(
      !olangTrap.ok &&
        olangTrap.error.kind === "WasmAbiFault" &&
        olangTrap.error.detail.startsWith("Fatal error: exception"),
    ).toBe(true);

    // WasmLinearMemoryBridge pure helper & edge normalization tests
    expect(extractExpandableElements("42")).toEqual([]);
    expect(extractExpandableElements("c(1, 2, 3)")).toEqual(["1", "2", "3"]);
    expect(extractExpandableElements("[10; 20; 30]")).toEqual(["10", "20", "30"]);
    expect(extractExpandableElements("[: 7; 8 :]")).toEqual(["7", "8"]);
    expect(extractExpandableElements("[99]")).toEqual([]);

    expect(formatRookTypeHeader("data.frame", 2, [5, 2])).toBe("data.frame [5 x 2]");
    expect(formatRookTypeHeader("double", 4, ["bad"])).toBe("double [1:4]");
    expect(formatRookTypeHeader("closure", 1, null)).toBe("closure");
    expect(formatRookTypeHeader("double", 1, null)).toBe("double [1]");

    expect(mapStopReason("whatever", true)).toBe("finished");
    expect(mapStopReason(123, false)).toBe("step");
    expect(mapStopReason("initial", false)).toBe("entry");
    expect(mapStopReason("breakpoint_hit", false)).toBe("breakpoint");
    expect(mapStopReason("beginning_of_history", false)).toBe("beginning_of_history");
    expect(mapStopReason("uncaught_exception", false)).toBe("runtime_error");
    expect(mapStopReason("finished", false)).toBe("finished");
    expect(mapStopReason("paused", false)).toBe("step");

    expect(lookupAsmInstructionAtRange("", [1, 2])).toBe("nop");
    expect(lookupAsmInstructionAtRange("   \n  i32.add  ", [1, 2])).toBe("i32.add");
    expect(detectCompilerPassBadges("rook", "cow retain", "vector", "f64x2")).toContain(
      "COW Refcount Elided",
    );
    expect(detectCompilerPassBadges("coblang", "plain", "plain", "nop")).toEqual([]);
    expect(detectCompilerPassBadges("olang", "plain", "plain", "nop")).toEqual([]);

    // Cover remaining JSON normalizer edge variants (`[non-object]`, olang error run/debug, rook fuelExhausted, coblang close/rook dispose on restart)
    const mem = new WebAssembly.Memory({ initial: 1 });
    let respPayload: unknown = [];
    let statusCode = 0;
    const normExports: PassglassWasmExports = {
      memory: mem,
      passglass_abi_version: () => 1,
      passglass_alloc: () => 64,
      passglass_free: () => undefined,
      passglass_compile_json: () => {
        const b = new TextEncoder().encode(JSON.stringify(respPayload));
        new Uint8Array(mem.buffer, 2048, b.byteLength).set(b);
        return statusCode;
      },
      passglass_run_json: () => {
        const b = new TextEncoder().encode(JSON.stringify(respPayload));
        new Uint8Array(mem.buffer, 2048, b.byteLength).set(b);
        return statusCode;
      },
      passglass_debug_json: () => {
        const b = new TextEncoder().encode(JSON.stringify(respPayload));
        new Uint8Array(mem.buffer, 2048, b.byteLength).set(b);
        return statusCode;
      },
      passglass_result_ptr: () => 2048,
      passglass_result_len: () => new TextEncoder().encode(JSON.stringify(respPayload)).byteLength,
    };

    const cobB = new WasmLinearMemoryBridge("coblang", normExports);
    const rookB = new WasmLinearMemoryBridge("rook", normExports);
    const olangB = new WasmLinearMemoryBridge("olang", normExports);

    // Non-object array JSON response across compile, run, debug
    expect(
      (
        await cobB.compile({
          language: "coblang",
          standard: "cobol2023",
          asmTarget: "wat",
          optLevel: "O2",
          code: "x",
        })
      ).ok,
    ).toBe(false);
    expect(
      (await cobB.run({ language: "coblang", standard: "cobol2023", optLevel: "O2", code: "x" }))
        .ok,
    ).toBe(false);
    expect(
      (
        await cobB.debugCommand({
          language: "coblang",
          standard: "cobol2023",
          asmTarget: "wat",
          optLevel: "O2",
          code: "x",
          breakpoints: [],
          action: "start",
        })
      ).ok,
    ).toBe(false);

    // Diagnostic severities (warning/info/error + non-object item) & correlation skip item
    respPayload = {
      ok: true,
      mlir: "m",
      llvmIr: "l",
      asm: "a",
      diagnostics: [
        "skip",
        { severity: "warning", code: "W", message: "w", line: 1, column: 1 },
        { severity: "note", code: "I", message: "i", line: 1, column: 1 },
        { severity: "error", code: "E", message: "e", line: 1, column: 1 },
      ],
      lineCorrelations: ["skip", { sourceLine: 1, mlirRange: null, llvmRange: [1, 1], asmRange: [1, 1] }],
    };
    const diagArt = await rookB.compile({
      language: "rook",
      standard: "r4.6",
      asmTarget: "wat",
      optLevel: "O2",
      code: "x",
    });
    expect(diagArt.ok && diagArt.value.diagnostics.length === 3).toBe(true);

    // Rook lints default warning severity + error fallback without message
    respPayload = {
      ok: true,
      hlrir: "h",
      rir: "r",
      mlir: "m",
      llvmIr: "l",
      wat: "w",
      lints: [{ rule: "R46", line: 1, col: 2, message: "lint msg" }],
      lineCorrelations: [],
    };
    const rookLintArt = await rookB.compile({
      language: "rook",
      standard: "r4.6",
      asmTarget: "aarch64",
      optLevel: "O2",
      code: "x",
    });
    expect(rookLintArt.ok && rookLintArt.value.diagnostics[0]?.severity === "warning").toBe(true);

    statusCode = 2;
    respPayload = { ok: false, diagnostics: [], message: "syntax err" };
    const statusErrCompile = await rookB.compile({
      language: "rook",
      standard: "r4.6",
      asmTarget: "wat",
      optLevel: "O2",
      code: "x",
    });
    expect(statusErrCompile.ok && !statusErrCompile.value.ok).toBe(true);

    // Status != 0 with resLen === 0 branch
    const zeroLenExports: PassglassWasmExports = {
      ...normExports,
      passglass_run_json: () => 5,
      passglass_result_len: () => 0,
    };
    expect(
      (
        await new WasmLinearMemoryBridge("rook", zeroLenExports).run({
          language: "rook",
          standard: "r4.6",
          optLevel: "O2",
          code: "x",
        })
      ).ok,
    ).toBe(false);

    statusCode = 0;
    // Olang run error (with stderr vs diagnostics fallback) + Olang debug error + Olang debug breakpoints startMode & compound variables
    respPayload = {
      status: "error",
      stdout: "",
      stderr: "",
      diagnostics: [{ message: "unbound value y", line: 2, column: 4 }],
    };
    const olangRunErr = await olangB.run({
      language: "olang",
      standard: "ocaml5.5",
      optLevel: "O2",
      code: "y",
    });
    expect(olangRunErr.ok && !olangRunErr.value.ok && olangRunErr.value.stderr.includes("unbound")).toBe(
      true,
    );

    respPayload = { status: "error", stdout: "", stderr: "explicit stderr", diagnostics: [] };
    const olangRunErr2 = await olangB.run({
      language: "olang",
      standard: "ocaml5.5",
      optLevel: "O2",
      code: "y",
    });
    expect(olangRunErr2.ok && olangRunErr2.value.stderr === "explicit stderr").toBe(true);

    // Rook fuelExhausted true & value fallback when stdout is empty
    respPayload = { ok: true, fuelExhausted: true, stdout: "", value: "[1] 99" };
    const rookFuel = await rookB.run({
      language: "rook",
      standard: "r4.6",
      optLevel: "O2",
      code: "99",
    });
    expect(rookFuel.ok && !rookFuel.value.ok && rookFuel.value.stdout === "[1] 99\n").toBe(true);

    // Coblang/Rook structured run error (`rendered` vs `error`)
    respPayload = { ok: false, rendered: "pretty diag", message: "m" };
    const rookRunErr = await rookB.run({
      language: "rook",
      standard: "r4.6",
      optLevel: "O2",
      code: "bad",
    });
    expect(rookRunErr.ok && rookRunErr.value.stderr === "pretty diag").toBe(true);

    respPayload = { ok: false, error: "cob err" };
    const cobRunErr = await cobB.run({
      language: "coblang",
      standard: "cobol2023",
      optLevel: "O2",
      code: "bad",
    });
    expect(cobRunErr.ok && cobRunErr.value.stderr === "cob err").toBe(true);

    // Debug edge paths: olang error status, olang compound variable + unitless frame + stop wire payload, coblang/rook restart closing existing session + debug error
    respPayload = { status: "error", sessionId: 0, stopReason: "error" };
    const olangDbgErr = await olangB.debugCommand({
      language: "olang",
      standard: "ocaml5.5",
      asmTarget: "wat",
      optLevel: "O2",
      code: "bad",
      breakpoints: [2],
      action: "start",
    });
    expect(olangDbgErr.ok && olangDbgErr.value.stopReason === "runtime_error").toBe(true);

    respPayload = {
      status: "ok",
      sessionId: 3,
      stopReason: "breakpoint_hit",
      stepCount: 2,
      currentLine: 4,
      correlation: null,
      variables: [
        "skip",
        { name: "xs", ocamlType: "int list", value: "[1; 2; 3]", scope: "local" },
      ],
      callStack: ["skip", { funcName: "f", line: 4, pc: 1 }],
      stdout: "",
    };
    const olangDbgOk = await olangB.debugCommand({
      language: "olang",
      standard: "ocaml5.5",
      asmTarget: "wat",
      optLevel: "O2",
      code: "let xs = [1;2;3]",
      breakpoints: [4],
      action: "start",
    });
    expect(olangDbgOk.ok && olangDbgOk.value.variables[0]?.elements?.length === 3).toBe(true);
    // Stop olang while sessionId === 3 is active (exercises closeExistingGuestSessionBestEffort for olang)
    await olangB.debugCommand({
      language: "olang",
      standard: "ocaml5.5",
      asmTarget: "wat",
      optLevel: "O2",
      code: "let xs = [1;2;3]",
      breakpoints: [],
      action: "stop",
    });

    // Restart coblang & rook sessions while active to exercise closeExistingGuestSessionBestEffort + THRU callStack + rook frameBindings/callStack + debug ok:false
    respPayload = {
      ok: true,
      sessionId: 11,
      halted: false,
      stepCount: 1,
      currentLine: 8,
      watches: ["skip", { name: "G", level: 1, depth: 0, byteSize: 4 }],
      callStack: [
        "skip",
        { paragraph: "P1", thruParagraph: "P1-EXIT", targetLine: 8 },
        { paragraph: "P2", thruParagraph: "P2", targetLine: 9 },
      ],
    };
    await cobB.debugCommand({
      language: "coblang",
      standard: "cobol2023",
      asmTarget: "wat",
      optLevel: "O2",
      code: "x",
      breakpoints: [],
      action: "start",
    });
    // Restart triggers close on sessionId 11, and test ok:false debug error response
    respPayload = { ok: false, error: "bad session" };
    const cobDbgErr = await cobB.debugCommand({
      language: "coblang",
      standard: "cobol2023",
      asmTarget: "wat",
      optLevel: "O2",
      code: "x",
      breakpoints: [],
      action: "start",
    });
    expect(cobDbgErr.ok && cobDbgErr.value.stopReason === "runtime_error").toBe(true);
    respPayload = { ok: false, message: "rook dbg message" };
    const rookDbgErrMsg = await rookB.debugCommand({
      language: "rook",
      standard: "r4.6",
      asmTarget: "wat",
      optLevel: "O2",
      code: "x",
      breakpoints: [],
      action: "start",
    });
    expect(rookDbgErrMsg.ok && rookDbgErrMsg.value.stopReason === "runtime_error").toBe(true);
    // Also exercise buildDebugWirePayload action: "stop" when activeSessionId === null
    await cobB.debugCommand({
      language: "coblang",
      standard: "cobol2023",
      asmTarget: "wat",
      optLevel: "O2",
      code: "x",
      breakpoints: [],
      action: "stop",
    });
    await rookB.debugCommand({
      language: "rook",
      standard: "r4.6",
      asmTarget: "wat",
      optLevel: "O2",
      code: "x",
      breakpoints: [],
      action: "stop",
    });

    respPayload = {
      ok: true,
      sessionId: 22,
      completed: false,
      stepOrdinal: 1,
      sourceLine: 3,
      highlight: null,
      frameBindings: ["skip", { name: "v", typeTag: "double", length: 2, preview: "c(1, 2)" }],
      globalBindings: [{ name: "v", typeTag: "double", length: 2, preview: "c(1, 2)" }],
      callStack: ["skip", { call: "fn(1)", line: 3 }],
    };
    const rookDbgOk = await rookB.debugCommand({
      language: "rook",
      standard: "r4.6",
      asmTarget: "wat",
      optLevel: "O2",
      code: "x",
      breakpoints: [3],
      action: "start",
    });
    expect(rookDbgOk.ok && rookDbgOk.value.stopReason === "breakpoint").toBe(true);
    // Restart rook while active triggers dispose on sessionId 22
    await rookB.debugCommand({
      language: "rook",
      standard: "r4.6",
      asmTarget: "wat",
      optLevel: "O2",
      code: "x",
      breakpoints: [],
      action: "start",
    });
  });
});
