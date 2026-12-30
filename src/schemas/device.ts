import { z } from 'zod'
import { idSchema } from '@/schemas/id'

const nameSchema = z.string().trim().min(1, 'Escreva o nome do aparelho.').max(40, 'Use um nome de até 40 letras.')
const accountIdsSchema = z.array(idSchema).max(500, 'Selecione até 500 contas.')

export const newDeviceSchema = z.object({
  name: nameSchema,
  system: z.enum(['ios', 'android']),
  // Vai para a linha de comando: não pode parecer uma opção.
  serial: z.string().regex(/^[\w][\w.:-]{0,99}$/, 'Número do aparelho inválido.'),
  accountIds: accountIdsSchema,
})

export const editDeviceSchema = z.object({ id: idSchema, name: nameSchema, accountIds: accountIdsSchema })

export type NewDeviceInput = z.input<typeof newDeviceSchema>
export type EditDeviceInput = z.input<typeof editDeviceSchema>
