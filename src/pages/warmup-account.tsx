import { FlameIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useLoaderData } from 'react-router'
import { MarkWarmButton } from '@/components/mark-warm-button'
import { Page } from '@/components/page'
import { PersonaHeader } from '@/components/persona-header'
import { StatCard, StatGroup } from '@/components/stat'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { RegisterWarmup } from '@/components/warmup-dialogs'
import { WarmupProgress } from '@/components/warmup-progress'
import { WarmupReport } from '@/components/warmup-report'
import { WarmupStrip } from '@/components/warmup-strip'
import { WarmupVideos } from '@/components/warmup-videos'
import { accountLabel, formatCount, formatMinutes } from '@/lib/format'
import { explainWarmup, totalWarmup, warmupDays } from '@/lib/warmup'
import type { WarmupAccountScreen } from '@/server/screens'

const STRIP_DAYS = 28

export const WarmupAccountPage = (): ReactNode => {
  const { rule, warmup, personaWarmups } = useLoaderData<WarmupAccountScreen>()
  const { persona, account, portrait, sessions, assessment } = warmup
  const total = totalWarmup(sessions)
  const marked = account.markedWarmAt !== null

  return (
    <Page
      title={persona.name}
      tabTitle={`Aquecimento · ${accountLabel(account)} · Social Farming`}
      parent={{ href: '/aquecimento', label: 'Aquecimento' }}
    >
      <PersonaHeader
        persona={persona}
        portrait={portrait}
        warmups={personaWarmups}
        currentPath={`/aquecimento/${account.id}`}
      />
      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle className="flex-[1_1_15rem]"><h2>{explainWarmup(assessment, rule, marked, account.platform)}</h2></CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            {(marked || assessment.state !== 'warm') && <MarkWarmButton accountId={account.id} marked={marked} />}
            <RegisterWarmup account={account} />
          </div>
        </CardHeader>
        <CardContent className="grid gap-x-12 gap-y-6 @3xl/main:grid-cols-2">
          <WarmupProgress assessment={assessment} rule={rule} />
          <WarmupStrip days={warmupDays(sessions, STRIP_DAYS)} dailyTarget={rule.minutes / rule.days} />
        </CardContent>
      </Card>
      {sessions.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon"><FlameIcon /></EmptyMedia>
            <EmptyTitle>Registre o primeiro aquecimento para começar o relatório.</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <StatGroup className="@2xl/main:grid-cols-4 @5xl/main:grid-cols-7">
            <StatCard label={sessions.length === 1 ? 'Aquecimento' : 'Aquecimentos'} value={formatCount(sessions.length)} />
            <StatCard label="Tempo somado" value={formatMinutes(total.minutes)} />
            <StatCard label="Vídeos assistidos" value={<WarmupVideos numberOnly complete={total.videosWatched} partial={total.videosPartial} />} />
            <StatCard label="Curtidas" value={formatCount(total.likes)} />
            <StatCard label="Comentários" value={formatCount(total.comments)} />
            <StatCard label="Seguidos" value={formatCount(total.follows)} />
            <StatCard label="Salvos" value={formatCount(total.saves)} />
          </StatGroup>
          <WarmupReport sessions={sessions} platform={account.platform} />
        </>
      )}
    </Page>
  )
}
