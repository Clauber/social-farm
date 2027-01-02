// Controla um Android com os mesmos comandos e respostas em JSON do `iph`, para a ponte e a fila tratarem os dois igual.
// O agent-device lê a tela, toca e digita. O adb informa o app em foco, tira a foto da tela e lista os aparelhos.
import { execFile, spawn } from 'node:child_process'
import { writeFileSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { setTimeout as wait } from 'node:timers/promises'
import { platforms } from '../src/lib/platform.ts'
import { findTarget, readTree } from './android-tree.mjs'
import { inputUserFor, prepareWorkIme, typeWorkText, restoreWorkIme } from './android-input.mjs'
import { importMedia, cleanupMedia } from './android-media.mjs'
import { instagramPostUrl } from './instagram.mjs'

const run = promisify(execFile)
const argv = process.argv.slice(2)
const serial = argv[0] === '--serial' ? argv.splice(0, 2)[1] : undefined
const [verb, ...args] = argv
if (process.env.ADB_SERVER_SOCKET === '') delete process.env.ADB_SERVER_SOCKET

// Uma pasta própria evita disputar o processo de fundo com outro agent-device deste Mac.
const agentEnv = { ...process.env, AGENT_DEVICE_STATE_DIR: process.env.SOCIAL_FARM_AGENT_STATE ?? path.join(homedir(), '.social-farm/agent-device') }
const agentBin = process.env.SOCIAL_FARM_AGENT_DEVICE ?? fileURLToPath(new URL('../node_modules/agent-device/bin/agent-device.mjs', import.meta.url))
const permissionApp = /permissioncontroller|packageinstaller/

const problem = (code, message, extra = {}) =>
  Object.assign(Error(message), { answer: { ok: false, error: { code, message }, ...extra } })

const isTcpSerial = (id) => {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*:\d{1,5}$/.test(id ?? '')) return false
  const port = Number(id.slice(id.lastIndexOf(':') + 1))
  return port >= 1 && port <= 65535
}

let reconnecting
const reconnectTcp = () => reconnecting ??= (async () => {
  await run('adb', ['disconnect', serial], { timeout: 5_000 }).catch(() => {})
  const { stdout } = await run('adb', ['connect', serial], { timeout: 10_000 }).catch(() => ({ stdout: '' }))
  return /^(?:already )?connected to /m.test(stdout)
})().finally(() => { reconnecting = undefined })

const adb = async (...command) => {
  const runCommand = async () => {
    const { stdout } = await run('adb', [...(serial ? ['-s', serial] : []), ...command], { timeout: 15_000, maxBuffer: 64e6, encoding: 'buffer' })
    return stdout
  }
  try {
    return await runCommand()
  } catch (error) {
    if (error.code === 'ENOENT') throw problem('adb_missing', 'O adb não está instalado neste Mac.')
    if (error.killed) throw problem('ax_timeout', 'O Android demorou a responder.')
    const detail = String(error.stderr ?? '')
    if (/unauthorized/.test(detail)) throw problem('unauthorized', 'Permita a depuração USB na tela do Android.')
    if (/not found|offline|no devices/.test(detail)) {
      if (isTcpSerial(serial) && await reconnectTcp()) {
        const stdout = await runCommand().catch(() => null)
        if (stdout !== null) return stdout
      }
      throw problem('not_connected', 'O Android não está conectado.')
    }
    throw problem('adb_failed', detail.trim().slice(0, 300) || 'O adb falhou.')
  }
}
const shell = async (command) => String(await adb('shell', command)).replaceAll('\r', '')

const runAgent = async (...command) => {
  let output
  try {
    output = (await run(process.execPath, [agentBin, ...command, '--platform', 'android', '--serial', serial, '--session', `farm-${serial.replace(/\W/g, '-')}`, '--json'],
      { env: agentEnv, timeout: 25_000, maxBuffer: 16e6 })).stdout
  } catch (error) {
    if (error.killed) throw problem('ax_timeout', 'O Android demorou a responder.')
    output = String(error.stdout ?? '')
    if (!output.trim().startsWith('{')) throw problem('agent_failed', String(error.stderr ?? error.message).trim().slice(0, 300))
  }
  const answer = JSON.parse(output)
  if (!answer.success) throw problem(/timeout/i.test(answer.error?.code) ? 'ax_timeout' : 'agent_failed', answer.error?.message ?? 'O agent-device falhou.')
  return answer.data
}

const agent = async (...command) => {
  try {
    return await runAgent(...command)
  } catch (error) {
    if (isTcpSerial(serial) && /offline|not found|no devices/i.test(error.message) && await reconnectTcp()) {
      return runAgent(...command)
    }
    throw error
  }
}

