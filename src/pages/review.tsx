import { AlertCircleIcon, CheckCheckIcon, ClockIcon } from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'
import { useLoaderData } from 'react-router'
import { DraftDryRun, PostCaptures } from '@/components/draft-device-review'
import { DraftPreview } from '@/components/draft-preview'
import { NewDraft } from '@/components/new-draft'
import { Page } from '@/components/page'
import { ReviewActions } from '@/components/review-actions'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { EVENT_LABELS, KIND_LABELS, REVIEW_STATUSES, isManualDraft, orderReviewQueue, reviewActor, reviewDate } from '@/lib/draft-review'
import { DRAFT_KINDS, DRAFT_STATUSES, type Draft, type DraftStatus } from '@/lib/drafts'
import type { ReviewScreen } from '@/server/screens'

const StatusBadge = ({ status }: { status: DraftStatus }): ReactNode => (
  <Badge variant={status === 'failed' || status === 'needs_check' ? 'destructive' : status === 'in_review' ? 'default' : 'secondary'}>
    {REVIEW_STATUSES[status].label}
  </Badge>
)

const ReviewFilter = ({ label, value, onChange, options }: {
  label: string
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string }[]
}): ReactNode => {
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">{label}</label>
      <select id={id} value={value} onChange={(event) => onChange(event.currentTarget.value)} className="h-9 min-w-0 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <option value="">Todos</option>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </div>
  )
}

const Schedule = ({ draft }: { draft: Draft }): ReactNode => (
  <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
    <ClockIcon aria-hidden className="size-3.5 shrink-0" />
    {isManualDraft(draft) ? 'Postagem manual' : draft.scheduledAt === null ? 'Assim que o celular estiver livre' : reviewDate(draft.scheduledAt)}
  </span>
)

