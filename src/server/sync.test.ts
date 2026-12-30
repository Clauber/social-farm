import { describe, expect, it } from 'vitest'
import { chooseLimit } from '@/server/sync'
import { recoverPartialList } from '@/server/tiktok'

describe('chooseLimit', () => {
  it('busca o histórico na primeira leitura e depois de uma leitura cortada', () => {
    expect(chooseLimit(0, 224)).toBe(150)
    expect(chooseLimit(75, 224)).toBe(150)
  })
  it('busca só os recentes com o histórico guardado, mesmo faltando algum vídeo oculto', () => {
    expect(chooseLimit(150, 224)).toBe(60)
    expect(chooseLimit(19, 21)).toBe(60)
  })
})

describe('recoverPartialList', () => {
  it('aproveita os vídeos lidos antes do corte e aceita saída vazia', () => {
    expect(recoverPartialList('{"entries":[{"id":"1","timestamp":10,"view_count":3}]}')).toMatchObject([{ id: '1', views: 3 }])
    expect(recoverPartialList('')).toEqual([])
    expect(recoverPartialList('null\n')).toEqual([])
  })
})
