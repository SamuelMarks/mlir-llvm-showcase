// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * R 4.0–4.6 (`rook`) lexical highlighter supporting balanced raw strings (`r"(...)"`),
 * native `|>` pipes, `\(...)` shorthand lambdas, `%op%` infix operators, and
 * hex/integer (`42L`)/complex (`1i`) numeric literals.
 *
 * @module src/highlight/r
 */

import {
  finalizeLineBuckets,
  pushTokenAcrossLines,
  type SyntaxLineTokens,
  type SyntaxToken,
} from "./tokens.ts";

/** Reserved R 4.x control-flow keywords and special constants. */
const R_KEYWORDS = new Set<string>([
  "function",
  "if",
  "else",
  "for",
  "in",
  "while",
  "repeat",
  "next",
  "break",
  "return",
  "TRUE",
  "FALSE",
  "NULL",
  "NA",
  "NA_integer_",
  "NA_real_",
  "NA_complex_",
  "NA_character_",
  "Inf",
  "NaN",
  "use",
  "declare",
  "Tailcall",
]);

/** Core R base/stats callables highlighted as built-ins. */
const R_BUILTINS = new Set<string>([
  "c",
  "list",
  "data.frame",
  "matrix",
  "array",
  "mean",
  "sum",
  "abs",
  "length",
  "nrow",
  "ncol",
  "cat",
  "print",
  "sprintf",
  "paste",
  "paste0",
  "lm",
  "glm",
  "coef",
  "round",
  "seq",
  "rep",
  "sort_by",
  "grepv",
]);

/** Opening-to-closing delimiter map for R 4.0+ balanced raw strings (`r"(...)"`, `r"[...]"`, `r"{...}"`). */
const RAW_STRING_CLOSERS: Readonly<Record<string, string>> = {
  "(": ")",
  "[": "]",
  "{": "}",
};

/**
 * Attempts to match an R 4.0+ raw string literal starting at index `start` in `source`.
 *
 * @param source - Full R source string.
 * @param start - Candidate starting offset (`r` or `R`).
 * @returns Exclusive end index when a raw string starts at `start`, or `-1` otherwise.
 */
function scanRRawString(source: string, start: number): number {
  const prefix = source.charAt(start);
  if (prefix !== "r" && prefix !== "R") {
    return -1;
  }
  const quote = source.charAt(start + 1);
  if (quote !== '"' && quote !== "'") {
    return -1;
  }
  let idx = start + 2;
  let dashCount = 0;
  while (idx < source.length && source.charAt(idx) === "-") {
    dashCount += 1;
    idx += 1;
  }
  const opener = source.charAt(idx);
  const closer = RAW_STRING_CLOSERS[opener];
  if (closer === undefined) {
    return -1;
  }
  const closingSeq = `${closer}${"-".repeat(dashCount)}${quote}`;
  const closePos = source.indexOf(closingSeq, idx + 1);
  return closePos < 0 ? source.length : closePos + closingSeq.length;
}

/**
 * Tokenizes R 4.x source code into 1-based {@link SyntaxLineTokens}.
 *
 * @param source - Raw UTF-8 R source text.
 * @returns 1-based array of {@link SyntaxLineTokens}.
 */
export function tokenizeR(source: string): readonly SyntaxLineTokens[] {
  const buckets: SyntaxToken[][] = [[]];
  let i = 0;

  while (i < source.length) {
    const ch = source.charAt(i);
    const next = source.charAt(i + 1);

    if (ch === "\n") {
      buckets.push([]);
      i += 1;
      continue;
    }

    if (/\s/.test(ch)) {
      let end = i + 1;
      while (end < source.length && source.charAt(end) !== "\n" && /\s/.test(source.charAt(end))) {
        end += 1;
      }
      pushTokenAcrossLines(buckets, "plain", source.slice(i, end));
      i = end;
      continue;
    }

    if (ch === "#") {
      const nl = source.indexOf("\n", i);
      const end = nl < 0 ? source.length : nl;
      pushTokenAcrossLines(buckets, "comment", source.slice(i, end));
      i = end;
      continue;
    }

    const rawEnd = scanRRawString(source, i);
    if (rawEnd > i) {
      pushTokenAcrossLines(buckets, "string", source.slice(i, rawEnd));
      i = rawEnd;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      let end = i + 1;
      while (end < source.length) {
        const cur = source.charAt(end);
        if (cur === "\\") {
          end += 2;
          continue;
        }
        end += 1;
        if (cur === quote) {
          break;
        }
      }
      pushTokenAcrossLines(buckets, quote === "`" ? "symbol" : "string", source.slice(i, end));
      i = end;
      continue;
    }

    if (ch === "%") {
      let end = i + 1;
      while (end < source.length && source.charAt(end) !== "\n" && source.charAt(end) !== "%") {
        end += 1;
      }
      if (end < source.length && source.charAt(end) === "%") {
        end += 1;
      }
      pushTokenAcrossLines(buckets, "operator", source.slice(i, end));
      i = end;
      continue;
    }

    if ((ch === "|" && next === ">") || (ch === "<" && next === "-") || (ch === "-" && next === ">")) {
      pushTokenAcrossLines(buckets, "operator", source.slice(i, i + 2));
      i += 2;
      continue;
    }

    if (ch === "\\" && next === "(") {
      pushTokenAcrossLines(buckets, "keyword", "\\");
      i += 1;
      continue;
    }

    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(next))) {
      let end = i + 1;
      while (end < source.length && /[0-9A-Fa-fxXpP.+-]/.test(source.charAt(end))) {
        const prev = source.charAt(end - 1);
        const cur = source.charAt(end);
        if ((cur === "+" || cur === "-") && !/[eEpP]/.test(prev)) {
          break;
        }
        end += 1;
      }
      if (source.charAt(end) === "L" || source.charAt(end) === "i") {
        end += 1;
      }
      pushTokenAcrossLines(buckets, "number", source.slice(i, end));
      i = end;
      continue;
    }

    if (/[A-Za-z._]/.test(ch)) {
      let end = i + 1;
      while (end < source.length && /[A-Za-z0-9._]/.test(source.charAt(end))) {
        end += 1;
      }
      const word = source.slice(i, end);
      if (R_KEYWORDS.has(word)) {
        pushTokenAcrossLines(buckets, "keyword", word);
      } else if (R_BUILTINS.has(word)) {
        pushTokenAcrossLines(buckets, "builtin", word);
      } else {
        pushTokenAcrossLines(buckets, "plain", word);
      }
      i = end;
      continue;
    }

    if ("+-*/^=<>!&|~$:@".includes(ch)) {
      pushTokenAcrossLines(buckets, "operator", ch);
    } else {
      pushTokenAcrossLines(buckets, "punctuation", ch);
    }
    i += 1;
  }

  return finalizeLineBuckets(buckets);
}
