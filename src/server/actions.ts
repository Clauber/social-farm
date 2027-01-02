import { nowInSeconds } from '@/lib/dates'
import { capturePost, runDraftDevice } from '@/server/device-publisher'
import { capturePostSchema, type CapturePostInput } from '@/schemas/post-capture'
import { type SaveOwnerDraftMediaInput, saveOwnerDraftMediaSchema } from '@/schemas/review'
import { saveDraftMedia } from '@/server/draft-media'
import {
  type CreatorWritingProfile, type EditorialAnalysis, type EditorialDraft, type EditorialVisualAnalysis,
  NEUTRAL_WRITING_PROFILE, analyzeEditorialBookmark, hasUsableMaterial,
} from '@/lib/editorial'
import type { Platform } from '@/lib/platform'
import { inTransaction } from '@/server/db'
import { pinDefaultIphone } from '@/server/devices'
import { analyzeEditorialImageVisual } from '@/server/editorial-vision'
import { readEditorialImage, readEditorialImageMeta, removeMedia, saveEditorialImage, savePhoto } from '@/server/media'
import { type Result, failure, success } from '@/lib/result'
import {
  deleteAccount, deleteDevice, deletePersona, deletePhoto, deleteWarmup, findAccountOwner, getAccount, getDevice, getPersona,
  insertAccount, insertDevice, insertPersona, insertPhoto, insertWarmup, listDevices, listPhotos, renameDevice, setAccountDevice,
  setDeviceAccounts, setMainPhoto, setMarkedWarm, updatePersona, updateWarmup, updateWarmupRule,
  deleteCreatorWritingProfile, deleteEditorialBookmark, getCreatorWritingProfile, getEditorialBookmark,
  insertEditorialBookmark, upsertCreatorWritingProfile, applyDraftEvent, createDraft, updateDraft,
  generateDraftText, saveVoiceExample, deleteVoiceExample, listVoiceExamples,
} from '@/server/store'
import { type UpdateStatus, checkUpdate, startUpdate } from '@/server/update'
import { validate } from '@/server/validate'
import { type NewAccountInput, newAccountSchema } from '@/schemas/account'
import { type EditDeviceInput, type NewDeviceInput, editDeviceSchema, newDeviceSchema } from '@/schemas/device'
import {
  type DraftEditorialInput, type SaveEditorialBookmarkInput, type WritingProfileInput,
  analyzeEditorialSchema, draftEditorialSchema, saveEditorialBookmarkSchema, writingProfilePersonaSchema, writingProfileSchema,
} from '@/schemas/editorial'
import { idSchema } from '@/schemas/id'
import {
  type EditPersonaInput, type NewPersonaInput, type NewPhotosInput, editPersonaSchema, newPersonaSchema, newPhotosSchema,
} from '@/schemas/persona'
import { type SaveWarmupInput, type WarmupRuleInput, saveWarmupSchema, warmupRuleSchema } from '@/schemas/warmup'
import { type Draft, type DraftEvent, type DraftMedia, type DraftResult, draftFailure } from '@/lib/drafts'
import {
  type ApproveDraftInput, type CreateDraftInput, type DraftCommandInput, type EditDraftInput, type ResolveDraftInput,
  approveDraftSchema, createDraftSchema, draftCommandSchema, editDraftSchema, resolveDraftSchema,
} from '@/schemas/drafts'

import { type GenerateDraftInput, type VoiceExampleInput, generateDraftSchema, voiceExampleSchema, deleteVoiceExampleSchema } from '@/schemas/voice'

export const generateDraftAction = async (input: GenerateDraftInput) => {
  const fields = validate(generateDraftSchema, input)
  return fields.ok ? generateDraftText([fields.value.personaId], fields.value.personaId, fields.value.request) : fields
}

export const saveVoiceExampleAction = async (input: VoiceExampleInput) => {
  const fields = validate(voiceExampleSchema, input)
  return fields.ok ? saveVoiceExample([fields.value.personaId], fields.value) : fields
}

export const deleteVoiceExampleAction = async (input: { personaId: number; id: number }) => {
  const fields = validate(deleteVoiceExampleSchema, input)
  return fields.ok ? deleteVoiceExample([fields.value.personaId], fields.value.personaId, fields.value.id) : fields
}

