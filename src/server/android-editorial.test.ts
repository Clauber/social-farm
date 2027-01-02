import { describe, expect, it } from 'vitest'
// @ts-expect-error The bridge is loaded directly by Node.
import { readTree, findTarget } from '../../scripts/android-tree.mjs'
// @ts-expect-error The bridge is loaded directly by Node.
import { aiLabelSwitch, instagramPostUrl, capturedPost, canReadPostTap } from '../../scripts/instagram.mjs'
// @ts-expect-error The bridge is loaded directly by Node.
import { composerScreen, galleryTiles, createComposer, resolveComposerTap } from '../../scripts/instagram-compose.mjs'
// @ts-expect-error The bridge is loaded directly by Node.
import { typeWorkText } from '../../scripts/android-input.mjs'

const bundle = 'com.instagram.android'
const raw = (nodes: Record<string, unknown>[]) => nodes.map((node, index) => ({
  index, bundleId: bundle, enabled: true, visibleToUser: true, type: 'android.widget.TextView',
  rect: { x: 0, y: index * 100, width: 1080, height: 100 }, ...node,
}))
const read = (nodes: Record<string, unknown>[]) => readTree(raw(nodes), { bundle, platform: 'instagram', scale: 2.625, viewport: { width: 1080, height: 2280 } })
const button = (label: string, nodeId = 1) => ({ role: 'button', label, nodeId, enabled: true, frame: { x: 0, y: 0, w: 100, h: 30 } })

describe('editorial Android tree fixtures', () => {
  it('preserves exact Unicode, line breaks and spaces in caption readback', () => {
    const value = '  SF TEST\nCafé, ação, naïve 🌈\n'
    const elements = read([{ type: 'android.widget.EditText', editable: true, placeholder: 'Add a caption…', value, focused: true }])
    expect(elements[1]).toMatchObject({ value, focused: true })
  })

  it('exposes false and true checked states and resolves the adjacent AI switch', () => {
    for (const checked of [false, true]) {
      const elements = read([
        { text: 'Add AI label', rect: { x: 136, y: 1470, width: 234, height: 53 } },
        { type: 'android.widget.Switch', clickable: true, checkable: true, checked, rect: { x: 900, y: 1480, width: 137, height: 84 } },
      ])
      expect(aiLabelSwitch(elements)).toMatchObject({ checked, nodeId: 1 })
      expect(findTarget(elements, 'nodeId=1')).toEqual({ x: 369, y: 580 })
    }
  })

  it('selects colliding gallery labels by fresh identity in visual order', () => {
    const label = 'Photo thumbnail created on January 1, 2027 1:00 AM'
    const elements = read([
      { text: 'New post' }, { text: 'Select multiple button', clickable: true },
      { text: label, clickable: true, rect: { x: 280, y: 900, width: 270, height: 270 } },
      { text: label, clickable: true, rect: { x: 0, y: 900, width: 270, height: 270 } },
    ])
    expect(composerScreen(elements)).toBe('post-picker')
    expect(() => findTarget(elements, label)).toThrow('2 controles')
    expect(galleryTiles(elements).map((e: { nodeId: number }) => e.nodeId)).toEqual([3, 2])
    expect(findTarget(elements, 'nodeId=3')).toEqual({ x: 52, y: 395 })
  })

  it.each(['POST', 'STORY', 'REEL', 'LIVE'])('recognizes the mode strip with %s without publishing', (selected) => {
    const els = ['POST', 'STORY', 'REEL', 'LIVE'].map((label, nodeId) => ({ ...button(label, nodeId), selected: label === selected }))
    expect(composerScreen(els)).toBe('camera')
  })

  it('accepts only canonical Instagram post links without credentials or query strings', () => {
    expect(instagramPostUrl('https://instagram.com/p/SYNTHETIC/?igsh=example')).toBe('https://www.instagram.com/p/SYNTHETIC/')
    for (const url of ['https://example.com/p/a', 'https://instagram.com/direct/inbox/', 'https://a:b@instagram.com/p/a', 'javascript:alert(1)']) expect(instagramPostUrl(url)).toBeNull()
  })

  it('reuses comment-row recognition for read-only capture and rejects engagement controls', () => {
    const els = [
      { role: 'text', label: 'A synthetic caption.', resourceId: bundle + ':id/row_feed_comment_textview' },
      { role: 'text', label: 'nina.test commented: A synthetic comment.' },
      button('View all comments'),
    ]
    expect(capturedPost(els)).toEqual({ caption: 'A synthetic caption.', comments: ['nina.test commented: A synthetic comment.'] })
    expect(canReadPostTap(els, els[2])).toBe(true)
    for (const label of ['Like', 'Follow', 'Share', 'Post', 'Send', 'Reply']) expect(canReadPostTap(els, button(label))).toBe(false)
  })

  it('stops a changed signature before it can tap', async () => {
    const calls: string[] = []
    const composer = createComposer(async (verb: string) => {
      calls.push(verb)
      return { apps: [{ bundle_id: bundle }], elements: [button('Share')] }
    })
    await expect(composer.step('post-caption', () => button('Share'))).rejects.toThrow('signature_mismatch')
    expect(calls).toEqual(['read'])
  })

  it('sends Unicode through the user-10 IME and requires an exact commit acknowledgment', async () => {
    const text = 'SF TEST\nCafé, ação, naïve 🌈'
    let args: string[] = []
    await typeWorkText(async (...values: string[]) => { args = values; return `Broadcast completed: result=1, data="utf16=${text.length}"` }, '10', text)
    expect(args).toContain('10')
    expect(Buffer.from(args.at(-1)!, 'base64').toString('utf8')).toBe(text)
    await expect(typeWorkText(async () => 'Broadcast completed: result=0', '10', text)).rejects.toThrow('não confirmou')
  })
})

it('re-resolves a stable resource on a fresh tree and refuses public taps while live is off', () => {
  const old = { ...button('Perfil', 100), resourceId: bundle + ':id/profile_tab' }
  const fresh = { ...old, nodeId: 104 }
  const screen = [button('Create'), fresh]
  expect(resolveComposerTap(screen, { screen: 'home', target: old })).toBe(fresh)
  const share = button('Share', 4)
  const caption = { role: 'text_field', label: 'Add a caption…', value: '', nodeId: 2 }
  const shareScreen = [button('New post'), caption, share]
  expect(() => resolveComposerTap(shareScreen, { screen: 'post-caption', target: share, publish: true }, false)).toThrow('unsafe_control')
  expect(resolveComposerTap(shareScreen, { screen: 'post-caption', target: share, publish: true }, true)).toBe(share)
  expect(() => resolveComposerTap(screen, { screen: 'post-caption', target: old })).toThrow('signature_mismatch')
})

it('recognizes the album sheet above a still-visible background gallery', () => {
  const elements = read([
    { text: 'New post' }, { text: 'Select multiple button', clickable: true },
    { text: 'Photo thumbnail created on January 1, 2027 1:00 AM', clickable: true },
    { text: 'Select album' }, { text: 'Albums' },
    { text: 'SocialFarm-12345678-1234-1234-1234-123456789abc', clickable: true },
  ])
  expect(composerScreen(elements)).toBe('albums')
})
