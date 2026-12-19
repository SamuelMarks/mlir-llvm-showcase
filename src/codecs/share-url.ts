// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Reproducible zero-server URL-hash sharing codec (`#s=b64u.<payload>` and
 * `#s=z64u.<payload>`) using pure-TypeScript RFC 4648 URL-safe Base64 and optional
 * native `CompressionStream("deflate-raw")` compression.
 *
 * @module src/codecs/share-url
 */

import { validateStandardForLanguage } from "../catalog/languages.ts";
import {
  parseAsmTargetId,
  parseLanguageId,
  parseOptLevel,
  type AsmTargetId,
  type LanguageId,
  type OptLevel,
  type TargetStandardId,
} from "../domain.ts";
import { err, extractCaughtMessage, ok, type Result } from "../errors.ts";

/** Default byte threshold above which share payloads compress with `deflate-raw` (`1,536` bytes). */
export const DEFAULT_COMPRESSION_THRESHOLD_BYTES = 1536;

/** Maximum decompressed share payload permitted to prevent decompression-bomb attacks (`1 MiB`). */
export const MAX_DECOMPRESSED_SHARE_BYTES = 1_048_576;

/** RFC 4648 Section 5 URL-safe Base64 alphabet (`A-Z`, `a-z`, `0-9`, `-`, `_`). */
const BASE64URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** Version 1 reproducible workspace state serialized into `#s=...` URL fragments. */
export interface ShareStateV1 {
  /** Schema version (`1`). */
  readonly v: 1;
  /** Selected compiler language. */
  readonly lang: LanguageId;
  /** Selected target standard for `lang`. */
  readonly std: TargetStandardId;
  /** Selected executable assembly format. */
  readonly asm: AsmTargetId;
  /** Selected compiler optimization level. */
  readonly opt: OptLevel;
  /** Sorted unique 1-based editor breakpoint line numbers. */
  readonly bp: readonly number[];
  /** Full UTF-8 source code text. */
  readonly code: string;
}

/**
 * Encodes arbitrary bytes into an unpadded RFC 4648 URL-safe Base64 string.
 *
 * @param bytes - Input byte buffer to encode.
 * @returns Unpadded URL-safe Base64 string (`[A-Za-z0-9-_]*`).
 */
export function encodeBase64Url(bytes: Uint8Array): string {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let out = "";
  const len = bytes.byteLength;
  let i = 0;

  while (i + 2 < len) {
    const b0 = view.getUint8(i);
    const b1 = view.getUint8(i + 1);
    const b2 = view.getUint8(i + 2);
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64URL_ALPHABET.charAt((triple >>> 18) & 63);
    out += BASE64URL_ALPHABET.charAt((triple >>> 12) & 63);
    out += BASE64URL_ALPHABET.charAt((triple >>> 6) & 63);
    out += BASE64URL_ALPHABET.charAt(triple & 63);
    i += 3;
  }

  const rem = len - i;
  if (rem === 1) {
    const b0 = view.getUint8(i);
    out += BASE64URL_ALPHABET.charAt((b0 >>> 2) & 63);
    out += BASE64URL_ALPHABET.charAt((b0 & 3) << 4);
  } else if (rem === 2) {
    const b0 = view.getUint8(i);
    const b1 = view.getUint8(i + 1);
    const pair = (b0 << 8) | b1;
    out += BASE64URL_ALPHABET.charAt((pair >>> 10) & 63);
    out += BASE64URL_ALPHABET.charAt((pair >>> 4) & 63);
    out += BASE64URL_ALPHABET.charAt((pair & 15) << 2);
  }

  return out;
}

/**
 * Maps a single URL-safe Base64 ASCII character code to its 6-bit value (`0`..`63`), or `-1`.
 *
 * @param code - UTF-16 code unit.
 * @returns Six-bit integer `0`..`63`, or `-1` if invalid.
 */
function decodeBase64UrlSixBit(code: number): number {
  if (code >= 65 && code <= 90) {
    return code - 65;
  }
  if (code >= 97 && code <= 122) {
    return code - 97 + 26;
  }
  if (code >= 48 && code <= 57) {
    return code - 48 + 52;
  }
  if (code === 45 || code === 43) {
    return 62;
  }
  if (code === 95 || code === 47) {
    return 63;
  }
  return -1;
}

/**
 * Decodes an RFC 4648 URL-safe (or standard) Base64 string back into raw bytes.
 *
 * @param encoded - Base64URL string (padded or unpadded).
 * @returns `Ok(Uint8Array)` or `Err(ShareBase64Invalid)`.
 */
