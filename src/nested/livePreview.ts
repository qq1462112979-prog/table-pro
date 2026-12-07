import { App, MarkdownRenderChild, MarkdownRenderer, Menu, editorInfoField, editorLivePreviewField } from "obsidian";
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, WidgetType } from "@codemirror/view";
import type { Extension, Range } from "@codemirror/state";
import { CalloutRepairer } from "./calloutRepair";
import { IndentedTableMatch, parseIndentedTables } from "./parser";
import {
  TableMutationResult,
  appendColumn,
  appendRow,
  deleteColumnAt,
  deleteRowAt,
  insertColumnAt,
  insertRowAt,
  parseGfmTable,
  setColumnAlignment
} from "./tableEditor";

function isLivePreview(view: EditorView): boolean {
  try {
    if (view.state.field(editorLivePreviewField, false) === true) return true;
  } catch {
    // 忽略字段未挂载
  }
  return view.dom.closest(".markdown-source-view")?.classList.contains("is-live-preview") === true;
}

function getFilePath(view: EditorView): string {
  try {
    return view.state.field(editorInfoField, false)?.file?.path ?? "";
  } catch {
    return "";
  }
}

class NestedTableWidget extends WidgetType {
  private readonly app: App;
  private readonly match: IndentedTableMatch;
  private readonly sourcePath: string;
  private readonly onRendered?: (host: HTMLElement) => void;
  private renderChild: MarkdownRenderChild | null = null;
  private pendingRender: Promise<void> | null = null;
  private editTimer: number | null = null;

  constructor(
    app: App,
    match: IndentedTableMatch,
    sourcePath: string,
    onRendered?: (host: HTMLElement) => void
  ) {
    super();
    this.app = app;
    this.match = match;
    this.sourcePath = sourcePath;
    this.onRendered = onRendered;
  }

