import { execSync } from 'child_process';

/**
 * Simulates a real storage failure (disconnected network share, corrupted
 * disk, accidental deletion) by moving a media file out of the way inside
 * the Jellyfin container -- not an app-level mock. Jellyfin's own
 * PlaybackInfo still returns 200 with cached metadata once a file goes
 * missing (confirmed live: it doesn't probe the file on every call), but
 * the real player genuinely fails: clicking Play surfaces an actual
 * "Playback Error / Playback failed due to a fatal player error" toast,
 * with no navigation to the video view and no <video> element created.
 */
const CONTAINER_NAME = process.env.JELLYFIN_CONTAINER_NAME ?? 'ott-qa-jellyfin';

export function breakMediaFile(containerPath: string): void {
  execSync(`docker exec ${CONTAINER_NAME} mv "${containerPath}" "${containerPath}.bak"`);
}

export function restoreMediaFile(containerPath: string): void {
  execSync(`docker exec ${CONTAINER_NAME} mv "${containerPath}.bak" "${containerPath}"`);
}
