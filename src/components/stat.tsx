import { TrendingDownIcon, TrendingUpIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Card } from '@/components/ui/card'
import { formatSigned } from '@/lib/format'
import { cn } from '@/lib/utils'

interface GrowthProps {
  change: number | null
}

const Growth = ({ change }: GrowthProps): ReactNode => {
  if (change === null || change === 0) return null
  const Icon = change > 0 ? TrendingUpIcon : TrendingDownIcon
  return (
    <span className={cn('inline-flex items-center gap-0.5 text-xs font-medium whitespace-nowrap tabular-nums', change > 0 ? 'text-chart-1' : 'text-destructive')}>
      {/* O texto, e não o ícone, é quem alinha com o rótulo ao lado. */}
      <Icon aria-hidden className="size-3.5" /><span className="self-baseline">{formatSigned(change)}</span>
    </span>
  )
}

interface StatProps {
  label: string
  value: ReactNode
  change?: number | null
}

interface StatGroupProps {
  children: ReactNode
  className?: string
}

/** Linha de indicadores. As colunas seguem a largura da área, que muda quando a barra lateral abre. */
export const StatGroup = ({ children, className }: StatGroupProps): ReactNode => (
  <dl className={cn('grid grid-cols-2 gap-3 @2xl/main:grid-cols-4', className)}>{children}</dl>
)

export const StatCard = ({ label, value, change = null }: StatProps): ReactNode => (
  <Card size="sm" className="grid grid-cols-[1fr_auto] content-between items-baseline gap-x-2 gap-y-1 px-4">
    <dt className={cn('text-muted-foreground', change === null && 'col-span-2')}>{label}</dt>
    <dd className="col-span-2 text-2xl leading-8 font-semibold tabular-nums">{value}</dd>
    {change !== null && <dd className="col-start-2 row-start-1"><Growth change={change} /></dd>}
  </Card>
)

/** Indicador sem moldura, para dentro de cartões. */
export const Stat = ({ label, value, change = null }: StatProps): ReactNode => (
  <div className="grid min-w-0 grid-cols-[auto_1fr] items-baseline gap-x-1.5">
    <dt className="col-span-2 row-start-2 text-xs text-muted-foreground">{label}</dt>
    <dd className="text-base leading-6 font-semibold tabular-nums">{value}</dd>
    {change !== null && <dd><Growth change={change} /></dd>}
  </div>
)
