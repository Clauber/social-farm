import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
// @ts-expect-error A ponte abre este módulo JavaScript direto pelo Node.
import { dismissalOptions, isAlert, isBackLabel, isContent, requiresConsent } from '../../scripts/iphone-navigation.mjs'

const dir = mkdtempSync(path.join(tmpdir(), 'ugc-navegacao-'))
process.env.UGC_DATA_DIR = dir
const store = await import('@/server/store')
const { getDb } = await import('@/server/db')
const { getNavigation } = await import('@/server/navigation')
const { nowInSeconds } = await import('@/lib/dates')

const entry = { minutes: 15, videosWatched: 0, videosPartial: 0, likes: 0, comments: 0, follows: 0, saves: 0, searches: '', notes: '', warning: '' }
const today = nowInSeconds()

describe('getNavigation', () => {
  const accounts: Record<string, number> = {}

  beforeAll(() => {
    const addPersona = (name: string, ...handles: string[]): number => {
      const personaId = store.insertPersona(name, '')
      for (const handle of handles) accounts[handle] = store.insertAccount(personaId, handle)
      return personaId
    }
    addPersona('Clara', 'clara.fria', 'clara.aviso')
    addPersona('Ana', 'ana')
    addPersona('Bia', 'bia')
    addPersona('Duda')
    const paused = addPersona('Eva', 'eva')
    store.updatePersona(paused, 'Eva', '', 'paused')
    store.insertWarmup(accounts['bia'] ?? 0, { ...entry, startedAt: today })
    store.insertWarmup(accounts['clara.aviso'] ?? 0, { ...entry, startedAt: today, warning: 'Ação bloqueada' })
  })
  afterAll(() => {
    getDb().close()
    rmSync(dir, { recursive: true })
  })

  it('lista toda persona, inclusive sem conta e pausada', () => {
    const { personas } = getNavigation()
    expect(personas.map(({ name, paused }) => [name, paused])).toEqual([
      ['Ana', false], ['Bia', false], ['Clara', false], ['Duda', false], ['Eva', true],
    ])
    expect(personas.find(({ name }) => name === 'Duda')).toMatchObject({ accountIds: [], warmup: null })
  })

  it('mostra o aquecimento da conta que mais precisa de atenção', () => {
    const clara = getNavigation().personas.find(({ name }) => name === 'Clara')
    expect(clara?.accountIds).toEqual([accounts['clara.aviso'], accounts['clara.fria']])
    expect(clara?.warmup).toMatchObject({ state: 'warning', summary: 'Com aviso' })
  })

  it('conta o que falta hoje sem a pausada, a que já aqueceu e a que levou aviso', () => {
    expect(getNavigation().pendingToday).toBe(2)
    store.setMarkedWarm(accounts['ana'] ?? 0, today)
    expect(getNavigation().pendingToday).toBe(1)
  })
})

describe('navegação da ponte em inglês', () => {
  const button = (label: string): { role: string; label: string } => ({ role: 'button', label })

  it('lista só a dispensa e mantém consentimentos e rascunhos protegidos', () => {
    const skip = button('Skip for now')
    const consent = ['Allow', 'I agree', 'Continue', 'Go to Settings'].map(button)
    expect(consent.every(requiresConsent)).toBe(true)
    expect(dismissalOptions([skip, ...consent], new Map())).toEqual([skip])
    expect(dismissalOptions([skip, { role: 'text_field', value: 'Draft' }], new Map())).toEqual([])
    expect(['Back', 'Close comments', 'Voltar'].every(isBackLabel)).toBe(true)
  })

  it.each([
    'Security verification', 'Security alert', 'Suspicious activity', 'Too many login attempts. Try again later.',
    'Log in to TikTok', 'Log in to continue', 'Sign in', 'Account suspended', 'Your account has been restricted',
    'Please try again later', 'CAPTCHA',
  ])('trata %s como alerta', (label) => {
    expect(isAlert(button(label))).toBe(true)
    expect(isContent(button(label), 'nina')).toBe(false)
  })

  it('preserva legendas, nomes de áudio e comentários parecidos com alertas', () => {
    expect(isAlert(button('After too many attempts, we made it.'))).toBe(false)
    for (const label of ['Original sound - Security alert', 'Sound: Account suspended', 'Lia said Account suspended, commented'])
      expect(isContent(button(label), 'nina')).toBe(true)
  })
})
