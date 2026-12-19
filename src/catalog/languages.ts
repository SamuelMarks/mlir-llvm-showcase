// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Complete registry of compiler languages (`coblang`, `rook`, `olang`), their 29
 * formal standards and vendor dialects, file extension mappings, and ASM target metadata.
 *
 * @module src/catalog/languages
 */

import {
  type AsmTargetId,
  type CobolStandardId,
  type LanguageId,
  type OcamlStandardId,
  type RStandardId,
  type TargetStandardId,
} from "../domain.ts";
import { err, ok, type Result } from "../errors.ts";

/** Descriptive metadata for a single selectable target standard or vendor dialect. */
export interface TargetStandardSpec<Id extends TargetStandardId = TargetStandardId> {
  /** Canonical standard identifier passed to the compiler worker. */
  readonly id: Id;
  /** Concise dropdown option label. */
  readonly label: string;
  /** Standards body or vendor lineage (e.g. `"ISO/IEC 1989:2023"`, `"CODASYL 1960"`). */
  readonly authority: string;
  /** Summary of key language capabilities introduced or enforced by this standard. */
  readonly summary: string;
}

/** Descriptive metadata for one of the three MLIR/LLVM compilers showcased in Passglass. */
export interface LanguageSpec {
  /** Canonical compiler identifier. */
  readonly id: LanguageId;
  /** Human-readable language and compiler name for UI dropdowns. */
  readonly label: string;
  /** Short language name (`"COBOL"`, `"R"`, `"OCaml"`). */
  readonly shortName: string;
  /** Lowering pipeline badge displayed in the inspector header. */
  readonly pipelineBadge: string;
  /** Default target standard selected when switching to this language. */
  readonly defaultStandard: TargetStandardId;
  /** Recognized lowercase file extensions (with leading dot) for file uploads. */
  readonly extensions: readonly string[];
  /** Ordered list of selectable target standards for this language. */
  readonly standards: readonly TargetStandardSpec[];
}

/** Descriptive metadata for an executable assembly target architecture. */
export interface AsmTargetSpec {
  /** Canonical assembly target identifier. */
  readonly id: AsmTargetId;
  /** Concise dropdown option label. */
  readonly label: string;
  /** Target triple or execution environment description. */
  readonly description: string;
}

/** All 16 COBOL formal standards (`1960`–`2023`) and enterprise dialects supported by `coblang`. */
export const COBOL_STANDARDS: readonly TargetStandardSpec<CobolStandardId>[] = [
  {
    id: "cobol2023",
    label: "COBOL-2023 (ISO/IEC 1989:2023)",
    authority: "ISO/IEC 1989:2023",
    summary: "UTF-8 PIC U(n), JSON/XML GENERATE & PARSE, ASYNC execution, XOR, transactional COMMIT.",
  },
  {
    id: "cobol2014",
    label: "COBOL-2014 (ISO/IEC 1989:2014)",
    authority: "ISO/IEC 1989:2014",
    summary: "Dynamic-capacity tables, IEEE 754 FLOAT-DECIMAL-16/34, method overloading.",
  },
  {
    id: "cobol2002",
    label: "COBOL-2002 (ISO/IEC 1989:2002)",
    authority: "ISO/IEC 1989:2002",
    summary: "Free Reference Format, OO CLASS-ID, USAGE BIT/NATIONAL, ALLOCATE/FREE, FUNCTION-ID.",
  },
  {
    id: "cobol85",
    label: "COBOL-85 (ANS X3.23-1985)",
    authority: "ANSI / ISO 1989:1985",
    summary: "END-IF/END-PERFORM scope terminators, EVALUATE, inline PERFORM, INITIALIZE, 42 intrinsics.",
  },
  {
    id: "cobol74",
    label: "COBOL-74 (ANS X3.23-1974)",
    authority: "ANS X3.23-1974",
    summary: "INSPECT TALLYING/REPLACING, STRING/UNSTRING, MERGE, dynamic ISAM, FILE STATUS.",
  },
  {
    id: "cobol68",
    label: "COBOL-68 (ANS X3.23-1968)",
    authority: "ANS X3.23-1968",
    summary: "First ANSI USA Standard COBOL, inter-program CALL USING, COMMUNICATION SECTION.",
  },
  {
    id: "cobol65",
    label: "COBOL-65 (CODASYL 1965)",
    authority: "CODASYL 1965",
    summary: "COPY libraries, OCCURS INDEXED BY tables, linear/binary SEARCH & SEARCH ALL.",
  },
  {
    id: "cobol61ext",
    label: "COBOL-61 Extended (CODASYL 1962)",
    authority: "CODASYL 1962",
    summary: "Built-in SORT, CORRESPONDING, and declarative REPORT WRITER.",
  },
  {
    id: "cobol61",
    label: "COBOL-61 (CODASYL 1961)",
    authority: "CODASYL 1961",
    summary: "Standardized PICTURE (PIC) clauses, 66 RENAMES, REDEFINES, ACCEPT/DISPLAY.",
  },
  {
    id: "cobol60",
    label: "COBOL-60 (CODASYL April 1960)",
    authority: "CODASYL 1960",
    summary: "Original 4-division layout, pre-PIC SIZE/CLASS/POINT LOCATION, PERFORM THRU, EXAMINE.",
  },
  {
    id: "ibm",
    label: "IBM Enterprise COBOL",
    authority: "Vendor Dialect",
    summary: "IBM z/OS Enterprise COBOL extensions, COMP-3/COMP-5 conventions, EXEC SQL/CICS.",
  },
  {
    id: "mf",
    label: "Micro Focus COBOL",
    authority: "Vendor Dialect",
    summary: "Micro Focus $SET directives, SSRANGE levels, EXTFH FCD2/FCD3 compatibility.",
  },
  {
    id: "gnu",
    label: "GnuCOBOL Extended",
    authority: "Vendor Dialect",
    summary: "GnuCOBOL cobc relaxed syntax and intrinsic extensions.",
  },
  {
    id: "acu",
    label: "ACUCOBOL-GT",
    authority: "Vendor Dialect",
    summary: "ACUCOBOL-GT radix literals (B#/O#/X#/H#) and ODO group length rules.",
  },
  {
    id: "bs2000",
    label: "Siemens BS2000 COBOL",
    authority: "Vendor Dialect",
    summary: "BS2000 mainframe compatibility profile.",
  },
  {
    id: "xopen",
    label: "X/Open CAE COBOL",
    authority: "X/Open Portability",
    summary: "Cross-vendor X/Open CAE portable enterprise COBOL profile.",
  },
];

