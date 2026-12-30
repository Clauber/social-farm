import { type ReactElement, type ReactNode, useState } from 'react'
import { PendingButton } from '@/components/pending-button'
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader,
  AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { FieldError } from '@/components/ui/field'
import { useAction } from '@/hooks/use-action'
import type { Result } from '@/lib/result'

interface ConfirmDialogProps {
  trigger: ReactElement
  title: string
  message: string
  confirmLabel: string
  action: () => Promise<Result<null>>
  onDone?: () => void
}

/** Pede confirmação antes de apagar algo. A janela só fecha quando a ação dá certo. */
export const ConfirmDialog = ({ trigger, title, message, confirmLabel, action, onDone }: ConfirmDialogProps): ReactNode => {
  const [open, setOpen] = useState(false)
  const { pending, error, run } = useAction(action, () => {
    setOpen(false)
    onDone?.()
  })
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger render={trigger} />
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{message}</AlertDialogDescription>
        </AlertDialogHeader>
        {error && <FieldError>{error}</FieldError>}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancelar</AlertDialogCancel>
          <PendingButton variant="destructive" pending={pending} onClick={run}>{confirmLabel}</PendingButton>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
