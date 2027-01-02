import { type ReactNode, useId, useState } from 'react'
import { useController, useFormState } from 'react-hook-form'
import { TextareaField } from '@/components/form/text-field'
import { useActionForm } from '@/components/form/use-action-form'
import { PendingButton } from '@/components/pending-button'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { useAction } from '@/hooks/use-action'
import { deleteVoiceExampleAction, saveVoiceExampleAction } from '@/lib/actions'
import type { VoiceExample } from '@/lib/drafts'
import { voiceKind } from '@/lib/voice'
import { voiceExampleSchema } from '@/schemas/voice'

const ExampleForm = ({ personaId, example, onAdded }: { personaId: number; example?: VoiceExample; onAdded?: () => void }): ReactNode => {
  const id = useId()
  const { control, onSubmit, pending } = useActionForm({
    schema: voiceExampleSchema,
    defaultValues: { personaId, id: example?.id, kind: example ? voiceKind(example.kind) : 'caption', text: example?.text ?? '' },
    action: saveVoiceExampleAction,
    onSuccess: () => { if (!example) onAdded?.() },
  })
  const { field } = useController({ control, name: 'kind' })
  const { errors } = useFormState({ control })
  const remove = useAction(() => deleteVoiceExampleAction({ personaId, id: example!.id }))
  const source = { manual: 'Manual', approved: 'Aprovado', owner_edit: 'Editado pelo proprietário' }
  return (
    <form onSubmit={onSubmit} className="space-y-3 rounded-md border p-3">
      <fieldset disabled={pending || remove.pending} className="space-y-3">
        {example && <p className="text-sm">Origem: {source[example.source]}</p>}
        {example?.source === 'owner_edit' && example.modelText && <p className="text-sm">Antes: {example.modelText}</p>}
        <Field>
          <FieldLabel htmlFor={id}>Tipo de exemplo</FieldLabel>
          <select {...field} id={id} className="h-9 rounded-md border px-3">
            <option value="caption">Legenda</option><option value="comment">Comentário</option><option value="reply">Resposta</option>
          </select>
        </Field>
        <TextareaField control={control} name="text" label={example ? 'Texto do exemplo' : 'Novo exemplo'} maxLength={5000} rows={2} />
        {errors.root?.message && <FieldError>{errors.root.message}</FieldError>}
        {remove.error && <FieldError>{remove.error}</FieldError>}
        <div className="flex gap-2">
          <PendingButton type="submit" pending={pending}>{example ? 'Salvar exemplo' : 'Adicionar exemplo'}</PendingButton>
          {example && <PendingButton type="button" variant="ghost" pending={remove.pending} onClick={remove.run}>Excluir exemplo</PendingButton>}
        </div>
      </fieldset>
    </form>
  )
}

export const VoiceExamples = ({ personaId, examples }: { personaId: number; examples: readonly VoiceExample[] }): ReactNode => {
  const [added, setAdded] = useState(0)
  return <section aria-label="Exemplos de escrita" className="space-y-3">
    <h3 className="font-medium">Exemplos de escrita</h3>
    <p className="text-sm text-muted-foreground">Só esta criadora usa estes exemplos. Edições aprovadas têm prioridade nos próximos rascunhos.</p>
    {examples.filter((example) => example.personaId === personaId).map((example) => (
      <ExampleForm key={example.id + ':' + example.text + ':' + example.kind} personaId={personaId} example={example} />
    ))}
    <ExampleForm key={personaId + ':' + added} personaId={personaId} onAdded={() => setAdded((count) => count + 1)} />
  </section>
}
