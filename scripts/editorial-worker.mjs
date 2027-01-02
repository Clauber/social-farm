import './alias.mjs'
import { setTimeout as wait } from 'node:timers/promises'

const { livePublishingEnabled, publishNextDraft, recoverAbandonedClaims } = await import('../src/server/device-publisher.ts')
const { recordPublisherWorker, removePublisherWorker } = await import('../src/server/store.ts')
const stop = new AbortController()
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => stop.abort())
// The review banner reads this record, so it must exist before recovery can fail on a busy phone.
recordPublisherWorker(process.pid, livePublishingEnabled())
try {
  while (!stop.signal.aborted) {
    try {
      await recoverAbandonedClaims()
      await publishNextDraft()
    } catch {
      console.warn('A fila editorial aguarda o aparelho ficar disponível.')
    }
    if (process.argv.includes('--once')) break
    await wait(15_000, undefined, { signal: stop.signal }).catch(() => {})
  }
} finally {
  removePublisherWorker(process.pid)
}
