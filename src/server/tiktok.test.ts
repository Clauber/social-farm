import { describe, expect, it } from 'vitest'
import { parsePlaylist, parseProfileHtml } from '@/server/tiktok'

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
