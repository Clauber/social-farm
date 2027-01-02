import { type ReactNode, useId, useState } from 'react'
import { useController, useWatch } from 'react-hook-form'
import { DialogForm, FormDialog } from '@/components/form/form-dialog'
import { DraftMediaField } from '@/components/form/draft-media-field'
import { SelectField } from '@/components/form/select-field'
import { TextField, TextareaField } from '@/components/form/text-field'
import { useActionForm } from '@/components/form/use-action-form'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { createDraftAction, generateDraftAction } from '@/lib/actions'
import { useAction } from '@/hooks/use-action'
import { PendingButton } from '@/components/pending-button'
import { Badge } from '@/components/ui/badge'
import { FieldError } from '@/components/ui/field'
import type { DraftRequest } from '@/schemas/voice'
import { KIND_LABELS } from '@/lib/draft-review'
import { DRAFT_KINDS, type DraftContent, type DraftKind } from '@/lib/drafts'
import { reviewCreateSchema } from '@/schemas/review'
import type { ReviewScreen } from '@/server/screens'

const EMPTY_CONTENT: Record<DraftKind, DraftContent> = {
  photo: { kind: 'photo', payload: { caption: '', media: [] } },
  carousel: { kind: 'carousel', payload: { caption: '', media: [] } },
  reel: { kind: 'reel', payload: { caption: '', media: [] } },
  story: { kind: 'story', payload: { caption: '', media: [] } },
  comment: { kind: 'comment', payload: { targetPostUrl: '', body: '' } },
  reply: { kind: 'reply', payload: { ownPostUrl: '', commentAuthor: '', commentText: '', body: '' } },
}
const SELECT_CLASS = 'h-9 w-full rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring'

const generationRequest = (content: DraftContent, context: string): DraftRequest => {
  if (content.kind === 'comment') return { kind: 'comment', context: { postCaption: context, visibleComments: [] } }
  if (content.kind === 'reply') return { kind: 'reply', context: { ourPost: context, comment: content.payload.commentText } }
  return { kind: content.kind, context: { brief: context } }
}

