import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { CodexLogEntry } from '@/lib/codex-log'
import { dataDir } from '@/server/paths'

/** Pasta de trabalho de uma conta da fila: andamento, relatório e log. */
export const jobFolder = (id: string): string => path.resolve(dataDir, 'iphone', id)

const LOG = 'codex.jsonl'
const LOG_LIMIT = 300

export const appendLog = (id: string, entry: CodexLogEntry): void =>
  appendFileSync(path.join(jobFolder(id), LOG), `${JSON.stringify(entry)}\n`)

/** Últimas linhas do log, da mais recente para a mais antiga. */
export const readLog = (id: string): CodexLogEntry[] => {
  const file = path.join(jobFolder(id), LOG)
  if (!existsSync(file)) return []
  // A última linha pode estar pela metade enquanto a fila escreve.
  const lines = readFileSync(file, 'utf8').split('\n').slice(0, -1)
  return lines.slice(-LOG_LIMIT).map((line): CodexLogEntry => JSON.parse(line)).toReversed()
}
