// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * End-to-end UI, keyboard navigation, WAI-ARIA tablist, Base64 URL hydration,
 * file upload/drag-and-drop, and source-to-ASM breakpoint step-debugger tests.
 *
 * @module tests/ui-and-app-e2e.test
 */

import { File as NodeFile } from "node:buffer";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { encodeShareHash } from "../src/codecs/share-url.ts";
import { bootstrapBrowserApp } from "../src/main.ts";
import { AppStateController, createInitialAppState } from "../src/state/store.ts";
import {
  mountPassglassApp,
  parseBottomTab,
  parseInspectorTab,
  parseMobilePane,
} from "../src/ui/app.ts";
import {
  formatDebuggerStepProgress,
  formatVariableDisplayValue,
  formatVariableHierarchyPrefix,
  formatVariableStorageText,
} from "../src/ui/debugger-panel.ts";
import {
  scrollActiveStepLineIntoView,
  selectLineMapForStage,
  selectMlirTextForStage,
} from "../src/ui/ir-inspector.ts";
import {
  announcePolite,
  mustButton,
  mustElement,
  mustInput,
  mustSelect,
  mustTextArea,
  queryButton,
  queryInput,
  querySelect,
  queryTextArea,
  writeClipboardSafe,
} from "../src/ui/dom-helpers.ts";
import {
  applyTwoSpaceIndent,
  computeCursorLine,
  computeOffsetForLineColumn,
} from "../src/ui/editor.ts";
import { TabListController } from "../src/ui/tabs.ts";
import { err } from "../src/errors.ts";
import type { WorkerRequestMessage, WorkerResponseMessage } from "../src/worker/protocol.ts";
import type { WorkerTransport } from "../src/worker/client.ts";

/**
 * Loads the production `index.html` body markup into JSDOM `document` without using `innerHTML`.
 */
function installIndexHtmlDom(): void {
  const htmlText = fs.readFileSync(path.resolve(process.cwd(), "index.html"), "utf8");
  const parsedDoc = new DOMParser().parseFromString(htmlText, "text/html");
  document.documentElement.dataset["theme"] = "dark";
  document.body.replaceChildren(...Array.from(parsedDoc.body.childNodes));
  window.history.replaceState(null, "", "/");
}

describe("Store, DOM helpers, editor pure math, and WAI-ARIA TabListController", () => {
  it("exercises store breakpoint toggling, clipboard fallbacks, and indentation math", async () => {
    expect(parseInspectorTab("invalid")).toBeNull();
    expect(parseBottomTab("invalid")).toBeNull();
    expect(parseMobilePane("invalid")).toBeNull();

    const defaultStore = new AppStateController();
    expect(defaultStore.getState().language).toBe("coblang");
    const store = new AppStateController(createInitialAppState("olang"));
    let count = 0;
    const unsub = store.subscribe(() => {
      count += 1;
    });
    expect(store.toggleBreakpoint(0)).toBe(false);
    expect(store.toggleBreakpoint(4)).toBe(true);
    expect(store.toggleBreakpoint(4)).toBe(false);
    unsub();
    store.update({ theme: "light" });
    expect(count).toBe(2);

    document.body.replaceChildren();
    announcePolite(document, "no announcer yet");
    expect(querySelect(document, "missing")).toBeNull();
    expect(queryButton(document, "missing")).toBeNull();
    expect(queryTextArea(document, "missing")).toBeNull();
    expect(queryInput(document, "missing")).toBeNull();
    expect(() => mustElement(document, "missing")).toThrow();
    expect(() => mustSelect(document, "missing")).toThrow();
    expect(() => mustButton(document, "missing")).toThrow();
    expect(() => mustTextArea(document, "missing")).toThrow();
    expect(() => mustInput(document, "missing")).toThrow();

    expect((await writeClipboardSafe(undefined, "abc")).ok).toBe(false);
    const rejectingNav = {
      clipboard: {
        writeText: () => Promise.reject(new Error("permission denied")),
      },
    };
    expect((await writeClipboardSafe(rejectingNav, "abc")).ok).toBe(false);

    expect(computeCursorLine("a\nb\nc", 3)).toBe(2);
    expect(computeOffsetForLineColumn("abc\ndef", 2, 2)).toBe(5);
    expect(applyTwoSpaceIndent("x", 0, false)).toEqual({ code: "  x", cursor: 2 });
    expect(applyTwoSpaceIndent("  x", 2, true)).toEqual({ code: "x", cursor: 0 });
    expect(applyTwoSpaceIndent(" x", 1, true)).toEqual({ code: "x", cursor: 0 });
    expect(applyTwoSpaceIndent("x", 0, true)).toEqual({ code: "x", cursor: 0 });

    const emptyTablist = document.createElement("div");
    const unknownBtn = document.createElement("button");
    unknownBtn.setAttribute("role", "tab");
    emptyTablist.appendChild(unknownBtn);
    const emptyCtrl = new TabListController(emptyTablist, (s) => (s === "a" ? "a" : null), () => undefined);
    unknownBtn.click();
    unknownBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    emptyCtrl.setActiveTab("a", true);
  });
});

