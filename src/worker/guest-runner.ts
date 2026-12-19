// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Sandboxed in-browser WebAssembly guest execution engine (`src/worker/guest-runner`)
 * providing clean-room WASI Preview 1 (`wasi_snapshot_preview1`) and freestanding `env`
 * shims backed by an in-memory `MemoryVfs`, `coblang` 24x80 `SCREEN SECTION` terminal
 * buffers, `rook` zero-copy `Float64Array`/`Int32Array` views and SVG plot previews,
 * and `olang` `[@@wasm_export]` discovery and uncaught exception formatting.
 *
 * @module src/worker/guest-runner
 */

import { atOrFallback, type ExecutionResult, type LanguageId } from "../domain.ts";
import { err, extractCaughtMessage, ok, type Result } from "../errors.ts";

/** WASI Preview 1 `ESUCCESS` (`0`) errno return code. */
const WASI_ESUCCESS = 0;

/** WASI Preview 1 `EBADF` (`8`) bad file descriptor errno return code. */
const WASI_EBADF = 8;

/** Standard `24` rows of an enterprise COBOL `SCREEN SECTION` terminal. */
export const COBOL_SCREEN_ROWS = 24;

/** Standard `80` columns of an enterprise COBOL `SCREEN SECTION` terminal. */
export const COBOL_SCREEN_COLS = 80;

/** Internal control-flow sentinel thrown when a guest calls `wasi_snapshot_preview1.proc_exit`. */
class WasiProcExitSignal extends Error {
  /** Requested WASI process exit code. */
  public readonly exitCode: number;

  /**
   * Constructs a `WasiProcExitSignal` carrying `exitCode`.
   *
   * @param exitCode - Integer status passed to `proc_exit`.
   */
  public constructor(exitCode: number) {
    super(`proc_exit(${exitCode})`);
    this.exitCode = exitCode;
  }
}

/** Open file descriptor state inside {@link MemoryVfs}. */
interface OpenVfsDescriptor {
  /** Virtual file path in {@link MemoryVfs}. */
  readonly path: string;
  /** Current byte read cursor offset. */
  readOffset: number;
}

/**
 * Clean-room in-memory virtual filesystem (`MemoryVfs`) backing WASI file descriptors
 * and COBOL fixed-width / line-sequential file I/O inside the Web Worker sandbox.
 */
export class MemoryVfs {
  /** Map of normalized virtual path -> raw file bytes. */
  private readonly files = new Map<string, Uint8Array<ArrayBuffer>>();

  /** Map of allocated file descriptor (`>= 3`) -> cursor state. */
  private readonly descriptors = new Map<number, OpenVfsDescriptor>();

  /** Next file descriptor integer (`0..2` reserved for stdio). */
  private nextFd = 3;

  /**
   * Writes UTF-8 string or raw bytes into `path` inside the virtual filesystem.
   *
   * @param path - Virtual file path.
   * @param content - String or byte array payload.
   */
  public writeFile(path: string, content: string | Uint8Array): void {
    const raw = typeof content === "string" ? new TextEncoder().encode(content) : content;
    const copy = new Uint8Array(new ArrayBuffer(raw.byteLength));
    copy.set(raw);
    this.files.set(path, copy);
  }

  /**
   * Reads a virtual file as raw bytes, or `null` if `path` does not exist.
   *
   * @param path - Virtual file path.
   * @returns Stored byte slice or `null`.
   */
  public readFileBytes(path: string): Uint8Array<ArrayBuffer> | null {
    return this.files.get(path) ?? null;
  }

  /**
   * Reads a virtual file decoded as UTF-8 text, or `null` if `path` does not exist.
   *
   * @param path - Virtual file path.
   * @returns Decoded UTF-8 text or `null`.
   */
  public readFileText(path: string): string | null {
    const bytes = this.files.get(path);
    return bytes !== undefined ? new TextDecoder("utf-8").decode(bytes) : null;
  }

