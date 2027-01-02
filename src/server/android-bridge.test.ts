import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { afterEach, beforeEach, expect, it } from 'vitest'

// A ponte e o adaptador são os de verdade. Só o adb e o agent-device, que falam com o aparelho, são simulados.
const PACKAGE = 'com.zhiliaoapp.musically'
const TCP_SERIAL = '100.64.0.26:5555'
type Node = Record<string, unknown>
let dir = ''
let child: ChildProcess
let output: AsyncIterator<string>
const file = (name: string): string => path.join(dir, name)
const deviceEnv = () => ({
  ...process.env,
  PATH: `${dir}:${process.env.PATH}`,
  SOCIAL_FARM_AGENT_DEVICE: file('agent.mjs'),
})
const launchTcp = () => spawnSync(process.execPath, ['scripts/android.mjs', '--serial', TCP_SERIAL, 'launch', PACKAGE], {
  env: deviceEnv(), encoding: 'utf8', timeout: 5_000,
})
const calls = (): string[] => readFileSync(file('calls'), 'utf8').trim().split('\n')
const show = (list: Node[], front = PACKAGE): void => {
  writeFileSync(file('front'), front)
  writeFileSync(file('nodes'), JSON.stringify(list.map((node, index) => ({
    index, bundleId: PACKAGE, enabled: true, visibleToUser: true, type: 'android.widget.Button', clickable: true,
    rect: { x: 0, y: index * 100, width: 1080, height: 100 }, ...node,
  }))))
}
const call = async (name: string, args: object = {}): Promise<unknown> => {
  child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })}\n`)
  const { value, done } = await output.next()
  if (done) throw Error('A ponte foi interrompida.')
  return JSON.parse(JSON.parse(value).result.content[0].text)
}
const own = (handle: string): Node[] => [{ label: `@${handle}` }, { label: 'Seguidores', clickable: false, type: 'android.widget.TextView' }, { label: 'Editar' }]
const video: Node[] = [
  { label: 'Lia Estuda', identifier: `${PACKAGE}:id/title` }, { label: 'Curtir vídeo. 40 curtidas' },
  { label: 'Leia ou adicione comentários. 3 comentários' }, { label: 'Três apps para estudar sem internet', type: 'android.widget.TextView', clickable: false },
]

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'ugc-android-'))
  writeFileSync(file('calls'), '')
  writeFileSync(file('adb'), `#!/bin/sh
echo "adb $*" >> '${file('calls')}'
case "$1" in
  disconnect) exit 1 ;;
  connect)
    if [ -f '${file('connect-fails')}' ]; then
      echo "failed to connect to $2"
      exit 0
    fi
    rm -f '${file('offline')}' '${file('agent-offline')}'
    echo "connected to $2"
    exit 0 ;;
esac
if [ -f '${file('offline')}' ] || [ -f '${file('retry-offline')}' ]; then
  echo 'error: device offline' >&2
  exit 1
fi
case "$*" in
  *dumpsys*) echo "  topResumedActivity=ActivityRecord{1 u0 $(cat '${file('front')}')/.Main t9}"; echo "Physical density: 420"; echo "Override density: 320"; [ -f '${file('locked')}' ] && echo "isKeyguardShowing=true"; echo "  mWakefulness=Awake" ;;
  *'wm size'*) echo "Physical size: 1080x2400" ;;
  *'pm list users'*) printf 'Users:\n\tUserInfo{0:Owner:c13} running\n\tUserInfo{10:Island:1030} running\n' ;;
  *'resolve-activity --user 0'*) echo 'No activity found' ;;
  *'resolve-activity --user 10'*) printf 'priority=0\n%s/.Main\n' '${PACKAGE}' ;;
esac
exit 0
`, { mode: 0o700 })
  writeFileSync(file('agent.mjs'), `import fs from 'node:fs'
