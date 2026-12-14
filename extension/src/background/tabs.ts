import type { BrowserTabInfo } from "../shared/protocol";

export class PopupTracker {
  private stack: number[] = [];

  onTabCreated(tab: { id?: number; openerTabId?: number; pendingUrl?: string; url?: string }): void {
    const targetUrl = tab.pendingUrl || tab.url || "";
    if (targetUrl.startsWith("opera://") || targetUrl.startsWith("chrome://")) return;
    if (tab.id != null && tab.openerTabId != null) {
      this.stack.push(tab.id);
    }
  }

  onTabRemoved(tabId: number): void {
    this.stack = this.stack.filter((id) => id !== tabId);
  }

  hasPopup(tabId: number): boolean {
    return this.stack.includes(tabId);
  }

  count(): number {
    return this.stack.length;
  }

  popLastPopup(): number | null {
    return this.stack.pop() ?? null;
  }
}

export async function snapshotTabs(popupTracker: PopupTracker): Promise<BrowserTabInfo[]> {
  const tabs = await chrome.tabs.query({});
  return tabs
    .filter((t): t is chrome.tabs.Tab & { id: number } => typeof t.id === "number")
    .map((t) => ({
      id: t.id,
      title: t.title || t.url || "Tab",
      url: t.url || "",
      active: Boolean(t.active),
      audible: Boolean(t.audible),
      muted: Boolean(t.mutedInfo?.muted),
      favIconUrl: t.favIconUrl,
      isPopupCandidate: popupTracker.hasPopup(t.id),
    }));
}
