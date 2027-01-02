import { type ReactNode, useState } from 'react'
import { useRevalidator } from 'react-router'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { DialogForm, FormDialog } from '@/components/form/form-dialog'
import { ScheduleField } from '@/components/form/schedule-field'
import { TextField, TextareaField } from '@/components/form/text-field'
import { useActionForm } from '@/components/form/use-action-form'
import { PendingButton } from '@/components/pending-button'
import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/field'
import { useAction } from '@/hooks/use-action'
import {
  approveDraftAction, editDraftAction, markDraftPostedAction, rejectDraftAction, requeueDraftAction,
  requestDraftChangesAction, resolveDraftPublishedAction, submitDraftAction, withdrawDraftApprovalAction,
} from '@/lib/actions'
import { isManualDraft } from '@/lib/draft-review'
import type { Draft, DraftContent, DraftResult } from '@/lib/drafts'
import { type Result, success } from '@/lib/result'
import { approveDraftSchema, resolveDraftSchema, type DraftCommandInput } from '@/schemas/drafts'
import { reviewEditSchema, reviewNoteSchema } from '@/schemas/review'

type DraftWork = () => Promise<DraftResult<Draft>>
type Perform = (work: DraftWork) => Promise<DraftResult<Draft>>
interface FormProps { draft: Draft; perform: Perform; close: () => void }
const commandOf = (draft: Draft): DraftCommandInput => ({ personaId: draft.personaId, draftId: draft.id, revision: draft.revision })

const EditReviewForm = ({ draft, perform, close }: FormProps): ReactNode => {
  const form = useActionForm({
    schema: reviewEditSchema,
    defaultValues: { ...commandOf(draft), content: { kind: draft.kind, payload: draft.payload } as DraftContent },
    action: (values) => perform(() => editDraftAction(values)),
    onSuccess: close,
  })
  return (
    <DialogForm form={form} submitLabel="Salvar texto">
      <TextareaField control={form.control} name={isManualDraft(draft) ? 'content.payload.body' : 'content.payload.caption'} label="Texto do rascunho" rows={6} />
      <p className="text-sm text-muted-foreground">Salvar devolve o item para Rascunho. Envie para revisão e aprove o texto final antes da publicação.</p>
    </DialogForm>
  )
}

const ApproveReviewForm = ({ draft, perform, close }: FormProps): ReactNode => {
  const form = useActionForm({
    schema: approveDraftSchema,
    defaultValues: { ...commandOf(draft), scheduledAt: draft.scheduledAt },
    action: (values) => perform(() => approveDraftAction(values)),
    onSuccess: close,
  })
  return (
    <DialogForm form={form} submitLabel="Confirmar aprovação">
      {isManualDraft(draft)
        ? <p className="text-sm text-muted-foreground">Este texto fica pronto para você copiar e postar manualmente. O celular não publica comentários nem respostas.</p>
        : <><ScheduleField control={form.control} name="scheduledAt" /><p className="text-sm text-muted-foreground">A aprovação libera este conteúdo para publicação no Android da conta de destino.</p></>}
    </DialogForm>
  )
}

const NoteReviewForm = ({ draft, perform, close, action, label }: FormProps & {
  action: (input: DraftCommandInput) => Promise<DraftResult<Draft>>
  label: string
}): ReactNode => {
  const form = useActionForm({
    schema: reviewNoteSchema,
    defaultValues: { ...commandOf(draft), note: '' },
    action: (values) => perform(() => action(values)),
    onSuccess: close,
  })
  return (
    <DialogForm form={form} submitLabel={label}>
      <TextareaField control={form.control} name="note" label="Observação para a criadora" rows={4} />
      {draft.status === 'needs_check' && <p className="text-sm text-muted-foreground">Confira primeiro o Instagram e registre a conferência na observação. Uma nova tentativa pode duplicar a publicação. Rejeitar não remove uma publicação do Instagram.</p>}
    </DialogForm>
  )
}

const ResolveReviewForm = ({ draft, perform, close }: FormProps): ReactNode => {
  const form = useActionForm({
    schema: resolveDraftSchema,
    defaultValues: { ...commandOf(draft), platformUrl: '' },
    action: (values) => perform(() => resolveDraftPublishedAction(values)),
    onSuccess: close,
  })
  return <DialogForm form={form} submitLabel="Confirmar publicação"><TextField control={form.control} name="platformUrl" label="Link da publicação" type="url" /></DialogForm>
}

const ActionButton = ({ label, work, perform }: { label: string; work: DraftWork; perform: Perform }): ReactNode => {
  const action = useAction(() => perform(work))
  return <><PendingButton variant="outline" pending={action.pending} onClick={action.run}>{label}</PendingButton>{action.error && <FieldError>{action.error}</FieldError>}</>
}

