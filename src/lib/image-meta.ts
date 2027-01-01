import type { EditorialImageMeta } from '@/lib/editorial'

type Dimensions = [width: number, height: number]

const matches = (bytes: Uint8Array, offset: number, signature: string): boolean =>
  Array.from(signature).every((char, index) => bytes[offset + index] === char.charCodeAt(0))

const pngDimensions = (bytes: Uint8Array, view: DataView): Dimensions | undefined => {
  if (bytes.length >= 33 && view.getUint32(8) === 13 && matches(bytes, 12, 'IHDR')) {
    return [view.getUint32(16), view.getUint32(20)]
  }
}

const jpegDimensions = (bytes: Uint8Array, view: DataView): Dimensions | undefined => {
  let offset = 2
  while (offset < bytes.length && bytes[offset] === 0xff) {
    while (bytes[offset] === 0xff) offset++
    const marker = bytes[offset++]
    if (marker === undefined || marker === 0xd9 || marker === 0xda || offset + 2 > bytes.length) return
    if (marker === 0x01) continue
    const size = view.getUint16(offset)
    if (size < 2 || offset + size > bytes.length) return
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (size >= 8) return [view.getUint16(offset + 5), view.getUint16(offset + 3)]
      return
    }
    offset += size
  }
}

const webpDimensions = (bytes: Uint8Array, view: DataView): Dimensions | undefined => {
  const end = view.getUint32(4, true) + 8
  if (end > bytes.length) return
  for (let header = 12; header + 8 <= end;) {
    const size = view.getUint32(header + 4, true)
    const start = header + 8
    const next = start + size + (size % 2)
    if (next > end) return
    if (matches(bytes, header, 'VP8X') && size === 10) {
      const uint24 = (offset: number): number => view.getUint16(offset, true) + view.getUint8(offset + 2) * 65536
      return [uint24(start + 4) + 1, uint24(start + 7) + 1]
    }
    if (matches(bytes, header, 'VP8L') && size >= 5 && bytes[start] === 0x2f) {
      const packed = view.getUint32(start + 1, true)
      if (packed >>> 29) return
      return [(packed & 0x3fff) + 1, ((packed >>> 14) & 0x3fff) + 1]
    }
    if (matches(bytes, header, 'VP8 ') && size >= 10 && (view.getUint8(start) & 1) === 0
      && bytes[start + 3] === 0x9d && bytes[start + 4] === 0x01 && bytes[start + 5] === 0x2a) {
      return [view.getUint16(start + 6, true) & 0x3fff, view.getUint16(start + 8, true) & 0x3fff]
    }
    header = next
  }
}

const gcd = (first: number, second: number): number => {
  while (second !== 0) [first, second] = [second, first % second]
  return first
}

export const parseImageMeta = (bytes: Uint8Array): EditorialImageMeta | null => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let format: EditorialImageMeta['format'] | undefined
  let dimensions: Dimensions | undefined
  if (matches(bytes, 0, '\x89PNG\r\n\x1a\n')) {
    format = 'png'
    dimensions = pngDimensions(bytes, view)
  } else if (matches(bytes, 0, '\xff\xd8')) {
    format = 'jpeg'
    dimensions = jpegDimensions(bytes, view)
  } else if (matches(bytes, 0, 'RIFF') && matches(bytes, 8, 'WEBP')) {
    format = 'webp'
    dimensions = webpDimensions(bytes, view)
  }
  if (!format || !dimensions || !dimensions[0] || !dimensions[1]) return null
  const [width, height] = dimensions
  const divisor = gcd(width, height)
  return {
    width, height, format,
    orientation: width === height ? 'square' : width < height ? 'vertical' : 'landscape',
    aspectRatio: width / divisor + ':' + height / divisor,
    bytes: bytes.length,
  }
}
