// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Multi-level MLIR, LLVM IR, and Executable ASM inspector controller (`src/ui/ir-inspector`)
 * supporting high-level dialect vs lowered MLIR toggling, inline optimization pass badges,
 * bidirectional hover provenance, and `prefers-reduced-motion`-aware active instruction scrolling.
 *
 * @module src/ui/ir-inspector
 */

import {
  findCorrelationForInspectorLine,
  findCorrelationForSourceLine,
  type CompileArtifact,
  type InspectorTabId,
  type LineCorrelation,
  type LineRange,
  type MlirStageId,
} from "../domain.ts";
import { tokenizeInspectorByTab } from "../highlight/ir-asm.ts";
import { renderHighlightedLines } from "../highlight/tokens.ts";
import type { AppState, AppStateController } from "../state/store.ts";

/** Validated DOM elements managed by {@link IrInspectorController}. */
export interface IrInspectorElements {
  /** `<code>` container inside `#panel-mlir`. */
  readonly codeMlir: HTMLElement;
  /** `<code>` container inside `#panel-llvm-ir`. */
  readonly codeLlvmIr: HTMLElement;
  /** `<code>` container inside `#panel-asm`. */
  readonly codeAsm: HTMLElement;
  /** Copy IR/ASM button in the inspector header. */
  readonly copyIrBtn: HTMLButtonElement;
  /** Button toggling between high-level dialect MLIR and lowered MLIR. */
  readonly mlirStageToggleBtn: HTMLButtonElement;
  /** Container rendering inline optimization pass badges. */
  readonly passBadgesBar: HTMLElement;
}

/** Callbacks emitted by {@link IrInspectorController}. */
export interface IrInspectorCallbacks {
  /**
   * Copies the currently visible MLIR, LLVM IR, or ASM text to the clipboard.
   *
   * @param text - Raw compiler output text to copy.
   */
  onCopyActiveIr(text: string): void;
}

/**
 * Selects the MLIR text corresponding to `stage` (`"high"` vs `"lowered"`) from `artifact`.
 *
 * @param artifact - Lowered compiler artifact, or `null` prior to compilation.
 * @param stage - Selected MLIR stage (`"high"` or `"lowered"`).
 * @returns Selected MLIR module text.
 */
export function selectMlirTextForStage(
  artifact: CompileArtifact | null,
  stage: MlirStageId,
): string {
  if (artifact === null) {
    return "// Compiling MLIR...";
  }
  if (stage === "high" && artifact.highLevelMlir !== undefined) {
    return artifact.highLevelMlir;
  }
  if (stage === "lowered" && artifact.loweredMlir !== undefined) {
    return artifact.loweredMlir;
  }
  return artifact.mlir;
}

/**
 * Selects the active {@link LineCorrelation} table matching `stage` (`highLevelLineMap` when
 * viewing high-level dialect MLIR and present, otherwise `lineMap`).
 *
 * @param artifact - Lowered compiler artifact, or `null`.
 * @param stage - Active MLIR stage.
 * @returns Ordered line-correlation records.
 */
export function selectLineMapForStage(
  artifact: CompileArtifact | null,
  stage: MlirStageId,
): readonly LineCorrelation[] {
  if (artifact === null) {
    return [];
  }
  if (stage === "high" && artifact.highLevelLineMap !== undefined) {
    return artifact.highLevelLineMap;
  }
  return artifact.lineMap;
}

/**
 * Scrolls the highlighted `.code-line--active-step` row inside `container` into view,
 * respecting the user's `prefers-reduced-motion: reduce` media query.
 *
 * @param container - `<code>` element containing rendered `.code-line` rows.
 */
export function scrollActiveStepLineIntoView(container: HTMLElement): void {
  const activeRow = container.querySelector<HTMLElement>(".code-line--active-step");
  if (activeRow === null || typeof activeRow.scrollIntoView !== "function") {
    return;
  }
  const win = container.ownerDocument.defaultView;
  const prefersReduced =
    typeof win?.matchMedia === "function" &&
    win.matchMedia("(prefers-reduced-motion: reduce)").matches;
  activeRow.scrollIntoView({
    block: "nearest",
    behavior: prefersReduced ? "auto" : "smooth",
  });
}

/**
 * Controls the upper-right MLIR, LLVM IR, and Executable ASM panels, multi-level MLIR
 * dialect toggle, optimization pass badges, and reverse-hover provenance highlighting.
 */
export class IrInspectorController {
  /** Reactive application state store. */
  private readonly store: AppStateController;

  /** Bound DOM elements for the IR/ASM inspector pane. */
  private readonly els: IrInspectorElements;

  /** Last scrolled step signature used to trigger smooth scrolling only when the active step moves. */
  private lastScrolledStepSig = "";

  /**
   * Constructs the IR inspector controller and binds copy, MLIR stage toggle, and reverse-hover handlers.
   *
   * @param store - Reactive application state store.
   * @param els - Validated DOM elements.
   * @param callbacks - Copy interaction callback.
   */
  public constructor(
    store: AppStateController,
    els: IrInspectorElements,
    callbacks: IrInspectorCallbacks,
  ) {
    this.store = store;
    this.els = els;

    this.bindReverseHover(els.codeMlir, "mlir");
    this.bindReverseHover(els.codeLlvmIr, "llvm-ir");
    this.bindReverseHover(els.codeAsm, "asm");

    els.copyIrBtn.addEventListener("click", () => {
      const st = this.store.getState();
      const art = st.artifact;
      if (art === null) {
        callbacks.onCopyActiveIr("");
        return;
      }
      const text =
        st.activeInspectorTab === "mlir"
          ? selectMlirTextForStage(art, st.mlirStage)
          : st.activeInspectorTab === "llvm-ir"
            ? art.llvmIr
            : art.asm;
      callbacks.onCopyActiveIr(text);
    });

    els.mlirStageToggleBtn.addEventListener("click", () => {
      const nextStage: MlirStageId =
        this.store.getState().mlirStage === "lowered" ? "high" : "lowered";
      this.store.update({ mlirStage: nextStage });
    });
  }

