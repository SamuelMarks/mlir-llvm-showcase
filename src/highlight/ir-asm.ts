// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * MLIR, LLVM IR, and multi-target Assembly (`.wat`, `x86_64`, `AArch64`) lexical
 * highlighters and top-level grammar dispatchers for Passglass.
 *
 * @module src/highlight/ir-asm
 */

import type { AsmTargetId, InspectorTabId, LanguageId } from "../domain.ts";
import { tokenizeCobol } from "./cobol.ts";
import { tokenizeOcaml } from "./ocaml.ts";
import { tokenizeR } from "./r.ts";
import {
  finalizeLineBuckets,
  pushTokenAcrossLines,
  type SyntaxLineTokens,
  type SyntaxToken,
} from "./tokens.ts";

/** MLIR top-level structural keywords. */
const MLIR_KEYWORDS = new Set<string>([
  "module",
  "attributes",
  "loc",
  "return",
  "dense",
  "into",
  "from",
  "true",
  "false",
]);

/** LLVM IR instruction opcodes and linkage qualifiers. */
const LLVM_KEYWORDS = new Set<string>([
  "define",
  "declare",
  "dso_local",
  "local_unnamed_addr",
  "private",
  "internal",
  "constant",
  "global",
  "nonnull",
  "inbounds",
  "nsw",
  "nuw",
  "fast",
  "musttail",
  "tail",
  "call",
  "ret",
  "br",
  "switch",
  "phi",
  "select",
  "alloca",
  "load",
  "store",
  "getelementptr",
  "add",
  "sub",
  "mul",
  "udiv",
  "sdiv",
  "fdiv",
  "ashr",
  "lshr",
  "shl",
  "icmp",
  "fcmp",
  "eq",
  "sgt",
  "ole",
  "label",
  "align",
  "splat",
]);

/** LLVM IR primitive scalar, pointer, and vector element types. */
const LLVM_TYPES = new Set<string>([
  "void",
  "ptr",
  "i1",
  "i8",
  "i16",
  "i32",
  "i64",
  "i128",
  "float",
  "double",
]);

/** WebAssembly Text (`.wat`) structural S-expression keywords. */
const WAT_KEYWORDS = new Set<string>([
  "module",
  "func",
  "param",
  "result",
  "local",
  "global",
  "memory",
  "export",
  "import",
  "if",
  "then",
  "else",
  "loop",
  "block",
  "call",
  "return_call",
]);

/**
 * Tokenizes MLIR text (`cobol.*`, `hloml.*`, `oml.*`, `linalg.*`, `vector.*`, `func.*`).
 *
 * @param source - Raw UTF-8 MLIR module text.
 * @returns 1-based array of {@link SyntaxLineTokens}.
 */
export function tokenizeMlir(source: string): readonly SyntaxLineTokens[] {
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

    if ((ch === "/" && next === "/") || ch === ";") {
      const nl = source.indexOf("\n", i);
      const end = nl < 0 ? source.length : nl;
      pushTokenAcrossLines(buckets, "comment", source.slice(i, end));
      i = end;
      continue;
    }

    if (ch === '"') {
      let end = i + 1;
      while (end < source.length) {
        if (source.charAt(end) === "\\") {
          end += 2;
          continue;
        }
        end += 1;
        if (source.charAt(end - 1) === '"') {
          break;
        }
      }
      pushTokenAcrossLines(buckets, "string", source.slice(i, end));
      i = end;
      continue;
    }

    if (ch === "%" || ch === "@" || ch === "^" || ch === "#" || ch === "!") {
      let end = i + 1;
      let angleDepth = 0;
      while (end < source.length) {
        const cur = source.charAt(end);
        if (cur === "<") {
          angleDepth += 1;
          end += 1;
          continue;
        }
        if (cur === ">" && angleDepth > 0) {
          angleDepth -= 1;
          end += 1;
          continue;
        }
        if (angleDepth > 0 && cur !== "\n") {
          end += 1;
          continue;
        }
        if (/[A-Za-z0-9_.$]/.test(cur)) {
          end += 1;
          continue;
        }
        break;
      }
      const kind =
        ch === "%"
          ? "ssa-value"
          : ch === "@"
            ? "symbol"
            : ch === "^"
              ? "label"
              : ch === "!"
                ? "type"
                : "attribute";
      pushTokenAcrossLines(buckets, kind, source.slice(i, end));
      i = end;
      continue;
    }

    if (/[0-9]/.test(ch) || (ch === "-" && /[0-9]/.test(next))) {
      let end = i + 1;
      while (end < source.length && /[0-9.xXa-fA-F]/.test(source.charAt(end))) {
        end += 1;
      }
      pushTokenAcrossLines(buckets, "number", source.slice(i, end));
      i = end;
      continue;
    }

    if (/[A-Za-z_]/.test(ch)) {
      let end = i + 1;
      while (end < source.length && /[A-Za-z0-9_.]/.test(source.charAt(end))) {
        end += 1;
      }
      const word = source.slice(i, end);
      if ((word === "vector" || word === "tensor" || word === "memref") && source.charAt(end) === "<") {
        let close = end + 1;
        let depth = 1;
        while (close < source.length && depth > 0 && source.charAt(close) !== "\n") {
          if (source.charAt(close) === "<") {
            depth += 1;
          } else if (source.charAt(close) === ">") {
            depth -= 1;
          }
          close += 1;
        }
        pushTokenAcrossLines(buckets, "type", source.slice(i, close));
        i = close;
        continue;
      }
      if (word.includes(".")) {
        pushTokenAcrossLines(buckets, "dialect-op", word);
      } else if (MLIR_KEYWORDS.has(word)) {
        pushTokenAcrossLines(buckets, "keyword", word);
      } else if (/^(?:index|f16|f32|f64|i[1-9][0-9]*)$/.test(word)) {
        pushTokenAcrossLines(buckets, "type", word);
      } else {
        pushTokenAcrossLines(buckets, "plain", word);
      }
      i = end;
      continue;
    }

    if ("=+-*>".includes(ch)) {
      pushTokenAcrossLines(buckets, "operator", ch);
    } else {
      pushTokenAcrossLines(buckets, "punctuation", ch);
    }
    i += 1;
  }

  return finalizeLineBuckets(buckets);
}

