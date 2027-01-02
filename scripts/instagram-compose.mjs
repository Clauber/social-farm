import { aiLabelSwitch, matchesProfile, canReadPostTap, capturedPost, isCapturedPostScreen } from './instagram.mjs'

const only = (items) => items.length === 1 ? items[0] : undefined
const has = (els, text) => els.some((e) => e.label === text)
const field = (els) => only(els.filter((e) => e.role === 'text_field' && /^(?:Add a caption…|Write a caption and add hashtags…)$/.test(e.label)))
const storyField = (els) => has(els, 'Cancel') && has(els, 'Add text') && has(els, '@2131965566')
  ? only(els.filter((e) => e.role === 'text_field' && e.label === 'Add a comment…')) : undefined
const unsafe = /^(?:Share|Post|Send|Your story|Close Friends|Go Live|LIVE|Shutter|Record|Like|Follow|Save|Create new live video)\b/i

export const composerScreen = (els) => {
  if (els.some((e) => /^(?:Log in|Password|Confirm your identity|Try again later|Audience|Login required)$/.test(e.label) && e.role === 'header')) return 'blocked'
  if (has(els, 'Create new reel') && has(els, 'Create new story') && has(els, 'Create new live video')) return 'create-menu'
  if (has(els, 'Start over?') || has(els, 'Save draft?')) return 'discard'
  if (has(els, 'Now people can show love by leaving you a comment') && has(els, 'OK')) return 'story-comments-info'
  if (has(els, 'Sharing posts') && has(els, 'OK')) return 'sharing-info'
  if (has(els, 'Others can now download and share your reels') && has(els, 'Continue')) return 'reel-info'
  if (has(els, 'Create longer reels') && has(els, 'Enter reels gallery')) return 'reel-intro'
  if (has(els, 'Swipe up or down to adjust preview size.') && has(els, 'Got it')) return 'preview-info'
  if (has(els, 'Create a sticker') && has(els, 'Not now')) return 'sticker-info'
  if (has(els, 'About Reels') && has(els, 'Share') && has(els, 'Cancel')) return 'reel-share'
  if (has(els, 'AI label') && has(els, 'Add AI label')) return 'story-ai'
  if (has(els, 'Label AI') && has(els, 'Draw')) return 'story-menu'
  if ((storyField(els) && (storyField(els).focused || !has(els, 'Your story')))
    || (field(els) && has(els, 'Done') && !has(els, 'New post') && !has(els, 'New reel'))) return 'story-caption'
  if (has(els, 'Your story') && has(els, 'Share to') && has(els, 'Cancel')) return 'story-editor'
  if (field(els) && has(els, 'New post') && (has(els, 'Share') || (field(els).focused && has(els, 'OK')))) return 'post-caption'
  if (field(els) && has(els, 'New reel') && (has(els, 'Next') || (field(els).focused && has(els, 'OK')))) return 'reel-caption'
  if (has(els, 'Reel preview playing') && has(els, 'Next')) return 'reel-preview'
  if (has(els, 'Filter') && has(els, 'Text') && has(els, 'Gallery') && has(els, 'Next') && has(els, 'Back')) return 'post-edit'
  if ((has(els, 'Recents') || has(els, 'Photos')) && has(els, 'Videos') && has(els, 'All Albums')) return 'album-source'
  if (has(els, 'Select album') && has(els, 'Albums')) return 'albums'
  if (els.some((e) => /^SF-[0-9a-f]{12}(?:,|$)/.test(e.label))
    && !els.some((e) => /thumbnail created on/.test(e.label))) return 'albums'
  if ((has(els, 'New post') && (has(els, 'Select multiple button') || (has(els, 'Next') && galleryTiles(els).length)))
    || (['Select multiple button', 'Recents', 'Next', 'Cancel'].every((text) => has(els, text))
      && els.some((e) => e.role === 'image' && e.label === 'Photo preview thumbnail') && galleryTiles(els).length)) return 'post-picker'
  if (has(els, 'New reel') && (els.some((e) => /Album switcher/.test(e.label)) || galleryTiles(els).length)) return 'reel-picker'
  if (has(els, 'Add to story') && (els.some((e) => /Album switcher/.test(e.label)) || galleryTiles(els).length)) return 'story-picker'
  if (has(els, 'STORY') && has(els, 'REEL') && has(els, 'LIVE')) return 'camera'
  if (has(els, 'Edit profile') && has(els, 'Perfil')) return 'profile'
  if (has(els, 'Perfil') && has(els, 'Create')) return 'home'
  return 'unknown'
}

