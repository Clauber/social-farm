import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { it, expect, vi } from 'vitest'

interface TikTokProfileBridge {
  file: (name: string) => string
  call: (name: string, alvo?: string) => Promise<unknown>
  screen: (...labels: string[]) => void
  close: () => void
}

const profileBridge = (handle: string, minutes: number): TikTokProfileBridge => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ugc-bridge-'))
  const file = (name: string): string => path.join(dir, name)
  const screen = (...labels: string[]): string => JSON.stringify({
    ok: true, apps: [{ name: 'TikTok' }], elements: labels.map((label) => ({ role: label.startsWith('@') ? 'text' : 'button', label })),
  })
  writeFileSync(file('profile'), screen('Mudar de conta', '@' + handle))
  writeFileSync(file('iph'), `#!/bin/sh
echo "$@" >> calls
case "$1:$2" in
  read:*) cat screen; exit ;;
  launch:*) case "$3" in --restart) echo '{"ok":false,"error":{"message":"CoreDevice"}}'; exit 1 ;; esac ;;
  'tap:role=button label="Agora não"') cp profile screen ;;
esac
echo '{"ok":true}'`, { mode: 0o700 })
  const child = spawn(process.execPath, ['scripts/iphone-session.mjs', dir, handle, String(minutes)], {
    env: { ...process.env, PATH: dir + ':' + process.env.PATH },
  })
  const output = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const call = async (name: string, alvo?: string): Promise<unknown> => {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { alvo, reiniciar: name === 'abrir' } } }) + '\n')
    const response = await output.next()
    if (response.done) throw Error('A ponte foi interrompida.')
    return JSON.parse(JSON.parse(response.value).result.content[0].text)
  }
  return {
    call, file,
    screen: (...labels) => writeFileSync(file('screen'), screen(...labels)),
    close: () => {
      child.stdin.end()
      child.kill()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

it('recusa permissões no TikTok e relê o perfil depois de dispensar a janela', async () => {
  const { call, file, screen, close } = profileBridge('nina', 3)
  try {
    screen('Ativar notificações', 'Permitir', 'Agora não')
    expect(await call('ler')).toMatchObject({ saidas: ['Agora não'] })
    expect(await call('tocar', 'Permitir')).toContain('permissões')
    expect(await call('tocar', 'Ativar notificações')).toContain('permissões')
    expect(await call('tocar', 'Agora não')).toMatchObject({ saidas: [], segundosRestantes: null })
    expect(await call('iniciar')).toMatchObject({ segundosRestantes: 180 })
    expect(readFileSync(file('calls'), 'utf8').match(/^tap .*$/gm)).toEqual(['tap role=button label="Agora não" --no-wait'])
  } finally {
    close()
  }
})

it('reconhece o perfil da Clara sem o botão Mudar de conta, mas não o feed, a bio ou outra conta', async () => {
  const handle = 'clara.dicas.de.c'
  const { call, file, screen, close } = profileBridge(handle, 11)
  const header = ['Editar', 'Profile view. 0 visualizações do perfil.', 'Encontrar pessoas', 'Menu',
    'Clara Dicas de Casa', 'Clara Dicas de Casa, Foto de perfil,']
  const stats = ['0, Seguindo,', '0, Seguidores,', '0, Curtidas,']
  const tabs = ['Publicações', 'Privado', 'Favoritos', 'Curtido']
  const username = '@' + handle
  try {
    screen('feedcells', username, 'Curtir vídeo', 'Para você')
    expect(await call('iniciar')).toContain('Abra o perfil')
    screen('Editar', username)
    expect(await call('iniciar')).toContain('não confirmou')
    expect(JSON.parse(readFileSync(file('progress.json'), 'utf8')).issue.kind).toBe('profile_unconfirmed')
    screen(...header, ...stats, username, ...tabs)
    expect(await call('iniciar')).toContain('cabeçalho')
    screen(...header, '@outra', username, ...stats, ...tabs)
    expect(await call('iniciar')).toContain('cabeçalho')
    screen(...header, '@outra', ...stats, username, ...tabs)
    expect(await call('iniciar')).toContain('Encontrei @outra')
    expect(JSON.parse(readFileSync(file('progress.json'), 'utf8')).issue.kind).toBe('profile_mismatch')
    expect(await call('tempo')).toMatchObject({ segundosRestantes: null })
    screen(...header, username, ...stats, 'Plus', 'Add biografia · Minha conta é sobre…', ...tabs)
    expect(await call('iniciar')).toMatchObject({ segundosRestantes: 660 })
    expect(JSON.parse(readFileSync(file('progress.json'), 'utf8')).issue).toBeUndefined()
    screen(...header, '@outra', ...stats, ...tabs)
    expect(await call('ler')).toContain('@outra')
    expect(existsSync(file('stop'))).toBe(true)
  } finally {
    close()
  }
})

it.each([
  { language: 'português', switchAccount: 'Mudar de conta', like: 'Curtir vídeo', field: 'campo', alert: 'Verificação de segurança', approve: false },
  { language: 'inglês', switchAccount: 'Switch account', like: 'Like video. 7 likes', field: 'Add comment...', alert: 'Security verification', approve: true },
])('confere perfil, reprodução, autor, aprovação e alerta na ponte em $language', async ({ switchAccount, like, field, alert, approve }) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ugc-bridge-'))
  const file = (name: string): string => path.join(dir, name)
  writeFileSync(
    file('iph'),
    `#!/usr/bin/env node
const fs=require('node:fs')
const args=process.argv.slice(2)
fs.appendFileSync('calls',JSON.stringify(args)+'\\n')
if(args[0]==='type') {
  fs.writeFileSync('screen',JSON.stringify([
    {role:'text_field',label:'Add comment...',value:args[1]}, {role:'button',label:'Send'},
  ]))
  console.log(JSON.stringify({ok:true,value:args[1]}))
} else {
  if(args[0]==='tap' && args[1]==='role=button label="Send"') {
    const [field]=JSON.parse(fs.readFileSync('screen','utf8'))
    fs.writeFileSync('screen',JSON.stringify([{role:'text',label:field.value}]))
  }
  console.log(JSON.stringify({ok:true,apps:[{name:'TikTok'}],elements:JSON.parse(fs.readFileSync('screen','utf8'))}))
}`,
    { mode: 0o700 },
  )
  const child = spawn(process.execPath, ['scripts/iphone-session.mjs', dir, 'nina', '12'], {
    env: { ...process.env, PATH: dir + ':' + process.env.PATH },
  })
  const output = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let id = 0
  const call = async (name: string, args: object = {}): Promise<boolean> => {
    child.stdin.write(
      JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } }) + '\n',
    )
    const result = await output.next()
    return !JSON.parse(result.value!).result.isError
  }
  const screen = (...labels: string[]): void =>
    writeFileSync(
      file('screen'),
      JSON.stringify(labels.map((label, index) => ({
        label, role: label === field ? 'text_field' : 'button', frame: { x: 5, y: index * 20, w: 50, h: 15 },
      }))),
    )
  try {
    screen(switchAccount, '@outra')
    expect(await call('iniciar')).toBe(false)
    screen(switchAccount, '@nina')
    expect(await call('iniciar')).toBe(true)
    if (approve) {
      const blocked = ['Share', 'Follow', 'Save', 'Post', 'Create', 'Settings', 'Direct', 'Messages', 'Inbox', 'Send', like, 'Liked video']
      screen(...blocked, 'Home', 'Profile', 'Friends', 'Back', 'Search')
      for (const alvo of [...blocked, '10,8']) expect(await call('tocar', { alvo })).toBe(false)
      for (const alvo of ['Home', 'Profile', 'Friends', 'Back', 'Search']) expect(await call('tocar', { alvo })).toBe(true)
      screen('Add account', 'Not now', '@outra', 'Back')
      expect(await call('tocar', { alvo: 'Not now' })).toBe(false)
      expect(await call('tocar', { alvo: '@outra' })).toBe(false)
      expect(await call('tocar', { alvo: 'Back' })).toBe(true)
    }
    screen('@bia', like, 'Cômoda', field)
    expect(await call('curtir', { autor: '@bia' })).toBe(false)
    expect(await call('assistir', { segundos: 1 })).toBe(true)
    expect(await call('assistir', { segundos: 1 })).toBe(true)
    expect(JSON.parse(readFileSync(file('progress.json'), 'utf8')).videos).toEqual([{ author: '@bia', seconds: 2 }])
    expect(await call('curtir', { autor: '@outra' })).toBe(false)
    expect(await call('curtir', { autor: '@bia' })).toBe(true)
    expect(await call('curtir', { autor: '@bia' })).toBe(false)
    const suggestion = call('comentar', { autor: '@bia', legenda: 'Cômoda', comentario: 'E as meias?' })
    const pending = await vi.waitFor(() => {
      const id = JSON.parse(readFileSync(file('progress.json'), 'utf8')).pending?.id
      expect(id).toBeTruthy()
      return id
    })
    expect(readFileSync(file('calls'), 'utf8')).not.toContain('E as meias?')
    writeFileSync(file('decision-' + pending), approve ? 'approve' : 'skip')
    expect(await suggestion).toBe(true)
    const progress = JSON.parse(readFileSync(file('progress.json'), 'utf8'))
    expect(progress.comments[0].posted).toBe(approve)
    const calls = readFileSync(file('calls'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    expect(calls.filter(([verb]: string[]) => verb === 'type')).toEqual(approve ? [['type', 'E as meias?']] : [])
    const likeTap = ['tap', 'role=button label="' + like + '"', '--no-wait']
    const sendTap = ['tap', 'role=button label="Send"', '--no-wait']
    expect(calls.filter(([verb]: string[]) => verb === 'tap')).toEqual(approve
      ? [...['Home', 'Profile', 'Friends', 'Back', 'Search'].map((label) => ['tap', label, '--no-wait']),
          ['tap', 'Back', '--no-wait'], likeTap, ['tap', 'role=text_field', '--no-wait'], sendTap]
      : [likeTap])
    screen('@bia', like, 'Cômoda', field)
    expect(await call('proximo')).toBe(true)
    expect(await call('assistir', { segundos: 1 })).toBe(true)
    expect(JSON.parse(readFileSync(file('progress.json'), 'utf8')).videos).toHaveLength(2)
    screen(alert)
    expect(await call('ler')).toBe(false)
    expect(await call('proximo')).toBe(false)
    expect(JSON.parse(readFileSync(file('progress.json'), 'utf8')).warning).toBe(alert)
    expect(existsSync(file('progress.json'))).toBe(true)
  } finally {
    child.stdin.end()
    child.kill()
    rmSync(dir, { recursive: true, force: true })
  }
}, 10000)

