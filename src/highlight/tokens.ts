// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Semantic syntax-highlighting token model, line-splitting utilities, and
 * XSS-safe `DocumentFragment` DOM renderer for Passglass.
 *
 * @module src/highlight/tokens
 */

import { isLineInRange, type LineRange } from "../domain.ts";

/** Semantic token classification mapped to high-contrast CSS custom properties. */
export type SyntaxTokenKind =
  | "plain"
  | "keyword"
  | "type"
  | "builtin"
  | "dialect-op"
  | "ssa-value"
  | "register"
  | "symbol"
  | "label"
  | "number"
  | "string"
  | "comment"
  | "attribute"
  | "operator"
  | "punctuation"
  | "indicator";

/** Single contiguous lexeme within a source or IR line. */
export interface SyntaxToken {
  /** Semantic category used for styling (`tok-<kind>`). */
  readonly kind: SyntaxTokenKind;
  /** Exact raw substring slice (never mutated, preserving tab/space alignment). */
  readonly text: string;
}

/** Ordered list of tokens forming one 1-based line of text. */
export interface SyntaxLineTokens {
  /** 1-based line number. */
  readonly lineNumber: number;
  /** Ordered non-overlapping tokens whose concatenation equals the original line. */
  readonly tokens: readonly SyntaxToken[];
}

/** Per-view line highlight decorations applied during DOM rendering. */
export interface LineDecorations {
  /** Optional inclusive line range highlighted by bidirectional cross-IR hover. */
  readonly correlatedRange: LineRange | null;
  /** Optional inclusive line range highlighted as the active debugger step / instruction pointer. */
  readonly activeStepRange: LineRange | null;
  /** Optional set of 1-based lines carrying compiler error diagnostics. */
  readonly errorLines?: ReadonlySet<number>;
  /** Optional set of 1-based lines carrying compiler warning diagnostics. */
  readonly warningLines?: ReadonlySet<number>;
  /** When `true`, renders line-number prefixes and hover attributes for read-only IR/ASM views. */
  readonly showInlineLineNumbers?: boolean;
}

/**
 * Appends a raw (potentially multi-line) token onto a growing array of per-line token buckets,
 * merging adjacent tokens of identical `kind` on the same line.
 *
 * @param lines - Mutable array of per-line token arrays (`lines.length >= 1`).
 * @param kind - Semantic category of `text`.
 * @param text - Token substring (may span `\n` newlines).
 */
export function pushTokenAcrossLines(
  lines: SyntaxToken[][],
  kind: SyntaxTokenKind,
  text: string,
): void {
  if (text.length === 0) {
    return;
  }
  let currentBucket = lines[lines.length - 1];
  if (currentBucket === undefined) {
    currentBucket = [];
    lines.push(currentBucket);
  }
  const parts = text.split("\n");
  let isFirstLine = true;
  for (const segment of parts) {
    if (!isFirstLine) {
      currentBucket = [];
      lines.push(currentBucket);
    }
    isFirstLine = false;
    if (segment.length === 0) {
      continue;
    }
    const prev = currentBucket[currentBucket.length - 1];
    if (prev?.kind === kind) {
      currentBucket[currentBucket.length - 1] = {
        kind,
        text: prev.text + segment,
      };
    } else {
      currentBucket.push({ kind, text: segment });
    }
  }
}

/**
 * Finalizes mutable per-line token buckets into immutable 1-based {@link SyntaxLineTokens}.
 *
 * @param buckets - Mutable per-line token arrays populated during lexing.
 * @returns Immutable 1-based {@link SyntaxLineTokens} array.
 */
export function finalizeLineBuckets(buckets: readonly (readonly SyntaxToken[])[]): readonly SyntaxLineTokens[] {
  return buckets.map((tokens, idx) => ({
    lineNumber: idx + 1,
    tokens,
  }));
}

/**
 * Renders tokenized lines into `container` using XSS-safe DOM node creation (`createElement`
 * and `textContent` only—zero `innerHTML`).
 *
 * @param container - Target `<code class="code-lines">` or inspector container element.
 * @param lines - Tokenized lines produced by one of the 6 Passglass lexers.
 * @param decorations - Hover correlation, active step, and diagnostic line decorations.
 */
export function renderHighlightedLines(
  container: HTMLElement,
  lines: readonly SyntaxLineTokens[],
  decorations: LineDecorations,
): void {
  const doc = container.ownerDocument;
  const fragment = doc.createDocumentFragment();

  for (const line of lines) {
    const row = doc.createElement("div");
    row.className = "code-line";
    row.dataset["line"] = `${line.lineNumber}`;

    const isActiveStep =
      decorations.activeStepRange !== null &&
      isLineInRange(line.lineNumber, decorations.activeStepRange);
    const isCorrelated =
      decorations.correlatedRange !== null &&
      isLineInRange(line.lineNumber, decorations.correlatedRange);

    if (isActiveStep) {
      row.classList.add("code-line--active-step");
      row.dataset["activeStep"] = "true";
    } else if (isCorrelated) {
      row.classList.add("code-line--correlated");
    }

    if (decorations.errorLines?.has(line.lineNumber) === true) {
      row.classList.add("code-line--error");
    } else if (decorations.warningLines?.has(line.lineNumber) === true) {
      row.classList.add("code-line--warning");
    }

    if (decorations.showInlineLineNumbers === true) {
      const gutter = doc.createElement("span");
      gutter.className = "inspector-line-num";
      gutter.setAttribute("aria-hidden", "true");
      const ipMarker =
        isActiveStep && decorations.activeStepRange[0] === line.lineNumber ? "→" : " ";
      gutter.textContent = `${ipMarker}${String(line.lineNumber).padStart(3, " ")} `;
      row.appendChild(gutter);
    }

    if (line.tokens.length === 0) {
      row.appendChild(doc.createTextNode("\u200B"));
    } else {
      for (const tok of line.tokens) {
        if (tok.kind === "plain") {
          row.appendChild(doc.createTextNode(tok.text));
        } else {
          const span = doc.createElement("span");
          span.className = `tok tok--${tok.kind}`;
          span.textContent = tok.text;
          row.appendChild(span);
        }
      }
    }

    fragment.appendChild(row);
  }

  container.replaceChildren(fragment);
}
