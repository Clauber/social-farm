import type { Failure, Success } from '@/lib/result'
import { success } from '@/lib/result'
import { draftContentSchema } from '@/schemas/drafts'

export const DRAFT_KINDS = ['photo', 'carousel', 'reel', 'story', 'comment', 'reply'] as const
export type DraftKind = typeof DRAFT_KINDS[number]
export const DRAFT_STATUSES = [
  'draft', 'in_review', 'rejected', 'queued', 'publishing', 'published',
  'failed', 'needs_check', 'ready_for_owner', 'posted_by_owner',
] as const
export type DraftStatus = typeof DRAFT_STATUSES[number]
export interface DraftMedia { id: string; type: 'image' | 'video' }
interface PostPayload { caption: string; media: DraftMedia[] }
export type DraftContent =
  | { kind: 'photo'; payload: PostPayload }
  | { kind: 'carousel'; payload: PostPayload }
  | { kind: 'reel'; payload: PostPayload }
  | { kind: 'story'; payload: PostPayload }
  | { kind: 'comment'; payload: { targetPostUrl: string; body: string; captureId?: number } }
  | { kind: 'reply'; payload: { ownPostUrl: string; commentAuthor: string; commentText: string; body: string } }

export type Draft = DraftContent & {
  id: number
  personaId: number
  accountId: number | null
  status: DraftStatus
  modelText: string
  modelTextSource: 'manual' | 'model'
  finalText: string
  revision: number
  approvedRevision: number | null
  idempotencyKey: string
  createdBy: string
  claimedAt: number | null
  attemptId: string | null
  deviceId: number | null
  shareTappedAt: number | null
  platformUrl: string | null
  error: string | null
  scheduledAt: number | null
  createdAt: number
  updatedAt: number
}
export type DraftActor = { role: 'owner' } | { role: 'agent'; id: string } | { role: 'system' }
export type DraftErrorCode = 'validation' | 'unsupported' | 'forbidden' | 'invalid_transition' | 'conflict' | 'not_found'
export type DraftResult<T> = Success<T> | (Failure & { code: DraftErrorCode; reason: string })
export const draftFailure = (code: DraftErrorCode, reason: string): DraftResult<never> =>
  ({ ok: false, code, reason, error: reason })

export const DRAFT_EVENTS = [
  'create', 'edit', 'submit', 'withdraw', 'approve', 'reject', 'request_changes', 'withdraw_approval',
  'claim', 'share', 'published', 'fail', 'needs_check', 'requeue', 'resolve_published', 'mark_posted',
] as const
export type DraftEvent = typeof DRAFT_EVENTS[number]
type Rule = { kinds: readonly DraftKind[]; from: DraftStatus; event: DraftEvent; roles: readonly DraftActor['role'][]; to: DraftStatus }
const deviceKinds = ['photo', 'carousel', 'reel', 'story'] as const
const editors = ['owner', 'agent'] as const

// Editing a review invalidates the submission. Approved content is immutable.
export const DRAFT_TRANSITIONS: readonly Rule[] = [
  { kinds: DRAFT_KINDS, from: 'draft', event: 'create', roles: editors, to: 'draft' },
  { kinds: DRAFT_KINDS, from: 'draft', event: 'edit', roles: editors, to: 'draft' },
  { kinds: DRAFT_KINDS, from: 'in_review', event: 'edit', roles: editors, to: 'draft' },
  { kinds: DRAFT_KINDS, from: 'draft', event: 'submit', roles: editors, to: 'in_review' },
  { kinds: DRAFT_KINDS, from: 'in_review', event: 'withdraw', roles: editors, to: 'draft' },
  { kinds: DRAFT_KINDS, from: 'in_review', event: 'request_changes', roles: ['owner'], to: 'draft' },
  { kinds: DRAFT_KINDS, from: 'in_review', event: 'reject', roles: ['owner'], to: 'rejected' },
  { kinds: deviceKinds, from: 'in_review', event: 'approve', roles: ['owner'], to: 'queued' },
  { kinds: ['comment', 'reply'], from: 'in_review', event: 'approve', roles: ['owner'], to: 'ready_for_owner' },
  { kinds: deviceKinds, from: 'queued', event: 'withdraw_approval', roles: ['owner'], to: 'in_review' },
  { kinds: deviceKinds, from: 'failed', event: 'withdraw_approval', roles: ['owner'], to: 'in_review' },
  { kinds: ['comment', 'reply'], from: 'ready_for_owner', event: 'withdraw_approval', roles: ['owner'], to: 'in_review' },
  { kinds: deviceKinds, from: 'queued', event: 'reject', roles: ['owner'], to: 'rejected' },
  { kinds: deviceKinds, from: 'failed', event: 'reject', roles: ['owner'], to: 'rejected' },
  { kinds: deviceKinds, from: 'needs_check', event: 'reject', roles: ['owner'], to: 'rejected' },
  { kinds: deviceKinds, from: 'queued', event: 'claim', roles: ['system'], to: 'publishing' },
  { kinds: deviceKinds, from: 'publishing', event: 'share', roles: ['system'], to: 'publishing' },
  { kinds: deviceKinds, from: 'publishing', event: 'published', roles: ['system'], to: 'published' },
  { kinds: deviceKinds, from: 'publishing', event: 'fail', roles: ['system'], to: 'failed' },
  { kinds: deviceKinds, from: 'publishing', event: 'needs_check', roles: ['system'], to: 'needs_check' },
  { kinds: deviceKinds, from: 'failed', event: 'requeue', roles: ['owner'], to: 'queued' },
  { kinds: deviceKinds, from: 'needs_check', event: 'requeue', roles: ['owner'], to: 'queued' },
  { kinds: deviceKinds, from: 'needs_check', event: 'resolve_published', roles: ['owner'], to: 'published' },
  { kinds: ['comment', 'reply'], from: 'ready_for_owner', event: 'mark_posted', roles: ['owner'], to: 'posted_by_owner' },
]

