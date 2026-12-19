// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Dedicated Web Worker entrypoint script bundled by Vite 8 (`worker.format = "es"`).
 *
 * Exports {@link initializeWorkerGlobalIfDedicated} and invokes it against `globalThis`
 * with a streaming {@link WasmModuleLoader} so Dedicated Web Workers automatically
 * load `public/wasm/{coblang_wasm,rook_wasm,olang_frontend_wasm}.wasm` in browsers
 * while unit tests exercise 100% of branches in Node/JSDOM.
 *
 * @module src/worker/compiler.worker
 */

import type { WorkerRequestMessage, WorkerResponseMessage } from "./protocol.ts";
import {
  bindCompilerWorkerScope,
  CompilerWorkerRouter,
  type WorkerGlobalEndpoint,
} from "./router.ts";
import { StandaloneCompilerBackend } from "./standalone-backend.ts";
import { WasmModuleLoader } from "./wasm-loader.ts";

/**
 * Checks whether `candidate` exposes a Dedicated Web Worker global scope (`postMessage` without `document`).
 *
 * @param candidate - Global object (`globalThis`) to inspect.
 * @returns `true` if `candidate` behaves as a Dedicated Web Worker global scope.
 */
export function isDedicatedWorkerGlobal(candidate: object): candidate is WorkerGlobalEndpoint {
  return (
    "postMessage" in candidate &&
    typeof candidate.postMessage === "function" &&
    !("document" in candidate)
  );
}

/**
 * Initializes the Passglass worker RPC router on `targetGlobal` when running inside a Dedicated Worker.
 *
 * @param targetGlobal - Global scope object (`globalThis` by default).
 * @param loader - Optional custom `WasmModuleLoader` (defaults to `./wasm/manifest.json` loader).
 * @returns `true` when worker bindings were installed, `false` when running on a main/DOM thread.
 */
export function initializeWorkerGlobalIfDedicated(
  targetGlobal: object = globalThis,
  loader: WasmModuleLoader = new WasmModuleLoader({ manifestUrl: "./wasm/manifest.json" }),
): boolean {
  if (isDedicatedWorkerGlobal(targetGlobal)) {
    const endpoint: WorkerGlobalEndpoint = {
      onmessage: null,
      postMessage: (msg: WorkerResponseMessage): void => {
        targetGlobal.postMessage(msg);
      },
    };
    const router = new CompilerWorkerRouter(new StandaloneCompilerBackend(), loader);
    bindCompilerWorkerScope(endpoint, router);
    targetGlobal.onmessage = (event: MessageEvent<WorkerRequestMessage>): void => {
      endpoint.onmessage?.(event);
    };
    return true;
  }
  return false;
}

initializeWorkerGlobalIfDedicated(globalThis);
