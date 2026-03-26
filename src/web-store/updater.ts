// electron-chrome-store — Extension auto-update via Omaha protocol
// MIT License — (c) 2026 ArcNext Labs

import * as fs from 'fs'
import * as path from 'path'
import { app, powerMonitor } from 'electron'
import type { Session } from 'electron'
import { discoverExtensions, loadAllExtensions } from './loader'
import type { DiscoveredExtension } from './loader'

const UPDATE_ENDPOINT = 'https://update.googleapis.com/service/update2/json'

/** Minimum interval between update checks (3 hours in ms) */
const MIN_CHECK_INTERVAL_MS = 3 * 60 * 60 * 1000

/** Default periodic check interval (5 hours in ms) */
const PERIODIC_CHECK_INTERVAL_MS = 5 * 60 * 60 * 1000

/** System idle threshold — skip updates if idle longer than this (1 hour in s) */
const IDLE_THRESHOLD_SECONDS = 60 * 60

/** Info about an available update for a single extension */
export interface UpdateInfo {
  id: string
  currentVersion: string
  newVersion: string
  downloadUrl: string
}

/**
 * Derive a Chrome-ish version string from the Electron version.
 * Electron's Chromium major version roughly corresponds to the Chrome release.
 */
function getChromeVersion(): string {
  try {
    return process.versions.chrome ?? '120.0.0.0'
  } catch {
    return '120.0.0.0'
  }
}

/**
 * Determine the OS platform identifier for the Omaha request.
 */
function getOsPlatform(): string {
  switch (process.platform) {
    case 'darwin':
      return 'mac'
    case 'win32':
      return 'win'
    case 'linux':
      return 'linux'
    default:
      return process.platform
  }
}

/**
 * Batch-check a list of discovered extensions for available updates
 * using Google's Omaha/update2 JSON protocol.
 *
 * Returns only extensions that have an update available.
 */
export async function checkForUpdates(
  extensions: DiscoveredExtension[]
): Promise<UpdateInfo[]> {
  // Only check store extensions — unpacked extensions don't update via CWS
  const storeExtensions = extensions.filter((e) => e.installType === 'store')
  if (storeExtensions.length === 0) return []

  const requestBody = {
    request: {
      '@os': getOsPlatform(),
      '@updater': 'electron-chrome-store',
      acceptformat: 'crx2,crx3',
      app: storeExtensions.map((ext) => ({
        appid: ext.id,
        version: ext.manifest.version,
        enabled: true,
        ping: { r: -1 },
      })),
      prodversion: getChromeVersion(),
    },
  }

  let responseData: any
  try {
    const response = await fetch(UPDATE_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody),
    })

    if (!response.ok) {
      console.warn(
        `[electron-chrome-store] Update check failed with status ${response.status}`
      )
      return []
    }

    const text = await response.text()
    // Google's response may be prefixed with )]}' — strip it
    const cleaned = text.replace(/^\)\]\}'\n?/, '')
    responseData = JSON.parse(cleaned)
  } catch (err) {
    console.warn('[electron-chrome-store] Update check request failed:', err)
    return []
  }

  const updates: UpdateInfo[] = []
  const apps: any[] = responseData?.response?.app ?? []

  for (const appResult of apps) {
    const updateCheck = appResult?.updatecheck
    if (!updateCheck || updateCheck.status !== 'ok') continue

    const newVersion: string | undefined = updateCheck.manifest?.version
    const urls: any[] = updateCheck.urls?.url ?? []
    const codebase: string | undefined = urls[0]?.codebase

    if (!newVersion || !codebase) continue

    const ext = storeExtensions.find((e) => e.id === appResult.appid)
    if (!ext) continue

    // Build the full download URL: codebase is the base URL, append the crx filename
    const packages = updateCheck.manifest?.packages?.package ?? []
    const pkg = packages[0]
    const downloadUrl = pkg?.name ? `${codebase}${pkg.name}` : codebase

    updates.push({
      id: ext.id,
      currentVersion: ext.manifest.version,
      newVersion,
      downloadUrl,
    })
  }

  return updates
}

/**
 * Download a CRX file from a URL and return the path to the temp file.
 */
async function downloadCrx(url: string, destPath: string): Promise<void> {
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`Download failed: ${response.status} ${response.statusText}`)
  }

  const buffer = Buffer.from(await response.arrayBuffer())
  fs.writeFileSync(destPath, buffer)
}

/**
 * Extract a CRX3 file (which is a ZIP with a CRX header) into a directory.
 * CRX3 format: magic (4 bytes) + version (4) + header length (4) + header + ZIP data.
 */
