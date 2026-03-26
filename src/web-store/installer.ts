// Chrome Web Store extension download, install, and uninstall
// MIT License — (c) 2026 ArcNext Labs

import * as https from 'https'
import * as http from 'http'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import AdmZip from 'adm-zip'
import type { Session } from 'electron'
import type { ChromeManifest } from '../types'
import { parseCRX3 } from './crx3'
import { generateExtensionId } from './id'

/** Chrome version used in CRX download requests */
const DEFAULT_CHROME_VERSION = '120.0.0.0'

/** Maximum number of HTTP redirects to follow */
const MAX_REDIRECTS = 5

/** HTTP request timeout in milliseconds */
const REQUEST_TIMEOUT_MS = 60_000

/**
 * Build the CRX download URL for a given extension ID.
 * This is the standard Chrome Web Store update/download endpoint.
 */
function buildDownloadUrl(extensionId: string, chromeVersion: string = DEFAULT_CHROME_VERSION): string {
  return (
    `https://clients2.google.com/service/update2/crx` +
    `?response=redirect&acceptformat=crx2,crx3` +
    `&x=id%3D${extensionId}%26uc` +
    `&prodversion=${chromeVersion}`
  )
}

/**
 * Download a URL to a Buffer, following redirects manually.
 */
function fetchBuffer(url: string, redirectsLeft: number = MAX_REDIRECTS): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (redirectsLeft <= 0) {
      reject(new Error(`Too many redirects (max ${MAX_REDIRECTS})`))
      return
    }

    const proto = url.startsWith('https:') ? https : http
    const req = proto.get(url, { timeout: REQUEST_TIMEOUT_MS }, (res) => {
      const statusCode = res.statusCode ?? 0

      // Handle redirects
      if (statusCode >= 300 && statusCode < 400 && res.headers.location) {
        const redirectUrl = res.headers.location.startsWith('http')
          ? res.headers.location
          : new URL(res.headers.location, url).href

        // Consume the current response body to free the socket
        res.resume()
        resolve(fetchBuffer(redirectUrl, redirectsLeft - 1))
        return
      }

      if (statusCode < 200 || statusCode >= 300) {
        res.resume()
        reject(new Error(`HTTP ${statusCode} downloading ${url}`))
        return
      }

      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => resolve(Buffer.concat(chunks)))
      res.on('error', reject)
    })

    req.on('error', reject)
    req.on('timeout', () => {
      req.destroy()
      reject(new Error(`Request timed out after ${REQUEST_TIMEOUT_MS}ms: ${url}`))
    })
  })
}

/**
 * Ensure a directory exists, creating it recursively if needed.
 */
function ensureDir(dirPath: string): void {
  fs.mkdirSync(dirPath, { recursive: true })
}

/**
 * Download a Chrome extension from the Web Store and extract it to disk.
 *
 * The extension is downloaded as a CRX3 file, parsed, and the ZIP contents
 * are extracted to `{extensionsPath}/{extensionId}/{version}_0/`.
 *
 * The public key is injected into the extracted manifest.json as the `key`
 * field (base64-encoded), matching Chrome's behavior for installed extensions.
 *
 * @returns The path to the extracted extension directory and its manifest.
 */
