// electron-chrome-store — chrome.windows API handler
// MIT License — (c) 2026 ArcNext Labs

import type { BaseWindow, BrowserWindow } from 'electron'
import type { HandlerContext, HandlerFn } from '../router'
import type { ApiContext } from './api-context'

export class WindowsAPI {
  private ctx: ApiContext

  constructor(ctx: ApiContext) {
    this.ctx = ctx

    const handle = ctx.router.handle.bind(ctx.router)

    handle('windows.get', this.get.bind(this) as HandlerFn)
    handle('windows.getCurrent', this.getCurrent.bind(this) as HandlerFn)
    handle('windows.getAll', this.getAll.bind(this) as HandlerFn)
    handle('windows.create', this.create.bind(this) as HandlerFn)
    handle('windows.remove', this.remove.bind(this) as HandlerFn)
    handle('windows.update', this.update.bind(this) as HandlerFn)
  }

  private buildWindowObject(win: BaseWindow): chrome.windows.Window | null {
    if (win.isDestroyed()) return null

    const windowId = (win as any).id as number
    if (windowId === undefined) return null

    const bounds = win.getBounds()

    let state: 'normal' | 'minimized' | 'maximized' | 'fullscreen' = 'normal' as const
    if (win.isMinimized()) state = 'minimized'
    else if (win.isMaximized()) state = 'maximized'
    else if (win.isFullScreen()) state = 'fullscreen'

    return {
      id: windowId,
      focused: win.isFocused(),
      top: bounds.y,
      left: bounds.x,
      width: bounds.width,
      height: bounds.height,
      incognito: false,
      type: 'normal',
      state,
      alwaysOnTop: win.isAlwaysOnTop(),
    } as chrome.windows.Window
  }

  private getTabsForWindow(win: BaseWindow): chrome.tabs.Tab[] {
    const tabs = this.ctx.store.getTabsForWindow(win)
    const result: chrome.tabs.Tab[] = []
    for (const wc of tabs) {
      const details = this.ctx.store.getTabDetails(wc.id)
      if (details) result.push(details)
    }
    return result
  }

  private findWindowById(windowId: number): BaseWindow | undefined {
    for (const win of this.ctx.store.windows) {
      if (!win.isDestroyed() && (win as any).id === windowId) return win
    }
    return undefined
  }

  private async get(
    _ctx: HandlerContext,
    windowId: number,
    getInfo?: any,
  ): Promise<chrome.windows.Window | null> {
    const win = this.findWindowById(windowId)
    if (!win || win.isDestroyed()) return null

    const windowObj = this.buildWindowObject(win)
    if (!windowObj) return null

    if (getInfo?.populate) {
      windowObj.tabs = this.getTabsForWindow(win)
    }

    return windowObj
  }

  private async getCurrent(
    ctx: HandlerContext,
    getInfo?: any,
  ): Promise<chrome.windows.Window | null> {
    const win = this.ctx.store.getWindowByTabId(ctx.sender.id)
    if (!win || win.isDestroyed()) return null

    const windowObj = this.buildWindowObject(win)
    if (!windowObj) return null

    if (getInfo?.populate) {
      windowObj.tabs = this.getTabsForWindow(win)
    }

    return windowObj
  }

  private async getAll(
    _ctx: HandlerContext,
    getInfo?: any,
  ): Promise<chrome.windows.Window[]> {
    const results: chrome.windows.Window[] = []

    for (const win of this.ctx.store.windows) {
      const windowObj = this.buildWindowObject(win)
      if (!windowObj) continue

      if (getInfo?.populate) {
        windowObj.tabs = this.getTabsForWindow(win)
      }

      results.push(windowObj)
    }

    return results
  }

  private async create(
    _ctx: HandlerContext,
    createData?: chrome.windows.CreateData,
  ): Promise<chrome.windows.Window | null> {
    if (!this.ctx.options.createWindow) return null

    const win = await this.ctx.options.createWindow(createData ?? {})
    if (!win || win.isDestroyed()) return null

    return this.buildWindowObject(win)
  }

  private async remove(
    _ctx: HandlerContext,
    windowId: number,
  ): Promise<void> {
    if (!this.ctx.options.removeWindow) return

    const win = this.findWindowById(windowId)
    if (!win || win.isDestroyed()) return

    await this.ctx.options.removeWindow(win)
  }

  private async update(
    _ctx: HandlerContext,
    windowId: number,
    updateInfo: chrome.windows.UpdateInfo,
  ): Promise<chrome.windows.Window | null> {
    const win = this.findWindowById(windowId)
    if (!win || win.isDestroyed()) return null

    if (updateInfo.focused === true) {
      win.focus()
    }

    if (updateInfo.state) {
      switch (updateInfo.state) {
        case 'minimized':
          win.minimize()
          break
        case 'maximized':
          win.maximize()
          break
        case 'fullscreen':
          win.setFullScreen(true)
          break
        case 'normal':
          if (win.isMinimized()) win.restore()
          if (win.isMaximized()) win.unmaximize()
          if (win.isFullScreen()) win.setFullScreen(false)
          break
      }
    }

    if (updateInfo.left !== undefined || updateInfo.top !== undefined ||
        updateInfo.width !== undefined || updateInfo.height !== undefined) {
      const bounds = win.getBounds()
      win.setBounds({
        x: updateInfo.left ?? bounds.x,
        y: updateInfo.top ?? bounds.y,
        width: updateInfo.width ?? bounds.width,
        height: updateInfo.height ?? bounds.height,
      })
    }

    if (updateInfo.drawAttention) {
      // flashFrame is only on BrowserWindow
      if ('flashFrame' in win && typeof (win as BrowserWindow).flashFrame === 'function') {
        (win as BrowserWindow).flashFrame(true)
      }
    }

    return this.buildWindowObject(win)
  }
}
