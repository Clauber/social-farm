import { getDb, inTransaction, readExistingDatabase } from '@/server/db'
import { nowInSeconds } from '@/lib/dates'
import type { Device } from '@/lib/device'
import type { DryRunResult, PostCapture } from '@/lib/post-capture'
import {
  type CreatorWritingProfile, type EditorialBookmark, type WritingProfile, NEUTRAL_WRITING_PROFILE, isNeutralWritingProfile,
} from '@/lib/editorial'
import type { Platform } from '@/lib/platform'
import type { TikTokProfile, TikTokVideo } from '@/server/tiktok'
import type {
  Account, FollowerSnapshot, Persona, PersonaStatus, Photo, Video, WarmupEntry, WarmupRule, WarmupSession,
} from '@/lib/types'
import {
  type Draft, type DraftActor, type DraftEvent, type DraftKind, type DraftResult, type DraftStatus,
  type VoiceExample, draftActorName, draftFailure, draftText, recoverDraft, transition, validateDraftContent,
} from '@/lib/drafts'
import { type Result, failure, success } from '@/lib/result'
import { type GeneratedDraftText, type PersonaVoiceExamples } from '@/lib/voice'
import { validateDraftMedia } from '@/server/draft-media'
import { draftPersonaWithModel } from '@/server/editorial-vision'
import { type VoiceExampleInput, draftRequestSchema, voiceExampleSchema, deleteVoiceExampleSchema } from '@/schemas/voice'
import { createDraftSchema, draftEventDetailsSchema, editDraftSchema } from '@/schemas/drafts'

const ACCOUNT_COLUMNS = `
  id, persona_id AS personaId, platform, handle, nickname, bio, avatar_file AS avatarFile, followers, likes,
  video_count AS videoCount, last_attempt_at AS lastAttemptAt, last_synced_at AS lastSyncedAt, last_error AS lastError,
  marked_warm_at AS markedWarmAt, device_id AS deviceId
`

const VIDEO_QUERY = `
  SELECT v.id, v.account_id AS accountId, a.handle, v.description, v.posted_at AS postedAt, v.duration,
    v.cover_file AS coverFile, v.views, v.likes, v.comments, v.shares, v.saves
  FROM videos v JOIN accounts a ON a.id = v.account_id
`

const all = <Row>(sql: string, ...params: (string | number)[]): Row[] =>
  getDb().prepare(sql).all(...params) as Row[]

const one = <Row>(sql: string, ...params: (string | number)[]): Row | null => all<Row>(sql, ...params)[0] ?? null

const EDITORIAL_COLUMNS = `
  id, reference_url AS referenceUrl, caption, image_file AS imageFile, image_notes AS imageNotes, created_at AS createdAt
`

export const listEditorialBookmarks = (): EditorialBookmark[] =>
  all<EditorialBookmark>(`SELECT ${EDITORIAL_COLUMNS} FROM editorial_bookmarks ORDER BY created_at DESC, id DESC`)

export const getEditorialBookmark = (id: number): EditorialBookmark | null =>
  readExistingDatabase((db) => {
    const table = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'editorial_bookmarks'").get()
    if (!table) return null
    const row = db.prepare(`SELECT ${EDITORIAL_COLUMNS} FROM editorial_bookmarks WHERE id = ?`).get(id)
    return (row as EditorialBookmark | undefined) ?? null
  })

export const insertEditorialBookmark = (
  { referenceUrl, caption, imageFile, imageNotes }: Omit<EditorialBookmark, 'id' | 'createdAt'>,
): number =>
  Number(getDb().prepare(
    'INSERT INTO editorial_bookmarks (reference_url, caption, image_file, image_notes, created_at) VALUES (?, ?, ?, ?, ?)',
  ).run(referenceUrl, caption, imageFile, imageNotes, nowInSeconds()).lastInsertRowid)

export const deleteEditorialBookmark = (id: number): string[] => {
  const removed = getDb().prepare('DELETE FROM editorial_bookmarks WHERE id = ? RETURNING image_file AS imageFile').get(id)
  return typeof removed?.imageFile === 'string' ? [removed.imageFile] : []
}

type CreatorProfileRow = Pick<CreatorWritingProfile, 'personaId' | 'personaName'> & (
  { updatedAt: null } | (Omit<WritingProfile, 'lowercaseI'> & { lowercaseI: number; updatedAt: number })
)

const CREATOR_COLUMNS = 'p.id AS personaId, p.name AS personaName'
const CREATOR_PROFILE_QUERY = `
  SELECT ${CREATOR_COLUMNS}, w.capitalization, w.lowercase_i AS lowercaseI, w.punctuation,
    w.sentence_length AS sentenceLength, w.vocabulary, w.emoji_use AS emojiUse, w.tone, w.examples,
    w.exclusions, w.language, w.updated_at AS updatedAt
  FROM personas p LEFT JOIN creator_writing_profiles w ON w.persona_id = p.id
`

const toCreatorWritingProfile = (row: CreatorProfileRow): CreatorWritingProfile => {
  const { personaId, personaName, updatedAt } = row
  if (row.updatedAt === null) {
    return { personaId, personaName, updatedAt, hasCustomProfile: false, isNeutralDefault: true, profile: { ...NEUTRAL_WRITING_PROFILE } }
  }

  const { capitalization, lowercaseI, punctuation, sentenceLength, vocabulary, emojiUse, tone, examples, exclusions } = row
  const profile: WritingProfile = { capitalization, lowercaseI: Boolean(lowercaseI), punctuation, sentenceLength, vocabulary, emojiUse, tone, examples, exclusions,
    ...(row.language === 'en' ? { language: row.language } : {}),
  }
  return { personaId, personaName, updatedAt, hasCustomProfile: true, isNeutralDefault: isNeutralWritingProfile(profile), profile }
}

