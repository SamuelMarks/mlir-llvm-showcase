// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Curated library of 12 runnable examples across `coblang` (COBOL), `rook` (R),
 * and `olang` (OCaml), complete with synchronized multi-target lowering blocks
 * (MLIR, LLVM IR, `.wat`/`x86_64`/`AArch64` ASM) and deterministic debug frames.
 *
 * @module src/catalog/examples
 */

import type {
  AsmTargetId,
  DebugStackFrame,
  DebugVariable,
  LanguageId,
  LineCorrelation,
  TargetStandardId,
} from "../domain.ts";

/** Lowered IR and multi-target assembly snippet correlated to a single 1-based source line. */
export interface ExampleLoweringSegment {
  /** 1-based line number in the example's `code` string. */
  readonly sourceLine: number;
  /** Function, closure, or COBOL paragraph name enclosing this segment. */
  readonly frameName: string;
  /** Domain-specific MLIR lines emitted for `sourceLine`. */
  readonly mlirLines: readonly string[];
  /** Opaque-pointer LLVM IR lines emitted for `sourceLine`. */
  readonly llvmLines: readonly string[];
  /** WebAssembly Text (`.wat`) lines emitted for `sourceLine`. */
  readonly watLines: readonly string[];
  /** `x86_64` SysV assembly lines emitted for `sourceLine`. */
  readonly x86Lines: readonly string[];
  /** `AArch64` AAPCS64 assembly lines emitted for `sourceLine`. */
  readonly aarch64Lines: readonly string[];
  /** Live variables visible immediately after executing this segment. */
  readonly variables: readonly DebugVariable[];
  /** Optional stdout chunk emitted when this segment executes. */
  readonly stdoutDelta?: string;
}

/** Single materialized step-debugger frame derived from an {@link ExampleLoweringSegment}. */
export interface MaterializedTraceStep {
  /** 1-based source line number for this execution step. */
  readonly sourceLine: number;
  /** Active call/perform stack at this step. */
  readonly callStack: readonly DebugStackFrame[];
  /** Visible local / working-storage variables at this step. */
  readonly variables: readonly DebugVariable[];
  /** Cumulative stdout emitted up through this step. */
  readonly stdoutSoFar: string;
}

/** Materialized IR texts, bidirectional `LineCorrelation` map, and trace for an example. */
export interface MaterializedExampleBundle {
  /** Complete MLIR module text. */
  readonly mlir: string;
  /** Complete LLVM IR module text. */
  readonly llvmIr: string;
  /** Target-specific assembly module text. */
  readonly asm: string;
  /** Exact 1-based source-to-IR-to-ASM correlation entries. */
  readonly lineMap: readonly LineCorrelation[];
  /** Complete stdout produced when running to completion. */
  readonly fullStdout: string;
  /** Ordered execution trace steps for forward and backward step-debugging. */
  readonly traceSteps: readonly MaterializedTraceStep[];
}

/** Definition of a selectable code example in Passglass. */
export interface CodeExample {
  /** Stable kebab-case identifier. */
  readonly id: string;
  /** Owning compiler language. */
  readonly language: LanguageId;
  /** Target standard automatically selected when this example is chosen. */
  readonly standard: TargetStandardId;
  /** Human-readable dropdown title. */
  readonly title: string;
  /** Short technical note highlighting the MLIR/LLVM optimization showcased. */
  readonly description: string;
  /** Default 1-based breakpoint line pre-suggested for debugging demos. */
  readonly suggestedBreakpoint: number;
  /** Full UTF-8 source code loaded into the editor. */
  readonly code: string;
  /** Module header lines prepended to MLIR output. */
  readonly mlirHeader: readonly string[];
  /** Module footer lines appended to MLIR output. */
  readonly mlirFooter: readonly string[];
  /** Module header lines prepended to LLVM IR output. */
  readonly llvmHeader: readonly string[];
  /** Module footer lines appended to LLVM IR output. */
  readonly llvmFooter: readonly string[];
  /** Target-keyed assembly header lines. */
  readonly asmHeaders: Readonly<Record<AsmTargetId, readonly string[]>>;
  /** Target-keyed assembly footer lines. */
  readonly asmFooters: Readonly<Record<AsmTargetId, readonly string[]>>;
  /** Ordered executable segments linking source lines to lowered IRs and runtime state. */
  readonly segments: readonly ExampleLoweringSegment[];
}

