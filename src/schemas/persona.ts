import { z } from 'zod'
import { handleSchema, instagramHandleSchema } from '@/schemas/account'
import { idSchema } from '@/schemas/id'

/** Limite por envio, conferido antes de mandar e de novo no servidor. */
const PHOTOS_MAX_BYTES = 40_000_000

const nameSchema = z.string().trim().min(1, 'Escreva o nome da persona.').max(80, 'Use um nome de até 80 letras.')

const aboutSchema = z.string().trim().max(5000, 'Use uma descrição de até 5.000 letras.')

const photosSchema = z.array(z.file()).refine(
  (photos) => photos.reduce((total, { size }) => total + size, 0) <= PHOTOS_MAX_BYTES,
  'Envie até 40 MB de fotos por vez.',
)

export const newPersonaSchema = z.object({
  name: nameSchema,
  // A conta é opcional: campo vazio vira null em vez de acusar formato errado.
  handle: z.string().trim().transform((value) => value || null).pipe(handleSchema.nullable()),
  instagramHandle: z.string().trim().transform((value) => value || null).pipe(instagramHandleSchema.nullable()).optional(),
  photos: photosSchema,
  about: aboutSchema,
})

export const editPersonaSchema = z.object({
  id: idSchema,
  name: nameSchema,
  about: aboutSchema,
  status: z.enum(['active', 'paused']),
})

export const newPhotosSchema = z.object({
  personaId: idSchema,
  photos: photosSchema,
})

export type NewPersonaInput = z.input<typeof newPersonaSchema>
export type EditPersonaInput = z.input<typeof editPersonaSchema>
export type NewPhotosInput = z.input<typeof newPhotosSchema>
