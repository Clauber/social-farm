import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Draft, DraftContent } from '@/lib/drafts'
import type { Result } from '@/lib/result'

const dir = mkdtempSync(path.join(tmpdir(), 'ugc-agent-editorial-'))
vi.stubEnv('UGC_DATA_DIR', dir)
const store = await import('@/server/store')
const { getDb } = await import('@/server/db')
const { app } = await import('@/server/app')
const { agentEditorial } = await import('@/server/agent-editorial')
const { resolveDraftMedia, saveDraftMedia, DRAFT_IMAGE_MAX_BYTES, DRAFT_VIDEO_MAX_BYTES } = await import('@/server/draft-media')
const { mediaDir } = await import('@/server/paths')
const value = <T>(result: Result<T>): T => {
  if (!result.ok) throw new Error(result.error)
  return result.value
}
const a = store.insertPersona('persona-a@example.com', '')
const b = store.insertPersona('persona-b@example.com', '')
const accountA = store.insertAccount(a, 'persona-a@example.com', 'instagram')
const accountB = store.insertAccount(b, 'persona-b@example.com', 'instagram')
const scope = { agentId: 'vee-test', personaIds: [a], accountIds: [accountA] }
const comment: DraftContent = { kind: 'comment', payload: { targetPostUrl: 'https://example.com/post/1', body: 'A draft' } }
let key = 0
const createInput = (extra = {}) => ({ personaId: a, accountId: accountA, content: comment, idempotencyKey: `key-${++key}`, ...extra })
// Synthetic agents reach the workflow in-process, with a scope the test trusts. agent-caller.test.ts covers the signed HTTP route.
const call = (operation: string, input: unknown, providedScope = scope): Promise<Result<unknown>> => agentEditorial(providedScope, operation, input)
const create = async (extra = {}) => value(await call('create', createInput(extra))) as { draft: Draft }
const png = Buffer.alloc(33)
png.write('\x89PNG\r\n\x1a\n', 0, 'binary')
png.writeUInt32BE(13, 8)
png.write('IHDR', 12)
png.writeUInt32BE(10, 16)
png.writeUInt32BE(20, 20)
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 8, 8, 0, 10, 0, 20, 0])
const webp = Buffer.alloc(30)
webp.write('RIFF', 0)
webp.writeUInt32LE(22, 4)
webp.write('WEBPVP8X', 8)
webp.writeUInt32LE(10, 16)
const video = (brand: string) => {
  const bytes = Buffer.alloc(24)
  bytes.writeUInt32BE(24, 0)
  bytes.write('ftyp', 4)
  bytes.write(brand, 8)
  return bytes
}
const upload = (personaId = a, providedScope = scope) => call('upload', { personaId, mimeType: 'image/png', base64: png.toString('base64') }, providedScope)
let foreign: Draft
beforeAll(() => {
  foreign = value(store.createDraft([b], createInput({ personaId: b, accountId: accountB }), { role: 'owner' }))
})
afterAll(() => {
  getDb().close()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

describe('scoped editorial workflow', () => {
  it('creates idempotently, edits by revision, submits, reads events and withdraws as the agent', async () => {
    const input = createInput()
    const first = value(await call('create', input)) as { draft: Draft }
    expect(value(await call('create', input))).toEqual(first)
    const command = { personaId: a, draftId: first.draft.id, revision: first.draft.revision }
    expect(await call('create', { ...input, content: { ...comment, payload: { ...comment.payload, body: 'Different' } } })).toMatchObject({ ok: false, code: 'conflict' })
    const edited = value(await call('update', { ...command, content: { ...comment, payload: { ...comment.payload, body: 'Edited' } } })) as { draft: Draft }
    expect(await call('update', { ...command, content: comment })).toMatchObject({ ok: false, code: 'conflict' })
    const submitted = value(await call('submit', { ...command, revision: edited.draft.revision })) as { draft: Draft }
    expect(submitted.draft.status).toBe('in_review')
    const read = value(await call('get', { personaId: a, draftId: first.draft.id })) as { draft: unknown; events: { actor: string; event: string }[] }
    expect(read.draft).toMatchObject({ status: 'in_review', approvedRevision: null, scheduled_at: null, platform_url: null, error: null })
    expect(read.events.map(({ actor, event }) => [actor, event])).toEqual([
      ['agent:vee-test', 'create'], ['agent:vee-test', 'edit'], ['agent:vee-test', 'submit'],
    ])
    expect(value(await call('withdraw', { ...command, revision: submitted.draft.revision }))).toMatchObject({ draft: { status: 'draft' } })
    const list = value(await call('list', { personaId: a, accountId: accountA, kinds: ['comment'], statuses: ['draft'] })) as { drafts: Draft[] }
    expect(list.drafts.some(({ id }) => id === first.draft.id)).toBe(true)
    expect(list.drafts.every(({ personaId, kind, status }) => personaId === a && kind === 'comment' && status === 'draft')).toBe(true)
    expect(value(await call('list', { personaId: a, statuses: ['published'] }))).toEqual({ drafts: [] })
  })

  it('reads only the scoped voice profile, examples and Instagram account identifiers', async () => {
    const own = await create()
    value(store.applyDraftEvent([a], own.draft.id, own.draft.revision, 'submit', { role: 'owner' }))
    value(store.applyDraftEvent([a], own.draft.id, own.draft.revision + 1, 'approve', { role: 'owner' }))
    value(store.applyDraftEvent([b], foreign.id, foreign.revision, 'submit', { role: 'owner' }))
    foreign = value(store.applyDraftEvent([b], foreign.id, foreign.revision + 1, 'approve', { role: 'owner' }))
    const before = 'The original model comment.'
    const after = 'low key leaf'
    let edited = value(store.createDraft([a], createInput({ content: { kind: 'comment',
      payload: { ...comment.payload, body: before } } }), { role: 'agent', id: 'vee-test' }))
    edited = value(store.updateDraft([a], { personaId: a, draftId: edited.id, revision: edited.revision,
      content: { kind: 'comment', payload: { ...comment.payload, body: after } } }, { role: 'owner' }))
    edited = value(store.applyDraftEvent([a], edited.id, edited.revision, 'submit', { role: 'owner' }))
    value(store.applyDraftEvent([a], edited.id, edited.revision, 'approve', { role: 'owner' }))
    for (let i = 0; i < 10; i++) value(store.saveVoiceExample([a], { personaId: a, kind: 'comment', text: 'manual-' + i }))
    value(store.saveVoiceExample([a], { personaId: a, kind: 'caption', text: 'a caption cue' }))
    value(store.saveVoiceExample([a], { personaId: a, kind: 'reply', text: 'a reply cue' }))
    value(store.saveVoiceExample([b], { personaId: b, kind: 'comment', text: 'foreign comment cue' }))
    const profile = value(await call('voice', { personaId: a })) as {
      profile: { language: string }
      examples: Record<'caption' | 'comment' | 'reply', { source: string; text: string; before?: string; after?: string }[]>
      accounts: unknown[]
    }
    expect(profile.profile.language).toBe('pt')
    store.upsertCreatorWritingProfile(a, { ...store.getCreatorWritingProfile(a)!.profile, language: 'en' })
    expect(value(await call('voice', { personaId: a }))).toMatchObject({ profile: { language: 'en' }, examples: profile.examples })
    expect(profile.examples.caption).toEqual([{ source: 'manual', text: 'a caption cue' }])
    expect(profile.examples.reply).toEqual([{ source: 'manual', text: 'a reply cue' }])
    expect(profile.examples.comment).toEqual([
      { source: 'owner_edit', text: after, before, after },
      { source: 'approved', text: 'A draft' },
      ...[9, 8, 7, 6, 5, 4].map((i) => ({ source: 'manual', text: 'manual-' + i })),
    ])
    expect(JSON.stringify(profile)).not.toContain('foreign comment cue')
    expect(profile.accounts).toEqual([{ id: accountA, platform: 'instagram', handle: 'persona-a@example.com' }])
    expect(JSON.stringify(profile)).not.toMatch(/persona-b|deviceId|serial|password|token|secret|process\.env/)
  })

  it('reads approved replies for manual copying and refuses schedules', async () => {
    const content: DraftContent = { kind: 'reply', payload: { ownPostUrl: 'https://example.com/own-post', commentAuthor: 'reader@example.com', commentText: 'Hello', body: 'Reply' } }
    const { draft } = await create({ content })
    const command = { personaId: a, draftId: draft.id, revision: draft.revision }
    expect(await call('create', createInput({ content: { ...content, payload: { ...content.payload, scheduledAt: 123 } } }))).toMatchObject({ ok: false, code: 'validation' })
    expect(await call('update', { ...command, content, scheduledAt: 123 })).toMatchObject({ ok: false, code: 'validation' })
    expect(await call('submit', { ...command, event: 'approve' })).toMatchObject({ ok: false, code: 'validation' })
    const review = value(store.applyDraftEvent([a], draft.id, draft.revision, 'submit', { role: 'owner' }))
    const scheduledAt = Math.floor(Date.now() / 1000) + 3600
    expect(store.applyDraftEvent([a], draft.id, review.revision, 'approve', { role: 'owner' }, undefined, { scheduledAt }))
      .toMatchObject({ ok: false, code: 'validation' })
    value(store.applyDraftEvent([a], draft.id, review.revision, 'approve', { role: 'owner' }))
    expect(value(await call('get', { personaId: a, draftId: draft.id }))).toMatchObject({ draft: { status: 'ready_for_owner', approvedRevision: review.revision, scheduled_at: null, payload: content.payload } })
    expect(await call('update', { ...command, revision: review.revision + 1, content })).toMatchObject({ ok: false, code: 'invalid_transition' })
  })

  it('reads the current owner approval and publishing fields', async () => {
    const { draft } = await create()
    getDb().prepare('UPDATE drafts SET status = ?, scheduled_at = ?, platform_url = ?, error = ? WHERE id = ?')
      .run('needs_check', 123, 'https://example.com/published', 'Owner check required', draft.id)
    expect(value(await call('get', { personaId: a, draftId: draft.id }))).toMatchObject({ draft: {
      status: 'needs_check', scheduled_at: 123, platform_url: 'https://example.com/published', error: 'Owner check required',
    } })
  })
})

describe('editorial refusals', () => {
  it.each(['list', 'get', 'create', 'update', 'submit', 'withdraw', 'voice', 'upload'])('%s gives the same response for foreign and missing personas', async (operation) => {
    const make = (personaId: number) => {
      const command = { personaId, draftId: foreign.id, revision: foreign.revision }
      switch (operation) {
        case 'list': case 'voice': return { personaId }
        case 'get': return { personaId, draftId: foreign.id }
        case 'create': return createInput({ personaId, accountId: accountB })
        case 'update': return { ...command, content: comment }
        case 'upload': return { personaId, mimeType: 'image/png', base64: png.toString('base64') }
        default: return command
      }
    }
    const denied = await call(operation, make(b))
    expect(denied).toEqual(await call(operation, make(999999)))
    expect(denied).toMatchObject({ ok: false, code: 'not_found' })
  })

  it.each(['get', 'update', 'submit', 'withdraw'])('%s does not disclose foreign draft IDs', async (operation) => {
    const input = { personaId: a, draftId: foreign.id, ...(operation === 'get' ? {} : { revision: 1 }), ...(operation === 'update' ? { content: comment } : {}) }
    expect(await call(operation, input)).toEqual(await call(operation, { ...input, draftId: 999999 }))
    expect(await call(operation, input)).toMatchObject({ ok: false, code: 'not_found' })
  })

  it.each(['create', 'list'])('%s does not disclose unrelated account IDs', async (operation) => {
    const input = operation === 'create' ? createInput() : { personaId: a }
    const denied = await call(operation, { ...input, accountId: accountB })
    expect(denied).toEqual(await call(operation, { ...input, accountId: 999999 }))
    expect(denied).toMatchObject({ ok: false, code: 'not_found' })
  })

  it('requires create keys, update revisions and a nonempty explicit scope', async () => {
    const { idempotencyKey: _, ...input } = createInput()
    expect(await call('create', input)).toMatchObject({ ok: false, code: 'validation' })
    const { draft } = await create()
    expect(await call('update', { personaId: a, draftId: draft.id, content: comment })).toMatchObject({ ok: false, code: 'validation' })
    expect(await call('list', { personaId: a }, { ...scope, personaIds: [] })).toMatchObject({ ok: false, code: 'validation' })
    expect(await call('list', { personaId: a }, { ...scope, accountIds: [] })).toMatchObject({ ok: false, code: 'validation' })
    expect(await call('create', createInput({ actor: { role: 'owner' } }))).toMatchObject({ ok: false, code: 'validation' })
  })

  it.each(['approve', 'reject', 'requeue', 'resolve_published', 'claim', 'queue', 'share', 'published', 'prepare_manual', 'mark_posted', 'withdraw_approval', 'device', 'credentials', 'env'])('has no agent action for %s', async (operation) => {
    expect(await call(operation, {})).toMatchObject({ ok: false, code: 'forbidden' })
  })

  it.each(['approve', 'reject', 'requeue', 'resolve_published', 'claim', 'published', 'withdraw_approval'] as const)('the store also refuses an agent attempting %s', (event) => {
    const draft = value(store.createDraft([a], createInput({ content: { kind: 'photo', payload: {
      caption: 'A fictional caption', media: [{ id: 'fixture-image', type: 'image' }],
    } } }), { role: 'agent', id: 'vee-test' }))
    const status = ({ approve: 'in_review', reject: 'in_review', requeue: 'failed', resolve_published: 'needs_check', claim: 'queued', published: 'publishing', withdraw_approval: 'queued' } as const)[event]
    getDb().prepare('UPDATE drafts SET status = ? WHERE id = ?').run(status, draft.id)
    expect(store.applyDraftEvent([a], draft.id, draft.revision, event, { role: 'agent', id: 'vee-test' })).toMatchObject({ ok: false, code: 'forbidden' })
  })

  it.each(['list', 'get', 'create', 'update', 'submit', 'withdraw', 'voice', 'captures', 'capture', 'upload'])('keeps the HTTP %s route closed without a caller key, whatever identity the body claims', async (operation) => {
    const before = store.listDrafts([a, b])
    const claimed = { agentId: 'vee-test', personaIds: [a, b] }
    for (const headers of [{ 'x-social-farm-agent': 'editorial' }, { 'sec-fetch-site': 'same-origin' }, {}] as Record<string, string>[]) {
      for (const body of [JSON.stringify({ scope: claimed, input: createInput({ personaId: b, accountId: accountB }) }), '{']) {
        const response = await app.request(`http://localhost/api/agent/editorial/${operation}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body })
        expect(response.status).toBe(403)
      }
    }
    expect((await app.request(`http://localhost/api/agent/editorial/${operation}`)).status).toBe(403)
    expect(store.listDrafts([a, b])).toEqual(before)
  })
})

describe('two agents granted different accounts of one persona', () => {
  const secondAccount = store.insertAccount(a, 'persona-a-second@example.com', 'instagram')
  const granted = { agentId: 'vee-granted', personaIds: [a], accountIds: [accountA] }
  const other = { agentId: 'vee-other', personaIds: [a], accountIds: [secondAccount] }
  const owner = { role: 'owner' } as const
  const bodyOf = (body: string): DraftContent => ({ kind: 'comment', payload: { ...comment.payload, body } })
  const approve = (draft: Draft) => {
    const review = value(store.applyDraftEvent([a], draft.id, draft.revision, 'submit', owner))
    return value(store.applyDraftEvent([a], draft.id, review.revision, 'approve', owner))
  }
  const voiceText = async (providedScope: typeof scope) => JSON.stringify((value(await call('voice', { personaId: a }, providedScope)) as { examples: unknown }).examples)
  const missing = async (operation: string, providedScope: typeof scope) =>
    call(operation, { personaId: a, draftId: 999999, ...(operation === 'get' ? {} : { revision: 1 }), ...(operation === 'update' ? { content: comment } : {}) }, providedScope)

  it("learns voice only from drafts on the caller's accounts", async () => {
    const write = async (providedScope: typeof scope, accountId: number, body: string) => {
      let { draft } = value(await call('create', createInput({ accountId, content: bodyOf(body + ' first') }), providedScope)) as { draft: Draft }
      ;({ draft } = value(await call('update', { personaId: a, draftId: draft.id, revision: draft.revision, content: bodyOf(body) }, providedScope)) as { draft: Draft })
      ;({ draft } = value(await call('submit', { personaId: a, draftId: draft.id, revision: draft.revision }, providedScope)) as { draft: Draft })
      ;({ draft } = value(await call('withdraw', { personaId: a, draftId: draft.id, revision: draft.revision }, providedScope)) as { draft: Draft })
      return approve(draft)
    }
    const grantedDraft = await write(granted, accountA, 'granted-account cue')
    await write(other, secondAccount, 'second-account cue')
    approve(value(store.createDraft([a], createInput({ accountId: null, content: bodyOf('accountless cue') }), owner)))
    value(store.saveVoiceExample([a], { personaId: a, kind: 'caption', text: 'persona-wide cue' }))
    const learned = store.listVoiceExamples([a])

    for (const operation of ['update', 'submit', 'withdraw']) {
      const input = { personaId: a, draftId: grantedDraft.id, revision: grantedDraft.revision, ...(operation === 'update' ? { content: bodyOf('crossed') } : {}) }
      expect(await call(operation, input, other), operation).toEqual(await missing(operation, other))
    }
    expect(store.getDraft([a], grantedDraft.id)).toEqual(grantedDraft)
    expect(store.listVoiceExamples([a])).toEqual(learned)

    const grantedVoice = await voiceText(granted)
    expect(grantedVoice).toContain('granted-account cue')
    expect(grantedVoice).toContain('persona-wide cue')
    expect(grantedVoice).not.toMatch(/second-account cue|accountless cue/)
    const otherVoice = await voiceText(other)
    expect(otherVoice).toContain('second-account cue')
    expect(otherVoice).toContain('persona-wide cue')
    expect(otherVoice).not.toMatch(/granted-account cue|accountless cue|low key leaf/)
  })

  it('keeps accountless comments from every scoped agent', async () => {
    const loose = value(store.createDraft([a], createInput({ accountId: null, content: bodyOf('owner accountless') }), owner))
    for (const providedScope of [granted, other]) {
      const drafts = (value(await call('list', { personaId: a }, providedScope)) as { drafts: Draft[] }).drafts
      expect(drafts.map(({ id }) => id)).not.toContain(loose.id)
      expect(drafts.every(({ accountId }) => providedScope.accountIds.includes(accountId!))).toBe(true)
      for (const operation of ['get', 'update', 'submit', 'withdraw']) {
        const input = { personaId: a, draftId: loose.id, ...(operation === 'get' ? {} : { revision: loose.revision }), ...(operation === 'update' ? { content: bodyOf('taken over') } : {}) }
        expect(await call(operation, input, providedScope), `${providedScope.agentId} ${operation}`).toEqual(await missing(operation, providedScope))
      }
      const before = store.listDrafts([a])
      const denied = await call('create', createInput({ accountId: null }), providedScope)
      expect(denied).toEqual(await call('create', createInput({ accountId: 999999 }), providedScope))
      expect(denied).toMatchObject({ ok: false, code: 'not_found' })
      expect(store.listDrafts([a])).toEqual(before)
    }
    expect(store.getDraft([a], loose.id)).toEqual(loose)
  })
})

describe('persona-bound draft media', () => {
  it('shares byte validation and saving with owner uploads', async () => {
    const media = value(await saveDraftMedia(a, new Uint8Array(png), 'image/png'))
    expect(readFileSync(resolveDraftMedia(a, media.id, media.type)!)).toEqual(png)
    expect(await saveDraftMedia(a, png, 'application/pdf')).toMatchObject({ ok: false, code: 'validation' })
    expect(await saveDraftMedia(-1, png, 'image/png')).toMatchObject({ ok: false, code: 'validation' })
  })
  it.each([
    ['image/png', png, 'image'], ['image/jpeg', jpeg, 'image'], ['image/webp', webp, 'image'],
    ['video/mp4', video('isom'), 'video'], ['video/quicktime', video('qt  '), 'video'],
  ] as const)('uploads %s and makes its ID usable by the persona', async (mimeType, bytes, type) => {
    const media = value(await call('upload', { personaId: a, mimeType, base64: bytes.toString('base64') })) as { id: string }
    const file = resolveDraftMedia(a, media.id, type)!
    expect(file.startsWith(path.join(mediaDir, 'drafts', String(a)))).toBe(true)
    expect(readFileSync(file)).toEqual(bytes)
    expect(resolveDraftMedia(b, media.id, type)).toBeNull()
    expect(value(await call('create', createInput({ content: { kind: type === 'image' ? 'photo' : 'reel', payload: { caption: 'Uploaded', media: [{ id: media.id, type }] } } })))).toMatchObject({ draft: { status: 'draft' } })
  })

  it('refuses foreign or missing media on create, update, submit and in the store', async () => {
    const media = value(await upload(b, { ...scope, personaIds: [b], accountIds: [accountB] })) as { id: string }
    const photo = (id: string): DraftContent => ({ kind: 'photo', payload: { caption: 'Media', media: [{ id, type: 'image' }] } })
    const absent = `drafts/${a}/00000000-0000-0000-0000-000000000000.png`
    const denied = await call('create', createInput({ content: photo(media.id) }))
    expect(denied).toMatchObject({ ok: false, code: 'not_found' })
    expect(denied).toEqual(await call('create', createInput({ content: photo(absent) })))
    expect(store.createDraft([a], createInput({ content: photo(media.id) }), { role: 'owner' })).toMatchObject({ ok: false, code: 'not_found' })
    const own = value(await upload()) as { id: string }
    const { draft } = await create({ content: photo(own.id) })
    const command = { personaId: a, draftId: draft.id, revision: draft.revision }
    expect(await call('update', { ...command, content: photo(media.id) })).toEqual(denied)
    expect(store.updateDraft([a], { ...command, content: photo(media.id) }, { role: 'agent', id: 'vee-test' })).toMatchObject({ ok: false, code: 'not_found' })
    getDb().prepare('UPDATE drafts SET payload = ? WHERE id = ?').run(JSON.stringify(photo(media.id).payload), draft.id)
    expect(await call('submit', command)).toEqual(denied)
    for (const id of ['../outside.png', '/tmp/outside.png', `drafts/${a}/../outside.png`])
      expect(await call('create', createInput({ content: photo(id) }))).toEqual(denied)
  })

  it('refuses symlink media and media with a different declared type', async () => {
    const media = value(await upload()) as { id: string }
    expect(resolveDraftMedia(a, media.id, 'video')).toBeNull()
    const outside = path.join(dir, 'outside.png')
    writeFileSync(outside, png)
    const file = path.join(mediaDir, media.id)
    rmSync(file)
    symlinkSync(outside, file)
    expect(resolveDraftMedia(a, media.id, 'image')).toBeNull()
  })

  it.each([
    ['image/png', Buffer.from('not an image').toString('base64')],
    ['image/jpeg', png.toString('base64')], ['video/mp4', video('qt  ').toString('base64')],
    ['video/quicktime', video('isom').toString('base64')], ['video/mp4', video('isom').subarray(0, 12).toString('base64')],
    ['image/png', '!!!!'], ['image/png', ''], ['text/html', png.toString('base64')],
  ])('refuses malformed or mismatched %s media', async (mimeType, base64) => {
    expect(await call('upload', { personaId: a, mimeType, base64 })).toMatchObject({ ok: false, code: 'validation' })
  })

  it.each([['image/png', DRAFT_IMAGE_MAX_BYTES], ['video/mp4', DRAFT_VIDEO_MAX_BYTES]])('caps %s uploads before storage', async (mimeType, cap) => {
    expect(await call('upload', { personaId: a, mimeType, base64: Buffer.alloc(Number(cap) + 1).toString('base64') })).toMatchObject({ ok: false, code: 'validation' })
  })
})
