// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Single unified discriminated error union (`PassglassError`) and total `Result`
 * combinators for Passglass.
 *
 * Replaces non-null `!` unwrap assertions and untyped exceptions across codecs,
 * file uploads, Web Workers, and WebAssembly linear-memory bridges.
 *
 * @module src/errors
 */

/** Supported compiler language identifiers used in structured errors. */
export type ErrorLanguageTag = "coblang" | "rook" | "olang";

/** Exhaustive discriminated union of all domain, codec, I/O, worker, and WASM errors. */
export type PassglassError =
  | {
      /** Unrecognized compiler language identifier. */
      readonly kind: "InvalidLanguage";
      /** Raw unrecognized language token. */
      readonly value: string;
    }
  | {
      /** Target standard does not belong to the active compiler language. */
      readonly kind: "InvalidStandard";
      /** Active compiler language. */
      readonly language: ErrorLanguageTag;
      /** Raw unrecognized target standard token. */
      readonly value: string;
    }
  | {
      /** Unrecognized executable assembly target architecture. */
      readonly kind: "InvalidAsmTarget";
      /** Raw unrecognized assembly target token. */
      readonly value: string;
    }
  | {
      /** Unrecognized compiler optimization level token. */
      readonly kind: "InvalidOptLevel";
      /** Raw unrecognized optimization token. */
      readonly value: string;
    }
  | {
      /** URL share hash does not match `#s=b64u.<payload>` or `#s=z64u.<payload>`. */
      readonly kind: "ShareUrlMalformed";
      /** Diagnostic explanation of the malformed hash fragment. */
      readonly detail: string;
    }
  | {
      /** Base64URL payload contained illegal characters or invalid padding modulus. */
      readonly kind: "ShareBase64Invalid";
      /** Diagnostic explanation of the Base64URL decoding failure. */
      readonly detail: string;
    }
  | {
      /** Browser runtime lacks `CompressionStream` or `DecompressionStream` when needed. */
      readonly kind: "ShareCompressionUnsupported";
      /** Diagnostic explanation of the missing stream API. */
      readonly detail: string;
    }
  | {
      /** Compressed `z64u` payload failed deflate decompression or exceeded safety cap. */
      readonly kind: "ShareDecompressionFailed";
      /** Diagnostic explanation of the decompression error. */
      readonly detail: string;
    }
  | {
      /** Decoded share JSON payload failed strict `ShareStateV1` validation. */
      readonly kind: "ShareSchemaInvalid";
      /** Diagnostic explanation of the schema mismatch. */
      readonly detail: string;
    }
  | {
      /** User uploaded a zero-byte file. */
      readonly kind: "FileUploadEmpty";
      /** Original uploaded filename. */
      readonly filename: string;
    }
  | {
      /** Uploaded file exceeded the client-side byte-size safety limit. */
      readonly kind: "FileUploadTooLarge";
      /** Original uploaded filename. */
      readonly filename: string;
      /** Actual uploaded file size in bytes. */
      readonly byteLength: number;
      /** Maximum permitted file size in bytes. */
      readonly maxBytes: number;
    }
  | {
      /** Uploaded file contained invalid UTF-8 byte sequences. */
      readonly kind: "FileUploadInvalidUtf8";
      /** Original uploaded filename. */
      readonly filename: string;
    }
  | {
      /** Browser `File` stream read failed unexpectedly. */
      readonly kind: "FileUploadReadFailed";
      /** Original uploaded filename. */
      readonly filename: string;
      /** Underlying failure message. */
      readonly detail: string;
    }
  | {
      /** WebAssembly compiler module failed to fetch or instantiate. */
      readonly kind: "WasmLoadFailed";
      /** Target compiler language. */
      readonly language: ErrorLanguageTag;
      /** Underlying instantiation failure message. */
      readonly detail: string;
    }
  | {
      /** WebAssembly linear-memory ABI or guest execution trap occurred. */
      readonly kind: "WasmAbiFault";
      /** Target compiler language. */
      readonly language: ErrorLanguageTag;
      /** Underlying ABI fault explanation. */
      readonly detail: string;
    }
  | {
      /** Web Worker compilation or execution exceeded its watchdog timeout. */
      readonly kind: "WorkerTimeout";
      /** Target compiler language. */
      readonly language: ErrorLanguageTag;
      /** Configured watchdog timeout in milliseconds. */
      readonly timeoutMs: number;
    }
  | {
      /** Unexpected Web Worker message or transport fault. */
      readonly kind: "WorkerProtocolFault";
      /** Underlying protocol fault explanation. */
      readonly detail: string;
    }
  | {
      /** Step command issued while no active debug session exists. */
      readonly kind: "DebuggerSessionInactive";
      /** Target compiler language. */
      readonly language: ErrorLanguageTag;
    }
  | {
      /** System clipboard write operation was rejected or unavailable. */
      readonly kind: "ClipboardUnavailable";
      /** Underlying clipboard error detail. */
      readonly detail: string;
    };

/** Successful variant of {@link Result}. */
export interface OkResult<T> {
  /** Discriminant tag indicating success. */
  readonly ok: true;
  /** Wrapped success value. */
  readonly value: T;
}

/** Failure variant of {@link Result}. */
export interface ErrResult<E> {
  /** Discriminant tag indicating failure. */
  readonly ok: false;
  /** Wrapped domain error value. */
  readonly error: E;
}

/** Total result type representing either {@link OkResult} or {@link ErrResult}. */
export type Result<T, E = PassglassError> = OkResult<T> | ErrResult<E>;

/**
 * Formats any {@link PassglassError} variant into a clear user-facing diagnostic message.
 *
 * @param error - Structured {@link PassglassError} to render.
 * @returns Human-readable diagnostic string.
 */
