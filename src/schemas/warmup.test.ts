import { describe, expect, it } from 'vitest'
import { saveWarmupSchema, warmupEntrySchema, warmupRuleSchema } from '@/schemas/warmup'

const valid = { startedAt: '2026-01-10T10:30', minutes: '15' }
const messages = (change: object): string[] =>
  warmupEntrySchema.safeParse({ ...valid, ...change }).error?.issues.map(({ message }) => message) ?? []

describe('warmupEntrySchema', () => {
  it('trata campos vazios como zero e texto vazio', () => {
    expect(warmupEntrySchema.parse({ ...valid, likes: '', comments: null })).toMatchObject({
      startedAt: new Date(2026, 0, 10, 10, 30).getTime() / 1000, minutes: 15, videosPartial: 0, likes: 0, comments: 0, notes: '', warning: '',
    })
  })
  it('registra sessões com mais de 600 minutos', () => {
    expect(warmupEntrySchema.parse({ ...valid, minutes: '601' }).minutes).toBe(601)
  })
  it('explica cada campo com uma frase só', () => {
    expect(messages({ startedAt: 'ontem' })).toEqual(['Informe o dia e a hora.'])
    expect(messages({ startedAt: undefined })).toEqual(['Informe o dia e a hora.'])
    expect(messages({ startedAt: '2999-01-01T00:00' })).toEqual(['O aquecimento não pode estar no futuro.'])
    expect(messages({ minutes: '' })).toEqual(['Informe a duração em minutos.'])
    expect(messages({ minutes: undefined })).toEqual(['Informe a duração em minutos.'])
    expect(messages({ minutes: '1.5' })).toEqual(['Use minutos inteiros.'])
    expect(messages({ minutes: 0 })).toEqual(['Informe a duração em minutos.'])
    expect(messages({ likes: '-1' })).toEqual(['Use zero ou mais.'])
    expect(messages({ likes: 'dez' })).toEqual(['Use um número.'])
    expect(messages({ likes: 5001 })).toEqual(['Use até 5.000.'])
    expect(messages({ videosPartial: 1.5 })).toEqual(['Use um número inteiro.'])
    expect(messages({ notes: 'a'.repeat(5001) })).toEqual(['Use até 5.000 letras.'])
  })
})

describe('saveWarmupSchema', () => {
  it('distingue sessão nova de edição', () => {
    expect(saveWarmupSchema.parse({ ...valid, accountId: 1, sessionId: null }).sessionId).toBeNull()
    expect(saveWarmupSchema.parse({ ...valid, accountId: 1, sessionId: 9 }).sessionId).toBe(9)
    expect(saveWarmupSchema.safeParse({ ...valid, accountId: 1 }).success).toBe(false)
  })
})

describe('warmupRuleSchema', () => {
  it('converte o que veio do formulário e recusa regra impossível', () => {
    expect(warmupRuleSchema.parse({ days: '7', minutes: '100', pauseDays: 7 })).toEqual({ days: 7, minutes: 100, pauseDays: 7 })
    expect(warmupRuleSchema.safeParse({ days: '0', minutes: '', pauseDays: '61' }).error?.issues.map(({ path, message }) => [path[0], message])).toEqual([
      ['days', 'Use pelo menos 1 dia.'], ['minutes', 'Use pelo menos 1 minuto.'], ['pauseDays', 'Use até 60 dias.'],
    ])
  })
})
