package com.qa.ott.pages;

import org.openqa.selenium.By;
import org.openqa.selenium.Keys;
import org.openqa.selenium.NoSuchElementException;
import org.openqa.selenium.WebDriver;
import org.openqa.selenium.WebElement;
import org.openqa.selenium.support.ui.ExpectedConditions;
import org.openqa.selenium.support.ui.WebDriverWait;

import java.time.Duration;
import java.util.List;
import java.util.function.Supplier;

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
 * #jpf-own-picture itself is NOT a reliable gate: it can report as not
 * displayed even while its subtree is the element actually intercepting
 * clicks (confirmed live reproducing this exact contradiction in the
 * Playwright stack) -- #own-picture-sources is what reliably reports
 * visible, so everything here keys off of that instead.
 *
 * Both overlays are non-deterministic in timing -- they can appear seconds
 * after the screen that triggers them has already rendered -- so every
 * caller needs the retry wrapper below, not just a single dismissal pass.
 */
public final class HomesteadOverlays {

    private HomesteadOverlays() {}

    private static WebElement firstVisibleOrNull(WebDriver driver, By by) {
        List<WebElement> elements = driver.findElements(by);
        for (WebElement el : elements) {
            try {
                if (el.isDisplayed()) {
                    return el;
                }
            } catch (Exception ignored) {
                // Stale element from a prior view -- skip it.
            }
        }
        return null;
    }

    public static void dismissIfPresent(WebDriver driver) {
        WebElement gate = firstVisibleOrNull(driver, By.cssSelector("#profiles-gate-overlay"));
        if (gate != null) {
            WebElement profileCard = firstVisibleOrNull(driver, By.cssSelector(".profile-card.is-current"));
            if (profileCard != null) {
                clickWithJs(driver, profileCard);
                waitForHidden(driver, By.cssSelector("#profiles-gate-overlay"), 10);
            }
        }

        WebElement avatarPicker = firstVisibleOrNull(driver, By.cssSelector("#own-picture-sources"));
        if (avatarPicker != null) {
            WebElement doneButton = findDoneButton(driver);
            if (doneButton != null) {
                clickWithJs(driver, doneButton);
            } else {
                driver.switchTo().activeElement().sendKeys(Keys.ESCAPE);
            }
            waitForHidden(driver, By.cssSelector("#own-picture-sources"), 5);
        }
    }

    private static WebElement findDoneButton(WebDriver driver) {
        for (WebElement button : driver.findElements(By.tagName("button"))) {
            try {
                if (button.isDisplayed() && "Done".equals(button.getText().trim())) {
                    return button;
                }
            } catch (Exception ignored) {
                // Stale element -- skip.
            }
        }
        return null;
    }

    private static void clickWithJs(WebDriver driver, WebElement element) {
        ((org.openqa.selenium.JavascriptExecutor) driver).executeScript("arguments[0].click();", element);
    }

    private static void waitForHidden(WebDriver driver, By by, int timeoutSeconds) {
        try {
            new WebDriverWait(driver, Duration.ofSeconds(timeoutSeconds))
                    .until(d -> firstVisibleOrNull(d, by) == null);
        } catch (Exception ignored) {
            // Best-effort -- the retry wrapper will catch any leftover block.
        }
    }

    /** Retries {@code action} while re-checking for Homestead's overlays between attempts. */
    public static <T> T retryWithOverlayDismissal(WebDriver driver, Supplier<T> action) {
        return retryWithOverlayDismissal(driver, action, 10);
    }

    public static <T> T retryWithOverlayDismissal(WebDriver driver, Supplier<T> action, int attempts) {
        RuntimeException lastError = null;
        for (int i = 0; i < attempts; i++) {
            dismissIfPresent(driver);
            try {
                return action.get();
            } catch (RuntimeException e) {
                lastError = e;
                try {
                    Thread.sleep(1000);
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                }
            }
        }
        throw lastError != null ? lastError : new NoSuchElementException("retryWithOverlayDismissal exhausted attempts");
    }
}
