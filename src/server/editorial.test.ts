import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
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
const { resolveVisionEndpoint } = await import('@/server/editorial-vision')
const { getDb } = await import('@/server/db')
const { mediaDir } = await import('@/server/paths')
const { getEditorialBookmark } = await import('@/server/store')

const get = (route: string): Response | Promise<Response> => app.request('http://localhost' + route)
const requestAction = async (name: string, ...args: unknown[]) => {
  const response = await app.request('http://localhost/api/acoes/' + name, {
    method: 'POST', headers: { 'sec-fetch-site': 'same-origin' }, body: encodeArguments(args),
  })
  expect(response.status).toBe(200)
  return response.json()
}

const act = (name: string, ...args: unknown[]) => requestAction(name + 'EditorialBookmarkAction', ...args)
const analyzeImage = (id: number) => requestAction('analyzeEditorialImageAction', id)

beforeEach(() => {
  vi.stubEnv('EDITORIAL_VISION_URL', 'http://127.0.0.1:11434/ignored')
  vi.stubEnv('EDITORIAL_VISION_MODEL', ' ')
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected outbound request'))
})
afterEach(() => vi.restoreAllMocks())
afterAll(() => {
  if (existsSync(dbFile)) getDb().close()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true })
})

it('does not initialize a database when analyzing or drafting a missing reference', async () => {
  expect(await act('analyze', 20)).toEqual({ ok: false, error: 'Selecione uma referência salva para analisar.' })
  expect(await act('draft', { bookmarkId: 20 })).toEqual({ ok: false, error: 'Selecione uma referência salva para gerar um rascunho.' })
  expect(await analyzeImage(20)).toEqual({ ok: false, error: 'Selecione uma referência salva para analisar a imagem.' })
  expect(await analyzeImage(0)).toEqual({ ok: false, error: 'Selecione uma referência salva para analisar a imagem.' })
  expect(readdirSync(dir)).toEqual([])
  expect(fetch).not.toHaveBeenCalled()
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
  expect(await act('analyze', 1)).toEqual({ ok: false, error: 'Selecione uma referência salva para analisar.' })
  expect(readFileSync(dbFile)).toEqual(before)
  expect(readdirSync(dir)).toEqual(['ugc.db'])
  expect(fetch).not.toHaveBeenCalled()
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
        expect.objectContaining({ source: 'image', evidence: '1 × 1 px · PNG · quadrada · 1:1 · ' + png.length + ' bytes' }),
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
  expect(fetch).not.toHaveBeenCalled()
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
  expect(await analyzeImage(saved.value)).toEqual({
    ok: false, error: 'Envie uma imagem manualmente nesta referência antes de pedir a análise visual.',
  })
  expect(await act('analyze', saved.value)).toMatchObject({ ok: true, value: { usable: false, cues: [] } })
  expect(await act('draft', { bookmarkId: saved.value })).toEqual({
    ok: false, error: 'Adicione uma legenda ou envie uma imagem manualmente para gerar um rascunho.',
  })
  expect(await act('draft', { bookmarkId: saved.value, angle: 'a'.repeat(301) })).toMatchObject({ ok: false, field: 'angle' })
  expect(await act('analyze', 0)).toEqual({ ok: false, error: 'Selecione uma referência salva para analisar.' })
  expect(await act('draft', {})).toEqual({ ok: false, error: 'Selecione uma referência salva para gerar um rascunho.' })
  expect(await act('delete', 0)).toEqual({ ok: false, error: 'Selecione uma referência salva para excluir.' })
  await act('delete', saved.value)
  expect(fetch).not.toHaveBeenCalled()
})

const localEndpoint = 'http://127.0.0.1:11434/api/chat'
const unavailable = { ok: false, error: 'Análise visual indisponível no momento. O modelo local não respondeu.' }
const savedImageError = { ok: false, error: 'A imagem salva não pôde ser lida para análise visual.' }

it('restricts the model endpoint to loopback or private networks', () => {
  expect(resolveVisionEndpoint(' https://localhost:11434/a/path ')).toBe('https://localhost:11434/api/chat')
  expect(resolveVisionEndpoint(localEndpoint)).toBe(localEndpoint)
  expect(resolveVisionEndpoint('http://[::1]:11434')).toBe('http://[::1]:11434/api/chat')

  for (const prefix of [[10, 0], [172, 16], [172, 31], [192, 168], [100, 64], [100, 127]]) {
    const origin = 'http://' + [...prefix, 0, 42].join('.') + ':11434'
    expect(resolveVisionEndpoint(origin)).toBe(origin + '/api/chat')
  }
  for (const prefix of [[172, 15], [172, 32], [192, 169], [100, 63], [100, 128], [10, 256]]) {
    expect(resolveVisionEndpoint('http://' + [...prefix, 0, 42].join('.'))).toBeNull()
  }
  for (const url of [
    undefined, ' ', 'localhost:11434', 'https://example.com', 'https://192.0.2.1', 'https://[2001:db8::1]',
    'ftp://localhost', 'http://person:secret@localhost', 'http://localhost?model=x', 'http://localhost#fragment',
    'http://localhost?', 'http://localhost#', 'http://localhost.example',
  ]) {
    expect(resolveVisionEndpoint(url)).toBeNull()
  }
})

