import type { Session, WebContents, BaseWindow, BrowserWindow } from 'electron'

/** Configuration for ElectronChromeExtensions */
export interface ExtensionOptions {
  /** The Electron session to attach to */
  session: Session

  /**
   * Callback to create a new tab. The host app must implement this.
   * Return the WebContents of the new tab.
   */
  createTab?: (details: chrome.tabs.CreateProperties) => Promise<WebContents | null>

  /**
   * Callback to remove a tab.
   */
  removeTab?: (webContents: WebContents) => Promise<void>

  /**
   * Callback to select/activate a tab.
   */
  selectTab?: (webContents: WebContents) => void

  /**
   * Callback to create a new window.
   */
  createWindow?: (details: chrome.windows.CreateData) => Promise<BaseWindow | null>

  /**
   * Callback to remove a window.
   */
  removeWindow?: (window: BaseWindow) => Promise<void>

  /**
   * Callback to assign custom tab details. Called when building chrome.tabs.Tab
   * objects, allowing the host app to inject fields like pinned, index, etc.
   */
  assignTabDetails?: (tabId: number, details: Partial<ChromeTabDetails>) => void
}

/** Fields the host app can provide for chrome.tabs.Tab objects */
export interface ChromeTabDetails {
  index: number
  pinned: boolean
  windowId: number
  openerTabId?: number
  groupId?: number
}

/** Configuration for Chrome Web Store support */
export interface WebStoreOptions {
  /** The Electron session to use */
  session: Session

  /** Path to store downloaded extensions. Defaults to `userData/Extensions` */
  extensionsPath?: string

  /**
   * Allowlist of extension IDs. If set, only these can be installed.
   */
  allowlist?: string[]

  /**
   * Denylist of extension IDs. These cannot be installed.
   */
  denylist?: string[]

  /**
   * Minimum manifest version allowed (e.g. 3 to block MV2)
   */
  minimumManifestVersion?: number

  /**
   * Called before installing an extension. Return false to cancel.
   */
  beforeInstall?: (details: InstallDetails) => Promise<boolean>

  /** Whether to enable auto-updates. Defaults to true. */
  autoUpdate?: boolean
}

export interface InstallDetails {
  id: string
  name: string
  version: string
  manifestVersion: number
  iconUrl?: string
}

/** Internal representation of a loaded extension */
export interface ManagedExtension {
  id: string
  path: string
  manifest: ChromeManifest
  installType: 'store' | 'unpacked'
}

/** Subset of Chrome extension manifest we care about */
export interface ChromeManifest {
  manifest_version: 2 | 3
  name: string
  version: string
  description?: string
  permissions?: string[]
  host_permissions?: string[]
  content_scripts?: ContentScriptEntry[]
  background?: {
    service_worker?: string
    scripts?: string[]
    page?: string
    persistent?: boolean
  }
  browser_action?: ActionManifest
  action?: ActionManifest
  icons?: Record<string, string>
  options_page?: string
  options_ui?: { page: string; open_in_tab?: boolean }
  content_security_policy?: string | { extension_pages?: string }
  chrome_url_overrides?: Record<string, string>
  key?: string
  update_url?: string
  default_locale?: string
  devtools_page?: string
  minimum_chrome_version?: string
  short_name?: string
}

export interface ContentScriptEntry {
  matches: string[]
  js?: string[]
  css?: string[]
  run_at?: 'document_start' | 'document_end' | 'document_idle'
  all_frames?: boolean
  match_about_blank?: boolean
}

export interface ActionManifest {
  default_icon?: string | Record<string, string>
  default_title?: string
  default_popup?: string
}

/** Browser action state per extension */
export interface ActionState {
  icon?: string | Record<string, string>
  title?: string
  badgeText?: string
  badgeBackgroundColor?: string
  popup?: string
  enabled: boolean
  /** Per-tab overrides */
  tabOverrides: Map<number, Partial<ActionState>>
}

/** IPC channel names used internally */
export const IPC_CHANNELS = {
  /** Standard chrome.* API invoke */
  CRX_MSG: 'ecs:crx-msg',
  /** Add event listener */
  CRX_ADD_LISTENER: 'ecs:crx-add-listener',
  /** Remove event listener */
  CRX_REMOVE_LISTENER: 'ecs:crx-remove-listener',
  /** Browser action IPC */
  CRX_BROWSER_ACTION: 'ecs:browser-action',
  /** Web store IPC */
  CRX_WEB_STORE: 'ecs:web-store',
} as const

/** CRX3 file header structure */
export interface CRX3Header {
  version: number
  headerSize: number
  publicKey: Buffer
  extensionId: string
  zipOffset: number
}