async function extractCrx(crxPath: string, destDir: string): Promise<void> {
  // Dynamically import adm-zip (listed as a dependency)
  const AdmZip = require('adm-zip')

  const data = fs.readFileSync(crxPath)

  // Find the ZIP start — ZIP files start with PK\x03\x04
  let zipStart = -1
  for (let i = 0; i < Math.min(data.length, 1024); i++) {
    if (
      data[i] === 0x50 &&
      data[i + 1] === 0x4b &&
      data[i + 2] === 0x03 &&
      data[i + 3] === 0x04
    ) {
      zipStart = i
      break
    }
  }

  if (zipStart === -1) {
    throw new Error('Invalid CRX file: could not find ZIP signature')
  }

  const zipBuffer = data.subarray(zipStart)
  const zip = new AdmZip(Buffer.from(zipBuffer))
  zip.extractAllTo(destDir, true)
}

/**
 * Discover loaded extensions, check for updates, download new versions,
 * and reload them into the session.
 *
 * Old version directories are deleted after a successful update.
 */
export async function updateExtensions(
  session: Session,
  extensionsPath?: string
): Promise<void> {
  const extPath =
    extensionsPath ?? path.join(app.getPath('userData'), 'Extensions')

  const discovered = await discoverExtensions(extPath)
  if (discovered.length === 0) return

  const updates = await checkForUpdates(discovered)
  if (updates.length === 0) return

  for (const update of updates) {
    const ext = discovered.find((e) => e.id === update.id)
    if (!ext) continue

    const versionDir = `${update.newVersion}_0`
    const newExtDir = path.join(extPath, update.id, versionDir)

    try {
      // Download the CRX to a temp location
      const tmpCrx = path.join(app.getPath('temp'), `${update.id}.crx`)

      await downloadCrx(update.downloadUrl, tmpCrx)

      // Create the destination and extract
      fs.mkdirSync(newExtDir, { recursive: true })
      await extractCrx(tmpCrx, newExtDir)

      // Clean up temp file
      try {
        fs.unlinkSync(tmpCrx)
      } catch {
        // non-critical
      }

      // Verify manifest exists in extracted directory
      const manifestPath = path.join(newExtDir, 'manifest.json')
      if (!fs.existsSync(manifestPath)) {
        throw new Error('Extracted CRX is missing manifest.json')
      }

      // Reload the extension in the session
      try {
        await session.loadExtension(newExtDir, { allowFileAccess: true })
      } catch (loadErr) {
        console.error(
          `[electron-chrome-store] Failed to reload updated extension ${update.id}:`,
          loadErr
        )
        continue
      }

      // Remove old version directory
      const oldPath = ext.path
      if (oldPath !== newExtDir && fs.existsSync(oldPath)) {
        try {
          fs.rmSync(oldPath, { recursive: true, force: true })
        } catch (rmErr) {
          console.warn(
            `[electron-chrome-store] Could not remove old version at ${oldPath}:`,
            rmErr
          )
        }
      }

      console.log(
        `[electron-chrome-store] Updated ${update.id}: ${update.currentVersion} -> ${update.newVersion}`
      )
    } catch (err) {
      console.error(
        `[electron-chrome-store] Failed to update extension ${update.id}:`,
        err
      )

      // Clean up partially extracted directory on failure
      if (fs.existsSync(newExtDir)) {
        try {
          fs.rmSync(newExtDir, { recursive: true, force: true })
        } catch {
          // best effort
        }
      }
    }
  }
}

/**
 * Set up periodic and focus-triggered update checking.
 *
 * - Checks on a fixed interval (every 5 hours).
 * - Also checks when any BrowserWindow gains focus, but respects a minimum
 *   3-hour cooldown between checks.
 * - Skips the check if the system has been idle for more than 1 hour.
 */
export function initAutoUpdater(session: Session, extensionsPath: string): void {
  let lastCheckTime = 0

  const runUpdateCheck = async (): Promise<void> => {
    const now = Date.now()

    // Enforce minimum interval between checks
    if (now - lastCheckTime < MIN_CHECK_INTERVAL_MS) return

    // Skip if system is idle for too long
    try {
      const idleSeconds = powerMonitor.getSystemIdleTime()
      if (idleSeconds > IDLE_THRESHOLD_SECONDS) return
    } catch {
      // powerMonitor may not be available in all contexts — proceed anyway
    }

    lastCheckTime = now

    try {
      await updateExtensions(session, extensionsPath)
    } catch (err) {
      console.warn('[electron-chrome-store] Auto-update check failed:', err)
    }
  }

  // Periodic timer
  const interval = setInterval(runUpdateCheck, PERIODIC_CHECK_INTERVAL_MS)
  // Don't keep the process alive just for update checks
  if (interval.unref) interval.unref()

  // Check on window focus
  app.on('browser-window-focus', () => {
    // Fire and forget — don't block the focus event
    runUpdateCheck().catch(() => {})
  })
}