export const listCreatorWritingProfiles = (): CreatorWritingProfile[] =>
  all<CreatorProfileRow>(CREATOR_PROFILE_QUERY + ' ORDER BY p.status, p.name COLLATE NOCASE').map(toCreatorWritingProfile)

export const getCreatorWritingProfile = (personaId: number): CreatorWritingProfile | null =>
  readExistingDatabase((db) => {
    const tables = db.prepare(
      "SELECT name FROM sqlite_schema WHERE type = 'table' AND name IN ('personas', 'creator_writing_profiles')",
    ).all().map(({ name }) => name)
    if (!tables.includes('personas')) return null

    const query = tables.includes('creator_writing_profiles')
      ? CREATOR_PROFILE_QUERY.replace('w.language', db.prepare("SELECT 1 FROM pragma_table_info('creator_writing_profiles') WHERE name = 'language'").get() ? 'w.language' : "'pt' AS language")
      : `SELECT ${CREATOR_COLUMNS}, NULL AS updatedAt FROM personas p`
    const row = db.prepare(query + ' WHERE p.id = ?').get(personaId) as CreatorProfileRow | undefined
    return row ? toCreatorWritingProfile(row) : null
  })

export const upsertCreatorWritingProfile = (personaId: number, profile: WritingProfile): void => inTransaction(() => {
  const previousExamples = getCreatorWritingProfile(personaId)?.profile.examples ?? ''
  const { capitalization, lowercaseI, punctuation, sentenceLength, vocabulary, emojiUse, tone, examples, exclusions, language = 'pt' } = profile
  getDb().prepare(`
    INSERT INTO creator_writing_profiles (
      persona_id, capitalization, lowercase_i, punctuation, sentence_length, vocabulary, emoji_use, tone, examples, exclusions, language, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(persona_id) DO UPDATE SET
      capitalization = excluded.capitalization, lowercase_i = excluded.lowercase_i, punctuation = excluded.punctuation,
      sentence_length = excluded.sentence_length, vocabulary = excluded.vocabulary, emoji_use = excluded.emoji_use,
      tone = excluded.tone, examples = excluded.examples, exclusions = excluded.exclusions, language = excluded.language,
      updated_at = MAX(creator_writing_profiles.updated_at + 1, excluded.updated_at)
  `).run(personaId, capitalization, Number(lowercaseI), punctuation, sentenceLength, vocabulary, emojiUse, tone, examples, exclusions, language, Date.now())
  for (const text of (examples === previousExamples ? [] : examples.split(/\r\n?|\n/).map((line) => line.trim()).filter(Boolean))) {
    getDb().prepare(`INSERT INTO voice_examples (persona_id, kind, text, source, created_at)
      SELECT ?, 'photo', ?, 'manual', ? WHERE NOT EXISTS (SELECT 1 FROM voice_examples WHERE persona_id = ? AND text = ?)`)
      .run(personaId, text, nowInSeconds(), personaId, text)
  }
})

export const deleteCreatorWritingProfile = (personaId: number): void => {
  getDb().prepare('DELETE FROM creator_writing_profiles WHERE persona_id = ?').run(personaId)
}

interface PhotoRow extends Omit<Photo, 'isMain'> {
  isMain: number
}

const toPhoto = (row: PhotoRow): Photo => ({ ...row, isMain: row.isMain === 1 })

export const listPersonas = (): Persona[] =>
  all<Persona>('SELECT id, name, about, status FROM personas ORDER BY status, name COLLATE NOCASE')

export const getPersona = (id: number): Persona | null =>
  one<Persona>('SELECT id, name, about, status FROM personas WHERE id = ?', id)

export const listPhotos = (): Photo[] =>
  all<PhotoRow>('SELECT id, persona_id AS personaId, file, is_main AS isMain FROM photos ORDER BY is_main DESC, id').map(toPhoto)

export const listAccounts = (): Account[] => all<Account>(`SELECT ${ACCOUNT_COLUMNS} FROM accounts ORDER BY id`)

export const getAccount = (id: number): Account | null =>
  one<Account>(`SELECT ${ACCOUNT_COLUMNS} FROM accounts WHERE id = ?`, id)

export const findAccountOwner = (handle: string, platform: Platform = 'tiktok'): string | null =>
  one<{ name: string }>(
    'SELECT p.name FROM accounts a JOIN personas p ON p.id = a.persona_id WHERE a.handle = ? AND a.platform = ?',
    handle, platform,
  )?.name ?? null

export const listDevices = (): Device[] => all<Device>('SELECT id, name, system, serial FROM devices ORDER BY id')

export const getDevice = (id: number): Device | null =>
  one<Device>('SELECT id, name, system, serial FROM devices WHERE id = ?', id)

const onlyDeviceId = (): number | null => {
  const [device, ...others] = listDevices()
  return device && others.length === 0 ? device.id : null
}

export const insertDevice = ({ name, system, serial }: Omit<Device, 'id'>): number =>
  Number(getDb().prepare('INSERT INTO devices (name, system, serial) VALUES (?, ?, ?)').run(name, system, serial).lastInsertRowid)

export const renameDevice = (id: number, name: string): void => {
  getDb().prepare('UPDATE devices SET name = ? WHERE id = ?').run(name, id)
}

export const setDeviceSerial = (id: number, serial: string): void => {
  getDb().prepare('UPDATE devices SET serial = ? WHERE id = ?').run(serial, id)
}

/** As contas ficam sem aparelho. O histórico delas não muda. */
export const deleteDevice = (id: number): void => {
  getDb().prepare('DELETE FROM devices WHERE id = ?').run(id)
}

