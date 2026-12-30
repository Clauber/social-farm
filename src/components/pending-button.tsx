import type { ComponentProps, ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'

interface PendingButtonProps extends ComponentProps<typeof Button> {
  pending: boolean
}

/** Botão que mostra o andamento da própria ação. Ele guarda o foco enquanto espera; `disabled` puro o perderia. */
export const PendingButton = ({ pending, disabled = false, children, ...props }: PendingButtonProps): ReactNode => (
  <Button disabled={disabled || pending} focusableWhenDisabled {...props}>
    {pending && <Spinner data-icon="inline-start" />}{children}
  </Button>
)
