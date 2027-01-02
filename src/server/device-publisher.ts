import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { Device } from '@/lib/device'
import { draftFailure, type Draft, type DraftResult } from '@/lib/drafts'
import type { DryRunResult, PostCapture } from '@/lib/post-capture'
import { success } from '@/lib/result'
import { nowInSeconds } from '@/lib/dates'
import { resolveDraftMedia, saveDraftMedia } from '@/server/draft-media'
import { isAlive, withEditorialPhone } from '@/server/iphone-runner'
import { createInstagramDevice, type DeviceDraft, type InstagramDeviceFactory } from '@/server/instagram-device'
import { applyDraftEvent, getAccount, getDevice, getDraft, listDrafts, listLivePublisherPids, listPersonas, recordDraftDryRun, recordPublisherWorker, recoverPublishing, savePostCapture } from '@/server/store'
// @ts-expect-error Pure validation shared with the Node bridge.
import { instagramPostUrl } from '../../scripts/instagram.mjs'

export const livePublishingEnabled = () => process.env.SOCIAL_FARM_LIVE_PUBLISH === '1'
// shortcut: a dead publisher whose pid the system reused still reads as live, which only overstates publishing; record the process start time if that misleads owners.
export const publisherLive = (): boolean => listLivePublisherPids().some(isAlive)
const messages: Record<string, string> = {
  device_busy: 'O aparelho está em uma sessão ou fila. Aguarde o término.',
  device_lease_lost: 'A reserva do aparelho foi encerrada. Confira o Instagram.',
  signature_mismatch: 'A tela mudou. O ensaio parou antes de Compartilhar.',
  ai_label_unavailable: 'O controle do rótulo de IA não foi localizado. Nada foi compartilhado.',
  ai_label_not_enabled: 'O rótulo de IA não foi confirmado como ativo. Nada foi compartilhado.',
  caption_mismatch: 'A legenda lida no aparelho não confere com a aprovada.',
  story_caption_commit_unavailable: 'O Instagram não ofereceu um controle para confirmar a legenda do Story. Nada foi compartilhado.',
  stale_approval: 'A aprovação mudou ou foi retirada. Nada foi compartilhado.',
  gallery_identity_mismatch: 'A galeria não corresponde às mídias importadas.',
  gallery_order_mismatch: 'A ordem das mídias selecionadas não confere.',
  account_mismatch: 'A conta aberta no Instagram não é a conta aprovada.',
  post_text_unavailable: 'O texto do post não pôde ser lido. Nenhum comentário foi enviado.',
  live_disabled: 'A publicação ao vivo está desligada.',
}
export const sanitisePublisherError = (error: unknown): string =>
  messages[error instanceof Error ? error.message : ''] ?? 'O aparelho não confirmou a operação. Confira o Instagram antes de tentar novamente.'
const isDeviceDraft = (draft: Draft): draft is DeviceDraft => ['photo', 'carousel', 'reel', 'story'].includes(draft.kind)
export const targetFor = (personaId: number, accountId: number | null): { device: Device; handle: string } | null => {
  const account = accountId === null ? null : getAccount(accountId)
  const device = account?.deviceId == null ? null : getDevice(account.deviceId)
  return account?.personaId === personaId && account.platform === 'instagram' && device?.system === 'android' && device.serial
    ? { device, handle: account.handle } : null
}
const screenshotMedia = async (personaId: number, file: string): Promise<string> => {
  const result = await saveDraftMedia(personaId, await readFile(file), 'image/png')
  if (!result.ok) throw Error('evidence_failed')
  return result.value.id
}

