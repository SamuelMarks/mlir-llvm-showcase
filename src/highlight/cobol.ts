// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Context-aware COBOL (`coblang`) lexical highlighter supporting both traditional
 * 80-column Fixed Reference Format (cols 1–6 sequence numbers, col 7 indicator)
 * and ISO-2002/2023 Free Reference Format (`>>SOURCE FORMAT`).
 *
 * @module src/highlight/cobol
 */

import {
  finalizeLineBuckets,
  pushTokenAcrossLines,
  type SyntaxLineTokens,
  type SyntaxToken,
} from "./tokens.ts";

/** Case-insensitive COBOL reserved verbs and structural division/section keywords. */
const COBOL_KEYWORDS = new Set<string>([
  "IDENTIFICATION",
  "ENVIRONMENT",
  "DATA",
  "PROCEDURE",
  "DIVISION",
  "SECTION",
  "PROGRAM-ID",
  "FUNCTION-ID",
  "CLASS-ID",
  "WORKING-STORAGE",
  "LOCAL-STORAGE",
  "LINKAGE",
  "FILE",
  "CONSTANT",
  "REPORT",
  "SCREEN",
  "VALUE",
  "IS",
  "ARE",
  "PERFORM",
  "THRU",
  "THROUGH",
  "UNTIL",
  "VARYING",
  "END-PERFORM",
  "COMPUTE",
  "ROUNDED",
  "MOVE",
  "TO",
  "ADD",
  "SUBTRACT",
  "MULTIPLY",
  "DIVIDE",
  "BY",
  "GIVING",
  "FROM",
  "IF",
  "THEN",
  "ELSE",
  "END-IF",
  "EVALUATE",
  "WHEN",
  "END-EVALUATE",
  "SEARCH",
  "ALL",
  "END-SEARCH",
  "OCCURS",
  "TIMES",
  "ASCENDING",
  "DESCENDING",
  "KEY",
  "INDEXED",
  "DISPLAY",
  "ACCEPT",
  "STOP",
  "RUN",
  "GOBACK",
  "EXIT",
  "JSON",
  "XML",
  "GENERATE",
  "PARSE",
  "FUNCTION",
  "ASYNC",
  "WAIT",
  "FOR",
]);

/** Case-insensitive COBOL storage/type clauses (`PIC`, `COMP-3`, `SIZE`, `CLASS`, etc.). */
const COBOL_TYPES = new Set<string>([
  "PIC",
  "PICTURE",
  "COMP",
  "COMP-1",
  "COMP-2",
  "COMP-3",
  "COMP-4",
  "COMP-5",
  "COMPUTATIONAL",
  "PACKED-DECIMAL",
  "BINARY",
  "USAGE",
  "NATIONAL",
  "POINTER",
  "SIZE",
  "CLASS",
  "NUMERIC",
  "ALPHABETIC",
  "ALPHANUMERIC",
  "SIGNED",
  "SPACES",
  "ZEROS",
  "ZEROES",
]);

/**
 * Checks whether an ASCII character can appear inside a COBOL word (`A-Z`, `a-z`, `0-9`, `-`, `_`).
 *
 * @param ch - Single character string.
 * @returns `true` if `ch` is a valid COBOL word constituent.
 */
function isCobolWordChar(ch: string): boolean {
  return /^[A-Za-z0-9_-]$/.test(ch);
}

/**
 * Tokenizes a single free-format (or Area A/B slice of fixed-format) COBOL line into `bucket`.
 *
 * @param bucket - Mutable token bucket for the current line.
 * @param text - COBOL source slice to scan.
 */
