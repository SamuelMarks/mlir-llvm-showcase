// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Upper-right IR/ASM Inspector and bottom Execution Output / Diagnostics /
 * Step-Debugger view orchestrator composing {@link IrInspectorController} and
 * {@link DebuggerPanelController}.
 *
 * @module src/ui/inspector-and-console
 */

import type { DebugAction } from "../domain.ts";
import type { AppState, AppStateController } from "../state/store.ts";
import { DebuggerPanelController, type DebuggerPanelElements } from "./debugger-panel.ts";
import { IrInspectorController, type IrInspectorElements } from "./ir-inspector.ts";

/** Callbacks emitted by {@link InspectorAndConsoleController} on user interactions. */
export interface InspectorConsoleCallbacks {
  /**
   * Jumps keyboard focus in the source editor to 1-based `(line, column)`.
   *
   * @param line - 1-based source line number.
   * @param column - 1-based source column number.
   */
  onJumpToSource(line: number, column: number): void;
  /**
   * Sends a step-debugger transport action (`start`, `continue`, `step_into`, `step_over`, `step_out`, `step_back`, `sync_breakpoints`, `stop`).
   *
   * @param action - Debugger step action to execute.
   */
  onDebugAction(action: DebugAction): void;
  /**
   * Copies the currently visible MLIR, LLVM IR, or ASM text to the clipboard.
   *
   * @param text - Raw compiler output text to copy.
   */
  onCopyActiveIr(text: string): void;
}

/** Validated DOM elements owned by {@link InspectorAndConsoleController}. */
export interface InspectorConsoleElements extends IrInspectorElements, DebuggerPanelElements {
  /** Backend engine badge (`Live WASM` / `100% Live WASM` vs `Standalone Preview`). */
  readonly backendBadge: HTMLElement;
  /** Execution metadata bar (`exit code`, `duration`). */
  readonly execMetaBar: HTMLElement;
  /** `<pre>` displaying program `stdout` / `stderr` / `SCREEN SECTION` / VFS summary. */
  readonly execStdout: HTMLElement;
  /** Diagnostics count pill badge. */
  readonly diagCountBadge: HTMLElement;
  /** `<ul>` container for clickable compiler diagnostics. */
  readonly diagnosticsList: HTMLElement;
}

/**
 * Renders MLIR, LLVM IR, Executable ASM, Execution Output, Diagnostics, and Step Debugger panels.
 */
export class InspectorAndConsoleController {
  /** Bound DOM elements across inspector and bottom panels. */
  private readonly els: InspectorConsoleElements;

  /** Dedicated multi-level IR & ASM inspector sub-controller. */
  private readonly irInspector: IrInspectorController;

  /** Dedicated language-rich step-debugger sub-controller. */
  private readonly debuggerPanel: DebuggerPanelController;

  /** Set of languages observed returning live `"wasm"` compilation artifacts in this session. */
  private readonly observedLiveWasmLanguages = new Set<string>();

  /**
   * Constructs the controller and wires sub-controllers and diagnostic click jumps.
   *
   * @param store - Reactive application state store.
   * @param els - Validated DOM elements.
   * @param callbacks - Interaction callbacks.
   */
  public constructor(
    store: AppStateController,
    els: InspectorConsoleElements,
    callbacks: InspectorConsoleCallbacks,
  ) {
    this.els = els;
    this.irInspector = new IrInspectorController(store, els, {
      onCopyActiveIr: (text: string): void => {
        callbacks.onCopyActiveIr(text);
      },
    });
    this.debuggerPanel = new DebuggerPanelController(els, (action: DebugAction): void => {
      callbacks.onDebugAction(action);
    });

    this.els.diagnosticsList.addEventListener("click", (evt: MouseEvent) => {
      const target = evt.target;
      if (target instanceof HTMLElement) {
        const btn = target.closest("button[data-line]");
        if (btn instanceof HTMLButtonElement) {
          const line = Number(btn.dataset["line"]);
          const col = Number(btn.dataset["col"]);
          callbacks.onJumpToSource(line, col);
        }
      }
    });
  }