export const runDraftDevice = async (
  personaId: number, id: number, revision: number, mode: 'dry-run' | 'live',
  factory: InstagramDeviceFactory = createInstagramDevice,
): Promise<DraftResult<Draft | DryRunResult>> => {
  if (mode === 'live' && !livePublishingEnabled()) return draftFailure('forbidden', messages.live_disabled!)
  const selected = getDraft([personaId], id)
  if (!selected) return draftFailure('not_found', 'Rascunho não encontrado.')
  if (selected.revision !== revision || selected.status !== 'queued' || selected.approvedRevision === null || !isDeviceDraft(selected))
    return draftFailure('conflict', messages.stale_approval!)
  const target = targetFor(personaId, selected.accountId)
  if (!target) return draftFailure('validation', 'Selecione o Android da conta do Instagram.')
  try {
    return await withEditorialPhone(async (assertHeld) => {
      let draft = getDraft([personaId], id)!
      const current = () => {
        assertHeld()
        const latest = getDraft([personaId], id)
        const account = targetFor(personaId, selected.accountId)
        if (!latest || latest.revision !== draft.revision || latest.status !== draft.status
          || latest.approvedRevision !== selected.approvedRevision || latest.accountId !== selected.accountId
          || JSON.stringify(latest.payload) !== JSON.stringify(selected.payload)
          || account?.device.id !== target.device.id || account.device.serial !== target.device.serial || account.handle !== target.handle) throw Error('stale_approval')
      }
      current()
      if (draft.revision !== revision || draft.status !== 'queued') throw Error('stale_approval')
      if (mode === 'live') {
        if (!livePublishingEnabled()) throw Error('live_disabled')
        const claim = applyDraftEvent([personaId], id, draft.revision, 'claim', { role: 'system' }, undefined,
          { deviceId: target.device.id, attemptId: randomUUID() })
        if (!claim.ok) return claim
        draft = claim.value
      }
      let shared = false
      let phone: Awaited<ReturnType<InstagramDeviceFactory>> | undefined
      const result: Omit<DryRunResult, 'id' | 'draftId' | 'revision' | 'createdAt'> = {
        captionReadback: null, aiLabel: null, stopScreen: null, screenshot: null, stopReason: null,
        cleanup: { discarded: false, mediaDeleted: false, closed: false },
      }
      try {
        phone = await factory(target.device, current, assertHeld)
        const files = selected.payload.media.map(({ id, type }) => {
          const file = resolveDraftMedia(personaId, id, type)
          if (!file) throw Error('media_unavailable')
          return file
        })
        const imported = await phone.importMedia(files)
        current()
        const receipt = await phone.compose(selected, target.handle, imported)
        result.captionReadback = receipt.captionReadback
        result.aiLabel = { offered: receipt.aiLabel.offered, checked: receipt.aiLabel.checked }
        result.stopScreen = receipt.stopScreen
        result.screenshot = await screenshotMedia(personaId, receipt.screenshot)
        if (receipt.aiLabel.screenshot) result.aiLabel.screenshot = await screenshotMedia(personaId, receipt.aiLabel.screenshot)
        if (receipt.captionReadback !== selected.payload.caption) throw Error('caption_mismatch')
        if (!receipt.aiLabel.offered || !receipt.aiLabel.checked) throw Error('ai_label_not_enabled')
        current()
        if (mode === 'live') {
          await phone.share(selected.kind, () => {
            current()
            if (!livePublishingEnabled()) throw Error('live_disabled')
            const marked = applyDraftEvent([personaId], id, draft.revision, 'share', { role: 'system' }, undefined, { attemptId: draft.attemptId! })
            if (!marked.ok) throw Error('stale_approval')
            draft = marked.value
            shared = true
          })
          const readback = await phone.inspectNewest(selected, target.handle)
          current()
          const confirmed = readback.confirmed && readback.handle?.replace(/^@/, '') === target.handle.replace(/^@/, '')
            && readback.caption === selected.payload.caption && readback.mediaCount === selected.payload.media.length
            && readback.aiLabel === true && instagramPostUrl(readback.url)
          const finished = applyDraftEvent([personaId], id, draft.revision, confirmed ? 'published' : 'needs_check', { role: 'system' },
            confirmed ? undefined : 'O Instagram não confirmou a publicação, a legenda, as mídias e o rótulo de IA. Confira antes de tentar novamente.',
            { attemptId: draft.attemptId!, ...(confirmed ? { platformUrl: instagramPostUrl(readback.url) } : {}) })
          if (!finished.ok) throw Error('stale_approval')
          draft = finished.value
        }
      } catch (error) {
        result.stopReason = sanitisePublisherError(error)
        if (phone?.evidence) {
          try {
            const evidence = await phone.evidence()
            result.stopScreen = evidence.stopScreen ?? result.stopScreen
            result.captionReadback = evidence.captionReadback ?? result.captionReadback
            result.aiLabel = evidence.aiLabel ?? result.aiLabel
            if (evidence.screenshot) result.screenshot = await screenshotMedia(personaId, evidence.screenshot)
          } catch { /* Keep the original stop reason when the device cannot provide evidence. */ }
        }
        if (mode === 'live') {
          const latest = getDraft([personaId], id)
          if (latest?.status === 'publishing' && latest.attemptId === draft.attemptId) {
            const failed = applyDraftEvent([personaId], id, latest.revision, shared || latest.shareTappedAt !== null ? 'needs_check' : 'fail',
              { role: 'system' }, result.stopReason, { attemptId: latest.attemptId! })
            if (failed.ok) draft = failed.value
          }
        }
      } finally {
        if (phone) {
          if (!shared) {
            try { result.cleanup.discarded = (await phone.discard()).discarded } catch (error) { result.stopReason ??= sanitisePublisherError(error) }
          }
          try { await phone.cleanup(); result.cleanup.mediaDeleted = true } catch (error) { result.stopReason ??= sanitisePublisherError(error) }
          try { await phone.close(); result.cleanup.closed = true } catch (error) { result.stopReason ??= sanitisePublisherError(error) }
        }
      }
      if (mode === 'dry-run') {
        const saved = recordDraftDryRun([personaId], id, revision, result)
        return saved ? success(saved) : draftFailure('not_found', 'Rascunho não encontrado.')
      }
      return success(draft)
    })
  } catch (error) { return draftFailure('conflict', sanitisePublisherError(error)) }
}