function scanCobolBody(bucket: SyntaxToken[], text: string): void {
  const lineWrap: SyntaxToken[][] = [bucket];
  let i = 0;
  let expectPicMask = false;

  while (i < text.length) {
    const ch = text.charAt(i);
    const next = text.charAt(i + 1);

    if (/\s/.test(ch)) {
      let end = i + 1;
      while (end < text.length && /\s/.test(text.charAt(end))) {
        end += 1;
      }
      pushTokenAcrossLines(lineWrap, "plain", text.slice(i, end));
      i = end;
      continue;
    }

    if (ch === "*" && next === ">") {
      pushTokenAcrossLines(lineWrap, "comment", text.slice(i));
      return;
    }

    if (ch === ">" && next === ">") {
      pushTokenAcrossLines(lineWrap, "attribute", text.slice(i));
      return;
    }

    if (expectPicMask) {
      expectPicMask = false;
      const upperRest = text.slice(i).toUpperCase();
      if (upperRest.startsWith("IS ") || upperRest.startsWith("IS\t")) {
        pushTokenAcrossLines(lineWrap, "keyword", text.slice(i, i + 2));
        i += 2;
        expectPicMask = true;
        continue;
      }
      let end = i;
      while (end < text.length && !/\s/.test(text.charAt(end))) {
        if (text.charAt(end) === "." && (end + 1 === text.length || /\s/.test(text.charAt(end + 1)))) {
          break;
        }
        end += 1;
      }
      if (end > i) {
        pushTokenAcrossLines(lineWrap, "type", text.slice(i, end));
        i = end;
        continue;
      }
    }

    if (ch === '"' || ch === "'") {
      const quote = ch;
      let end = i + 1;
      while (end < text.length) {
        if (text.charAt(end) === quote) {
          if (text.charAt(end + 1) === quote) {
            end += 2;
            continue;
          }
          end += 1;
          break;
        }
        end += 1;
      }
      pushTokenAcrossLines(lineWrap, "string", text.slice(i, end));
      i = end;
      continue;
    }

    if (/[0-9]/.test(ch)) {
      let end = i + 1;
      while (end < text.length && /[0-9A-Za-z_.-]/.test(text.charAt(end))) {
        if (text.charAt(end) === "." && (end + 1 === text.length || /\s/.test(text.charAt(end + 1)))) {
          break;
        }
        end += 1;
      }
      const lexeme = text.slice(i, end);
      if (/^[0-9]+(\.[0-9]+)?$/.test(lexeme)) {
        const isLevel =
          /^(0[1-9]|[1-4][0-9]|66|77|88)$/.test(lexeme) &&
          bucket.every((t) => t.kind === "plain" || t.kind === "indicator");
        pushTokenAcrossLines(lineWrap, isLevel ? "attribute" : "number", lexeme);
        i = end;
        continue;
      }
    }

    if (/[A-Za-z0-9]/.test(ch)) {
      let end = i + 1;
      while (end < text.length && isCobolWordChar(text.charAt(end))) {
        end += 1;
      }
      const word = text.slice(i, end);
      const upper = word.toUpperCase();
      if (upper === "PIC" || upper === "PICTURE") {
        pushTokenAcrossLines(lineWrap, "type", word);
        expectPicMask = true;
      } else if (COBOL_KEYWORDS.has(upper)) {
        pushTokenAcrossLines(lineWrap, "keyword", word);
      } else if (COBOL_TYPES.has(upper)) {
        pushTokenAcrossLines(lineWrap, "type", word);
      } else {
        pushTokenAcrossLines(lineWrap, "plain", word);
      }
      i = end;
      continue;
    }

    if ("+-*/=<>".includes(ch)) {
      pushTokenAcrossLines(lineWrap, "operator", ch);
    } else {
      pushTokenAcrossLines(lineWrap, "punctuation", ch);
    }
    i += 1;
  }
}

/**
 * Tokenizes COBOL source text across fixed-format and free-format conventions.
 *
 * @param source - Raw UTF-8 COBOL source text.
 * @returns 1-based array of {@link SyntaxLineTokens}.
 */
export function tokenizeCobol(source: string): readonly SyntaxLineTokens[] {
  const rawLines = source.split("\n");
  const looksFixed = rawLines.some((line) => /^[0-9]{6}[ */D-]/.test(line));
  let isFreeFormat = !looksFixed;

  const buckets: SyntaxToken[][] = [];
  for (const rawLine of rawLines) {
    const directiveMatch = />>\s*SOURCE\s+FORMAT\s+(?:IS\s+)?(FREE|FIXED)/i.exec(rawLine);
    const modeTag = directiveMatch?.[1]?.toUpperCase();
    if (modeTag === "FREE") {
      isFreeFormat = true;
    } else if (modeTag === "FIXED") {
      isFreeFormat = false;
    }

    const bucket: SyntaxToken[] = [];
    if (!isFreeFormat && rawLine.length >= 7 && /^[0-9 ]{6}/.test(rawLine)) {
      const seqArea = rawLine.slice(0, 6);
      const indicator = rawLine.charAt(6);
      const wrap: SyntaxToken[][] = [bucket];
      pushTokenAcrossLines(wrap, "indicator", seqArea);
      if (indicator === "*" || indicator === "/") {
        pushTokenAcrossLines(wrap, "comment", rawLine.slice(6));
        buckets.push(bucket);
        continue;
      }
      pushTokenAcrossLines(wrap, indicator === " " ? "plain" : "indicator", indicator);
      const bodyEnd = Math.min(rawLine.length, 72);
      scanCobolBody(bucket, rawLine.slice(7, bodyEnd));
      if (rawLine.length > 72) {
        pushTokenAcrossLines(wrap, "comment", rawLine.slice(72));
      }
    } else {
      scanCobolBody(bucket, rawLine);
    }
    buckets.push(bucket);
  }

  return finalizeLineBuckets(buckets);
}