export const setAccountDevice = (accountId: number, deviceId: number | null): void => {
  getDb().prepare('UPDATE accounts SET device_id = ? WHERE id = ?').run(deviceId, accountId)
}

/** Deixa no aparelho só as contas da lista. Uma conta que estava em outro aparelho muda para este. */
export const setDeviceAccounts = (deviceId: number, accountIds: number[]): void => {
  getDb().prepare('UPDATE accounts SET device_id = NULL WHERE device_id = ?').run(deviceId)
  for (const accountId of accountIds) setAccountDevice(accountId, deviceId)
}

export const listVideos = (): Video[] => all<Video>(`${VIDEO_QUERY} ORDER BY v.posted_at DESC`)

export const countVideos = (accountId: number): number =>
  one<{ total: number }>('SELECT COUNT(*) AS total FROM videos WHERE account_id = ?', accountId)?.total ?? 0

export const listFollowerSnapshots = (): FollowerSnapshot[] =>
  all<FollowerSnapshot>('SELECT account_id AS accountId, day, followers FROM account_snapshots ORDER BY day')

export const insertPersona = (name: string, about: string): number =>
  Number(
    getDb()
      .prepare('INSERT INTO personas (name, about, created_at) VALUES (?, ?, ?)')
      .run(name, about, nowInSeconds()).lastInsertRowid,
  )

export const updatePersona = (id: number, name: string, about: string, status: PersonaStatus): void => {
  getDb().prepare('UPDATE personas SET name = ?, about = ?, status = ? WHERE id = ?').run(name, about, status, id)
}

const listAccountMedia = (accountId: number): string[] =>
  all<{ file: string }>(
    `SELECT cover_file AS file FROM videos WHERE account_id = ? AND cover_file IS NOT NULL
     UNION SELECT avatar_file FROM accounts WHERE id = ? AND avatar_file IS NOT NULL`,
    accountId,
    accountId,
  ).map(({ file }) => file)

/** Devolve os arquivos que ficaram sem dono, para quem chamou apagar do disco. */
export const deletePersona = (id: number): string[] => {
  const accounts = listAccounts().filter(({ personaId }) => personaId === id)
  const photos = listPhotos().filter(({ personaId }) => personaId === id)
  const files = [...photos.map(({ file }) => file), ...accounts.flatMap((account) => listAccountMedia(account.id))]
  getDb().prepare('DELETE FROM personas WHERE id = ?').run(id)
  return files
}

/** Sem aparelho informado, a conta fica no único cadastrado. Com mais de um, espera a escolha. */
export const insertAccount = (
  personaId: number, handle: string, platform: Platform = 'tiktok', deviceId: number | null = onlyDeviceId(),
): number =>
  Number(
    getDb().prepare('INSERT INTO accounts (persona_id, handle, platform, device_id) VALUES (?, ?, ?, ?)')
      .run(personaId, handle, platform, deviceId).lastInsertRowid,
  )

export const deleteAccount = (id: number): string[] => {
  const files = listAccountMedia(id)
  getDb().prepare('DELETE FROM accounts WHERE id = ?').run(id)
  return files
}

export const insertPhoto = (personaId: number, file: string): void => {
  getDb()
    .prepare(
      `INSERT INTO photos (persona_id, file, is_main)
       VALUES (?, ?, NOT EXISTS (SELECT 1 FROM photos WHERE persona_id = ? AND is_main = 1))`,
    )
    .run(personaId, file, personaId)
}

export const setMainPhoto = (photo: Photo): void => {
  getDb().prepare('UPDATE photos SET is_main = (id = ?) WHERE persona_id = ?').run(photo.id, photo.personaId)
}

export const deletePhoto = (photo: Photo): void => {
  inTransaction(() => {
    const db = getDb()
    db.prepare('DELETE FROM photos WHERE id = ?').run(photo.id)
    if (photo.isMain) {
      db.prepare(
        'UPDATE photos SET is_main = 1 WHERE id = (SELECT MIN(id) FROM photos WHERE persona_id = ?)',
      ).run(photo.personaId)
    }
  })
}

export const findAccountByHandle = (handle: string, platform: Platform = 'tiktok'): Account | null =>
  one<Account>(`SELECT ${ACCOUNT_COLUMNS} FROM accounts WHERE handle = ? AND platform = ?`, handle, platform)

export const setMarkedWarm = (accountId: number, markedAt: number | null): void => {
  getDb().prepare('UPDATE accounts SET marked_warm_at = ? WHERE id = ?').run(markedAt, accountId)
}

export const listWarmupSessions = (): WarmupSession[] =>
  all<WarmupSession>(
    `SELECT id, account_id AS accountId, started_at AS startedAt, minutes, videos_watched AS videosWatched,
       videos_partial AS videosPartial, likes,
       comments, follows, saves, searches, notes, warning
     FROM warmup_sessions ORDER BY started_at DESC`,
  )

const warmupValues = (entry: WarmupEntry): (string | number)[] => [
  entry.startedAt, entry.minutes, entry.videosWatched, entry.videosPartial, entry.likes, entry.comments, entry.follows, entry.saves,
  entry.searches, entry.notes, entry.warning,
]

/** Devolve false quando a conta já tem um aquecimento nesse mesmo horário. */
export const insertWarmup = (accountId: number, entry: WarmupEntry): boolean =>
  getDb()
    .prepare(
      `INSERT INTO warmup_sessions (started_at, minutes, videos_watched, videos_partial, likes, comments, follows, saves, searches, notes,
         warning, account_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (account_id, started_at) DO NOTHING`,
    )
    .run(...warmupValues(entry), accountId).changes > 0