export function decodeBase64Url(encoded: string): Result<Uint8Array> {
  const stripped = encoded.replace(/=+$/, "");
  const mod = stripped.length % 4;
  if (mod === 1) {
    return err({
      kind: "ShareBase64Invalid",
      detail: "Invalid Base64URL length (modulus 4 cannot equal 1).",
    });
  }

  const outLen = Math.floor((stripped.length * 3) / 4);
  const out = new Uint8Array(outLen);
  let outIdx = 0;
  let i = 0;

  while (i < stripped.length) {
    const c0 = decodeBase64UrlSixBit(stripped.charCodeAt(i));
    const c1 = decodeBase64UrlSixBit(stripped.charCodeAt(i + 1));
    const has2 = i + 2 < stripped.length;
    const has3 = i + 3 < stripped.length;
    const c2 = has2 ? decodeBase64UrlSixBit(stripped.charCodeAt(i + 2)) : 0;
    const c3 = has3 ? decodeBase64UrlSixBit(stripped.charCodeAt(i + 3)) : 0;

    if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) {
      return err({
        kind: "ShareBase64Invalid",
        detail: "Encountered non-Base64URL character in share payload.",
      });
    }

    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    out[outIdx] = (triple >>> 16) & 0xff;
    outIdx += 1;
    if (has2) {
      out[outIdx] = (triple >>> 8) & 0xff;
      outIdx += 1;
    }
    if (has3) {
      out[outIdx] = triple & 0xff;
      outIdx += 1;
    }
    i += 4;
  }

  return ok(out);
}

/**
 * Compresses `input` bytes using Web `CompressionStream("deflate-raw")`.
 *
 * @param input - Uncompressed UTF-8 payload bytes.
 * @returns `Ok(Uint8Array)` compressed bytes, or `Err(ShareCompressionUnsupported)`.
 */
export async function compressDeflateRaw(
  input: Uint8Array,
): Promise<Result<Uint8Array>> {
  if (typeof CompressionStream === "undefined") {
    return err({
      kind: "ShareCompressionUnsupported",
      detail: "CompressionStream is unavailable in this runtime.",
    });
  }
  const cs = new CompressionStream("deflate-raw");
  const writer = cs.writable.getWriter();
  const safeCopy = new Uint8Array(input.byteLength);
  safeCopy.set(input);
  const writePromise = writer.write(safeCopy).then(() => writer.close());

  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = cs.readable.getReader();
  for (;;) {
    const step = await reader.read();
    if (step.done) {
      break;
    }
    chunks.push(step.value);
    total += step.value.byteLength;
  }
  await writePromise;

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return ok(merged);
}

/**
 * Decompresses `compressed` bytes using Web `DecompressionStream("deflate-raw")`
 * with a strict {@link MAX_DECOMPRESSED_SHARE_BYTES} cap.
 *
 * @param compressed - Deflate-raw compressed byte slice.
 * @param maxBytes - Maximum permitted uncompressed byte count.
 * @returns `Ok(Uint8Array)` or `Err(ShareCompressionUnsupported | ShareDecompressionFailed)`.
 */
export async function decompressDeflateRaw(
  compressed: Uint8Array,
  maxBytes: number = MAX_DECOMPRESSED_SHARE_BYTES,
): Promise<Result<Uint8Array>> {
  if (typeof DecompressionStream === "undefined") {
    return err({
      kind: "ShareCompressionUnsupported",
      detail: "DecompressionStream is unavailable in this runtime.",
    });
  }
  try {
    const ds = new DecompressionStream("deflate-raw");
    const writer = ds.writable.getWriter();
    const safeCopy = new Uint8Array(compressed.byteLength);
    safeCopy.set(compressed);
    const writePromise = writer
      .write(safeCopy)
      .then(() => writer.close())
      .catch(() => undefined);

    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = ds.readable.getReader();
    for (;;) {
      const step = await reader.read();
      if (step.done) {
        break;
      }
      total += step.value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return err({
          kind: "ShareDecompressionFailed",
          detail: `Decompressed payload exceeded ${maxBytes} byte safety cap.`,
        });
      }
      chunks.push(step.value);
    }
    await writePromise;

    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return ok(merged);
  } catch (caught: unknown) {
    return err({
      kind: "ShareDecompressionFailed",
      detail: extractCaughtMessage(caught),
    });
  }
}

/**
 * Checks whether an unknown value is a plain key-value record.
 *
 * @param val - Candidate unknown value.
 * @returns `true` if `val` is a non-null plain object.
 */
function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

/**
 * Validates a parsed JSON value against the {@link ShareStateV1} contract.
 *
 * @param raw - Unknown parsed JSON payload.
 * @returns `Ok(ShareStateV1)` or `Err(ShareSchemaInvalid | Invalid*)`.
 */
