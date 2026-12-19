// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Interactive source-to-ASM Step Debugger panel controller (`src/ui/debugger-panel`)
 * rendering language-rich variable inspectors for COBOL (`01`->`05`->`10` level hierarchy,
 * `PICTURE`, decimal value, raw `COMP-3`/zoned hex bytes), R (`double [1:N]`, `data.frame`,
 * COW refcount badge, expandable vector elements), and OCaml (Hindley-Milner types,
 * structural values, and monotonic `step N / history` time-travel index).
 *
 * @module src/ui/debugger-panel
 */

import type { DebugAction, DebugVariable, LanguageId } from "../domain.ts";
import type { AppState } from "../state/store.ts";

/** Validated DOM elements owned by {@link DebuggerPanelController}. */
export interface DebuggerPanelElements {
  /** Debugger Start (`F5`) button. */
  readonly dbgStartBtn: HTMLButtonElement;
  /** Debugger Continue (`F8`) button. */
  readonly dbgContinueBtn: HTMLButtonElement;
  /** Debugger Step Over (`F10`) button. */
  readonly dbgStepOverBtn: HTMLButtonElement;
  /** Debugger Step Into (`F11`) button. */
  readonly dbgStepIntoBtn: HTMLButtonElement;
  /** Debugger Step Out (`Shift+F10`) button. */
  readonly dbgStepOutBtn: HTMLButtonElement;
  /** Debugger Step Back (`Shift+F11`) button. */
  readonly dbgStepBackBtn: HTMLButtonElement;
  /** Debugger Stop button. */
  readonly dbgStopBtn: HTMLButtonElement;
  /** Live cross-stage coordinate status span (`Source L.. → MLIR L.. → LLVM L.. → ASM L..`). */
  readonly dbgCoordinates: HTMLElement;
  /** `<tbody>` rendering active local / working-storage variables. */
  readonly dbgVariablesTbody: HTMLElement;
  /** Banner showing the exact executing assembly instruction (`IP → ...`). */
  readonly dbgActiveAsm: HTMLElement;
  /** `<ol>` rendering active call / perform stack frames. */
  readonly dbgCallstackList: HTMLElement;
}

/**
 * Formats the display name prefix for a {@link DebugVariable}, adding hierarchical
 * COBOL level-number indentation (`01` -> `  ├─ 05` -> `    ├─ 10`) when `levelNumber` is set.
 *
 * @param variable - Debugger variable descriptor.
 * @returns Formatted hierarchy prefix string (`""` for non-hierarchical bindings).
 */
export function formatVariableHierarchyPrefix(variable: DebugVariable): string {
  if (variable.levelNumber === undefined) {
    return "";
  }
  const depth = variable.depth ?? 0;
  const levelStr = String(variable.levelNumber).padStart(2, "0");
  const branch = depth > 0 ? `${"  ".repeat(depth)}├─ ` : "";
  return `${branch}${levelStr} `;
}

/**
 * Formats the value cell summary for a {@link DebugVariable}, appending COBOL decimal
 * `numericValue` alongside PICTURE display strings when distinct.
 *
 * @param variable - Debugger variable descriptor.
 * @returns Formatted value string.
 */
export function formatVariableDisplayValue(variable: DebugVariable): string {
  if (
    variable.numericValue !== undefined &&
    variable.numericValue !== variable.value &&
    variable.value.length > 0
  ) {
    return `${variable.value} (dec ${variable.numericValue})`;
  }
  return variable.value;
}

/**
 * Formats the storage detail column for a {@link DebugVariable}, preferring formatted hex
 * nibbles (`COMP-3` BCD / zoned bytes) when `rawHex` is supplied.
 *
 * @param variable - Debugger variable descriptor.
 * @returns Formatted storage detail string.
 */
export function formatVariableStorageText(variable: DebugVariable): string {
  if (variable.storageDetail !== null) {
    return variable.storageDetail;
  }
  if (variable.rawHex !== undefined && variable.rawHex.length > 0) {
    return `0x${variable.rawHex}`;
  }
  return "—";
}

/**
 * Formats the monotonic step counter badge in `#dbg-coordinates` (`step N / history M` for
 * OCaml time-travel debugging, or `[N/M]` for COBOL and R).
 *
 * @param language - Active compiler language.
 * @param stepIndex - Zero-based current step index.
 * @param totalSteps - Total observed history steps.
 * @returns Human-readable step counter string.
 */
export function formatDebuggerStepProgress(
  language: LanguageId,
  stepIndex: number,
  totalSteps: number,
): string {
  if (language === "olang") {
    return `step ${stepIndex} / history ${totalSteps}`;
  }
  return `[${stepIndex + 1}/${totalSteps}]`;
}

/**
 * Renders the Step Debugger transport toolbar, cross-IR coordinate bar, language-rich
 * variable table, active assembly instruction pointer (`IP →`), and call/perform stack.
 */
export class DebuggerPanelController {
  /** Bound DOM elements for the debugger panel. */
  private readonly els: DebuggerPanelElements;

