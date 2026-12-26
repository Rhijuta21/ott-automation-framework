# Selenium WebDriver Fundamentals

Grounded in `selenium-java/` -- a Page Object Model framework driving six
full Jellyfin streaming workflows plus Homestead parental-control flows
against a real, self-hosted Jellyfin server.

---

**Q1. `HomePage.open()` polls up to 10 times for overlay clearance instead of checking once. Why, and what's actually being raced?**

Homestead (a Jellyfin plugin) injects two dialogs -- the "Who's Watching?"
profile gate and a "Choose avatar" picker -- that render on a
non-deterministic delay AFTER the home shell itself has already finished
loading, confirmed live by watching the home page's own cards render
fully before either dialog appears seconds later. A single
`isDisplayed()` check immediately after `driver.get()` would frequently
run before either overlay exists yet, concluding "not blocked" and then
having the dialog intercept the very next click. The poll loop
(`HomesteadOverlays.dismissIfPresent` + a `stillBlocked` recheck, up to
10 times with a 1-second sleep) re-checks until the race window has
genuinely closed rather than assuming one check is sufficient.

**Q2. Why does `#jpf-own-picture`'s `isDisplayed()` reporting `false` NOT mean it's safe to ignore, and what does this project key its dismissal logic off instead?**

Confirmed live, directly reproducing the contradiction: Selenium/Playwright
both report `#jpf-own-picture` (the avatar picker's outer panel) as not
displayed -- likely a zero-bounding-box wrapper element -- while the
SAME framework's own hit-testing at that exact screen location names an
element inside that panel's subtree as the one actually intercepting
pointer events. Gating dismissal logic on `#jpf-own-picture`'s own
visibility made the check a silent no-op; `#own-picture-sources` (the
inner picker, which correctly reports visible) is what
`HomesteadOverlays.dismissIfPresent` actually keys off of instead.

**Q3. Why does `clickPlayOnCard` scope the Play button lookup to an XPath ancestor with an exact class-token match (`contains(concat(' ', normalize-space(@class), ' '), ' card ')`) instead of a simpler `contains(@class, 'card')`?**

A loose substring `contains(@class,'card')` also matches class names like
`cardBox` or `cardText` that exist on the SAME element or nearby
wrapper, which can resolve to the wrong ancestor once more than one movie
exists in the library -- confirmed live: a naive "pick the first Play
button on the page" approach once played a different title entirely
after a second movie was added. The token-boundary match
(`' card '` padded with spaces, against a space-normalized `@class`)
only matches an element whose class list contains the EXACT token
`card`, making the scoping deterministic regardless of library size.

**Q4. Describe the exact bug in an earlier version of `HomePage.signOut()` that caused Workflow 4 to fail consistently with a misleading `"Target page... has been closed"`-style error, and how it was actually fixed.**

The "User Menu" button click inside `clickUserMenuItem` had no bounded
timeout. When the avatar dialog was occluding that button, Selenium's
`elementToBeClickable` wait (or Playwright's default actionability wait
in the TypeScript mirror) would hold for its FULL default timeout before
throwing -- meaning a single stuck retry attempt alone could consume a
large fraction of the test's overall time budget. Across up to 10 retry
attempts inside `retryWithOverlayDismissal`, that compounded past the
test's own global timeout, which then tore down the browser mid-retry,
surfacing as a confusing "page/context already closed" error that masked
the real cause. The fix wraps that specific click in an explicit
3-second bound (`WebDriverWait(driver, Duration.ofSeconds(3))` before
clicking, `{timeout: 3_000}` in the Playwright mirror) so a blocked
attempt fails fast and the retry loop can actually cycle multiple times
within the test's real time budget -- confirmed by re-running the test
in isolation afterward, where it dropped from a 1.5-minute timeout to a
13.9-second pass.

**Q5. Why does `HomePage.isTitleVisible()` wrap its wait in `retryWithOverlayDismissal` rather than a single `WebDriverWait`, given the title card isn't itself behind an overlay?**

The card search can race the SAME avatar-dialog timing issue from Q1:
if the dialog appears mid-wait, Jellyfin's own home-view data fetch can
stall behind it, so a plain one-shot wait can time out with the dialog
still open and the card never having had a chance to render --
confirmed live in the Playwright stack specifically. Wrapping the whole
wait (not just the eventual click) in the retry helper means each
attempt re-dismisses any overlay that appeared since the last attempt
before re-checking for the card.

**Q6. Why does `BaseTest` quit the WebDriver in `@AfterMethod` unconditionally, but only capture a screenshot on `ITestResult.FAILURE`?**

Capturing on every run is pure overhead (disk I/O, CI artifact size) for
tests that already demonstrate correctness via passing assertions. A
screenshot is only diagnostically useful at the exact moment something
went wrong, right before the browser state that caused it is torn down
-- which is also why the screenshot capture has to happen in the SAME
`@AfterMethod`, before `driver.quit()` runs, not in some later cleanup
step.

**Q7. ParaBank-style sibling projects in this same portfolio use `WebDriverManager` to resolve browser-driver binaries. What was confirmed directly about Jellyfin's own container before deciding the Java stack needed no equivalent server-side driver management?**

Jellyfin's official Docker image ships no JVM and no `sqlite3` CLI at
all (confirmed by attempting both inside the running container and
getting "command not found") -- there was nothing server-side to manage
a driver binary FOR in the first place. `WebDriverManager` here only
resolves the CLIENT-side `chromedriver`/`geckodriver` binary to match
the locally installed browser, same role it plays in the other projects
in this portfolio; it has no connection to anything inside the Jellyfin
container itself.

**Q8. Why does `Workflow4_SessionLimitsTest` create a second "device" login via a direct API call (`JellyfinApiClient.loginAs`) rather than opening a second real `WebDriver` session?**

The scenario under test is server-side session-limit ENFORCEMENT
(`Policy.MaxActiveSessions`), not anything about how a second browser
renders -- a raw authenticated API login is a faster, more deterministic
way to generate a genuine second `/Sessions` entry and assert on the
real 403 Jellyfin returns once the limit is reached, without the added
flakiness surface of driving two full browser instances through two
independent UI logins for a check that doesn't need a second UI at all.

**Q9. What real, confirmed Jellyfin server crash did the Workflow 1 test design have to work around, and what's the actual mechanism?**

Deleting a user shortly after that user generates a playback-progress
event triggers an unhandled `System.ArgumentException: Invalid user ID`
inside `UserDataChangeNotifier.GetUserDataChangeInfo`'s background timer
callback -- confirmed via the container's own logs and its exit code
(139, SIGSEGV), fatal to the entire Jellyfin process, not just the
request. The workaround is a 3-second delay inserted before
`deleteUser()` in any test that just played content, giving the
background timer's in-flight callback time to complete against a user
that still exists before the delete actually happens.

**Q10. Why does `DbHelper` copy `jellyfin.db`, `jellyfin.db-wal`, and `jellyfin.db-shm` out of the container via `docker cp` rather than querying the live file directly in place?**

Confirmed via a multi-megabyte `.db-wal` sidecar file: Jellyfin's SQLite
database runs in WAL (write-ahead log) mode, meaning recently-committed
data can live in the `-wal` file rather than the main `.db` file at any
given moment. Opening only the main file in place (or from a stale copy
missing the WAL) risks reading data that looks correct but is actually
behind the real state. Copying all three files together as one atomic
snapshot, then querying that snapshot via `sqlite-jdbc`, ensures the
Java process reads a complete, consistent view -- the same approach the
TypeScript stack's `db.ts` takes via Node's built-in `node:sqlite`.
