import { RefreshCwIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useSync } from '@/components/sync-provider'
import { Button } from '@/components/ui/button'
import { formatElapsed } from '@/lib/format'
import type { Account } from '@/lib/types'
import { cn } from '@/lib/utils'

interface SyncButtonProps {
  accounts: Pick<Account, 'id' | 'lastSyncedAt' | 'platform'>[]
  compact?: boolean
}

/** A leitura mais antiga é a que diz até quando os números da tela valem. */
const describeAge = (accounts: SyncButtonProps['accounts']): string | null => {
  const synced = accounts.flatMap(({ lastSyncedAt }) => (lastSyncedAt === null ? [] : [lastSyncedAt]))
  return synced.length === 0 ? null : `Atualizado ${formatElapsed(Math.min(...synced))}`
}

export const SyncButton = ({ accounts: allAccounts, compact }: SyncButtonProps): ReactNode => {
  const { syncing, failed, sync } = useSync()
  const accounts = allAccounts.filter(({ platform }) => platform === 'tiktok')
  const busy = accounts.some(({ id }) => syncing.has(id))
  if (accounts.length === 0) return null
  return (
    <>
      {/* Em tela estreita só aparece quando há algo acontecendo. */}
      <span role="status" className={cn('mr-1 text-[13px] text-muted-foreground tabular-nums', !busy && !failed && 'hidden @4xl/main:inline', failed && 'text-destructive')}>
        {busy ? 'Lendo o TikTok…' : failed ? 'A atualização falhou' : describeAge(accounts)}
      </span>
      <Button
        variant="outline"
        className={cn(compact && '@max-xl/main:w-11 @max-xl/main:px-0')}
        disabled={busy}
        focusableWhenDisabled
        onClick={() => void sync(accounts.map(({ id }) => id))}
      >
        <RefreshCwIcon aria-hidden className={cn(busy && 'animate-spin')} />
        <span className={cn(compact && '@max-xl/main:sr-only')}>Atualizar</span>
      </Button>
    </>
  )
}