/** All 7 R 4.x standards (`R 4.0`–`R 4.6`) supported by `rook`. */
export const R_STANDARDS: readonly TargetStandardSpec<RStandardId>[] = [
  {
    id: "r4.6",
    label: "R 4.6 (Strict Modern R)",
    authority: "R Core 4.6",
    summary: "Full R 4.6 stdlib, static best-practice diagnostics, whole-vector SIMD128 fusion.",
  },
  {
    id: "r4.5",
    label: "R 4.5",
    authority: "R Core 4.5",
    summary: "Adds fine-grained use() package imports and grepv() value matching.",
  },
  {
    id: "r4.4",
    label: "R 4.4",
    authority: "R Core 4.4",
    summary: "Adds %||% null-coalescing default, Tailcall(), sort_by(), and declare().",
  },
  {
    id: "r4.3",
    label: "R 4.3",
    authority: "R Core 4.3",
    summary: "Adds pipe placeholder extraction chains (_$col, _[i], _[[i]], _@slot) and strict &&/||.",
  },
  {
    id: "r4.2",
    label: "R 4.2",
    authority: "R Core 4.2",
    summary: "Adds named _ placeholder in native |> pipe RHS calls and UTF-8 default.",
  },
  {
    id: "r4.1",
    label: "R 4.1",
    authority: "R Core 4.1",
    summary: "Introduces native |> forward pipe operator and \\(x) shorthand lambdas.",
  },
  {
    id: "r4.0",
    label: "R 4.0",
    authority: "R Core 4.0",
    summary: "Balanced raw strings r\"(...)\", reference-counted Copy-On-Modify, stringsAsFactors = FALSE.",
  },
];

/** All 6 OCaml 5.x standards (`OCaml 5.0`–`OCaml 5.5`) supported by `olang`. */
export const OCAML_STANDARDS: readonly TargetStandardSpec<OcamlStandardId>[] = [
  {
    id: "ocaml5.5",
    label: "OCaml 5.5 (5.5.2)",
    authority: "OCaml 5.5",
    summary: "Polymorphic parameters, modular explicits, local generative let type, Printf.Args.",
  },
  {
    id: "ocaml5.4",
    label: "OCaml 5.4",
    authority: "OCaml 5.4",
    summary: "Labeled tuples (~x:1, ~y:2), immutable iarray ([: ... :]), [@atomic] record fields.",
  },
  {
    id: "ocaml5.3",
    label: "OCaml 5.3",
    authority: "OCaml 5.3",
    summary: "First-class match ... with effect handler syntax and UTF-8 identifiers.",
  },
  {
    id: "ocaml5.2",
    label: "OCaml 5.2",
    authority: "OCaml 5.2",
    summary: "Dynarray standard module, GADT refinements, and local open patterns.",
  },
  {
    id: "ocaml5.1",
    label: "OCaml 5.1",
    authority: "OCaml 5.1",
    summary: "Tail Modulo Cons ([@tail_mod_cons]) improvements and multicore GC tuning.",
  },
  {
    id: "ocaml5.0",
    label: "OCaml 5.0",
    authority: "OCaml 5.0",
    summary: "Multicore Domains, Atomics, and deep/shallow algebraic Effect.Deep / Effect.Shallow.",
  },
];

