/**
 * 判断键盘事件是否命中「实时预览原生表格任意行的最后一列单元格」的裸 Tab 键。
 * - 仅在普通 Tab（无 Shift/Ctrl/Alt/Meta 且非输入法合成态）时触发；
 * - 排除自动补全浮窗打开态，以及正文段落 / 表格外区域；
 * - 第 1 ~ 倒数第 2 列保留 Obsidian 原生 Tab 跨格切换。
 */
export function isTabLastColumnTrigger(event: KeyboardEvent, doc: Document = document): boolean {
  if (
    event.key !== "Tab" ||
    event.shiftKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.isComposing
  ) {
    return false;
  }

  if (doc.body?.querySelector(".suggestion-container")) {
    return false;
  }

  const targetEl =
    event.target instanceof Element
      ? event.target
      : doc.activeElement instanceof Element
        ? doc.activeElement
        : null;
  if (!targetEl) return false;

  const widget = targetEl.closest(".markdown-source-view.mod-cm6 .cm-table-widget");
  if (!widget) return false;

  const cellEditor = targetEl.closest(".table-cell-wrapper .cm-editor");
  if (!cellEditor || !widget.contains(cellEditor)) return false;

  const cell = targetEl.closest("th, td");
  if (!cell || !widget.contains(cell)) return false;

  const row = cell.closest("tr");
  if (!row) return false;

  const rowCells = Array.from(row.children).filter(
    (el): el is HTMLTableCellElement => el.tagName === "TH" || el.tagName === "TD"
  );
  return rowCells.length > 0 && rowCells[rowCells.length - 1] === cell;
}
