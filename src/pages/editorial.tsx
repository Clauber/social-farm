import { type ReactNode, useEffect, useId, useRef, useState, useTransition } from 'react'
import { type Control, useController, useFormState } from 'react-hook-form'
import { useLoaderData } from 'react-router'
import { VoiceExamples } from '@/components/voice-examples'
import type { VoiceExample } from '@/lib/drafts'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { TextField, TextareaField } from '@/components/form/text-field'
import { useActionForm } from '@/components/form/use-action-form'
import { Page } from '@/components/page'
import { PendingButton } from '@/components/pending-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { settle, useAction } from '@/hooks/use-action'
import {
  analyzeEditorialBookmarkAction, analyzeEditorialImageAction, deleteEditorialBookmarkAction, deleteWritingProfileAction,
  draftEditorialBookmarkAction, resetWritingProfileAction, saveEditorialBookmarkAction, saveWritingProfileAction,
} from '@/lib/actions'
import type { CreatorWritingProfile, EditorialAnalysis, EditorialBookmark, EditorialDraft } from '@/lib/editorial'
import type { Result } from '@/lib/result'
import {
  type SaveEditorialBookmarkInput, type WritingProfileInput, saveEditorialBookmarkSchema, writingProfileSchema,
} from '@/schemas/editorial'
import type { EditorialScreen } from '@/server/screens'

const ImagePreview = ({ file }: { file: File }): ReactNode => {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    const next = URL.createObjectURL(file)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [file])
  return <img src={url} alt="Prévia da imagem" className="h-24 max-w-full rounded-md bg-muted object-contain" />
}

const ImageUpload = ({ control }: { control: Control<SaveEditorialBookmarkInput> }): ReactNode => {
  const id = useId()
  const { field, fieldState } = useController({ control, name: 'image' })
  return (
    <Field data-invalid={fieldState.invalid}>
      <FieldLabel htmlFor={id}>Enviar imagem</FieldLabel>
      <Input
        id={id} name={field.name} ref={field.ref} onBlur={field.onBlur}
        type="file" accept="image/png,image/jpeg,image/webp"
        onChange={(event) => field.onChange(event.currentTarget.files?.[0] ?? null)}
        aria-invalid={fieldState.invalid} aria-describedby={fieldState.invalid ? id + '-error' : undefined}
      />
      {field.value && <ImagePreview file={field.value} />}
      <FieldError id={id + '-error'} errors={[fieldState.error]} />
    </Field>
  )
}

const ReferenceForm = ({ onSave }: { onSave: (id: number) => void }): ReactNode => {
  const { control, onSubmit, pending } = useActionForm({
    schema: saveEditorialBookmarkSchema,
    defaultValues: { referenceUrl: '', caption: '', imageNotes: '', image: null },
    action: saveEditorialBookmarkAction,
    onSuccess: onSave,
  })
  const { errors } = useFormState({ control })

  return (
    <Card>
      <CardHeader><CardTitle><h2>Adicionar referência</h2></CardTitle></CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <div className="space-y-1.5">
            <TextField control={control} name="referenceUrl" label="URL de referência" inputMode="url" maxLength={2048} />
            <p className="text-xs text-muted-foreground">Salva apenas como texto. Nunca é buscada nem incorporada.</p>
          </div>
          <TextareaField control={control} name="caption" label="Legenda" maxLength={5000} rows={4} />
          <ImageUpload control={control} />
          <TextField control={control} name="imageNotes" label="Notas da imagem (opcional)" maxLength={1000} />
          {errors.root?.message && <FieldError>{errors.root.message}</FieldError>}
          <PendingButton type="submit" pending={pending} className="self-start">Salvar referência</PendingButton>
        </form>
      </CardContent>
    </Card>
  )
}

const SELECT_CLASS = 'h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm'

