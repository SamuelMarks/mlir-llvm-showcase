// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Type-safe DOM lookup and clipboard/announcer helpers avoiding non-null `!`
 * assertions and `as` type casts.
 *
 * @module src/ui/dom-helpers
 */

import { err, extractCaughtMessage, ok, type Result } from "../errors.ts";

/**
 * Looks up an `HTMLElement` by `id` inside `doc`.
 *
 * @param doc - Owning DOM `Document`.
 * @param id - Element `id` attribute.
 * @returns Matching `HTMLElement`, or `null` if missing.
 */
export function queryElement(doc: Document, id: string): HTMLElement | null {
  return doc.getElementById(id);
}

/**
 * Looks up an `HTMLSelectElement` by `id` inside `doc`.
 *
 * @param doc - Owning DOM `Document`.
 * @param id - Select element `id` attribute.
 * @returns Matching `HTMLSelectElement`, or `null` if missing or another tag.
 */
export function querySelect(doc: Document, id: string): HTMLSelectElement | null {
  const el = doc.getElementById(id);
  return el instanceof HTMLSelectElement ? el : null;
}

/**
 * Looks up an `HTMLButtonElement` by `id` inside `doc`.
 *
 * @param doc - Owning DOM `Document`.
 * @param id - Button element `id` attribute.
 * @returns Matching `HTMLButtonElement`, or `null` if missing or another tag.
 */
export function queryButton(doc: Document, id: string): HTMLButtonElement | null {
  const el = doc.getElementById(id);
  return el instanceof HTMLButtonElement ? el : null;
}

/**
 * Looks up an `HTMLTextAreaElement` by `id` inside `doc`.
 *
 * @param doc - Owning DOM `Document`.
 * @param id - Textarea element `id` attribute.
 * @returns Matching `HTMLTextAreaElement`, or `null` if missing or another tag.
 */
export function queryTextArea(doc: Document, id: string): HTMLTextAreaElement | null {
  const el = doc.getElementById(id);
  return el instanceof HTMLTextAreaElement ? el : null;
}

/**
 * Looks up an `HTMLInputElement` by `id` inside `doc`.
 *
 * @param doc - Owning DOM `Document`.
 * @param id - Input element `id` attribute.
 * @returns Matching `HTMLInputElement`, or `null` if missing or another tag.
 */
export function queryInput(doc: Document, id: string): HTMLInputElement | null {
  const el = doc.getElementById(id);
  return el instanceof HTMLInputElement ? el : null;
}

/** Error thrown internally when a required mount landmark ID is absent from a `Document`. */
export class MissingDomElementError extends Error {
  /**
   * Constructs a `MissingDomElementError` for missing element `id`.
   *
   * @param id - Missing DOM `id` attribute.
   */
  public constructor(id: string) {
    super(`Required DOM element '#${id}' is missing.`);
  }
}

/**
 * Resolves a required `HTMLElement` by `id` or throws {@link MissingDomElementError}.
 *
 * @param doc - Owning DOM `Document`.
 * @param id - Required element `id`.
 * @returns Matching `HTMLElement`.
 */
export function mustElement(doc: Document, id: string): HTMLElement {
  const el = queryElement(doc, id);
  if (el === null) {
    throw new MissingDomElementError(id);
  }
  return el;
}

/**
 * Resolves a required `HTMLSelectElement` by `id` or throws {@link MissingDomElementError}.
 *
 * @param doc - Owning DOM `Document`.
 * @param id - Required `<select>` `id`.
 * @returns Matching `HTMLSelectElement`.
 */
export function mustSelect(doc: Document, id: string): HTMLSelectElement {
  const el = querySelect(doc, id);
  if (el === null) {
    throw new MissingDomElementError(id);
  }
  return el;
}

/**
 * Resolves a required `HTMLButtonElement` by `id` or throws {@link MissingDomElementError}.
 *
 * @param doc - Owning DOM `Document`.
 * @param id - Required `<button>` `id`.
 * @returns Matching `HTMLButtonElement`.
 */
export function mustButton(doc: Document, id: string): HTMLButtonElement {
  const el = queryButton(doc, id);
  if (el === null) {
    throw new MissingDomElementError(id);
  }
  return el;
}

/**
 * Resolves a required `HTMLTextAreaElement` by `id` or throws {@link MissingDomElementError}.
 *
 * @param doc - Owning DOM `Document`.
 * @param id - Required `<textarea>` `id`.
 * @returns Matching `HTMLTextAreaElement`.
 */
export function mustTextArea(doc: Document, id: string): HTMLTextAreaElement {
  const el = queryTextArea(doc, id);
  if (el === null) {
    throw new MissingDomElementError(id);
  }
  return el;
}

/**
 * Resolves a required `HTMLInputElement` by `id` or throws {@link MissingDomElementError}.
 *
 * @param doc - Owning DOM `Document`.
 * @param id - Required `<input>` `id`.
 * @returns Matching `HTMLInputElement`.
 */
export function mustInput(doc: Document, id: string): HTMLInputElement {
  const el = queryInput(doc, id);
  if (el === null) {
    throw new MissingDomElementError(id);
  }
  return el;
}

/**
 * Updates the WAI-ARIA polite live-region announcer with `message`.
 *
 * @param doc - Owning DOM `Document`.
 * @param message - Concise status message read by assistive technologies.
 */
export function announcePolite(doc: Document, message: string): void {
  const region = doc.getElementById("a11y-announcer");
  if (region !== null) {
    region.textContent = message;
  }
}

/** Structural clipboard capability satisfied by browser `Navigator` and test doubles. */
export interface ClipboardCapableNavigator {
  /** Optional Web Clipboard API surface. */
  readonly clipboard?: {
    /** Writes UTF-8 plain text to the system clipboard. */
    writeText?: (text: string) => Promise<void>;
  };
}

/**
 * Writes `text` to the system clipboard when available, returning a structured {@link Result}.
 *
 * @param nav - Browser `Navigator` instance (or `undefined` in headless environments).
 * @param text - UTF-8 text to copy.
 * @returns `Ok(undefined)` on success, or `Err(ClipboardUnavailable)`.
 */
export async function writeClipboardSafe(
  nav: ClipboardCapableNavigator | undefined,
  text: string,
): Promise<Result<undefined>> {
  if (nav?.clipboard === undefined || typeof nav.clipboard.writeText !== "function") {
    return err({
      kind: "ClipboardUnavailable",
      detail: "navigator.clipboard.writeText is not supported",
    });
  }
  try {
    await nav.clipboard.writeText(text);
    return ok(undefined);
  } catch (caught: unknown) {
    return err({ kind: "ClipboardUnavailable", detail: extractCaughtMessage(caught) });
  }
}
