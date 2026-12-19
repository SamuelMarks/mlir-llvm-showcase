// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * OCaml 5.0–5.5 (`olang`) lexical highlighter supporting nested `(* ... *)` comments,
 * `{|...|}` quoted strings, `'a` type variables vs character literals, polymorphic
 * variants (`` `Tag ``), `[@@attr]` attributes, and algebraic `effect` syntax.
 *
 * @module src/highlight/ocaml
 */

import {
  finalizeLineBuckets,
  pushTokenAcrossLines,
  type SyntaxLineTokens,
  type SyntaxToken,
} from "./tokens.ts";

/** OCaml 5.x reserved keywords including 5.3 `effect` and 5.5 `let type` surface tokens. */
const OCAML_KEYWORDS = new Set<string>([
  "and",
  "as",
  "assert",
  "begin",
  "class",
  "constraint",
  "do",
  "done",
  "downto",
  "effect",
  "else",
  "end",
  "exception",
  "external",
  "false",
  "for",
  "fun",
  "function",
  "functor",
  "if",
  "in",
  "include",
  "inherit",
  "initializer",
  "lazy",
  "let",
  "match",
  "method",
  "module",
  "mutable",
  "new",
  "nonrec",
  "object",
  "of",
  "open",
  "or",
  "perform",
  "continue",
  "private",
  "rec",
  "sig",
  "struct",
  "then",
  "to",
  "true",
  "try",
  "type",
  "val",
  "virtual",
  "when",
  "while",
  "with",
]);

/** Core built-in OCaml primitive type constructors. */
const OCAML_TYPES = new Set<string>([
  "int",
  "int32",
  "int64",
  "nativeint",
  "float",
  "bool",
  "char",
  "string",
  "bytes",
  "unit",
  "array",
  "iarray",
  "list",
  "option",
  "result",
  "ref",
  "exn",
]);

/**
 * Scans an arbitrarily nested OCaml `(* ... *)` comment starting at `start`.
 *
 * @param source - Full OCaml source string.
 * @param start - Index pointing to opening `(*`.
 * @returns Exclusive end index of the balanced comment (or `source.length` if unclosed).
 */
function scanNestedOcamlComment(source: string, start: number): number {
  let depth = 1;
  let i = start + 2;
  while (i < source.length && depth > 0) {
    const ch = source.charAt(i);
    const next = source.charAt(i + 1);
    if (ch === "(" && next === "*") {
      depth += 1;
      i += 2;
    } else if (ch === "*" && next === ")") {
      depth -= 1;
      i += 2;
    } else if (ch === '"') {
      i += 1;
      while (i < source.length) {
        const sc = source.charAt(i);
        if (sc === "\\") {
          i += 2;
          continue;
        }
        i += 1;
        if (sc === '"') {
          break;
        }
      }
    } else {
      i += 1;
    }
  }
  return i;
}

/**
 * Attempts to scan an OCaml `{id|...|id}` quoted string literal starting at `start`.
 *
 * @param source - Full OCaml source string.
 * @param start - Index pointing to `{`.
 * @returns Exclusive end index if `{id|...` matched, or `-1` if `{` is a normal brace/record.
 */
function scanOcamlQuotedString(source: string, start: number): number {
  let idx = start + 1;
  while (idx < source.length && /[a-z_]/.test(source.charAt(idx))) {
    idx += 1;
  }
  if (source.charAt(idx) !== "|") {
    return -1;
  }
  const delimId = source.slice(start + 1, idx);
  const closing = `|${delimId}}`;
  const closePos = source.indexOf(closing, idx + 1);
  return closePos < 0 ? source.length : closePos + closing.length;
}

/**
 * Tokenizes OCaml 5.x source text into 1-based {@link SyntaxLineTokens}.
 *
 * @param source - Raw UTF-8 OCaml source text.
 * @returns 1-based array of {@link SyntaxLineTokens}.
 */
export function tokenizeOcaml(source: string): readonly SyntaxLineTokens[] {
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

    if (ch === "(" && next === "*") {
      const end = scanNestedOcamlComment(source, i);
      pushTokenAcrossLines(buckets, "comment", source.slice(i, end));
      i = end;
      continue;
    }

    if (ch === "{") {
      const quotedEnd = scanOcamlQuotedString(source, i);
      if (quotedEnd > i) {
        pushTokenAcrossLines(buckets, "string", source.slice(i, quotedEnd));
        i = quotedEnd;
        continue;
      }
    }

    if (ch === "[" && (next === "@" || next === "%")) {
      let depth = 1;
      let end = i + 1;
      while (end < source.length && depth > 0) {
        const cur = source.charAt(end);
        if (cur === "[") {
          depth += 1;
        } else if (cur === "]") {
          depth -= 1;
        }
        end += 1;
      }
      pushTokenAcrossLines(buckets, "attribute", source.slice(i, end));
      i = end;
      continue;
    }

    if (ch === '"') {
      let end = i + 1;
      while (end < source.length) {
        const cur = source.charAt(end);
        if (cur === "\\") {
          end += 2;
          continue;
        }
        end += 1;
        if (cur === '"') {
          break;
        }
      }
      pushTokenAcrossLines(buckets, "string", source.slice(i, end));
      i = end;
      continue;
    }

    if (ch === "'") {
      const charLitMatch = /^'(?:\\[^'\n]{1,3}|[^'\\\n])'/.exec(source.slice(i));
      if (charLitMatch !== null) {
        pushTokenAcrossLines(buckets, "string", charLitMatch[0]);
        i += charLitMatch[0].length;
        continue;
      }
      const tyVarMatch = /^'[A-Za-z_][A-Za-z0-9_']*/.exec(source.slice(i));
      if (tyVarMatch !== null) {
        pushTokenAcrossLines(buckets, "type", tyVarMatch[0]);
        i += tyVarMatch[0].length;
        continue;
      }
    }

    if (ch === "`" && /[A-Za-z_]/.test(next)) {
      let end = i + 2;
      while (end < source.length && /[A-Za-z0-9_']/.test(source.charAt(end))) {
        end += 1;
      }
      pushTokenAcrossLines(buckets, "symbol", source.slice(i, end));
      i = end;
      continue;
    }

    if ((ch === "~" || ch === "?") && /[a-z_]/.test(next)) {
      let end = i + 2;
      while (end < source.length && /[A-Za-z0-9_']/.test(source.charAt(end))) {
        end += 1;
      }
      pushTokenAcrossLines(buckets, "attribute", source.slice(i, end));
      i = end;
      continue;
    }

    if (/[0-9]/.test(ch)) {
      let end = i + 1;
      while (end < source.length && /[0-9A-Fa-fxXoObB_.lLn]/.test(source.charAt(end))) {
        end += 1;
      }
      pushTokenAcrossLines(buckets, "number", source.slice(i, end));
      i = end;
      continue;
    }

    if (/[A-Za-z_]/.test(ch)) {
      let end = i + 1;
      while (end < source.length && /[A-Za-z0-9_']/.test(source.charAt(end))) {
        end += 1;
      }
      const word = source.slice(i, end);
      if (OCAML_KEYWORDS.has(word)) {
        pushTokenAcrossLines(buckets, "keyword", word);
      } else if (OCAML_TYPES.has(word)) {
        pushTokenAcrossLines(buckets, "type", word);
      } else if (/^[A-Z]/.test(word)) {
        pushTokenAcrossLines(buckets, "symbol", word);
      } else {
        pushTokenAcrossLines(buckets, "plain", word);
      }
      i = end;
      continue;
    }

    if ("+-*/=<>@^|&!:~?".includes(ch)) {
      pushTokenAcrossLines(buckets, "operator", ch);
    } else {
      pushTokenAcrossLines(buckets, "punctuation", ch);
    }
    i += 1;
  }

  return finalizeLineBuckets(buckets);
}
