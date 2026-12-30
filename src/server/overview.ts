import { nowInSeconds } from '@/lib/dates'
import { type Summary, followerGrowth, periodStart, postedSince, summarize } from '@/lib/metrics'
import { listAccounts, listFollowerSnapshots, listPersonas, listPhotos, listVideos } from '@/server/store'
import type { Account, FollowerSnapshot, Persona, Photo, Video } from '@/lib/types'

const STALE_AFTER_SECONDS = 6 * 60 * 60

export interface PersonaOverview {
  persona: Persona
  photos: Photo[]
  accounts: Account[]
  snapshots: FollowerSnapshot[]
  videos: Video[]
  periodVideos: Video[]
  summary: Summary
  followers: number | null
  growth: number | null
  lastPostedAt: number | null
  portrait: string | null
}

const sumFollowers = (accounts: Account[]): number | null => {
  const known = accounts.flatMap(({ followers }) => (followers === null ? [] : [followers]))
  return known.length === 0 ? null : known.reduce((total, followers) => total + followers, 0)
}

export const listOverviews = (days: number | null): PersonaOverview[] => {
  const start = periodStart(days)
  const photos = Map.groupBy(listPhotos(), ({ personaId }) => personaId)
  const accounts = Map.groupBy(listAccounts(), ({ personaId }) => personaId)
  const videos = Map.groupBy(listVideos(), ({ accountId }) => accountId)
  const snapshots = Map.groupBy(listFollowerSnapshots(), ({ accountId }) => accountId)

  return listPersonas().map((persona) => {
    const ownPhotos = photos.get(persona.id) ?? []
    const ownAccounts = accounts.get(persona.id) ?? []
    const ownSnapshots = ownAccounts.flatMap(({ id }) => snapshots.get(id) ?? [])
    const ownVideos = ownAccounts
      .flatMap(({ id }) => videos.get(id) ?? [])
      .toSorted((a, b) => b.postedAt - a.postedAt)
    const periodVideos = postedSince(ownVideos, start)
    return {
      persona,
      photos: ownPhotos,
      accounts: ownAccounts,
      snapshots: ownSnapshots,
      videos: ownVideos,
      periodVideos,
      summary: summarize(periodVideos),
      followers: sumFollowers(ownAccounts),
      growth: followerGrowth(ownSnapshots, start),
      lastPostedAt: ownVideos[0]?.postedAt ?? null,
      portrait: ownPhotos[0]?.file ?? ownAccounts.find(({ avatarFile }) => avatarFile)?.avatarFile ?? null,
    }
  })
}

/** Contas de personas ativas que não foram lidas nas últimas horas. */
export const listStaleAccountIds = (): number[] => {
  const limit = nowInSeconds() - STALE_AFTER_SECONDS
  const active = new Set(listPersonas().filter(({ status }) => status === 'active').map(({ id }) => id))
  return listAccounts()
    .filter(({ platform, personaId, lastAttemptAt }) =>
      platform === 'tiktok' && active.has(personaId) && (lastAttemptAt === null || lastAttemptAt < limit))
    .map(({ id }) => id)
}