  /**
   * Renders the MLIR, LLVM IR, and Executable ASM panes, stage toggle button, and pass badges.
   *
   * @param state - Current immutable {@link AppState}.
   */
  public render(state: AppState): void {
    const artifact = state.artifact;
    const stageMap = selectLineMapForStage(artifact, state.mlirStage);
    const activeSnap = state.debugSnapshot?.active === true ? state.debugSnapshot : null;
    const rawActiveCorr = activeSnap !== null ? activeSnap.correlation : null;
    const activeMlirCorr =
      rawActiveCorr !== null
        ? (findCorrelationForSourceLine(stageMap, rawActiveCorr.sourceLine) ?? rawActiveCorr)
        : null;
    const hoverCorr = state.hoveredCorrelation;
    const hoverMlirCorr =
      hoverCorr !== null
        ? (findCorrelationForSourceLine(stageMap, hoverCorr.sourceLine) ?? hoverCorr)
        : null;

    const mlirText = selectMlirTextForStage(artifact, state.mlirStage);
    const llvmText = artifact?.llvmIr ?? "; Compiling LLVM IR...";
    const asmText = artifact?.asm ?? ";; Compiling Executable ASM...";

    this.renderSinglePanel(
      this.els.codeMlir,
      "mlir",
      mlirText,
      state,
      hoverMlirCorr?.mlirRange ?? null,
      activeMlirCorr?.mlirRange ?? null,
    );
    this.renderSinglePanel(
      this.els.codeLlvmIr,
      "llvm-ir",
      llvmText,
      state,
      hoverCorr?.llvmRange ?? null,
      rawActiveCorr?.llvmRange ?? null,
    );
    this.renderSinglePanel(
      this.els.codeAsm,
      "asm",
      asmText,
      state,
      hoverCorr?.asmRange ?? null,
      rawActiveCorr?.asmRange ?? null,
    );

    const isHigh = state.mlirStage === "high";
    this.els.mlirStageToggleBtn.setAttribute("aria-pressed", isHigh ? "true" : "false");
    this.els.mlirStageToggleBtn.textContent = isHigh ? "MLIR: High-Level" : "MLIR: Lowered";

    const doc = this.els.passBadgesBar.ownerDocument;
    const frag = doc.createDocumentFragment();
    for (const badgeLabel of artifact?.passBadges ?? []) {
      const pill = doc.createElement("span");
      pill.className = "badge badge--pass";
      pill.textContent = badgeLabel;
      frag.appendChild(pill);
    }
    this.els.passBadgesBar.replaceChildren(frag);

    if (activeSnap !== null && rawActiveCorr !== null) {
      const stepSig = `${activeSnap.stepIndex}:${rawActiveCorr.sourceLine}:${rawActiveCorr.asmRange[0]}`;
      if (stepSig !== this.lastScrolledStepSig) {
        this.lastScrolledStepSig = stepSig;
        scrollActiveStepLineIntoView(this.els.codeMlir);
        scrollActiveStepLineIntoView(this.els.codeLlvmIr);
        scrollActiveStepLineIntoView(this.els.codeAsm);
      }
    } else {
      this.lastScrolledStepSig = "";
    }
  }

  /**
   * Tokenizes and renders one syntax-highlighted compiler representation panel.
   *
   * @param container - Target `<code>` element.
   * @param tab - Inspector tab identifier.
   * @param text - Raw representation text.
   * @param state - Current application state.
   * @param correlatedRange - Hover-correlated line range, or `null`.
   * @param activeStepRange - Active debugger step line range, or `null`.
   */
  private renderSinglePanel(
    container: HTMLElement,
    tab: InspectorTabId,
    text: string,
    state: AppState,
    correlatedRange: LineRange | null,
    activeStepRange: LineRange | null,
  ): void {
    const lines = tokenizeInspectorByTab(tab, text, state.asmTarget);
    renderHighlightedLines(container, lines, {
      correlatedRange,
      activeStepRange,
      showInlineLineNumbers: true,
    });
  }

  /**
   * Binds `mouseover` and `mouseleave` delegation so hovering any IR or ASM line highlights
   * its originating source line and sibling IR/ASM lines.
   *
   * @param container - Target `<code>` container.
   * @param tab - Inspector tab identifier.
   */
  private bindReverseHover(container: HTMLElement, tab: InspectorTabId): void {
    container.addEventListener("mouseover", (evt: MouseEvent) => {
      const target = evt.target;
      if (!(target instanceof HTMLElement)) {
        return;
      }
      const lineRow = target.closest<HTMLElement>(".code-line[data-line]");
      if (lineRow === null) {
        return;
      }
      const lineNum = Number(lineRow.dataset["line"]);
      const st = this.store.getState();
      const lineMap =
        tab === "mlir"
          ? selectLineMapForStage(st.artifact, st.mlirStage)
          : (st.artifact?.lineMap ?? []);
      const corr = findCorrelationForInspectorLine(lineMap, tab, lineNum);
      if (corr !== st.hoveredCorrelation) {
        this.store.update({ hoveredCorrelation: corr });
      }
    });

    container.addEventListener("mouseleave", () => {
      if (this.store.getState().hoveredCorrelation !== null) {
        this.store.update({ hoveredCorrelation: null });
      }
    });
  }
}
