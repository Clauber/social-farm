import { EyeIcon, HeartIcon, UserRoundPlusIcon, UsersRoundIcon, VideoIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useLoaderData, useSearchParams } from 'react-router'
import { SegmentedFilter, SelectFilter } from '@/components/filters'
import { NewPersona } from '@/components/new-persona'
import { Page } from '@/components/page'
import { PersonaCard } from '@/components/persona-card'
import { StatCard, StatGroup } from '@/components/stat'
import { SyncButton } from '@/components/sync-button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { VideoCard } from '@/components/video-card'
import { periodOptions, personaSortOptions, pickOption, readPeriod, sortOverviews } from '@/lib/filters'
import { formatCount, formatPercent } from '@/lib/format'
import { summarize, timesMedian } from '@/lib/metrics'
import type { PersonaOverview } from '@/server/overview'
import type { HomeScreen } from '@/server/screens'

const TITLE = 'Visão geral'
const TAB_TITLE = 'Social Farm'
const TOP_VIDEOS = 6

const NoPersonas = (): ReactNode => (
  <Page title={TITLE} tabTitle={TAB_TITLE}>
    <Empty className="min-h-[min(50svh,28rem)]">
      <EmptyHeader>
        <EmptyMedia variant="icon"><UserRoundPlusIcon /></EmptyMedia>
        <EmptyTitle>Crie sua primeira persona</EmptyTitle>
        <EmptyDescription>Associe perfis do TikTok e do Instagram para acompanhar o aquecimento de cada conta.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent><NewPersona /></EmptyContent>
    </Empty>
  </Page>
)

interface TopVideosProps {
  overviews: PersonaOverview[]
}

const TopVideos = ({ overviews }: TopVideosProps): ReactNode => {
  const top = overviews
    .flatMap(({ persona, videos, periodVideos }) => periodVideos.map((video) => ({
      video,
      owner: persona.name,
      accountVideos: videos.filter(({ accountId }) => accountId === video.accountId),
    })))
    .toSorted((a, b) => b.video.views - a.video.views)
    .slice(0, TOP_VIDEOS)
  if (top.length === 0) return null
  return (
    <section>
      <h2 className="section-title mb-4">Vídeos com mais views</h2>
      <div className="grid grid-cols-2 gap-3 @xl/main:grid-cols-3 @5xl/main:grid-cols-6">
        {top.map(({ video, owner, accountVideos }) => (
          <VideoCard key={video.id} video={video} owner={owner} times={timesMedian(video, accountVideos)} />
        ))}
      </div>
    </section>
  )
}

export const HomePage = (): ReactNode => {
  const { personas } = useLoaderData<HomeScreen>()
  const [params] = useSearchParams()
  const period = readPeriod(params)
  const sort = pickOption(params, 'ordem', personaSortOptions, 'nome')
  const overviews = sortOverviews(personas.map(({ overview }) => overview), sort)
  if (overviews.length === 0) return <NoPersonas />

  const warmupByPersona = new Map(personas.map(({ overview, warmup }) => [overview.persona.id, warmup]))
  const accounts = overviews.flatMap((overview) => overview.accounts).filter(({ platform }) => platform === 'tiktok')
  const total = summarize(overviews.flatMap(({ periodVideos }) => periodVideos))
  const followers = accounts.reduce((sum, account) => sum + (account.followers ?? 0), 0)

  return (
    <Page
      title={TITLE}
      tabTitle={TAB_TITLE}
      actions={<><SyncButton accounts={accounts} /><NewPersona /></>}
      period={accounts.length > 0 && <SegmentedFilter name="dias" label="Período" value={period} options={periodOptions} />}
    >
      {accounts.length > 0 && (
        <StatGroup overview>
          <StatCard icon={UsersRoundIcon} label="Seguidores" value={formatCount(followers)} />
          <StatCard icon={VideoIcon} label="Vídeos postados" value={formatCount(total.posts)} />
          <StatCard icon={EyeIcon} label="Views nos vídeos" value={formatCount(total.views)} />
          <StatCard icon={HeartIcon} label="Engajamento" value={formatPercent(total.engagement)} />
        </StatGroup>
      )}
      <section aria-label="Personas">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="section-title flex items-center gap-2">
            Personas
            <span className="rounded-md bg-foreground/[0.055] px-1.5 py-0.5 font-sans text-xs font-semibold tracking-normal text-muted-foreground tabular-nums">{overviews.length}</span>
          </h2>
          {accounts.length > 0 && <SelectFilter name="ordem" label="Ordenar personas" value={sort} options={personaSortOptions} />}
        </div>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17.75rem),1fr))] gap-4">
          {overviews.map((overview) => (
            <PersonaCard
              key={overview.persona.id}
              overview={overview}
              period={period}
              warmup={warmupByPersona.get(overview.persona.id) ?? null}
            />
          ))}
        </div>
      </section>
      <TopVideos overviews={overviews} />
    </Page>
  )
}
