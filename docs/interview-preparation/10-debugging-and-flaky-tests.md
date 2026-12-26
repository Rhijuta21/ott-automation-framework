# Debugging & Flaky Test Troubleshooting

Grounded in the real, confirmed bugs this project found and fixed during
its own development -- in Jellyfin itself, in Homestead, and in this
project's own test code.

---

**Q1. Walk through the FULL diagnosis of Workflow 4's `signOut()` failure: what did it look like at first, what was tried, what didn't work, and what the actual root cause turned out to be.**

It first presented as the avatar dialog apparently still blocking the
"Sign Out" menu click despite an existing overlay-retry wrapper -- the
natural first hypothesis was that the dismissal logic itself was
failing for this specific screen. A fix was applied re-opening the User
Menu on each retry attempt (`clickUserMenuItem`), which did NOT resolve
it -- the test still failed, now timing out at 1.5 minutes with a
confusing `page.waitForTimeout: Target page, context or browser has been
closed` error. Re-reading that error correctly reframed the problem:
it's a symptom of the TEST's own 90-second global timeout firing and
tearing down the page mid-retry, not a dismissal-logic failure at all.
The actual root cause was that the "User Menu" button click inside the
retry loop had NO bounded timeout -- when blocked by the dialog, it
could wait Playwright's/Selenium's full default timeout (tens of
seconds) on a SINGLE attempt, and across up to 10 retry attempts that
comfortably exceeded the test's real time budget. Bounding that one
click to 3 seconds let the retry loop actually cycle fast enough to
succeed once the overlay genuinely cleared -- confirmed by the test
dropping from a 1.5-minute timeout to a 13.9-second pass.

**Q2. What's the general diagnostic lesson from Q1 about trusting an error message at face value, and where else in this project did the SAME category of mistake (a secondary symptom masking the real cause) show up?**

An error message describes what failed LAST, not necessarily why -- "the
page was already closed" is a true statement about what Playwright
observed, but it's a consequence of the test timeout, not an
independent bug. The general lesson: when a failure mode looks
inconsistent with the code that's supposedly causing it (why would
signOut() itself close the page?), that mismatch is itself a signal to
look one level up, at what ELSE could produce that exact symptom (a
test-level timeout) rather than continuing to debug the apparent
immediate cause. The `#jpf-own-picture` visibility-versus-hit-testing
contradiction (Q4 below) is the other clear instance in this project: a
locator reporting `isVisible() === false` looked like "not blocked,"
when the real signal (what's actually intercepting clicks) required
checking hit-testing, not visibility, directly.

**Q3. Describe the Jellyfin server crash this project found, the exact mechanism, and why it was confirmed as a genuine application bug rather than a test environment issue.**

Deleting a user shortly after that user generates a playback-progress
event triggers an unhandled `System.ArgumentException: Invalid user ID`
inside `UserDataChangeNotifier.GetUserDataChangeInfo`'s background timer
callback -- fatal to the ENTIRE Jellyfin process (confirmed via the
container's own logs showing the exception, and its exit code, 139,
which is the Unix signal for SIGSEGV). This was confirmed as a real
application bug, not a test-environment artifact, specifically because
the crash is reproducible by DIRECT API calls alone (play, then
immediately delete) with no browser or test framework involved at all --
the same sequence crashes the server regardless of what's issuing the
calls. The workaround (a 3-second delay before deleting a user that just
played something) doesn't fix Jellyfin's bug, it just avoids triggering
it, and is documented as such rather than presented as a real fix.

**Q4. Explain the `#jpf-own-picture` contradiction in full: what two SPECIFIC, conflicting signals were observed, and why was the resolution to switch which element the dismissal logic keys off of, rather than to "fix" the contradiction itself?**

Signal one: Playwright's (and Selenium's) own `isVisible()`/`isDisplayed()`
check against `#jpf-own-picture` (the avatar picker's outer panel)
reports `false` -- likely because it's a zero-bounding-box wrapper
element. Signal two: the SAME framework's own hit-testing at that exact
screen coordinate names an element inside `#jpf-own-picture`'s subtree
as the one actually intercepting pointer events -- meaning clicks really
are being blocked by something inside that panel, despite the panel
itself reporting invisible. This isn't a bug in Playwright or Selenium
to "fix" -- it's a genuine property of this specific DOM structure (an
outer wrapper with no rendered box, containing a visually-rendered
child). The correct fix was identifying `#own-picture-sources` (the
INNER picker, which correctly reports visible) as the element to key
dismissal logic off of instead, sidestepping the outer wrapper's
unreliable visibility signal entirely.

**Q5. What was the actual bug behind "the page-wide first Play button," and what made it go undetected until a SPECIFIC change in test data?**

