import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

const tones = { posts: 'bg-chart-1', warm: 'bg-warm', warning: 'bg-destructive' } as const

export interface StripDay {
  day: string
  /** O que aparece ao parar o mouse no dia. */
  title: string
  /** Altura da barra, de 0 a 1. Zero vira só um traço no chão. */
  level: number
  tone: keyof typeof tones
}

interface DayStripProps {
  label: string
  days: StripDay[]
  className?: string
}

/** Uma barra por dia, terminando hoje. */
export const DayStrip = ({ label, days, className }: DayStripProps): ReactNode => (
  <div role="img" aria-label={label} className={cn('flex h-7 items-end gap-[2px]', className)}>
    {days.map(({ day, title, level, tone }) => (
      <span key={day} title={title} className="flex h-full flex-1 items-end">
        <span style={level > 0 ? { height: `${level * 100}%` } : undefined} className={cn('w-full rounded-[2px]', level > 0 ? tones[tone] : 'h-1 bg-border')} />
      </span>
    ))}
  </div>
)
