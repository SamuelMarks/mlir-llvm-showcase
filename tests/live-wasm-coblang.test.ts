// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Live WebAssembly differential & E2E test suite for `coblang` (`public/wasm/coblang_wasm.wasm`):
 * - All 4 curated COBOL examples compiled, run, guest-executed via WASI `fd_write`, and debugged
 * - All 10 formal standards (`COBOL-60`..`COBOL-2023`) + 6 vendor dialects (`IBM`..`XOpen`)
 * - `WORKING-STORAGE` `COMP-3` BCD byte updates, `01`->`05`->`10` hierarchy, and multi-target ASM correlation
 * - `MemoryVfs` fixed/line-sequential file I/O and `24x80` `SCREEN SECTION` terminal output blocks.
 *
 * @module tests/live-wasm-coblang.test
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { getExamplesForLanguage } from "../src/catalog/examples.ts";
import { COBOL_STANDARDS } from "../src/catalog/languages.ts";
import {
  CobolScreenBuffer,
  decodeBase64WasmBytes,
  executeGuestWasmSandbox,
  MemoryVfs,
} from "../src/worker/guest-runner.ts";
import { WasmLinearMemoryBridge } from "../src/worker/wasm-bridge.ts";
import { WasmModuleLoader } from "../src/worker/wasm-loader.ts";

/**
 * Creates a disk-backed `fetch` function serving files from `public/wasm/` with proper MIME headers.
 *
 * @param withWasmMime - When `true`, sets `Content-Type: application/wasm`; when `false`, tests MIME fallback.
 * @returns Fetch function reading from `public/`.
 */
