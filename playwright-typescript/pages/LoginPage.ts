import { Page } from '@playwright/test';
import { retryWithOverlayDismissal } from '../fixtures/homesteadOverlays';

export class LoginPage {
  constructor(private readonly page: Page) {}

  // Jellyfin's web client leaves stale, hidden view instances in the DOM on
  // SPA navigation, so #txtManualName/#txtManualPassword are frequently
  // duplicated (confirmed live) -- id/role selectors alone can bind to the
  // wrong (invisible) copy. Scoping to :visible is what makes this reliable.
  private userField() {
    return this.page.locator('#txtManualName:visible').first();
  }

  private passwordField() {
    return this.page.locator('#txtManualPassword:visible').first();
  }

  async open() {
    // `/login.html` is Jellyfin's deprecated URL format (confirmed live via
    // console: "[FallbackRoute] You are using a deprecated URL format").
    // On a cold connection-manager state (a brand-new browser context) its
    // compatibility redirect races the post-login auth check and bounces
    // straight back to the login view right after a successful sign-in --
    // `/login` (no .html) skips that fallback path entirely.
    await this.page.goto('/web/#/login');
    await this.userField().waitFor({ state: 'visible' });
  }

  async login(username: string, password: string) {
    await this.userField().fill(username);
    await this.passwordField().fill(password);
    // Jellyfin's login form only commits its bound values on blur -- clicking
    // Sign In immediately after fill() can submit stale (empty) fields
    // (confirmed live). Blurring the password field first makes this reliable.
    await this.passwordField().blur();
    // A previous session's Homestead avatar panel can still be attached to
    // the DOM and intercept this click (confirmed live, see homesteadOverlays.ts).
    await retryWithOverlayDismissal(this.page, () =>
      this.page.getByRole('button', { name: 'Sign In' }).click({ timeout: 5_000 }),
    );
    // The post-login route is an in-app hash change, not a real navigation
    // (confirmed live: page.waitForURL never observes it even though the
    // home page's own data requests fire right after sign-in), so the
    // reliable signal is a DOM element unique to the home view, not the URL.
    await this.page
      .getByRole('button', { name: 'User Menu' })
      .waitFor({ state: 'visible', timeout: 20_000 })
      .catch(async () => {
        const errorToast = this.page.locator('.errorMessage, .toast-error, .mainAnimatedPages .alertText');
        const toastText = (await errorToast.count()) > 0 ? await errorToast.first().innerText() : null;
        throw new Error(
          `Login did not reach the home view for user "${username}". Visible error toast: ${toastText ?? '(none found)'}`,
        );
      });
  }
}