const args = process.argv.slice(2)
if (args[0] !== 'snapshot') fs.appendFileSync(${JSON.stringify(file('calls'))}, 'agent ' + args.slice(0, args.indexOf('--platform')).join(' ') + '\\n')
if (fs.existsSync(${JSON.stringify(file('agent-offline'))})) {
  console.log(JSON.stringify({ success: false, error: { code: 'COMMAND_FAILED', message: 'Device offline' } }))
  process.exit(1)
}
if (args[0] === 'open' && fs.existsSync(${JSON.stringify(file('work-profile'))})) {
  console.log(JSON.stringify({ success: false, error: { code: 'COMMAND_FAILED', message: 'No package found matching "' + args[1] + '"' } }))
  process.exit(1)
}
const nodes = JSON.parse(fs.readFileSync(${JSON.stringify(file('nodes'))}, 'utf8'))
console.log(JSON.stringify({ success: true, data: { nodes, viewport: { width: 1080, height: 2400 } } }))
`)
  child = spawn(process.execPath, ['scripts/iphone-session.mjs', dir, 'nina.testa', '3', 'tiktok', 'android', 'R5CT'], {
    env: deviceEnv(),
  })
  output = createInterface({ input: child.stdout! })[Symbol.asyncIterator]()
})
afterEach(() => {
  child.kill()
  rmSync(dir, { recursive: true, force: true })
})

it.each([
  { scenario: 'offline', ok: true, retry: true },
  { scenario: 'connect-fails', ok: false, retry: false },
  { scenario: 'retry-offline', ok: false, retry: true },
])('tenta reconectar o adb TCP uma vez ($scenario)', ({ scenario, ok, retry }) => {
  show(own('nina.testa'))
  writeFileSync(file('offline'), '')
  writeFileSync(file(scenario), '')

  const result = launchTcp()
  expect(result.status).toBe(ok ? 0 : 1)
  expect(JSON.parse(result.stdout)).toMatchObject(ok ? { ok: true } : { ok: false, error: { code: 'not_connected' } })
  const adbCalls = calls().filter((line) => line.startsWith('adb '))
  const [status] = adbCalls
  expect(status).toContain(`adb -s ${TCP_SERIAL} shell dumpsys`)
  expect(adbCalls).toEqual([
    status,
    `adb disconnect ${TCP_SERIAL}`,
    `adb connect ${TCP_SERIAL}`,
    ...(retry ? [status] : []),
  ])
})

it('tenta de novo quando o agent-device perde a conexão TCP', () => {
  show(own('nina.testa'))
  writeFileSync(file('agent-offline'), '')

  const result = launchTcp()
  expect(result.status).toBe(0)
  expect(JSON.parse(result.stdout)).toEqual({ ok: true })
  const open = `agent open ${PACKAGE} --test-ime --no-snapshot`
  expect(calls().slice(1)).toEqual([open, `adb disconnect ${TCP_SERIAL}`, `adb connect ${TCP_SERIAL}`, open])
})

it('abre o app, confirma o perfil, assiste e curte no ponto certo da tela', async () => {
  show(own('bia'))
  expect(await call('abrir', { reiniciar: false })).toMatchObject({ rede: 'TikTok', segundosRestantes: null })
  expect(calls()).toContain(`agent open ${PACKAGE} --test-ime --no-snapshot`)
  expect(await call('iniciar')).toContain('Encontrei @bia')
  show(own('nina.testa'))
  expect(await call('iniciar')).toMatchObject({ segundosRestantes: 180 })
  show(video)
  expect(await call('assistir', { segundos: 1 })).toMatchObject({ autor: '@Lia Estuda' })
  await call('curtir', { autor: '@Lia Estuda' })
  // O segundo item fica entre 100 e 200 pixels. A densidade ajustada pela pessoa vale mais que a de fábrica.
  expect(calls()).toContain('agent press 540 150')
  expect(JSON.parse(readFileSync(file('progress.json'), 'utf8')).likes).toEqual(['@Lia Estuda'])
  await call('proximo')
  expect(calls()).toContain('adb -s R5CT shell input swipe 540 1728 540 576 260')
}, 20_000)

it('usa o Voltar do Android, protege o rascunho e não troca de conta durante a sessão', async () => {
  show(own('nina.testa'))
  await call('iniciar')
  const back = 'adb -s R5CT shell input keyevent KEYCODE_BACK'
  const field = { type: 'android.widget.EditText', editable: true, placeholder: 'Adicionar comentário…', focused: true }
  show([{ ...field, value: 'Boa dica' }])
  expect(await call('tocar', { alvo: 'Voltar' })).toContain('rascunho')
  expect(calls()).not.toContain(back)
  show([{ ...field, value: '', hintShowing: true }])
  await call('tocar', { alvo: 'Fechar comentários' })
  expect(calls()).toContain(back)
  show([{ label: '@bia' }, { label: 'Adicionar conta' }])
  expect(await call('tocar', { alvo: '@bia' })).toContain('Não troque de conta')
  expect(calls().filter((line) => line.startsWith('agent press'))).toEqual([])
}, 20_000)

it('para quando o perfil muda, quando a tela bloqueia ou quando outro app toma a frente', async () => {
  show(own('nina.testa'))
  await call('iniciar')
  show(video, 'com.android.vending')
  expect(await call('ler')).toContain('fora de foco')
  writeFileSync(file('locked'), '')
  expect(await call('ler')).toContain('Desbloqueie a tela')
  rmSync(file('locked'))
  show(own('bia'))
  expect(await call('ler')).toContain('Encontrei @bia')
  expect(existsSync(file('stop'))).toBe(true)
}, 20_000)

it('recusa o pedido de permissão que cobre o app ao abrir de novo', async () => {
  const permission = 'com.google.android.permissioncontroller'
  show([
    { label: 'Permitir', bundleId: permission, identifier: 'com.android.permissioncontroller:id/permission_allow_button' },
    { label: 'Não permitir', bundleId: permission, identifier: 'com.android.permissioncontroller:id/permission_deny_button' },
  ], permission)
  await call('abrir', { reiniciar: false })
  expect(calls().filter((line) => line.startsWith('agent'))).toEqual(['agent press 540 150', `agent open ${PACKAGE} --test-ime --no-snapshot`])
}, 20_000)

it('abre o app instalado em um perfil de trabalho Android quando não está no usuário principal', async () => {
  writeFileSync(file('work-profile'), '')
  show(own('nina.testa'))
  expect(await call('abrir', { reiniciar: true })).toMatchObject({ rede: 'TikTok', segundosRestantes: null })
  expect(calls()).toContain(`adb -s R5CT shell am force-stop --user 10 ${PACKAGE}`)
  expect(calls()).toContain(`adb -s R5CT shell am start --user 10 -n ${PACKAGE}/.Main`)
}, 20_000)