export const galleryTiles = (els) => els.filter((e) => e.role === 'button' && /(?:Photo|Video) thumbnail created on/.test(e.label))
  .sort((a, b) => a.frame.y - b.frame.y || a.frame.x - b.frame.x)

export const resolveComposerTap = (els, request, livePublishing = false) => {
  if (request.policy === 'capture') {
    if (!isCapturedPostScreen(els)) throw Error('capture_signature_mismatch')
  } else if (composerScreen(els) !== request.screen) throw Error('signature_mismatch')
  const target = request.target
  const matches = els.filter((e) => e.enabled !== false && e.role === target.role && e.label === target.label
    && (!target.resourceId || e.resourceId === target.resourceId))
  const hit = only(matches) ?? only(matches.filter((e) => JSON.stringify(e.frame) === JSON.stringify(target.frame)))
  if (!hit) throw Error('control_changed')
  if (request.policy === 'capture') {
    if (!canReadPostTap(els, hit)) throw Error('unsafe_capture_control')
  } else if (unsafe.test(hit.label) && !(request.publish && livePublishing && ['post-caption', 'reel-share', 'story-editor'].includes(request.screen)
    && /^(?:Share|Your story)$/.test(hit.label))) throw Error('unsafe_control')
  return hit
}

export const createComposer = (bridge, assertCurrent = () => {}) => {
  const read = async () => {
    await assertCurrent()
    const result = await bridge('read')
    if (result.apps?.[0]?.bundle_id !== 'com.instagram.android') throw Error('signature_mismatch')
    return result.elements
  }
  const step = async (expected, choose, publish = false, beforeTap) => {
    const els = await read()
    if (![].concat(expected).includes(composerScreen(els))) throw Error('signature_mismatch')
    const target = choose(els)
    if (!target || target.enabled === false || (!publish && unsafe.test(target.label))) throw Error('unsafe_or_missing_control')
    if (!Number.isInteger(target.nodeId)) throw Error('missing_node_identity')
    await assertCurrent()
    if (beforeTap) await beforeTap()
    await bridge('tap-checked', JSON.stringify({ screen: composerScreen(els), target, publish }))
  }
  const tap = (expected, text) => step(expected, (els) => only(els.filter((e) => e.label === text)))
  const back = async (expected) => {
    const els = await read()
    if (![].concat(expected).includes(composerScreen(els))) throw Error('signature_mismatch')
    await bridge('button', 'back')
  }
  const safeSheets = { 'story-comments-info': 'OK', 'sharing-info': 'OK', 'reel-info': 'Continue', 'reel-intro': 'Enter reels gallery', 'sticker-info': 'Not now', 'preview-info': 'Got it' }
  const settle = async () => {
    let previous
    for (let i = 0; i < 6; i++) {
      const els = await read()
      const screen = composerScreen(els)
      if (safeSheets[screen]) { await tap(screen, safeSheets[screen]); continue }
      if (screen === 'unknown' || has(els, 'Loading…')) { previous = undefined; await bridge('wait'); continue }
      if (screen === previous) return screen
      previous = screen
      await bridge('wait')
    }
    throw Error('screen_did_not_settle')
  }
  const mode = async (kind) => {
    let screen = await settle()
    const wanted = kind === 'story' ? 'story-picker' : kind === 'reel' ? 'reel-picker' : 'post-picker'
    if (screen === wanted) return
    if (!['camera', 'post-picker', 'reel-picker', 'story-picker'].includes(screen)) throw Error('signature_mismatch')
    if (kind === 'story' || kind === 'reel') {
      await tap(screen, kind === 'story' ? 'STORY' : 'REEL')
      screen = await settle()
      if (screen === 'camera') await tap('camera', 'Gallery')
    } else {
      if (screen !== 'camera') await tap(screen, 'STORY')
      screen = await settle()
      if (screen !== 'camera') throw Error('signature_mismatch')
      const els = await read()
      const story = only(els.filter((e) => e.label === 'STORY'))
      const post = only(els.filter((e) => e.label === 'POST'))
      if (!story || !post || composerScreen(els) !== 'camera') throw Error('missing_post_mode')
      const y = Math.round(story.frame.y + story.frame.h / 2)
      const x = Math.round(story.frame.x + story.frame.w / 2)
      const distance = Math.abs(story.frame.x - post.frame.x)
      if (!distance) throw Error('missing_post_mode')
      await bridge('swipe', `${x},${y},${x + distance},${y}`)
    }
    if (await settle() !== wanted) throw Error('wrong_create_mode')
  }
  const select = async (kind, imported) => {
    const picker = kind === 'story' ? 'story-picker' : kind === 'reel' ? 'reel-picker' : 'post-picker'
    await step(picker, (els) => only(els.filter((e) => e.label === 'Recents' || /^Album switcher,/.test(e.label))))
    if (await settle() === 'album-source') { await tap('album-source', 'All Albums'); await settle() }
    await step('albums', (els) => only(els.filter((e) => e.label === imported.album || e.label.startsWith(imported.album + ','))))
    const count = imported.items.length
    for (let index = 0; index < count; index++) {
      await step(picker, (els) => {
        const tiles = galleryTiles(els)
        if (tiles.length !== count) throw Error('gallery_identity_mismatch')
        const tile = tiles[count - index - 1]
        if (!tile || !tile.label.includes(imported.items[index].type === 'video' ? 'Video thumbnail' : 'Photo thumbnail')) throw Error('gallery_identity_mismatch')
        return tile
      })
      if (kind === 'carousel') {
        if (index === 0) await tap(picker, 'Select multiple button')
        const tiles = galleryTiles(await read())
        for (let n = 0; n <= index; n++) {
          const type = imported.items[n].type === 'video' ? 'Video' : 'Photo'
          if (!tiles[count - n - 1]?.label.startsWith(`Selected media number ${n + 1}${type} thumbnail`)) throw Error('gallery_order_mismatch')
        }
      }
    }
    if (kind === 'photo' || kind === 'carousel') {
      await tap(picker, 'Next')
      if (await settle() !== 'post-edit') throw Error('signature_mismatch')
      await tap('post-edit', 'Next')
    } else if (kind === 'reel') {
      if (await settle() !== 'reel-preview') throw Error('signature_mismatch')
      await tap('reel-preview', 'Next')
    }
    await settle()
  }
  const caption = async (kind, text) => {
    const expected = kind === 'story' ? 'story-caption' : kind === 'reel' ? 'reel-caption' : 'post-caption'
    if (kind === 'story' && !text) {
      const els = await read()
      if (composerScreen(els) !== 'story-editor' || !has(els, 'Add a caption…')) throw Error('caption_not_empty')
      return ''
    }
    if (kind === 'story') await tap('story-editor', 'Add a caption…')
    const input = kind === 'story' ? (els) => storyField(els) ?? field(els) : field
    await step(expected, input)
    const before = input(await read())
    if (!before?.focused || before.value) throw Error('caption_not_empty')
    const answer = text ? await bridge('type', text) : { submit_sent: false }
    const value = input(await read())?.value
    if (answer.submit_sent || value !== text) throw Error('caption_mismatch')
    if (kind === 'story') {
      if (!has(await read(), 'Done')) throw Error('story_caption_commit_unavailable')
      await tap('story-caption', 'Done')
    } else {
      const els = await read()
      if (!has(els, 'OK')) throw Error('caption_dismiss_unavailable')
      await tap(expected, 'OK')
    }
    return value
  }
  const aiLabel = async (kind) => {
    const expected = kind === 'story' ? 'story-ai' : kind === 'reel' ? 'reel-caption' : 'post-caption'
    if (kind === 'story') {
      await step('story-editor', (els) => only(els.filter((e) => e.label === '@2131965566')))
      await tap('story-menu', 'Label AI')
    }
    let control = aiLabelSwitch(await read())
    if (!control) throw Error('ai_label_unavailable')
    if (!control.checked) await step(expected, aiLabelSwitch)
    control = aiLabelSwitch(await read())
    if (control?.checked !== true) throw Error('ai_label_not_enabled')
    const proof = await bridge('screenshot')
    if (kind === 'story') await back('story-ai')
    return { offered: true, checked: true, screenshot: proof.file }
  }
  const discard = async () => {
    for (let i = 0; i < 9; i++) {
      const screen = await settle()
      if (['profile', 'home'].includes(screen)) return { discarded: true }
      if (screen === 'discard') await tap(screen, 'Start over')
      else if (screen === 'reel-share') await tap(screen, 'Cancel')
      else if (['create-menu', 'album-source', 'albums', 'story-ai', 'story-menu', 'story-caption', 'post-caption', 'reel-caption', 'post-edit'].includes(screen)) await back(screen)
      else if (screen === 'reel-preview') {
        const els = await read()
        if (has(els, 'Cancel')) await tap(screen, 'Cancel')
        else await back(screen)
      }
      else if (['story-editor', 'post-picker'].includes(screen)) await tap(screen, 'Cancel')
      else if (['story-picker', 'reel-picker', 'camera'].includes(screen)) await back(screen)
      else throw Error('discard_signature_mismatch')
    }
    throw Error('discard_not_confirmed')
  }
  return {
    read, step, settle, discard,
    compose: async ({ kind, handle, caption: text, imported }) => {
      if (!['photo', 'carousel', 'reel', 'story'].includes(kind)) throw Error('unsupported_format')
      await bridge('launch', 'com.instagram.android', '--work-profile', ...(kind === 'story' ? ['--caption-input'] : []))
      await tap(['home', 'profile'], 'Perfil')
      await bridge('wait')
      if (!matchesProfile(await read(), handle.replace(/^@/, '').toLowerCase())) throw Error('account_mismatch')
      if (kind === 'story') await tap('profile', 'Add to story')
      else {
        await bridge('swipe', 'down')
        await bridge('wait')
        await tap('profile', 'Create New')
        await tap('create-menu', kind === 'reel' ? 'Create new reel' : 'Create new post')
      }
      await mode(kind)
      await select(kind, imported)
      const captionReadback = await caption(kind, text)
      const aiLabelState = await aiLabel(kind)
      if (kind === 'reel') await tap('reel-caption', 'Next')
      const stopScreen = await settle()
      const expected = kind === 'story' ? 'story-editor' : kind === 'reel' ? 'reel-share' : 'post-caption'
      if (stopScreen !== expected) throw Error('signature_mismatch')
      return { captionReadback, aiLabel: aiLabelState, stopScreen, screenshot: (await bridge('screenshot')).file }
    },
    share: async (kind, beforeTap) => {
      if (!['photo', 'carousel', 'reel', 'story'].includes(kind)) throw Error('unsupported_format')
      const expected = kind === 'story' ? 'story-editor' : kind === 'reel' ? 'reel-share' : 'post-caption'
      await step(expected, (els) => only(els.filter((e) => e.label === (kind === 'story' ? 'Your story' : 'Share'))), true, beforeTap)
    },
    capture: async (url) => {
      await bridge('open-url', url)
      let els = await read()
      if (!isCapturedPostScreen(els)) throw Error('capture_signature_mismatch')
      let post = capturedPost(els)
      for (let index = 0; index < 3 && !post.caption && !post.comments.length; index++) {
        await bridge('swipe', 'up')
        els = await read()
        if (!isCapturedPostScreen(els)) throw Error('capture_signature_mismatch')
        post = capturedPost(els)
      }
      const more = only(els.filter((e) => canReadPostTap(els, e)))
      if (more) {
        els = await read()
        const fresh = only(els.filter((e) => e.nodeId === more.nodeId && e.label === more.label))
        if (!canReadPostTap(els, fresh)) throw Error('capture_signature_mismatch')
        await bridge('tap-checked', JSON.stringify({ policy: 'capture', target: fresh }))
        for (let index = 0; index < 4; index++) {
          await bridge('wait')
          els = await read()
          if (capturedPost(els).comments.length) break
        }
        if (has(els, 'Comments') && els.some((e) => e.role === 'text_field' && e.focused)) {
          await bridge('button', 'back')
          els = await read()
        }
        for (let index = 0; index < 4 && has(els, 'Comments') && !capturedPost(els).comments.length; index++) {
          await bridge('swipe', 'up')
          els = await read()
        }
      }
      const visible = capturedPost(els)
      post = { caption: visible.caption || post.caption, comments: [...new Set([...post.comments, ...visible.comments])] }
      if (!post.caption && !post.comments.length) throw Error('post_text_unavailable')
      return { ...post, screenshot: (await bridge('screenshot')).file }
    },
  }
}
