import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest'
import { encodeArguments } from '@/lib/action-body'
import type { EditorialBookmark } from '@/lib/editorial'

const dir = mkdtempSync(path.join(process.cwd(), 'node_modules', 'editorial-test-'))
const dbFile = path.join(dir, 'ugc.db')
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=', 'base64')
const referenceUrl = 'https://example.com/reference?source=manual'
vi.stubEnv('UGC_DATA_DIR', dir)
const { app } = await import('@/server/app')
const { getDb } = await import('@/server/db')
const { mediaDir } = await import('@/server/paths')
const { getEditorialBookmark } = await import('@/server/store')

const get = (route: string): Response | Promise<Response> => app.request('http://localhost' + route)
const act = async (name: string, ...args: unknown[]) => {
  const response = await app.request('http://localhost/api/acoes/' + name + 'EditorialBookmarkAction', {
    method: 'POST', headers: { 'sec-fetch-site': 'same-origin' }, body: encodeArguments(args),
  })
  expect(response.status).toBe(200)
  return response.json()
}

beforeEach(() => {
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected outbound request'))
})
afterEach(() => {
  expect(globalThis.fetch).not.toHaveBeenCalled()
  vi.restoreAllMocks()
})
afterAll(() => {
  if (existsSync(dbFile)) getDb().close()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true })
})

it('does not initialize a database when analyzing or drafting a missing reference', async () => {
  expect(await act('analyze', 20)).toEqual({ ok: false, error: 'Select a saved reference to analyze.' })
  expect(await act('draft', { bookmarkId: 20 })).toEqual({ ok: false, error: 'Select a saved reference to draft.' })
  expect(readdirSync(dir)).toEqual([])
})

