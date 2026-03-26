// electron-chrome-store — chrome.tabs API handler
// MIT License — (c) 2026 ArcNext Labs

import type { BaseWindow, WebContents } from 'electron'
import type { ApiContext } from './api-context'
import type { HandlerContext } from '../router'

/**
 * Simple glob matcher for URL patterns.
 * Supports `*` as a wildcard that matches any sequence of characters,
 * and the special pattern `<all_urls>` which matches everything.
 */
function matchGlob(pattern: string, value: string): boolean {
  if (pattern === '<all_urls>') return true

  // Escape regex special chars except *, then convert * to .*
  const regex = new RegExp(
    '^' +
      pattern
        .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '.*') +
      '$',
  )
  return regex.test(value)
}

export class TabsAPI {
  private ctx: ApiContext

  constructor(ctx: ApiContext) {
    this.ctx = ctx

    const handle = ctx.router.handle.bind(ctx.router)

    handle('tabs.get', this.get.bind(this))
    handle('tabs.query', this.query.bind(this))
    handle('tabs.create', this.create.bind(this))
    handle('tabs.update', this.update.bind(this))
    handle('tabs.remove', this.remove.bind(this))
    handle('tabs.reload', this.reload.bind(this))
    handle('tabs.sendMessage', this.sendMessage.bind(this))
    handle('tabs.executeScript', this.executeScript.bind(this))

    this.setupEvents()
  }

  private get tabDetails() {
    return this.ctx.store
  }

  private buildTabObject(wc: WebContents): chrome.tabs.Tab | null {
    const tabId = wc.id
    const tab = this.ctx.store.getTabDetails(tabId)
    if (!tab) return null

    const details = {
      id: tabId,
      index: tab.index ?? 0,
      windowId: tab.windowId ?? -1,
      active: tab.active ?? false,
      pinned: tab.pinned ?? false,
      highlighted: tab.active ?? false,
      incognito: false,
      selected: tab.active ?? false,
      discarded: false,
      autoDiscardable: true,
      frozen: false,
      groupId: tab.groupId ?? -1,
      url: wc.isDestroyed() ? undefined : wc.getURL(),
      title: wc.isDestroyed() ? undefined : wc.getTitle(),
      favIconUrl: undefined,
      status: wc.isDestroyed() ? 'unloaded' : wc.isLoading() ? 'loading' : 'complete',
      audible: wc.isDestroyed() ? false : wc.isCurrentlyAudible(),
      mutedInfo: wc.isDestroyed()
        ? { muted: false }
        : { muted: wc.isAudioMuted() },
    } as chrome.tabs.Tab

    // Let the host app inject custom details (index, pinned, etc.)
    if (this.ctx.options.assignTabDetails) {
      this.ctx.options.assignTabDetails(tabId, details)
    }

    return details
  }

  private async get(
    _ctx: HandlerContext,
    tabId: number,
  ): Promise<chrome.tabs.Tab | null> {
    const wc = this.ctx.store.getWebContentsById(tabId)
    if (!wc || wc.isDestroyed()) return null
    return this.buildTabObject(wc)
  }

  private async query(
    ctx: HandlerContext,
    queryInfo: chrome.tabs.QueryInfo,
  ): Promise<chrome.tabs.Tab[]> {
    const allTabs = this.ctx.store.getAllTabs()
    const results: chrome.tabs.Tab[] = []

    for (const wc of allTabs) {
      if (wc.isDestroyed()) continue

      const tab = this.buildTabObject(wc)
      if (!tab) continue

      // Apply filters
      if (queryInfo.active !== undefined && tab.active !== queryInfo.active) continue
      if (queryInfo.pinned !== undefined && tab.pinned !== queryInfo.pinned) continue
      if (queryInfo.audible !== undefined && tab.audible !== queryInfo.audible) continue
      if (queryInfo.muted !== undefined && tab.mutedInfo?.muted !== queryInfo.muted) continue
      if (queryInfo.status !== undefined && tab.status !== queryInfo.status) continue
      if (queryInfo.windowId !== undefined && tab.windowId !== queryInfo.windowId) continue

      if (queryInfo.currentWindow !== undefined && queryInfo.currentWindow) {
        const senderWindowId = this.ctx.store.getWindowIdForTab(ctx.sender.id)
        if (tab.windowId !== senderWindowId) continue
      }

      if (queryInfo.url !== undefined) {
        const patterns = Array.isArray(queryInfo.url) ? queryInfo.url : [queryInfo.url]
        const url = tab.url ?? ''
        if (!patterns.some((p) => matchGlob(p, url))) continue
      }

      if (queryInfo.title !== undefined) {
        const title = tab.title ?? ''
        if (!matchGlob(queryInfo.title, title)) continue
      }

      results.push(tab)
    }

    return results
  }