/** App em foco, tamanho do ponto e bloqueio, em uma única ida ao aparelho. */
const status = async () => {
  const output = await shell('dumpsys activity activities | grep -m1 -E "topResumedActivity|mResumedActivity"; wm density; dumpsys window | grep -m1 -E "isKeyguardShowing=|mDreamingLockscreen=|isStatusBarKeyguard="; dumpsys power | grep -m1 mWakefulness=')
  const density = Number([...output.matchAll(/density: (\d+)/g)].at(-1)?.[1] ?? 160)
  return {
    user: /ResumedActivity[^\n]*?\bu(\d+)\b/.exec(output)?.[1] ?? '0',
    bundle: /ResumedActivity[^\n]*?\s([\w.]+)\/[\w.$]+/.exec(output)?.[1] ?? '',
    scale: density / 160,
    locked: /(?:isKeyguardShowing|mDreamingLockscreen|isStatusBarKeyguard)=true/.test(output) || /mWakefulness=(?:Asleep|Dozing)/.test(output),
  }
}

const platformOf = (bundle) => Object.keys(platforms).find((name) => platforms[name].android === bundle)

const look = async () => {
  const [{ bundle, scale, locked }, { nodes, viewport }] = await Promise.all([status(), agent('snapshot', '--raw')])
  if (locked) throw problem('locked', 'Desbloqueie a tela do Android.')
  return { bundle, scale, nodes, elements: readTree(nodes, { bundle, platform: platformOf(bundle), scale, viewport }) }
}

const press = ({ x, y }, scale) => agent('press', String(Math.round(x * scale)), String(Math.round(y * scale)))

const findUserActivity = async (bundle, requestedUser) => {
  const users = [...(await shell('pm list users')).matchAll(/UserInfo\{(\d+):[^}]*\}\s+running/g)].map((m) => m[1])
  for (const user of users) {
    if (requestedUser !== undefined && user !== requestedUser) continue
    const out = String(await adb('shell', 'cmd', 'package', 'resolve-activity', '--user', user, '--brief', bundle)).replaceAll('\r', '')
    const component = out.split('\n').map((line) => line.trim()).find((line) => /^[\w.]+\/[\w.$]+$/.test(line))
    if (component) return { user, component }
  }
  return null
}

const launch = async (bundle, ...options) => {
  // Um pedido de permissão fica por cima do app. Recusar é a única resposta que a sessão pode dar.
  const { bundle: front } = await status()
  if (permissionApp.test(front)) {
    const { nodes } = await agent('snapshot', '--raw')
    const deny = nodes.find((n) => /:id\/permission_(?:deny|no_upgrade)\w*button$/.test(n.identifier ?? ''))
    if (deny) await agent('press', String(Math.round(deny.rect.x + deny.rect.width / 2)), String(Math.round(deny.rect.y + deny.rect.height / 2)))
    else await shell('input keyevent KEYCODE_BACK')
  }
  const restart = options.includes('--restart')
  // O teclado auxiliar é o único que aceita acentos. O comando `close` devolve o teclado da pessoa.
  try {
    await agent('open', bundle, '--test-ime', '--no-snapshot', ...(restart ? ['--relaunch'] : []))
    if (!options.includes('--work-profile')) return {}
  } catch (error) {
    if (!/No package found matching/i.test(error.message)) throw error
  }
  // Perfis de trabalho (como Island) instalam o app em um usuário Android secundário em execução.
  const found = await findUserActivity(bundle, options.includes('--work-profile') ? '10' : undefined)
  if (!found) throw problem('agent_failed', `No package found matching "${bundle}".`)
  if (restart) await adb('shell', 'am', 'force-stop', '--user', found.user, bundle)
  await adb('shell', 'am', 'start', '--user', found.user, '-n', found.component)
  await wait(1200)
  if (options.includes('--caption-input') && found.user === '10') {
    const inputUser = await inputUserFor(adb, found.user)
    const apk = path.resolve(path.dirname(agentBin), '../android/ime-helper/dist/agent-device-android-ime-helper-0.22.21.apk')
    await prepareWorkIme(adb, agentEnv.AGENT_DEVICE_STATE_DIR, serial, inputUser, apk)
  }
  return {}
}

const tap = async (target) => {
  // Um ponto dispensa a leitura. Um rótulo é procurado de novo, caso a tela tenha se movido.
  if (/^\d+,\d+$/.test(target)) await press(findTarget([], target), (await status()).scale)
  else {
    const { elements, scale } = await look()
    await press(findTarget(elements, target), scale)
  }
  return {}
}

const tapChecked = async (requestJson) => {
  const { resolveComposerTap } = await import('./instagram-compose.mjs')
  const { elements, scale } = await look()
  const target = resolveComposerTap(elements, JSON.parse(requestJson), process.env.SOCIAL_FARM_LIVE_PUBLISH === '1')
  await press(findTarget(elements, 'nodeId=' + target.nodeId), scale)
  return {}
}

