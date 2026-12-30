import { RefreshCwIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useSync } from '@/components/sync-provider'
import { Button } from '@/components/ui/button'
import { formatElapsed } from '@/lib/format'
import type { Account } from '@/lib/types'
import { cn } from '@/lib/utils'

interface SyncButtonProps {
  accounts: Pick<Account, 'id' | 'lastSyncedAt' | 'platform'>[]
}

/** A leitura mais antiga é a que diz até quando os números da tela valem. */
const describeAge = (accounts: SyncButtonProps['accounts']): string | null => {
  const synced = accounts.flatMap(({ lastSyncedAt }) => (lastSyncedAt === null ? [] : [lastSyncedAt]))
  return synced.length === 0 ? null : `Atualizado ${formatElapsed(Math.min(...synced))}`
}

export const SyncButton = ({ accounts: allAccounts }: SyncButtonProps): ReactNode => {
  const { syncing, failed, sync } = useSync()
  const accounts = allAccounts.filter(({ platform }) => platform === 'tiktok')
  const busy = accounts.some(({ id }) => syncing.has(id))
  if (accounts.length === 0) return null
  return (
    <>
      {/* Em tela estreita só aparece quando há algo acontecendo. */}
      <span role="status" className={cn('mr-1 text-sm text-muted-foreground tabular-nums', !busy && !failed && 'hidden @lg/main:inline', failed && 'text-destructive')}>
        {busy ? 'Lendo o TikTok…' : failed ? 'A atualização falhou' : describeAge(accounts)}
      </span>
      <Button variant="outline" disabled={busy} focusableWhenDisabled onClick={() => void sync(accounts.map(({ id }) => id))}>
        <RefreshCwIcon data-icon="inline-start" className={cn(busy && 'animate-spin')} />Atualizar
      </Button>
    </>
  )
}
