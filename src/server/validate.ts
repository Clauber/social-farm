import type { z } from 'zod'
import { type Result, failure, success } from '@/lib/result'

/** Confere no servidor o mesmo esquema do formulário e aponta o primeiro campo com problema. */
export const validate = <Output>(schema: z.ZodType<Output>, input: unknown): Result<Output> => {
  const parsed = schema.safeParse(input)
  if (parsed.success) return success(parsed.data)
  const issue = parsed.error.issues[0]
  return failure(issue?.message ?? 'Confira os campos.', issue?.path.join('.'))
}