  /**
   * Appends a COBOL sequential record in either `"line"` (`\n`-delimited) or `"fixed"`
   * (space-padded / truncated to `fixedWidth` bytes) organization.
   *
   * @param path - Virtual file path (`SELECT ... ASSIGN TO`).
   * @param record - Record string to write.
   * @param organization - `"line"` for `LINE SEQUENTIAL` or `"fixed"` for fixed-length sequential.
   * @param fixedWidth - Record width in bytes when `organization === "fixed"` (defaults to `80`).
   */
  public appendSequentialRecord(
    path: string,
    record: string,
    organization: "line" | "fixed",
    fixedWidth = 80,
  ): void {
    const prior = this.readFileText(path) ?? "";
    const formatted =
      organization === "line"
        ? `${record}\n`
        : record.length >= fixedWidth
          ? record.slice(0, fixedWidth)
          : record.padEnd(fixedWidth, " ");
    this.writeFile(path, `${prior}${formatted}`);
  }

  /**
   * Reads all records from a COBOL `"line"` or `"fixed"` sequential file in `MemoryVfs`.
   *
   * @param path - Virtual file path.
   * @param organization - `"line"` or `"fixed"` record organization.
   * @param fixedWidth - Record byte width when `organization === "fixed"` (defaults to `80`).
   * @returns Ordered list of sequential records (empty when `path` is absent).
   */
  public readSequentialRecords(
    path: string,
    organization: "line" | "fixed",
    fixedWidth = 80,
  ): readonly string[] {
    const text = this.readFileText(path);
    if (text === null || text.length === 0) {
      return [];
    }
    if (organization === "line") {
      const trimmed = text.endsWith("\n") ? text.slice(0, -1) : text;
      return trimmed.split("\n");
    }
    const width = Math.max(1, fixedWidth);
    const records: string[] = [];
    for (let offset = 0; offset < text.length; offset += width) {
      records.push(text.slice(offset, offset + width));
    }
    return records;
  }

  /**
   * Opens (or creates if absent) `path` and returns a WASI file descriptor (`>= 3`).
   *
   * @param path - Virtual file path to open.
   * @returns Non-negative file descriptor (`>= 3`).
   */
  public openDescriptor(path: string): number {
    this.ensureFileBytes(path);
    const fd = this.nextFd;
    this.nextFd += 1;
    this.descriptors.set(fd, { path, readOffset: 0 });
    return fd;
  }

  /**
   * Appends `chunk` bytes to an open virtual file descriptor (`>= 3`).
   *
   * @param fd - Open file descriptor returned by {@link openDescriptor}.
   * @param chunk - Bytes to append.
   * @returns `true` if `fd` is valid, `false` otherwise.
   */
  public writeDescriptor(fd: number, chunk: Uint8Array): boolean {
    const desc = this.descriptors.get(fd);
    if (desc === undefined) {
      return false;
    }
    const existing = this.ensureFileBytes(desc.path);
    const merged = new Uint8Array(new ArrayBuffer(existing.byteLength + chunk.byteLength));
    merged.set(existing, 0);
    merged.set(chunk, existing.byteLength);
    this.files.set(desc.path, merged);
    return true;
  }

  /**
   * Reads up to `maxBytes` from an open virtual file descriptor (`>= 3`), advancing its cursor.
   *
   * @param fd - Open file descriptor returned by {@link openDescriptor}.
   * @param maxBytes - Maximum bytes requested.
   * @returns Read byte slice, or `null` if `fd` is invalid.
   */
  public readDescriptor(fd: number, maxBytes: number): Uint8Array | null {
    const desc = this.descriptors.get(fd);
    if (desc === undefined) {
      return null;
    }
    const existing = this.ensureFileBytes(desc.path);
    const slice = existing.subarray(desc.readOffset, desc.readOffset + maxBytes);
    desc.readOffset += slice.byteLength;
    return slice;
  }

  /**
   * Returns the backing `Uint8Array` for `path`, initializing a 0-byte buffer if absent.
   *
   * @param path - Virtual file path.
   * @returns Stored byte buffer for `path`.
   */
  private ensureFileBytes(path: string): Uint8Array<ArrayBuffer> {
    const existing = this.files.get(path);
    if (existing !== undefined) {
      return existing;
    }
    const empty = new Uint8Array(new ArrayBuffer(0));
    this.files.set(path, empty);
    return empty;
  }