it('retoma o relógio só depois de conferir o perfil e não repete a curtida pedida', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ugc-bridge-'))
  const file = (name: string): string => path.join(dir, name)
  writeFileSync(
    file('iph'),
    `#!/usr/bin/env node
const fs=require('node:fs')
console.log(JSON.stringify({ok:true,apps:[{name:'TikTok'}],elements:JSON.parse(fs.readFileSync('screen','utf8'))}))`,
    { mode: 0o700 },
  )
  writeFileSync(file('progress.json'), JSON.stringify({
    started: 0, elapsed: 60, platform: 'tiktok', handle: 'nina', likes: [], comments: [], searches: ['mala'], videos: [{ author: '@bia', seconds: 60 }],
    events: [{ at: 1, message: 'Solicitando curtida em @bia' }], warning: '',
  }))
  const child = spawn(process.execPath, ['scripts/iphone-session.mjs', dir, 'nina', '2'], { env: { ...process.env, PATH: dir + ':' + process.env.PATH } })
  const output = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const call = async (name: string, args: object = {}): Promise<{ isError?: boolean; content: { text: string }[] }> => {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) + '\n')
    return JSON.parse((await output.next()).value!).result
  }
  const show = (...labels: string[]): void => writeFileSync(file('screen'), JSON.stringify(labels.map((label) => ({ label, role: 'button' }))))
  try {
    show('@bia', 'Curtir vídeo')
    expect((await call('assistir', { segundos: 1 })).isError).toBe(true)
    show('Mudar de conta', '@nina')
    expect(JSON.parse((await call('iniciar')).content[0]!.text).segundosRestantes).toBe(60)
    show('@bia', 'Curtir vídeo')
    expect((await call('assistir', { segundos: 1 })).isError).toBeUndefined()
    expect((await call('curtir', { autor: '@bia' })).isError).toBe(true)
    const saved = JSON.parse(readFileSync(file('progress.json'), 'utf8'))
    expect(saved.elapsed).toBeUndefined()
    expect(saved.searches).toEqual(['mala'])
    expect(saved.videos).toHaveLength(2)
    expect(saved.events.map(({ message }: { message: string }) => message)).toContain('Perfil confirmado. Sessão retomada.')
  } finally {
    child.stdin.end()
    child.kill()
    rmSync(dir, { recursive: true, force: true })
  }
}, 10000)

