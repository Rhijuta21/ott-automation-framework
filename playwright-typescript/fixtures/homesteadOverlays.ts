import { Page } from '@playwright/test';

/**
 * Homestead injects dialogs that attach outside Jellyfin's normal view
 * router (confirmed live: they survive a hash-route change from #/home to
 * #/login, still trapping clicks on the next screen), so dismissing them
 * can't be scoped to one page object -- both LoginPage and HomePage need it.
 *
 *   1. #profiles-gate-overlay -- "Who's Watching?" picker shown on every
 *      login; even a standalone single-profile account must click its own
 *      profile card ("is-current") to dismiss it.
 *   2. #own-picture-sources -- the "Choose avatar" picker popup. Its "Done"
 *      button is the real exit (confirmed live: clicking it closes the
 *      whole avatar-edit flow); Escape only closes the popup and can leave
 *      the parent panel (#jpf-own-picture) still trapping clicks.
 *
 * #jpf-own-picture itself is NOT a reliable gate: Playwright's isVisible()
 * reports it as false (likely a zero-bounding-box wrapper) even while
 * Playwright's own hit-testing names its subtree as the actual element
 * intercepting pointer events (confirmed live by reproducing this exact
 * contradiction) -- gating the dismissal on that element's visibility made
 * it a silent no-op. #own-picture-sources is the element that correctly
 * reports visible, so it is what everything here keys off of.
 *
 * Both overlays are non-deterministic in timing -- they can appear seconds
 * after the screen that triggers them has already rendered -- so every
 * caller needs the retry wrapper below, not just a single dismissal pass.
 *
 * All selectors are scoped with :visible + .first(): Jellyfin's web client
 * is confirmed (separately, for the login fields) to leave stale, hidden
 * view instances with DUPLICATE ids in the DOM across hash navigation, and
 * a bare `page.locator('#id').isVisible()` throws a strict-mode violation
 * the instant a second copy exists -- which a careless `.catch(() => false)`
 * turns into a silent no-op.
 */
export async function dismissHomesteadOverlaysIfPresent(page: Page): Promise<void> {
  const gate = page.locator('#profiles-gate-overlay:visible').first();
  if (await gate.isVisible().catch(() => false)) {
    await page.locator('.profile-card.is-current:visible').first().click({ force: true });
    await gate.waitFor({ state: 'hidden', timeout: 10_000 }).catch(() => {});
  }

  const avatarPicker = page.locator('#own-picture-sources:visible').first();
  if (await avatarPicker.isVisible().catch(() => false)) {
    const doneButton = page.getByRole('button', { name: 'Done', exact: true }).first();
    if (await doneButton.isVisible().catch(() => false)) {
      await doneButton.click({ force: true });
    } else {
      await page.keyboard.press('Escape');
    }
    await avatarPicker.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => {});
  }
}

/** Retries `action` while re-checking for Homestead's overlays between attempts. */
export async function retryWithOverlayDismissal<T>(
  page: Page,
  action: () => Promise<T>,
  attempts = 10,
): Promise<T> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    await dismissHomesteadOverlaysIfPresent(page);
    try {
      return await action();
    } catch (err) {
      lastError = err;
      await page.waitForTimeout(1_000);
    }
  }
  throw lastError;
}
