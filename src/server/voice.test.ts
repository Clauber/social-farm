import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest'
import { type Result } from '@/lib/result'
import { type Draft } from '@/lib/drafts'
import { NEUTRAL_WRITING_PROFILE } from '@/lib/editorial'
import { buildDraftPrompt, styleScore } from '@/lib/voice'

const dir = mkdtempSync(path.join(tmpdir(), 'ugc-voice-'))
vi.stubEnv('UGC_DATA_DIR', dir)
const { MIGRATIONS, SCHEMA, getDb } = await import('@/server/db')
const old = new DatabaseSync(path.join(dir, 'ugc.db'))
old.exec(SCHEMA)
old.exec('PRAGMA foreign_keys = OFF')
for (const [index, sql] of MIGRATIONS.slice(0, 7).entries()) old.exec(`${sql}; PRAGMA user_version = ${index + 1}`)
old.prepare('INSERT INTO personas (id, name, about, created_at) VALUES (?, ?, ?, ?)').run(101, 'legacy-a@example.com', '', 100)
old.prepare('INSERT INTO personas (id, name, about, created_at) VALUES (?, ?, ?, ?)').run(102, 'legacy-b@example.com', '', 100)
old.prepare('INSERT INTO creator_writing_profiles (persona_id, examples, updated_at) VALUES (?, ?, ?)').run(101, '\t first legacy line\r\nsecond legacy line \t\r\n \t\r\n third legacy paragraph\t\n\n\nthird legacy paragraph\n\n\t ', 100000)
old.prepare('INSERT INTO creator_writing_profiles (persona_id, examples, updated_at) VALUES (?, ?, ?)').run(102, 'other legacy line', 100000)
old.close()
const store = await import('@/server/store')
const actions = await import('@/server/actions')
const value = <T>(result: Result<T>): T => {
  if (!result.ok) throw new Error(result.error)
  return result.value
}
const owner = { role: 'owner' } as const
const agent = { role: 'agent', id: 'voice-test' } as const
const request = { kind: 'comment', context: { postCaption: 'A fictional flower', visibleComments: ['A leaf'] }, seed: 17, temperature: 0 } as const
const input = () => ({ ...request, context: { ...request.context, visibleComments: [...request.context.visibleComments] } })
const modelReply = (draft: string) => new Response(JSON.stringify({ message: { content: JSON.stringify({ draft }) } }))
const requests = (): { messages: { content: string }[]; options: { seed: number; temperature: number } }[] =>
  vi.mocked(fetch).mock.calls.map(([, init]) => JSON.parse(String(init?.body)))
let a: number
let b: number

beforeEach(() => {
  a = store.insertPersona('voice-a@example.com', '')
  b = store.insertPersona('voice-b@example.com', '')
  store.upsertCreatorWritingProfile(a, { ...NEUTRAL_WRITING_PROFILE, language: 'en', capitalization: 'lowercase', lowercaseI: true,
    vocabulary: 'low key', punctuation: 'minimal', sentenceLength: 'short', tone: 'quiet fictional voice', emojiUse: 'none' })
  store.upsertCreatorWritingProfile(b, { ...NEUTRAL_WRITING_PROFILE, vocabulary: 'B-only-slang', tone: 'B-only-tone' })
  vi.stubEnv('EDITORIAL_VISION_URL', 'http://127.0.0.1:11434')
  vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => modelReply('I like these leaves.')))
})
afterEach(() => vi.unstubAllGlobals())
afterAll(() => {
  getDb().close()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true })
})

it('migrates legacy blobs into persona-specific manual caption rows and does not duplicate on reopen', () => {
  expect(store.listVoiceExamples([101]).map(({ text }) => text).sort()).toEqual(['first legacy line\nsecond legacy line', 'third legacy paragraph'])
  expect(store.listVoiceExamples([102]).map(({ text }) => text)).toEqual(['other legacy line'])
  expect(store.listVoiceExamples([101]).every(({ source, kind }) => source === 'manual' && kind === 'photo')).toBe(true)
  const importSql = MIGRATIONS[7]!.slice(MIGRATIONS[7]!.indexOf('WITH RECURSIVE'))
  getDb().exec(importSql)
  getDb().exec(importSql)
  getDb().close()
  delete (globalThis as typeof globalThis & { ugcDatabase?: DatabaseSync }).ugcDatabase
  const reopened = getDb()
  expect(reopened.prepare('SELECT COUNT(*) AS count FROM voice_examples WHERE persona_id IN (101, 102)').get()?.count).toBe(3)
})

