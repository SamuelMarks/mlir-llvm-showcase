// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Accessible zero-framework source editor controller pairing a native `<textarea>`
 * with a synchronized syntax-highlighted `<pre><code>` backdrop, interactive
 * breakpoint gutter, WCAG 2.1.2 `Escape` focus-trap release, and file drag-and-drop.
 *
 * @module src/ui/editor
 */

import { readUploadedSourceFile, type LoadedSourceFile } from "../codecs/file-upload.ts";
import { atOrFallback, findCorrelationForSourceLine, type LineRange } from "../domain.ts";
import type { Result } from "../errors.ts";
import { tokenizeSourceByLanguage } from "../highlight/ir-asm.ts";
import { renderHighlightedLines } from "../highlight/tokens.ts";
import type { AppState, AppStateController } from "../state/store.ts";
import { announcePolite } from "./dom-helpers.ts";
import { scrollActiveStepLineIntoView } from "./ir-inspector.ts";

/** Callbacks emitted by {@link SourceEditorController} on code edits, breakpoint toggles, and file drops. */
export interface SourceEditorCallbacks {
  /**
   * Fired whenever the user edits source text via typing or Tab indentation.
   *
   * @param nextCode - Updated editor source buffer.
   */
  onCodeEdited(nextCode: string): void;
  /**
   * Fired whenever a user drops a file onto the editor pane.
   *
   * @param result - Validated uploaded file payload or domain error.
   */
  onFileDropped(result: Result<LoadedSourceFile>): void;
  /**
   * Optional hook fired whenever the user toggles a gutter or `F9` breakpoint.
   *
   * @param breakpoints - Updated sorted 1-based breakpoint line numbers.
   */
  onBreakpointsChanged?(breakpoints: readonly number[]): void;
}

/**
 * Computes the 1-based line number corresponding to UTF-16 character `offset` inside `text`.
 *
 * @param text - Full editor text buffer.
 * @param offset - Zero-based UTF-16 cursor index (`selectionStart`).
 * @returns 1-based line number (`>= 1`).
 */
export function computeCursorLine(text: string, offset: number): number {
  const clamped = Math.max(0, Math.min(offset, text.length));
  let line = 1;
  for (let i = 0; i < clamped; i += 1) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
    }
  }
  return line;
}

/**
 * Computes the zero-based UTF-16 character offset for 1-based `(line, column)` inside `text`.
 *
 * @param text - Full editor text buffer.
 * @param line - 1-based target line number.
 * @param column - 1-based target column number.
 * @returns Clamped zero-based UTF-16 offset into `text`.
 */
export function computeOffsetForLineColumn(text: string, line: number, column: number): number {
  const lines = text.split("\n");
  const targetLineIdx = Math.max(0, Math.min(line - 1, lines.length - 1));
  let offset = 0;
  for (const priorLine of lines.slice(0, targetLineIdx)) {
    offset += priorLine.length + 1;
  }
  const lineLen = atOrFallback(lines, targetLineIdx, "").length;
  const colOffset = Math.max(0, Math.min(column - 1, lineLen));
  return offset + colOffset;
}

/**
 * Applies 2-space indentation or outdentation to the line containing `selectionStart`.
 *
 * @param code - Current editor buffer.
 * @param selectionStart - Current cursor start offset.
 * @param outdent - When `true`, removes up to 2 leading spaces; when `false`, inserts 2 spaces.
 * @returns Updated `{ code, cursor }` pair.
 */
export function applyTwoSpaceIndent(
  code: string,
  selectionStart: number,
  outdent: boolean,
): { readonly code: string; readonly cursor: number } {
  const lineStart = code.lastIndexOf("\n", Math.max(0, selectionStart - 1)) + 1;
  if (!outdent) {
    const nextCode = `${code.slice(0, selectionStart)}  ${code.slice(selectionStart)}`;
    return { code: nextCode, cursor: selectionStart + 2 };
  }
  const prefix = code.slice(lineStart, lineStart + 2);
  const removeCount = prefix === "  " ? 2 : prefix.startsWith(" ") ? 1 : 0;
  if (removeCount === 0) {
    return { code, cursor: selectionStart };
  }
  const nextCode = `${code.slice(0, lineStart)}${code.slice(lineStart + removeCount)}`;
  return {
    code: nextCode,
    cursor: Math.max(lineStart, selectionStart - removeCount),
  };
}

/**
 * Manages the source `<textarea>`, syntax overlay, interactive breakpoint gutter, and dropzone.
 */
export class SourceEditorController {
  /** Reactive application store. */
  private readonly store: AppStateController;

  /** Interactive `<textarea>` receiving keyboard input and screen-reader focus. */
  private readonly textarea: HTMLTextAreaElement;

  /** Scrollable `<pre>` container wrapping the syntax-highlighted `<code>` overlay. */
  private readonly highlightPre: HTMLElement;

