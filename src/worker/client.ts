// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Main-thread Web Worker RPC client with request correlation, watchdog timeouts,
 * automatic wedged-worker termination/respawn, and in-process fallback support.
 *
 * @module src/worker/client
 */

import type { CompileArtifact, DebugSnapshot, ExecutionResult, LanguageId } from "../domain.ts";
import { err, type PassglassError, type Result } from "../errors.ts";
import type {
  CompileRequest,
  DebugCommandRequest,
  RunRequest,
  WorkerRequestMessage,
  WorkerResponseMessage,
} from "./protocol.ts";
import { CompilerWorkerRouter } from "./router.ts";

/** Default watchdog timeout (`5,000` ms) before terminating and respawning a wedged worker. */
export const DEFAULT_WORKER_TIMEOUT_MS = 5000;

/** Minimal structural interface satisfied by native `Worker` and deterministic test doubles. */
export interface WorkerTransport {
  /** Inbound response handler registered by `CompilerWorkerClient`. */
  onmessage: ((event: MessageEvent<WorkerResponseMessage>) => void) | null;
  /** Unhandled worker error handler registered by `CompilerWorkerClient`. */
  onerror: ((event: ErrorEvent) => void) | null;
  /**
   * Sends a request envelope to the worker thread.
   *
   * @param message - Outbound worker RPC request envelope.
   */
  postMessage(message: WorkerRequestMessage): void;
  /** Immediately terminates the worker thread. */
  terminate(): void;
}

/** Factory function creating fresh {@link WorkerTransport} instances on startup and timeout recovery. */
export type WorkerTransportFactory = () => WorkerTransport;

/** Internal pending request entry awaiting a correlated `requestId` response. */
interface PendingRpcSlot {
  /** Target compiler language for timeout diagnostics. */
  readonly language: LanguageId;
  /** Timer handle cancelling the watchdog once a response arrives. */
  readonly timerId: ReturnType<typeof setTimeout>;
  /**
   * Promise resolver delivering either the worker response or a transport error.
   *
   * @param outcome - Correlated worker response or timeout/protocol error.
   */
  resolve(outcome: Result<WorkerResponseMessage>): void;
}

/**
 * Creates an in-process {@link WorkerTransport} backed directly by a {@link CompilerWorkerRouter}.
 *
 * Used automatically when browser `Worker` constructors are unavailable (e.g. JSDOM tests)
 * while exercising the exact same asynchronous `postMessage` serialization path.
 *
 * @param router - Router instance to host inside the virtual worker transport.
 * @returns Initialized {@link WorkerTransport}.
 */
export function createInProcessWorkerTransport(
  router: CompilerWorkerRouter = new CompilerWorkerRouter(),
): WorkerTransport {
  let terminated = false;
  const transport: WorkerTransport = {
    onmessage: null,
    onerror: null,
    postMessage(message: WorkerRequestMessage): void {
      if (terminated) {
        return;
      }
      void router.handleMessage(message).then((response) => {
        if (!terminated) {
          const evt = new MessageEvent<WorkerResponseMessage>("message", { data: response });
          transport.onmessage?.(evt);
        }
      });
    },
    terminate(): void {
      terminated = true;
    },
  };
  return transport;
}

/**
 * Creates the default browser {@link WorkerTransportFactory} spawning `compiler.worker.ts`
 * when `Worker` is defined, or falling back to {@link createInProcessWorkerTransport}.
 *
 * @returns {@link WorkerTransportFactory} suitable for the current runtime.
 */
export function createDefaultWorkerFactory(): WorkerTransportFactory {
  return (): WorkerTransport => {
    if (typeof Worker !== "undefined") {
      return new Worker(new URL("./compiler.worker.ts", import.meta.url), { type: "module" });
    }
    return createInProcessWorkerTransport();
  };
}

/**
 * Main-thread client managing asynchronous RPC calls to the off-main-thread compiler worker.
 */
export class CompilerWorkerClient {
  /** Factory invoked to spawn or respawn the underlying worker transport. */
  private readonly factory: WorkerTransportFactory;

  /** Per-request watchdog timeout in milliseconds. */
  private readonly timeoutMs: number;

  /** Active worker transport instance. */
  private worker: WorkerTransport;

  /** Monotonic request correlation counter. */
  private nextRequestId = 1;

  /** Map of in-flight RPC slots keyed by `requestId`. */
  private readonly pending = new Map<number, PendingRpcSlot>();

  /**
   * Constructs a `CompilerWorkerClient` and spawns its initial worker transport.
   *
   * @param factory - Worker transport factory (defaults to {@link createDefaultWorkerFactory}).
   * @param timeoutMs - Watchdog timeout in milliseconds (defaults to {@link DEFAULT_WORKER_TIMEOUT_MS}).
   */
  public constructor(
    factory: WorkerTransportFactory = createDefaultWorkerFactory(),
    timeoutMs: number = DEFAULT_WORKER_TIMEOUT_MS,
  ) {
    this.factory = factory;
    this.timeoutMs = timeoutMs;
    this.worker = this.spawnWorker();
  }