const PERSONA_GONE = 'Essa persona não existe mais.'
const PHOTO_GONE = 'Essa foto não existe mais.'
const DEVICE_GONE = 'Esse aparelho não existe mais.'

export const saveEditorialBookmarkAction = async (input: SaveEditorialBookmarkInput): Promise<Result<number>> => {
  const fields = validate(saveEditorialBookmarkSchema, input)
  if (!fields.ok) return fields
  const { image, ...bookmark } = fields.value
  const saved = image ? await saveEditorialImage(image) : success(null)
  if (!saved.ok) return saved

  try {
    return success(insertEditorialBookmark({ ...bookmark, imageFile: saved.value }))
  } catch (error) {
    if (saved.value) await removeMedia([saved.value])
    throw error
  }
}

export const createDraftAction = async (input: CreateDraftInput): Promise<DraftResult<Draft>> => {
  const fields = validate(createDraftSchema, input)
  if (!fields.ok) return draftFailure('validation', fields.error)
  return createDraft([fields.value.personaId], fields.value, { role: 'owner' })
}

export const editDraftAction = async (input: EditDraftInput): Promise<DraftResult<Draft>> => {
  const fields = validate(editDraftSchema, input)
  if (!fields.ok) return draftFailure('validation', fields.error)
  return updateDraft([fields.value.personaId], fields.value, { role: 'owner' })
}

export const saveOwnerDraftMediaAction = async (input: SaveOwnerDraftMediaInput): Promise<DraftResult<DraftMedia>> => {
  const fields = validate(saveOwnerDraftMediaSchema, input)
  if (!fields.ok) return draftFailure('validation', fields.error)
  const { personaId, file } = fields.value
  if (!getPersona(personaId)) return draftFailure('not_found', 'Persona não encontrada.')
  const result = await saveDraftMedia(personaId, new Uint8Array(await file.arrayBuffer()), file.type)
  return result.ok ? success({ id: result.value.id, type: result.value.type }) : result
}

const ownerDraftEvent = (input: DraftCommandInput, event: DraftEvent): DraftResult<Draft> => {
  const fields = validate(draftCommandSchema, input)
  if (!fields.ok) return draftFailure('validation', fields.error)
  const { personaId, draftId, revision, note } = fields.value
  return applyDraftEvent([personaId], draftId, revision, event, { role: 'owner' }, note)
}

export const submitDraftAction = async (input: DraftCommandInput): Promise<DraftResult<Draft>> => ownerDraftEvent(input, 'submit')
export const approveDraftAction = async (input: ApproveDraftInput): Promise<DraftResult<Draft>> => {
  const fields = validate(approveDraftSchema, input)
  if (!fields.ok) return draftFailure('validation', fields.error)
  const { personaId, draftId, revision, note, scheduledAt } = fields.value
  return applyDraftEvent([personaId], draftId, revision, 'approve', { role: 'owner' }, note, { scheduledAt })
}
export const withdrawDraftApprovalAction = async (input: DraftCommandInput): Promise<DraftResult<Draft>> => ownerDraftEvent(input, 'withdraw_approval')
export const rejectDraftAction = async (input: DraftCommandInput): Promise<DraftResult<Draft>> => ownerDraftEvent(input, 'reject')
export const requestDraftChangesAction = async (input: DraftCommandInput): Promise<DraftResult<Draft>> => ownerDraftEvent(input, 'request_changes')
export const markDraftPostedAction = async (input: DraftCommandInput): Promise<DraftResult<Draft>> => ownerDraftEvent(input, 'mark_posted')

export const requeueDraftAction = async (input: DraftCommandInput): Promise<DraftResult<Draft>> => ownerDraftEvent(input, 'requeue')
export const resolveDraftPublishedAction = async (input: ResolveDraftInput): Promise<DraftResult<Draft>> => {
  const fields = validate(resolveDraftSchema, input)
  if (!fields.ok) return draftFailure('validation', fields.error)
  const { personaId, draftId, revision, note, platformUrl } = fields.value
  return applyDraftEvent([personaId], draftId, revision, 'resolve_published', { role: 'owner' }, note, { platformUrl })
}

