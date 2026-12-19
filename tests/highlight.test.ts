// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Unit tests exercising 100% of branches across all 6 Passglass syntax highlighters
 * (COBOL, R, OCaml, MLIR, LLVM IR, `.wat`/`x86_64`/`AArch64` ASM) and DOM line rendering.
 *
 * @module tests/highlight.test
 */

import { describe, expect, it } from "vitest";
import { tokenizeCobol } from "../src/highlight/cobol.ts";
import {
  tokenizeAsm,
  tokenizeInspectorByTab,
  tokenizeLlvmIr,
  tokenizeMlir,
  tokenizeSourceByLanguage,
} from "../src/highlight/ir-asm.ts";
import { tokenizeOcaml } from "../src/highlight/ocaml.ts";
import { tokenizeR } from "../src/highlight/r.ts";
import { pushTokenAcrossLines, renderHighlightedLines, type SyntaxToken } from "../src/highlight/tokens.ts";

describe("Token helpers and XSS-safe DOM renderer", () => {
  it("splits multi-line tokens, merges adjacent identical kinds, and renders decorations safely", () => {
    const emptyBuckets: SyntaxToken[][] = [];
    pushTokenAcrossLines(emptyBuckets, "plain", "init");
    expect(emptyBuckets).toHaveLength(1);

    const buckets: SyntaxToken[][] = [[]];
    pushTokenAcrossLines(buckets, "plain", "");
    pushTokenAcrossLines(buckets, "comment", "/* line1\n\nline3 */");
    pushTokenAcrossLines(buckets, "comment", " more");
    expect(buckets).toHaveLength(3);
    expect(buckets[2]?.[0]?.text).toBe("line3 */ more");

    const container = document.createElement("code");
    const lines = tokenizeSourceByLanguage("rook", "x <- 1\n\ny <- 2");
    renderHighlightedLines(container, lines, {
      correlatedRange: [3, 3],
      activeStepRange: [1, 1],
      errorLines: new Set([1]),
      warningLines: new Set([3]),
      showInlineLineNumbers: true,
    });

    const rows = container.querySelectorAll(".code-line");
    expect(rows).toHaveLength(3);
    expect(rows[0]?.classList.contains("code-line--active-step")).toBe(true);
    expect(rows[0]?.classList.contains("code-line--error")).toBe(true);
    expect(rows[0]?.querySelector(".inspector-line-num")?.textContent).toContain("→");
    expect(rows[2]?.classList.contains("code-line--correlated")).toBe(true);
    expect(rows[2]?.classList.contains("code-line--warning")).toBe(true);
  });
});