it('uses learned caption pairs, deterministic options and model provenance in the owner bookmark action', async () => {
  const deviceId = store.insertDevice({ name: 'Fictional Android', system: 'android', serial: 'bookmark-device-' + a })
  const accountId = store.insertAccount(a, 'bookmark-a@example.com', 'instagram', deviceId)
  const media = [{ id: 'fictional-image', type: 'image' as const }]
  const before = 'An elaborate original model caption about a garden.'
  const after = 'low key leafy mood'
  let draft = value(store.createDraft([a], { personaId: a, accountId, idempotencyKey: 'bookmark-learning-' + a,
    content: { kind: 'photo', payload: { caption: before, media } } }, agent))
  draft = value(store.updateDraft([a], { personaId: a, draftId: draft.id, revision: draft.revision,
    content: { kind: 'photo', payload: { caption: after, media } } }, owner))
  draft = value(store.applyDraftEvent([a], draft.id, draft.revision, 'submit', agent))
  value(store.applyDraftEvent([a], draft.id, draft.revision, 'approve', owner))
  value(store.saveVoiceExample([b], { personaId: b, kind: 'caption', text: 'B-only caption' }))
  const bookmarkId = store.insertEditorialBookmark({ referenceUrl: 'https://example.com/garden', caption: 'Garden leaves',
    imageFile: null, imageNotes: 'A fictional garden' })
  expect(value(await actions.draftEditorialBookmarkAction({ bookmarkId, personaId: a, angle: 'Look at the leaves' })))
    .toMatchObject({ bookmarkId, personaId: a, isModelOutput: true })
  const first = requests()[0]!
  expect(first.options).toEqual({ seed: 42, temperature: 0.2 })
  const prompt = first.messages[0]!.content
  expect(prompt).toContain(JSON.stringify({ source: 'owner_edit', text: after, before, after }))
  expect(prompt).not.toContain('B-only')
  vi.mocked(fetch).mockClear()
  vi.mocked(fetch).mockImplementation(async () => modelReply(before))
  expect((await actions.draftEditorialBookmarkAction({ bookmarkId, personaId: a })).ok).toBe(false)
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('isolates example creation, editing and deletion, including forged IDs and scope', () => {
  const example = value(store.saveVoiceExample([a], { personaId: a, kind: 'comment', text: 'A-only example' }))
  expect(example.source).toBe('manual')
  expect(store.saveVoiceExample([a], { personaId: b, kind: 'comment', text: 'no' }).ok).toBe(false)
  expect(store.saveVoiceExample([b], { personaId: b, id: example.id, kind: 'reply', text: 'forged' }).ok).toBe(false)
  expect(store.deleteVoiceExample([a], b, example.id).ok).toBe(false)
  expect(store.deleteVoiceExample([b], b, example.id).ok).toBe(false)
  expect(store.getPersonaVoiceExamples([b], a)).toBeNull()
  expect(store.listVoiceExamples([b])).toEqual([])
  expect(value(store.saveVoiceExample([a], { personaId: a, id: example.id, kind: 'reply', text: 'A changed' })).text).toBe('A changed')
  expect(value(store.deleteVoiceExample([a], a, example.id))).toBeNull()
  expect(store.listVoiceExamples([a])).toEqual([])
})

it('does not resurrect a deleted legacy example when an unchanged profile is saved again', () => {
  const profile = { ...NEUTRAL_WRITING_PROFILE, examples: 'bulk manual example' }
  store.upsertCreatorWritingProfile(a, profile)
  const row = store.listVoiceExamples([a])[0]!
  value(store.deleteVoiceExample([a], a, row.id))
  store.upsertCreatorWritingProfile(a, { ...profile, tone: 'changed' })
  expect(store.listVoiceExamples([a])).toEqual([])
})

it('never sends a second persona profile or examples and uses the same seed and temperature', async () => {
  value(store.saveVoiceExample([a], { personaId: a, kind: 'comment', text: 'A-only example' }))
  value(store.saveVoiceExample([b], { personaId: b, kind: 'comment', text: 'B-only example' }))
  expect(value(await store.generateDraftText([a, b], a, input()))).toMatchObject({ personaId: a, text: 'i like these leaves.', isModelOutput: true })
  const aPrompt = JSON.stringify(requests()[0])
  expect(aPrompt).toContain('A-only example')
  expect(aPrompt).not.toContain('B-only')
  value(await store.generateDraftText([a, b], b, input()))
  const bPrompt = JSON.stringify(requests()[1])
  expect(bPrompt).toContain('B-only-tone')
  expect(bPrompt).not.toContain('A-only')
  expect(bPrompt).not.toContain('low key')
  expect(requests().map(({ options }) => options)).toEqual([{ seed: 17, temperature: 0 }, { seed: 17, temperature: 0 }])
  vi.mocked(fetch).mockClear()
  expect((await store.generateDraftText([a], b, input())).ok).toBe(false)
  expect((await store.generateDraftText([a], a, { kind: 'comment', context: {} })).ok).toBe(false)
  expect(fetch).not.toHaveBeenCalled()
})

it('learns an approved edit only for the same persona and kind, preserving the before/after pair', async () => {
  const prompt = (personaId: number) => buildDraftPrompt(store.getCreatorWritingProfile(personaId)!, store.getPersonaVoiceExamples([personaId], personaId)!, input())
  const beforeB = prompt(b)
  const beforeBDraft = value(await store.generateDraftText([b], b, input()))
  const beforeA = value(await store.generateDraftText([a], a, input()))
  let draft: Draft = value(store.createDraft([a], { personaId: a, accountId: null, idempotencyKey: 'learn-' + a,
    content: { kind: 'comment', payload: { targetPostUrl: 'https://example.com/test-post', body: beforeA.text } } }, agent))
  draft = value(store.updateDraft([a], { personaId: a, draftId: draft.id, revision: draft.revision,
    content: { kind: 'comment', payload: { targetPostUrl: 'https://example.com/test-post', body: 'low key leafy mood' } } }, owner))
  draft = value(store.applyDraftEvent([a], draft.id, draft.revision, 'submit', agent))
  value(store.applyDraftEvent([a], draft.id, draft.revision, 'approve', owner))
  const learned = store.listVoiceExamples([a])[0]!
  expect(learned).toMatchObject({ source: 'owner_edit', text: 'low key leafy mood', modelText: beforeA.text })
  expect(prompt(a)).toContain('"before":"' + beforeA.text + '"')
  expect(prompt(a)).toContain('"after":"low key leafy mood"')
  expect(prompt(b)).toBe(beforeB)
  expect(buildDraftPrompt(store.getCreatorWritingProfile(a)!, store.getPersonaVoiceExamples([a], a)!, {
    kind: 'reply', context: { ourPost: 'A fictional leaf', comment: 'Green' },
  })).not.toContain('leafy mood')
  vi.mocked(fetch).mockImplementation(async (_url, init) => modelReply(String(init?.body).includes('leafy mood') ? 'i like this low key garden' : 'I like these leaves.'))
  const afterA = value(await store.generateDraftText([a], a, input()))
  expect(value(await store.generateDraftText([b], b, input())).text).toBe(beforeBDraft.text)
  const reloaded = store.getCreatorWritingProfile(a)!
  expect(reloaded.profile).toMatchObject({ capitalization: 'lowercase', vocabulary: 'low key', punctuation: 'minimal', emojiUse: 'none', language: 'en' })
  expect(styleScore(afterA.text, reloaded.profile, [learned]).total).toBeGreaterThan(styleScore(beforeA.text, reloaded.profile, [learned]).total)
})

it('removes withdrawn learning and keeps exactly one example through reapproval without touching manual rows', () => {
  const manual = value(store.saveVoiceExample([a], { personaId: a, kind: 'comment', text: 'independent manual example' }))
  let draft = value(store.createDraft([a], { personaId: a, accountId: null, idempotencyKey: 'withdraw-' + a,
    content: { kind: 'comment', payload: { targetPostUrl: 'https://example.com/post', body: 'model comment' } } }, agent))
  draft = value(store.applyDraftEvent([a], draft.id, draft.revision, 'submit', agent))
  for (let round = 0; round < 3; round++) {
    draft = value(store.applyDraftEvent([a], draft.id, draft.revision, 'approve', owner))
    expect(store.listVoiceExamples([a]).filter(({ draftId }) => draftId === draft.id)).toHaveLength(1)
    draft = value(store.applyDraftEvent([a], draft.id, draft.revision, 'withdraw_approval', owner))
    expect(store.listVoiceExamples([a]).map(({ id }) => id)).toEqual([manual.id])
  }
  draft = value(store.applyDraftEvent([a], draft.id, draft.revision, 'approve', owner))
  expect(store.listVoiceExamples([a])).toHaveLength(2)
})

it('removes the learned example when approved queued, failed or uncertain posts are rejected', () => {
  const deviceId = store.insertDevice({ name: 'Fictional Android', system: 'android', serial: 'voice-device-' + a })
  const accountId = store.insertAccount(a, 'voice-account-' + a, 'instagram', deviceId)
  for (const status of ['queued', 'failed', 'needs_check'] as const) {
    let draft = value(store.createDraft([a], { personaId: a, accountId, idempotencyKey: status + a,
      content: { kind: 'photo', payload: { caption: 'fictional caption', media: [{ id: 'fake-image', type: 'image' }] } } }, agent))
    draft = value(store.applyDraftEvent([a], draft.id, draft.revision, 'submit', agent))
    draft = value(store.applyDraftEvent([a], draft.id, draft.revision, 'approve', owner))
    const attemptId = 'voice-attempt-' + draft.id
    if (status !== 'queued') {
      draft = value(store.applyDraftEvent([a], draft.id, draft.revision, 'claim', { role: 'system' }, undefined, { deviceId, attemptId }))
      if (status === 'needs_check') draft = value(store.applyDraftEvent([a], draft.id, draft.revision, 'share', { role: 'system' }, undefined, { attemptId }))
      draft = value(store.applyDraftEvent([a], draft.id, draft.revision, status === 'failed' ? 'fail' : 'needs_check', { role: 'system' }, 'test interruption', { attemptId }))
    }
    expect(store.listVoiceExamples([a]).filter(({ draftId }) => draftId === draft.id)).toHaveLength(1)
    value(store.applyDraftEvent([a], draft.id, draft.revision, 'reject', owner, 'owner rejects this post'))
    expect(store.listVoiceExamples([a]).filter(({ draftId }) => draftId === draft.id)).toEqual([])
  }
})

it('uses model provenance for agent edits of owner drafts and generated owner drafts', () => {
  for (const text of ['owner original', 'agent changed text']) {
    let draft = value(store.createDraft([a], { personaId: a, accountId: null, idempotencyKey: text + a,
      content: { kind: 'comment', payload: { targetPostUrl: 'https://example.com/post', body: 'owner original' } } }, owner))
    expect(draft).toMatchObject({ modelText: '', modelTextSource: 'manual' })
    draft = value(store.updateDraft([a], { personaId: a, draftId: draft.id, revision: draft.revision,
      content: { kind: 'comment', payload: { targetPostUrl: 'https://example.com/post', body: text } } }, agent))
    expect(draft).toMatchObject({ modelText: text, modelTextSource: 'model' })
    draft = value(store.applyDraftEvent([a], draft.id, draft.revision, 'submit', agent))
    value(store.applyDraftEvent([a], draft.id, draft.revision, 'approve', owner))
    expect(store.listVoiceExamples([a]).find(({ draftId }) => draftId === draft.id)).toMatchObject({ source: 'approved', modelText: text })
  }
  const input = { personaId: a, accountId: null, idempotencyKey: 'generated-owner-' + a, modelText: 'model original',
    content: { kind: 'comment', payload: { targetPostUrl: 'https://example.com/post', body: 'owner final text' } } }
  let generated = value(store.createDraft([a], input, owner))
  expect(store.createDraft([a], { ...input, modelText: 'other model text' }, owner)).toMatchObject({ ok: false, code: 'conflict' })
  generated = value(store.applyDraftEvent([a], generated.id, generated.revision, 'submit', owner))
  value(store.applyDraftEvent([a], generated.id, generated.revision, 'approve', owner))
  expect(store.listVoiceExamples([a]).find(({ draftId }) => draftId === generated.id))
    .toMatchObject({ source: 'owner_edit', modelText: 'model original', text: 'owner final text' })
})

it('rolls back withdrawal when removing its learned example fails', () => {
  let draft = value(store.createDraft([a], { personaId: a, accountId: null, idempotencyKey: 'atomic-withdraw-' + a,
    content: { kind: 'comment', payload: { targetPostUrl: 'https://example.com/post', body: 'fictional comment' } } }, agent))
  draft = value(store.applyDraftEvent([a], draft.id, draft.revision, 'submit', agent))
  draft = value(store.applyDraftEvent([a], draft.id, draft.revision, 'approve', owner))
  getDb().exec("CREATE TEMP TRIGGER fail_voice_delete BEFORE DELETE ON voice_examples BEGIN SELECT RAISE(ABORT, 'test failure'); END")
  try {
    expect(() => store.applyDraftEvent([a], draft.id, draft.revision, 'withdraw_approval', owner)).toThrow('test failure')
    expect(store.getDraft([a], draft.id)).toEqual(draft)
    expect(store.listVoiceExamples([a]).filter(({ draftId }) => draftId === draft.id)).toHaveLength(1)
  } finally { getDb().exec('DROP TRIGGER fail_voice_delete') }
})

it('enforces exclusions and anti-copy before and after formatting with one constrained retry', async () => {
  value(store.saveVoiceExample([a], { personaId: a, kind: 'comment', text: 'a complete example sentence to avoid copying' }))
  store.upsertCreatorWritingProfile(a, { ...store.getCreatorWritingProfile(a)!.profile, exclusions: 'sale' })
  for (const bad of ['SALE for everyone', 'a complete example sentence to avoid copying']) {
    vi.mocked(fetch).mockReset().mockResolvedValueOnce(modelReply(bad)).mockImplementation(async () => modelReply('I see another green leaf'))
    expect(value(await store.generateDraftText([a], a, input())).text).toBe('i see another green leaf')
    expect(fetch).toHaveBeenCalledTimes(2)
  }
  vi.mocked(fetch).mockReset().mockImplementation(async () => modelReply('sale'))
  expect((await store.generateDraftText([a], a, input())).ok).toBe(false)
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('fails closed with a clear error when disabled, public, unreachable or malformed', async () => {
  for (const endpoint of ['', 'https://example.com/model']) {
    vi.stubEnv('EDITORIAL_VISION_URL', endpoint)
    expect(await store.generateDraftText([a], a, input())).toMatchObject({ ok: false, error: expect.stringContaining('indisponível') })
  }
  expect(fetch).not.toHaveBeenCalled()
  vi.stubEnv('EDITORIAL_VISION_URL', 'http://127.0.0.1:11434')
  for (const response of [new Response('', { status: 503 }), new Response('{}')]) {
    vi.mocked(fetch).mockResolvedValueOnce(response)
    expect(await store.generateDraftText([a], a, input())).toMatchObject({ ok: false, error: expect.stringContaining('indisponível') })
  }
  vi.mocked(fetch).mockRejectedValueOnce(new Error('offline'))
  expect((await store.generateDraftText([a], a, input())).ok).toBe(false)
})

it('validates owner actions and returns labelled model output without creating a draft', async () => {
  const before = store.listDrafts([a]).length
  expect(value(await actions.generateDraftAction({ personaId: a, request: input() }))).toMatchObject({ isModelOutput: true, personaId: a })
  expect(store.listDrafts([a])).toHaveLength(before)
  expect((await store.generateDraftText([a], a, { kind: 'photo', context: { mediaNotes: 'A fictional flower' } })).ok).toBe(true)
  expect((await store.generateDraftText([a], a, { kind: 'comment', context: { postCaption: '', visibleComments: ['Green'] } })).ok).toBe(true)
  expect((await actions.saveVoiceExampleAction({ personaId: a, kind: 'caption', text: '' })).ok).toBe(false)
  const row = value(await actions.saveVoiceExampleAction({ personaId: a, kind: 'caption', text: 'fictional owner example' }))
  expect((await actions.deleteVoiceExampleAction({ personaId: b, id: row.id })).ok).toBe(false)
  expect((await actions.deleteVoiceExampleAction({ personaId: a, id: row.id })).ok).toBe(true)
})
