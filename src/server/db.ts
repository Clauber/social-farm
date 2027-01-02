import { existsSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { dataDir, ensureDataDirs } from '@/server/paths'

export const SCHEMA = `
  CREATE TABLE IF NOT EXISTS personas (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    about TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS photos (
    id INTEGER PRIMARY KEY,
    persona_id INTEGER NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
    file TEXT NOT NULL,
    is_main INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS accounts (
    id INTEGER PRIMARY KEY,
    persona_id INTEGER NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
    handle TEXT NOT NULL UNIQUE,
    nickname TEXT,
    bio TEXT,
    avatar_file TEXT,
    followers INTEGER,
    likes INTEGER,
    video_count INTEGER,
    last_attempt_at INTEGER,
    last_synced_at INTEGER,
    last_error TEXT
  );
  CREATE TABLE IF NOT EXISTS account_snapshots (
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    day TEXT NOT NULL,
    followers INTEGER NOT NULL,
    likes INTEGER NOT NULL,
    video_count INTEGER NOT NULL,
    PRIMARY KEY (account_id, day)
  ) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS videos (
    id TEXT PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    description TEXT NOT NULL,
    posted_at INTEGER NOT NULL,
    duration INTEGER,
    cover_file TEXT,
    views INTEGER NOT NULL,
    likes INTEGER NOT NULL,
    comments INTEGER NOT NULL,
    shares INTEGER NOT NULL,
    saves INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS videos_by_account ON videos (account_id, posted_at DESC);
  CREATE TABLE IF NOT EXISTS video_snapshots (
    video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
    day TEXT NOT NULL,
    views INTEGER NOT NULL,
    likes INTEGER NOT NULL,
    comments INTEGER NOT NULL,
    shares INTEGER NOT NULL,
    saves INTEGER NOT NULL,
    PRIMARY KEY (video_id, day)
  ) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS warmup_sessions (
    id INTEGER PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    started_at INTEGER NOT NULL,
    minutes INTEGER NOT NULL,
    videos_watched INTEGER NOT NULL DEFAULT 0,
    likes INTEGER NOT NULL DEFAULT 0,
    comments INTEGER NOT NULL DEFAULT 0,
    follows INTEGER NOT NULL DEFAULT 0,
    saves INTEGER NOT NULL DEFAULT 0,
    searches TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    warning TEXT NOT NULL DEFAULT '',
    UNIQUE (account_id, started_at)
  );
  CREATE TABLE IF NOT EXISTS warmup_rule (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    days INTEGER NOT NULL,
    minutes INTEGER NOT NULL,
    pause_days INTEGER NOT NULL
  );
  INSERT OR IGNORE INTO warmup_rule (id, days, minutes, pause_days) VALUES (1, 7, 100, 7);
`

// Alterações em tabelas que já existem. A posição na lista é a versão do banco: só acrescente no fim.
export const MIGRATIONS = [
  'ALTER TABLE accounts ADD COLUMN marked_warm_at INTEGER',
  'ALTER TABLE warmup_sessions ADD COLUMN videos_partial INTEGER NOT NULL DEFAULT 0',
  // A restrição UNIQUE antiga valia para o @ sozinho. Mantenha os IDs de vídeos, medições e sessões.
  `CREATE TABLE accounts_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    persona_id INTEGER NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
    platform TEXT NOT NULL DEFAULT 'tiktok' CHECK (platform IN ('tiktok', 'instagram')),
    handle TEXT NOT NULL,
    nickname TEXT,
    bio TEXT,
    avatar_file TEXT,
    followers INTEGER,
    likes INTEGER,
    video_count INTEGER,
    last_attempt_at INTEGER,
    last_synced_at INTEGER,
    last_error TEXT,
    marked_warm_at INTEGER,
    UNIQUE (platform, handle)
  );
  INSERT INTO accounts_new (id, persona_id, handle, nickname, bio, avatar_file, followers, likes,
    video_count, last_attempt_at, last_synced_at, last_error, marked_warm_at)
  SELECT id, persona_id, handle, nickname, bio, avatar_file, followers, likes,
    video_count, last_attempt_at, last_synced_at, last_error, marked_warm_at FROM accounts;
  DROP TABLE accounts;
  ALTER TABLE accounts_new RENAME TO accounts`,
  // Sem número de série, vale o iPhone padrão do `iph`: quem já usava o painel continua sem configurar nada.
  `CREATE TABLE devices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    system TEXT NOT NULL CHECK (system IN ('ios', 'android')),
    serial TEXT UNIQUE
  );
  INSERT INTO devices (name, system) VALUES ('iPhone', 'ios');
  ALTER TABLE accounts ADD COLUMN device_id INTEGER REFERENCES devices(id) ON DELETE SET NULL;
  UPDATE accounts SET device_id = (SELECT id FROM devices)`,
  `CREATE TABLE IF NOT EXISTS editorial_bookmarks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reference_url TEXT NOT NULL,
    caption TEXT NOT NULL DEFAULT '',
    image_file TEXT,
    image_notes TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS creator_writing_profiles (
    persona_id INTEGER PRIMARY KEY REFERENCES personas(id) ON DELETE CASCADE,
    capitalization TEXT NOT NULL DEFAULT 'sentence' CHECK (capitalization IN ('sentence', 'lowercase', 'title')),
    lowercase_i INTEGER NOT NULL DEFAULT 0 CHECK (lowercase_i IN (0, 1)),
    punctuation TEXT NOT NULL DEFAULT 'standard' CHECK (punctuation IN ('standard', 'minimal', 'expressive')),
    sentence_length TEXT NOT NULL DEFAULT 'medium' CHECK (sentence_length IN ('short', 'medium', 'long')),
    vocabulary TEXT NOT NULL DEFAULT '',
    emoji_use TEXT NOT NULL DEFAULT 'none' CHECK (emoji_use IN ('none', 'sparingly', 'frequent')),
    tone TEXT NOT NULL DEFAULT 'neutro',
    examples TEXT NOT NULL DEFAULT '',
    exclusions TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE drafts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    persona_id INTEGER NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
    account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('photo', 'carousel', 'reel', 'story', 'comment', 'reply')),
    status TEXT NOT NULL CHECK (status IN ('draft', 'in_review', 'rejected', 'queued', 'publishing',
      'published', 'failed', 'needs_check', 'ready_for_owner', 'posted_by_owner')),
    payload TEXT NOT NULL CHECK (json_valid(payload)),
    model_text TEXT NOT NULL,
    final_text TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
    approved_revision INTEGER CHECK (approved_revision > 0),
    idempotency_key TEXT NOT NULL,
    created_by TEXT NOT NULL,
    creation_request TEXT NOT NULL,
    claimed_at INTEGER,
    attempt_id TEXT UNIQUE,
    device_id INTEGER REFERENCES devices(id) ON DELETE SET NULL,
    share_tapped_at INTEGER,
    platform_url TEXT,
    error TEXT,
    scheduled_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (created_by, idempotency_key),
    CHECK (kind = 'comment' OR account_id IS NOT NULL)
  );
  CREATE INDEX drafts_by_persona_status ON drafts (persona_id, status, updated_at DESC);
  CREATE UNIQUE INDEX drafts_device_publishing ON drafts (device_id) WHERE status = 'publishing';
  CREATE TRIGGER drafts_account_insert BEFORE INSERT ON drafts
    WHEN NEW.account_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM accounts WHERE id = NEW.account_id AND persona_id = NEW.persona_id AND platform = 'instagram'
    ) BEGIN SELECT RAISE(ABORT, 'A conta deve ser do Instagram e pertencer à persona.'); END;
  CREATE TRIGGER drafts_account_update BEFORE UPDATE OF account_id, persona_id ON drafts
    WHEN NEW.account_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM accounts WHERE id = NEW.account_id AND persona_id = NEW.persona_id AND platform = 'instagram'
    ) BEGIN SELECT RAISE(ABORT, 'A conta deve ser do Instagram e pertencer à persona.'); END;
  CREATE TRIGGER drafts_account_move BEFORE UPDATE OF persona_id, platform ON accounts
    WHEN EXISTS (SELECT 1 FROM drafts WHERE account_id = OLD.id AND
      (persona_id != NEW.persona_id OR NEW.platform != 'instagram'))
    BEGIN SELECT RAISE(ABORT, 'A conta possui rascunhos vinculados à persona.'); END;
  CREATE TABLE draft_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    draft_id INTEGER NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
    actor TEXT NOT NULL,
    event TEXT NOT NULL,
    from_status TEXT,
    to_status TEXT NOT NULL,
    note TEXT,
    at INTEGER NOT NULL
  );
  CREATE INDEX draft_events_by_draft ON draft_events (draft_id, id);
  CREATE TRIGGER draft_events_no_update BEFORE UPDATE ON draft_events
    BEGIN SELECT RAISE(ABORT, 'O histórico de rascunhos é imutável.'); END;
  CREATE TRIGGER draft_events_no_delete BEFORE DELETE ON draft_events
    WHEN EXISTS (SELECT 1 FROM drafts WHERE id = OLD.draft_id)
    BEGIN SELECT RAISE(ABORT, 'O histórico de rascunhos é imutável.'); END;
  CREATE TABLE voice_examples (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    persona_id INTEGER NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('photo', 'carousel', 'reel', 'story', 'comment', 'reply')),
    text TEXT NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('manual', 'approved', 'owner_edit')),
    created_at INTEGER NOT NULL
  );
  CREATE INDEX voice_examples_by_persona ON voice_examples (persona_id, created_at DESC, id DESC)`,
  `ALTER TABLE creator_writing_profiles ADD COLUMN language TEXT NOT NULL DEFAULT 'pt' CHECK (language IN ('pt', 'en'));
  ALTER TABLE drafts ADD COLUMN model_text_source TEXT NOT NULL DEFAULT 'manual' CHECK (model_text_source IN ('manual', 'model'));
  UPDATE drafts SET model_text_source = 'model' WHERE model_text != '' AND
    (created_by LIKE 'agent:%' OR EXISTS (SELECT 1 FROM draft_events e WHERE e.draft_id = drafts.id AND e.actor LIKE 'agent:%' AND e.event IN ('create', 'edit')));
  ALTER TABLE voice_examples ADD COLUMN model_text TEXT;
  ALTER TABLE voice_examples ADD COLUMN draft_id INTEGER REFERENCES drafts(id) ON DELETE CASCADE;
  CREATE UNIQUE INDEX voice_examples_by_draft ON voice_examples (draft_id) WHERE draft_id IS NOT NULL;
  WITH RECURSIVE paragraphs(persona_id, rest, text, at) AS (
    SELECT persona_id, replace(replace(examples, char(13, 10), char(10)), char(13), char(10)) || char(10, 10), '', updated_at / 1000
    FROM creator_writing_profiles
    UNION ALL
    SELECT persona_id, substr(rest, instr(rest, char(10)) + 1),
      CASE WHEN trim(substr(rest, 1, instr(rest, char(10)) - 1), char(9, 11, 12, 32)) = '' THEN ''
        ELSE text || CASE WHEN text = '' THEN '' ELSE char(10) END || substr(rest, 1, instr(rest, char(10)) - 1) END,
      at FROM paragraphs WHERE rest != ''
  ), examples AS (
    SELECT DISTINCT persona_id, trim(text, char(9, 10, 11, 12, 13, 32)) AS text, at FROM paragraphs
    WHERE trim(substr(rest, 1, instr(rest, char(10)) - 1), char(9, 11, 12, 32)) = ''
  )
  INSERT INTO voice_examples (persona_id, kind, text, source, created_at)
    SELECT persona_id, 'photo', text, 'manual', at FROM examples WHERE text != ''
    AND NOT EXISTS (SELECT 1 FROM voice_examples v WHERE v.persona_id = examples.persona_id AND v.text = examples.text)`,
  `CREATE TABLE post_captures (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    persona_id INTEGER NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    url TEXT NOT NULL, caption TEXT NOT NULL, comments TEXT NOT NULL CHECK (json_valid(comments)),
    screenshot TEXT NOT NULL, captured_at INTEGER NOT NULL
  );
  CREATE INDEX captures_by_persona ON post_captures (persona_id, captured_at DESC, id DESC);
  CREATE TRIGGER captures_account_insert BEFORE INSERT ON post_captures
    WHEN NOT EXISTS (SELECT 1 FROM accounts WHERE id = NEW.account_id AND persona_id = NEW.persona_id AND platform = 'instagram')
    BEGIN SELECT RAISE(ABORT, 'A conta deve pertencer à persona.'); END;
  CREATE TABLE draft_dry_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    draft_id INTEGER NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL, result TEXT NOT NULL CHECK (json_valid(result)), created_at INTEGER NOT NULL
  );
  CREATE INDEX dry_runs_by_draft ON draft_dry_runs (draft_id, id DESC)`,
  `CREATE TABLE publisher_workers (pid INTEGER PRIMARY KEY, live INTEGER NOT NULL CHECK (live IN (0, 1)))`,
]

const migrate = (database: DatabaseSync): void => {
  const schemaVersion = (): number => Number(database.prepare('PRAGMA user_version').get()?.user_version)
  if (schemaVersion() >= MIGRATIONS.length) return
  // Evita que DROP TABLE apague os registros dependentes por ON DELETE CASCADE.
  database.exec('PRAGMA foreign_keys = OFF')
  try {
    database.exec('BEGIN IMMEDIATE')
    const version = schemaVersion()
    for (const [index, sql] of MIGRATIONS.entries()) {
      if (index >= version) database.exec(`${sql}; PRAGMA user_version = ${index + 1}`)
    }
    if (version < MIGRATIONS.length && database.prepare('PRAGMA foreign_key_check').get())
      throw new Error('A migração encontrou registros sem vínculo.')
    database.exec('COMMIT')
  } catch (error) {
    if (database.isTransaction) database.exec('ROLLBACK')
    throw error
  } finally {
    database.exec('PRAGMA foreign_keys = ON')
  }
}

const openDatabase = (): DatabaseSync => {
  ensureDataDirs()
  const database = new DatabaseSync(path.join(dataDir, 'ugc.db'))
  database.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
  database.exec(SCHEMA)
  migrate(database)
  return database
}

// Editar o servidor em desenvolvimento faz o Vite reavaliar este módulo; o global evita abrir várias conexões.
const globalStore = globalThis as typeof globalThis & { ugcDatabase?: DatabaseSync }
if (globalStore.ugcDatabase) migrate(globalStore.ugcDatabase)

export const getDb = (): DatabaseSync => {
  globalStore.ugcDatabase ??= openDatabase()
  return globalStore.ugcDatabase
}

export const readExistingDatabase = <T>(read: (db: DatabaseSync) => T): T | null => {
  if (globalStore.ugcDatabase) return read(globalStore.ugcDatabase)

  const filename = path.join(dataDir, 'ugc.db')
  if (!existsSync(filename)) return null
  const uri = pathToFileURL(filename)
  // A closed WAL database has no sidecars. Open the checkpointed file without creating them.
  if (!existsSync(filename + '-wal')) uri.searchParams.set('immutable', '1')
  const database = new DatabaseSync(uri, { readOnly: true })
  try {
    return read(database)
  } finally {
    database.close()
  }
}

export const inTransaction = <T>(work: () => T): T => {
  const db = getDb()
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
