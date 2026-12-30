// Confere o que o painel precisa neste Mac e ajuda a instalar o que falta.
// No terminal, pergunta antes de cada passo. Sem terminal (um agente, por exemplo), só mostra o que fazer.
import './alias.mjs'
import { spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline/promises'

const { env, latestBatch } = await import('../src/server/iphone-runner.ts')
const { listDevices } = await import('../src/server/store.ts')

const CODEX_INSTALL = 'npm install -g @openai/codex'
const IPH_INSTALL = 'curl -fsSL https://raw.githubusercontent.com/HyunSeob/iphone-cli/main/install.sh | sh'
const ADB_INSTALL = 'brew install --cask android-platform-tools'
const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY)

// O mesmo PATH da fila: se funciona aqui, funciona no painel.
const read = (command, args) => {
  const { status, stdout } = spawnSync(command, args, { env: env(), encoding: 'utf8', timeout: 20_000 })
  return { ok: status === 0, stdout: stdout ?? '' }
}

const ok = (text) => console.log(`✓ ${text}`)
const missing = (text, command) => console.log(`✗ ${text}\n  Rode: ${command}`)

const confirm = async (question) => {
  const terminal = createInterface({ input: process.stdin, output: process.stdout })
  try {
    const answer = (await terminal.question(`  ${question} [S/n] `)).trim().toLowerCase()
    return ['', 's', 'sim'].includes(answer)
  } finally {
    terminal.close()
  }
}

/** Se faltar, oferece o comando e confere de novo. */
const ensure = async ({ check, ready, problem, command, question }) => {
  if (check()) {
    ok(ready)
    return true
  }
  missing(problem, command)
  if (!interactive || !(await confirm(question))) return false
  spawnSync('/bin/sh', ['-c', command], { env: env(), stdio: 'inherit' })
  if (check()) {
    ok(ready)
    return true
  }
  console.log(`✗ Ainda não deu certo. Confira a mensagem acima e rode "pnpm configurar" de novo.`)
  return false
}

const phoneReady = () => {
  const { stdout } = read('iph', ['devices'])
  if (!stdout.trim().startsWith('{')) return false
  return (JSON.parse(stdout).devices ?? []).some((device) => device.ready)
}

const androidReady = () => {
  const { ok: listed, stdout } = read('adb', ['devices'])
  return listed && stdout.split('\n').slice(1).some((line) => /\tdevice$/.test(line.trim()))
}

const codexSteps = [
  {
    check: () => read('codex', ['--version']).ok,
    ready: 'Codex CLI instalado',
    problem: 'O Codex CLI não está instalado.',
    command: CODEX_INSTALL,
    question: 'Instalar agora?',
  },
  {
    check: () => read('codex', ['login', 'status']).ok,
    ready: 'Codex conectado à sua conta',
    problem: 'O Codex ainda não está conectado à sua conta.',
    command: 'codex login',
    question: 'Entrar agora? O navegador vai abrir.',
  },
]

const iphoneSteps = [
  {
    check: () => read('iph', ['--version']).ok,
    ready: 'iPhone CLI (iph) instalado',
    problem: 'O iPhone CLI (iph) não está instalado.',
    command: IPH_INSTALL,
    question: 'Baixar e instalar agora?',
  },
  {
    check: phoneReady,
    ready: 'iPhone pronto',
    problem: 'Nenhum iPhone pronto. Conecte o cabo, desbloqueie e toque em Confiar.',
    command: 'iph setup --human',
    question: 'Preparar o iPhone agora?',
  },
]

const androidSteps = [
  {
    check: () => read('adb', ['--version']).ok,
    ready: 'adb instalado',
    problem: 'O adb, que conversa com o Android, não está instalado.',
    command: ADB_INSTALL,
    question: 'Instalar agora pelo Homebrew?',
  },
  {
    check: androidReady,
    ready: 'Android pronto',
    problem: 'Nenhum Android pronto. Em Configurações → Sobre o telefone, toque 7 vezes em Número da versão. Depois ative a Depuração USB em Opções do desenvolvedor, conecte o cabo e toque em Permitir.',
    command: 'adb wait-for-usb-device',
    question: 'Esperar o Android conectar?',
  },
]

const phoneSteps = { iphone: iphoneSteps, android: androidSteps }

/** Aparelhos pedidos no comando, escolhidos na hora ou, sem terminal, os que já estão no painel. */
const chooseSystems = async () => {
  const asked = process.argv.slice(2).map((value) => value.toLowerCase())
  if (asked.length > 0) {
    const unknown = asked.find((value) => !Object.hasOwn(phoneSteps, value))
    if (!unknown) return asked
    console.log(`✗ Não conheço "${unknown}". Use pnpm configurar iphone ou pnpm configurar android.`)
    return null
  }
  if (!interactive) return [...new Set(listDevices().map(({ system }) => system === 'ios' ? 'iphone' : 'android'))]
  const terminal = createInterface({ input: process.stdin, output: process.stdout })
  try {
    const answer = (await terminal.question('Qual celular você vai usar? 1 iPhone, 2 Android, 3 os dois [1] ')).trim()
    return { 2: ['android'], 3: ['iphone', 'android'] }[answer] ?? ['iphone']
  } finally {
    terminal.close()
  }
}

const main = async () => {
  if (process.platform !== 'darwin') {
    console.log('✗ O painel só funciona no macOS.')
    return false
  }
  // O preparo do aparelho envia gestos e atrapalharia uma sessão em andamento.
  if (latestBatch()?.active) {
    console.log('✗ Há uma fila rodando no celular. Espere terminar ou pare a fila no painel.')
    return false
  }
  const systems = await chooseSystems()
  if (!systems) return false
  for (const step of [...codexSteps, ...systems.flatMap((system) => phoneSteps[system])]) if (!(await ensure(step))) return false
  return true
}

if (await main()) console.log('\nTudo pronto. Rode "pnpm dev" e abra http://127.0.0.1:4477')
else {
  console.log('\nO painel já abre com "pnpm dev". Só as sessões no celular dependem destes passos.')
  process.exitCode = 1
}