describe("Full Passglass App E2E user flows, keyboard navigation, and accessibility", () => {
  it("returns null on empty DOM and mounts cleanly on index.html", async () => {
    document.body.replaceChildren();
    expect(bootstrapBrowserApp(document, window)).toBeNull();

    installIndexHtmlDom();
    let copiedText = "";
    Object.defineProperty(window.navigator, "clipboard", {
      value: {
        writeText: (txt: string): Promise<void> => {
          copiedText = txt;
          return Promise.resolve();
        },
      },
      configurable: true,
    });

    const app = mountPassglassApp(document, window, { compileDebounceMs: 10 });
    expect(app).not.toBeNull();
    if (app === null) {
      return;
    }
    await app.ready;
    expect(app.store.getState().artifact?.ok).toBe(true);

    // Copy IR button across MLIR, LLVM IR, ASM, and when artifact is temporarily null
    const copyBtn = queryButton(document, "copy-ir-btn");
    copyBtn?.click();
    await new Promise((r) => setTimeout(r, 10));
    expect(copiedText).toContain("module");

    // WAI-ARIA keyboard roving navigation on Inspector tabs (ArrowRight, ArrowLeft, End, Home, unrelated key)
    const tabMlir = queryButton(document, "tab-mlir");
    const tabLlvm = queryButton(document, "tab-llvm-ir");
    const tabAsm = queryButton(document, "tab-asm");
    tabMlir?.dispatchEvent(new KeyboardEvent("keydown", { key: "Unrelated", bubbles: true }));
    tabMlir?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(app.store.getState().activeInspectorTab).toBe("llvm-ir");
    copyBtn?.click();

    tabLlvm?.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    expect(app.store.getState().activeInspectorTab).toBe("asm");
    copyBtn?.click();

    tabAsm?.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    expect(app.store.getState().activeInspectorTab).toBe("mlir");
    tabMlir?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    expect(app.store.getState().activeInspectorTab).toBe("asm");

    // Null artifact copy + hover branches (covers artifact === null in editor & inspector)
    app.store.update({ artifact: null, hoveredCorrelation: null });
    copyBtn?.click();
    queryTextArea(document, "source-editor-textarea")?.dispatchEvent(new MouseEvent("click"));
    document.querySelector<HTMLButtonElement>("#editor-gutter .gutter-bp-btn")?.dispatchEvent(
      new MouseEvent("mouseenter"),
    );
    document.querySelector<HTMLElement>("#code-asm .code-line[data-line='1']")?.dispatchEvent(
      new MouseEvent("mouseover", { bubbles: true }),
    );
    await app.compileNow();

    // Non-HTMLElement click on diagnostics-list
    const nonHtmlClick = new MouseEvent("click", { bubbles: true });
    Object.defineProperty(nonHtmlClick, "target", { value: document });
    document.getElementById("diagnostics-list")?.dispatchEvent(nonHtmlClick);

    // Reverse hover on non-HTMLElement, ASM container background, ASM line twice, & mouseleave twice
    const nonHtmlOver = new MouseEvent("mouseover", { bubbles: true });
    Object.defineProperty(nonHtmlOver, "target", { value: document });
    document.getElementById("code-asm")?.dispatchEvent(nonHtmlOver);
    document.getElementById("code-asm")?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    const firstAsmLine = document.querySelector<HTMLElement>("#code-asm .code-line[data-line='4']");
    firstAsmLine?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    firstAsmLine?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    document.getElementById("code-asm")?.dispatchEvent(new MouseEvent("mouseleave"));
    document.getElementById("code-asm")?.dispatchEvent(new MouseEvent("mouseleave"));
    queryButton(document, "tab-diagnostics")?.click();
    document.getElementById("diagnostics-list")?.click();

    // Render warning/info diagnostics, wasm backend badge, stdout+stderr combo, and null storageDetail variable
    const curArt = app.store.getState().artifact;
    if (curArt !== null) {
      // Pure UI formatter & multi-level IR selector edge cases
      expect(selectMlirTextForStage(null, "high")).toContain("Compiling");
      expect(selectMlirTextForStage({ ...curArt }, "high")).toContain("Dialect");
      const bareArt = {
        ok: curArt.ok,
        language: curArt.language,
        standard: curArt.standard,
        asmTarget: curArt.asmTarget,
        optLevel: curArt.optLevel,
        diagnostics: curArt.diagnostics,
        mlir: curArt.mlir,
        llvmIr: curArt.llvmIr,
        asm: curArt.asm,
        executableWasmBase64: null,
        lineMap: curArt.lineMap,
        compileDurationMs: 1,
        backendMode: "wasm" as const,
      };
      expect(selectMlirTextForStage(bareArt, "lowered")).toBe(curArt.mlir);
      expect(selectLineMapForStage(null, "high")).toEqual([]);
      expect(selectLineMapForStage(curArt, "high").length).toBeGreaterThan(0);

      expect(
        formatVariableHierarchyPrefix({
          name: "WS-ROOT",
          typeLabel: "GROUP",
          value: "",
          storageDetail: null,
          levelNumber: 1,
        }),
      ).toBe("01 ");
      expect(
        formatVariableHierarchyPrefix({
          name: "WS-CHILD",
          typeLabel: "PIC 9",
          value: "5",
          storageDetail: null,
          levelNumber: 5,
          depth: 1,
        }),
      ).toBe("  ├─ 05 ");
      expect(
        formatVariableDisplayValue({
          name: "WS-FMT",
          typeLabel: "PIC $9",
          value: "$5",
          numericValue: "5",
          storageDetail: null,
        }),
      ).toBe("$5 (dec 5)");
      expect(
        formatVariableStorageText({
          name: "WS-BCD",
          typeLabel: "COMP-3",
          value: "5",
          rawHex: "050C",
          storageDetail: null,
        }),
      ).toBe("0x050C");
      expect(
        formatVariableStorageText({
          name: "WS-EMPTY",
          typeLabel: "PIC X",
          value: "",
          storageDetail: null,
        }),
      ).toBe("—");
      expect(formatDebuggerStepProgress("olang", 7, 12)).toBe("step 7 / history 12");

      // ScrollIntoView with prefers-reduced-motion: true & false
      let lastScrollBehavior = "";
      const scrollContainer = document.createElement("code");
      const activeDiv = document.createElement("div");
      activeDiv.className = "code-line code-line--active-step";
      activeDiv.scrollIntoView = (arg?: boolean | ScrollIntoViewOptions): void => {
        if (typeof arg === "object" && arg.behavior !== undefined) {
          lastScrollBehavior = arg.behavior;
        }
      };
      scrollContainer.appendChild(activeDiv);
      document.body.appendChild(scrollContainer);
      Object.defineProperty(window, "matchMedia", {
        value: () => ({ matches: true }),
        configurable: true,
      });
      scrollActiveStepLineIntoView(scrollContainer);
      expect(lastScrollBehavior).toBe("auto");
      Object.defineProperty(window, "matchMedia", {
        value: () => ({ matches: false }),
        configurable: true,
      });
      scrollActiveStepLineIntoView(scrollContainer);
      expect(lastScrollBehavior).toBe("smooth");
      scrollContainer.remove();

      app.store.update({
        language: "olang",
        mlirStage: "high",
        artifact: {
          ...curArt,
          backendMode: "wasm",
          diagnostics: [
            {
              severity: "warning",
              code: "W1",
              message: "warn",
              line: 2,
              column: 1,
              endLine: 2,
              endColumn: 4,
            },
            {
              severity: "info",
              code: "I1",
              message: "info",
              line: 3,
              column: 1,
              endLine: 3,
              endColumn: 4,
            },
          ],
        },
        executionResult: {
          ok: false,
          exitCode: 1,
          stdout: "partial out",
          stderr: "err detail",
          durationMs: 1.5,
          screenOutput: "[COBOL 24x80 SCREEN SECTION]",
          exportedSymbols: ["compute"],
          svgPlot: "<svg/>",
        },
        debugSnapshot: {
          active: true,
          stopReason: "step",
          stepIndex: 0,
          totalSteps: 1,
          correlation: {
            sourceLine: 6,
            mlirRange: [3, 3],
            llvmRange: [4, 4],
            asmRange: [3, 3],
          },
          activeAsmInstruction: "nop",
          variables: [
            {
              name: "tmp",
              typeLabel: "int",
              value: "$13 (dec)",
              numericValue: "13",
              levelNumber: 5,
              depth: 1,
              badge: "COW rc=1",
              elements: ["10", "20"],
              rawHex: "130C",
              storageDetail: null,
            },
          ],
          callStack: [],
          stdoutSoFar: "",
        },
      });
      // Hover & copy while mlirStage === "high" + test non-empty stdoutSoFar & unmapped line 999 correlation fallbacks
      document.querySelector<HTMLElement>("#code-mlir .code-line[data-line='3']")?.dispatchEvent(
        new MouseEvent("mouseover", { bubbles: true }),
      );
      copyBtn?.click();
      app.store.update({
        hoveredCorrelation: {
          sourceLine: 999,
          mlirRange: [1, 1],
          llvmRange: [1, 1],
          asmRange: [1, 1],
        },
        debugSnapshot: {
          active: true,
          stopReason: "step",
          stepIndex: 1,
          totalSteps: 2,
          correlation: {
            sourceLine: 999,
            mlirRange: [1, 1],
            llvmRange: [1, 1],
            asmRange: [1, 1],
          },
          activeAsmInstruction: "nop",
          variables: [],
          callStack: [],
          stdoutSoFar: "non-empty step stdout\n",
        },
      });
      app.store.update({
        language: "coblang",
        mlirStage: "lowered",
        hoveredCorrelation: null,
        debugSnapshot: null,
      });
    }

    // Language, Standard, Example, Opt, and ASM Target dropdown transitions
    const langSelect = querySelect(document, "language-select");
    const stdSelect = querySelect(document, "standard-select");
    const exSelect = querySelect(document, "example-select");
    const optSelect = querySelect(document, "opt-select");
    const asmSelect = querySelect(document, "asm-target-select");

    if (langSelect !== null && stdSelect !== null && exSelect !== null && optSelect !== null && asmSelect !== null) {
      langSelect.value = "rook";
      langSelect.dispatchEvent(new Event("change"));
      await new Promise((r) => setTimeout(r, 20));
      expect(app.store.getState().language).toBe("rook");

      // Trigger standard era error by selecting r4.0 on R 4.6 pipe code!
      stdSelect.value = "r4.0";
      stdSelect.dispatchEvent(new Event("change"));
      await new Promise((r) => setTimeout(r, 20));
      expect(app.store.getState().artifact?.ok).toBe(false);

      // Run with errors -> switches to Diagnostics tab; click diagnostic button -> jumps cursor!
      await app.runNow();
      expect(app.store.getState().activeBottomTab).toBe("diagnostics");
      const diagBtn = document.querySelector<HTMLButtonElement>("#diagnostics-list .diag-item-btn");
      diagBtn?.click();

      // Switch to OCaml and select an example, opt level, and x86_64 ASM
      langSelect.value = "olang";
      langSelect.dispatchEvent(new Event("change"));
      await new Promise((r) => setTimeout(r, 20));

      exSelect.value = "ocaml-tailrec-sort";
      exSelect.dispatchEvent(new Event("change"));
      await new Promise((r) => setTimeout(r, 20));

      optSelect.value = "O2";
      optSelect.dispatchEvent(new Event("change"));
      asmSelect.value = "x86_64";
      asmSelect.dispatchEvent(new Event("change"));
      await new Promise((r) => setTimeout(r, 20));
      expect(app.store.getState().asmTarget).toBe("x86_64");

      // Invalid dropdown value guards
      const bogusLangOpt = document.createElement("option");
      bogusLangOpt.value = "invalid_lang";
      langSelect.appendChild(bogusLangOpt);
      langSelect.value = "invalid_lang";
      langSelect.dispatchEvent(new Event("change"));
      expect(app.store.getState().bannerError).toContain("Unsupported compiler language");

      queryButton(document, "error-banner-dismiss")?.click();
      expect(app.store.getState().bannerError).toBeNull();

      const bogusStdOpt = document.createElement("option");
      bogusStdOpt.value = "invalid_std";
      stdSelect.appendChild(bogusStdOpt);
      stdSelect.value = "invalid_std";
      stdSelect.dispatchEvent(new Event("change"));
      expect(app.store.getState().bannerError).not.toBeNull();

      // Custom/empty example select, invalid optSelect, invalid asmSelect
      exSelect.value = "";
      exSelect.dispatchEvent(new Event("change"));

      const bogusOpt = document.createElement("option");
      bogusOpt.value = "O9";
      optSelect.appendChild(bogusOpt);
      optSelect.value = "O9";
      optSelect.dispatchEvent(new Event("change"));

      const bogusAsm = document.createElement("option");
      bogusAsm.value = "mips";
      asmSelect.appendChild(bogusAsm);
      asmSelect.value = "mips";
      asmSelect.dispatchEvent(new Event("change"));
    }

    // Editor interactions: Escape focus release, Tab indent/Shift+Tab outdent, F9 breakpoint, gutter click/hover, typing, scroll
    const textarea = queryTextArea(document, "source-editor-textarea");
    if (textarea !== null) {
      textarea.focus();
      textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(app.store.getState().editorTabTrapped).toBe(false);
      // Tab while untrapped does NOT indent
      textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));

      textarea.value = 'let () = print_endline "edited"';
      textarea.dispatchEvent(new Event("input"));
      textarea.dispatchEvent(new Event("input")); // tests debounce timer clearTimeout while already trapped
      await new Promise((r) => setTimeout(r, 30));
      expect(app.store.getState().editorTabTrapped).toBe(true);

      // Position cursor on mapped line 1 and click to trigger non-null hoveredCorrelation update
      textarea.setSelectionRange(2, 2);
      textarea.dispatchEvent(new MouseEvent("click"));

      textarea.setSelectionRange(0, 0);
      textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
      expect(textarea.value.startsWith("  ")).toBe(true);
      textarea.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true }),
      );
      textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "F9", bubbles: true }));
      textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "F9", bubbles: true }));
      textarea.dispatchEvent(new MouseEvent("click"));
      textarea.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowDown" }));
      textarea.dispatchEvent(new Event("scroll"));
    }

    const gutterBtn = document.querySelector<HTMLButtonElement>("#editor-gutter .gutter-bp-btn");
    gutterBtn?.dispatchEvent(new MouseEvent("mouseenter"));
    gutterBtn?.click();
    gutterBtn?.click();

    // Drag-and-drop and file input upload (valid & empty invalid)
    const dropzone = document.getElementById("editor-dropzone");
    dropzone?.dispatchEvent(new Event("dragover", { bubbles: true, cancelable: true }));
    expect(dropzone?.dataset["dropActive"]).toBe("true");
    dropzone?.dispatchEvent(new Event("dragleave", { bubbles: true }));
    expect(dropzone?.dataset["dropActive"]).toBe("false");

    // Drop event without dataTransfer
    dropzone?.dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }));

    const goodUpload = new NodeFile(['cat("from drop")'], "dropped.R", { type: "text/plain" });
    const dropEvt = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(dropEvt, "dataTransfer", { value: { files: [goodUpload] } });
    dropzone?.dispatchEvent(dropEvt);
    await new Promise((r) => setTimeout(r, 25));
    expect(app.store.getState().language).toBe("rook");

    const emptyUpload = new NodeFile([], "empty.R", { type: "text/plain" });
    const badDropEvt = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(badDropEvt, "dataTransfer", { value: { files: [emptyUpload] } });
    dropzone?.dispatchEvent(badDropEvt);
    await new Promise((r) => setTimeout(r, 20));
    expect(app.store.getState().bannerError).toContain("empty.R");

    const uploadBtn = queryButton(document, "upload-btn");
    const uploadInput = queryInput(document, "file-upload-input");
    uploadBtn?.click();
    if (uploadInput !== null) {
      Object.defineProperty(uploadInput, "files", {
        value: [new NodeFile(['let () = print_endline "uploaded"'], "up.ml")],
        configurable: true,
      });
      uploadInput.dispatchEvent(new Event("change"));
      await new Promise((r) => setTimeout(r, 25));
      expect(app.store.getState().language).toBe("olang");

      Object.defineProperty(uploadInput, "files", {
        value: [],
        configurable: true,
      });
      uploadInput.dispatchEvent(new Event("change"));
      Object.defineProperty(uploadInput, "files", {
        value: undefined,
        configurable: true,
      });
      uploadInput.dispatchEvent(new Event("change"));

      Object.defineProperty(uploadInput, "files", {
        value: [new NodeFile([], "bad.ml")],
        configurable: true,
      });
      uploadInput.dispatchEvent(new Event("change"));
      await new Promise((r) => setTimeout(r, 20));
    }

    // Share URL generation + URL hashchange hydration (valid & malformed)
    queryButton(document, "share-btn")?.click();
    await new Promise((r) => setTimeout(r, 25));
    expect(window.location.hash.startsWith("#s=")).toBe(true);

    const customHash = await encodeShareHash({
      v: 1,
      lang: "coblang",
      std: "cobol2023",
      asm: "aarch64",
      opt: "O3",
      bp: [11],
      code: '>>SOURCE FORMAT IS FREE\nIDENTIFICATION DIVISION.\nPROGRAM-ID. T.\nPROCEDURE DIVISION.\nDISPLAY "SHARED".\nSTOP RUN.',
    });
    window.location.hash = customHash;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await new Promise((r) => setTimeout(r, 25));
    expect(app.store.getState().asmTarget).toBe("aarch64");

    window.location.hash = "#s=invalid.hash";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await new Promise((r) => setTimeout(r, 20));
    expect(app.store.getState().bannerError).toContain("Malformed");

    // Theme toggle, Mobile tabs, and Keyboard Splitters
    queryButton(document, "theme-btn")?.click();
    expect(app.store.getState().theme).toBe("light");
    queryButton(document, "theme-btn")?.click();
    expect(app.store.getState().theme).toBe("dark");

    queryButton(document, "mobile-tab-inspector")?.click();
    expect(app.store.getState().activeMobilePane).toBe("inspector");

    const vSplit = document.getElementById("vertical-splitter");
    vSplit?.removeAttribute("aria-valuenow");
    vSplit?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    vSplit?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    vSplit?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    const hSplit = document.getElementById("horizontal-splitter");
    hSplit?.removeAttribute("aria-valuenow");
    hSplit?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    hSplit?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    hSplit?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));

    // Global F8/F10/F11 while debugger is NOT active + Cmd+Enter (metaKey)
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "F8" }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "F10" }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "F11" }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true }));

    // Global keyboard shortcuts: Ctrl+Enter (Run), F5 (Debug Start), F10, F11, Shift+F11, Shift+F10, F8, and UI buttons
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true }));
    await new Promise((r) => setTimeout(r, 25));
    expect(app.store.getState().executionResult?.ok).toBe(true);

    queryButton(document, "run-btn")?.click();
    await new Promise((r) => setTimeout(r, 25));

    // Load multi-step example, click mapped COMPUTE line in editor, and drive full step-through debugger
    if (exSelect !== null) {
      exSelect.value = "cobol-compound-interest";
      exSelect.dispatchEvent(new Event("change"));
      await new Promise((r) => setTimeout(r, 25));
    }
    if (textarea !== null) {
      const computePos = textarea.value.indexOf("COMPUTE");
      textarea.setSelectionRange(computePos, computePos);
      textarea.dispatchEvent(new MouseEvent("click"));
      expect(app.store.getState().hoveredCorrelation?.sourceLine).toBe(11);
    }
    app.store.update({ breakpoints: [] });

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "F5" }));
    await new Promise((r) => setTimeout(r, 25));
    expect(app.store.getState().debugSnapshot?.active).toBe(true);

    // Dynamic F9 breakpoint sync while paused in active debug session!
    textarea?.dispatchEvent(new KeyboardEvent("keydown", { key: "F9", bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));
    expect(app.store.getState().debugSnapshot?.active).toBe(true);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "F11" }));
    await new Promise((r) => setTimeout(r, 20));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "F11", shiftKey: true }));
    await new Promise((r) => setTimeout(r, 20));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "F10" }));
    await new Promise((r) => setTimeout(r, 20));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "F8" }));
    await new Promise((r) => setTimeout(r, 20));

    queryButton(document, "debug-btn")?.click();
    await new Promise((r) => setTimeout(r, 20));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "F10", shiftKey: true }));
    await new Promise((r) => setTimeout(r, 20));

    queryButton(document, "dbg-start-btn")?.click();
    await new Promise((r) => setTimeout(r, 20));
    queryButton(document, "dbg-stop-btn")?.click();
    await new Promise((r) => setTimeout(r, 20));
    expect(app.store.getState().debugSnapshot?.active).toBe(false);

    // Trigger pending debounce timer right before dispose() to cover clearTimeout in dispose()
    if (textarea !== null) {
      textarea.value = "STOP RUN.";
      textarea.dispatchEvent(new Event("input"));
    }
    app.dispose();

    // Default options mountPassglassApp(doc, win)
    const defaultOptsApp = mountPassglassApp(document, window);
    await defaultOptsApp?.ready;
    defaultOptsApp?.dispose();
  });

  it("surfaces worker communication errors cleanly in the alert banner", async () => {
    installIndexHtmlDom();
    Reflect.deleteProperty(window.navigator, "clipboard");

    const failingWorkerFactory = (): WorkerTransport => {
      const transport: WorkerTransport = {
        onmessage: null,
        onerror: null,
        postMessage(req: WorkerRequestMessage): void {
          const failure = err({ kind: "WorkerProtocolFault" as const, detail: "simulated fault" });
          const resp: WorkerResponseMessage =
            req.type === "compile"
              ? { requestId: req.requestId, type: "compile", result: failure }
              : req.type === "run"
                ? { requestId: req.requestId, type: "run", result: failure }
                : { requestId: req.requestId, type: "debug", result: failure };
          transport.onmessage?.(new MessageEvent("message", { data: resp }));
        },
        terminate(): void {
          // no-op
        },
      };
      return transport;
    };

    const app = mountPassglassApp(document, window, { workerFactory: failingWorkerFactory });
    expect(app).not.toBeNull();
    if (app === null) {
      return;
    }
    await app.ready;
    expect(app.store.getState().bannerError).toContain("simulated fault");
    await app.runNow();
    await app.debugNow("step_into");
    await app.shareNow();
    queryButton(document, "copy-ir-btn")?.click();
    const ta = queryTextArea(document, "source-editor-textarea");
    if (ta !== null) {
      ta.value = "STOP RUN.";
      ta.dispatchEvent(new Event("input"));
    }
    app.dispose();

    // Default options mountPassglassApp(doc, win)
    const defaultOptsApp = mountPassglassApp(document, window);
    await defaultOptsApp?.ready;
    defaultOptsApp?.dispose();
  });
});
