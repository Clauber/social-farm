import { describe, expect, it } from 'vitest'
import {
  type DraftActor, type DraftEvent, type DraftKind, type DraftStatus,
  DRAFT_KINDS, DRAFT_STATUSES, recoverDraft, transition, validateDraftContent,
} from '@/lib/drafts'

const owner: DraftActor = { role: 'owner' }
const agent: DraftActor = { role: 'agent', id: 'vee-test' }
const system: DraftActor = { role: 'system' }
const image = { id: 'image-1', type: 'image' }
const video = { id: 'video-1', type: 'video' }
const post = (kind: string, media: unknown[]) => ({ kind, payload: { caption: 'Legenda', media } })

describe('draft payloads', () => {
  it.each([
    post('photo', [image]), post('carousel', [image, video]), post('carousel', Array(10).fill(image)),
    post('reel', [video]), post('story', [image]), post('story', [video]),
    { kind: 'comment', payload: { targetPostUrl: 'https://example.com/post/1', body: 'Comentário' } },
    { kind: 'reply', payload: { ownPostUrl: 'https://example.com/own/1', commentAuthor: 'reader@example.com', commentText: 'Comentário visível', body: 'Resposta' } },
  ])('accepts supported $kind content', (content) => {
    expect(validateDraftContent(content)).toEqual({ ok: true, value: content })
  })

  it.each([
    post('photo', []), post('photo', [video]), post('photo', [image, image]),
    post('carousel', [image]), post('carousel', [{ id: '', type: 'image' }, video]),
    post('reel', [image]), post('reel', [video, video]), post('story', []), post('story', [image, video]),
    { kind: 'comment', payload: { targetPostUrl: '', body: 'Oi' } },
    { kind: 'comment', payload: { targetPostUrl: 'javascript:alert(1)', body: 'Oi' } },
    { kind: 'comment', payload: { targetPostUrl: 'https://example.com/post/1', body: '  ' } },
    { kind: 'reply', payload: { ownPostUrl: '', commentAuthor: 'reader@example.com', commentText: 'Comentário visível', body: 'Oi' } },
    { kind: 'reply', payload: { ownPostUrl: 'https://example.com/own/1', commentAuthor: '', commentText: 'Comentário visível', body: 'Oi' } },
    { kind: 'reply', payload: { ownPostUrl: 'https://example.com/own/1', commentAuthor: 'reader@example.com', commentText: 'Comentário visível', body: '' } },
    { kind: 'reply', payload: { ownPostUrl: 'https://example.com/own/1', commentAuthor: 'reader@example.com', commentText: ' ', body: 'Resposta' } },
    { ...post('story', [image]), payload: { caption: '', media: [image], scheduledAt: -1 } },
    { ...post('photo', [image]), payload: { caption: '', media: [image], unrecognized: true } },
    { kind: 'unknown', payload: {} }, null,
  ])('refuses invalid content %#', (content) => {
    expect(validateDraftContent(content)).toMatchObject({ ok: false, code: 'validation', reason: expect.any(String) })
  })

  it.each([
    post('carousel', Array(11).fill(image)),
    post('carousel', [image, { id: 'reel-1', type: 'reel' }]),
    { kind: 'story', payload: { caption: '', media: [image], stickers: [] } },
    { kind: 'comment', payload: { targetPostUrl: 'https://example.com/post/1', body: 'Oi', viaApi: true } },
  ])('returns a typed unsupported reason %#', (content) => {
    expect(validateDraftContent(content)).toMatchObject({ ok: false, code: 'unsupported', reason: expect.any(String) })
  })
})

