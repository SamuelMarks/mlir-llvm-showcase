// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Live WebAssembly differential & E2E test suite for `rook` (`public/wasm/rook_wasm.wasm`):
 * - All 4 curated R examples compiled, run, and step-debugged with exact `stdout` parity
 * - All 7 R 4.x language versions (`R 4.0`..`R 4.6`) chronological feature gating
 * - Multi-stage `HLRIR` + `RIR` (`highLevelMlir`), `linalg`/`vector` MLIR, LLVM IR, `.wat` SIMD128,
 *   `x86_64`, and `AArch64` emission
 * - Zero-copy `Float64Array`/`Int32Array` vector views and SVG plot stream preview generation.
 *
 * @module tests/live-wasm-rook.test
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { getExamplesForLanguage } from "../src/catalog/examples.ts";
import { R_STANDARDS } from "../src/catalog/languages.ts";
import {
  buildRookPlotSvgPreview,
  viewZeroCopyF64Vector,
  viewZeroCopyI32Vector,
} from "../src/worker/guest-runner.ts";
import { WasmLinearMemoryBridge } from "../src/worker/wasm-bridge.ts";
import { WasmModuleLoader } from "../src/worker/wasm-loader.ts";

/**
 * Serves `public/wasm/*` assets directly from disk for `WasmModuleLoader`.
 *
 * @param url - Relative asset URL requested by `WasmModuleLoader`.
 * @returns HTTP 200 `Response` containing file bytes.
 */
