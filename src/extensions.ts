import { Session, WebContents, BaseWindow, protocol, net } from 'electron'
import * as path from 'path'
import * as fs from 'fs'

import { ExtensionOptions, IPC_CHANNELS } from './types'
import { ExtensionRouter, getRouter } from './router'
import { ExtensionStore } from './store'

// API handler classes — each registers its chrome.* handlers on the router
import {
  TabsAPI,
  RuntimeAPI,
  BrowserActionAPI,
  CookiesAPI,
  ContextMenusAPI,
  WebNavigationAPI,
  WindowsAPI,
} from './api'

/** Static lookup: session -> instance */
const instancesBySession = new WeakMap<Session, ElectronChromeExtensions>()

/**
 * The primary public API for Chrome extension support in Electron.
 *
 * Create one instance per session. It wires up IPC routing, state tracking,
 * and all chrome.* API implementations.
 */
export class ElectronChromeExtensions {
  private readonly router: ExtensionRouter
  private readonly store: ExtensionStore
  private readonly session: Session
  private readonly options: ExtensionOptions

  // Keep references so API classes aren't GC'd
  private apis: {
    tabs: TabsAPI
    runtime: RuntimeAPI
    browserAction: BrowserActionAPI
    cookies: CookiesAPI
    contextMenus: ContextMenusAPI
    webNavigation: WebNavigationAPI
    windows: WindowsAPI
  }

  constructor(options: ExtensionOptions) {
    this.options = options
    this.session = options.session

    // Prevent double-init on the same session
    if (instancesBySession.has(this.session)) {
      throw new Error(
        '[electron-chrome-store] ElectronChromeExtensions already created for this session',
      )
    }

    // Core infrastructure
    this.router = getRouter(this.session)
    this.store = new ExtensionStore()

    // Register all chrome.* API handlers
    const apiCtx = {
      router: this.router,
      store: this.store,
      session: this.session,
      options: this.options,
    }

    this.apis = {
      tabs: new TabsAPI(apiCtx),
      runtime: new RuntimeAPI(apiCtx),
      browserAction: new BrowserActionAPI(apiCtx),
      cookies: new CookiesAPI(apiCtx),
      contextMenus: new ContextMenusAPI(apiCtx),
      webNavigation: new WebNavigationAPI(apiCtx),
      windows: new WindowsAPI(apiCtx),
    }

    // Track extension lifecycle
    this.session.on('extension-loaded', (_event, ext) => {
      this.onExtensionLoaded(ext)
    })
    this.session.on('extension-unloaded', (_event, ext) => {
      this.onExtensionUnloaded(ext)
    })

    // Register crx:// protocol for this session
    ElectronChromeExtensions.handleCRXProtocol(this.session)

    // Store for static lookup
    instancesBySession.set(this.session, this)
  }

  /** Look up an existing instance by its session */
  static fromSession(session: Session): ElectronChromeExtensions | undefined {
    return instancesBySession.get(session)
  }

  /**
   * Register a WebContents as a chrome tab.
   * The host app should call this whenever a new tab-like view is created.
   */
  addTab(webContents: WebContents, window: BaseWindow): void {
    this.store.addTab(webContents, window)

    // Let API handlers react (e.g. tabs.onCreated)
    if (this.options.assignTabDetails) {
      const details = this.store.getTabDetails(webContents.id)
      if (details) {
        this.options.assignTabDetails(webContents.id, details)
      }
    }
  }

  /** Unregister a tab */
  removeTab(webContents: WebContents): void {
    this.store.removeTab(webContents)
  }

  /** Notify that a tab became active (e.g. user clicked on it) */
  selectTab(webContents: WebContents): void {
    const window = this.store.getWindowForTab(webContents)
    if (window) {
      this.store.setActiveTab(window, webContents)
    }

    // Host app callback
    this.options.selectTab?.(webContents)
  }

