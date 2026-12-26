package com.qa.ott.pages;

import com.qa.ott.config.ConfigReader;
import org.openqa.selenium.By;
import org.openqa.selenium.WebDriver;
import org.openqa.selenium.WebElement;
import org.openqa.selenium.support.ui.ExpectedConditions;
import org.openqa.selenium.support.ui.WebDriverWait;

import java.time.Duration;
import java.util.List;

public class LoginPage {

    private final WebDriver driver;

    public LoginPage(WebDriver driver) {
        this.driver = driver;
    }

    // Jellyfin's web client leaves stale, hidden view instances in the DOM on
    // SPA navigation, so #txtManualName/#txtManualPassword are frequently
    // duplicated (confirmed live) -- scoping to the first genuinely
    // displayed match is what makes this reliable.
    private WebElement userField() {
        return firstDisplayed(By.cssSelector("#txtManualName"));
    }

    private WebElement passwordField() {
        return firstDisplayed(By.cssSelector("#txtManualPassword"));
    }

    private WebElement firstDisplayed(By by) {
        List<WebElement> elements = driver.findElements(by);
        for (WebElement el : elements) {
            if (el.isDisplayed()) {
                return el;
            }
        }
        throw new org.openqa.selenium.NoSuchElementException("No displayed element for " + by);
    }

    public void open() {
        // /login.html is Jellyfin's deprecated URL format (confirmed live via
        // console: "[FallbackRoute] You are using a deprecated URL format").
        // On a cold connection-manager state its compatibility redirect
        // races the post-login auth check and bounces straight back to the
        // login view right after a successful sign-in -- /login (no .html)
        // skips that fallback path entirely.
        driver.get(ConfigReader.baseUrl() + "/web/#/login");
        new WebDriverWait(driver, Duration.ofSeconds(15))
                .until(d -> {
                    try {
                        return userField().isDisplayed();
                    } catch (Exception e) {
                        return false;
                    }
                });
    }

    public void login(String username, String password) {
        WebElement user = userField();
        user.clear();
        user.sendKeys(username);
        WebElement pw = passwordField();
        pw.clear();
        pw.sendKeys(password);
        // Jellyfin's login form only commits its bound values on blur --
        // clicking Sign In immediately after typing can submit stale
        // (empty) fields (confirmed live). Tabbing off the password field
        // first makes this reliable.
        pw.sendKeys(org.openqa.selenium.Keys.TAB);

        // A previous session's Homestead avatar panel can still be attached
        // to the DOM and intercept this click (confirmed live).
        HomesteadOverlays.retryWithOverlayDismissal(driver, () -> {
            driver.findElement(By.xpath("//button[@type='submit' and contains(., 'Sign In')]")).click();
            return null;
        });

        // The post-login route is an in-app hash change, not a real
        // navigation (confirmed live in the Playwright stack: URL-based
        // waits never observe it even though the home page's own data
        // requests fire right after sign-in), so the reliable signal is a
        // DOM element unique to the home view, not the URL.
        try {
            new WebDriverWait(driver, Duration.ofSeconds(20))
                    .until(ExpectedConditions.elementToBeClickable(By.xpath("//button[@title='User Menu' or @aria-label='User Menu']")));
        } catch (Exception e) {
            throw new IllegalStateException("Login did not reach the home view for user \"" + username + "\"", e);
        }
    }
}
