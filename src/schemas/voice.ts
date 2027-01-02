import { z } from 'zod'
import { idSchema } from '@/schemas/id'

const contextText = z.string('Informe o contexto em texto.').trim().min(1, 'Informe o contexto.').max(6000, 'Use até 6.000 caracteres.')
export const draftRequestSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.enum(['photo', 'carousel', 'reel', 'story']), context: z.object({ brief: contextText.optional(), mediaNotes: contextText.optional() })
    .refine((context) => context.brief || context.mediaNotes, 'Informe uma descrição ou notas da mídia.') }),
  z.object({ kind: z.literal('comment'), context: z.object({ postCaption: z.string().trim().max(6000), visibleComments: z.array(contextText).max(30) })
    .refine((context) => context.postCaption || context.visibleComments.length, 'Informe a legenda ou os comentários visíveis.') }),
  z.object({ kind: z.literal('reply'), context: z.object({ ourPost: z.string().trim().max(6000), comment: contextText }) }),
]).and(z.object({
  seed: z.number().int().min(0).max(2147483647).optional(),
  temperature: z.number().min(0).max(2).optional(),
}))

export const generateDraftSchema = z.object({ personaId: idSchema, request: draftRequestSchema })
export const voiceExampleSchema = z.object({
  personaId: idSchema,
  id: idSchema.optional(),
  kind: z.enum(['caption', 'comment', 'reply'], 'Escolha legenda, comentário ou resposta.'),
  text: z.string('Informe o exemplo.').trim().min(1, 'Informe o exemplo.').max(5000, 'Use até 5.000 caracteres.'),
})
export const deleteVoiceExampleSchema = z.object({ personaId: idSchema, id: idSchema })
export type DraftRequest = z.infer<typeof draftRequestSchema>
export type GenerateDraftInput = z.infer<typeof generateDraftSchema>
export type VoiceExampleInput = z.infer<typeof voiceExampleSchema>
