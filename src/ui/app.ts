// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * Top-level Passglass UI orchestrator wiring toolbar dropdowns, file upload,
 * Base64 URL sharing, keyboard-accessible resizable splitters, global shortcuts,
 * WAI-ARIA tablists, `SourceEditorController`, `InspectorAndConsoleController`,
 * and off-main-thread `CompilerWorkerClient`.
 *
 * @module src/ui/app
 */

import {
  findExampleById,
  getExamplesForLanguage,
} from "../catalog/examples.ts";
import {
  ASM_TARGET_CATALOG,
  getLanguageSpec,
  getStandardAuthority,
  LANGUAGE_CATALOG,
  validateStandardForLanguage,
} from "../catalog/languages.ts";
import { readUploadedSourceFile } from "../codecs/file-upload.ts";
import { decodeShareHash, encodeShareHash } from "../codecs/share-url.ts";
import {
  parseAsmTargetId,
  parseLanguageId,
  parseOptLevel,
  type BottomTabId,
  type DebugAction,
  type InspectorTabId,
  type LanguageId,
  type MobilePaneId,
} from "../domain.ts";
import { formatPassglassError } from "../errors.ts";
import { AppStateController, createInitialAppState } from "../state/store.ts";
import {
  CompilerWorkerClient,
  createInProcessWorkerTransport,
  type WorkerTransportFactory,
} from "../worker/client.ts";
import {
  announcePolite,
  mustButton,
  mustElement,
  mustInput,
  mustSelect,
  mustTextArea,
  writeClipboardSafe,
} from "./dom-helpers.ts";
import { SourceEditorController } from "./editor.ts";
import { InspectorAndConsoleController } from "./inspector-and-console.ts";
import { TabListController } from "./tabs.ts";

/** Optional configuration overrides passed to {@link mountPassglassApp}. */
export interface MountPassglassOptions {
  /** Custom worker factory (defaults to in-process worker in headless tests or module Worker in browsers). */
  readonly workerFactory?: WorkerTransportFactory;
  /** Debounce interval in milliseconds for live keystroke recompilation (defaults to `120`). */
  readonly compileDebounceMs?: number;
}

/** Handle returned by {@link mountPassglassApp} allowing programmatic awaits and cleanup. */
export interface PassglassAppHandle {
  /** Reactive application state store. */
  readonly store: AppStateController;
  /** Waits for the initial URL hydration and baseline compilation to settle. */
  readonly ready: Promise<void>;
  /** Triggers an immediate compilation pass and resolves when finished. */
  compileNow(): Promise<void>;
  /** Triggers an immediate program execution and resolves when finished. */
  runNow(): Promise<void>;
  /**
   * Sends an interactive step-debugger command and resolves when finished.
   *
   * @param action - Debugger transport action to execute.
   */
  debugNow(action: DebugAction): Promise<void>;
  /**
   * Encodes the active workspace state into `#s=...` URL hash and attempts clipboard copy.
   *
   * @returns Full reproducible share URL (or empty string on encoding failure).
   */
  shareNow(): Promise<string>;
  /** Releases timers and terminates the underlying compiler Web Worker. */
  dispose(): void;
}

/**
 * Parses a `data-tab` string into a validated {@link InspectorTabId}.
 *
 * @param raw - Raw `data-tab` attribute value.
 * @returns Validated {@link InspectorTabId}, or `null`.
 */
export function parseInspectorTab(raw: string): InspectorTabId | null {
  return raw === "mlir" || raw === "llvm-ir" || raw === "asm" ? raw : null;
}

/**
 * Parses a `data-tab` string into a validated {@link BottomTabId}.
 *
 * @param raw - Raw `data-tab` attribute value.
 * @returns Validated {@link BottomTabId}, or `null`.
 */
export function parseBottomTab(raw: string): BottomTabId | null {
  return raw === "output" || raw === "diagnostics" || raw === "debugger" ? raw : null;
}

/**
 * Parses a `data-tab` string into a validated {@link MobilePaneId}.
 *
 * @param raw - Raw `data-tab` attribute value.
 * @returns Validated {@link MobilePaneId}, or `null`.
 */
export function parseMobilePane(raw: string): MobilePaneId | null {
  return raw === "editor" || raw === "inspector" || raw === "console" ? raw : null;
}

/**
 * Populates `<option>` children inside `selectEl` safely using DOM APIs.
 *
 * @param selectEl - Target `<select>` element.
 * @param items - Ordered `{ value, label }` option descriptors.
 * @param selectedValue - Currently active option `value`.
 */
