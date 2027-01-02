import { type ReactNode, useId } from 'react'
import { type Control, type FieldPath, type FieldValues, useController } from 'react-hook-form'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { toDateTimeInput } from '@/lib/dates'

export const ScheduleField = <Values extends FieldValues>({ control, name }: {
  control: Control<Values>
  name: FieldPath<Values>
}): ReactNode => {
  const id = useId()
  const { field, fieldState } = useController({ control, name })
  return (
    <Field data-invalid={fieldState.invalid}>
      <FieldLabel htmlFor={id}>Agendar para (opcional)</FieldLabel>
      <Input type="datetime-local" id={id} name={field.name} ref={field.ref} onBlur={field.onBlur}
        value={typeof field.value === 'number' ? toDateTimeInput(new Date(field.value * 1000)) : ''}
        onChange={(event) => field.onChange(event.currentTarget.value ? Math.floor(new Date(event.currentTarget.value).getTime() / 1000) : null)}
        aria-invalid={fieldState.invalid} aria-describedby={`${id}-ajuda ${id}-erro`} />
      <p id={`${id}-ajuda`} className="text-xs text-muted-foreground">Horário local deste navegador. Deixe vazio para publicar assim que o celular estiver livre.</p>
      <FieldError id={`${id}-erro`} errors={[fieldState.error]} />
    </Field>
  )
}