An early version of `clickPlayOnCard` used an unscoped, page-wide "first
Play button" locator, which worked correctly as long as exactly ONE
movie existed in the test library -- there was only one Play button to
find, so "first" and "correct" were accidentally the same thing. The bug
only became visible once a SECOND movie existed (added for a different
workflow's fixture needs), at which point "first in DOM order" and
"the one belonging to the title this test actually wants to play" could
diverge -- confirmed live, it played a different title than requested.
This is a specific instance of a broader pattern: a locator strategy
that happens to work under a narrow test-data assumption can hide a real
scoping bug until that assumption changes.

**Q6. Describe the Workflow 2 "stale client-side cache" flakiness: what did it look like, how was it distinguished from a real intermittent application bug, and how was it fixed?**

A tier-check helper (verifying what library a given user tier can see)
occasionally reported STALE access -- content visible to a lower tier
than it should have been, or vice versa -- when reusing ONE browser page
across multiple successive tier checks within the same test. Jellyfin's
own web client caches library-view data client-side; reusing a page
across checks meant a later check could read a cached view fetched
before the user's access level actually changed server-side. This was
distinguished from a genuine server-side bug by confirming via DIRECT
API calls that the server's OWN access state was correct at every point
checked -- only the REUSED BROWSER PAGE's cached view was stale. The fix
was using a fresh `browser.newContext()`/new driver session for each
tier-check rather than reusing one page across the whole test, which
forces each check to fetch library state fresh rather than read a
client-side cache that predates the access change.

**Q7. When the Java Selenium full suite later showed `Workflow2_SimulatedSubscriptionTest` failing on a `LoginPage.open()` timeout, how was this confirmed as transient flakiness rather than a REGRESSION of the Q6 fix?**

The standard diagnostic in this project is re-running the SAME failing
test in isolation: a test that fails only under full-suite load
(resource contention, timing pressure from other tests running
concurrently or just prior) but passes cleanly alone is transient; a
test that fails CONSISTENTLY alone points to a real, reproducible bug.
Re-running `Workflow2_SimulatedSubscriptionTest` in isolation passed
cleanly (exit 0) -- confirming this specific occurrence was transient
load-related flakiness of the same general class as Q6, not a
regression, without needing to re-investigate the already-understood
root cause from scratch.

**Q8. What's the actual difference in how this project distinguishes "flaky under load" from "a real, consistently-reproducible bug," and why does that distinction matter for deciding whether to keep debugging?**

The concrete test: run the SAME failing test completely in isolation,
with no other tests running concurrently or just before it. If it now
passes reliably, the failure was almost certainly an artifact of shared
load (resource contention, a timing race that only manifests when the
system is busier) rather than a logic bug in the test or application --
documented as flaky, not re-litigated further, unless it recurs with
unusual frequency. If it STILL fails consistently alone (as Workflow 4
did after its first attempted fix, in Q1), that's the signal a real,
undiagnosed bug exists and further investigation is warranted, rather
than attributing it to flakiness and moving on prematurely.

**Q9. Describe the Workflow 6 cleanup-gap bug: how did it surface, and why was fixing "this one run's stale state" insufficient on its own?**

It surfaced as `assertFalse(admin.movieExists(TITLE))` failing at the
very START of a test run, before that run had done anything that could
have created the title -- meaning a PRIOR run's incomplete cleanup
(removing the fixture file from disk but never calling
`refreshLibrary()` afterward to purge the stale catalog entry) had left
Jellyfin's own database inconsistent with the actual filesystem state.
Manually refreshing the library to clear the immediate stale state would
only have fixed THIS occurrence -- the underlying gap in the `finally`
block's cleanup sequence would have reproduced the identical failure the
next time any run failed partway through the test. The actual fix
closed the gap in the cleanup logic itself (always refresh after
removing the fixture, in every exit path), not just the symptom.

**Q10. What's this project's general standing discipline for distinguishing "a real application bug" from "my test/assumption is wrong," and where did that discipline most directly prevent a wrong conclusion?**

Every non-obvious claim is verified via a DIRECT mechanism -- a real API
call, a real database query, a real container-log read, a real browser
interaction -- before being written into code comments or asserted on,
rather than assumed from documentation (which, for both Jellyfin and
Homestead, is sparse) or from a plausible-sounding hypothesis. The
clearest instance is the `MaxParentalRating` investigation (doc 5, Q5):
the initial, reasonable-looking assumption (submit the rating's LABEL)
was directly disproven by a real failed API call, and the correct value
(a numeric score) was confirmed by reading `/plugins/homestead/ratings`
directly rather than guessing at alternate label spellings -- a concrete
demonstration of verifying against the real system rather than
iterating on plausible guesses.
