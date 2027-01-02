import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { encodeArguments } from '@/lib/action-body'
import { type Draft, type DraftActor, type DraftContent, type DraftEvent, type DraftResult } from '@/lib/drafts'

const dir = mkdtempSync(path.join(tmpdir(), 'ugc-drafts-'))
vi.stubEnv('UGC_DATA_DIR', dir)
const { MIGRATIONS, SCHEMA, getDb } = await import('@/server/db')
const old = new DatabaseSync(path.join(dir, 'ugc.db'))
old.exec(SCHEMA)
old.exec('PRAGMA foreign_keys = OFF')
for (const [index, sql] of MIGRATIONS.slice(0, 6).entries()) old.exec(`${sql}; PRAGMA user_version = ${index + 1}`)
old.prepare('INSERT INTO personas (id, name, about, created_at) VALUES (?, ?, ?, ?)').run(41, 'previous@example.com', 'Preservar', 123)
old.prepare('INSERT INTO creator_writing_profiles (persona_id, tone, updated_at) VALUES (?, ?, ?)').run(41, 'formal', 123)
const previousVersion = old.prepare('PRAGMA user_version').get()?.user_version
old.close()

const store = await import('@/server/store')
const { app } = await import('@/server/app')
const owner: DraftActor = { role: 'owner' }
const agent: DraftActor = { role: 'agent', id: 'vee-test' }
const system: DraftActor = { role: 'system' }
const photo: DraftContent = { kind: 'photo', payload: { caption: 'Legenda inicial', media: [{ id: 'image-1', type: 'image' }] } }
const comment: DraftContent = { kind: 'comment', payload: { targetPostUrl: 'https://example.com/post/1', body: 'Texto do modelo' } }
const reply: DraftContent = { kind: 'reply', payload: {
  ownPostUrl: 'https://example.com/own/1', commentAuthor: 'reader@example.com', commentText: 'Comentário visível', body: 'Resposta',
} }
const value = <T>(result: DraftResult<T>): T => {
  if (!result.ok) throw new Error(result.error)
  return result.value
}
let personaA: number
let personaB: number
let accountA: number
let accountB: number
let android: number
let key = 0
const create = (content: DraftContent = photo, actor: DraftActor = agent, personaId = personaA, accountId: number | null = accountA): Draft => value(
  store.createDraft([personaId], { personaId, accountId, content, idempotencyKey: `draft-${++key}` }, actor),
)
const act = (draft: Draft, event: DraftEvent, actor: DraftActor = owner, note?: string,
  details?: { deviceId?: number; attemptId?: string; platformUrl?: string; scheduledAt?: number | null }): Draft =>
  value(store.applyDraftEvent([draft.personaId], draft.id, draft.revision, event, actor, note,
    ['share', 'published', 'fail', 'needs_check'].includes(event) ? { attemptId: draft.attemptId ?? undefined, ...details } : details))
const approve = (draft: Draft, scheduledAt?: number | null): Draft => act(act(draft, 'submit', agent), 'approve', owner, undefined, { scheduledAt })
const claim = (draft: Draft): Draft => act(draft, 'claim', system, undefined, {
  deviceId: android, attemptId: `attempt-${draft.id}-${draft.revision}`,
})
const update = (draft: Draft, content: DraftContent, actor: DraftActor = owner) => store.updateDraft([draft.personaId], {
  personaId: draft.personaId, draftId: draft.id, revision: draft.revision, content,
}, actor)
const request = (name: string, input: unknown, headers: Record<string, string> = { 'sec-fetch-site': 'same-origin' }) =>
  app.request('http://localhost/api/acoes/' + name, { method: 'POST', headers, body: encodeArguments([input]) })
const command = (draft: Draft) => ({ personaId: draft.personaId, draftId: draft.id, revision: draft.revision })

beforeAll(() => {
  personaA = store.insertPersona('persona-a@example.com', '')
  personaB = store.insertPersona('persona-b@example.com', '')
  android = store.insertDevice({ name: 'Android de teste', system: 'android', serial: 'test-device' })
  accountA = store.insertAccount(personaA, 'persona-a@example.com', 'instagram', android)
  accountB = store.insertAccount(personaB, 'persona-b@example.com', 'instagram', android)
})
afterAll(() => {
  getDb().close()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true })
})

