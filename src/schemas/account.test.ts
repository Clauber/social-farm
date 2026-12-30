import { describe, expect, it } from 'vitest'
import { handleSchema, newAccountSchema } from '@/schemas/account'

describe('handleSchema', () => {
  it.each([
    ['@Bia.Mae', 'bia.mae'],
    [' bia_mae ', 'bia_mae'],
    ['https://www.tiktok.com/@bia.mae?lang=pt-BR', 'bia.mae'],
    ['tiktok.com/@bia/video/123', 'bia'],
  ])('entende %s', (input, handle) => expect(handleSchema.parse(input)).toBe(handle))

  it.each(['', '@', 'bia mãe', 'https://vm.tiktok.com/ZM123/', '--exec=x', null, 42])('recusa %j com uma frase só', (input) => {
    const parsed = handleSchema.safeParse(input)
    expect(parsed.error?.issues.map(({ message }) => message)).toEqual(['Use o @ da conta ou o link do perfil, como @nomedaconta.'])
  })
})

describe('newAccountSchema', () => {
  it('normaliza o @ e os links de perfil de cada rede', () => {
    for (const handle of ['@Bia.Mae', 'bia.mae', 'https://www.instagram.com/Bia.Mae/?igsh=x', 'instagram.com/bia.mae/']) {
      expect(newAccountSchema.parse({ personaId: 1, platform: 'instagram', handle })).toEqual({
        personaId: 1, platform: 'instagram', handle: 'bia.mae',
      })
    }
    expect(newAccountSchema.parse({ personaId: 1, handle: 'bia' }).platform).toBe('tiktok')
    expect(newAccountSchema.parse({ personaId: 1, platform: 'instagram', handle: 'a'.repeat(30) }).handle).toHaveLength(30)
  })

  it.each([
    ['instagram', 'https://www.tiktok.com/@bia'], ['tiktok', 'https://instagram.com/bia/'],
    ['instagram', 'https://instagram.com/reel/abc'], ['instagram', 'https://fakeinstagram.com/bia/'],
    ['instagram', 'instagram.com'], ['instagram', 'instagram.com/reels/'], ['instagram', 'instagram.com/explore/'],
    ['instagram', '.bia'], ['instagram', 'bia.'], ['instagram', 'bi..a'], ['instagram', 'a'.repeat(31)],
    ['outra', '@bia'],
  ])('recusa %s com %s', (platform, handle) => {
    expect(newAccountSchema.safeParse({ personaId: 1, platform, handle }).success).toBe(false)
  })

  it('exige uma persona de verdade', () => {
    expect(newAccountSchema.safeParse({ personaId: 1, handle: 'bia' }).success).toBe(true)
    expect(newAccountSchema.safeParse({ personaId: 0, handle: 'bia' }).success).toBe(false)
    expect(newAccountSchema.safeParse({ personaId: '1', handle: 'bia' }).success).toBe(false)
  })
})
