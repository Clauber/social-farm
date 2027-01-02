import { type ReactNode, useState } from 'react'
import { DialogForm, FormDialog } from '@/components/form/form-dialog'
import { SelectField } from '@/components/form/select-field'
import { TextField, TextareaField } from '@/components/form/text-field'
import { useActionForm } from '@/components/form/use-action-form'
import { PendingButton } from '@/components/pending-button'
import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/field'
import { useAction } from '@/hooks/use-action'
import { capturePostAction, createDraftAction, dryRunDraftAction } from '@/lib/actions'
import { draftMediaUrl } from '@/lib/draft-review'
import type { Draft } from '@/lib/drafts'
import type { DryRunResult, PostCapture } from '@/lib/post-capture'
import { capturePostSchema } from '@/schemas/post-capture'
import { reviewCreateSchema } from '@/schemas/review'
import type { ReviewScreen } from '@/server/screens'

export const DraftDryRun = ({ draft, results }: { draft: Draft; results: DryRunResult[] }): ReactNode => {
  const action = useAction(() => dryRunDraftAction({ personaId: draft.personaId, draftId: draft.id, revision: draft.revision }))
  return <section aria-label="Ensaio no celular" className="space-y-3 border-t pt-4">
    <PendingButton variant="outline" pending={action.pending} onClick={action.run} disabled={draft.status !== 'queued'}>Ensaio até antes de Compartilhar</PendingButton>
    <p className="text-xs text-muted-foreground">O ensaio para antes de Compartilhar e descarta o conteúdo no celular. A publicação permanece na fila.</p>
    {action.error && <FieldError>{action.error}</FieldError>}
    {results.map((result) => <details key={result.id} open={result === results[0]} className="space-y-2 rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer font-medium">Ensaio da revisão {result.revision}</summary>
      {result.screenshot && <img src={draftMediaUrl(result.screenshot)} alt="Tela do ensaio antes de Compartilhar" className="max-h-96 rounded-lg object-contain" />}
      <p>Rótulo de IA: {result.aiLabel?.checked ? 'ativado e conferido' : result.aiLabel?.offered === false ? 'não oferecido' : 'não confirmado'}</p>
      {result.aiLabel?.screenshot && <a href={draftMediaUrl(result.aiLabel.screenshot)} target="_blank" rel="noreferrer" className="text-primary underline">Ver conferência do rótulo de IA</a>}
      <p className="whitespace-pre-wrap wrap-anywhere">Legenda lida: {result.captionReadback ?? 'não confirmada'}</p>
      {result.stopScreen && <p>Última tela: {({ 'post-caption': 'Nova publicação', 'reel-share': 'Compartilhar Reel', 'story-editor': 'Editor do Story' } as Record<string, string>)[result.stopScreen] ?? 'Tela não reconhecida'}</p>}
      {result.stopReason && <p role="alert" className="text-destructive">{result.stopReason}</p>}
      {(!result.cleanup.discarded || !result.cleanup.mediaDeleted || !result.cleanup.closed) && <p role="alert" className="text-destructive">A limpeza não foi confirmada. Confira o aparelho antes de outro ensaio.</p>}
    </details>)}
  </section>
}

const CaptureForm = ({ personaId, accounts, close }: { personaId: number; accounts: ReviewScreen['accounts']; close: () => void }): ReactNode => {
  const form = useActionForm({ schema: capturePostSchema, defaultValues: { personaId, accountId: accounts[0]?.id ?? 0, url: '' }, action: capturePostAction, onSuccess: close })
  return <DialogForm form={form} submitLabel="Capturar post" disabled={!accounts.length}>
    <SelectField control={form.control} name="accountId" label="Conta para revisar o post" options={accounts.map(({ id, handle }) => ({ value: id, label: '@' + handle }))} />
    <TextField control={form.control} name="url" label="URL do post a revisar" type="url" />
    <p className="text-sm text-muted-foreground">Abre somente o post escolhido e captura a legenda e os comentários visíveis. Nenhum comentário é enviado.</p>
  </DialogForm>
}
const CaptureSelection = ({ personas, accounts, close }: Pick<ReviewScreen, 'personas' | 'accounts'> & { close: () => void }): ReactNode => {
  const [personaId, setPersonaId] = useState(personas[0]?.id ?? 0)
  return <div className="space-y-4">
    <label className="flex flex-col gap-2 text-sm">Persona da captura
      <select value={personaId} onChange={(event) => setPersonaId(Number(event.currentTarget.value))} className="h-9 rounded-lg border bg-background px-2">
        {personas.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select>
    </label>
    <CaptureForm key={personaId} personaId={personaId} accounts={accounts.filter((account) => account.personaId === personaId)} close={close} />
  </div>
}
const CommentFromCapture = ({ capture, close, onCreated }: { capture: PostCapture; close: () => void; onCreated: (id: number) => void }): ReactNode => {
  const [idempotencyKey] = useState(() => crypto.randomUUID())
  const form = useActionForm({
    schema: reviewCreateSchema,
    defaultValues: { personaId: capture.personaId, accountId: capture.accountId, idempotencyKey,
      content: { kind: 'comment', payload: { targetPostUrl: capture.url, captureId: capture.id, body: '' } }, generationContext: capture.caption },
    action: ({ generationContext: _context, ...values }) => createDraftAction(values),
    onSuccess: (draft) => { onCreated(draft.id); close() },
  })
  return <DialogForm form={form} submitLabel="Criar comentário para revisão">
    <p className="whitespace-pre-wrap text-sm">{capture.caption}</p>
    <TextareaField control={form.control} name="content.payload.body" label="Texto do comentário" rows={4} />
    <p className="text-sm text-muted-foreground">O dono revisa e copia este comentário manualmente.</p>
  </DialogForm>
}
export const PostCaptures = ({ personas, accounts, captures, onCreated }: Pick<ReviewScreen, 'personas' | 'accounts'> & { captures: PostCapture[]; onCreated: (id: number) => void }): ReactNode => (
  <section aria-label="Posts revisados" className="space-y-3 rounded-xl border p-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Posts revisados</h2>
      <FormDialog title="Revisar post" trigger={<Button variant="outline" disabled={!personas.length}>Revisar post</Button>}>{(close) => <CaptureSelection personas={personas} accounts={accounts} close={close} />}</FormDialog>
    </div>
    {!captures.length && <p className="text-sm text-muted-foreground">Escolha um post do Instagram para preparar um comentário com a legenda e os comentários visíveis.</p>}
    {captures.map((capture) => <details key={capture.id} className="space-y-3 rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer font-medium">{personas.find(({ id }) => id === capture.personaId)?.name} · Captura #{capture.id}</summary>
      <a href={capture.url} target="_blank" rel="noreferrer" className="block text-primary underline">Ver post no Instagram</a>
      <img src={draftMediaUrl(capture.screenshot)} alt={`Captura do post #${capture.id}`} className="max-h-96 rounded-lg object-contain" />
      <p className="whitespace-pre-wrap wrap-anywhere">{capture.caption}</p>
      <ul aria-label="Comentários visíveis" className="list-inside list-disc space-y-1">{capture.comments.map((comment, index) => <li key={index} className="whitespace-pre-wrap wrap-anywhere">{comment}</li>)}</ul>
      <FormDialog title="Comentário da captura" trigger={<Button variant="outline">Preparar comentário</Button>}>{(close) => <CommentFromCapture capture={capture} close={close} onCreated={onCreated} />}</FormDialog>
    </details>)}
  </section>
)