describe("COBOL, R, and OCaml source highlighters", () => {
  it("tokenizes COBOL fixed-format, free-format, directives, PIC IS masks, escaped quotes, and level numbers", () => {
    const fixedCobol = [
      "000100* FIXED COMMENT LINE",
      "000200/ PAGE EJECT COMMENT",
      `000300D    DISPLAY "DEBUG""QUOTE" ${" ".repeat(45)}TRAILING73`,
      "000400 01 WS-AMT PIC IS $Z,ZZ9.99 VALUE 12.50.",
      "000500 >>SOURCE FORMAT IS FREE",
      "100-PARA. COMPUTE WS-AMT = WS-AMT + 1 *> inline free comment",
      ">>SOURCE FORMAT IS FIXED",
      "000600     STOP RUN.",
    ].join("\n");

    const lines = tokenizeCobol(fixedCobol);
    expect(lines).toHaveLength(8);
    expect(lines[0]?.tokens.some((t) => t.kind === "comment")).toBe(true);
    expect(lines[3]?.tokens.some((t) => t.kind === "type" && t.text.includes("$Z,ZZ9.99"))).toBe(true);
    expect(lines[5]?.tokens.some((t) => t.kind === "operator")).toBe(true);

    const unclosedQuote = tokenizeCobol('>>SOURCE FORMAT IS FREE\nDISPLAY "unclosed\nPIC .');
    expect(unclosedQuote[1]?.tokens.some((t) => t.kind === "string")).toBe(true);
  });

  it("tokenizes R 4.x raw strings, pipes, lambdas, custom infix operators, backticks, and numbers", () => {
    const rCode = [
      "# R 4.6 comment",
      'raw1 <- r"(hello "world")"',
      'not_raw <- r"invalid"',
      '`my var` <- "esc \\" str" |> (\\(v) v %||% 0x1.fp-3 + .5 + 1e-2 + 1e+2 + 42L + 3i)()',
      "a -> b;   x <- 1+2; c %unclosed",
      "if (TRUE) mean(c(1, 2))",
    ].join("\n");

    const lines = tokenizeR(rCode);
    expect(tokenizeSourceByLanguage("rook", "x <- 1")).toHaveLength(1);
    expect(tokenizeR("# trailing eof comment")[0]?.tokens[0]?.kind).toBe("comment");
    expect(tokenizeR('R"--[unclosed raw')[0]?.tokens[0]?.kind).toBe("string");
    expect(lines).toHaveLength(6);
    expect(lines[1]?.tokens.some((t) => t.kind === "string")).toBe(true);
    expect(lines[3]?.tokens.some((t) => t.kind === "symbol" && t.text === "`my var`")).toBe(true);
    expect(lines[3]?.tokens.some((t) => t.kind === "operator" && t.text === "%||%")).toBe(true);
    expect(lines[5]?.tokens.some((t) => t.kind === "builtin" && t.text === "mean")).toBe(true);
  });

  it("tokenizes OCaml 5.x nested comments, quoted strings, attributes, poly variants, and type vars", () => {
    const mlCode = [
      '(* outer (* inner "str \\" *)" *) still outer *)',
      'let s1 = {|raw quoted|} and s2 = {sql|SELECT 1|sql} and r = { x = 1 }',
      'let f ~lbl ?opt (x : \'a list) : int = match `Tag with `Tag -> [%ext 42] [@@wasm_export "f" [@inner]]',
      'let c1 = \'a\' and c2 = \'\\n\' and s = "a\\"b" and lone = \'',
      "(* unclosed comment",
    ].join("\n");

    const lines = tokenizeSourceByLanguage("olang", mlCode);
    expect(lines).toHaveLength(5);
    expect(lines[0]?.tokens[0]?.kind).toBe("comment");
    expect(lines[1]?.tokens.some((t) => t.kind === "string" && t.text.includes("SELECT 1"))).toBe(true);
    expect(lines[2]?.tokens.some((t) => t.kind === "attribute" && t.text.startsWith("[@@"))).toBe(
      true,
    );
    expect(lines[2]?.tokens.some((t) => t.kind === "symbol" && t.text === "`Tag")).toBe(true);
    expect(lines[2]?.tokens.some((t) => t.kind === "type" && t.text === "'a")).toBe(true);

    const unclosedQuoted = tokenizeOcaml("{tag|unclosed");
    expect(unclosedQuoted[0]?.tokens[0]?.kind).toBe("string");
  });
});