  /** Target `<code>` container receiving XSS-safe highlighted line nodes. */
  private readonly highlightCode: HTMLElement;

  /** Line-number and breakpoint button gutter container. */
  private readonly gutter: HTMLElement;

  /** Drag-and-drop wrapper surrounding the gutter and editor stage. */
  private readonly dropzone: HTMLElement;

  /** Badge displaying current WCAG `Tab` key mode (`Indent` vs `Move Focus`). */
  private readonly tabStatusBadge: HTMLElement;

  /** Last rendered gutter line count + breakpoint signature cache to avoid redundant DOM rebuilds. */
  private lastGutterSignature = "";

  /** Registered editor interaction callbacks. */
  private readonly callbacks: SourceEditorCallbacks;

  /**
   * Constructs and binds listeners for the source editor pane.
   *
   * @param store - Reactive application state store.
   * @param elements - Validated DOM elements for the editor pane.
   * @param callbacks - Edit and file-drop callbacks.
   */
  public constructor(
    store: AppStateController,
    elements: {
      readonly textarea: HTMLTextAreaElement;
      readonly highlightPre: HTMLElement;
      readonly highlightCode: HTMLElement;
      readonly gutter: HTMLElement;
      readonly dropzone: HTMLElement;
      readonly tabStatusBadge: HTMLElement;
    },
    callbacks: SourceEditorCallbacks,
  ) {
    this.store = store;
    this.textarea = elements.textarea;
    this.highlightPre = elements.highlightPre;
    this.highlightCode = elements.highlightCode;
    this.gutter = elements.gutter;
    this.dropzone = elements.dropzone;
    this.tabStatusBadge = elements.tabStatusBadge;
    this.callbacks = callbacks;

    this.bindEvents(callbacks);
  }

  /**
   * Synchronizes the `<textarea>` value, syntax overlay, breakpoint gutter, and decorations with `state`.
   *
   * @param state - Current immutable {@link AppState}.
   */
  public render(state: AppState): void {
    if (this.textarea.value !== state.sourceCode) {
      this.textarea.value = state.sourceCode;
    }

    this.tabStatusBadge.textContent = state.editorTabTrapped
      ? "Tab: Indent (Esc moves focus)"
      : "Tab: Moves Focus (type to indent)";

    const tokenizedLines = tokenizeSourceByLanguage(state.language, state.sourceCode);
    const errorLines = new Set<number>();
    const warningLines = new Set<number>();
    for (const diag of state.artifact?.diagnostics ?? []) {
      if (diag.severity === "error") {
        errorLines.add(diag.line);
      } else if (diag.severity === "warning") {
        warningLines.add(diag.line);
      }
    }

    const activeStepLine = state.debugSnapshot?.active === true
      ? state.debugSnapshot.correlation.sourceLine
      : null;
    const activeStepRange: LineRange | null =
      activeStepLine !== null ? [activeStepLine, activeStepLine] : null;
    const correlatedRange: LineRange | null =
      state.hoveredCorrelation !== null
        ? [state.hoveredCorrelation.sourceLine, state.hoveredCorrelation.sourceLine]
        : null;

    renderHighlightedLines(this.highlightCode, tokenizedLines, {
      correlatedRange,
      activeStepRange,
      errorLines,
      warningLines,
      showInlineLineNumbers: false,
    });

    if (activeStepLine !== null) {
      scrollActiveStepLineIntoView(this.highlightCode);
    }

    this.renderGutter(tokenizedLines.length, state.breakpoints);
  }

  /**
   * Moves keyboard focus into the editor `<textarea>` at 1-based `(line, column)`.
   *
   * @param line - 1-based line number.
   * @param column - 1-based column number.
   */
  public jumpToLine(line: number, column: number): void {
    const offset = computeOffsetForLineColumn(this.textarea.value, line, column);
    this.textarea.focus();
    this.textarea.setSelectionRange(offset, offset);
    this.updateHoverFromCursor();
  }

  /**
   * Toggles a breakpoint on the line currently containing the `<textarea>` cursor (`F9`).
   */
  public toggleBreakpointAtCursor(): void {
    const line = computeCursorLine(this.textarea.value, this.textarea.selectionStart);
    const enabled = this.store.toggleBreakpoint(line);
    this.callbacks.onBreakpointsChanged?.(this.store.getState().breakpoints);
    announcePolite(
      this.textarea.ownerDocument,
      enabled ? `Breakpoint added on line ${line}` : `Breakpoint removed on line ${line}`,
    );
  }