/** Devolve false quando o horário novo já pertence a outro aquecimento da conta. */
export const updateWarmup = (id: number, entry: WarmupEntry): boolean =>
  getDb()
    .prepare(
      `UPDATE OR IGNORE warmup_sessions SET started_at = ?, minutes = ?, videos_watched = ?, videos_partial = ?, likes = ?, comments = ?,
         follows = ?, saves = ?, searches = ?, notes = ?, warning = ? WHERE id = ?`,
    )
    .run(...warmupValues(entry), id).changes > 0

export const deleteWarmup = (id: number): void => {
  getDb().prepare('DELETE FROM warmup_sessions WHERE id = ?').run(id)
}

const DRAFT_COLUMNS = `id, persona_id AS personaId, account_id AS accountId, kind, status, payload,
  model_text AS modelText, model_text_source AS modelTextSource, final_text AS finalText, revision, approved_revision AS approvedRevision, idempotency_key AS idempotencyKey,
  created_by AS createdBy, claimed_at AS claimedAt, attempt_id AS attemptId, device_id AS deviceId,
  share_tapped_at AS shareTappedAt, platform_url AS platformUrl, error,
  scheduled_at AS scheduledAt, created_at AS createdAt, updated_at AS updatedAt`
type DraftRow = Omit<Draft, 'payload'> & { payload: string }
const toDraft = (row: DraftRow): Draft => ({ ...row, payload: JSON.parse(row.payload) }) as Draft
const slots = (values: readonly unknown[]): string => values.map(() => '?').join(', ')

export const getDraft = (personaIds: readonly number[], id: number): Draft | null => {
  if (!personaIds.length) return null
  const row = getDb().prepare(`SELECT ${DRAFT_COLUMNS} FROM drafts WHERE id = ? AND persona_id IN (${slots(personaIds)})`)
    .get(id, ...personaIds) as DraftRow | undefined
  return row ? toDraft(row) : null
}

export const listDrafts = (
  personaIds: readonly number[], filters: { kinds?: readonly DraftKind[]; statuses?: readonly DraftStatus[] } = {},
): Draft[] => {
  if (!personaIds.length || filters.kinds?.length === 0 || filters.statuses?.length === 0) return []
  const clauses = [`persona_id IN (${slots(personaIds)})`]
  const params: (number | string)[] = [...personaIds]
  for (const [column, values] of [['kind', filters.kinds], ['status', filters.statuses]] as const) {
    if (values) {
      clauses.push(`${column} IN (${slots(values)})`)
      params.push(...values)
    }
  }
  return (getDb().prepare(`SELECT ${DRAFT_COLUMNS} FROM drafts WHERE ${clauses.join(' AND ')}
    ORDER BY CASE WHEN status = 'in_review' THEN 0 ELSE 1 END, updated_at DESC, id DESC`).all(...params) as DraftRow[]).map(toDraft)
}

