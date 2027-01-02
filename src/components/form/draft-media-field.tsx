import { ArrowDownIcon, ArrowUpIcon, XIcon } from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'
import { type Control, useController } from 'react-hook-form'
import { useRevalidator } from 'react-router'
import { Button } from '@/components/ui/button'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { settle } from '@/hooks/use-action'
import { saveOwnerDraftMediaAction } from '@/lib/actions'
import { draftMediaUrl } from '@/lib/draft-review'
import type { DraftKind } from '@/lib/drafts'
import type { ReviewCreateInput } from '@/schemas/review'

export const DraftMediaField = ({ control, personaId, kind, uploading, onUploading }: {
  control: Control<ReviewCreateInput>
  personaId: number
  kind: Exclude<DraftKind, 'comment' | 'reply'>
  uploading: boolean
  onUploading: (uploading: boolean) => void
}): ReactNode => {
  const id = useId()
  const { field, fieldState } = useController({ control, name: 'content.payload.media' })
  const { revalidate } = useRevalidator()
  const [error, setError] = useState<string>()
  const media = field.value
  const upload = async (files: File[]): Promise<void> => {
    setError(undefined)
    onUploading(true)
    const uploaded = [...media]
    for (const file of files) {
      const result = await settle(() => saveOwnerDraftMediaAction({ personaId, file }))
      if (!result.ok) { setError(result.error); break }
      uploaded.push(result.value)
    }
    field.onChange(uploaded)
    await revalidate()
    onUploading(false)
  }
  const move = (index: number, offset: number): void => {
    const reordered = [...media]
    const [item] = reordered.splice(index, 1)
    reordered.splice(index + offset, 0, item!)
    field.onChange(reordered)
  }
  return (
    <Field data-invalid={fieldState.invalid}>
      <FieldLabel htmlFor={id}>Mídia do rascunho</FieldLabel>
      <Input id={id} ref={field.ref} type="file" multiple={kind === 'carousel'}
        accept={kind === 'photo' ? 'image/jpeg,image/png,image/webp' : kind === 'reel' ? 'video/mp4,video/quicktime' : 'image/jpeg,image/png,image/webp,video/mp4,video/quicktime'}
        disabled={uploading} aria-describedby={`${id}-ajuda ${id}-erro`} aria-invalid={fieldState.invalid}
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? [])
          event.currentTarget.value = ''
          if (files.length) void upload(files)
        }} />
      <p id={`${id}-ajuda`} className="text-xs text-muted-foreground">{kind === 'carousel' ? 'Envie de 2 a 10 itens. A ordem abaixo será a ordem do carrossel.' : 'Envie um item. Remova o anterior para trocar a mídia.'}</p>
      {uploading && <p role="status" className="text-sm">Enviando mídia…</p>}
      <ol className="space-y-2" aria-label="Ordem da mídia">
        {media.map((item, index) => (
          <li key={item.id + ':' + index} className="flex items-center gap-2 rounded-lg border p-2">
            {item.type === 'image'
              ? <img src={draftMediaUrl(item.id)} alt={`Mídia ${index + 1}`} className="size-12 rounded object-cover" />
              : <video src={draftMediaUrl(item.id)} muted playsInline preload="metadata" aria-label={`Vídeo ${index + 1}`} className="size-12 rounded bg-muted object-contain" />}
            <span className="min-w-0 flex-1 truncate text-xs">{index + 1}. {item.id.split('/').at(-1)}</span>
            {kind === 'carousel' && <><Button type="button" variant="ghost" size="icon-sm" disabled={index === 0 || uploading} aria-label={`Mover item ${index + 1} para cima`} onClick={() => move(index, -1)}><ArrowUpIcon /></Button><Button type="button" variant="ghost" size="icon-sm" disabled={index === media.length - 1 || uploading} aria-label={`Mover item ${index + 1} para baixo`} onClick={() => move(index, 1)}><ArrowDownIcon /></Button></>}
            <Button type="button" variant="ghost" size="icon-sm" disabled={uploading} aria-label={`Remover item ${index + 1}`} onClick={() => field.onChange(media.toSpliced(index, 1))}><XIcon /></Button>
          </li>
        ))}
      </ol>
      {error && <FieldError>{error}</FieldError>}
      <FieldError id={`${id}-erro`} errors={[fieldState.error]} />
    </Field>
  )
}
