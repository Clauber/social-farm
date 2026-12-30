import { describe, expect, it } from 'vitest'
import type { WarmupSession } from '@/lib/types'
import { assessWarmup, explainWarmup, glanceAt, totalWarmup, warmupDays } from '@/lib/warmup'

const now = new Date(2026, 11, 28, 15)
const rule = { days: 3, minutes: 45, pauseDays: 7 }
const daysAgo = (days: number, hour = 10): number => new Date(2026, 11, 28 - days, hour).getTime() / 1000
const session = (days: number, overrides: Partial<WarmupSession> = {}): WarmupSession => ({
  id: days, accountId: 1, startedAt: daysAgo(days), minutes: 15, videosWatched: 10, videosPartial: 3, likes: 5, comments: 1, follows: 1,
  saves: 2, searches: '', notes: '', warning: '', ...overrides,
})
const assess = (sessions: WarmupSession[], extra: { postedAt?: number[]; markedWarmAt?: number } = {}) =>
  assessWarmup({ sessions, postedAt: extra.postedAt ?? [], markedWarmAt: extra.markedWarmAt ?? null, rule, now })

describe('assessWarmup', () => {
  it('não começou sem aquecimentos, mesmo com vídeos postados', () => {
    expect(assess([])).toMatchObject({ state: 'not_started', days: 0, idleDays: null })
    expect(assess([], { postedAt: [daysAgo(1)] }).state).toBe('not_started')
  })
  it('conta dias diferentes, não sessões', () => {
    const twiceToday = [session(0), session(0, { startedAt: daysAgo(0, 14), minutes: 60 })]
    expect(assess(twiceToday)).toMatchObject({ state: 'warming', days: 1, minutes: 75, doneToday: true })
  })
  it('exige os dias e também os minutos', () => {
    expect(assess([session(2, { minutes: 5 }), session(1), session(0)]).state).toBe('warming')
    expect(assess([session(2), session(1), session(0)]).state).toBe('warm')
  })
  it('esfria depois da pausa, no limite do dia', () => {
    const until = (last: number): WarmupSession[] => [session(last + 2), session(last + 1), session(last)]
    expect(assess(until(7)).state).toBe('warm')
    expect(assess(until(8))).toMatchObject({ state: 'cooled', idleDays: 8, days: 0 })
  })
  it('recomeça a contagem depois de esfriar', () => {
    expect(assess([session(20), session(19), session(18), session(0)])).toMatchObject({ state: 'warming', days: 1 })
  })
  it('mantém a conta aquecida enquanto ela posta', () => {
    expect(assess([session(20), session(19), session(18)], { postedAt: [daysAgo(12), daysAgo(6), daysAgo(1)] }).state).toBe('warm')
  })
  it('aceita conta marcada como aquecida, que também esfria', () => {
    expect(assess([], { markedWarmAt: daysAgo(2) }).state).toBe('warm')
    expect(assess([], { markedWarmAt: daysAgo(9) }).state).toBe('cooled')
  })
  it('aviso recente vem antes de tudo e some depois de 3 dias', () => {
    const base = [session(4), session(1), session(0)]
    expect(assess([...base, session(2, { warning: 'Ação bloqueada' })])).toMatchObject({ state: 'warning', warning: 'Ação bloqueada' })
    expect(assess([...base, session(3, { warning: 'Ação bloqueada' })]).state).toBe('warm')
  })
})

describe('glanceAt', () => {
  const glance = (sessions: WarmupSession[], extra = {}) => glanceAt(assess(sessions, extra), rule)

  it('mostra primeiro os dias que faltam e, com eles cumpridos, os minutos', () => {
    expect(glance([session(1), session(0)]).summary).toBe('Aquecendo, 2 de 3 dias')
    expect(glance([session(2, { minutes: 5 }), session(1), session(0)]).summary).toBe('Aquecendo, 35 de 45 min')
  })
  it('mede o anel pelo critério mais atrasado', () => {
    expect(glance([session(1, { minutes: 5 }), session(0, { minutes: 4 })]).progress).toBeCloseTo(9 / 45)
    expect(glance([session(0, { minutes: 300 })]).progress).toBeCloseTo(1 / 3)
  })
  it('enche o anel da conta aquecida, mesmo marcada à mão', () => {
    expect(glance([], { markedWarmAt: daysAgo(1) })).toEqual({ state: 'warm', summary: 'Aquecida', progress: 1, doneToday: false })
  })
  it('resume só com a situação quem não está no meio do caminho', () => {
    expect(glance([])).toMatchObject({ summary: 'Não começou', progress: 0 })
    expect(glance([session(9)])).toMatchObject({ summary: 'Esfriou', progress: 0 })
    expect(glance([session(0, { warning: 'Ação bloqueada' })])).toMatchObject({ summary: 'Com aviso', doneToday: true })
  })
})

describe('explainWarmup', () => {
  const explain = (sessions: WarmupSession[], extra: { markedWarmAt?: number } = {}): string =>
    explainWarmup(assess(sessions, extra), rule, extra.markedWarmAt !== undefined)

  it('diz só o que falta', () => {
    expect(explain([session(0)])).toBe('Ainda precisa de 2 dias e 30 min.')
    expect(explain([session(0, { minutes: 45 })])).toBe('Ainda precisa de 2 dias.')
    expect(explain([session(2, { minutes: 5 }), session(1), session(0)])).toBe('Ainda precisa de 10 min.')
    expect(explain([session(1), session(0)])).toBe('Ainda precisa de 1 dia e 15 min.')
  })
  it('separa quem cumpriu a regra de quem foi marcada à mão', () => {
    expect(explain([session(2), session(1), session(0)])).toBe('Cumpriu os dias e os minutos da regra.')
    expect(explain([], { markedWarmAt: daysAgo(1) })).toBe('Marcada por você como aquecida.')
  })
  it('explica as outras situações', () => {
    expect(explain([])).toBe('Nenhum aquecimento registrado.')
    expect(explain([session(9)])).toBe('Parada há 9 dias. A contagem recomeça no próximo aquecimento.')
    expect(explain([session(1, { warning: 'Ação bloqueada' })])).toBe('O TikTok avisou: Ação bloqueada')
  })
})

describe('relatório', () => {
  it('soma tudo o que foi feito', () => {
    expect(totalWarmup([session(1), session(0)])).toEqual({ minutes: 30, videosWatched: 20, videosPartial: 6, likes: 10, comments: 2, follows: 2, saves: 4 })
    expect(totalWarmup([]).minutes).toBe(0)
  })
  it('monta a régua terminando hoje', () => {
    const days = warmupDays([session(0), session(0, { startedAt: daysAgo(0, 9) }), session(1, { warning: 'x' })], 3, now)
    expect(days.map(({ minutes, hasWarning }) => [minutes, hasWarning])).toEqual([[0, false], [15, true], [30, false]])
  })
})
