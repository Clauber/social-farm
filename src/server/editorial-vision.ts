import { isIPv4 } from 'node:net'
import { z } from 'zod'
import type { EditorialVisualAnalysis } from '@/lib/editorial'
import { parseImageMeta } from '@/lib/image-meta'
import { type Result, failure, success } from '@/lib/result'
import { isMediaName, readMedia } from '@/server/media'

const outputSchema = z.strictObject({
  description: z.string().trim().min(1),
  ideas: z.array(z.string().trim().min(1)).min(1).max(5),
})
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

export const analyzeEditorialImageVisual = async (
  bookmarkId: number, imageFile: string,
): Promise<Result<EditorialVisualAnalysis>> => {
  const endpoint = resolveVisionEndpoint(process.env.EDITORIAL_VISION_URL)
  if (!endpoint) return failure('Análise visual indisponível. O endpoint local do modelo não está configurado.')
  if (!imageFile.startsWith('editorial-') || !isMediaName(imageFile)) return failure(unreadable)
  const bytes = await readMedia(imageFile).catch(() => null)
  if (!bytes || !parseImageMeta(bytes)) return failure(unreadable)

  const model = process.env.EDITORIAL_VISION_MODEL?.trim() || 'qwen3.5:27b'
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(180_000),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        think: false,
        format: {
          type: 'object',
          properties: { description: { type: 'string' }, ideas: { type: 'array', items: { type: 'string' } } },
          required: ['description', 'ideas'],
        },
        messages: [{
          role: 'user',
          images: [bytes.toString('base64')],
          content: 'Analise apenas o que é visível nos pixels da imagem. Não invente informações sobre o contexto que não aparece na imagem. '
            + 'Responda somente com um objeto JSON válido com duas chaves exatas: "description", uma descrição breve e factual em português '
            + 'do que está visível, e "ideas", uma lista de 3 ideias de conteúdo curtas e concretas em português, baseadas nos detalhes visíveis.',
        }],
      }),
    })
    if (!response.ok || response.status !== 200) return failure(unavailable)
    const { message } = replySchema.parse(await response.json())
    const content = message.content.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1')
    const output = outputSchema.parse(JSON.parse(content))
    return success({ bookmarkId, model, ...output })
  } catch {
    return failure(unavailable)
  }
}
