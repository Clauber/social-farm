import { listOverviews } from '@/server/overview'
import { type WarmupGlance, glanceAt } from '@/lib/warmup'
import { listWarmups, needsWarmupToday } from '@/server/warmup-overview'

export interface NavPersona {
  id: number
  name: string
  portrait: string | null
  paused: boolean
  /** A primeira é a conta que mais precisa de atenção; é dela o aquecimento mostrado. */
  accountIds: number[]
  warmup: WarmupGlance | null
}

export interface Navigation {
  personas: NavPersona[]
  /** Quantas contas ainda falta aquecer hoje. */
  pendingToday: number
}

export const getNavigation = (): Navigation => {
  const { rule, warmups } = listWarmups()
  const byPersona = Map.groupBy(warmups, ({ persona }) => persona.id)
  return {
    pendingToday: warmups.filter(needsWarmupToday).length,
    personas: listOverviews(null).map(({ persona, portrait }) => {
      const own = byPersona.get(persona.id) ?? []
      const [mostUrgent] = own
      return {
        id: persona.id,
        name: persona.name,
        portrait,
        paused: persona.status === 'paused',
        accountIds: own.map(({ account }) => account.id),
        warmup: mostUrgent ? glanceAt(mostUrgent.assessment, rule) : null,
      }
    }),
  }
}
