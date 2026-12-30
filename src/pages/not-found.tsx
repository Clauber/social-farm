import { SearchXIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Page } from '@/components/page'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'

export const NotFoundPage = (): ReactNode => (
  <Page title="Página não encontrada">
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon"><SearchXIcon /></EmptyMedia>
        <EmptyTitle>Essa página não existe ou foi excluída.</EmptyTitle>
      </EmptyHeader>
      <EmptyContent><Button nativeButton={false} render={<Link to="/" />}>Ver personas</Button></EmptyContent>
    </Empty>
  </Page>
)
