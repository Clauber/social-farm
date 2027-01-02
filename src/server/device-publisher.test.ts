import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Draft, DraftResult } from '@/lib/drafts'
import type { InstagramDevice, InstagramDeviceFactory } from '@/server/instagram-device'

const folder = mkdtempSync(path.join(tmpdir(), 'sf-publisher-test-'))
vi.stubEnv('UGC_DATA_DIR', folder)
const { MIGRATIONS, SCHEMA, getDb } = await import('@/server/db')
const old = new DatabaseSync(path.join(folder, 'ugc.db'))
old.exec(SCHEMA)
old.exec('PRAGMA foreign_keys=OFF')
for (const [index, sql] of MIGRATIONS.slice(0, 8).entries()) old.exec(`${sql}; PRAGMA user_version=${index + 1}`)
old.prepare('INSERT INTO personas (id,name,about,created_at) VALUES (800,?,?,1)').run('preserved@example.com', 'migration fixture')
old.close()
const store = await import('@/server/store')
const { runDraftDevice, publishNextDraft, capturePost, sanitisePublisherError, recoverAbandonedClaims } = await import('@/server/device-publisher')
const { latestBatch, withEditorialPhone } = await import('@/server/iphone-runner')
const { agentEditorial } = await import('@/server/agent-editorial')
const { saveDraftMedia, resolveDraftMedia } = await import('@/server/draft-media')
const { reviewScreen } = await import('@/server/screens')
const { nowInSeconds } = await import('@/lib/dates')
const value = <T>(result: DraftResult<T>): T => {
  if (!result.ok) throw Error(result.error)
  return result.value
}
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=', 'base64')
const shot = path.join(folder, 'screen.png')
writeFileSync(shot, png)
const owner = { role: 'owner' } as const
const system = { role: 'system' } as const
let personaId: number
let accountId: number
let deviceId: number
let counter = 0
const caption = 'SF TEST\nCafé, ação, naïve 🌈'
beforeEach(() => {
  vi.stubEnv('SOCIAL_FARM_LIVE_PUBLISH', '0')
  personaId = store.insertPersona(`persona-${++counter}@example.com`, '')
  deviceId = store.insertDevice({ name: 'Synthetic Android', system: 'android', serial: `test-${counter}` })
  accountId = store.insertAccount(personaId, `synthetic.${counter}`, 'instagram', deviceId)
})
afterAll(() => { getDb().close(); vi.unstubAllEnvs(); rmSync(folder, { recursive: true, force: true }) })
const queued = async (account = accountId): Promise<Draft> => {
  const media = value(await saveDraftMedia(personaId, png, 'image/png'))
  let draft = value(store.createDraft([personaId], {
    personaId, accountId: account, idempotencyKey: `key-${++counter}`,
    content: { kind: 'photo', payload: { caption, media: [{ id: media.id, type: 'image' }] } },
  }, owner))
  draft = value(store.applyDraftEvent([personaId], draft.id, draft.revision, 'submit', owner))
  return value(store.applyDraftEvent([personaId], draft.id, draft.revision, 'approve', owner))
}
const fake = (draft: Draft, overrides: Partial<InstagramDevice> = {}) => {
  const calls: string[] = []
  const phone: InstagramDevice = {
    importMedia: async () => { calls.push('import'); return { album: 'synthetic', items: [{ uri: 'content://media/external/images/media/1', type: 'image' }] } },
    compose: async () => { calls.push('compose'); return { captionReadback: caption, aiLabel: { offered: true, checked: true, screenshot: shot }, screenshot: shot, stopScreen: 'post-caption' } },
    share: async (_kind, beforeTap) => { beforeTap(); calls.push('share') },
    inspectNewest: async () => {
      calls.push('inspect')
      return { confirmed: true, handle: store.getAccount(accountId)!.handle, caption, mediaCount: 1, aiLabel: true, url: 'https://www.instagram.com/p/SYNTHETIC/' }
    },
    capture: async () => { calls.push('capture'); return { caption: 'Synthetic public post.', comments: ['nina.test commented: Nice.'], screenshot: shot } },
    discard: async () => { calls.push('discard'); return { discarded: true } },
    cleanup: async () => { calls.push('cleanup') },
    close: async () => { calls.push('close') },
    ...overrides,
  }
  const factory: InstagramDeviceFactory = async (_device, assertCurrent) => { assertCurrent(); calls.push('factory'); return phone }
  const run = (mode: 'dry-run' | 'live' = 'dry-run', revision = draft.revision) => runDraftDevice(personaId, draft.id, revision, mode, factory)
  return { calls, phone, factory, run }
}
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid
const editorialReservation = (id: string) =>
  ({ id, created: Date.now(), minutes: 0, prompt: 'editorial', agent: 'codex', jobs: [], active: true, stopping: false, pid: deadPid() })
