import { TrendingDownIcon, TrendingUpIcon, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { formatSigned } from '@/lib/format'
import { cn } from '@/lib/utils'

interface GrowthProps {
  change: number | null
}

const Growth = ({ change }: GrowthProps): ReactNode => {
  if (change === null || change === 0) return null
  const Icon = change > 0 ? TrendingUpIcon : TrendingDownIcon
  return (
    <span className={cn('inline-flex items-center gap-0.5 text-xs font-medium whitespace-nowrap tabular-nums', change > 0 ? 'text-success' : 'text-destructive')}>
      {/* O texto, e não o ícone, é quem alinha com o rótulo ao lado. */}
      <Icon aria-hidden className="size-3.5 @max-[17rem]/persona:hidden" /><span className="self-baseline">{formatSigned(change)}</span>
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
  overview?: boolean
}

/** Linha de indicadores. As colunas seguem a largura da área, que muda quando a barra lateral abre. */
export const StatGroup = ({ children, className, overview }: StatGroupProps): ReactNode => (
  <dl className={cn(
    'panel grid grid-cols-2 gap-y-5 px-1 py-5',
    overview && '@2xl/main:grid-cols-4 @2xl/main:divide-x',
    className,
  )}>{children}</dl>
)

export const StatCard = ({ label, value, change = null, icon: Icon }: StatProps & { icon?: LucideIcon }): ReactNode => (
  <div className={cn(
    'row-span-2 grid min-w-0 grid-rows-subgrid items-start gap-1 px-3.5',
    Icon && 'gap-2 px-3 @2xl/main:px-5 @5xl/main:px-6',
  )}>
    <dt className="flex w-full items-center gap-1.5 text-[13px] leading-tight font-medium text-muted-foreground @4xl/main:text-sm">
      {Icon && <Icon aria-hidden className="hidden size-4 shrink-0 @xs/main:block" />}
      {label}
    </dt>
    <dd className={cn('flex flex-wrap items-baseline gap-x-1.5 text-[21px] leading-tight font-semibold tracking-tight tabular-nums', Icon && 'text-2xl @3xl/main:text-[28px]')}>
      {value}
      <Growth change={change} />
    </dd>
  </div>
)

/** Indicador sem moldura, para dentro de cartões. */
export const Stat = ({ label, value, change = null }: StatProps): ReactNode => (
  <div className="flex min-w-0 flex-wrap content-start items-baseline gap-x-1 @xs/persona:gap-x-1.5">
    <dt className="w-full text-xs font-medium text-muted-foreground">{label}</dt>
    <dd className="text-lg leading-6 font-semibold tracking-tight tabular-nums">{value}</dd>
    {change !== null && <dd><Growth change={change} /></dd>}
  </div>
)
