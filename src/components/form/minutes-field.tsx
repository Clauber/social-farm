import { Slider } from '@base-ui/react/slider'
import { type ReactNode, useId, useRef, useState } from 'react'
import { type Control, useController } from 'react-hook-form'
import { Checkbox } from '@/components/ui/checkbox'
import { FieldError, FieldSet, FieldTitle } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import type { PhoneSessionInput } from '@/schemas/iphone'

interface MinutesFieldProps {
  control: Control<PhoneSessionInput>
}

// Deixa espaço para avançar mais um minuto mesmo depois de chegar à ponta.
const scaleFor = (minutes: number): number => Math.max(20, (Math.floor(minutes / 10) + 1) * 10)

export const MinutesField = ({ control }: MinutesFieldProps): ReactNode => {
  const minimum = useController({ control, name: 'minutes', rules: { deps: 'maxMinutes' } })
  const maximum = useController({ control, name: 'maxMinutes' })
  const titleId = useId()
  const errorId = useId()
  const fixed = maximum.field.value === ''
  const from = Math.max(1, Math.round(Number(minimum.field.value) || 1))
  const to = Math.max(from + 1, Math.round(Number(maximum.field.value) || 0))
  const previousMax = useRef(to)
  const [scale, setScale] = useState(() => scaleFor(fixed ? from : to))
  const values = fixed ? [from] : [from, to]
  const limit = Math.max(scale, fixed ? from : to)
  const firstLabel = fixed ? 'Minutos por conta' : 'Mínimo de minutos por conta'
  const lastLabel = 'Máximo de minutos por conta'

  const toggleFixed = (checked: boolean): void => {
    if (checked) previousMax.current = to
    const nextMax = Math.max(from + 1, previousMax.current)
    maximum.field.onChange(checked ? '' : nextMax)
    setScale(scaleFor(checked ? from : nextMax))
  }

  const input = ({ field, fieldState }: typeof minimum | typeof maximum, label: string): ReactNode => (
    <Input
      {...field}
      type="number"
      min={field.name === 'maxMinutes' ? from + 1 : 1}
      inputMode="numeric"
      aria-label={label}
      aria-invalid={fieldState.invalid}
      aria-describedby={fieldState.invalid ? errorId : undefined}
      className="h-11 w-14 shrink-0 appearance-none px-1 text-center tabular-nums sm:h-8 sm:w-16 [&::-webkit-inner-spin-button]:appearance-none"
      value={Number.isNaN(field.value) ? '' : field.value}
      onChange={(event) => {
        const value = event.currentTarget.valueAsNumber
        field.onChange(value)
        if (Number.isSafeInteger(value) && (fixed || field.name === 'maxMinutes')) setScale(scaleFor(value))
      }}
    />
  )

  return (
    <FieldSet aria-labelledby={titleId} className="gap-1">
      <div className="flex items-center justify-between gap-2">
        <FieldTitle id={titleId}>Minutos por conta</FieldTitle>
        <Label className="-my-1 min-h-8 cursor-pointer font-normal">
          <Checkbox checked={fixed} onCheckedChange={toggleFixed} />
          Tempo fixo
        </Label>
      </div>
      <div className="flex items-center gap-3">
        {input(minimum, firstLabel)}
        <Slider.Root
          aria-labelledby={titleId}
          className="min-w-0 flex-1"
          value={values}
          min={1}
          max={limit}
          step={1}
          minStepsBetweenValues={1}
          thumbCollisionBehavior="none"
          onValueChange={([start, end]) => {
            minimum.field.onChange(start)
            if (end !== undefined) maximum.field.onChange(end)
          }}
          onValueCommitted={(next) => {
            if (next.at(-1) === limit) setScale(scaleFor(limit))
          }}
        >
          <Slider.Control className="relative mx-5 flex h-11 cursor-pointer touch-none items-center select-none">
            <Slider.Track className="h-1.5 w-full rounded-full bg-muted">
              <Slider.Indicator className={cn('bg-primary', fixed && 'rounded-l-full')} />
            </Slider.Track>
            {values.map((value, index) => (
              <Slider.Thumb
                key={index}
                index={index}
                aria-label={index === 0 ? firstLabel : lastLabel}
                aria-valuetext={`${value} ${value === 1 ? 'minuto' : 'minutos'}`}
                className="group pointer-events-none size-5"
              >
                {/* As bordas internas marcam os valores, para os controles não se sobreporem. */}
                <span className={cn(
                  'pointer-events-auto relative block size-5 cursor-grab rounded-full border-2 border-primary bg-background shadow-sm before:absolute before:-inset-y-3 group-has-focus-visible:ring-3 group-has-focus-visible:ring-ring/50 active:cursor-grabbing',
                  fixed ? 'before:-inset-x-3' : index === 0
                    ? '-translate-x-1/2 before:-left-3 before:right-0'
                    : 'translate-x-1/2 before:left-0 before:-right-3',
                )} />
              </Slider.Thumb>
            ))}
          </Slider.Control>
        </Slider.Root>
        {!fixed && input(maximum, lastLabel)}
      </div>
      <FieldError id={errorId} errors={[minimum.fieldState.error ?? maximum.fieldState.error]} />
    </FieldSet>
  )
}
