import { randomUUID } from 'node:crypto'
import { lstatSync, realpathSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { type DraftContent, type DraftResult, draftFailure } from '@/lib/drafts'
import { parseImageMeta } from '@/lib/image-meta'
import { success } from '@/lib/result'
import { mediaDir } from '@/server/paths'

export const DRAFT_IMAGE_MAX_BYTES = 10 * 1024 * 1024
export const DRAFT_VIDEO_MAX_BYTES = 40 * 1024 * 1024
export const EDITORIAL_BODY_MAX_BYTES = 56 * 1024 * 1024
const MEDIA_ID = /^drafts\/([1-9]\d*)\/([0-9a-f-]{36})\.(jpg|png|webp|mp4|mov)$/

/** The publisher must use this resolver with the draft's persona and media type. */
export const resolveDraftMedia = (personaId: number, id: string, type: 'image' | 'video'): string | null => {
  const match = MEDIA_ID.exec(id)
  if (!match || Number(match[1]) !== personaId || (['mp4', 'mov'].includes(match[3]!) ? 'video' : 'image') !== type) return null
  const file = path.resolve(mediaDir, id)
  if (!file.startsWith(path.resolve(mediaDir) + path.sep)) return null
  try {
    return lstatSync(file).isFile() && realpathSync(file) === path.join(realpathSync(mediaDir), id) ? file : null
  } catch { return null }
}

export const validateDraftMedia = (personaId: number, content: DraftContent, uploadedOnly = false): DraftResult<true> => {
  if ('media' in content.payload && content.payload.media.some(({ id, type }) =>
    (uploadedOnly || id.startsWith('drafts/')) && !resolveDraftMedia(personaId, id, type)))
    return draftFailure('not_found', 'Mídia não encontrada.')
  return success(true)
}

export const saveDraftMedia = async (personaId: number, bytes: Uint8Array, mimeType: string) => {
  if (!Number.isSafeInteger(personaId) || personaId <= 0
    || !['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime'].includes(mimeType))
    return draftFailure('validation', 'Informe uma persona e um tipo de mídia válidos.')
  const image = mimeType.startsWith('image/')
  const cap = image ? DRAFT_IMAGE_MAX_BYTES : DRAFT_VIDEO_MAX_BYTES
  if (!bytes.length || bytes.length > cap) return draftFailure('validation', 'A mídia excede o limite de tamanho.')
  let extension: string
  if (image) {
    const meta = parseImageMeta(bytes)
    if (!meta || `image/${meta.format}` !== mimeType) return draftFailure('validation', 'O conteúdo não corresponde ao tipo da imagem.')
    extension = meta.format === 'jpeg' ? 'jpg' : meta.format
  } else {
    const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const size = buffer.length >= 16 ? buffer.readUInt32BE(0) : 0
    const brand = buffer.toString('ascii', 8, 12)
    const brands = ['isom', 'iso2', 'mp41', 'mp42', 'avc1', 'M4V ']
    if (size < 16 || size > buffer.length || size % 4 !== 0 || buffer.toString('ascii', 4, 8) !== 'ftyp'
      || (mimeType === 'video/quicktime' ? brand !== 'qt  ' : !brands.includes(brand)))
      return draftFailure('validation', 'Envie um vídeo MP4 ou MOV com assinatura válida.')
    extension = mimeType === 'video/quicktime' ? 'mov' : 'mp4'
  }
  const id = `drafts/${personaId}/${randomUUID()}.${extension}`
  await mkdir(path.join(mediaDir, 'drafts', String(personaId)), { recursive: true })
  await writeFile(path.join(mediaDir, id), bytes, { flag: 'wx', mode: 0o600 })
  return success({ id, type: image ? 'image' as const : 'video' as const, mimeType, bytes: bytes.length })
}

export const uploadDraftMedia = async (personaId: number, mimeType: string, base64: string) => {
  const cap = mimeType.startsWith('image/') ? DRAFT_IMAGE_MAX_BYTES : DRAFT_VIDEO_MAX_BYTES
  if (base64.length > Math.ceil(cap / 3) * 4 || base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64))
    return draftFailure('validation', 'Envie mídia em base64 válido dentro do limite de tamanho.')
  return saveDraftMedia(personaId, Buffer.from(base64, 'base64'), mimeType)
}