const DraftComposer = ({ personaId, accounts, onCreated, close }: {
  personaId: number
  accounts: ReviewScreen['accounts']
  onCreated: (id: number) => void
  close: () => void
}): ReactNode => {
  const [uploading, setUploading] = useState(false)
  const [idempotencyKey] = useState(() => crypto.randomUUID())
  const formatId = useId()
  const form = useActionForm({
    schema: reviewCreateSchema,
    defaultValues: { personaId, accountId: accounts[0]?.id ?? null, content: EMPTY_CONTENT.photo, idempotencyKey, generationContext: '' },
    action: ({ generationContext: _context, modelText, ...draft }) => createDraftAction(modelText ? { ...draft, modelText } : draft),
    onSuccess: (draft) => { onCreated(draft.id); close() },
  })
  const { field: content } = useController({ control: form.control, name: 'content' })
  const currentContent = useWatch({ control: form.control, name: 'content' })
  const { field: modelText } = useController({ control: form.control, name: 'modelText' })
  const { field: context } = useController({ control: form.control, name: 'generationContext' })
  const generate = useAction(() => generateDraftAction({ personaId, request: generationRequest(currentContent, context.value) }), (result) => {
    const next = structuredClone(currentContent)
    if ('body' in next.payload) next.payload.body = result.text
    else next.payload.caption = result.text
    content.onChange(next)
    modelText.onChange(result.text)
  })
  const kind = currentContent.kind
  const threaded = kind === 'comment' || kind === 'reply'
  return (
    <DialogForm form={form} submitLabel="Criar rascunho" disabled={uploading || generate.pending || accounts.length === 0}>
      <fieldset disabled={uploading || form.pending || generate.pending} className="flex min-w-0 flex-col gap-4">
        <SelectField control={form.control} name="accountId" label="Conta do Instagram" options={accounts.map(({ id, handle }) => ({ value: id, label: '@' + handle }))} />
        {!accounts.length && <p className="text-sm text-muted-foreground">Adicione uma conta do Instagram à persona antes de criar o rascunho.</p>}
        <Field>
          <FieldLabel htmlFor={formatId}>Formato do rascunho</FieldLabel>
          <select id={formatId} className={SELECT_CLASS} value={kind} onChange={(event) => { content.onChange(structuredClone(EMPTY_CONTENT[event.currentTarget.value as DraftKind])); modelText.onChange(undefined); context.onChange('') }}>
            {DRAFT_KINDS.map((value) => <option key={value} value={value}>{KIND_LABELS[value]}</option>)}
          </select>
        </Field>
        <TextareaField control={form.control} name="generationContext" label="Contexto" rows={2} />
        <p className="text-xs text-muted-foreground">{threaded ? 'Informe a legenda do post. Para respostas, preencha também o comentário recebido abaixo.' : 'Descreva o conteúdo e o que deseja dizer na legenda.'}</p>
        <PendingButton type="button" variant="outline" pending={generate.pending} onClick={generate.run}>Gerar texto</PendingButton>
        {generate.error && <FieldError>{generate.error}</FieldError>}
        {modelText.value && <Badge variant="secondary">Saída do modelo</Badge>}
        {threaded ? (
          <>
            <TextField control={form.control} name={kind === 'comment' ? 'content.payload.targetPostUrl' : 'content.payload.ownPostUrl'} label={kind === 'comment' ? 'URL do post de outra conta' : 'URL do nosso post'} type="url" />
            {kind === 'reply' && <><TextField control={form.control} name="content.payload.commentAuthor" label="Autor do comentário" /><TextareaField control={form.control} name="content.payload.commentText" label="Comentário recebido" rows={2} /></>}
            <TextareaField control={form.control} name="content.payload.body" label={kind === 'comment' ? 'Texto do comentário' : 'Texto da resposta'} rows={4} />
          </>
        ) : (
          <>
            <TextareaField control={form.control} name="content.payload.caption" label="Legenda do rascunho" rows={4} />
            <DraftMediaField key={kind} control={form.control} personaId={personaId} kind={kind} uploading={uploading} onUploading={setUploading} />
          </>
        )}
        <p className="text-xs text-muted-foreground">Cria um rascunho sem aprovar nem publicar. Depois, envie para revisão.</p>
      </fieldset>
    </DialogForm>
  )
}

const NewDraftContent = ({ personas, accounts, close, onCreated }: Pick<ReviewScreen, 'personas' | 'accounts'> & {
  close: () => void
  onCreated: (id: number) => void
}): ReactNode => {
  const [personaId, setPersonaId] = useState(personas[0]?.id ?? 0)
  const id = useId()
  if (!personas.length) return <p className="text-sm text-muted-foreground">Crie uma persona na Visão geral antes de preparar rascunhos.</p>
  return (
    <div className="flex min-h-0 flex-col gap-4">
      <Field>
        <FieldLabel htmlFor={id}>Persona do rascunho</FieldLabel>
        <select id={id} value={personaId} onChange={(event) => setPersonaId(Number(event.currentTarget.value))} className={SELECT_CLASS}>
          {personas.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      </Field>
      <DraftComposer key={personaId} personaId={personaId} accounts={accounts.filter((account) => account.personaId === personaId)} close={close} onCreated={onCreated} />
    </div>
  )
}

export const NewDraft = ({ personas, accounts, onCreated }: Pick<ReviewScreen, 'personas' | 'accounts'> & {
  onCreated: (id: number) => void
}): ReactNode => (
  <FormDialog title="Novo rascunho" trigger={<Button>Novo rascunho</Button>}>
    {(close) => <NewDraftContent personas={personas} accounts={accounts} close={close} onCreated={onCreated} />}
  </FormDialog>
)
