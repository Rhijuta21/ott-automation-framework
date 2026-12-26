import { test, expect } from '@playwright/test';
import { JellyfinApiClient } from '../fixtures/jellyfinApiClient';
import { LoginPage } from '../pages/LoginPage';
import { HomePage } from '../pages/HomePage';
import { randomAccount } from '../test-data/userFactory';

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
 * physical device/app rather than a second tab of the same one.
 */
test.describe('Workflow 4 - Session and Device Limits', () => {
  test('a second device is rejected while the session limit is reached, and freed on sign-out', async ({
    browser,
  }) => {
    const admin = await JellyfinApiClient.forAdmin();
    const account = randomAccount();
    let userId: string | undefined;
    const context = await browser.newContext();
    const page = await context.newPage();

    try {
      const created = await admin.createUser(account.username, account.password);
      userId = created.id;
      await admin.setMaxActiveSessions(userId, 1);

      // Device A: the real browser, via the actual login flow.
      const loginPage = new LoginPage(page);
      await loginPage.open();
      await loginPage.login(account.username, account.password);
      const homePage = new HomePage(page);
      await homePage.open();

      // Device B: a second physical device, modeled as a distinct DeviceId.
      let deviceBRejected = false;
      try {
        await admin.loginAs(account.username, account.password, 'qa-device-b');
      } catch (err: any) {
        deviceBRejected = err.status === 403;
      }
      expect(deviceBRejected).toBe(true);

      // Freeing Device A's slot via a real Sign Out should let Device B in.
      await homePage.signOut();
      const deviceBUser = await admin.loginAs(account.username, account.password, 'qa-device-b');
      expect(deviceBUser.accessToken).toBeTruthy();
    } finally {
      await context.close();
      if (userId) await admin.deleteUser(userId);
      await admin.dispose();
    }
  });
});
