import { type ReactNode, useId } from 'react'
import { type Control, type FieldPath, type FieldValues, useController } from 'react-hook-form'
import { Field, FieldError, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import type { Option } from '@/lib/filters'

interface ChoiceFieldProps<Values extends FieldValues> {
  control: Control<Values>
  name: FieldPath<Values>
  label: string
  options: Option[]
}

export const ChoiceField = <Values extends FieldValues>({ control, name, label, options }: ChoiceFieldProps<Values>): ReactNode => {
  const id = useId()
  const { field, fieldState } = useController({ control, name })
  return (
    <FieldSet>
      <FieldLegend variant="label">{label}</FieldLegend>
      <RadioGroup name={field.name} value={field.value} onValueChange={field.onChange} className="flex gap-6">
        {options.map((option) => (
          <Field key={option.value} orientation="horizontal" className="w-auto">
            <RadioGroupItem id={`${id}-${option.value}`} value={option.value} aria-invalid={fieldState.invalid} />
            <FieldLabel htmlFor={`${id}-${option.value}`} className="font-normal">{option.label}</FieldLabel>
          </Field>
        ))}
      </RadioGroup>
      <FieldError errors={[fieldState.error]} />
    </FieldSet>
  )
}
