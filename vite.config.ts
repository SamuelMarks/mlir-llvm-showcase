// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Vite 8 (Rolldown + Oxc) bundler and Vitest 100% coverage configuration for Passglass.
 *
 * @module vite.config
 */

import { defineConfig } from "vitest/config";

/**
 * Exported Vite 8 and Vitest configuration enforcing ES2024 output, ES module Web Workers,
 * and 100% line, function, branch, and statement coverage across `src/`.
 */
export default defineConfig({
  base: "./",
  assetsInclude: ["**/*.wasm"],
  worker: {
    format: "es",
  },
  build: {
    target: "es2024",
    sourcemap: true,
    rolldownOptions: {
      output: {
        entryFileNames: "assets/[name]-[hash].js",
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
  test: {
    environment: "jsdom",
    include: ["tests/**/*.test.ts"],
    coverage: {
      provider: "istanbul",
      include: ["src/**/*.ts"],
      exclude: [],
      reporter: ["text", "json-summary", "html"],
      thresholds: {
        lines: 100,
        functions: 100,
        branches: 100,
        statements: 100,
      },
    },
  },
});