const ProfileSelect = ({ control, name, label, options }: {
  control: Control<WritingProfileInput>
  name: 'capitalization' | 'punctuation' | 'sentenceLength' | 'emojiUse' | 'language'
  label: string
  options: Record<string, string>
}): ReactNode => {
  const id = useId()
  const { field, fieldState } = useController({ control, name })
  return (
    <Field data-invalid={fieldState.invalid}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <select {...field} id={id} className={SELECT_CLASS}
        aria-invalid={fieldState.invalid} aria-describedby={fieldState.invalid ? id + '-error' : undefined}>
        {Object.entries(options).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
      <FieldError id={id + '-error'} errors={[fieldState.error]} />
    </Field>
  )
}

const WritingProfileForm = ({ creator, onSuccess }: {
  creator: CreatorWritingProfile
  onSuccess: (message: string) => void
}): ReactNode => {
  const { personaId, profile, hasCustomProfile } = creator
  const { control, onSubmit, pending } = useActionForm({
    schema: writingProfileSchema,
    defaultValues: { personaId, ...profile, language: profile.language ?? 'pt' },
    action: saveWritingProfileAction,
    onSuccess: () => onSuccess('Perfil salvo.'),
  })
  const reset = useAction(() => resetWritingProfileAction(personaId), () => onSuccess('Perfil restaurado para o padrão neutro.'))
  const remove = useAction(() => deleteWritingProfileAction(personaId), () => onSuccess('Perfil personalizado excluído.'))
  const { errors } = useFormState({ control })
  const { field: lowercaseI } = useController({ control, name: 'lowercaseI' })
  const lowercaseId = useId()
  const busy = pending || reset.pending || remove.pending

  return (
    <form onSubmit={onSubmit}>
      <fieldset disabled={busy} className="flex min-w-0 flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <ProfileSelect control={control} name="capitalization" label="Capitalização" options={{
            sentence: 'Frase padrão', lowercase: 'Tudo minúsculo', title: 'Título',
          }} />
          <ProfileSelect control={control} name="punctuation" label="Pontuação" options={{
            standard: 'Padrão', minimal: 'Mínima', expressive: 'Expressiva',
          }} />
          <ProfileSelect control={control} name="sentenceLength" label="Tamanho das frases" options={{
            short: 'Curtas', medium: 'Médias', long: 'Longas',
          }} />
          <ProfileSelect control={control} name="emojiUse" label="Uso de emojis" options={{
            none: 'Nenhum', sparingly: 'Moderado', frequent: 'Frequente',
          }} />
        </div>
        <Field orientation="horizontal">
          <input type="checkbox" id={lowercaseId} name={lowercaseI.name} ref={lowercaseI.ref}
            checked={lowercaseI.value} onBlur={lowercaseI.onBlur} onChange={(event) => lowercaseI.onChange(event.currentTarget.checked)} />
          <FieldLabel htmlFor={lowercaseId}>Usar "i" minúsculo</FieldLabel>
        </Field>
        <ProfileSelect control={control} name="language" label="Idioma dos rascunhos" options={{ pt: 'Português', en: 'Inglês' }} />
        <TextField control={control} name="tone" label="Tom de voz" maxLength={200} />
        <TextareaField control={control} name="vocabulary" label="Vocabulário e gírias" maxLength={1000} rows={2} />
        <TextareaField control={control} name="exclusions" label="Exclusões explícitas" maxLength={1500} rows={2} />
        {errors.root?.message && <FieldError>{errors.root.message}</FieldError>}
        {reset.error && <FieldError>{reset.error}</FieldError>}
        {remove.error && <FieldError>{remove.error}</FieldError>}
        <div className="flex flex-wrap gap-2">
          <PendingButton type="submit" pending={pending}>Salvar perfil</PendingButton>
          <PendingButton type="button" variant="outline" pending={reset.pending} onClick={reset.run}>Restaurar padrão neutro</PendingButton>
          <PendingButton type="button" variant="ghost" pending={remove.pending} disabled={!hasCustomProfile} onClick={remove.run}>Excluir perfil</PendingButton>
        </div>
      </fieldset>
    </form>
  )
}

