import { z } from 'zod'
import { idSchema } from '@/schemas/id'

const PROFILE_LINK = /^(?:https?:\/\/)?(?:www\.|m\.)?tiktok\.com\/@([^/?#]+)/i
const INSTAGRAM_LINK = /^(?:https?:\/\/)?(?:www\.|m\.)?instagram\.com\/([a-z0-9._]+)\/?(?:[?#].*)?$/i
const INSTAGRAM_PAGES = new Set(['accounts', 'direct', 'explore', 'p', 'reel', 'reels', 'stories'])
const INVALID_HANDLE = 'Use o @ da conta ou o link do perfil, como @nomedaconta.'

/** Aceita `@conta`, `conta` ou o link do perfil e devolve só o nome da conta, em minúsculas. */
export const handleSchema = z.string(INVALID_HANDLE)
  .trim()
  .transform((value) => (value.match(PROFILE_LINK)?.[1] ?? value.replace(/^@/, '')).toLowerCase())
  .pipe(z.string().regex(/^[a-z0-9._]{2,24}$/, INVALID_HANDLE))

export const instagramHandleSchema = z.string(INVALID_HANDLE)
  .trim()
  .transform((value) => {
    const path = value.match(INSTAGRAM_LINK)?.[1]?.toLowerCase()
    if (path && INSTAGRAM_PAGES.has(path)) return ''
    if (/^(?:www\.|m\.)?instagram\.com$/i.test(value)) return ''
    return path ?? value.replace(/^@/, '').toLowerCase()
  })
  .pipe(z.string().regex(/^(?!\.)(?!.*\.\.)(?!.*\.$)[a-z0-9._]{1,30}$/, INVALID_HANDLE))

/** Sem rede explícita, os cadastros e scripts antigos continuam no TikTok. */
export const accountReferenceSchema = z.discriminatedUnion('platform', [
  z.object({ platform: z.literal('tiktok').default('tiktok'), handle: handleSchema }),
  z.object({ platform: z.literal('instagram'), handle: instagramHandleSchema }),
], { error: 'Escolha TikTok ou Instagram.' })

/** Sem aparelho informado, a conta fica no único cadastrado. */
export const newAccountSchema = z.object({ personaId: idSchema, deviceId: idSchema.optional() }).and(accountReferenceSchema)

export type NewAccountInput = z.input<typeof newAccountSchema>
