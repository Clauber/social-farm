import type { ConnectedDevice, Device } from '@/lib/device'
import type { VoiceExample, Draft } from '@/lib/drafts'
import type { PhoneAccount } from '@/lib/iphone'
import type { Platform } from '@/lib/platform'
import type { DryRunResult, PostCapture } from '@/lib/post-capture'
import type { WarmupRule } from '@/lib/types'
import type { WarmupState } from '@/lib/warmup'
import { publisherLive, targetFor } from '@/server/device-publisher'
import { connectedDevices, matchDevices } from '@/server/devices'
import { phoneAccount } from '@/server/iphone-runner'
import { type Navigation, getNavigation } from '@/server/navigation'
import { type PersonaOverview, listOverviews, listStaleAccountIds } from '@/server/overview'
import type { CreatorWritingProfile, EditorialBookmark } from '@/lib/editorial'
import { listPostCaptures, listDraftDryRuns, type DraftHistoryEvent, listAccounts, listCreatorWritingProfiles, listDevices, listDraftEvents, listDrafts, listEditorialBookmarks, listPersonas, listVoiceExamples } from '@/server/store'
import { type WarmupOverview, listWarmups, needsWarmupToday } from '@/server/warmup-overview'

// O que cada tela recebe. Tudo aqui vira JSON, então nada de Date ou Map.
export interface ReviewScreen {
  drafts: Draft[]
  livePublishing: boolean
  personas: { id: number; name: string }[]
  accounts: { id: number; personaId: number; handle: string }[]
  events: Record<number, DraftHistoryEvent[]>
  captures?: PostCapture[]
  dryRuns?: DryRunResult[]
  /** Itens na fila que o publicador pula porque a conta não tem um Android. */
  missingDevice?: number[]
}

export const reviewScreen = (personaIds: readonly number[]): ReviewScreen => {
  const drafts = listDrafts(personaIds)
  const allowed = new Set(personaIds)
  return {
    drafts,
    captures: listPostCaptures(personaIds),
    dryRuns: listDraftDryRuns(personaIds),
    livePublishing: publisherLive(),
    missingDevice: drafts.filter((draft) => draft.status === 'queued' && !targetFor(draft.personaId, draft.accountId)).map(({ id }) => id),
    personas: listPersonas().filter(({ id }) => allowed.has(id)).map(({ id, name }) => ({ id, name })),
    accounts: listAccounts().filter(({ personaId }) => allowed.has(personaId)).filter(({ platform }) => platform === 'instagram').map(({ id, personaId, handle }) => ({ id, personaId, handle })),
    events: Object.fromEntries(drafts.map(({ id }) => [id, listDraftEvents(personaIds, id)])),
  }
}

export interface EditorialScreen {
  bookmarks: EditorialBookmark[]
  creators: CreatorWritingProfile[]
  voiceExamples?: VoiceExample[]
}

export const editorialScreen = (): EditorialScreen => {
  const creators = listCreatorWritingProfiles()
  return { bookmarks: listEditorialBookmarks(), creators, voiceExamples: listVoiceExamples(creators.map(({ personaId }) => personaId)) }
}


export interface PanelScreen {
  navigation: Navigation
  staleAccountIds: number[]
}

export const panelScreen = (): PanelScreen => ({ navigation: getNavigation(), staleAccountIds: listStaleAccountIds() })

export interface HomeScreen {
  personas: {
    overview: PersonaOverview
    /** A conta da persona que mais precisa de atenção. */
    warmup: WarmupState | null
  }[]
}

export const homeScreen = (days: number | null): HomeScreen => {
  const { warmups } = listWarmups()
  return {
    personas: listOverviews(days).map((overview) => ({
      overview,
      // A lista vem com a conta mais urgente primeiro.
      warmup: warmups.find(({ persona }) => persona.id === overview.persona.id)?.assessment.state ?? null,
    })),
  }
}

export interface PersonaScreen {
  overview: PersonaOverview
  warmups: WarmupOverview[]
  devices: Device[]
}

export const personaScreen = (id: string, days: number | null): PersonaScreen | null => {
  const overview = listOverviews(days).find(({ persona }) => String(persona.id) === id)
  if (!overview) return null
  const warmups = listWarmups().warmups.filter(({ persona }) => persona.id === overview.persona.id)
  return { overview, warmups, devices: listDevices() }
}

export interface WarmupScreen {
  rule: WarmupRule
  warmups: WarmupOverview[]
  /** Quantas contas ainda falta aquecer hoje. */
  pendingToday: number
  phoneAccounts: PhoneAccount[]
  devices: Device[]
}

export const warmupScreen = (): WarmupScreen => {
  const { rule, warmups } = listWarmups()
  return {
    rule, warmups, pendingToday: warmups.filter(needsWarmupToday).length, phoneAccounts: warmups.map(phoneAccount),
    devices: listDevices(),
  }
}

export interface WarmupAccountScreen {
  rule: WarmupRule
  warmup: WarmupOverview
  /** Todas as contas da mesma persona, inclusive esta. */
  personaWarmups: WarmupOverview[]
}

export const warmupAccountScreen = (id: string): WarmupAccountScreen | null => {
  const { rule, warmups } = listWarmups()
  const warmup = warmups.find(({ account }) => String(account.id) === id)
  if (!warmup) return null
  return { rule, warmup, personaWarmups: warmups.filter(({ persona }) => persona.id === warmup.persona.id) }
}

export interface DeviceAccount {
  id: number
  platform: Platform
  handle: string
  persona: string
  device: Device | null
}

export interface DevicesScreen {
  devices: (Device & { accountIds: number[]; connected: boolean; problem: string | null })[]
  /** Ligados ao Mac e ainda sem cadastro. */
  available: ConnectedDevice[]
  accounts: DeviceAccount[]
}

export const devicesScreen = async (): Promise<DevicesScreen> => {
  const connected = await connectedDevices()
  const devices = listDevices()
  const { saved, available } = matchDevices(devices, connected)
  const accounts = listWarmups().warmups.map(({ account, persona, device }): DeviceAccount => (
    { id: account.id, platform: account.platform, handle: account.handle, persona: persona.name, device }
  ))
  return {
    available, accounts,
    devices: devices.map((device) => ({
      ...device,
      accountIds: accounts.filter((account) => account.device?.id === device.id).map(({ id }) => id),
      connected: saved.has(device.id),
      problem: saved.get(device.id)?.problem ?? null,
    })),
  }
}
