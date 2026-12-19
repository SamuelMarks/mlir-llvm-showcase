// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Repository hygiene and hard-policy gate for Passglass.
 *
 * Enforces zero `git push` commands in scripts/configs, zero `mise`/`fnm` files or
 * invocations, zero runtime npm dependencies, zero `.innerHTML`/`.outerHTML` sinks
 * in `src/`, and zero skipped or `todo` tests in `tests/`.
 *
 * @module scripts/check-hygiene
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { collectFilesWithExtensions } from "./check-doc-coverage.ts";

/** Structured policy violation reported by {@link auditRepositoryHygiene}. */
export interface HygieneViolation {
  /** Workspace-relative file path. */
  readonly file: string;
  /** Policy rule identifier. */
  readonly rule: string;
  /** Human-readable violation description. */
  readonly message: string;
}

/** Forbidden Node version-manager configuration filenames (Node is handled by `libscript`). */
const FORBIDDEN_VERSION_FILES: readonly string[] = [
  ".nvmrc",
  ".node-version",
  "mise.toml",
  ".mise.toml",
  ".tool-versions",
];

/**
 * Checks whether an unknown parsed JSON value is a non-array object record.
 *
 * @param val - Arbitrary unknown value.
 * @returns `true` if `val` is a plain object record.
 */
function isObjectRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

/**
 * Audits `rootDir` against all non-negotiable Passglass repository hygiene rules.
 *
 * @param rootDir - Workspace root directory to scan.
 * @returns Array of discovered {@link HygieneViolation} records (empty when clean).
 */
export function auditRepositoryHygiene(rootDir: string): readonly HygieneViolation[] {
  const violations: HygieneViolation[] = [];
  const selfRelPath = "scripts/check-hygiene.ts";

  for (const forbidden of FORBIDDEN_VERSION_FILES) {
    if (fs.existsSync(path.join(rootDir, forbidden))) {
      violations.push({
        file: forbidden,
        rule: "no-mise-or-fnm",
        message: `Forbidden Node version manager file '${forbidden}' found; Node is managed by libscript.`,
      });
    }
  }

  const pkgPath = path.join(rootDir, "package.json");
  if (fs.existsSync(pkgPath)) {
    const rawPkg: unknown = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    if (isObjectRecord(rawPkg)) {
      const deps = rawPkg["dependencies"];
      if (isObjectRecord(deps) && Object.keys(deps).length > 0) {
        violations.push({
          file: "package.json",
          rule: "zero-runtime-dependencies",
          message: `Passglass must have zero runtime dependencies; found: ${Object.keys(deps).join(", ")}`,
        });
      }
    }
  }

  const automationFiles = [
    ...collectFilesWithExtensions(path.join(rootDir, "scripts"), [".ts", ".sh"]),
    path.join(rootDir, "package.json"),
    path.join(rootDir, ".pre-commit-config.yaml"),
    path.join(rootDir, "Makefile"),
    path.join(rootDir, "make.bat"),
  ].filter((f) => fs.existsSync(f));

  const gitPushRegex = new RegExp("\\bgit\\s+" + "push\\b");
  const versionMgrRegex = new RegExp("\\b(" + "mise|fnm)\\s+(use|install|exec|env)\\b");

  for (const file of automationFiles) {
    const rel = path.relative(rootDir, file).split(path.sep).join("/");
    if (rel === selfRelPath) {
      continue;
    }
    const content = fs.readFileSync(file, "utf8");
    if (gitPushRegex.test(content)) {
      violations.push({
        file: rel,
        rule: "never-git-push",
        message: "Forbidden remote push command detected in automation/config file.",
      });
    }
    if (versionMgrRegex.test(content)) {
      violations.push({
        file: rel,
        rule: "no-mise-or-fnm",
        message: "Forbidden mise/fnm invocation detected; rely on libscript Node environment.",
      });
    }
  }

  const srcFiles = collectFilesWithExtensions(path.join(rootDir, "src"), [".ts"]);
  const unsafeHtmlRegex = new RegExp("\\.(" + "innerHTML|outerHTML)\\b");
  for (const file of srcFiles) {
    const rel = path.relative(rootDir, file).split(path.sep).join("/");
    const content = fs.readFileSync(file, "utf8");
    if (unsafeHtmlRegex.test(content)) {
      violations.push({
        file: rel,
        rule: "no-inner-html",
        message: "Forbidden innerHTML/outerHTML usage in src/; construct DOM nodes safely.",
      });
    }
  }

  const testFiles = collectFilesWithExtensions(path.join(rootDir, "tests"), [".ts"]);
  const skipTodoRegex = new RegExp("\\b(it|test|describe)\\.(skip|todo)\\b");
  for (const file of testFiles) {
    const rel = path.relative(rootDir, file).split(path.sep).join("/");
    const content = fs.readFileSync(file, "utf8");
    if (skipTodoRegex.test(content)) {
      violations.push({
        file: rel,
        rule: "zero-skip-tests",
        message: "Skipped or todo tests are forbidden under the 0-SKIP mandate.",
      });
    }
  }

  const allTsFiles = [
    ...srcFiles,
    ...testFiles,
    ...collectFilesWithExtensions(path.join(rootDir, "scripts"), [".ts"]),
  ];
  const suppressRegex = new RegExp("(?:eslint-" + "disable|@ts-" + "ignore|@ts-" + "expect-error)");
  for (const file of allTsFiles) {
    const rel = path.relative(rootDir, file).split(path.sep).join("/");
    if (rel === selfRelPath) {
      continue;
    }
    const content = fs.readFileSync(file, "utf8");
    if (suppressRegex.test(content)) {
      violations.push({
        file: rel,
        rule: "no-lint-suppressions",
        message: "Lint or TypeScript suppression directives are forbidden.",
      });
    }
  }

  return violations;
}

/**
 * CLI entrypoint executing {@link auditRepositoryHygiene} on `rootDir`.
 *
 * @param rootDir - Workspace root directory.
 * @returns Process exit code (`0` when clean, `1` when violations exist).
 */
export function runCliHygieneAudit(rootDir: string): number {
  const violations = auditRepositoryHygiene(rootDir);
  if (violations.length > 0) {
    for (const v of violations) {
      process.stderr.write(`[hygiene:${v.rule}] ${v.file}: ${v.message}\n`);
    }
    return 1;
  }
  process.stdout.write("[hygiene] OK: all repository hygiene & zero-framework rules passed\n");
  return 0;
}

const entryArg = process.argv[1];
if (entryArg !== undefined && import.meta.url === pathToFileURL(entryArg).href) {
  process.exitCode = runCliHygieneAudit(process.cwd());
}
