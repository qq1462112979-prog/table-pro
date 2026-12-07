import { App, MarkdownRenderChild, MarkdownRenderer, editorInfoField, editorLivePreviewField } from "obsidian";
import type { EditorView } from "@codemirror/view";

const CALLOUT_HEADER_RE = /^\s*>\s*\[![^\]]+\]/i;

function isLivePreviewActive(view: EditorView): boolean {
  try {
    if (view.state.field(editorLivePreviewField, false) === true) return true;
  } catch {
    // 忽略字段未挂载时的异常
  }
  return view.dom.closest(".markdown-source-view")?.classList.contains("is-live-preview") === true;
}

function getSourceFilePath(view: EditorView): string {
  try {
    return view.state.field(editorInfoField, false)?.file?.path ?? "";
  } catch {
    return "";
  }
}

/** 修复实时预览中因缩进被误渲染为代码块 (<pre><code>) 的 Callout 容器。 */
export class CalloutRepairer {
  private readonly view: EditorView;
  private readonly app: App;
  private readonly enabled: () => boolean;
  private readonly renderChildren = new Map<HTMLElement, MarkdownRenderChild>();
  private readonly pendingChildren = new Set<MarkdownRenderChild>();
  private readonly observer: MutationObserver;
  private timer: number | null = null;
  private destroyed = false;

  constructor(view: EditorView, app: App, enabled: () => boolean) {
    this.view = view;
    this.app = app;
    this.enabled = enabled;
    this.observer = new MutationObserver(() => this.schedule());
    this.observer.observe(view.dom, { childList: true, subtree: true });
    this.schedule();
  }

  schedule(): void {
    if (this.timer !== null || this.destroyed) return;
    this.timer = window.setTimeout(() => {
      this.timer = null;
      this.repairMalformedCallouts();
    }, 0);
  }

  destroy(): void {
    this.destroyed = true;
    this.observer.disconnect();
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    for (const child of this.renderChildren.values()) child.unload();
    for (const child of this.pendingChildren) child.unload();
    this.renderChildren.clear();
    this.pendingChildren.clear();
  }

  private repairMalformedCallouts(): void {
    this.cleanupDetached();
    if (this.destroyed || !this.enabled() || !isLivePreviewActive(this.view)) return;

    const sourcePath = getSourceFilePath(this.view);
    const elements = Array.from(this.view.dom.getElementsByClassName("cm-callout"));

    for (const el of elements) {
      if (!(el instanceof HTMLElement)) continue;
      if (el.dataset.tpRepairing === "true") continue;

      const rendered = Array.from(el.children).find(
        (child): child is HTMLElement => child instanceof HTMLElement && child.classList.contains("markdown-rendered")
      );
      if (!rendered) continue;

      const alreadyHasCallout = Array.from(rendered.children).some((child) => child.classList.contains("callout"));
      if (alreadyHasCallout) continue;

      const preEl = Array.from(rendered.children).find(
        (child): child is HTMLPreElement => child instanceof HTMLPreElement
      );
      const codeEl = preEl
        ? Array.from(preEl.children).find(
            (child): child is HTMLElement => child instanceof HTMLElement && child.tagName === "CODE"
          )
        : undefined;
      if (!codeEl) continue;

      const rawMarkdown = codeEl.textContent ?? "";
      if (!CALLOUT_HEADER_RE.test(rawMarkdown)) continue;

      this.renderCallout(el, rendered, rawMarkdown, sourcePath);
    }
  }

  private renderCallout(host: HTMLElement, container: HTMLElement, markdown: string, sourcePath: string): void {
    host.dataset.tpRepairing = "true";
    const originalNodes = Array.from(container.childNodes);
    const child = new MarkdownRenderChild(container);
    child.load();
    this.pendingChildren.add(child);
    container.replaceChildren();

    let settled = false;
    const finishSuccess = (): boolean => {
      if (settled || this.destroyed || !host.isConnected) return false;
      if (!container.querySelector(":scope > .callout")) return false;
      settled = true;
      this.pendingChildren.delete(child);
      delete host.dataset.tpRepairing;
      host.dataset.tpRepaired = "true";
      this.renderChildren.set(host, child);
      this.view.requestMeasure();
      return true;
    };

    const fail = (err: unknown, restore = true): void => {
      if (settled) return;
      settled = true;
      this.pendingChildren.delete(child);
      child.unload();
      if (restore && host.isConnected) {
        container.replaceChildren(...originalNodes);
      }
      delete host.dataset.tpRepairing;
      if (err !== null) {
        console.error("[table-pro] 缩进 Callout 修复失败:", err);
      }
      if (!this.destroyed) {
        this.view.requestMeasure();
      }
    };

    let tries = 0;
    const pollRendered = (): void => {
      if (finishSuccess() || settled) return;
      if (this.destroyed || !host.isConnected) {
        fail(null, false);
        return;
      }
      tries += 1;
      if (tries < 30) {
        window.setTimeout(pollRendered, 16);
      } else {
        fail(new Error("Callout 渲染结果为空"));
      }
    };

    let renderPromise: unknown;
    try {
      renderPromise = MarkdownRenderer.render(this.app, markdown, container, sourcePath, child);
    } catch (err) {
      fail(err);
      return;
    }

    queueMicrotask(pollRendered);
    if (typeof renderPromise === "object" && renderPromise !== null && "then" in renderPromise) {
      Promise.resolve(renderPromise)
        .then(() => finishSuccess())
        .catch((err) => fail(err));
    }
  }

  private cleanupDetached(): void {
    for (const [el, child] of this.renderChildren) {
      if (!el.isConnected) {
        child.unload();
        this.renderChildren.delete(el);
      }
    }
  }
}
