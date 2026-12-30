import { type ComponentProps, type ReactNode, useId } from 'react'
import { type Control, type FieldPath, type FieldValues, useController } from 'react-hook-form'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

interface FormFieldProps<Values extends FieldValues> {
  control: Control<Values>
  name: FieldPath<Values>
  label: string
}

type TextFieldProps<Values extends FieldValues> = FormFieldProps<Values> & Omit<ComponentProps<typeof Input>, 'name'>
type TextareaFieldProps<Values extends FieldValues> = FormFieldProps<Values> & Omit<ComponentProps<typeof Textarea>, 'name'>

/** Campo de uma linha. Aceita os mesmos atributos de `<input>`, como `type="number"`. */
export const TextField = <Values extends FieldValues>({ control, name, label, ...props }: TextFieldProps<Values>): ReactNode => {
  const id = useId()
  const { field, fieldState } = useController({ control, name })
  return (
    <Field data-invalid={fieldState.invalid}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input {...props} {...field} id={id} aria-invalid={fieldState.invalid} aria-describedby={fieldState.invalid ? `${id}-erro` : undefined} />
      <FieldError id={`${id}-erro`} errors={[fieldState.error]} />
    </Field>
  )
}

export const TextareaField = <Values extends FieldValues>({ control, name, label, ...props }: TextareaFieldProps<Values>): ReactNode => {
  const id = useId()
  const { field, fieldState } = useController({ control, name })
  return (
    <Field data-invalid={fieldState.invalid}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Textarea {...props} {...field} id={id} aria-invalid={fieldState.invalid} aria-describedby={fieldState.invalid ? `${id}-erro` : undefined} />
      <FieldError id={`${id}-erro`} errors={[fieldState.error]} />
    </Field>
  )
}