describe('draft persistence', () => {
  it('migrates a database built from the six previous migrations without losing its persona or writing profile', () => {
    expect(previousVersion).toBe(6)
    expect(getDb().prepare('PRAGMA user_version').get()?.user_version).toBe(MIGRATIONS.length)
    expect(store.getPersona(41)).toMatchObject({ name: 'previous@example.com', about: 'Preservar' })
    expect(getDb().prepare('SELECT created_at FROM personas WHERE id = ?').get(41)?.created_at).toBe(123)
    expect(store.getCreatorWritingProfile(41)).toMatchObject({ profile: { tone: 'formal' }, updatedAt: 123 })
    expect(getDb().prepare('PRAGMA foreign_key_check').all()).toEqual([])
    expect(store.listDrafts([41])).toEqual([])
  })

  it('creates idempotently by creator and key, including retries after editing', () => {
    const input = { personaId: personaA, accountId: accountA, content: photo, idempotencyKey: 'stable-create' }
    const draft = value(store.createDraft([personaA], input, agent))
    expect(value(store.createDraft([personaA], input, agent))).toEqual(draft)
    expect(store.listDraftEvents([personaA], draft.id)).toHaveLength(1)
    const edited = value(update(draft, { ...photo, payload: { ...photo.payload, caption: 'Edição do dono' } }))
    expect(value(store.createDraft([personaA], input, agent))).toEqual(edited)
    expect(store.createDraft([personaA], { ...input, content: comment }, agent)).toMatchObject({ ok: false, code: 'conflict' })
    const otherCreator = value(store.createDraft([personaA], input, { role: 'agent', id: 'second-test' }))
    expect(otherCreator.id).not.toBe(draft.id)
    expect(otherCreator.createdBy).toBe('agent:second-test')
  })

  it('preserves media order and schedules, and rejects mismatched or missing accounts', () => {
    const content: DraftContent = { kind: 'carousel', payload: {
      caption: '', media: [{ id: 'video-2', type: 'video' }, { id: 'image-1', type: 'image' }],
    } }
    const draft = approve(create(content), 4_000_000_000)
    expect(store.getDraft([personaA], draft.id)).toMatchObject({ ...content, scheduledAt: 4_000_000_000 })
    for (const accountId of [accountB, null, 99999])
      expect(store.createDraft([personaA], { personaId: personaA, accountId, content: photo, idempotencyKey: `bad-${accountId}` }, agent))
        .toMatchObject({ ok: false, code: 'validation' })
    expect(create(comment, agent, personaA, null)).toMatchObject({ kind: 'comment', accountId: null })
    const tiktok = store.insertAccount(personaA, 'tiktok@example.com')
    expect(store.createDraft([personaA], { personaId: personaA, accountId: tiktok, content: photo, idempotencyKey: 'tiktok' }, agent))
      .toMatchObject({ ok: false, code: 'validation' })
    expect(() => getDb().prepare('UPDATE drafts SET account_id = ? WHERE id = ?').run(accountB, draft.id)).toThrow(/persona/)
    expect(() => getDb().prepare('UPDATE accounts SET persona_id = ? WHERE id = ?').run(personaB, accountA)).toThrow(/persona/)
  })

  it('returns typed validation and unsupported errors without saving a draft', () => {
    const input = { personaId: personaA, accountId: accountA, idempotencyKey: 'unsupported' }
    const before = store.listDrafts([personaA]).length
    expect(store.createDraft([personaA], { ...input, content: { kind: 'story', payload: { stickers: ['poll'] } } }, agent))
      .toMatchObject({ ok: false, code: 'unsupported' })
    expect(store.createDraft([personaA], { ...input, content: null }, agent)).toMatchObject({ ok: false, code: 'validation' })
    expect(store.createDraft([personaA], { ...input, content: photo }, system)).toMatchObject({ ok: false, code: 'forbidden' })
    expect(store.listDrafts([personaA])).toHaveLength(before)
  })

  it('requires an explicit persona allowlist for every draft, history and example read', () => {
    const a = create()
    const b = create(photo, agent, personaB, accountB)
    expect(store.getDraft([personaA], b.id)).toBeNull()
    expect(store.getDraft([], a.id)).toBeNull()
    expect(store.listDrafts([])).toEqual([])
    expect(store.listDrafts([personaA]).every(({ personaId }) => personaId === personaA)).toBe(true)
    expect(store.listDraftEvents([personaA], b.id)).toEqual([])
    expect(store.listVoiceExamples([])).toEqual([])
    expect(store.createDraft([personaA], { personaId: personaB, accountId: accountB, content: photo, idempotencyKey: 'escaped' }, agent))
      .toMatchObject({ ok: false, code: 'not_found' })
    expect(store.updateDraft([personaA], { ...command(b), content: photo }, agent)).toMatchObject({ ok: false, code: 'not_found' })
    expect(store.applyDraftEvent([personaA], b.id, b.revision, 'submit', agent)).toMatchObject({ ok: false, code: 'not_found' })
  })

  it('detects stale revisions, invalidates review on edit, and freezes approved content', () => {
    const draft = create()
    const review = act(draft, 'submit', agent)
    expect(store.updateDraft([personaA], { ...command(draft), content: photo }, agent)).toMatchObject({ ok: false, code: 'conflict' })
    expect(store.applyDraftEvent([personaA], draft.id, draft.revision, 'approve', owner)).toMatchObject({ ok: false, code: 'conflict' })
    const edited = value(update(review, photo, agent))
    expect(edited).toMatchObject({ status: 'draft', revision: review.revision + 1 })
    expect(store.applyDraftEvent([personaA], edited.id, edited.revision, 'approve', owner)).toMatchObject({ ok: false })
    const approved = approve(edited)
    expect(update(approved, photo, agent)).toMatchObject({ ok: false, code: 'invalid_transition' })
    expect(update(approved, photo, owner)).toMatchObject({ ok: false, code: 'invalid_transition' })
    expect(store.listDraftEvents([personaA], draft.id).map(({ event }) => event)).toEqual(['create', 'submit', 'edit', 'submit', 'approve'])
    expect(update(create(), comment)).toMatchObject({ ok: false, code: 'validation' })
  })

  it('captures owner edits only on approval and only for that persona', () => {
    const aBefore = store.listVoiceExamples([personaA]).length
    const bBefore = store.listVoiceExamples([personaB])
    let draft = create(comment, agent, personaA, null)
    draft = value(update(draft, { ...comment, payload: { ...comment.payload, body: 'Texto final do dono' } }))
    expect(store.listVoiceExamples([personaA])).toHaveLength(aBefore)
    draft = act(draft, 'submit', agent)
    expect(store.applyDraftEvent([personaA], draft.id, draft.revision, 'approve', agent)).toMatchObject({ ok: false, code: 'forbidden' })
    const approved = act(draft, 'approve')
    expect(store.listVoiceExamples([personaA])[0]).toMatchObject({ personaId: personaA, kind: 'comment', text: 'Texto final do dono', source: 'owner_edit' })
    expect(store.listVoiceExamples([personaB])).toEqual(bBefore)
    expect(store.applyDraftEvent([personaA], approved.id, approved.revision, 'approve', owner)).toMatchObject({ ok: false })
    expect(store.listVoiceExamples([personaA])).toHaveLength(aBefore + 1)
    let mediaEdit = value(update(create(), { ...photo, payload: { ...photo.payload, caption: 'Legenda do dono' } }))
    mediaEdit = value(update(mediaEdit, { ...photo, payload: { caption: mediaEdit.finalText, media: [{ id: 'image-2', type: 'image' }] } }, agent))
    approve(mediaEdit)
    expect(store.listVoiceExamples([personaA])[0]).toMatchObject({ text: 'Legenda do dono', source: 'owner_edit' })
    const unchanged = approve(create(comment, agent, personaB, null))
    expect(store.listVoiceExamples([personaB])[0]).toMatchObject({ personaId: personaB, text: unchanged.modelText, source: 'approved' })
  })

  it.each([photo, { kind: 'carousel', payload: { caption: '', media: photo.payload.media.concat(photo.payload.media) } },
    { kind: 'reel', payload: { caption: '', media: [{ id: 'video-1', type: 'video' }] } },
    { kind: 'story', payload: { caption: '', media: photo.payload.media } }, reply, comment] satisfies DraftContent[])(
    'approves $kind directly and binds the reviewed revision and schedule', (content) => {
      const manual = content.kind === 'comment' || content.kind === 'reply'
      for (const scheduledAt of manual ? [undefined, null] : [undefined, null, 4_000_000_000]) {
        const review = act(create(content), 'submit')
        const approved = act(review, 'approve', owner, undefined, { scheduledAt })
        expect(store.getDraft([personaA], approved.id)).toMatchObject({
          status: manual ? 'ready_for_owner' : 'queued',
          approvedRevision: review.revision, scheduledAt: scheduledAt ?? null,
          accountId: review.accountId, payload: review.payload, revision: review.revision + 1,
        })
        expect(approved.payload).not.toHaveProperty('scheduledAt')
        expect(update(approved, content, owner)).toMatchObject({ ok: false, code: 'invalid_transition' })
        expect(store.listDraftEvents([personaA], approved.id).map(({ event }) => event)).toEqual(['create', 'submit', 'approve'])
      }
    },
  )

  it('labels owner-written text as manual, including legacy owner model text and subsequent owner edits', () => {
    for (const legacyModelText of [false, true]) {
      let draft = create(comment, owner, personaA, null)
      if (legacyModelText) {
        getDb().prepare('UPDATE drafts SET model_text = final_text WHERE id = ?').run(draft.id)
        draft = store.getDraft([personaA], draft.id)!
      } else draft = value(update(draft, { ...comment, payload: { ...comment.payload, body: 'Texto manual editado' } }))
      const approved = approve(draft)
      expect(store.listVoiceExamples([personaA])[0]).toMatchObject({ text: approved.finalText, source: 'manual' })
    }
  })

  it('rolls back approval and its event if example insertion fails', () => {
    const review = act(create(), 'submit', agent)
    const history = store.listDraftEvents([personaA], review.id)
    getDb().exec("CREATE TEMP TRIGGER fail_example BEFORE INSERT ON voice_examples BEGIN SELECT RAISE(ABORT, 'test failure'); END")
    try {
      expect(() => act(review, 'approve')).toThrow('test failure')
      expect(store.getDraft([personaA], review.id)).toEqual(review)
      expect(store.listDraftEvents([personaA], review.id)).toEqual(history)
    } finally { getDb().exec('DROP TRIGGER fail_example') }
  })

  it('keeps audit events append-only and removes persona-owned data on deletion', () => {
    const persona = store.insertPersona('temporary@example.com', '')
    const account = store.insertAccount(persona, 'temporary@example.com', 'instagram', android)
    const draft = approve(create(photo, agent, persona, account))
    expect(() => getDb().prepare('UPDATE draft_events SET note = ? WHERE draft_id = ?').run('changed', draft.id)).toThrow(/imutável/)
    expect(() => getDb().prepare('DELETE FROM draft_events WHERE draft_id = ?').run(draft.id)).toThrow(/imutável/)
    store.deletePersona(persona)
    expect(store.getDraft([persona], draft.id)).toBeNull()
    expect(store.listDraftEvents([persona], draft.id)).toEqual([])
    expect(store.listVoiceExamples([persona])).toEqual([])
    expect(getDb().prepare('PRAGMA foreign_key_check').all()).toEqual([])
  })

  it('filters by kind and status and puts reviews first', () => {
    const review = act(create(comment, agent, personaA, null), 'submit', agent)
    create()
    expect(store.listDrafts([personaA])[0]?.status).toBe('in_review')
    expect(store.listDrafts([personaA], { kinds: ['comment'], statuses: ['in_review'] }).map(({ id }) => id)).toContain(review.id)
    expect(store.listDrafts([personaA], { kinds: [] })).toEqual([])
    expect(store.listDrafts([personaA], { statuses: [] })).toEqual([])
    expect(store.listDrafts([personaA], { kinds: ['reply'] }).every(({ kind }) => kind === 'reply')).toBe(true)
  })
})

