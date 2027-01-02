import { z } from 'zod'
import { DRAFT_KINDS, DRAFT_STATUSES } from '@/lib/drafts'
import { createDraftSchema, draftCommandSchema, editDraftSchema } from '@/schemas/drafts'

const id = z.number().int().positive()
export const editorialScopeSchema = z.strictObject({
  agentId: z.string().min(1).max(100).regex(/^[\w-]+$/),
  personaIds: z.array(id).min(1).max(100),
  accountIds: z.array(id).min(1).max(100),
})
export type EditorialScope = z.infer<typeof editorialScopeSchema>
const persona = z.strictObject({ personaId: id })
export const editorialInputs = {
  list: persona.extend({ accountId: id.optional(), kinds: z.array(z.enum(DRAFT_KINDS)).optional(), statuses: z.array(z.enum(DRAFT_STATUSES)).optional() }),
  get: persona.extend({ draftId: id }),
  create: createDraftSchema,
  update: editDraftSchema,
  submit: draftCommandSchema,
  withdraw: draftCommandSchema,
  voice: persona,
  captures: persona.extend({ accountId: id.optional() }),
  capture: persona.extend({ captureId: id }),
  upload: persona.extend({ mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime']), base64: z.string().min(4).max(56 * 1024 * 1024) }),
}
export type EditorialOperation = keyof typeof editorialInputs
