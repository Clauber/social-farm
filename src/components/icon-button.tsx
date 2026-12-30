import type { ComponentProps, ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

interface IconButtonProps extends ComponentProps<typeof Button> {
  label: string
}

/** Botão só com ícone. O nome aparece ao parar o mouse e é lido pelo leitor de tela. */
export const IconButton = ({ label, children, ...props }: IconButtonProps): ReactNode => (
  <Tooltip>
    <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label={label} {...props} />}>{children}</TooltipTrigger>
    <TooltipContent>{label}</TooltipContent>
  </Tooltip>
)
