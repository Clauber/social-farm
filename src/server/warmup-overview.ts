import { listOverviews } from '@/server/overview'
import { getWarmupRule, listDevices, listWarmupSessions } from '@/server/store'
import type { Device } from '@/lib/device'
import type { Account, Persona, WarmupRule, WarmupSession } from '@/lib/types'
import { type WarmupAssessment, type WarmupState, assessWarmup } from '@/lib/warmup'

export interface WarmupOverview {
  persona: Persona
  account: Account
  device: Device | null
  portrait: string | null
  sessions: WarmupSession[]
  assessment: WarmupAssessment
}

export interface WarmupBoard {
  rule: WarmupRule
  warmups: WarmupOverview[]
}

// Quem precisa de atenção aparece primeiro.
const urgency: Record<WarmupState, number> = { warning: 0, cooled: 1, not_started: 2, warming: 3, warm: 4 }

export const listWarmups = (): WarmupBoard => {
  const rule = getWarmupRule()
  const sessions = Map.groupBy(listWarmupSessions(), ({ accountId }) => accountId)
  const devices = new Map(listDevices().map((device) => [device.id, device]))
  const warmups = listOverviews(null).flatMap(({ persona, accounts, videos, portrait }) =>
    accounts.map((account): WarmupOverview => {
      const ownSessions = sessions.get(account.id) ?? []
      return {
        persona,
        account,
        device: account.deviceId === null ? null : devices.get(account.deviceId) ?? null,
        portrait,
        sessions: ownSessions,
        assessment: assessWarmup({
          sessions: ownSessions,
          postedAt: videos.filter(({ accountId }) => accountId === account.id).map(({ postedAt }) => postedAt),
          markedWarmAt: account.markedWarmAt,
          rule,
        }),
      }
    }),
  )
  return {
    rule,
    warmups: warmups.toSorted(
      (a, b) =>
        a.persona.status.localeCompare(b.persona.status)
        || urgency[a.assessment.state] - urgency[b.assessment.state]
        || a.persona.name.localeCompare(b.persona.name, 'pt-BR'),
    ),
  }
}

/** Conta com aviso recente fica de fora. */
export const needsWarmupToday = ({ persona, assessment }: WarmupOverview): boolean =>
  persona.status === 'active' && !assessment.doneToday && assessment.state !== 'warm' && assessment.state !== 'warning'
