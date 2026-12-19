// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * AST-based 100% TSDoc & SPDX header auditor for Passglass.
 *
 * Uses the TypeScript Compiler API (`ts.createProgram`) to verify that every
 * source file carries the `Apache-2.0 WITH LLVM-exception` SPDX header, a
 * `@module` file docblock, and complete TSDoc documentation (including `@param`
 * and `@returns` tags) on every declaration across `src/` and `scripts/`.
 *
 * @module scripts/check-doc-coverage
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

/** Canonical SPDX license identifier required on line 1 of every source file. */
export const REQUIRED_SPDX_TOKEN = "SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception";

/** Single documentation violation discovered during AST or header auditing. */
export interface DocViolation {
  /** Workspace-relative file path where the violation occurred. */
  readonly file: string;
  /** 1-based line number of the undocumented symbol or header. */
  readonly line: number;
  /** Human-readable description of the missing documentation requirement. */
  readonly message: string;
}

/** Machine-readable documentation coverage summary persisted to `coverage/doc-coverage-summary.json`. */
export interface DocCoverageSummary {
  /** Total number of audited headers, modules, declarations, parameters, and return tags. */
  readonly totalItems: number;
  /** Total number of items satisfying documentation requirements. */
  readonly documentedItems: number;
  /** Percentage of documented items (`0` to `100`). */
  readonly percentage: number;
  /** Exhaustive list of discovered documentation violations. */
  readonly violations: readonly DocViolation[];
}

/**
 * Recursively collects files under `dirPath` matching any extension in `extensions`.
 *
 * @param dirPath - Directory path to traverse.
 * @param extensions - Allowed file extensions (e.g. `[".ts", ".css"]`).
 * @returns Sorted list of absolute file paths.
 */
export function collectFilesWithExtensions(
  dirPath: string,
  extensions: readonly string[],
): readonly string[] {
  if (!fs.existsSync(dirPath)) {
    return [];
  }
  const results: string[] = [];
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules" && entry.name !== "dist" && entry.name !== "coverage") {
        results.push(...collectFilesWithExtensions(fullPath, extensions));
      }
    } else if (extensions.some((ext) => entry.name.endsWith(ext))) {
      results.push(fullPath);
    }
  }
  results.sort();
  return results;
}

/**
 * Extracts raw JSDoc comment blocks directly attached to `node` in `sourceFile`.
 *
 * @param node - TypeScript AST node to inspect.
 * @param sourceFile - Owning TypeScript source file.
 * @returns Concatenated JSDoc comment text, or empty string if undocumented.
 */
function getAttachedJsDocText(node: ts.Node, sourceFile: ts.SourceFile): string {
  const fullText = sourceFile.getFullText();
  const ranges = ts.getLeadingCommentRanges(fullText, node.getFullStart());
  if (ranges === undefined) {
    return "";
  }
  const jsDocs: string[] = [];
  for (const range of ranges) {
    const slice = fullText.slice(range.pos, range.end);
    if (slice.startsWith("/**")) {
      jsDocs.push(slice);
    }
  }
  return jsDocs.join("\n");
}

/**
 * Checks whether a raw `/** ... *\/` comment contains non-tag prose content.
 *
 * @param rawDoc - Raw JSDoc block text.
 * @returns `true` if at least one non-empty descriptive line exists.
 */
function hasNonEmptySummary(rawDoc: string): boolean {
  if (rawDoc.length === 0) {
    return false;
  }
  const cleaned = rawDoc
    .replace(/^\/\*\*/, "")
    .replace(/\*\/$/, "")
    .split("\n")
    .map((line) => line.replace(/^\s*\*\s?/, "").trim())
    .filter((line) => line.length > 0 && !line.startsWith("@"));
  return cleaned.length > 0;
}

/**
 * Checks whether a raw JSDoc block documents a named parameter via `@param <name>`.
 *
 * @param rawDoc - Raw JSDoc block text.
 * @param paramName - Formal parameter identifier.
 * @returns `true` when `@param <paramName>` carries a non-empty description.
 */
function hasParamTag(rawDoc: string, paramName: string): boolean {
  const escaped = paramName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`@param\\s+${escaped}\\b\\s*(?:-\\s*)?\\S+`);
  return pattern.test(rawDoc);
}

/**
 * Checks whether a raw JSDoc block contains a non-empty `@returns` tag.
 *
 * @param rawDoc - Raw JSDoc block text.
 * @returns `true` when `@returns` carries a non-empty description.
 */
function hasReturnsTag(rawDoc: string): boolean {
  return /@returns\s+\S+/.test(rawDoc);
}