  /**
   * Binds input, scroll, keyboard, hover, and drag-and-drop listeners.
   *
   * @param callbacks - Edit and file-drop callbacks.
   */
  private bindEvents(callbacks: SourceEditorCallbacks): void {
    this.textarea.addEventListener("input", () => {
      if (!this.store.getState().editorTabTrapped) {
        this.store.update({ editorTabTrapped: true });
      }
      callbacks.onCodeEdited(this.textarea.value);
    });

    this.textarea.addEventListener("scroll", () => {
      this.highlightPre.scrollTop = this.textarea.scrollTop;
      this.highlightPre.scrollLeft = this.textarea.scrollLeft;
      this.gutter.scrollTop = this.textarea.scrollTop;
    });

    this.textarea.addEventListener("focus", () => {
      this.store.update({ editorTabTrapped: true });
    });

    this.textarea.addEventListener("click", () => {
      this.updateHoverFromCursor();
    });

    this.textarea.addEventListener("keyup", () => {
      this.updateHoverFromCursor();
    });

    this.textarea.addEventListener("keydown", (evt: KeyboardEvent) => {
      if (evt.key === "Escape") {
        evt.preventDefault();
        this.store.update({ editorTabTrapped: false });
        announcePolite(
          this.textarea.ownerDocument,
          "Tab key now moves focus out of the editor.",
        );
        return;
      }

      if (evt.key === "F9") {
        evt.preventDefault();
        this.toggleBreakpointAtCursor();
        return;
      }

      if (evt.key === "Tab" && this.store.getState().editorTabTrapped) {
        evt.preventDefault();
        const edited = applyTwoSpaceIndent(
          this.textarea.value,
          this.textarea.selectionStart,
          evt.shiftKey,
        );
        this.textarea.value = edited.code;
        this.textarea.setSelectionRange(edited.cursor, edited.cursor);
        callbacks.onCodeEdited(edited.code);
      }
    });

    this.dropzone.addEventListener("dragover", (evt: DragEvent) => {
      evt.preventDefault();
      this.dropzone.dataset["dropActive"] = "true";
    });

    this.dropzone.addEventListener("dragleave", () => {
      this.dropzone.dataset["dropActive"] = "false";
    });

    this.dropzone.addEventListener("drop", (evt: DragEvent) => {
      evt.preventDefault();
      this.dropzone.dataset["dropActive"] = "false";
      const firstFile = evt.dataTransfer?.files[0];
      if (firstFile !== undefined) {
        void readUploadedSourceFile(firstFile, this.store.getState().language).then((res) => {
          callbacks.onFileDropped(res);
        });
      }
    });
  }

  /**
   * Updates cross-pane `hoveredCorrelation` from the active `<textarea>` cursor line.
   */
  private updateHoverFromCursor(): void {
    const state = this.store.getState();
    const lineMap = state.artifact?.lineMap ?? [];
    const line = computeCursorLine(this.textarea.value, this.textarea.selectionStart);
    const corr = findCorrelationForSourceLine(lineMap, line);
    if (corr !== state.hoveredCorrelation) {
      this.store.update({ hoveredCorrelation: corr });
    }
  }

  /**
   * Rebuilds or updates the interactive line-number and breakpoint buttons in `#editor-gutter`.
   *
   * @param lineCount - Total number of lines in the source buffer.
   * @param breakpoints - Sorted active 1-based breakpoint line numbers.
   */
  private renderGutter(lineCount: number, breakpoints: readonly number[]): void {
    const sig = `${lineCount}:${breakpoints.join(",")}`;
    if (sig === this.lastGutterSignature) {
      return;
    }
    this.lastGutterSignature = sig;

    const bpSet = new Set<number>(breakpoints);
    const doc = this.gutter.ownerDocument;
    const frag = doc.createDocumentFragment();
    const total = Math.max(1, lineCount);

    for (let lineNo = 1; lineNo <= total; lineNo += 1) {
      const row = doc.createElement("div");
      row.className = "gutter-row";

      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "gutter-bp-btn";
      const isSet = bpSet.has(lineNo);
      btn.setAttribute("aria-pressed", isSet ? "true" : "false");
      btn.setAttribute("aria-label", `Toggle breakpoint on line ${lineNo}`);
      btn.dataset["line"] = `${lineNo}`;

      const dot = doc.createElement("span");
      dot.className = "gutter-bp-dot";
      dot.setAttribute("aria-hidden", "true");

      const num = doc.createElement("span");
      num.textContent = `${lineNo}`;

      btn.append(dot, num);
      btn.addEventListener("click", () => {
        const added = this.store.toggleBreakpoint(lineNo);
        this.callbacks.onBreakpointsChanged?.(this.store.getState().breakpoints);
        announcePolite(
          doc,
          added ? `Breakpoint added on line ${lineNo}` : `Breakpoint removed on line ${lineNo}`,
        );
      });
      btn.addEventListener("mouseenter", () => {
        const lineMap = this.store.getState().artifact?.lineMap ?? [];
        this.store.update({
          hoveredCorrelation: findCorrelationForSourceLine(lineMap, lineNo),
        });
      });

      row.appendChild(btn);
      frag.appendChild(row);
    }

    this.gutter.replaceChildren(frag);
  }
}
