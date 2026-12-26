package com.qa.ott.db;

import java.io.IOException;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Jellyfin's own DB is SQLite inside a .NET container with no JVM and no
 * sqlite3 CLI (confirmed live) -- unlike ParaBank's Java-based SqlRunner
 * trick, there is nothing to run queries *inside* this container. Instead
 * this copies the live file out and queries it with the sqlite-jdbc
 * driver. Jellyfin runs its DB in WAL mode (confirmed live: a multi-MB
 * jellyfin.db-wal sits next to jellyfin.db) -- copying only the main file
 * would silently miss any writes not yet checkpointed, so all three files
 * (.db, -wal, -shm) are copied together every time; SQLite's own WAL-aware
 * open picks up the pending writes from the sidecar files automatically
 * (confirmed live in the TypeScript stack by querying immediately after a
 * cleanup and seeing exactly the current live user list, not a stale one).
 */
public final class DbHelper {

    private static final String CONTAINER_NAME = System.getProperty("jellyfin.container.name", "ott-qa-jellyfin");
    private static final String DB_PATH_IN_CONTAINER = "/config/data/jellyfin.db";
    private static final Path SNAPSHOT_PATH = Path.of(System.getProperty("java.io.tmpdir"), "jellyfin-snapshot.db");

    private DbHelper() {}

    private static void refreshSnapshot() {
        for (String suffix : new String[] {"", "-wal", "-shm"}) {
            try {
                new ProcessBuilder("docker", "cp",
                        CONTAINER_NAME + ":" + DB_PATH_IN_CONTAINER + suffix,
                        SNAPSHOT_PATH + suffix)
                        .redirectErrorStream(true)
                        .start()
                        .waitFor();
            } catch (IOException | InterruptedException e) {
                if (e instanceof InterruptedException) Thread.currentThread().interrupt();
                // -wal/-shm may not exist yet on a freshly-started server with no pending writes.
            }
        }
    }

    public static List<Map<String, Object>> query(String sql) {
        refreshSnapshot();
        try (Connection conn = DriverManager.getConnection("jdbc:sqlite:" + SNAPSHOT_PATH);
             Statement stmt = conn.createStatement();
             ResultSet rs = stmt.executeQuery(sql)) {
            List<Map<String, Object>> rows = new ArrayList<>();
            ResultSetMetaData meta = rs.getMetaData();
            int columnCount = meta.getColumnCount();
            while (rs.next()) {
                Map<String, Object> row = new LinkedHashMap<>();
                for (int i = 1; i <= columnCount; i++) {
                    row.put(meta.getColumnName(i), rs.getObject(i));
                }
                rows.add(row);
            }
            return rows;
        } catch (SQLException e) {
            throw new IllegalStateException("Query failed: " + sql, e);
        }
    }

    private static String escapeSql(String value) {
        return value.replace("'", "''");
    }

    public static boolean userExists(String username) {
        List<Map<String, Object>> rows = query("SELECT COUNT(*) as c FROM Users WHERE Username = '" + escapeSql(username) + "'");
        return ((Number) rows.get(0).get("c")).intValue() > 0;
    }

    public static Integer getUserMaxActiveSessions(String username) {
        List<Map<String, Object>> rows = query("SELECT MaxActiveSessions FROM Users WHERE Username = '" + escapeSql(username) + "'");
        if (rows.isEmpty()) return null;
        Object value = rows.get(0).get("MaxActiveSessions");
        return value == null ? null : ((Number) value).intValue();
    }

    public static Integer getUserMaxParentalRatingScore(String username) {
        List<Map<String, Object>> rows = query("SELECT MaxParentalRatingScore FROM Users WHERE Username = '" + escapeSql(username) + "'");
        if (rows.isEmpty()) return null;
        Object value = rows.get(0).get("MaxParentalRatingScore");
        return value == null ? null : ((Number) value).intValue();
    }

    public static String getItemOfficialRating(String itemName) {
        List<Map<String, Object>> rows = query("SELECT OfficialRating FROM BaseItems WHERE Name = '" + escapeSql(itemName) + "'");
        return rows.isEmpty() ? null : (String) rows.get(0).get("OfficialRating");
    }

    public static class PlaybackUserData {
        public final int playCount;
        public final String lastPlayedDate;
        public final long playbackPositionTicks;
        public final boolean played;

        public PlaybackUserData(int playCount, String lastPlayedDate, long playbackPositionTicks, boolean played) {
            this.playCount = playCount;
            this.lastPlayedDate = lastPlayedDate;
            this.playbackPositionTicks = playbackPositionTicks;
            this.played = played;
        }
    }

    /**
     * PlayCount and LastPlayedDate are written as soon as a session starts
     * playing (confirmed live); PlaybackPositionTicks only advances via the
     * web client's periodic progress pings, so a short test playback
     * window can legitimately still show 0 there even once PlayCount is
     * already 1 -- callers should assert on PlayCount/LastPlayedDate for
     * "did this user actually start playing this item", not
     * PlaybackPositionTicks, unless the test genuinely plays long enough
     * to see a ping land.
     */
    public static PlaybackUserData getPlaybackUserData(String username, String itemName) {
        List<Map<String, Object>> rows = query(String.format("""
                SELECT ud.PlayCount as PlayCount, ud.LastPlayedDate as LastPlayedDate,
                       ud.PlaybackPositionTicks as PlaybackPositionTicks, ud.Played as Played
                FROM UserData ud
                JOIN Users u ON u.Id = ud.UserId
                JOIN BaseItems bi ON bi.Id = ud.ItemId
                WHERE u.Username = '%s' AND bi.Name = '%s'
                """, escapeSql(username), escapeSql(itemName)));
        if (rows.isEmpty()) return null;
        Map<String, Object> row = rows.get(0);
        return new PlaybackUserData(
                ((Number) row.get("PlayCount")).intValue(),
                (String) row.get("LastPlayedDate"),
                ((Number) row.get("PlaybackPositionTicks")).longValue(),
                ((Number) row.get("Played")).intValue() != 0);
    }
}
