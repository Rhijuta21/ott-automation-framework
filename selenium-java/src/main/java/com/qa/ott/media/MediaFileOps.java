package com.qa.ott.media;

import java.io.IOException;

/**
 * Simulates real storage/content-management actions by shelling out to
 * `docker exec` against the Jellyfin container -- not an app-level mock.
 * Mirrors the TypeScript stack's fixtures/mediaFileFault.ts and
 * fixtures/mediaLibraryManagement.ts exactly, including the FFmpeg path
 * confirmed available inside the container from the Docker spike.
 */
public final class MediaFileOps {

    private static final String CONTAINER_NAME = System.getProperty("jellyfin.container.name", "ott-qa-jellyfin");
    private static final String FFMPEG_PATH = "/usr/lib/jellyfin-ffmpeg/ffmpeg";

    private MediaFileOps() {}

    public static void breakMediaFile(String containerPath) {
        run("docker", "exec", CONTAINER_NAME, "mv", containerPath, containerPath + ".bak");
    }

    public static void restoreMediaFile(String containerPath) {
        run("docker", "exec", CONTAINER_NAME, "mv", containerPath + ".bak", containerPath);
    }

    public static void addMovieFile(String folderName, String fileName, int durationSeconds, int toneHz) {
        String folder = "/media/movies/" + folderName;
        run("docker", "exec", CONTAINER_NAME, "mkdir", "-p", folder);
        run("docker", "exec", CONTAINER_NAME, FFMPEG_PATH,
                "-y",
                "-f", "lavfi", "-i", "testsrc=size=640x360:rate=24:duration=" + durationSeconds,
                "-f", "lavfi", "-i", "sine=frequency=" + toneHz + ":duration=" + durationSeconds,
                "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
                folder + "/" + fileName);
    }

    public static void removeMovieFolder(String folderName) {
        run("docker", "exec", CONTAINER_NAME, "rm", "-rf", "/media/movies/" + folderName);
    }

    private static void run(String... command) {
        try {
            Process process = new ProcessBuilder(command).redirectErrorStream(true).start();
            process.getInputStream().readAllBytes();
            int exitCode = process.waitFor();
            if (exitCode != 0) {
                throw new IllegalStateException("Command failed (exit " + exitCode + "): " + String.join(" ", command));
            }
        } catch (IOException | InterruptedException e) {
            if (e instanceof InterruptedException) Thread.currentThread().interrupt();
            throw new IllegalStateException("Failed to run: " + String.join(" ", command), e);
        }
    }
}