export async function downloadExtension(
  extensionId: string,
  extensionsPath: string
): Promise<{ path: string; manifest: ChromeManifest }> {
  // Download the CRX file
  const url = buildDownloadUrl(extensionId)
  let crxBuffer: Buffer

  try {
    crxBuffer = await fetchBuffer(url)
  } catch (err) {
    throw new Error(
      `Failed to download extension ${extensionId}: ${err instanceof Error ? err.message : err}`
    )
  }

  // Parse CRX3 format
  const { publicKey, zipData } = parseCRX3(crxBuffer)

  // Verify the extension ID matches the public key
  const derivedId = generateExtensionId(publicKey)
  if (derivedId !== extensionId) {
    throw new Error(
      `Extension ID mismatch: requested "${extensionId}" but CRX contains "${derivedId}"`
    )
  }

  // Write ZIP data to a temp file for adm-zip
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecs-'))
  const tempZipPath = path.join(tempDir, `${extensionId}.zip`)

  try {
    fs.writeFileSync(tempZipPath, zipData)

    // Extract the ZIP
    const zip = new AdmZip(tempZipPath)
    const manifestEntry = zip.getEntry('manifest.json')

    if (!manifestEntry) {
      throw new Error(`Extension ${extensionId}: no manifest.json found in CRX archive`)
    }

    // Parse the manifest to get the version
    let manifest: ChromeManifest
    try {
      manifest = JSON.parse(manifestEntry.getData().toString('utf8')) as ChromeManifest
    } catch {
      throw new Error(`Extension ${extensionId}: failed to parse manifest.json`)
    }

    if (!manifest.version) {
      throw new Error(`Extension ${extensionId}: manifest.json missing "version" field`)
    }

    if (!manifest.name) {
      throw new Error(`Extension ${extensionId}: manifest.json missing "name" field`)
    }

    // Build the extraction path: {extensionsPath}/{id}/{version}_0/
    const versionDir = `${manifest.version}_0`
    const extractPath = path.join(extensionsPath, extensionId, versionDir)

    // Clean any existing version directory
    if (fs.existsSync(extractPath)) {
      fs.rmSync(extractPath, { recursive: true, force: true })
    }

    ensureDir(extractPath)
    zip.extractAllTo(extractPath, true)

    // Inject the public key into manifest.json
    const publicKeyBase64 = publicKey.toString('base64')
    manifest.key = publicKeyBase64

    const manifestPath = path.join(extractPath, 'manifest.json')
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8')

    return { path: extractPath, manifest }
  } finally {
    // Clean up temp files
    try {
      fs.rmSync(tempDir, { recursive: true, force: true })
    } catch {
      // Best-effort cleanup
    }
  }
}

/**
 * Download and install a Chrome extension from the Web Store into an Electron session.
 *
 * This downloads the extension, extracts it, and loads it into the provided session
 * using `session.loadExtension()`.
 *
 * @param extensionId - The Chrome Web Store extension ID (32-character string)
 * @param options.session - The Electron session to load the extension into
 * @param options.extensionsPath - Directory to store downloaded extensions
 * @returns The loaded Electron.Extension object
 */
export async function installExtension(
  extensionId: string,
  options: { session: Session; extensionsPath: string }
): Promise<Electron.Extension> {
  const { session, extensionsPath } = options

  // Validate the extension ID format
  if (!/^[a-p]{32}$/.test(extensionId)) {
    throw new Error(
      `Invalid extension ID "${extensionId}": must be 32 characters using only a-p`
    )
  }

  const { path: extPath } = await downloadExtension(extensionId, extensionsPath)

  try {
    const extension = await session.loadExtension(extPath)
    return extension
  } catch (err) {
    // If loading fails, clean up the extracted files
    const extDir = path.join(extensionsPath, extensionId)
    try {
      fs.rmSync(extDir, { recursive: true, force: true })
    } catch {
      // Best-effort cleanup
    }
    throw new Error(
      `Failed to load extension ${extensionId}: ${err instanceof Error ? err.message : err}`
    )
  }
}

/**
 * Uninstall a Chrome extension by removing its files and unloading it from the session.
 *
 * @param extensionId - The Chrome Web Store extension ID
 * @param options.session - The Electron session the extension is loaded in
 * @param options.extensionsPath - Directory where extensions are stored
 */
export async function uninstallExtension(
  extensionId: string,
  options: { session: Session; extensionsPath: string }
): Promise<void> {
  const { session, extensionsPath } = options

  // Try to remove the extension from the session if it's loaded
  const loaded = session.getAllExtensions()
  const ext = loaded.find((e) => e.id === extensionId)

  if (ext) {
    session.removeExtension(ext.id)
  }

  // Remove the extension directory from disk
  const extDir = path.join(extensionsPath, extensionId)

  if (fs.existsSync(extDir)) {
    fs.rmSync(extDir, { recursive: true, force: true })
  }
}
