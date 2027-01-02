import { createHash, createHmac, generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { Draft } from '@/lib/drafts'

const dir = mkdtempSync(path.join(tmpdir(), 'ugc-agent-caller-'))
vi.stubEnv('UGC_DATA_DIR', dir)
const store = await import('@/server/store')
const { getDb } = await import('@/server/db')
const { saveDraftMedia } = await import('@/server/draft-media')
const rae = store.insertPersona('TEST Rae', '')
const other = store.insertPersona('TEST other', '')
const raeAccount = store.insertAccount(rae, 'test_raevenbabe', 'instagram')
const raeUnscopedAccount = store.insertAccount(rae, 'test_rae_second', 'instagram')
const otherAccount = store.insertAccount(other, 'test_other', 'instagram')

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const pem = (name: string, key: KeyObject) => {
  const file = path.join(dir, name)
  writeFileSync(file, key.export({ type: key.type === 'private' ? 'pkcs8' : 'spki', format: 'pem' }))
  return file
}
const issuer = 'https://chat.example.com'
const audience = 'farm.example.com'
const org = 'TEST-org'
const tools = ['list_drafts', 'get_draft', 'create_draft', 'update_draft', 'submit_draft', 'withdraw_draft', 'get_voice_profile', 'upload_draft_media']
const env = {
  SOCIAL_FARM_EDITORIAL_KEY_FILE: pem('editorial.pub', publicKey), SOCIAL_FARM_MCP_ISSUER: issuer, SOCIAL_FARM_MCP_HOST: audience,
  SOCIAL_FARM_MCP_ORGANIZATION: org, SOCIAL_FARM_MCP_AGENTS: 'vee-test,reader-test,unscoped-test,misscoped-test',
  SOCIAL_FARM_MCP_SCOPES: JSON.stringify({
    'vee-test': { tools, personaIds: [rae], accountIds: [raeAccount] },
    'reader-test': { tools: ['get_draft'], personaIds: [rae], accountIds: [raeAccount] },
    // Rae's persona with another persona's account.
    'misscoped-test': { tools, personaIds: [rae], accountIds: [otherAccount] },
  }),
}
for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)
const { app } = await import('@/server/app')
const { loadEditorialCaller } = await import('@/server/agent-caller')
afterAll(() => {
  getDb().close()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
const digest = (body: string) => createHash('sha256').update(body).digest('base64url')
/** What mcp.mjs signs. The panel refuses statements from the second it started, so these are dated just after. */
const statement = (op: string, body: string, claims: Record<string, unknown> = {}, key = privateKey) => {
  const iat = Math.floor(Date.now() / 1000) + 2
  const signed = `${part({ alg: 'EdDSA', typ: 'JWT' })}.${part({ iss: issuer, aud: audience, org, agent: 'vee-test', op, sha: digest(body), iat, exp: iat + 30, jti: randomUUID(), ...claims })}`
  return `${signed}.${sign(null, Buffer.from(signed), key).toString('base64url')}`
}
const post = (operation: string, input: unknown, caller?: string | null, body = JSON.stringify(input)) =>
  app.request(`http://localhost/api/agent/editorial/${operation}`, {
    method: 'POST', body,
    headers: { 'content-type': 'application/json', ...(caller !== null && { 'x-social-farm-caller': caller ?? statement(operation, body) }) },
  })
const call = async (operation: string, input: unknown) => {
  const response = await post(operation, input)
  expect(response.status).toBe(200)
  return response.json()
}
const png = Buffer.alloc(33)
png.write('\x89PNG\r\n\x1a\n', 0, 'binary')
png.writeUInt32BE(13, 8)
png.write('IHDR', 12)
png.writeUInt32BE(10, 16)
png.writeUInt32BE(20, 20)
const photo = (id: string) => ({ kind: 'photo', payload: { caption: 'TEST LEGION-101 review only', media: [{ id, type: 'image' }] } })
let key = 0
const createInput = (mediaId: string, extra = {}) => ({ personaId: rae, accountId: raeAccount, content: photo(mediaId), idempotencyKey: `TEST-${++key}`, ...extra })
const upload = async () => (await call('upload', { personaId: rae, mimeType: 'image/png', base64: png.toString('base64') })).value as { id: string }

describe('signed editorial calls', () => {
  it('runs every AC4 operation for Vee on Rae and records the verified agent', async () => {
    const media = await upload()
    const input = createInput(media.id)
    const created = (await call('create', input)).value.draft as Draft
    expect(created).toMatchObject({ personaId: rae, accountId: raeAccount, status: 'draft', createdBy: 'agent:vee-test' })
    expect((await call('create', input)).value.draft.id).toBe(created.id)
    expect(await call('create', { ...input, content: { ...photo(media.id), payload: { ...photo(media.id).payload, caption: 'Changed' } } })).toMatchObject({ ok: false, code: 'conflict' })
    const command = { personaId: rae, draftId: created.id }
    const edited = (await call('update', { ...command, revision: created.revision, content: { ...photo(media.id), payload: { ...photo(media.id).payload, caption: 'TEST LEGION-101 edited' } } })).value.draft as Draft
    expect(await call('update', { ...command, revision: created.revision, content: photo(media.id) })).toMatchObject({ ok: false, code: 'conflict' })
    const submitted = (await call('submit', { ...command, revision: edited.revision })).value.draft as Draft
    expect(submitted.status).toBe('in_review')
    const read = (await call('get', command)).value
    expect(read.draft).toMatchObject({ status: 'in_review', approvedRevision: null, scheduled_at: null, platform_url: null, error: null })
    expect((await call('list', { personaId: rae, accountId: raeAccount })).value.drafts.map(({ id }: Draft) => id)).toContain(created.id)
    expect((await call('withdraw', { ...command, revision: submitted.revision })).value.draft.status).toBe('draft')
    const voice = (await call('voice', { personaId: rae })).value
    expect(voice).toMatchObject({ persona_id: rae, accounts: [{ id: raeAccount, platform: 'instagram', handle: 'test_raevenbabe' }] })
    expect(new Set((await call('get', command)).value.events.map(({ actor }: { actor: string }) => actor))).toEqual(new Set(['agent:vee-test']))
  })

  it('ignores a scope or identity written in the body', async () => {
    const claimed = { scope: { agentId: 'vee-test', personaIds: [rae, other] }, input: { personaId: other } }
    expect(await call('list', claimed)).toMatchObject({ ok: false, code: 'validation' })
    expect(await call('list', { personaId: other, agentId: 'vee-test' })).toMatchObject({ ok: false, code: 'validation' })
  })

  it('gives foreign and missing personas, accounts, drafts and media the same not-found answer', async () => {
    const own = await upload()
    const foreignMedia = (await saveDraftMedia(other, png, 'image/png')) as { ok: true, value: { id: string } }
    const foreignDraft = store.createDraft([other], createInput(foreignMedia.value.id, { personaId: other, accountId: otherAccount }), { role: 'owner' })
    if (!foreignDraft.ok) throw Error(foreignDraft.error)
    const notFound = await call('get', { personaId: rae, draftId: 999_999 })
    expect(notFound).toMatchObject({ ok: false, code: 'not_found' })
    for (const [operation, input] of [
      ['list', { personaId: other }], ['voice', { personaId: other }], ['get', { personaId: other, draftId: foreignDraft.value.id }],
      ['get', { personaId: rae, draftId: foreignDraft.value.id }],
      ['create', createInput(own.id, { accountId: otherAccount })], ['create', createInput(own.id, { accountId: 999_999 })],
      ['create', createInput(foreignMedia.value.id)], ['create', createInput(`drafts/${rae}/00000000-0000-0000-0000-000000000000.png`)],
      ['upload', { personaId: other, mimeType: 'image/png', base64: png.toString('base64') }],
    ] as const) expect(await call(operation, input), `${operation} ${JSON.stringify(input)}`).toEqual(notFound)
    expect(store.listDrafts([other]).map(({ id }) => id)).toEqual([foreignDraft.value.id])
  })

  it("keeps Vee to @raevenbabe among Rae's accounts", async () => {
    const media = await upload()
    const outside = store.createDraft([rae], createInput(media.id, { accountId: raeUnscopedAccount }), { role: 'owner' })
    if (!outside.ok) throw Error(outside.error)
    const notFound = await call('get', { personaId: rae, draftId: 999_999 })
    const command = { personaId: rae, draftId: outside.value.id, revision: outside.value.revision }
    for (const [operation, input] of [
      ['create', createInput(media.id, { accountId: raeUnscopedAccount })], ['get', { personaId: rae, draftId: outside.value.id }],
      ['update', { ...command, content: photo(media.id) }], ['submit', command], ['list', { personaId: rae, accountId: raeUnscopedAccount }],
    ] as const) expect(await call(operation, input), operation).toEqual(notFound)
    expect((await call('list', { personaId: rae })).value.drafts.map(({ id }: Draft) => id)).not.toContain(outside.value.id)
    expect((await call('voice', { personaId: rae })).value.accounts).toEqual([{ id: raeAccount, platform: 'instagram', handle: 'test_raevenbabe' }])
    expect(store.getDraft([rae], outside.value.id)).toEqual(outside.value)
  })

  it("opens nothing for a scope whose accounts are not the persona's", async () => {
    const notFound = await call('get', { personaId: rae, draftId: 999_999 })
    for (const [operation, input] of [
      ['upload', { personaId: rae, mimeType: 'image/png', base64: png.toString('base64') }], ['voice', { personaId: rae }], ['list', { personaId: rae }],
    ] as const) {
      const body = JSON.stringify(input)
      const response = await post(operation, input, statement(operation, body, { agent: 'misscoped-test' }))
      expect(await response.json(), operation).toEqual(notFound)
    }
  })
})

describe('refused callers', () => {
  const body = JSON.stringify({ personaId: rae, accountId: raeAccount, content: photo('x'), idempotencyKey: 'TEST-refused' })
  const { privateKey: otherKey } = generateKeyPairSync('ed25519')
  const now = Math.floor(Date.now() / 1000)
  const reader = statement('create', body, { agent: 'reader-test' }).split('.')
  const hs256 = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ iss: issuer, aud: audience, org, agent: 'vee-test', iat: now, exp: now + 60, jti: randomUUID() })}`
  it.each([
    ['no statement', null],
    ['not a statement', 'TEST-not-a-statement'],
    ['another key', statement('create', body, {}, otherKey)],
    ['claims swapped after signing', `${reader[0]}.${statement('create', body).split('.')[1]}.${reader[2]}`],
    ["agentes.chat's own HS256 statement", `${hs256}.${createHmac('sha256', 'TEST-secret-never-a-credential').update(hs256).digest('base64url')}`],
    ['another issuer', statement('create', body, { iss: 'https://other.example.com' })],
    ['another audience', statement('create', body, { aud: 'other.example.com' })],
    ['no audience', statement('create', body, { aud: undefined })],
    ['another workspace', statement('create', body, { org: 'TEST-other-org' })],
    ['an unknown agent', statement('create', body, { agent: 'TEST-unknown' })],
    ['an allowlisted agent without a scope', statement('create', body, { agent: 'unscoped-test' })],
    ['a scope without the tool', statement('create', body, { agent: 'reader-test' })],
    ['a statement for another operation', statement('get', body)],
    ['a statement for another body', statement('create', body.replace('TEST-refused', 'TEST-other'))],
    ['an expired statement', statement('create', body, { iat: now - 120, exp: now - 60 })],
    ['a statement that lives too long', statement('create', body, { exp: now + 3600 })],
    ['a statement that ends before it starts', statement('create', body, { iat: now + 4, exp: now + 1 })],
  ])('refuses %s', async (_, caller) => {
    const before = store.listDrafts([rae, other])
    const response = await post('create', null, caller, body)
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'Chamada de agente recusada.' })
    expect(store.listDrafts([rae, other])).toEqual(before)
  })

  it('accepts a statement once', async () => {
    const input = { personaId: rae }
    const caller = statement('list', JSON.stringify(input))
    expect((await post('list', input, caller)).status).toBe(200)
    expect((await post('list', input, caller)).status).toBe(403)
  })

  it.each(['approve', 'reject', 'requeue', 'resolve', 'resolve_published', 'claim', 'publish', 'share', 'mark_posted', 'captures', 'capture', 'phone', 'device', 'credentials', 'env'])
  ('keeps %s closed even with a valid statement', async (operation) => {
    expect((await post(operation, { personaId: rae })).status).toBe(403)
  })

  it('opens no other method or path', async () => {
    expect((await app.request('http://localhost/api/agent/editorial/list')).status).toBe(403)
    expect((await post('list/extra', { personaId: rae })).status).toBe(403)
  })
})

describe('caller configuration', () => {
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey
  it.each([
    ['no key', { SOCIAL_FARM_EDITORIAL_KEY_FILE: '' }],
    ['the empty /dev/null mount', { SOCIAL_FARM_EDITORIAL_KEY_FILE: '/dev/null' }],
    ['a missing key file', { SOCIAL_FARM_EDITORIAL_KEY_FILE: path.join(dir, 'missing.pub') }],
    ['the private key', { SOCIAL_FARM_EDITORIAL_KEY_FILE: pem('editorial.key', privateKey) }],
    ['a key of another type', { SOCIAL_FARM_EDITORIAL_KEY_FILE: pem('ec.pub', ec) }],
    ['no issuer', { SOCIAL_FARM_MCP_ISSUER: '' }],
    ['no audience', { SOCIAL_FARM_MCP_HOST: '' }],
    ['no workspace', { SOCIAL_FARM_MCP_ORGANIZATION: '' }],
    ['no agents', { SOCIAL_FARM_MCP_AGENTS: '' }],
    ['scopes that are not JSON', { SOCIAL_FARM_MCP_SCOPES: '{' }],
    ['an unknown tool', { SOCIAL_FARM_MCP_SCOPES: JSON.stringify({ 'vee-test': { tools: ['approve_draft'], personaIds: [rae], accountIds: [raeAccount] } }) }],
    ['an unknown scope field', { SOCIAL_FARM_MCP_SCOPES: JSON.stringify({ 'vee-test': { tools, personaIds: [rae], accountIds: [raeAccount], handles: ['test_raevenbabe'] } }) }],
    ['no persona', { SOCIAL_FARM_MCP_SCOPES: JSON.stringify({ 'vee-test': { tools, personaIds: [], accountIds: [raeAccount] } }) }],
    ['no account list', { SOCIAL_FARM_MCP_SCOPES: JSON.stringify({ 'vee-test': { tools, personaIds: [rae] } }) }],
    ['no account', { SOCIAL_FARM_MCP_SCOPES: JSON.stringify({ 'vee-test': { tools, personaIds: [rae], accountIds: [] } }) }],
    ['an invalid account ID', { SOCIAL_FARM_MCP_SCOPES: JSON.stringify({ 'vee-test': { tools, personaIds: [rae], accountIds: [0] } }) }],
  ])('stays closed with %s', (_, change) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(loadEditorialCaller({ ...env, ...change })).toBeNull()
    error.mockRestore()
  })

  it('dates the restart cutoff from the process start, because the panel loads the module on the first request', () => {
    const input = JSON.stringify({ personaId: rae })
    const now = Math.floor(Date.now() / 1000)
    vi.spyOn(process, 'uptime').mockReturnValue(60)
    const check = loadEditorialCaller(env)!
    expect(check(statement('list', input, { iat: now, exp: now + 30 }), 'list', Buffer.from(input))).toEqual({ agentId: 'vee-test', personaIds: [rae], accountIds: [raeAccount] })
    vi.spyOn(process, 'uptime').mockReturnValue(10)
    expect(() => loadEditorialCaller(env)!(statement('list', input, { iat: now - 20, exp: now + 10 }), 'list', Buffer.from(input))).toThrow('statement from before the start')
    vi.restoreAllMocks()
  })
})
