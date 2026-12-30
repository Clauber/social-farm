import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import type { WarmupGlance, WarmupState } from '@/lib/warmup'

const colors: Record<WarmupState, string> = {
  not_started: 'stroke-transparent',
  warming: 'stroke-warm',
  warm: 'stroke-success',
  cooled: 'stroke-cold',
  warning: 'stroke-destructive',
}

// Quem esfriou ou levou aviso não está no meio do caminho: o anel fecha para dar o recado pela cor.
const isWhole = (state: WarmupState): boolean => state === 'cooled' || state === 'warning'

interface WarmupRingProps {
  warmup: WarmupGlance | null
  className?: string
  children: ReactNode
}

/** Foto redonda com um anel que enche conforme a conta aquece. A situação em texto fica com quem chama. */
export const WarmupRing = ({ warmup, className, children }: WarmupRingProps): ReactNode => (
  <span className={cn('relative block size-9 shrink-0', className)}>
    <span className="absolute inset-[9%] overflow-hidden rounded-full [&>*]:rounded-full">{children}</span>
    {warmup && (
      <svg aria-hidden viewBox="0 0 36 36" fill="none" strokeWidth="2" className="absolute inset-0 size-full! -rotate-90">
        <circle cx="18" cy="18" r="17" className="stroke-foreground/12" />
        <circle
          cx="18" cy="18" r="17" pathLength="100" strokeLinecap="round"
          strokeDasharray={`${isWhole(warmup.state) ? 100 : warmup.progress * 100} 100`}
          className={colors[warmup.state]}
        />
      </svg>
    )}
  </span>
)
