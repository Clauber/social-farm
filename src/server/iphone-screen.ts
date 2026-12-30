import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { env, latestBatch } from '@/server/iphone-runner'

const run = promisify(execFile)
const CAPTURE_TIMEOUT_MS = 8000

const capture = async (): Promise<Buffer<ArrayBuffer>> => {
  const directory = await mkdtemp(path.join(tmpdir(), 'ugc-tela-'))
  try {
    const file = path.join(directory, 'tela.png')
    await run('iph', ['screenshot', '-o', file], { env: env(), timeout: CAPTURE_TIMEOUT_MS })
    return await readFile(file)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

let pending: Promise<Buffer<ArrayBuffer>> | null = null

/** A tela só pode ser vista enquanto uma conta está rodando. */
export const canSeeScreen = (): boolean => {
  const batch = latestBatch()
  return !!batch?.active && batch.jobs.some(({ status }) => status === 'running')
}

/** Abas abertas ao mesmo tempo dividem a mesma captura, para não disputar o iPhone com o agente. */
export const captureScreen = (): Promise<Buffer<ArrayBuffer>> => {
  pending ??= capture().finally(() => { pending = null })
  return pending
}
