import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, expect, it } from 'vitest'
// @ts-expect-error The device bridge runs directly in Node.
import { importMedia, cleanupMedia } from '../../scripts/android-media.mjs'
// @ts-expect-error The device bridge runs directly in Node.
import { prepareWorkIme, restoreWorkIme } from '../../scripts/android-input.mjs'

const folder = mkdtempSync(path.join(tmpdir(), 'sf-android-media-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))

it('imports ordered exact media, scans duration metadata, verifies bytes and deletes only its manifest URIs', async () => {
  const bytes = Buffer.from('synthetic media fixture')
  const files = ['first.jpg', 'second.jpg', 'clip.mp4'].map((name) => path.join(folder, name))
  files.forEach((file) => writeFileSync(file, bytes))
  const calls: string[][] = []
  let id = 1000
  const removed = new Set<string>()
  const adb = async (...args: string[]) => {
    calls.push(args)
    const command = args[2]
    const uri = args[args.indexOf('--uri') + 1]!
    if (command === 'insert') { id++; return Buffer.from('') }
    if (args[0] === 'exec-out') return bytes
    if (command === 'delete') { removed.add(uri); return Buffer.from('Deleted 1 rows') }
    if (command === 'query') return Buffer.from(removed.has(uri) ? 'No result found.' : `_id=${id}, _size=${bytes.length}, duration=5000`)
    return Buffer.from('')
  }
  const writes: string[] = []
  const imported = await importMedia(adb, async (args: string[], actual: Buffer) => {
    writes.push(args.at(-1)!)
    expect(actual).toEqual(bytes)
  }, files)
  expect(imported.items.map((item: { uri: string; type: string }) => [item.uri, item.type])).toEqual([
    ['content://media/external/images/media/1001', 'image'], ['content://media/external/images/media/1002', 'image'], ['content://media/external/video/media/1003', 'video'],
  ])
  expect(writes).toEqual(imported.items.map((item: { uri: string }) => item.uri))
  expect(imported.items[2]).toMatchObject({ bytes: bytes.length, duration: 5000 })
  expect(calls.filter((args) => args.includes('scan_file'))).toHaveLength(3)
  expect(await cleanupMedia(adb, imported.items)).toEqual(imported.items.map((item: { uri: string }) => ({ uri: item.uri, absent: true })))
  expect(calls.filter((args) => args[2] === 'delete').map((args) => args.at(-1))).toEqual(writes)
})

it('refuses a collection-wide cleanup or a path outside the job album', async () => {
  let called = false
  const adb = async () => { called = true }
  await expect(cleanupMedia(adb, [{ uri: 'content://media/external/images/media', user: '10' }])).rejects.toThrow('Manifesto')
  await expect(cleanupMedia(adb, [{ uri: 'content://media/external/images/media/7', user: '10', album: 'Camera', name: 'sf-1.jpg', path: '/storage/emulated/10/DCIM/Camera/sf-1.jpg' }])).rejects.toThrow('Manifesto')
  expect(called).toBe(false)
})

it('activates the bundled IME for user 10 and restores the exact previous keyboard', async () => {
  const previous = 'com.example.keyboard/.InputMethod'
  let current = previous
  const calls: string[][] = []
  const adb = async (...args: string[]) => {
    calls.push(args)
    if (args.includes('default_input_method')) return current
    if (args[1] === 'pm') return 'package:com.callstack.agentdevice.imehelper'
    if (args[1] === 'ime' && args[2] === 'set') current = args.at(-1)!
    return ''
  }
  await prepareWorkIme(adb, folder, 'synthetic-device', '10', '/synthetic/bundled.apk')
  expect(current).toBe('com.callstack.agentdevice.imehelper/.TestInputMethodService')
  await prepareWorkIme(adb, folder, 'synthetic-device', '10', '/synthetic/bundled.apk')
  await restoreWorkIme(adb, folder, 'synthetic-device', '10')
  expect(current).toBe(previous)
  expect(calls.filter((args) => args[1] === 'ime').every((args) => args.includes('10'))).toBe(true)
})
