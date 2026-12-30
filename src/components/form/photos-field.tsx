import { ImagePlusIcon, XIcon } from 'lucide-react'
import { type ReactNode, useEffect, useId, useState } from 'react'
import { type Control, useController } from 'react-hook-form'
import { PhotoPicker } from '@/components/photo-picker'
import { Button } from '@/components/ui/button'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import type { NewPersonaInput } from '@/schemas/persona'

interface PhotoPreviewProps {
  file: File
  onRemove: () => void
}

const PhotoPreview = ({ file, onRemove }: PhotoPreviewProps): ReactNode => {
  const [url, setUrl] = useState<string>()
  // O navegador não abre HEIC; nesse caso o nome do arquivo entra no lugar da imagem.
  const [readable, setReadable] = useState(true)
  useEffect(() => {
    const next = URL.createObjectURL(file)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [file])
  return (
    <li className="relative h-24 w-19 shrink-0">
      {readable ? (
        <img src={url} alt={file.name} onError={() => setReadable(false)} className="photo-edge size-full rounded-md bg-muted object-cover" />
      ) : (
        <span className="flex size-full items-end rounded-md bg-muted p-1.5 text-xs break-all text-muted-foreground">{file.name}</span>
      )}
      <Button type="button" size="icon-xs" variant="secondary" aria-label={`Tirar ${file.name}`} onClick={onRemove} className="absolute top-1 right-1 rounded-full after:inset-[-0.5rem]">
        <XIcon />
      </Button>
    </li>
  )
}

interface PhotosFieldProps {
  control: Control<NewPersonaInput>
  label: string
}

/** Fotos do cadastro, com prévia. Escolher de novo soma às que já estavam. */
export const PhotosField = ({ control, label }: PhotosFieldProps): ReactNode => {
  const id = useId()
  const { field, fieldState } = useController({ control, name: 'photos' })
  const photos = field.value
  return (
    <Field data-invalid={fieldState.invalid}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <ul className="flex gap-2 overflow-x-auto">
        {photos.map((file, index) => (
          <PhotoPreview key={`${file.name}-${file.lastModified}-${index}`} file={file} onRemove={() => field.onChange(photos.toSpliced(index, 1))} />
        ))}
        <li className={photos.length === 0 ? 'h-24 flex-1' : 'h-24 w-19 shrink-0'}>
          <PhotoPicker ref={field.ref} id={id} onPick={(files) => field.onChange([...photos, ...files])} aria-invalid={fieldState.invalid} aria-describedby={fieldState.invalid ? `${id}-erro` : undefined}>
            <ImagePlusIcon />{photos.length === 0 && 'Escolher fotos'}
          </PhotoPicker>
        </li>
      </ul>
      <FieldError id={`${id}-erro`} errors={[fieldState.error]} />
    </Field>
  )
}
