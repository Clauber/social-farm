import { execFile } from 'node:child_process'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { setTimeout as wait } from 'node:timers/promises'
import type { Device } from '@/lib/device'
import type { Draft } from '@/lib/drafts'
import { deviceCommand } from '@/server/device-command'
import { env } from '@/server/iphone-runner'
// @ts-expect-error The same composer runs directly in the Android bridge.
import { createComposer, composerScreen } from '../../scripts/instagram-compose.mjs'
// @ts-expect-error Pure recognition shared with the Node bridge.
import { aiLabelSwitch } from '../../scripts/instagram.mjs'

export type DeviceDraft = Extract<Draft, { kind: 'photo' | 'carousel' | 'reel' | 'story' }>
export interface ImportedMedia { album: string; items: { uri: string; type: 'image' | 'video' }[] }
export interface Composition {
  captionReadback: string
  aiLabel: { offered: boolean; checked: boolean; screenshot?: string }
  stopScreen: string
  screenshot: string
}
export interface PublishedReadback {
  confirmed: boolean
  handle?: string
  caption?: string
  mediaCount?: number
  aiLabel?: boolean
  url?: string
}
export interface InstagramDevice {
  importMedia(files: string[]): Promise<ImportedMedia>
  compose(draft: DeviceDraft, handle: string, media: ImportedMedia): Promise<Composition>
  share(kind: DeviceDraft['kind'], beforeTap: () => void): Promise<void>
  inspectNewest(draft: DeviceDraft, handle: string): Promise<PublishedReadback>
  capture(url: string): Promise<{ caption: string; comments: string[]; screenshot: string }>
  evidence?(): Promise<Partial<Composition>>
  discard(): Promise<{ discarded: boolean }>
  cleanup(): Promise<void>
  close(): Promise<void>
}
export type InstagramDeviceFactory = (device: Device, assertCurrent: () => void, assertHeld: () => void) => Promise<InstagramDevice>

const run = promisify(execFile)
export const createInstagramDevice: InstagramDeviceFactory = async (device, assertCurrent, assertHeld) => {
  const folder = await mkdtemp(path.join(tmpdir(), 'sf-instagram-'))
  const manifest = path.join(folder, 'media.json')
  const command = deviceCommand(device)
  let shot = 0
  const bridge = async (verb: string, ...args: string[]) => {
    assertHeld()
    if (verb === 'wait') { await wait(700); return {} }
    const file = verb === 'screenshot' ? path.join(folder, `${++shot}.png`) : undefined
    const result = await run(command.file, [...command.args, verb, ...(file ? ['--output', file] : args)], {
      env: env(), timeout: 60_000, maxBuffer: 16e6,
    }).catch((error: unknown) => {
      if (error && typeof error === 'object' && 'stdout' in error) return { stdout: String(error.stdout) }
      throw Error('bridge_failed')
    })
    let answer
    try { answer = JSON.parse(result.stdout) } catch { throw Error('bridge_failed') }
    if (!answer.ok) throw Error(answer.error?.code === 'type_not_verified' ? 'caption_mismatch'
      : typeof answer.error?.message === 'string' ? answer.error.message : 'bridge_failed')
    return file ? { ...answer, file } : answer
  }
  const composer = createComposer(bridge, assertCurrent)
  return {
    importMedia: async (files) => {
      await writeFile(manifest, JSON.stringify({ files }), { mode: 0o600 })
      return bridge('import-media', manifest)
    },
    compose: (draft, handle, imported) => composer.compose({ kind: draft.kind, handle, caption: draft.payload.caption, imported }),
    share: (kind, beforeTap) => composer.share(kind, beforeTap),
    inspectNewest: async (_draft, handle) => {
      await composer.step(['home', 'profile'], (els: { role: string; label: string }[]) =>
        els.find((e) => e.role === 'tab' && e.label === 'Perfil'))
      const els = await composer.read()
      // shortcut: no observed own-post identity/permalink selector yet; require owner review until live acceptance supplies one.
      return { confirmed: false, handle, mediaCount: els.some((e: { label: string }) => e.label === 'Create your first post') ? 0 : undefined }
    },
    capture: (url) => composer.capture(url),
    evidence: async () => {
      const els = await createComposer(bridge, assertHeld).read()
      const control = aiLabelSwitch(els)
      const stopScreen = composerScreen(els)
      const caption = els.find((e: { role: string; label: string }) => e.role === 'text_field'
        && (/caption/.test(e.label) || (stopScreen === 'story-caption' && e.label === 'Add a comment…')))
      return { stopScreen, screenshot: (await bridge('screenshot')).file,
        ...(caption ? { captionReadback: caption.value } : {}),
        ...(control ? { aiLabel: { offered: true, checked: control.checked === true } } : {}),
      }
    },
    discard: () => createComposer(bridge, assertHeld).discard(),
    cleanup: async () => {
      try { await readFile(manifest + '.imported.json') } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
        throw error
      }
      await bridge('cleanup-media', manifest + '.imported.json')
    },
    close: async () => {
      try { await bridge('close', 'com.instagram.android') } finally { await rm(folder, { recursive: true, force: true }) }
    },
  }
}
