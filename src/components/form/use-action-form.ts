import { zodResolver } from '@hookform/resolvers/zod'
import { type SubmitEvent, useTransition } from 'react'
import { type Control, type DefaultValues, type FieldPath, type FieldValues, useForm } from 'react-hook-form'
import { useRevalidator } from 'react-router'
import type { z } from 'zod'
import { settle } from '@/hooks/use-action'
import type { Result } from '@/lib/result'

export interface ActionForm<Values extends FieldValues> {
  control: Control<Values>
  pending: boolean
  onSubmit: (event: SubmitEvent<HTMLFormElement>) => void
}

interface ActionFormOptions<Values extends FieldValues, Value> {
  /** O mesmo esquema que a ação confere no servidor. */
  schema: z.ZodType<unknown, Values>
  defaultValues: DefaultValues<Values>
  action: (values: Values) => Promise<Result<Value>>
  onSuccess: (value: Value) => void
}

/**
 * Formulário do React Hook Form validado pelo Zod e ligado a uma ação do servidor.
 * Quando dá certo, a tela busca os dados de novo.
 * A ação recebe os valores como foram digitados e faz a própria conversão, porque o servidor não confia no navegador.
 */
export const useActionForm = <Values extends FieldValues, Value>({
  schema, defaultValues, action, onSuccess,
}: ActionFormOptions<Values, Value>): ActionForm<Values> => {
  const { revalidate } = useRevalidator()
  const [pending, startTransition] = useTransition()
  const { control, handleSubmit, setError } = useForm<Values>({
    resolver: zodResolver(schema, undefined, { raw: true }),
    defaultValues,
  })

  const submit = handleSubmit((values) => startTransition(async () => {
    const result = await settle(() => action(values))
    if (result.ok) {
      onSuccess(result.value)
      return revalidate()
    }
    const onField = result.field !== undefined && Object.hasOwn(values, result.field)
    setError(onField ? (result.field as FieldPath<Values>) : 'root', { message: result.error }, { shouldFocus: onField })
  }))

  return { control, pending, onSubmit: (event) => void submit(event) }
}
