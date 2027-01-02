import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, expect, it, vi } from 'vitest'

const dir = mkdtempSync(path.join(tmpdir(), 'review-media-'))
vi.stubEnv('UGC_DATA_DIR', dir)
const { app } = await import('@/server/app')
const { getDraftMedia } = await import('@/server/routes/draft-media')
const uuid = 'adac5f24-62ea-4a56-9f7a-f430be65cf13'
const folder = path.join(dir, 'media', 'drafts', '1')
mkdirSync(folder, { recursive: true })
for (const extension of ['jpg', 'png', 'webp', 'mp4', 'mov']) writeFileSync(path.join(folder, uuid + '.' + extension), '0123456789')
afterAll(() => { vi.unstubAllEnvs(); rmSync(dir, { recursive: true }) })

it.each([
  ['jpg', 'image/jpeg'], ['png', 'image/png'], ['webp', 'image/webp'], ['mp4', 'video/mp4'], ['mov', 'video/quicktime'],
])('serves persona-bound %s media through the owner path', async (extension, contentType) => {
  const response = await app.request('http://localhost/media/drafts/1/' + uuid + '.' + extension)
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toBe(contentType)
  expect(response.headers.get('accept-ranges')).toBe('bytes')
  expect(response.headers.get('content-length')).toBe('10')
  expect(await response.text()).toBe('0123456789')
})

it.each([
  ['bytes=2-5', '2345', 'bytes 2-5/10'], ['bytes=7-', '789', 'bytes 7-9/10'],
  ['bytes=-3', '789', 'bytes 7-9/10'], ['bytes=7-99', '789', 'bytes 7-9/10'],
])('supports a seek request %s', async (range, body, contentRange) => {
  const response = await app.request('http://localhost/media/drafts/1/' + uuid + '.mp4', { headers: { range } })
  expect(response.status).toBe(206)
  expect(response.headers.get('content-range')).toBe(contentRange)
  expect(response.headers.get('content-length')).toBe(String(body.length))
  expect(await response.text()).toBe(body)
})

it.each(['bytes=99-', 'bytes=-0', 'bytes=4-2', 'bytes=-', 'bytes=0-1,3-4', 'bytes=9007199254740992-'])('rejects an invalid or unsatisfiable range %s', async (range) => {
  const response = await getDraftMedia('1', uuid + '.mp4', range)
  expect(response.status).toBe(416)
  expect(response.headers.get('content-range')).toBe('bytes */10')
})

it('rejects another persona, traversal, missing files and symlinks', async () => {
  expect((await getDraftMedia('2', uuid + '.mp4', undefined)).status).toBe(404)
  expect((await getDraftMedia('01', uuid + '.mp4', undefined)).status).toBe(404)
  expect((await getDraftMedia('1', '../' + uuid + '.mp4', undefined)).status).toBe(404)
  expect((await getDraftMedia('1', uuid + '.svg', undefined)).status).toBe(404)
  const link = '11111111-1111-1111-1111-111111111111.mp4'
  const outside = path.join(dir, 'outside.mp4')
  writeFileSync(outside, 'private')
  symlinkSync(outside, path.join(folder, link))
  expect((await getDraftMedia('1', link, undefined)).status).toBe(404)
})
