import { test, expect } from '@playwright/test';
import { JellyfinApiClient } from '../fixtures/jellyfinApiClient';
import { LoginPage } from '../pages/LoginPage';
import { HomePage } from '../pages/HomePage';
import { randomAccount } from '../test-data/userFactory';
import { SimulatedSubscriptionService } from '../subscription/simulatedSubscriptionService';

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
 * Each tier-change check below opens a brand-new browser context rather than
 * reusing one page across the whole test. Confirmed live: Jellyfin's web
 * client caches an empty UserViews result client-side, and re-logging into
 * the SAME browser session after a library grant still rendered "Nothing
 * here. Ask an administrator to create a library." even though the server's
 * own /Users/{id}/Views already reflected the new access -- a fresh context
 * (no client-side cache) rendered the granted library correctly on the first
 * paint. A real user hitting this would need to fully restart the app too.
 */
test.describe('Workflow 2 - Simulated Subscription Gate', () => {
  test('library access is really locked until the simulated subscription activates', async ({ browser }) => {
    const admin = await JellyfinApiClient.forAdmin();
    const subscriptions = new SimulatedSubscriptionService();
    const account = randomAccount();
    let userId: string | undefined;
    const openContexts: Array<{ close: () => Promise<void> }> = [];

    async function checkHomeViewAsUser(): Promise<HomePage> {
      const context = await browser.newContext();
      openContexts.push(context);
      const page = await context.newPage();
      const loginPage = new LoginPage(page);
      await loginPage.open();
      await loginPage.login(account.username, account.password);
      const homePage = new HomePage(page);
      await homePage.open();
      return homePage;
    }

    try {
      const created = await admin.createUser(account.username, account.password);
      userId = created.id;

      // New account starts on the free tier -- lock out all libraries immediately,
      // since Jellyfin defaults brand-new users to EnableAllFolders=true (confirmed live).
      await admin.setLibraryAccess(userId, []);

      const lockedHomePage = await checkHomeViewAsUser();
      await lockedHomePage.expectMoviesLibraryHidden();

      const freeTierUser = await admin.loginAs(account.username, account.password);
      expect(await admin.getVisibleLibraries(freeTierUser)).toEqual([]);

      // Simulate the billing provider approving a premium subscription, then
      // apply its real-world consequence: grant real library access.
      subscriptions.subscribe(userId, 'premium');
      expect(subscriptions.isPremium(userId)).toBe(true);
      const moviesLibraryId = await admin.getMoviesLibraryId();
      await admin.setLibraryAccess(userId, [moviesLibraryId]);

      const premiumHomePage = await checkHomeViewAsUser();
      expect(await premiumHomePage.isTitleVisible('QA-Synthetic-Clip')).toBe(true);

      const premiumUser = await admin.loginAs(account.username, account.password);
      expect(await admin.getVisibleLibraries(premiumUser)).toContain('Movies');

      // Simulate cancellation and confirm access is genuinely revoked again.
      subscriptions.cancel(userId);
      await admin.setLibraryAccess(userId, []);

      const cancelledHomePage = await checkHomeViewAsUser();
      await cancelledHomePage.expectMoviesLibraryHidden();

      const cancelledUser = await admin.loginAs(account.username, account.password);
      expect(await admin.getVisibleLibraries(cancelledUser)).toEqual([]);
    } finally {
      await Promise.all(openContexts.map((c) => c.close()));
      if (userId) await admin.deleteUser(userId);
      await admin.dispose();
    }
  });
});
