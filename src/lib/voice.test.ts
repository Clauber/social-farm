import { describe, expect, it } from 'vitest'
import { NEUTRAL_WRITING_PROFILE, type WritingProfile } from '@/lib/editorial'
import { buildDraftPrompt, selectVoiceExamples, styleScore, type PersonaVoiceProfile } from '@/lib/voice'
import type { VoiceExample } from '@/lib/drafts'

const creator = <P extends number>(personaId: P): PersonaVoiceProfile<P> => ({
  personaId, personaName: 'Fictional creator ' + personaId, updatedAt: null, hasCustomProfile: true, isNeutralDefault: false,
  profile: { ...NEUTRAL_WRITING_PROFILE, language: 'en', tone: 'quiet-a' },
})
const example = <P extends number>(id: number, personaId: P, source: VoiceExample['source'], kind: VoiceExample['kind'] = 'comment'): VoiceExample & { personaId: P } => ({
  id, personaId, kind, source, createdAt: id, text: 'example-' + id,
})
const request = { kind: 'comment', context: { postCaption: 'A fictional garden', visibleComments: ['Green leaves'] } } as const
const commentRequest = { ...request, context: { ...request.context, visibleComments: [...request.context.visibleComments] } }

describe('persona voice prompts', () => {
  it('accepts only one persona and excludes legacy blobs from prompt settings', () => {
    const profile = creator(1)
    profile.profile.examples = 'legacy blob is not a second example channel'
    const prompt = buildDraftPrompt(profile, { personaId: 1, rows: [example(1, 1, 'manual')] }, commentRequest)
    expect(prompt).toContain('quiet-a')
    expect(prompt).not.toContain('legacy blob')
    expect(() => buildDraftPrompt(creator<number>(1), { personaId: 1, rows: [example(2, 2, 'manual')] }, commentRequest)).toThrow('única persona')
    if (false) {
      // @ts-expect-error A profile and a collection with different literal persona IDs cannot be combined.
      buildDraftPrompt(profile, { personaId: 2, rows: [] }, commentRequest)
      // @ts-expect-error Rows from a second persona cannot enter the first persona's collection.
      buildDraftPrompt(profile, { personaId: 1, rows: [example(2, 2, 'manual')] }, commentRequest)
    }
  })

  it('selects the same kind, owner edits then approved then manual, newest first, capped at eight', () => {
    const rows = [example(100, 1, 'manual'), example(90, 1, 'approved'), example(2, 1, 'owner_edit'),
      example(4, 1, 'owner_edit'), ...Array.from({ length: 10 }, (_, i) => example(i + 10, 1, 'manual')),
      example(300, 1, 'owner_edit', 'reply')]
    const selected = selectVoiceExamples(creator(1), { personaId: 1, rows }, 'comment')
    expect(selected.map(({ id }) => id)).toEqual([4, 2, 90, 100, 19, 18, 17, 16])
    expect(rows[0]!.id).toBe(100)
  })

  it('maps all post formats to captions and includes known edit pairs', () => {
    const rows = [{ ...example(1, 1, 'owner_edit', 'reel'), text: 'low key leafy day', modelText: 'A magnificent day.' }]
    for (const kind of ['photo', 'carousel', 'reel', 'story'] as const) {
      const prompt = buildDraftPrompt(creator(1), { personaId: 1, rows }, { kind, context: { brief: 'Leaves', mediaNotes: 'A plant' } })
      expect(prompt).toContain('"before":"A magnificent day."')
      expect(prompt).toContain('"after":"low key leafy day"')
      expect(prompt).toContain('"kind":"caption"')
      expect(prompt).toContain('Write in English')
    }
    expect(buildDraftPrompt(creator(1), { personaId: 1, rows }, commentRequest)).not.toContain('leafy day')
  })
})

describe('deterministic style scores', () => {
  const profile: WritingProfile = { ...NEUTRAL_WRITING_PROFILE, capitalization: 'lowercase', lowercaseI: true,
    punctuation: 'minimal', sentenceLength: 'short', vocabulary: 'low key', emojiUse: 'none', exclusions: 'sale' }
  it('rises when capitalization, pronoun, vocabulary, punctuation, emojis and length match', () => {
    const good = styleScore('i like this low key garden', profile, [])
    const bad = styleScore('I LOVE THIS GARDEN!!! 🌿🌿🌿', profile, [])
    expect(good.total).toBeGreaterThan(bad.total)
    expect(good.total).toBe(1)
    expect(styleScore('low key sale', profile, []).total).toBe(0)
    expect(styleScore('', profile, []).total).toBe(0)
    expect(styleScore('i like this low key garden', profile, [])).toEqual(good)
    for (const value of Object.values(good)) expect(value).toBeGreaterThanOrEqual(0)
    for (const value of Object.values(good)) expect(value).toBeLessThanOrEqual(1)
  })

  it('compares sentence and title capitalization, emoji rates and length with reference examples', () => {
    const title = { ...profile, capitalization: 'title', lowercaseI: false, punctuation: 'expressive', emojiUse: 'frequent', vocabulary: '' } as const
    expect(styleScore('Garden Leaves! 🌿🌿', title, []).total).toBeGreaterThan(styleScore('garden leaves', title, []).total)
    expect(styleScore('Garden leaves.', NEUTRAL_WRITING_PROFILE, []).capitalization).toBe(1)
    expect(styleScore('garden leaves.', NEUTRAL_WRITING_PROFILE, []).capitalization).toBe(0)
    const longExample = { ...example(1, 1, 'manual'), text: Array(80).fill('word').join(' ') }
    expect(styleScore('low key', profile, [longExample]).length).toBeLessThan(styleScore('low key', profile, []).length)
  })
})
