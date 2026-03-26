// electron-chrome-store — Extension discovery and loading
// MIT License — (c) 2026 ArcNext Labs

import * as fs from 'fs'
import * as path from 'path'
import type { Session } from 'electron'
import type { ChromeManifest } from '../types'

/** A discovered extension on disk, not yet loaded into a session */
export interface DiscoveredExtension {
  id: string
  path: string
  manifest: ChromeManifest
  installType: 'store' | 'unpacked'
}

/**
 * Compare two dotted version strings numerically.
 * Returns >0 if a > b, <0 if a < b, 0 if equal.
 */
function compareVersions(a: string, b: string): number {
  const partsA = a.split('.').map(Number)
  const partsB = b.split('.').map(Number)
  const len = Math.max(partsA.length, partsB.length)

  for (let i = 0; i < len; i++) {
    const numA = partsA[i] ?? 0
    const numB = partsB[i] ?? 0
    if (numA !== numB) return numA - numB
  }

  return 0
}

/**
 * Read and parse a manifest.json file, returning null on failure.
 */
function readManifest(manifestPath: string): ChromeManifest | null {
  try {
    const raw = fs.readFileSync(manifestPath, 'utf-8')
    return JSON.parse(raw) as ChromeManifest
  } catch {
    return null
  }
}

/**
 * Scan an extensions directory for installed extensions.
 *
 * Expected structure:
 *   {extensionsPath}/{extensionId}/{version}_0/manifest.json
 *
 * Walks up to 2 levels deep looking for manifest.json files.
 * Extensions with a `key` field in the manifest are classified as 'store',
 * all others as 'unpacked'.
 *
 * When multiple versions of the same extension exist, only the highest
 * version is returned.
 */
export async function discoverExtensions(extensionsPath: string): Promise<DiscoveredExtension[]> {
  if (!fs.existsSync(extensionsPath)) {
    return []
  }

  const found = new Map<string, DiscoveredExtension>()

  let topEntries: string[]
  try {
    topEntries = fs.readdirSync(extensionsPath)
  } catch {
    return []
  }

  for (const extensionId of topEntries) {
    const extDir = path.join(extensionsPath, extensionId)

    let stat: fs.Stats
    try {
      stat = fs.statSync(extDir)
    } catch {
      continue
    }
    if (!stat.isDirectory()) continue

    // Check for manifest.json directly in {extensionId}/ (flat layout)
    const directManifestPath = path.join(extDir, 'manifest.json')
    if (fs.existsSync(directManifestPath)) {
      const manifest = readManifest(directManifestPath)
      if (manifest) {
        const installType = manifest.key ? 'store' : 'unpacked'
        const existing = found.get(extensionId)
        if (!existing || compareVersions(manifest.version, existing.manifest.version) > 0) {
          found.set(extensionId, {
            id: extensionId,
            path: extDir,
            manifest,
            installType,
          })
        }
        continue
      }
    }

    // Walk one level deeper: {extensionId}/{version}_0/manifest.json
    let versionEntries: string[]
    try {
      versionEntries = fs.readdirSync(extDir)
    } catch {
      continue
    }

    for (const versionDir of versionEntries) {
      const versionPath = path.join(extDir, versionDir)

      let vStat: fs.Stats
      try {
        vStat = fs.statSync(versionPath)
      } catch {
        continue
      }
      if (!vStat.isDirectory()) continue

      const manifestPath = path.join(versionPath, 'manifest.json')
      if (!fs.existsSync(manifestPath)) continue

      const manifest = readManifest(manifestPath)
      if (!manifest) continue

      const installType = manifest.key ? 'store' : 'unpacked'
      const existing = found.get(extensionId)

      if (!existing || compareVersions(manifest.version, existing.manifest.version) > 0) {
        found.set(extensionId, {
          id: extensionId,
          path: versionPath,
          manifest,
          installType,
        })
      }
    }
  }

  return Array.from(found.values())
}

/**
 * Discover all extensions on disk and load them into the given session.
 *
 * Each extension is loaded via `session.loadExtension()`. If an individual
 * extension fails to load, the error is logged and the extension is skipped.
 *
 * For MV3 extensions with service workers, the worker is started after loading.
 *
 * Returns the successfully loaded Electron Extension objects.
 */
export async function loadAllExtensions(
  session: Session,
  extensionsPath: string
): Promise<Electron.Extension[]> {
  const discovered = await discoverExtensions(extensionsPath)
  const loaded: Electron.Extension[] = []

  for (const ext of discovered) {
    try {
      const extension = await session.loadExtension(ext.path, {
        allowFileAccess: true,
      })

      // For MV3 service worker extensions, start the background worker
      if (
        ext.manifest.manifest_version === 3 &&
        ext.manifest.background?.service_worker
      ) {
        try {
          const worker = (session as any).serviceWorkers
          if (worker && typeof worker.startWorkerForScope === 'function') {
            const scope = `chrome-extension://${extension.id}/`
            worker.startWorkerForScope(scope)
          }
        } catch (workerErr) {
          console.warn(
            `[electron-chrome-store] Failed to start service worker for ${ext.id}:`,
            workerErr
          )
        }
      }

      loaded.push(extension)
    } catch (err) {
      console.error(
        `[electron-chrome-store] Failed to load extension ${ext.id} from ${ext.path}:`,
        err
      )
    }
  }

  return loaded
}
