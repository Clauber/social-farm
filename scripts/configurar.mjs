// Confere o que o painel precisa neste Mac e ajuda a instalar o que falta.
// No terminal, pergunta antes de cada passo. Sem terminal (um agente, por exemplo), só mostra o que fazer.
import './alias.mjs'
import { spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline/promises'

const { env, latestBatch } = await import('../src/server/iphone-runner.ts')
const { agentDrivers } = await import('../src/server/iphone-agents.ts')
const { agentIds, agents } = await import('../src/lib/agent.ts')

// Uma das duas basta. `pnpm configurar claude` ou `pnpm configurar gpt` prepara a escolhida.
const agentSetups = {
  codex: { cli: 'Codex CLI', install: 'npm install -g @openai/codex', login: 'codex login' },
  claude: { cli: 'Claude Code', install: 'curl -fsSL https://claude.ai/install.sh | bash', login: 'claude auth login' },
}
const IPH_INSTALL = 'curl -fsSL https://raw.githubusercontent.com/HyunSeob/iphone-cli/main/install.sh | sh'
const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY)

// O mesmo PATH da fila: se funciona aqui, funciona no painel.
const read = (command, args) => {
  const { status, stdout } = spawnSync(command, args, { env: env(), encoding: 'utf8', timeout: 20_000 })
  return { ok: status === 0, stdout: stdout ?? '' }
}

const ok = (text) => console.log(`✓ ${text}`)
const missing = (text, command) => console.log(`✗ ${text}\n  Rode: ${command}`)

const ask = async (question) => {
  const terminal = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return (await terminal.question(`  ${question} `)).trim().toLowerCase()
  } finally {
    terminal.close()
  }
}
const confirm = async (question) => ['', 's', 'sim'].includes(await ask(`${question} [S/n]`))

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

const agentReady = (id) => read(agentDrivers[id].command, agentDrivers[id].status).ok

const agentSteps = (id) => {
  const { cli, install, login } = agentSetups[id]
  return [
    {
      check: () => read(agentDrivers[id].command, ['--version']).ok,
      ready: `${cli} instalado`,
      problem: `O ${cli} não está instalado.`,
      command: install,
      question: 'Instalar agora?',
    },
    {
      check: () => agentReady(id),
      ready: `${agents[id].name} conectado à sua conta`,
      problem: `O ${agents[id].name} ainda não está conectado à sua conta.`,
      command: login,
      question: 'Entrar agora? O navegador vai abrir.',
    },
  ]
}

const ensureAll = async (steps) => {
  for (const step of steps) if (!(await ensure(step))) return false
  return true
}

const setupOf = (id) => `pnpm configurar ${agents[id].setup}`

/** Confere a IA pedida. Sem pedido, basta uma conectada; se não houver nenhuma, a pessoa escolhe. */
const ensureAgent = async (wanted) => {
  if (wanted) {
    const id = agentIds.find((option) => agents[option].setup === wanted.toLowerCase())
    if (id) return ensureAll(agentSteps(id))
    console.log(`✗ Não conheço "${wanted}". Use ${agentIds.map(setupOf).join(' ou ')}.`)
    return false
  }
  const ready = agentIds.filter(agentReady)
  if (ready.length > 0) {
    for (const id of ready) ok(`${agents[id].name} conectado à sua conta`)
    for (const id of agentIds) if (!ready.includes(id)) console.log(`  Para usar também o ${agents[id].name}, rode: ${setupOf(id)}`)
    return true
  }
  missing('Nenhuma IA conectada. Escolha quem vai conduzir as sessões.', agentIds.map(setupOf).join(' ou '))
  if (!interactive) return false
  const answer = await ask(`${agentIds.map((id, index) => `${index + 1}) ${agents[id].name}`).join('   ')}   Qual?`)
  const chosen = agentIds.find((id, index) => answer === String(index + 1) || answer === agents[id].setup)
  if (chosen) return ensureAll(agentSteps(chosen))
  console.log('✗ Nenhuma IA escolhida.')
  return false
}

const phoneSteps = [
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

const main = async () => {
  if (process.platform !== 'darwin') {
    console.log('✗ O painel só funciona no macOS.')
    return false
  }
  // O preparo do iPhone envia gestos e atrapalharia uma sessão em andamento.
  if (latestBatch()?.active) {
    console.log('✗ Há uma fila rodando no iPhone. Espere terminar ou pare a fila no painel.')
    return false
  }
  return (await ensureAgent(process.argv[2])) && ensureAll(phoneSteps)
}

if (await main()) console.log('\nTudo pronto. Rode "pnpm dev" e abra http://127.0.0.1:4477')
else {
  console.log('\nO painel já abre com "pnpm dev". Só as sessões no iPhone dependem destes passos.')
  process.exitCode = 1
}
