import type { DocLike } from "../nested/parser";

export interface TableOverride {
  widthPercent?: number;
  widthAuto?: boolean;
  heightEnabled?: boolean;
  heightCss?: string;
  sticky?: boolean;
  styleHeader?: boolean;
}

const OVERRIDE_COMMENT_RE = /^<!--\s*(?:table|tp)\s*:\s*([\s\S]*?)\s*-->$/i;
const TOKEN_PAIR_RE = /([a-zA-Z_-]+)\s*[:=]\s*([^\s,;]+)/g;

function parseBooleanToken(raw: string): boolean | undefined {
  const lower = raw.toLowerCase();
  if (lower === "on" || lower === "true" || lower === "yes" || lower === "1") return true;
  if (lower === "off" || lower === "false" || lower === "no" || lower === "0" || lower === "none") return false;
  return undefined;
}

/** 解析单行 HTML 注释中的单表排版覆盖指令。 */
export function parseTableOverrideComment(commentLine: string): TableOverride | null {
  const match = commentLine.trim().match(OVERRIDE_COMMENT_RE);
  if (!match) return null;

  const body = match[1] ?? "";
  const override: TableOverride = {};
  let matchedAny = false;

  for (const pair of body.matchAll(TOKEN_PAIR_RE)) {
    const key = (pair[1] ?? "").toLowerCase();
    const value = (pair[2] ?? "").trim();
    if (!value) continue;

    if (key === "width" || key === "w") {
      const lower = value.toLowerCase();
      if (lower === "auto" || lower === "none" || lower === "full" || lower === "off") {
        override.widthAuto = true;
        delete override.widthPercent;
        matchedAny = true;
      } else {
        const pctMatch = lower.match(/^(\d+(?:\.\d+)?)%?$/);
        if (pctMatch) {
          const parsed = Number(pctMatch[1]);
          if (Number.isFinite(parsed) && parsed >= 30 && parsed <= 500) {
            override.widthPercent = parsed;
            override.widthAuto = false;
            matchedAny = true;
          }
        }
      }
      continue;
    }

    if (key === "height" || key === "h") {
      const lower = value.toLowerCase();
      if (lower === "off" || lower === "none" || lower === "false" || lower === "full") {
        override.heightEnabled = false;
        delete override.heightCss;
        matchedAny = true;
      } else if (/^\d+(?:\.\d+)?(?:vh|px|em|rem)$/i.test(lower)) {
        override.heightEnabled = true;
        override.heightCss = lower;
        matchedAny = true;
      } else if (/^\d+$/.test(lower)) {
        override.heightEnabled = true;
        override.heightCss = `${lower}vh`;
        matchedAny = true;
      }
      continue;
    }

    if (key === "sticky" || key === "freeze") {
      const flag = parseBooleanToken(value);
      if (flag !== undefined) {
        override.sticky = flag;
        matchedAny = true;
      }
      continue;
    }

    if (key === "header" || key === "head") {
      const flag = parseBooleanToken(value);
      if (flag !== undefined) {
        override.styleHeader = flag;
        matchedAny = true;
      }
    }
  }

  return matchedAny ? override : null;
}

/** 从指定表格起始行（1-based）向上回溯紧邻的覆盖注释，中间允许存在空行。 */
export function parseTableOverrideAboveLine(doc: DocLike, tableStartLine: number): TableOverride | null {
  for (let n = tableStartLine - 1; n >= 1; n -= 1) {
    const trimmed = doc.line(n).text.trim();
    if (!trimmed) continue;
    return parseTableOverrideComment(trimmed);
  }
  return null;
}

/** 面向 Reading View 章节源码（0-based 行号）的便捷解析包装器。 */
export function parseTableOverrideInText(text: string, lineStartZeroBased: number): TableOverride | null {
  const lines = text.split(/\r?\n/);
  for (let i = lineStartZeroBased - 1; i >= 0; i -= 1) {
    const trimmed = (lines[i] ?? "").trim();
    if (!trimmed) continue;
    return parseTableOverrideComment(trimmed);
  }
  return null;
}
