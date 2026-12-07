import { App, PluginSettingTab, Setting } from "obsidian";
import { DEFAULT_SETTINGS, TableProSettings } from "./types";

export interface TableProPluginHost {
  settings: TableProSettings;
  saveSettings(): Promise<void>;
}

export class TableProSettingTab extends PluginSettingTab {
  private readonly host: TableProPluginHost;

  constructor(app: App, plugin: TableProPluginHost & import("obsidian").Plugin) {
    super(app, plugin);
    this.host = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "Table Pro 表格排版与缩进增强" });

    new Setting(containerEl)
      .setName("表格本体最大宽度上限 (%)")
      .setDesc("仅限制 <table> 本体的最大宽度（100% 限制在正文宽度内自动折行；140%~250% 允许宽表在渲染区域内横向滚动，而渲染区域外框始终锁在正文宽度内）")
      .addSlider((slider) =>
        slider
          .setLimits(50, 250, 5)
          .setValue(this.host.settings.maxWidthPercent)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.host.settings.maxWidthPercent = value;
            await this.host.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("启用表格高度限制")
      .setDesc("关闭时完整展示所有行，绝不出现竖向滚动条；开启后按下方滑块限制最大高度")
      .addToggle((toggle) =>
        toggle
          .setValue(this.host.settings.enableHeightLimit)
          .onChange(async (value) => {
            this.host.settings.enableHeightLimit = value;
            await this.host.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("表格最大高度上限 (vh)")
      .setDesc("仅在开启「启用表格高度限制」后生效，超出后在内部视口纵向滚动")
      .addSlider((slider) =>
        slider
          .setLimits(20, 100, 5)
          .setValue(this.host.settings.maxHeightVh)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.host.settings.maxHeightVh = value;
            await this.host.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("纵向滚动时冻结首行（同步克隆表头）")
      .setDesc("使用独立的顶部同步克隆表头镜像，完全不改动原生 <th> 文档流，彻底消除单元格框选与方向键遮挡冲突")
      .addToggle((toggle) =>
        toggle
          .setValue(this.host.settings.stickyHeader)
          .onChange(async (value) => {
            this.host.settings.stickyHeader = value;
            await this.host.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("在任意行末列按 Tab 时向右侧加列")
      .setDesc("与末行按 Enter 加行保持镜像对称；前序各列继续保留 Tab 向右切换，Shift+Tab 与正文 Tab 缩进均不受影响")
      .addToggle((toggle) =>
        toggle
          .setValue(this.host.settings.tabAtLastColAddsColumn)
          .onChange(async (value) => {
            this.host.settings.tabAtLastColAddsColumn = value;
            await this.host.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("自动强调首行（表头）")
      .setDesc("为表头添加独立纯色背景、加粗字体与底部分割线")
      .addToggle((toggle) =>
        toggle
          .setValue(this.host.settings.styleHeader)
          .onChange(async (value) => {
            this.host.settings.styleHeader = value;
            await this.host.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("表头背景色（浅色 / 深色主题）")
      .setDesc("建议使用不透明纯色，确保冻结表头滚动时下方内容不会透出")
      .addColorPicker((picker) =>
        picker
          .setValue(this.host.settings.headerBgLight)
          .onChange(async (value) => {
            this.host.settings.headerBgLight = value;
            await this.host.saveSettings();
          })
      )
      .addColorPicker((picker) =>
        picker
          .setValue(this.host.settings.headerBgDark)
          .onChange(async (value) => {
            this.host.settings.headerBgDark = value;
            await this.host.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("隐藏单元格编辑聚焦红框")
      .setDesc("点击编辑单元格时去掉外围高亮边框，消除跳动感")
      .addToggle((toggle) =>
        toggle
          .setValue(this.host.settings.hideSelectionOutline)
          .onChange(async (value) => {
            this.host.settings.hideSelectionOutline = value;
            await this.host.saveSettings();
          })
      );

    containerEl.createEl("h3", { text: "排版与空行优化" });

    new Setting(containerEl)
      .setName("表格内行高")
      .setDesc("默认 1.5，与正文排版保持一致")
      .addSlider((slider) =>
        slider
          .setLimits(1.1, 2.0, 0.05)
          .setValue(this.host.settings.lineHeight)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.host.settings.lineHeight = value;
            await this.host.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("单元格上下内边距 (px)")
      .addSlider((slider) =>
        slider
          .setLimits(2, 16, 1)
          .setValue(this.host.settings.paddingV)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.host.settings.paddingV = value;
            await this.host.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("单元格左右内边距 (px)")
      .addSlider((slider) =>
        slider
          .setLimits(4, 24, 2)
          .setValue(this.host.settings.paddingH)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.host.settings.paddingH = value;
            await this.host.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("隐藏列表缩进表格上方的空行")
      .setDesc("在实时预览与阅读视图中隐藏紧贴列表缩进表格上方的分块空行（不修改源码，光标移入空行时自动显示）")
      .addToggle((toggle) =>
        toggle
          .setValue(this.host.settings.hideNestedBlankLine)
          .onChange(async (value) => {
            this.host.settings.hideNestedBlankLine = value;
            await this.host.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("隐藏一般表格上下的冗余空行")
      .setDesc("隐藏一般顶级表格上下占整行高度的语法空行，保留轻呼吸间距（不修改源码）")
      .addToggle((toggle) =>
        toggle
          .setValue(this.host.settings.hideGeneralBlankLines)
          .onChange(async (value) => {
            this.host.settings.hideGeneralBlankLines = value;
            await this.host.saveSettings();
          })
      );

    containerEl.createEl("h3", { text: "嵌套列表与 Callout 集成" });

    new Setting(containerEl)
      .setName("启用列表缩进表格渲染")
      .setDesc("在实时预览中渲染嵌套在列表项内部的 Markdown 管道表格（开启本项时请停用独立版 Nested Markdown Renderer 以免冲突）")
      .addToggle((toggle) =>
        toggle
          .setValue(this.host.settings.enableNestedTables)
          .onChange(async (value) => {
            this.host.settings.enableNestedTables = value;
            await this.host.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("修复缩进 Callout 渲染")
      .setDesc("自动修复实时预览中因缩进退化为代码块的 Callout")
      .addToggle((toggle) =>
        toggle
          .setValue(this.host.settings.repairIndentedCallouts)
          .onChange(async (value) => {
            this.host.settings.repairIndentedCallouts = value;
            await this.host.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("恢复默认配置")
      .addButton((button) =>
        button.setButtonText("重置").onClick(async () => {
          Object.assign(this.host.settings, DEFAULT_SETTINGS);
          await this.host.saveSettings();
          this.display();
        })
      );
  }
}
