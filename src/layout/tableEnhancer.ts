import { EditorView } from "@codemirror/view";
import { TableProSettings } from "../types";
import { TableOverride, parseTableOverrideAboveLine, parseTableOverrideComment } from "./tableOverrides";

interface EnhancedTableRecord {
  kind: "native-lp" | "nested-lp" | "reading";
  scrollContainer: HTMLElement;
  table: HTMLTableElement;
  thead: HTMLTableSectionElement;
  anchor: HTMLDivElement;
  clip: HTMLDivElement;
  track: HTMLDivElement;
  cloneTable: HTMLTableElement;
  override: TableOverride | null;
  resizeObserver: ResizeObserver;
  theadObserver: MutationObserver;
  rafId: number | null;
  focusTimerId: number | null;
  onScroll: () => void;
  onFocusIn: (event: FocusEvent) => void;
  onKeyDown: (event: KeyboardEvent) => void;
  destroy: () => void;
}

/**
 * 负责全库（实时预览原生表、实时预览缩进表、阅读视图表）的：
 * 1) 正文参考宽度 --tp-ref-width 实测同步
 * 2) 同步克隆冻结表头镜像（不改变原生 <th> position: static，彻底消除选区/框选冲突）
 * 3) scroll-padding-top 与嵌套表左缩进余量保护
 */
export class TableEnhancer {
  private readonly getSettings: () => TableProSettings;
  private readonly records = new Map<HTMLTableElement, EnhancedTableRecord>();
  private readonly containerObservers = new Map<HTMLElement, ResizeObserver>();
  private readonly explicitOverrides = new WeakMap<HTMLTableElement, TableOverride | null>();
  private readonly domObserver: MutationObserver;
  private scanTimer: number | null = null;
  private overrideTimer: number | null = null;
  private destroyed = false;

  constructor(getSettings: () => TableProSettings) {
    this.getSettings = getSettings;
    this.domObserver = new MutationObserver((mutations) => {
      if (this.destroyed) return;
      for (const m of mutations) {
        if (m.target instanceof Element && m.target.closest(".tp-sticky-anchor")) {
          continue;
        }
        this.scheduleScan();
        return;
      }
    });
  }

  start(): void {
    this.domObserver.observe(document.body, { childList: true, subtree: true });
    this.scanAll();
  }

  refreshAll(): void {
    for (const record of this.records.values()) {
      this.syncOverride(record);
      this.syncHeaderClone(record);
      this.syncScrollState(record);
    }
    this.scanAll();
  }

  setTableOverride(table: HTMLTableElement, override: TableOverride | null): void {
    this.explicitOverrides.set(table, override);
    const existing = this.records.get(table);
    if (existing) {
      this.syncOverride(existing);
      this.syncHeaderClone(existing);
      this.syncScrollState(existing);
    }
  }

  scheduleOverrideRefresh(): void {
    if (this.overrideTimer !== null || this.destroyed) return;
    this.overrideTimer = window.setTimeout(() => {
      this.overrideTimer = null;
      if (this.destroyed) return;
      for (const record of this.records.values()) {
        if (this.syncOverride(record)) {
          this.syncHeaderClone(record);
          this.syncScrollState(record);
        }
      }
    }, 120);
  }

  scheduleScan(): void {
    if (this.scanTimer !== null || this.destroyed) return;
    this.scanTimer = window.setTimeout(() => {
      this.scanTimer = null;
      this.scanAll();
    }, 32);
  }

  enhanceElement(root: ParentNode): void {
    if (this.destroyed) return;
    this.observeRefWidthContainers(root);
    this.scanTablesIn(root);
  }

  destroy(): void {
    this.destroyed = true;
    this.domObserver.disconnect();
    if (this.scanTimer !== null) {
      window.clearTimeout(this.scanTimer);
      this.scanTimer = null;
    }
    if (this.overrideTimer !== null) {
      window.clearTimeout(this.overrideTimer);
      this.overrideTimer = null;
    }
    for (const record of this.records.values()) {
      record.destroy();
    }
    this.records.clear();
    for (const obs of this.containerObservers.values()) {
      obs.disconnect();
    }
    this.containerObservers.clear();
  }