export const dryRunDraftAction = async (input: DraftCommandInput) => {
  const fields = validate(draftCommandSchema, input)
  if (!fields.ok) return draftFailure('validation', fields.error)
  const { personaId, draftId, revision } = fields.value
  return runDraftDevice(personaId, draftId, revision, 'dry-run')
}
export const capturePostAction = async (input: CapturePostInput) => {
  const fields = validate(capturePostSchema, input)
  if (!fields.ok) return draftFailure('validation', fields.error)
  return capturePost(fields.value.personaId, fields.value.accountId, fields.value.url)
}

export const deleteEditorialBookmarkAction = async (id: number): Promise<Result<null>> => {
  const parsed = validate(idSchema, id)
  if (!parsed.ok) return failure('Selecione uma referência salva para excluir.')
  await removeMedia(deleteEditorialBookmark(parsed.value))
  return success(null)
}

export const analyzeEditorialBookmarkAction = async (bookmarkId: number): Promise<Result<EditorialAnalysis>> => {
  const fields = validate(analyzeEditorialSchema, { bookmarkId })
  const bookmark = fields.ok ? getEditorialBookmark(fields.value.bookmarkId) : null
  if (!bookmark) return failure('Selecione uma referência salva para analisar.')
  return success(analyzeEditorialBookmark(bookmark, await readEditorialImageMeta(bookmark.imageFile)))
}

export const analyzeEditorialImageAction = async (bookmarkId: number): Promise<Result<EditorialVisualAnalysis>> => {
  const fields = validate(analyzeEditorialSchema, { bookmarkId })
  const bookmark = fields.ok ? getEditorialBookmark(fields.value.bookmarkId) : null
  if (!bookmark) return failure('Selecione uma referência salva para analisar a imagem.')
  if (!bookmark.imageFile) return failure('Envie uma imagem manualmente nesta referência antes de pedir a análise visual.')
  return await analyzeEditorialImageVisual(bookmark.id, bookmark.imageFile)
}

export const draftEditorialBookmarkAction = async (input: DraftEditorialInput): Promise<Result<EditorialDraft>> => {
  const missingBookmark = 'Selecione uma referência salva para gerar um rascunho.'
  const missingCreator = 'Selecione uma criadora para gerar o rascunho.'
  const fields = validate(draftEditorialSchema, input)
  if (!fields.ok) {
    if (fields.field === 'angle') return fields
    return failure(fields.field === 'personaId' ? missingCreator : missingBookmark)
  }

  const { bookmarkId, personaId, angle } = fields.value
  const bookmark = getEditorialBookmark(bookmarkId)
  if (!bookmark) return failure(missingBookmark)
  const creator = getCreatorWritingProfile(personaId)
  if (!creator) return failure(missingCreator)
  if (!hasUsableMaterial(bookmark)) {
    return failure('Adicione uma legenda ou envie uma imagem manualmente para gerar um rascunho.')
  }

  const imageMeta = await readEditorialImageMeta(bookmark.imageFile).catch(() => null)
  let images: string[] | undefined
  if (bookmark.imageFile && !bookmark.caption.trim() && !bookmark.imageNotes.trim()) {
    const image = await readEditorialImage(bookmark.imageFile).catch(() => null)
    if (!image) return failure('A imagem salva não pôde ser lida para gerar um rascunho.')
    images = [image.bytes.toString('base64')]
  }
  const result = await generateDraftText([personaId], personaId, {
    kind: 'photo',
    context: {
      brief: [bookmark.caption, angle].filter(Boolean).join('\n') || undefined,
      mediaNotes: JSON.stringify({ imageNotes: bookmark.imageNotes, imageMeta }),
    },
  }, images)
  return result.ok ? success({
    ...result.value, bookmarkId, personaName: creator.personaName,
    groundedIn: analyzeEditorialBookmark(bookmark, imageMeta).cues,
  }) : result
}

const CREATOR_GONE = 'Essa criadora não existe mais.'
const INVALID_CREATOR = 'Selecione uma criadora válida.'

