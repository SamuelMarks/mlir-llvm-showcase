// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Unit tests for unified `PassglassError`, `Result` combinators, and `src/domain.ts`
 * parsers and bidirectional line-correlation queries.
 *
 * @module tests/errors-and-domain.test
 */

import { describe, expect, it } from "vitest";
import {
  ALL_ASM_TARGETS,
  ALL_LANGUAGES,
  ALL_OPT_LEVELS,
  findCorrelationForInspectorLine,
  findCorrelationForSourceLine,
  isLineInRange,
  parseAsmTargetId,
  parseLanguageId,
  parseOptLevel,
  type LineCorrelation,
} from "../src/domain.ts";
import {
  andThenResult,
  collectResults,
  err,
  extractCaughtMessage,
  formatPassglassError,
  isErr,
  isOk,
  mapErrResult,
  mapResult,
  ok,
  unwrapOr,
  type PassglassError,
} from "../src/errors.ts";

describe("PassglassError and Result combinators", () => {
  it("formats every PassglassError variant deterministically", () => {
    const samples: readonly PassglassError[] = [
      { kind: "InvalidLanguage", value: "fortran" },
      { kind: "InvalidStandard", language: "coblang", value: "r4.6" },
      { kind: "InvalidAsmTarget", value: "mips" },
      { kind: "InvalidOptLevel", value: "O9" },
      { kind: "ShareUrlMalformed", detail: "bad prefix" },
      { kind: "ShareBase64Invalid", detail: "bad length" },
      { kind: "ShareCompressionUnsupported", detail: "no stream" },
      { kind: "ShareDecompressionFailed", detail: "corrupt" },
      { kind: "ShareSchemaInvalid", detail: "missing v" },
      { kind: "FileUploadEmpty", filename: "empty.cob" },
      { kind: "FileUploadTooLarge", filename: "huge.R", byteLength: 99, maxBytes: 10 },
      { kind: "FileUploadInvalidUtf8", filename: "bin.ml" },
      { kind: "FileUploadReadFailed", filename: "io.ml", detail: "disk fault" },
      { kind: "WasmLoadFailed", language: "rook", detail: "bad magic" },
      { kind: "WasmAbiFault", language: "olang", detail: "null alloc" },
      { kind: "WorkerTimeout", language: "coblang", timeoutMs: 5000 },
      { kind: "WorkerProtocolFault", detail: "bad tag" },
      { kind: "DebuggerSessionInactive", language: "olang" },
      { kind: "ClipboardUnavailable", detail: "denied" },
    ];

    for (const sample of samples) {
      const msg = formatPassglassError(sample);
      expect(msg.length).toBeGreaterThan(10);
    }
  });

  it("evaluates all Result combinators across Ok and Err branches", () => {
    const good = ok(21);
    const bad = err({ kind: "InvalidLanguage", value: "x" });

    expect(isOk(good)).toBe(true);
    expect(isErr(good)).toBe(false);
    expect(isOk(bad)).toBe(false);
    expect(isErr(bad)).toBe(true);

    expect(mapResult(good, (n) => n * 2)).toEqual(ok(42));
    expect(mapResult(bad, (n: number) => n * 2)).toEqual(bad);

    expect(mapErrResult(good, () => "mapped")).toEqual(ok(21));
    expect(mapErrResult(bad, (e) => e.kind)).toEqual(err("InvalidLanguage"));

    expect(andThenResult(good, (n) => ok(n + 1))).toEqual(ok(22));
    expect(andThenResult(good, () => bad)).toEqual(bad);
    expect(andThenResult(bad, (n: number) => ok(n + 1))).toEqual(bad);

    expect(unwrapOr(good, 0)).toBe(21);
    expect(unwrapOr(bad, 99)).toBe(99);

    expect(collectResults([ok(1), ok(2), ok(3)])).toEqual(ok([1, 2, 3]));
    expect(collectResults([ok(1), bad, ok(3)])).toEqual(bad);

    expect(extractCaughtMessage(new Error("typed boom"))).toBe("typed boom");
    expect(extractCaughtMessage("primitive fault")).toBe("primitive fault");
  });
});

describe("Domain parsers and line correlations", () => {
  it("parses valid and invalid languages, ASM targets, and optimization levels", () => {
    for (const lang of ALL_LANGUAGES) {
      expect(parseLanguageId(lang)).toEqual(ok(lang));
    }
    expect(parseLanguageId("python").ok).toBe(false);

    for (const target of ALL_ASM_TARGETS) {
      expect(parseAsmTargetId(target)).toEqual(ok(target));
    }
    expect(parseAsmTargetId("sparc").ok).toBe(false);

    for (const opt of ALL_OPT_LEVELS) {
      expect(parseOptLevel(opt)).toEqual(ok(opt));
    }
    expect(parseOptLevel("Oz").ok).toBe(false);
  });

  it("queries forward and reverse line correlations accurately", () => {
    const sampleMap: readonly LineCorrelation[] = [
      {
        sourceLine: 5,
        mlirRange: [10, 12],
        llvmRange: [20, 23],
        asmRange: [30, 35],
      },
      {
        sourceLine: 9,
        mlirRange: [13, 14],
        llvmRange: [24, 25],
        asmRange: [36, 38],
      },
    ];

    expect(isLineInRange(10, [10, 12])).toBe(true);
    expect(isLineInRange(13, [10, 12])).toBe(false);

    expect(findCorrelationForSourceLine(sampleMap, 5)?.asmRange).toEqual([30, 35]);
    expect(findCorrelationForSourceLine(sampleMap, 99)).toBeNull();

    expect(findCorrelationForInspectorLine(sampleMap, "mlir", 11)?.sourceLine).toBe(5);
    expect(findCorrelationForInspectorLine(sampleMap, "llvm-ir", 25)?.sourceLine).toBe(9);
    expect(findCorrelationForInspectorLine(sampleMap, "asm", 37)?.sourceLine).toBe(9);
    expect(findCorrelationForInspectorLine(sampleMap, "asm", 100)).toBeNull();
  });
});
