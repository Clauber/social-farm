import { encodeArguments } from '@/lib/action-body'
import type * as serverActions from '@/server/actions'

type ServerActions = typeof serverActions

/** Chama, com a mesma assinatura, a função de mesmo nome em `src/server/actions.ts`. */
const remote = <Name extends keyof ServerActions>(name: Name): ServerActions[Name] => {
  const send = async (...args: unknown[]): Promise<unknown> => {
    const response = await fetch(`/api/acoes/${name}`, { method: 'POST', body: encodeArguments(args) })
    if (!response.ok) throw new Error(`A ação ${name} falhou com HTTP ${response.status}`)
    return response.json()
  }
  return send as ServerActions[Name]
}

export const generateDraftAction = remote('generateDraftAction')
export const saveVoiceExampleAction = remote('saveVoiceExampleAction')
export const deleteVoiceExampleAction = remote('deleteVoiceExampleAction')

export const createPersonaAction = remote('createPersonaAction')
export const updatePersonaAction = remote('updatePersonaAction')
export const deletePersonaAction = remote('deletePersonaAction')
export const addAccountAction = remote('addAccountAction')
export const deleteAccountAction = remote('deleteAccountAction')
export const setAccountDeviceAction = remote('setAccountDeviceAction')
export const addDeviceAction = remote('addDeviceAction')
export const updateDeviceAction = remote('updateDeviceAction')
export const deleteDeviceAction = remote('deleteDeviceAction')
export const addPhotosAction = remote('addPhotosAction')
export const setMainPhotoAction = remote('setMainPhotoAction')
export const deletePhotoAction = remote('deletePhotoAction')
export const saveWarmupAction = remote('saveWarmupAction')
export const deleteWarmupAction = remote('deleteWarmupAction')
export const markWarmAction = remote('markWarmAction')
export const updateWarmupRuleAction = remote('updateWarmupRuleAction')
export const checkUpdateAction = remote('checkUpdateAction')
export const updatePanelAction = remote('updatePanelAction')
export const saveEditorialBookmarkAction = remote('saveEditorialBookmarkAction')
export const deleteEditorialBookmarkAction = remote('deleteEditorialBookmarkAction')
export const analyzeEditorialBookmarkAction = remote('analyzeEditorialBookmarkAction')
export const analyzeEditorialImageAction = remote('analyzeEditorialImageAction')
export const draftEditorialBookmarkAction = remote('draftEditorialBookmarkAction')
export const saveWritingProfileAction = remote('saveWritingProfileAction')
export const resetWritingProfileAction = remote('resetWritingProfileAction')
export const deleteWritingProfileAction = remote('deleteWritingProfileAction')

export const createDraftAction = remote('createDraftAction')
export const saveOwnerDraftMediaAction = remote('saveOwnerDraftMediaAction')
export const editDraftAction = remote('editDraftAction')
export const submitDraftAction = remote('submitDraftAction')
export const approveDraftAction = remote('approveDraftAction')
export const withdrawDraftApprovalAction = remote('withdrawDraftApprovalAction')
export const rejectDraftAction = remote('rejectDraftAction')
export const requestDraftChangesAction = remote('requestDraftChangesAction')
export const markDraftPostedAction = remote('markDraftPostedAction')
export const requeueDraftAction = remote('requeueDraftAction')
export const resolveDraftPublishedAction = remote('resolveDraftPublishedAction')
export const dryRunDraftAction = remote('dryRunDraftAction')
export const capturePostAction = remote('capturePostAction')
