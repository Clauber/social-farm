// @vitest-environment jsdom
import '@/test/dom'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SidebarProvider } from '@/components/ui/sidebar'
import { TooltipProvider } from '@/components/ui/tooltip'
import { UpdateButton } from '@/components/update-button'
import { type Result, failure, success } from '@/lib/result'
import type { UpdateStatus } from '@/server/update'
import { renderAt } from '@/test/render-at'

const change = { title: 'Refina o visual', url: 'https://github.com/dona/farm/pull/2' }
const status = (overrides: Partial<UpdateStatus> = {}): Result<UpdateStatus> =>
  success({ changes: [change], blocked: null, error: null, ...overrides })

/** Aqui o servidor é de mentira: o de verdade consultaria o GitHub e fecharia o processo. */
const show = (check: Result<UpdateStatus>, update: Result<number> = success(1)): string[] => {
  const calls: string[] = []
  vi.stubGlobal('fetch', async (address: string) => {
    calls.push(address)
    if (address.endsWith('checkUpdateAction')) return Response.json(check)
    if (address.endsWith('updatePanelAction')) return Response.json(update)
    return Response.json({ pid: 1 })
  })
  renderAt(<TooltipProvider><SidebarProvider><UpdateButton /></SidebarProvider></TooltipProvider>)
  return calls
}
const openDialog = async (): Promise<void> => userEvent.click(screen.getByRole('button', { name: /Atualizações/ }))

describe('botão de atualizações', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  })
  afterEach(() => vi.unstubAllGlobals())

  it('conta e lista o que há de novo', async () => {
    show(status())
    expect(await screen.findByRole('button', { name: /Atualizações\s*1/ })).toBeVisible()
    await openDialog()
    expect(await screen.findByRole('link', { name: 'Refina o visual' })).toHaveAttribute('href', change.url)
  })

  it('diz quando já está em dia', async () => {
    show(status({ changes: [] }))
    await openDialog()
    expect(await screen.findByText('O painel já está na versão mais recente.')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Atualizar agora' })).toBeNull()
  })

  it('explica o impedimento e não deixa atualizar', async () => {
    show(status({ blocked: 'Há uma sessão em andamento.' }))
    await openDialog()
    expect(await screen.findByText('Há uma sessão em andamento.')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Atualizar agora' })).toHaveAttribute('aria-disabled', 'true')
  })

  it('mostra a falha da consulta', async () => {
    show(failure('Não consegui consultar o GitHub.'))
    await openDialog()
    expect(await screen.findByText('Não consegui consultar o GitHub.')).toBeVisible()
  })

  it('marca na barra a atualização que falhou', async () => {
    show(status({ error: 'A versão nova não instalou.' }))
    expect(await screen.findByText('falhou')).toBeVisible()
    await openDialog()
    expect(await screen.findByText('A versão nova não instalou.')).toBeVisible()
  })

  it('mostra o andamento e espera o painel voltar', async () => {
    const calls = show(status())
    await openDialog()
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Atualizar agora' })).not.toHaveAttribute('aria-disabled', 'true'))
    await userEvent.click(screen.getByRole('button', { name: 'Atualizar agora' }))
    expect(await screen.findByText(/voltar sozinho/)).toBeVisible()
    await vi.waitFor(() => expect(calls).toContain('/api/processo'), { timeout: 3000 })
  })

  it('volta ao normal quando o servidor recusa', async () => {
    show(status(), failure('O painel já está na versão mais recente.'))
    await openDialog()
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Atualizar agora' })).not.toHaveAttribute('aria-disabled', 'true'))
    await userEvent.click(screen.getByRole('button', { name: 'Atualizar agora' }))
    expect(await screen.findByText('O painel já está na versão mais recente.')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Atualizar agora' })).toBeVisible()
  })
})