  private async create(
    _ctx: HandlerContext,
    createProperties: chrome.tabs.CreateProperties,
  ): Promise<chrome.tabs.Tab | null> {
    if (!this.ctx.options.createTab) return null

    const wc = await this.ctx.options.createTab(createProperties)
    if (!wc || wc.isDestroyed()) return null

    return this.buildTabObject(wc)
  }

  private async update(
    _ctx: HandlerContext,
    tabId: number,
    updateProperties: chrome.tabs.UpdateProperties,
  ): Promise<chrome.tabs.Tab | null> {
    const wc = this.ctx.store.getWebContentsById(tabId)
    if (!wc || wc.isDestroyed()) return null

    if (updateProperties.url !== undefined) {
      wc.loadURL(updateProperties.url)
    }

    if (updateProperties.muted !== undefined) {
      wc.setAudioMuted(updateProperties.muted)
    }

    if (updateProperties.active === true && this.ctx.options.selectTab) {
      this.ctx.options.selectTab(wc)
    }

    return this.buildTabObject(wc)
  }

  private async remove(
    _ctx: HandlerContext,
    tabIdOrIds: number | number[],
  ): Promise<void> {
    if (!this.ctx.options.removeTab) return

    const ids = Array.isArray(tabIdOrIds) ? tabIdOrIds : [tabIdOrIds]
    for (const id of ids) {
      const wc = this.ctx.store.getWebContentsById(id)
      if (wc && !wc.isDestroyed()) {
        await this.ctx.options.removeTab(wc)
      }
    }
  }

  private async reload(
    _ctx: HandlerContext,
    tabId: number,
    reloadProperties?: { bypassCache?: boolean },
  ): Promise<void> {
    const wc = this.ctx.store.getWebContentsById(tabId)
    if (!wc || wc.isDestroyed()) return

    if (reloadProperties?.bypassCache) {
      wc.reloadIgnoringCache()
    } else {
      wc.reload()
    }
  }

  private async sendMessage(
    ctx: HandlerContext,
    tabId: number,
    message: unknown,
  ): Promise<unknown> {
    const wc = this.ctx.store.getWebContentsById(tabId)
    if (!wc || wc.isDestroyed()) {
      throw new Error(`Tab ${tabId} not found or destroyed`)
    }

    // Send to content scripts running in the tab
    return new Promise((resolve, reject) => {
      const channel = 'ecs:crx-msg-content'
      const responseChannel = `ecs:crx-msg-response-${Date.now()}-${Math.random().toString(36).slice(2)}`

      const timeout = setTimeout(() => {
        wc.ipc.removeAllListeners(responseChannel)
        resolve(undefined) // No response = undefined per Chrome spec
      }, 30_000)

      wc.ipc.once(responseChannel, (_e: Electron.IpcMainEvent, response: unknown) => {
        clearTimeout(timeout)
        resolve(response)
      })

      wc.send(channel, {
        message,
        responseChannel,
        extensionId: ctx.extensionId,
      })
    })
  }

  private async executeScript(
    ctx: HandlerContext,
    tabId: number,
    details: { code?: string; file?: string },
  ): Promise<unknown[]> {
    const wc = this.ctx.store.getWebContentsById(tabId)
    if (!wc || wc.isDestroyed()) {
      throw new Error(`Tab ${tabId} not found or destroyed`)
    }

    if (details.code) {
      const result = await wc.executeJavaScript(details.code)
      return [result]
    }

    if (details.file) {
      const extensionId = ctx.extensionId
      const url = `chrome-extension://${extensionId}/${details.file.replace(/^\//, '')}`
      // Fetch the script content and execute it
      const result = await wc.executeJavaScript(
        `fetch(${JSON.stringify(url)}).then(r => r.text()).then(code => { return eval(code) })`,
      )
      return [result]
    }

    return [undefined]
  }

  private setupEvents(): void {
    const { store, router } = this.ctx

    store.on('tab-added', (wc: WebContents) => {
      const tab = this.buildTabObject(wc)
      if (tab) {
        router.broadcast('tabs.onCreated', tab)
      }
    })

    store.on('tab-removed', (wc: WebContents) => {
      const tabId = wc.id
      const windowId = store.getWindowIdForTab(tabId)
      router.broadcast('tabs.onRemoved', tabId, {
        windowId,
        isWindowClosing: false,
      })
    })

    store.on('tab-activated', (wc: WebContents, window: BaseWindow, _previous?: WebContents) => {
      const tabId = wc.id
      const windowId = (window as any)?.id ?? -1
      router.broadcast('tabs.onActivated', {
        tabId,
        windowId,
      })
    })

    store.on('tab-updated', (wc: WebContents, changeInfo: Record<string, unknown>) => {
      const tab = this.buildTabObject(wc)
      if (tab) {
        router.broadcast('tabs.onUpdated', tab.id, changeInfo, tab)
      }
    })
  }
}