const recordDraftEvent = (
  draft: Pick<Draft, 'id' | 'status' | 'updatedAt'>, actor: DraftActor, event: DraftEvent, from: DraftStatus | null, note?: string,
): void => {
  getDb().prepare(`INSERT INTO draft_events (draft_id, actor, event, from_status, to_status, note, at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(draft.id, draftActorName(actor), event, from, draft.status, note ?? null, draft.updatedAt)
}

export interface DraftHistoryEvent {
  id: number
  draftId: number
  actor: string
  event: DraftEvent | 'dry_run'
  fromStatus: DraftStatus | null
  toStatus: DraftStatus
  note: string | null
  at: number
}

export const listDraftEvents = (personaIds: readonly number[], draftId: number): DraftHistoryEvent[] => {
  if (!personaIds.length) return []
  return all<DraftHistoryEvent>(`SELECT e.id, e.draft_id AS draftId, e.actor, e.event, e.from_status AS fromStatus,
    e.to_status AS toStatus, e.note, e.at FROM draft_events e JOIN drafts d ON d.id = e.draft_id
    WHERE e.draft_id = ? AND d.persona_id IN (${slots(personaIds)}) ORDER BY e.id`, draftId, ...personaIds)
}

/** Com `accountIds`, só os exemplos escritos pelo dono e os aprendidos em rascunhos dessas contas. */
export const listVoiceExamples = (personaIds: readonly number[], accountIds?: readonly number[]): VoiceExample[] => {
  if (!personaIds.length) return []
  const byAccount = accountIds ? ` AND (draft_id IS NULL OR draft_id IN (SELECT id FROM drafts WHERE account_id IN (${slots(accountIds)})))` : ''
  return all<VoiceExample>(`SELECT id, persona_id AS personaId, kind, text, source, model_text AS modelText, draft_id AS draftId, created_at AS createdAt
    FROM voice_examples WHERE persona_id IN (${slots(personaIds)})${byAccount} ORDER BY created_at DESC, id DESC`, ...personaIds, ...accountIds ?? [])
}

export const getPersonaVoiceExamples = (scope: readonly number[], personaId: number): PersonaVoiceExamples | null =>
  scope.includes(personaId) && getPersona(personaId) ? { personaId, rows: listVoiceExamples([personaId]) } : null

export const saveVoiceExample = (scope: readonly number[], input: VoiceExampleInput): Result<VoiceExample> => {
  const parsed = voiceExampleSchema.safeParse(input)
  if (!parsed.success) return failure('Informe um exemplo válido.')
  const { personaId, id, kind, text } = parsed.data
  if (!scope.includes(personaId) || !getPersona(personaId)) return failure('Persona não encontrada.')
  const storedKind: DraftKind = kind === 'caption' ? 'photo' : kind
  if (id !== undefined) {
    const existing = listVoiceExamples([personaId]).find((example) => example.id === id)
    if (!existing) return failure('Exemplo não encontrado.')
    getDb().prepare('UPDATE voice_examples SET kind = ?, text = ? WHERE id = ? AND persona_id = ?')
      .run(storedKind, text, id, personaId)
    return success({ ...existing, kind: storedKind, text })
  }
  const createdAt = nowInSeconds()
  const inserted = getDb().prepare("INSERT INTO voice_examples (persona_id, kind, text, source, created_at) VALUES (?, ?, ?, 'manual', ?)")
    .run(personaId, storedKind, text, createdAt)
  return success({ id: Number(inserted.lastInsertRowid), personaId, kind: storedKind, text, source: 'manual', modelText: null, createdAt })
}

export const deleteVoiceExample = (scope: readonly number[], personaId: number, id: number): Result<null> => {
  if (!deleteVoiceExampleSchema.safeParse({ personaId, id }).success) return failure('Informe um exemplo válido.')
  if (!scope.includes(personaId)) return failure('Persona não encontrada.')
  const result = getDb().prepare('DELETE FROM voice_examples WHERE id = ? AND persona_id = ?').run(id, personaId)
  return result.changes ? success(null) : failure('Exemplo não encontrado.')
}

export const generateDraftText = async (
  scope: readonly number[], personaId: number, request: unknown, images?: string[],
): Promise<Result<GeneratedDraftText>> => {
  if (!scope.includes(personaId)) return failure('Persona não encontrada.')
  const parsed = draftRequestSchema.safeParse(request)
  if (!parsed.success) return failure('Informe um contexto válido para o rascunho.')
  const examples = getPersonaVoiceExamples(scope, personaId)
  const profile = examples ? getCreatorWritingProfile(personaId) : null
  if (!examples || !profile) return failure('Persona não encontrada.')
  return draftPersonaWithModel(profile, examples, parsed.data, images)
}

export const createDraft = (
  personaIds: readonly number[], input: unknown, actor: DraftActor,
): DraftResult<Draft> => {
  const fields = createDraftSchema.safeParse(input)
  if (!fields.success) return draftFailure('validation', 'Informe a persona, a conta, o conteúdo e a chave de criação válidos.')
  const { personaId, accountId, idempotencyKey } = fields.data
  if (!personaIds.includes(personaId)) return draftFailure('not_found', 'Persona não encontrada.')
  const content = validateDraftContent(fields.data.content)
  if (!content.ok) return content
  if (content.value.kind === 'comment' && content.value.payload.captureId !== undefined) {
    const capture = getPostCapture([fields.data.personaId], content.value.payload.captureId)
    if (!capture || capture.url !== content.value.payload.targetPostUrl
      || capture.accountId !== fields.data.accountId) return draftFailure('not_found', 'Captura não encontrada.')
  }
  const media = validateDraftMedia(personaId, content.value)
  if (!media.ok) return media
  const allowed = transition({ kind: content.value.kind, status: 'draft', shareTappedAt: null }, 'create', actor)
  if (!allowed.ok) return allowed
  const createdBy = draftActorName(actor)
  // Keep the original request so retries still match after an owner edits the draft.
  const creationRequest = JSON.stringify({ personaId, accountId, content: content.value, ...(fields.data.modelText ? { modelText: fields.data.modelText } : {}) })
  return inTransaction(() => {
    const existing = getDb().prepare('SELECT id, creation_request AS request FROM drafts WHERE created_by = ? AND idempotency_key = ?')
      .get(createdBy, idempotencyKey) as { id: number; request: string } | undefined
    if (existing) {
      const draft = getDraft(personaIds, existing.id)
      if (!draft) return draftFailure('not_found', 'Rascunho não encontrado.')
      return existing.request === creationRequest
        ? success(draft) : draftFailure('conflict', 'Essa chave de criação já foi usada com outro conteúdo.')
    }
    if (!getPersona(personaId)) return draftFailure('not_found', 'Persona não encontrada.')
    if (accountId === null && content.value.kind !== 'comment')
      return draftFailure('validation', 'Selecione uma conta do Instagram para publicar ou responder.')
    if (accountId !== null) {
      const account = getAccount(accountId)
      if (!account || account.personaId !== personaId || account.platform !== 'instagram')
        return draftFailure('validation', 'A conta deve ser do Instagram e pertencer à persona.')
    }
    const now = nowInSeconds()
    const text = draftText(content.value)
    const modelText = fields.data.modelText ?? (actor.role === 'agent' ? text : '')
    const id = Number(getDb().prepare(`INSERT INTO drafts (persona_id, account_id, kind, status, payload, model_text,
      final_text, idempotency_key, created_by, creation_request, scheduled_at, created_at, updated_at, model_text_source)
      VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(personaId, accountId, content.value.kind, JSON.stringify(content.value.payload), modelText, text, idempotencyKey,
        createdBy, creationRequest, null, now, now, modelText ? 'model' : 'manual').lastInsertRowid)
    const draft = getDraft(personaIds, id)!
    recordDraftEvent(draft, actor, 'create', null)
    return success(draft)
  })
}