export const capturePost = async (
  personaId: number, accountId: number, url: string, factory: InstagramDeviceFactory = createInstagramDevice,
): Promise<DraftResult<PostCapture>> => {
  const normalized = instagramPostUrl(url)
  if (!normalized) return draftFailure('validation', 'Informe o URL HTTPS de um post do Instagram.')
  const target = targetFor(personaId, accountId)
  if (!target) return draftFailure('not_found', 'Conta não encontrada.')
  try {
    return await withEditorialPhone(async (assertHeld) => {
      const phone = await factory(target.device, assertHeld, assertHeld)
      try {
        const post = await phone.capture(normalized)
        const screenshot = await screenshotMedia(personaId, post.screenshot)
        return success(savePostCapture({ personaId, accountId, url: normalized, caption: post.caption, comments: post.comments, screenshot }))
      } finally { await phone.close() }
    })
  } catch (error) { return draftFailure('conflict', sanitisePublisherError(error)) }
}

const allPersonaIds = () => listPersonas().map(({ id }) => id)

// Claims happen only while the phone is reserved, so whoever holds the reservation knows every publishing claim is abandoned.
export const recoverAbandonedClaims = async (now = nowInSeconds()): Promise<number[]> =>
  listDrafts(allPersonaIds(), { statuses: ['publishing'] }).length ? withEditorialPhone(async () => recoverPublishing(now)) : []

export const publishNextDraft = async (factory: InstagramDeviceFactory = createInstagramDevice) => {
  // The review banner reads this record, so the worker never publishes under a switch the panel cannot see.
  recordPublisherWorker(process.pid, livePublishingEnabled())
  if (!livePublishingEnabled()) return null
  // Oldest approval first. A draft without an Android target waits, flagged on the review page, without blocking the rest.
  const draft = listDrafts(allPersonaIds(), { statuses: ['queued'], kinds: ['photo', 'carousel', 'reel', 'story'] }).reverse()
    .find((draft) => (draft.scheduledAt === null || draft.scheduledAt <= nowInSeconds()) && targetFor(draft.personaId, draft.accountId))
  return draft ? runDraftDevice(draft.personaId, draft.id, draft.revision, 'live', factory) : null
}
