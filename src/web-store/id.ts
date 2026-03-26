// Extension ID generation — Chrome-compatible
// MIT License — (c) 2026 ArcNext Labs

import { createHash } from 'crypto'

/**
 * Chrome's extension ID alphabet. Each hex nibble (0-f) maps to a-p.
 * This is the same encoding Chrome uses internally.
 */
const ID_ALPHABET = 'abcdefghijklmnop'

/**
 * Convert raw bytes to a Chrome extension ID string.
 * Takes the first 16 bytes and maps each hex nibble to a-p.
 */
function bytesToChromeId(bytes: Buffer): string {
  const hex = bytes.subarray(0, 16).toString('hex')
  let id = ''
  for (let i = 0; i < hex.length; i++) {
    id += ID_ALPHABET[parseInt(hex[i], 16)]
  }
  return id
}

/**
 * Generate a Chrome extension ID from a DER-encoded public key.
 *
 * Algorithm:
 * 1. SHA-256 hash the public key bytes
 * 2. Take the first 16 bytes of the hash
 * 3. Convert each hex character: 0->a, 1->b, ..., f->p
 *
 * This produces the same 32-character ID that Chrome uses.
 */
export function generateExtensionId(publicKey: Buffer): string {
  const hash = createHash('sha256').update(publicKey).digest()
  return bytesToChromeId(hash)
}

/**
 * Generate a Chrome extension ID from a filesystem path.
 * Used for unpacked/local extensions that don't have a public key.
 *
 * Chrome uses the absolute path as the hash input for unpacked extensions.
 */
export function generateExtensionIdFromPath(extensionPath: string): string {
  const hash = createHash('sha256').update(extensionPath).digest()
  return bytesToChromeId(hash)
}
