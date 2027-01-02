import { Page, expect } from '@playwright/test';
import { dismissHomesteadOverlaysIfPresent, retryWithOverlayDismissal } from '../fixtures/homesteadOverlays';

export class HomePage {
  constructor(private readonly page: Page) {}

  async open() {
    await this.page.goto('/web/#/home');
    // Home's content rows (including library cards) populate asynchronously
    // after navigation -- a one-shot isVisible() check races that render, the
    // same bug class fixed repeatedly in the banking project's page objects.
    await this.page
      .getByRole('button', { name: 'User Menu' })
      .waitFor({ state: 'visible', timeout: 15_000 });
    // Homestead's overlays can render with a short delay after the home
    // shell does (confirmed live) -- poll rather than check once.
    for (let i = 0; i < 10; i++) {
      await dismissHomesteadOverlaysIfPresent(this.page);
      const stillBlocked = await this.page
        .locator('#profiles-gate-overlay:visible, #own-picture-sources:visible')
        .first()
        .isVisible()
        .catch(() => false);
      if (!stillBlocked) break;
      await this.page.waitForTimeout(1_000);
    }
  }

  /** True once the given title's card renders under "My Media"/"Recently Added" -- confirms the library is actually visible to this user, not just that the page loaded. */
  async isTitleVisible(title: string): Promise<boolean> {
    return retryWithOverlayDismissal(
      this.page,
      () =>
        this.page
          .getByRole('link', { name: title, exact: true })
          .first()
          .waitFor({ state: 'visible', timeout: 3_000 }),
      5,
    )
      .then(() => true)
      .catch(() => false);
  }

  /** Clicks Play on the given title's card. Does not assert the outcome -- playback can genuinely fail (see Workflow 5). */
  private async clickPlayOnCard(title: string) {
    const card = this.page.getByRole('link', { name: title, exact: true }).first();
    // Not wrapped in overlay-retry before, this raced the avatar dialog
    // appearing on a non-deterministic delay and blocking home's own data
    // fetch from completing (confirmed live: the card search timed out with
    // the dialog still open in the failure screenshot).
    // 8 attempts (24s) still wasn't enough on CI's actual runner -- it has
    // genuinely less CPU/memory headroom than local dev hardware, so a
    // margin that looks generous locally isn't automatically generous
    // where it actually has to hold up.
    await retryWithOverlayDismissal(this.page, () => card.waitFor({ state: 'visible', timeout: 3_000 }), 20);
    // A page-wide "first Play button" is only safe with exactly one title in
    // the library -- with two or more, every card renders its own Play
    // button and .first() can click the wrong card's (confirmed live: it
    // played a DIFFERENT title once a second test movie existed). Scoping
    // to this card's own ancestor container (class token "card", not just
    // containing "card" -- "cardBox"/"cardText" would also match a loose
    // substring check) makes this deterministic regardless of library size.
    const cardContainer = card.locator(
      'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " card ")][1]',
    );

    await retryWithOverlayDismissal(this.page, async () => {
      await card.scrollIntoViewIfNeeded();
      await card.hover({ timeout: 5_000 });
    });
    await retryWithOverlayDismissal(this.page, () =>
      cardContainer.locator('button[title="Play"]').first().click({ timeout: 5_000 }),
    );
  }

  async playTitle(title: string) {
    await this.clickPlayOnCard(title);
    // Hash-route navigation again (see LoginPage) -- wait for the real player
    // DOM, not the URL.
    const video = this.page.locator('video').first();
    await video.waitFor({ state: 'visible', timeout: 15_000 });

    // The <video> element existing isn't the same as playback actually
    // having started -- our fixture clips carry an audio tone track (see
    // MediaFileOps), and Firefox's default autoplay policy blocks
    // autoplay-with-sound without an explicit user gesture, unlike
    // Chromium/WebKit here. The element renders, sits paused, and
    // Jellyfin never reports a play event -- confirmed live: this is why
    // the DB-validation playCount check kept failing on Firefox
    // specifically and consistently, never on chromium/webkit, no matter
    // how long the check waited. A real click on the player surface is a
    // genuine user gesture, so it satisfies that policy the same way an
    // actual user pressing play would.
    if (await video.evaluate((el: any) => el.paused)) {
      // Different overlays intercept this at different moments (the
      // buffering spinner, the OSD page container still animating in) --
      // Playwright's own click() already retries past exactly this kind of
      // transient interception automatically, it just needs an explicit
      // timeout wide enough to outlast it rather than the (much shorter)
      // default actionability timeout.
      await video.click({ timeout: 10_000 });
    }
    await this.page.waitForFunction(
      (el: any) => !el.paused,
      await video.elementHandle(),
      { timeout: 10_000 },
    );
  }

