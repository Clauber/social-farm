// @vitest-environment jsdom
import '@/test/dom'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, expect, it } from 'vitest'
import { AccountList } from '@/components/account-list'
import { SyncProvider } from '@/components/sync-provider'
import { TooltipProvider } from '@/components/ui/tooltip'
import { renderAt } from '@/test/render-at'

const dir = mkdtempSync(path.join(tmpdir(), 'ugc-contas-'))
process.env.UGC_DATA_DIR = dir
const store = await import('@/server/store')
const { getDb } = await import('@/server/db')
const { connectPanelServer } = await import('@/test/panel-server')
const { panelScreen, warmupScreen } = await import('@/server/screens')
connectPanelServer()

afterAll(() => {
  getDb().close()
  rmSync(dir, { recursive: true })
})

it('liga o mesmo @ nas duas redes, separa o aquecimento e só sincroniza o TikTok', async () => {
  const personaId = store.insertPersona('Ana', '')
  const tiktok = store.insertAccount(personaId, 'ana')
  store.setMarkedWarm(tiktok, Math.floor(Date.now() / 1000))
  const user = userEvent.setup()
  renderAt(
    <TooltipProvider>
      <SyncProvider staleAccountIds={[]}><AccountList personaId={personaId} accounts={store.listAccounts()} devices={store.listDevices()} /></SyncProvider>
    </TooltipProvider>,
  )
  await user.click(screen.getByRole('button', { name: 'Ligar conta' }))
  const dialog = within(screen.getByRole('dialog'))
  await user.click(dialog.getByRole('radio', { name: 'Instagram' }))
  await user.type(dialog.getByLabelText('@ ou link do perfil'), 'https://instagram.com/Ana/')
  await user.click(dialog.getByRole('button', { name: 'Ligar conta' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

  const instagram = store.findAccountByHandle('ana', 'instagram')
  expect(instagram?.personaId).toBe(personaId)
  expect(warmupScreen()).toMatchObject({
    pendingToday: 1,
    phoneAccounts: [
      { id: instagram?.id, platform: 'instagram', handle: 'ana', reason: '' },
      { id: tiktok, platform: 'tiktok', handle: 'ana', reason: 'Já aquecida' },
    ],
  })
  expect(panelScreen().staleAccountIds).toEqual([tiktok])
  expect(() => store.insertAccount(personaId, 'ana', 'instagram')).toThrow()
})
