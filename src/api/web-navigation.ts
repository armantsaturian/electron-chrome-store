// electron-chrome-store — chrome.webNavigation API handler
// MIT License — (c) 2026 ArcNext Labs

import type { WebContents } from 'electron'
import type { HandlerContext, HandlerFn } from '../router'
import type { ApiContext } from './api-context'

interface NavigationDetails {
  tabId: number
  url: string
  frameId: number
  timeStamp: number
  processId: number
  parentFrameId: number
}

export class WebNavigationAPI {
  private ctx: ApiContext
  /** Track observed WebContents to avoid double-hooking */
  private observedTabs = new WeakSet<WebContents>()

  constructor(ctx: ApiContext) {
    this.ctx = ctx

    const handle = ctx.router.handle.bind(ctx.router)

    handle('webNavigation.getFrame', this.getFrame.bind(this) as HandlerFn)
    handle('webNavigation.getAllFrames', this.getAllFrames.bind(this) as HandlerFn)

    this.setupTabObserver()
  }

  private async getFrame(
    _ctx: HandlerContext,
    details: { tabId: number; frameId: number; processId?: number },
  ): Promise<{ errorOccurred: boolean; url: string; parentFrameId: number } | null> {
    const wc = this.ctx.store.getWebContentsById(details.tabId)
    if (!wc || wc.isDestroyed()) return null

    if (details.frameId === 0) {
      // Main frame
      return {
        errorOccurred: false,
        url: wc.getURL(),
        parentFrameId: -1,
      }
    }

    // Try to find the frame from mainFrame's framesInSubtree
    const frame = this.findFrame(wc, details.frameId)
    if (!frame) return null

    return {
      errorOccurred: false,
      url: frame.url,
      parentFrameId: frame.parentFrameId,
    }
  }

  private async getAllFrames(
    _ctx: HandlerContext,
    details: { tabId: number },
  ): Promise<Array<{ errorOccurred: boolean; frameId: number; parentFrameId: number; processId: number; url: string }> | null> {
    const wc = this.ctx.store.getWebContentsById(details.tabId)
    if (!wc || wc.isDestroyed()) return null

    const frames: Array<{
      errorOccurred: boolean
      frameId: number
      parentFrameId: number
      processId: number
      url: string
    }> = []

    // Main frame
    frames.push({
      errorOccurred: false,
      frameId: 0,
      parentFrameId: -1,
      processId: wc.getProcessId(),
      url: wc.getURL(),
    })

    // Sub-frames via mainFrame
    try {
      const mainFrame = wc.mainFrame
      if (mainFrame && mainFrame.framesInSubtree) {
        for (const frame of mainFrame.framesInSubtree) {
          if (frame === mainFrame) continue
          frames.push({
            errorOccurred: false,
            frameId: frame.routingId,
            parentFrameId: frame.parent ? frame.parent.routingId : 0,
            processId: frame.processId,
            url: frame.url,
          })
        }
      }
    } catch {
      // framesInSubtree may not be available in all Electron versions
    }

    return frames
  }

  private findFrame(
    wc: WebContents,
    frameId: number,
  ): { url: string; parentFrameId: number } | null {
    try {
      const mainFrame = wc.mainFrame
      if (!mainFrame?.framesInSubtree) return null

      for (const frame of mainFrame.framesInSubtree) {
        if (frame.routingId === frameId) {
          return {
            url: frame.url,
            parentFrameId: frame.parent ? frame.parent.routingId : -1,
          }
        }
      }
    } catch {
      // Silently fail if frame enumeration is not supported
    }

    return null
  }

  private setupTabObserver(): void {
    const { store } = this.ctx

    // Observe existing tabs
    for (const wc of store.getAllTabs()) {
      this.observeTab(wc)
    }

    // Observe new tabs as they're added
    store.on('tab-added', (wc: WebContents) => {
      this.observeTab(wc)
    })
  }

  private observeTab(wc: WebContents): void {
    if (this.observedTabs.has(wc)) return
    if (wc.isDestroyed()) return
    this.observedTabs.add(wc)

    const tabId = wc.id
    const { router } = this.ctx

    // Electron 28+ passes a details object to did-start-navigation
    wc.on('did-start-navigation', ((...args: any[]) => {
      if (wc.isDestroyed()) return

      const details = args[0] as any
      const now = Date.now()
      const isMainFrame = details.frame === wc.mainFrame
      const frameId = isMainFrame ? 0 : (details.frame?.routingId ?? 0)

      // onBeforeNavigate
      router.broadcast('webNavigation.onBeforeNavigate', {
        tabId,
        url: details.url,
        frameId,
        timeStamp: now,
        processId: details.frame?.processId ?? wc.getProcessId(),
        parentFrameId: isMainFrame ? -1 : 0,
      } satisfies NavigationDetails)

      // onCommitted fires shortly after navigation starts.
      // In a real browser, committed fires when response headers arrive.
      // We approximate by firing it right after onBeforeNavigate.
      if (!details.isSameDocument) {
        router.broadcast('webNavigation.onCommitted', {
          tabId,
          url: details.url,
          frameId,
          timeStamp: now,
          processId: details.frame?.processId ?? wc.getProcessId(),
          parentFrameId: isMainFrame ? -1 : 0,
          transitionType: 'link',
          transitionQualifiers: [],
        })
      }
    }) as any)

    wc.on('did-frame-finish-load', ((...args: any[]) => {
      if (wc.isDestroyed()) return

      const details = args[0] as any
      const isMainFrame = details.frame === wc.mainFrame
      const frameId = isMainFrame ? 0 : (details.frame?.routingId ?? 0)

      router.broadcast('webNavigation.onCompleted', {
        tabId,
        url: wc.getURL(),
        frameId,
        timeStamp: Date.now(),
        processId: details.frame?.processId ?? wc.getProcessId(),
        parentFrameId: isMainFrame ? -1 : 0,
      } satisfies NavigationDetails)
    }) as any)

    wc.on('did-navigate-in-page', ((...args: any[]) => {
      if (wc.isDestroyed()) return

      const details = args[0] as any
      const isMainFrame = details.frame === wc.mainFrame
      const frameId = isMainFrame ? 0 : (details.frame?.routingId ?? 0)
      const now = Date.now()
      const url = details.url

      // Determine if it's a hash change or history state update
      const currentUrl = wc.getURL()
      const isHashChange =
        currentUrl.split('#')[0] === url.split('#')[0] && url.includes('#')

      const eventName = isHashChange
        ? 'webNavigation.onReferenceFragmentUpdated'
        : 'webNavigation.onHistoryStateUpdated'

      router.broadcast(eventName, {
        tabId,
        url,
        frameId,
        timeStamp: now,
        processId: details.frame?.processId ?? wc.getProcessId(),
        parentFrameId: isMainFrame ? -1 : 0,
        transitionType: 'link',
        transitionQualifiers: [],
      })
    }) as any)

    wc.on('dom-ready', () => {
      if (wc.isDestroyed()) return

      router.broadcast('webNavigation.onDOMContentLoaded', {
        tabId,
        url: wc.getURL(),
        frameId: 0,
        timeStamp: Date.now(),
        processId: wc.getProcessId(),
        parentFrameId: -1,
      } satisfies NavigationDetails)
    })
  }
}