export const transition = <T extends Pick<Draft, 'kind' | 'status' | 'shareTappedAt'>>(
  draft: T, event: DraftEvent, actor: DraftActor,
): DraftResult<Omit<T, 'status'> & { status: DraftStatus }> => {
  if (draft.status === 'publishing' && (event === 'withdraw_approval' || event === 'reject'))
    return draftFailure('invalid_transition', 'O trabalho no aparelho controla o rascunho durante a publicação. Não é possível retirar a aprovação ou rejeitar agora.')
  if ((draft.kind === 'comment' || draft.kind === 'reply') && event === 'claim')
    return draftFailure('unsupported', 'Comentários e respostas devem ser publicados manualmente pelo dono.')
  const rule = DRAFT_TRANSITIONS.find((rule) =>
    rule.kinds.includes(draft.kind) && rule.from === draft.status && rule.event === event)
  if (!rule) return draftFailure('invalid_transition', 'Essa ação não é permitida no estado atual do rascunho.')
  if (!rule.roles.includes(actor.role)) return draftFailure('forbidden', 'Esse ator não pode executar essa ação.')
  if (event === 'fail' && draft.shareTappedAt != null)
    return draftFailure('invalid_transition', 'O compartilhamento pode ter ocorrido. O dono precisa conferir.')
  return success({ ...draft, status: rule.to })
}

export const recoverDraft = <T extends Pick<Draft, 'kind' | 'status' | 'shareTappedAt'>>(
  draft: T,
): DraftResult<Omit<T, 'status'> & { status: DraftStatus; error: string }> => {
  if (draft.status !== 'publishing') return draftFailure('invalid_transition', 'O rascunho não está em publicação.')
  const shared = draft.shareTappedAt !== null
  const result = transition(draft, shared ? 'needs_check' : 'fail', { role: 'system' })
  if (!result.ok) return result
  return success({ ...result.value, error: shared
    ? 'interrupted after Share, check Instagram'
    : 'interrupted before Share' })
}

export const draftText = (content: DraftContent): string =>
  'body' in content.payload ? content.payload.body : content.payload.caption
export const draftActorName = (actor: DraftActor): string => actor.role === 'agent' ? `agent:${actor.id}` : actor.role

export const validateDraftContent = (input: unknown): DraftResult<DraftContent> => {
  if (input && typeof input === 'object' && 'kind' in input && 'payload' in input) {
    const { kind, payload } = input
    if (payload && typeof payload === 'object') {
      if (kind === 'story' && 'stickers' in payload)
        return draftFailure('unsupported', 'Figurinhas de Story não são suportadas.')
      if (kind === 'carousel' && 'media' in payload && Array.isArray(payload.media)) {
        if (payload.media.length > 10) return draftFailure('unsupported', 'Carrosséis aceitam no máximo 10 itens.')
        if (payload.media.some((item: unknown) => item && typeof item === 'object' && 'type' in item && item.type === 'reel'))
          return draftFailure('unsupported', 'Um Reel não pode ser um item de carrossel.')
      }
    }
  }
  const parsed = draftContentSchema.safeParse(input)
  if (!parsed.success) return draftFailure('validation', parsed.error.issues[0]?.message ?? 'Rascunho inválido.')
  return success(parsed.data)
}

export interface VoiceExample {
  draftId?: number | null
  modelText?: string | null
  id: number
  personaId: number
  kind: DraftKind
  text: string
  source: 'manual' | 'approved' | 'owner_edit'
  createdAt: number
}
