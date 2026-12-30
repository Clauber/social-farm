import type { ReactNode } from 'react'
import { DayStrip } from '@/components/day-strip'
import { formatDay } from '@/lib/format'
import type { PostingDay } from '@/lib/metrics'

interface PostingStripProps {
  days: PostingDay[]
  className?: string
}

const describe = (posts: number): string => (posts === 0 ? 'nenhum vídeo' : posts === 1 ? '1 vídeo' : `${posts} vídeos`)

export const PostingStrip = ({ days, className }: PostingStripProps): ReactNode => (
  <DayStrip
    label={`Postou em ${days.filter(({ posts }) => posts > 0).length} dos últimos ${days.length} dias`}
    days={days.map(({ day, date, posts }) => ({
      day,
      title: `${formatDay(date)}: ${describe(posts)}`,
      level: Math.min(posts / 2, 1),
      tone: 'posts',
    }))}
    className={className}
  />
)
