// @vitest-environment jsdom
import '@/test/dom'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, describe, expect, it } from 'vitest'
import { renderAt } from '@/test/render-at'

const dir = mkdtempSync(path.join(tmpdir(), 'ugc-aquecimento-'))
process.env.UGC_DATA_DIR = dir
const store = await import('@/server/store')
const { getDb } = await import('@/server/db')
const { connectPanelServer } = await import('@/test/panel-server')
const { toDateTimeInput } = await import('@/lib/dates')
const { DeleteWarmup, EditWarmup, RegisterWarmup } = await import('@/components/warmup-dialogs')

const at = (hour: number): Date => new Date(2026, 0, 10, hour)
// O campo de data e hora não aceita digitação tecla a tecla no jsdom.
const setStart = (date: Date): boolean => fireEvent.change(screen.getByLabelText('Começou em'), { target: { value: toDateTimeInput(date) } })
const closed = (): Promise<void> => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

describe('aquecimentos', () => {
  const accountId = store.insertAccount(store.insertPersona('Bia', ''), 'bia')
  const account = { id: accountId, platform: 'tiktok', handle: 'bia' } as const

  connectPanelServer()

  afterAll(() => {
    getDb().close()
    rmSync(dir, { recursive: true })
  })

  it('registra com os campos em branco valendo zero', async () => {
    const user = userEvent.setup()
    renderAt(<RegisterWarmup account={account} />)
    await user.click(screen.getByRole('button', { name: 'Registrar aquecimento de @bia no TikTok' }))
    await waitFor(() => expect(screen.getByLabelText('Duração (min)')).toHaveFocus())
    setStart(at(10))
    await user.keyboard('15')
    await user.type(screen.getByLabelText('Curtidas'), '4')
    await user.click(screen.getByRole('button', { name: 'Registrar aquecimento' }))
    await closed()
    expect(store.listWarmupSessions()).toMatchObject([
      { accountId, startedAt: at(10).getTime() / 1000, minutes: 15, likes: 4, comments: 0, videosWatched: 0, warning: '' },
    ])
  })

  it('aponta o horário que a conta já usou', async () => {
    const user = userEvent.setup()
    renderAt(<RegisterWarmup account={account} />)
    await user.click(screen.getByRole('button', { name: 'Registrar aquecimento de @bia no TikTok' }))
    await user.type(screen.getByLabelText('Duração (min)'), '5')
    setStart(at(10))
    await user.click(screen.getByRole('button', { name: 'Registrar aquecimento' }))
    expect(await screen.findByText('Esta conta já tem um aquecimento nesse horário.')).toBeVisible()
    expect(screen.getByLabelText('Começou em')).toBeInvalid()
    expect(store.listWarmupSessions()).toHaveLength(1)
  })

  it('abre a edição com o que foi salvo e grava só a mudança', async () => {
    const user = userEvent.setup()
    const [session] = store.listWarmupSessions()
    if (!session) throw new Error('faltou a sessão do primeiro teste')
    renderAt(<EditWarmup session={session} platform="tiktok" />)
    await user.click(screen.getByRole('button', { name: 'Editar aquecimento' }))
    expect(screen.getByLabelText('Começou em')).toHaveValue(toDateTimeInput(at(10)))
    expect(screen.getByLabelText('Duração (min)')).toHaveValue(15)
    expect(screen.getByLabelText('Comentários')).toHaveValue(null)
    await user.type(screen.getByLabelText('Aviso do TikTok'), 'Rápido demais')
    await user.click(screen.getByRole('button', { name: 'Salvar' }))
    await closed()
    expect(store.listWarmupSessions()).toEqual([{ ...session, warning: 'Rápido demais' }])
  })

  it('só apaga depois da confirmação', async () => {
    const user = userEvent.setup()
    const [session] = store.listWarmupSessions()
    renderAt(<DeleteWarmup sessionId={session?.id ?? 0} />)
    await user.click(screen.getByRole('button', { name: 'Excluir aquecimento' }))
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancelar' }))
    expect(store.listWarmupSessions()).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: 'Excluir aquecimento' }))
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Excluir aquecimento' }))
    await waitFor(() => expect(store.listWarmupSessions()).toHaveLength(0))
  })
})