it('não trata legenda, som ou comentário como alerta, mas para em um aviso do TikTok', async () => {
  const handle = 'nina.organiza12'
  const { call, file, screen, close } = profileBridge(handle, 3)
  try {
    screen('feedcells', 'Depois de muitas tentativas, nosso positivo chegou', 'Vocês passam no captcha? #maternidade',
      'Som Conta suspensa', '@bia tive que fazer login de novo')
    expect(await call('ler')).toMatchObject({ conta: handle })
    expect(existsSync(file('progress.json'))).toBe(false)
    screen('Muitas tentativas. Tente novamente mais tarde.')
    expect(await call('ler')).toContain('Muitas tentativas')
  } finally {
    close()
  }
})

it('reconhece um alerta que cita a própria conta', async () => {
  const { call, screen, close } = profileBridge('nina', 3)
  try {
    screen('Conta suspensa: @nina')
    expect(await call('ler')).toContain('Conta suspensa')
  } finally {
    close()
  }
})

it('reabre o TikTok quando o iPhone fecha o app e recusa o reinício', async () => {
  const { call, file, close } = profileBridge('nina', 3)
  try {
    expect(await call('abrir')).toMatchObject({ conta: 'nina' })
    expect(readFileSync(file('calls'), 'utf8').match(/^launch .*$/gm)).toEqual([
      'launch com.zhiliaoapp.musically --restart', 'launch com.zhiliaoapp.musically',
    ])
  } finally {
    close()
  }
})
