import { type ReactNode, useEffect, useId, useRef, useState, useTransition } from 'react'
import { type Control, useController, useFormState } from 'react-hook-form'
import { useLoaderData } from 'react-router'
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
import { settle } from '@/hooks/use-action'
import {
  analyzeEditorialBookmarkAction, deleteEditorialBookmarkAction, draftEditorialBookmarkAction, saveEditorialBookmarkAction,
} from '@/lib/actions'
import type { EditorialAnalysis, EditorialBookmarkItem } from '@/lib/editorial'
import type { Result } from '@/lib/result'
import { type SaveEditorialBookmarkInput, saveEditorialBookmarkSchema } from '@/schemas/editorial'
import type { EditorialScreen } from '@/server/screens'

const ImagePreview = ({ file }: { file: File }): ReactNode => {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    const next = URL.createObjectURL(file)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [file])
  return <img src={url} alt="Upload preview" className="h-24 max-w-full rounded-md bg-muted object-contain" />
}

const ImageUpload = ({ control }: { control: Control<SaveEditorialBookmarkInput> }): ReactNode => {
  const id = useId()
  const { field, fieldState } = useController({ control, name: 'image' })
  return (
    <Field data-invalid={fieldState.invalid}>
      <FieldLabel htmlFor={id}>Image upload</FieldLabel>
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
      <CardHeader><CardTitle><h2>Add a reference</h2></CardTitle></CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <div className="space-y-1.5">
            <TextField control={control} name="referenceUrl" label="Reference URL" inputMode="url" maxLength={2048} />
            <p className="text-xs text-muted-foreground">Stored as text only. Never fetched or embedded.</p>
          </div>
          <TextareaField control={control} name="caption" label="Caption" maxLength={5000} rows={4} />
          <ImageUpload control={control} />
          <TextField control={control} name="imageNotes" label="Image notes (optional)" maxLength={1000} />
          {errors.root?.message && <FieldError>{errors.root.message}</FieldError>}
          <PendingButton type="submit" pending={pending} className="self-start">Save reference</PendingButton>
        </form>
      </CardContent>
    </Card>
  )
}

interface ReferenceLibraryProps {
  bookmarks: EditorialBookmarkItem[]
  selectedId: number | null
  onSelect: (id: number) => void
  onDelete: (id: number) => void
}

