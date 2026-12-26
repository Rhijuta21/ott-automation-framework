package com.qa.ott.tests;

import com.qa.ott.api.JellyfinApiClient;
import com.qa.ott.driver.DriverFactory;
import com.qa.ott.pages.HomePage;
import com.qa.ott.pages.LoginPage;
import com.qa.ott.testdata.Account;
import com.qa.ott.testdata.AccountFactory;
import org.openqa.selenium.WebDriver;
import org.testng.Assert;
import org.testng.annotations.Test;

/**
 * Workflow 4 -- Session/Device Limits.
 *
 * Jellyfin enforces Policy.MaxActiveSessions natively and for real
 * (confirmed live): with the limit set to 1, a second device's login
 * attempt returns a genuine 403 while the first device's session is still
 * active, and the slot only frees on an explicit Sign Out -- not merely by
 * going idle. This is tested at the session level (a second login is
 * rejected), not the stream level (Jellyfin has no separate "concurrent
 * streams" cap distinct from session count), matching this project's
 * documented scope for this workflow.
 *
 * Device A is a real browser session (the actual product surface); Device B
 * is a second API-level login with a distinct DeviceId, modeling a second
 * physical device/app rather than a second tab of the same one. This test
 * does not use BaseTest's shared driver -- it manages its own so it is not
 * coupled to that lifecycle's assumptions.
 */
public class Workflow4_SessionDeviceLimitsTest {

    @Test(description = "A second device is rejected while the session limit is reached, and freed on sign-out")
    public void secondDeviceRejectedUntilSignOutFreesTheSlot() {
        JellyfinApiClient admin = new JellyfinApiClient();
        Account account = AccountFactory.randomAccount();
        String userId = null;
        WebDriver driver = DriverFactory.newStandaloneDriver();

        try {
            userId = admin.createUser(account.username, account.password);
            admin.setMaxActiveSessions(userId, 1);

            // Device A: the real browser, via the actual login flow.
            LoginPage loginPage = new LoginPage(driver);
            loginPage.open();
            loginPage.login(account.username, account.password);
            HomePage homePage = new HomePage(driver);
            homePage.open();

            // Device B: a second physical device, modeled as a distinct DeviceId.
            boolean deviceBRejected = false;
            try {
                admin.loginAs(account.username, account.password, "qa-device-b");
            } catch (JellyfinApiClient.JellyfinApiException e) {
                deviceBRejected = e.statusCode == 403;
            }
            Assert.assertTrue(deviceBRejected, "Expected Device B's login to be rejected with 403 while the session limit was reached");

            // Freeing Device A's slot via a real Sign Out should let Device B in.
            homePage.signOut();
            JellyfinApiClient.JellyfinUser deviceBUser = admin.loginAs(account.username, account.password, "qa-device-b");
            Assert.assertNotNull(deviceBUser.accessToken);
        } finally {
            driver.quit();
            if (userId != null) admin.deleteUser(userId);
        }
    }
}
