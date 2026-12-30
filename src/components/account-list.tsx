import { ArrowUpRightIcon, PlusIcon, UnlinkIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { addAccountAction, deleteAccountAction } from '@/lib/actions'
import { DeviceSelect } from '@/components/device-select'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { ChoiceField } from '@/components/form/choice-field'
import { DialogForm, FormDialog } from '@/components/form/form-dialog'
import { SelectField } from '@/components/form/select-field'
import { TextField } from '@/components/form/text-field'
import { useActionForm } from '@/components/form/use-action-form'
import { IconButton } from '@/components/icon-button'
import { useSync } from '@/components/sync-provider'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { Device } from '@/lib/device'
import { accountLabel, formatCount, profileUrl } from '@/lib/format'
import { platforms } from '@/lib/platform'
import type { Account } from '@/lib/types'
import { type NewAccountInput, newAccountSchema } from '@/schemas/account'

const networks = Object.entries(platforms).map(([value, { name }]) => ({ value, label: name }))

interface NewAccountFormProps {
  personaId: number
  devices: Device[]
  onAdded: () => void
}

const NewAccountForm = ({ personaId, devices, onAdded }: NewAccountFormProps): ReactNode => {
  const form = useActionForm<NewAccountInput, null>({
    schema: newAccountSchema,
    defaultValues: { personaId, platform: 'tiktok', handle: '' },
    action: addAccountAction,
    onSuccess: onAdded,
  })
  return (
    <DialogForm form={form} submitLabel="Ligar conta">
      <ChoiceField control={form.control} name="platform" label="Rede social" options={networks} />
      <TextField control={form.control} name="handle" label="@ ou link do perfil" placeholder="@nomedaconta" autoComplete="off" autoCapitalize="none" spellCheck={false} />
      {devices.length > 1 && <SelectField control={form.control} name="deviceId" label="Aparelho" options={devices.map(({ id, name }) => ({ value: id, label: name }))} />}
    </DialogForm>
  )
}

interface AccountListProps {
  personaId: number
  accounts: Account[]
  devices: Device[]
}

export const AccountList = ({ personaId, accounts, devices }: AccountListProps): ReactNode => {
  const { syncing } = useSync()
  return (
    <Card>
      <CardHeader>
        <CardTitle>Contas</CardTitle>
        <CardAction>
          <FormDialog title="Ligar conta" trigger={<IconButton size="icon-sm" label="Ligar conta"><PlusIcon /></IconButton>}>
            {(close) => <NewAccountForm personaId={personaId} devices={devices} onAdded={close} />}
          </FormDialog>
        </CardAction>
      </CardHeader>
      <CardContent>
        {accounts.length === 0 && <p className="text-muted-foreground">Nenhuma conta ligada.</p>}
        <ul className="divide-y">
          {accounts.map((account) => (
            <li key={account.id} className="flex items-start justify-between gap-2 py-3 first:pt-0 last:pb-0">
              <div className="min-w-0">
                <a href={profileUrl(account)} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 font-medium underline-offset-4 hover:underline">
                  <span className="wrap-anywhere">{accountLabel(account)}</span><ArrowUpRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                </a>
                {account.platform === 'tiktok' && <p className="text-muted-foreground tabular-nums">
                  {syncing.has(account.id) ? 'Lendo o TikTok…' : account.followers === null ? 'Ainda sem dados' : `${formatCount(account.followers)} seguidores`}
                </p>}
                <DeviceSelect account={account} devices={devices} />
                {account.lastError && !syncing.has(account.id) && <p className="mt-1 text-destructive">{account.lastError}</p>}
              </div>
              <ConfirmDialog
                trigger={<IconButton size="icon-sm" label={`Desligar @${account.handle} do ${platforms[account.platform].name}`}><UnlinkIcon /></IconButton>}
                title={`Desligar @${account.handle} do ${platforms[account.platform].name}?`}
                message="Os aquecimentos e o histórico desta conta saem do painel. Nada muda na rede social."
                confirmLabel="Desligar conta"
                action={() => deleteAccountAction(account.id)}
              />
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}
