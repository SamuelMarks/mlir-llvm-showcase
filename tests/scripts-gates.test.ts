// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Unit tests for the AST 100% TSDoc auditor (`scripts/check-doc-coverage.ts`),
 * repository hygiene gate (`scripts/check-hygiene.ts`), and README shield updater
 * (`scripts/update-readme-shields.ts`).
 *
 * @module tests/scripts-gates.test
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { auditDocCoverage, runCliDocAudit } from "../scripts/check-doc-coverage.ts";
import { auditRepositoryHygiene, runCliHygieneAudit } from "../scripts/check-hygiene.ts";
import {
  renderUpdatedReadmeShields,
  runCliShieldUpdate,
  selectShieldColor,
} from "../scripts/update-readme-shields.ts";

describe("Quality gate scripts (100% TSDoc, Hygiene, and README shields)", () => {
  it("audits current workspace at 100% TSDoc coverage and catches undocumented fixtures", () => {
    expect(runCliDocAudit(process.cwd())).toBe(0);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "passglass-doc-test-"));
    try {
      const badTs = path.join(tmpDir, "bad.ts");
      fs.writeFileSync(badTs, "export function undocumented(x: number): number { return x; }\n");
      const summary = auditDocCoverage(tmpDir, [badTs], []);
      expect(summary.violations.length).toBeGreaterThanOrEqual(4);
      expect(summary.percentage).toBeLessThan(100);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("verifies repository hygiene on current workspace and catches forbidden patterns in fixtures", () => {
    expect(runCliHygieneAudit(process.cwd())).toBe(0);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "passglass-hygiene-test-"));
    try {
      fs.writeFileSync(path.join(tmpDir, ".nvmrc"), "22\n");
      fs.writeFileSync(
        path.join(tmpDir, "package.json"),
        JSON.stringify({ dependencies: { react: "19.0.0" } }),
      );
      fs.mkdirSync(path.join(tmpDir, "scripts"));
      fs.writeFileSync(path.join(tmpDir, "scripts", "deploy.sh"), "git " + "push origin main\n");
      fs.mkdirSync(path.join(tmpDir, "src"));
      fs.writeFileSync(path.join(tmpDir, "src", "bad.ts"), 'el["inner" + "HTML"] = ""; el.inner' + 'HTML = "";\n');

      const violations = auditRepositoryHygiene(tmpDir);
      expect(violations.some((v) => v.rule === "no-mise-or-fnm")).toBe(true);
      expect(violations.some((v) => v.rule === "zero-runtime-dependencies")).toBe(true);
      expect(violations.some((v) => v.rule === "never-git-push")).toBe(true);
      expect(violations.some((v) => v.rule === "no-inner-html")).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("updates README coverage shields accurately across coverage tiers", () => {
    expect(selectShieldColor(100)).toBe("brightgreen");
    expect(selectShieldColor(95)).toBe("yellow");
    expect(selectShieldColor(80)).toBe("red");

    const sampleReadme = [
      "![doc coverage](https://img.shields.io/badge/doc_coverage-0%25-red)",
      "![test coverage](https://img.shields.io/badge/test_coverage-0%25-red)",
    ].join("\n");
    const rendered = renderUpdatedReadmeShields(sampleReadme, 100, 98.5);
    expect(rendered).toContain("doc_coverage-100%25-brightgreen");
    expect(rendered).toContain("test_coverage-98.50%25-yellow");

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "passglass-shields-test-"));
    try {
      expect(runCliShieldUpdate(tmpDir)).toBe(1);
      fs.writeFileSync(path.join(tmpDir, "README.md"), sampleReadme);
      fs.mkdirSync(path.join(tmpDir, "coverage"));
      fs.writeFileSync(
        path.join(tmpDir, "coverage", "doc-coverage-summary.json"),
        JSON.stringify({ percentage: 100 }),
      );
      fs.writeFileSync(
        path.join(tmpDir, "coverage", "coverage-summary.json"),
        JSON.stringify({
          total: {
            lines: { pct: 100 },
            statements: { pct: 100 },
            functions: { pct: 100 },
            branches: { pct: 100 },
          },
        }),
      );
      expect(runCliShieldUpdate(tmpDir)).toBe(0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
