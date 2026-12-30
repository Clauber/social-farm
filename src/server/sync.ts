import { mapWithLimit } from '@/server/concurrency'
import { toDay } from '@/lib/dates'
import { downloadAvatar, downloadImage, removeMedia } from '@/server/media'
import { type Result, failure, success } from '@/lib/result'
import { countVideos, getAccount, listVideosWithCover, saveProfile, saveSyncFailure, saveVideos } from '@/server/store'
import { type TikTokVideo, fetchProfile, fetchVideos } from '@/server/tiktok'
import type { Account } from '@/lib/types'

const ACCOUNT_CONCURRENCY = 2
const HISTORY_LIMIT = 150
const RECENT_LIMIT = 60
const COMPLETE_ENOUGH = 0.9
const COVER_CONCURRENCY = 8

const downloadCovers = async (accountId: number, videos: TikTokVideo[]): Promise<Map<string, string>> => {
  const known = listVideosWithCover(accountId)
  const covers = new Map<string, string>()
  await mapWithLimit(
    videos.filter(({ id }) => !known.has(id)),
    COVER_CONCURRENCY,
    async ({ id, coverUrl }) => {
      const file = coverUrl ? await downloadImage(coverUrl, `capa-${id}`) : null
      if (file) covers.set(id, file)
    },
  )
  return covers
}

/** A primeira leitura traz o histórico; as seguintes só os recentes, para o TikTok não limitar o acesso. */
export const chooseLimit = (stored: number, published: number): number =>
  stored >= Math.min(published, HISTORY_LIMIT) * COMPLETE_ENOUGH ? RECENT_LIMIT : HISTORY_LIMIT

const readAccount = async (account: Account): Promise<Result<null>> => {
  const profile = await fetchProfile(account.handle)
  if (!profile.ok) return profile

  const day = toDay(new Date())
  const avatarFile = await downloadAvatar(profile.value.avatarUrl, account.id)
  saveProfile(account.id, profile.value, avatarFile, day)
  if (avatarFile && account.avatarFile && account.avatarFile !== avatarFile) await removeMedia([account.avatarFile])

  if (profile.value.isPrivate) return failure('A conta está privada. Deixe pública no TikTok para ler os vídeos.')

  const limit = chooseLimit(countVideos(account.id), profile.value.videoCount)
  const videos = profile.value.videoCount === 0 ? success([]) : await fetchVideos(profile.value.secUid, limit)
  if (!videos.ok) return videos

  saveVideos(account.id, videos.value, await downloadCovers(account.id, videos.value), day)
  return success(null)
}

const syncAccount = async (accountId: number): Promise<void> => {
  const account = getAccount(accountId)
  if (account?.platform !== 'tiktok') return
  try {
    const result = await readAccount(account)
    if (!result.ok) saveSyncFailure(accountId, result.error)
  } catch (error) {
    console.error(`Falha ao atualizar @${account.handle}`, error)
    saveSyncFailure(accountId, 'A atualização falhou por um erro interno. Veja o terminal do painel.')
  }
}

const globalStore = globalThis as typeof globalThis & { ugcSyncs?: Map<number, Promise<void>> }
const running = (globalStore.ugcSyncs ??= new Map())

/** Duas abas abertas pedem a mesma conta ao mesmo tempo; a segunda espera a primeira. */
const syncOnce = (accountId: number): Promise<void> => {
  const current = running.get(accountId)
  if (current) return current
  const next = syncAccount(accountId).finally(() => running.delete(accountId))
  running.set(accountId, next)
  return next
}

export const syncAccounts = async (accountIds: number[]): Promise<void> => {
  await mapWithLimit([...new Set(accountIds)], ACCOUNT_CONCURRENCY, syncOnce)
}
