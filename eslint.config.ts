// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Maximum-strictness flat ESLint configuration for Passglass.
 *
 * Enforces `typescript-eslint` `strictTypeChecked` and `stylisticTypeChecked`,
 * forbids non-null `!` unwrap assertions, `any`, `as` type casts, floating promises,
 * non-exhaustive `switch` statements, and `.innerHTML` / `.outerHTML` DOM sinks.
 *
 * @module eslint.config
 */

import eslint from "@eslint/js";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

/**
 * Flat ESLint configuration array covering all TypeScript sources, scripts, configs, and tests.
 */
export default defineConfig(
  {
    ignores: ["dist/**", "coverage/**", "node_modules/**"],
  },
  eslint.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    linterOptions: {
      reportUnusedDisableDirectives: "error",
    },
    rules: {
      "@typescript-eslint/no-non-null-assertion": "error",
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/consistent-type-assertions": [
        "error",
        {
          assertionStyle: "never",
        },
      ],
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/explicit-function-return-type": [
        "error",
        {
          allowExpressions: true,
          allowTypedFunctionExpressions: true,
        },
      ],
      "@typescript-eslint/consistent-type-imports": [
        "error",
        {
          prefer: "type-imports",
        },
      ],
      "@typescript-eslint/restrict-template-expressions": [
        "error",
        {
          allowNumber: true,
          allowBoolean: true,
        },
      ],
      "no-restricted-properties": [
        "error",
        {
          property: "innerHTML",
          message: "Use safe DOM element construction (createElement / textContent) instead of innerHTML.",
        },
        {
          property: "outerHTML",
          message: "Use safe DOM element construction instead of outerHTML.",
        },
      ],
    },
  },
);