export const saveWritingProfileAction = async (input: WritingProfileInput): Promise<Result<CreatorWritingProfile>> => {
  const fields = validate(writingProfileSchema, input)
  if (!fields.ok) return fields.field === 'personaId' ? failure(INVALID_CREATOR, 'personaId') : fields
  const { personaId, ...profile } = fields.value
  if (!getPersona(personaId)) return failure(CREATOR_GONE)
  upsertCreatorWritingProfile(personaId, profile)
  return success(getCreatorWritingProfile(personaId)!)
}

export const resetWritingProfileAction = async (personaId: number): Promise<Result<CreatorWritingProfile>> => {
  const fields = validate(writingProfilePersonaSchema, { personaId })
  if (!fields.ok) return failure(INVALID_CREATOR)
  if (!getPersona(fields.value.personaId)) return failure(CREATOR_GONE)
  upsertCreatorWritingProfile(fields.value.personaId, NEUTRAL_WRITING_PROFILE)
  return success(getCreatorWritingProfile(fields.value.personaId)!)
}

export const deleteWritingProfileAction = async (personaId: number): Promise<Result<null>> => {
  const fields = validate(writingProfilePersonaSchema, { personaId })
  if (!fields.ok) return failure(INVALID_CREATOR)
  if (!getPersona(fields.value.personaId)) return failure(CREATOR_GONE)
  deleteCreatorWritingProfile(fields.value.personaId)
  return success(null)
}

/** Salva todas as fotos ou nenhuma. */
const savePhotos = async (photos: File[]): Promise<Result<string[]>> => {
  const results = await Promise.all(photos.map(savePhoto))
  const files = results.flatMap((result) => (result.ok ? [result.value] : []))
  const failed = results.find((result) => !result.ok)
  if (!failed) return success(files)
  await removeMedia(files)
  return failure(failed.error, 'photos')
}

/** Cada combinação de rede e @ pertence a uma persona só. */
const checkHandleIsFree = (handle: string, platform: Platform, field = 'handle'): Result<string> => {
  const owner = findAccountOwner(handle, platform)
  return owner ? failure(`@${handle} já está ligada a ${owner}.`, field) : success(handle)
}

export const createPersonaAction = async (input: NewPersonaInput): Promise<Result<number>> => {
  const fields = validate(newPersonaSchema, input)
  if (!fields.ok) return fields
  const { name, about, handle, instagramHandle } = fields.value
  if (handle) {
    const free = checkHandleIsFree(handle, 'tiktok')
    if (!free.ok) return free
  }
  if (instagramHandle) {
    const free = checkHandleIsFree(instagramHandle, 'instagram', 'instagramHandle')
    if (!free.ok) return free
  }

  const photos = await savePhotos(fields.value.photos)
  if (!photos.ok) return photos

  try {
    const personaId = inTransaction(() => {
      const id = insertPersona(name, about)
      for (const file of photos.value) insertPhoto(id, file)
      if (handle) insertAccount(id, handle, 'tiktok')
      if (instagramHandle) insertAccount(id, instagramHandle, 'instagram')
      return id
    })
    return success(personaId)
  } catch (error) {
    await removeMedia(photos.value)
    throw error
  }
}

export const updatePersonaAction = async (input: EditPersonaInput): Promise<Result<null>> => {
  const fields = validate(editPersonaSchema, input)
  if (!fields.ok) return fields
  const { id, name, about, status } = fields.value
  if (!getPersona(id)) return failure(PERSONA_GONE)
  updatePersona(id, name, about, status)
  return success(null)
}

export const deletePersonaAction = async (id: number): Promise<Result<null>> => {
  await removeMedia(deletePersona(idSchema.parse(id)))
  return success(null)
}

export const addAccountAction = async (input: NewAccountInput): Promise<Result<null>> => {
  const fields = validate(newAccountSchema, input)
  if (!fields.ok) return fields
  const { personaId, handle, platform, deviceId } = fields.value
  if (!getPersona(personaId)) return failure(PERSONA_GONE)
  const free = checkHandleIsFree(handle, platform)
  if (!free.ok) return free
  if (deviceId && !getDevice(deviceId)) return failure(DEVICE_GONE, 'deviceId')
  insertAccount(personaId, handle, platform, deviceId)
  return success(null)
}

