// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception
/**
 * WAI-ARIA Authoring Practices compliant `role="tablist"` controller supporting
 * roving `tabindex`, `ArrowLeft`, `ArrowRight`, `Home`, `End`, and automatic panel toggling.
 *
 * @module src/ui/tabs
 */

import { atOrFallback } from "../domain.ts";

/** Callback fired whenever a tab with typed identifier `T` becomes active. */
export type TabSelectCallback<T extends string> = (tabId: T) => void;

/**
 * Manages keyboard navigation, ARIA attributes, and panel visibility for a tablist.
 */
export class TabListController<T extends string> {
  /** Ordered `<button role="tab">` elements belonging to this tablist. */
  private readonly tabs: readonly HTMLButtonElement[];

  /** Validator narrowing `data-tab` attribute values to `T`. */
  private readonly parseTabId: (raw: string) => T | null;

  /** Callback invoked when the user activates a tab via click or keyboard navigation. */
  private readonly onSelect: TabSelectCallback<T>;

  /**
   * Binds click and keyboard (`ArrowLeft`, `ArrowRight`, `Home`, `End`) handlers to `tablistEl`.
   *
   * @param tablistEl - Container element with `role="tablist"`.
   * @param parseTabId - Type-safe parser validating `button.dataset.tab`.
   * @param onSelect - Callback invoked whenever the active tab changes.
   */
  public constructor(
    tablistEl: HTMLElement,
    parseTabId: (raw: string) => T | null,
    onSelect: TabSelectCallback<T>,
  ) {
    this.tabs = Array.from(tablistEl.querySelectorAll<HTMLButtonElement>('button[role="tab"]'));
    this.parseTabId = parseTabId;
    this.onSelect = onSelect;

    for (const tabBtn of this.tabs) {
      tabBtn.addEventListener("click", () => {
        const id = this.parseTabId(tabBtn.getAttribute("data-tab") ?? "");
        if (id !== null) {
          this.setActiveTab(id, false);
          this.onSelect(id);
        }
      });

      tabBtn.addEventListener("keydown", (evt: KeyboardEvent) => {
        this.handleKeyDown(evt, tabBtn);
      });
    }
  }

  /**
   * Updates `aria-selected`, roving `tabindex`, and controlled `role="tabpanel"` `hidden` attributes.
   *
   * @param activeId - Tab identifier to mark selected.
   * @param moveDomFocus - When `true`, moves browser keyboard focus to the newly active tab button.
   */
  public setActiveTab(activeId: T, moveDomFocus: boolean): void {
    const doc = this.tabs[0]?.ownerDocument;
    for (const tabBtn of this.tabs) {
      const id = this.parseTabId(tabBtn.getAttribute("data-tab") ?? "");
      const isSelected = id === activeId;
      tabBtn.setAttribute("aria-selected", isSelected ? "true" : "false");
      tabBtn.tabIndex = isSelected ? 0 : -1;

      const panelId = tabBtn.getAttribute("aria-controls");
      if (panelId !== null && doc !== undefined) {
        const panel = doc.getElementById(panelId);
        if (panel?.getAttribute("role") === "tabpanel") {
          panel.hidden = !isSelected;
        }
      }

      if (isSelected && moveDomFocus) {
        tabBtn.focus();
      }
    }
  }

  /**
   * Handles WAI-ARIA roving keyboard focus keys (`ArrowRight`, `ArrowLeft`, `Home`, `End`).
   *
   * @param evt - Keyboard event dispatched on `currentBtn`.
   * @param currentBtn - Currently focused tab button.
   */
  private handleKeyDown(evt: KeyboardEvent, currentBtn: HTMLButtonElement): void {
    const count = this.tabs.length;
    const currentIdx = this.tabs.indexOf(currentBtn);
    let nextIdx = -1;

    if (evt.key === "ArrowRight") {
      nextIdx = (currentIdx + 1) % count;
    } else if (evt.key === "ArrowLeft") {
      nextIdx = (currentIdx - 1 + count) % count;
    } else if (evt.key === "Home") {
      nextIdx = 0;
    } else if (evt.key === "End") {
      nextIdx = count - 1;
    }

    if (nextIdx >= 0) {
      evt.preventDefault();
      const targetBtn = atOrFallback(this.tabs, nextIdx, currentBtn);
      const nextId = this.parseTabId(targetBtn.getAttribute("data-tab") ?? "");
      if (nextId !== null) {
        this.setActiveTab(nextId, true);
        this.onSelect(nextId);
      }
    }
  }
}
