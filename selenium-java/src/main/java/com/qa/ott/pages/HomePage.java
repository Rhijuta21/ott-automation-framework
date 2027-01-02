package com.qa.ott.pages;

import com.qa.ott.config.ConfigReader;
import org.openqa.selenium.By;
import org.openqa.selenium.JavascriptExecutor;
import org.openqa.selenium.NoSuchElementException;
import org.openqa.selenium.WebDriver;
import org.openqa.selenium.WebElement;
import org.openqa.selenium.interactions.Actions;
import org.openqa.selenium.support.ui.ExpectedConditions;
import org.openqa.selenium.support.ui.WebDriverWait;

import java.time.Duration;

public class HomePage {

    private final WebDriver driver;

    public HomePage(WebDriver driver) {
        this.driver = driver;
    }

    public void open() {
        driver.get(ConfigReader.baseUrl() + "/web/#/home");
        new WebDriverWait(driver, Duration.ofSeconds(15))
                .until(ExpectedConditions.elementToBeClickable(By.xpath("//button[@aria-label='User Menu']")));

        // Homestead's overlays can render with a short delay after the home
        // shell does (confirmed live) -- poll rather than check once.
        for (int i = 0; i < 10; i++) {
            HomesteadOverlays.dismissIfPresent(driver);
            boolean stillBlocked = isDisplayedQuietly(By.cssSelector("#profiles-gate-overlay"))
                    || isDisplayedQuietly(By.cssSelector("#own-picture-sources"));
            if (!stillBlocked) break;
            sleep(1000);
        }
    }

    private boolean isDisplayedQuietly(By by) {
        for (WebElement el : driver.findElements(by)) {
            try {
                if (el.isDisplayed()) return true;
            } catch (Exception ignored) {
                // Stale -- ignore.
            }
        }
        return false;
    }

