import { BookmarkIcon, HeartIcon, ImageIcon, MessageCircleIcon, PlayIcon, Share2Icon } from 'lucide-react'
import type { ReactNode } from 'react'
import { formatCount, formatDuration, formatMultiplier, formatPostDate, formatShortCount, videoUrl } from '@/lib/format'
import type { Video } from '@/lib/types'
import { cn } from '@/lib/utils'

const HIGHLIGHT_FROM = 2

interface VideoCardProps {
  video: Video
  times: number | null
  owner?: string
}

export const VideoCard = ({ video, times, owner }: VideoCardProps): ReactNode => {
  const reactions = [
    { label: 'curtidas', value: video.likes, Icon: HeartIcon },
    { label: 'comentários', value: video.comments, Icon: MessageCircleIcon },
    { label: 'compartilhamentos', value: video.shares, Icon: Share2Icon },
    { label: 'salvamentos', value: video.saves, Icon: BookmarkIcon },
  ]
  return (
    <a
      href={videoUrl(video)}
      target="_blank"
      rel="noreferrer"
      className="@container/video flex min-w-0 flex-col rounded-xl bg-card p-1.5 shadow-card transition-shadow duration-150 outline-none hover:shadow-card-hover focus-visible:ring-3 focus-visible:ring-ring"
    >
      <div className="relative grid aspect-3/4 place-items-center overflow-hidden rounded-lg bg-muted text-white tabular-nums">
        {video.coverFile
          ? <img src={`/media/${video.coverFile}`} alt="" loading="lazy" className="photo-edge absolute inset-0 size-full object-cover" />
          : <ImageIcon aria-hidden className="size-7 text-muted-foreground/50" />}
        <div className="absolute inset-x-2 top-2 flex flex-wrap items-center gap-1 text-xs leading-none font-semibold">
          {times !== null && times >= HIGHLIGHT_FROM && (
            <span title={`${formatMultiplier(times)} a mediana da conta`} className="rounded-sm bg-primary px-1.5 py-1">
              {formatMultiplier(times)}
            </span>
          )}
          <span className={cn('ml-auto rounded-sm px-1.5 py-1', video.coverFile ? 'bg-black/65' : 'text-muted-foreground')}>{formatDuration(video.duration)}</span>
        </div>
        <div className={cn(
          'absolute inset-x-0 bottom-0 flex items-center gap-1 px-2.5 pb-2.5 text-base leading-none font-semibold',
          video.coverFile ? 'bg-linear-to-t from-black/80 to-transparent pt-10' : 'text-foreground',
        )}>
          <PlayIcon aria-hidden className="size-4 fill-current" />
          {formatCount(video.views)}<span className="sr-only"> views</span>
        </div>
      </div>
      <div className="flex flex-1 flex-col px-1.5 pt-2.5 pb-1.5">
        <p className="truncate text-xs text-muted-foreground">{owner ? `${owner} · ` : ''}{formatPostDate(video.postedAt)}</p>
        <p className="mt-0.5 mb-3 line-clamp-2 text-sm leading-snug">{video.description || 'Sem legenda'}</p>
        <ul className="mt-auto grid grid-cols-2 gap-x-1.5 gap-y-1 text-xs text-muted-foreground tabular-nums @[11rem]/video:flex @[11rem]/video:flex-wrap @[11rem]/video:justify-between">
          {reactions.map(({ label, value, Icon }) => (
            <li key={label} title={label} className="flex items-center gap-1">
              <Icon aria-hidden strokeWidth={1.75} className="size-3.5" />
              {formatShortCount(value)}<span className="sr-only"> {label}</span>
            </li>
          ))}
        </ul>
      </div>
    </a>
  )
}
