import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Portrait } from '@/components/portrait'
import { WarmupBadge } from '@/components/warmup-badge'
import { RegisterWarmup } from '@/components/warmup-dialogs'
import { WarmupProgress } from '@/components/warmup-progress'
import { WarmupRing } from '@/components/warmup-ring'
import { WarmupStrip } from '@/components/warmup-strip'
import { accountLabel, formatElapsed, formatMinutes, pluralize } from '@/lib/format'
import type { WarmupRule } from '@/lib/types'
import { cn } from '@/lib/utils'
import { glanceAt, totalWarmup, warmupDays } from '@/lib/warmup'
import type { WarmupOverview } from '@/server/warmup-overview'

const STRIP_DAYS = 14

interface WarmupRowProps {
  warmup: WarmupOverview
  rule: WarmupRule
  /** Com um aparelho só, dizer qual é não ajuda. */
  showDevice: boolean
}

export const WarmupRow = ({ warmup, rule, showDevice }: WarmupRowProps): ReactNode => {
  const { persona, account, device, portrait, sessions, assessment } = warmup
  const paused = persona.status === 'paused'
  const last = sessions[0]
  return (
    <li className={cn(
      'relative grid items-center gap-x-8 gap-y-4 px-4 py-4 transition-colors duration-150 hover:bg-muted/50',
      '@2xl/main:grid-cols-2 @5xl/main:grid-cols-[minmax(15rem,1.1fr)_minmax(14rem,1fr)_minmax(11rem,0.8fr)_auto]',
      paused && 'opacity-60',
    )}>
      <div className="flex min-w-0 items-center gap-3">
        <WarmupRing warmup={paused ? null : glanceAt(assessment, rule)} className="size-14">
          <Portrait personaId={persona.id} name={persona.name} file={portrait} />
        </WarmupRing>
        <div className="min-w-0">
          <h3 className="truncate font-medium">
            <Link to={`/aquecimento/${account.id}`} aria-label={`${persona.name} · ${accountLabel(account)}`} className="rounded-sm outline-none after:absolute after:inset-0 focus-visible:after:ring-3 focus-visible:after:ring-ring/50 focus-visible:after:ring-inset">{persona.name}</Link>
          </h3>
          <p className="mb-1.5 truncate text-muted-foreground">{accountLabel(account)}{showDevice && `, ${device?.name ?? 'sem aparelho'}`}{paused && ', pausada'}</p>
          <WarmupBadge state={assessment.state} />
        </div>
      </div>
      <div>
        <WarmupProgress assessment={assessment} rule={rule} />
        <p className={cn('mt-2 line-clamp-2 text-muted-foreground tabular-nums', assessment.warning && 'text-destructive')}>
          {assessment.warning ?? (last ? (
            <>
              {pluralize(sessions.length, 'aquecimento', 'aquecimentos')}, {formatMinutes(totalWarmup(sessions).minutes)} no total.{' '}
              <span className="whitespace-nowrap">Último {formatElapsed(last.startedAt)}.</span>
            </>
          ) : 'Nenhum aquecimento registrado')}
        </p>
      </div>
      <WarmupStrip days={warmupDays(sessions, STRIP_DAYS)} dailyTarget={rule.minutes / rule.days} />
      <div className="relative justify-self-start @5xl/main:justify-self-end"><RegisterWarmup account={account} variant="outline" /></div>
    </li>
  )
}
