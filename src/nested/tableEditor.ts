import { splitTableCells } from "./parser";

export type ColumnAlignment = "none" | "left" | "center" | "right";

export interface ParsedGfmTable {
  headers: string[];
  alignments: ColumnAlignment[];
  rows: string[][];
}

export interface TableMutationResult {
  markdown: string;
  fullText: string;
  targetLineOffset: number;
}

const ALIGN_TO_DELIMITER: Record<ColumnAlignment, string> = {
  none: "---",
  left: ":---",
  center: ":---:",
  right: "---:"
};

function parseAlignment(delimiterCell: string): ColumnAlignment {
  const trimmed = delimiterCell.trim();
  const left = trimmed.startsWith(":");
  const right = trimmed.endsWith(":");
  if (left && right) return "center";
  if (left) return "left";
  if (right) return "right";
  return "none";
}

function normalizeRowLength(cells: string[], colCount: number): string[] {
  const next = cells.slice(0, colCount);
  while (next.length < colCount) {
    next.push("");
  }
  return next;
}

function formatRow(cells: string[]): string {
  return `| ${cells.map((cell) => cell.trim()).join(" | ")} |`;
}

function serializeGfmTable(table: ParsedGfmTable, indent: string, targetLineOffset = 0): TableMutationResult {
  const delimiterRow = table.alignments.map((align) => ALIGN_TO_DELIMITER[align]);
  const rawLines = [
    formatRow(table.headers),
    formatRow(delimiterRow),
    ...table.rows.map((row) => formatRow(row))
  ];
  const markdown = rawLines.join("\n");
  const fullText = rawLines.map((line) => `${indent}${line}`).join("\n");
  return {
    markdown,
    fullText,
    targetLineOffset: Math.max(0, Math.min(rawLines.length - 1, targetLineOffset))
  };
}

/** 解析纯 GFM 表格文本为列头、对齐方式与表体二维结构。 */
export function parseGfmTable(markdown: string): ParsedGfmTable | null {
  const lines = markdown.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length < 2) return null;

  const headers = splitTableCells(lines[0] ?? "");
  const delimiters = splitTableCells(lines[1] ?? "");
  if (!headers || !delimiters || headers.length === 0 || delimiters.length !== headers.length) {
    return null;
  }

  const colCount = headers.length;
  const alignments = delimiters.map(parseAlignment);
  const rows: string[][] = [];

  for (let i = 2; i < lines.length; i += 1) {
    const parsed = splitTableCells(lines[i] ?? "");
    if (!parsed) return null;
    rows.push(normalizeRowLength(parsed, colCount));
  }

  return {
    headers: normalizeRowLength(headers, colCount),
    alignments,
    rows
  };
}

function emptyRow(colCount: number): string[] {
  return Array.from({ length: colCount }, () => "");
}

/** 在缩进表格末尾追加一行。 */
export function appendRow(markdown: string, indent: string): TableMutationResult | null {
  const table = parseGfmTable(markdown);
  if (!table) return null;
  table.rows.push(emptyRow(table.headers.length));
  return serializeGfmTable(table, indent, 2 + table.rows.length - 1);
}

/** 在指定表体行上方或下方插入新行。 */
export function insertRowAt(
  markdown: string,
  indent: string,
  bodyRowIndex: number,
  position: "before" | "after"
): TableMutationResult | null {
  const table = parseGfmTable(markdown);
  if (!table) return null;
  const clamped = Math.max(0, Math.min(table.rows.length, bodyRowIndex));
  const insertIdx = position === "before" ? clamped : Math.min(table.rows.length, clamped + 1);
  table.rows.splice(insertIdx, 0, emptyRow(table.headers.length));
  return serializeGfmTable(table, indent, 2 + insertIdx);
}

/** 删除指定表体行（不删除表头与分隔行）。 */
export function deleteRowAt(markdown: string, indent: string, bodyRowIndex: number): TableMutationResult | null {
  const table = parseGfmTable(markdown);
  if (!table || bodyRowIndex < 0 || bodyRowIndex >= table.rows.length) return null;
  table.rows.splice(bodyRowIndex, 1);
  return serializeGfmTable(table, indent, Math.max(0, 2 + bodyRowIndex - 1));
}

/** 在缩进表格最右侧追加一列。 */
export function appendColumn(markdown: string, indent: string): TableMutationResult | null {
  const table = parseGfmTable(markdown);
  if (!table) return null;
  const colIdx = table.headers.length;
  table.headers.push(`列${colIdx + 1}`);
  table.alignments.push("none");
  for (const row of table.rows) {
    row.push("");
  }
  return serializeGfmTable(table, indent, 0);
}

/** 在指定列左侧或右侧插入新列。 */
export function insertColumnAt(
  markdown: string,
  indent: string,
  colIndex: number,
  position: "before" | "after"
): TableMutationResult | null {
  const table = parseGfmTable(markdown);
  if (!table) return null;
  const clamped = Math.max(0, Math.min(table.headers.length, colIndex));
  const insertIdx = position === "before" ? clamped : Math.min(table.headers.length, clamped + 1);
  table.headers.splice(insertIdx, 0, `列${table.headers.length + 1}`);
  table.alignments.splice(insertIdx, 0, "none");
  for (const row of table.rows) {
    row.splice(insertIdx, 0, "");
  }
  return serializeGfmTable(table, indent, 0);
}

/** 删除指定列（至少保留 1 列以防止破坏表格结构）。 */
export function deleteColumnAt(markdown: string, indent: string, colIndex: number): TableMutationResult | null {
  const table = parseGfmTable(markdown);
  if (!table || table.headers.length <= 1 || colIndex < 0 || colIndex >= table.headers.length) {
    return null;
  }
  table.headers.splice(colIndex, 1);
  table.alignments.splice(colIndex, 1);
  for (const row of table.rows) {
    row.splice(colIndex, 1);
  }
  return serializeGfmTable(table, indent, 0);
}

/** 修改指定列的 Markdown 对齐标记。 */
export function setColumnAlignment(
  markdown: string,
  indent: string,
  colIndex: number,
  align: ColumnAlignment
): TableMutationResult | null {
  const table = parseGfmTable(markdown);
  if (!table || colIndex < 0 || colIndex >= table.alignments.length) return null;
  table.alignments[colIndex] = align;
  return serializeGfmTable(table, indent, 1);
}