  private scanAll(): void {
    if (this.destroyed) return;
    this.cleanupDisconnected();
    this.observeRefWidthContainers(document.body);
    this.scanTablesIn(document.body);
  }

  private cleanupDisconnected(): void {
    for (const [table, record] of this.records) {
      if (!table.isConnected || !record.scrollContainer.isConnected) {
        record.destroy();
        this.records.delete(table);
      }
    }
    for (const [el, obs] of this.containerObservers) {
      if (!el.isConnected) {
        obs.disconnect();
        this.containerObservers.delete(el);
      }
    }
  }

  private observeRefWidthContainers(root: ParentNode): void {
    const targets = root.querySelectorAll<HTMLElement>(
      ".markdown-source-view.mod-cm6 .cm-content, .markdown-preview-view .markdown-preview-section"
    );
    for (const container of targets) {
      if (container.closest(".cm-table-widget")) continue;
      if (this.containerObservers.has(container)) continue;

      const updateWidth = (): void => {
        const width = Math.floor(container.getBoundingClientRect().width);
        if (width > 0) {
          container.style.setProperty("--tp-ref-width", `${width}px`);
        }
      };
      updateWidth();

      const obs = new ResizeObserver(() => updateWidth());
      obs.observe(container);
      this.containerObservers.set(container, obs);
    }
  }

  private scanTablesIn(root: ParentNode): void {
    const tables = root.querySelectorAll<HTMLTableElement>(
      [
        ".markdown-source-view.mod-cm6 .cm-content > .cm-table-widget .table-wrapper > table",
        ".markdown-source-view.mod-cm6 .cm-line > .tp-nested-table > .tp-viewport table",
        ".markdown-preview-view .markdown-preview-section .el-table > table",
        ".markdown-preview-view .markdown-preview-section div:not(.callout-content):not(.markdown-preview-sizer) > table"
      ].join(", ")
    );

    for (const table of tables) {
      if (table.closest(".tp-sticky-anchor")) continue;
      if (this.records.has(table)) {
        const existing = this.records.get(table)!;
        if (existing.kind === "nested-lp") {
          this.syncNestedIndentBounds(existing.scrollContainer.parentElement);
        }
        if (this.syncOverride(existing)) {
          this.syncHeaderClone(existing);
          this.syncScrollState(existing);
        }
        continue;
      }

      const record = this.attachTable(table);
      if (record) {
        this.records.set(table, record);
      }
    }
  }

