import { z } from 'zod'
import { idSchema } from '@/schemas/id'

export const saveEditorialBookmarkSchema = z.object({
  referenceUrl: z.string('Informe uma URL de referência.').trim().max(2048, 'Use uma URL de até 2.048 caracteres.').refine((value) => {
    try {
      const url = new URL(value)
      return url.protocol === 'http:' || url.protocol === 'https:'
    } catch {
      return false
    }
  }, 'Informe uma URL HTTP ou HTTPS.'),
  caption: z.string('Informe a legenda em texto.').trim().max(5000, 'Use uma legenda de até 5.000 caracteres.').default(''),
  imageNotes: z.string('Informe as notas da imagem em texto.').trim().max(1000, 'Use notas de até 1.000 caracteres.').default(''),
  image: z.file('Escolha um arquivo de imagem.').nullish(),
})

export const analyzeEditorialSchema = z.object({ bookmarkId: idSchema })

export const draftEditorialSchema = analyzeEditorialSchema.extend({
  personaId: idSchema,
  angle: z.string('Informe o foco ou ângulo em texto.').trim().max(300, 'Use um foco de até 300 caracteres.').default(''),
})

export const writingProfilePersonaSchema = z.object({ personaId: idSchema })

export const writingProfileSchema = writingProfilePersonaSchema.extend({
  language: z.enum(['pt', 'en'], 'Escolha português ou inglês.').optional(),
  personaId: z.custom<number>((value) => idSchema.safeParse(value).success, 'Selecione uma criadora válida.'),
  capitalization: z.enum(['sentence', 'lowercase', 'title'], 'Escolha uma capitalização válida.'),
  lowercaseI: z.boolean('Informe se o "i" deve ficar minúsculo.'),
  punctuation: z.enum(['standard', 'minimal', 'expressive'], 'Escolha uma pontuação válida.'),
  sentenceLength: z.enum(['short', 'medium', 'long'], 'Escolha um tamanho de frase válido.'),
  vocabulary: z.string('Informe o vocabulário em texto.').trim().max(1000, 'Use até 1.000 caracteres no vocabulário.'),
  emojiUse: z.enum(['none', 'sparingly', 'frequent'], 'Escolha uma opção válida de uso de emojis.'),
  tone: z.string('Informe o tom de voz em texto.').trim().max(200, 'Use até 200 caracteres no tom de voz.'),
  examples: z.string('Informe os exemplos em texto.').trim().max(3000, 'Use até 3.000 caracteres nos exemplos.'),
  exclusions: z.string('Informe as exclusões em texto.').trim().max(1500, 'Use até 1.500 caracteres nas exclusões.'),
})

export type WritingProfileInput = z.input<typeof writingProfileSchema>
export type SaveEditorialBookmarkInput = z.input<typeof saveEditorialBookmarkSchema>
export type DraftEditorialInput = z.input<typeof draftEditorialSchema>
