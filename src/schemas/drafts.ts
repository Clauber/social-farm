import { z } from 'zod'

const id = z.number('Informe um identificador válido.').int('Informe um número inteiro.').positive('Informe um identificador positivo.')

const text = z.string('Informe um texto.').refine((value) => value.trim().length > 0, 'Informe um texto não vazio.')
const media = z.strictObject({
  id: text,
  type: z.enum(['image', 'video'], 'Escolha uma imagem ou um vídeo.'),
}, { error: 'O item de mídia contém campos não suportados.' })
const postUrl = z.url('Informe a URL do post.').refine(
  (value) => /^https?:\/\//i.test(value), 'Informe uma URL HTTP ou HTTPS.',
)
const post = {
  caption: z.string('Informe a legenda.'),
  media: z.array(media, 'Informe os itens de mídia.'),
}
const payload = <S extends z.ZodRawShape>(shape: S) => z.strictObject(shape, { error: 'O conteúdo contém campos não suportados.' })
const variant = <K extends string, S extends z.ZodRawShape>(kind: K, shape: S) =>
  z.strictObject({ kind: z.literal(kind, 'Escolha um tipo de rascunho válido.'), payload: z.strictObject(shape, { error: 'O conteúdo contém campos não suportados.' }) },
    { error: 'O rascunho contém campos não suportados.' })

export const draftContentSchema = z.discriminatedUnion('kind', [
  variant('photo', { ...post, media: post.media.length(1, 'Uma foto precisa de exatamente uma imagem.').refine(
    (items) => items.every(({ type }) => type === 'image'), 'Uma foto precisa de uma imagem.',
  ) }),
  variant('carousel', { ...post, media: post.media.min(2, 'Um carrossel precisa de 2 a 10 itens.') }),
  variant('reel', { ...post, media: post.media.length(1, 'Um Reel precisa de exatamente um vídeo.').refine(
    (items) => items.every(({ type }) => type === 'video'), 'Um Reel precisa de um vídeo.',
  ) }),
  variant('story', { ...post, media: post.media.length(1, 'Um Story precisa de exatamente um item.') }),
  variant('comment', { targetPostUrl: postUrl, body: text, captureId: id.optional() }),
  variant('reply', { ownPostUrl: postUrl, commentAuthor: text, commentText: text, body: text }),
], { error: 'Escolha um tipo de rascunho válido.' })

export const createDraftSchema = payload({
  personaId: id,
  accountId: id.nullable(),
  content: z.unknown(),
  idempotencyKey: text,
  modelText: text.max(5000, 'Use até 5.000 caracteres no texto do modelo.').optional(),
})
export const draftCommandSchema = payload({
  personaId: id,
  draftId: id,
  revision: z.number('Informe a revisão.').int('Informe uma revisão inteira.').positive('Informe uma revisão positiva.'),
  note: z.string('Informe a observação em texto.').optional(),
})
export const approveDraftSchema = draftCommandSchema.extend({
  scheduledAt: z.number('Informe uma data em segundos.').int('Informe uma data em segundos inteiros.').positive('Informe uma data positiva.').nullable().optional(),
})
export const editDraftSchema = draftCommandSchema.extend({ content: z.unknown(), modelText: createDraftSchema.shape.modelText })

export const draftEventDetailsSchema = payload({
  scheduledAt: approveDraftSchema.shape.scheduledAt,
  deviceId: id.optional(),
  attemptId: text.optional(),
  platformUrl: postUrl.optional(),
})
export const resolveDraftSchema = draftCommandSchema.extend({ platformUrl: postUrl })
export type CreateDraftInput = z.input<typeof createDraftSchema>
export type DraftCommandInput = z.input<typeof draftCommandSchema>
export type ApproveDraftInput = z.input<typeof approveDraftSchema>
export type EditDraftInput = z.input<typeof editDraftSchema>
export type ResolveDraftInput = z.input<typeof resolveDraftSchema>
