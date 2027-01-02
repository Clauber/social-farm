import { type Draft, draftFailure, validateDraftContent } from '@/lib/drafts'
import { success } from '@/lib/result'
import { selectVoiceExamples } from '@/lib/voice'
import { editorialInputs, editorialScopeSchema, type EditorialOperation, type EditorialScope } from '@/schemas/agent-editorial'
import { uploadDraftMedia, validateDraftMedia } from '@/server/draft-media'
import { getPostCapture, listPostCaptures, applyDraftEvent, createDraft, getAccount, getCreatorWritingProfile, getDraft, getPersona, listAccounts, listDraftEvents, listDrafts, listVoiceExamples, updateDraft } from '@/server/store'

const unavailable = () => draftFailure('not_found', 'Recurso não encontrado.')
const describeDraft = (draft: Draft) => ({
  id: draft.id, personaId: draft.personaId, accountId: draft.accountId, kind: draft.kind, payload: draft.payload,
  revision: draft.revision, approvedRevision: draft.approvedRevision, status: draft.status, scheduled_at: draft.scheduledAt, platform_url: draft.platformUrl,
  error: draft.error, createdBy: draft.createdBy, createdAt: draft.createdAt, updatedAt: draft.updatedAt,
})
/** `trustedScope` comes from the signed caller check in `agent-caller.ts`, never from the request body. */
export const agentEditorial = async (trustedScope: EditorialScope, operation: string, body: unknown) => {
  if (!Object.hasOwn(editorialInputs, operation)) return draftFailure('forbidden', 'Ação não permitida.')
  const scope = editorialScopeSchema.safeParse(trustedScope)
  const fields = editorialInputs[operation as EditorialOperation].safeParse(body)
  if (!scope.success || !fields.success) return draftFailure('validation', 'Escopo ou dados inválidos.')
  const input = fields.data
  const { personaId } = input
  // An account must be the persona's Instagram account and listed in the scope. Drafts without one stay with the owner.
  const allowed = (accountId: number | null) => {
    if (accountId === null) return false
    const account = getAccount(accountId)
    return scope.data.accountIds.includes(accountId) && account?.personaId === personaId && account.platform === 'instagram'
  }
  // A persona that owns none of the scope's accounts is out of scope for every operation, uploads included.
  if (!scope.data.personaIds.includes(personaId) || !getPersona(personaId) || !scope.data.accountIds.some(allowed)) return unavailable()
  if ('accountId' in input && (typeof input.accountId === 'number' || input.accountId === null) && !allowed(input.accountId)) return unavailable()
  if ('draftId' in input && typeof input.draftId === 'number') {
    const draft = getDraft([personaId], input.draftId)
    if (!draft || !allowed(draft.accountId)) return unavailable()
  }
  const actor = { role: 'agent' as const, id: scope.data.agentId }
  switch (operation) {
    case 'list': {
      const { accountId, kinds, statuses } = editorialInputs.list.parse(input)
      return success({ drafts: listDrafts([personaId], { kinds, statuses })
        .filter((draft) => allowed(draft.accountId) && (accountId === undefined || draft.accountId === accountId)).map(describeDraft) })
    }
    case 'get': {
      const { draftId } = editorialInputs.get.parse(input)
      return success({ draft: describeDraft(getDraft([personaId], draftId)!), events: listDraftEvents([personaId], draftId) })
    }
    case 'create':
    case 'update': {
      const content = validateDraftContent('content' in input ? input.content : undefined)
      if (!content.ok) return content
      const media = validateDraftMedia(personaId, content.value, true)
      if (!media.ok) return unavailable()
      const result = operation === 'create' ? createDraft([personaId], input, actor) : updateDraft([personaId], input, actor)
      return result.ok ? success({ draft: describeDraft(result.value) }) : result.code === 'not_found' ? unavailable() : result
    }
    case 'submit':
    case 'withdraw': {
      const { draftId, revision, note } = editorialInputs.submit.parse(input)
      const draft = getDraft([personaId], draftId)!
      if (!validateDraftMedia(personaId, draft, true).ok) return unavailable()
      const result = applyDraftEvent([personaId], draftId, revision, operation, actor, note)
      return result.ok ? success({ draft: describeDraft(result.value) }) : result
    }
    case 'captures': {
      const { accountId } = editorialInputs.captures.parse(input)
      return success({ captures: listPostCaptures([personaId], accountId).filter((capture) => allowed(capture.accountId)) })
    }
    case 'capture': {
      const { captureId } = editorialInputs.capture.parse(input)
      const capture = getPostCapture([personaId], captureId)
      return capture && allowed(capture.accountId) ? success({ capture }) : unavailable()
    }
    case 'voice': {
      const profile = getCreatorWritingProfile(personaId)!
      const examples = { personaId, rows: listVoiceExamples([personaId], scope.data.accountIds.filter(allowed)) }
      return success({ persona_id: personaId, persona_name: profile.personaName, profile: { ...profile.profile, language: profile.profile.language ?? 'pt' },
        examples: {
          caption: selectVoiceExamples(profile, examples, 'caption'),
          comment: selectVoiceExamples(profile, examples, 'comment'),
          reply: selectVoiceExamples(profile, examples, 'reply'),
        },
        accounts: listAccounts().filter(({ id }) => allowed(id))
          .map(({ id, platform, handle }) => ({ id, platform, handle })),
      })
    }
    case 'upload': {
      const { mimeType, base64 } = editorialInputs.upload.parse(input)
      return uploadDraftMedia(personaId, mimeType, base64)
    }
  }
  return draftFailure('forbidden', 'Ação não permitida.')
}
