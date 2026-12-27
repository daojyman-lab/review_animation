import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

// The database and uploaded media live outside the packaged application.
export const DATA_DIR = path.resolve(/*turbopackIgnore: true*/ process.env.DATA_DIR ?? path.join(process.cwd(), 'data'));
export const MEDIA_DIR = path.join(DATA_DIR, 'media');

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  pw_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users(id),
  allow_external_feedback INTEGER NOT NULL DEFAULT 1,
  allow_old_versions INTEGER NOT NULL DEFAULT 0,
  show_team_feedback INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS members (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  can_upload INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, email)
);
CREATE TABLE IF NOT EXISTS folders (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES folders(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS works (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS versions (
  id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  published INTEGER NOT NULL DEFAULT 0,
  published_at INTEGER,
  created_by TEXT REFERENCES users(id),
  created_at INTEGER NOT NULL,
  UNIQUE (work_id, number)
);
CREATE TABLE IF NOT EXISTS views (
  id TEXT PRIMARY KEY,
  version_id TEXT NOT NULL REFERENCES versions(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  frame_count INTEGER NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  frame_offset INTEGER NOT NULL DEFAULT 0,
  is_primary INTEGER NOT NULL DEFAULT 0,
  has_thumb INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS segments (
  id TEXT PRIMARY KEY,
  version_id TEXT NOT NULL REFERENCES versions(id) ON DELETE CASCADE,
  motion_id TEXT NOT NULL,
  merged_from TEXT NOT NULL DEFAULT '[]',
  name TEXT NOT NULL,
  start_frame INTEGER NOT NULL,
  end_frame INTEGER NOT NULL,
  memo TEXT NOT NULL DEFAULT '',
  color INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS frame_sketches (
  id TEXT PRIMARY KEY,
  view_id TEXT NOT NULL REFERENCES views(id) ON DELETE CASCADE,
  frame INTEGER NOT NULL,
  owner TEXT NOT NULL,
  stroke TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sketch_frames ON frame_sketches(view_id, frame);
CREATE TABLE IF NOT EXISTS feedback (
  id TEXT PRIMARY KEY,
  version_id TEXT NOT NULL REFERENCES versions(id) ON DELETE CASCADE,
  view_id TEXT,
  frame INTEGER,
  end_frame INTEGER,
  edited_at INTEGER,
  motion_id TEXT,
  parent_id TEXT REFERENCES feedback(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  strokes TEXT NOT NULL DEFAULT '[]',
  author_id TEXT REFERENCES users(id),
  guest_name TEXT,
  done INTEGER NOT NULL DEFAULT 0,
  done_by TEXT,
  done_version_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS refs (
  id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  motion_id TEXT,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  start_sec REAL,
  end_sec REAL,
  embeddable INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS shares (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS share_works (
  share_id TEXT NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
  work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  sort INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (share_id, work_id)
);
CREATE TABLE IF NOT EXISTS trajectories (
  id TEXT PRIMARY KEY,
  version_id TEXT NOT NULL REFERENCES versions(id) ON DELETE CASCADE,
  view_id TEXT REFERENCES views(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  source TEXT NOT NULL,
  points TEXT NOT NULL DEFAULT '[]',
  created_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS integrations (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  discord_token TEXT,
  discord_bot TEXT,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sync_links (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  work_id TEXT REFERENCES works(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  external_id TEXT NOT NULL,
  label TEXT NOT NULL,
  cursor TEXT,
  meta TEXT NOT NULL DEFAULT '{}',
  imported INTEGER NOT NULL DEFAULT 0,
  last_sync_at INTEGER,
  last_error TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sync_imports (
  source TEXT NOT NULL,
  external_id TEXT NOT NULL,
  link_id TEXT,
  feedback_id TEXT,
  text TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (source, external_id)
);
CREATE INDEX IF NOT EXISTS idx_feedback_version ON feedback(version_id);
CREATE INDEX IF NOT EXISTS idx_feedback_motion ON feedback(motion_id);
CREATE INDEX IF NOT EXISTS idx_segments_version ON segments(version_id);
CREATE INDEX IF NOT EXISTS idx_versions_work ON versions(work_id);
`;

const globalForDb = globalThis as unknown as { __frameReviewDb?: DatabaseSync };

export function db(): DatabaseSync {
  if (!globalForDb.__frameReviewDb) {
    mkdirSync(MEDIA_DIR, { recursive: true });
    const database = new DatabaseSync(path.join(DATA_DIR, 'frame-review.db'));
    database.exec(SCHEMA);
    migrate(database);
    globalForDb.__frameReviewDb = database;
  }
  return globalForDb.__frameReviewDb;
}

/** Columns added after the first release; CREATE TABLE IF NOT EXISTS does not add them to old databases. */
function migrate(database: DatabaseSync) {
  const columns = (table: string) => new Set((database.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((row) => row.name));
  const feedback = columns('feedback');
  if (!feedback.has('edited_at')) database.exec('ALTER TABLE feedback ADD COLUMN edited_at INTEGER');
  if (!feedback.has('end_frame')) database.exec('ALTER TABLE feedback ADD COLUMN end_frame INTEGER');
  if (!feedback.has('source')) database.exec('ALTER TABLE feedback ADD COLUMN source TEXT');
  // Imported sketch picture: JSON { file, x, y, w, h } with position/size normalized to the frame.
  if (!feedback.has('image')) database.exec('ALTER TABLE feedback ADD COLUMN image TEXT');
  // Reference tied to one version; NULL = shared by every version (공통).
  const refs = columns('refs');
  if (!refs.has('version_id')) database.exec('ALTER TABLE refs ADD COLUMN version_id TEXT');
  if (!refs.has('frame')) database.exec('ALTER TABLE refs ADD COLUMN frame INTEGER');
  // Manual order (drag to reorder); ties fall back to created_at.
  if (!refs.has('sort')) database.exec('ALTER TABLE refs ADD COLUMN sort INTEGER NOT NULL DEFAULT 0');
  // Duplicated references share the original's uploaded file: media name is `${file_id ?? id}.img|.vid`.
  if (!refs.has('file_id')) database.exec('ALTER TABLE refs ADD COLUMN file_id TEXT');
  // Work date the animator sets per version (YYYY-MM-DD); NULL means the upload date.
  // Light playback copy: 0 waiting, 1 ready, -1 use the original, larger = claimed at this time.
  if (!columns('views').has('review')) database.exec('ALTER TABLE views ADD COLUMN review INTEGER NOT NULL DEFAULT 0');
  if (!columns('versions').has('work_date')) database.exec('ALTER TABLE versions ADD COLUMN work_date TEXT');
}

export function id(prefix = ''): string {
  return prefix + randomBytes(9).toString('base64url');
}

export function now(): number {
  return Date.now();
}

type Row = Record<string, unknown>;

export function all<T = Row>(sql: string, ...params: unknown[]): T[] {
  return db().prepare(sql).all(...(params as never[])) as T[];
}

export function get<T = Row>(sql: string, ...params: unknown[]): T | undefined {
  return db().prepare(sql).get(...(params as never[])) as T | undefined;
}

export function run(sql: string, ...params: unknown[]) {
  return db().prepare(sql).run(...(params as never[]));
}

export function tx<T>(fn: () => T): T {
  const database = db();
  database.exec('BEGIN');
  try {
    const result = fn();
    database.exec('COMMIT');
    return result;
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}
