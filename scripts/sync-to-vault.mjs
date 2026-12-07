import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const DEFAULT_VAULT_PLUGIN_DIR = "e:\\VibeCoding Note\\.obsidian\\plugins\\table-pro";
const cliTargets = process.argv.slice(2).filter(Boolean);
const targets =
  cliTargets.length > 0
    ? cliTargets
    : [process.env.OBSIDIAN_PLUGIN_DIR || DEFAULT_VAULT_PLUGIN_DIR];

const files = ["manifest.json", "main.js", "styles.css"];

for (const file of files) {
  if (!existsSync(file)) {
    console.error(`[sync] 缺少构建产物: ${file}，请先运行 npm run build`);
    process.exit(1);
  }
}

for (const targetDir of targets) {
  mkdirSync(targetDir, { recursive: true });
  for (const file of files) {
    copyFileSync(file, join(targetDir, file));
    console.log(`[sync] 已复制 ${file} -> ${join(targetDir, file)}`);
  }
}