  private attachTable(table: HTMLTableElement): EnhancedTableRecord | null {
    const thead = table.tHead;
    if (!thead) return null;

    let kind: EnhancedTableRecord["kind"];
    let scrollContainer: HTMLElement | null = null;

    const nativeWidget = table.closest<HTMLElement>(".cm-content > .cm-table-widget");
    const nestedViewport = table.closest<HTMLElement>(".tp-nested-table > .tp-viewport");
    const previewWrapper = table.parentElement;

    if (nativeWidget && table.closest(".table-wrapper")) {
      kind = "native-lp";
      scrollContainer = nativeWidget;
    } else if (nestedViewport) {
      kind = "nested-lp";
      scrollContainer = nestedViewport;
      this.syncNestedIndentBounds(nestedViewport.parentElement);
    } else if (previewWrapper && previewWrapper.closest(".markdown-preview-section")) {
      kind = "reading";
      scrollContainer = previewWrapper;
    } else {
      return null;
    }

    const anchor = document.createElement("div");
    anchor.className = "tp-sticky-anchor";

    const clip = document.createElement("div");
    clip.className = "tp-sticky-clip";
    clip.setAttribute("aria-hidden", "true");

    const track = document.createElement("div");
    track.className = "tp-sticky-track";

    const cloneTable = document.createElement("table");
    cloneTable.className = "tp-sticky-table";

    track.appendChild(cloneTable);
    clip.appendChild(track);
    anchor.appendChild(clip);

    scrollContainer.prepend(anchor);

    const record: EnhancedTableRecord = {
      kind,
      scrollContainer,
      table,
      thead,
      anchor,
      clip,
      track,
      cloneTable,
      override: null,
      resizeObserver: null as unknown as ResizeObserver,
      theadObserver: null as unknown as MutationObserver,
      rafId: null,
      focusTimerId: null,
      onScroll: () => {
        if (record.rafId !== null) return;
        record.rafId = window.requestAnimationFrame(() => {
          record.rafId = null;
          this.syncScrollState(record);
        });
      },
      onFocusIn: (event: FocusEvent) => {
        if (kind !== "native-lp") return;
        const target = event.target instanceof Element ? event.target : null;
        if (!target || target.closest(".tp-sticky-anchor")) return;
        const cell = target.closest<HTMLTableCellElement>("th, td");
        if (!cell || !table.contains(cell)) return;
        this.scheduleEnsureCellInView(record, cell);
      },
      onKeyDown: (event: KeyboardEvent) => {
        if (kind !== "native-lp") return;
        if (
          event.key !== "ArrowUp" &&
          event.key !== "ArrowDown" &&
          event.key !== "ArrowLeft" &&
          event.key !== "ArrowRight" &&
          event.key !== "Home" &&
          event.key !== "End" &&
          event.key !== "PageUp" &&
          event.key !== "PageDown"
        ) {
          return;
        }
        const target = event.target instanceof Element ? event.target : document.activeElement;
        if (!(target instanceof Element) || target.closest(".tp-sticky-anchor")) return;
        const cell = target.closest<HTMLTableCellElement>("th, td");
        if (!cell || !table.contains(cell)) return;
        this.scheduleEnsureCellInView(record, cell);
      },
      destroy: () => {
        if (record.rafId !== null) {
          window.cancelAnimationFrame(record.rafId);
          record.rafId = null;
        }
        if (record.focusTimerId !== null) {
          window.clearTimeout(record.focusTimerId);
          record.focusTimerId = null;
        }
        scrollContainer.removeEventListener("scroll", record.onScroll);
        scrollContainer.removeEventListener("focusin", record.onFocusIn);
        scrollContainer.removeEventListener("keydown", record.onKeyDown);
        record.resizeObserver.disconnect();
        record.theadObserver.disconnect();
        scrollContainer.style.removeProperty("scroll-padding-top");
        scrollContainer.style.removeProperty("--tp-table-max-width");
        scrollContainer.style.removeProperty("--tp-table-max-height");
        scrollContainer.classList.remove(
          "tp-override-width-auto",
          "tp-override-height-on",
          "tp-override-height-off",
          "tp-override-header-on",
          "tp-override-header-off"
        );
        anchor.remove();
      }
    };

    // 点击冻结镜像表头时自动回滚到顶部并聚焦对应的真实表头单元格
    clip.addEventListener("mousedown", (event) => {
      if (event.button !== 0) return;
      const thTarget = (event.target as Element | null)?.closest("th");
      const thList = Array.from(cloneTable.querySelectorAll("th"));
      const colIdx = thTarget ? thList.indexOf(thTarget) : 0;

      event.preventDefault();
      event.stopPropagation();

      scrollContainer.scrollTop = 0;
      this.syncScrollState(record);

      const realTh = table.querySelectorAll<HTMLElement>("thead th")[Math.max(0, colIdx)];
      if (!realTh) return;
      if (kind === "native-lp") {
        const editable = realTh.querySelector<HTMLElement>(".cm-content, .table-cell-wrapper");
        (editable ?? realTh).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
        (editable ?? realTh).click();
      } else if (kind === "nested-lp") {
        table.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      }
    });

    scrollContainer.addEventListener("scroll", record.onScroll, { passive: true });
    scrollContainer.addEventListener("focusin", record.onFocusIn);
    scrollContainer.addEventListener("keydown", record.onKeyDown);

    record.resizeObserver = new ResizeObserver(() => {
      if (record.kind === "nested-lp") {
        this.syncNestedIndentBounds(record.scrollContainer.parentElement);
      }
      this.syncHeaderClone(record);
      this.syncScrollState(record);
      if (record.kind === "native-lp") {
        const active = document.activeElement;
        const activeCell = active instanceof Element ? active.closest<HTMLTableCellElement>("th, td") : null;
        if (activeCell && table.contains(activeCell)) {
          this.scheduleEnsureCellInView(record, activeCell);
        }
      }
    });
    record.resizeObserver.observe(table);
    record.resizeObserver.observe(scrollContainer);

    record.theadObserver = new MutationObserver(() => {
      this.syncHeaderClone(record);
      this.syncScrollState(record);
    });
    record.theadObserver.observe(thead, {
      childList: true,
      subtree: true,
      characterData: true
    });

    this.syncOverride(record);
    this.syncHeaderClone(record);
    this.syncScrollState(record);
    return record;
  }

