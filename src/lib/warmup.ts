import { addDays, daysBetween, startOfDay, toDay } from '@/lib/dates'
import { formatMinutes, pluralize } from '@/lib/format'
import { type Platform, platforms } from '@/lib/platform'
import type { WarmupEntry, WarmupRule, WarmupSession } from '@/lib/types'

const WARNING_DAYS = 3

export type WarmupState = 'not_started' | 'warming' | 'warm' | 'cooled' | 'warning'

export interface WarmupAssessment {
  state: WarmupState
  /** Dias e minutos do ciclo atual. O ciclo recomeça depois de uma pausa maior que a da regra. */
  days: number
  minutes: number
  idleDays: number | null
  doneToday: boolean
  warning: string | null
}

interface WarmupHistory {
  sessions: WarmupSession[]
  /** Postar também mantém a conta ativa, então conta contra a pausa. */
  postedAt: number[]
  markedWarmAt: number | null
  rule: WarmupRule
  now?: Date
}

interface Activity {
  at: number
  minutes: number
  kind: 'session' | 'post' | 'mark'
}

const toDate = (seconds: number): Date => new Date(seconds * 1000)

export const assessWarmup = ({ sessions, postedAt, markedWarmAt, rule, now = new Date() }: WarmupHistory): WarmupAssessment => {
  const activities: Activity[] = [
    ...sessions.map(({ startedAt, minutes }): Activity => ({ at: startedAt, minutes, kind: 'session' })),
    ...postedAt.map((at): Activity => ({ at, minutes: 0, kind: 'post' })),
    ...(markedWarmAt === null ? [] : [{ at: markedWarmAt, minutes: 0, kind: 'mark' } as const]),
  ].toSorted((a, b) => a.at - b.at)

  let days = new Set<string>()
  let minutes = 0
  let warm = false
  let previous: Activity | null = null
  for (const activity of activities) {
    if (previous && daysBetween(toDate(previous.at), toDate(activity.at)) > rule.pauseDays) {
      days = new Set()
      minutes = 0
      warm = false
    }
    if (activity.kind === 'session') {
      days.add(toDay(toDate(activity.at)))
      minutes += activity.minutes
    }
    warm ||= activity.kind === 'mark' || (days.size >= rule.days && minutes >= rule.minutes)
    previous = activity
  }

  const idleDays = previous ? daysBetween(toDate(previous.at), now) : null
  const recentWarning = sessions
    .toSorted((a, b) => b.startedAt - a.startedAt)
    .find(({ warning, startedAt }) => warning !== '' && daysBetween(toDate(startedAt), now) < WARNING_DAYS)
  const base = {
    days: days.size,
    minutes,
    idleDays,
    doneToday: sessions.some(({ startedAt }) => toDay(toDate(startedAt)) === toDay(now)),
    warning: recentWarning?.warning ?? null,
  }

  if (recentWarning) return { ...base, state: 'warning' }
  if (sessions.length === 0 && markedWarmAt === null) return { ...base, state: 'not_started' }
  if (idleDays !== null && idleDays > rule.pauseDays) return { ...base, days: 0, minutes: 0, state: 'cooled' }
  return { ...base, state: warm ? 'warm' : 'warming' }
}

export const warmupLabels: Record<WarmupState, string> = {
  not_started: 'Não começou',
  warming: 'Aquecendo',
  warm: 'Aquecida',
  cooled: 'Esfriou',
  warning: 'Com aviso',
}

/** Situação do aquecimento em uma linha e em um anel, para quem mostra várias contas juntas. */
export interface WarmupGlance {
  state: WarmupState
  summary: string
  /** De 0 a 1. Vale o critério mais atrasado, porque a regra exige os dias e os minutos. */
  progress: number
  doneToday: boolean
}

export const glanceAt = ({ state, days, minutes, doneToday }: WarmupAssessment, rule: WarmupRule): WarmupGlance => {
  const missing = days < rule.days ? `${days} de ${rule.days} dias` : `${minutes} de ${rule.minutes} min`
  return {
    state,
    summary: state === 'warming' ? `${warmupLabels.warming}, ${missing}` : warmupLabels[state],
    progress: state === 'warm' ? 1 : Math.min(days / rule.days, minutes / rule.minutes, 1),
    doneToday,
  }
}

/** Diz o que falta ou por que a conta está nessa situação. */
export const explainWarmup = (
  { state, days, minutes, idleDays, warning }: WarmupAssessment, rule: WarmupRule, markedByHand: boolean, platform: Platform = 'tiktok',
): string => {
  const missingDays = Math.max(rule.days - days, 0)
  const missingMinutes = Math.max(rule.minutes - minutes, 0)
  const missing = [
    ...(missingDays > 0 ? [pluralize(missingDays, 'dia', 'dias')] : []),
    ...(missingMinutes > 0 ? [formatMinutes(missingMinutes)] : []),
  ].join(' e ')
  const explanations: Record<WarmupState, string> = {
    not_started: 'Nenhum aquecimento registrado.',
    warming: `Ainda precisa de ${missing}.`,
    warm: markedByHand ? 'Marcada por você como aquecida.' : 'Cumpriu os dias e os minutos da regra.',
    cooled: `Parada há ${pluralize(idleDays ?? 0, 'dia', 'dias')}. A contagem recomeça no próximo aquecimento.`,
    warning: `O ${platforms[platform].name} avisou: ${warning}`,
  }
  return explanations[state]
}

export type WarmupTotals = Pick<WarmupEntry, 'minutes' | 'videosWatched' | 'videosPartial' | 'likes' | 'comments' | 'follows' | 'saves'>

export const totalWarmup = (sessions: WarmupTotals[]): WarmupTotals =>
  sessions.reduce<WarmupTotals>(
    (total, session) => ({
      minutes: total.minutes + session.minutes,
      videosWatched: total.videosWatched + session.videosWatched,
      videosPartial: total.videosPartial + session.videosPartial,
      likes: total.likes + session.likes,
      comments: total.comments + session.comments,
      follows: total.follows + session.follows,
      saves: total.saves + session.saves,
    }),
    { minutes: 0, videosWatched: 0, videosPartial: 0, likes: 0, comments: 0, follows: 0, saves: 0 },
  )

export interface WarmupDay {
  day: string
  date: Date
  minutes: number
  hasWarning: boolean
}

export const warmupDays = (sessions: WarmupSession[], days: number, now = new Date()): WarmupDay[] => {
  const byDay = Map.groupBy(sessions, ({ startedAt }) => toDay(toDate(startedAt)))
  const first = addDays(startOfDay(now), 1 - days)
  return Array.from({ length: days }, (_, index) => {
    const date = addDays(first, index)
    const day = toDay(date)
    const entries = byDay.get(day) ?? []
    return {
      day,
      date,
      minutes: entries.reduce((total, { minutes }) => total + minutes, 0),
      hasWarning: entries.some(({ warning }) => warning !== ''),
    }
  })
}
