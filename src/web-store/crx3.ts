// CRX3 format parser — no external protobuf dependencies
// MIT License — (c) 2026 ArcNext Labs

const CRX3_MAGIC = Buffer.from('Cr24')
const CRX3_VERSION = 3

/**
 * Read a protobuf varint from a buffer at the given offset.
 * Returns the decoded value and number of bytes consumed.
 */
function readVarint(buf: Buffer, offset: number): { value: number; bytesRead: number } {
  let result = 0
  let shift = 0
  let bytesRead = 0

  while (offset < buf.length) {
    const byte = buf[offset++]
    bytesRead++
    result |= (byte & 0x7f) << shift
    if ((byte & 0x80) === 0) {
      return { value: result >>> 0, bytesRead }
    }
    shift += 7
    if (shift > 35) {
      throw new Error('CRX3: varint too long')
    }
  }

  throw new Error('CRX3: unexpected end of buffer while reading varint')
}

/** Wire types in protobuf encoding */
const enum WireType {
  Varint = 0,
  Fixed64 = 1,
  LengthDelimited = 2,
  Fixed32 = 5,
}

interface ProtoField {
  fieldNumber: number
  wireType: number
  data: Buffer | number
}

/**
 * Parse a protobuf message into a flat list of fields.
 * Only handles the wire types we need for CRX3 headers.
 */
function parseProtoFields(buf: Buffer): ProtoField[] {
  const fields: ProtoField[] = []
  let offset = 0

  while (offset < buf.length) {
    const tag = readVarint(buf, offset)
    offset += tag.bytesRead

    const fieldNumber = tag.value >>> 3
    const wireType = tag.value & 0x07

    switch (wireType) {
      case WireType.Varint: {
        const val = readVarint(buf, offset)
        offset += val.bytesRead
        fields.push({ fieldNumber, wireType, data: val.value })
        break
      }
      case WireType.Fixed64: {
        fields.push({ fieldNumber, wireType, data: buf.subarray(offset, offset + 8) })
        offset += 8
        break
      }
      case WireType.LengthDelimited: {
        const len = readVarint(buf, offset)
        offset += len.bytesRead
        const data = buf.subarray(offset, offset + len.value)
        if (data.length !== len.value) {
          throw new Error(
            `CRX3: truncated length-delimited field ${fieldNumber} ` +
              `(expected ${len.value} bytes, got ${data.length})`
          )
        }
        offset += len.value
        fields.push({ fieldNumber, wireType, data })
        break
      }
      case WireType.Fixed32: {
        fields.push({ fieldNumber, wireType, data: buf.subarray(offset, offset + 4) })
        offset += 4
        break
      }
      default:
        throw new Error(`CRX3: unsupported wire type ${wireType} for field ${fieldNumber}`)
    }
  }

  return fields
}

/**
 * Extract all length-delimited fields with a given field number.
 */
function getLengthDelimitedFields(fields: ProtoField[], fieldNumber: number): Buffer[] {
  return fields
    .filter((f) => f.fieldNumber === fieldNumber && f.wireType === WireType.LengthDelimited)
    .map((f) => f.data as Buffer)
}

/**
 * Parse a CRX3 file buffer and extract the public key and ZIP data.
 *
 * CRX3 format:
 *   [4 bytes] Magic: "Cr24"
 *   [4 bytes] Version: uint32 LE (3)
 *   [4 bytes] Header length: uint32 LE
 *   [N bytes] CrxFileHeader (protobuf)
 *   [rest]    ZIP archive
 *
 * CrxFileHeader protobuf:
 *   field 2 (repeated): AsymmetricKeyProof (sha256_with_rsa)
 *     field 1: public_key (bytes)
 *     field 2: signature (bytes)
 *   field 10000: SignedData signed_header_data
 *     field 1: crx_id (bytes)
 */
export function parseCRX3(buffer: Buffer): { publicKey: Buffer; zipData: Buffer } {
  if (buffer.length < 12) {
    throw new Error('CRX3: buffer too small to contain a valid CRX3 header')
  }

  // Validate magic bytes
  const magic = buffer.subarray(0, 4)
  if (!magic.equals(CRX3_MAGIC)) {
    throw new Error(
      `CRX3: invalid magic bytes (expected "Cr24", got "${magic.toString('ascii')}")`
    )
  }

  // Validate version
  const version = buffer.readUInt32LE(4)
  if (version !== CRX3_VERSION) {
    throw new Error(`CRX3: unsupported version ${version} (expected ${CRX3_VERSION})`)
  }

  // Read header size
  const headerSize = buffer.readUInt32LE(8)
  const headerStart = 12
  const headerEnd = headerStart + headerSize

  if (headerEnd > buffer.length) {
    throw new Error(
      `CRX3: header extends beyond buffer (header end ${headerEnd}, buffer length ${buffer.length})`
    )
  }

  // Parse the CrxFileHeader protobuf
  const headerBuf = buffer.subarray(headerStart, headerEnd)
  const headerFields = parseProtoFields(headerBuf)

  // Field 2 = sha256_with_rsa proofs (repeated)
  const proofBuffers = getLengthDelimitedFields(headerFields, 2)

  if (proofBuffers.length === 0) {
    throw new Error('CRX3: no sha256_with_rsa proofs found in header')
  }

  // Parse the first proof to get the public key
  const proofFields = parseProtoFields(proofBuffers[0])
  const publicKeyFields = getLengthDelimitedFields(proofFields, 1)

  if (publicKeyFields.length === 0) {
    throw new Error('CRX3: no public key found in sha256_with_rsa proof')
  }

  const publicKey = publicKeyFields[0]
  const zipData = buffer.subarray(headerEnd)

  if (zipData.length === 0) {
    throw new Error('CRX3: no ZIP data found after header')
  }

  return { publicKey, zipData }
}