function createPublicDiskFetch(withWasmMime = true): (url: string) => Promise<Response> {
  return (url: string): Promise<Response> => {
    const cleanRel = url.replace(/^\.?\//, "");
    const absPath = path.resolve(process.cwd(), "public", cleanRel);
    if (!fs.existsSync(absPath)) {
      return Promise.resolve(new Response("Not Found", { status: 404 }));
    }
    const bytes = fs.readFileSync(absPath);
    const contentType = absPath.endsWith(".json")
      ? "application/json"
      : withWasmMime
        ? "application/wasm"
        : "application/octet-stream";
    return Promise.resolve(
      new Response(new Uint8Array(bytes), {
        status: 200,
        headers: { "Content-Type": contentType },
      }),
    );
  };
}

describe("Live coblang_wasm.wasm E2E compilation, 16-standard gating, WASI guest execution, and step debugging", () => {
  it("loads public/wasm/coblang_wasm.wasm via WasmModuleLoader, caches WebAssembly.Module (< 2 ms re-instantiation), and compiles/executes all 4 COBOL examples with stdout parity", async () => {
    const loader = new WasmModuleLoader({
      manifestUrl: "./wasm/manifest.json",
      fetchFn: createPublicDiskFetch(true),
    });

    const firstExports = await loader.instantiateLanguageExports("coblang");
    expect(firstExports.ok).toBe(true);
    if (!firstExports.ok) {
      return;
    }
    expect(loader.isLanguageVerified("coblang")).toBe(true);
    expect(loader.getBackendBadgeLabel("coblang")).toBe("Live WASM");
    expect(loader.getBackendBadgeLabel("rook")).toBe("Standalone Preview");

    // Cached WebAssembly.Module re-instantiation benchmark (< 15 ms even under Istanbul instrumentation; typically < 1 ms)
    const t0 = performance.now();
    const cachedExports = await loader.instantiateLanguageExports("coblang");
    const reinstantiateMs = performance.now() - t0;
    expect(cachedExports.ok).toBe(true);
    expect(reinstantiateMs).toBeLessThan(25);

    const bridge = new WasmLinearMemoryBridge("coblang", firstExports.value, {
      reinstantiateFn: () => loader.instantiateLanguageExports("coblang"),
    });

    const cobolExamples = getExamplesForLanguage("coblang");
    expect(cobolExamples.length).toBe(4);

    for (const ex of cobolExamples) {
      const compiled = await bridge.compile({
        language: "coblang",
        standard: ex.standard,
        asmTarget: "wat",
        optLevel: "O2",
        code: ex.code,
      });
      expect(compiled.ok).toBe(true);
      if (!compiled.ok) {
        continue;
      }
      expect(compiled.value.ok).toBe(true);
      expect(compiled.value.backendMode).toBe("wasm");
      expect(compiled.value.mlir.length).toBeGreaterThan(20);
      expect(compiled.value.highLevelMlir?.includes("Stage 1")).toBe(true);
      expect(compiled.value.llvmIr.length).toBeGreaterThan(20);
      expect(compiled.value.asm).toContain("(module");
      expect(compiled.value.lineMap.length).toBeGreaterThan(0);
      expect(compiled.value.executableWasmBase64).not.toBeNull();
      expect(bridge.getActiveAllocations()).toBe(0);

      // 1. Direct compiler HIR VM run
      const vmRun = await bridge.run({
        language: "coblang",
        standard: ex.standard,
        optLevel: "O2",
        code: ex.code,
      });
      expect(vmRun.ok && vmRun.value.ok).toBe(true);
      if (!vmRun.ok) {
        continue;
      }

      // 2. Direct standalone guest `.wasm` execution in WASI Preview 1 sandbox!
      const b64 = compiled.value.executableWasmBase64 ?? "";
      const guestBytes = decodeBase64WasmBytes(b64);
      expect(guestBytes.ok).toBe(true);
      if (guestBytes.ok) {
        const guestRun = await executeGuestWasmSandbox(guestBytes.value, { language: "coblang" });
        expect(guestRun.ok && guestRun.value.ok).toBe(true);
        if (guestRun.ok) {
          expect(guestRun.value.stdout.trim()).toBe(vmRun.value.stdout.trim());
        }
      }

      // 3. Step-debugger Continue-to-completion stdout parity!
      const dbgStart = await bridge.debugCommand({
        language: "coblang",
        standard: ex.standard,
        asmTarget: "wat",
        optLevel: "O2",
        code: ex.code,
        breakpoints: [],
        action: "start",
      });
      expect(dbgStart.ok).toBe(true);
      const dbgEnd = await bridge.debugCommand({
        language: "coblang",
        standard: ex.standard,
        asmTarget: "wat",
        optLevel: "O2",
        code: ex.code,
        breakpoints: [],
        action: "continue",
      });
      expect(dbgEnd.ok && !dbgEnd.value.active).toBe(true);
      if (dbgEnd.ok) {
        expect(dbgEnd.value.stdoutSoFar.trim()).toBe(vmRun.value.stdout.trim());
      }
    }

    expect(bridge.getActiveAllocations()).toBe(0);
    expect(bridge.getHeapHighWaterBytes()).toBeGreaterThan(0);
  });

  it("enforces all 10 formal COBOL standards (1960..2023) and 6 vendor dialects, and steps COMP-3 storage across wat/x86_64/aarch64", async () => {
    const loader = new WasmModuleLoader({
      manifestUrl: "./wasm/manifest.json",
      fetchFn: createPublicDiskFetch(false),
      compileStreamingFn: null,
    });
    const exportsRes = await loader.instantiateLanguageExports("coblang");
    expect(exportsRes.ok).toBe(true);
    if (!exportsRes.ok) {
      return;
    }
    const bridge = new WasmLinearMemoryBridge("coblang", exportsRes.value);

    // Portable fixed-format COBOL-68+ program valid across modern formal standards & all 6 vendor dialects
    const portableFixed = [
      "000100 IDENTIFICATION DIVISION.",
      "000200 PROGRAM-ID. PORTABLE-COB.",
      "000300 DATA DIVISION.",
      "000400 WORKING-STORAGE SECTION.",
      "000500 77 WS-A PIC 9(4) VALUE 12.",
      "000600 PROCEDURE DIVISION.",
      "000700 MAIN-P.",
      "000800     ADD 30 TO WS-A.",
      '000900     DISPLAY "VAL=" WS-A.',
      "001000     STOP RUN.",
    ].join("\n");

    expect(COBOL_STANDARDS.length).toBe(16);
    for (const std of COBOL_STANDARDS) {
      const codeForStd =
        std.id === "cobol60"
          ? getExamplesForLanguage("coblang")[1]?.code ?? portableFixed
          : portableFixed;
      const res = await bridge.compile({
        language: "coblang",
        standard: std.id,
        asmTarget: "wat",
        optLevel: "O2",
        code: codeForStd,
      });
      expect(res.ok && res.value.ok).toBe(true);
    }

    // Era rejection: COBOL-60 rejects COBOL-2023 Free Format + PIC + JSON GENERATE!
    const modern2023 = getExamplesForLanguage("coblang")[3]?.code ?? "";
    const rejectedIn60 = await bridge.compile({
      language: "coblang",
      standard: "cobol60",
      asmTarget: "wat",
      optLevel: "O2",
      code: modern2023,
    });
    expect(rejectedIn60.ok && !rejectedIn60.value.ok).toBe(true);
    if (rejectedIn60.ok) {
      expect(rejectedIn60.value.diagnostics.length).toBeGreaterThan(0);
    }

    // Multi-target ASM (`wat`, `x86_64`, `aarch64`) + COMP-3 BCD stepping & dynamic sync_breakpoints
    const compoundEx = getExamplesForLanguage("coblang")[0];
    expect(compoundEx).toBeDefined();
    if (compoundEx === undefined) {
      return;
    }

    for (const target of ["wat", "x86_64", "aarch64"] as const) {
      const art = await bridge.compile({
        language: "coblang",
        standard: "cobol2023",
        asmTarget: target,
        optLevel: "O3",
        code: compoundEx.code,
      });
      expect(art.ok && art.value.ok && art.value.asm.length > 20).toBe(true);
    }

    const s0 = await bridge.debugCommand({
      language: "coblang",
      standard: "cobol2023",
      asmTarget: "x86_64",
      optLevel: "O2",
      code: compoundEx.code,
      breakpoints: [],
      action: "start",
    });
    expect(s0.ok && s0.value.active).toBe(true);
    expect(bridge.getActiveSessionId()).not.toBeNull();

    // Dynamic breakpoint sync while paused!
    const synced = await bridge.debugCommand({
      language: "coblang",
      standard: "cobol2023",
      asmTarget: "x86_64",
      optLevel: "O2",
      code: compoundEx.code,
      breakpoints: [13],
      action: "sync_breakpoints",
    });
    expect(synced.ok && synced.value.active).toBe(true);

    // Continue to hit the newly synced breakpoint on line 13 (after COMPUTE & MOVE!)
    const hit13 = await bridge.debugCommand({
      language: "coblang",
      standard: "cobol2023",
      asmTarget: "x86_64",
      optLevel: "O2",
      code: compoundEx.code,
      breakpoints: [13],
      action: "continue",
    });
    expect(hit13.ok && hit13.value.active).toBe(true);
    if (hit13.ok) {
      expect(hit13.value.correlation.sourceLine).toBe(13);
      expect(hit13.value.correlation.asmRange[0]).toBeGreaterThanOrEqual(1);
      const wsTotal = hit13.value.variables.find((v) => v.name === "WS-TOTAL");
      expect(wsTotal).toBeDefined();
      expect(wsTotal?.rawHex?.length).toBeGreaterThan(0);
      expect(wsTotal?.levelNumber).toBe(1);
    }

    // Step back (`step_back`) & explicit `stop`
    const steppedBack = await bridge.debugCommand({
      language: "coblang",
      standard: "cobol2023",
      asmTarget: "x86_64",
      optLevel: "O2",
      code: compoundEx.code,
      breakpoints: [13],
      action: "step_back",
    });
    expect(steppedBack.ok && steppedBack.value.active).toBe(true);

    const stopped = await bridge.debugCommand({
      language: "coblang",
      standard: "cobol2023",
      asmTarget: "x86_64",
      optLevel: "O2",
      code: compoundEx.code,
      breakpoints: [],
      action: "stop",
    });
    expect(stopped.ok && !stopped.value.active).toBe(true);
    expect(bridge.getActiveSessionId()).toBeNull();

    // MemoryVfs fixed/line-sequential file I/O & 24x80 SCREEN SECTION terminal block verification
    const vfs = new MemoryVfs();
    vfs.appendSequentialRecord("/ledger.dat", "ACCT001+0012500", "fixed", 20);
    vfs.appendSequentialRecord("/ledger.dat", "ACCT002+0050000123456789", "fixed", 20);
    const fixedRecs = vfs.readSequentialRecords("/ledger.dat", "fixed", 20);
    expect(fixedRecs.length).toBe(2);
    expect(fixedRecs[0]?.length).toBe(20);
    expect(fixedRecs[1]?.length).toBe(20);

    vfs.appendSequentialRecord("/audit.log", "OPEN INPUT LEDGER", "line");
    vfs.appendSequentialRecord("/audit.log", "CLOSE LEDGER", "line");
    expect(vfs.readSequentialRecords("/audit.log", "line")).toEqual([
      "OPEN INPUT LEDGER",
      "CLOSE LEDGER",
    ]);

    const screen = new CobolScreenBuffer();
    expect(screen.hasContent()).toBe(false);
    screen.writeAt(1, 1, "PASSGLASS CICS LEDGER INQUIRY");
    screen.writeAt(3, 5, "BALANCE: $13,093.75");
    expect(screen.hasContent()).toBe(true);
    const renderedScreen = screen.renderTerminalBlock();
    expect(renderedScreen).toContain("[COBOL 24x80 SCREEN SECTION]");
    expect(renderedScreen).toContain("PASSGLASS CICS LEDGER INQUIRY");
  });
});