  /**
   * Exports all files currently stored in `MemoryVfs` as a `path -> UTF-8 string` snapshot.
   *
   * @returns Immutable record of all virtual text files.
   */
  public snapshotTextFiles(): Readonly<Record<string, string>> {
    const out: Record<string, string> = {};
    const decoder = new TextDecoder("utf-8");
    for (const [filePath, bytes] of this.files.entries()) {
      out[filePath] = decoder.decode(bytes);
    }
    return out;
  }
}

/**
 * `24x80` character cell buffer modeling enterprise COBOL `SCREEN SECTION` and
 * positioned `DISPLAY ... AT LINE L COL C` terminal output.
 */
export class CobolScreenBuffer {
  /** Array of `24` mutable `80`-column character rows. */
  private readonly grid: string[][];

  /** Flag tracking whether any positioned character write occurred. */
  private dirty = false;

  /**
   * Constructs a blank (`' '`-filled) `24x80` COBOL screen buffer.
   */
  public constructor() {
    this.grid = [];
    for (let r = 0; r < COBOL_SCREEN_ROWS; r += 1) {
      const row: string[] = [];
      for (let c = 0; c < COBOL_SCREEN_COLS; c += 1) {
        row.push(" ");
      }
      this.grid.push(row);
    }
  }

  /**
   * Writes `text` at 1-based `(line, col)` inside the `24x80` terminal grid, clipping at row/column bounds.
   *
   * @param line - 1-based terminal row (`1..24`).
   * @param col - 1-based terminal column (`1..80`).
   * @param text - Text characters to stamp onto the screen row.
   */
  public writeAt(line: number, col: number, text: string): void {
    if (text.length === 0) {
      return;
    }
    const rowIdx = Math.max(0, Math.min(COBOL_SCREEN_ROWS - 1, Math.trunc(line) - 1));
    const startCol = Math.max(0, Math.min(COBOL_SCREEN_COLS - 1, Math.trunc(col) - 1));
    const rowCells = atOrFallback(this.grid, rowIdx, []);
    this.dirty = true;
    for (let i = 0; i < text.length && startCol + i < COBOL_SCREEN_COLS; i += 1) {
      rowCells[startCol + i] = text.charAt(i);
    }
  }

  /**
   * Returns `true` if at least one positioned `SCREEN SECTION` write occurred.
   *
   * @returns `true` when non-blank screen content has been written.
   */
  public hasContent(): boolean {
    return this.dirty;
  }

  /**
   * Renders the `24x80` grid inside an accessible ASCII/box-drawn terminal frame.
   *
   * @returns Framed `24x80` terminal string.
   */
  public renderTerminalBlock(): string {
    const border = `+${"-".repeat(COBOL_SCREEN_COLS)}+`;
    const renderedRows = this.grid.map((cells) => `|${cells.join("")}|`);
    return `[COBOL 24x80 SCREEN SECTION]\n${border}\n${renderedRows.join("\n")}\n${border}`;
  }
}

/**
 * Decodes a lowercase or uppercase hexadecimal string (such as `olang`'s `wasmHex`) into a `Uint8Array`.
 *
 * @param hex - Even-length hexadecimal byte string.
 * @returns `Ok(Uint8Array)` or `Err(WasmAbiFault)`.
 */