function populateSelectOptions(
  selectEl: HTMLSelectElement,
  items: readonly { readonly value: string; readonly label: string }[],
  selectedValue: string,
): void {
  const doc = selectEl.ownerDocument;
  const frag = doc.createDocumentFragment();
  for (const item of items) {
    const opt = doc.createElement("option");
    opt.value = item.value;
    opt.textContent = item.label;
    opt.selected = item.value === selectedValue;
    frag.appendChild(opt);
  }
  selectEl.replaceChildren(frag);
  selectEl.value = selectedValue;
}

/**
 * Mounts Passglass onto `doc` and `win`, returning a {@link PassglassAppHandle} or `null`
 * if required landmark elements are absent from `doc`.
 *
 * @param doc - Browser or JSDOM `Document` containing `index.html` markup.
 * @param win - Associated `Window` global object.
 * @param options - Optional worker factory and debounce overrides.
 * @returns Mounted {@link PassglassAppHandle}, or `null` if `#workspace-grid` is not present.
 */
export function mountPassglassApp(
  doc: Document,
  win: Window,
  options: MountPassglassOptions = {},
): PassglassAppHandle | null {
  let workspaceGrid: HTMLElement;
  let languageSelect: HTMLSelectElement;
  let standardSelect: HTMLSelectElement;
  let exampleSelect: HTMLSelectElement;
  let optSelect: HTMLSelectElement;
  let asmTargetSelect: HTMLSelectElement;
  let uploadInput: HTMLInputElement;
  let uploadBtn: HTMLButtonElement;
  let shareBtn: HTMLButtonElement;
  let runBtn: HTMLButtonElement;
  let debugBtn: HTMLButtonElement;
  let themeBtn: HTMLButtonElement;
  let errorBanner: HTMLElement;
  let errorBannerText: HTMLElement;
  let errorBannerDismiss: HTMLButtonElement;
  let pipelineBadge: HTMLElement;
  let authorityBadge: HTMLElement;
  let tabStatusBadge: HTMLElement;
  let textarea: HTMLTextAreaElement;
  let highlightPre: HTMLElement;
  let highlightCode: HTMLElement;
  let gutter: HTMLElement;
  let dropzone: HTMLElement;
  let inspectorTablist: HTMLElement;
  let bottomTablist: HTMLElement;
  let mobileTablist: HTMLElement;
  let verticalSplitter: HTMLElement;
  let horizontalSplitter: HTMLElement;
  let codeMlir: HTMLElement;
  let codeLlvmIr: HTMLElement;
  let codeAsm: HTMLElement;
  let copyIrBtn: HTMLButtonElement;
  let mlirStageToggleBtn: HTMLButtonElement;
  let passBadgesBar: HTMLElement;
  let backendBadge: HTMLElement;
  let execMetaBar: HTMLElement;
  let execStdout: HTMLElement;
  let diagCountBadge: HTMLElement;
  let diagnosticsList: HTMLElement;
  let dbgStartBtn: HTMLButtonElement;
  let dbgContinueBtn: HTMLButtonElement;
  let dbgStepOverBtn: HTMLButtonElement;
  let dbgStepIntoBtn: HTMLButtonElement;
  let dbgStepOutBtn: HTMLButtonElement;
  let dbgStepBackBtn: HTMLButtonElement;
  let dbgStopBtn: HTMLButtonElement;
  let dbgCoordinates: HTMLElement;
  let dbgVariablesTbody: HTMLElement;
  let dbgActiveAsm: HTMLElement;
  let dbgCallstackList: HTMLElement;

  try {
    workspaceGrid = mustElement(doc, "workspace-grid");
    languageSelect = mustSelect(doc, "language-select");
    standardSelect = mustSelect(doc, "standard-select");
    exampleSelect = mustSelect(doc, "example-select");
    optSelect = mustSelect(doc, "opt-select");
    asmTargetSelect = mustSelect(doc, "asm-target-select");
    uploadInput = mustInput(doc, "file-upload-input");
    uploadBtn = mustButton(doc, "upload-btn");
    shareBtn = mustButton(doc, "share-btn");
    runBtn = mustButton(doc, "run-btn");
    debugBtn = mustButton(doc, "debug-btn");
    themeBtn = mustButton(doc, "theme-btn");
    errorBanner = mustElement(doc, "error-banner");
    errorBannerText = mustElement(doc, "error-banner-text");
    errorBannerDismiss = mustButton(doc, "error-banner-dismiss");
    pipelineBadge = mustElement(doc, "pipeline-badge");
    authorityBadge = mustElement(doc, "standard-authority-badge");
    tabStatusBadge = mustElement(doc, "editor-tab-mode-status");
    textarea = mustTextArea(doc, "source-editor-textarea");
    highlightPre = mustElement(doc, "editor-highlight-pre");
    highlightCode = mustElement(doc, "editor-highlight-code");
    gutter = mustElement(doc, "editor-gutter");
    dropzone = mustElement(doc, "editor-dropzone");
    inspectorTablist = mustElement(doc, "inspector-tablist");
    bottomTablist = mustElement(doc, "bottom-tablist");
    mobileTablist = mustElement(doc, "mobile-tablist");
    verticalSplitter = mustElement(doc, "vertical-splitter");
    horizontalSplitter = mustElement(doc, "horizontal-splitter");
    codeMlir = mustElement(doc, "code-mlir");
    codeLlvmIr = mustElement(doc, "code-llvm-ir");
    codeAsm = mustElement(doc, "code-asm");
    copyIrBtn = mustButton(doc, "copy-ir-btn");
    mlirStageToggleBtn = mustButton(doc, "mlir-stage-toggle-btn");
    passBadgesBar = mustElement(doc, "pass-badges-bar");
    backendBadge = mustElement(doc, "backend-status-badge");
    execMetaBar = mustElement(doc, "exec-meta-bar");
    execStdout = mustElement(doc, "exec-stdout");
    diagCountBadge = mustElement(doc, "diag-count-badge");
    diagnosticsList = mustElement(doc, "diagnostics-list");
    dbgStartBtn = mustButton(doc, "dbg-start-btn");
    dbgContinueBtn = mustButton(doc, "dbg-continue-btn");
    dbgStepOverBtn = mustButton(doc, "dbg-step-over-btn");
    dbgStepIntoBtn = mustButton(doc, "dbg-step-into-btn");
    dbgStepOutBtn = mustButton(doc, "dbg-step-out-btn");
    dbgStepBackBtn = mustButton(doc, "dbg-step-back-btn");
    dbgStopBtn = mustButton(doc, "dbg-stop-btn");
    dbgCoordinates = mustElement(doc, "dbg-coordinates");
    dbgVariablesTbody = mustElement(doc, "dbg-variables-tbody");
    dbgActiveAsm = mustElement(doc, "dbg-active-asm");
    dbgCallstackList = mustElement(doc, "dbg-callstack-list");
  } catch {
    return null;
  }

  const store = new AppStateController(createInitialAppState("coblang"));
  const workerClient = new CompilerWorkerClient(
    options.workerFactory ?? (() => createInProcessWorkerTransport()),
  );
  const debounceMs = options.compileDebounceMs ?? 120;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;

  populateSelectOptions(
    languageSelect,
    LANGUAGE_CATALOG.map((l) => ({ value: l.id, label: l.label })),
    store.getState().language,
  );
  populateSelectOptions(
    asmTargetSelect,
    ASM_TARGET_CATALOG.map((a) => ({ value: a.id, label: a.label })),
    store.getState().asmTarget,
  );

  const syncLanguageDependentDropdowns = (lang: LanguageId): void => {
    const st = store.getState();
    const spec = getLanguageSpec(lang);
    populateSelectOptions(
      standardSelect,
      spec.standards.map((s) => ({ value: s.id, label: s.label })),
      st.standard,
    );
    const examples = [
      ...getExamplesForLanguage(lang).map((ex) => ({ value: ex.id, label: ex.title })),
      { value: "", label: "Custom / Uploaded Buffer" },
    ];
    populateSelectOptions(exampleSelect, examples, st.selectedExampleId);
  };

  syncLanguageDependentDropdowns(store.getState().language);

  const inspectorTabs = new TabListController<InspectorTabId>(
    inspectorTablist,
    parseInspectorTab,
    (tabId) => {
      store.update({ activeInspectorTab: tabId });
    },
  );
  const bottomTabs = new TabListController<BottomTabId>(bottomTablist, parseBottomTab, (tabId) => {
    store.update({ activeBottomTab: tabId });
  });
  const mobileTabs = new TabListController<MobilePaneId>(mobileTablist, parseMobilePane, (pane) => {
    store.update({ activeMobilePane: pane });
  });

  const compileNow = async (): Promise<void> => {
    const st = store.getState();
    const res = await workerClient.compile({
      language: st.language,
      standard: st.standard,
      asmTarget: st.asmTarget,
      optLevel: st.optLevel,
      code: st.sourceCode,
    });
    if (!res.ok) {
      store.update({ bannerError: formatPassglassError(res.error) });
      return;
    }
    store.update({ artifact: res.value });
  };

  const scheduleDebouncedCompile = (): void => {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(() => {
      void compileNow();
    }, debounceMs);
  };

  const runNow = async (): Promise<void> => {
    await compileNow();
    const st = store.getState();
    const res = await workerClient.run({
      language: st.language,
      standard: st.standard,
      optLevel: st.optLevel,
      code: st.sourceCode,
    });
    if (!res.ok) {
      store.update({ bannerError: formatPassglassError(res.error) });
      return;
    }
    const nextBottom: BottomTabId = res.value.ok ? "output" : "diagnostics";
    bottomTabs.setActiveTab(nextBottom, false);
    store.update({
      executionResult: res.value,
      debugSnapshot: null,
      activeBottomTab: nextBottom,
      activeMobilePane: "console",
    });
    mobileTabs.setActiveTab("console", false);
    announcePolite(
      doc,
      res.value.ok ? "Program executed cleanly." : "Compilation or runtime errors reported.",
    );
  };

  const debugNow = async (action: DebugAction): Promise<void> => {
    if (action === "start") {
      await compileNow();
    }
    const st = store.getState();
    const res = await workerClient.debugCommand({
      language: st.language,
      standard: st.standard,
      asmTarget: st.asmTarget,
      optLevel: st.optLevel,
      code: st.sourceCode,
      breakpoints: st.breakpoints,
      action,
    });
    if (!res.ok) {
      store.update({ bannerError: formatPassglassError(res.error) });
      return;
    }
    if (action === "sync_breakpoints") {
      store.update({ debugSnapshot: res.value });
      return;
    }
    bottomTabs.setActiveTab("debugger", false);
    inspectorTabs.setActiveTab("asm", false);
    store.update({
      debugSnapshot: res.value,
      activeBottomTab: "debugger",
      activeInspectorTab: "asm",
    });
    announcePolite(
      doc,
      `Debugger ${res.value.stopReason} at source line ${res.value.correlation.sourceLine}, ASM line ${res.value.correlation.asmRange[0]}.`,
    );
  };

  const shareNow = async (): Promise<string> => {
    const st = store.getState();
    const encodedHash = await encodeShareHash({
      v: 1,
      lang: st.language,
      std: st.standard,
      asm: st.asmTarget,
      opt: st.optLevel,
      bp: st.breakpoints,
      code: st.sourceCode,
    });
    const baseUrl = `${win.location.origin}${win.location.pathname}${win.location.search}`;
    const fullUrl = `${baseUrl}${encodedHash}`;
    win.history.replaceState(null, "", encodedHash);

    const clip = await writeClipboardSafe(win.navigator, fullUrl);
    announcePolite(
      doc,
      clip.ok
        ? "Reproducible Base64 share URL copied to clipboard."
        : formatPassglassError(clip.error),
    );
    return fullUrl;
  };

  const editorController = new SourceEditorController(
    store,
    {
      textarea,
      highlightPre,
      highlightCode,
      gutter,
      dropzone,
      tabStatusBadge,
    },
    {
      onCodeEdited: (nextCode: string): void => {
        store.update({
          sourceCode: nextCode,
          selectedExampleId: "",
          debugSnapshot: null,
        });
        exampleSelect.value = "";
        scheduleDebouncedCompile();
      },
      onFileDropped: (result): void => {
        if (!result.ok) {
          store.update({ bannerError: formatPassglassError(result.error) });
          return;
        }
        const loaded = result.value;
        store.update({
          language: loaded.language,
          standard: loaded.standard,
          selectedExampleId: "",
          sourceCode: loaded.code,
          breakpoints: [],
          debugSnapshot: null,
          bannerError: null,
        });
        syncLanguageDependentDropdowns(loaded.language);
        announcePolite(doc, `Loaded uploaded file ${loaded.filename}.`);
        void compileNow();
      },
      onBreakpointsChanged: (): void => {
        if (store.getState().debugSnapshot?.active === true) {
          void debugNow("sync_breakpoints");
        }
      },
    },
  );

  const inspectorConsole = new InspectorAndConsoleController(
    store,
    {
      codeMlir,
      codeLlvmIr,
      codeAsm,
      copyIrBtn,
      mlirStageToggleBtn,
      passBadgesBar,
      backendBadge,
      execMetaBar,
      execStdout,
      diagCountBadge,
      diagnosticsList,
      dbgStartBtn,
      dbgContinueBtn,
      dbgStepOverBtn,
      dbgStepIntoBtn,
      dbgStepOutBtn,
      dbgStepBackBtn,
      dbgStopBtn,
      dbgCoordinates,
      dbgVariablesTbody,
      dbgActiveAsm,
      dbgCallstackList,
    },
    {
      onJumpToSource: (line: number, column: number): void => {
        mobileTabs.setActiveTab("editor", false);
        store.update({ activeMobilePane: "editor" });
        editorController.jumpToLine(line, column);
      },
      onDebugAction: (action: DebugAction): void => {
        void debugNow(action);
      },
      onCopyActiveIr: (text: string): void => {
        void writeClipboardSafe(win.navigator, text).then((res) => {
          announcePolite(
            doc,
            res.ok ? "Copied compiler output to clipboard." : formatPassglassError(res.error),
          );
        });
      },
    },
  );

  let prevLanguage = store.getState().language;
  const unsubscribe = store.subscribe((st) => {
    doc.documentElement.dataset["theme"] = st.theme;
    workspaceGrid.dataset["mobilePane"] = st.activeMobilePane;

    if (st.language !== prevLanguage) {
      prevLanguage = st.language;
      syncLanguageDependentDropdowns(st.language);
    }

    languageSelect.value = st.language;
    standardSelect.value = st.standard;
    exampleSelect.value = st.selectedExampleId;
    optSelect.value = st.optLevel;
    asmTargetSelect.value = st.asmTarget;

    const spec = getLanguageSpec(st.language);
    pipelineBadge.textContent = spec.pipelineBadge;
    authorityBadge.textContent = getStandardAuthority(st.standard);

    if (st.bannerError !== null) {
      errorBannerText.textContent = st.bannerError;
      errorBanner.hidden = false;
    } else {
      errorBanner.hidden = true;
    }

    editorController.render(st);
    inspectorConsole.render(st);
  });

  languageSelect.addEventListener("change", () => {
    const parsed = parseLanguageId(languageSelect.value);
    if (!parsed.ok) {
      store.update({ bannerError: formatPassglassError(parsed.error) });
      return;
    }
    const nextState = createInitialAppState(parsed.value);
    store.update({
      language: nextState.language,
      standard: nextState.standard,
      selectedExampleId: nextState.selectedExampleId,
      sourceCode: nextState.sourceCode,
      breakpoints: nextState.breakpoints,
      debugSnapshot: null,
      executionResult: null,
      bannerError: null,
    });
    void compileNow();
  });

  standardSelect.addEventListener("change", () => {
    const st = store.getState();
    const valid = validateStandardForLanguage(st.language, standardSelect.value);
    if (!valid.ok) {
      store.update({ bannerError: formatPassglassError(valid.error) });
      return;
    }
    store.update({ standard: valid.value, debugSnapshot: null, bannerError: null });
    void compileNow();
  });

  exampleSelect.addEventListener("change", () => {
    const ex = findExampleById(exampleSelect.value);
    if (ex !== null) {
      store.update({
        language: ex.language,
        standard: ex.standard,
        selectedExampleId: ex.id,
        sourceCode: ex.code,
        breakpoints: [ex.suggestedBreakpoint],
        debugSnapshot: null,
        executionResult: null,
        bannerError: null,
      });
      void compileNow();
    }
  });

  optSelect.addEventListener("change", () => {
    const parsed = parseOptLevel(optSelect.value);
    if (parsed.ok) {
      store.update({ optLevel: parsed.value, debugSnapshot: null });
      void compileNow();
    }
  });

  asmTargetSelect.addEventListener("change", () => {
    const parsed = parseAsmTargetId(asmTargetSelect.value);
    if (parsed.ok) {
      inspectorTabs.setActiveTab("asm", false);
      store.update({ asmTarget: parsed.value, activeInspectorTab: "asm" });
      void compileNow();
    }
  });

  uploadBtn.addEventListener("click", () => {
    uploadInput.click();
  });

  uploadInput.addEventListener("change", () => {
    const file = uploadInput.files?.[0];
    if (file !== undefined) {
      void readUploadedSourceFile(file, store.getState().language).then((res) => {
        uploadInput.value = "";
        if (!res.ok) {
          store.update({ bannerError: formatPassglassError(res.error) });
          return;
        }
        const loaded = res.value;
        store.update({
          language: loaded.language,
          standard: loaded.standard,
          selectedExampleId: "",
          sourceCode: loaded.code,
          breakpoints: [],
          debugSnapshot: null,
          bannerError: null,
        });
        announcePolite(doc, `Uploaded ${loaded.filename}.`);
        void compileNow();
      });
    }
  });

  shareBtn.addEventListener("click", () => {
    void shareNow();
  });

  runBtn.addEventListener("click", () => {
    void runNow();
  });

  debugBtn.addEventListener("click", () => {
    void debugNow("start");
  });

  themeBtn.addEventListener("click", () => {
    const next = store.getState().theme === "dark" ? "light" : "dark";
    store.update({ theme: next });
    announcePolite(doc, `Switched to ${next} theme.`);
  });

  errorBannerDismiss.addEventListener("click", () => {
    store.update({ bannerError: null });
  });

  verticalSplitter.addEventListener("keydown", (evt: KeyboardEvent) => {
    const current = Number.parseInt(verticalSplitter.getAttribute("aria-valuenow") ?? "50", 10);
    if (evt.key === "ArrowLeft" || evt.key === "ArrowRight") {
      evt.preventDefault();
      const delta = evt.key === "ArrowLeft" ? -5 : 5;
      const clamped = Math.max(25, Math.min(75, current + delta));
      verticalSplitter.setAttribute("aria-valuenow", `${clamped}`);
      workspaceGrid.style.setProperty("--left-pane-pct", `${clamped}%`);
    }
  });

  horizontalSplitter.addEventListener("keydown", (evt: KeyboardEvent) => {
    const current = Number.parseInt(horizontalSplitter.getAttribute("aria-valuenow") ?? "32", 10);
    if (evt.key === "ArrowUp" || evt.key === "ArrowDown") {
      evt.preventDefault();
      const delta = evt.key === "ArrowUp" ? 4 : -4;
      const clamped = Math.max(20, Math.min(60, current + delta));
      horizontalSplitter.setAttribute("aria-valuenow", `${clamped}`);
      workspaceGrid.style.setProperty("--bottom-pane-pct", `${clamped}%`);
    }
  });

  const onGlobalKeyDown = (evt: KeyboardEvent): void => {
    if ((evt.ctrlKey || evt.metaKey) && evt.key === "Enter") {
      evt.preventDefault();
      void runNow();
    } else if (evt.key === "F5") {
      evt.preventDefault();
      void debugNow("start");
    } else if (evt.key === "F8" && store.getState().debugSnapshot?.active === true) {
      evt.preventDefault();
      void debugNow("continue");
    } else if (evt.key === "F10" && store.getState().debugSnapshot?.active === true) {
      evt.preventDefault();
      void debugNow(evt.shiftKey ? "step_out" : "step_over");
    } else if (evt.key === "F11" && store.getState().debugSnapshot?.active === true) {
      evt.preventDefault();
      void debugNow(evt.shiftKey ? "step_back" : "step_into");
    }
  };
  win.addEventListener("keydown", onGlobalKeyDown);

  const hydrateFromUrlHash = async (): Promise<void> => {
    const decoded = await decodeShareHash(win.location.hash);
    if (!decoded.ok) {
      store.update({ bannerError: formatPassglassError(decoded.error) });
    } else if (decoded.value !== null) {
      const shared = decoded.value;
      store.update({
        language: shared.lang,
        standard: shared.std,
        asmTarget: shared.asm,
        optLevel: shared.opt,
        selectedExampleId: "",
        sourceCode: shared.code,
        breakpoints: shared.bp,
        debugSnapshot: null,
        bannerError: null,
      });
    }
    await compileNow();
  };

  const onHashChange = (): void => {
    void hydrateFromUrlHash();
  };
  win.addEventListener("hashchange", onHashChange);

  store.update({});
  const ready = hydrateFromUrlHash();

  return {
    store,
    ready,
    compileNow,
    runNow,
    debugNow,
    shareNow,
    dispose(): void {
      if (debounceTimer !== null) {
        clearTimeout(debounceTimer);
      }
      unsubscribe();
      win.removeEventListener("keydown", onGlobalKeyDown);
      win.removeEventListener("hashchange", onHashChange);
      workerClient.dispose();
    },
  };
}
