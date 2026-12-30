import type { CSSProperties, ReactNode } from 'react'
import { Outlet, ScrollRestoration, useLoaderData } from 'react-router'
import { AppSidebar } from '@/components/app-sidebar'
import { ListOriginProvider, scrollKey } from '@/components/list-origin'
import { SyncProvider } from '@/components/sync-provider'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { PanelScreen } from '@/server/screens'

// Largura que mostra inteiro o nome mais comprido das personas de hoje.
const sidebarWidth = { '--sidebar-width': '18rem' } as CSSProperties

/** O componente da barra grava no cookie se ela ficou aberta ou fechada. */
const wasSidebarClosed = (): boolean => document.cookie.split('; ').includes('sidebar_state=false')

export const AppLayout = (): ReactNode => {
  const { navigation, staleAccountIds } = useLoaderData<PanelScreen>()
  return (
    <TooltipProvider>
      <SyncProvider staleAccountIds={staleAccountIds}>
        <SidebarProvider defaultOpen={!wasSidebarClosed()} style={sidebarWidth}>
          <AppSidebar navigation={navigation} />
          <SidebarInset><ListOriginProvider><Outlet /></ListOriginProvider></SidebarInset>
        </SidebarProvider>
      </SyncProvider>
      <ScrollRestoration getKey={scrollKey} />
    </TooltipProvider>
  )
}
