import { test, expect } from '@playwright/test';
import { JellyfinApiClient } from '../fixtures/jellyfinApiClient';
import { LoginPage } from '../pages/LoginPage';
import { HomePage } from '../pages/HomePage';
import { randomAccount } from '../test-data/userFactory';
import { breakMediaFile, restoreMediaFile } from '../fixtures/mediaFileFault';

const MATURE_CLIP_PATH = '/media/movies/QA-Mature-Clip/QA Mature Clip (2026).mp4';

/**
 * Workflow 5 -- Playback Failure Recovery.
 *
 * Simulates a real storage failure (moving the file out of the container,
 * not an app-level mock) rather than faking an error response. Confirmed
 * live: Jellyfin's own PlaybackInfo endpoint still returns 200 with cached
 * metadata once the file is gone -- it doesn't probe the file on every
 * call -- but clicking Play genuinely fails: the real web client surfaces
 * an actual "Playback Error / Playback failed due to a fatal player error"
 * toast, never navigates to the video view, and never creates a <video>
 * element. Recovery is tested as a real re-attempt after the file comes
 * back, not a mocked retry.
 */
test.describe('Workflow 5 - Playback Failure Recovery', () => {
  test('a broken file fails playback with a real error, and recovers once restored', async ({ page }) => {
    const admin = await JellyfinApiClient.forAdmin();
    const account = randomAccount();
    let userId: string | undefined;
    let fileBroken = false;

    try {
      const created = await admin.createUser(account.username, account.password);
      userId = created.id;

      const loginPage = new LoginPage(page);
      await loginPage.open();
      await loginPage.login(account.username, account.password);

      const homePage = new HomePage(page);
      await homePage.open();

      breakMediaFile(MATURE_CLIP_PATH);
      fileBroken = true;

      await homePage.attemptPlayTitle('QA-Mature-Clip');
      expect(await homePage.isPlaybackErrorShown()).toBe(true);
      expect(await page.locator('video').count()).toBe(0);
      expect(page.url()).toContain('#/home');

      await homePage.dismissPlaybackError();

      restoreMediaFile(MATURE_CLIP_PATH);
      fileBroken = false;

      // Confirmed live: Jellyfin doesn't notice a file came back just
      // because it's back on disk -- it keeps treating the item as broken
      // until a library scan re-probes it, the same way it kept trusting
      // cached metadata instead of re-probing when the file first
      // disappeared (see the file-level comment). Without this, this
      // test's own "recovers once restored" step -- and any OTHER test
      // sharing this fixture that runs afterward, since QA-Mature-Clip is
      // also used by Workflow 3 and the DB-validation suite -- could hit a
      // stale "still broken" state even though the file is genuinely back.
      await admin.refreshLibrary();
      await expect
        .poll(() => admin.movieExists('QA-Mature-Clip'), {
          message: 'expected QA-Mature-Clip to be recognized again after being restored',
          timeout: 15_000,
        })
        .toBe(true);

      // Real recovery: the same title, now actually playable again.
      await homePage.playTitle('QA-Mature-Clip');
    } finally {
      if (fileBroken) restoreMediaFile(MATURE_CLIP_PATH);
      if (userId) await admin.deleteUser(userId);
      await admin.dispose();
    }
  });
});
