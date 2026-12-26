import { test, expect } from '@playwright/test';
import { JellyfinApiClient } from '../fixtures/jellyfinApiClient';
import { LoginPage } from '../pages/LoginPage';
import { HomePage } from '../pages/HomePage';
import { randomAccount } from '../test-data/userFactory';
import { addMovieFile, removeMovieFolder } from '../fixtures/mediaLibraryManagement';

const FOLDER_NAME = 'QA-ContentMgmt-Clip';
const TITLE = 'QA-ContentMgmt-Clip';
const FILE_NAME = 'QA ContentMgmt Clip (2026).mp4';

/**
 * Workflow 6 -- Content Management.
 *
 * Models a real admin content-management action (dropping a new release
 * onto storage, later pulling it) rather than inserting/deleting a DB row,
 * and verifies Jellyfin's own real library scan (/Library/Refresh) --
 * confirmed live to both catalogue newly-added files and purge entries for
 * files that disappeared, in that direction, without needing any extra
 * "remove missing" configuration.
 */
test.describe('Workflow 6 - Content Management', () => {
  test('a newly added title is catalogued and playable, and removed once its file is gone', async ({ page }) => {
    const admin = await JellyfinApiClient.forAdmin();
    const account = randomAccount();
    let userId: string | undefined;
    let fileAdded = false;

    try {
      const created = await admin.createUser(account.username, account.password);
      userId = created.id;

      expect(await admin.movieExists(TITLE)).toBe(false);

      addMovieFile(FOLDER_NAME, FILE_NAME, 10, 660);
      fileAdded = true;
      await admin.refreshLibrary();

      await expect
        .poll(() => admin.movieExists(TITLE), { message: 'expected the new title to be catalogued after a scan', timeout: 15_000 })
        .toBe(true);

      const loginPage = new LoginPage(page);
      await loginPage.open();
      await loginPage.login(account.username, account.password);

      const homePage = new HomePage(page);
      await homePage.open();
      expect(await homePage.isTitleVisible(TITLE)).toBe(true);
      await homePage.playTitle(TITLE);

      removeMovieFolder(FOLDER_NAME);
      fileAdded = false;
      await admin.refreshLibrary();

      await expect
        .poll(() => admin.movieExists(TITLE), { message: 'expected the title to be purged once its file was removed', timeout: 15_000 })
        .toBe(false);
    } finally {
      // A refresh after removal isn't optional here: without it, a run that
      // fails after cataloguing the fixture leaves a stale entry in
      // Jellyfin's own DB (confirmed live -- it broke a later run's
      // "doesn't exist yet" precondition even though the file itself was
      // already gone from disk).
      if (fileAdded) {
        removeMovieFolder(FOLDER_NAME);
        await admin.refreshLibrary();
      }
      if (userId) await admin.deleteUser(userId);
      await admin.dispose();
    }
  });
});
