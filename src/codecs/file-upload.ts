// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Client-side UTF-8 source file upload and drag-and-drop loader with strict
 * byte-size bounds and automatic language inference from file extensions.
 *
 * @module src/codecs/file-upload
 */

import { getLanguageSpec, inferLanguageFromFilename } from "../catalog/languages.ts";
import type { LanguageId, TargetStandardId } from "../domain.ts";
import { err, extractCaughtMessage, ok, type Result } from "../errors.ts";

/** Default maximum uploaded source file size (`1 MiB` = `1,048,576` bytes). */
export const MAX_UPLOAD_FILE_BYTES = 1_048_576;

/** Minimal structural contract for a browser `File` or test double. */
export interface ReadableUploadFile {
  /** Original uploaded filename (used for extension inference and error messages). */
  readonly name: string;
  /** File byte length reported by the browser. */
  readonly size: number;
  /**
   * Asynchronously reads the file contents as a raw `ArrayBuffer`.
   *
   * @returns Promise resolving to the file's raw byte buffer.
   */
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** Validated and normalized source payload loaded from a user-uploaded file. */
export interface LoadedSourceFile {
  /** Original uploaded filename. */
  readonly filename: string;
  /** Inferred (or fallback) compiler language identifier. */
  readonly language: LanguageId;
  /** Default target standard corresponding to `language`. */
  readonly standard: TargetStandardId;
  /** LF-normalized UTF-8 source code text. */
  readonly code: string;
}

/**
 * Reads, validates, UTF-8-decodes, and LF-normalizes an uploaded source file.
 *
 * @param file - Browser `File` object from `<input type="file">` or `DataTransfer`.
 * @param fallbackLanguage - Active language retained when `file.name` has an unknown extension.
 * @param maxBytes - Maximum allowed byte size (defaults to {@link MAX_UPLOAD_FILE_BYTES}).
 * @returns `Ok(LoadedSourceFile)` or `Err(FileUploadEmpty | FileUploadTooLarge | FileUploadInvalidUtf8 | FileUploadReadFailed)`.
 */
export async function readUploadedSourceFile(
  file: ReadableUploadFile,
  fallbackLanguage: LanguageId,
  maxBytes: number = MAX_UPLOAD_FILE_BYTES,
): Promise<Result<LoadedSourceFile>> {
  if (file.size === 0) {
    return err({ kind: "FileUploadEmpty", filename: file.name });
  }
  if (file.size > maxBytes) {
    return err({
      kind: "FileUploadTooLarge",
      filename: file.name,
      byteLength: file.size,
      maxBytes,
    });
  }

  let rawBuffer: ArrayBuffer;
  try {
    rawBuffer = await file.arrayBuffer();
  } catch (caught: unknown) {
    return err({
      kind: "FileUploadReadFailed",
      filename: file.name,
      detail: extractCaughtMessage(caught),
    });
  }

  const bytes = new Uint8Array(rawBuffer);
  if (bytes.byteLength === 0) {
    return err({ kind: "FileUploadEmpty", filename: file.name });
  }
  if (bytes.byteLength > maxBytes) {
    return err({
      kind: "FileUploadTooLarge",
      filename: file.name,
      byteLength: bytes.byteLength,
      maxBytes,
    });
  }

  let decodedText: string;
  try {
    decodedText = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return err({
      kind: "FileUploadInvalidUtf8",
      filename: file.name,
    });
  }

  const normalizedCode = decodedText.replace(/\r\n?/g, "\n");
  const inferredLanguage = inferLanguageFromFilename(file.name) ?? fallbackLanguage;
  const spec = getLanguageSpec(inferredLanguage);

  return ok({
    filename: file.name,
    language: inferredLanguage,
    standard: spec.defaultStandard,
    code: normalizedCode,
  });
}