it('appends the migration to an existing version 4 database and preserves its data', async () => {
  const old = new DatabaseSync(dbFile)
  old.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA user_version = 4;
    CREATE TABLE personas (id INTEGER PRIMARY KEY, name TEXT, about TEXT, status TEXT, created_at INTEGER);
    INSERT INTO personas VALUES (1, 'Ana', '', 'active', 10);
  `)
  old.close()

  const before = readFileSync(dbFile)
  expect(await act('analyze', 1)).toEqual({ ok: false, error: 'Select a saved reference to analyze.' })
  expect(readFileSync(dbFile)).toEqual(before)
  expect(readdirSync(dir)).toEqual(['ugc.db'])
  const unmigrated = new DatabaseSync(dbFile, { readOnly: true })
  try {
    expect(unmigrated.prepare('PRAGMA user_version').get()).toEqual({ user_version: 4 })
  } finally {
    unmigrated.close()
  }
  expect(await (await get('/api/telas/editorial')).json()).toEqual({ bookmarks: [] })
  const db = getDb()
  expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 5 })
  expect(db.prepare('SELECT name FROM personas WHERE id = 1').get()).toEqual({ name: 'Ana' })
  expect(db.prepare("SELECT name FROM pragma_table_info('editorial_bookmarks')").all().map(({ name }) => name)).toEqual([
    'id', 'reference_url', 'caption', 'image_file', 'image_notes', 'created_at',
  ])
})

it('saves and reopens a reference with a real PNG and keeps the source byte-identical through analysis and drafting', async () => {
  const image = new File([new Uint8Array(png)], 'reference.png', { type: 'image/png' })
  const saved = await act('save', { referenceUrl: ' ' + referenceUrl + ' ', caption: ' Grow basil indoors. ', image, imageNotes: ' Green pot. ' })
  expect(saved).toEqual({ ok: true, value: expect.any(Number) })
  const library = await (await get('/api/telas/editorial')).json() as { bookmarks: EditorialBookmark[] }
  const bookmark = library.bookmarks.find(({ id }) => id === saved.value)
  expect(bookmark).toMatchObject({
    referenceUrl, caption: 'Grow basil indoors.', imageNotes: 'Green pot.', imageFile: expect.stringMatching(/^editorial-[\w-]+\.png$/),
  })
  if (!bookmark?.imageFile) throw new Error('Saved image is missing')
  const imagePath = path.join(mediaDir, bookmark.imageFile)
  const media = await get('/media/' + bookmark.imageFile)
  expect(media.headers.get('content-type')).toBe('image/png')
  expect(Buffer.from(await media.arrayBuffer())).toEqual(png)

  const reopened = new DatabaseSync(dbFile, { readOnly: true })
  try {
    const sourceRecord = () => Buffer.from(JSON.stringify(reopened.prepare('SELECT * FROM editorial_bookmarks WHERE id = ?').get(bookmark.id)))
    const before = sourceRecord()
    const databaseBefore = readFileSync(dbFile)
    const walBefore = readFileSync(dbFile + '-wal')
    const mediaBefore = readFileSync(imagePath)
    expect(await act('analyze', bookmark.id)).toMatchObject({
      ok: true, value: { usable: true, cues: expect.arrayContaining([
        expect.objectContaining({ source: 'caption', evidence: 'Grow basil indoors.' }),
        expect.objectContaining({ source: 'image', evidence: '1 × 1 px · PNG · square · 1:1 · ' + png.length + ' bytes' }),
        expect.objectContaining({ source: 'image', evidence: 'Green pot.' }),
      ]) },
    })
    expect(await act('draft', { bookmarkId: bookmark.id, angle: 'growing indoors' })).toMatchObject({
      ok: true, value: { bookmarkId: bookmark.id, text: expect.stringContaining('growing indoors') },
    })
    expect(sourceRecord()).toEqual(before)
    expect(readFileSync(dbFile)).toEqual(databaseBefore)
    expect(readFileSync(dbFile + '-wal')).toEqual(walBefore)
    expect(readFileSync(imagePath)).toEqual(mediaBefore)
    expect(readdirSync(mediaDir)).toEqual([bookmark.imageFile])
  } finally {
    reopened.close()
  }
  expect(await act('delete', bookmark.id)).toEqual({ ok: true, value: null })
  expect(getEditorialBookmark(bookmark.id)).toBeNull()
  expect(existsSync(imagePath)).toBe(false)
})

it('rejects invalid URLs, uploads and selection, and allows saving a URL-only reference', async () => {
  for (const invalid of ['', '//example.com', 'file:///reference', 'https://example.com/' + 'a'.repeat(2048)]) {
    expect(await act('save', { referenceUrl: invalid })).toMatchObject({ ok: false, field: 'referenceUrl' })
  }
  expect(await act('save', { referenceUrl, caption: 'a'.repeat(5001) })).toMatchObject({ ok: false, field: 'caption' })
  expect(await act('save', { referenceUrl, imageNotes: 'a'.repeat(1001) })).toMatchObject({ ok: false, field: 'imageNotes' })
  for (const file of [
    new File([], 'empty.png'),
    new File(['not an image'], 'fake.png', { type: 'image/png' }),
    new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' }),
  ]) {
    expect(await act('save', { referenceUrl, image: file })).toMatchObject({ ok: false, field: 'image' })
  }
  expect(await (await get('/api/telas/editorial')).json()).toEqual({ bookmarks: [] })
  expect(readdirSync(mediaDir)).toEqual([])

  const saved = await act('save', { referenceUrl })
  expect(saved).toEqual({ ok: true, value: expect.any(Number) })
  expect(getEditorialBookmark(saved.value)).toMatchObject({ referenceUrl, imageFile: null, caption: '', imageNotes: '' })
  expect(await act('analyze', saved.value)).toMatchObject({ ok: true, value: { usable: false, cues: [] } })
  expect(await act('draft', { bookmarkId: saved.value })).toEqual({
    ok: false, error: 'Add a caption or upload an image by hand before generating a draft.',
  })
  expect(await act('draft', { bookmarkId: saved.value, angle: 'a'.repeat(301) })).toMatchObject({ ok: false, field: 'angle' })
  expect(await act('analyze', 0)).toEqual({ ok: false, error: 'Select a saved reference to analyze.' })
  expect(await act('draft', {})).toEqual({ ok: false, error: 'Select a saved reference to draft.' })
  expect(await act('delete', 0)).toEqual({ ok: false, error: 'Select a saved reference to delete.' })
})
