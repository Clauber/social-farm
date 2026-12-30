import { PlusIcon } from 'lucide-react'
import type { ReactElement, ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { createPersonaAction } from '@/lib/actions'
import { DialogForm, FormDialog } from '@/components/form/form-dialog'
import { PhotosField } from '@/components/form/photos-field'
import { TextField, TextareaField } from '@/components/form/text-field'
import { useActionForm } from '@/components/form/use-action-form'
import { Button } from '@/components/ui/button'
import { newPersonaSchema } from '@/schemas/persona'

interface NewPersonaFormProps {
  onCreated: (personaId: number) => void
}

const NewPersonaForm = ({ onCreated }: NewPersonaFormProps): ReactNode => {
  const form = useActionForm({
    schema: newPersonaSchema,
    defaultValues: { name: '', handle: '', instagramHandle: '', photos: [], about: '' },
    action: createPersonaAction,
    onSuccess: onCreated,
  })
  return (
    <DialogForm form={form} submitLabel="Criar persona">
      <TextField control={form.control} name="name" label="Nome" autoComplete="off" />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField control={form.control} name="handle" label="Conta do TikTok" placeholder="@nomedaconta" autoComplete="off" autoCapitalize="none" spellCheck={false} />
        <TextField control={form.control} name="instagramHandle" label="Conta do Instagram" placeholder="@nomedaconta" autoComplete="off" autoCapitalize="none" spellCheck={false} />
      </div>
      <PhotosField control={form.control} label="Fotos do rosto" />
      <TextareaField control={form.control} name="about" label="Quem é" placeholder="Idade, história, jeito de falar, o que ela divulga" className="min-h-28" />
    </DialogForm>
  )
}

interface NewPersonaProps {
  trigger?: ReactElement
  onCreated?: () => void
}

export const NewPersona = ({ trigger = <Button><PlusIcon data-icon="inline-start" />Nova persona</Button>, onCreated }: NewPersonaProps): ReactNode => {
  const navigate = useNavigate()
  return (
    <FormDialog title="Nova persona" trigger={trigger}>
      {(close) => (
        <NewPersonaForm onCreated={(id) => {
          close()
          onCreated?.()
          void navigate(`/personas/${id}`)
        }} />
      )}
    </FormDialog>
  )
}
