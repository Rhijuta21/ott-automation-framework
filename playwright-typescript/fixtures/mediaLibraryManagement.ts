import { execSync } from 'child_process';

/**
 * Models a real content-management action (an admin dropping a new release
 * onto storage, or pulling one down) rather than inserting a DB row -- the
 * same "confirm live" discipline as the rest of this project. Generates the
 * file with the container's own bundled jellyfin-ffmpeg (confirmed
 * available at this path in the Docker spike), so no host-machine media
 * tooling is required.
 */
const CONTAINER_NAME = process.env.JELLYFIN_CONTAINER_NAME ?? 'ott-qa-jellyfin';
const FFMPEG_PATH = '/usr/lib/jellyfin-ffmpeg/ffmpeg';

export function addMovieFile(folderName: string, fileName: string, durationSeconds: number, toneHz: number): void {
  const folder = `/media/movies/${folderName}`;
  execSync(`docker exec ${CONTAINER_NAME} mkdir -p "${folder}"`);
  execSync(
    `docker exec ${CONTAINER_NAME} ${FFMPEG_PATH} -y -f lavfi -i "testsrc=size=640x360:rate=24:duration=${durationSeconds}" ` +
      `-f lavfi -i "sine=frequency=${toneHz}:duration=${durationSeconds}" -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest ` +
      `"${folder}/${fileName}"`,
    { stdio: 'pipe' },
  );
}

export function removeMovieFolder(folderName: string): void {
  execSync(`docker exec ${CONTAINER_NAME} rm -rf "/media/movies/${folderName}"`);
}
