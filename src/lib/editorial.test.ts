import { describe, expect, it } from 'vitest'
import { type EditorialBookmark, analyzeEditorialBookmark, draftEditorialText, hasUsableMaterial } from '@/lib/editorial'
import { parseImageMeta } from '@/lib/image-meta'

const png = (): Buffer => {
  const bytes = Buffer.alloc(33)
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(bytes)
  bytes.writeUInt32BE(720, 16)
  bytes.writeUInt32BE(1280, 20)
  return bytes
}

const jpeg = (marker: number): Uint8Array =>
  Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 4, 7, 8, 0xff, 0xff, marker, 0, 11, 8, 2, 0, 2, 0, 1, 1, 0x11, 0)

const webp = (tag: string, payload: Buffer): Buffer => {
  const bytes = Buffer.alloc(20 + payload.length + payload.length % 2)
  bytes.write('RIFF', 0)
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WEBP' + tag, 8)
  bytes.writeUInt32LE(payload.length, 16)
  payload.copy(bytes, 20)
  return bytes
}

const bookmark: EditorialBookmark = {
  id: 7,
  referenceUrl: 'https://example.com/reference',
  caption: 'Do you grow basil?\nBasil needs bright light. Turn the basil pot each week.\nComment below. #Herbs #Basil @garden',
  imageFile: 'editorial-example.png',
  imageNotes: 'Basil in a terracotta pot.',
  createdAt: 123,
}

describe('local image metadata', () => {
  it('reports PNG dimensions, orientation, reduced ratio and byte count from a subarray', () => {
    const bytes = Buffer.concat([Buffer.of(42), png()])
    expect(parseImageMeta(bytes.subarray(1))).toEqual({
      width: 720, height: 1280, format: 'png', orientation: 'vertical', aspectRatio: '9:16', bytes: 33,
    })
  })

  it.each([0xc0, 0xc1, 0xc2])('reads JPEG frame marker %i after an APP segment', (marker) => {
    expect(parseImageMeta(jpeg(marker))).toMatchObject({
      width: 512, height: 512, format: 'jpeg', orientation: 'square', aspectRatio: '1:1',
    })
  })

  it('decodes all three WebP dimension encodings', () => {
    const lossy = Buffer.from([0, 0, 0, 0x9d, 1, 0x2a, 0x80, 0x42, 0x68, 1])
    const lossless = Buffer.alloc(5, 0x2f)
    lossless.writeUInt32LE(639 | (359 << 14), 1)
    const extended = Buffer.alloc(10)
    extended.writeUIntLE(639, 4, 3)
    extended.writeUIntLE(359, 7, 3)

    for (const bytes of [webp('VP8 ', lossy), webp('VP8L', lossless), webp('VP8X', extended)]) {
      expect(parseImageMeta(bytes)).toEqual({
        width: 640, height: 360, format: 'webp', orientation: 'landscape', aspectRatio: '16:9', bytes: bytes.length,
      })
    }
  })

  it('rejects unsupported, truncated and zero-dimension headers', () => {
    const emptyWidth = png()
    emptyWidth.writeUInt32BE(0, 16)
    const truncatedWebp = webp('VP8X', Buffer.alloc(10)).subarray(0, 29)
    for (const bytes of [Buffer.from('GIF89a'), png().subarray(0, 25), emptyWidth, jpeg(0xc2).slice(0, 19), truncatedWebp]) {
      expect(parseImageMeta(bytes)).toBeNull()
    }
  })
})