/** Keyed lookup map of all three compiler languages showcased in Passglass. */
export const LANGUAGE_SPEC_BY_ID: Readonly<Record<LanguageId, LanguageSpec>> = {
  coblang: {
    id: "coblang",
    label: "COBOL (coblang)",
    shortName: "COBOL",
    pipelineBadge: "HIR → cobol.* MLIR → LLVM 23",
    defaultStandard: "cobol2023",
    extensions: [".cob", ".cbl", ".cpy"],
    standards: COBOL_STANDARDS,
  },
  rook: {
    id: "rook",
    label: "R (rook)",
    shortName: "R",
    pipelineBadge: "HLRIR → RIR → linalg/vector MLIR → LLVM",
    defaultStandard: "r4.6",
    extensions: [".r"],
    standards: R_STANDARDS,
  },
  olang: {
    id: "olang",
    label: "OCaml (olang)",
    shortName: "OCaml",
    pipelineBadge: "Typed AST → hloml → oml MLIR → LLVM 23",
    defaultStandard: "ocaml5.5",
    extensions: [".ml", ".mli"],
    standards: OCAML_STANDARDS,
  },
};

/** Ordered registry of all three compiler languages showcased in Passglass. */
export const LANGUAGE_CATALOG: readonly LanguageSpec[] = [
  LANGUAGE_SPEC_BY_ID.coblang,
  LANGUAGE_SPEC_BY_ID.rook,
  LANGUAGE_SPEC_BY_ID.olang,
];

/** Ordered registry of selectable executable assembly targets. */
export const ASM_TARGET_CATALOG: readonly AsmTargetSpec[] = [
  {
    id: "wat",
    label: "WebAssembly (.wat)",
    description: "wasm32 SIMD128 + tail-call text format (1:1 with in-browser execution)",
  },
  {
    id: "x86_64",
    label: "x86_64 (SysV AVX2)",
    description: "64-bit x86-64-v3 assembly with AVX2/FMA vector registers",
  },
  {
    id: "aarch64",
    label: "AArch64 (ARM64 NEON)",
    description: "64-bit ARMv8.4-A AAPCS64 assembly with 128-bit NEON SIMD",
  },
];

/**
 * Retrieves the {@link LanguageSpec} for a validated {@link LanguageId}.
 *
 * @param language - Compiler language identifier.
 * @returns Matching {@link LanguageSpec}.
 */
export function getLanguageSpec(language: LanguageId): LanguageSpec {
  return LANGUAGE_SPEC_BY_ID[language];
}

/** Keyed lookup of standards authority strings for every {@link TargetStandardId}. */
const STANDARD_AUTHORITY_MAP = new Map<TargetStandardId, string>(
  [...COBOL_STANDARDS, ...R_STANDARDS, ...OCAML_STANDARDS].map((s) => [s.id, s.authority]),
);

/**
 * Looks up the standards authority string for any validated {@link TargetStandardId}.
 *
 * @param standard - Validated target standard identifier.
 * @returns Standards body or vendor dialect authority label.
 */
export function getStandardAuthority(standard: TargetStandardId): string {
  return String(STANDARD_AUTHORITY_MAP.get(standard));
}

/**
 * Validates that `standardRaw` is a registered {@link TargetStandardId} for `language`.
 *
 * @param language - Active compiler language.
 * @param standardRaw - Candidate standard token string.
 * @returns `Ok(TargetStandardId)` when valid for `language`, or `Err(InvalidStandard)`.
 */
export function validateStandardForLanguage(
  language: LanguageId,
  standardRaw: string,
): Result<TargetStandardId> {
  const spec = getLanguageSpec(language);
  for (const std of spec.standards) {
    if (std.id === standardRaw) {
      return ok(std.id);
    }
  }
  return err({
    kind: "InvalidStandard",
    language,
    value: standardRaw,
  });
}

/**
 * Infers the corresponding {@link LanguageId} from a filename's extension.
 *
 * @param filename - Uploaded or dropped filename (case-insensitive extension matching).
 * @returns Matching {@link LanguageId}, or `null` if the extension is unrecognized.
 */
export function inferLanguageFromFilename(filename: string): LanguageId | null {
  const lower = filename.trim().toLowerCase();
  const dotIdx = lower.lastIndexOf(".");
  if (dotIdx < 0) {
    return null;
  }
  const ext = lower.slice(dotIdx);
  for (const spec of LANGUAGE_CATALOG) {
    if (spec.extensions.includes(ext)) {
      return spec.id;
    }
  }
  return null;
}