  private scheduleEnsureCellInView(record: EnhancedTableRecord, cell: HTMLTableCellElement): void {
    if (record.focusTimerId !== null) {
      window.clearTimeout(record.focusTimerId);
    }
    // 使用宏任务在 Obsidian 同步执行完 receiveCellFocus/scrollIntoView 后立即补齐双向滚动，且不受无 vsync 帧调度限制
    record.focusTimerId = window.setTimeout(() => {
      record.focusTimerId = null;
      if (!cell.isConnected || !record.scrollContainer.isConnected) return;
      this.ensureCellInView(record, cell);
    }, 0);
  }

  /**
   * 补偿 Obsidian 原生仅滚动文档纵向（忽略 .cm-table-widget 自身纵向滚动）及横向未避让滚动条/冻结表头的局限。
   */
  ensureCellInView(record: EnhancedTableRecord, cell: HTMLTableCellElement): void {
    const { scrollContainer, table, thead } = record;
    const containerStyle = getComputedStyle(scrollContainer);
    const padTop = parseFloat(containerStyle.paddingTop) || 0;
    const padLeft = parseFloat(containerStyle.paddingLeft) || 0;
    const containerRect = scrollContainer.getBoundingClientRect();
    const cellRect = cell.getBoundingClientRect();

    let dx = 0;
    let dy = 0;

    if (scrollContainer.scrollWidth > scrollContainer.clientWidth + 1) {
      const visLeft = containerRect.left + scrollContainer.clientLeft + (cell.cellIndex === 0 ? padLeft : 0);
      const visRight = containerRect.left + scrollContainer.clientLeft + scrollContainer.clientWidth;
      const focusRect = this.getCaretRectInsideCell(cell, visRight - visLeft, Number.POSITIVE_INFINITY) ?? cellRect;

      if (focusRect.left < visLeft) {
        dx = focusRect.left - visLeft;
      } else if (focusRect.right > visRight) {
        dx = Math.min(focusRect.right - visRight, focusRect.left - visLeft);
      }
    }

    if (scrollContainer.scrollHeight > scrollContainer.clientHeight + 1) {
      const inHeader = Boolean(cell.closest("thead"));
      const stickyOffset = !inHeader && this.isStickyEffective(record) ? thead.getBoundingClientRect().height + 2 : 0;
      const visTop = containerRect.top + scrollContainer.clientTop + padTop + stickyOffset;
      const visBottom = containerRect.top + scrollContainer.clientTop + scrollContainer.clientHeight;
      const focusRect = this.getCaretRectInsideCell(cell, Number.POSITIVE_INFINITY, Math.max(24, visBottom - visTop)) ?? cellRect;

      if (focusRect.top < visTop) {
        dy = focusRect.top - visTop;
      } else if (focusRect.bottom > visBottom) {
        dy = Math.min(focusRect.bottom - visBottom, focusRect.top - visTop);
      }
    }

    if (Math.abs(dx) >= 1 || Math.abs(dy) >= 1) {
      scrollContainer.scrollBy(dx, dy);
      this.syncScrollState(record);
    }
  }

