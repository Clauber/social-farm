import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import path from 'node:path'

const component = 'com.callstack.agentdevice.imehelper/.TestInputMethodService'
const helper = 'com.callstack.agentdevice.imehelper'
const validIme = /^[a-zA-Z0-9._]+\/[a-zA-Z0-9._]+$/
const stateFile = (dir, serial, user) => path.join(dir, `ime-${serial.replace(/\W/g, '-')}-${user}.json`)

export const inputUserFor = async (adb, appUser) => {
  const info = String(await adb('shell', 'dumpsys', 'input_method'))
  const user = /mCurrentUserId=(\d+)/.exec(info)?.[1]
  if (user === appUser || (appUser === '10' && user === '0')) return user
  throw Error('O usuário do teclado ativo não foi confirmado.')
}

export const prepareWorkIme = async (adb, dir, serial, user, apk) => {
  const file = stateFile(dir, serial, user)
  const previous = String(await adb('shell', 'settings', '--user', user, 'get', 'secure', 'default_input_method')).trim()
  if (previous !== component) {
    if (!validIme.test(previous)) throw Error('Não foi possível preservar o teclado do perfil de trabalho.')
    mkdirSync(dir, { recursive: true })
    if (!existsSync(file)) writeFileSync(file, JSON.stringify({ previous }), { flag: 'wx', mode: 0o600 })
    else if (JSON.parse(readFileSync(file, 'utf8')).previous !== previous) throw Error('O teclado do perfil mudou durante o ensaio.')
  } else {
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    if (!validIme.test(saved.previous)) throw Error('O teclado anterior não está registrado.')
    return
  }
  const installed = String(await adb('shell', 'pm', 'list', 'packages', '--user', user, helper))
  if (!installed.includes(`package:${helper}`)) await adb('install', '--user', user, '-r', apk)
  await adb('shell', 'ime', 'enable', '--user', user, component)
  await adb('shell', 'ime', 'set', '--user', user, component)
  const current = String(await adb('shell', 'settings', '--user', user, 'get', 'secure', 'default_input_method')).trim()
  if (current !== component) throw Error('O teclado de teste não foi ativado no perfil de trabalho.')
}

export const typeWorkText = async (adb, user, text) => {
  const out = String(await adb('shell', 'am', 'broadcast', '--user', user, '-p', helper,
    '-a', `${helper}.ACTION_INPUT_TEXT_B64`, '--es', 'protocol', 'android-ime-helper-v2',
    '--es', 'text', Buffer.from(text, 'utf8').toString('base64')))
  const ack = /Broadcast completed: result=1, data="utf16=(\d+)"/.exec(out)
  if (!ack || Number(ack[1]) !== text.length) throw Object.assign(Error('O teclado não confirmou a entrada do texto.'), {
    answer: { ok: false, error: { code: 'ime_not_confirmed', message: 'O teclado não confirmou a entrada do texto.' },
      dispatch: { result: Number(/result=(-?\d+)/.exec(out)?.[1] ?? -1), utf16: Number(/utf16=(\d+)/.exec(out)?.[1] ?? -1) } },
  })
}

export const restoreWorkIme = async (adb, dir, serial, user) => {
  const file = stateFile(dir, serial, user)
  let saved
  try { saved = JSON.parse(readFileSync(file, 'utf8')) } catch (error) {
    if (error.code === 'ENOENT') return
    throw error
  }
  if (!validIme.test(saved.previous)) throw Error('O teclado anterior é inválido.')
  await adb('shell', 'ime', 'set', '--user', user, saved.previous)
  const current = String(await adb('shell', 'settings', '--user', user, 'get', 'secure', 'default_input_method')).trim()
  if (current !== saved.previous) throw Error('O teclado anterior não foi restaurado.')
  rmSync(file)
}