  /**
   * Synchronizes all three IR views and all three bottom console/debugger views with `state`.
   *
   * @param state - Current immutable {@link AppState}.
   */
  public render(state: AppState): void {
    this.irInspector.render(state);

    const artifact = state.artifact;
    if (artifact !== null) {
      if (artifact.backendMode === "wasm") {
        this.observedLiveWasmLanguages.add(artifact.language);
        const badgePrefix =
          this.observedLiveWasmLanguages.size >= 3 ? "100% Live WASM" : "Live WASM";
        this.els.backendBadge.textContent = `${badgePrefix} (${artifact.compileDurationMs.toFixed(1)} ms)`;
      } else {
        this.els.backendBadge.textContent = `Standalone Preview (${artifact.compileDurationMs.toFixed(1)} ms)`;
      }
    }

    this.renderExecutionOutput(state);
    this.renderDiagnostics(state);
    this.debuggerPanel.render(state);
  }

  /**
   * Renders the bottom Execution Output panel (`stdout`, `stderr`, `24x80` screen, `[@@wasm_export]` symbols, VFS).
   *
   * @param state - Current application state.
   */
  private renderExecutionOutput(state: AppState): void {
    const snap = state.debugSnapshot;
    if (snap?.active === true) {
      this.els.execMetaBar.textContent = `Debugging step ${snap.stepIndex + 1} / ${snap.totalSteps} (${snap.stopReason})`;
      this.els.execStdout.textContent =
        snap.stdoutSoFar.length > 0 ? snap.stdoutSoFar : "(no stdout emitted yet at this step)";
      return;
    }

    const res = state.executionResult;
    if (res === null) {
      this.els.execMetaBar.textContent = "Press Run (Ctrl/Cmd+Enter) to execute.";
      this.els.execStdout.textContent = "";
      return;
    }

    this.els.execMetaBar.textContent = `Exit code ${res.exitCode} · ${res.durationMs.toFixed(1)} ms`;
    const sections: string[] = [];
    if (res.stdout.length > 0) {
      sections.push(res.stdout);
    }
    if (res.screenOutput !== undefined && res.screenOutput.length > 0) {
      sections.push(res.screenOutput);
    }
    if (res.exportedSymbols !== undefined && res.exportedSymbols.length > 0) {
      sections.push(`[WASM Exports] ${res.exportedSymbols.join(", ")}`);
    }
    if (res.svgPlot !== undefined && res.svgPlot.length > 0) {
      sections.push("[R Graphics Stream] Vector SVG plot preview generated.");
    }
    if (res.stderr.length > 0) {
      sections.push(`[stderr]\n${res.stderr}`);
    }
    this.els.execStdout.textContent = sections.join(
      res.stdout.endsWith("\n") ? "" : "\n",
    );
  }

  /**
   * Renders the clickable compiler Diagnostics list and pill count.
   *
   * @param state - Current application state.
   */
  private renderDiagnostics(state: AppState): void {
    const diags = state.artifact?.diagnostics ?? [];
    this.els.diagCountBadge.textContent = `${diags.length}`;

    const doc = this.els.diagnosticsList.ownerDocument;
    const frag = doc.createDocumentFragment();

    if (diags.length === 0) {
      const li = doc.createElement("li");
      li.textContent = "0 errors, 0 warnings — clean lowering across MLIR, LLVM IR, and ASM.";
      frag.appendChild(li);
    } else {
      for (const diag of diags) {
        const li = doc.createElement("li");
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = "diag-item-btn";
        btn.dataset["line"] = `${diag.line}`;
        btn.dataset["col"] = `${diag.column}`;
        btn.textContent = `[${diag.severity.toUpperCase()} ${diag.code}] Line ${diag.line}:${diag.column} — ${diag.message}`;
        li.appendChild(btn);
        frag.appendChild(li);
      }
    }

    this.els.diagnosticsList.replaceChildren(frag);
  }
}
