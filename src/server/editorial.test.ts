import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest'
import { encodeArguments } from '@/lib/action-body'
import { type EditorialBookmark, NEUTRAL_WRITING_PROFILE } from '@/lib/editorial'

const dir = mkdtempSync(path.join(process.cwd(), 'node_modules', 'editorial-test-'))
const dbFile = path.join(dir, 'ugc.db')
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=', 'base64')
const referenceUrl = 'https://example.com/reference?source=manual'
vi.stubEnv('UGC_DATA_DIR', dir)
const { app } = await import('@/server/app')
const { resolveVisionEndpoint } = await import('@/server/editorial-vision')
const { getDb } = await import('@/server/db')
const { mediaDir } = await import('@/server/paths')
const { getCreatorWritingProfile, getEditorialBookmark, insertPersona } = await import('@/server/store')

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
const modelReply = (output: object) => Response.json({ message: { content: JSON.stringify(output) } })
const modelRequests = () => vi.mocked(fetch).mock.calls.map(([url, init]) => ({
  url, redirect: init?.redirect, body: JSON.parse(String(init?.body)),
}))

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
  expect(await act('draft', { bookmarkId: 20, personaId: 1 })).toEqual({ ok: false, error: 'Selecione uma referência salva para gerar um rascunho.' })
  expect(await analyzeImage(20)).toEqual({ ok: false, error: 'Selecione uma referência salva para analisar a imagem.' })
  expect(await analyzeImage(0)).toEqual({ ok: false, error: 'Selecione uma referência salva para analisar a imagem.' })
  expect(readdirSync(dir)).toEqual([])
  expect(fetch).not.toHaveBeenCalled()
})