const WritingProfileCard = ({ creators, selectedCreator, onSelect, examples }: {
  creators: CreatorWritingProfile[]
  examples: readonly VoiceExample[]
  selectedCreator: CreatorWritingProfile | null
  onSelect: (id: number | null) => void
}): ReactNode => {
  const id = useId()
  const [status, setStatus] = useState<{ personaId: number; message: string }>()

  return (
    <Card>
      <CardHeader><CardTitle><h2>Perfil de escrita da criadora</h2></CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {creators.length ? (
          <Field>
            <FieldLabel htmlFor={id}>Criadora</FieldLabel>
            <select id={id} className={SELECT_CLASS} value={selectedCreator?.personaId ?? ''} onChange={(event) => {
              setStatus(undefined)
              onSelect(Number(event.currentTarget.value) || null)
            }}>
              <option value="">Selecione uma criadora</option>
              {creators.map(({ personaId, personaName }) => <option key={personaId} value={personaId}>{personaName}</option>)}
            </select>
          </Field>
        ) : <p className="text-muted-foreground">Crie uma persona na Visão geral para configurar perfis de escrita e gerar rascunhos.</p>}
        {selectedCreator && (
          <>
            <Badge variant="secondary">
              {selectedCreator.hasCustomProfile
                ? selectedCreator.isNeutralDefault ? 'Padrão neutro salvo' : 'Perfil personalizado salvo'
                : 'Sem perfil salvo (padrão neutro)'}
            </Badge>
            <WritingProfileForm
              key={selectedCreator.personaId + ':' + (selectedCreator.updatedAt ?? 'none')}
              creator={selectedCreator}
              onSuccess={(message) => setStatus({ personaId: selectedCreator.personaId, message })}
            />
            <VoiceExamples personaId={selectedCreator.personaId} examples={examples} />
            {status?.personaId === selectedCreator.personaId && <p role="status">{status.message}</p>}
          </>
        )}
        <p className="text-xs text-muted-foreground">Ao aprovar um rascunho, o texto final vira um exemplo apenas desta criadora.</p>
      </CardContent>
    </Card>
  )
}

interface ReferenceLibraryProps {
  bookmarks: EditorialBookmark[]
  selectedId: number | null
  onSelect: (id: number) => void
  onDelete: (id: number) => void
}