  /**
   * Clicks Play without asserting success -- for a title whose underlying
   * file is missing/broken, Jellyfin genuinely fails here (confirmed live):
   * a real "Playback Error / Playback failed due to a fatal player error"
   * toast appears, the page never navigates to the video view, and no
   * <video> element is ever created.
   */
  async attemptPlayTitle(title: string) {
    await this.clickPlayOnCard(title);
  }

  async isPlaybackErrorShown(): Promise<boolean> {
    return this.page
      .getByText('Playback Error', { exact: false })
      .first()
      .waitFor({ state: 'visible', timeout: 10_000 })
      .then(() => true)
      .catch(() => false);
  }

  async dismissPlaybackError() {
    await this.page.getByRole('button', { name: 'Got It' }).click();
  }

  async expectMoviesLibraryHidden() {
    await expect(this.page.getByRole('link', { name: 'Movies', exact: true })).toHaveCount(0);
  }

  /**
   * Opens the User Menu (if not already open) and clicks the named item,
   * retrying through Homestead's overlays the whole way -- the menu click
   * itself was previously wrapped but the menu ITEM click wasn't
   * (confirmed live: the avatar dialog popping up between opening the menu
   * and clicking "Sign Out" left the click permanently blocked). Re-opening
   * the menu on each retry attempt, not just once, handles the overlay
   * dismissal closing the menu as a side effect (e.g. Escape, which the
   * avatar-dialog dismissal uses, also closes an open MUI menu).
   */
  private async clickUserMenuItem(name: string | RegExp) {
    await retryWithOverlayDismissal(this.page, async () => {
      const menuItem = this.page.getByRole('menuitem', { name });
      if (!(await menuItem.isVisible().catch(() => false))) {
        // Bounded to fail fast: this click is unprotected by force/overlay
        // dismissal, so if an overlay is occluding it Playwright's default
        // ~30s actionability wait would burn most of the retry budget on a
        // SINGLE attempt (confirmed live: this was masking the real overlay
        // block behind the test's own global timeout tearing the page down
        // mid-retry, surfacing as a misleading "page...has been closed"
        // error instead of the real cause).
        await this.page.getByRole('button', { name: 'User Menu' }).click({ timeout: 3_000 });
        await menuItem.waitFor({ state: 'visible', timeout: 3_000 });
      }
      await menuItem.click({ timeout: 3_000 });
    });
  }

  /**
   * Mirrors the real product flow: User Menu -> "Switch Profile" re-opens
   * the same gate overlay used at login (confirmed live), then clicking the
   * target profile's card performs the switch in place -- no re-navigation,
   * no new login.
   */
  async switchToProfile(profileName: string) {
    await this.clickUserMenuItem(/Switch Profile/i);
    await this.page.locator('#profiles-gate-overlay:visible').first().waitFor({ state: 'visible', timeout: 10_000 });
    await this.page.locator('.profile-card', { hasText: profileName }).click({ force: true });
    await this.page
      .locator('#profiles-gate-overlay:visible')
      .first()
      .waitFor({ state: 'hidden', timeout: 10_000 })
      .catch(() => {});
  }

  async signOut() {
    await this.clickUserMenuItem('Sign Out');
    await this.page.locator('#txtManualName:visible').first().waitFor({ state: 'visible', timeout: 10_000 });
  }

  async visibleMovieTitles(): Promise<string[]> {
    const links = this.page.locator('a[data-type="Movie"]');
    const count = await links.count();
    const titles: string[] = [];
    for (let i = 0; i < count; i++) {
      const title = await links.nth(i).getAttribute('title');
      if (title) titles.push(title);
    }
    return titles;
  }
}
