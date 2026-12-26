# Playwright Fundamentals

Grounded in `playwright-typescript/` -- fixtures, page objects, and six
Jellyfin streaming workflows, plus `api-tests/`, a fully-parallel
API-only Playwright project with no browser involvement at all.

---

**Q1. Every Homestead-overlay locator in `homesteadOverlays.ts` is scoped with both `:visible` AND `.first()`. Why both, and what breaks if either is dropped?**

Jellyfin's web client is confirmed (separately, for the login fields) to
leave stale, hidden view instances with DUPLICATE ids in the DOM across
hash-route navigation -- a bare `page.locator('#id')` can resolve to more
than one element, and Playwright's strict mode throws the instant
`.isVisible()` or an action is attempted against a multi-element locator.
`:visible` filters out the inert duplicates; `.first()` is still needed
on top because `:visible` alone doesn't guarantee exactly one match if,
in some state, more than one copy is genuinely visible at once. Dropping
`:visible` reintroduces the strict-mode exception; dropping `.first()`
leaves that exception possible even with `:visible` applied.

**Q2. What specific unbounded-timeout bug did `HomePage.clickUserMenuItem` have, and how did bounding one click fix a test that was failing with a misleading "page...closed" error?**

The "User Menu" button click inside the retry loop had no explicit
timeout, so when the avatar dialog was occluding it, Playwright's
default ~30-second actionability wait applied to that single click. One
stuck attempt could consume a third of the entire test's time budget;
across the retry loop's up to 10 attempts, that exceeded the test's own
global timeout, which tore the page down mid-retry -- surfacing as
`page.waitForTimeout: Target page, context or browser has been closed`,
a symptom of the test timeout firing, not the real root cause. Adding
`{ timeout: 3_000 }` to that one click let a blocked attempt fail fast,
so the retry loop could actually cycle enough times within the real
budget to succeed once the overlay cleared -- confirmed by the test
dropping from a 1.5-minute timeout to a 13.9-second pass after the fix.

**Q3. Why does `retryWithOverlayDismissal` call `dismissHomesteadOverlaysIfPresent` BEFORE each attempt rather than only once before the loop starts?**

Both Homestead overlays appear on a non-deterministic delay relative to
the screen that triggers them -- confirmed live, they can render seconds
after a page has already finished its own load. A single dismissal pass
before the loop would miss an overlay that appears mid-retry, between
one failed attempt and the next. Re-checking on every iteration means
the loop adapts to an overlay that shows up late, not just one present
at the very start.

**Q4. Why is `database-validation` declared as its own npm package (`package.json` with `"type": "module"`) even though it has zero of its own npm dependencies?**

Node resolves `import.meta.url`-style ESM semantics per FILE, against
the NEAREST `package.json` to that file -- not the importing project's
`package.json`. `playwright-typescript/package.json` already declaring
`"type": "module"` wasn't sufficient on its own for `db.ts` to resolve
correctly when imported from that workspace, because `db.ts` lives in a
sibling directory with no `package.json` of its own at the time. Adding
a minimal `database-validation/package.json` (purely to declare
`"type": "module"` for that directory) fixed the resolution -- confirmed
by the import failing before this file existed and succeeding after.

**Q5. What broke when this project's pre-existing per-folder `node_modules` directories were left in place after converting the repo to npm workspaces, and how was it diagnosed?**

`npx tsc --noEmit` from the repo root printed "This is not the tsc
command you are looking for" -- npm's workspace hoisting (lifting a
shared dependency like `typescript` up to the root `node_modules/.bin/`)
doesn't happen cleanly when a workspace member already has its OWN
`node_modules` from before workspaces were configured; npm treats the
existing local copy as already satisfied and skips hoisting it. The fix
was a full clean -- `rm -rf node_modules package-lock.json` at the root
AND inside every workspace member -- followed by a single fresh
`npm install` from the root, which then hoisted correctly (confirmed:
`tsc` resolved and both workspaces' type-checks passed with exit 0
afterward).

**Q6. Why does `playwright.config.ts` for the Jellyfin workflow suite set `workers: 1`, while `api-tests/playwright.config.ts` sets `fullyParallel: true`?**

Homestead's profile-switching and avatar-dialog UI has confirmed
concurrency flakiness under parallel execution -- multiple browser
contexts hitting the same Homestead-managed account state at once
produced flaky, hard-to-reproduce overlay timing issues that didn't
occur running sequentially. The API suite makes no browser calls at
all, only direct REST requests against independent, randomly-generated
user accounts per test, so there's no shared UI state for concurrent
tests to race against -- confirmed safe to parallelize freely.

**Q7. Why does `JellyfinApiClient.loginAs` accept an explicit `deviceId` parameter rather than generating a random one internally on every call?**

Workflow 4 (session/device limits) needs to log in as the SAME account
from what Jellyfin's server considers two DIFFERENT devices in order to
exercise `MaxActiveSessions` enforcement meaningfully -- if every login
call generated its own random device ID internally, a test couldn't
control whether two logins look like the same device re-authenticating
or two genuinely distinct devices, which is exactly the distinction the
test needs to assert against.

**Q8. Describe what the `mediaFileFault.ts` / `mediaLibraryManagement.ts` fixtures actually do under the hood, and why they shell out to `docker exec` rather than manipulating files via a mounted host path.**

`breakMediaFile`/`restoreMediaFile` run `docker exec ... mv` to rename a
movie file inside the running container (simulating a file going
missing without touching Jellyfin's catalog), and
`addMovieFile`/`removeMovieFolder` use the container's OWN bundled
`ffmpeg` (`/usr/lib/jellyfin-ffmpeg/ffmpeg`) to generate real,
playable fixture clips directly inside its media volume. Operating
entirely inside the container (rather than assuming a host bind-mount
path) means these fixtures work identically regardless of how the
volume is actually backed on the host, and guarantees the exact `ffmpeg`
build Jellyfin itself uses to transcode is the same one generating the
test fixtures.

**Q9. Why does `homePage.ts`'s `clickPlayOnCard` wrap the initial card-WAIT in `retryWithOverlayDismissal`, not just the later hover/click steps?**

An earlier version only wrapped the hover and click actions, not the
preceding wait for the card to exist at all -- which raced the SAME
non-deterministic avatar-dialog appearance described in Q3: if the
dialog appeared while the initial wait was still running, home's own
data fetch could stall behind it, and the wait would time out with the
dialog still open, before the click-wrapping retry logic ever got a
chance to run. Moving the wait itself inside the retry wrapper means a
dialog that appears mid-wait gets dismissed and the wait retried, not
just the click.

**Q10. What specifically was CONFIRMED about Jellyfin's `PlaybackInfo` endpoint returning a cached-metadata 200 even for files that no longer exist on disk, and why does Workflow 5 assert on something other than that endpoint's status code?**

Calling `PlaybackInfo` against a title whose underlying file had been
renamed away (simulating a missing file) still returned a 200 with the
same metadata as before -- confirmed live, it does not itself validate
file existence. The REAL failure signal only appears one layer deeper:
the actual stream request (`/Videos/.../stream...`) returns 404, and at
the UI level, a genuine "Playback Error / Playback failed due to a
fatal player error" toast appears with no `<video>` element ever
created and no navigation to the player view. Workflow 5 asserts on
that real toast and the absence of a `<video>` element, not on
`PlaybackInfo`'s status code, because the latter would pass even on a
genuinely broken file.
