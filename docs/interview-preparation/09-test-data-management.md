# Test Data Management

Grounded in `test-data/userFactory.ts` / `AccountFactory.java`,
`mediaLibraryManagement.ts`/`MediaFileOps.java`'s real generated video
fixtures, and `provision-jellyfin.mjs`'s idempotent fixture-tagging
logic.

---

**Q1. Why does `randomAccount()`/`AccountFactory.randomAccount()` generate a fresh, randomly-named user account per test rather than every test sharing a small pool of fixed accounts?**

Several workflows mutate shared, account-scoped state directly
(`MaxActiveSessions`, `MaxParentalRatingScore`, library access policy) --
a shared fixed account would mean one test's policy change could bleed
into another test's assertions, especially given tests can run
concurrently in the API suite (`fullyParallel: true`). A fresh,
randomly-named account per test, created and torn down independently,
means each test's state is provably isolated regardless of execution
order or concurrency.

**Q2. Describe the real bug in `Workflow6_ContentManagementTest`/`workflow6.spec.ts` that used FIXED names (`FOLDER_NAME`, `TITLE`, `FILE_NAME`) rather than randomized ones, and what concrete failure it caused.**

Unlike the account factory, Workflow 6's fixture folder/file/title names
are intentionally fixed constants (there's no need to randomize a
content-management fixture the way there is for accounts). The actual
bug was in CLEANUP, not naming: the test's `finally` block removed the
fixture file from disk but never called `admin.refreshLibrary()`
afterward -- so a run that failed AFTER cataloguing the fixture (but
before completing its removal assertions) left a stale catalog entry in
Jellyfin's own database. A LATER run's very first assertion
(`expect(await admin.movieExists(TITLE)).toBe(false)`) then failed
against state from a PRIOR run's incomplete cleanup -- confirmed live:
exactly this sequence occurred after fixing an unrelated bug, re-running
the suite, and hitting this precondition failure on the next run.

**Q3. How was the stale-fixture state from Q2 actually diagnosed as "leftover from a prior failed run" rather than "a new bug in the current run"?**

The failing assertion was `assertFalse(admin.movieExists(TITLE))` at the
very START of the test, before the test itself had done anything that
could have created that title -- meaning whatever created it had to
predate this specific run. Correlating that with the PRECEDING run's
failure (which had failed AFTER `fileAdded = true` and a library refresh
had already catalogued the title, but before reaching the removal step)
confirmed the stale state was inherited, not newly introduced. The fix
was then to both clean up the currently-stale state manually and close
the gap in the `finally` block (refresh the library immediately after
removing the file, in EVERY exit path, not just the successful one) so
a future failed run can't leave the same kind of orphaned catalog entry
behind.

**Q4. Why does `addMovieFile()` generate a REAL, playable video fixture via ffmpeg at test-run time rather than committing a small pre-made video file to the repository?**

A generated fixture (a short tone at a specified frequency/duration,
produced by the container's own bundled `/usr/lib/jellyfin-ffmpeg/ffmpeg`)
means no binary asset bloats the git repository, and the exact `ffmpeg`
build used to generate the fixture is GUARANTEED to be compatible with
whatever that same container's own transcoding pipeline expects --
there's no risk of a committed file encoded with some other
tool/codec version behaving subtly differently under Jellyfin's own
playback pipeline than a file it generated itself.

**Q5. What specific idempotency bug existed in `provision-jellyfin.mjs`'s fixture-rating-tagging logic, and what concrete (if harmless) effect did it have?**

The idempotency check queried Jellyfin's `/Items` endpoint WITHOUT
requesting the `OfficialRating` field via `&Fields=OfficialRating` --
meaning on a re-run, the script couldn't actually see whether a fixture
had already been tagged, so it looked untagged even when it wasn't and
got needlessly re-tagged with the same value. The effect was harmless in
outcome (re-tagging with an identical value changes nothing
functionally) but revealed the idempotency check wasn't actually
checking the thing it claimed to -- fixed by adding the missing `Fields`
parameter.

**Q6. Why does `MaxParentalRatingScore` get set using a numeric SCORE string rather than a rating label, and how does this project's test data for Workflow 3 actually encode that correctly?**

Confirmed via a direct failed API call (`"That isn't an age limit."`
when submitting the label `"G"`) and then `GET /plugins/homestead/ratings`,
which revealed the endpoint expects the rating's numeric score as a
string. Workflow 3's test data (the fixture movies' assigned
`OfficialRating` values, and the restricted sub-profile's own
`MaxParentalRatingScore`) is built entirely around these confirmed
numeric scores, with the DB-validation layer's
`getItemOfficialRating()` test (doc 6, Q8) existing specifically to
catch a future regression where a fixture's rating silently stopped
matching what the parental-control test design assumes.

**Q7. Why does `createHomesteadSubProfile` accept an explicit list of `enabledFolderIds` rather than defaulting every new sub-profile to full library access?**

Workflow 3's entire scenario depends on a sub-profile having DELIBERATELY
restricted library access (paired with a parental-rating ceiling) --
defaulting to full access would require every test to explicitly
NARROW access afterward, when the actual test scenario needs the
opposite: starting from a known-restricted baseline and confirming
exactly what that restriction does and doesn't allow. Requiring the
caller to specify access explicitly makes the test's actual precondition
visible at the call site rather than hidden behind a default that has to
be separately overridden.

**Q8. Describe the real difference in test-data lifecycle between `database-validation`'s snapshot files (`jellyfin-snapshot.db`/`-wal`/`-shm`) and the actual Jellyfin fixtures (movies, user accounts).**

The snapshot files are EPHEMERAL, regenerated fresh on every
`DbHelper`/`db.ts` query call via a new `docker cp` -- they're not test
data in their own right, just a point-in-time copy used to run one or a
few queries before being overwritten by the next copy. The real
fixtures (movie files, user accounts, sub-profiles) live INSIDE the
running Jellyfin container/database and persist across a single test's
lifetime (created in setup, asserted against, torn down in cleanup) --
genuinely different lifecycles that happen to both be called "test
data" loosely.

**Q9. Why does `.gitignore` need to explicitly cover the DB snapshot files (`*.db`, `*.db-wal`, `*.db-shm`) specifically, beyond the generic `node_modules`/`target` entries?**

These files are generated as a BYPRODUCT of running `db-validation.spec.ts`/
`DbValidationTest.java` locally (each query call does a fresh
`docker cp`) -- without an explicit ignore rule, a developer who ran the
DB-validation suite locally even once would see these binary snapshot
files show up as untracked changes in every subsequent `git status`,
and accidentally committing a snapshot of a real (if test) database
state is exactly the kind of incidental artifact that shouldn't end up
in version control.

**Q10. What would be LOST if this project's test-data factories (`randomAccount`, `randomProfileName`) used a fixed, restarting-every-run sequence instead of genuine randomness?**

A fixed sequence (e.g. always starting from `user1` on every run) would
collide directly with leftover state from a PREVIOUS run that failed to
clean up -- the exact class of bug in Q2/Q3, just for accounts instead
of a fixed content fixture: a run that crashed before deleting `user1`
would leave it existing, and the next run's `user1` would then collide
with it instead of being independent. It also matters for the API suite's `fullyParallel: true` execution
(doc 5, Q9): multiple concurrently-running tests calling the factory at
the same moment need names that don't collide with EACH OTHER either,
which only genuine per-call randomness guarantees without coordinating
a counter across workers.