export const ReviewPage = (): ReactNode => {
  const { drafts, personas, accounts, events, livePublishing, captures = [], dryRuns = [], missingDevice = [] } = useLoaderData<ReviewScreen>()
  const [personaId, setPersonaId] = useState('')
  const [kind, setKind] = useState('')
  const [status, setStatus] = useState('')
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [feedback, setFeedback] = useState<{ text: string; conflict?: boolean }>()
  const visible = orderReviewQueue(drafts.filter((draft) =>
    (!personaId || String(draft.personaId) === personaId) && (!kind || draft.kind === kind) && (!status || draft.status === status)))
  const selected = visible.find(({ id }) => id === selectedId) ?? visible[0]
  const personaName = (draft: Draft): string => personas.find(({ id }) => id === draft.personaId)?.name ?? 'Persona removida'
  const handle = (draft: Draft): string => {
    const account = accounts.find(({ id }) => id === draft.accountId)
    return account ? '@' + account.handle.replace(/^@/, '') : 'Sem conta de destino'
  }
  const attention = drafts.filter(({ status }) => REVIEW_STATUSES[status].attention).length
  const changeFilter = (set: (value: string) => void, value: string): void => { set(value); setSelectedId(null) }

  return (
    <Page title="Revisão" actions={<><Badge variant="outline"><CheckCheckIcon aria-hidden />{attention} aguardando você</Badge><NewDraft personas={personas} accounts={accounts} onCreated={(id) => { setPersonaId(''); setKind(''); setStatus(''); setSelectedId(id); setFeedback({ text: 'Rascunho criado. Envie para revisão quando estiver pronto.' }) }} /></>}>
      <p className="-mt-2 max-w-2xl text-sm text-muted-foreground">Revise os rascunhos de todas as personas. Somente a sua aprovação libera a publicação.</p>
      {!livePublishing && <p role="note" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Publicação ao vivo desligada. Itens aprovados ficam na fila e nada é postado pelo celular.</p>}
      {feedback && <p role={feedback.conflict ? 'alert' : 'status'} className={`rounded-lg border p-3 text-sm ${feedback.conflict ? 'border-destructive/30 bg-destructive/5 text-destructive' : 'bg-muted/40'}`}>{feedback.text}</p>}
      <PostCaptures personas={personas} accounts={accounts} captures={captures} onCreated={(id) => { setPersonaId(''); setKind(''); setStatus(''); setSelectedId(id) }} />
      <div className="grid items-start gap-5 @3xl/main:grid-cols-[minmax(280px,2fr)_minmax(0,3fr)]">
        <Card className="min-w-0">
          <CardHeader><CardTitle><h2>Fila de revisão</h2></CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-3 gap-2">
              <ReviewFilter label="Persona" value={personaId} onChange={(value) => changeFilter(setPersonaId, value)} options={personas.map(({ id, name }) => ({ value: String(id), label: name }))} />
              <ReviewFilter label="Formato" value={kind} onChange={(value) => changeFilter(setKind, value)} options={DRAFT_KINDS.map((value) => ({ value, label: KIND_LABELS[value] }))} />
              <ReviewFilter label="Status" value={status} onChange={(value) => changeFilter(setStatus, value)} options={DRAFT_STATUSES.map((value) => ({ value, label: REVIEW_STATUSES[value].label }))} />
            </div>
            <p className="text-xs text-muted-foreground" role="status">{visible.length} de {drafts.length} rascunhos</p>
            {visible.length ? (
              <ul aria-label="Rascunhos" className="space-y-2">
                {visible.map((draft) => (
                  <li key={draft.id}>
                    <button type="button" onClick={() => { setSelectedId(draft.id); setFeedback(undefined) }} aria-pressed={selected?.id === draft.id} aria-label={`Revisar ${KIND_LABELS[draft.kind]} #${draft.id} de ${personaName(draft)}`} className="flex w-full flex-col gap-2 rounded-xl border p-3 text-left transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-primary/50 aria-pressed:bg-primary/5">
                      <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-semibold">{personaName(draft)}</span><StatusBadge status={draft.status} /></div>
                      <span className="text-xs text-muted-foreground">{handle(draft)} · {KIND_LABELS[draft.kind]} · #{draft.id}</span>
                      <p className="line-clamp-2 text-sm wrap-anywhere">{draft.finalText || 'Sem legenda'}</p>
                      <div className="flex flex-wrap items-center justify-between gap-2"><Schedule draft={draft} /><span className="text-xs text-muted-foreground">{reviewActor(draft.createdBy)}</span></div>
                      {draft.status === 'queued' && !livePublishing && <Badge variant="outline">Não publica enquanto estiver desligada</Badge>}
                      {missingDevice.includes(draft.id) && <Badge variant="outline">Não publica sem o Android da conta</Badge>}
                      {draft.error && <p className="line-clamp-2 text-xs text-destructive wrap-anywhere">{draft.error}</p>}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="space-y-3 rounded-xl border border-dashed p-5 text-sm text-muted-foreground">
                <p>{drafts.length ? 'Nenhum rascunho com estes filtros.' : 'Nenhum rascunho ainda. Os rascunhos enviados para revisão aparecem aqui.'}</p>
                {drafts.length > 0 && <Button variant="outline" size="sm" onClick={() => { setPersonaId(''); setKind(''); setStatus(''); setSelectedId(null) }}>Limpar filtros</Button>}
              </div>
            )}
          </CardContent>
        </Card>
        <Card className="min-w-0">
          <CardHeader><CardTitle><h2>{selected ? `${KIND_LABELS[selected.kind]} #${selected.id}` : 'Prévia do rascunho'}</h2></CardTitle></CardHeader>
          <CardContent className="space-y-5">
            {selected ? (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div><p className="font-semibold">{personaName(selected)} <span className="text-sm font-normal text-muted-foreground">{handle(selected)}</span></p><p className="mt-1 text-xs text-muted-foreground">Criado por {reviewActor(selected.createdBy)} · Revisão {selected.revision}</p></div>
                  <StatusBadge status={selected.status} />
                </div>
                <div className="space-y-1"><Schedule draft={selected} />{selected.approvedRevision !== null && <p className="text-xs text-muted-foreground">Conteúdo aprovado na revisão {selected.approvedRevision}</p>}</div>
                {(selected.status === 'needs_check' || selected.status === 'failed') && (
                  <div role="alert" className="flex gap-2 rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive"><AlertCircleIcon aria-hidden className="mt-0.5 size-4 shrink-0" /><div className="space-y-1"><p className="font-semibold">{REVIEW_STATUSES[selected.status].label}</p><p className="whitespace-pre-wrap wrap-anywhere">{selected.error ?? 'Confira a publicação no Instagram antes de continuar.'}</p>{selected.status === 'needs_check' && <p>O compartilhamento pode ter ocorrido. Confira o Instagram antes de recolocar na fila para evitar uma publicação duplicada.</p>}</div></div>
                )}
                {selected.platformUrl && <a href={selected.platformUrl} target="_blank" rel="noreferrer" className="block text-sm text-primary underline wrap-anywhere">Ver publicação no Instagram</a>}
                {selected.modelTextSource === 'model' ? <details className="rounded-lg bg-muted/40 p-3 text-sm"><summary className="cursor-pointer font-medium">Saída do modelo</summary><p className="mt-2 whitespace-pre-wrap wrap-anywhere">{selected.modelText}</p></details> : <Badge variant="outline">Texto manual</Badge>}
                <DraftPreview key={'preview:' + selected.id + ':' + selected.revision} draft={selected} handle={handle(selected)} />
                <ReviewActions key={'actions:' + selected.id + ':' + selected.revision} draft={selected} onFeedback={(text, conflict) => { setSelectedId(selected.id); setFeedback({ text, conflict }) }} />
                {!isManualDraft(selected) && <DraftDryRun key={'dry-run:' + selected.id} draft={selected} results={dryRuns.filter(({ draftId }) => draftId === selected.id)} />}
                <details className="border-t pt-4">
                  <summary className="cursor-pointer text-sm font-semibold">Histórico de alterações</summary>
                  <ol className="mt-3 space-y-3 border-l pl-4">
                    {(events[selected.id] ?? []).map((event) => (
                      <li key={event.id} className="space-y-1 text-sm"><p><span className="font-medium">{EVENT_LABELS[event.event]}</span> · {reviewActor(event.actor)}</p><p className="text-xs text-muted-foreground">{reviewDate(event.at)} · {REVIEW_STATUSES[event.toStatus].label}</p>{event.note && <p className="whitespace-pre-wrap wrap-anywhere">{event.note}</p>}</li>
                    ))}
                  </ol>
                </details>
              </>
            ) : <p className="text-sm text-muted-foreground">Selecione um rascunho na fila para revisar o conteúdo e o destino antes de aprovar.</p>}
          </CardContent>
        </Card>
      </div>
    </Page>
  )
}
