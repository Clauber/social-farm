import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

const dir = mkdtempSync(path.join(tmpdir(), 'ugc-api-'))
process.env.UGC_DATA_DIR = dir
const store = await import('@/server/store')
const { getDb } = await import('@/server/db')
const { postWarmup } = await import('@/server/routes/aquecimentos')

const send = async (body: unknown, headers: Record<string, string> = {}): Promise<{ status: number; error?: string }> => {
  const response = await postWarmup(new Request('http://127.0.0.1:4477/api/aquecimentos', {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  }))
  return { status: response.status, error: (await response.json()).error }
}

describe('POST /api/aquecimentos', () => {
  const accountId = store.insertAccount(store.insertPersona('Bia', ''), 'bia.mae')
  const entry = { handle: '@Bia.Mae', startedAt: '2026-01-10T10:30', minutes: 15, likes: 8 }

  afterAll(() => {
    getDb().close()
    rmSync(dir, { recursive: true })
  })

  it('registra só com os campos obrigatórios e não duplica o mesmo horário', async () => {
    expect(await send(entry)).toEqual({ status: 201, error: undefined })
    expect(store.listWarmupSessions()).toMatchObject([{ accountId, minutes: 15, likes: 8, videosWatched: 0, notes: '' }])
    expect(await send(entry)).toEqual({ status: 409, error: 'Esta conta já tem um aquecimento nesse horário.' })
  })

  it('diz em qual campo do JSON está cada problema', async () => {
    expect(await send({ ...entry, minutes: 0, likes: -1 })).toEqual({
      status: 400, error: 'minutes: Informe a duração em minutos. likes: Use zero ou mais.',
    })
    expect(await send({ minutes: 15, startedAt: 'ontem' })).toEqual({
      status: 400, error: 'startedAt: Informe o dia e a hora. handle: Use o @ da conta ou o link do perfil, como @nomedaconta.',
    })
    expect((await send([])).status).toBe(400)
    expect((await send('texto')).error).toBe('Envie um objeto JSON.')
  })

  it('recusa conta desconhecida e pedido de outro site', async () => {
    expect(await send({ ...entry, handle: 'outra' })).toEqual({ status: 404, error: '@outra não está cadastrada no painel.' })
    expect((await send(entry, { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect((await send(entry, { 'content-type': 'text/plain' })).status).toBe(415)
    expect(store.listWarmupSessions()).toHaveLength(1)
  })

  it('separa os registros de um mesmo @ por rede e recusa uma rede inválida', async () => {
    const instagram = store.insertAccount(store.insertPersona('Bia 2', ''), 'bia.mae', 'instagram')
    const request = { ...entry, platform: 'instagram', handle: 'https://instagram.com/Bia.Mae/' }
    expect((await send(request)).status).toBe(201)
    expect((await send(request)).status).toBe(409)
    expect((await send({ ...entry, platform: 'outra' })).status).toBe(400)
    expect(store.listWarmupSessions().map((session) => session.accountId).sort()).toEqual([accountId, instagram])
  })
})