it.each([comment, reply])('keeps $kind manual, rejects schedules and preserves the copyable payload', (content) => {
  let draft = act(create(content), 'submit', agent)
  expect(store.applyDraftEvent([personaA], draft.id, draft.revision, 'approve', owner, undefined, { scheduledAt: 123 }))
    .toMatchObject({ ok: false, code: 'validation', error: expect.stringContaining('manualmente') })
  draft = act(draft, 'approve', owner)
  expect(store.getDraft([personaA], draft.id)).toMatchObject({ status: 'ready_for_owner', scheduledAt: null, payload: content.payload })
  expect(store.applyDraftEvent([personaA], draft.id, draft.revision, 'claim', system, undefined,
    { deviceId: android, attemptId: 'manual-' + draft.id })).toMatchObject({ ok: false, code: 'unsupported' })
  draft = act(draft, 'withdraw_approval', owner)
  expect(draft.status).toBe('in_review')
  draft = act(draft, 'approve', owner)
  expect(act(draft, 'mark_posted', owner).status).toBe('posted_by_owner')
})

describe('device publication state', () => {
  it('claims a free Android, records Share before publication and requires a permalink', () => {
    let draft = claim(approve(create(photo)))
    expect(draft).toMatchObject({ status: 'publishing', deviceId: android, attemptId: expect.any(String), claimedAt: expect.any(Number), shareTappedAt: null })
    expect(store.applyDraftEvent([personaA], draft.id, draft.revision, 'published', system, undefined, { attemptId: draft.attemptId! })).toMatchObject({ ok: false, code: 'validation' })
    draft = act(draft, 'share', system)
    expect(draft.shareTappedAt).toEqual(expect.any(Number))
    draft = act(draft, 'published', system, undefined, { platformUrl: 'https://example.com/published/1' })
    expect(draft).toMatchObject({ status: 'published', platformUrl: 'https://example.com/published/1', error: null })
  })

  it('refuses early schedules, mismatched devices and a second job on the same device', () => {
    const scheduled = approve(create(), 4_000_000_000)
    expect(store.applyDraftEvent([personaA], scheduled.id, scheduled.revision, 'claim', system, undefined, { deviceId: android, attemptId: 'future' }))
      .toMatchObject({ ok: false, code: 'invalid_transition' })
    const draft = claim(approve(create()))
    const second = approve(create())
    expect(store.applyDraftEvent([personaA], second.id, second.revision, 'claim', system, undefined, { deviceId: android, attemptId: 'busy' }))
      .toMatchObject({ ok: false, code: 'conflict' })
    expect(store.applyDraftEvent([personaA], second.id, second.revision, 'claim', system, undefined, { deviceId: 99999, attemptId: 'wrong-device' }))
      .toMatchObject({ ok: false, code: 'validation' })
    act(draft, 'fail', system, 'Interrompido antes de compartilhar.')
  })

  it.each([false, true])('recovers interrupted publication with Share marker %s and never retries automatically', (shared) => {
    let draft = claim(approve(create()))
    if (shared) draft = act(draft, 'share', system)
    const now = 2_000_000_000
    expect(store.recoverPublishing(now, now + 1)).toEqual([draft.id])
    draft = store.getDraft([personaA], draft.id)!
    expect(draft).toMatchObject({ status: shared ? 'needs_check' : 'failed',
      error: shared ? 'interrupted after Share, check Instagram' : 'interrupted before Share', updatedAt: now })
    const history = store.listDraftEvents([personaA], draft.id)
    expect(history.at(-1)).toMatchObject({ actor: 'system', event: shared ? 'needs_check' : 'fail',
      fromStatus: 'publishing', toStatus: draft.status, note: draft.error, at: now })
    expect(store.recoverPublishing(now + 1)).toEqual([])
    expect(store.getDraft([personaA], draft.id)).toEqual(draft)
    expect(store.listDraftEvents([personaA], draft.id)).toEqual(history)
    expect(store.applyDraftEvent([personaA], draft.id, draft.revision, 'requeue', system)).toMatchObject({ ok: false, code: 'forbidden' })
    if (shared) expect(store.applyDraftEvent([personaA], draft.id, draft.revision, 'claim', system)).toMatchObject({ ok: false })
    if (shared) expect(store.applyDraftEvent([personaA], draft.id, draft.revision, 'requeue', owner)).toMatchObject({ ok: false, code: 'validation' })
    const requeued = act(draft, 'requeue', owner, shared ? 'Conferido no Instagram; não foi publicado.' : undefined)
    expect(requeued).toMatchObject({ status: 'queued', attemptId: null, deviceId: null, claimedAt: null, shareTappedAt: null, error: null })
  })

  it.each(['share', 'published', 'fail', 'needs_check'] as const)('binds %s to the claimed attempt', (event) => {
    const draft = claim(approve(create()))
    const details = { platformUrl: event === 'published' ? 'https://example.com/published/foreign' : undefined }
    const history = store.listDraftEvents([personaA], draft.id)
    for (const attemptId of [undefined, 'foreign-attempt']) {
      expect(store.applyDraftEvent([personaA], draft.id, draft.revision, event, system, 'Motivo',
        { ...details, attemptId })).toMatchObject({ ok: false, code: 'conflict' })
      expect(store.getDraft([personaA], draft.id)).toEqual(draft)
      expect(store.listDraftEvents([personaA], draft.id)).toEqual(history)
    }
    act(draft, 'fail', system, 'Libera o aparelho.')
  })

  it('cannot hide a stored Share marker through caller details', () => {
    const shared = act(claim(approve(create())), 'share', system)
    for (const extra of [{}, { shareTappedAt: null }, { shareTappedAt: undefined }]) {
      expect(store.applyDraftEvent([personaA], shared.id, shared.revision, 'fail', system, 'Falhou',
        { attemptId: shared.attemptId!, ...extra })).toMatchObject({ ok: false, code: 'invalid_transition' })
      expect(store.getDraft([personaA], shared.id)).toEqual(shared)
    }
    act(shared, 'needs_check', system, 'Confira o Instagram.')
  })

  it('recovers every publishing draft in one durable transaction and does nothing twice', () => {
    const beforeShare = claim(approve(create()))
    const otherDevice = store.insertDevice({ name: 'Segundo Android', system: 'android', serial: 'recovery-device' })
    const otherAccount = store.insertAccount(personaA, 'recovery@example.com', 'instagram', otherDevice)
    const queued = approve(create(photo, agent, personaA, otherAccount))
    const afterShare = act(act(queued, 'claim', system, undefined, { deviceId: otherDevice, attemptId: 'recovery-shared' }), 'share', system)
    const now = 2_000_000_000
    const history = [beforeShare, afterShare].map((draft) => store.listDraftEvents([personaA], draft.id))
    getDb().exec("CREATE TEMP TRIGGER fail_recovery BEFORE INSERT ON draft_events WHEN NEW.event = 'needs_check' BEGIN SELECT RAISE(ABORT, 'recovery failure'); END")
    try {
      expect(() => store.recoverPublishing(now, now + 1)).toThrow('recovery failure')
      for (const [index, draft] of [beforeShare, afterShare].entries()) {
        expect(store.getDraft([personaA], draft.id)).toEqual(draft)
        expect(store.listDraftEvents([personaA], draft.id)).toEqual(history[index])
      }
    } finally { getDb().exec('DROP TRIGGER fail_recovery') }
    expect(store.recoverPublishing(now, now + 1)).toEqual([beforeShare.id, afterShare.id])
    const persisted = new DatabaseSync(path.join(dir, 'ugc.db'), { readOnly: true })
    try {
      for (const [draft, status, error] of [
        [beforeShare, 'failed', 'interrupted before Share'],
        [afterShare, 'needs_check', 'interrupted after Share, check Instagram'],
      ] as const) {
        expect(persisted.prepare('SELECT status, error, updated_at FROM drafts WHERE id = ?').get(draft.id))
          .toMatchObject({ status, error, updated_at: now })
        expect(store.listDraftEvents([personaA], draft.id).at(-1)).toMatchObject({
          actor: 'system', event: status === 'failed' ? 'fail' : 'needs_check',
          fromStatus: 'publishing', toStatus: status, note: error, at: now,
        })
      }
    } finally { persisted.close() }
    const recoveredHistory = [beforeShare, afterShare].map((draft) => store.listDraftEvents([personaA], draft.id))
    expect(store.recoverPublishing(now + 1)).toEqual([])
    expect([beforeShare, afterShare].map((draft) => store.listDraftEvents([personaA], draft.id))).toEqual(recoveredHistory)
  })

  it.each(['queued', 'failed', 'ready_for_owner'] as const)('lets the owner withdraw approval from %s and approve a new schedule', (status) => {
    let draft = approve(create(status === 'ready_for_owner' ? comment : photo), status === 'ready_for_owner' ? undefined : 1)
    if (status === 'failed') draft = act(claim(draft), 'fail', system, 'Falhou antes de Share.')
    for (const actor of [agent, system])
      expect(store.applyDraftEvent([personaA], draft.id, draft.revision, 'withdraw_approval', actor))
        .toMatchObject({ ok: false, code: 'forbidden' })
    const withdrawn = act(draft, 'withdraw_approval')
    expect(withdrawn).toMatchObject({ status: 'in_review', approvedRevision: null, scheduledAt: null, attemptId: null, error: null })
    expect(store.applyDraftEvent([personaA], withdrawn.id, withdrawn.revision, 'claim', system, undefined,
      { deviceId: android, attemptId: 'withdrawn' })).toMatchObject({ ok: false, code: status === 'ready_for_owner' ? 'unsupported' : 'invalid_transition' })
    const scheduledAt = status === 'ready_for_owner' ? null : 4_000_000_000
    const rescheduled = act(withdrawn, 'approve', owner, undefined, { scheduledAt })
    expect(rescheduled).toMatchObject({ status: status === 'ready_for_owner' ? 'ready_for_owner' : 'queued',
      approvedRevision: withdrawn.revision, scheduledAt })
  })

  it('allows editing or rejecting after the owner withdraws approval', () => {
    const withdrawn = act(approve(create()), 'withdraw_approval')
    const edited = value(update(withdrawn, { ...photo, payload: { ...photo.payload, caption: 'Nova legenda' } }))
    expect(edited).toMatchObject({ status: 'draft', finalText: 'Nova legenda', approvedRevision: null })
    expect(approve(edited).status).toBe('queued')
    expect(act(act(approve(create()), 'withdraw_approval'), 'reject').status).toBe('rejected')
  })

  it.each(['in_review', 'queued', 'failed', 'needs_check'] as const)('lets only the owner reject from %s', (status) => {
    let draft = act(create(), 'submit')
    if (status !== 'in_review') draft = act(draft, 'approve')
    if (status === 'failed') draft = act(claim(draft), 'fail', system, 'Falhou.')
    if (status === 'needs_check') draft = act(act(claim(draft), 'share', system), 'needs_check', system, 'Confira.')
    for (const actor of [agent, system])
      expect(store.applyDraftEvent([personaA], draft.id, draft.revision, 'reject', actor, 'Não tentar novamente.'))
        .toMatchObject({ ok: false, code: 'forbidden' })
    if (status === 'needs_check')
      for (const note of [undefined, '  '])
        expect(store.applyDraftEvent([personaA], draft.id, draft.revision, 'reject', owner, note))
          .toMatchObject({ ok: false, code: 'validation' })
    const rejected = act(draft, 'reject', owner, 'Não tentar novamente.')
    expect(rejected).toMatchObject({ status: 'rejected', approvedRevision: null, scheduledAt: null,
      attemptId: draft.attemptId, shareTappedAt: draft.shareTappedAt })
    expect(store.listDraftEvents([personaA], draft.id).at(-1)).toMatchObject({ event: 'reject', note: 'Não tentar novamente.' })
  })

  it.each(['withdraw_approval', 'reject'] as const)('refuses %s during publication with an explicit device-job reason', (event) => {
    const draft = claim(approve(create()))
    for (const actor of [owner, agent, system]) {
      expect(store.applyDraftEvent([personaA], draft.id, draft.revision, event, actor)).toMatchObject({
        ok: false, code: 'invalid_transition', reason: expect.stringContaining('aparelho'),
      })
      expect(store.getDraft([personaA], draft.id)).toEqual(draft)
    }
    act(draft, 'fail', system, 'Libera o aparelho.')
  })

  it('never labels a possible Share as definitely failed and lets the owner resolve it', () => {
    const shared = act(claim(approve(create())), 'share', system)
    expect(store.applyDraftEvent([personaA], shared.id, shared.revision, 'fail', system, 'Falhou'))
      .toMatchObject({ ok: false, code: 'invalid_transition' })
    const uncertain = act(shared, 'needs_check', system, 'Resultado desconhecido.')
    expect(store.applyDraftEvent([personaA], uncertain.id, uncertain.revision, 'resolve_published', owner))
      .toMatchObject({ ok: false, code: 'validation' })
    expect(act(uncertain, 'resolve_published', owner, undefined, { platformUrl: 'https://example.com/confirmed/1' }))
      .toMatchObject({ status: 'published', platformUrl: 'https://example.com/confirmed/1', error: null })
  })
})