/**
 * Determines whether a callable's declared return type requires a `@returns` tag.
 *
 * @param returnType - Explicit TypeScript return `TypeNode` if present.
 * @returns `true` unless the return type is `void`, `never`, or `Promise<void>`.
 */
function requiresReturnsDoc(returnType: ts.TypeNode | undefined): boolean {
  if (returnType === undefined) {
    return false;
  }
  if (
    returnType.kind === ts.SyntaxKind.VoidKeyword ||
    returnType.kind === ts.SyntaxKind.NeverKeyword
  ) {
    return false;
  }
  if (ts.isTypeReferenceNode(returnType) && ts.isIdentifier(returnType.typeName)) {
    if (returnType.typeName.text === "Promise" && returnType.typeArguments !== undefined) {
      const firstArg = returnType.typeArguments[0];
      if (firstArg?.kind === ts.SyntaxKind.VoidKeyword) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Audits a set of TypeScript, HTML, and CSS files for 100% SPDX and TSDoc coverage.
 *
 * @param rootDir - Workspace root directory used to relativize violation paths.
 * @param tsFiles - Absolute paths to TypeScript files whose ASTs must be 100% documented.
 * @param headerOnlyFiles - Absolute paths to HTML/CSS/test files checked for line-1 SPDX headers.
 * @returns Computed {@link DocCoverageSummary}.
 */
export function auditDocCoverage(
  rootDir: string,
  tsFiles: readonly string[],
  headerOnlyFiles: readonly string[],
): DocCoverageSummary {
  let totalItems = 0;
  let documentedItems = 0;
  const violations: DocViolation[] = [];

  const recordCheck = (ok: boolean, file: string, line: number, message: string): void => {
    totalItems += 1;
    if (ok) {
      documentedItems += 1;
    } else {
      violations.push({
        file: path.relative(rootDir, file).split(path.sep).join("/"),
        line,
        message,
      });
    }
  };

  for (const file of [...tsFiles, ...headerOnlyFiles]) {
    const content = fs.readFileSync(file, "utf8");
    const firstLine = content.split("\n")[0] ?? "";
    recordCheck(
      firstLine.includes(REQUIRED_SPDX_TOKEN),
      file,
      1,
      `Missing line-1 '${REQUIRED_SPDX_TOKEN}' header`,
    );
  }

  const program = ts.createProgram([...tsFiles], {
    target: ts.ScriptTarget.ES2024,
    module: ts.ModuleKind.ESNext,
    strict: true,
  });

  for (const filePath of tsFiles) {
    const sourceFile = program.getSourceFile(filePath);
    if (sourceFile === undefined) {
      continue;
    }
    const fullText = sourceFile.getFullText();
    const hasModuleDoc = /\/\*\*[\s\S]*?@module\s+\S+[\s\S]*?\*\//.test(fullText);
    recordCheck(hasModuleDoc, filePath, 1, "Missing file-level TSDoc block with `@module` tag");

    const auditCallableSignature = (
      node:
        | ts.FunctionDeclaration
        | ts.MethodDeclaration
        | ts.MethodSignature
        | ts.ConstructorDeclaration,
      label: string,
      docSourceNode: ts.Node,
    ): void => {
      const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
      const docText = getAttachedJsDocText(docSourceNode, sourceFile);
      recordCheck(hasNonEmptySummary(docText), filePath, line, `Missing TSDoc summary on ${label}`);

      for (const param of node.parameters) {
        if (ts.isIdentifier(param.name)) {
          const pName = param.name.text;
          recordCheck(
            hasParamTag(docText, pName),
            filePath,
            line,
            `Missing '@param ${pName}' TSDoc tag on ${label}`,
          );
        }
      }

      if (!ts.isConstructorDeclaration(node) && requiresReturnsDoc(node.type)) {
        recordCheck(
          hasReturnsTag(docText),
          filePath,
          line,
          `Missing '@returns' TSDoc tag on ${label}`,
        );
      }
    };

    const visit = (node: ts.Node): void => {
      const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;

      if (
        ts.isClassDeclaration(node) ||
        ts.isInterfaceDeclaration(node) ||
        ts.isTypeAliasDeclaration(node) ||
        ts.isEnumDeclaration(node)
      ) {
        const name = node.name?.text ?? "<anonymous>";
        const docText = getAttachedJsDocText(node, sourceFile);
        recordCheck(
          hasNonEmptySummary(docText),
          filePath,
          line,
          `Missing TSDoc summary on type declaration '${name}'`,
        );
      } else if (ts.isEnumMember(node)) {
        const name = node.name.getText(sourceFile);
        const docText = getAttachedJsDocText(node, sourceFile);
        recordCheck(
          hasNonEmptySummary(docText),
          filePath,
          line,
          `Missing TSDoc summary on enum member '${name}'`,
        );
      } else if (ts.isPropertyDeclaration(node) || ts.isPropertySignature(node)) {
        const name = node.name.getText(sourceFile);
        const docText = getAttachedJsDocText(node, sourceFile);
        recordCheck(
          hasNonEmptySummary(docText),
          filePath,
          line,
          `Missing TSDoc summary on property '${name}'`,
        );
      } else if (ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node)) {
        const name = node.name.getText(sourceFile);
        const docText = getAttachedJsDocText(node, sourceFile);
        recordCheck(
          hasNonEmptySummary(docText),
          filePath,
          line,
          `Missing TSDoc summary on accessor '${name}'`,
        );
      } else if (ts.isFunctionDeclaration(node)) {
        const name = node.name?.text ?? "<anonymous>";
        auditCallableSignature(node, `function '${name}'`, node);
      } else if (ts.isMethodDeclaration(node) || ts.isMethodSignature(node)) {
        const name = node.name.getText(sourceFile);
        auditCallableSignature(node, `method '${name}'`, node);
      } else if (ts.isConstructorDeclaration(node)) {
        auditCallableSignature(node, "constructor", node);
      } else if (ts.isVariableStatement(node) && node.parent === sourceFile) {
        const firstDecl = node.declarationList.declarations[0];
        const name = firstDecl !== undefined ? firstDecl.name.getText(sourceFile) : "<const>";
        const docText = getAttachedJsDocText(node, sourceFile);
        recordCheck(
          hasNonEmptySummary(docText),
          filePath,
          line,
          `Missing TSDoc summary on top-level constant '${name}'`,
        );
      }

      if (
        !ts.isFunctionDeclaration(node) &&
        !ts.isMethodDeclaration(node) &&
        !ts.isConstructorDeclaration(node) &&
        !ts.isArrowFunction(node) &&
        !ts.isFunctionExpression(node)
      ) {
        ts.forEachChild(node, visit);
      }
    };

    ts.forEachChild(sourceFile, visit);
  }

  const percentage =
    totalItems === 0 ? 100 : Math.floor((documentedItems / totalItems) * 10000) / 100;
  return {
    totalItems,
    documentedItems,
    percentage,
    violations,
  };
}

/**
 * Runs the workspace documentation audit and writes `coverage/doc-coverage-summary.json`.
 *
 * @param rootDir - Workspace root directory.
 * @returns Exit status code (`0` when 100% documented, `1` on any violation).
 */
export function runCliDocAudit(rootDir: string): number {
  const tsFiles = [
    ...collectFilesWithExtensions(path.join(rootDir, "src"), [".ts"]),
    ...collectFilesWithExtensions(path.join(rootDir, "scripts"), [".ts"]),
    path.join(rootDir, "vite.config.ts"),
    path.join(rootDir, "eslint.config.ts"),
  ].filter((f) => fs.existsSync(f));

  const headerOnlyFiles = [
    ...collectFilesWithExtensions(path.join(rootDir, "src"), [".css"]),
    ...collectFilesWithExtensions(path.join(rootDir, "tests"), [".ts"]),
    path.join(rootDir, "index.html"),
  ].filter((f) => fs.existsSync(f));

  const summary = auditDocCoverage(rootDir, tsFiles, headerOnlyFiles);
  const covDir = path.join(rootDir, "coverage");
  fs.mkdirSync(covDir, { recursive: true });
  fs.writeFileSync(
    path.join(covDir, "doc-coverage-summary.json"),
    `${JSON.stringify(summary, null, 2)}\n`,
    "utf8",
  );

  if (summary.violations.length > 0) {
    for (const v of summary.violations) {
      process.stderr.write(`[doc-coverage] ${v.file}:${v.line}: ${v.message}\n`);
    }
    process.stderr.write(
      `[doc-coverage] FAILED: ${summary.documentedItems}/${summary.totalItems} (${summary.percentage}%)\n`,
    );
    return 1;
  }

  process.stdout.write(
    `[doc-coverage] OK: ${summary.documentedItems}/${summary.totalItems} items documented (100.00%)\n`,
  );
  return 0;
}

const entryArg = process.argv[1];
if (entryArg !== undefined && import.meta.url === pathToFileURL(entryArg).href) {
  process.exitCode = runCliDocAudit(process.cwd());
}