  /**
   * Sends a compilation request to the worker and resolves with the lowered {@link CompileArtifact}.
   *
   * @param payload - Compilation parameters.
   * @returns `Ok(CompileArtifact)` or `Err(PassglassError)`.
   */
  public async compile(payload: CompileRequest): Promise<Result<CompileArtifact>> {
    const requestId = this.allocateRequestId();
    const response = await this.dispatchRpc(payload.language, {
      requestId,
      type: "compile",
      payload,
    });
    if (!response.ok) {
      return response;
    }
    if (response.value.type !== "compile") {
      return err({ kind: "WorkerProtocolFault", detail: "Mismatched worker response tag for compile." });
    }
    return response.value.result;
  }

  /**
   * Sends an execution request to the worker and resolves with the captured {@link ExecutionResult}.
   *
   * @param payload - Execution parameters.
   * @returns `Ok(ExecutionResult)` or `Err(PassglassError)`.
   */
  public async run(payload: RunRequest): Promise<Result<ExecutionResult>> {
    const requestId = this.allocateRequestId();
    const response = await this.dispatchRpc(payload.language, {
      requestId,
      type: "run",
      payload,
    });
    if (!response.ok) {
      return response;
    }
    if (response.value.type !== "run") {
      return err({ kind: "WorkerProtocolFault", detail: "Mismatched worker response tag for run." });
    }
    return response.value.result;
  }

  /**
   * Sends an interactive debugger step command to the worker and resolves with {@link DebugSnapshot}.
   *
   * @param payload - Debug command parameters.
   * @returns `Ok(DebugSnapshot)` or `Err(PassglassError)`.
   */
  public async debugCommand(
    payload: DebugCommandRequest,
  ): Promise<Result<DebugSnapshot>> {
    const requestId = this.allocateRequestId();
    const response = await this.dispatchRpc(payload.language, {
      requestId,
      type: "debug",
      payload,
    });
    if (!response.ok) {
      return response;
    }
    if (response.value.type !== "debug") {
      return err({ kind: "WorkerProtocolFault", detail: "Mismatched worker response tag for debug." });
    }
    return response.value.result;
  }

  /**
   * Terminates the underlying worker and fails any remaining in-flight RPCs cleanly.
   */
  public dispose(): void {
    for (const [reqId, slot] of this.pending) {
      clearTimeout(slot.timerId);
      this.pending.delete(reqId);
    }
    this.worker.terminate();
  }

  /**
   * Allocates the next monotonic `requestId`.
   *
   * @returns Positive integer correlation ID.
   */
  private allocateRequestId(): number {
    const id = this.nextRequestId;
    this.nextRequestId += 1;
    return id;
  }

  /**
   * Spawns a fresh worker transport and wires `onmessage` and `onerror` handlers.
   *
   * @returns Configured {@link WorkerTransport}.
   */
  private spawnWorker(): WorkerTransport {
    const instance = this.factory();
    instance.onmessage = (event: MessageEvent<WorkerResponseMessage>): void => {
      const msg = event.data;
      const slot = this.pending.get(msg.requestId);
      if (slot === undefined) {
        return;
      }
      clearTimeout(slot.timerId);
      this.pending.delete(msg.requestId);
      slot.resolve({ ok: true, value: msg });
    };
    instance.onerror = (event: ErrorEvent): void => {
      const detail = event.message.length > 0 ? event.message : "Unhandled Web Worker runtime error.";
      this.failAllPendingAndRespawn({ kind: "WorkerProtocolFault", detail });
    };
    return instance;
  }

  /**
   * Dispatches `message` to the worker with a per-call watchdog timeout.
   *
   * @param language - Target compiler language for timeout reporting.
   * @param message - Outbound RPC request envelope.
   * @returns `Ok(WorkerResponseMessage)` or `Err(WorkerTimeout | WorkerProtocolFault)`.
   */
  private dispatchRpc(
    language: LanguageId,
    message: WorkerRequestMessage,
  ): Promise<Result<WorkerResponseMessage>> {
    return new Promise<Result<WorkerResponseMessage>>((resolveOuter) => {
      const timerId = setTimeout(() => {
        this.pending.delete(message.requestId);
        this.failAllPendingAndRespawn({
          kind: "WorkerTimeout",
          language,
          timeoutMs: this.timeoutMs,
        });
        resolveOuter(err({ kind: "WorkerTimeout", language, timeoutMs: this.timeoutMs }));
      }, this.timeoutMs);

      this.pending.set(message.requestId, {
        language,
        timerId,
        resolve: resolveOuter,
      });

      this.worker.postMessage(message);
    });
  }

  /**
   * Cancels all pending RPCs with `fatalError`, terminates the wedged worker, and spawns a fresh one.
   *
   * @param fatalError - Error broadcast to any other queued requests.
   */
  private failAllPendingAndRespawn(fatalError: PassglassError): void {
    const entries = [...this.pending.entries()];
    this.pending.clear();
    this.worker.terminate();
    this.worker = this.spawnWorker();

    for (const [, slot] of entries) {
      clearTimeout(slot.timerId);
      slot.resolve(err(fatalError));
    }
  }
}
