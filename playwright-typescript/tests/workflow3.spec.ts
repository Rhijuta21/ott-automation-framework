import { test, expect } from '@playwright/test';
import { JellyfinApiClient } from '../fixtures/jellyfinApiClient';
import { LoginPage } from '../pages/LoginPage';
import { HomePage } from '../pages/HomePage';
import { randomAccount, randomProfileName } from '../test-data/userFactory';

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
 *
 * MaxParentalRating takes the rating's numeric SCORE as a string (e.g. "0"
 * for G/TV-G), not the label itself -- "G" 400s with "That isn't an age
 * limit." (confirmed live). GET /plugins/homestead/ratings exposes the
 * score-to-label mapping this project uses.
 */
test.describe('Workflow 3 - Multi-Profile Parental Controls', () => {
  test('a restricted sub-profile only sees content within its rating limit', async ({ browser }) => {
    const admin = await JellyfinApiClient.forAdmin();
    const masterAccount = randomAccount();
    const profileName = randomProfileName();
    let masterUserId: string | undefined;
    let subProfileUserId: string | undefined;

    try {
      const created = await admin.createUser(masterAccount.username, masterAccount.password);
      masterUserId = created.id;

      const masterLogin = await admin.loginAs(masterAccount.username, masterAccount.password);
      const moviesLibraryId = await admin.getMoviesLibraryId();

      // "0" = the G/TV-G/Approved rating tier (confirmed live via GET /plugins/homestead/ratings).
      subProfileUserId = await admin.createHomesteadSubProfile(
        masterLogin.accessToken,
        profileName,
        '0',
        [moviesLibraryId],
      );

      // API-level verification: the restricted profile's own session token
      // can only see the G-rated title, never the R-rated one.
      const subProfileToken = await admin.switchHomesteadProfile(masterLogin.accessToken, subProfileUserId);
      const apiVisibleMovies = await admin.getVisibleMovieNames(subProfileToken);
      expect(apiVisibleMovies).toContain('QA-Synthetic-Clip');
      expect(apiVisibleMovies).not.toContain('QA-Mature-Clip');

      // Real-browser verification of the same thing, via the actual product
      // flow a parent would use: sign in as master, User Menu -> Switch
      // Profile -> click the child's profile card.
      const context = await browser.newContext();
      const page = await context.newPage();
      try {
        const loginPage = new LoginPage(page);
        await loginPage.open();
        await loginPage.login(masterAccount.username, masterAccount.password);

        const homePage = new HomePage(page);
        await homePage.open();
        expect(await homePage.isTitleVisible('QA-Mature-Clip')).toBe(true);

        await homePage.switchToProfile(profileName);
        await homePage.open();

        expect(await homePage.isTitleVisible('QA-Synthetic-Clip')).toBe(true);
        const titlesAsChild = await homePage.visibleMovieTitles();
        expect(titlesAsChild).not.toContain('QA-Mature-Clip');
      } finally {
        await context.close();
      }
    } finally {
      if (subProfileUserId) await admin.deleteUser(subProfileUserId);
      if (masterUserId) await admin.deleteUser(masterUserId);
      await admin.dispose();
    }
  });
});
