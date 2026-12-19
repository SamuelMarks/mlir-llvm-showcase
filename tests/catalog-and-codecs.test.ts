// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Unit tests for language/standard registry, all 12 curated examples, RFC 4648
 * Base64URL + `deflate-raw` URL sharing codec, and UTF-8 file upload loader.
 *
 * @module tests/catalog-and-codecs.test
 */

import { describe, expect, it } from "vitest";
import {
  EXAMPLE_CATALOG,
  findExampleById,
  getExamplesForLanguage,
  materializeExampleBundle,
  type CodeExample,
} from "../src/catalog/examples.ts";
import {
  ASM_TARGET_CATALOG,
  getLanguageSpec,
  getStandardAuthority,
  inferLanguageFromFilename,
  LANGUAGE_CATALOG,
  validateStandardForLanguage,
} from "../src/catalog/languages.ts";
import {
  MAX_UPLOAD_FILE_BYTES,
  readUploadedSourceFile,
  type ReadableUploadFile,
} from "../src/codecs/file-upload.ts";
import {
  compressDeflateRaw,
  decodeBase64Url,
  decodeShareHash,
  decompressDeflateRaw,
  encodeBase64Url,
  encodeShareHash,
  validateShareStatePayload,
  type ShareStateV1,
} from "../src/codecs/share-url.ts";

describe("Language catalog and curated examples", () => {
  it("validates standards and infers languages from file extensions", () => {
    expect(LANGUAGE_CATALOG).toHaveLength(3);
    expect(ASM_TARGET_CATALOG).toHaveLength(3);

    expect(getLanguageSpec("coblang").defaultStandard).toBe("cobol2023");
    expect(getStandardAuthority("cobol60")).toBe("CODASYL 1960");
    expect(getLanguageSpec("rook").defaultStandard).toBe("r4.6");
    expect(getLanguageSpec("olang").defaultStandard).toBe("ocaml5.5");

    expect(validateStandardForLanguage("coblang", "cobol60")).toEqual({
      ok: true,
      value: "cobol60",
    });
    expect(validateStandardForLanguage("rook", "cobol60").ok).toBe(false);

    expect(inferLanguageFromFilename("ledger.COB")).toBe("coblang");
    expect(inferLanguageFromFilename("copybook.cpy")).toBe("coblang");
    expect(inferLanguageFromFilename("analysis.R")).toBe("rook");
    expect(inferLanguageFromFilename("effects.ml")).toBe("olang");
    expect(inferLanguageFromFilename("sig.mli")).toBe("olang");
    expect(inferLanguageFromFilename("README")).toBeNull();
    expect(inferLanguageFromFilename("notes.unknown")).toBeNull();
  });

  it("materializes all 12 curated examples across wat, x86_64, and aarch64", () => {
    expect(EXAMPLE_CATALOG).toHaveLength(12);
    expect(getExamplesForLanguage("coblang")).toHaveLength(4);
    expect(getExamplesForLanguage("rook")).toHaveLength(4);
    expect(getExamplesForLanguage("olang")).toHaveLength(4);

    expect(findExampleById("cobol-compound-interest")?.language).toBe("coblang");
    expect(findExampleById("non-existent-example")).toBeNull();

    for (const ex of EXAMPLE_CATALOG) {
      for (const asmTarget of ["wat", "x86_64", "aarch64"] as const) {
        const bundle = materializeExampleBundle(ex, asmTarget);
        const mlirCount = bundle.mlir.split("\n").length;
        const llvmCount = bundle.llvmIr.split("\n").length;
        const asmCount = bundle.asm.split("\n").length;

        expect(bundle.fullStdout.length).toBeGreaterThan(0);
        expect(bundle.traceSteps.length).toBe(bundle.lineMap.length);

        for (const corr of bundle.lineMap) {
          expect(corr.mlirRange[0]).toBeGreaterThanOrEqual(1);
          expect(corr.mlirRange[1]).toBeLessThanOrEqual(mlirCount);
          expect(corr.llvmRange[0]).toBeGreaterThanOrEqual(1);
          expect(corr.llvmRange[1]).toBeLessThanOrEqual(llvmCount);
          expect(corr.asmRange[0]).toBeGreaterThanOrEqual(1);
          expect(corr.asmRange[1]).toBeLessThanOrEqual(asmCount);
        }
      }
    }

    const baseEx = EXAMPLE_CATALOG[0];
    const silentExample: CodeExample = {
      ...baseEx,
      segments: [
        {
          sourceLine: 1,
          frameName: "INIT",
          mlirLines: ["  %0 = arith.constant 0 : i32"],
          llvmLines: ["  ret i32 0"],
          watLines: ["  i32.const 0"],
          x86Lines: ["  xorl %eax, %eax"],
          aarch64Lines: ["  mov w0, #0"],
          variables: [],
        },
      ],
    };
    expect(materializeExampleBundle(silentExample, "wat").fullStdout).toBe("");
  });
});

