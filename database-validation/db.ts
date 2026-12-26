import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const CONTAINER = process.env.JELLYFIN_CONTAINER_NAME ?? 'ott-qa-jellyfin';
const DB_PATH_IN_CONTAINER = '/config/data/jellyfin.db';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SNAPSHOT_PATH = path.join(__dirname, 'jellyfin-snapshot.db');

/**
 * Jellyfin's own DB is SQLite inside a .NET container with no JVM and no
 * sqlite3 CLI (confirmed live) -- unlike ParaBank's Java-based SqlRunner
 * trick, there is nothing to run queries *inside* this container. Instead
 * this copies the live file out and queries it with Node's built-in
 * node:sqlite. Jellyfin runs its DB in WAL mode (confirmed live: a
 * multi-MB jellyfin.db-wal sits next to jellyfin.db) -- copying only the
 * main file would silently miss any writes not yet checkpointed, so all
 * three files (.db, -wal, -shm) are copied together every time, and
 * node:sqlite's own WAL-aware open picks up the pending writes from the
 * sidecar files automatically (confirmed live by querying immediately
 * after a cleanup and seeing exactly the current live user list, not a
 * stale one).
 */
function refreshSnapshot(): void {
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      execFileSync('docker', ['cp', `${CONTAINER}:${DB_PATH_IN_CONTAINER}${suffix}`, `${SNAPSHOT_PATH}${suffix}`]);
    } catch {
      // -wal/-shm may not exist yet on a freshly-started server with no pending writes.
    }
  }
}

export function query<T = Record<string, unknown>>(sql: string): T[] {
  refreshSnapshot();
  const db = new DatabaseSync(SNAPSHOT_PATH, { readOnly: true });
  try {
    return db.prepare(sql).all() as T[];
  } finally {
    db.close();
  }
}

function escapeSql(value: string): string {
  return value.replace(/'/g, "''");
}

export function userExists(username: string): boolean {
  const rows = query<{ c: number }>(`SELECT COUNT(*) as c FROM Users WHERE Username = '${escapeSql(username)}'`);
  return rows[0].c > 0;
}

export function getUserMaxActiveSessions(username: string): number | null {
  const rows = query<{ MaxActiveSessions: number }>(
    `SELECT MaxActiveSessions FROM Users WHERE Username = '${escapeSql(username)}'`,
  );
  return rows[0]?.MaxActiveSessions ?? null;
}

export function getUserMaxParentalRatingScore(username: string): number | null {
  const rows = query<{ MaxParentalRatingScore: number | null }>(
    `SELECT MaxParentalRatingScore FROM Users WHERE Username = '${escapeSql(username)}'`,
  );
  return rows[0]?.MaxParentalRatingScore ?? null;
}

export function getItemOfficialRating(itemName: string): string | null {
  const rows = query<{ OfficialRating: string | null }>(
    `SELECT OfficialRating FROM BaseItems WHERE Name = '${escapeSql(itemName)}'`,
  );
  return rows[0]?.OfficialRating ?? null;
}

export interface PlaybackUserData {
  playCount: number;
  lastPlayedDate: string | null;
  playbackPositionTicks: number;
  played: boolean;
}

/**
 * PlayCount and LastPlayedDate are written as soon as a session starts
 * playing (confirmed live); PlaybackPositionTicks only advances via the web
 * client's periodic progress pings, so a short test playback window can
 * legitimately still show 0 there even once PlayCount is already 1 --
 * callers should assert on PlayCount/LastPlayedDate for "did this user
 * actually start playing this item", not PlaybackPositionTicks, unless the
 * test genuinely plays for long enough to see a ping land.
 */
export function getPlaybackUserData(username: string, itemName: string): PlaybackUserData | null {
  const rows = query<{
    PlayCount: number;
    LastPlayedDate: string | null;
    PlaybackPositionTicks: number;
    Played: number;
  }>(`
    SELECT ud.PlayCount as PlayCount, ud.LastPlayedDate as LastPlayedDate,
           ud.PlaybackPositionTicks as PlaybackPositionTicks, ud.Played as Played
    FROM UserData ud
    JOIN Users u ON u.Id = ud.UserId
    JOIN BaseItems bi ON bi.Id = ud.ItemId
    WHERE u.Username = '${escapeSql(username)}' AND bi.Name = '${escapeSql(itemName)}'
  `);
  if (!rows[0]) return null;
  return {
    playCount: rows[0].PlayCount,
    lastPlayedDate: rows[0].LastPlayedDate,
    playbackPositionTicks: rows[0].PlaybackPositionTicks,
    played: Boolean(rows[0].Played),
  };
}
