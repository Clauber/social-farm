import { z } from 'zod'

export const capturePostSchema = z.strictObject({
  personaId: z.number('Selecione a persona.').int().positive(),
  accountId: z.number('Selecione a conta.').int().positive(),
  url: z.url('Informe o URL do post.').max(2048, 'Use um URL de até 2.048 caracteres.'),
})
export type CapturePostInput = z.input<typeof capturePostSchema>
