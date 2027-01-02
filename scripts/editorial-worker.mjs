import './alias.mjs'
import { setTimeout as wait } from 'node:timers/promises'

const { publishNextDraft, recoverAbandonedClaims } = await import('../src/server/device-publisher.ts')
let stopping = false
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { stopping = true })
while (!stopping) {
  try {
    await recoverAbandonedClaims()
    await publishNextDraft()
  } catch {
    console.warn('A fila editorial aguarda o aparelho ficar disponível.')
  }
  if (process.argv.includes('--once')) break
  await wait(15_000)
}