const withSavedImage = async (run: (bookmark: EditorialBookmark, imagePath: string) => Promise<void>): Promise<void> => {
  const image = new File([new Uint8Array(png)], 'reference.png', { type: 'image/png' })
  const saved = await act('save', { referenceUrl, caption: 'Legenda privada.', image, imageNotes: 'Nota privada.' })
  const bookmark = getEditorialBookmark(saved.value)
  if (!bookmark?.imageFile) throw new Error('Saved image is missing')
  try {
    await run(bookmark, path.join(mediaDir, bookmark.imageFile))
  } finally {
    await act('delete', bookmark.id)
  }
}

const hashFile = (filename: string): string => createHash('sha256').update(readFileSync(filename)).digest('hex')

it('sends one local Ollama POST with the saved image only and preserves the database and image', async () => {
  await withSavedImage(async (bookmark, imagePath) => {
    const files = [dbFile, dbFile + '-wal', imagePath]
    const before = files.map(hashFile)
    const fence = '```'
    const modelOutput = { description: '  Um quadrado claro. ', ideas: [' Mostre a forma. ', ' Compare os tons. ', ' Destaque a borda. '] }
    const localFetch = vi.mocked(fetch)
    localFetch.mockResolvedValueOnce(Response.json({ message: { content: fence + 'json\n' + JSON.stringify(modelOutput) + '\n' + fence } }))
    vi.stubEnv('EDITORIAL_VISION_URL', '  http://127.0.0.1:11434/old-path  ')
    expect(await analyzeImage(bookmark.id)).toEqual({
      ok: true, value: {
        bookmarkId: bookmark.id, model: 'qwen3.5:27b', description: 'Um quadrado claro.',
        ideas: ['Mostre a forma.', 'Compare os tons.', 'Destaque a borda.'],
      },
    })
    expect(localFetch).toHaveBeenCalledExactlyOnceWith(localEndpoint, {
      method: 'POST', redirect: 'error', signal: expect.any(AbortSignal),
      headers: { 'content-type': 'application/json' }, body: expect.any(String),
    })
    const body = localFetch.mock.calls[0]?.[1]?.body
    expect(JSON.parse(String(body))).toEqual({
      model: 'qwen3.5:27b', stream: false, think: false,
      format: {
        type: 'object',
        properties: { description: { type: 'string' }, ideas: { type: 'array', items: { type: 'string' } } },
        required: ['description', 'ideas'],
      },
      messages: [{
        role: 'user', images: [png.toString('base64')],
        content: expect.stringContaining('Analise apenas o que é visível nos pixels da imagem.'),
      }],
    })
    for (const recordValue of [bookmark.caption, bookmark.imageNotes, bookmark.referenceUrl, bookmark.imageFile]) {
      expect(body).not.toContain(recordValue)
    }
    expect(files.map(hashFile)).toEqual(before)
    expect(getEditorialBookmark(bookmark.id)).toEqual(bookmark)
  })
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('uses the configured model name and handles unfenced JSON', async () => {
  vi.stubEnv('EDITORIAL_VISION_MODEL', '  qwen3.5:custom  ')
  await withSavedImage(async ({ id }) => {
    const output = { description: 'Um quadrado.', ideas: ['Compare as bordas.'] }
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ message: { content: JSON.stringify(output) } }))
    expect(await analyzeImage(id)).toEqual({ ok: true, value: { bookmarkId: id, model: 'qwen3.5:custom', ...output } })
    expect(fetch).toHaveBeenCalledExactlyOnceWith(localEndpoint, expect.objectContaining({
      body: expect.stringContaining('"model":"qwen3.5:custom"'),
    }))
  })
})

it('returns the same unavailable error on network failure, non-200 or invalid model output', async () => {
  await withSavedImage(async ({ id, imageNotes }) => {
    const localFetch = vi.mocked(fetch)
    localFetch
      .mockRejectedValueOnce(new Error(imageNotes))
      .mockRejectedValueOnce(new DOMException('Timeout', 'TimeoutError'))
      .mockResolvedValueOnce(new Response(imageNotes, { status: 500 }))
      .mockResolvedValueOnce(Response.json({ message: { content: '{"description":"Um quadrado.","ideas":["Compare as bordas."]}' } }, { status: 201 }))
      .mockResolvedValueOnce(new Response('not JSON'))
      .mockResolvedValueOnce(Response.json({ message: { content: 'not JSON' } }))
      .mockResolvedValueOnce(Response.json({ message: { content: '{"description":"  ","ideas":[]}' } }))
      .mockResolvedValueOnce(Response.json({ message: { content: '{"description":"Um quadrado.","ideas":[" "]}' } }))
    for (let attempt = 0; attempt < 8; attempt++) {
      expect(await analyzeImage(id)).toEqual(unavailable)
    }
    expect(localFetch).toHaveBeenCalledTimes(8)
  })
})

it('does not call a disabled or public endpoint or send a missing or invalid image', async () => {
  await withSavedImage(async ({ id }, imagePath) => {
    for (const url of ['', 'https://example.com']) {
      vi.stubEnv('EDITORIAL_VISION_URL', url)
      expect(await analyzeImage(id)).toEqual({
        ok: false, error: 'Análise visual indisponível. O endpoint local do modelo não está configurado.',
      })
    }

    vi.stubEnv('EDITORIAL_VISION_URL', localEndpoint)
    writeFileSync(imagePath, 'not an image')
    expect(await analyzeImage(id)).toEqual(savedImageError)
    rmSync(imagePath)
    expect(await analyzeImage(id)).toEqual(savedImageError)
  })
  expect(fetch).not.toHaveBeenCalled()
})