/** All 12 curated examples across `coblang`, `rook`, and `olang`. */
export const EXAMPLE_CATALOG: readonly [
  CodeExample,
  CodeExample,
  CodeExample,
  CodeExample,
  CodeExample,
  CodeExample,
  CodeExample,
  CodeExample,
  CodeExample,
  CodeExample,
  CodeExample,
  CodeExample,
] = [
  {
    id: "cobol-compound-interest",
    language: "coblang",
    standard: "cobol2023",
    title: "Compound Interest & COMP-3 FastDecimal",
    description: "Inline i128 split-64 COMP-3 decimal math and zero-allocation PICTURE editing.",
    suggestedBreakpoint: 11,
    code: [
      ">>SOURCE FORMAT IS FREE",
      "IDENTIFICATION DIVISION.",
      "PROGRAM-ID. LEDGER-COMPOUND.",
      "DATA DIVISION.",
      "WORKING-STORAGE SECTION.",
      "01 WS-PRINCIPAL PIC S9(7)V99 COMP-3 VALUE 12500.00.",
      "01 WS-RATE      PIC S9(1)V9(4) COMP-3 VALUE 0.0475.",
      "01 WS-TOTAL     PIC S9(7)V99 COMP-3 VALUE 0.",
      "01 WS-FMT       PIC $Z,ZZZ,ZZ9.99.",
      "PROCEDURE DIVISION.",
      "    COMPUTE WS-TOTAL ROUNDED = WS-PRINCIPAL * (1 + WS-RATE)",
      "    MOVE WS-TOTAL TO WS-FMT",
      '    DISPLAY "BALANCE: " WS-FMT',
      "    STOP RUN.",
    ].join("\n"),
    mlirHeader: [
      'module attributes {cobol.dialect = "cobol2023", cobol.fast_decimal = true} {',
      "  func.func @LEDGER_COMPOUND() -> i32 {",
    ],
    mlirFooter: ["  }", "}"],
    llvmHeader: [
      '; ModuleID = "LEDGER-COMPOUND" (coblang LLVM 23)',
      "define dso_local i32 @LEDGER_COMPOUND() local_unnamed_addr {",
      "entry:",
    ],
    llvmFooter: ["}"],
    asmHeaders: {
      wat: ["(module $LEDGER_COMPOUND", '  (func $main (export "_start") (result i32)'],
      x86_64: [".text", ".globl LEDGER_COMPOUND", "LEDGER_COMPOUND:"],
      aarch64: [".text", ".globl _LEDGER_COMPOUND", "_LEDGER_COMPOUND:"],
    },
    asmFooters: {
      wat: ["  )", ")"],
      x86_64: ["  ret"],
      aarch64: ["  ret"],
    },
    segments: [
      {
        sourceLine: 6,
        frameName: "LEDGER-COMPOUND",
        mlirLines: ['    %p = cobol.const_dec 1250000 : !cobol.dec<9, 2> loc("main.cob":6:4)'],
        llvmLines: ["  %p.scaled = add i64 0, 1250000 ; !dbg line 6 (12500.00 COMP-3)"],
        watLines: ["    i64.const 1250000 ;; WS-PRINCIPAL = 12500.00"],
        x86Lines: ["  movq $1250000, %rax        # WS-PRINCIPAL (scale=2)"],
        aarch64Lines: ["  mov x0, #1250000           // WS-PRINCIPAL (scale=2)"],
        variables: [
          {
            name: "WS-PRINCIPAL",
            typeLabel: "PIC S9(7)V99 COMP-3",
            value: "+12500.00",
            storageDetail: "0x01_25_00_00_0C (5B BCD)",
          },
        ],
      },
      {
        sourceLine: 11,
        frameName: "LEDGER-COMPOUND",
        mlirLines: [
          '    %r = cobol.const_dec 10475 : !cobol.dec<5, 4> loc("main.cob":11:5)',
          '    %t = cobol.mul_rounded %p, %r scale(2) : !cobol.dec<9, 2> loc("main.cob":11:5)',
        ],
        llvmLines: [
          "  %prod = mul nsw i128 1250000, 10475 ; FastDecimal inline mul",
          "  %tot = udiv i128 %prod, 10000       ; split-64 10^4 rounded -> 1309375",
        ],
        watLines: [
          "    i64.const 10475",
          "    i64.mul",
          "    i64.const 5000",
          "    i64.add",
          "    i64.const 10000",
          "    i64.div_s ;; WS-TOTAL ROUNDED -> 1309375",
        ],
        x86Lines: [
          "  imulq $10475, %rax, %rax   # FastDecimal mul",
          "  addq $5000, %rax           # half-up ROUNDED bias",
          "  movabsq $3777893186295716171, %rcx",
          "  mulq %rcx                  # split-64 magic div 10^4 -> 1309375",
        ],
        aarch64Lines: [
          "  mov x1, #10475",
          "  mul x0, x0, x1             // FastDecimal mul",
          "  add x0, x0, #5000          // half-up ROUNDED",
          "  mov x2, #10000",
          "  sdiv x0, x0, x2            // WS-TOTAL -> 1309375",
        ],
        variables: [
          {
            name: "WS-PRINCIPAL",
            typeLabel: "PIC S9(7)V99 COMP-3",
            value: "+12500.00",
            storageDetail: "0x01_25_00_00_0C",
          },
          {
            name: "WS-RATE",
            typeLabel: "PIC S9(1)V9(4) COMP-3",
            value: "+0.0475",
            storageDetail: "0x04_75_0C",
          },
          {
            name: "WS-TOTAL",
            typeLabel: "PIC S9(7)V99 COMP-3",
            value: "+13093.75",
            storageDetail: "0x01_30_93_75_0C",
          },
        ],
      },
      {
        sourceLine: 12,
        frameName: "LEDGER-COMPOUND",
        mlirLines: [
          '    %fmt = cobol.pic_edit %t mask("$Z,ZZZ,ZZ9.99") : !cobol.alpha<13> loc("main.cob":12:5)',
        ],
        llvmLines: [
          "  call void @__coblang_pic_edit_fast(ptr nonnull %ws_fmt, i64 1309375) ; !dbg line 12",
        ],
        watLines: ["    call $coblang_pic_edit_currency ;; -> \"$   13,093.75\""],
        x86Lines: ["  leaq ws_fmt(%rip), %rdi", "  callq __coblang_pic_edit_fast"],
        aarch64Lines: ["  adrp x1, _ws_fmt@PAGE", "  bl ___coblang_pic_edit_fast"],
        variables: [
          {
            name: "WS-TOTAL",
            typeLabel: "PIC S9(7)V99 COMP-3",
            value: "+13093.75",
            storageDetail: "0x01_30_93_75_0C",
          },
          {
            name: "WS-FMT",
            typeLabel: "PIC $Z,ZZZ,ZZ9.99",
            value: '"$   13,093.75"',
            storageDetail: "13B ASCII mask",
          },
        ],
      },
      {
        sourceLine: 13,
        frameName: "LEDGER-COMPOUND",
        mlirLines: [
          '    cobol.display "BALANCE: ", %fmt : !cobol.alpha<13> loc("main.cob":13:5)',
          '    func.return %c0_i32 : i32 loc("main.cob":14:5)',
        ],
        llvmLines: [
          "  call void @__coblang_rt_display_line(ptr nonnull @.str.bal, i64 22)",
          "  ret i32 0",
        ],
        watLines: ["    call $host_display_line", "    i32.const 0"],
        x86Lines: ["  callq __coblang_rt_display_line", "  xorl %eax, %eax"],
        aarch64Lines: ["  bl ___coblang_rt_display_line", "  mov w0, #0"],
        variables: [
          {
            name: "WS-FMT",
            typeLabel: "PIC $Z,ZZZ,ZZ9.99",
            value: '"$   13,093.75"',
            storageDetail: "13B ASCII mask",
          },
        ],
        stdoutDelta: "BALANCE: $   13,093.75\n",
      },
    ],
  },
  {
    id: "cobol-1960-heritage",
    language: "coblang",
    standard: "cobol60",
    title: "1960 Heritage CODASYL Fixed-Format",
    description: "Pre-PICTURE SIZE/CLASS clauses and PERFORM ... THRU function promotion.",
    suggestedBreakpoint: 10,
    code: [
      "000100 IDENTIFICATION DIVISION.",
      "000200 PROGRAM-ID. CODASYL-1960.",
      "000300 DATA DIVISION.",
      "000400 WORKING-STORAGE SECTION.",
      "000500 77 BATCH-COUNT SIZE IS 4 CLASS IS NUMERIC VALUE 42.",
      "000600 PROCEDURE DIVISION.",
      "000700 MAIN-PARA.",
      "000800     PERFORM ADD-BATCH THRU ADD-BATCH-EXIT.",
      '000900     DISPLAY "CODASYL-60 BATCHES: " BATCH-COUNT.',
      "001000     STOP RUN.",
      "001100 ADD-BATCH.",
      "001200     ADD 8 TO BATCH-COUNT.",
      "001300 ADD-BATCH-EXIT.",
      "001400     EXIT.",
    ].join("\n"),
    mlirHeader: [
      'module attributes {cobol.dialect = "cobol60", cobol.promote_perform = true} {',
      "  func.func @CODASYL_1960() -> i32 {",
    ],
    mlirFooter: ["  }", "}"],
    llvmHeader: [
      '; ModuleID = "CODASYL-1960" (-std=cobol60)',
      "define dso_local i32 @CODASYL_1960() {",
    ],
    llvmFooter: ["}"],
    asmHeaders: {
      wat: ["(module $CODASYL_1960", '  (func $main (export "_start") (result i32)'],
      x86_64: [".text", ".globl CODASYL_1960", "CODASYL_1960:"],
      aarch64: [".text", ".globl _CODASYL_1960", "_CODASYL_1960:"],
    },
    asmFooters: {
      wat: ["  )", ")"],
      x86_64: ["  ret"],
      aarch64: ["  ret"],
    },
    segments: [
      {
        sourceLine: 8,
        frameName: "MAIN-PARA",
        mlirLines: ['    %c0 = cobol.perform_promoted @ADD_BATCH(42) : (i64) -> i64 loc("c60.cob":8:12)'],
        llvmLines: ["  %cnt.0 = add i64 42, 0 ; promoted PERFORM range entry"],
        watLines: ["    i64.const 42 ;; BATCH-COUNT initial"],
        x86Lines: ["  movl $42, %eax             # BATCH-COUNT = 0042"],
        aarch64Lines: ["  mov w0, #42                // BATCH-COUNT = 0042"],
        variables: [
          {
            name: "BATCH-COUNT",
            typeLabel: "SIZE 4 NUMERIC",
            value: "0042",
            storageDetail: "0x30_30_34_32 (Zoned)",
          },
        ],
      },
      {
        sourceLine: 12,
        frameName: "ADD-BATCH",
        mlirLines: ['    %c1 = arith.addi %c0, %c8_i64 : i64 loc("c60.cob":12:12)'],
        llvmLines: ["  %cnt.1 = add nuw nsw i64 %cnt.0, 8 ; inlined ADD-BATCH"],
        watLines: ["    i64.const 8", "    i64.add ;; -> 50"],
        x86Lines: ["  addl $8, %eax              # ADD 8 TO BATCH-COUNT -> 50"],
        aarch64Lines: ["  add w0, w0, #8             // ADD 8 TO BATCH-COUNT -> 50"],
        variables: [
          {
            name: "BATCH-COUNT",
            typeLabel: "SIZE 4 NUMERIC",
            value: "0050",
            storageDetail: "0x30_30_35_30 (Zoned)",
          },
        ],
      },
      {
        sourceLine: 9,
        frameName: "MAIN-PARA",
        mlirLines: [
          '    cobol.display "CODASYL-60 BATCHES: ", %c1 : i64 loc("c60.cob":9:12)',
          '    func.return %zero : i32 loc("c60.cob":10:12)',
        ],
        llvmLines: [
          "  call void @__coblang_rt_display_zoned4(i64 %cnt.1)",
          "  ret i32 0",
        ],
        watLines: ["    call $host_display_zoned", "    i32.const 0"],
        x86Lines: ["  movl %eax, %edi", "  callq __coblang_rt_display_zoned4", "  xorl %eax, %eax"],
        aarch64Lines: ["  bl ___coblang_rt_display_zoned4", "  mov w0, #0"],
        variables: [
          {
            name: "BATCH-COUNT",
            typeLabel: "SIZE 4 NUMERIC",
            value: "0050",
            storageDetail: "0x30_30_35_30 (Zoned)",
          },
        ],
        stdoutDelta: "CODASYL-60 BATCHES: 0050\n",
      },
    ],
  },
  {
    id: "cobol-binary-search",
    language: "coblang",
    standard: "cobol85",
    title: "COBOL-85 Table Binary SEARCH ALL",
    description: "OCCURS ASCENDING KEY binary search lowered to branch-predicted SCF loops.",
    suggestedBreakpoint: 13,
    code: [
      "       IDENTIFICATION DIVISION.",
      "       PROGRAM-ID. TAX-BRACKET-SEARCH.",
      "       DATA DIVISION.",
      "       WORKING-STORAGE SECTION.",
      "       01 BRACKET-DATA.",
      "          05 BRACKET OCCURS 3 TIMES ASCENDING KEY IS B-CODE",
      "             INDEXED BY IDX.",
      "             10 B-CODE PIC 9(3).",
      "             10 B-RATE PIC 9(2).",
      "       PROCEDURE DIVISION.",
      "           MOVE '100122002230035' TO BRACKET-DATA",
      "           SEARCH ALL BRACKET",
      "             WHEN B-CODE(IDX) = 200",
      '               DISPLAY "FOUND RATE: " B-RATE(IDX) "%"',
      "           END-SEARCH",
      "           STOP RUN.",
    ].join("\n"),
    mlirHeader: [
      'module attributes {cobol.dialect = "cobol85"} {',
      "  func.func @TAX_BRACKET_SEARCH() -> i32 {",
    ],
    mlirFooter: ["  }", "}"],
    llvmHeader: [
      '; ModuleID = "TAX-BRACKET-SEARCH" (-std=cobol85)',
      "define dso_local i32 @TAX_BRACKET_SEARCH() {",
    ],
    llvmFooter: ["}"],
    asmHeaders: {
      wat: ["(module $TAX_BRACKET_SEARCH", '  (func $main (export "_start") (result i32)'],
      x86_64: [".text", ".globl TAX_BRACKET_SEARCH", "TAX_BRACKET_SEARCH:"],
      aarch64: [".text", ".globl _TAX_BRACKET_SEARCH", "_TAX_BRACKET_SEARCH:"],
    },
    asmFooters: {
      wat: ["  )", ")"],
      x86_64: ["  ret"],
      aarch64: ["  ret"],
    },
    segments: [
      {
        sourceLine: 11,
        frameName: "TAX-BRACKET-SEARCH",
        mlirLines: [
          '    %idx = cobol.search_all @BRACKET key(200) len(3) : index loc("search.cob":11:5)',
        ],
        llvmLines: ["  %mid.key = load i32, ptr @BRACKET_SLOT_2 ; binary probe IDX=2 -> 200"],
        watLines: ["    i32.const 2 ;; binary search probe midpoint IDX=2"],
        x86Lines: ["  movl $2, %ecx              # IDX = 2 midpoint probe"],
        aarch64Lines: ["  mov w1, #2                 // IDX = 2 midpoint probe"],
        variables: [
          { name: "IDX", typeLabel: "INDEX", value: "2", storageDetail: "offset +5B" },
          { name: "B-CODE(2)", typeLabel: "PIC 9(3)", value: "200", storageDetail: "0x32_30_30" },
        ],
      },
      {
        sourceLine: 13,
        frameName: "TAX-BRACKET-SEARCH",
        mlirLines: [
          '    %rate = cobol.table_load @B_RATE[%idx] : !cobol.alpha<2> loc("search.cob":13:9)',
          '    cobol.display "FOUND RATE: ", %rate, "%" loc("search.cob":13:9)',
          '    func.return %c0_i32 : i32 loc("search.cob":15:5)',
        ],
        llvmLines: [
          "  call void @__coblang_rt_display_line(ptr nonnull @.str.rate22, i64 15)",
          "  ret i32 0",
        ],
        watLines: ["    call $host_display_rate22", "    i32.const 0"],
        x86Lines: ["  callq __coblang_rt_display_line", "  xorl %eax, %eax"],
        aarch64Lines: ["  bl ___coblang_rt_display_line", "  mov w0, #0"],
        variables: [
          { name: "IDX", typeLabel: "INDEX", value: "2", storageDetail: "matched" },
          { name: "B-RATE(2)", typeLabel: "PIC 9(2)", value: "22", storageDetail: "0x32_32" },
        ],
        stdoutDelta: "FOUND RATE: 22%\n",
      },
    ],
  },
  {
    id: "cobol-2023-json-utf8",
    language: "coblang",
    standard: "cobol2023",
    title: "ISO COBOL-2023 UTF-8 & JSON GENERATE",
    description: "Character-capacity PIC U(n) UTF-8 items and zero-heap JSON serializer.",
    suggestedBreakpoint: 11,
    code: [
      ">>SOURCE FORMAT IS FREE",
      "IDENTIFICATION DIVISION.",
      "PROGRAM-ID. ISO2023-JSON.",
      "DATA DIVISION.",
      "WORKING-STORAGE SECTION.",
      "01 METRIC.",
      "   05 COMPILER PIC U(10) VALUE 'coblang'.",
      "   05 SPEEDUP  PIC 99V9  VALUE 16.7.",
      "01 JSON-OUT    PIC U(64) VALUE SPACES.",
      "PROCEDURE DIVISION.",
      "    JSON GENERATE JSON-OUT FROM METRIC",
      "    DISPLAY FUNCTION TRIM(JSON-OUT)",
      "    STOP RUN.",
    ].join("\n"),
    mlirHeader: [
      'module attributes {cobol.dialect = "cobol2023"} {',
      "  func.func @ISO2023_JSON() -> i32 {",
    ],
    mlirFooter: ["  }", "}"],
    llvmHeader: ['; ModuleID = "ISO2023-JSON" (-std=cobol2023)', "define dso_local i32 @ISO2023_JSON() {"],
    llvmFooter: ["}"],
    asmHeaders: {
      wat: ["(module $ISO2023_JSON", '  (func $main (export "_start") (result i32)'],
      x86_64: [".text", ".globl ISO2023_JSON", "ISO2023_JSON:"],
      aarch64: [".text", ".globl _ISO2023_JSON", "_ISO2023_JSON:"],
    },
    asmFooters: {
      wat: ["  )", ")"],
      x86_64: ["  ret"],
      aarch64: ["  ret"],
    },
    segments: [
      {
        sourceLine: 11,
        frameName: "ISO2023-JSON",
        mlirLines: [
          '    %len = cobol.json_generate %json_out from %metric : !cobol.utf8<64> loc("json.cob":11:5)',
        ],
        llvmLines: ["  %n = call i64 @__coblang_json_gen_static(ptr %json_out, ptr @METRIC_INIT)"],
        watLines: ["    call $coblang_json_generate_utf8"],
        x86Lines: ["  callq __coblang_json_gen_static"],
        aarch64Lines: ["  bl ___coblang_json_gen_static"],
        variables: [
          {
            name: "COMPILER",
            typeLabel: "PIC U(10)",
            value: '"coblang"',
            storageDetail: "UTF-8 7 chars",
          },
          {
            name: "JSON-OUT",
            typeLabel: "PIC U(64)",
            value: '\'{"METRIC":{"COMPILER":"coblang","SPEEDUP":16.7}}\'',
            storageDetail: "48B UTF-8",
          },
        ],
      },
      {
        sourceLine: 12,
        frameName: "ISO2023-JSON",
        mlirLines: [
          '    %trim = cobol.intrinsic_trim %json_out : !cobol.utf8_slice loc("json.cob":12:5)',
          '    cobol.display %trim loc("json.cob":12:5)',
          '    func.return %c0_i32 : i32 loc("json.cob":13:5)',
        ],
        llvmLines: ["  call void @__coblang_rt_display_utf8(ptr %json_out, i64 %n)", "  ret i32 0"],
        watLines: ["    call $host_display_utf8", "    i32.const 0"],
        x86Lines: ["  callq __coblang_rt_display_utf8", "  xorl %eax, %eax"],
        aarch64Lines: ["  bl ___coblang_rt_display_utf8", "  mov w0, #0"],
        variables: [
          {
            name: "JSON-OUT",
            typeLabel: "PIC U(64)",
            value: '\'{"METRIC":{"COMPILER":"coblang","SPEEDUP":16.7}}\'',
            storageDetail: "48B UTF-8",
          },
        ],
        stdoutDelta: '{"METRIC":{"COMPILER":"coblang","SPEEDUP":16.7}}\n',
      },
    ],
  },
  {
    id: "r-simd-linear-model",
    language: "rook",
    standard: "r4.6",
    title: "R 4.6 Fused SIMD128 Pipe & OLS Slope",
    description: "Fuses |> whole-vector arithmetic into a single vector<4xf64> MLIR kernel.",
    suggestedBreakpoint: 3,
    code: [
      "# R 4.6 whole-vector pipeline lowered via HLRIR -> RIR -> linalg/vector MLIR",
      "x <- c(1.0, 2.0, 3.0, 4.0)",
      "y <- x |> (\\(v) v * 2.5 + 0.5)()",
      "slope <- sum((x - mean(x)) * (y - mean(y))) / sum((x - mean(x))^2)",
      'cat(sprintf("y = [%s] | slope = %.2f\\n", paste(y, collapse = ", "), slope))',
    ].join("\n"),
    mlirHeader: [
      'module attributes {rook.r_version = "4.6", rook.simd_width = 4 : i32} {',
      "  func.func @rook_main() -> i32 {",
    ],
    mlirFooter: ["  }", "}"],
    llvmHeader: [
      '; ModuleID = "rook_main" (rook R 4.6 vector backend)',
      "define dso_local i32 @rook_main() local_unnamed_addr {",
    ],
    llvmFooter: ["}"],
    asmHeaders: {
      wat: ["(module $rook_simd_ols", '  (func $rook_main (export "_start") (result i32)'],
      x86_64: [".text", ".globl rook_main", "rook_main:"],
      aarch64: [".text", ".globl _rook_main", "_rook_main:"],
    },
    asmFooters: {
      wat: ["  )", ")"],
      x86_64: ["  ret"],
      aarch64: ["  ret"],
    },
    segments: [
      {
        sourceLine: 2,
        frameName: ".GlobalEnv",
        mlirLines: [
          '    %x = arith.constant dense<[1.0, 2.0, 3.0, 4.0]> : vector<4xf64> loc("ols.R":2:1)',
        ],
        llvmLines: ["  %x = load <4 x double>, ptr @.rodata.vec_x, align 32 ; !dbg line 2"],
        watLines: [
          "    v128.const f64x2 1.0 2.0 ;; x[1:2]",
          "    v128.const f64x2 3.0 4.0 ;; x[3:4]",
        ],
        x86Lines: ["  vmovapd .LC_X(%rip), %ymm0     # x = <1.0, 2.0, 3.0, 4.0>"],
        aarch64Lines: ["  ldp q0, q1, [x8]               // x = {1.0, 2.0}, {3.0, 4.0}"],
        variables: [
          {
            name: "x",
            typeLabel: "double [1:4]",
            value: "c(1, 2, 3, 4)",
            storageDetail: "unboxed vector<4xf64> (COW rc=1)",
          },
        ],
      },
      {
        sourceLine: 3,
        frameName: ".GlobalEnv",
        mlirLines: [
          '    %scale = arith.constant dense<2.5> : vector<4xf64> loc("ols.R":3:11)',
          '    %bias  = arith.constant dense<0.5> : vector<4xf64> loc("ols.R":3:11)',
          '    %y = math.fma %x, %scale, %bias : vector<4xf64> loc("ols.R":3:6)',
        ],
        llvmLines: [
          "  %y = call fast <4 x double> @llvm.fma.v4f64(<4 x double> %x, <4 x double> splat(2.5), <4 x double> splat(0.5))",
        ],
        watLines: [
          "    f64x2.mul ;; v * 2.5 (SIMD128 lane pair 0)",
          "    f64x2.add ;; + 0.5 -> [3.0, 5.5, 8.0, 10.5]",
        ],
        x86Lines: ["  vfmadd213pd .LC_HALF(%rip), %ymm1, %ymm0 # fused v*2.5 + 0.5"],
        aarch64Lines: [
          "  fmla v2.2d, v0.2d, v4.2d       // fused v[1:2]*2.5 + 0.5",
          "  fmla v3.2d, v1.2d, v4.2d       // fused v[3:4]*2.5 + 0.5",
        ],
        variables: [
          {
            name: "x",
            typeLabel: "double [1:4]",
            value: "c(1, 2, 3, 4)",
            storageDetail: "vector<4xf64>",
          },
          {
            name: "y",
            typeLabel: "double [1:4]",
            value: "c(3, 5.5, 8, 10.5)",
            storageDetail: "fused FMA vector<4xf64>",
          },
        ],
      },
      {
        sourceLine: 4,
        frameName: ".GlobalEnv",
        mlirLines: [
          '    %cov = vector.reduction <add>, %xy_centered : vector<4xf64> into f64 loc("ols.R":4:10)',
          '    %slope = arith.divf %cov, %var_x : f64 loc("ols.R":4:49)',
        ],
        llvmLines: [
          "  %cov = call fast double @llvm.vector.reduce.fadd.v4f64(double 0.0, <4 x double> %xy)",
          "  %slope = fdiv fast double %cov, %var_x ; -> 2.50",
        ],
        watLines: ["    f64.div ;; cov(x,y) / var(x) -> 2.50"],
        x86Lines: ["  vdivsd %xmm3, %xmm2, %xmm0     # slope = 12.5 / 5.0 = 2.50"],
        aarch64Lines: ["  fdiv d0, d2, d3                // slope = 12.5 / 5.0 = 2.50"],
        variables: [
          {
            name: "y",
            typeLabel: "double [1:4]",
            value: "c(3, 5.5, 8, 10.5)",
            storageDetail: "vector<4xf64>",
          },
          {
            name: "slope",
            typeLabel: "double [1]",
            value: "2.5",
            storageDetail: "unboxed f64 scalar",
          },
        ],
      },
      {
        sourceLine: 5,
        frameName: ".GlobalEnv",
        mlirLines: [
          '    func.call @rook_rt_cat_sprintf(%y, %slope) : (vector<4xf64>, f64) -> () loc("ols.R":5:1)',
          '    func.return %c0_i32 : i32 loc("ols.R":5:1)',
        ],
        llvmLines: ["  call void @rook_rt_cat_sprintf(ptr %y.buf, double %slope)", "  ret i32 0"],
        watLines: ["    call $rook_rt_cat_sprintf", "    i32.const 0"],
        x86Lines: ["  callq rook_rt_cat_sprintf", "  xorl %eax, %eax"],
        aarch64Lines: ["  bl _rook_rt_cat_sprintf", "  mov w0, #0"],
        variables: [
          { name: "slope", typeLabel: "double [1]", value: "2.5", storageDetail: "unboxed f64" },
        ],
        stdoutDelta: "y = [3, 5.5, 8, 10.5] | slope = 2.50\n",
      },
    ],
  },
  {
    id: "r-mandelbrot-vector",
    language: "rook",
    standard: "r4.5",
    title: "R 4.5 Vectorized Escape-Time Kernel",
    description: "Unboxed complex norm-squared SIMD loop with zero-copy Logical mask reduction.",
    suggestedBreakpoint: 4,
    code: [
      "cr <- c(-1.5, -0.5, 0.0, 0.25)",
      "zr <- cr",
      "zr <- zr * zr + cr",
      "inside <- sum(abs(zr) <= 2.0)",
      'cat(sprintf("bounded points after step: %d / %d\\n", inside, length(cr)))',
    ].join("\n"),
    mlirHeader: [
      'module attributes {rook.r_version = "4.5"} {',
      "  func.func @rook_mandel() -> i32 {",
    ],
    mlirFooter: ["  }", "}"],
    llvmHeader: ['; ModuleID = "rook_mandel"', "define dso_local i32 @rook_mandel() {"],
    llvmFooter: ["}"],
    asmHeaders: {
      wat: ["(module $rook_mandel", '  (func $main (export "_start") (result i32)'],
      x86_64: [".text", ".globl rook_mandel", "rook_mandel:"],
      aarch64: [".text", ".globl _rook_mandel", "_rook_mandel:"],
    },
    asmFooters: {
      wat: ["  )", ")"],
      x86_64: ["  ret"],
      aarch64: ["  ret"],
    },
    segments: [
      {
        sourceLine: 1,
        frameName: ".GlobalEnv",
        mlirLines: [
          '    %cr = arith.constant dense<[-1.5, -0.5, 0.0, 0.25]> : vector<4xf64> loc("mandel.R":1:1)',
        ],
        llvmLines: ["  %cr = load <4 x double>, ptr @.rodata.cr, align 32"],
        watLines: ["    v128.const f64x2 -1.5 -0.5", "    v128.const f64x2 0.0 0.25"],
        x86Lines: ["  vmovapd .LC_CR(%rip), %ymm0"],
        aarch64Lines: ["  ldp q0, q1, [x8]"],
        variables: [
          {
            name: "cr",
            typeLabel: "double [1:4]",
            value: "c(-1.5, -0.5, 0, 0.25)",
            storageDetail: "vector<4xf64>",
          },
        ],
      },
      {
        sourceLine: 3,
        frameName: ".GlobalEnv",
        mlirLines: ['    %zr1 = math.fma %cr, %cr, %cr : vector<4xf64> loc("mandel.R":3:7)'],
        llvmLines: [
          "  %zr1 = call fast <4 x double> @llvm.fma.v4f64(<4 x double> %cr, <4 x double> %cr, <4 x double> %cr)",
        ],
        watLines: ["    f64x2.mul", "    f64x2.add ;; zr = [0.75, -0.25, 0.0, 0.3125]"],
        x86Lines: ["  vfmadd213pd %ymm0, %ymm0, %ymm0"],
        aarch64Lines: ["  fmla v0.2d, v0.2d, v0.2d"],
        variables: [
          {
            name: "zr",
            typeLabel: "double [1:4]",
            value: "c(0.75, -0.25, 0, 0.3125)",
            storageDetail: "COW in-place rc=1",
          },
        ],
      },
      {
        sourceLine: 4,
        frameName: ".GlobalEnv",
        mlirLines: [
          '    %mask = arith.cmpf ole, %abs_zr, %two : vector<4xf64> loc("mandel.R":4:15)',
          '    %inside = vector.reduction <add>, %mask_i32 : vector<4xi32> into i32 loc("mandel.R":4:11)',
        ],
        llvmLines: [
          "  %cmp = fcmp ole <4 x double> %abs_zr, splat(2.0)",
          "  %inside = call i32 @llvm.vector.reduce.add.v4i32(<4 x i32> %zext_cmp) ; -> 4",
        ],
        watLines: ["    f64x2.le ;; all 4 lanes <= 2.0", "    i32.const 4"],
        x86Lines: ["  vcmplepd .LC_TWO(%rip), %ymm0, %ymm1", "  movl $4, %edi"],
        aarch64Lines: ["  fcmle v2.2d, v0.2d, v3.2d", "  mov w0, #4"],
        variables: [
          { name: "inside", typeLabel: "integer [1]", value: "4L", storageDetail: "unboxed i32" },
        ],
      },
      {
        sourceLine: 5,
        frameName: ".GlobalEnv",
        mlirLines: [
          '    func.call @rook_rt_print_bounded(%inside) : (i32) -> () loc("mandel.R":5:1)',
          '    func.return %c0_i32 : i32 loc("mandel.R":5:1)',
        ],
        llvmLines: ["  call void @rook_rt_print_bounded(i32 %inside)", "  ret i32 0"],
        watLines: ["    call $rook_rt_print_bounded", "    i32.const 0"],
        x86Lines: ["  callq rook_rt_print_bounded", "  xorl %eax, %eax"],
        aarch64Lines: ["  bl _rook_rt_print_bounded", "  mov w0, #0"],
        variables: [
          { name: "inside", typeLabel: "integer [1]", value: "4L", storageDetail: "unboxed i32" },
        ],
        stdoutDelta: "bounded points after step: 4 / 4\n",
      },
    ],
  },
  {
    id: "r-s3-dataframe",
    language: "rook",
    standard: "r4.4",
    title: "R 4.4 data.frame & Null-Coalescing %||%",
    description: "Columnar COW data.frame storage and R 4.4 %||% operator specialization.",
    suggestedBreakpoint: 3,
    code: [
      "label <- NULL %||% 'cohort-A'",
      "scores <- c(88L, 92L, 96L)",
      "df <- data.frame(group = label, score = scores)",
      'cat(sprintf("%s mean = %.1f (rows=%d)\\n", label, mean(df$score), nrow(df)))',
    ].join("\n"),
    mlirHeader: [
      'module attributes {rook.r_version = "4.4"} {',
      "  func.func @rook_df() -> i32 {",
    ],
    mlirFooter: ["  }", "}"],
    llvmHeader: ['; ModuleID = "rook_df"', "define dso_local i32 @rook_df() {"],
    llvmFooter: ["}"],
    asmHeaders: {
      wat: ["(module $rook_df", '  (func $main (export "_start") (result i32)'],
      x86_64: [".text", ".globl rook_df", "rook_df:"],
      aarch64: [".text", ".globl _rook_df", "_rook_df:"],
    },
    asmFooters: {
      wat: ["  )", ")"],
      x86_64: ["  ret"],
      aarch64: ["  ret"],
    },
    segments: [
      {
        sourceLine: 1,
        frameName: ".GlobalEnv",
        mlirLines: ['    %lbl = rook.const_str "cohort-A" : !rook.chr loc("df.R":1:10)'],
        llvmLines: ["  %lbl = getelementptr inbounds [9 x i8], ptr @.str.cohort, i64 0, i64 0"],
        watLines: ["    i32.const 1024 ;; \"cohort-A\" (%||% folded NULL LHS)"],
        x86Lines: ["  leaq .LC_COHORT(%rip), %rbx    # NULL %||% 'cohort-A' folded"],
        aarch64Lines: ["  adrp x19, .LC_COHORT@PAGE      // NULL %||% 'cohort-A' folded"],
        variables: [
          {
            name: "label",
            typeLabel: "character [1]",
            value: '"cohort-A"',
            storageDetail: "interned UTF-8",
          },
        ],
      },
      {
        sourceLine: 3,
        frameName: ".GlobalEnv",
        mlirLines: [
          '    %df = rook.make_dataframe cols(["group", "score"]) rows(3) : !rook.df<2> loc("df.R":3:7)',
        ],
        llvmLines: ["  %df = call ptr @rook_rt_df_from_cols(ptr %lbl, ptr @.vec.scores, i64 3)"],
        watLines: ["    call $rook_rt_df_from_cols ;; 3x2 columnar COW frame"],
        x86Lines: ["  callq rook_rt_df_from_cols"],
        aarch64Lines: ["  bl _rook_rt_df_from_cols"],
        variables: [
          {
            name: "scores",
            typeLabel: "integer [1:3]",
            value: "c(88L, 92L, 96L)",
            storageDetail: "compact i32[3]",
          },
          {
            name: "df",
            typeLabel: "data.frame [3 x 2]",
            value: "{group, score}",
            storageDetail: "CompactRowNames(1:3)",
          },
        ],
      },
      {
        sourceLine: 4,
        frameName: ".GlobalEnv",
        mlirLines: [
          '    %mu = rook.mean_i32 %scores : f64 loc("df.R":4:50)',
          '    func.call @rook_rt_cat_df_summary(%lbl, %mu) : (!rook.chr, f64) -> () loc("df.R":4:1)',
          '    func.return %c0_i32 : i32 loc("df.R":4:1)',
        ],
        llvmLines: [
          "  call void @rook_rt_cat_df_summary(ptr %lbl, double 92.0, i32 3)",
          "  ret i32 0",
        ],
        watLines: ["    f64.const 92.0", "    call $rook_rt_cat_df_summary", "    i32.const 0"],
        x86Lines: ["  callq rook_rt_cat_df_summary", "  xorl %eax, %eax"],
        aarch64Lines: ["  bl _rook_rt_cat_df_summary", "  mov w0, #0"],
        variables: [
          {
            name: "df",
            typeLabel: "data.frame [3 x 2]",
            value: "{group, score}",
            storageDetail: "mean(score) = 92.0",
          },
        ],
        stdoutDelta: "cohort-A mean = 92.0 (rows=3)\n",
      },
    ],
  },
  {
    id: "r-closures-fib",
    language: "rook",
    standard: "r4.0",
    title: "R 4.0 Unboxed Scalar SSA Accumulator",
    description: "Unboxes R integer scalar loop accumulation into register SSA phi nodes.",
    suggestedBreakpoint: 5,
    code: [
      "fib_iter <- function(n) {",
      "  a <- 0L",
      "  b <- 1L",
      "  for (i in seq_len(n)) {",
      "    nxt <- a + b",
      "    a <- b",
      "    b <- nxt",
      "  }",
      "  a",
      "}",
      'cat(sprintf("fib(10) = %d\\n", fib_iter(10L)))',
    ].join("\n"),
    mlirHeader: [
      'module attributes {rook.r_version = "4.0"} {',
      "  func.func @fib_acc(%n: i32, %a: i32, %b: i32) -> i32 {",
    ],
    mlirFooter: ["  }", "}"],
    llvmHeader: [
      '; ModuleID = "rook_fib"',
      "define dso_local i32 @fib_acc(i32 %n, i32 %a, i32 %b) local_unnamed_addr {",
    ],
    llvmFooter: ["}"],
    asmHeaders: {
      wat: ["(module $rook_fib", "  (func $fib_acc (param $n i32) (param $a i32) (param $b i32) (result i32)"],
      x86_64: [".text", ".globl fib_acc", "fib_acc:"],
      aarch64: [".text", ".globl _fib_acc", "_fib_acc:"],
    },
    asmFooters: {
      wat: ["  )", ")"],
      x86_64: ["  ret"],
      aarch64: ["  ret"],
    },
    segments: [
      {
        sourceLine: 2,
        frameName: "fib_acc",
        mlirLines: ['    %done = arith.cmpi eq, %n, %c0_i32 : i32 loc("fib.R":2:7)'],
        llvmLines: ["  %done = icmp eq i32 %n, 0", "  br i1 %done, label %exit, label %step"],
        watLines: ["    local.get $n", "    i32.eqz", "    if (result i32) (then local.get $a)"],
        x86Lines: ["  testl %edi, %edi", "  je .Ldone"],
        aarch64Lines: ["  cbz w0, .Ldone"],
        variables: [
          { name: "n", typeLabel: "integer [1]", value: "10L", storageDetail: "reg i32" },
          { name: "a", typeLabel: "integer [1]", value: "0L", storageDetail: "reg i32" },
          { name: "b", typeLabel: "integer [1]", value: "1L", storageDetail: "reg i32" },
        ],
      },
      {
        sourceLine: 3,
        frameName: "fib_acc",
        mlirLines: [
          '    %n1 = arith.subi %n, %c1_i32 : i32 loc("fib.R":3:11)',
          '    %ab = arith.addi %a, %b : i32 loc("fib.R":3:22)',
          '    %res = func.call @fib_acc(%n1, %b, %ab) : (i32, i32, i32) -> i32 loc("fib.R":3:3)',
        ],
        llvmLines: [
          "  %n1 = sub nsw i32 %n, 1",
          "  %ab = add nsw i32 %a, %b",
          "  %res = musttail call i32 @fib_acc(i32 %n1, i32 %b, i32 %ab)",
        ],
        watLines: [
          "    (else local.get $n i32.const 1 i32.sub local.get $b local.get $a local.get $b i32.add return_call $fib_acc))",
        ],
        x86Lines: ["  leal (%rsi,%rdx), %ecx", "  decl %edi", "  jmp fib_acc"],
        aarch64Lines: ["  add w3, w1, w2", "  sub w0, w0, #1", "  b _fib_acc"],
        variables: [
          { name: "n", typeLabel: "integer [1]", value: "0L", storageDetail: "10 tail steps" },
          { name: "a", typeLabel: "integer [1]", value: "55L", storageDetail: "reg i32" },
        ],
      },
      {
        sourceLine: 5,
        frameName: ".GlobalEnv",
        mlirLines: ['    func.return %res : i32 loc("fib.R":5:1)'],
        llvmLines: ["  ret i32 %res ; prints fib(10) = 55"],
        watLines: ["    ;; exported wrapper prints fib(10) = 55"],
        x86Lines: [".Ldone:", "  movl %esi, %eax"],
        aarch64Lines: [".Ldone:", "  mov w0, w1"],
        variables: [
          { name: "result", typeLabel: "integer [1]", value: "55L", storageDetail: "unboxed i32" },
        ],
        stdoutDelta: "fib(10) = 55\n",
      },
    ],
  },
  {
    id: "ocaml-algebraic-effects",
    language: "olang",
    standard: "ocaml5.5",
    title: "OCaml 5.5 Algebraic Effects -> SSA Fusion",
    description: "Fuses local match ... with effect handlers into zero-allocation SSA control flow.",
    suggestedBreakpoint: 7,
    code: [
      "open Effect",
      "open Effect.Deep",
      "type _ Effect.t += Ask : int Effect.t",
      "",
      "let compute () =",
      "  match perform Ask + 34 with",
      "  | v -> v",
      "  | effect Ask, k -> continue k 8",
      "",
      'let () = Printf.printf "effect result = %d\\n" (compute ())',
    ].join("\n"),
    mlirHeader: [
      'module attributes {olang.ocaml_version = "5.5.2", olang.fuse_local_effects = true} {',
      "  func.func @Olang_Main__compute() -> i64 {",
    ],
    mlirFooter: ["  }", "}"],
    llvmHeader: [
      '; ModuleID = "Olang_Main" (olang LLVM 23, 63-bit tagged int ABI)',
      "define dso_local i64 @Olang_Main__compute() local_unnamed_addr {",
    ],
    llvmFooter: ["}"],
    asmHeaders: {
      wat: ["(module $olang_effects", '  (func $compute (export "compute") (result i64)'],
      x86_64: [".text", ".globl Olang_Main__compute", "Olang_Main__compute:"],
      aarch64: [".text", ".globl _Olang_Main__compute", "_Olang_Main__compute:"],
    },
    asmFooters: {
      wat: ["  )", ")"],
      x86_64: ["  ret"],
      aarch64: ["  ret"],
    },
    segments: [
      {
        sourceLine: 6,
        frameName: "compute",
        mlirLines: [
          '    %ask = hloml.fused_perform @Ask -> %c8_int63 : !hloml.int63 loc("eff.ml":6:9)',
          '    %sum = hloml.int63_add %ask, %c34_int63 : !hloml.int63 loc("eff.ml":6:21)',
        ],
        llvmLines: [
          "  ; local handler Ask fused without fiber stack allocation!",
          "  %ask.tagged = add i64 0, 17 ; (8 << 1) | 1",
          "  %sum.tagged = add nsw i64 %ask.tagged, 68 ; + (34 << 1) -> 85 ((42 << 1) | 1)",
        ],
        watLines: [
          "    i64.const 17 ;; fused continue k 8 -> tagged (8<<1)|1",
          "    i64.const 68 ;; 34 << 1",
          "    i64.add      ;; tagged 42 -> 85",
        ],
        x86Lines: [
          "  movl $17, %eax             # fused effect Ask -> tagged 8",
          "  addq $68, %rax             # + (34 << 1) -> tagged 42 (85)",
        ],
        aarch64Lines: [
          "  mov x0, #17                // fused effect Ask -> tagged 8",
          "  add x0, x0, #68            // + (34 << 1) -> tagged 42 (85)",
        ],
        variables: [
          {
            name: "Ask (resumed)",
            typeLabel: "int",
            value: "8",
            storageDetail: "tagged i64 = 0x11 (fiber elided)",
          },
        ],
      },
      {
        sourceLine: 8,
        frameName: "compute",
        mlirLines: ['    %ret = oml.tag_check %sum : i64 loc("eff.ml":8:22)'],
        llvmLines: ["  ; handler arm `effect Ask, k -> continue k 8` inlined at SSA join"],
        watLines: ["    ;; zero-cost SSA join from fused continuation k"],
        x86Lines: ["  # continuation k specialized in-register"],
        aarch64Lines: ["  // continuation k specialized in-register"],
        variables: [
          {
            name: "v",
            typeLabel: "int",
            value: "42",
            storageDetail: "tagged i64 = 0x55 ((42 << 1) | 1)",
          },
        ],
      },
      {
        sourceLine: 10,
        frameName: "__init",
        mlirLines: [
          '    oml.printf_int "effect result = %d\\n", %ret : i64 loc("eff.ml":10:10)',
          '    func.return %ret : i64 loc("eff.ml":10:10)',
        ],
        llvmLines: [
          "  %untagged = ashr i64 %sum.tagged, 1",
          "  call void @caml_format_printf_int(ptr @.fmt, i64 %untagged)",
          "  ret i64 %sum.tagged",
        ],
        watLines: ["    call $caml_printf_effect_result", "    i64.const 85"],
        x86Lines: ["  sarq $1, %rax", "  callq caml_format_printf_int", "  movl $85, %eax"],
        aarch64Lines: ["  asr x1, x0, #1", "  bl _caml_format_printf_int", "  mov x0, #85"],
        variables: [
          { name: "compute ()", typeLabel: "int", value: "42", storageDetail: "tagged 0x55" },
        ],
        stdoutDelta: "effect result = 42\n",
      },
    ],
  },
  {
    id: "ocaml-gadt-eval",
    language: "olang",
    standard: "ocaml5.2",
    title: "OCaml 5.2 GADT Typed Expression Evaluator",
    description: "Refines GADT type equalities to unbox int and bool branches without runtime tag checks.",
    suggestedBreakpoint: 8,
    code: [
      "type _ expr =",
      "  | Lit : int -> int expr",
      "  | Add : int expr * int expr -> int expr",
      "  | Eq  : int expr * int expr -> bool expr",
      "",
      "let rec eval : type a. a expr -> a = function",
      "  | Lit n -> n",
      "  | Add (x, y) -> eval x + eval y",
      "  | Eq (x, y) -> eval x = eval y",
      "",
      'let () = Printf.printf "gadt eq = %b\\n" (eval (Eq (Add (Lit 19, Lit 23), Lit 42)))',
    ].join("\n"),
    mlirHeader: [
      'module attributes {olang.ocaml_version = "5.2"} {',
      "  func.func @Olang_Gadt__eval(%e: !oml.val) -> i64 {",
    ],
    mlirFooter: ["  }", "}"],
    llvmHeader: ['; ModuleID = "Olang_Gadt"', "define dso_local i64 @Olang_Gadt__eval(i64 %e) {"],
    llvmFooter: ["}"],
    asmHeaders: {
      wat: ["(module $olang_gadt", "  (func $eval (param $e i64) (result i64)"],
      x86_64: [".text", ".globl Olang_Gadt__eval", "Olang_Gadt__eval:"],
      aarch64: [".text", ".globl _Olang_Gadt__eval", "_Olang_Gadt__eval:"],
    },
    asmFooters: {
      wat: ["  )", ")"],
      x86_64: ["  ret"],
      aarch64: ["  ret"],
    },
    segments: [
      {
        sourceLine: 8,
        frameName: "eval",
        mlirLines: [
          '    %lhs = hloml.call @eval(%x) : (!hloml.adt<expr>) -> !hloml.int63 loc("gadt.ml":8:19)',
          '    %rhs = hloml.call @eval(%y) : (!hloml.adt<expr>) -> !hloml.int63 loc("gadt.ml":8:28)',
          '    %sum = hloml.int63_add %lhs, %rhs : !hloml.int63 loc("gadt.ml":8:26)',
        ],
        llvmLines: ["  %sum = add nsw i64 %lhs, %rhs", "  %adj = sub nsw i64 %sum, 1 ; 19 + 23 = 42"],
        watLines: ["    i64.add", "    i64.const 1", "    i64.sub ;; tagged int63 add -> 42"],
        x86Lines: ["  leaq -1(%rax,%rdx), %rax   # tagged 19 + 23 = 42"],
        aarch64Lines: ["  add x0, x0, x1", "  sub x0, x0, #1             // tagged 19 + 23 = 42"],
        variables: [
          { name: "eval x", typeLabel: "int", value: "19", storageDetail: "GADT a = int" },
          { name: "eval y", typeLabel: "int", value: "23", storageDetail: "GADT a = int" },
        ],
      },
      {
        sourceLine: 9,
        frameName: "eval",
        mlirLines: ['    %eq = hloml.int63_cmp eq %sum, %rhs_eq : !hloml.bool loc("gadt.ml":9:25)'],
        llvmLines: [
          "  %cmp = icmp eq i64 %adj, 85",
          "  %b = select i1 %cmp, i64 3, i64 1 ; Val_true = 3",
        ],
        watLines: ["    i64.eq", "    ;; Val_true = (1<<1)|1 = 3"],
        x86Lines: ["  cmpq $85, %rax", "  sete %al"],
        aarch64Lines: ["  cmp x0, #85", "  cset x0, eq"],
        variables: [
          { name: "Eq(42, 42)", typeLabel: "bool", value: "true", storageDetail: "Val_true = 0x3" },
        ],
      },
      {
        sourceLine: 11,
        frameName: "__init",
        mlirLines: [
          '    oml.printf_bool "gadt eq = %b\\n", %eq loc("gadt.ml":11:10)',
          '    func.return %eq : i64 loc("gadt.ml":11:10)',
        ],
        llvmLines: ["  call void @caml_format_printf_bool(i64 %b)", "  ret i64 %b"],
        watLines: ["    call $caml_printf_bool", "    i64.const 3"],
        x86Lines: ["  callq caml_format_printf_bool", "  movl $3, %eax"],
        aarch64Lines: ["  bl _caml_format_printf_bool", "  mov x0, #3"],
        variables: [
          { name: "result", typeLabel: "bool", value: "true", storageDetail: "Val_true = 0x3" },
        ],
        stdoutDelta: "gadt eq = true\n",
      },
    ],
  },
  {
    id: "ocaml-tailrec-sort",
    language: "olang",
    standard: "ocaml5.0",
    title: "OCaml 5.0 Tail-Recursive WASM return_call",
    description: "Lowers tail recursion directly to WebAssembly return_call and native jmp.",
    suggestedBreakpoint: 3,
    code: [
      "let rec sum_range lo hi acc =",
      "  if lo > hi then acc",
      "  else sum_range (lo + 1) hi (acc + lo)",
      "",
      'let () = Printf.printf "sum 1..100 = %d\\n" (sum_range 1 100 0)',
    ].join("\n"),
    mlirHeader: [
      'module attributes {olang.ocaml_version = "5.0"} {',
      "  func.func @sum_range(%lo: i64, %hi: i64, %acc: i64) -> i64 {",
    ],
    mlirFooter: ["  }", "}"],
    llvmHeader: [
      '; ModuleID = "Olang_Tco"',
      "define dso_local i64 @sum_range(i64 %lo, i64 %hi, i64 %acc) {",
    ],
    llvmFooter: ["}"],
    asmHeaders: {
      wat: [
        "(module $olang_tco",
        "  (func $sum_range (param $lo i64) (param $hi i64) (param $acc i64) (result i64)",
      ],
      x86_64: [".text", ".globl sum_range", "sum_range:"],
      aarch64: [".text", ".globl _sum_range", "_sum_range:"],
    },
    asmFooters: {
      wat: ["  )", ")"],
      x86_64: ["  ret"],
      aarch64: ["  ret"],
    },
    segments: [
      {
        sourceLine: 2,
        frameName: "sum_range",
        mlirLines: ['    %gt = arith.cmpi sgt, %lo, %hi : i64 loc("tco.ml":2:6)'],
        llvmLines: ["  %gt = icmp sgt i64 %lo, %hi", "  br i1 %gt, label %done, label %loop"],
        watLines: ["    local.get $lo", "    local.get $hi", "    i64.gt_s"],
        x86Lines: ["  cmpq %rsi, %rdi", "  jg .Lexit"],
        aarch64Lines: ["  cmp x0, x1", "  b.gt .Lexit"],
        variables: [
          { name: "lo", typeLabel: "int", value: "1", storageDetail: "tagged i64" },
          { name: "hi", typeLabel: "int", value: "100", storageDetail: "tagged i64" },
          { name: "acc", typeLabel: "int", value: "0", storageDetail: "tagged i64" },
        ],
      },
      {
        sourceLine: 3,
        frameName: "sum_range",
        mlirLines: [
          '    %res = oml.tail_call @sum_range(%lo1, %hi, %acc1) : (i64, i64, i64) -> i64 loc("tco.ml":3:8)',
        ],
        llvmLines: ["  %res = musttail call i64 @sum_range(i64 %lo1, i64 %hi, i64 %acc1)"],
        watLines: ["    return_call $sum_range ;; constant O(1) Wasm stack frame"],
        x86Lines: ["  addq %rdi, %rdx", "  addq $2, %rdi", "  jmp sum_range"],
        aarch64Lines: ["  add x2, x2, x0", "  add x0, x0, #2", "  b _sum_range"],
        variables: [
          { name: "acc", typeLabel: "int", value: "5050", storageDetail: "O(1) stack frames" },
        ],
      },
      {
        sourceLine: 5,
        frameName: "__init",
        mlirLines: ['    func.return %acc : i64 loc("tco.ml":5:10)'],
        llvmLines: ["done:", "  ret i64 %acc ; prints 5050"],
        watLines: ["    local.get $acc"],
        x86Lines: [".Lexit:", "  movq %rdx, %rax"],
        aarch64Lines: [".Lexit:", "  mov x0, x2"],
        variables: [
          { name: "total", typeLabel: "int", value: "5050", storageDetail: "tagged 0x2775" },
        ],
        stdoutDelta: "sum 1..100 = 5050\n",
      },
    ],
  },
  {
    id: "ocaml-54-iarray-tuples",
    language: "olang",
    standard: "ocaml5.5",
    title: "OCaml 5.4/5.5 Labeled Tuples & Immutable iarray",
    description: "Stack-allocates non-escaping labeled tuples and elides immutable iarray bounds checks.",
    suggestedBreakpoint: 3,
    code: [
      "let stats (xs : int iarray) =",
      "  let n = Iarray.length xs in",
      "  let first = Iarray.get xs 0 and last = Iarray.get xs (n - 1) in",
      "  (~count:n, ~span:(last - first))",
      "",
      "let (~count, ~span) = stats [: 10; 25; 40; 95 :]",
      'let () = Printf.printf "count=%d span=%d\\n" count span',
    ].join("\n"),
    mlirHeader: [
      'module attributes {olang.ocaml_version = "5.5.2", olang.sroa_tuples = true} {',
      "  func.func @Olang_Iarray__main() -> i64 {",
    ],
    mlirFooter: ["  }", "}"],
    llvmHeader: ['; ModuleID = "Olang_Iarray"', "define dso_local i64 @Olang_Iarray__main() {"],
    llvmFooter: ["}"],
    asmHeaders: {
      wat: ["(module $olang_iarray", '  (func $main (export "_start") (result i64)'],
      x86_64: [".text", ".globl Olang_Iarray__main", "Olang_Iarray__main:"],
      aarch64: [".text", ".globl _Olang_Iarray__main", "_Olang_Iarray__main:"],
    },
    asmFooters: {
      wat: ["  )", ")"],
      x86_64: ["  ret"],
      aarch64: ["  ret"],
    },
    segments: [
      {
        sourceLine: 3,
        frameName: "stats",
        mlirLines: [
          '    %first = oml.iarray_get_unchecked %xs[0] : i64 loc("iarr.ml":3:15)',
          '    %last  = oml.iarray_get_unchecked %xs[3] : i64 loc("iarr.ml":3:42)',
        ],
        llvmLines: [
          "  %first = load i64, ptr @.rodata.iarray_xs, align 8 ; 10 (bounds check elided)",
          "  %last  = load i64, ptr getelementptr (i64, ptr @.rodata.iarray_xs, i64 3), align 8 ; 95",
        ],
        watLines: ["    i64.const 10 ;; xs.[0]", "    i64.const 95 ;; xs.[3]"],
        x86Lines: ["  movl $10, %ecx", "  movl $95, %edx"],
        aarch64Lines: ["  mov x1, #10", "  mov x2, #95"],
        variables: [
          { name: "first", typeLabel: "int", value: "10", storageDetail: "iarray.[0]" },
          { name: "last", typeLabel: "int", value: "95", storageDetail: "iarray.[3]" },
        ],
      },
      {
        sourceLine: 4,
        frameName: "stats",
        mlirLines: [
          '    %span = hloml.int63_sub %last, %first : !hloml.int63 loc("iarr.ml":4:21)',
          '    ; labeled tuple (~count, ~span) SROA-unboxed into 2 SSA registers',
        ],
        llvmLines: ["  %span = sub nsw i64 %last, %first ; 85 (heap tuple allocation elided)"],
        watLines: ["    i64.sub ;; span = 85 (SROA unboxed tuple)"],
        x86Lines: ["  subl %ecx, %edx            # ~span = 85 (zero heap alloc)"],
        aarch64Lines: ["  sub x2, x2, x1             // ~span = 85 (zero heap alloc)"],
        variables: [
          { name: "~count", typeLabel: "int", value: "4", storageDetail: "SROA register" },
          { name: "~span", typeLabel: "int", value: "85", storageDetail: "SROA register" },
        ],
      },
      {
        sourceLine: 7,
        frameName: "__init",
        mlirLines: [
          '    oml.printf_pair "count=%d span=%d\\n", %c4, %span loc("iarr.ml":7:10)',
          '    func.return %c1_unit : i64 loc("iarr.ml":7:10)',
        ],
        llvmLines: [
          "  call void @caml_format_printf_pair(i64 4, i64 %span)",
          "  ret i64 1 ; Val_unit",
        ],
        watLines: ["    call $caml_printf_pair", "    i64.const 1"],
        x86Lines: ["  callq caml_format_printf_pair", "  movl $1, %eax"],
        aarch64Lines: ["  bl _caml_format_printf_pair", "  mov x0, #1"],
        variables: [
          { name: "count", typeLabel: "int", value: "4", storageDetail: "unboxed" },
          { name: "span", typeLabel: "int", value: "85", storageDetail: "unboxed" },
        ],
        stdoutDelta: "count=4 span=85\n",
      },
    ],
  },
];

