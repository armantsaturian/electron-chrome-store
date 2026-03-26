// electron-chrome-store — chrome.browserAction / chrome.action API handler
// MIT License — (c) 2026 ArcNext Labs

import type { ApiContext } from './api-context'
import type { HandlerContext } from '../router'
import type { ActionState, ActionManifest } from '../types'

export class BrowserActionAPI {
  private ctx: ApiContext
  private actionStateMap = new Map<string, ActionState>()

  constructor(ctx: ApiContext) {
    this.ctx = ctx

    this.registerHandlers()
    this.setupExtensionLoadedListener()
  }

  /**
   * Get the action state for an extension, optionally with per-tab overrides applied.
   */
  getActionState(extensionId: string, tabId?: number): ActionState | undefined {
    const state = this.actionStateMap.get(extensionId)
    if (!state) return undefined

    if (tabId !== undefined) {
      const tabOverride = state.tabOverrides.get(tabId)
      if (tabOverride) {
        return { ...state, ...tabOverride, tabOverrides: state.tabOverrides }
      }
    }

    return state
  }

  private getOrCreateState(extensionId: string): ActionState {
    let state = this.actionStateMap.get(extensionId)
    if (!state) {
      state = { enabled: true, tabOverrides: new Map() }
      this.actionStateMap.set(extensionId, state)
    }
    return state
  }

  private registerHandlers(): void {
    const handle = this.ctx.router.handle.bind(this.ctx.router)

    // Register both MV2 (browserAction) and MV3 (action) names
    const namespaces = ['browserAction', 'action'] as const

    for (const ns of namespaces) {
      handle(`${ns}.setIcon`, this.setIcon.bind(this))
      handle(`${ns}.setTitle`, this.setTitle.bind(this))
      handle(`${ns}.setBadgeText`, this.setBadgeText.bind(this))
      handle(`${ns}.setBadgeBackgroundColor`, this.setBadgeBackgroundColor.bind(this))
      handle(`${ns}.setPopup`, this.setPopup.bind(this))
      handle(`${ns}.getPopup`, this.getPopup.bind(this))
      handle(`${ns}.enable`, this.enable.bind(this))
      handle(`${ns}.disable`, this.disable.bind(this))
    }
  }

  private getExtensionId(ctx: HandlerContext): string {
    return ctx.extensionId
  }

  private async setIcon(
    ctx: HandlerContext,
    details: { imageData?: unknown; path?: string | Record<string, string>; tabId?: number },
  ): Promise<void> {
    const extensionId = this.getExtensionId(ctx)
    const state = this.getOrCreateState(extensionId)

    const icon = details.path
    if (details.tabId !== undefined) {
      const override = state.tabOverrides.get(details.tabId) ?? {}
      override.icon = icon
      state.tabOverrides.set(details.tabId, override)
    } else {
      state.icon = icon
    }
  }

  private async setTitle(
    ctx: HandlerContext,
    details: { title: string; tabId?: number },
  ): Promise<void> {
    const extensionId = this.getExtensionId(ctx)
    const state = this.getOrCreateState(extensionId)

    if (details.tabId !== undefined) {
      const override = state.tabOverrides.get(details.tabId) ?? {}
      override.title = details.title
      state.tabOverrides.set(details.tabId, override)
    } else {
      state.title = details.title
    }
  }

  private async setBadgeText(
    ctx: HandlerContext,
    details: { text: string; tabId?: number },
  ): Promise<void> {
    const extensionId = this.getExtensionId(ctx)
    const state = this.getOrCreateState(extensionId)

    if (details.tabId !== undefined) {
      const override = state.tabOverrides.get(details.tabId) ?? {}
      override.badgeText = details.text
      state.tabOverrides.set(details.tabId, override)
    } else {
      state.badgeText = details.text
    }
  }

  private async setBadgeBackgroundColor(
    ctx: HandlerContext,
    details: { color: string | [number, number, number, number]; tabId?: number },
  ): Promise<void> {
    const extensionId = this.getExtensionId(ctx)
    const state = this.getOrCreateState(extensionId)

    const color = Array.isArray(details.color)
      ? `rgba(${details.color[0]}, ${details.color[1]}, ${details.color[2]}, ${(details.color[3] ?? 255) / 255})`
      : details.color

    if (details.tabId !== undefined) {
      const override = state.tabOverrides.get(details.tabId) ?? {}
      override.badgeBackgroundColor = color
      state.tabOverrides.set(details.tabId, override)
    } else {
      state.badgeBackgroundColor = color
    }
  }

  private async setPopup(
    ctx: HandlerContext,
    details: { popup: string; tabId?: number },
  ): Promise<void> {
    const extensionId = this.getExtensionId(ctx)
    const state = this.getOrCreateState(extensionId)

    if (details.tabId !== undefined) {
      const override = state.tabOverrides.get(details.tabId) ?? {}
      override.popup = details.popup
      state.tabOverrides.set(details.tabId, override)
    } else {
      state.popup = details.popup
    }
  }

  private async getPopup(
    ctx: HandlerContext,
    details: { tabId?: number },
  ): Promise<string> {
    const extensionId = this.getExtensionId(ctx)
    const state = this.actionStateMap.get(extensionId)
    if (!state) return ''

    if (details.tabId !== undefined) {
      const override = state.tabOverrides.get(details.tabId)
      if (override?.popup !== undefined) return override.popup
    }

    return state.popup ?? ''
  }

  private async enable(
    ctx: HandlerContext,
    tabId?: number,
  ): Promise<void> {
    const extensionId = this.getExtensionId(ctx)
    const state = this.getOrCreateState(extensionId)

    if (tabId !== undefined) {
      const override = state.tabOverrides.get(tabId) ?? {}
      override.enabled = true
      state.tabOverrides.set(tabId, override)
    } else {
      state.enabled = true
    }
  }

  private async disable(
    ctx: HandlerContext,
    tabId?: number,
  ): Promise<void> {
    const extensionId = this.getExtensionId(ctx)
    const state = this.getOrCreateState(extensionId)

    if (tabId !== undefined) {
      const override = state.tabOverrides.get(tabId) ?? {}
      override.enabled = false
      state.tabOverrides.set(tabId, override)
    } else {
      state.enabled = false
    }
  }

  private setupExtensionLoadedListener(): void {
    const { session, router } = this.ctx

    // Initialize default action state from manifest when extension is loaded
    session.on('extension-loaded', (_event, ext) => {
      const manifest = ext.manifest as { browser_action?: ActionManifest; action?: ActionManifest }
      const actionManifest = manifest.action ?? manifest.browser_action

      const state: ActionState = {
        enabled: true,
        tabOverrides: new Map(),
      }

      if (actionManifest) {
        state.icon = actionManifest.default_icon
        state.title = actionManifest.default_title
        state.popup = actionManifest.default_popup
      }

      this.actionStateMap.set(ext.id, state)
    })

    // Clean up on extension unloaded
    session.on('extension-unloaded', (_event, ext) => {
      this.actionStateMap.delete(ext.id)
    })
  }

  /**
   * Called by the host app when a browser action button is clicked.
   * If the extension has no popup, fires the onClicked event.
   */
  handleClicked(extensionId: string, tab: chrome.tabs.Tab): void {
    const state = this.actionStateMap.get(extensionId)
    if (!state?.enabled) return

    // If there's a popup, the host app should show it instead of calling this
    if (state.popup) return

    this.ctx.router.sendToExtension(extensionId, 'browserAction.onClicked', tab)
    this.ctx.router.sendToExtension(extensionId, 'action.onClicked', tab)
  }
}
