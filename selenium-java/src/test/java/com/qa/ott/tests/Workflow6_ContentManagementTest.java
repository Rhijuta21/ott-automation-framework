package com.qa.ott.tests;

import com.qa.ott.api.JellyfinApiClient;
import com.qa.ott.base.BaseTest;
import com.qa.ott.media.MediaFileOps;
import com.qa.ott.pages.HomePage;
import com.qa.ott.pages.LoginPage;
import com.qa.ott.testdata.Account;
import com.qa.ott.testdata.AccountFactory;
import org.testng.Assert;
import org.testng.annotations.Test;

import java.time.Duration;

/**
 * Workflow 6 -- Content Management.
 *
 * Models a real admin content-management action (dropping a new release
 * onto storage, later pulling it) rather than inserting/deleting a DB row,
 * and verifies Jellyfin's own real library scan (/Library/Refresh) --
 * confirmed live to both catalogue newly-added files and purge entries for
 * files that disappeared, without needing any extra "remove missing"
 * configuration.
 */
public class Workflow6_ContentManagementTest extends BaseTest {

    private static final String FOLDER_NAME = "QA-ContentMgmt-Clip";
    private static final String TITLE = "QA-ContentMgmt-Clip";
    private static final String FILE_NAME = "QA ContentMgmt Clip (2026).mp4";

    @Test(description = "A newly added title is catalogued and playable, and removed once its file is gone")
    public void newlyAddedTitleIsCataloguedPlayableAndRemoved() {
        JellyfinApiClient admin = new JellyfinApiClient();
        Account account = AccountFactory.randomAccount();
        String userId = null;
        boolean fileAdded = false;

        try {
            userId = admin.createUser(account.username, account.password);

            Assert.assertFalse(admin.movieExists(TITLE));

            MediaFileOps.addMovieFile(FOLDER_NAME, FILE_NAME, 10, 660);
            fileAdded = true;
            admin.refreshLibrary();

            pollUntil(() -> admin.movieExists(TITLE), true, "expected the new title to be catalogued after a scan");

            LoginPage loginPage = new LoginPage(driver());
            loginPage.open();
            loginPage.login(account.username, account.password);

            HomePage homePage = new HomePage(driver());
            homePage.open();
            // Wider budget than the default: this title was JUST catalogued
            // by the refreshLibrary()+pollUntil() above, and the home
            // dashboard's "Recently Added" section lags further behind the
            // raw catalog API than the default 10-attempt budget covers
            // under CI load (confirmed live).
            // 20 attempts (60s) still wasn't enough on CI's actual runner --
            // confirmed live it needed ~89s there, nearly double what the
            // same code needed on a faster local machine with Firefox
            // installed. CI's hosted runner genuinely has less CPU/memory
            // headroom than local dev hardware, so the margin that looks
            // generous locally isn't automatically generous where it
            // actually has to hold up.
            Assert.assertTrue(homePage.isTitleVisible(TITLE, 40));
            homePage.playTitle(TITLE);

            MediaFileOps.removeMovieFolder(FOLDER_NAME);
            fileAdded = false;
            admin.refreshLibrary();

            pollUntil(() -> admin.movieExists(TITLE), false, "expected the title to be purged once its file was removed");
        } finally {
            // A refresh after removal isn't optional here: without it, a run
            // that fails after cataloguing the fixture leaves a stale entry
            // in Jellyfin's own DB (confirmed live -- it broke a later run's
            // "doesn't exist yet" precondition even though the file itself
            // was already gone from disk).
            if (fileAdded) {
                MediaFileOps.removeMovieFolder(FOLDER_NAME);
                admin.refreshLibrary();
            }
            if (userId != null) admin.deleteUser(userId);
        }
    }

    private void pollUntil(java.util.function.Supplier<Boolean> condition, boolean expected, String message) {
        long deadline = System.currentTimeMillis() + Duration.ofSeconds(15).toMillis();
        boolean last = !expected;
        while (System.currentTimeMillis() < deadline) {
            last = condition.get();
            if (last == expected) return;
            try {
                Thread.sleep(500);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
        Assert.assertEquals(last, expected, message);
    }
}
