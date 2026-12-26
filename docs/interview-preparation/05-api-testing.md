# API Testing

Grounded in `api-tests/` -- 22 tests against Jellyfin's real public REST
surface, no browser involved -- and `JellyfinApiClient`, the shared
authenticated-session client both the API suite and both UI stacks
build on.

---

**Q1. What authentication scheme does Jellyfin 12.4 actually require, and what TWO alternatives were tried first and confirmed to fail?**

A `MediaBrowser Client="...", Device="...", DeviceId="...",
Version="...", Token="..."` Authorization header -- confirmed required
on EVERY call, including the `/Startup/*` wizard routes and the login
call itself (which can't use a token yet, so it sends the header
without a `Token` field). Both `X-Emby-Token` as a header and `api_key`
as a query parameter were tried first (both are documented,
historically-valid Jellyfin auth mechanisms in older versions or other
contexts) and confirmed, via direct calls returning unauthorized
responses, to be rejected by this specific server version.

**Q2. Describe the exact two status codes confirmed for a bad login attempt, and why asserting the SPECIFIC code matters rather than just asserting "not 200."**

A wrong password against a real username returns 401; a request MISSING
the Authorization header entirely returns 400 -- two genuinely different
codes for two genuinely different failure classes, confirmed live by
making both calls directly before writing either assertion. Asserting
"not 200" would pass for either case and silently tolerate a REGRESSION
where Jellyfin started returning the wrong specific code for one of
these two distinct failure modes -- the kind of regression a real client
integration might depend on distinguishing (e.g. to decide whether to
prompt for a password retry versus a client configuration bug).

**Q3. Jellyfin's entire first-run Startup Wizard, library creation, and plugin installation are automated via pure REST calls in `provision-jellyfin.mjs`, with zero browser automation. What specifically was confirmed about this BEFORE committing to that approach?**

An earlier-session assumption held that Homestead's plugin installation,
at minimum, would require driving the web-based first-run wizard UI.
Direct testing against a fresh container disproved that: `GET/POST
/Startup/Configuration`, `POST /Startup/User`, `POST
/Startup/RemoteAccess`, and `POST /Startup/Complete` fully complete the
wizard; `POST /Library/VirtualFolders` creates the Movies library
(confirmed the target directory must already exist server-side first);
and `GET/POST /Repositories` (a full-list replace, not an append) plus
`POST /Packages/Installed/{name}?repositoryUrl=...` installs Homestead
-- all confirmed working end-to-end against a genuinely fresh container
across three separate full runs, including one bug-fix cycle.

**Q4. How does `ensureApiKey()` actually retrieve the value of a newly-issued API key, given `POST /Auth/Keys` itself doesn't return it?**

`POST /Auth/Keys?app=...` creates the key server-side but its response
doesn't include the key's own value. The script then calls `GET
/Auth/Keys`, which lists all issued keys, and matches by the `AppName`
field it just supplied to the POST call to find the corresponding
entry's actual key value -- a two-step create-then-list-and-match flow,
not a single call.

**Q5. `MaxParentalRating` on Homestead's `/plugins/homestead/create` and `/plugins/homestead/update*` endpoints rejected a request with "That isn't an age limit." What was the actual mistake, and how was the correct value determined?**

The request sent the rating's LABEL (e.g. `"G"`) as the value. Calling
`GET /plugins/homestead/ratings` directly revealed the endpoint actually
expects the rating's numeric SCORE as a string (e.g. `"0"` for
G/TV-G/Approved) -- confirmed by reading that endpoint's real response
and then successfully resubmitting with the score value instead of the
label, rather than guessing at alternate label spellings.

**Q6. Why does `/Library/Refresh` need to be asserted in BOTH directions (newly-added files get catalogued; removed files get purged) rather than assuming the second direction "obviously" follows from the first?**

A library scanner that adds new content on refresh doesn't necessarily
also clean up catalog entries for content that's disappeared -- those
are two independently-implementable behaviors, and assuming one implies
the other would be an unverified assumption. Both directions were
confirmed live and independently: Workflow 6 adds a real fixture file,
refreshes, and polls for it to appear; then removes the file, refreshes
again, and polls for the catalog entry to be purged -- asserting the
ACTUAL behavior in both directions rather than inferring the second from
the first.

**Q7. What does `PlaybackInfo` returning a cached-metadata 200 for a file that no longer exists on disk reveal about the correct layer at which to assert "playback is broken" via the API?**

Calling `PlaybackInfo` for a title whose file was renamed away still
returned 200 with the prior metadata -- confirmed live, this endpoint
doesn't itself validate the file's current existence. The genuinely
correct API-level signal is one layer deeper: the actual stream request
(`/Videos/{id}/stream...`) returns 404 for that same broken file. A test
asserting only on `PlaybackInfo`'s status code would pass even against a
fully broken fixture, which is exactly the trap this project's API
tests were written to avoid by asserting on the stream endpoint
directly instead.

**Q8. Describe the real difference between `Policy.MaxActiveSessions` enforcement and a theoretical client-side-only device limit, and what specifically proves it's server-enforced.**

A second device's login attempt while the limit is already reached
returns a genuine 403 directly from Jellyfin's own `/Users/AuthenticateByName`
endpoint -- confirmed via a raw API call with no UI involved at all,
meaning the enforcement happens server-side regardless of which client
is asking. It is also confirmed to be freed ONLY by an explicit
`/Sessions/Logout` call, not by mere client-side inactivity -- a session
that's simply gone idle (no requests, browser tab closed) still counts
against the limit until a real logout call is made, confirmed by
leaving a session idle and observing the limit still enforced against a
subsequent login attempt.

**Q9. Why does the API suite create a fresh, randomly-named user account per test (`createUser`/`deleteUser` in `apiClient.ts`) rather than sharing one fixed test account across the whole suite?**

`fullyParallel: true` means multiple tests can run concurrently against
the server at the same time -- a shared account would let one test's
state changes (session count, parental rating, library access) bleed
into another concurrently-running test's assertions, producing flaky,
order-dependent failures. A fresh account per test, created and torn
down independently, means each test's assertions are only ever about
state IT created, regardless of what else is running concurrently.

**Q10. What's the actual mechanism Jellyfin's web client itself relies on that this project's API tests verify directly, regarding how a sub-profile's library visibility is determined?**

Homestead sub-profiles are real, independent Jellyfin `Users` rows, each
with their OWN `Policy` (including `EnabledFolders`/library access and
`MaxParentalRatingScore`). The API tests call
`setLibraryAccess`/`createHomesteadSubProfile` directly and then assert
on what that sub-profile's OWN authenticated session sees via
`/Items` or `/Views`, confirming library-visibility enforcement happens
at the real Jellyfin user-policy layer the API exposes directly -- not
some Homestead-specific filtering layer sitting in front of the
standard API that only the web client happens to respect.