const ReferenceLibrary = ({ bookmarks, selectedId, onSelect, onDelete }: ReferenceLibraryProps): ReactNode => (
  <Card>
    <CardHeader><CardTitle><h2>Biblioteca editorial</h2></CardTitle></CardHeader>
    <CardContent>
      {bookmarks.length === 0 ? (
        <p className="text-muted-foreground">Nenhuma referência salva ainda. Salve uma URL de referência com uma legenda ou imagem enviada manualmente para analisar e criar rascunhos.</p>
      ) : (
        <ul className="divide-y">
          {bookmarks.map(({ id, referenceUrl, caption, imageFile }) => (
            <li key={id} className="space-y-2 py-3 first:pt-0 last:pb-0">
              <div className="flex min-w-0 gap-3">
                {imageFile && <img src={'/media/' + imageFile} alt="Miniatura da referência" className="size-14 shrink-0 rounded-md object-cover" />}
                <div className="min-w-0">
                  <p className="font-medium wrap-anywhere">{referenceUrl}</p>
                  {caption && <p className="line-clamp-2 wrap-anywhere text-muted-foreground">{caption}</p>}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" aria-pressed={selectedId === id} onClick={() => onSelect(id)}>
                  {selectedId === id ? 'Selecionada' : 'Selecionar'}
                </Button>
                <ConfirmDialog
                  trigger={<Button size="sm" variant="ghost">Excluir</Button>}
                  title="Excluir esta referência?"
                  message="Remove a referência salva e a imagem enviada."
                  confirmLabel="Excluir referência"
                  action={() => deleteEditorialBookmarkAction(id)}
                  onDone={() => onDelete(id)}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </CardContent>
  </Card>
)

const AnalysisSection = ({ bookmarkId }: { bookmarkId: number }): ReactNode => {
  const [result, setResult] = useState<Result<EditorialAnalysis>>()
  const [pending, startTransition] = useTransition()

  return (
    <section className="space-y-3 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Análise editorial</h3>
        <PendingButton variant="outline" pending={pending} onClick={() => startTransition(async () => {
          setResult(await settle(() => analyzeEditorialBookmarkAction(bookmarkId)))
        })}>Analisar material</PendingButton>
      </div>
      <p className="text-xs text-muted-foreground">Somente leitura · Registro original inalterado</p>
      {result?.ok === false && <FieldError>{result.error}</FieldError>}
      {result?.ok && (
        <>
          <p role="status">{result.value.summary}</p>
          <ul className="space-y-2">
            {result.value.cues.map((cue) => (
              <li key={cue.label} className="space-y-1 rounded-md border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary">{cue.source === 'caption' ? 'Legenda' : 'Imagem'}</Badge>
                  <p className="font-medium">{cue.label}</p>
                </div>
                <p className="text-muted-foreground">{cue.detail}</p>
                {cue.evidence && <p className="whitespace-pre-wrap wrap-anywhere">{cue.evidence}</p>}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

const VisualAnalysisSection = ({ bookmarkId, hasImage }: { bookmarkId: number; hasImage: boolean }): ReactNode => {
  const headingId = useId()
  const descriptionId = useId()
  const ideasId = useId()
  const [result, setResult] = useState<Result<{ model: string; description: string; ideas: string }>>()
  const [copyState, setCopyState] = useState<'copied' | 'failed'>()
  const [pending, startTransition] = useTransition()

  const analyze = (): void => {
    if (!hasImage || pending) return
    setResult(undefined)
    setCopyState(undefined)
    startTransition(async () => {
      const response = await settle(() => analyzeEditorialImageAction(bookmarkId))
      if (!response.ok) return setResult(response)
      const { model, description, ideas } = response.value
      setResult({ ok: true, value: { model, description, ideas: ideas.join('\n') } })
    })
  }

  const copyIdeas = async (description: string, ideas: string): Promise<void> => {
    const text = [description.trim(), ideas.split('\n').map((line) => line.trim()).filter(Boolean).join('\n')]
      .filter(Boolean).join('\n\n')
    try {
      await navigator.clipboard.writeText(text)
      setCopyState('copied')
    } catch {
      setCopyState('failed')
    }
  }

  return (
    <section aria-labelledby={headingId} className="space-y-3 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={headingId} className="font-semibold">Análise visual da imagem</h3>
        <PendingButton variant="outline" pending={pending} disabled={!hasImage} onClick={analyze}>Analisar imagem</PendingButton>
      </div>
      {!hasImage && <p className="text-sm text-muted-foreground">Envie uma imagem manualmente nesta referência para usar a análise visual.</p>}
      {result?.ok === false && <FieldError>{result.error}</FieldError>}
      {result?.ok && (
        <>
          <Badge>Saída do modelo · {result.value.model}</Badge>
          <p className="text-sm text-muted-foreground">Gerado pelo modelo local a partir dos pixels da imagem. Edite livremente antes de copiar.</p>
          <Field>
            <FieldLabel htmlFor={descriptionId}>Descrição visual (editável)</FieldLabel>
            <Textarea id={descriptionId} rows={3} value={result.value.description} onChange={(event) => {
              setResult({ ok: true, value: { ...result.value, description: event.currentTarget.value } })
              setCopyState(undefined)
            }} />
          </Field>
          <Field>
            <FieldLabel htmlFor={ideasId}>Ideias de conteúdo (editável)</FieldLabel>
            <Textarea id={ideasId} rows={4} value={result.value.ideas} onChange={(event) => {
              setResult({ ok: true, value: { ...result.value, ideas: event.currentTarget.value } })
              setCopyState(undefined)
            }} />
          </Field>
          <Button variant="outline" onClick={() => void copyIdeas(result.value.description, result.value.ideas)}>Copiar ideias</Button>
          {copyState === 'copied' && <p role="status">Copiado</p>}
          {copyState === 'failed' && <FieldError>Não foi possível copiar. Selecione o texto e copie manualmente.</FieldError>}
        </>
      )}
    </section>
  )
}

const DraftSection = ({ bookmarkId, creator }: { bookmarkId: number; creator: CreatorWritingProfile | null }): ReactNode => {
  const angleId = useId()
  const draftId = useId()
  const draftField = useRef<HTMLTextAreaElement>(null)
  const [angle, setAngle] = useState('')
  const [draft, setDraft] = useState<EditorialDraft>()
  const [error, setError] = useState<string>()
  const [copyState, setCopyState] = useState<'copied' | 'failed'>()
  const [pending, startTransition] = useTransition()

  const generate = (): void => {
    if (!creator || pending) return
    setCopyState(undefined)
    setError(undefined)
    setDraft(undefined)
    startTransition(async () => {
      const result = await settle(() => draftEditorialBookmarkAction({ bookmarkId, personaId: creator.personaId, angle }))
      if (result.ok) setDraft(result.value)
      else setError(result.error)
    })
  }

  const copyDraft = async (): Promise<void> => {
    if (draft === undefined) return
    try {
      await navigator.clipboard.writeText(draft.text)
      setCopyState('copied')
    } catch {
      draftField.current?.focus()
      draftField.current?.select()
      setCopyState(document.execCommand?.('copy') ? 'copied' : 'failed')
    }
  }

  return (
    <section className="space-y-3 border-t pt-4">
      <h3 className="font-semibold">Rascunho editável</h3>
      <p className="text-sm text-muted-foreground">
        {creator ? 'Criadora selecionada: ' + creator.personaName : 'Selecione uma criadora para gerar um rascunho.'}
      </p>
      <Field>
        <FieldLabel htmlFor={angleId}>Foco ou ângulo (opcional)</FieldLabel>
        <Input id={angleId} value={angle} maxLength={300} onChange={(event) => setAngle(event.currentTarget.value)} />
      </Field>
      <PendingButton pending={pending} disabled={!creator} onClick={generate}>Gerar rascunho</PendingButton>
      {error && <FieldError>{error}</FieldError>}
      {draft && (
        <>
          <Badge>Sugestão do modelo · {draft.model} · {draft.personaName}</Badge>
          <p className="text-sm text-muted-foreground">Sugestão gerada pelo modelo local usando apenas o perfil desta criadora. Revise e edite antes de copiar.</p>
          <Field>
            <FieldLabel htmlFor={draftId}>Rascunho editável</FieldLabel>
            <Textarea id={draftId} rows={8} ref={draftField} value={draft.text} onChange={(event) => {
              setDraft({ ...draft, text: event.currentTarget.value })
              setCopyState(undefined)
            }} />
            <p className="text-xs text-muted-foreground">{draft.text.length} caracteres</p>
          </Field>
          <Button variant="outline" onClick={() => void copyDraft()}>Copiar rascunho</Button>
          {copyState && <p role="status">{copyState === 'copied' ? 'Copiado' : 'Texto selecionado. Use o teclado para copiar.'}</p>}
          <p className="text-sm text-muted-foreground">Copie e publique manualmente no app social</p>
        </>
      )}
    </section>
  )
}

const ReferenceWorkspace = ({ bookmark, creator }: { bookmark: EditorialBookmark; creator: CreatorWritingProfile | null }): ReactNode => (
  <>
    <section aria-label="Material original" className="space-y-2">
      <p className="font-medium wrap-anywhere">{bookmark.referenceUrl}</p>
      {bookmark.caption && <p className="whitespace-pre-wrap wrap-anywhere">{bookmark.caption}</p>}
      {bookmark.imageFile && <img src={'/media/' + bookmark.imageFile} alt="Imagem da referência salva" className="max-h-80 max-w-full rounded-md bg-muted object-contain" />}
      {bookmark.imageNotes && <p className="whitespace-pre-wrap wrap-anywhere text-muted-foreground">{bookmark.imageNotes}</p>}
    </section>
    <AnalysisSection bookmarkId={bookmark.id} />
    <VisualAnalysisSection bookmarkId={bookmark.id} hasImage={Boolean(bookmark.imageFile)} />
    <DraftSection key={creator?.personaId} bookmarkId={bookmark.id} creator={creator} />
  </>
)

export const EditorialPage = (): ReactNode => {
  const { bookmarks, creators, voiceExamples = [] } = useLoaderData<EditorialScreen>()
  const [creatorId, setCreatorId] = useState<number | null>(null)
  const creator = creators.find(({ personaId }) => personaId === creatorId) ?? null
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [lastSavedId, setLastSavedId] = useState<number>()
  const selected = bookmarks.find(({ id }) => id === selectedId)

  return (
    <Page title="Editorial">
      <div className="grid items-start gap-5 @3xl/main:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="flex min-w-0 flex-col gap-5">
          <ReferenceForm key={lastSavedId} onSave={setLastSavedId} />
          <ReferenceLibrary
            bookmarks={bookmarks} selectedId={selectedId} onSelect={setSelectedId}
            onDelete={(id) => setSelectedId((current) => current === id ? null : current)}
          />
          <WritingProfileCard creators={creators} selectedCreator={creator} onSelect={setCreatorId} examples={voiceExamples} />
        </div>
        <Card className="min-w-0">
          <CardHeader><CardTitle><h2>Área editorial</h2></CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {selected
              ? <ReferenceWorkspace key={selected.id} bookmark={selected} creator={creator} />
              : <p className="text-muted-foreground">Selecione uma referência salva na biblioteca para ver a análise editorial somente leitura, analisar a imagem e gerar um rascunho.</p>}
          </CardContent>
        </Card>
      </div>
    </Page>
  )
}
