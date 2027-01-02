import { describe, expect, it } from 'vitest'
import { parsePlaylist, parseProfileHtml } from '@/server/tiktok'
// @ts-expect-error A ponte abre este módulo JavaScript direto pelo Node.
import { profile, publishButton } from '../../scripts/tiktok.mjs'

const page = (detail: unknown): string =>
  `<html><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify({
    __DEFAULT_SCOPE__: { 'webapp.user-detail': detail },
  })}</script></html>`

const user = { secUid: 'MS4', nickname: 'Bia', signature: 'mãe', avatarLarger: 'https://x/a.jpg', privateAccount: false }

describe('parseProfileHtml', () => {
  it('prefere os números exatos aos arredondados', () => {
    const result = parseProfileHtml(page({
      userInfo: {
        user,
        stats: { followerCount: 12_300, heartCount: 1, videoCount: 3 },
        statsV2: { followerCount: '12345', heartCount: '1', videoCount: '3' },
      },
    }))
    expect(result).toMatchObject({ ok: true, value: { followers: 12_345, videoCount: 3, nickname: 'Bia' } })
  })
  it('explica quando a conta não existe', () => {
    expect(parseProfileHtml(page({ statusCode: 10221 }))).toMatchObject({ ok: false, error: expect.stringContaining('não encontrada') })
  })
  it('falha com clareza em bloqueio, JSON quebrado e formato novo', () => {
    expect(parseProfileHtml('<html>captcha</html>').ok).toBe(false)
    expect(parseProfileHtml('<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">{</script>').ok).toBe(false)
    expect(parseProfileHtml(page({ userInfo: { user: {} } }))).toMatchObject({ ok: false, error: expect.stringContaining('formato') })
  })
})

describe('parsePlaylist', () => {
  it('trata fotos sem duração e contadores ausentes', () => {
    const result = parsePlaylist(JSON.stringify({
      entries: [{ id: '1', title: 'oi', timestamp: 10, view_count: 88, save_count: null, thumbnails: [{ id: 'dynamicCover', url: 'b' }, { id: 'cover', url: 'a' }] }],
    }))
    expect(result).toEqual({ ok: true, value: [{
      id: '1', description: 'oi', postedAt: 10, duration: null, coverUrl: 'a', views: 88, likes: 0, comments: 0, shares: 0, saves: 0,
    }] })
  })
  it('falha com lista ilegível', () => {
    expect(parsePlaylist('null').ok).toBe(false)
    expect(parsePlaylist('{').ok).toBe(false)
  })
})

describe('perfil na tela do TikTok em inglês', () => {
  it.each(['Following', '1.2K Followers', '42, Likes,', 'Posts', 'Favorites', 'Liked'])(
    'usa %s para separar o cabeçalho das menções abaixo',
    (counter) => {
      const screen = ['Edit profile', 'Menu', '@nina.testa', counter, '@outra', 'Private'].map((label) =>
        ({ role: label.startsWith('@') ? 'text' : 'button', label }))
      expect(profile(screen, 'nina.testa')).toEqual({ onProfile: true })
      expect(profile(screen, 'outra').issue.kind).toBe('profile_mismatch')
    },
  )

  it('exige o próprio perfil e recusa o seletor de contas', () => {
    const screen = [{ role: 'button', label: 'Switch account' }, { role: 'text', label: '@nina.testa' }]
    expect(profile(screen, 'nina.testa')).toEqual({ onProfile: true })
    for (const label of ['Add account', 'feedcells'])
      expect(profile([...screen, { role: 'button', label }], 'nina.testa').issue.kind).toBe('profile_unconfirmed')
    const edit = [{ role: 'button', label: 'Edit' }, screen[1]]
    expect(profile(edit, 'nina.testa', true)).toEqual({ onProfile: true })
    expect(profile(edit, 'nina.testa').issue.kind).toBe('profile_unconfirmed')
  })
})

it.each(['Post', 'Send'])('só aceita %s com um único rascunho de comentário conferido', (label) => {
  const button = { role: 'button', label }
  const field = { role: 'text_field', label: 'Add comment...', value: 'Great tip!' }
  expect(publishButton([field, button], 'Great tip!')).toEqual(button)
  expect(publishButton([field, button], 'Different text')).toBeUndefined()
  expect(publishButton([{ ...field, label: 'Message' }, button], 'Great tip!')).toBeUndefined()
  expect(publishButton([field, { role: 'search_field' }, button], 'Great tip!')).toBeUndefined()
})