  /**
   * Get Electron MenuItem objects for context menu items contributed by
   * extensions for the given context.
   */
  getContextMenuItems(
    webContents: WebContents,
    params: Electron.ContextMenuParams,
  ): Electron.MenuItem[] {
    const extensions = this.session.getAllExtensions()
    const tab = this.store.getTabDetails(webContents.id)
    const items: Electron.MenuItem[] = []

    for (const ext of extensions) {
      const extItems = this.apis.contextMenus.buildMenuItems(ext.id, params, tab)
      items.push(...extItems)
    }

    return items
  }

  /**
   * Get URL overrides from all loaded extensions.
   * Returns a map from override type (e.g. "newtab") to the extension page URL.
   */
  getURLOverrides(): Map<string, string> {
    const overrides = new Map<string, string>()
    const extensions = this.session.getAllExtensions()

    for (const ext of extensions) {
      const chromeUrlOverrides = ext.manifest?.chrome_url_overrides
      if (!chromeUrlOverrides) continue

      for (const [key, page] of Object.entries(chromeUrlOverrides)) {
        overrides.set(key, `chrome-extension://${ext.id}/${page}`)
      }
    }

    return overrides
  }

  /**
   * Register the crx:// protocol handler for serving extension icons.
   * URL format: crx://extension-icon/{extensionId}/{size}/{resize}
   */
  static handleCRXProtocol(session: Session): void {
    // Avoid double-registration — protocol.handle throws if already registered
    try {
      session.protocol.handle('crx', (request) => {
        return handleCRXRequest(session, request)
      })
    } catch {
      // Already registered for this session, that's fine
    }
  }

  // ---- Private ----------------------------------------------------------

  private onExtensionLoaded(ext: Electron.Extension): void {
    // Nothing for now — individual API handlers listen for this via session events
  }

  private onExtensionUnloaded(ext: Electron.Extension): void {
    // Cleanup happens in individual API handlers
  }
}

// ---- crx:// protocol handler -----------------------------------------------

const ICON_SIZES = [16, 24, 32, 48, 64, 128, 256]

async function handleCRXRequest(session: Session, request: Request): Promise<Response> {
  const url = new URL(request.url)
  // Expected: crx://extension-icon/{extensionId}/{size}/{resize}
  // hostname = "extension-icon", pathname = "/{extensionId}/{size}/{resize}"
  if (url.hostname !== 'extension-icon') {
    return new Response('Not found', { status: 404 })
  }

  const parts = url.pathname.split('/').filter(Boolean)
  const extensionId = parts[0]
  const requestedSize = parseInt(parts[1], 10) || 32
  const resize = parts[2] || '1'

  if (!extensionId) {
    return new Response('Missing extension ID', { status: 400 })
  }

  const ext = session.getExtension(extensionId)
  if (!ext) {
    return new Response('Extension not found', { status: 404 })
  }

  const icons: Record<string, string> | undefined = ext.manifest?.icons
  if (!icons) {
    return new Response('No icons in manifest', { status: 404 })
  }

  // Find the best icon size: prefer exact match, then next larger, then largest available
  const iconPath = resolveIcon(icons, requestedSize)
  if (!iconPath) {
    return new Response('No suitable icon', { status: 404 })
  }

  const fullPath = path.join(ext.path, iconPath)

  try {
    const data = await fs.promises.readFile(fullPath)
    const ext_ = path.extname(iconPath).toLowerCase()
    const mimeType =
      ext_ === '.svg' ? 'image/svg+xml' :
      ext_ === '.webp' ? 'image/webp' :
      'image/png'

    return new Response(data, {
      status: 200,
      headers: { 'Content-Type': mimeType },
    })
  } catch {
    return new Response('Icon file not found', { status: 404 })
  }
}

function resolveIcon(icons: Record<string, string>, targetSize: number): string | undefined {
  const sizes = Object.keys(icons)
    .map(Number)
    .filter((n) => !isNaN(n))
    .sort((a, b) => a - b)

  if (sizes.length === 0) return undefined

  // Exact match
  if (icons[String(targetSize)]) return icons[String(targetSize)]

  // Next size up
  for (const size of sizes) {
    if (size >= targetSize) return icons[String(size)]
  }

  // Largest available (better to scale down than have nothing)
  return icons[String(sizes[sizes.length - 1])]
}
