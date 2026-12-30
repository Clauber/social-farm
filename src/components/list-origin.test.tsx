// @vitest-environment jsdom
import '@/test/dom'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ListOriginProvider, scrollKey } from '@/components/list-origin'
import { Page } from '@/components/page'
import { SidebarProvider } from '@/components/ui/sidebar'
import { TooltipProvider } from '@/components/ui/tooltip'
import { renderAt } from '@/test/render-at'

const Screens = (): ReactNode => {
  const { pathname } = useLocation()
  if (pathname === '/' || pathname === '/aquecimento') {
    return <Page title="Lista"><Link to="/personas/1?dias=30">Abrir Ana</Link></Page>
  }
  const parent = pathname.startsWith('/personas')
    ? { href: '/?dias=30', label: 'Visão geral' }
    : { href: '/aquecimento', label: 'Aquecimento' }
  return <Page title="Ana" parent={parent}><Link to="/aquecimento/11">Aba do TikTok</Link></Page>
}

const show = (address: string): ReturnType<typeof renderAt> => renderAt(
  <TooltipProvider><SidebarProvider><ListOriginProvider><Screens /></ListOriginProvider></SidebarProvider></TooltipProvider>,
  address,
)
const back = (): HTMLElement => screen.getByRole('link', { name: /^Voltar para/ })

describe('voltar', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  })

  it('não aparece nas listas', () => {
    show('/')
    expect(screen.queryByRole('link', { name: /^Voltar para/ })).toBeNull()
  })

  it('leva à lista da página quando ela foi aberta direto', async () => {
    const { address } = show('/aquecimento/11')
    expect(back()).toHaveAccessibleName('Voltar para Aquecimento')
    await userEvent.click(back())
    expect(address()).toBe('/aquecimento')
  })

  it('leva à lista de origem mesmo depois de trocar de aba', async () => {
    const { address } = show('/?dias=30&ordem=views')
    await userEvent.click(screen.getByText('Abrir Ana'))
    await userEvent.click(screen.getByText('Aba do TikTok'))
    expect(screen.getByRole('link', { name: 'Visão geral' })).toBeVisible()
    await userEvent.click(back())
    expect(address()).toBe('/?dias=30&ordem=views')
  })

  it('volta ao aquecimento quando a persona foi aberta por lá', async () => {
    const { address } = show('/aquecimento')
    await userEvent.click(screen.getByText('Abrir Ana'))
    await userEvent.click(back())
    expect(address()).toBe('/aquecimento')
  })

  it('mantém a ordem da lista e usa o período escolhido na persona', async () => {
    const { address } = show('/?dias=90&ordem=views')
    await userEvent.click(screen.getByText('Abrir Ana'))
    await userEvent.click(back())
    expect(address()).toBe('/?dias=30&ordem=views')
  })

  it('guarda a rolagem das listas pelo caminho e a das outras telas por visita', () => {
    const place = { search: '?dias=7', hash: '', state: null, key: 'abc' }
    expect(scrollKey({ ...place, pathname: '/' } as never)).toBe('/')
    expect(scrollKey({ ...place, pathname: '/personas/1' } as never)).toBe('abc')
  })
})