export function validateShareStatePayload(raw: unknown): Result<ShareStateV1> {
  if (!isRecord(raw)) {
    return err({ kind: "ShareSchemaInvalid", detail: "Payload root must be a JSON object." });
  }
  if (raw["v"] !== 1) {
    return err({
      kind: "ShareSchemaInvalid",
      detail: `Unsupported share schema version '${String(raw["v"])}'.`,
    });
  }
  if (
    typeof raw["lang"] !== "string" ||
    typeof raw["std"] !== "string" ||
    typeof raw["asm"] !== "string" ||
    typeof raw["opt"] !== "string" ||
    typeof raw["code"] !== "string" ||
    !Array.isArray(raw["bp"])
  ) {
    return err({
      kind: "ShareSchemaInvalid",
      detail: "Missing or mistyped lang, std, asm, opt, bp, or code field.",
    });
  }

  const langRes = parseLanguageId(raw["lang"]);
  if (!langRes.ok) {
    return langRes;
  }
  const stdRes = validateStandardForLanguage(langRes.value, raw["std"]);
  if (!stdRes.ok) {
    return stdRes;
  }
  const asmRes = parseAsmTargetId(raw["asm"]);
  if (!asmRes.ok) {
    return asmRes;
  }
  const optRes = parseOptLevel(raw["opt"]);
  if (!optRes.ok) {
    return optRes;
  }

  const bpSet = new Set<number>();
  for (const item of raw["bp"]) {
    if (typeof item !== "number" || !Number.isInteger(item) || item < 1) {
      return err({
        kind: "ShareSchemaInvalid",
        detail: "Breakpoints array must contain positive 1-based integers.",
      });
    }
    bpSet.add(item);
  }
  const sortedBp = [...bpSet].sort((a, b) => a - b);

  return ok({
    v: 1,
    lang: langRes.value,
    std: stdRes.value,
    asm: asmRes.value,
    opt: optRes.value,
    bp: sortedBp,
    code: raw["code"],
  });
}

/**
 * Serializes a {@link ShareStateV1} workspace snapshot into a reproducible `#s=...` URL hash.
 *
 * Payloads at or below `thresholdBytes` use `#s=b64u.<base64url>` directly; larger payloads
 * compress via `deflate-raw` (`#s=z64u.<base64url>`) and gracefully fall back to `b64u` if
 * `CompressionStream` is absent.
 *
 * @param state - Workspace snapshot to encode.
 * @param thresholdBytes - Byte size threshold for `deflate-raw` compression.
 * @returns Reproducible `#s=...` hash string.
 */
export async function encodeShareHash(
  state: ShareStateV1,
  thresholdBytes: number = DEFAULT_COMPRESSION_THRESHOLD_BYTES,
): Promise<string> {
  const normalized: ShareStateV1 = {
    v: 1,
    lang: state.lang,
    std: state.std,
    asm: state.asm,
    opt: state.opt,
    bp: [...new Set(state.bp.filter((line) => Number.isInteger(line) && line >= 1))].sort(
      (a, b) => a - b,
    ),
    code: state.code,
  };
  const jsonBytes = new TextEncoder().encode(JSON.stringify(normalized));
  if (jsonBytes.byteLength > thresholdBytes) {
    const compressed = await compressDeflateRaw(jsonBytes);
    if (compressed.ok) {
      return `#s=z64u.${encodeBase64Url(compressed.value)}`;
    }
  }
  return `#s=b64u.${encodeBase64Url(jsonBytes)}`;
}

/**
 * Decodes a `window.location.hash` fragment back into a validated {@link ShareStateV1}.
 *
 * @param hash - Raw URL hash string (with or without leading `#`).
 * @param maxDecompressedBytes - Safety ceiling for `z64u` decompression.
 * @returns `Ok(ShareStateV1)` when `#s=...` is present, `Ok(null)` on empty hash, or `Err`.
 */
export async function decodeShareHash(
  hash: string,
  maxDecompressedBytes: number = MAX_DECOMPRESSED_SHARE_BYTES,
): Promise<Result<ShareStateV1 | null>> {
  const trimmed = hash.trim().replace(/^#/, "");
  if (trimmed.length === 0) {
    return ok(null);
  }
  if (!trimmed.startsWith("s=")) {
    return err({
      kind: "ShareUrlMalformed",
      detail: "Expected URL hash parameter 's=b64u.<payload>' or 's=z64u.<payload>'.",
    });
  }
  const body = trimmed.slice(2);
  let jsonBytes: Uint8Array;

  if (body.startsWith("b64u.")) {
    const payload = body.slice(5);
    if (payload.length === 0) {
      return err({ kind: "ShareUrlMalformed", detail: "Empty b64u share payload." });
    }
    const decoded = decodeBase64Url(payload);
    if (!decoded.ok) {
      return decoded;
    }
    jsonBytes = decoded.value;
  } else if (body.startsWith("z64u.")) {
    const payload = body.slice(5);
    if (payload.length === 0) {
      return err({ kind: "ShareUrlMalformed", detail: "Empty z64u share payload." });
    }
    const decoded = decodeBase64Url(payload);
    if (!decoded.ok) {
      return decoded;
    }
    const inflated = await decompressDeflateRaw(decoded.value, maxDecompressedBytes);
    if (!inflated.ok) {
      return inflated;
    }
    jsonBytes = inflated.value;
  } else {
    return err({
      kind: "ShareUrlMalformed",
      detail: "Unrecognized share encoding prefix; expected 'b64u.' or 'z64u.'.",
    });
  }

  let jsonText: string;
  try {
    jsonText = new TextDecoder("utf-8", { fatal: true }).decode(jsonBytes);
  } catch {
    return err({
      kind: "ShareSchemaInvalid",
      detail: "Share payload bytes are not valid UTF-8.",
    });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return err({
      kind: "ShareSchemaInvalid",
      detail: "Share payload is not valid JSON.",
    });
  }

  return validateShareStatePayload(parsed);
}