/**
 * Returns the primary default {@link CodeExample} seeded when switching to `language`.
 *
 * @param language - Compiler language identifier.
 * @returns Default {@link CodeExample} for `language`.
 */
export function getDefaultExampleForLanguage(language: LanguageId): CodeExample {
  switch (language) {
    case "coblang":
      return EXAMPLE_CATALOG[0];
    case "rook":
      return EXAMPLE_CATALOG[4];
    case "olang":
      return EXAMPLE_CATALOG[8];
  }
}

/**
 * Returns all curated examples belonging to `language`.
 *
 * @param language - Compiler language filter.
 * @returns Non-empty list of {@link CodeExample} specifications for `language`.
 */
export function getExamplesForLanguage(language: LanguageId): readonly CodeExample[] {
  return EXAMPLE_CATALOG.filter((example) => example.language === language);
}

/**
 * Looks up a curated {@link CodeExample} by its stable `id`.
 *
 * @param id - Stable kebab-case example identifier.
 * @returns Matching {@link CodeExample}, or `null` if unknown.
 */
export function findExampleById(id: string): CodeExample | null {
  for (const example of EXAMPLE_CATALOG) {
    if (example.id === id) {
      return example;
    }
  }
  return null;
}

/**
 * Materializes synchronized MLIR, LLVM IR, target ASM, 1-based `LineCorrelation`
 * ranges, full stdout, and step-debugger frames for `example` and `asmTarget`.
 *
 * @param example - Curated example specification.
 * @param asmTarget - Selected executable assembly target (`"wat"`, `"x86_64"`, or `"aarch64"`).
 * @returns Assembled {@link MaterializedExampleBundle}.
 */
