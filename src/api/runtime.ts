// electron-chrome-store — chrome.runtime API handler
// MIT License — (c) 2026 ArcNext Labs

import type { ApiContext } from './api-context'
import type { HandlerContext } from '../router'
import type { ChromeManifest } from '../types'

export class RuntimeAPI {
  private ctx: ApiContext

  constructor(ctx: ApiContext) {
    this.ctx = ctx

    const handle = ctx.router.handle.bind(ctx.router)

    handle('runtime.getManifest', this.getManifest.bind(this))
    handle('runtime.getURL', this.getURL.bind(this))
    handle('runtime.sendMessage', this.sendMessage.bind(this))
    handle('runtime.getPlatformInfo', this.getPlatformInfo.bind(this))
    handle('runtime.openOptionsPage', this.openOptionsPage.bind(this))

    this.setupEvents()
  }

  private getManifestForExtension(extensionId: string): ChromeManifest | null {
    const ext = this.ctx.session.getExtension(extensionId)
    if (!ext) return null
    return ext.manifest as ChromeManifest
  }

  private async getManifest(
    ctx: HandlerContext,
  ): Promise<ChromeManifest | null> {
    return this.getManifestForExtension(ctx.extensionId)
  }

  private async getURL(
    ctx: HandlerContext,
    path: string,
  ): Promise<string> {
    const cleanPath = path.replace(/^\//, '')
    return `chrome-extension://${ctx.extensionId}/${cleanPath}`
  }

  private async sendMessage(
    ctx: HandlerContext,
    extensionId: string | undefined,
    message: unknown,
    options?: { includeTlsChannelId?: boolean },
  ): Promise<unknown> {
    // If no extensionId provided, it's the calling extension
    const targetExtensionId = extensionId || ctx.extensionId
    const senderExtensionId = ctx.extensionId

    // Build a sender object per Chrome extension messaging spec
    const sender: chrome.runtime.MessageSender = {
      id: senderExtensionId,
      url: ctx.sender.isDestroyed() ? undefined : ctx.sender.getURL(),
      tab: undefined, // populated below if sender is a tab
    }

    const senderTabId = ctx.sender.id
    const senderTab = this.ctx.store.getTabDetails(senderTabId)
    if (senderTab) {
      sender.tab = {
        id: senderTabId,
        index: senderTab.index ?? 0,
        windowId: senderTab.windowId ?? -1,
        active: senderTab.active ?? false,
        pinned: senderTab.pinned ?? false,
        highlighted: senderTab.active ?? false,
        incognito: false,
        selected: senderTab.active ?? false,
        discarded: false,
        autoDiscardable: true,
        groupId: senderTab.groupId ?? -1,
      } as chrome.tabs.Tab
    }

    // Route to background / service worker of the target extension
    return this.ctx.router.sendToExtension(targetExtensionId, 'runtime.onMessage', {
      message,
      sender,
    })
  }

  private async getPlatformInfo(_ctx: HandlerContext): Promise<chrome.runtime.PlatformInfo> {
    const osMap: Record<string, string> = {
      darwin: 'mac',
      win32: 'win',
      linux: 'linux',
      freebsd: 'openbsd',
      openbsd: 'openbsd',
    }

    const archMap: Record<string, string> = {
      arm: 'arm',
      arm64: 'arm',
      ia32: 'x86-32',
      x64: 'x86-64',
    }

    return {
      os: osMap[process.platform] ?? 'linux',
      arch: archMap[process.arch] ?? 'x86-64',
      nacl_arch: 'x86-64',
    } as chrome.runtime.PlatformInfo
  }

  private async openOptionsPage(
    ctx: HandlerContext,
  ): Promise<void> {
    const extensionId = ctx.extensionId
    const manifest = this.getManifestForExtension(extensionId)
    if (!manifest) return

    const optionsPath =
      manifest.options_ui?.page ?? manifest.options_page
    if (!optionsPath) return

    const url = `chrome-extension://${extensionId}/${optionsPath.replace(/^\//, '')}`

    if (this.ctx.options.createTab) {
      await this.ctx.options.createTab({ url, active: true })
    }
  }

  private setupEvents(): void {
    const { router, session } = this.ctx

    // runtime.onInstalled — emitted when an extension is loaded
    session.on('extension-loaded', (_event, ext) => {
      router.sendToExtension(ext.id, 'runtime.onInstalled', {
        reason: 'install' as chrome.runtime.OnInstalledReason,
      })
    })

    // runtime.onStartup — emitted once at app start
    // The host app should call this after all extensions are loaded.
    // We defer it slightly to give background scripts time to register listeners.
    process.nextTick(() => {
      router.broadcast('runtime.onStartup')
    })
  }
}
