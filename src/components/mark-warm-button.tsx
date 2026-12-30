import { FlameIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { markWarmAction } from '@/lib/actions'
import { PendingButton } from '@/components/pending-button'
import { FieldError } from '@/components/ui/field'
import { useAction } from '@/hooks/use-action'

interface MarkWarmButtonProps {
  accountId: number
  marked: boolean
}

export const MarkWarmButton = ({ accountId, marked }: MarkWarmButtonProps): ReactNode => {
  const { pending, error, run } = useAction(() => markWarmAction(accountId, !marked))
  return (
    <>
      {error && <FieldError>{error}</FieldError>}
      <PendingButton variant="outline" pending={pending} onClick={run}>
        {!pending && <FlameIcon data-icon="inline-start" />}{marked ? 'Desfazer marcação manual' : 'Já está aquecida'}
      </PendingButton>
    </>
  )
}
