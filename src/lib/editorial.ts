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

export interface EditorialVisualAnalysis {
  bookmarkId: number
  model: string
  description: string
  ideas: string[]
}

const MATERIAL_NEEDED = 'Adicione uma legenda ou envie uma imagem manualmente'
const IMAGE_ORIENTATION = { vertical: 'vertical', square: 'quadrada', landscape: 'horizontal' }
const STOP_WORDS = new Set(
  ('about after all also am an and are as at back be been but by can could did do does for from get go had has have here how ' +
    'i if in is it its just let like me more my no of on one only or our out please see so some than that the their them then ' +
    'there these they this those through to too up us very was we were what when where which who why will with would you your ' +
    'a ao aos aquela aquele aqueles aqui as assim até com como da das de dela dele deles depois do dos e ela elas ele eles em ' +
    'entre era essa essas esse esses esta estas este estes eu foi há isso isto já lhe mais mas me mesmo meu minha muito na nas ' +
    'nem no nos nós nossa nosso não num numa o os ou para pela pelas pelo pelos por porque pra pro qual quando que quem se sem ' +
    'ser seu seus só sua suas também tem ter teu toda todo todos tu um uma umas uns vai você vocês à às é são').split(' '),
)
const LINKS = /https?:\/\/\S+/gi
const SOCIAL_TAGS = /(?<![\p{L}\p{N}_@#])[@#][\p{L}\p{M}\p{N}_]+/gu
const CTA = /\b(?:comment below|leave a comment|drop (?:a|your) comment|tell (?:me|us)|let (?:me|us) know|follow (?:me|us|for more)|save this(?: post)?|share this(?: post)?|tag (?:a|your) friend|tap (?:the )?link|click (?:the )?link|link in bio|learn more|shop now|sign up|subscribe|try it|send (?:me|us) a message|comente(?: abaixo)?|conte nos comentários|salve (?:este|esse) post|compartilhe|siga|link na bio)\b/iu

export const hasUsableMaterial = (bookmark: EditorialBookmark): boolean =>
  bookmark.caption.trim().length > 0 || Boolean(bookmark.imageFile)

const opening = (caption: string): string => {
  const firstLine = (caption.trim().split(/\r\n?|\n/, 1)[0] ?? '').trim()
  return firstLine.match(/^.*?[.!?]+(?=\s|$)/)?.[0] ?? firstLine
}

const captionFacts = (caption: string) => {
  const withoutLinks = caption.replace(LINKS, '')
  const tags = withoutLinks.match(SOCIAL_TAGS) ?? []
  const hashtags = tags.filter((tag) => tag.startsWith('#'))
  const mentions = tags.filter((tag) => tag.startsWith('@'))
  const content = withoutLinks.replace(SOCIAL_TAGS, '').trim()
  const keywords = new Map<string, { spelling: string; count: number }>()
  for (const word of content.match(/\p{L}[\p{L}\p{M}\p{N}]*/gu) ?? []) {
    const key = word.normalize().toLowerCase()
    if (key.length < 2 || STOP_WORDS.has(key)) continue
    const seen = keywords.get(key)
    if (seen) seen.count++
    else keywords.set(key, { spelling: word, count: 1 })
  }
  const recurring = Array.from(keywords.values()).filter(({ count }) => count > 1).sort((a, b) => b.count - a.count).slice(0, 5)
  return { content, hashtags, mentions, recurring }
}

const countLabel = (count: number, singular: string, plural: string): string =>
  count + ' ' + (count === 1 ? singular : plural)

const captionCues = (caption: string, { hashtags, mentions, recurring }: ReturnType<typeof captionFacts>): EditorialCue[] => {
  const hook = opening(caption)
  const style = hook.endsWith('?') ? 'Pergunta' : /\p{N}/u.test(hook) ? 'Número' : 'Afirmação'
  const words = caption.trim().split(/\s+/).length
  const breaks = caption.match(/\r\n?|\n/g)?.length ?? 0
  const cta = caption.match(CTA)?.[0]
  const cues: EditorialCue[] = [
    { source: 'caption', label: 'Gancho de abertura', detail: style + ' · ' + countLabel(hook.length, 'caractere', 'caracteres'), evidence: hook },
    {
      source: 'caption', label: 'Tamanho e ritmo',
      detail: [
        countLabel(words, 'palavra', 'palavras'), countLabel(caption.length, 'caractere', 'caracteres'),
        countLabel(breaks, 'quebra de linha', 'quebras de linha'),
      ].join(' · '),
      evidence: caption,
    },
    {
      source: 'caption', label: 'Chamada para ação',
      detail: cta ? 'Chamada para ação explícita' : 'Nenhuma chamada para ação explícita na legenda',
      evidence: cta ?? '',
    },
  ]
  if (hashtags.length) cues.push({ source: 'caption', label: 'Hashtags', detail: 'Hashtags na legenda', evidence: hashtags.join(' ') })
  if (mentions.length) cues.push({ source: 'caption', label: 'Menções', detail: 'Menções na legenda', evidence: mentions.join(' ') })
  if (recurring.length) {
    cues.push({
      source: 'caption', label: 'Palavras recorrentes',
      detail: recurring.map(({ spelling, count }) => spelling + ' × ' + count).join(', '),
      evidence: recurring.map(({ spelling }) => spelling).join(' '),
    })
  }
  return cues
}

const analyzeMaterial = (
  bookmark: EditorialBookmark, imageMeta: EditorialImageMeta | null, facts: ReturnType<typeof captionFacts>,
): EditorialAnalysis => {
  if (!hasUsableMaterial(bookmark)) {
    return { usable: false, cues: [], summary: MATERIAL_NEEDED + ' para analisar esta referência.' }
  }

  const cues = bookmark.caption.trim() ? captionCues(bookmark.caption, facts) : []
  if (imageMeta) {
    const { width, height, format, orientation, aspectRatio, bytes } = imageMeta
    const dimensions = width + ' × ' + height + ' px'
    cues.push(
      { source: 'image', label: 'Metadados da imagem', detail: 'Dimensões, formato, orientação, proporção e tamanho do arquivo',
        evidence: [dimensions, format.toUpperCase(), IMAGE_ORIENTATION[orientation], aspectRatio, countLabel(bytes, 'byte', 'bytes')].join(' · ') },
      { source: 'image', label: 'Resolução',
        detail: Math.min(width, height) >= 720 ? 'Pelo menos 720 px nos dois lados' : 'O lado menor tem menos de 720 px',
        evidence: dimensions },
    )
  }
  if (bookmark.imageNotes.trim()) {
    cues.push({ source: 'image', label: 'Notas da imagem', detail: 'Notas que você adicionou', evidence: bookmark.imageNotes })
  }
  return {
    usable: true, cues,
    summary: bookmark.imageFile && !imageMeta
      ? 'Não foi possível ler os metadados da imagem salva. A análise usa o restante do material desta referência.'
      : 'A análise usa o material que você salvou nesta referência.',
  }
}

export const analyzeEditorialBookmark = (
  bookmark: EditorialBookmark, imageMeta: EditorialImageMeta | null,
): EditorialAnalysis => analyzeMaterial(bookmark, imageMeta, captionFacts(bookmark.caption))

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
  const facts = captionFacts(bookmark.caption)
  const analysis = analyzeMaterial(bookmark, imageMeta, facts)
  if (!analysis.usable) return failure(MATERIAL_NEEDED + ' para gerar um rascunho.')

  const caption = facts.content
  const notes = bookmark.imageNotes.trim()
  const openingText = opening(caption || notes).replace(/[.!?]+$/, '').trim()
  const subject = excerpt(openingText, 85)
  const keyword = facts.recurring[0]?.spelling
  const image = imageMeta ? 'imagem ' + IMAGE_ORIENTATION[imageMeta.orientation] : 'referência'
  let hook = 'O que chama sua atenção nesta ' + image + '?'
  if (keyword) hook = 'O que se destaca quando você observa ' + keyword + ' de perto?'
  else if (subject) hook = 'Um detalhe para observar de perto: ' + subject + (subject.endsWith('…') ? '' : '.')
  const body = excerpt(caption || notes, 260) || (imageMeta ? 'Repare no enquadramento da imagem.' : '')
  const focus = angle.trim().replace(/[.!?]+$/, '')
  const focusedBody = [body, focus && 'Observe com foco em ' + focus + '.'].filter(Boolean).join(' ')
  const hashtags = Array.from(new Set(facts.hashtags)).slice(0, 3).join(' ')
  return success({
    bookmarkId: bookmark.id,
    text: [hook, focusedBody, 'Conte qual detalhe chamou sua atenção.', hashtags].filter(Boolean).join('\n\n'),
    groundedIn: analysis.cues,
  })
}
