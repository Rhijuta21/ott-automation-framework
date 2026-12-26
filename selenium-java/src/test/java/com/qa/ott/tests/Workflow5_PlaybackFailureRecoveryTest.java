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

/**
 * Workflow 5 -- Playback Failure Recovery.
 *
 * Simulates a real storage failure (moving the file out of the container,
 * not an app-level mock) rather than faking an error response. Confirmed
 * live: Jellyfin's own PlaybackInfo endpoint still returns 200 with cached
 * metadata once the file is gone -- it doesn't probe the file on every
 * call -- but clicking Play genuinely fails: the real web client surfaces
 * an actual "Playback Error / Playback failed due to a fatal player error"
 * toast, never navigates to the video view, and never creates a video
 * element. Recovery is tested as a real re-attempt after the file comes
 * back, not a mocked retry.
 */
public class Workflow5_PlaybackFailureRecoveryTest extends BaseTest {

    private static final String MATURE_CLIP_PATH = "/media/movies/QA-Mature-Clip/QA Mature Clip (2026).mp4";

    @Test(description = "A broken file fails playback with a real error, and recovers once restored")
    public void brokenFileFailsPlaybackAndRecoversOnceRestored() {
        JellyfinApiClient admin = new JellyfinApiClient();
        Account account = AccountFactory.randomAccount();
        String userId = null;
        boolean fileBroken = false;

        try {
            userId = admin.createUser(account.username, account.password);

            LoginPage loginPage = new LoginPage(driver());
            loginPage.open();
            loginPage.login(account.username, account.password);

            HomePage homePage = new HomePage(driver());
            homePage.open();

            MediaFileOps.breakMediaFile(MATURE_CLIP_PATH);
            fileBroken = true;

            homePage.attemptPlayTitle("QA-Mature-Clip");
            Assert.assertTrue(homePage.isPlaybackErrorShown());
            Assert.assertEquals(homePage.videoElementCount(), 0);
            Assert.assertTrue(homePage.currentUrl().contains("#/home"));

            homePage.dismissPlaybackError();

            MediaFileOps.restoreMediaFile(MATURE_CLIP_PATH);
            fileBroken = false;

            // Real recovery: the same title, now actually playable again.
            homePage.playTitle("QA-Mature-Clip");
        } finally {
            if (fileBroken) MediaFileOps.restoreMediaFile(MATURE_CLIP_PATH);
            if (userId != null) admin.deleteUser(userId);
        }
    }
}
