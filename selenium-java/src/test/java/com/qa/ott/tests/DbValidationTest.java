package com.qa.ott.tests;

import com.qa.ott.api.JellyfinApiClient;
import com.qa.ott.base.BaseTest;
import com.qa.ott.db.DbHelper;
import com.qa.ott.pages.HomePage;
import com.qa.ott.pages.LoginPage;
import com.qa.ott.testdata.Account;
import com.qa.ott.testdata.AccountFactory;
import org.testng.Assert;
import org.testng.annotations.Test;

import java.util.Collections;
import java.util.List;

/**
 * Database validation layer -- queries Jellyfin's real SQLite DB directly
 * (not through its REST API) to confirm API-level actions actually persist
 * correctly at the storage layer, the same "trust but verify the DB"
 * discipline as the banking project's DbHelper suite.
 *
 * Jellyfin's container has no JVM and no sqlite3 CLI (confirmed live) --
 * unlike ParaBank's in-container SqlRunner trick, DbHelper copies the live
 * .db/-wal/-shm files out and queries them with sqlite-jdbc. See
 * DbHelper.java for the WAL-consistency note.
 */
public class DbValidationTest extends BaseTest {

    @Test(description = "A newly created user is persisted in the Users table")
    public void newUserIsPersistedInUsersTable() {
        JellyfinApiClient admin = new JellyfinApiClient();
        Account account = AccountFactory.randomAccount();
        String userId = null;
        try {
            Assert.assertFalse(DbHelper.userExists(account.username));
            userId = admin.createUser(account.username, account.password);
            Assert.assertTrue(DbHelper.userExists(account.username));
        } finally {
            if (userId != null) admin.deleteUser(userId);
        }
    }

    @Test(description = "MaxActiveSessions set via the Policy API is persisted in the Users table")
    public void maxActiveSessionsIsPersisted() {
        JellyfinApiClient admin = new JellyfinApiClient();
        Account account = AccountFactory.randomAccount();
        String userId = null;
        try {
            userId = admin.createUser(account.username, account.password);
            Assert.assertEquals(DbHelper.getUserMaxActiveSessions(account.username), Integer.valueOf(0));

            admin.setMaxActiveSessions(userId, 1);
            Assert.assertEquals(DbHelper.getUserMaxActiveSessions(account.username), Integer.valueOf(1));
        } finally {
            if (userId != null) admin.deleteUser(userId);
        }
    }

    @Test(description = "A Homestead sub-profile's MaxParentalRating is persisted in the Users table")
    public void subProfileMaxParentalRatingIsPersisted() {
        JellyfinApiClient admin = new JellyfinApiClient();
        Account masterAccount = AccountFactory.randomAccount();
        String profileName = AccountFactory.randomProfileName();
        String masterUserId = null;
        String subProfileUserId = null;
        try {
            masterUserId = admin.createUser(masterAccount.username, masterAccount.password);
            JellyfinApiClient.JellyfinUser masterLogin = admin.loginAs(masterAccount.username, masterAccount.password);
            String moviesLibraryId = admin.getMoviesLibraryId();

            subProfileUserId = admin.createHomesteadSubProfile(
                    masterLogin.accessToken, profileName, "0", List.of(moviesLibraryId));

            // Homestead sub-profiles are named "<master>_<profileName>" (confirmed
            // live) -- that is the real row in the Users table, not a virtual record.
            Assert.assertEquals(
                    DbHelper.getUserMaxParentalRatingScore(masterAccount.username + "_" + profileName),
                    Integer.valueOf(0));
        } finally {
            if (subProfileUserId != null) admin.deleteUser(subProfileUserId);
            if (masterUserId != null) admin.deleteUser(masterUserId);
        }
    }

    @Test(description = "Fixture content ratings match what the parental-control workflow depends on")
    public void fixtureContentRatingsMatch() {
        Assert.assertEquals(DbHelper.getItemOfficialRating("QA-Synthetic-Clip"), "G");
        Assert.assertEquals(DbHelper.getItemOfficialRating("QA-Mature-Clip"), "R");
    }

    @Test(description = "Playing a title records real UserData (PlayCount, LastPlayedDate) in the DB")
    public void playingATitleRecordsUserData() {
        JellyfinApiClient admin = new JellyfinApiClient();
        Account account = AccountFactory.randomAccount();
        String userId = null;
        try {
            userId = admin.createUser(account.username, account.password);

            LoginPage loginPage = new LoginPage(driver());
            loginPage.open();
            loginPage.login(account.username, account.password);

            HomePage homePage = new HomePage(driver());
            homePage.open();

            Assert.assertNull(DbHelper.getPlaybackUserData(account.username, "QA-Synthetic-Clip"));

            homePage.playTitle("QA-Synthetic-Clip");

            // A flat sleep here raced Jellyfin's own playback-progress
            // reporting under CI load (confirmed live: a real, non-null row
            // existed but playCount was still 0 -- the report had started
            // but not yet incremented the counter). Poll instead of
            // guessing a fixed delay long enough for the worst case. 15s
            // still wasn't enough on CI's actual runner, which has
            // genuinely less CPU/memory headroom than local dev hardware.
            long deadline = System.currentTimeMillis() + java.time.Duration.ofSeconds(30).toMillis();
            DbHelper.PlaybackUserData userData = null;
            while (System.currentTimeMillis() < deadline) {
                userData = DbHelper.getPlaybackUserData(account.username, "QA-Synthetic-Clip");
                if (userData != null && userData.playCount >= 1) {
                    break;
                }
                try {
                    Thread.sleep(500);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            }

            Assert.assertNotNull(userData);
            Assert.assertTrue(userData.playCount >= 1);
            Assert.assertNotNull(userData.lastPlayedDate);
        } finally {
            // Same crash workaround as Workflow 1 -- give Jellyfin's background
            // UserDataChangeNotifier timer time to flush before the user row
            // disappears. 3s wasn't always enough margin under CI load --
            // confirmed live: the Jellyfin container itself segfaulted
            // (exit code 139), not just a slow assertion, matching this
            // project's own already-documented SIGSEGV bug (deleting a user
            // shortly after that user generates a playback event).
            try {
                Thread.sleep(8000);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            if (userId != null) admin.deleteUser(userId);
        }
    }
}
