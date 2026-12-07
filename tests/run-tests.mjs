import assert from "node:assert/strict";
import esbuild from "esbuild";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

async function loadTsModule(entryPoint) {
  const safeName = entryPoint.replace(/[^a-zA-Z0-9]+/g, "-");
  const outFile = join(tmpdir(), `table-pro-${safeName}-${Date.now()}.mjs`);
  await esbuild.build({
    entryPoints: [entryPoint],
    outfile: outFile,
    bundle: true,
    format: "esm",
    target: "node22"
  });
  try {
    return await import(`file:///${outFile.replace(/\\/g, "/")}`);
  } finally {
    rmSync(outFile, { force: true });
  }
}

const { parseIndentedTables, measureIndentColumns } = await loadTsModule("src/nested/parser.ts");
const {
  appendRow,
  insertRowAt,
  deleteRowAt,
  appendColumn,
  insertColumnAt,
  deleteColumnAt,
  setColumnAlignment
} = await loadTsModule("src/nested/tableEditor.ts");
const {
  parseTableOverrideComment,
  parseTableOverrideAboveLine,
  parseTableOverrideInText
} = await loadTsModule("src/layout/tableOverrides.ts");

function makeDoc(source) {
  const lines = source.split("\n");
  const records = [];
  let offset = 0;
  for (const text of lines) {
    const from = offset;
    const to = from + text.length;
    records.push({ text, from, to });
    offset = to + 1;
  }
  return {
    lines: records.length,
    line(n) {
      return records[n - 1];
    }
  };
}

// 1. 列表下带空行的缩进表格
{
  const src = [
    "- 父级",
    "  - 子级",
    "",
    "    | 列1 | 列2 |",
    "    | --- | --- |",
    "    | A | B |",
    "",
    "    后续正文"
  ].join("\n");
  const matches = parseIndentedTables(makeDoc(src));
  assert.equal(matches.length, 1);
  assert.equal(matches[0].startLine, 4);
  assert.equal(matches[0].endLine, 6);
  assert.equal(matches[0].indent, "    ");
  assert.equal(matches[0].indentColumns, 4);
  assert.equal(matches[0].markdown, "| 列1 | 列2 |\n| --- | --- |\n| A | B |");
}

// 2. 列表下无空行的缩进表格也应识别
{
  const src = [
    "1. 有序列表",
    "   | A | B |",
    "   | :--- | ---: |",
    "   | 1 | 2 |"
  ].join("\n");
  const matches = parseIndentedTables(makeDoc(src));
  assert.equal(matches.length, 1);
  assert.equal(matches[0].indentColumns, 3);
}

// 3. 顶格普通表格必须跳过（保留 Obsidian 原生表格编辑器）
{
  const src = [
    "- 列表",
    "",
    "| 顶格 | 表格 |",
    "| --- | --- |",
    "| 1 | 2 |"
  ].join("\n");
  const matches = parseIndentedTables(makeDoc(src));
  assert.equal(matches.length, 0);
}

// 4. 围栏代码块与非列表缩进必须跳过
{
  const src = [
    "- 列表",
    "  ```markdown",
    "  | 代码块 | 假表格 |",
    "  | --- | --- |",
    "  ```",
    "",
    "普通段落",
    "  | 非列表 | 缩进 |",
    "  | --- | --- |"
  ].join("\n");
  const matches = parseIndentedTables(makeDoc(src));
  assert.equal(matches.length, 0);
}

// 5. 分隔行少于 3 个连字符不应误识别，转义竖线应正确分列
{
  const bad = "- 列表\n  | A | B |\n  | - | - |\n  | 1 | 2 |";
  assert.equal(parseIndentedTables(makeDoc(bad)).length, 0);

  const escaped = "- 列表\n  | A\\|B | C |\n  | --- | --- |\n  | 1 | 2 |";
  assert.equal(parseIndentedTables(makeDoc(escaped)).length, 1);
}

assert.equal(measureIndentColumns("\t  "), 6);

// 7. 嵌套表格结构化源码编辑（增删行列与对齐，精确保持缩进与转义竖线）
{
  const md = "| A\\|1 | B |\n| :--- | --- |\n| x | y |";
  const indent = "    ";

  const rowAdded = appendRow(md, indent);
  assert.ok(rowAdded);
  assert.equal(
    rowAdded.fullText,
    "    | A\\|1 | B |\n    | :--- | --- |\n    | x | y |\n    |  |  |"
  );

  const rowBefore = insertRowAt(md, indent, 0, "before");
  assert.ok(rowBefore);
  assert.equal(
    rowBefore.markdown,
    "| A\\|1 | B |\n| :--- | --- |\n|  |  |\n| x | y |"
  );

  const rowDeleted = deleteRowAt(rowAdded.markdown, indent, 1);
  assert.ok(rowDeleted);
  assert.equal(rowDeleted.markdown, md);

  const colAdded = appendColumn(md, indent);
  assert.ok(colAdded);
  assert.equal(
    colAdded.markdown,
    "| A\\|1 | B | 列3 |\n| :--- | --- | --- |\n| x | y |  |"
  );

  const colInserted = insertColumnAt(md, indent, 1, "before");
  assert.ok(colInserted);
  assert.equal(
    colInserted.markdown,
    "| A\\|1 | 列3 | B |\n| :--- | --- | --- |\n| x |  | y |"
  );

  const colAligned = setColumnAlignment(colInserted.markdown, indent, 1, "center");
  assert.ok(colAligned);
  assert.equal(
    colAligned.markdown,
    "| A\\|1 | 列3 | B |\n| :--- | :---: | --- |\n| x |  | y |"
  );

  const colDeleted = deleteColumnAt(colAligned.markdown, indent, 1);
  assert.ok(colDeleted);
  assert.equal(colDeleted.markdown, md);

  // 至少保留 1 列：单列表格删除列应安全返回 null
  assert.equal(deleteColumnAt("| 唯一 |\n| --- |\n| 1 |", "  ", 0), null);
}

// 8. 单表 HTML 注释覆盖解析（<!-- table: ... -->）
{
  const ov1 = parseTableOverrideComment("<!-- table: width=200%, height=off, sticky=off, header=off -->");
  assert.deepEqual(ov1, {
    widthPercent: 200,
    widthAuto: false,
    heightEnabled: false,
    sticky: false,
    styleHeader: false
  });

  const ov2 = parseTableOverrideComment("<!-- tp: width=auto height=45vh sticky=on -->");
  assert.deepEqual(ov2, {
    widthAuto: true,
    heightEnabled: true,
    heightCss: "45vh",
    sticky: true
  });

  assert.equal(parseTableOverrideComment("<!-- regular comment -->"), null);

  const docText = [
    "正文段落",
    "<!-- table: width=180%, height=300px -->",
    "",
    "| H1 | H2 |",
    "| --- | --- |",
    "| 1 | 2 |"
  ].join("\n");
  const above = parseTableOverrideAboveLine(makeDoc(docText), 4);
  assert.deepEqual(above, {
    widthPercent: 180,
    widthAuto: false,
    heightEnabled: true,
    heightCss: "300px"
  });
  assert.deepEqual(parseTableOverrideInText(docText, 3), above);
  assert.equal(parseTableOverrideAboveLine(makeDoc("普通文本\n| H1 | H2 |"), 2), null);
}

console.log("[tests] Table Pro 解析、源码编辑与单表覆盖全部 8 组断言通过");
