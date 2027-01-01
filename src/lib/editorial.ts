import { type Result, failure, success } from '@/lib/result'

export interface EditorialImageMeta {
  width: number
  height: number
  format: 'jpeg' | 'png' | 'webp'
  orientation: 'vertical' | 'square' | 'landscape'
  aspectRatio: string
  bytes: number
}

export interface EditorialBookmark {
  id: number
  referenceUrl: string
  caption: string
  imageFile: string | null
  imageNotes: string
  createdAt: number
}

export type EditorialBookmarkItem = EditorialBookmark

export interface EditorialCue {
  source: 'caption' | 'image'
  label: string
  detail: string
  evidence: string
}

export interface EditorialAnalysis {
  usable: boolean
  summary: string
  cues: EditorialCue[]
}

export interface EditorialDraft {
  bookmarkId: number
  text: string
  groundedIn: EditorialCue[]
}

const MATERIAL_NEEDED = 'Add a caption or upload an image by hand'
const STOP_WORDS = new Set(
  ('about after all also am an and are as at back be been but by can could did do does for from get go had has have here how ' +
    'i if in is it its just let like me more my no of on one only or our out please see so some than that the their them then ' +
    'there these they this those through to too up us very was we were what when where which who why will with would you your').split(' '),
)
const LINKS = /https?:\/\/\S+/gi
const SOCIAL_TAGS = /(?<![\p{L}\p{N}_@#])[@#][\p{L}\p{M}\p{N}_]+/gu
const CTA = /\b(?:comment below|leave a comment|drop (?:a|your) comment|tell (?:me|us)|let (?:me|us) know|follow (?:me|us|for more)|save this(?: post)?|share this(?: post)?|tag (?:a|your) friend|tap (?:the )?link|click (?:the )?link|link in bio|learn more|shop now|sign up|subscribe|try it|send (?:me|us) a message|comente|conte nos comentários|salve (?:este|esse) post|compartilhe|siga|link na bio)\b/iu

export const hasUsableMaterial = (bookmark: EditorialBookmark): boolean =>
  bookmark.caption.trim().length > 0 || Boolean(bookmark.imageFile)

const opening = (caption: string): string => {
  const firstLine = (caption.trim().split(/\r\n?|\n/, 1)[0] ?? '').trim()
  return firstLine.match(/^.*?[.!?]+(?=\s|$)/)?.[0] ?? firstLine
}

const captionContent = (caption: string): string => caption.replace(LINKS, '').replace(SOCIAL_TAGS, '')

const captionCues = (caption: string): EditorialCue[] => {
  const hook = opening(caption)
  const style = hook.endsWith('?') ? 'Question' : /\p{N}/u.test(hook) ? 'Number' : 'Statement'
  const words = caption.trim().split(/\s+/).length
  const breaks = caption.match(/\r\n?|\n/g)?.length ?? 0
  const cta = caption.match(CTA)?.[0]
  const cues: EditorialCue[] = [
    { source: 'caption', label: 'Opening hook', detail: style + ' · ' + hook.length + ' characters', evidence: hook },
    {
      source: 'caption', label: 'Length and pacing',
      detail: words + ' words · ' + caption.length + ' characters · ' + breaks + ' line breaks',
      evidence: caption,
    },
    {
      source: 'caption', label: 'Call to action',
      detail: cta ? 'Explicit call to action' : 'No explicit call to action found in supplied caption',
      evidence: cta ?? '',
    },
  ]
  const tags = caption.replace(LINKS, '').match(SOCIAL_TAGS) ?? []
  const hashtags = tags.filter((tag) => tag.startsWith('#'))
  const mentions = tags.filter((tag) => tag.startsWith('@'))
  if (hashtags.length) cues.push({ source: 'caption', label: 'Hashtags', detail: 'Supplied hashtags', evidence: hashtags.join(' ') })
  if (mentions.length) cues.push({ source: 'caption', label: 'Mentions', detail: 'Supplied mentions', evidence: mentions.join(' ') })

  const keywords = new Map<string, { spelling: string; count: number }>()
  for (const word of captionContent(caption).match(/\p{L}[\p{L}\p{M}\p{N}]*/gu) ?? []) {
    const key = word.toLowerCase()
    if (key.length < 2 || STOP_WORDS.has(key)) continue
    const seen = keywords.get(key)
    if (seen) seen.count++
    else keywords.set(key, { spelling: word, count: 1 })
  }
  const recurring = Array.from(keywords.values()).filter(({ count }) => count > 1).sort((a, b) => b.count - a.count).slice(0, 5)
  if (recurring.length) {
    cues.push({
      source: 'caption', label: 'Recurring keywords',
      detail: recurring.map(({ spelling, count }) => spelling + ' × ' + count).join(', '),
      evidence: recurring.map(({ spelling }) => spelling).join(' '),
    })
  }
  return cues
}

export const analyzeEditorialBookmark = (
  bookmark: EditorialBookmark, imageMeta: EditorialImageMeta | null,
): EditorialAnalysis => {
  if (!hasUsableMaterial(bookmark)) {
    return { usable: false, cues: [], summary: MATERIAL_NEEDED + ' before analyzing this reference.' }
  }

  const cues = bookmark.caption.trim() ? captionCues(bookmark.caption) : []
  if (imageMeta) {
    const { width, height, format, orientation, aspectRatio, bytes } = imageMeta
    const dimensions = width + ' × ' + height + ' px'
    cues.push(
      { source: 'image', label: 'Image metadata', detail: 'Dimensions, format, orientation, aspect ratio and file size',
        evidence: [dimensions, format.toUpperCase(), orientation, aspectRatio, bytes + ' bytes'].join(' · ') },
      { source: 'image', label: 'Resolution',
        detail: Math.min(width, height) >= 720 ? 'At least 720 px on both sides' : 'Compact image (shorter side below 720 px)',
        evidence: dimensions },
    )
  }
  if (bookmark.imageNotes.trim()) {
    cues.push({ source: 'image', label: 'Image notes', detail: 'Supplied by the owner', evidence: bookmark.imageNotes })
  }
  return {
    usable: true, cues,
    summary: bookmark.imageFile && !imageMeta
      ? 'The saved image metadata could not be read. Analysis uses the other material you supplied.'
      : 'Analysis is based on the material you supplied with this reference.',
  }
}

const excerpt = (text: string, limit: number): string => {
  const normalized = text.trim().replace(/\s+/g, ' ')
  if (normalized.length <= limit) return normalized
  const prefix = normalized.slice(0, limit)
  const lastSpace = prefix.lastIndexOf(' ')
  return (lastSpace > 0 ? prefix.slice(0, lastSpace) : prefix) + '…'
}

export const draftEditorialText = (
  bookmark: EditorialBookmark, imageMeta: EditorialImageMeta | null, angle = '',
): Result<EditorialDraft> => {
  const analysis = analyzeEditorialBookmark(bookmark, imageMeta)
  if (!analysis.usable) return failure(MATERIAL_NEEDED + ' before generating a draft.')

  const caption = captionContent(bookmark.caption).trim()
  const notes = bookmark.imageNotes.trim()
  const openingText = opening(caption || notes).replace(/[.!?]+$/, '').trim()
  const subject = excerpt(openingText, 85)
  const suppliedTags = analysis.cues.find(({ label }) => label === 'Hashtags')?.evidence.split(' ') ?? []
  const keyword = analysis.cues.find(({ label }) => label === 'Recurring keywords')?.evidence.split(' ')[0]
  const image = imageMeta ? 'this ' + imageMeta.orientation + ' image' : 'this reference'
  let hook = 'What catches your eye in ' + image + '?'
  if (keyword) hook = 'What stands out when you look more closely at ' + keyword + '?'
  else if (subject) hook = 'A detail worth a closer look: ' + subject + (subject.endsWith('…') ? '' : '.')
  const body = excerpt(caption || notes, 260) || (imageMeta ? 'Take a closer look at the framing.' : '')
  const focus = angle.trim().replace(/[.!?]+$/, '')
  const focusedBody = [body, focus && 'Look at it with ' + focus + ' in mind.'].filter(Boolean).join(' ')
  const hashtags = Array.from(new Set(suppliedTags)).slice(0, 3).join(' ')
  return success({
    bookmarkId: bookmark.id,
    text: [hook, focusedBody, 'Tell me which detail stood out to you.', hashtags].filter(Boolean).join('\n\n'),
    groundedIn: analysis.cues,
  })
}