describe('editorial analysis and drafting', () => {
  it('reports exact caption and image evidence', () => {
    const result = analyzeEditorialBookmark(bookmark, parseImageMeta(png()))
    expect(result.usable).toBe(true)
    expect(result.cues).toEqual([
      { source: 'caption', label: 'Opening hook', detail: 'Question · 18 characters', evidence: 'Do you grow basil?' },
      { source: 'caption', label: 'Length and pacing', detail: '19 words · 111 characters · 2 line breaks', evidence: bookmark.caption },
      { source: 'caption', label: 'Call to action', detail: 'Explicit call to action', evidence: 'Comment below' },
      { source: 'caption', label: 'Hashtags', detail: 'Supplied hashtags', evidence: '#Herbs #Basil' },
      { source: 'caption', label: 'Mentions', detail: 'Supplied mentions', evidence: '@garden' },
      { source: 'caption', label: 'Recurring keywords', detail: 'basil × 3', evidence: 'basil' },
      { source: 'image', label: 'Image metadata', detail: 'Dimensions, format, orientation, aspect ratio and file size',
        evidence: '720 × 1280 px · PNG · vertical · 9:16 · 33 bytes' },
      { source: 'image', label: 'Resolution', detail: 'At least 720 px on both sides', evidence: '720 × 1280 px' },
      { source: 'image', label: 'Image notes', detail: 'Supplied by the owner', evidence: bookmark.imageNotes },
    ])
  })

  it('labels number and statement hooks and reports a missing CTA', () => {
    const numeric = analyzeEditorialBookmark({ ...bookmark, caption: '3 indoor herbs. Try a sunny sill.', imageFile: null, imageNotes: '' }, null)
    expect(numeric.cues).toContainEqual({
      source: 'caption', label: 'Opening hook', detail: 'Number · 15 characters', evidence: '3 indoor herbs.',
    })
    const statement = analyzeEditorialBookmark({ ...bookmark, caption: 'Rosemary in the morning.', imageFile: null, imageNotes: '' }, null)
    expect(statement.cues.map(({ detail }) => detail)).toEqual([
      'Statement · 24 characters', '4 words · 24 characters · 0 line breaks', 'No explicit call to action found in supplied caption',
    ])
  })

  it('refuses drafting and explains unusable material for URL-only and notes-only references', () => {
    const empty = { ...bookmark, caption: '  ', imageFile: null }
    expect(hasUsableMaterial(empty)).toBe(false)
    expect(analyzeEditorialBookmark(empty, null)).toMatchObject({
      usable: false, cues: [], summary: 'Add a caption or upload an image by hand before analyzing this reference.',
    })
    expect(draftEditorialText(empty, null, 'basil')).toMatchObject({
      ok: false, error: 'Add a caption or upload an image by hand before generating a draft.',
    })
  })

  it('drafts one deterministic caption with a fresh hook, supplied facts, angle and at most three supplied tags', () => {
    const input = { ...bookmark, caption: bookmark.caption + ' #Kitchen #Plants' }
    const result = draftEditorialText(input, parseImageMeta(png()), 'watering routines')
    expect(result).toEqual(draftEditorialText(input, parseImageMeta(png()), 'watering routines'))
    expect(result).toMatchObject({ ok: true, value: { bookmarkId: 7, groundedIn: expect.arrayContaining([
      expect.objectContaining({ evidence: 'Do you grow basil?' }),
    ]) } })
    if (!result.ok) throw new Error(result.error)
    const [hook, body, cta, tags] = result.value.text.split('\n\n')
    expect(hook).toMatch(/basil.*\?/i)
    expect(hook).not.toBe('Do you grow basil?')
    expect(body).toContain('Basil needs bright light.')
    expect(body).toContain('watering routines')
    expect(cta).toBe('Tell me which detail stood out to you.')
    expect(tags).toBe('#Herbs #Basil #Kitchen')
    expect(result.value.text).not.toContain(bookmark.referenceUrl)
  })

  it('uses owner image notes or local metadata for an image-only draft', () => {
    const imageOnly = { ...bookmark, caption: '' }
    const meta = parseImageMeta(png())
    expect(draftEditorialText(imageOnly, meta)).toMatchObject({
      ok: true, value: { text: expect.stringContaining('Basil in a terracotta pot.') },
    })
    expect(draftEditorialText({ ...imageOnly, imageNotes: '' }, meta)).toMatchObject({
      ok: true, value: { text: expect.stringContaining('this vertical image') },
    })
  })
})
