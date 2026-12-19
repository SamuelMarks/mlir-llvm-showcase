// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Updates the `% doc coverage` and `% test coverage` shields in `README.md`
 * from `coverage/doc-coverage-summary.json` and `coverage/coverage-summary.json`.
 *
 * @module scripts/update-readme-shields
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Selects the shields.io badge color for a given coverage percentage (`0`..`100`).
 *
 * @param pct - Coverage percentage between `0` and `100`.
 * @returns Shields.io color token (`"brightgreen"`, `"yellow"`, or `"red"`).
 */
export function selectShieldColor(pct: number): string {
  if (pct >= 100) {
    return "brightgreen";
  }
  if (pct >= 90) {
    return "yellow";
  }
  return "red";
}

/**
 * Formats updated `README.md` markdown content with fresh doc and test coverage badges.
 *
 * @param readmeText - Original `README.md` text.
 * @param docPct - Documentation coverage percentage (`0`..`100`).
 * @param testPct - Minimum of function, line, branch, and statement test coverage (`0`..`100`).
 * @returns Updated `README.md` text.
 */
export function renderUpdatedReadmeShields(
  readmeText: string,
  docPct: number,
  testPct: number,
): string {
  const docLabel = Number.isInteger(docPct) ? `${docPct}` : docPct.toFixed(2);
  const testLabel = Number.isInteger(testPct) ? `${testPct}` : testPct.toFixed(2);
  const docShield = `![doc coverage](https://img.shields.io/badge/doc_coverage-${docLabel}%25-${selectShieldColor(docPct)})`;
  const testShield = `![test coverage](https://img.shields.io/badge/test_coverage-${testLabel}%25-${selectShieldColor(testPct)})`;

  return readmeText
    .replace(/!\[doc coverage\]\(https:\/\/img\.shields\.io\/badge\/doc_coverage-[^)]+\)/, docShield)
    .replace(
      /!\[test coverage\]\(https:\/\/img\.shields\.io\/badge\/test_coverage-[^)]+\)/,
      testShield,
    );
}

/**
 * Checks whether an unknown value is a plain key-value object.
 *
 * @param val - Arbitrary unknown value.
 * @returns `true` if `val` is a non-null plain object.
 */
function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

/**
 * Extracts a numeric `pct` property from a nested Istanbul metric object.
 *
 * @param totalObj - Istanbul `total` summary object.
 * @param key - Metric key (`"lines"`, `"statements"`, `"functions"`, `"branches"`).
 * @returns Extracted numeric percentage, or `0` if absent.
 */
function extractMetricPct(totalObj: Record<string, unknown>, key: string): number {
  const bucket = totalObj[key];
  if (isRecord(bucket) && typeof bucket["pct"] === "number") {
    return bucket["pct"];
  }
  return 0;
}

/**
 * Reads coverage JSON summaries under `rootDir/coverage` and updates `rootDir/README.md`.
 *
 * @param rootDir - Workspace root directory.
 * @returns Exit status code (`0` on success, `1` if summary files are missing).
 */
export function runCliShieldUpdate(rootDir: string): number {
  const readmePath = path.join(rootDir, "README.md");
  const docSummaryPath = path.join(rootDir, "coverage", "doc-coverage-summary.json");
  const testSummaryPath = path.join(rootDir, "coverage", "coverage-summary.json");

  if (!fs.existsSync(readmePath) || !fs.existsSync(docSummaryPath) || !fs.existsSync(testSummaryPath)) {
    process.stderr.write("[shields] Missing README.md or coverage summary JSON files\n");
    return 1;
  }

  const rawDoc: unknown = JSON.parse(fs.readFileSync(docSummaryPath, "utf8"));
  const docPct = isRecord(rawDoc) && typeof rawDoc["percentage"] === "number" ? rawDoc["percentage"] : 0;

  const rawTest: unknown = JSON.parse(fs.readFileSync(testSummaryPath, "utf8"));
  let testPct = 0;
  if (isRecord(rawTest) && isRecord(rawTest["total"])) {
    const total = rawTest["total"];
    testPct = Math.min(
      extractMetricPct(total, "lines"),
      extractMetricPct(total, "statements"),
      extractMetricPct(total, "functions"),
      extractMetricPct(total, "branches"),
    );
  }

  const original = fs.readFileSync(readmePath, "utf8");
  const updated = renderUpdatedReadmeShields(original, docPct, testPct);
  fs.writeFileSync(readmePath, updated, "utf8");
  process.stdout.write(`[shields] Updated README.md shields (doc=${docPct}%, test=${testPct}%)\n`);
  return 0;
}

const entryArg = process.argv[1];
if (entryArg !== undefined && import.meta.url === pathToFileURL(entryArg).href) {
  process.exitCode = runCliShieldUpdate(process.cwd());
}
