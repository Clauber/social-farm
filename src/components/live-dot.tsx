import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface LiveDotProps {
  active: boolean
}

/** Ponto que pulsa enquanto algo acontece. O texto ao lado diz o que é. */
export const LiveDot = ({ active }: LiveDotProps): ReactNode => (
  <span aria-hidden className="relative flex size-2 shrink-0">
    {active && <span className="absolute inset-0 animate-ping rounded-full bg-warm opacity-60 motion-reduce:hidden" />}
    <span className={cn('relative size-2 rounded-full', active ? 'bg-warm' : 'bg-foreground/25')} />
  </span>
)