export function decodeHexWasmBytes(hex: string): Result<Uint8Array<ArrayBuffer>> {
  const clean = hex.trim();
  if (clean.length === 0 || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
    return err({
      kind: "WasmAbiFault",
      language: "olang",
      detail: "Invalid hexadecimal guest .wasm payload.",
    });
  }
  const byteLen = clean.length / 2;
  const out = new Uint8Array(new ArrayBuffer(byteLen));
  for (let i = 0; i < byteLen; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return ok(out);
}

/**
 * Decodes a standard Base64 string (such as `coblang`'s `executableWasmBase64`) into a `Uint8Array`.
 *
 * @param base64 - Standard Base64-encoded `.wasm` binary string.
 * @returns `Ok(Uint8Array)` or `Err(WasmAbiFault)`.
 */
export function decodeBase64WasmBytes(base64: string): Result<Uint8Array<ArrayBuffer>> {
  const clean = base64.trim();
  if (clean.length === 0) {
    return err({
      kind: "WasmAbiFault",
      language: "coblang",
      detail: "Empty Base64 guest .wasm payload.",
    });
  }
  try {
    const binStr = atob(clean);
    const out = new Uint8Array(new ArrayBuffer(binStr.length));
    for (let i = 0; i < binStr.length; i += 1) {
      out[i] = binStr.charCodeAt(i);
    }
    return ok(out);
  } catch (caught: unknown) {
    return err({
      kind: "WasmAbiFault",
      language: "coblang",
      detail: extractCaughtMessage(caught),
    });
  }
}

/**
 * Creates a zero-copy `Float64Array` view directly over an 8-byte-aligned R `double` vector
 * inside `rook_wasm`'s `WebAssembly.Memory`.
 *
 * @param memory - Guest `WebAssembly.Memory`.
 * @param byteOffset - 8-byte-aligned linear-memory pointer to contiguous IEEE-754 `f64` elements.
 * @param elementCount - Number of `f64` elements.
 * @returns `Ok(Float64Array)` zero-copy view or `Err(WasmAbiFault)` on alignment/bounds violation.
 */
export function viewZeroCopyF64Vector(
  memory: WebAssembly.Memory,
  byteOffset: number,
  elementCount: number,
): Result<Float64Array> {
  if (
    byteOffset < 0 ||
    elementCount < 0 ||
    byteOffset % 8 !== 0 ||
    byteOffset + elementCount * 8 > memory.buffer.byteLength
  ) {
    return err({
      kind: "WasmAbiFault",
      language: "rook",
      detail: `Out-of-bounds or unaligned Float64Array view at offset ${byteOffset} (len=${elementCount}).`,
    });
  }
  return ok(new Float64Array(memory.buffer, byteOffset, elementCount));
}

/**
 * Creates a zero-copy `Int32Array` view directly over a 4-byte-aligned R `integer` vector
 * inside `rook_wasm`'s `WebAssembly.Memory`.
 *
 * @param memory - Guest `WebAssembly.Memory`.
 * @param byteOffset - 4-byte-aligned linear-memory pointer to contiguous `i32` elements.
 * @param elementCount - Number of `i32` elements.
 * @returns `Ok(Int32Array)` zero-copy view or `Err(WasmAbiFault)` on alignment/bounds violation.
 */
export function viewZeroCopyI32Vector(
  memory: WebAssembly.Memory,
  byteOffset: number,
  elementCount: number,
): Result<Int32Array> {
  if (
    byteOffset < 0 ||
    elementCount < 0 ||
    byteOffset % 4 !== 0 ||
    byteOffset + elementCount * 4 > memory.buffer.byteLength
  ) {
    return err({
      kind: "WasmAbiFault",
      language: "rook",
      detail: `Out-of-bounds or unaligned Int32Array view at offset ${byteOffset} (len=${elementCount}).`,
    });
  }
  return ok(new Int32Array(memory.buffer, byteOffset, elementCount));
}

/**
 * Synthesizes an accessible, zero-script SVG plot preview when an R script invokes
 * graphics primitives (`plot`, `barplot`, `hist`, `lines`) over numeric series data.
 *
 * @param sourceCode - R script source text inspected for graphics calls.
 * @param series - Numeric vector values to plot (`>= 2` finite points).
 * @returns Self-contained `<svg ...>` markup string, or `null` when no plot primitive is invoked.
 */
export function buildRookPlotSvgPreview(
  sourceCode: string,
  series: readonly number[],
): string | null {
  if (!/\b(?:plot|barplot|hist|lines)\s*\(/.test(sourceCode)) {
    return null;
  }
  const finite = series.filter((n) => Number.isFinite(n));
  if (finite.length < 2) {
    return null;
  }
  let minVal = atOrFallback(finite, 0, 0);
  let maxVal = minVal;
  for (const v of finite) {
    if (v < minVal) {
      minVal = v;
    }
    if (v > maxVal) {
      maxVal = v;
    }
  }
  const span = maxVal - minVal === 0 ? 1 : maxVal - minVal;
  const width = 320;
  const height = 120;
  const pad = 16;
  const points: string[] = [];
  for (const [idx, val] of finite.entries()) {
    const x = pad + (idx / (finite.length - 1)) * (width - pad * 2);
    const y = height - pad - ((val - minVal) / span) * (height - pad * 2);
    points.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="R vector plot preview"><polyline fill="none" stroke="#38bdf8" stroke-width="2" points="${points.join(" ")}" /></svg>`;
}

/**
 * Formats an uncaught OCaml runtime exception or trap message into canonical `Fatal error: exception ...` form.
 *
 * @param rawMessage - Raw VM or WebAssembly trap detail.
 * @returns Canonical human-readable OCaml exception message.
 */
export function formatOcamlUncaughtException(rawMessage: string): string {
  const trimmed = rawMessage.trim();
  if (trimmed.startsWith("Fatal error: exception")) {
    return trimmed;
  }
  return `Fatal error: exception ${trimmed}`;
}

/** Options configuring a sandboxed guest `.wasm` run inside {@link executeGuestWasmSandbox}. */
export interface GuestSandboxOptions {
  /** Target compiler language (`"coblang"`, `"rook"`, or `"olang"`). */
  readonly language: LanguageId;
  /** Optional standard input text fed to WASI `fd_read(0, ...)`. */
  readonly stdin?: string;
  /** Optional command-line arguments exposed via `args_sizes_get` / `args_get`. */
  readonly args?: readonly string[];
  /** Optional environment variables (`KEY=VALUE`) exposed via `environ_sizes_get` / `environ_get`. */
  readonly envVars?: readonly string[];
  /** Optional pre-populated {@link MemoryVfs} instance. */
  readonly vfs?: MemoryVfs;
  /** Optional explicit exported entrypoint name to invoke (defaults to `"_start"` or `*__wasm_entry`). */
  readonly entrySymbol?: string;
}

/**
 * Narrowing predicate verifying a WebAssembly export is a callable function.
 *
 * @param candidate - Unknown export slot.
 * @returns `true` if `candidate` is a callable function.
 */
function isCallableFn(
  candidate: unknown,
): candidate is (...fnArgs: (number | bigint)[]) => unknown {
  return typeof candidate === "function";
}

/**
 * Encodes an array of UTF-8 strings as null-terminated C strings into WASM linear memory
 * (`ptrsOffset` array of `u32` pointers + `bufOffset` contiguous `"str\0"` bytes).
 *
 * @param memory - Guest `WebAssembly.Memory`.
 * @param items - Strings to marshal (`args` or `KEY=VALUE` entries).
 * @param ptrsOffset - Guest pointer receiving `items.length` 32-bit little-endian pointers.
 * @param bufOffset - Guest pointer receiving concatenated null-terminated UTF-8 strings.
 */
function writeNullTerminatedStringTable(
  memory: WebAssembly.Memory,
  items: readonly string[],
  ptrsOffset: number,
  bufOffset: number,
): void {
  const encoder = new TextEncoder();
  const view = new DataView(memory.buffer);
  const bytesView = new Uint8Array(memory.buffer);
  let cursor = bufOffset;

  for (const [idx, item] of items.entries()) {
    view.setUint32(ptrsOffset + idx * 4, cursor, true);
    const encoded = encoder.encode(item);
    bytesView.set(encoded, cursor);
    cursor += encoded.byteLength;
    bytesView[cursor] = 0;
    cursor += 1;
  }
}

/**
 * Computes the total byte size of null-terminated UTF-8 strings in `items`.
 *
 * @param items - Strings whose UTF-8 + `\0` lengths are summed.
 * @returns Total byte count.
 */
function computeStringTableByteLength(items: readonly string[]): number {
  const encoder = new TextEncoder();
  let total = 0;
  for (const item of items) {
    total += encoder.encode(item).byteLength + 1;
  }
  return total;
}

/**
 * Executes a standalone guest `.wasm` binary directly inside the WebAssembly engine with
 * full clean-room `wasi_snapshot_preview1` and freestanding `env` import shims, `MemoryVfs`
 * file I/O, `coblang` `24x80` `SCREEN SECTION` capture, and `olang` `[@@wasm_export]` discovery.
 *
 * @param wasmBytes - Standalone `.wasm` binary bytes.
 * @param options - Guest execution configuration (language, `stdin`, `args`, `envVars`, `vfs`).
 * @returns `Ok(ExecutionResult)` or `Err(WasmAbiFault)`.
 */
export async function executeGuestWasmSandbox(
  wasmBytes: BufferSource,
  options: GuestSandboxOptions,
): Promise<Result<ExecutionResult>> {
  const startMs = performance.now();
  const vfs = options.vfs ?? new MemoryVfs();
  const screen = new CobolScreenBuffer();
  const args = options.args ?? ["guest.wasm"];
  const envVars = options.envVars ?? [];
  const stdinBytes = new TextEncoder().encode(options.stdin ?? "");
  let stdinOffset = 0;
  let stdout = "";
  let stderr = "";
  let guestMemory = new WebAssembly.Memory({ initial: 1 });
  let rngState = 0x9e3779b9;
  let clockNanos = 1_700_000_000_000_000_000n;
  const decoder = new TextDecoder("utf-8");

  const readUtf8Slice = (ptr: number, len: number): string => {
    if (len <= 0) {
      return "";
    }
    return decoder.decode(new Uint8Array(guestMemory.buffer, ptr, len));
  };

  const wasiImports = {
    fd_write: (fd: number, iovsPtr: number, iovsLen: number, nwrittenPtr: number): number => {
      const view = new DataView(guestMemory.buffer);
      let totalWritten = 0;
      for (let i = 0; i < iovsLen; i += 1) {
        const base = iovsPtr + i * 8;
        const bufPtr = view.getUint32(base, true);
        const bufLen = view.getUint32(base + 4, true);
        const slice = new Uint8Array(guestMemory.buffer, bufPtr, bufLen);
        if (fd === 1) {
          stdout += decoder.decode(slice);
        } else if (fd === 2) {
          stderr += decoder.decode(slice);
        } else if (!vfs.writeDescriptor(fd, slice)) {
          return WASI_EBADF;
        }
        totalWritten += bufLen;
      }
      view.setUint32(nwrittenPtr, totalWritten, true);
      return WASI_ESUCCESS;
    },

    fd_read: (fd: number, iovsPtr: number, iovsLen: number, nreadPtr: number): number => {
      const view = new DataView(guestMemory.buffer);
      const memBytes = new Uint8Array(guestMemory.buffer);
      let totalRead = 0;
      for (let i = 0; i < iovsLen; i += 1) {
        const base = iovsPtr + i * 8;
        const bufPtr = view.getUint32(base, true);
        const bufLen = view.getUint32(base + 4, true);
        if (fd === 0) {
          const chunk = stdinBytes.subarray(stdinOffset, stdinOffset + bufLen);
          memBytes.set(chunk, bufPtr);
          stdinOffset += chunk.byteLength;
          totalRead += chunk.byteLength;
        } else {
          const vfsChunk = vfs.readDescriptor(fd, bufLen);
          if (vfsChunk === null) {
            return WASI_EBADF;
          }
          memBytes.set(vfsChunk, bufPtr);
          totalRead += vfsChunk.byteLength;
        }
      }
      view.setUint32(nreadPtr, totalRead, true);
      return WASI_ESUCCESS;
    },

    environ_sizes_get: (countPtr: number, bufSizePtr: number): number => {
      const view = new DataView(guestMemory.buffer);
      view.setUint32(countPtr, envVars.length, true);
      view.setUint32(bufSizePtr, computeStringTableByteLength(envVars), true);
      return WASI_ESUCCESS;
    },

    environ_get: (environPtr: number, environBufPtr: number): number => {
      writeNullTerminatedStringTable(guestMemory, envVars, environPtr, environBufPtr);
      return WASI_ESUCCESS;
    },

    args_sizes_get: (argcPtr: number, argvBufSizePtr: number): number => {
      const view = new DataView(guestMemory.buffer);
      view.setUint32(argcPtr, args.length, true);
      view.setUint32(argvBufSizePtr, computeStringTableByteLength(args), true);
      return WASI_ESUCCESS;
    },

    args_get: (argvPtr: number, argvBufPtr: number): number => {
      writeNullTerminatedStringTable(guestMemory, args, argvPtr, argvBufPtr);
      return WASI_ESUCCESS;
    },

    clock_time_get: (_clockId: number, _precision: bigint | number, timePtr: number): number => {
      const view = new DataView(guestMemory.buffer);
      clockNanos += 1000n;
      view.setBigUint64(timePtr, clockNanos, true);
      return WASI_ESUCCESS;
    },

    proc_exit: (code: number): never => {
      throw new WasiProcExitSignal(code);
    },

    random_get: (bufPtr: number, bufLen: number): number => {
      const out = new Uint8Array(guestMemory.buffer, bufPtr, bufLen);
      for (let i = 0; i < bufLen; i += 1) {
        rngState ^= rngState << 13;
        rngState ^= rngState >>> 17;
        rngState ^= rngState << 5;
        out[i] = rngState & 0xff;
      }
      return WASI_ESUCCESS;
    },
  };

  const envImports = {
    host_write_stdout: (ptr: number, len: number): number => {
      stdout += readUtf8Slice(ptr, len);
      return len;
    },
    host_write_stderr: (ptr: number, len: number): number => {
      stderr += readUtf8Slice(ptr, len);
      return len;
    },
    host_screen_write: (line: number, col: number, ptr: number, len: number): number => {
      screen.writeAt(line, col, readUtf8Slice(ptr, len));
      return len;
    },
  };

  try {
    const instantiated = await WebAssembly.instantiate(wasmBytes, {
      wasi_snapshot_preview1: wasiImports,
      env: envImports,
    });

    const exp = instantiated.instance.exports;
    if (exp["memory"] instanceof WebAssembly.Memory) {
      guestMemory = exp["memory"];
    }

    const exportedSymbols: string[] = [];
    let autoEntryName: string | null = options.entrySymbol ?? null;
    for (const [symName, symVal] of Object.entries(exp)) {
      if (isCallableFn(symVal)) {
        if (autoEntryName === null && (symName === "_start" || symName.endsWith("__wasm_entry"))) {
          autoEntryName = symName;
        } else if (
          symName !== "_start" &&
          !symName.endsWith("__wasm_entry") &&
          symName !== "olang_simd_f64x2_add"
        ) {
          exportedSymbols.push(symName);
        }
      }
    }

    let exitCode = 0;
    if (autoEntryName !== null) {
      const entryFn = exp[autoEntryName];
      if (isCallableFn(entryFn)) {
        try {
          const rawRet: unknown = autoEntryName.endsWith("__wasm_entry")
            ? entryFn(1n)
            : entryFn();
          if (typeof rawRet === "number") {
            exitCode = rawRet;
          }
        } catch (innerCaught: unknown) {
          if (innerCaught instanceof WasiProcExitSignal) {
            exitCode = innerCaught.exitCode;
          } else {
            throw innerCaught;
          }
        }
      }
    }

    const vfsSnapshot = vfs.snapshotTextFiles();
    const baseResult: ExecutionResult = {
      ok: exitCode === 0,
      exitCode,
      stdout,
      stderr,
      durationMs: Math.max(0.1, performance.now() - startMs),
      ...(screen.hasContent() ? { screenOutput: screen.renderTerminalBlock() } : {}),
      ...(exportedSymbols.length > 0 ? { exportedSymbols } : {}),
      ...(Object.keys(vfsSnapshot).length > 0 ? { vfsFiles: vfsSnapshot } : {}),
    };
    return ok(baseResult);
  } catch (caught: unknown) {
    const rawMsg = extractCaughtMessage(caught);
    const detail =
      options.language === "olang" ? formatOcamlUncaughtException(rawMsg) : rawMsg;
    return err({ kind: "WasmAbiFault", language: options.language, detail });
  }
}