export const updateDraft = (
  personaIds: readonly number[], input: unknown, actor: DraftActor,
): DraftResult<Draft> => {
  const fields = editDraftSchema.safeParse(input)
  if (!fields.success) return draftFailure('validation', 'Informe o rascunho, a persona e a revisão válidos.')
  if (!personaIds.includes(fields.data.personaId)) return draftFailure('not_found', 'Rascunho não encontrado.')
  const content = validateDraftContent(fields.data.content)
  if (!content.ok) return content
  if (content.value.kind === 'comment' && content.value.payload.captureId !== undefined) {
    const capture = getPostCapture([fields.data.personaId], content.value.payload.captureId)
    if (!capture || capture.url !== content.value.payload.targetPostUrl
      || capture.accountId !== getDraft([fields.data.personaId], fields.data.draftId)?.accountId) return draftFailure('not_found', 'Captura não encontrada.')
  }
  const media = validateDraftMedia(fields.data.personaId, content.value)
  if (!media.ok) return media
  return inTransaction(() => {
    const draft = getDraft([fields.data.personaId], fields.data.draftId)
    if (!draft) return draftFailure('not_found', 'Rascunho não encontrado.')
    if (draft.revision !== fields.data.revision) return draftFailure('conflict', 'O rascunho mudou. Atualize a tela e tente novamente.')
    if (content.value.kind !== draft.kind) return draftFailure('validation', 'O tipo de rascunho não pode ser alterado.')
    const next = transition(draft, 'edit', actor)
    if (!next.ok) return next
    const text = draftText(content.value)
    const modelText = fields.data.modelText ?? (actor.role === 'agent' && (text !== draft.finalText || draft.modelTextSource !== 'model') ? text : draft.modelText)
    const modelTextSource = fields.data.modelText || actor.role === 'agent' ? 'model' : draft.modelTextSource
    getDb().prepare(`UPDATE drafts SET payload = ?, final_text = ?, model_text = ?, model_text_source = ?,
      status = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ?`)
      .run(JSON.stringify(content.value.payload), text, modelText, modelTextSource,
        next.value.status, nowInSeconds(), draft.id, draft.revision)
    const updated = getDraft([draft.personaId], draft.id)!
    recordDraftEvent(updated, actor, 'edit', draft.status, fields.data.note)
    return success(updated)
  })
}

export const applyDraftEvent = (
  personaIds: readonly number[], id: number, revision: number, event: DraftEvent, actor: DraftActor,
  note?: string, details: { deviceId?: number; attemptId?: string; platformUrl?: string; scheduledAt?: number | null } = {},
): DraftResult<Draft> => inTransaction(() => {
  const draft = getDraft(personaIds, id)
  if (!draft) return draftFailure('not_found', 'Rascunho não encontrado.')
  if (draft.revision !== revision) return draftFailure('conflict', 'O rascunho mudou. Atualize a tela e tente novamente.')
  if (event === 'create' || event === 'edit') return draftFailure('validation', 'Use a ação de criar ou editar com o conteúdo.')
  const next = transition(draft, event, actor)
  if (!next.ok) return next
  const fields = draftEventDetailsSchema.safeParse(details)
  if (!fields.success) return draftFailure('validation', 'Informe os dados válidos da aprovação ou da tentativa de publicação.')
  const data = fields.data
  const runnerEvent = event === 'share' || event === 'published' || event === 'fail' || event === 'needs_check'
  if (runnerEvent && (!data.attemptId || data.attemptId !== draft.attemptId))
    return draftFailure('conflict', 'Essa tentativa não controla a publicação do rascunho.')
  if (event !== 'claim' && (data.deviceId !== undefined || (!runnerEvent && data.attemptId !== undefined)))
    return draftFailure('validation', 'Os dados da tentativa só podem ser definidos ao iniciar a publicação.')
  if (event !== 'approve' && data.scheduledAt !== undefined)
    return draftFailure('validation', 'O horário só pode ser definido na aprovação.')
  if ((draft.kind === 'comment' || draft.kind === 'reply') && data.scheduledAt != null)
    return draftFailure('validation', 'Comentários e respostas são publicados manualmente pelo dono e não podem ser agendados.')
  if ((event === 'reject' || event === 'requeue') && draft.status === 'needs_check' && !note?.trim())
    return draftFailure('validation', 'Registre a conferência feita no Instagram antes de encerrar ou repetir a tentativa.')
  const metadata = {
    claimedAt: draft.claimedAt, attemptId: draft.attemptId, deviceId: draft.deviceId,
    shareTappedAt: draft.shareTappedAt, platformUrl: draft.platformUrl, error: draft.error,
    approvedRevision: draft.approvedRevision, scheduledAt: draft.scheduledAt,
  }
  if (event === 'approve') Object.assign(metadata, { approvedRevision: revision, scheduledAt: data.scheduledAt ?? null })
  if (event === 'withdraw_approval') Object.assign(metadata, {
    approvedRevision: null, scheduledAt: null, claimedAt: null, attemptId: null,
    deviceId: null, shareTappedAt: null, platformUrl: null, error: null,
  })
  if (event === 'reject') Object.assign(metadata, { approvedRevision: null, scheduledAt: null })
  if (event === 'claim') {
    const account = draft.accountId === null ? null : getAccount(draft.accountId)
    const device = data.deviceId === undefined ? null : getDevice(data.deviceId)
    if (!account || !device || device.system !== 'android' || account.deviceId !== device.id || !data.attemptId)
      return draftFailure('validation', 'Selecione o Android da conta e uma identificação para a tentativa.')
    if (draft.approvedRevision === null)
      return draftFailure('invalid_transition', 'O rascunho precisa de aprovação antes de publicar.')
    if (draft.scheduledAt !== null && draft.scheduledAt > nowInSeconds())
      return draftFailure('invalid_transition', 'O horário agendado ainda não chegou.')
    if (getDb().prepare("SELECT 1 FROM drafts WHERE device_id = ? AND status = 'publishing'").get(device.id))
      return draftFailure('conflict', 'Esse aparelho já está publicando outro rascunho.')
    if (getDb().prepare('SELECT 1 FROM drafts WHERE attempt_id = ?').get(data.attemptId))
      return draftFailure('conflict', 'Essa tentativa de publicação já foi usada.')
    Object.assign(metadata, { claimedAt: nowInSeconds(), attemptId: data.attemptId, deviceId: device.id })
  }
  if (event === 'published' || event === 'resolve_published') {
    if (!data.platformUrl) return draftFailure('validation', 'Informe o link da publicação.')
    metadata.platformUrl = data.platformUrl
    metadata.error = null
  } else if (data.platformUrl !== undefined)
    return draftFailure('validation', 'O link só pode ser definido ao confirmar a publicação.')
  if (event === 'share') metadata.shareTappedAt ??= nowInSeconds()
  if (event === 'fail' || event === 'needs_check') {
    if (!note?.trim()) return draftFailure('validation', 'Informe o motivo da interrupção.')
    metadata.error = note
  }
  if (event === 'requeue') Object.assign(metadata, {
    claimedAt: null, attemptId: null, deviceId: null, shareTappedAt: null, platformUrl: null, error: null,
  })
  getDb().prepare(`UPDATE drafts SET status = ?, revision = revision + 1, updated_at = ?, claimed_at = ?,
    attempt_id = ?, device_id = ?, share_tapped_at = ?, platform_url = ?, error = ?,
    approved_revision = ?, scheduled_at = ? WHERE id = ? AND revision = ?`)
    .run(next.value.status, nowInSeconds(), metadata.claimedAt, metadata.attemptId, metadata.deviceId,
      metadata.shareTappedAt, metadata.platformUrl, metadata.error, metadata.approvedRevision, metadata.scheduledAt, id, revision)
  const updated = getDraft(personaIds, id)!
  recordDraftEvent(updated, actor, event, draft.status, event === 'claim' ? `attempt ${data.attemptId}` : note)
  if (event === 'withdraw_approval' || event === 'reject')
    getDb().prepare('DELETE FROM voice_examples WHERE draft_id = ?').run(draft.id)
  if (event === 'approve') {
    const source = draft.modelTextSource !== 'model' ? 'manual'
      : draft.finalText === draft.modelText ? 'approved' : 'owner_edit'
    getDb().prepare(`INSERT INTO voice_examples (persona_id, kind, text, source, created_at, model_text, draft_id)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(draft_id) WHERE draft_id IS NOT NULL DO UPDATE SET
        kind = excluded.kind, text = excluded.text, source = excluded.source,
        created_at = excluded.created_at, model_text = excluded.model_text`)
      .run(draft.personaId, draft.kind, draft.finalText, source, nowInSeconds(),
        draft.modelTextSource === 'model' ? draft.modelText : null, draft.id)
  }
  return success(updated)
})