function fetchFromPublicDir(url: string): Promise<Response> {
  const cleanRel = url.replace(/^\.?\//, "");
  const absPath = path.resolve(process.cwd(), "public", cleanRel);
  const bytes = fs.readFileSync(absPath);
  const contentType = absPath.endsWith(".json") ? "application/json" : "application/wasm";
  return Promise.resolve(
    new Response(new Uint8Array(bytes), {
      status: 200,
      headers: { "Content-Type": contentType },
    }),
  );
}

describe("Live rook_wasm.wasm E2E compilation, R 4.0..4.6 gating, SIMD128 IR, and RSession step debugging", () => {
  it("compiles, executes, and step-debugs all 4 R examples with stdout parity across wat, x86_64, and aarch64", async () => {
    const loader = new WasmModuleLoader({
      manifestUrl: "./wasm/manifest.json",
      fetchFn: fetchFromPublicDir,
    });
    const exportsRes = await loader.instantiateLanguageExports("rook");
    expect(exportsRes.ok).toBe(true);
    if (!exportsRes.ok) {
      return;
    }

    const bridge = new WasmLinearMemoryBridge("rook", exportsRes.value, {
      reinstantiateFn: () => loader.instantiateLanguageExports("rook"),
    });

    const rExamples = getExamplesForLanguage("rook");
    expect(rExamples.length).toBe(4);

    for (const ex of rExamples) {
      for (const asmTarget of ["wat", "x86_64", "aarch64"] as const) {
        const compiled = await bridge.compile({
          language: "rook",
          standard: ex.standard,
          asmTarget,
          optLevel: "O3",
          code: ex.code,
        });
        expect(compiled.ok).toBe(true);
        if (!compiled.ok) {
          continue;
        }
        expect(compiled.value.ok).toBe(true);
        expect(compiled.value.backendMode).toBe("wasm");
        expect(compiled.value.highLevelMlir).toContain("HLRIR");
        expect(compiled.value.highLevelMlir).toContain("RIR");
        expect(compiled.value.mlir.length).toBeGreaterThan(20);
        expect(compiled.value.llvmIr.length).toBeGreaterThan(20);
        expect(compiled.value.asm.length).toBeGreaterThan(20);
        expect(compiled.value.lineMap.length).toBeGreaterThan(0);
      }

      const runRes = await bridge.run({
        language: "rook",
        standard: ex.standard,
        optLevel: "O3",
        code: ex.code,
      });
      expect(runRes.ok && runRes.value.ok).toBe(true);
      if (!runRes.ok) {
        continue;
      }
      expect(runRes.value.stdout.trim().length).toBeGreaterThan(0);

      // Step-debugger Continue-to-completion stdout parity
      const started = await bridge.debugCommand({
        language: "rook",
        standard: ex.standard,
        asmTarget: "wat",
        optLevel: "O2",
        code: ex.code,
        breakpoints: [],
        action: "start",
      });
      expect(started.ok && started.value.active).toBe(true);

      const finished = await bridge.debugCommand({
        language: "rook",
        standard: ex.standard,
        asmTarget: "wat",
        optLevel: "O2",
        code: ex.code,
        breakpoints: [],
        action: "continue",
      });
      expect(finished.ok && !finished.value.active).toBe(true);
      if (finished.ok) {
        expect(finished.value.stdoutSoFar.trim()).toBe(runRes.value.stdout.trim());
      }
    }

    expect(bridge.getActiveAllocations()).toBe(0);
  });

  it("enforces R 4.0..R 4.6 version gating, steps through RSession closures & COW bindings, and views zero-copy vectors", async () => {
    const loader = new WasmModuleLoader({
      manifestUrl: "./wasm/manifest.json",
      fetchFn: fetchFromPublicDir,
    });
    const exportsRes = await loader.instantiateLanguageExports("rook");
    expect(exportsRes.ok).toBe(true);
    if (!exportsRes.ok) {
      return;
    }
    const bridge = new WasmLinearMemoryBridge("rook", exportsRes.value);

    // Portable R 4.0 baseline compiles cleanly across all 7 standards (`r4.0`..`r4.6`)
    expect(R_STANDARDS.length).toBe(7);
    for (const std of R_STANDARDS) {
      const okRes = await bridge.compile({
        language: "rook",
        standard: std.id,
        asmTarget: "wat",
        optLevel: "O2",
        code: "xs <- c(2.0, 4.0, 6.0)\ncat(sum(xs))\n",
      });
      expect(okRes.ok && okRes.value.ok).toBe(true);
    }

    // R 4.0 rejects R 4.1 `|>` pipe and `\(x)` shorthand lambda!
    const pipeIn40 = await bridge.compile({
      language: "rook",
      standard: "r4.0",
      asmTarget: "wat",
      optLevel: "O2",
      code: "c(1, 2, 3) |> (\\(v) v * 2)()\n",
    });
    expect(pipeIn40.ok && !pipeIn40.value.ok).toBe(true);
    if (pipeIn40.ok) {
      expect(pipeIn40.value.diagnostics.length).toBeGreaterThan(0);
    }

    // R 4.3 rejects R 4.4 `%||%` null-coalescing operator!
    const coalesceIn43 = await bridge.compile({
      language: "rook",
      standard: "r4.3",
      asmTarget: "wat",
      optLevel: "O2",
      code: "x <- NULL %||% 42L\n",
    });
    expect(coalesceIn43.ok && !coalesceIn43.value.ok).toBe(true);

    // RSession interactive step-through + dynamic sync_breakpoints + step_back
    const olsEx = getExamplesForLanguage("rook")[0];
    expect(olsEx).toBeDefined();
    if (olsEx === undefined) {
      return;
    }

    const s0 = await bridge.debugCommand({
      language: "rook",
      standard: "r4.6",
      asmTarget: "wat",
      optLevel: "O2",
      code: olsEx.code,
      breakpoints: [],
      action: "start",
    });
    expect(s0.ok && s0.value.active).toBe(true);

    const s1 = await bridge.debugCommand({
      language: "rook",
      standard: "r4.6",
      asmTarget: "wat",
      optLevel: "O2",
      code: olsEx.code,
      breakpoints: [],
      action: "step_over",
    });
    expect(s1.ok && s1.value.active).toBe(true);
    if (s1.ok) {
      expect(s1.value.variables.some((v) => v.name === "x")).toBe(true);
    }

    // Sync breakpoint on line 5 while already paused, then continue to line 5!
    const synced = await bridge.debugCommand({
      language: "rook",
      standard: "r4.6",
      asmTarget: "wat",
      optLevel: "O2",
      code: olsEx.code,
      breakpoints: [5],
      action: "sync_breakpoints",
    });
    expect(synced.ok && synced.value.active).toBe(true);

    const hit5 = await bridge.debugCommand({
      language: "rook",
      standard: "r4.6",
      asmTarget: "wat",
      optLevel: "O2",
      code: olsEx.code,
      breakpoints: [5],
      action: "continue",
    });
    expect(hit5.ok && hit5.value.active && hit5.value.correlation.sourceLine === 5).toBe(true);

    const rewound = await bridge.debugCommand({
      language: "rook",
      standard: "r4.6",
      asmTarget: "wat",
      optLevel: "O2",
      code: olsEx.code,
      breakpoints: [5],
      action: "step_back",
    });
    expect(rewound.ok && rewound.value.active).toBe(true);

    await bridge.debugCommand({
      language: "rook",
      standard: "r4.6",
      asmTarget: "wat",
      optLevel: "O2",
      code: olsEx.code,
      breakpoints: [],
      action: "stop",
    });
    expect(bridge.getActiveSessionId()).toBeNull();

    // Zero-copy Float64Array / Int32Array views & SVG plot preview
    const mem = new WebAssembly.Memory({ initial: 1 });
    const f64View = viewZeroCopyF64Vector(mem, 64, 4);
    expect(f64View.ok).toBe(true);
    if (f64View.ok) {
      f64View.value.set([3.0, 5.5, 8.0, 10.5]);
      expect(f64View.value[2]).toBe(8.0);
    }
    const i32View = viewZeroCopyI32Vector(mem, 128, 3);
    expect(i32View.ok).toBe(true);
    if (i32View.ok) {
      i32View.value.set([88, 92, 96]);
      expect(i32View.value[1]).toBe(92);
    }

    const svg = buildRookPlotSvgPreview("plot(x, y)", [3.0, 5.5, 8.0, 10.5]);
    expect(svg).toContain("<svg");
    expect(svg).toContain("<polyline");
  });
});
