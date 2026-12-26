# Page Object Model & Design Patterns

Grounded in `pages/` (both stacks) and the shared overlay-retry fixtures
(`homesteadOverlays.ts` / `HomesteadOverlays.java`) that every page
object built on top of them depends on.

---

**Q1. Why does overlay-dismissal logic live in a standalone fixture (`homesteadOverlays.ts`) rather than as a private method on `HomePage` or `LoginPage`?**

Homestead's dialogs attach outside Jellyfin's normal view router --
confirmed live, they survive a hash-route change from `#/home` to
`#/login` and still trap clicks on the NEXT screen. Both `LoginPage`
(profile gate appears on every login) and `HomePage` (both the gate and
the avatar picker can reappear during profile-switching) need the exact
same dismissal logic. Putting it on one page object and having the
other either duplicate it or awkwardly depend on a sibling page class
would be the wrong ownership boundary; a standalone fixture both page
objects depend on is the correct shape for logic that isn't actually
owned by either view.

**Q2. Describe the retry-wrapper pattern (`retryWithOverlayDismissal`) this project uses repeatedly, and why a plain `try/catch` around a single attempt wasn't sufficient.**

It re-dismisses overlays and re-attempts an arbitrary action up to N
times (default 10), sleeping briefly between attempts. A single
try/catch only handles an overlay present at the moment the action is
FIRST attempted; both Homestead dialogs are confirmed to appear on a
non-deterministic delay, meaning an overlay can show up mid-action or
between one failed attempt and a hypothetical single retry. The pattern
generalizes to "keep re-checking for the obstacle and re-trying" rather
than "check once, retry once," which is why it wraps everything from a
single click (`switchToProfile`) to a longer wait-then-click sequence
(`clickPlayOnCard`).

**Q3. What specific defect did `clickUserMenuItem`'s FIRST version have (wrapping only the menu-OPEN click, not the menu-ITEM click), and what did the fix change structurally, not just the bound timeout from doc 2?**

The original version wrapped opening the User Menu in the retry helper,
but the subsequent click on the actual menu item (e.g. "Sign Out") was
unwrapped -- so if the avatar dialog appeared in the gap between the
menu successfully opening and the item click running, that click could
be permanently blocked with no retry logic covering it at all.
Structurally, the fix doesn't just wrap the item click too -- it makes
the WHOLE open-then-click sequence re-entrant: each retry attempt
re-checks whether the menu item is already visible (meaning the menu is
already open from a prior attempt) before deciding whether re-opening
the menu is even necessary, since re-dismissing an overlay via Escape
can itself close an already-open menu as a side effect.

**Q4. Why does `HomePage.playTitle()` call a PRIVATE `clickPlayOnCard()` rather than exposing title/card-scoping logic directly to test files?**

Keeping the card-scoping XPath (the exact-class-token ancestor match
from doc 1, Q3) private to the page object means every test calls the
same semantic action (`playTitle(title)`) without needing to know, or
re-derive, the specific DOM-scoping trick that makes it reliable with
more than one movie in the library. If that scoping strategy ever needs
to change again, it changes in exactly one place rather than in every
test file that plays a title.

**Q5. `HomePage` exposes both `playTitle()` (asserts a `<video>` element appears) and `attemptPlayTitle()` (performs the identical click, asserts nothing). Why have both instead of one method with a boolean flag?**

Workflow 5 (playback failure recovery) needs to click Play on a title
whose underlying file is genuinely broken, where Jellyfin correctly
fails to produce a `<video>` element at all -- asserting success there
would be asserting the WRONG thing. Two distinctly-named methods make
the intent obvious at the call site (`attemptPlayTitle` signals "this
might legitimately fail, don't assert success here") rather than a
single method whose behavior silently changes based on a boolean
argument a reader has to go look up.

**Q6. Why does `JellyfinApiClient` exist as a class with a `.dispose()` method rather than a set of free-standing exported functions?**

Each instance holds its own authenticated session state (an admin or
user token, a device ID) across multiple calls within one test --
`forAdmin()` constructs an authenticated client once, and subsequent
calls (`createUser`, `refreshLibrary`, `movieExists`, etc.) reuse that
session rather than re-authenticating on every call. `.dispose()` exists
specifically to log that session out cleanly at the end of a test,
which matters directly for Workflow 4: a session left dangling instead
of properly logged out would itself count against `MaxActiveSessions`
in a later test run against the same account.

**Q7. What design decision does `JellyfinApiClient`'s `JellyfinApiException` (with a public `statusCode` field) enable that a generic thrown error wouldn't?**

Workflow 4 needs to assert specifically that a second-device login is
rejected with a genuine 403 (session-limit reached), not just "some
error was thrown" -- a generic exception would require parsing the error
message string to recover the status code, which is fragile the moment
Jellyfin's own error text changes wording. Exposing `statusCode` as a
typed field on the exception lets the test assert
`exception.statusCode === 403` directly and robustly.

**Q8. Describe the actual shape of `switchToProfile()` and why it asserts the profile-gate overlay appearing, THEN disappearing, rather than just clicking a profile card and moving on.**

Clicking "Switch Profile" from the User Menu genuinely re-opens the SAME
gate overlay used at login time -- confirmed live, it's not a separate,
differently-shaped UI for mid-session switching. The method first waits
for that gate to actually appear (confirming the click genuinely
triggered the switch flow, not a no-op), clicks the target profile's
card, then waits for the SAME gate to disappear (confirming the switch
genuinely completed) -- both waits matter independently, since a click
that silently failed to open the gate at all would otherwise look
identical, at the "click the card" step, to one where the gate simply
never rendered in time.

**Q9. Why is `expectMoviesLibraryHidden()` a dedicated method rather than tests directly asserting on an absent locator inline?**

Asserting the ABSENCE of something is a slightly different semantic
operation than asserting presence -- it needs to actively confirm
`findElements(...)` returns empty rather than waiting for visibility
(which would never resolve for something genuinely absent, and risks
the assertion just timing out generically instead of failing with a
clear message). A dedicated method encodes that "confirmed absent, not
just never found in time" distinction once, with a clear
`AssertionError` message, rather than every caller needing to get that
subtlety right independently.

**Q10. What's the actual boundary between what a page object does and what a test file does in this project's design -- concretely, using `Workflow6_ContentManagementTest`'s `finally` block as the example?**

Page objects own UI interaction mechanics (clicking, waiting, scoping
locators); they do NOT own test-level orchestration like cleanup
ordering. `Workflow6_ContentManagementTest`'s `finally` block (remove
the fixture file, THEN refresh the library, THEN delete the test user)
lives in the TEST file, not in `MediaFileOps` or `HomePage`, because
that specific sequencing is this test's own responsibility to get
right -- and when it was initially missing the post-removal library
refresh (confirmed live: a run that failed mid-test left a stale
catalog entry that broke a LATER run's precondition), the fix belonged
in the test's cleanup logic, not in a page object or fixture that has
no business deciding when a test's cleanup is "done."
