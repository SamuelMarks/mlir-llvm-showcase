// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Immutable reactive state store (`AppStateController`) coordinating active
 * language, target standard, code buffer, breakpoints, compilation artifact,
 * execution output, hover line correlation, and step-debugger state.
 *
 * @module src/state/store
 */

import { getDefaultExampleForLanguage } from "../catalog/examples.ts";
import type {
  AsmTargetId,
  BottomTabId,
  CompileArtifact,
  DebugSnapshot,
  ExecutionResult,
  InspectorTabId,
  LanguageId,
  LineCorrelation,
  MlirStageId,
  MobilePaneId,
  OptLevel,
  TargetStandardId,
  ThemePreference,
} from "../domain.ts";

/** Complete immutable UI and compiler session snapshot for Passglass. */
export interface AppState {
  /** Selected compiler language (`"coblang"`, `"rook"`, or `"olang"`). */
  readonly language: LanguageId;
  /** Selected target standard or vendor dialect. */
  readonly standard: TargetStandardId;
  /** Selected executable assembly format (`"wat"`, `"x86_64"`, or `"aarch64"`). */
  readonly asmTarget: AsmTargetId;
  /** Selected compiler optimization level (`"O0"`..`"O3"`). */
  readonly optLevel: OptLevel;
  /** Active curated example ID, or `""` when custom/uploaded code is active. */
  readonly selectedExampleId: string;
  /** Current source code text in the editor. */
  readonly sourceCode: string;
  /** Sorted unique 1-based breakpoint line numbers. */
  readonly breakpoints: readonly number[];
  /** Latest lowered compiler artifact, or `null` prior to initial compile. */
  readonly artifact: CompileArtifact | null;
  /** Latest execution output result, or `null` prior to first run. */
  readonly executionResult: ExecutionResult | null;
  /** Active or most recent step-debugger snapshot, or `null` when idle. */
  readonly debugSnapshot: DebugSnapshot | null;
  /** Currently hovered cross-IR line correlation, or `null`. */
  readonly hoveredCorrelation: LineCorrelation | null;
  /** Active upper-right IR/ASM inspector tab. */
  readonly activeInspectorTab: InspectorTabId;
  /** Active MLIR pass inspection tier (`"high"` dialect IR vs `"lowered"` mid/low-level IR). */
  readonly mlirStage: MlirStageId;
  /** Active bottom console/diagnostics/debugger tab. */
  readonly activeBottomTab: BottomTabId;
  /** Active single-pane mobile workspace tab (`<= 900px`). */
  readonly activeMobilePane: MobilePaneId;
  /** Active color theme (`"dark"` or `"light"`). */
  readonly theme: Exclude<ThemePreference, "system">;
  /** When `true`, `Tab` indents inside the editor; pressing `Escape` sets `false` so `Tab` moves focus. */
  readonly editorTabTrapped: boolean;
  /** Dismissible user-facing alert banner message, or `null` when clear. */
  readonly bannerError: string | null;
}

/** Subscriber callback notified synchronously whenever {@link AppState} changes. */
export type StateListener = (state: AppState) => void;

/**
 * Constructs the initial default {@link AppState} seeded with the first COBOL example.
 *
 * @param initialLanguage - Starting compiler language (defaults to `"coblang"`).
 * @returns Initialized {@link AppState}.
 */
export function createInitialAppState(initialLanguage: LanguageId = "coblang"): AppState {
  const firstExample = getDefaultExampleForLanguage(initialLanguage);
  return {
    language: initialLanguage,
    standard: firstExample.standard,
    asmTarget: "wat",
    optLevel: "O3",
    selectedExampleId: firstExample.id,
    sourceCode: firstExample.code,
    breakpoints: [firstExample.suggestedBreakpoint],
    artifact: null,
    executionResult: null,
    debugSnapshot: null,
    hoveredCorrelation: null,
    activeInspectorTab: "mlir",
    mlirStage: "lowered",
    activeBottomTab: "output",
    activeMobilePane: "editor",
    theme: "dark",
    editorTabTrapped: true,
    bannerError: null,
  };
}

/**
 * Reactive immutable state container managing transitions and listener notifications.
 */
export class AppStateController {
  /** Current immutable application state snapshot. */
  private state: AppState;

  /** Registered state change subscribers. */
  private readonly listeners = new Set<StateListener>();

  /**
   * Constructs an `AppStateController` with `initialState`.
   *
   * @param initialState - Starting {@link AppState} snapshot.
   */
  public constructor(initialState: AppState = createInitialAppState()) {
    this.state = initialState;
  }

  /**
   * Returns the current immutable {@link AppState}.
   *
   * @returns Current {@link AppState}.
   */
  public getState(): AppState {
    return this.state;
  }

  /**
   * Subscribes `listener` to state updates and returns an unsubscribe function.
   *
   * @param listener - Callback invoked on every state update.
   * @returns Cleanup callback removing `listener`.
   */
  public subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Applies a partial state patch and notifies all subscribers.
   *
   * @param patch - Partial {@link AppState} fields to merge.
   */
  public update(patch: Partial<AppState>): void {
    this.state = {
      ...this.state,
      ...patch,
    };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  /**
   * Toggles a 1-based editor breakpoint line number, keeping `breakpoints` sorted and unique.
   *
   * @param line - 1-based source line number.
   * @returns `true` if the breakpoint is now enabled, `false` if removed.
   */
  public toggleBreakpoint(line: number): boolean {
    if (!Number.isInteger(line) || line < 1) {
      return false;
    }
    const existing = new Set<number>(this.state.breakpoints);
    let added = false;
    if (existing.has(line)) {
      existing.delete(line);
    } else {
      existing.add(line);
      added = true;
    }
    const nextBp = [...existing].sort((a, b) => a - b);
    this.update({ breakpoints: nextBp });
    return added;
  }
}