/**
 * Tokenizes opaque-pointer LLVM IR (`.ll`) text.
 *
 * @param source - Raw UTF-8 LLVM IR text.
 * @returns 1-based array of {@link SyntaxLineTokens}.
 */
export function tokenizeLlvmIr(source: string): readonly SyntaxLineTokens[] {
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

    if (ch === ";") {
      const nl = source.indexOf("\n", i);
      const end = nl < 0 ? source.length : nl;
      pushTokenAcrossLines(buckets, "comment", source.slice(i, end));
      i = end;
      continue;
    }

    if (ch === '"') {
      let end = i + 1;
      while (end < source.length) {
        if (source.charAt(end) === "\\") {
          end += 2;
          continue;
        }
        end += 1;
        if (source.charAt(end - 1) === '"') {
          break;
        }
      }
      pushTokenAcrossLines(buckets, "string", source.slice(i, end));
      i = end;
      continue;
    }

    if (ch === "%" || ch === "@" || ch === "!") {
      let end = i + 1;
      while (end < source.length && /[A-Za-z0-9_.$]/.test(source.charAt(end))) {
        end += 1;
      }
      const kind = ch === "%" ? "ssa-value" : ch === "@" ? "symbol" : "attribute";
      pushTokenAcrossLines(buckets, kind, source.slice(i, end));
      i = end;
      continue;
    }

    if (/[0-9]/.test(ch) || (ch === "-" && /[0-9]/.test(next))) {
      let end = i + 1;
      while (end < source.length && /[0-9.xXa-fA-F]/.test(source.charAt(end))) {
        end += 1;
      }
      pushTokenAcrossLines(buckets, "number", source.slice(i, end));
      i = end;
      continue;
    }

    if (/[A-Za-z_.]/.test(ch)) {
      let end = i + 1;
      while (end < source.length && /[A-Za-z0-9_.]/.test(source.charAt(end))) {
        end += 1;
      }
      if (source.charAt(end) === ":") {
        pushTokenAcrossLines(buckets, "label", source.slice(i, end + 1));
        i = end + 1;
        continue;
      }
      const word = source.slice(i, end);
      if (LLVM_KEYWORDS.has(word)) {
        pushTokenAcrossLines(buckets, "keyword", word);
      } else if (LLVM_TYPES.has(word)) {
        pushTokenAcrossLines(buckets, "type", word);
      } else {
        pushTokenAcrossLines(buckets, "plain", word);
      }
      i = end;
      continue;
    }

    if ("=*<>".includes(ch)) {
      pushTokenAcrossLines(buckets, "operator", ch);
    } else {
      pushTokenAcrossLines(buckets, "punctuation", ch);
    }
    i += 1;
  }

  return finalizeLineBuckets(buckets);
}

/**
 * Tokenizes executable assembly in `.wat`, `x86_64`, or `AArch64` syntax.
 *
 * @param source - Raw UTF-8 assembly text.
 * @param target - Active assembly target format.
 * @returns 1-based array of {@link SyntaxLineTokens}.
 */