/** Só quem segura o aparelho pode chamar: nessa hora, nenhuma tentativa em publicação tem dono vivo. */
export const recoverPublishing = (now: number): number[] => inTransaction(() => {
  const drafts = getDb().prepare(`SELECT ${DRAFT_COLUMNS} FROM drafts WHERE status = 'publishing' ORDER BY id`).all() as DraftRow[]
  return drafts.map((row) => {
    const draft = toDraft(row)
    const recovered = recoverDraft(draft)
    if (!recovered.ok) throw new Error(recovered.error)
    getDb().prepare(`UPDATE drafts SET status = ?, error = ?, revision = revision + 1, updated_at = ? WHERE id = ?`)
      .run(recovered.value.status, recovered.value.error, now, draft.id)
    recordDraftEvent({ id: draft.id, status: recovered.value.status, updatedAt: now },
      { role: 'system' }, recovered.value.status === 'failed' ? 'fail' : 'needs_check', draft.status, recovered.value.error)
    return draft.id
  })
})

export const listPostCaptures = (personaIds: readonly number[], accountId?: number): PostCapture[] => {
  if (!personaIds.length) return []
  return all<Omit<PostCapture, 'comments'> & { comments: string }>(`SELECT id, persona_id AS personaId, account_id AS accountId, url, caption,
    comments, screenshot, captured_at AS capturedAt FROM post_captures
    WHERE persona_id IN (${slots(personaIds)}) ${accountId === undefined ? '' : 'AND account_id = ?'}
    ORDER BY id DESC`, ...personaIds, ...(accountId === undefined ? [] : [accountId]))
    .map((row) => ({ ...row, comments: JSON.parse(row.comments) }))
}
export const getPostCapture = (personaIds: readonly number[], id: number): PostCapture | null =>
  listPostCaptures(personaIds).find((capture) => capture.id === id) ?? null
