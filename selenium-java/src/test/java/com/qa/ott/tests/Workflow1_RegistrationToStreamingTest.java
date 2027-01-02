package com.qa.ott.tests;

import com.qa.ott.api.JellyfinApiClient;
import com.qa.ott.base.BaseTest;
import com.qa.ott.pages.HomePage;
import com.qa.ott.pages.LoginPage;
import com.qa.ott.testdata.Account;
import com.qa.ott.testdata.AccountFactory;
import org.testng.Assert;
import org.testng.annotations.Test;

import java.time.Duration;
import java.util.List;
import java.util.Map;

/**
 * Workflow 1 -- Registration-to-Streaming.
 *
 * Jellyfin has no public self-service signup (confirmed live: no such route
 * exists in its OpenAPI spec or web client) -- admin provisioning via
 * /Users/New is the real equivalent here, same as a real OTT backend's
 * account-creation API that a signup form would call. Everything after
 * account creation (real login, real library browse, real DirectPlay
 * playback) is genuine Jellyfin behavior, verified against the live
 * /Sessions API rather than fragile player-UI state.
 */
public class Workflow1_RegistrationToStreamingTest extends BaseTest {

    @Test(description = "A newly provisioned user can log in, browse, and stream real content")
    public void newlyProvisionedUserCanLoginBrowseAndStream() {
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
            Assert.assertTrue(homePage.isTitleVisible("QA-Synthetic-Clip"));

            homePage.playTitle("QA-Synthetic-Clip");

            String finalUserId = userId;
            long deadline = System.currentTimeMillis() + Duration.ofSeconds(15).toMillis();
            String nowPlaying = null;
            while (System.currentTimeMillis() < deadline) {
                List<Map<String, Object>> sessions = admin.getSessionsForUser(finalUserId);
                if (!sessions.isEmpty()) {
                    @SuppressWarnings("unchecked")
                    Map<String, Object> nowPlayingItem = (Map<String, Object>) sessions.get(0).get("NowPlayingItem");
                    if (nowPlayingItem != null) {
                        nowPlaying = (String) nowPlayingItem.get("Name");
                        if ("QA-Synthetic-Clip".equals(nowPlaying)) {
                            Assert.assertEquals(sessions.get(0).get("PlayState") instanceof Map
                                    ? ((Map<?, ?>) sessions.get(0).get("PlayState")).get("PlayMethod")
                                    : null, "DirectPlay");
                            return;
                        }
                    }
                }
                try {
                    Thread.sleep(500);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            }
            Assert.fail("Expected a real DirectPlay session for the new user; last seen NowPlayingItem: " + nowPlaying);
        } finally {
            // Jellyfin crashed the whole server process here once (confirmed
            // live: container exited 139 / SIGSEGV) -- its background
            // UserDataChangeNotifier timer throws an unhandled
            // "Invalid user ID" ArgumentException, fatal to the whole
            // process, when it flushes a queued playback-progress update
            // for a user already deleted. A short pause lets that timer
            // flush first -- 3s wasn't always enough margin under CI load
            // (confirmed live: the container segfaulted again at that
            // duration on a scheduled nightly run).
            try {
                Thread.sleep(8000);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            if (userId != null) {
                admin.deleteUser(userId);
            }
        }
    }
}
