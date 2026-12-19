// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Browser entrypoint bootstrapping Passglass onto `window.document`.
 *
 * @module src/main
 */

import { createDefaultWorkerFactory } from "./worker/client.ts";
import { mountPassglassApp, type PassglassAppHandle } from "./ui/app.ts";

/**
 * Bootstraps Passglass onto `doc` and `win` using the runtime's default Web Worker factory.
 *
 * @param doc - Target DOM `Document`.
 * @param win - Target browser `Window`.
 * @returns Mounted {@link PassglassAppHandle}, or `null` if the host DOM lacks `#workspace-grid`.
 */
export function bootstrapBrowserApp(
  doc: Document = document,
  win: Window = window,
): PassglassAppHandle | null {
  return mountPassglassApp(doc, win, {
    workerFactory: createDefaultWorkerFactory(),
  });
}

bootstrapBrowserApp();