const swipe = async (gesture, _flag, duration = '260') => {
  const { scale } = await status()
  let points = /^\d+(?:,\d+){3}$/.test(gesture) ? gesture.split(',').map((value) => Math.round(value * scale)) : null
  if (!points) {
    const [, width, height] = /(\d+)x(\d+)\s*$/.exec(await shell('wm size')).map(Number)
    const x = Math.round(width / 2)
    const [low, high] = [Math.round(height * 0.72), Math.round(height * 0.24)]
    points = gesture === 'up' ? [x, low, x, high] : [x, high, x, low]
  }
  await shell(`input swipe ${points.join(' ')} ${Number(duration)}`)
  return {}
}

const fieldOf = (elements) => {
  const fields = elements.filter((e) => ['text_field', 'search_field'].includes(e.role))
  return fields.find((e) => e.focused) ?? (fields.length === 1 ? fields[0] : undefined)
}

const type = async (text, option) => {
  const submit = option === '--submit'
  let { elements, scale } = await look()
  let field = fieldOf(elements)
  if (submit && field && !field.focused) {
    // No Instagram, tocar na busca abre outra tela com um campo novo.
    await press(findTarget([], `${Math.round(field.frame.x + field.frame.w / 2)},${Math.round(field.frame.y + field.frame.h / 2)}`), scale)
    await wait(900)
    ;({ elements, scale } = await look())
    field = fieldOf(elements)
  }
  if (!field?.focused) throw problem('no_focus', 'Nenhum campo de texto está em foco.', { sent: false })
  // Uma busca nova substitui a anterior.
  if (submit && field.value) await shell(`input keyevent KEYCODE_MOVE_END${' KEYCODE_DEL'.repeat(field.value.length)}`)
  const { user } = await status()
  if (user !== '0') {
    const apk = path.resolve(path.dirname(agentBin), '../android/ime-helper/dist/agent-device-android-ime-helper-0.22.21.apk')
    const inputUser = await inputUserFor(adb, user)
    await prepareWorkIme(adb, agentEnv.AGENT_DEVICE_STATE_DIR, serial, inputUser, apk)
    await wait(400)
    const focused = await look()
    const fresh = fieldOf(focused.elements)
    if (!fresh || fresh.label !== field.label) throw problem('no_focus', 'O campo mudou ao ativar o teclado.', { sent: false })
    await press(findTarget(focused.elements, 'nodeId=' + fresh.nodeId), focused.scale)
    await wait(400)
    if (!fieldOf((await look()).elements)?.focused) throw problem('no_focus', 'O campo não está em foco.', { sent: false })
    await typeWorkText(adb, inputUser, text)
  } else await agent('type', text)
  const value = fieldOf((await look()).elements)?.value
  if (value !== text) throw problem('type_not_verified', 'O texto digitado não confere com o campo.', { sent: true, submit_sent: false, value })
  if (submit) await shell('input keyevent KEYCODE_ENTER')
  return { value, sent: true, submit_sent: submit }
}

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47])
const screenshot = async (_flag, file) => {
  const [image, { scale }] = await Promise.all([adb('exec-out', 'screencap', '-p'), status()])
  // Em aparelhos dobráveis o Android escreve um aviso antes da imagem.
  const start = image.indexOf(png)
  if (start < 0) throw problem('screenshot_failed', 'O Android não devolveu a imagem da tela.')
  const data = image.subarray(start)
  writeFileSync(file, data)
  // Dois pixels por ponto, como no iPhone: basta para ler a tela e pesa menos para a IA.
  const height = Math.round((data.readUInt32BE(20) / scale) * 2)
  if (height < data.readUInt32BE(20)) await run('sips', ['--resampleHeight', String(height), file], { timeout: 8000 })
  return {}
}

const button = async (name) => {
  const key = { home: 'KEYCODE_HOME', back: 'KEYCODE_BACK' }[name]
  if (!key) throw problem('unknown_button', 'Botão desconhecido.')
  await shell(`input keyevent ${key}`)
  return {}
}

const devices = async () => {
  const lines = String(await adb('devices', '-l')).split('\n').slice(1).filter((line) => line.trim())
  return {
    devices: await Promise.all(lines.map(async (line) => {
      const [id, state] = line.trim().split(/\s+/)
      const model = /model:(\S+)/.exec(line)?.[1]?.replaceAll('_', ' ')
      if (state !== 'device') return { serial: id, model, ready: false, state }
      const { stdout } = await run('adb', ['-s', id, 'shell', 'getprop ro.product.marketname; getprop ro.config.marketing_name; getprop ro.product.brand; getprop ro.product.model'], { timeout: 5000 })
      const [market, marketing, brand = '', plain = model] = stdout.replaceAll('\r', '').split('\n').map((value) => value.trim())
      const full = plain?.toLowerCase().startsWith(brand.toLowerCase()) ? plain : `${brand.charAt(0).toUpperCase()}${brand.slice(1)} ${plain}`
      return { serial: id, model: market || marketing || full, ready: true, state: 'ready' }
    })),
  }
}

