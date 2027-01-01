import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { type LoaderFunction, createMemoryRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'

interface RenderedPage {
  /** Endereço em que a navegação parou. */
  address: () => string
}

/** Desenha um componente como parte de uma página, para links, navegação e atualização dos dados funcionarem. */
export const renderAt = (ui: ReactNode, initialAddress = '/', loader?: LoaderFunction): RenderedPage => {
  const router = createMemoryRouter([{ path: '*', element: ui, loader, HydrateFallback: () => null }], { initialEntries: [initialAddress] })
  render(<RouterProvider router={router} />)
  return { address: () => router.state.location.pathname + router.state.location.search }
}