  eq(other: WidgetType): boolean {
    return (
      other instanceof NestedTableWidget &&
      other.match.from === this.match.from &&
      other.match.markdown === this.match.markdown &&
      other.match.indentColumns === this.match.indentColumns &&
      other.sourcePath === this.sourcePath
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const host = document.createElement("span");
    host.className = "tp-nested-table cm-embed-block markdown-rendered";
    host.setAttribute("contenteditable", "false");
    host.setAttribute("aria-busy", "true");

    const viewport = document.createElement("div");
    viewport.className = "tp-viewport";
    host.appendChild(viewport);

    const toolbar = this.createToolbar(view);
    host.appendChild(toolbar);

    const child = new MarkdownRenderChild(viewport);
    this.renderChild = child;
    child.load();
    this.pendingRender = this.renderInto(host, viewport, view, child);

    host.addEventListener("mousedown", (event) => {
      if (event.button !== 0) return;
      const target = event.target;
      if (target instanceof Element && target.closest("a, button, input, textarea, select, .tp-nested-toolbar, .tp-sticky-clip")) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();

      const cell = target instanceof Element ? target.closest("th, td") : null;
      const lineOffset = this.resolveTargetLineOffset(cell);
      const targetLineNo = Math.min(view.state.doc.lines, this.match.startLine + lineOffset);
      const anchor = view.state.doc.line(targetLineNo).from + this.match.indent.length;

      if (this.editTimer !== null) window.clearTimeout(this.editTimer);
      this.editTimer = window.setTimeout(() => {
        this.editTimer = null;
        view.dispatch({
          selection: { anchor },
          scrollIntoView: true
        });
        view.focus();
      }, 0);
    });

    host.addEventListener("contextmenu", (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const cell = target.closest<HTMLTableCellElement>("th, td");
      if (!cell || !viewport.contains(cell)) return;
      event.preventDefault();
      event.stopPropagation();
      this.openCellContextMenu(event, view, cell);
    });

    return host;
  }

  ignoreEvent(event: Event): boolean {
    const target = event.target;
    if (event.type === "contextmenu") return true;
    if (target instanceof Element && target.closest(".tp-nested-toolbar")) return true;
    return false;
  }

  private createToolbar(view: EditorView): HTMLDivElement {
    const toolbar = document.createElement("div");
    toolbar.className = "tp-nested-toolbar";

    const addActionBtn = (label: string, title: string, onClick: () => void): HTMLButtonElement => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "tp-nested-tool-btn";
      btn.textContent = label;
      btn.title = title;
      btn.addEventListener("mousedown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
      });
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        onClick();
      });
      return btn;
    };

    toolbar.appendChild(
      addActionBtn("+ 行", "在嵌套表格末尾添加一行", () => {
        this.applyMutation(view, appendRow(this.match.markdown, this.match.indent), false);
      })
    );
    toolbar.appendChild(
      addActionBtn("+ 列", "在嵌套表格右侧添加一列", () => {
        this.applyMutation(view, appendColumn(this.match.markdown, this.match.indent), false);
      })
    );
    toolbar.appendChild(
      addActionBtn("源码", "展开并编辑 Markdown 源码", () => {
        view.dispatch({
          selection: { anchor: this.match.contentFrom },
          scrollIntoView: true
        });
        view.focus();
      })
    );

    return toolbar;
  }

  private resolveTargetLineOffset(cell: Element | null): number {
    if (!cell) return 0;
    const row = cell.closest("tr");
    if (!row) return 0;
    if (row.closest("thead")) return 0;
    const tbody = row.closest("tbody");
    if (!tbody) return 0;
    const bodyRows = Array.from(tbody.querySelectorAll("tr"));
    const bodyIndex = bodyRows.indexOf(row);
    return bodyIndex >= 0 ? 2 + bodyIndex : 0;
  }

  private resolveCellPosition(cell: HTMLTableCellElement): {
    isHeader: boolean;
    bodyRowIndex: number;
    colIndex: number;
  } {
    const row = cell.closest("tr");
    const colIndex = row ? Array.from(row.children).indexOf(cell) : 0;
    if (!row || row.closest("thead")) {
      return { isHeader: true, bodyRowIndex: -1, colIndex: Math.max(0, colIndex) };
    }
    const tbody = row.closest("tbody");
    const bodyRows = tbody ? Array.from(tbody.querySelectorAll("tr")) : [];
    const bodyRowIndex = bodyRows.indexOf(row);
    return { isHeader: false, bodyRowIndex: Math.max(0, bodyRowIndex), colIndex: Math.max(0, colIndex) };
  }

  private applyMutation(view: EditorView, result: TableMutationResult | null, enterEditMode: boolean): void {
    if (!result) return;
    const { from, to, indent } = this.match;
    if (to > view.state.doc.length) return;

    if (enterEditMode) {
      const lines = result.fullText.split("\n");
      let offset = 0;
      for (let i = 0; i < result.targetLineOffset && i < lines.length; i += 1) {
        offset += (lines[i]?.length ?? 0) + 1;
      }
      const anchor = from + offset + indent.length;
      view.dispatch({
        changes: { from, to, insert: result.fullText },
        selection: { anchor },
        scrollIntoView: true
      });
      view.focus();
      return;
    }

    view.dispatch({
      changes: { from, to, insert: result.fullText }
    });
  }

  private openCellContextMenu(event: MouseEvent, view: EditorView, cell: HTMLTableCellElement): void {
    const { isHeader, bodyRowIndex, colIndex } = this.resolveCellPosition(cell);
    const parsed = parseGfmTable(this.match.markdown);
    const colCount = parsed?.headers.length ?? 1;
    const menu = new Menu();

    if (isHeader) {
      menu.addItem((item) =>
        item
          .setTitle("在下方插入首行")
          .setIcon("plus")
          .onClick(() =>
            this.applyMutation(view, insertRowAt(this.match.markdown, this.match.indent, 0, "before"), false)
          )
      );
    } else {
      menu.addItem((item) =>
        item
          .setTitle("在上方插入行")
          .setIcon("arrow-up")
          .onClick(() =>
            this.applyMutation(view, insertRowAt(this.match.markdown, this.match.indent, bodyRowIndex, "before"), false)
          )
      );
      menu.addItem((item) =>
        item
          .setTitle("在下方插入行")
          .setIcon("arrow-down")
          .onClick(() =>
            this.applyMutation(view, insertRowAt(this.match.markdown, this.match.indent, bodyRowIndex, "after"), false)
          )
      );
      menu.addItem((item) =>
        item
          .setTitle("删除当前行")
          .setIcon("trash-2")
          .onClick(() =>
            this.applyMutation(view, deleteRowAt(this.match.markdown, this.match.indent, bodyRowIndex), false)
          )
      );
    }

    menu.addSeparator();

    menu.addItem((item) =>
      item
        .setTitle("在左侧插入列")
        .setIcon("arrow-left")
        .onClick(() =>
          this.applyMutation(view, insertColumnAt(this.match.markdown, this.match.indent, colIndex, "before"), false)
        )
    );
    menu.addItem((item) =>
      item
        .setTitle("在右侧插入列")
        .setIcon("arrow-right")
        .onClick(() =>
          this.applyMutation(view, insertColumnAt(this.match.markdown, this.match.indent, colIndex, "after"), false)
        )
    );
    if (colCount > 1) {
      menu.addItem((item) =>
        item
          .setTitle("删除当前列")
          .setIcon("trash-2")
          .onClick(() => this.applyMutation(view, deleteColumnAt(this.match.markdown, this.match.indent, colIndex), false))
      );
    }

    menu.addSeparator();

    menu.addItem((item) =>
      item
        .setTitle("列左对齐")
        .setIcon("align-left")
        .onClick(() =>
          this.applyMutation(view, setColumnAlignment(this.match.markdown, this.match.indent, colIndex, "left"), false)
        )
    );
    menu.addItem((item) =>
      item
        .setTitle("列居中对齐")
        .setIcon("align-center")
        .onClick(() =>
          this.applyMutation(view, setColumnAlignment(this.match.markdown, this.match.indent, colIndex, "center"), false)
        )
    );
    menu.addItem((item) =>
      item
        .setTitle("列右对齐")
        .setIcon("align-right")
        .onClick(() =>
          this.applyMutation(view, setColumnAlignment(this.match.markdown, this.match.indent, colIndex, "right"), false)
        )
    );

    menu.addSeparator();

    menu.addItem((item) =>
      item
        .setTitle("编辑 Markdown 源码")
        .setIcon("code")
        .onClick(() => {
          const lineOffset = isHeader ? 0 : 2 + bodyRowIndex;
          const targetLineNo = Math.min(view.state.doc.lines, this.match.startLine + lineOffset);
          const anchor = view.state.doc.line(targetLineNo).from + this.match.indent.length;
          view.dispatch({
            selection: { anchor },
            scrollIntoView: true
          });
          view.focus();
        })
    );

    menu.showAtMouseEvent(event);
  }

  destroy(): void {
    if (this.editTimer !== null) {
      window.clearTimeout(this.editTimer);
      this.editTimer = null;
    }
    const cleanup = (): void => {
      this.renderChild?.unload();
      this.renderChild = null;
    };
    if (this.pendingRender) {
      void this.pendingRender.finally(cleanup);
    } else {
      cleanup();
    }
  }

  private async renderInto(
    host: HTMLElement,
    viewport: HTMLElement,
    view: EditorView,
    child: MarkdownRenderChild
  ): Promise<void> {
    try {
      await MarkdownRenderer.render(this.app, this.match.markdown, viewport, this.sourcePath, child);
      if (!viewport.querySelector("table")) {
        throw new Error("MarkdownRenderer 未输出 table 元素");
      }
      this.onRendered?.(host);
    } catch (err) {
      console.error("[table-pro] 缩进表格渲染失败:", err);
      viewport.replaceChildren();
      const pre = document.createElement("pre");
      pre.textContent = this.match.markdown;
      viewport.appendChild(pre);
      host.classList.add("tp-render-error");
    } finally {
      host.setAttribute("aria-busy", "false");
      if (host.isConnected) {
        view.requestMeasure();
      }
    }
  }
}