export const savePostCapture = (input: Omit<PostCapture, 'id' | 'capturedAt'>): PostCapture => {
  const result = getDb().prepare(`INSERT INTO post_captures
    (persona_id, account_id, url, caption, comments, screenshot, captured_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(input.personaId, input.accountId, input.url, input.caption, JSON.stringify(input.comments), input.screenshot, nowInSeconds())
  return getPostCapture([input.personaId], Number(result.lastInsertRowid))!
}
export const listDraftDryRuns = (personaIds: readonly number[], draftId?: number): DryRunResult[] => {
  if (!personaIds.length) return []
  return getDb().prepare(`SELECT r.* FROM draft_dry_runs r JOIN drafts d ON d.id = r.draft_id
    WHERE d.persona_id IN (${slots(personaIds)}) ${draftId === undefined ? '' : 'AND d.id = ?'} ORDER BY r.id DESC`)
    .all(...personaIds, ...(draftId === undefined ? [] : [draftId])).map((row) => ({
      ...JSON.parse(String(row.result)), id: Number(row.id), draftId: Number(row.draft_id),
      revision: Number(row.revision), createdAt: Number(row.created_at),
    }))
}
export const recordDraftDryRun = (
  personaIds: readonly number[], draftId: number, revision: number,
  result: Omit<DryRunResult, 'id' | 'draftId' | 'revision' | 'createdAt'>,
): DryRunResult | null => inTransaction(() => {
  const draft = getDraft(personaIds, draftId)
  if (!draft) return null
  getDb().prepare('INSERT INTO draft_dry_runs (draft_id, revision, result, created_at) VALUES (?, ?, ?, ?)')
    .run(draftId, revision, JSON.stringify(result), nowInSeconds())
  getDb().prepare(`INSERT INTO draft_events (draft_id, actor, event, from_status, to_status, note, at)
    VALUES (?, 'owner', 'dry_run', ?, ?, ?, ?)`)
    .run(draftId, draft.status, draft.status, result.stopReason ?? 'Ensaio concluído antes de Compartilhar.', nowInSeconds())
  return listDraftDryRuns(personaIds, draftId)[0]!
})

export const reserveEditorialPhone = (id: string, payload: string): boolean => inTransaction(() => {
  if (getDb().prepare('SELECT 1 FROM phone_batches WHERE active=1').get()) return false
  getDb().prepare('INSERT INTO phone_batches (id, active, heartbeat, payload) VALUES (?, 1, ?, ?)').run(id, Date.now(), payload)
  return true
})
export const heartbeatEditorialPhone = (id: string): boolean =>
  Number(getDb().prepare('UPDATE phone_batches SET heartbeat=? WHERE id=? AND active=1').run(Date.now(), id).changes) === 1
export const releaseEditorialPhone = (id: string, payload: string): void => {
  getDb().prepare('UPDATE phone_batches SET active=0, heartbeat=?, payload=? WHERE id=? AND active=1')
    .run(Date.now(), payload, id)
}
export const recordPublisherWorker = (pid: number, live: boolean): void => {
  getDb().prepare('INSERT OR REPLACE INTO publisher_workers (pid, live) VALUES (?, ?)').run(pid, Number(live))
}
export const removePublisherWorker = (pid: number): void => {
  getDb().prepare('DELETE FROM publisher_workers WHERE pid = ?').run(pid)
}
export const listLivePublisherPids = (): number[] =>
  all<{ pid: number }>('SELECT pid FROM publisher_workers WHERE live = 1').map(({ pid }) => pid)

export const getWarmupRule = (): WarmupRule => {
  const rule = one<WarmupRule>('SELECT days, minutes, pause_days AS pauseDays FROM warmup_rule WHERE id = 1')
  if (!rule) throw new Error('A regra de aquecimento não está no banco')
  return rule
}

export const updateWarmupRule = (rule: WarmupRule): void => {
  getDb().prepare('UPDATE warmup_rule SET days = ?, minutes = ?, pause_days = ? WHERE id = 1')
    .run(rule.days, rule.minutes, rule.pauseDays)
}

export const saveSyncFailure = (accountId: number, error: string): void => {
  getDb()
    .prepare('UPDATE accounts SET last_attempt_at = ?, last_error = ? WHERE id = ?')
    .run(nowInSeconds(), error, accountId)
}

export const saveProfile = (accountId: number, profile: TikTokProfile, avatarFile: string | null, day: string): void => {
  inTransaction(() => {
    const db = getDb()
    db.prepare(
      `UPDATE accounts SET nickname = ?, bio = ?, avatar_file = COALESCE(?, avatar_file), followers = ?, likes = ?,
         video_count = ? WHERE id = ?`,
    ).run(profile.nickname, profile.bio, avatarFile, profile.followers, profile.likes, profile.videoCount, accountId)
    db.prepare(
      `INSERT INTO account_snapshots (account_id, day, followers, likes, video_count) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (account_id, day) DO UPDATE SET followers = excluded.followers, likes = excluded.likes,
         video_count = excluded.video_count`,
    ).run(accountId, day, profile.followers, profile.likes, profile.videoCount)
  })
}

export const saveVideos = (
  accountId: number,
  videos: TikTokVideo[],
  covers: Map<string, string>,
  day: string,
): void => {
  inTransaction(() => {
    const db = getDb()
    const upsertVideo = db.prepare(
      `INSERT INTO videos (id, account_id, description, posted_at, duration, cover_file, views, likes, comments, shares, saves)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET account_id = excluded.account_id, description = excluded.description,
         cover_file = COALESCE(excluded.cover_file, cover_file), views = excluded.views, likes = excluded.likes,
         comments = excluded.comments, shares = excluded.shares, saves = excluded.saves`,
    )
    const upsertSnapshot = db.prepare(
      `INSERT INTO video_snapshots (video_id, day, views, likes, comments, shares, saves) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (video_id, day) DO UPDATE SET views = excluded.views, likes = excluded.likes,
         comments = excluded.comments, shares = excluded.shares, saves = excluded.saves`,
    )
    for (const video of videos) {
      const stats = [video.views, video.likes, video.comments, video.shares, video.saves] as const
      upsertVideo.run(
        video.id, accountId, video.description, video.postedAt, video.duration, covers.get(video.id) ?? null, ...stats,
      )
      upsertSnapshot.run(video.id, day, ...stats)
    }
    const now = nowInSeconds()
    db.prepare('UPDATE accounts SET last_attempt_at = ?, last_synced_at = ?, last_error = NULL WHERE id = ?')
      .run(now, now, accountId)
  })
}

export const listVideosWithCover = (accountId: number): Set<string> =>
  new Set(
    all<{ id: string }>('SELECT id FROM videos WHERE account_id = ? AND cover_file IS NOT NULL', accountId)
      .map(({ id }) => id),
  )
