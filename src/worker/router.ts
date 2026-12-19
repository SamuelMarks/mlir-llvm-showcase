// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Per-language worker router and dedicated Web Worker message loop binding
 * `WasmLinearMemoryBridge` instances (stream-loaded via `WasmModuleLoader` or
 * pre-registered) with `StandaloneCompilerBackend` fallback.
 *
 * @module src/worker/router
 */

import { ALL_LANGUAGES, type LanguageId } from "../domain.ts";
import type {
  CompilerBackendPort,
  WorkerRequestMessage,
  WorkerResponseMessage,
} from "./protocol.ts";
import { StandaloneCompilerBackend } from "./standalone-backend.ts";
import { MAX_GUEST_LINEAR_MEMORY_BYTES, WasmLinearMemoryBridge } from "./wasm-bridge.ts";
import { formatBackendReadinessBadge, type WasmModuleLoader } from "./wasm-loader.ts";

/** Minimal structural contract for a `DedicatedWorkerGlobalScope` message endpoint. */
export interface WorkerGlobalEndpoint {
  /** Inbound message handler assigned by `bindCompilerWorkerScope`. */
  onmessage: ((event: MessageEvent<WorkerRequestMessage>) => void) | null;
  /**
   * Sends a response message back to the main UI thread.
   *
   * @param message - Correlated worker RPC response envelope.
   */
  postMessage(message: WorkerResponseMessage): void;
}

/**
 * Multiplexes `compile`, `run`, and `debug` worker RPC messages across registered
 * or stream-loaded language WASM backends and the standalone deterministic fallback engine.
 */
export class CompilerWorkerRouter {
  /** Default standalone deterministic compiler and debugger backend. */
  private readonly fallbackBackend: CompilerBackendPort;

  /** Optional streaming `WasmModuleLoader` used for lazy per-language `.wasm` loading. */
  private readonly wasmLoader: WasmModuleLoader | null;

  /** Guest linear-memory byte threshold forwarded to auto-loaded `WasmLinearMemoryBridge` instances. */
  private readonly maxLinearMemoryBytes: number;

  /** Active live WebAssembly backends keyed by compiler language. */
  private readonly wasmBackends = new Map<LanguageId, CompilerBackendPort>();

  /** Languages for which lazy `wasmLoader` instantiation has already been attempted. */
  private readonly attemptedAutoload = new Set<LanguageId>();

  /**
   * Constructs a router with an optional custom fallback backend and optional `WasmModuleLoader`.
   *
   * @param fallbackBackend - Fallback {@link CompilerBackendPort} (defaults to {@link StandaloneCompilerBackend}).
   * @param wasmLoader - Optional {@link WasmModuleLoader} for streaming `public/wasm/*.wasm` modules.
   * @param maxLinearMemoryBytes - Guest linear-memory cap before instance recycling (`128 MiB` default).
   */
  public constructor(
    fallbackBackend: CompilerBackendPort = new StandaloneCompilerBackend(),
    wasmLoader: WasmModuleLoader | null = null,
    maxLinearMemoryBytes: number = MAX_GUEST_LINEAR_MEMORY_BYTES,
  ) {
    this.fallbackBackend = fallbackBackend;
    this.wasmLoader = wasmLoader;
    this.maxLinearMemoryBytes = maxLinearMemoryBytes;
  }

  /**
   * Registers a live WebAssembly backend for `language`.
   *
   * @param language - Compiler language identifier.
   * @param backend - Verified {@link CompilerBackendPort} wrapping the language's `.wasm` module.
   */
  public registerLanguageBackend(language: LanguageId, backend: CompilerBackendPort): void {
    this.wasmBackends.set(language, backend);
  }

  /**
   * Preloads all three compiler WASM modules (`coblang`, `rook`, `olang`) when a `wasmLoader` is configured.
   *
   * @returns Count of languages successfully backed by live WebAssembly (`0..3`).
   */
  public async preloadAllLanguages(): Promise<number> {
    for (const lang of ALL_LANGUAGES) {
      await this.resolveBackendForLanguage(lang);
    }
    return this.wasmBackends.size;
  }

  /**
   * Returns the toolbar readiness badge (`"100% Live WASM"`, `"Live WASM"`, or `"Standalone Preview"`)
   * for `activeLanguage`.
   *
   * @param activeLanguage - Currently active compiler language.
   * @returns Human-readable readiness badge text.
   */
  public getBackendReadinessLabel(activeLanguage: LanguageId): string {
    const liveSet = new Set<LanguageId>(this.wasmBackends.keys());
    return formatBackendReadinessBadge(liveSet, activeLanguage);
  }

  /**
   * Dispatches a single {@link WorkerRequestMessage} and returns the correlated {@link WorkerResponseMessage}.
   *
   * @param message - Inbound worker RPC message.
   * @returns Correlated worker response envelope.
   */
  public async handleMessage(message: WorkerRequestMessage): Promise<WorkerResponseMessage> {
    const activeBackend = await this.resolveBackendForLanguage(message.payload.language);

    switch (message.type) {
      case "compile": {
        const result = await activeBackend.compile(message.payload);
        return { requestId: message.requestId, type: "compile", result };
      }
      case "run": {
        const result = await activeBackend.run(message.payload);
        return { requestId: message.requestId, type: "run", result };
      }
      case "debug": {
        const result = await activeBackend.debugCommand(message.payload);
        return { requestId: message.requestId, type: "debug", result };
      }
    }
  }

  /**
   * Resolves the active {@link CompilerBackendPort} for `language`, lazily instantiating via
   * `this.wasmLoader` on first access when configured.
   *
   * @param language - Requested compiler language.
   * @returns Live WASM backend when available, or `this.fallbackBackend`.
   */
  private async resolveBackendForLanguage(language: LanguageId): Promise<CompilerBackendPort> {
    const existing = this.wasmBackends.get(language);
    if (existing !== undefined) {
      return existing;
    }

    if (this.wasmLoader !== null && !this.attemptedAutoload.has(language)) {
      this.attemptedAutoload.add(language);
      const loader = this.wasmLoader;
      const exportsRes = await loader.instantiateLanguageExports(language);
      if (exportsRes.ok) {
        const bridge = new WasmLinearMemoryBridge(language, exportsRes.value, {
          maxLinearMemoryBytes: this.maxLinearMemoryBytes,
          reinstantiateFn: () => loader.instantiateLanguageExports(language),
        });
        this.wasmBackends.set(language, bridge);
        return bridge;
      }
    }

    return this.fallbackBackend;
  }
}

/**
 * Attaches a {@link CompilerWorkerRouter} to a Web Worker global scope.
 *
 * @param scope - Worker global message endpoint (`self` inside a Web Worker).
 * @param router - Router instance handling compilation, execution, and debug RPCs.
 */
export function bindCompilerWorkerScope(
  scope: WorkerGlobalEndpoint,
  router: CompilerWorkerRouter = new CompilerWorkerRouter(),
): void {
  scope.onmessage = (event: MessageEvent<WorkerRequestMessage>): void => {
    void router.handleMessage(event.data).then((response) => {
      scope.postMessage(response);
    });
  };
}