  private getCaretRectInsideCell(
    cell: HTMLTableCellElement,
    maxVisWidth: number,
    maxVisHeight: number
  ): DOMRect | null {
    const cellRect = cell.getBoundingClientRect();
    if (cellRect.width <= maxVisWidth && cellRect.height <= maxVisHeight) {
      return null;
    }
    const sel = cell.ownerDocument.getSelection();
    if (!sel || sel.rangeCount === 0) return null;
    const range = sel.getRangeAt(0);
    if (!cell.contains(range.startContainer)) return null;
    const caretRect = range.getBoundingClientRect();
    if (caretRect.width === 0 && caretRect.height === 0 && caretRect.top === 0 && caretRect.left === 0) {
      return null;
    }
    return caretRect;
  }

  private resolveOverride(record: EnhancedTableRecord): TableOverride | null {
    if (this.explicitOverrides.has(record.table)) {
      return this.explicitOverrides.get(record.table) ?? null;
    }

    if (record.kind === "native-lp" || record.kind === "nested-lp") {
      try {
        const cmView = EditorView.findFromDOM(record.scrollContainer);
        if (cmView) {
          const domTarget = record.kind === "nested-lp" ? record.scrollContainer.parentElement ?? record.scrollContainer : record.scrollContainer;
          const pos = cmView.posAtDOM(domTarget);
          const lineNo = cmView.state.doc.lineAt(pos).number;
          const fromDoc = parseTableOverrideAboveLine(cmView.state.doc, lineNo);
          if (fromDoc) return fromDoc;
        }
      } catch {
        // 独立无 CM 实例的测试环境忽略 posAtDOM 异常
      }
    }

    const rawDataset = record.scrollContainer.dataset.tpOverride ?? record.table.dataset.tpOverride;
    if (rawDataset) {
      return parseTableOverrideComment(`<!-- table: ${rawDataset} -->`);
    }
    return null;
  }

  private syncOverride(record: EnhancedTableRecord): boolean {
    const next = this.resolveOverride(record);
    const prevSerialized = JSON.stringify(record.override);
    const nextSerialized = JSON.stringify(next);
    record.override = next;

    const { scrollContainer } = record;
    if (next?.widthPercent !== undefined) {
      scrollContainer.style.setProperty("--tp-table-max-width", String(next.widthPercent));
    } else {
      scrollContainer.style.removeProperty("--tp-table-max-width");
    }
    scrollContainer.classList.toggle("tp-override-width-auto", next?.widthAuto === true);

    if (next?.heightCss) {
      scrollContainer.style.setProperty("--tp-table-max-height", next.heightCss);
    } else {
      scrollContainer.style.removeProperty("--tp-table-max-height");
    }
    scrollContainer.classList.toggle("tp-override-height-on", next?.heightEnabled === true);
    scrollContainer.classList.toggle("tp-override-height-off", next?.heightEnabled === false);
    scrollContainer.classList.toggle("tp-override-header-on", next?.styleHeader === true);
    scrollContainer.classList.toggle("tp-override-header-off", next?.styleHeader === false);

    return prevSerialized !== nextSerialized;
  }

  private isStickyEffective(record: EnhancedTableRecord): boolean {
    const settings = this.getSettings();
    const stickyEnabled = record.override?.sticky ?? settings.stickyHeader;
    const heightEnabled = record.override?.heightEnabled ?? settings.enableHeightLimit;
    return stickyEnabled && heightEnabled;
  }

  private syncNestedIndentBounds(host: HTMLElement | null): void {
    if (!host) return;
    const line = host.closest<HTMLElement>(".cm-line");
    if (!line) return;
    const indentPx = Math.max(0, Math.round(host.getBoundingClientRect().left - line.getBoundingClientRect().left));
    if (indentPx > 0 && !line.querySelector(":scope > .cm-indent")) {
      host.style.maxWidth = `calc(100% - ${indentPx}px)`;
    } else {
      host.style.removeProperty("max-width");
    }
  }

