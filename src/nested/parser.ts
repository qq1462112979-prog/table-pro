export interface DocLineLike {
  readonly text: string;
  readonly from: number;
  readonly to: number;
}

export interface DocLike {
  readonly lines: number;
  line(n: number): DocLineLike;
}

export interface IndentedTableMatch {
  startLine: number;
  endLine: number;
  from: number;
  contentFrom: number;
  to: number;
  indent: string;
  indentColumns: number;
  markdown: string;
}

const DELIMITER_CELL_RE = /^:?-{3,}:?$/;
const LIST_MARKER_RE = /^[ \t]*(?:[-+*]|\d+[.)])\s+/;
const FENCE_OPEN_RE = /^[ \t]*(`{3,}|~{3,})/;
const INDENTED_LINE_RE = /^([ \t]+)(.*)$/;

/** 计算前导空白字符对应的视觉列宽（Tab 按 4 列对齐）。 */
export function measureIndentColumns(line: string, tabWidth = 4): number {
  let cols = 0;
  for (const ch of line) {
    if (ch === " ") {
      cols += 1;
    } else if (ch === "\t") {
      cols += tabWidth - (cols % tabWidth);
    } else {
      break;
    }
  }
  return cols;
}

function isEscaped(text: string, index: number): boolean {
  let backslashes = 0;
  for (let i = index - 1; i >= 0 && text.charAt(i) === "\\"; i -= 1) {
    backslashes += 1;
  }
  return backslashes % 2 === 1;
}

export function splitTableCells(rawContent: string): string[] | null {
  let trimmed = rawContent.trim();
  if (!trimmed) return null;

  const hasLeadingPipe = trimmed.startsWith("|");
  const hasTrailingPipe = trimmed.endsWith("|") && !isEscaped(trimmed, trimmed.length - 1);
  if (hasLeadingPipe) trimmed = trimmed.slice(1);
  if (hasTrailingPipe) trimmed = trimmed.slice(0, -1);

  const cells: string[] = [];
  let current = "";
  let foundPipe = false;

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed.charAt(i);
    if (ch === "|" && !isEscaped(trimmed, i)) {
      cells.push(current.trim());
      current = "";
      foundPipe = true;
    } else {
      current += ch;
    }
  }

  if (foundPipe) {
    cells.push(current.trim());
    return cells;
  }
  return hasLeadingPipe && hasTrailingPipe ? [trimmed.trim()] : null;
}

interface ParsedRow {
  indent: string;
  cells: string[];
}

function parseIndentedTableRow(lineText: string): ParsedRow | null {
  const match = lineText.match(INDENTED_LINE_RE);
  if (!match) return null;
  const indent = match[1];
  const content = match[2];
  if (indent === undefined || content === undefined) return null;
  const cells = splitTableCells(content);
  return cells ? { indent, cells } : null;
}

function isDelimiterRow(row: ParsedRow): boolean {
  return row.cells.every((cell) => DELIMITER_CELL_RE.test(cell));
}

function parseFenceOpen(lineText: string): { char: string; length: number } | null {
  const fence = lineText.match(FENCE_OPEN_RE)?.[1];
  return fence ? { char: fence.charAt(0), length: fence.length } : null;
}

function isFenceClose(lineText: string, open: { char: string; length: number }): boolean {
  const trimmed = lineText.trim();
  return trimmed.length >= open.length && Array.from(trimmed).every((ch) => ch === open.char);
}

function hasParentListItem(doc: DocLike, startLine: number, indentColumns: number): boolean {
  for (let n = startLine - 1; n >= 1; n -= 1) {
    const text = doc.line(n).text;
    if (!text.trim()) continue;
    if (measureIndentColumns(text) >= indentColumns) continue;
    return LIST_MARKER_RE.test(text);
  }
  return false;
}

/** 扫描文档中嵌套在列表项内部的 GFM 缩进管道表格，跳过围栏代码块与 Frontmatter。 */
export function parseIndentedTables(doc: DocLike): IndentedTableMatch[] {
  const matches: IndentedTableMatch[] = [];
  let activeFence: { char: string; length: number } | null = null;
  let startAt = 1;

  if (doc.lines >= 2 && doc.line(1).text.trim() === "---") {
    for (let n = 2; n <= doc.lines; n += 1) {
      const t = doc.line(n).text.trim();
      if (t === "---" || t === "...") {
        startAt = n + 1;
        break;
      }
    }
  }

  for (let n = startAt; n <= doc.lines; n += 1) {
    const line = doc.line(n);
    if (activeFence) {
      if (isFenceClose(line.text, activeFence)) {
        activeFence = null;
      }
      continue;
    }

    const fence = parseFenceOpen(line.text);
    if (fence) {
      activeFence = fence;
      continue;
    }

    if (n === doc.lines) continue;
    const header = parseIndentedTableRow(line.text);
    if (!header) continue;

    const delimiter = parseIndentedTableRow(doc.line(n + 1).text);
    if (
      !delimiter ||
      delimiter.indent !== header.indent ||
      delimiter.cells.length !== header.cells.length ||
      !isDelimiterRow(delimiter)
    ) {
      continue;
    }

    const indent = header.indent;
    const indentColumns = measureIndentColumns(indent);
    if (!hasParentListItem(doc, n, indentColumns)) continue;

    let endLine = n + 1;
    while (endLine < doc.lines) {
      const nextRow = parseIndentedTableRow(doc.line(endLine + 1).text);
      if (!nextRow || nextRow.indent !== indent) break;
      endLine += 1;
    }

    const bodyLines: string[] = [];
    for (let k = n; k <= endLine; k += 1) {
      bodyLines.push(doc.line(k).text.slice(indent.length));
    }

    matches.push({
      startLine: n,
      endLine,
      from: line.from,
      contentFrom: line.from + indent.length,
      to: doc.line(endLine).to,
      indent,
      indentColumns,
      markdown: bodyLines.join("\n")
    });

    n = endLine;
  }

  return matches;
}