const ReferenceLibrary = ({ bookmarks, selectedId, onSelect, onDelete }: ReferenceLibraryProps): ReactNode => (
  <Card>
    <CardHeader><CardTitle><h2>Reference library</h2></CardTitle></CardHeader>
    <CardContent>
      {bookmarks.length === 0 ? (
        <p className="text-muted-foreground">No saved references yet. Save a reference URL with a caption or image by hand to analyze and draft.</p>
      ) : (
        <ul className="divide-y">
          {bookmarks.map(({ id, referenceUrl, caption, imageFile }) => (
            <li key={id} className="space-y-2 py-3 first:pt-0 last:pb-0">
              <div className="flex min-w-0 gap-3">
                {imageFile && <img src={'/media/' + imageFile} alt="Reference thumbnail" className="size-14 shrink-0 rounded-md object-cover" />}
                <div className="min-w-0">
                  <p className="font-medium wrap-anywhere">{referenceUrl}</p>
                  {caption && <p className="line-clamp-2 wrap-anywhere text-muted-foreground">{caption}</p>}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" aria-pressed={selectedId === id} onClick={() => onSelect(id)}>
                  {selectedId === id ? 'Selected' : 'Select'}
                </Button>
                <ConfirmDialog
                  trigger={<Button size="sm" variant="ghost">Delete</Button>}
                  title="Delete this reference?"
                  message="This removes the saved reference and its uploaded image."
                  confirmLabel="Delete reference"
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
        <h3 className="font-semibold">Read-only analysis</h3>
        <PendingButton variant="outline" pending={pending} onClick={() => startTransition(async () => {
          setResult(await settle(() => analyzeEditorialBookmarkAction(bookmarkId)))
        })}>Analyze</PendingButton>
      </div>
      <p className="text-xs text-muted-foreground">Read-only — source record unchanged</p>
      {result?.ok === false && <FieldError>{result.error}</FieldError>}
      {result?.ok && (
        <>
          <p role="status">{result.value.summary}</p>
          <ul className="space-y-2">
            {result.value.cues.map((cue) => (
              <li key={cue.label} className="space-y-1 rounded-md border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary">{cue.source === 'caption' ? 'Caption' : 'Image'}</Badge>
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

const DraftSection = ({ bookmarkId }: { bookmarkId: number }): ReactNode => {
  const angleId = useId()
  const draftId = useId()
  const draftField = useRef<HTMLTextAreaElement>(null)
  const [angle, setAngle] = useState('')
  const [draft, setDraft] = useState<string>()
  const [error, setError] = useState<string>()
  const [copyState, setCopyState] = useState<'copied' | 'failed'>()
  const [pending, startTransition] = useTransition()

  const generate = (): void => {
    setCopyState(undefined)
    setError(undefined)
    startTransition(async () => {
      const result = await settle(() => draftEditorialBookmarkAction({ bookmarkId, angle }))
      if (result.ok) setDraft(result.value.text)
      else {
        setDraft(undefined)
        setError(result.error)
      }
    })
  }

  const copyDraft = async (): Promise<void> => {
    if (draft === undefined) return
    try {
      await navigator.clipboard.writeText(draft)
      setCopyState('copied')
    } catch {
      draftField.current?.focus()
      draftField.current?.select()
      setCopyState(document.execCommand?.('copy') ? 'copied' : 'failed')
    }
  }

  return (
    <section className="space-y-3 border-t pt-4">
      <h3 className="font-semibold">Editable draft</h3>
      <Field>
        <FieldLabel htmlFor={angleId}>Angle or focus (optional)</FieldLabel>
        <Input id={angleId} value={angle} maxLength={300} onChange={(event) => setAngle(event.currentTarget.value)} />
      </Field>
      <PendingButton pending={pending} onClick={generate}>Generate draft</PendingButton>
      {error && <FieldError>{error}</FieldError>}
      {draft !== undefined && (
        <>
          <Field>
            <FieldLabel htmlFor={draftId}>Editable draft</FieldLabel>
            <Textarea id={draftId} rows={8} ref={draftField} value={draft} onChange={(event) => {
              setDraft(event.currentTarget.value)
              setCopyState(undefined)
            }} />
            <p className="text-xs text-muted-foreground">{draft.length} characters</p>
          </Field>
          <Button variant="outline" onClick={() => void copyDraft()}>Copy draft</Button>
          {copyState && <p role="status">{copyState === 'copied' ? 'Copied' : 'Text selected. Use your keyboard to copy.'}</p>}
          <p className="text-sm text-muted-foreground">Copy and post manually in your social app</p>
        </>
      )}
    </section>
  )
}

const ReferenceWorkspace = ({ bookmark }: { bookmark: EditorialBookmarkItem }): ReactNode => (
  <>
    <section aria-label="Source material" className="space-y-2">
      <p className="font-medium wrap-anywhere">{bookmark.referenceUrl}</p>
      {bookmark.caption && <p className="whitespace-pre-wrap wrap-anywhere">{bookmark.caption}</p>}
      {bookmark.imageFile && <img src={'/media/' + bookmark.imageFile} alt="Saved reference image" className="max-h-80 max-w-full rounded-md bg-muted object-contain" />}
      {bookmark.imageNotes && <p className="whitespace-pre-wrap wrap-anywhere text-muted-foreground">{bookmark.imageNotes}</p>}
    </section>
    <AnalysisSection bookmarkId={bookmark.id} />
    <DraftSection bookmarkId={bookmark.id} />
  </>
)

export const EditorialPage = (): ReactNode => {
  const { bookmarks } = useLoaderData<EditorialScreen>()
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
        </div>
        <Card className="min-w-0">
          <CardHeader><CardTitle><h2>Reference workspace</h2></CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {selected
              ? <ReferenceWorkspace key={selected.id} bookmark={selected} />
              : <p className="text-muted-foreground">Select one saved reference from your library to inspect read-only editorial analysis and draft text.</p>}
          </CardContent>
        </Card>
      </div>
    </Page>
  )
}
