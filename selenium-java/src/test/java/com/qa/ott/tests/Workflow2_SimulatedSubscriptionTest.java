package com.qa.ott.tests;

import com.qa.ott.api.JellyfinApiClient;
import com.qa.ott.driver.DriverFactory;
import com.qa.ott.pages.HomePage;
import com.qa.ott.pages.LoginPage;
import com.qa.ott.subscription.SimulatedSubscriptionService;
import com.qa.ott.testdata.Account;
import com.qa.ott.testdata.AccountFactory;
import org.openqa.selenium.WebDriver;
import org.testng.Assert;
import org.testng.annotations.Test;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * Workflow 2 -- Simulated Subscription Gate.
 *
 * Jellyfin has no billing/plan concept at all (confirmed live). The
 * subscription itself is entirely simulated (SimulatedSubscriptionService),
 * but what it gates is Jellyfin's REAL per-user library-access policy --
 * the same pairing pattern as the banking project's simulated-OTP gate in
 * front of a real transfer. A free user genuinely cannot see or stream the
 * library; subscribing genuinely unlocks it; cancelling genuinely locks it
 * again -- all verified against the live server, not mocked.
 *
 * Each tier-change check below opens a brand-new WebDriver session rather
 * than reusing one across the whole test. Confirmed live: Jellyfin's web
 * client caches an empty UserViews result client-side, and re-logging into
 * the SAME browser session after a library grant still rendered "Nothing
 * here. Ask an administrator to create a library." even though the server's
 * own /Users/{id}/Views already reflected the new access -- a fresh session
 * (no client-side cache) rendered the granted library correctly on the
 * first paint. This test does not use BaseTest's shared driver for exactly
 * that reason.
 */
public class Workflow2_SimulatedSubscriptionTest {

    private final List<WebDriver> openDrivers = new ArrayList<>();

    private HomePage checkHomeViewAsUser(Account account) {
        WebDriver driver = DriverFactory.newStandaloneDriver();
        openDrivers.add(driver);
        LoginPage loginPage = new LoginPage(driver);
        loginPage.open();
        loginPage.login(account.username, account.password);
        HomePage homePage = new HomePage(driver);
        homePage.open();
        return homePage;
    }

    @Test(description = "Library access is really locked until the simulated subscription activates")
    public void libraryAccessIsLockedUntilSubscriptionActivates() {
        JellyfinApiClient admin = new JellyfinApiClient();
        SimulatedSubscriptionService subscriptions = new SimulatedSubscriptionService();
        Account account = AccountFactory.randomAccount();
        String userId = null;

        try {
            userId = admin.createUser(account.username, account.password);

            // New account starts on the free tier -- lock out all libraries immediately,
            // since Jellyfin defaults brand-new users to EnableAllFolders=true (confirmed live).
            admin.setLibraryAccess(userId, Collections.emptyList());

            HomePage lockedHomePage = checkHomeViewAsUser(account);
            lockedHomePage.expectMoviesLibraryHidden();

            JellyfinApiClient.JellyfinUser freeTierUser = admin.loginAs(account.username, account.password);
            Assert.assertEquals(admin.getVisibleLibraries(freeTierUser), Collections.emptyList());

            // Simulate the billing provider approving a premium subscription, then
            // apply its real-world consequence: grant real library access.
            subscriptions.subscribe(userId, SimulatedSubscriptionService.Tier.PREMIUM);
            Assert.assertTrue(subscriptions.isPremium(userId));
            String moviesLibraryId = admin.getMoviesLibraryId();
            admin.setLibraryAccess(userId, List.of(moviesLibraryId));

            HomePage premiumHomePage = checkHomeViewAsUser(account);
            Assert.assertTrue(premiumHomePage.isTitleVisible("QA-Synthetic-Clip"));

            JellyfinApiClient.JellyfinUser premiumUser = admin.loginAs(account.username, account.password);
            Assert.assertTrue(admin.getVisibleLibraries(premiumUser).contains("Movies"));

            // Simulate cancellation and confirm access is genuinely revoked again.
            subscriptions.cancel(userId);
            admin.setLibraryAccess(userId, Collections.emptyList());

            HomePage cancelledHomePage = checkHomeViewAsUser(account);
            cancelledHomePage.expectMoviesLibraryHidden();

            JellyfinApiClient.JellyfinUser cancelledUser = admin.loginAs(account.username, account.password);
            Assert.assertEquals(admin.getVisibleLibraries(cancelledUser), Collections.emptyList());
        } finally {
            for (WebDriver driver : openDrivers) {
                try {
                    driver.quit();
                } catch (Exception ignored) {
                    // Best-effort cleanup.
                }
            }
            if (userId != null) {
                admin.deleteUser(userId);
            }
        }
    }
}
