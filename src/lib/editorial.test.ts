import { describe, expect, it } from 'vitest'
import {
  type EditorialBookmark, NEUTRAL_WRITING_PROFILE, analyzeEditorialBookmark, applyProfileFormatting,
  copiesExampleVerbatim, findViolatedExclusion, hasUsableMaterial, isNeutralWritingProfile, parseExclusions,
} from '@/lib/editorial'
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

  it.each([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])('reads JPEG frame marker %i after an APP segment', (marker) => {
    expect(parseImageMeta(jpeg(marker))).toMatchObject({
      width: 512, height: 512, format: 'jpeg', orientation: 'square', aspectRatio: '1:1',
    })
  })

  it.each([0xc4, 0xc8, 0xcc])('does not treat JPEG marker %i as a frame', (marker) => {
    expect(parseImageMeta(jpeg(marker))).toBeNull()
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

describe('editorial analysis', () => {
  it('reports exact caption and image evidence', () => {
    const result = analyzeEditorialBookmark(bookmark, parseImageMeta(png()))
    expect(result.usable).toBe(true)
    expect(result.cues).toEqual([
      { source: 'caption', label: 'Gancho de abertura', detail: 'Pergunta · 18 caracteres', evidence: 'Do you grow basil?' },
      { source: 'caption', label: 'Tamanho e ritmo', detail: '19 palavras · 111 caracteres · 2 quebras de linha', evidence: bookmark.caption },
      { source: 'caption', label: 'Chamada para ação', detail: 'Chamada para ação explícita', evidence: 'Comment below' },
      { source: 'caption', label: 'Hashtags', detail: 'Hashtags na legenda', evidence: '#Herbs #Basil' },
      { source: 'caption', label: 'Menções', detail: 'Menções na legenda', evidence: '@garden' },
      { source: 'caption', label: 'Palavras recorrentes', detail: 'basil × 3', evidence: 'basil' },
      { source: 'image', label: 'Metadados da imagem', detail: 'Dimensões, formato, orientação, proporção e tamanho do arquivo',
        evidence: '720 × 1280 px · PNG · vertical · 9:16 · 33 bytes' },
      { source: 'image', label: 'Resolução', detail: 'Pelo menos 720 px nos dois lados', evidence: '720 × 1280 px' },
      { source: 'image', label: 'Notas da imagem', detail: 'Notas que você adicionou', evidence: bookmark.imageNotes },
    ])
  })

  it('labels number and statement hooks and reports a missing CTA', () => {
    const numeric = analyzeEditorialBookmark({ ...bookmark, caption: '3 indoor herbs. Try a sunny sill.', imageFile: null, imageNotes: '' }, null)
    expect(numeric.cues).toContainEqual({
      source: 'caption', label: 'Gancho de abertura', detail: 'Número · 15 caracteres', evidence: '3 indoor herbs.',
    })
    const statement = analyzeEditorialBookmark({ ...bookmark, caption: 'Rosemary in the morning.', imageFile: null, imageNotes: '' }, null)
    expect(statement.cues.map(({ detail }) => detail)).toEqual([
      'Afirmação · 24 caracteres', '4 palavras · 24 caracteres · 0 quebras de linha', 'Nenhuma chamada para ação explícita na legenda',
    ])
  })

  it('finds recurring Portuguese words without promoting stop words or hashtag text', () => {
    const caption = 'Você cultiva manjericão? Você prefere manjericão no vaso? Comente! #Manjericão'
    const input = { ...bookmark, caption, imageFile: null, imageNotes: '' }
    expect(analyzeEditorialBookmark(input, null).cues).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: 'Palavras recorrentes', evidence: 'manjericão', detail: 'manjericão × 2' }),
      expect.objectContaining({ label: 'Chamada para ação', evidence: 'Comente' }),
    ]))
  })

  it('explains unusable material for URL-only and notes-only references', () => {
    const empty = { ...bookmark, caption: '  ', imageFile: null }
    expect(hasUsableMaterial(empty)).toBe(false)
    expect(analyzeEditorialBookmark(empty, null)).toMatchObject({
      usable: false, cues: [], summary: 'Adicione uma legenda ou envie uma imagem manualmente para analisar esta referência.',
    })
  })
})

describe('writing profile', () => {
  it('distinguishes the neutral default from a change to any supported field', () => {
    expect(isNeutralWritingProfile({ ...NEUTRAL_WRITING_PROFILE })).toBe(true)
    expect(isNeutralWritingProfile({ ...NEUTRAL_WRITING_PROFILE, lowercaseI: true })).toBe(false)
    expect(isNeutralWritingProfile({ ...NEUTRAL_WRITING_PROFILE, exclusions: 'promoção' })).toBe(false)
  })

  it('parses explicit exclusions and matches whole words without false substring hits', () => {
    const exclusions = parseExclusions(' , oferta relâmpago \r\n bora, grátis, oferta relâmpago\n🔥')
    expect(exclusions).toEqual(['oferta relâmpago', 'bora', 'grátis', '🔥'])
    expect(findViolatedExclusion('Uma OFERTA RELÂMPAGO!', exclusions)).toBe('oferta relâmpago')
    expect(findViolatedExclusion('Bora testar!', exclusions)).toBe('bora')
    expect(findViolatedExclusion('Sem fogo 🔥 aqui.', exclusions)).toBe('🔥')
    expect(findViolatedExclusion('Embora seja tarde, cheguei no topo com amor.', exclusions)).toBeNull()
  })

  it('detects exact matches and embedded long examples after normalizing case and spacing', () => {
    const examples = 'Um oi!\nPeguei o vaso e deixei na janela.'
    expect(copiesExampleVerbatim('  UM OI!  ', examples)).toBe(true)
    expect(copiesExampleVerbatim('Hoje, peguei o vaso e deixei \n na janela. Confere?', examples)).toBe(true)
    expect(copiesExampleVerbatim('Primeiro, um oi! Agora a dica.', examples)).toBe(false)
    expect(copiesExampleVerbatim('Qualquer texto.', '\n   ')).toBe(false)
  })

  it('lowercases whole drafts or English I, and strips emoji sequences while preserving ©, ® and ™', () => {
    expect(applyProfileFormatting(" I picked basil 😀  \n\n I'M in. I’ve tried it. I'm ready! \nMarca® e Ivy©™ e IG stay. 👍🏽 🇧🇷 2️⃣ 👩‍🌾 ", {
      ...NEUTRAL_WRITING_PROFILE, lowercaseI: true,
    })).toBe("i picked basil\n\ni'M in. i’ve tried it. i'm ready!\nMarca® e Ivy©™ e IG stay.")
    expect(applyProfileFormatting('ÁGUA 🌱', {
      ...NEUTRAL_WRITING_PROFILE, capitalization: 'lowercase', emojiUse: 'sparingly',
    })).toBe('água 🌱')
  })
})
