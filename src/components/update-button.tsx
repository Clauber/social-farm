import { DownloadIcon } from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useState } from 'react'
import { PendingButton } from '@/components/pending-button'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { FieldError } from '@/components/ui/field'
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from '@/components/ui/sidebar'
import { Spinner } from '@/components/ui/spinner'
import { settle } from '@/hooks/use-action'
import { checkUpdateAction, updatePanelAction } from '@/lib/actions'
import type { Result } from '@/lib/result'
import type { UpdateStatus } from '@/server/update'

const CHECK_INTERVAL_MS = 60 * 60_000
const RESTART_POLL_MS = 1000
const RESTART_LIMIT_MS = 5 * 60_000

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const readPid = async (): Promise<number | null> => {
  try {
    const response = await fetch('/api/processo')
    return response.ok ? (await response.json()).pid : null
  } catch {
    // O painel ainda está fechado.
    return null
  }
}

/** Espera outro processo responder no lugar do que fechou. */
const waitForRestart = async (previousPid: number): Promise<boolean> => {
  const deadline = Date.now() + RESTART_LIMIT_MS
  while (Date.now() < deadline) {
    await wait(RESTART_POLL_MS)
    const pid = await readPid()
    if (pid !== null && pid !== previousPid) return true
  }
  return false
}

const ChangeList = ({ changes }: Pick<UpdateStatus, 'changes'>): ReactNode => (
  <ul className="-mx-2 max-h-80 divide-y overflow-y-auto px-2">
    {changes.map(({ title, url }, index) => (
      <li key={index} className="py-3 text-pretty wrap-anywhere first:pt-0 last:pb-0">
        {url ? <a href={url} target="_blank" rel="noreferrer" className="rounded-sm underline-offset-3 hover:underline">{title}</a> : title}
      </li>
    ))}
  </ul>
)

/** Mostra o que entrou na main do GitHub e atualiza o painel sem passar pelo Terminal. */
export const UpdateButton = (): ReactNode => {
  const [open, setOpen] = useState(false)
  const [checking, setChecking] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [result, setResult] = useState<Result<UpdateStatus> | null>(null)
  const [updateError, setUpdateError] = useState<string | null>(null)

  const check = useCallback(async (force: boolean): Promise<void> => {
    setChecking(true)
    setResult(await settle(() => checkUpdateAction(force)))
    setChecking(false)
  }, [])

  useEffect(() => {
    void check(false)
    const timer = setInterval(() => void check(false), CHECK_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [check])

  const changeOpen = (next: boolean): void => {
    setOpen(next)
    if (!next || updating) return
    setUpdateError(null)
    void check(true)
  }

  // Sem `useAction`: ele buscaria os dados da tela com o painel já fechado.
  const update = async (): Promise<void> => {
    setUpdateError(null)
    setUpdating(true)
    const started = await settle(updatePanelAction)
    if (started.ok && await waitForRestart(started.value)) return window.location.reload()
    setUpdateError(started.ok ? 'O painel não voltou. Veja o Terminal e rode pnpm dev de novo.' : started.error)
    setUpdating(false)
  }

  const status = result?.ok ? result.value : null
  const count = status?.changes.length ?? 0
  const badge = status?.error ? 'falhou' : count > 0 ? String(count) : null
  const error = updateError ?? status?.error ?? (result?.ok === false && !checking ? result.error : null)

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton
          tooltip={badge ? `Atualizações: ${badge}` : 'Atualizações'}
          className="font-medium text-muted-foreground"
          onClick={() => changeOpen(true)}
        >
          <DownloadIcon aria-hidden />
          <span className="flex flex-1 items-center justify-between gap-1">
            Atualizações
            {badge && <span className="rounded-full bg-sidebar-accent px-2 py-0.5 text-xs font-semibold text-sidebar-accent-foreground tabular-nums">{badge}</span>}
          </span>
        </SidebarMenuButton>
      </SidebarMenuItem>
      <Dialog open={open} onOpenChange={changeOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Atualizações</DialogTitle></DialogHeader>
          {count > 0 && status && <ChangeList changes={status.changes} />}
          <div role="status" className="text-muted-foreground empty:hidden">
            {updating
              ? 'O painel vai fechar e voltar sozinho. Pode levar alguns minutos.'
              : checking && count === 0
                ? <span className="flex items-center gap-2"><Spinner />Consultando o GitHub…</span>
                : status && (count === 0 ? 'O painel já está na versão mais recente.' : status.blocked)}
          </div>
          {error && !updating && <FieldError>{error}</FieldError>}
          {count > 0 && (
            <DialogFooter>
              <DialogClose render={<Button variant="outline" />}>Fechar</DialogClose>
              <PendingButton pending={updating} disabled={checking || Boolean(status?.blocked)} onClick={() => void update()}>
                {updating ? 'Atualizando…' : 'Atualizar agora'}
              </PendingButton>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </SidebarMenu>
  )
}
