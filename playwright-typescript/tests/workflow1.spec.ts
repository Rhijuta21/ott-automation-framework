import { test, expect } from '@playwright/test';
import { JellyfinApiClient } from '../fixtures/jellyfinApiClient';
import { LoginPage } from '../pages/LoginPage';
import { HomePage } from '../pages/HomePage';
import { randomAccount } from '../test-data/userFactory';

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
test.describe('Workflow 1 - Registration to Streaming', () => {
  test('a newly provisioned user can log in, browse, and stream real content', async ({ page }) => {
    const admin = await JellyfinApiClient.forAdmin();
    const account = randomAccount();
    let userId: string | undefined;

    try {
      const created = await admin.createUser(account.username, account.password);
      userId = created.id;

      const loginPage = new LoginPage(page);
      await loginPage.open();
      await loginPage.login(account.username, account.password);

      const homePage = new HomePage(page);
      await homePage.open();
      expect(await homePage.isTitleVisible('QA-Synthetic-Clip')).toBe(true);

      await homePage.playTitle('QA-Synthetic-Clip');

      await expect
        .poll(
          async () => {
            const sessions = await admin.getSessionsForUser(userId!);
            return sessions[0]?.NowPlayingItem?.Name;
          },
          { message: 'expected a real DirectPlay session for the new user', timeout: 15_000 },
        )
        .toBe('QA-Synthetic-Clip');

      const sessions = await admin.getSessionsForUser(userId);
      expect(sessions[0].PlayState.PlayMethod).toBe('DirectPlay');
    } finally {
      // Jellyfin crashed the whole server process here once (confirmed
      // live: container exited 139 / SIGSEGV) -- its background
      // UserDataChangeNotifier timer throws an unhandled
      // "Invalid user ID" ArgumentException, fatal to the whole process,
      // when it flushes a queued playback-progress update for a user
      // already deleted. A short pause lets that timer flush first -- 3s
      // wasn't always enough margin under CI load (confirmed live: the
      // container segfaulted again at that duration on a scheduled
      // nightly run).
      await new Promise((resolve) => setTimeout(resolve, 8_000));
      if (userId) await admin.deleteUser(userId);
      await admin.dispose();
    }
  });
});