const read = async () => {
  const { bundle, elements } = await look()
  return { apps: [{ bundle_id: bundle }], elements }
}

const close = async (bundle) => {
  if (!bundle) { await agent('close'); return {} }
  if (!/^[a-zA-Z0-9_.]+$/.test(bundle)) throw problem('invalid_app', 'App inválido.')
  await button('home')
  await wait(1000)
  const found = await findUserActivity(bundle, bundle === 'com.instagram.android' ? '10' : undefined)
  if (found) {
    await adb('shell', 'am', 'force-stop', '--user', found.user, bundle)
    await restoreWorkIme(adb, agentEnv.AGENT_DEVICE_STATE_DIR, serial, found.user)
    if (found.user === '10') await restoreWorkIme(adb, agentEnv.AGENT_DEVICE_STATE_DIR, serial, '0')
  }
  await agent('close', bundle)
  await button('home')
  const pid = String(await adb('shell', 'pidof', bundle).catch(() => Buffer.from(''))).trim()
  if (pid) throw problem('close_failed', 'O processo do app ainda está ativo.')
  return { closed: bundle, processEnded: true }
}

const openUrl = async (url) => {
  const normalized = instagramPostUrl(url)
  if (!normalized) throw problem('invalid_url', 'Informe o URL de um post do Instagram.')
  await launch('com.instagram.android', '--work-profile')
  const found = await findUserActivity('com.instagram.android', '10')
  if (found?.user !== '10') throw problem('wrong_profile', 'O Instagram deve estar no perfil de trabalho.')
  await adb('shell', 'am', 'start', '--user', found.user, '-a', 'android.intent.action.VIEW', '-d', normalized, '-p', 'com.instagram.android')
  await wait(1200)
  return { url: normalized, ...(await read()) }
}

const writeContent = (command, bytes) => new Promise((resolve, reject) => {
  const child = spawn('adb', [...(serial ? ['-s', serial] : []), ...command], { stdio: ['pipe', 'ignore', 'pipe'] })
  const timer = setTimeout(() => child.kill(), 30_000)
  child.stderr.resume()
  child.on('error', reject)
  child.on('close', (code) => { clearTimeout(timer); code === 0 ? resolve() : reject(Error('A transferência de mídia falhou.')) })
  child.stdin.on('error', reject)
  child.stdin.end(bytes)
})
const importFiles = async (manifestFile) => {
  const request = JSON.parse(readFileSync(manifestFile, 'utf8'))
  const result = await importMedia(adb, writeContent, request.files, '10', (items) =>
    writeFileSync(manifestFile + '.imported.json', JSON.stringify(items), { mode: 0o600 }))
  return result
}
const cleanupFiles = async (manifestFile) => ({ receipts: await cleanupMedia(adb, JSON.parse(readFileSync(manifestFile, 'utf8'))) })

const composePost = async (requestFile) => {
  const { createComposer } = await import('./instagram-compose.mjs')
  const request = JSON.parse(readFileSync(requestFile, 'utf8'))
  const controller = createComposer(async (command, ...values) => {
    if (command === 'wait') { await wait(700); return {} }
    if (command === 'screenshot') {
      const file = requestFile + '.' + Date.now() + '.png'
      await screenshot('--output', file)
      return { file }
    }
    if (!Object.hasOwn(verbs, command)) throw Error('unsupported_bridge_command')
    return verbs[command](...values)
  })
  try {
    const receipt = await controller.compose(request)
    return { receipt }
  } finally {
    try { await controller.discard() } finally { await close('com.instagram.android') }
  }
}

const verbs = { devices, read, launch, tap, swipe, type, screenshot, button, close,
  'open-url': openUrl, 'import-media': importFiles, 'cleanup-media': cleanupFiles, 'compose-post': composePost, 'tap-checked': tapChecked }

try {
  if (!Object.hasOwn(verbs, verb)) throw problem('unknown_command', `Comando desconhecido. Use ${Object.keys(verbs).join(', ')}.`)
  if (verb !== 'devices' && !serial) throw problem('no_serial', 'Informe o aparelho com --serial.')
  console.log(JSON.stringify({ ok: true, ...(await verbs[verb](...args)) }))
} catch (error) {
  console.log(JSON.stringify(error.answer ?? { ok: false, error: { code: 'unexpected', message: error.message } }))
  process.exitCode = 1
}