    private void sleep(long millis) {
        try {
            Thread.sleep(millis);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    /** True once the given title's card renders under "My Media"/"Recently Added" -- confirms the library is actually visible to this user, not just that the page loaded. */
    public boolean isTitleVisible(String title) {
        return isTitleVisible(title, 10);
    }

    /**
     * Same as {@link #isTitleVisible(String)}, with its own attempt budget
     * for a title that was JUST added -- the home dashboard's own
     * "Recently Added" section lags noticeably further behind than the raw
     * catalog API does (confirmed live: admin.movieExists() via the API
     * already returns true well before this UI check reliably passes, even
     * at 10 attempts / 30s under CI load), so a freshly-catalogued title
     * needs more margin than a title that's already been stable in the
     * library for a while.
     */
    public boolean isTitleVisible(String title, int attempts) {
        try {
            // 10 attempts (not 5) -- same Firefox-is-measurably-slower margin
            // issue as clickPlayOnCard's identical card-wait.
            return HomesteadOverlays.retryWithOverlayDismissal(driver, () -> {
                new WebDriverWait(driver, Duration.ofSeconds(3))
                        .until(ExpectedConditions.visibilityOfElementLocated(By.xpath("//a[@title='" + title + "']")));
                return true;
            }, attempts);
        } catch (RuntimeException e) {
            return false;
        }
    }

    /** Clicks Play on the given title's card. Does not assert the outcome -- playback can genuinely fail (see Workflow 5). */
    private void clickPlayOnCard(String title) {
        By cardBy = By.xpath("//a[@title='" + title + "']");
        // Not wrapped in overlay-retry before, this raced the avatar dialog
        // appearing on a non-deterministic delay and blocking home's own
        // data fetch from completing (confirmed live in the Playwright
        // stack: the card search timed out with the dialog still open).
        // 10 attempts (not 5) -- confirmed live against the nightly
        // cross-browser matrix: Firefox renders the post-login home view
        // measurably slower than Chrome, and 5 attempts at 3s each wasn't
        // always enough margin even with no overlay actually blocking
        // anything.
        HomesteadOverlays.retryWithOverlayDismissal(driver, () -> {
            new WebDriverWait(driver, Duration.ofSeconds(3)).until(ExpectedConditions.presenceOfElementLocated(cardBy));
            return null;
        }, 10);
        // A page-wide "first Play button" is only safe with exactly one
        // title in the library -- with two or more, every card renders its
        // own Play button and picking the first one in DOM order can click
        // the WRONG card's (confirmed live: it played a different title
        // once a second test movie existed). Scoping to this card's own
        // ancestor container (class token "card", not just containing
        // "card" -- "cardBox"/"cardText" would also match a loose substring
        // check) makes this deterministic regardless of library size.
        By playButtonBy = By.xpath("//a[@title='" + title
                + "']/ancestor::div[contains(concat(' ', normalize-space(@class), ' '), ' card ')][1]//button[@title='Play']");

        HomesteadOverlays.retryWithOverlayDismissal(driver, () -> {
            WebElement card = driver.findElement(cardBy);
            ((org.openqa.selenium.JavascriptExecutor) driver)
                    .executeScript("arguments[0].scrollIntoView({block: 'center'});", card);
            new Actions(driver).moveToElement(card).perform();
            return null;
        });

        HomesteadOverlays.retryWithOverlayDismissal(driver, () -> {
            driver.findElement(playButtonBy).click();
            return null;
        });
    }

    public void playTitle(String title) {
        clickPlayOnCard(title);
        // Hash-route navigation again (see LoginPage) -- wait for the real
        // player DOM, not the URL.
        WebElement video = new WebDriverWait(driver, Duration.ofSeconds(15))
                .until(ExpectedConditions.presenceOfElementLocated(By.tagName("video")));

        // The <video> element existing isn't the same as playback actually
        // having started -- our fixture clips carry an audio tone track
        // (see MediaFileOps), and Firefox's default autoplay policy blocks
        // autoplay-with-sound without an explicit user gesture, unlike
        // Chromium here. The element renders, sits paused, and Jellyfin
        // never reports a play event -- confirmed live: this is why the
        // DB-validation playCount check kept failing on Firefox
        // specifically and consistently. A real click on the player
        // surface is a genuine user gesture, so it satisfies that policy
        // the same way an actual user pressing play would -- a JS-executed
        // click() is a synthetic, untrusted event and would NOT satisfy
        // this, so this has to be a real WebDriver click, not a JS
        // workaround. That means waiting out the buffering spinner first
        // (confirmed live: clicking mid-buffer threw
        // ElementClickInterceptedException, the spinner genuinely overlaps
        // the video at that point) rather than forcing the click through.
        // Different overlays intercept it at different moments though (the
        // buffering spinner, the OSD page container still animating in) --
        // rather than enumerate every one, retry the click itself on
        // ElementClickInterceptedException for a few seconds, the same
        // shape of fix already used elsewhere in this project for exactly
        // this class of problem.
        JavascriptExecutor js = (JavascriptExecutor) driver;
        Boolean paused = (Boolean) js.executeScript("return arguments[0].paused;", video);
        if (Boolean.TRUE.equals(paused)) {
            long clickDeadline = System.currentTimeMillis() + Duration.ofSeconds(10).toMillis();
            while (true) {
                try {
                    video.click();
                    break;
                } catch (org.openqa.selenium.ElementClickInterceptedException e) {
                    if (System.currentTimeMillis() >= clickDeadline) throw e;
                    try {
                        Thread.sleep(500);
                    } catch (InterruptedException ie) {
                        Thread.currentThread().interrupt();
                    }
                }
            }
        }
        new WebDriverWait(driver, Duration.ofSeconds(10))
                .until(d -> !(Boolean) js.executeScript("return arguments[0].paused;", video));
    }

    /**
     * Clicks Play without asserting success -- for a title whose underlying
     * file is missing/broken, Jellyfin genuinely fails here (confirmed
     * live): a real "Playback Error / Playback failed due to a fatal
     * player error" toast appears, the page never navigates to the video
     * view, and no &lt;video&gt; element is ever created.
     */
    public void attemptPlayTitle(String title) {
        clickPlayOnCard(title);
    }

    public boolean isPlaybackErrorShown() {
        try {
            new WebDriverWait(driver, Duration.ofSeconds(10))
                    .until(ExpectedConditions.visibilityOfElementLocated(By.xpath("//*[contains(text(), 'Playback Error')]")));
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    public void dismissPlaybackError() {
        driver.findElement(By.xpath("//button[contains(., 'Got It')]")).click();
    }

    public int videoElementCount() {
        return driver.findElements(By.tagName("video")).size();
    }

    public String currentUrl() {
        return driver.getCurrentUrl();
    }

    public void expectMoviesLibraryHidden() {
        if (!driver.findElements(By.xpath("//a[normalize-space(text())='Movies']")).isEmpty()) {
            throw new AssertionError("Expected the Movies library link to be absent, but it was found");
        }
    }

    /**
     * Opens the User Menu (if not already open) and clicks the named item,
     * retrying through Homestead's overlays the whole way -- the menu click
     * itself was previously wrapped but the menu ITEM click wasn't
     * (confirmed live: the avatar dialog popping up between opening the
     * menu and clicking "Sign Out" left the click permanently blocked).
     * Re-opening the menu on each retry attempt, not just once, handles the
     * overlay dismissal closing the menu as a side effect.
     */
    private void clickUserMenuItem(By menuItemBy) {
        HomesteadOverlays.retryWithOverlayDismissal(driver, () -> {
            boolean menuItemVisible = driver.findElements(menuItemBy).stream().anyMatch(WebElement::isDisplayed);
            if (!menuItemVisible) {
                // Bounded wait before the click, not an unbounded one: if an
                // overlay is occluding the button, Selenium's raw click()
                // throws immediately on interception rather than hanging, but
                // the subsequent elementToBeClickable wait was the one actually
                // eating the retry budget one attempt at a time. Capping it
                // keeps each retry fast enough that all 10 attempts fit well
                // inside the test's timeout instead of exhausting it on a
                // single stuck attempt.
                WebElement userMenuButton = new WebDriverWait(driver, Duration.ofSeconds(3))
                        .until(ExpectedConditions.elementToBeClickable(By.xpath("//button[@aria-label='User Menu']")));
                userMenuButton.click();
                new WebDriverWait(driver, Duration.ofSeconds(3))
                        .until(ExpectedConditions.elementToBeClickable(menuItemBy));
            }
            driver.findElement(menuItemBy).click();
            return null;
        });
    }

    /**
     * Mirrors the real product flow: User Menu -> "Switch Profile" re-opens
     * the same gate overlay used at login (confirmed live), then clicking
     * the target profile's card performs the switch in place -- no
     * re-navigation, no new login.
     */
    public void switchToProfile(String profileName) {
        clickUserMenuItem(By.xpath("//li[@role='menuitem'][contains(., 'Switch Profile')]"));
        new WebDriverWait(driver, Duration.ofSeconds(10))
                .until(d -> isDisplayedQuietly(By.cssSelector("#profiles-gate-overlay")));
        WebElement profileCard = driver.findElements(By.cssSelector(".profile-card")).stream()
                .filter(el -> el.getText().contains(profileName))
                .findFirst()
                .orElseThrow(() -> new NoSuchElementException("No profile card found for " + profileName));
        ((org.openqa.selenium.JavascriptExecutor) driver).executeScript("arguments[0].click();", profileCard);
        try {
            new WebDriverWait(driver, Duration.ofSeconds(10))
                    .until(d -> !isDisplayedQuietly(By.cssSelector("#profiles-gate-overlay")));
        } catch (Exception ignored) {
            // Best-effort -- caller's subsequent open() will retry the overlay handling anyway.
        }
    }

    public void signOut() {
        clickUserMenuItem(By.xpath("//li[@role='menuitem'][contains(., 'Sign Out')]"));
        new WebDriverWait(driver, Duration.ofSeconds(10))
                .until(d -> {
                    try {
                        return driver.findElement(By.cssSelector("#txtManualName")).isDisplayed();
                    } catch (Exception e) {
                        return false;
                    }
                });
    }

    public java.util.List<String> visibleMovieTitles() {
        java.util.List<String> titles = new java.util.ArrayList<>();
        for (WebElement el : driver.findElements(By.cssSelector("a[data-type='Movie']"))) {
            String title = el.getAttribute("title");
            if (title != null) titles.add(title);
        }
        return titles;
    }
}
