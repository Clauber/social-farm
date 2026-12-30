import type { ReactNode } from 'react'
import { DayStrip } from '@/components/day-strip'
import { formatDay, formatMinutes } from '@/lib/format'
import type { WarmupDay } from '@/lib/warmup'

const MIN_LEVEL = 0.2

interface WarmupStripProps {
  days: WarmupDay[]
  /** Minutos que enchem a barra de um dia. */
  dailyTarget: number
}

const describe = ({ minutes, hasWarning }: WarmupDay): string =>
  `${minutes === 0 ? 'sem aquecimento' : formatMinutes(minutes)}${hasWarning ? ', com aviso' : ''}`

export const WarmupStrip = ({ days, dailyTarget }: WarmupStripProps): ReactNode => {
  const first = days.at(0)
  return (
    <div>
      <DayStrip
        label={`Aqueceu em ${days.filter(({ minutes }) => minutes > 0).length} dos últimos ${days.length} dias`}
        days={days.map((entry) => ({
          day: entry.day,
          title: `${formatDay(entry.date)}: ${describe(entry)}`,
          level: entry.minutes === 0 ? 0 : Math.max(MIN_LEVEL, Math.min(entry.minutes / dailyTarget, 1)),
          tone: entry.hasWarning ? 'warning' : 'warm',
        }))}
        className="h-10 gap-[3px]"
      />
      <div aria-hidden className="mt-1.5 flex justify-between text-xs text-muted-foreground">
        <span>{first && formatDay(first.date)}</span><span>hoje</span>
      </div>
    </div>
  )
}
