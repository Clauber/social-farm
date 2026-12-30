import { BookmarkIcon, HeartIcon, MessageCircleIcon, PlayIcon, Share2Icon } from 'lucide-react'
import type { ReactNode } from 'react'
import { formatCount, formatDuration, formatMultiplier, formatPostDate, formatShortCount, videoUrl } from '@/lib/format'
import type { Video } from '@/lib/types'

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
      className="flex min-w-0 flex-col rounded-xl bg-card p-1.5 ring-1 ring-foreground/10 transition-shadow duration-150 outline-none hover:ring-foreground/25 focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <div className="relative aspect-3/4 overflow-hidden rounded-md bg-foreground">
        {video.coverFile && <img src={`/media/${video.coverFile}`} alt="" loading="lazy" className="photo-edge size-full object-cover" />}
        <div className="absolute inset-x-0 bottom-0 flex items-end justify-between bg-linear-to-t from-black/80 to-transparent px-2.5 pt-10 pb-2 text-white tabular-nums">
          <span className="flex items-center gap-1 text-base leading-none font-semibold">
            <PlayIcon aria-hidden className="size-4 fill-current" />
            {formatCount(video.views)}<span className="sr-only"> views</span>
            {times !== null && times >= HIGHLIGHT_FROM && (
              <span title={`${formatMultiplier(times)} a mediana da conta`} className="ml-1 rounded-sm bg-chart-1 px-1.5 py-1 text-xs leading-none">
                {formatMultiplier(times)}
              </span>
            )}
          </span>
          <span className="text-xs leading-none font-medium">{formatDuration(video.duration)}</span>
        </div>
      </div>
      <div className="flex flex-1 flex-col px-1.5 pt-2.5 pb-1.5">
        <p className="truncate text-xs text-muted-foreground">{owner ? `${owner} · ` : ''}{formatPostDate(video.postedAt)}</p>
        <p className="mt-0.5 mb-3 line-clamp-2 text-sm leading-snug">{video.description || 'Sem legenda'}</p>
        <ul className="mt-auto flex flex-wrap justify-between gap-x-1.5 gap-y-1 text-xs text-muted-foreground tabular-nums">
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
