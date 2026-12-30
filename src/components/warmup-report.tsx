import { SearchIcon, TriangleAlertIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Card } from '@/components/ui/card'
import { DeleteWarmup, EditWarmup } from '@/components/warmup-dialogs'
import { WarmupVideos } from '@/components/warmup-videos'
import { toDay } from '@/lib/dates'
import { formatMinutes, formatTime, formatWeekday, pluralize } from '@/lib/format'
import type { WarmupSession } from '@/lib/types'
import type { Platform } from '@/lib/platform'

const describeActions = (session: WarmupSession): string =>
  [
    { count: session.likes, singular: 'curtida', plural: 'curtidas' },
    { count: session.comments, singular: 'comentário', plural: 'comentários' },
    { count: session.follows, singular: 'perfil seguido', plural: 'perfis seguidos' },
    { count: session.saves, singular: 'salvo', plural: 'salvos' },
  ].flatMap(({ count, singular, plural }) => (count === 0 ? [] : [pluralize(count, singular, plural)])).join(' · ')

interface SessionProps {
  session: WarmupSession
}

const SessionActions = ({ session }: SessionProps): ReactNode => {
  const actions = describeActions(session)
  const hasVideos = session.videosWatched + session.videosPartial > 0
  return (
    <p className="font-medium tabular-nums">
      {hasVideos && <WarmupVideos complete={session.videosWatched} partial={session.videosPartial} />}
      {hasVideos && actions && ' · '}
      {actions || (!hasVideos && 'Nenhuma interação anotada')}
    </p>
  )
}

const Session = ({ session, platform }: SessionProps & { platform: Platform }): ReactNode => (
  <li className="flex gap-4 px-4 py-3">
    <div className="w-14 shrink-0 pt-1.5 tabular-nums">
      <p className="font-medium">{formatTime(session.startedAt)}</p>
      <p className="text-muted-foreground">{formatMinutes(session.minutes)}</p>
    </div>
    <div className="flex min-w-0 flex-1 flex-col gap-1.5 py-1.5">
      <SessionActions session={session} />
      {session.warning && (
        <p className="flex gap-2 font-medium text-destructive"><TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0" /><span>{session.warning}</span></p>
      )}
      {session.searches && (
        <p className="flex gap-2"><SearchIcon aria-hidden strokeWidth={1.75} className="mt-0.5 size-4 shrink-0 text-muted-foreground" /><span><span className="sr-only">Buscas: </span>{session.searches}</span></p>
      )}
      {session.notes && <p className="max-w-[70ch] wrap-break-word whitespace-pre-line text-muted-foreground">{session.notes}</p>}
    </div>
    <div className="flex shrink-0 gap-2 max-sm:flex-col">
      <EditWarmup session={session} platform={platform} />
      <DeleteWarmup sessionId={session.id} />
    </div>
  </li>
)

interface WarmupReportProps {
  sessions: WarmupSession[]
  platform: Platform
}

/** Aquecimentos agrupados por dia, do mais recente ao mais antigo. */
export const WarmupReport = ({ sessions, platform }: WarmupReportProps): ReactNode => {
  const days = Map.groupBy(sessions, ({ startedAt }) => toDay(new Date(startedAt * 1000)))
  return (
    <div className="flex flex-col gap-5">
      {[...days.entries()].map(([day, entries]) => (
        <section key={day}>
          <div className="mb-3 flex items-baseline justify-between gap-4 text-sm">
            <h3 className="font-heading text-base font-bold tracking-tight">{formatWeekday(new Date(`${day}T12:00`))}</h3>
            <p className="shrink-0 font-semibold tabular-nums">{formatMinutes(entries.reduce((total, { minutes }) => total + minutes, 0))}</p>
          </div>
          <Card className="py-0"><ul className="divide-y">{entries.map((session) => <Session key={session.id} session={session} platform={platform} />)}</ul></Card>
        </section>
      ))}
    </div>
  )
}