export const setAccountDeviceAction = async (accountId: number, deviceId: number): Promise<Result<null>> => {
  if (!getAccount(idSchema.parse(accountId))) return failure('Essa conta não existe mais.')
  if (!getDevice(idSchema.parse(deviceId))) return failure(DEVICE_GONE)
  setAccountDevice(accountId, deviceId)
  return success(null)
}

export const addDeviceAction = async (input: NewDeviceInput): Promise<Result<null>> => {
  const fields = validate(newDeviceSchema, input)
  if (!fields.ok) return fields
  const { accountIds, ...device } = fields.value
  if (listDevices().some(({ serial }) => serial === device.serial)) return failure('Esse aparelho já está cadastrado.')
  if (device.system === 'ios') await pinDefaultIphone(device.serial)
  inTransaction(() => setDeviceAccounts(insertDevice(device), accountIds))
  return success(null)
}

export const updateDeviceAction = async (input: EditDeviceInput): Promise<Result<null>> => {
  const fields = validate(editDeviceSchema, input)
  if (!fields.ok) return fields
  const { id, name, accountIds } = fields.value
  if (!getDevice(id)) return failure(DEVICE_GONE)
  inTransaction(() => {
    renameDevice(id, name)
    setDeviceAccounts(id, accountIds)
  })
  return success(null)
}

export const deleteDeviceAction = async (id: number): Promise<Result<null>> => {
  deleteDevice(idSchema.parse(id))
  return success(null)
}

export const deleteAccountAction = async (id: number): Promise<Result<null>> => {
  await removeMedia(deleteAccount(idSchema.parse(id)))
  return success(null)
}

export const addPhotosAction = async (input: NewPhotosInput): Promise<Result<null>> => {
  const fields = validate(newPhotosSchema, input)
  if (!fields.ok) return fields
  const { personaId } = fields.value
  if (!getPersona(personaId)) return failure(PERSONA_GONE)
  const photos = await savePhotos(fields.value.photos)
  if (!photos.ok) return photos
  for (const file of photos.value) insertPhoto(personaId, file)
  return success(null)
}

export const setMainPhotoAction = async (id: number): Promise<Result<null>> => {
  const photo = listPhotos().find((candidate) => candidate.id === id)
  if (!photo) return failure(PHOTO_GONE)
  setMainPhoto(photo)
  return success(null)
}

export const deletePhotoAction = async (id: number): Promise<Result<null>> => {
  const photo = listPhotos().find((candidate) => candidate.id === id)
  if (!photo) return failure(PHOTO_GONE)
  deletePhoto(photo)
  await removeMedia([photo.file])
  return success(null)
}

export const saveWarmupAction = async (input: SaveWarmupInput): Promise<Result<null>> => {
  const fields = validate(saveWarmupSchema, input)
  if (!fields.ok) return fields
  const { accountId, sessionId, ...entry } = fields.value
  if (!getAccount(accountId)) return failure('Essa conta não existe mais.')
  const saved = sessionId === null ? insertWarmup(accountId, entry) : updateWarmup(sessionId, entry)
  if (!saved) return failure('Esta conta já tem um aquecimento nesse horário.', 'startedAt')
  return success(null)
}

export const deleteWarmupAction = async (id: number): Promise<Result<null>> => {
  deleteWarmup(idSchema.parse(id))
  return success(null)
}

export const markWarmAction = async (accountId: number, warm: boolean): Promise<Result<null>> => {
  setMarkedWarm(idSchema.parse(accountId), warm ? nowInSeconds() : null)
  return success(null)
}

export const updateWarmupRuleAction = async (input: WarmupRuleInput): Promise<Result<null>> => {
  const rule = validate(warmupRuleSchema, input)
  if (!rule.ok) return rule
  updateWarmupRule(rule.value)
  return success(null)
}

export const checkUpdateAction = async (force: boolean): Promise<Result<UpdateStatus>> => checkUpdate(force === true)

export const updatePanelAction = async (): Promise<Result<number>> => startUpdate()
