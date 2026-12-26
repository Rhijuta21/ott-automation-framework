package com.qa.ott.tests;

import com.qa.ott.api.JellyfinApiClient;
import com.qa.ott.base.BaseTest;
import com.qa.ott.pages.HomePage;
import com.qa.ott.pages.LoginPage;
import com.qa.ott.testdata.Account;
import com.qa.ott.testdata.AccountFactory;
import org.testng.Assert;
import org.testng.annotations.Test;

import java.util.List;

/**
 * Workflow 3 -- Multi-Profile Parental Controls (Homestead).
 *
 * This is 100% real plugin behavior, not simulated: Homestead's sub-profiles
 * are genuine, separate Jellyfin user accounts (confirmed live via
 * GET /Users/{profileUserId} returning a normal user record named
 * "<master>_<profileName>"), and the restriction itself is enforced by
 * Jellyfin's own native Policy.MaxParentalRating / BlockUnratedItems, not a
 * Homestead-only filter layered on top. The two fixture titles
 * (QA-Synthetic-Clip tagged "G", QA-Mature-Clip tagged "R" via the Items
 * metadata API) give the restriction concrete content to act on.
 */
public class Workflow3_MultiProfileParentalControlsTest extends BaseTest {

    @Test(description = "A restricted sub-profile only sees content within its rating limit")
    public void restrictedSubProfileOnlySeesAllowedContent() {
        JellyfinApiClient admin = new JellyfinApiClient();
        Account masterAccount = AccountFactory.randomAccount();
        String profileName = AccountFactory.randomProfileName();
        String masterUserId = null;
        String subProfileUserId = null;

        try {
            masterUserId = admin.createUser(masterAccount.username, masterAccount.password);
            JellyfinApiClient.JellyfinUser masterLogin = admin.loginAs(masterAccount.username, masterAccount.password);
            String moviesLibraryId = admin.getMoviesLibraryId();

            // "0" = the G/TV-G/Approved rating tier (confirmed live via GET /plugins/homestead/ratings).
            subProfileUserId = admin.createHomesteadSubProfile(
                    masterLogin.accessToken, profileName, "0", List.of(moviesLibraryId));

            // API-level verification.
            String subProfileToken = admin.switchHomesteadProfile(masterLogin.accessToken, subProfileUserId);
            List<String> apiVisibleMovies = admin.getVisibleMovieNames(subProfileToken);
            Assert.assertTrue(apiVisibleMovies.contains("QA-Synthetic-Clip"));
            Assert.assertFalse(apiVisibleMovies.contains("QA-Mature-Clip"));

            // Real-browser verification via the actual product flow: sign in
            // as master, User Menu -> Switch Profile -> click the child's card.
            LoginPage loginPage = new LoginPage(driver());
            loginPage.open();
            loginPage.login(masterAccount.username, masterAccount.password);

            HomePage homePage = new HomePage(driver());
            homePage.open();
            Assert.assertTrue(homePage.isTitleVisible("QA-Mature-Clip"));

            homePage.switchToProfile(profileName);
            homePage.open();

            Assert.assertTrue(homePage.isTitleVisible("QA-Synthetic-Clip"));
            Assert.assertFalse(homePage.visibleMovieTitles().contains("QA-Mature-Clip"));
        } finally {
            if (subProfileUserId != null) admin.deleteUser(subProfileUserId);
            if (masterUserId != null) admin.deleteUser(masterUserId);
        }
    }
}