  /**
   * Constructs the debugger panel controller and wires all transport action buttons.
   *
   * @param els - Validated DOM elements.
   * @param onDebugAction - Callback invoked when a transport button is clicked.
   */
  public constructor(
    els: DebuggerPanelElements,
    onDebugAction: (action: DebugAction) => void,
  ) {
    this.els = els;

    const wire = (btn: HTMLButtonElement, action: DebugAction): void => {
      btn.addEventListener("click", () => {
        onDebugAction(action);
      });
    };
    wire(els.dbgStartBtn, "start");
    wire(els.dbgContinueBtn, "continue");
    wire(els.dbgStepOverBtn, "step_over");
    wire(els.dbgStepIntoBtn, "step_into");
    wire(els.dbgStepOutBtn, "step_out");
    wire(els.dbgStepBackBtn, "step_back");
    wire(els.dbgStopBtn, "stop");
  }

  /**
   * Synchronizes debugger buttons, coordinates, variable rows, and call stack with `state`.
   *
   * @param state - Current immutable {@link AppState}.
   */
  public render(state: AppState): void {
    const snap = state.debugSnapshot;
    const isRunning = snap?.active === true;

    this.els.dbgContinueBtn.disabled = !isRunning;
    this.els.dbgStepOverBtn.disabled = !isRunning;
    this.els.dbgStepIntoBtn.disabled = !isRunning;
    this.els.dbgStepOutBtn.disabled = !isRunning;
    this.els.dbgStepBackBtn.disabled = !isRunning || snap.stepIndex === 0;
    this.els.dbgStopBtn.disabled = !isRunning;

    const doc = this.els.dbgVariablesTbody.ownerDocument;

    if (snap === null) {
      this.els.dbgCoordinates.textContent =
        "Idle — toggle gutter breakpoints (F9) and press Start (F5)";
      this.els.dbgActiveAsm.textContent = "IP → (not running)";
      this.els.dbgVariablesTbody.replaceChildren();
      this.els.dbgCallstackList.replaceChildren();
      return;
    }

    const c = snap.correlation;
    const statusLabel = snap.active
      ? `Paused (${snap.stopReason})`
      : `Finished (${snap.stopReason})`;
    const stepProgress = formatDebuggerStepProgress(
      state.language,
      snap.stepIndex,
      snap.totalSteps,
    );
    this.els.dbgCoordinates.textContent = `${statusLabel} ${stepProgress} · Source L${c.sourceLine} → MLIR L${c.mlirRange[0]}..${c.mlirRange[1]} → LLVM L${c.llvmRange[0]}..${c.llvmRange[1]} → ASM L${c.asmRange[0]}..${c.asmRange[1]}`;
    this.els.dbgActiveAsm.textContent = `IP (ASM L${c.asmRange[0]}) → ${snap.activeAsmInstruction}`;

    const varFrag = doc.createDocumentFragment();
    for (const v of snap.variables) {
      const tr = doc.createElement("tr");

      // Column 1: Name + COBOL level tree prefix + optional COW/scope badge
      const nameTd = doc.createElement("td");
      const prefix = formatVariableHierarchyPrefix(v);
      if (prefix.length > 0) {
        const prefixSpan = doc.createElement("span");
        prefixSpan.className = "dbg-var-tree-prefix";
        prefixSpan.textContent = prefix;
        nameTd.appendChild(prefixSpan);
      }
      const nameSpan = doc.createElement("span");
      nameSpan.textContent = v.name;
      nameTd.appendChild(nameSpan);
      if (v.badge !== undefined && v.badge.length > 0) {
        const badgeSpan = doc.createElement("span");
        badgeSpan.className = "dbg-var-badge";
        badgeSpan.textContent = v.badge;
        nameTd.appendChild(badgeSpan);
      }
      tr.appendChild(nameTd);

      // Column 2: Type / PICTURE / Hindley-Milner signature
      const typeTd = doc.createElement("td");
      typeTd.textContent = v.typeLabel;
      tr.appendChild(typeTd);

      // Column 3: Value + optional expandable vector/list elements
      const valTd = doc.createElement("td");
      valTd.textContent = formatVariableDisplayValue(v);
      if (v.elements !== undefined && v.elements.length > 0) {
        const details = doc.createElement("details");
        details.className = "dbg-elements-details";
        const summary = doc.createElement("summary");
        summary.textContent = `Elements (${v.elements.length})`;
        details.appendChild(summary);
        const listText = doc.createElement("div");
        listText.textContent = v.elements.map((el, i) => `[${i + 1}] ${el}`).join(" · ");
        details.appendChild(listText);
        valTd.appendChild(details);
      }
      tr.appendChild(valTd);

      // Column 4: Storage bytes / COW detail
      const storageTd = doc.createElement("td");
      storageTd.textContent = formatVariableStorageText(v);
      tr.appendChild(storageTd);

      varFrag.appendChild(tr);
    }
    this.els.dbgVariablesTbody.replaceChildren(varFrag);

    const stackFrag = doc.createDocumentFragment();
    for (const frame of snap.callStack) {
      const li = doc.createElement("li");
      li.textContent = `#${frame.index} ${frame.functionName} (line ${frame.sourceLine} · ${frame.asmLocation})`;
      stackFrag.appendChild(li);
    }
    this.els.dbgCallstackList.replaceChildren(stackFrag);
  }
}