// The publisher scans every persona, so queue tests start without drafts left queued by earlier tests.
const emptyQueue = () => getDb().prepare("UPDATE drafts SET status = 'rejected' WHERE status = 'queued'").run()

describe('device publisher and captures', () => {
  it('appends migrations 9 and 10 and preserves version-8 records', () => {
    expect(MIGRATIONS).toHaveLength(10)
    expect(getDb().prepare('PRAGMA user_version').get()?.user_version).toBe(10)
    expect(store.getPersona(800)?.name).toBe('preserved@example.com')
    expect(getDb().prepare('PRAGMA foreign_key_check').all()).toEqual([])
  })

  it('never claims or creates a bridge when live publishing is off', async () => {
    const draft = await queued()
    const f = fake(draft)
    expect(await f.run('live')).toMatchObject({ ok: false, code: 'forbidden' })
    expect(await publishNextDraft(f.factory)).toBeNull()
    expect(f.calls).toEqual([])
    expect(store.getDraft([personaId], draft.id)).toEqual(draft)
    expect(reviewScreen([personaId]).livePublishing).toBe(false)
  })

  it('records persona-bound dry-run evidence and an event without changing the draft', async () => {
    const draft = await queued()
    const f = fake(draft)
    expect(value(await f.run())).toMatchObject({ captionReadback: caption, aiLabel: { checked: true }, stopReason: null,
      cleanup: { discarded: true, mediaDeleted: true, closed: true } })
    expect(store.getDraft([personaId], draft.id)).toEqual(draft)
    expect(f.calls).toEqual(['factory', 'import', 'compose', 'discard', 'cleanup', 'close'])
    const receipt = store.listDraftDryRuns([personaId], draft.id)[0]!
    expect(readFileSync(resolveDraftMedia(personaId, receipt.screenshot!, 'image')!)).toEqual(png)
    expect(resolveDraftMedia(800, receipt.screenshot!, 'image')).toBeNull()
    expect(store.listDraftEvents([personaId], draft.id).at(-1)).toMatchObject({ event: 'dry_run', fromStatus: 'queued', toStatus: 'queued' })
    expect(reviewScreen([personaId]).dryRuns).toEqual([receipt])
  })

  it.each(['signature_mismatch', 'ai_label_not_enabled', 'caption_mismatch'])('stops %s before Share and always cleans up', async (reason) => {
    const draft = await queued()
    const f = fake(draft, { compose: async () => { throw Error(reason) } })
    expect(value(await f.run())).toMatchObject({ stopReason: sanitisePublisherError(Error(reason)), cleanup: { discarded: true, mediaDeleted: true, closed: true } })
    expect(f.calls).not.toContain('share')
    expect(store.getDraft([personaId], draft.id)?.status).toBe('queued')
  })

  it('rejects a composition whose AI label is not enabled', async () => {
    const draft = await queued()
    const f = fake(draft)
    f.phone.compose = async () => ({ captionReadback: caption, aiLabel: { offered: true, checked: false }, screenshot: shot, stopScreen: 'post-caption' })
    expect(value(await f.run())).toMatchObject({ stopReason: sanitisePublisherError(Error('ai_label_not_enabled')) })
    expect(f.calls).not.toContain('share')
  })

  it('does nothing for a stale revision or withdrawn approval', async () => {
    const draft = await queued()
    const f = fake(draft)
    expect(await f.run('dry-run', draft.revision - 1)).toMatchObject({ ok: false })
    value(store.applyDraftEvent([personaId], draft.id, draft.revision, 'withdraw_approval', owner))
    expect(await f.run()).toMatchObject({ ok: false })
    expect(f.calls).toEqual([])
  })

  it('stops a withdrawn approval during a dry run and still discards and closes', async () => {
    const draft = await queued()
    const f = fake(draft)
    const compose = f.phone.compose
    f.phone.compose = async (...args) => {
      value(store.applyDraftEvent([personaId], draft.id, draft.revision, 'withdraw_approval', owner))
      return compose(...args)
    }
    expect(value(await f.run())).toMatchObject({ stopReason: sanitisePublisherError(Error('stale_approval')), cleanup: { discarded: true, mediaDeleted: true, closed: true } })
    expect(store.getDraft([personaId], draft.id)?.status).toBe('in_review')
    expect(f.calls).not.toContain('share')
  })

  it('records the UUID attempt and Share marker before the tap, then verifies the readback', async () => {
    vi.stubEnv('SOCIAL_FARM_LIVE_PUBLISH', '1')
    const draft = await queued()
    const f = fake(draft)
    f.phone.share = async (_kind, beforeTap) => {
      expect(store.getDraft([personaId], draft.id)?.shareTappedAt).toBeNull()
      beforeTap()
      const current = store.getDraft([personaId], draft.id)!
      expect(current.shareTappedAt).not.toBeNull()
      expect(current.attemptId).toMatch(/^[0-9a-f-]{36}$/)
      const events = store.listDraftEvents([personaId], draft.id)
      expect(events.find((e) => e.event === 'claim')?.note).toContain(current.attemptId!)
      expect(events.at(-1)?.event).toBe('share')
      f.calls.push('share')
    }
    expect(value(await f.run('live'))).toMatchObject({ status: 'published', platformUrl: 'https://www.instagram.com/p/SYNTHETIC/' })
    expect(f.calls).toContain('inspect')
    expect(f.calls).not.toContain('discard')
  })

  it.each(['unconfirmed', 'label-missing', 'throw'])('requires owner review for %s readback after Share', async (failure) => {
    vi.stubEnv('SOCIAL_FARM_LIVE_PUBLISH', '1')
    const draft = await queued()
    const f = fake(draft)
    f.phone.inspectNewest = async () => {
      if (failure === 'throw') throw Error('secret=do-not-store https://example.com/?token=do-not-store RAW DEVICE DUMP')
      return { confirmed: failure !== 'unconfirmed', caption, mediaCount: 1, handle: store.getAccount(accountId)!.handle,
        aiLabel: failure !== 'label-missing', url: 'https://www.instagram.com/p/SYNTHETIC/' }
    }
    const result = value(await f.run('live')) as Draft
    expect(result.status).toBe('needs_check')
    expect(result.error).not.toMatch(/secret|token|RAW|https:/)
    expect(store.applyDraftEvent([personaId], draft.id, result.revision, 'requeue', owner)).toMatchObject({ ok: false, code: 'validation' })
  })

  it('fails before Share without raw bridge output in the draft error', async () => {
    vi.stubEnv('SOCIAL_FARM_LIVE_PUBLISH', '1')
    const draft = await queued()
    const f = fake(draft, { compose: async () => { throw Error('Bearer abc123\nhttps://example.com/?token=secret\nRAW DUMP') } })
    const result = value(await f.run('live')) as Draft
    expect(result).toMatchObject({ status: 'failed', shareTappedAt: null })
    expect(result.error).not.toMatch(/abc123|https:|token|secret|RAW/)
    expect(f.calls).not.toContain('share')
  })

  it('respects an active warm-up or agent session in the shared queue', async () => {
    const draft = await queued()
    const f = fake(draft)
    latestBatch()
    const db = getDb()
    const payload = { id: 'active-test', active: true, stopping: false, pid: process.pid, jobs: [], agent: 'codex', minutes: 0, created: Date.now(), prompt: 'agent session' }
    db.prepare('INSERT INTO phone_batches VALUES (?,1,?,?)').run(payload.id, Date.now(), JSON.stringify(payload))
    try {
      expect(await f.run()).toMatchObject({ ok: false, error: sanitisePublisherError(Error('device_busy')) })
      expect(await capturePost(personaId, accountId, 'https://instagram.com/p/SYNTHETIC/', f.factory)).toMatchObject({ ok: false })
      expect(f.calls).toEqual([])
      const claimed = value(store.applyDraftEvent([personaId], draft.id, draft.revision, 'claim', system, undefined, { deviceId, attemptId: 'busy-recovery' }))
      await expect(recoverAbandonedClaims()).rejects.toThrow('device_busy')
      expect(store.getDraft([personaId], draft.id)).toEqual(claimed)
    } finally { db.prepare('UPDATE phone_batches SET active=0, payload=? WHERE id=?').run(JSON.stringify({ ...payload, active: false }), payload.id) }
    expect(await recoverAbandonedClaims()).toEqual([draft.id])
  })

  it('holds the queue reservation through cleanup', async () => {
    const draft = await queued()
    const f = fake(draft, { cleanup: async () => {
      expect(latestBatch()?.active).toBe(true)
      await expect(withEditorialPhone(async () => true)).rejects.toThrow('device_busy')
    } })
    value(await f.run())
    expect(latestBatch()?.active).toBeFalsy()
    expect(await withEditorialPhone(async () => true)).toBe(true)
  })

  it('recovers a claim abandoned seconds ago and does nothing twice', async () => {
    const draft = await queued()
    const claimed = value(store.applyDraftEvent([personaId], draft.id, draft.revision, 'claim', system, undefined, { deviceId, attemptId: 'restart-test' }))
    expect(claimed.claimedAt).toBeGreaterThan(nowInSeconds() - 60)
    expect(await recoverAbandonedClaims()).toEqual([claimed.id])
    expect(store.getDraft([personaId], draft.id)).toMatchObject({ status: 'failed', error: 'interrupted before Share' })
    expect(await recoverAbandonedClaims()).toEqual([])
  })

  it('keeps a claim while its worker holds the phone and recovers it once the reservation ends', async () => {
    const draft = await queued()
    await withEditorialPhone(async () => {
      value(store.applyDraftEvent([personaId], draft.id, draft.revision, 'claim', system, undefined, { deviceId, attemptId: 'live-holder' }))
      await expect(recoverAbandonedClaims()).rejects.toThrow('device_busy')
      expect(store.getDraft([personaId], draft.id)?.status).toBe('publishing')
    })
    expect(await recoverAbandonedClaims()).toEqual([draft.id])
  })

  it('waits out the reservation of a worker that just crashed, then recovers its claim', async () => {
    const draft = await queued()
    value(store.applyDraftEvent([personaId], draft.id, draft.revision, 'claim', system, undefined, { deviceId, attemptId: 'crashed-holder' }))
    const crashed = editorialReservation('crashed-holder')
    getDb().prepare('INSERT INTO phone_batches VALUES (?,1,?,?)').run(crashed.id, Date.now(), JSON.stringify(crashed))
    await expect(recoverAbandonedClaims()).rejects.toThrow('device_busy')
    getDb().prepare('UPDATE phone_batches SET heartbeat=? WHERE id=?').run(Date.now() - 31_000, crashed.id)
    expect(await recoverAbandonedClaims()).toEqual([draft.id])
    expect(store.getDraft([personaId], draft.id)?.status).toBe('failed')
  })

  it('recovers an abandoned claim when the worker process starts', async () => {
    const draft = await queued()
    value(store.applyDraftEvent([personaId], draft.id, draft.revision, 'claim', system, undefined, { deviceId, attemptId: 'worker-restart' }))
    const worker = spawnSync(process.execPath, ['scripts/editorial-worker.mjs', '--once'], {
      env: { ...process.env, UGC_DATA_DIR: folder, SOCIAL_FARM_LIVE_PUBLISH: '0' }, encoding: 'utf8', timeout: 30_000,
    })
    expect(worker.status).toBe(0)
    expect(store.getDraft([personaId], draft.id)?.status).toBe('failed')
    expect(getDb().prepare('SELECT pid FROM publisher_workers WHERE pid = ?').all(worker.pid)).toEqual([])
  })

  it('keeps the last warm-up batch resumable after finished and crashed editorial reservations', async () => {
    const warmup = { id: 'warmup-to-resume', created: Date.now(), minutes: 5, prompt: 'Aquecer', agent: 'codex', active: false, stopping: false,
      jobs: [{ id: 'warmup-job', accountId, platform: 'instagram', handle: `synthetic.${counter}`, minutes: 5, status: 'stopped', detail: '',
        device: { id: deviceId, name: 'Synthetic Android', system: 'android', serial: `test-${counter}` } }] }
    getDb().prepare('INSERT INTO phone_batches VALUES (?,0,?,?)').run(warmup.id, Date.now(), JSON.stringify(warmup))
    expect(latestBatch()).toMatchObject({ id: warmup.id, resumable: true })
    value(await fake(await queued()).run())
    expect(latestBatch()).toMatchObject({ id: warmup.id, active: false, resumable: true })
    const crashed = editorialReservation('crashed-dry-run')
    getDb().prepare('INSERT INTO phone_batches VALUES (?,1,?,?)').run(crashed.id, Date.now() - 31_000, JSON.stringify(crashed))
    expect(latestBatch()).toMatchObject({ id: warmup.id, active: false, resumable: true })
  })

  it('publishes the oldest due draft first and skips only the draft whose account has no Android', async () => {
    vi.stubEnv('SOCIAL_FARM_LIVE_PUBLISH', '1')
    emptyQueue()
    const first = await queued()
    const second = await queued()
    const orphan = await queued(store.insertAccount(personaId, `synthetic.bare.${counter}`, 'instagram'))
    const f = fake(first)
    expect(await publishNextDraft(f.factory)).toMatchObject({ ok: true, value: { id: first.id, status: 'published' } })
    expect(await publishNextDraft(f.factory)).toMatchObject({ ok: true, value: { id: second.id, status: 'published' } })
    expect(await publishNextDraft(f.factory)).toBeNull()
    expect(store.getDraft([personaId], orphan.id)).toEqual(orphan)
    expect(reviewScreen([personaId]).missingDevice).toEqual([orphan.id])
  })

  it('shows live publishing only while a running worker advertises it', async () => {
    emptyQueue()
    getDb().exec('DELETE FROM publisher_workers')
    vi.stubEnv('SOCIAL_FARM_LIVE_PUBLISH', '1')
    expect(reviewScreen([personaId]).livePublishing).toBe(false)
    store.recordPublisherWorker(deadPid(), true)
    expect(reviewScreen([personaId]).livePublishing).toBe(false)
    const draft = await queued()
    const f = fake(draft)
    const factory: InstagramDeviceFactory = async (...args) => {
      expect(reviewScreen([personaId]).livePublishing).toBe(true)
      return f.factory(...args)
    }
    expect(await publishNextDraft(factory)).toMatchObject({ ok: true, value: { id: draft.id, status: 'published' } })
    vi.stubEnv('SOCIAL_FARM_LIVE_PUBLISH', '0')
    expect(await publishNextDraft(f.factory)).toBeNull()
    expect(reviewScreen([personaId]).livePublishing).toBe(false)
  })

  it('shows a live worker blocked by a phone reservation as live until it stops', async () => {
    emptyQueue()
    const draft = await queued()
    value(store.applyDraftEvent([personaId], draft.id, draft.revision, 'claim', system, undefined, { deviceId, attemptId: 'live-blocked' }))
    latestBatch()
    const session = { id: 'live-blocked-session', active: true, stopping: false, pid: process.pid, jobs: [], agent: 'codex', minutes: 0, created: Date.now(), prompt: 'agent session' }
    getDb().prepare('INSERT INTO phone_batches VALUES (?,1,?,?)').run(session.id, Date.now(), JSON.stringify(session))
    // The claim keeps recovery waiting on the reserved phone, so this worker never reaches the publishing step.
    const worker = spawn(process.execPath, ['scripts/editorial-worker.mjs'], { env: { ...process.env, UGC_DATA_DIR: folder, SOCIAL_FARM_LIVE_PUBLISH: '1' } })
    const exited = new Promise<number | null>((resolve) => worker.on('exit', resolve))
    try {
      await new Promise((resolve, reject) => {
        worker.stderr.on('data', (chunk) => { if (String(chunk).includes('aguarda o aparelho')) resolve(null) })
        void exited.then(reject)
      })
      expect(reviewScreen([personaId]).livePublishing).toBe(true)
    } finally {
      worker.kill('SIGTERM')
      expect(await exited).toBe(0)
      getDb().prepare('UPDATE phone_batches SET active=0, payload=? WHERE id=?').run(JSON.stringify({ ...session, active: false }), session.id)
    }
    expect(getDb().prepare('SELECT pid FROM publisher_workers WHERE pid = ?').all(worker.pid!)).toEqual([])
    expect(reviewScreen([personaId]).livePublishing).toBe(false)
    expect(await recoverAbandonedClaims()).toEqual([draft.id])
  }, 30_000)

  it('captures only the explicitly selected post, closes the app, and exposes scoped read routes', async () => {
    const draft = await queued()
    const f = fake(draft)
    const capture = value(await capturePost(personaId, accountId, 'https://instagram.com/p/SYNTHETIC/?tracking=discard', f.factory))
    expect(capture).toMatchObject({ personaId, accountId, url: 'https://www.instagram.com/p/SYNTHETIC/', caption: 'Synthetic public post.', comments: ['nina.test commented: Nice.'] })
    expect(f.calls).toEqual(['factory', 'capture', 'close'])
    expect(reviewScreen([personaId]).captures).toEqual([capture])
    const scope = { agentId: 'vee-test', personaIds: [personaId] }
    expect(await agentEditorial(scope, 'capture', { personaId, captureId: capture.id })).toEqual({ ok: true, value: { capture } })
    expect(await agentEditorial(scope, 'capture', { personaId: 800, captureId: capture.id })).toMatchObject({ ok: false, code: 'not_found' })
    expect(store.getPostCapture([800], capture.id)).toBeNull()
    const comment = value(store.createDraft([personaId], { personaId, accountId, idempotencyKey: 'capture-comment',
      content: { kind: 'comment', payload: { body: 'An owner-copy draft.', targetPostUrl: capture.url, captureId: capture.id } } }, owner))
    expect(comment.payload).toHaveProperty('captureId', capture.id)
    expect(store.createDraft([800], { personaId: 800, accountId: null, idempotencyKey: 'foreign-capture',
      content: { kind: 'comment', payload: { body: 'No.', targetPostUrl: capture.url, captureId: capture.id } } }, owner)).toMatchObject({ ok: false, code: 'not_found' })
  })

  it('rejects arbitrary and owned-inbox URLs before taking the device', async () => {
    const f = fake(await queued())
    for (const url of ['https://example.com/p/a', 'https://instagram.com/direct/inbox/']) {
      expect(await capturePost(personaId, accountId, url, f.factory)).toMatchObject({ ok: false, code: 'validation' })
    }
    expect(f.calls).toEqual([])
  })
})
