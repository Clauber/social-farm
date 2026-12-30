import { ArrowLeftIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { type PageLink, useListOrigin } from '@/components/list-origin'
import {
  Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'
import { buttonVariants } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { SidebarTrigger } from '@/components/ui/sidebar'
import { cn } from '@/lib/utils'

interface PageProps {
  title: string
  /** Título da aba do navegador, quando o da página não basta. */
  tabTitle?: string
  /** Lista de onde esta página faz parte. Com ela, o título vira caminho, aparece o botão de voltar e quem chama põe o `h1` no conteúdo. */
  parent?: PageLink
  /** Botões do canto direito. */
  actions?: ReactNode
  children: ReactNode
}

/** Moldura de toda página: barra do topo e área de conteúdo, que os filhos medem com `@container/main`. */
export const Page = ({ title, tabTitle = `${title} · Social Farming`, parent, actions, children }: PageProps): ReactNode => {
  const back = useListOrigin(parent)
  return (
    <div className="@container/main flex flex-1 flex-col">
      <title>{tabTitle}</title>
      <header className="flex min-h-14 flex-wrap items-center gap-2 border-b px-4 py-2">
        <SidebarTrigger className="-ml-1" />
        <Separator orientation="vertical" className="mr-2 data-vertical:h-4 data-vertical:self-auto" />
        {back ? (
          <Breadcrumb className="min-w-0 flex-[1_1_12rem]">
            <BreadcrumbList className="flex-nowrap">
              <BreadcrumbItem className="shrink-0"><BreadcrumbLink render={<Link to={back.href} />}>{back.label}</BreadcrumbLink></BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem className="min-w-0"><BreadcrumbPage className="truncate">{title}</BreadcrumbPage></BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        ) : <h1 className="font-medium">{title}</h1>}
        {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      <div className="mx-auto flex w-full max-w-[90rem] flex-1 flex-col gap-6 p-4 @3xl/main:p-6">
        {back && (
          <Link
            to={back.href}
            aria-label={`Voltar para ${back.label}`}
            className={cn(buttonVariants({ variant: 'ghost' }), '-mt-2 -mb-3 -ml-2 self-start pl-2 text-muted-foreground')}
          >
            <ArrowLeftIcon aria-hidden />Voltar
          </Link>
        )}
        {children}
      </div>
    </div>
  )
}
