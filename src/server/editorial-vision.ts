import { isIPv4 } from 'node:net'
import { z } from 'zod'
import {
  type CreatorWritingProfile, type EditorialVisualAnalysis, type WritingProfile,
  applyProfileFormatting, copiesExampleVerbatim, findViolatedExclusion, parseExclusions,
} from '@/lib/editorial'
import { type Result, failure, success } from '@/lib/result'
import { readEditorialImage } from '@/server/media'
import { type GeneratedDraftText, type PersonaVoiceExamples, buildDraftPrompt, voiceKind } from '@/lib/voice'
import type { DraftRequest } from '@/schemas/voice'

const outputSchema = z.strictObject({
  description: z.string().trim().min(1).max(4000),
  ideas: z.array(z.string().trim().min(1).max(1000)).min(1).max(5),
})
const draftSchema = z.strictObject({ draft: z.string().trim().min(1).max(5000) })
const replySchema = z.object({ message: z.object({ content: z.string() }) })
const unavailable = 'Análise visual indisponível no momento. O modelo local não respondeu.'
const unreadable = 'A imagem salva não pôde ser lida para análise visual.'

const isLocalHostname = (hostname: string): boolean => {
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]') return true
  if (!isIPv4(hostname)) return false
  const [first, second] = hostname.split('.')
  const secondOctet = Number(second)
  return first === '10'
    || (first === '172' && secondOctet >= 16 && secondOctet <= 31)
    || (first === '192' && secondOctet === 168)
    || (first === '100' && secondOctet >= 64 && secondOctet <= 127)
}

export const resolveVisionEndpoint = (rawUrl: string | undefined): string | null => {
  const trimmed = rawUrl?.trim()
  if (!trimmed) return null
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (url.username || url.password || trimmed.includes('?') || trimmed.includes('#')) return null
    return isLocalHostname(url.hostname) ? url.origin + '/api/chat' : null
  } catch {
    return null
  }
}

type ModelMessage = { role: 'system' | 'user'; content: string; images?: string[] }

const editorialModel = (): string => process.env.EDITORIAL_VISION_MODEL?.trim() || 'qwen3.5:27b'

const requestModel = async (endpoint: string, model: string, messages: ModelMessage[], options?: { seed: number; temperature: number }): Promise<unknown> => {
  const response = await fetch(endpoint, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(180_000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model, stream: false, think: false, format: 'json', messages, ...(options ? { options } : {}) }),
  })
  if (response.status !== 200) throw new Error('O modelo local não respondeu com sucesso.')
  const { message } = replySchema.parse(await response.json())
  const content = message.content.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1')
  return JSON.parse(content)
}

export const analyzeEditorialImageVisual = async (
  bookmarkId: number, imageFile: string,
): Promise<Result<EditorialVisualAnalysis>> => {
  const endpoint = resolveVisionEndpoint(process.env.EDITORIAL_VISION_URL)
  if (!endpoint) return failure('Análise visual indisponível. O endpoint local do modelo não está configurado.')
  const image = await readEditorialImage(imageFile).catch(() => null)
  if (!image) return failure(unreadable)

  const model = editorialModel()
  try {
    const output = outputSchema.parse(await requestModel(endpoint, model, [{
      role: 'user',
      images: [image.bytes.toString('base64')],
      content: 'Analise apenas o que é visível nos pixels da imagem. Não invente informações sobre o contexto que não aparece na imagem. '
        + 'Responda somente com um objeto JSON válido com duas chaves exatas: "description", uma descrição breve e factual em português '
        + 'do que está visível, e "ideas", uma lista de 3 ideias de conteúdo curtas e concretas em português, baseadas nos detalhes visíveis.',
    }]))
    return success({ bookmarkId, model, ...output })
  } catch {
    return failure(unavailable)
  }
}

const draftWithProfile = async (
  profile: WritingProfile, messages: ModelMessage[], exampleText: string,
  options?: { seed: number; temperature: number },
): Promise<Result<Pick<GeneratedDraftText, 'text' | 'model' | 'isModelOutput'>>> => {
  const endpoint = resolveVisionEndpoint(process.env.EDITORIAL_VISION_URL)
  if (!endpoint) return failure('Rascunho por modelo indisponível. O endpoint local do modelo não está configurado.')
  const model = editorialModel()
  const exclusions = parseExclusions(profile.exclusions)
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const { draft } = draftSchema.parse(await requestModel(endpoint, model, messages, options))
      const text = applyProfileFormatting(draft, profile)
      const exclusion = findViolatedExclusion(draft, exclusions) || findViolatedExclusion(text, exclusions)
      const copied = copiesExampleVerbatim(draft, exampleText) || copiesExampleVerbatim(text, exampleText)
      if (text && !exclusion && !copied) return success({ text, model, isModelOutput: true })
      if (attempt === 0) messages.push({
        role: 'user',
        content: 'Reescreva o rascunho seguindo todas as restrições do perfil. ' + [
          exclusion && 'O texto usou a exclusão ' + JSON.stringify(exclusion) + '.',
          copied && 'O texto copiou um exemplo de estilo literalmente.',
          !text && 'O texto ficou vazio depois de aplicar o perfil.',
        ].filter(Boolean).join(' '),
      })
    }
    return failure('O modelo não respeitou todas as restrições do perfil de escrita. Tente gerar novamente.')
  } catch {
    return failure('Rascunho por modelo indisponível no momento. O modelo local não respondeu.')
  }
}

export const draftPersonaWithModel = async (
  profile: CreatorWritingProfile, examples: PersonaVoiceExamples, request: DraftRequest, images?: string[],
): Promise<Result<GeneratedDraftText>> => {
  const messages: ModelMessage[] = [{ role: 'system', content: buildDraftPrompt(profile, examples, request) }]
  if (images?.length) messages.push({ role: 'user', content: 'Use only visible details in the reference image.', images })
  const result = await draftWithProfile(profile.profile, messages,
    examples.rows.filter((example) => voiceKind(example.kind) === voiceKind(request.kind)).flatMap(({ text, modelText }) => [text, ...(modelText ? [modelText] : [])]).join('\n'),
    { seed: request.seed ?? 42, temperature: request.temperature ?? 0.2 })
  return result.ok ? success({ ...result.value, personaId: profile.personaId, kind: request.kind }) : result
}