describe('owner dashboard boundary', () => {
  it('creates, edits, submits, requests changes, approves and marks a manual comment posted', async () => {
    let response = await request('createDraftAction', { personaId: personaA, accountId: null, content: comment, idempotencyKey: 'owner-action' })
    let draft = value(await response.json() as DraftResult<Draft>)
    expect(draft.createdBy).toBe('owner')
    response = await request('editDraftAction', { ...command(draft), content: { ...comment, payload: { ...comment.payload, body: 'Edição' } } })
    draft = value(await response.json() as DraftResult<Draft>)
    draft = value(await (await request('submitDraftAction', command(draft))).json() as DraftResult<Draft>)
    draft = value(await (await request('requestDraftChangesAction', { ...command(draft), note: 'Ajuste' })).json() as DraftResult<Draft>)
    expect(draft.status).toBe('draft')
    draft = value(await (await request('submitDraftAction', command(draft))).json() as DraftResult<Draft>)
    draft = value(await (await request('approveDraftAction', command(draft))).json() as DraftResult<Draft>)
    expect(draft).toMatchObject({ status: 'ready_for_owner', scheduledAt: null })
    draft = value(await (await request('markDraftPostedAction', command(draft))).json() as DraftResult<Draft>)
    expect(draft.status).toBe('posted_by_owner')
    const rejected = act(create(), 'submit', agent)
    expect(await (await request('rejectDraftAction', command(rejected))).json()).toMatchObject({ ok: true, value: { status: 'rejected' } })
  })

  it('approves a schedule and withdraws it through the owner dashboard actions', async () => {
    const review = act(create(), 'submit')
    for (const scheduledAt of [-1, 1.5, 'tomorrow']) {
      expect(await (await request('approveDraftAction', { ...command(review), scheduledAt })).json())
        .toMatchObject({ ok: false, code: 'validation' })
      expect(store.getDraft([personaA], review.id)).toEqual(review)
    }
    const approved = value(await (await request('approveDraftAction', { ...command(review), scheduledAt: 4_000_000_000 })).json() as DraftResult<Draft>)
    expect(approved).toMatchObject({ status: 'queued', approvedRevision: review.revision, scheduledAt: 4_000_000_000 })
    const withdrawn = value(await (await request('withdrawDraftApprovalAction', command(approved))).json() as DraftResult<Draft>)
    expect(withdrawn).toMatchObject({ status: 'in_review', approvedRevision: null, scheduledAt: null })
    expect(await (await request('approveDraftAction', { ...command(withdrawn), scheduledAt: null })).json())
      .toMatchObject({ ok: true, value: { status: 'queued', approvedRevision: withdrawn.revision, scheduledAt: null } })
  })

  it('lets only the owner requeue or confirm an uncertain device publication through dashboard actions', async () => {
    let draft = act(claim(approve(create())), 'share', system)
    draft = act(draft, 'needs_check', system, 'Confira a publicação.')
    expect(await (await request('resolveDraftPublishedAction', { ...command(draft), platformUrl: 'invalid' })).json())
      .toMatchObject({ ok: false, code: 'validation' })
    expect(await (await request('resolveDraftPublishedAction', { ...command(draft), platformUrl: 'https://example.com/owner-confirmed/1' })).json())
      .toMatchObject({ ok: true, value: { status: 'published', error: null } })
    const failed = act(claim(approve(create())), 'fail', system, 'Não compartilhou.')
    expect(await (await request('requeueDraftAction', command(failed))).json())
      .toMatchObject({ ok: true, value: { status: 'queued', attemptId: null } })
    expect((await request('applyDraftEvent', command(failed))).status).toBe(404)
  })

  it('validates input, refuses spoofed actors and foreign origins, and serves the review queue', async () => {
    const draft = create()
    expect((await request('approveDraftAction', command(draft), {})).status).toBe(403)
    expect((await request('approveDraftAction', command(draft), { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect(await (await request('submitDraftAction', { ...command(draft), actor: 'system' })).json()).toMatchObject({ ok: false, code: 'validation' })
    expect(await (await request('submitDraftAction', { ...command(draft), revision: 0 })).json()).toMatchObject({ ok: false, code: 'validation' })
    const response = await app.request('http://localhost/api/telas/revisao')
    expect(response.status).toBe(200)
    const screen = await response.json() as { drafts: Draft[] }
    expect(screen.drafts[0]?.status).toBe('in_review')
    expect(screen.drafts.some(({ id }) => id === draft.id)).toBe(true)
  })
})
