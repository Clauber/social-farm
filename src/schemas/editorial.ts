import { z } from 'zod'
import { idSchema } from '@/schemas/id'

export const saveEditorialBookmarkSchema = z.object({
  referenceUrl: z.string().trim().max(2048, 'Use uma URL de até 2.048 caracteres.').refine((value) => {
    const url = URL.parse(value)
    return url?.protocol === 'http:' || url?.protocol === 'https:'
  }, 'Informe uma URL HTTP ou HTTPS.'),
  caption: z.string().trim().max(5000, 'Use uma legenda de até 5.000 caracteres.').default(''),
  imageNotes: z.string().trim().max(1000, 'Use notas de até 1.000 caracteres.').default(''),
  image: z.file().nullish(),
})

export const analyzeEditorialSchema = z.object({ bookmarkId: idSchema })

export const draftEditorialSchema = analyzeEditorialSchema.extend({
  angle: z.string().trim().max(300, 'Use um foco de até 300 caracteres.').default(''),
})

export type SaveEditorialBookmarkInput = z.input<typeof saveEditorialBookmarkSchema>
export type DraftEditorialInput = z.input<typeof draftEditorialSchema>
