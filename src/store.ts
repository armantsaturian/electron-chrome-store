import { WebContents, BaseWindow } from 'electron'

type StoreEvent = 'tab-added' | 'tab-removed' | 'tab-activated' | 'tab-updated'
type StoreCallback = (...args: any[]) => void

/**
 * Tracks the mapping between Electron objects (WebContents, BaseWindow) and
 * Chrome extension concepts (tabs, windows).
 */
export class ExtensionStore {
  /** All tracked tabs */
  readonly tabs = new Set<WebContents>()

  /** All tracked windows */
  readonly windows = new Set<BaseWindow>()

  /** Map from tab (WebContents) to its parent window */
  readonly tabToWindow = new WeakMap<WebContents, BaseWindow>()

  /** Active tab per window */
  readonly windowToActiveTab = new WeakMap<BaseWindow, WebContents>()

  /** Cached chrome.tabs.Tab details keyed by webContents.id */
  readonly tabDetailsCache = new Map<number, chrome.tabs.Tab>()

  /** Cached chrome.windows.Window details keyed by window id */
  readonly windowDetailsCache = new Map<number, chrome.windows.Window>()

  /** Favicon URLs tracked per tab id */
  private favicons = new Map<number, string>()

  /** EventEmitter-style listeners */
  private eventListeners = new Map<string, Set<StoreCallback>>()

  // ---- Tab management ---------------------------------------------------

  /** Register a WebContents as a chrome tab belonging to a window */
  addTab(webContents: WebContents, window: BaseWindow): void {
    this.tabs.add(webContents)
    this.windows.add(window)
    this.tabToWindow.set(webContents, window)

    // Track favicons
    webContents.on('page-favicon-updated', (_event, favicons) => {
      if (favicons.length > 0) {
        this.favicons.set(webContents.id, favicons[0])
        this.rebuildTabDetails(webContents)
      }
    })

    // Rebuild details on navigation
    webContents.on('did-finish-load', () => this.rebuildTabDetails(webContents))
    webContents.on('page-title-updated', () => this.rebuildTabDetails(webContents))

    // Auto-cleanup when destroyed
    webContents.once('destroyed', () => {
      this.removeTab(webContents)
    })

    this.rebuildTabDetails(webContents)
    this.emit('tab-added', webContents, window)
  }

  /** Unregister a tab */
  removeTab(webContents: WebContents): void {
    if (!this.tabs.has(webContents)) return

    const tabId = webContents.id
    this.tabs.delete(webContents)
    this.tabDetailsCache.delete(tabId)
    this.favicons.delete(tabId)
    // WeakMap entries clean up automatically

    this.emit('tab-removed', webContents)
  }

  /** Mark a tab as active in its parent window */
  setActiveTab(window: BaseWindow, webContents: WebContents): void {
    const previous = this.windowToActiveTab.get(window)
    this.windowToActiveTab.set(window, webContents)

    // Update "active" flag in cached details
    if (previous && !previous.isDestroyed()) {
      this.rebuildTabDetails(previous)
    }
    this.rebuildTabDetails(webContents)

    this.emit('tab-activated', webContents, window, previous)
  }

  /** Look up a WebContents by its id (tab ID) */
  getTabById(tabId: number): WebContents | undefined {
    for (const wc of this.tabs) {
      if (!wc.isDestroyed() && wc.id === tabId) return wc
    }
    return undefined
  }

  /** Get the parent window for a tab */
  getWindowByTabId(tabId: number): BaseWindow | undefined {
    const wc = this.getTabById(tabId)
    return wc ? this.tabToWindow.get(wc) : undefined
  }

  /** Get the active tab in a window */
  getActiveTab(window: BaseWindow): WebContents | undefined {
    return this.windowToActiveTab.get(window)
  }

  /** Return all non-destroyed tracked tabs */
  getAllTabs(): WebContents[] {
    const result: WebContents[] = []
    for (const wc of this.tabs) {
      if (!wc.isDestroyed()) result.push(wc)
    }
    return result
  }