describe('review and publishing permissions', () => {
  const next = (kind: DraftKind, status: DraftStatus, event: DraftEvent, actor: DraftActor): DraftStatus => {
    const result = transition({ kind, status }, event, actor)
    if (!result.ok) throw new Error(result.error)
    return result.value.status
  }

  it.each(DRAFT_KINDS)('requires review and owner approval for %s', (kind) => {
    expect(next(kind, 'draft', 'submit', agent)).toBe('in_review')
    expect(next(kind, 'in_review', 'approve', owner)).toBe('approved')
    expect(transition({ kind, status: 'in_review' }, 'approve', agent)).toMatchObject({ ok: false, code: 'forbidden' })
    expect(next(kind, 'in_review', 'request_changes', owner)).toBe('draft')
    expect(next(kind, 'in_review', 'reject', owner)).toBe('rejected')
    expect(next(kind, 'in_review', 'withdraw', agent)).toBe('draft')
    expect(next(kind, 'in_review', 'edit', agent)).toBe('draft')
    expect(next(kind, 'in_review', 'edit', owner)).toBe('draft')
    expect(transition({ kind, status: 'approved' }, 'edit', agent)).toMatchObject({ ok: false, code: 'invalid_transition' })
  })

  it.each(['photo', 'carousel', 'reel', 'story', 'reply'] as const)('publishes %s only through a claimed device job', (kind) => {
    expect(next(kind, 'approved', 'queue', system)).toBe('queued')
    expect(next(kind, 'queued', 'claim', system)).toBe('publishing')
    expect(next(kind, 'publishing', 'share', system)).toBe('publishing')
    expect(next(kind, 'publishing', 'published', system)).toBe('published')
    expect(next(kind, 'publishing', 'fail', system)).toBe('failed')
    expect(next(kind, 'publishing', 'needs_check', system)).toBe('needs_check')
    expect(transition({ kind, status: 'draft' }, 'claim', system)).toMatchObject({ ok: false })
    for (const actor of [owner, agent])
      expect(transition({ kind, status: 'queued' }, 'claim', actor)).toMatchObject({ ok: false, code: 'forbidden' })
  })

  it('keeps external comments manual', () => {
    expect(next('comment', 'approved', 'prepare_manual', system)).toBe('ready_for_owner')
    expect(next('comment', 'ready_for_owner', 'mark_posted', owner)).toBe('posted_by_owner')
    expect(transition({ kind: 'comment', status: 'ready_for_owner' }, 'mark_posted', agent)).toMatchObject({ ok: false, code: 'forbidden' })
    expect(transition({ kind: 'comment', status: 'approved' }, 'queue', system)).toMatchObject({ ok: false, code: 'unsupported' })
    expect(transition({ kind: 'comment', status: 'approved' }, 'claim', system)).toMatchObject({ ok: false, code: 'unsupported' })
  })

  it('never lets agents or the system approve, reject, request changes, resolve or requeue', () => {
    for (const kind of DRAFT_KINDS) for (const status of DRAFT_STATUSES)
      for (const event of ['approve', 'reject', 'request_changes', 'mark_posted', 'requeue', 'resolve_published'] as const)
        for (const actor of [agent, system]) expect(transition({ kind, status }, event, actor).ok).toBe(false)
  })

  it('requires owner resolution for failures and uncertain publication', () => {
    expect(next('photo', 'failed', 'requeue', owner)).toBe('queued')
    expect(next('reply', 'needs_check', 'requeue', owner)).toBe('queued')
    expect(next('photo', 'needs_check', 'resolve_published', owner)).toBe('published')
    expect(transition({ kind: 'photo', status: 'publishing', shareTappedAt: 100 }, 'fail', system)).toMatchObject({ ok: false })
    expect(transition({ kind: 'photo', status: 'needs_check' }, 'claim', system)).toMatchObject({ ok: false })
  })

  it.each(['photo', 'carousel', 'reel', 'story', 'reply'] as const)('recovers %s conservatively using the Share marker', (kind) => {
    expect(recoverDraft({ kind, status: 'publishing', shareTappedAt: null })).toMatchObject({
      ok: true, value: { status: 'failed', error: 'Publicação interrompida antes de compartilhar.' },
    })
    expect(recoverDraft({ kind, status: 'publishing', shareTappedAt: 100 })).toMatchObject({
      ok: true, value: { status: 'needs_check', error: expect.any(String) },
    })
    expect(recoverDraft({ kind, status: 'queued', shareTappedAt: null })).toMatchObject({ ok: false })
  })

  it('preserves input and refuses terminal or cross-kind transitions', () => {
    const draft = { kind: 'photo', status: 'draft' } as const
    expect(transition(draft, 'submit', owner)).toEqual({ ok: true, value: { kind: 'photo', status: 'in_review' } })
    expect(draft.status).toBe('draft')
    for (const status of ['published', 'posted_by_owner', 'failed', 'rejected'] as const)
      expect(transition({ kind: 'photo', status }, 'submit', owner)).toMatchObject({ ok: false })
    expect(transition({ kind: 'photo', status: 'approved' }, 'prepare_manual', system)).toMatchObject({ ok: false })
    expect(transition({ kind: 'comment', status: 'publishing' }, 'published', system)).toMatchObject({ ok: false })
  })
})