export function materializeExampleBundle(
  example: CodeExample,
  asmTarget: AsmTargetId,
): MaterializedExampleBundle {
  const mlirOut: string[] = [...example.mlirHeader];
  const llvmOut: string[] = [...example.llvmHeader];
  const asmOut: string[] = [...example.asmHeaders[asmTarget]];
  const lineMap: LineCorrelation[] = [];
  const traceSteps: MaterializedTraceStep[] = [];
  let cumulativeStdout = "";

  for (const seg of example.segments) {
    const mlirStart = mlirOut.length + 1;
    mlirOut.push(...seg.mlirLines);
    const mlirEnd = mlirOut.length;

    const llvmStart = llvmOut.length + 1;
    llvmOut.push(...seg.llvmLines);
    const llvmEnd = llvmOut.length;

    const targetAsmLines =
      asmTarget === "wat"
        ? seg.watLines
        : asmTarget === "x86_64"
          ? seg.x86Lines
          : seg.aarch64Lines;
    const asmStart = asmOut.length + 1;
    asmOut.push(...targetAsmLines);
    const asmEnd = asmOut.length;

    lineMap.push({
      sourceLine: seg.sourceLine,
      mlirRange: [mlirStart, mlirEnd],
      llvmRange: [llvmStart, llvmEnd],
      asmRange: [asmStart, asmEnd],
    });

    if (seg.stdoutDelta !== undefined) {
      cumulativeStdout += seg.stdoutDelta;
    }

    const frames: DebugStackFrame[] = [
      {
        index: 0,
        functionName: seg.frameName,
        sourceLine: seg.sourceLine,
        asmLocation: `${asmTarget}:L${asmStart}`,
      },
    ];

    traceSteps.push({
      sourceLine: seg.sourceLine,
      callStack: frames,
      variables: seg.variables,
      stdoutSoFar: cumulativeStdout,
    });
  }

  mlirOut.push(...example.mlirFooter);
  llvmOut.push(...example.llvmFooter);
  asmOut.push(...example.asmFooters[asmTarget]);

  return {
    mlir: mlirOut.join("\n"),
    llvmIr: llvmOut.join("\n"),
    asm: asmOut.join("\n"),
    lineMap,
    fullStdout: cumulativeStdout,
    traceSteps,
  };
}
