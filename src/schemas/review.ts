import { z } from 'zod'
import { createDraftSchema, draftCommandSchema, draftContentSchema, editDraftSchema } from '@/schemas/drafts'

export const reviewEditSchema = editDraftSchema.extend({ content: draftContentSchema })

export const reviewCreateSchema = createDraftSchema.extend({
  content: draftContentSchema,
  generationContext: z.string('Informe o contexto em texto.').max(6000, 'Use até 6.000 caracteres no contexto.'),
})
export type ReviewCreateInput = z.input<typeof reviewCreateSchema>
export const reviewNoteSchema = draftCommandSchema.extend({ note: z.string('Informe uma observação.').trim().min(1, 'Informe uma observação.') })

export const saveOwnerDraftMediaSchema = z.strictObject({
  personaId: createDraftSchema.shape.personaId,
  file: z.file('Envie um arquivo de mídia.').mime(['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime'], 'Use JPG, PNG, WebP, MP4 ou MOV.')
    .max(40 * 1024 * 1024, 'Envie um vídeo de até 40 MiB.')
    .refine((file) => !file.type.startsWith('image/') || file.size <= 10 * 1024 * 1024, 'Envie uma imagem de até 10 MiB.'),
})
export type SaveOwnerDraftMediaInput = z.input<typeof saveOwnerDraftMediaSchema>