  private syncHeaderClone(record: EnhancedTableRecord): void {
    const { table, thead, cloneTable, scrollContainer } = record;

    if (!this.isStickyEffective(record)) {
      cloneTable.replaceChildren();
      scrollContainer.style.removeProperty("scroll-padding-top");
      return;
    }

    const clonedHead = thead.cloneNode(true) as HTMLTableSectionElement;
    // 清理原生拖拽手柄与嵌套 CM 编辑器多余属性，保留纯展示表头文本与样式
    clonedHead.querySelectorAll(".table-col-drag-handle, .cm-cursorLayer, .cm-selectionLayer").forEach((el) => el.remove());
    clonedHead.querySelectorAll<HTMLElement>("[contenteditable]").forEach((el) => el.removeAttribute("contenteditable"));

    const realThs = Array.from(thead.querySelectorAll<HTMLElement>("th"));
    const cloneThs = Array.from(clonedHead.querySelectorAll<HTMLElement>("th"));

    const tableRect = table.getBoundingClientRect();
    const theadRect = thead.getBoundingClientRect();
    if (tableRect.width <= 0 || theadRect.height <= 0) return;

    cloneTable.style.width = `${tableRect.width}px`;
    cloneTable.style.minWidth = `${tableRect.width}px`;
    cloneTable.style.maxWidth = `${tableRect.width}px`;

    for (let i = 0; i < cloneThs.length && i < realThs.length; i += 1) {
      const w = realThs[i].getBoundingClientRect().width;
      const h = realThs[i].getBoundingClientRect().height;
      const th = cloneThs[i];
      th.style.width = `${w}px`;
      th.style.minWidth = `${w}px`;
      th.style.maxWidth = `${w}px`;
      th.style.height = `${h}px`;
      th.classList.remove("is-selected", "top", "bottom", "start", "end");
    }

    cloneTable.replaceChildren(clonedHead);

    const padTop = parseFloat(getComputedStyle(scrollContainer).paddingTop) || 0;
    scrollContainer.style.scrollPaddingTop = `${Math.ceil(theadRect.height + padTop + 4)}px`;
  }

  private syncScrollState(record: EnhancedTableRecord): void {
    const { scrollContainer, anchor, clip, track, table } = record;

    const stickyActive =
      this.isStickyEffective(record) &&
      scrollContainer.scrollHeight > scrollContainer.clientHeight + 1 &&
      scrollContainer.scrollTop > 1;

    anchor.classList.toggle("is-sticky", stickyActive);
    clip.classList.toggle("is-active", stickyActive);

    if (!stickyActive) {
      anchor.classList.remove("is-active");
      return;
    }

    const containerStyle = getComputedStyle(scrollContainer);
    const padLeft = parseFloat(containerStyle.paddingLeft) || 0;
    const tableWidth = table.getBoundingClientRect().width;

    // 滚动状态下，滚动视口允许内容渲染并裁剪至 clientWidth（而非减去 padding-right）
    const leftBleed = Math.min(padLeft, scrollContainer.scrollLeft);
    const maxRightFromAnchor = Math.max(0, scrollContainer.clientWidth - padLeft);
    const visibleTableRightFromAnchor = Math.max(0, tableWidth - scrollContainer.scrollLeft);
    const rightExtent = Math.min(visibleTableRightFromAnchor, maxRightFromAnchor);

    anchor.style.setProperty("--tp-mask-left", `${-leftBleed}px`);
    anchor.style.setProperty("--tp-mask-width", `${leftBleed + rightExtent}px`);

    if (!record.cloneTable.tHead) {
      this.syncHeaderClone(record);
    }
    clip.style.marginLeft = `${-leftBleed}px`;
    clip.style.width = `${leftBleed + rightExtent}px`;
    track.style.transform = `translateX(${leftBleed - scrollContainer.scrollLeft}px)`;

    anchor.classList.add("is-active");
  }
}
