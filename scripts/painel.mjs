// Abre o painel e, quando a tela pede uma atualização, fecha, atualiza e abre de novo.
// Este arquivo continua o mesmo na memória depois de atualizar: o que muda com frequência fica em `atualizar.mjs`.
import { spawn } from 'node:child_process'
import path from 'node:path'

const CLOSE_TIMEOUT_MS = 5000
const [mode = 'dev', ...options] = process.argv.slice(2)
const script = (name) => path.join(import.meta.dirname, name)
const vite = path.join(import.meta.dirname, '..', 'node_modules', 'vite', 'bin', 'vite.js')

let child = null
let closing = false

const run = (command, args, { env = {}, onMessage = () => undefined } = {}) =>
  new Promise((resolve, reject) => {
    child = spawn(command, args, { env: { ...process.env, ...env }, stdio: ['inherit', 'inherit', 'inherit', 'ipc'] })
    child.on('message', onMessage)
    child.once('error', reject)
    child.once('exit', (code) => resolve(code ?? 1))
  })

const closePanel = () => {
  const panel = child
  panel.kill('SIGTERM')
  const timer = setTimeout(() => panel.kill('SIGKILL'), CLOSE_TIMEOUT_MS)
  panel.once('exit', () => clearTimeout(timer))
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    closing = true
    child?.kill(signal)
  })
}

const prepare = async (command, args) => {
  const code = await run(command, args)
  if (closing || code !== 0) process.exit(closing ? 0 : code)
}

await prepare(process.execPath, [script('ensure-yt-dlp.mjs')])
if (mode === 'start') await prepare('pnpm', ['build'])

let updateError = ''
while (true) {
  let updating = false
  const code = await run(process.execPath, [vite, ...(mode === 'start' ? ['preview'] : []), ...options], {
    env: { UGC_PAINEL: '1', UGC_UPDATE_ERROR: updateError },
    onMessage: (message) => {
      if (message !== 'atualizar' || updating) return
      updating = true
      closePanel()
    },
  })
  if (closing || !updating) process.exit(closing ? 0 : code)

  updateError = ''
  const updateCode = await run(process.execPath, [script('atualizar.mjs'), mode], {
    onMessage: ({ error }) => { updateError = error },
  })
  if (closing) process.exit(0)
  if (updateCode !== 0) updateError ||= 'A atualização falhou. Veja o motivo no Terminal do painel.'
}