export function formatPassglassError(error: PassglassError): string {
  switch (error.kind) {
    case "InvalidLanguage":
      return `Unsupported compiler language '${error.value}'.`;
    case "InvalidStandard":
      return `Target standard '${error.value}' is not valid for '${error.language}'.`;
    case "InvalidAsmTarget":
      return `Unsupported assembly target '${error.value}'.`;
    case "InvalidOptLevel":
      return `Unsupported optimization level '${error.value}'.`;
    case "ShareUrlMalformed":
      return `Malformed share URL fragment: ${error.detail}`;
    case "ShareBase64Invalid":
      return `Invalid Base64 share payload: ${error.detail}`;
    case "ShareCompressionUnsupported":
      return `Compressed share URL cannot be processed: ${error.detail}`;
    case "ShareDecompressionFailed":
      return `Failed to decompress shared example: ${error.detail}`;
    case "ShareSchemaInvalid":
      return `Shared example payload is invalid: ${error.detail}`;
    case "FileUploadEmpty":
      return `Uploaded file '${error.filename}' is empty.`;
    case "FileUploadTooLarge":
      return `Uploaded file '${error.filename}' (${error.byteLength} bytes) exceeds the ${error.maxBytes}-byte limit.`;
    case "FileUploadInvalidUtf8":
      return `Uploaded file '${error.filename}' is not valid UTF-8 text.`;
    case "FileUploadReadFailed":
      return `Could not read uploaded file '${error.filename}': ${error.detail}`;
    case "WasmLoadFailed":
      return `Failed to load ${error.language} WebAssembly module: ${error.detail}`;
    case "WasmAbiFault":
      return `${error.language} WebAssembly ABI fault: ${error.detail}`;
    case "WorkerTimeout":
      return `${error.language} worker timed out after ${error.timeoutMs} ms and was reset.`;
    case "WorkerProtocolFault":
      return `Compiler worker protocol error: ${error.detail}`;
    case "DebuggerSessionInactive":
      return `No active ${error.language} debug session; press Debug (F5) to start.`;
    case "ClipboardUnavailable":
      return `Clipboard unavailable (${error.detail}); share URL has been written to the address bar.`;
  }
}

/**
 * Extracts a human-readable message from an unknown caught runtime exception value.
 *
 * @param caught - Arbitrary caught exception value.
 * @returns `caught.message` for `Error` instances, or `String(caught)` otherwise.
 */
export function extractCaughtMessage(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}

/**
 * Constructs a successful {@link OkResult} wrapping `value`.
 *
 * @param value - Value to wrap.
 * @returns {@link OkResult} containing `value`.
 */
export function ok<T>(value: T): OkResult<T> {
  return { ok: true, value };
}

/**
 * Constructs a failed {@link ErrResult} wrapping `error`.
 *
 * @param error - Error value to wrap.
 * @returns {@link ErrResult} containing `error`.
 */
export function err<E = PassglassError>(error: E): ErrResult<E> {
  return { ok: false, error };
}

/**
 * Type predicate returning `true` when `result` is an {@link OkResult}.
 *
 * @param result - Result instance to inspect.
 * @returns `true` if `result.ok === true`.
 */
export function isOk<T, E>(result: Result<T, E>): result is OkResult<T> {
  return result.ok;
}

/**
 * Type predicate returning `true` when `result` is an {@link ErrResult}.
 *
 * @param result - Result instance to inspect.
 * @returns `true` if `result.ok === false`.
 */
export function isErr<T, E>(result: Result<T, E>): result is ErrResult<E> {
  return !result.ok;
}

/**
 * Transforms the success value of `result` using `fn`, leaving errors untouched.
 *
 * @param result - Input result.
 * @param fn - Pure mapping function for the success value.
 * @returns Mapped {@link Result}.
 */
export function mapResult<T, U, E>(result: Result<T, E>, fn: (value: T) => U): Result<U, E> {
  return result.ok ? ok(fn(result.value)) : result;
}

/**
 * Transforms the error value of `result` using `fn`, leaving successes untouched.
 *
 * @param result - Input result.
 * @param fn - Pure mapping function for the error value.
 * @returns Error-mapped {@link Result}.
 */
export function mapErrResult<T, E, F>(result: Result<T, E>, fn: (error: E) => F): Result<T, F> {
  return result.ok ? result : err(fn(result.error));
}

/**
 * Monadic bind chaining a fallible `fn` onto a successful `result`.
 *
 * @param result - Input result.
 * @param fn - Fallible continuation returning a {@link Result}.
 * @returns Chained {@link Result}.
 */
export function andThenResult<T, U, E>(
  result: Result<T, E>,
  fn: (value: T) => Result<U, E>,
): Result<U, E> {
  return result.ok ? fn(result.value) : result;
}

/**
 * Extracts `result.value` when successful, or returns `fallback` on failure.
 *
 * @param result - Input result.
 * @param fallback - Default value returned when `result` is an error.
 * @returns Unwrapped value or `fallback`.
 */
export function unwrapOr<T, E>(result: Result<T, E>, fallback: T): T {
  return result.ok ? result.value : fallback;
}

/**
 * Sequences an array of {@link Result} values into a single result of an array,
 * short-circuiting on the first encountered error.
 *
 * @param results - Ordered list of results to collect.
 * @returns `Ok` with all values, or the first `Err`.
 */
export function collectResults<T, E>(results: readonly Result<T, E>[]): Result<readonly T[], E> {
  const values: T[] = [];
  for (const item of results) {
    if (!item.ok) {
      return item;
    }
    values.push(item.value);
  }
  return ok(values);
}