it('reads neutral profiles on a legacy database and appends both editorial migrations without losing data', async () => {
  const old = new DatabaseSync(dbFile)
  old.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA user_version = 4;
    CREATE TABLE personas (id INTEGER PRIMARY KEY, name TEXT, about TEXT, status TEXT, created_at INTEGER);
    INSERT INTO personas VALUES (1, 'Ana', '', 'active', 10);
  `)
  old.close()

  const before = readFileSync(dbFile)
  const legacyCreator = {
    personaId: 1, personaName: 'Ana', hasCustomProfile: false, isNeutralDefault: true, profile: NEUTRAL_WRITING_PROFILE, updatedAt: null,
  }
  expect(getCreatorWritingProfile(1)).toEqual(legacyCreator)
  expect(getCreatorWritingProfile(2)).toBeNull()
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
  expect(await (await get('/api/telas/editorial')).json()).toEqual({ bookmarks: [], creators: [legacyCreator], voiceExamples: [] })
  const db = getDb()
  expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 10 })
  expect(db.prepare('SELECT name FROM personas WHERE id = 1').get()).toEqual({ name: 'Ana' })
  expect(db.prepare("SELECT name FROM pragma_table_info('editorial_bookmarks')").all().map(({ name }) => name)).toEqual([
    'id', 'reference_url', 'caption', 'image_file', 'image_notes', 'created_at',
  ])
})

it('saves and reopens a real PNG and keeps the reference, creator profile, database and image byte-identical through drafting', async () => {
  const ana = insertPersona('Ana do teste de rascunho', '')
  const profile = { ...NEUTRAL_WRITING_PROFILE, tone: 'descontraído' }
  expect(await requestAction('saveWritingProfileAction', { personaId: ana, ...profile })).toMatchObject({ ok: true })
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
    const profileRecord = () => Buffer.from(JSON.stringify(reopened.prepare('SELECT * FROM creator_writing_profiles WHERE persona_id = ?').get(ana)))
    const before = sourceRecord()
    const profileBefore = profileRecord()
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
    expect(fetch).not.toHaveBeenCalled()
    vi.mocked(fetch).mockResolvedValueOnce(modelReply({ draft: 'Basil can brighten a corner indoors.' }))
    expect(await act('draft', { bookmarkId: bookmark.id, personaId: ana, angle: 'growing indoors' })).toMatchObject({
      ok: true, value: { bookmarkId: bookmark.id, personaId: ana, text: 'Basil can brighten a corner indoors.' },
    })
    expect(sourceRecord()).toEqual(before)
    expect(profileRecord()).toEqual(profileBefore)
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
  expect(fetch).toHaveBeenCalledTimes(1)
  await requestAction('deleteWritingProfileAction', ana)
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
  expect(await (await get('/api/telas/editorial')).json()).toMatchObject({ bookmarks: [] })
  expect(readdirSync(mediaDir)).toEqual([])

  const saved = await act('save', { referenceUrl })
  expect(saved).toEqual({ ok: true, value: expect.any(Number) })
  expect(getEditorialBookmark(saved.value)).toMatchObject({ referenceUrl, imageFile: null, caption: '', imageNotes: '' })
  expect(await analyzeImage(saved.value)).toEqual({
    ok: false, error: 'Envie uma imagem manualmente nesta referência antes de pedir a análise visual.',
  })
  expect(await act('analyze', saved.value)).toMatchObject({ ok: true, value: { usable: false, cues: [] } })
  const personaId = insertPersona('Criadora sem material', '')
  expect(await act('draft', { bookmarkId: saved.value, personaId })).toEqual({
    ok: false, error: 'Adicione uma legenda ou envie uma imagem manualmente para gerar um rascunho.',
  })
  expect(await act('draft', { bookmarkId: saved.value, personaId, angle: 'a'.repeat(301) })).toMatchObject({ ok: false, field: 'angle' })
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
    'http://' + ['010', 0, 0, 1].join('.'), 'http://[::ffff:' + [10, 0, 0, 1].join('.') + ']',
    'http://0.0.0.0', 'http://169.254.169.254',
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
      format: 'json',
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
      .mockResolvedValueOnce(modelReply({ description: 'a'.repeat(4001), ideas: ['Compare as bordas.'] }))
      .mockResolvedValueOnce(modelReply({ description: 'Um quadrado.', ideas: ['a'.repeat(1001)] }))
    for (let attempt = 0; attempt < 10; attempt++) {
      expect(await analyzeImage(id)).toEqual(unavailable)
    }
    expect(localFetch).toHaveBeenCalledTimes(10)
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

it('saves, edits, resets and deletes profiles per creator without calling the model', async () => {
  const alice = insertPersona('alice', '')
  const bruna = insertPersona('Bruna', '')
  const casual = {
    ...NEUTRAL_WRITING_PROFILE, capitalization: 'lowercase', lowercaseI: true, sentenceLength: 'short',
    punctuation: 'minimal', vocabulary: 'bora', emojiUse: 'sparingly', tone: 'informal',
    examples: 'bora cuidar das folhas', exclusions: 'patrocínio',
  }
  const formal = {
    ...NEUTRAL_WRITING_PROFILE, capitalization: 'title', sentenceLength: 'long', punctuation: 'expressive',
    emojiUse: 'frequent', tone: 'formal', vocabulary: 'cultivo cuidadoso', exclusions: 'bora',
  }
  const save = (personaId: number, profile: object) => requestAction('saveWritingProfileAction', { personaId, ...profile })
  const reset = (personaId: number) => requestAction('resetWritingProfileAction', personaId)
  const remove = (personaId: number) => requestAction('deleteWritingProfileAction', personaId)

  expect(await save(alice, { ...casual, tone: 'a'.repeat(201) })).toMatchObject({ ok: false, field: 'tone' })
  expect(await save(alice, { ...casual, capitalization: 'unknown' })).toMatchObject({ ok: false, field: 'capitalization' })
  expect(await save(0, casual)).toMatchObject({ ok: false, field: 'personaId' })
  for (const result of [await save(99999, casual), await reset(99999), await remove(99999)]) {
    expect(result).toEqual({ ok: false, error: 'Essa criadora não existe mais.' })
  }

  const first = await save(alice, casual)
  const second = await save(bruna, formal)
  expect(first).toMatchObject({ ok: true, value: { personaId: alice, hasCustomProfile: true, isNeutralDefault: false, profile: casual } })
  expect(second).toMatchObject({ ok: true, value: { personaId: bruna, hasCustomProfile: true, isNeutralDefault: false, profile: formal } })
  const list = await (await get('/api/telas/editorial')).json()
  expect(list.creators.filter(({ personaId }: { personaId: number }) => [alice, bruna].includes(personaId))).toEqual([first.value, second.value])

  const edited = await save(alice, { ...casual, tone: 'acolhedor' })
  expect(edited.value.profile.tone).toBe('acolhedor')
  expect(edited.value.updatedAt).toBeGreaterThan(first.value.updatedAt)
  expect(await reset(alice)).toMatchObject({ ok: true, value: {
    personaId: alice, hasCustomProfile: true, isNeutralDefault: true, profile: NEUTRAL_WRITING_PROFILE, updatedAt: expect.any(Number),
  } })
  expect(await remove(alice)).toEqual({ ok: true, value: null })
  expect(getCreatorWritingProfile(alice)).toEqual({
    personaId: alice, personaName: 'alice', hasCustomProfile: false, isNeutralDefault: true, profile: NEUTRAL_WRITING_PROFILE, updatedAt: null,
  })
  expect(getCreatorWritingProfile(bruna)).toEqual(second.value)
  expect(fetch).not.toHaveBeenCalled()
})

it('grounds each draft in the same reference and only the selected creator profile', async () => {
  const clara = insertPersona('Clara privada', 'Biografia privada')
  const dora = insertPersona('Dora privada', 'Outra biografia')
  const casual = { ...NEUTRAL_WRITING_PROFILE, lowercaseI: true, tone: 'conversacional', vocabulary: 'bora', exclusions: 'oferta' }
  const formal = { ...NEUTRAL_WRITING_PROFILE, tone: 'técnico', vocabulary: 'cultivo em vasos', emojiUse: 'sparingly' }
  await requestAction('saveWritingProfileAction', { personaId: clara, ...casual })
  await requestAction('saveWritingProfileAction', { personaId: dora, ...formal })
  await withSavedImage(async (bookmark) => {
    const angle = 'mostrar as bordas'
    const fencedDraft = '```json\n{"draft":"I start with the edges. I’m ready 🌱"}\n```'
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json({ message: { content: fencedDraft } }))
      .mockResolvedValueOnce(modelReply({ draft: 'Observe as bordas do vaso antes do cultivo. 🌱' }))

    expect(await act('draft', { bookmarkId: bookmark.id, personaId: clara, angle })).toMatchObject({ ok: true, value: {
      bookmarkId: bookmark.id, personaId: clara, personaName: 'Clara privada', model: 'qwen3.5:27b',
      text: 'i start with the edges. i’m ready', isModelOutput: true,
      groundedIn: expect.arrayContaining([expect.objectContaining({ evidence: bookmark.caption })]),
    } })
    expect(await act('draft', { bookmarkId: bookmark.id, personaId: dora })).toMatchObject({ ok: true, value: {
      personaId: dora, personaName: 'Dora privada', text: 'Observe as bordas do vaso antes do cultivo. 🌱',
    } })

    const calls = modelRequests()
    expect(calls).toHaveLength(2)
    for (const [index, { url, redirect, body }] of calls.entries()) {
      expect(url).toBe(localEndpoint)
      expect(redirect).toBe('error')
      expect(body).toMatchObject({ model: 'qwen3.5:27b', stream: false, think: false, format: 'json' })
      expect(body.options).toEqual({ seed: 42, temperature: 0.2 })
      expect(body.messages).toHaveLength(1)
      expect(body.messages[0].content).toContain('never copy them verbatim')
      expect(body.messages[0]).not.toHaveProperty('images')
      const prompt = JSON.parse(body.messages[0].content.split('\n').at(-1))
      const { examples: _legacy, ...profile } = index === 0 ? casual : formal
      expect(prompt).toMatchObject({
        persona: { id: index === 0 ? clara : dora },
        profile, examples: [], kind: 'caption',
        context: { brief: [bookmark.caption, index === 0 ? angle : ''].filter(Boolean).join('\n') },
      })
      expect(JSON.parse(prompt.context.mediaNotes)).toEqual({
        imageNotes: bookmark.imageNotes,
        imageMeta: { width: 1, height: 1, format: 'png', orientation: 'square', aspectRatio: '1:1', bytes: png.length },
      })
      expect(JSON.stringify(body)).not.toContain(bookmark.referenceUrl)
      expect(JSON.stringify(body)).not.toMatch(/biografia/)
      expect(JSON.stringify(body)).not.toContain(index === 0 ? 'Dora privada' : 'Clara privada')
    }
  })
})

it('attaches saved pixels for image-only drafts and omits them when image notes are present', async () => {
  const creator = insertPersona('Eva', '')
  for (const imageNotes of ['', 'Há um vaso na janela.']) {
    const image = new File([new Uint8Array(png)], 'reference.png', { type: 'image/png' })
    const saved = await act('save', { referenceUrl, image, imageNotes })
    try {
      vi.mocked(fetch).mockResolvedValueOnce(modelReply({ draft: 'Repare no enquadramento.' }))
      expect(await act('draft', { bookmarkId: saved.value, personaId: creator })).toMatchObject({ ok: true })
      const { body } = modelRequests().at(-1)!
      expect(body.messages[1]?.images).toEqual(imageNotes ? undefined : [png.toString('base64')])
      const prompt = JSON.parse(body.messages[0].content.split('\n').at(-1))
      expect(prompt.profile.tone).toBe('neutro')
      expect(JSON.parse(prompt.context.mediaNotes).imageNotes).toBe(imageNotes)
    } finally {
      await act('delete', saved.value)
    }
  }
})

it('retries once for exclusions or verbatim copies and fails closed on repeated violations', async () => {
  const creator = insertPersona('Flora', '')
  await requestAction('saveWritingProfileAction', {
    personaId: creator, ...NEUTRAL_WRITING_PROFILE,
    examples: 'Deixei as mudas na parte mais clara da sala.', exclusions: 'super oferta, garantia',
  })
  await withSavedImage(async ({ id: bookmarkId }) => {
    const input = { bookmarkId, personaId: creator }
    vi.mocked(fetch)
      .mockResolvedValueOnce(modelReply({ draft: 'Uma SUPER OFERTA hoje.' }))
      .mockResolvedValueOnce(modelReply({ draft: 'Repare nas mudas perto da janela.' }))
    expect(await act('draft', input)).toMatchObject({ ok: true, value: { text: 'Repare nas mudas perto da janela.' } })
    expect(modelRequests()[1]?.body.messages.at(-1).content).toContain('super oferta')

    for (const [draft, reason] of [
      ['Aqui tem GARANTIA.', 'garantia'],
      ['Hoje, deixei as mudas na parte mais clara da sala. Veja o vaso.', 'copiou um exemplo de estilo literalmente'],
    ]) {
      vi.mocked(fetch).mockClear()
      vi.mocked(fetch).mockImplementation(async () => modelReply({ draft }))
      expect(await act('draft', input)).toEqual({
        ok: false, error: 'O modelo não respeitou todas as restrições do perfil de escrita. Tente gerar novamente.',
      })
      expect(fetch).toHaveBeenCalledTimes(2)
      expect(modelRequests()[1]?.body.messages.at(-1).content).toContain(reason)
    }
  })
})

it('rejects invalid draft selections locally and reports unavailable model without fallback', async () => {
  const creator = insertPersona('Gabi', '')
  await withSavedImage(async ({ id: bookmarkId }) => {
    const missingCreator = { ok: false, error: 'Selecione uma criadora para gerar o rascunho.' }
    for (const personaId of [undefined, 0, 99999]) {
      expect(await act('draft', { bookmarkId, personaId })).toEqual(missingCreator)
    }
    expect(await act('draft', { bookmarkId: 99999, personaId: creator })).toEqual({
      ok: false, error: 'Selecione uma referência salva para gerar um rascunho.',
    })
    const input = { bookmarkId, personaId: creator }
    for (const endpoint of ['', 'https://example.com']) {
      vi.stubEnv('EDITORIAL_VISION_URL', endpoint)
      expect(await act('draft', input)).toEqual({
        ok: false, error: 'Rascunho por modelo indisponível. O endpoint local do modelo não está configurado.',
      })
    }
    expect(fetch).not.toHaveBeenCalled()

    vi.stubEnv('EDITORIAL_VISION_URL', localEndpoint)
    vi.mocked(fetch)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(Response.json({ message: { content: 'not JSON' } }))
      .mockResolvedValueOnce(modelReply({ draft: '   ' }))
      .mockResolvedValueOnce(modelReply({ draft: 'a'.repeat(5001) }))
      .mockResolvedValueOnce(modelReply({ draft: 'Um vaso no centro.', unexpected: true }))
    for (let attempt = 0; attempt < 6; attempt++) {
      expect(await act('draft', input)).toEqual({
        ok: false, error: 'Rascunho por modelo indisponível no momento. O modelo local não respondeu.',
      })
    }
    expect(fetch).toHaveBeenCalledTimes(6)
  })
})
