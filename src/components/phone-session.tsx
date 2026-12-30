import { SmartphoneIcon } from 'lucide-react'
import { Fragment, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { type Control, useController, useWatch } from 'react-hook-form'
import { ChoiceField } from '@/components/form/choice-field'
import { DialogForm } from '@/components/form/form-dialog'
import { MinutesField } from '@/components/form/minutes-field'
import { TextareaField } from '@/components/form/text-field'
import { useActionForm } from '@/components/form/use-action-form'
import { usePhoneQueue } from '@/components/phone-queue'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { FieldDescription, FieldError, FieldSet, FieldTitle } from '@/components/ui/field'
import { type AgentId, type AgentProblems, agentIds, agents } from '@/lib/agent'
import { type PhoneAccount, defaultPrompt } from '@/lib/iphone'
import { accountLabel } from '@/lib/format'
import { cn } from '@/lib/utils'
import { type PhoneSessionInput, phoneDurationSchema, phoneSessionSchema } from '@/schemas/iphone'

interface AccountsFieldProps {
  control: Control<PhoneSessionInput>
  accounts: PhoneAccount[]
}

interface DeviceGroup {
  name: string
  accounts: PhoneAccount[]
}

/** Contas de cada aparelho. As que ainda não têm um ficam por último. */
const groupByDevice = (accounts: PhoneAccount[]): DeviceGroup[] => {
  const groups = [...Map.groupBy(accounts, ({ device }) => device?.id ?? null)]
  return groups
    .toSorted(([a], [b]) => (a ?? Infinity) - (b ?? Infinity))
    .map(([, own]) => ({ name: own[0]?.device?.name ?? 'Sem aparelho', accounts: own }))
}

/** A fila roda na ordem em que as contas foram marcadas. */
const AccountsField = ({ control, accounts }: AccountsFieldProps): ReactNode => {
  const { field, fieldState } = useController({ control, name: 'ids' })
  const titleId = useId()
  const selected = field.value
  const eligible = accounts.filter(({ reason }) => !reason)
  const allSelected = selected.length > 0 && selected.length === eligible.length
  const groups = groupByDevice(accounts)
  const only = (own: PhoneAccount[]): void => field.onChange(own.filter(({ reason }) => !reason).map(({ id }) => id))
  return (
    <FieldSet aria-labelledby={titleId} className="gap-2">
      <div className="flex items-center justify-between gap-2">
        <FieldTitle id={titleId}>Contas ({selected.length})</FieldTitle>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={eligible.length === 0}
          onClick={() => field.onChange(allSelected ? [] : eligible.map(({ id }) => id))}
        >
          {allSelected ? 'Limpar seleção' : 'Selecionar todas'}
        </Button>
      </div>
      <div className="max-h-56 divide-y overflow-y-auto rounded-lg border">
        {groups.map((group) => (
          <Fragment key={group.name + group.accounts[0]?.id}>
            {groups.length > 1 && (
              <div className="sticky top-0 z-10 flex min-h-10 items-center justify-between gap-3 bg-popover px-3">
                <h3 className="truncate text-muted-foreground">{group.name}</h3>
                {group.accounts.some(({ reason }) => !reason) && (
                  <Button type="button" variant="ghost" size="sm" aria-label={`Usar só ${group.name}`} onClick={() => only(group.accounts)}>Usar só este</Button>
                )}
              </div>
            )}
            {group.accounts.map(({ id, platform, handle, reason, today }) => (
              <label key={id} className={cn('flex min-h-11 items-center gap-3 px-3 py-2 has-data-checked:bg-accent', reason ? 'text-muted-foreground' : 'cursor-pointer hover:bg-muted/50')}>
            <Checkbox
              disabled={reason !== ''}
              checked={selected.includes(id)}
              onCheckedChange={(checked) => field.onChange(checked ? [...selected, id] : selected.filter((other) => other !== id))}
            />
            <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
              <span className="font-medium wrap-anywhere">{accountLabel({ platform, handle })}</span>
              <span className="text-xs text-muted-foreground empty:hidden">{reason || (today > 0 && '1 sessão hoje')}</span>
            </span>
          </label>
            ))}
          </Fragment>
        ))}
      </div>
      <FieldError errors={[fieldState.error]} />
    </FieldSet>
  )
}

const submitLabel = (count: number): string =>
  count === 0 ? 'Selecione as contas' : count === 1 ? 'Iniciar 1 sessão' : `Iniciar ${count} sessões`

const navigationTime = (count: number, values: Pick<PhoneSessionInput, 'minutes' | 'maxMinutes'>): string => {
  const duration = phoneDurationSchema.safeParse(values)
  if (!duration.success) return ''
  const { minutes, maxMinutes = minutes } = duration.data
  const from = count * minutes
  const to = count * maxMinutes
  return from === to ? `${from} min de navegação` : `${from} a ${to} min de navegação`
}

const agentOptions = agentIds.map((value) => ({ value, label: agents[value].name }))

const connectionLabel = (agent: AgentId, problem: string | undefined): string => {
  if (problem === undefined) return 'Verificando a conexão…'
  return problem ? 'Conexão indisponível' : `${agents[agent].name} conectado`
}

/** Quando o próprio painel falha, nenhuma IA pode ser usada. */
const everyAgent = (problem: string): AgentProblems => ({ codex: problem, claude: problem })

interface PhoneSessionFormProps {
  accounts: PhoneAccount[]
  /** Nulo enquanto o painel confere as conexões. */
  problems: AgentProblems | null
  onStarted: () => void
}

const PhoneSessionForm = ({ accounts, problems, onStarted }: PhoneSessionFormProps): ReactNode => {
  const { batch, busy, send } = usePhoneQueue()
  const form = useActionForm({
    schema: phoneSessionSchema,
    defaultValues: {
      ids: [],
      minutes: batch?.minutes ?? 10,
      maxMinutes: batch ? batch.maxMinutes ?? '' : 15,
      prompt: batch?.prompt ?? defaultPrompt,
      agent: batch?.agent ?? 'codex',
    },
    action: (values) => send({ action: 'start', ...values }),
    onSuccess: onStarted,
  })
  const [ids, minutes, maxMinutes] = useWatch({ control: form.control, name: ['ids', 'minutes', 'maxMinutes'] })
  const { field: { value: agent = 'codex', onChange: chooseAgent }, fieldState: { isDirty: agentChosen } } =
    useController({ control: form.control, name: 'agent' })
  const problem = problems?.[agent]
  const count = ids.length

  // Na primeira sessão, quem só conectou uma das IAs já a encontra marcada. Depois, vale a escolha da pessoa.
  const suggested = useRef(false)
  useEffect(() => {
    if (!problems || suggested.current) return
    suggested.current = true
    if (batch || agentChosen || !problems[agent]) return
    const ready = agentIds.find((id) => !problems[id])
    if (ready) chooseAgent(ready)
  }, [problems, batch, agent, agentChosen, chooseAgent])

  return (
    <DialogForm
      form={form}
      disabled={problem !== '' || count === 0 || busy}
      submitLabel={submitLabel(count)}
    >
      <AccountsField control={form.control} accounts={accounts} />
      <ChoiceField control={form.control} name="agent" label="Quem conduz a sessão" options={agentOptions} />
      <MinutesField control={form.control} />
      <TextareaField control={form.control} name="prompt" label="Prompt de conteúdo" className="min-h-28" />
      <FieldDescription>O {agents[agent].name} recebe leituras e capturas dos apps selecionados. Comentários exigem sua aprovação em até 45 segundos.</FieldDescription>
      <div className="flex flex-wrap justify-between gap-2 text-sm text-muted-foreground">
        <span role="status">{connectionLabel(agent, problem)}</span>
        <span className="tabular-nums">{navigationTime(count, { minutes, maxMinutes })}</span>
      </div>
      {problem && <FieldError>{problem}</FieldError>}
    </DialogForm>
  )
}

interface StartPhoneSessionProps {
  accounts: PhoneAccount[]
}

export const StartPhoneSession = ({ accounts }: StartPhoneSessionProps): ReactNode => {
  const { active, busy, check } = usePhoneQueue()
  const [open, setOpen] = useState(false)
  const [problems, setProblems] = useState<AgentProblems | null>(null)

  const toggle = async (next: boolean): Promise<void> => {
    setOpen(next)
    if (!next) return
    setProblems(null)
    const result = await check()
    setProblems(result.ok ? result.value.agents ?? everyAgent('O painel não informou as conexões. Reinicie o painel.') : everyAgent(result.error))
  }

  return (
    <Dialog open={open && !active} onOpenChange={(next) => void toggle(next)}>
      <DialogTrigger render={<Button disabled={busy || active} />}>
        <SmartphoneIcon data-icon="inline-start" />{active ? 'Fila em andamento' : 'Iniciar sessão'}
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Nova sessão</DialogTitle></DialogHeader>
        <PhoneSessionForm accounts={accounts} problems={problems} onStarted={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  )
}
