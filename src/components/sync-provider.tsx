import { type ReactNode, createContext, use, useCallback, useEffect, useMemo, useState } from 'react'
import { useRevalidator } from 'react-router'

interface SyncState {
  syncing: ReadonlySet<number>
  failed: boolean
  sync: (accountIds: number[]) => Promise<void>
}

const SyncContext = createContext<SyncState | null>(null)

export const useSync = (): SyncState => {
  const state = use(SyncContext)
  if (!state) throw new Error('useSync precisa estar dentro de SyncProvider')
  return state
}

const without = (current: ReadonlySet<number>, removed: number[]): ReadonlySet<number> => {
  const next = new Set(current)
  for (const id of removed) next.delete(id)
  return next
}

interface SyncProviderProps {
  staleAccountIds: number[]
  children: ReactNode
}

export const SyncProvider = ({ staleAccountIds, children }: SyncProviderProps): ReactNode => {
  const { revalidate } = useRevalidator()
  const [syncing, setSyncing] = useState<ReadonlySet<number>>(new Set())
  const [failed, setFailed] = useState(false)

  const sync = useCallback(async (accountIds: number[]): Promise<void> => {
    if (accountIds.length === 0) return
    setFailed(false)
    setSyncing((current) => new Set([...current, ...accountIds]))
    try {
      const response = await fetch('/api/sync', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ accountIds }),
      })
      if (!response.ok) throw new Error(`Atualização falhou com HTTP ${response.status}`)
    } catch (error) {
      console.error(error)
      setFailed(true)
    } finally {
      setSyncing((current) => without(current, accountIds))
      void revalidate()
    }
  }, [revalidate])

  const staleKey = staleAccountIds.join(',')
  useEffect(() => {
    if (staleKey) void sync(staleKey.split(',').map(Number))
  }, [staleKey, sync])

  const state = useMemo(() => ({ syncing, failed, sync }), [syncing, failed, sync])
  return <SyncContext value={state}>{children}</SyncContext>
}
