// electron-chrome-store — Main web store setup
// MIT License — (c) 2026 ArcNext Labs

import * as path from 'path'
import { app, ipcMain } from 'electron'
import type { Session } from 'electron'
import type { WebStoreOptions } from '../types'
import { IPC_CHANNELS } from '../types'
import { loadAllExtensions } from './loader'
import { initAutoUpdater } from './updater'

/**
 * Install Chrome Web Store support into an Electron session.
 *
 * This sets up:
 * 1. Extension loading from disk on app ready
 * 2. A preload script for Chrome Web Store page integration
 * 3. IPC handlers for install, uninstall, and status queries
 * 4. Optional auto-update checking (enabled by default)
 */
export function installChromeWebStore(options: WebStoreOptions): void {
  const {
    session: targetSession,
    allowlist,
    denylist,
    minimumManifestVersion,
    beforeInstall,
  } = options

  const extensionsPath =
    options.extensionsPath ?? path.join(app.getPath('userData'), 'Extensions')
  const autoUpdate = options.autoUpdate !== false

  // Register the web store preload script on the session.
  // The actual preload file is built by another agent — we just wire it up here.
  const preloadPath = path.join(__dirname, 'preload.js')
  targetSession.setPreloads([
    ...targetSession.getPreloads(),
    preloadPath,
  ])

  // IPC handler for web store operations
  ipcMain.handle(IPC_CHANNELS.CRX_WEB_STORE, async (_event, action: string, ...args: any[]) => {
    switch (action) {
      case 'install': {
        const [extensionId] = args as [string]

        // Validate against allowlist/denylist
        if (denylist?.includes(extensionId)) {
          throw new Error(`Extension ${extensionId} is blocked by denylist`)
        }
        if (allowlist && !allowlist.includes(extensionId)) {
          throw new Error(`Extension ${extensionId} is not in the allowlist`)
        }

        // Lazy-import the installer to avoid circular dependencies and because
        // another agent builds that file — it may not exist during early dev.
        const { installExtension } = require('./installer')
        const result = await installExtension(targetSession, extensionId, {
          extensionsPath,
          minimumManifestVersion,
          beforeInstall,
        })

        return result
      }

      case 'uninstall': {
        const [extensionId] = args as [string]

        const { uninstallExtension } = require('./installer')
        await uninstallExtension(targetSession, extensionId, extensionsPath)

        return { success: true }
      }

      case 'getStatus': {
        const [extensionId] = args as [string]
        const loaded = targetSession.getAllExtensions()
        const ext = loaded.find((e) => e.id === extensionId)

        if (ext) {
          return { installed: true, enabled: true, id: ext.id, name: ext.name }
        }

        return { installed: false, enabled: false }
      }

      case 'getAll': {
        const loaded = targetSession.getAllExtensions()
        return loaded.map((ext) => ({
          id: ext.id,
          name: ext.name,
          version: ext.manifest.version,
        }))
      }

      default:
        throw new Error(`Unknown web store action: ${action}`)
    }
  })

  // Load extensions and optionally start auto-updater once the app is ready
  app.whenReady().then(async () => {
    try {
      await loadAllExtensions(targetSession, extensionsPath)
    } catch (err) {
      console.error('[electron-chrome-store] Failed to load extensions:', err)
    }

    if (autoUpdate) {
      initAutoUpdater(targetSession, extensionsPath)
    }
  })
}
