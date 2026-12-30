import { PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import type { ReactNode } from 'react'
import { deleteWarmupAction, saveWarmupAction } from '@/lib/actions'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { DialogForm, FormDialog } from '@/components/form/form-dialog'
import { TextField, TextareaField } from '@/components/form/text-field'
import { useActionForm } from '@/components/form/use-action-form'
import { IconButton } from '@/components/icon-button'
import { Button } from '@/components/ui/button'
import { toDateTimeInput } from '@/lib/dates'
import { type Platform, platforms } from '@/lib/platform'
import type { Account, WarmupSession } from '@/lib/types'
import { type SaveWarmupInput, saveWarmupSchema } from '@/schemas/warmup'

const counters = [
  { name: 'videosWatched', label: 'Vídeos até o fim' },
  { name: 'videosPartial', label: 'Vídeos em parte' },
  { name: 'likes', label: 'Curtidas' },
  { name: 'comments', label: 'Comentários' },
  { name: 'follows', label: 'Seguidos' },
  { name: 'saves', label: 'Salvos' },
] as const

const toFormValues = (accountId: number, session?: WarmupSession): SaveWarmupInput => ({
  accountId,
  sessionId: session?.id ?? null,
  startedAt: toDateTimeInput(session ? new Date(session.startedAt * 1000) : new Date()),
  minutes: session?.minutes ?? '',
  // Zero fica vazio, com o 0 de exemplo no fundo, para digitar por cima.
  videosWatched: session?.videosWatched || '',
  videosPartial: session?.videosPartial || '',
  likes: session?.likes || '',
  comments: session?.comments || '',
  follows: session?.follows || '',
  saves: session?.saves || '',
  searches: session?.searches ?? '',
  notes: session?.notes ?? '',
  warning: session?.warning ?? '',
})

interface WarmupFormProps {
  accountId: number
  platform: Platform
  session?: WarmupSession
  onSaved: () => void
}

const WarmupForm = ({ accountId, platform, session, onSaved }: WarmupFormProps): ReactNode => {
  const form = useActionForm({
    schema: saveWarmupSchema,
    defaultValues: toFormValues(accountId, session),
    action: saveWarmupAction,
    onSuccess: onSaved,
  })
  return (
    <DialogForm form={form} submitLabel={session ? 'Salvar' : 'Registrar aquecimento'}>
      <div className="grid gap-3 @xs/field-group:grid-cols-[minmax(0,1fr)_6rem] @sm/field-group:grid-cols-[3fr_2fr]">
        <TextField control={form.control} name="startedAt" label="Começou em" type="datetime-local" />
        <TextField control={form.control} name="minutes" label="Duração (min)" type="number" min={1} autoFocus />
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3">
        {counters.map(({ name, label }) => (
          <TextField key={name} control={form.control} name={name} label={label} type="number" min={0} max={5000} placeholder="0" />
        ))}
      </div>
      <TextField control={form.control} name="searches" label="Buscas feitas" placeholder="receitas rápidas, organização da casa" />
      <TextareaField control={form.control} name="notes" label="O que foi feito" placeholder="Quem seguiu, o que curtiu, o que apareceu no feed" />
      <TextField control={form.control} name="warning" label={`Aviso do ${platforms[platform].name}`} placeholder="Deixe vazio se não apareceu nenhum" />
    </DialogForm>
  )
}

interface RegisterWarmupProps {
  account: Pick<Account, 'id' | 'platform' | 'handle'>
  variant?: 'default' | 'outline'
}

export const RegisterWarmup = ({ account, variant = 'default' }: RegisterWarmupProps): ReactNode => (
  <FormDialog
    title={`Aquecimento de @${account.handle} no ${platforms[account.platform].name}`}
    trigger={<Button variant={variant} aria-label={`Registrar aquecimento de @${account.handle} no ${platforms[account.platform].name}`}><PlusIcon data-icon="inline-start" />Registrar</Button>}
  >
    {(close) => <WarmupForm accountId={account.id} platform={account.platform} onSaved={close} />}
  </FormDialog>
)

interface EditWarmupProps {
  session: WarmupSession
  platform: Platform
}

export const EditWarmup = ({ session, platform }: EditWarmupProps): ReactNode => (
  <FormDialog title="Editar aquecimento" trigger={<IconButton label="Editar aquecimento"><PencilIcon /></IconButton>}>
    {(close) => <WarmupForm accountId={session.accountId} platform={platform} session={session} onSaved={close} />}
  </FormDialog>
)

interface DeleteWarmupProps {
  sessionId: number
}

export const DeleteWarmup = ({ sessionId }: DeleteWarmupProps): ReactNode => (
  <ConfirmDialog
    trigger={<IconButton label="Excluir aquecimento"><Trash2Icon /></IconButton>}
    title="Excluir este aquecimento?"
    message="Ele sai do relatório e da contagem desta conta."
    confirmLabel="Excluir aquecimento"
    action={() => deleteWarmupAction(sessionId)}
  />
)