  /** Get the cached chrome.tabs.Tab details for a tab */
  getTabDetails(tabId: number): chrome.tabs.Tab | undefined {
    return this.tabDetailsCache.get(tabId)
  }

  /** Merge partial updates into cached tab details */
  updateTabDetails(tabId: number, details: Partial<chrome.tabs.Tab>): void {
    const existing = this.tabDetailsCache.get(tabId)
    if (existing) {
      Object.assign(existing, details)
    }
  }

  /**
   * Look up a WebContents by its id.
   * Alias for getTabById — matches the chrome naming convention used by API handlers.
   */
  getWebContentsById(tabId: number): WebContents | undefined {
    return this.getTabById(tabId)
  }

  /**
   * Resolve the extension ID for a WebContents.
   * Extension pages (background, popup, options) have URLs like
   * chrome-extension://{extensionId}/...
   */
  getExtensionIdForSender(webContents: WebContents): string {
    if (webContents.isDestroyed()) return ''
    try {
      const url = webContents.getURL()
      const match = url.match(/^chrome-extension:\/\/([^/]+)/)
      return match?.[1] ?? ''
    } catch {
      return ''
    }
  }

  /**
   * Get the window ID for a tab (by tab id).
   * Returns the BaseWindow's id, or -1 if not found.
   */
  getWindowIdForTab(tabId: number): number {
    const wc = this.getTabById(tabId)
    if (!wc) return -1
    const win = this.tabToWindow.get(wc)
    return (win as any)?.id ?? -1
  }

  // ---- Window helpers ---------------------------------------------------

  /** Get the window containing a specific WebContents */
  getWindowForTab(webContents: WebContents): BaseWindow | undefined {
    return this.tabToWindow.get(webContents)
  }

  /** Get all tabs belonging to a window */
  getTabsForWindow(window: BaseWindow): WebContents[] {
    const result: WebContents[] = []
    for (const wc of this.tabs) {
      if (!wc.isDestroyed() && this.tabToWindow.get(wc) === window) {
        result.push(wc)
      }
    }
    return result
  }

  // ---- EventEmitter pattern ---------------------------------------------

  on(event: StoreEvent, callback: StoreCallback): void {
    let set = this.eventListeners.get(event)
    if (!set) {
      set = new Set()
      this.eventListeners.set(event, set)
    }
    set.add(callback)
  }

  off(event: string, callback: StoreCallback): void {
    this.eventListeners.get(event)?.delete(callback)
  }

  emit(event: string, ...args: any[]): void {
    const set = this.eventListeners.get(event)
    if (!set) return
    for (const cb of set) {
      try {
        cb(...args)
      } catch (err) {
        console.error(`[electron-chrome-store] store event "${event}" handler error:`, err)
      }
    }
  }

  // ---- Internal ---------------------------------------------------------

  /** Build a chrome.tabs.Tab object from a live WebContents */
  private rebuildTabDetails(webContents: WebContents): void {
    if (webContents.isDestroyed()) return

    const tabId = webContents.id
    const window = this.tabToWindow.get(webContents)
    const isActive = window ? this.windowToActiveTab.get(window) === webContents : false

    const details: chrome.tabs.Tab = {
      id: tabId,
      index: -1, // host app should override via assignTabDetails
      windowId: (window as any)?.id ?? -1,
      active: isActive,
      highlighted: isActive,
      pinned: false,
      incognito: false,
      selected: isActive,
      discarded: false,
      autoDiscardable: true,
      frozen: false,
      groupId: -1,
      url: webContents.getURL(),
      title: webContents.getTitle(),
      favIconUrl: this.favicons.get(tabId),
      status: webContents.isLoading() ? 'loading' : 'complete',
      audible: webContents.isCurrentlyAudible(),
    }

    this.tabDetailsCache.set(tabId, details)
  }
}
