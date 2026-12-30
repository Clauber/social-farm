import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import type { WarmupRule } from '@/lib/types'
import type { WarmupAssessment } from '@/lib/warmup'

interface MeterProps {
  value: number
  target: number
  unit: string
}

const Meter = ({ value, target, unit }: MeterProps): ReactNode => (
  <div className="min-w-0 flex-1">
    <p className="text-sm tabular-nums"><span className="font-semibold">{value}</span> <span className="text-muted-foreground">de {target} {unit}</span></p>
    <div aria-hidden className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-foreground/8">
      <div style={{ width: `${Math.min(value / target, 1) * 100}%` }} className="h-full rounded-full bg-warm" />
    </div>
  </div>
)

interface WarmupProgressProps {
  assessment: WarmupAssessment
  rule: WarmupRule
  className?: string
}

export const WarmupProgress = ({ assessment, rule, className }: WarmupProgressProps): ReactNode => (
  <div className={cn('flex gap-5', className)}>
    <Meter value={assessment.days} target={rule.days} unit={rule.days === 1 ? 'dia' : 'dias'} />
    <Meter value={assessment.minutes} target={rule.minutes} unit="min" />
  </div>
)