describe("Base64URL and reproducible URL hash codec", () => {
  it("encodes and decodes Base64URL across 0, 1, 2, and 3+ byte remainders and standard +/ chars", () => {
    for (const len of [0, 1, 2, 3, 4, 5, 31, 64]) {
      const sample = new Uint8Array(len);
      for (let i = 0; i < len; i += 1) {
        sample[i] = (i * 73 + 19) & 0xff;
      }
      const enc = encodeBase64Url(sample);
      const dec = decodeBase64Url(enc);
      expect(dec).toEqual({ ok: true, value: sample });
    }

    const stdB64 = decodeBase64Url("++//==");
    expect(stdB64.ok).toBe(true);

    expect(decodeBase64Url("abcde").ok).toBe(false);
    expect(decodeBase64Url("ab$d").ok).toBe(false);
  });

  it("round-trips plain b64u and compressed z64u share URLs and rejects invalid payloads", async () => {
    const shortState: ShareStateV1 = {
      v: 1,
      lang: "olang",
      std: "ocaml5.5",
      asm: "wat",
      opt: "O3",
      bp: [8, 3, 8],
      code: 'let () = print_endline "λ Passglass ✓"',
    };

    const b64Hash = await encodeShareHash(shortState, 4096);
    expect(b64Hash.startsWith("#s=b64u.")).toBe(true);
    const restored = await decodeShareHash(b64Hash);
    expect(restored).toEqual({
      ok: true,
      value: { ...shortState, bp: [3, 8] },
    });

    const largeCode = Array.from({ length: 120 }, (_, idx) => `let x_${idx} = ${idx} + 1`).join("\n");
    const largeState: ShareStateV1 = {
      v: 1,
      lang: "olang",
      std: "ocaml5.4",
      asm: "x86_64",
      opt: "O2",
      bp: [12],
      code: largeCode,
    };

    const z64Hash = await encodeShareHash(largeState, 64);
    expect(z64Hash.startsWith("#s=z64u.")).toBe(true);
    const restoredLarge = await decodeShareHash(z64Hash);
    expect(restoredLarge).toEqual({ ok: true, value: largeState });

    const cappedFail = await decodeShareHash(z64Hash, 16);
    expect(cappedFail.ok).toBe(false);

    expect(await decodeShareHash("")).toEqual({ ok: true, value: null });
    expect(await decodeShareHash("#")).toEqual({ ok: true, value: null });
    expect((await decodeShareHash("#other=1")).ok).toBe(false);
    expect((await decodeShareHash("#s=b64u.")).ok).toBe(false);
    expect((await decodeShareHash("#s=z64u.")).ok).toBe(false);
    expect((await decodeShareHash("#s=unknown.abc")).ok).toBe(false);
    expect((await decodeShareHash("#s=b64u.abcde")).ok).toBe(false);
    expect((await decodeShareHash("#s=z64u.abcde")).ok).toBe(false);
    expect((await decodeShareHash(`#s=z64u.${encodeBase64Url(new Uint8Array([1, 2, 3]))}`)).ok).toBe(
      false,
    );
    expect(
      (await decodeShareHash(`#s=b64u.${encodeBase64Url(new Uint8Array([0xff, 0xfe]))}`)).ok,
    ).toBe(false);
    expect(
      (await decodeShareHash(`#s=b64u.${encodeBase64Url(new TextEncoder().encode("{not-json"))}`)).ok,
    ).toBe(false);
  });

  it("validates every ShareStateV1 schema constraint and handles missing CompressionStream", async () => {
    expect(validateShareStatePayload(null).ok).toBe(false);
    expect(validateShareStatePayload({ v: 2 }).ok).toBe(false);
    expect(validateShareStatePayload({ v: 1, lang: "rook" }).ok).toBe(false);
    expect(
      validateShareStatePayload({
        v: 1,
        lang: "bad",
        std: "r4.6",
        asm: "wat",
        opt: "O3",
        bp: [],
        code: "1",
      }).ok,
    ).toBe(false);
    expect(
      validateShareStatePayload({
        v: 1,
        lang: "rook",
        std: "cobol60",
        asm: "wat",
        opt: "O3",
        bp: [],
        code: "1",
      }).ok,
    ).toBe(false);
    expect(
      validateShareStatePayload({
        v: 1,
        lang: "rook",
        std: "r4.6",
        asm: "bad_asm",
        opt: "O3",
        bp: [],
        code: "1",
      }).ok,
    ).toBe(false);
    expect(
      validateShareStatePayload({
        v: 1,
        lang: "rook",
        std: "r4.6",
        asm: "wat",
        opt: "O9",
        bp: [],
        code: "1",
      }).ok,
    ).toBe(false);
    expect(
      validateShareStatePayload({
        v: 1,
        lang: "rook",
        std: "r4.6",
        asm: "wat",
        opt: "O3",
        bp: [0],
        code: "1",
      }).ok,
    ).toBe(false);

    const savedCS = globalThis.CompressionStream;
    const savedDS = globalThis.DecompressionStream;
    Reflect.deleteProperty(globalThis, "CompressionStream");
    Reflect.deleteProperty(globalThis, "DecompressionStream");
    try {
      const compRes = await compressDeflateRaw(new Uint8Array([1, 2, 3]));
      expect(compRes.ok).toBe(false);
      const decompRes = await decompressDeflateRaw(new Uint8Array([1, 2, 3]));
      expect(decompRes.ok).toBe(false);

      const fallbackShare = await encodeShareHash(
        {
          v: 1,
          lang: "rook",
          std: "r4.6",
          asm: "wat",
          opt: "O3",
          bp: [],
          code: "x <- 1:100",
        },
        2,
      );
      expect(fallbackShare.startsWith("#s=b64u.")).toBe(true);
    } finally {
      Object.defineProperty(globalThis, "CompressionStream", {
        value: savedCS,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, "DecompressionStream", {
        value: savedDS,
        configurable: true,
        writable: true,
      });
    }
  });
});

describe("File upload loader", () => {
  it("loads valid UTF-8 files, normalizes CRLF, and rejects empty, huge, binary, or broken files", async () => {
    const validBytes = new TextEncoder().encode("x <- 1:5\r\nprint(x)\r\n");
    const validFile: ReadableUploadFile = {
      name: "demo.R",
      size: validBytes.byteLength,
      arrayBuffer: () => Promise.resolve(validBytes.buffer.slice(0)),
    };
    const loaded = await readUploadedSourceFile(validFile, "coblang");
    expect(loaded).toEqual({
      ok: true,
      value: {
        filename: "demo.R",
        language: "rook",
        standard: "r4.6",
        code: "x <- 1:5\nprint(x)\n",
      },
    });

    const fallbackFile: ReadableUploadFile = {
      name: "snippet.txt",
      size: validBytes.byteLength,
      arrayBuffer: () => Promise.resolve(validBytes.buffer.slice(0)),
    };
    const fbLoaded = await readUploadedSourceFile(fallbackFile, "olang");
    expect(fbLoaded.ok && fbLoaded.value.language).toBe("olang");

    const emptySizeFile: ReadableUploadFile = {
      name: "zero.cob",
      size: 0,
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
    };
    expect((await readUploadedSourceFile(emptySizeFile, "coblang")).ok).toBe(false);

    const liedEmptyBufferFile: ReadableUploadFile = {
      name: "lied.cob",
      size: 4,
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
    };
    expect((await readUploadedSourceFile(liedEmptyBufferFile, "coblang")).ok).toBe(false);

    const hugeFile: ReadableUploadFile = {
      name: "huge.ml",
      size: MAX_UPLOAD_FILE_BYTES + 1,
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
    };
    expect((await readUploadedSourceFile(hugeFile, "olang")).ok).toBe(false);

    const liedHugeBufferFile: ReadableUploadFile = {
      name: "lied-huge.ml",
      size: 2,
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(12)),
    };
    expect((await readUploadedSourceFile(liedHugeBufferFile, "olang", 8)).ok).toBe(false);

    const badUtf8 = new Uint8Array([0xff, 0xfe, 0xfd]);
    const binaryFile: ReadableUploadFile = {
      name: "bad.ml",
      size: 3,
      arrayBuffer: () => Promise.resolve(badUtf8.buffer.slice(0)),
    };
    expect((await readUploadedSourceFile(binaryFile, "olang")).ok).toBe(false);

    const throwingErrorFile: ReadableUploadFile = {
      name: "err.ml",
      size: 4,
      arrayBuffer: () => Promise.reject(new Error("stream aborted")),
    };
    expect((await readUploadedSourceFile(throwingErrorFile, "olang")).ok).toBe(false);
  });
});
