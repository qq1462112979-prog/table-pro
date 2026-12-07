import { Plugin } from "obsidian";
import { TableEnhancer } from "./layout/tableEnhancer";
import { isTabLastColumnTrigger } from "./layout/tableHotkeys";
import { parseTableOverrideInText } from "./layout/tableOverrides";
import { createNestedLivePreviewExtension } from "./nested/livePreview";
import { TableProSettingTab } from "./settings";
import { DEFAULT_SETTINGS, TableProSettings } from "./types";

export default class TableProPlugin extends Plugin {
  settings: TableProSettings = { ...DEFAULT_SETTINGS };
  private enhancer!: TableEnhancer;

  async onload(): Promise<void> {
    await this.loadSettings();

    this.enhancer = new TableEnhancer(() => this.settings);
    this.enhancer.start();

    this.applyBodyStyles();

    this.registerEditorExtension(
      createNestedLivePreviewExtension(this.app, {
        isNestedTablesEnabled: () => this.settings.enableNestedTables,
        isCalloutRepairEnabled: () => this.settings.repairIndentedCallouts,
        onTableWidgetRendered: (host) => this.enhancer.enhanceElement(host)
      })
    );

    this.registerMarkdownPostProcessor((el, ctx) => {
      const tables = el.querySelectorAll<HTMLTableElement>("table");
      for (const table of tables) {
        const info = ctx.getSectionInfo(table) ?? ctx.getSectionInfo(el);
        const override = info ? parseTableOverrideInText(info.text, info.lineStart) : null;
        this.enhancer.setTableOverride(table, override);
      }
      this.enhancer.enhanceElement(el);
    });

    this.registerEvent(
      this.app.workspace.on("editor-change", () => {
        this.enhancer.scheduleOverrideRefresh();
      })
    );

    this.registerEvent(
      this.app.workspace.on("layout-change", () => {
        this.enhancer.refreshAll();
      })
    );

    this.registerEvent(
      this.app.workspace.on("css-change", () => {
        this.applyBodyStyles();
        this.enhancer.refreshAll();
      })
    );

    this.addSettingTab(new TableProSettingTab(this.app, this));

    this.registerTableTabHotkey(window);
    this.registerEvent(
      this.app.workspace.on("window-open", (_workspaceWindow, win) => {
        this.registerTableTabHotkey(win);
      })
    );
  }

  private registerTableTabHotkey(win: Window): void {
    this.registerDomEvent(
      win,
      "keydown",
      (event: KeyboardEvent) => {
        if (!this.settings.tabAtLastColAddsColumn) return;
        if (!isTabLastColumnTrigger(event, win.document)) return;

        const commands = (
          this.app as unknown as {
            commands?: { executeCommandById?: (id: string) => boolean };
          }
        ).commands;
        if (!commands || typeof commands.executeCommandById !== "function") return;

        event.preventDefault();
        event.stopPropagation();
        commands.executeCommandById("editor:table-col-after");
      },
      { capture: true }
    );
  }

  onunload(): void {
    this.enhancer?.destroy();
    this.clearBodyStyles();
  }

  async loadSettings(): Promise<void> {
    const saved = (await this.loadData()) as Partial<TableProSettings> | null;
    this.settings = { ...DEFAULT_SETTINGS, ...(saved ?? {}) };
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.applyBodyStyles();
    this.enhancer.refreshAll();
  }

  private applyBodyStyles(): void {
    const body = document.body;
    const isLight = body.classList.contains("theme-light");
    const s = this.settings;

    body.style.setProperty("--tp-max-width", String(s.maxWidthPercent));
    body.style.setProperty("--tp-max-height", `${s.maxHeightVh}vh`);
    body.style.setProperty("--tp-header-bg", isLight ? s.headerBgLight : s.headerBgDark);
    body.style.setProperty("--tp-line-height", String(s.lineHeight));
    body.style.setProperty("--tp-padding-v", `${s.paddingV}px`);
    body.style.setProperty("--tp-padding-h", `${s.paddingH}px`);
    body.style.setProperty("--table-line-height", String(s.lineHeight));
    body.style.setProperty("--table-text-size", "var(--font-text-size)");

    body.classList.toggle("tp-height-limit", s.enableHeightLimit);
    body.classList.toggle("tp-sticky-header", s.stickyHeader);
    body.classList.toggle("tp-style-header", s.styleHeader);
    body.classList.toggle("tp-hide-outline", s.hideSelectionOutline);
    body.classList.toggle("tp-hide-nested-gap", s.hideNestedBlankLine);
    body.classList.toggle("tp-hide-general-gap", s.hideGeneralBlankLines);
  }

  private clearBodyStyles(): void {
    const body = document.body;
    const vars = [
      "--tp-max-width",
      "--tp-max-height",
      "--tp-header-bg",
      "--tp-line-height",
      "--tp-padding-v",
      "--tp-padding-h"
    ];
    for (const v of vars) {
      body.style.removeProperty(v);
    }
    body.classList.remove(
      "tp-height-limit",
      "tp-sticky-header",
      "tp-style-header",
      "tp-hide-outline",
      "tp-hide-nested-gap",
      "tp-hide-general-gap"
    );
  }
}
