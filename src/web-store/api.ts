import { ipcMain } from 'electron'
import type { Session, IpcMainInvokeEvent } from 'electron'
import type { WebStoreOptions, InstallDetails } from '../types'

/** Valid origin for Chrome Web Store pages */
const CWS_ORIGIN = 'https://chromewebstore.google.com'

/**
 * Register IPC handlers for Chrome Web Store operations.
 * Should be called once during app setup.
 */
export function registerWebStoreApi(session: Session, options: WebStoreOptions): void {
  const {
    allowlist,
    denylist,
    minimumManifestVersion,
    beforeInstall,
  } = options

  /**
   * Validate that the IPC sender is a Chrome Web Store page.
   * Returns false (and should reject) if the origin is untrusted.
   */
  function validateSender(event: IpcMainInvokeEvent): boolean {
    const url = event.sender.getURL()
    try {
      const parsed = new URL(url)
      return parsed.origin === CWS_ORIGIN
    } catch {
      return false
    }
  }

  /**
   * Check an extension ID against allowlist/denylist.
   * Returns an error string if blocked, or null if allowed.
   */
  function checkPermission(extensionId: string): string | null {
    if (denylist?.includes(extensionId)) {
      return `Extension ${extensionId} is blocked by denylist`
    }
    if (allowlist && !allowlist.includes(extensionId)) {
      return `Extension ${extensionId} is not in the allowlist`
    }
    return null
  }

  // -------------------------------------------------------------------------
  // ecs:web-store:install
  // -------------------------------------------------------------------------

  ipcMain.handle(
    'ecs:web-store:install',
    async (
      event,
      details: {
        id: string
        manifest: string
        localizedName?: string
        iconUrl?: string
      },
    ) => {
      if (!validateSender(event)) {
        throw new Error('Unauthorized: install request from untrusted origin')
      }

      const { id, manifest: manifestJson, localizedName, iconUrl } = details

      // Parse manifest
      let manifest: any
      try {
        manifest = JSON.parse(manifestJson)
      } catch {
        throw new Error('Invalid manifest JSON')
      }

      // Check allowlist / denylist
      const permErr = checkPermission(id)
      if (permErr) throw new Error(permErr)

      // Check manifest version
      const manifestVersion: number = manifest.manifest_version ?? 2
      if (minimumManifestVersion && manifestVersion < minimumManifestVersion) {
        throw new Error(
          `Extension requires manifest version ${manifestVersion}, ` +
            `but minimum allowed is ${minimumManifestVersion}`,
        )
      }

      // Call beforeInstall hook
      const installDetails: InstallDetails = {
        id,
        name: localizedName || manifest.name || 'Unknown',
        version: manifest.version || '0.0.0',
        manifestVersion,
        iconUrl,
      }

      if (beforeInstall) {
        const allowed = await beforeInstall(installDetails)
        if (!allowed) {
          throw new Error('Installation cancelled by beforeInstall callback')
        }
      }

      // Download and install — delegate to the extension loader
      // The actual download/install is handled by the store's installer module
      // which is wired up externally. We emit an event that the host can listen to.
      const extension = await session.loadExtension(
        await downloadAndExtract(id, options),
      )

      return extension ? 'success' : 'error'
    },
  )

  // -------------------------------------------------------------------------
  // ecs:web-store:uninstall
  // -------------------------------------------------------------------------

  ipcMain.handle(
    'ecs:web-store:uninstall',
    async (event, extensionId: string, _options?: { showConfirmDialog?: boolean }) => {
      if (!validateSender(event)) {
        throw new Error('Unauthorized: uninstall request from untrusted origin')
      }

      const extension = session
        .getAllExtensions()
        .find((ext) => ext.id === extensionId)
      if (!extension) {
        throw new Error(`Extension ${extensionId} not found`)
      }

      session.removeExtension(extensionId)
    },
  )

  // -------------------------------------------------------------------------
  // ecs:web-store:get-status
  // -------------------------------------------------------------------------

  ipcMain.handle(
    'ecs:web-store:get-status',
    async (_event, extensionId: string) => {
      const extensions = session.getAllExtensions()
      const ext = extensions.find((e) => e.id === extensionId)

      if (!ext) return 'installable'
      // Electron doesn't have a disabled state natively; all loaded extensions
      // are considered enabled.
      return 'enabled'
    },
  )

  // -------------------------------------------------------------------------
  // ecs:web-store:get-all
  // -------------------------------------------------------------------------

  ipcMain.handle('ecs:web-store:get-all', async () => {
    const extensions = session.getAllExtensions()
    return extensions.map((ext) => ({
      id: ext.id,
      name: ext.name,
      version: ext.manifest.version,
      enabled: true,
      type: 'extension',
      installType: 'normal',
      mayDisable: true,
      icons: formatIcons(ext),
    }))
  })

  // -------------------------------------------------------------------------
  // ecs:web-store:set-enabled
  // -------------------------------------------------------------------------

  ipcMain.handle(
    'ecs:web-store:set-enabled',
    async (_event, extensionId: string, _enabled: boolean) => {
      // Electron doesn't have enable/disable for extensions at the session level.
      // This is a stub to satisfy the CWS page. A full implementation would
      // track enabled state externally and reload/unload as needed.
      const ext = session.getAllExtensions().find((e) => e.id === extensionId)
      if (!ext) throw new Error(`Extension ${extensionId} not found`)
    },
  )
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Download a CRX from the Chrome Web Store and extract it to disk.
 * Returns the path to the extracted extension directory.
 */
async function downloadAndExtract(
  extensionId: string,
  options: WebStoreOptions,
): Promise<string> {
  const { downloadExtension } = await import('./installer')
  const extensionsPath = options.extensionsPath ?? ''
  const result = await downloadExtension(extensionId, extensionsPath)
  return result.path
}

function formatIcons(ext: Electron.Extension): Array<{ size: number; url: string }> {
  const manifest = ext.manifest as any
  const icons: Record<string, string> = manifest.icons || {}
  return Object.entries(icons).map(([size, path]) => ({
    size: parseInt(size, 10),
    url: `chrome-extension://${ext.id}/${path}`,
  }))
}