function selectionIntersects(view: EditorView, from: number, to: number): boolean {
  return view.state.selection.ranges.some((range) => range.from <= to && range.to >= from);
}

export interface NestedLivePreviewOptions {
  isNestedTablesEnabled: () => boolean;
  isCalloutRepairEnabled: () => boolean;
  onTableWidgetRendered?: (host: HTMLElement) => void;
}

export function createNestedLivePreviewExtension(app: App, options: NestedLivePreviewOptions): Extension {
  return ViewPlugin.define(
    (view) => {
      let tables: IndentedTableMatch[] = options.isNestedTablesEnabled() ? parseIndentedTables(view.state.doc) : [];
      const calloutRepairer = new CalloutRepairer(view, app, options.isCalloutRepairEnabled);

      const buildDecorations = (): DecorationSet => {
        if (!options.isNestedTablesEnabled() || !isLivePreview(view)) {
          return Decoration.none;
        }
        const sourcePath = getFilePath(view);
        const ranges: Range<Decoration>[] = [];
        for (const match of tables) {
          if (selectionIntersects(view, match.from, match.to)) continue;
          const firstLineEnd = view.state.doc.line(match.startLine).to;
          ranges.push(
            Decoration.replace({
              widget: new NestedTableWidget(app, match, sourcePath, options.onTableWidgetRendered)
            }).range(match.contentFrom, firstLineEnd)
          );
          for (let lineNo = match.startLine + 1; lineNo <= match.endLine; lineNo += 1) {
            ranges.push(
              Decoration.line({ class: "tp-hidden-table-line" }).range(view.state.doc.line(lineNo).from)
            );
          }
        }
        return Decoration.set(ranges, true);
      };

      return {
        decorations: buildDecorations(),
        update(update: ViewUpdate): void {
          const nestedEnabled = options.isNestedTablesEnabled();
          const livePreviewChanged =
            update.startState.field(editorLivePreviewField, false) !==
            update.state.field(editorLivePreviewField, false);
          if (update.docChanged) {
            tables = nestedEnabled ? parseIndentedTables(update.state.doc) : [];
          } else if (nestedEnabled && tables.length === 0) {
            tables = parseIndentedTables(update.state.doc);
          }
          if (!nestedEnabled) {
            this.decorations = Decoration.none;
          } else if (update.docChanged || update.selectionSet || update.viewportChanged || livePreviewChanged) {
            this.decorations = buildDecorations();
          }
          calloutRepairer.schedule();
        },
        destroy(): void {
          calloutRepairer.destroy();
        }
      };
    },
    { decorations: (plugin) => plugin.decorations }
  );
}
