import { contextBridge, ipcRenderer } from 'electron'

/**
 * Preload script for Chrome Web Store pages (https://chromewebstore.google.com).
 * Injects `chrome.webstorePrivate` and `chrome.management` APIs that the CWS
 * page expects, forwarding operations to the main process via IPC.
 */

// ---------------------------------------------------------------------------
// chrome.webstorePrivate
// ---------------------------------------------------------------------------

const webstorePrivate = {
  beginInstallWithManifest3(
    details: { id: string; manifest: string; localizedName?: string; iconUrl?: string },
    callback?: (result: string) => void,
  ): void {
    ipcRenderer
      .invoke('ecs:web-store:install', details)
      .then((result: string) => callback?.(result ?? ''))
      .catch((err: Error) => callback?.(`error: ${err.message}`))
  },

  getExtensionStatus(
    extensionId: string,
    _manifest?: string,
    callback?: (status: string) => void,
  ): void {
    ipcRenderer
      .invoke('ecs:web-store:get-status', extensionId)
      .then((status: string) => callback?.(status))
      .catch(() => callback?.('installable'))
  },

  completeInstall(extensionId: string, callback?: () => void): void {
    // Install is completed in beginInstallWithManifest3; this is a no-op.
    void extensionId
    callback?.()
  },

  isPendingCustodianApproval(extensionId: string, callback?: (pending: boolean) => void): void {
    void extensionId
    callback?.(false)
  },
}

// ---------------------------------------------------------------------------
// chrome.management (subset)
// ---------------------------------------------------------------------------

const management = {
  getAll(callback?: (extensions: any[]) => void): void | Promise<any[]> {
    const promise = ipcRenderer.invoke('ecs:web-store:get-all')
    if (callback) {
      promise
        .then((exts: any[]) => callback(exts))
        .catch(() => callback([]))
      return
    }
    return promise
  },

  uninstall(
    extensionId: string,
    options?: { showConfirmDialog?: boolean },
    callback?: () => void,
  ): void {
    ipcRenderer
      .invoke('ecs:web-store:uninstall', extensionId, options)
      .then(() => callback?.())
      .catch(() => callback?.())
  },

  setEnabled(extensionId: string, enabled: boolean, callback?: () => void): void {
    ipcRenderer
      .invoke('ecs:web-store:set-enabled', extensionId, enabled)
      .then(() => callback?.())
      .catch(() => callback?.())
  },
}

// ---------------------------------------------------------------------------
// Expose APIs to the main world
// ---------------------------------------------------------------------------

contextBridge.exposeInMainWorld('__ecsWebstore', {
  webstorePrivate,
  management,
})

// ---------------------------------------------------------------------------
// Inject into chrome.* namespace via a page-level script
// ---------------------------------------------------------------------------

function injectPageScript(): void {
  const script = document.createElement('script')
  script.textContent = `
    (function() {
      var ecs = window.__ecsWebstore;
      if (!ecs) return;

      // Ensure chrome object exists
      if (typeof chrome === 'undefined') window.chrome = {};

      chrome.webstorePrivate = ecs.webstorePrivate;
      chrome.management = Object.assign(chrome.management || {}, ecs.management);

      // Clean up the bridge object
      delete window.__ecsWebstore;
    })();
  `
  ;(document.head || document.documentElement).appendChild(script)
  script.remove()
}

// ---------------------------------------------------------------------------
// User-agent override
// ---------------------------------------------------------------------------

function patchUserAgent(): void {
  const ua = navigator.userAgent
  // Only patch if it doesn't already look like Chrome
  if (/Chrome\/\d+/.test(ua)) return

  const chromeVersion = '124.0.0.0'
  const patchedUA = `${ua} Chrome/${chromeVersion}`

  Object.defineProperty(navigator, 'userAgent', {
    get: () => patchedUA,
    configurable: true,
  })
  Object.defineProperty(navigator, 'userAgentData', {
    get: () => ({
      brands: [
        { brand: 'Chromium', version: chromeVersion.split('.')[0] },
        { brand: 'Google Chrome', version: chromeVersion.split('.')[0] },
      ],
      mobile: false,
      platform: navigator.platform,
    }),
    configurable: true,
  })
}

// Run injection on DOM ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', injectPageScript)
} else {
  injectPageScript()
}

patchUserAgent()