export function tokenizeAsm(source: string, target: AsmTargetId): readonly SyntaxLineTokens[] {
  let curBucket: SyntaxToken[] = [];
  const buckets: SyntaxToken[][] = [curBucket];
  let i = 0;

  while (i < source.length) {
    const ch = source.charAt(i);
    const next = source.charAt(i + 1);

    if (ch === "\n") {
      curBucket = [];
      buckets.push(curBucket);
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

    if (
      (ch === ";" && next === ";") ||
      (ch === "/" && next === "/") ||
      (target === "x86_64" && ch === "#")
    ) {
      const nl = source.indexOf("\n", i);
      const end = nl < 0 ? source.length : nl;
      pushTokenAcrossLines(buckets, "comment", source.slice(i, end));
      i = end;
      continue;
    }

    if (target === "wat" && ch === "(" && next === ";") {
      const close = source.indexOf(";)", i + 2);
      const end = close < 0 ? source.length : close + 2;
      pushTokenAcrossLines(buckets, "comment", source.slice(i, end));
      i = end;
      continue;
    }

    if (ch === '"') {
      let end = i + 1;
      while (end < source.length) {
        if (source.charAt(end) === "\\") {
          end += 2;
          continue;
        }
        end += 1;
        if (source.charAt(end - 1) === '"') {
          break;
        }
      }
      pushTokenAcrossLines(buckets, "string", source.slice(i, end));
      i = end;
      continue;
    }

    if (target === "x86_64" && ch === "%" && /[A-Za-z]/.test(next)) {
      let end = i + 2;
      while (end < source.length && /[A-Za-z0-9]/.test(source.charAt(end))) {
        end += 1;
      }
      pushTokenAcrossLines(buckets, "register", source.slice(i, end));
      i = end;
      continue;
    }

    if (ch === "$" || (target === "aarch64" && ch === "#")) {
      let end = i + 1;
      while (end < source.length && /[A-Za-z0-9_.-]/.test(source.charAt(end))) {
        end += 1;
      }
      const tokenText = source.slice(i, end);
      const isImm = /^[$#]-?(?:0x[0-9a-fA-F]+|[0-9]+)$/.test(tokenText);
      pushTokenAcrossLines(buckets, isImm ? "number" : "symbol", tokenText);
      i = end;
      continue;
    }

    if (/[0-9]/.test(ch) || (ch === "-" && /[0-9]/.test(next))) {
      let end = i + 1;
      while (end < source.length && /[0-9.xXa-fA-F]/.test(source.charAt(end))) {
        end += 1;
      }
      pushTokenAcrossLines(buckets, "number", source.slice(i, end));
      i = end;
      continue;
    }

    if (/[A-Za-z_.]/.test(ch)) {
      let end = i + 1;
      while (end < source.length && /[A-Za-z0-9_.$@]/.test(source.charAt(end))) {
        end += 1;
      }
      if (source.charAt(end) === ":") {
        pushTokenAcrossLines(buckets, "label", source.slice(i, end + 1));
        i = end + 1;
        continue;
      }
      const word = source.slice(i, end);
      if (target === "wat") {
        if (WAT_KEYWORDS.has(word)) {
          pushTokenAcrossLines(buckets, "keyword", word);
        } else if (/^(?:i32|i64|f32|f64|v128|funcref|externref)$/.test(word)) {
          pushTokenAcrossLines(buckets, "type", word);
        } else if (word.includes(".")) {
          pushTokenAcrossLines(buckets, "dialect-op", word);
        } else {
          pushTokenAcrossLines(buckets, "plain", word);
        }
      } else if (word.startsWith(".")) {
        pushTokenAcrossLines(buckets, "attribute", word);
      } else if (
        target === "aarch64" &&
        /^(?:[wx](?:[0-9]|[12][0-9]|30)|sp|lr|xzr|wzr|[qvds][0-9]+(?:\.[0-9]+[bhsd])?)$/.test(word)
      ) {
        pushTokenAcrossLines(buckets, "register", word);
      } else {
        const isFirstMnemonic = curBucket.every((t) => t.kind === "plain" || t.kind === "label");
        pushTokenAcrossLines(buckets, isFirstMnemonic ? "keyword" : "symbol", word);
      }
      i = end;
      continue;
    }

    pushTokenAcrossLines(buckets, "punctuation", ch);
    i += 1;
  }

  return finalizeLineBuckets(buckets);
}

/**
 * Dispatches source editor syntax highlighting based on `language`.
 *
 * @param language - Active compiler language (`"coblang"`, `"rook"`, or `"olang"`).
 * @param source - Raw editor source code.
 * @returns 1-based array of {@link SyntaxLineTokens}.
 */
export function tokenizeSourceByLanguage(
  language: LanguageId,
  source: string,
): readonly SyntaxLineTokens[] {
  switch (language) {
    case "coblang":
      return tokenizeCobol(source);
    case "rook":
      return tokenizeR(source);
    case "olang":
      return tokenizeOcaml(source);
  }
}

/**
 * Dispatches output inspector syntax highlighting for `tab`.
 *
 * @param tab - Active output inspector tab (`"mlir"`, `"llvm-ir"`, or `"asm"`).
 * @param text - Lowered IR or assembly text.
 * @param asmTarget - Active assembly dialect when `tab === "asm"`.
 * @returns 1-based array of {@link SyntaxLineTokens}.
 */
export function tokenizeInspectorByTab(
  tab: InspectorTabId,
  text: string,
  asmTarget: AsmTargetId,
): readonly SyntaxLineTokens[] {
  switch (tab) {
    case "mlir":
      return tokenizeMlir(text);
    case "llvm-ir":
      return tokenizeLlvmIr(text);
    case "asm":
      return tokenizeAsm(text, asmTarget);
  }
}