export const ReviewActions = ({ draft, onFeedback }: { draft: Draft; onFeedback: (text: string, conflict?: boolean) => void }): ReactNode => {
  const { revalidate } = useRevalidator()
  const [copyState, setCopyState] = useState<'copied' | 'failed'>()
  const perform: Perform = async (work) => {
    const result = await work()
    if (!result.ok && result.code === 'conflict') {
      onFeedback('O rascunho mudou enquanto você revisava. A fila foi atualizada. Confira a nova revisão antes de tentar novamente.', true)
      await revalidate()
    } else if (result.ok) onFeedback('Rascunho atualizado.')
    return result
  }
  const confirm = async (work: DraftWork): Promise<Result<null>> => {
    const result = await perform(work)
    return result.ok ? success(null) : result
  }
  const command = commandOf(draft)
  const editable = draft.status === 'draft' || draft.status === 'in_review'
  const withdrawable = draft.status === 'queued' || draft.status === 'failed' || draft.status === 'ready_for_owner'
  const rejectable = draft.status === 'in_review' || draft.status === 'queued' || draft.status === 'failed' || draft.status === 'needs_check'
  const copy = async (): Promise<void> => {
    try { await navigator.clipboard.writeText(draft.finalText); setCopyState('copied') }
    catch { setCopyState('failed') }
  }

  return (
    <section aria-label="Ações do dono" className="space-y-3 border-t pt-4">
      {draft.status === 'publishing' && <p className="text-sm text-muted-foreground">O celular está publicando. Aguarde o resultado para conferir ou tentar novamente.</p>}
      {draft.status === 'draft' && <p className="text-sm text-muted-foreground">Envie o texto final para revisão antes de aprovar.</p>}
      <div className="flex flex-wrap gap-2">
        {editable && <FormDialog title="Editar texto" trigger={<Button variant="outline">Editar texto</Button>}>{(close) => <EditReviewForm draft={draft} perform={perform} close={close} />}</FormDialog>}
        {draft.status === 'draft' && <ActionButton label="Enviar para revisão" work={() => submitDraftAction(command)} perform={perform} />}
        {draft.status === 'in_review' && (
          <>
            <FormDialog title="Aprovar rascunho" trigger={<Button>Aprovar</Button>}>{(close) => <ApproveReviewForm draft={draft} perform={perform} close={close} />}</FormDialog>
            <FormDialog title="Solicitar alterações" trigger={<Button variant="outline">Solicitar alterações</Button>}>{(close) => <NoteReviewForm draft={draft} perform={perform} close={close} action={requestDraftChangesAction} label="Enviar solicitação" />}</FormDialog>
          </>
        )}
        {withdrawable && <ActionButton label="Retirar aprovação" work={() => withdrawDraftApprovalAction(command)} perform={perform} />}
        {rejectable && (
          draft.status === 'needs_check'
            ? <FormDialog title="Rejeitar rascunho" trigger={<Button variant="outline">Rejeitar</Button>}>{(close) => <NoteReviewForm draft={draft} perform={perform} close={close} action={rejectDraftAction} label="Confirmar rejeição" />}</FormDialog>
            : <ConfirmDialog trigger={<Button variant="outline">Rejeitar</Button>} title="Rejeitar rascunho?" message="O conteúdo não será publicado. O rascunho permanece no histórico." confirmLabel="Confirmar rejeição" action={() => confirm(() => rejectDraftAction(command))} />
        )}
        {draft.status === 'needs_check' && <FormDialog title="Recolocar na fila" trigger={<Button variant="outline">Recolocar na fila</Button>}>{(close) => <NoteReviewForm draft={draft} perform={perform} close={close} action={requeueDraftAction} label="Confirmar nova tentativa" />}</FormDialog>}
        {draft.status === 'failed' && <ConfirmDialog trigger={<Button variant="outline">Recolocar na fila</Button>} title="Recolocar na fila?" message="O celular tentará publicar este conteúdo aprovado novamente." confirmLabel="Confirmar nova tentativa" action={() => confirm(() => requeueDraftAction(command))} />}
        {draft.status === 'needs_check' && <FormDialog title="Confirmar como publicado" trigger={<Button>Confirmar como publicado</Button>}>{(close) => <ResolveReviewForm draft={draft} perform={perform} close={close} />}</FormDialog>}
        {isManualDraft(draft) && draft.status === 'ready_for_owner' && (
          <><Button variant="outline" onClick={() => void copy()}>Copiar texto</Button><ConfirmDialog trigger={<Button>Marcar como postado</Button>} title="Já postou no Instagram?" message="Marque somente depois de postar o texto manualmente na conta de destino." confirmLabel="Confirmar postagem manual" action={() => confirm(() => markDraftPostedAction(command))} /></>
        )}
      </div>
      {draft.status === 'publishing' && <div className="flex gap-2"><Button variant="outline" disabled>Retirar aprovação</Button><Button variant="outline" disabled>Rejeitar</Button></div>}
      {copyState === 'copied' && <p role="status" className="text-sm">Texto copiado.</p>}
      {copyState === 'failed' && <FieldError>Não foi possível copiar. Selecione o texto da prévia e copie manualmente.</FieldError>}
    </section>
  )
}