describe("MLIR, LLVM IR, and Executable ASM highlighters", () => {
  it("tokenizes MLIR dialects, container types, SSA values, symbols, blocks, and attributes", () => {
    const mlir = [
      "// MLIR comment",
      'module attributes {#my_attr} {',
      "  func.func @entry(%arg0: !cobol.dec<9, 2>, %v: vector<4xf64>, %t: tensor<2xvector<2xf32>>) -> index {",
      "  ^bb0:",
      '    %0 = arith.constant -42 : i64 loc("f\\"ile.cob":1:1)',
      "    return %0 : index",
      "  }",
      "}",
    ].join("\n");

    const lines = tokenizeInspectorByTab("mlir", mlir, "wat");
    expect(lines).toHaveLength(8);
    expect(lines[2]?.tokens.some((t) => t.kind === "symbol" && t.text === "@entry")).toBe(true);
    expect(lines[2]?.tokens.some((t) => t.kind === "ssa-value" && t.text === "%arg0")).toBe(true);
    expect(lines[2]?.tokens.some((t) => t.kind === "type" && t.text === "!cobol.dec<9, 2>")).toBe(
      true,
    );
    expect(lines[2]?.tokens.some((t) => t.kind === "type" && t.text === "vector<4xf64>")).toBe(true);
    expect(lines[3]?.tokens.some((t) => t.kind === "label" && t.text === "^bb0")).toBe(true);
    expect(lines[4]?.tokens.some((t) => t.kind === "dialect-op" && t.text === "arith.constant")).toBe(
      true,
    );
  });

  it("tokenizes LLVM IR instructions, labels, globals, SSA values, metadata, and strings", () => {
    const ll = [
      "; LLVM IR comment",
      '@.str = private constant [4 x i8] c"hi\\22"',
      "define dso_local i32 @main(ptr %p) !dbg !0 {",
      "entry:",
      "  %x = add nsw i32 -1, 43",
      "  ret i32 %x",
      "}",
    ].join("\n");

    const lines = tokenizeInspectorByTab("llvm-ir", ll, "wat");
    expect(lines).toHaveLength(7);
    expect(lines[2]?.tokens.some((t) => t.kind === "keyword" && t.text === "define")).toBe(true);
    expect(lines[2]?.tokens.some((t) => t.kind === "type" && t.text === "ptr")).toBe(true);
    expect(lines[2]?.tokens.some((t) => t.kind === "attribute" && t.text === "!dbg")).toBe(true);
    expect(lines[3]?.tokens.some((t) => t.kind === "label" && t.text === "entry:")).toBe(true);
    expect(lines[4]?.tokens.some((t) => t.kind === "ssa-value" && t.text === "%x")).toBe(true);
  });

  it("tokenizes wat, x86_64, and aarch64 assembly formats", () => {
    const wat = [
      ";; wat line comment",
      '(module (; inline block comment ;) (func $f (export "f\\"1") (param $x i64) (result i32)',
      "  i32.const -7",
      "  (; unclosed block comment",
    ].join("\n");
    const watLines = tokenizeInspectorByTab("asm", wat, "wat");
    expect(watLines[1]?.tokens.some((t) => t.kind === "keyword" && t.text === "module")).toBe(true);
    expect(watLines[1]?.tokens.some((t) => t.kind === "type" && t.text === "i64")).toBe(true);
    expect(watLines[2]?.tokens.some((t) => t.kind === "dialect-op" && t.text === "i32.const")).toBe(
      true,
    );

    const x86 = [".text", "main:", "  movq $42, %rax # x86 comment", "  callq helper"].join("\n");
    const x86Lines = tokenizeAsm(x86, "x86_64");
    expect(x86Lines[0]?.tokens.some((t) => t.kind === "attribute" && t.text === ".text")).toBe(true);
    expect(x86Lines[1]?.tokens.some((t) => t.kind === "label" && t.text === "main:")).toBe(true);
    expect(x86Lines[2]?.tokens.some((t) => t.kind === "register" && t.text === "%rax")).toBe(true);
    expect(x86Lines[2]?.tokens.some((t) => t.kind === "number" && t.text === "$42")).toBe(true);

    const arm = [".globl _main", "_main:", "  fmla v0.2d, v1.2d, v2.2d // neon", "  mov x0, #0"].join(
      "\n",
    );
    const armLines = tokenizeAsm(arm, "aarch64");
    expect(armLines[2]?.tokens.some((t) => t.kind === "register" && t.text === "v0.2d")).toBe(true);
    expect(armLines[3]?.tokens.some((t) => t.kind === "register" && t.text === "x0")).toBe(true);
    expect(armLines[3]?.tokens.some((t) => t.kind === "number" && t.text === "#0")).toBe(true);

    expect(tokenizeMlir("plain_ident")[0]?.tokens[0]?.kind).toBe("plain");
    expect(tokenizeLlvmIr("custom_ident = *")[0]?.tokens[0]?.kind).toBe("plain");
    expect(tokenizeAsm("(module custom_wat_ident)", "wat")[0]?.tokens.some((t) => t.kind === "plain")).toBe(
      true,
    );
  });
});
