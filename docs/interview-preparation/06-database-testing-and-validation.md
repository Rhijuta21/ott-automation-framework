# Database Testing & Validation

Grounded in `database-validation/` -- a shared, ground-truth SQLite
validation layer (`db.ts` / `DbHelper.java`) querying a real snapshot of
Jellyfin's own database, not a mock.

---

**Q1. What database does Jellyfin actually use, confirmed how, and why does this project copy three files out of the container rather than querying in place?**

SQLite, at `/config/data/jellyfin.db` inside the container, running in
WAL (write-ahead-log) mode -- confirmed by the presence of a
multi-megabyte `.db-wal` sidecar file alongside the main `.db` file.
In WAL mode, recently-committed writes can live in the `-wal` file
rather than the main file at any given moment; copying only the main
`.db` file (or querying it in place while Jellyfin is still writing to
it) risks reading a view of the data that's behind the real state. The
fixture (`docker cp`) copies `jellyfin.db`, `jellyfin.db-wal`, AND
`jellyfin.db-shm` together as one atomic snapshot before any query runs.

**Q2. Why does this project use `node:sqlite` (TypeScript) and `sqlite-jdbc` (Java) rather than spinning up its own JDBC/sqlite3 CLI dependency chain the way a sibling banking project does for HSQLDB?**

The Jellyfin container itself has no JVM and no `sqlite3` CLI at all
(confirmed directly: both commands fail with "not found" when attempted
inside the running container) -- unlike the sibling ParaBank-based
project, where `docker exec` into the Tomcat container to run a Java
`SqlRunner` class works because that container already has its own JVM.
With no server-side query capability available, this project instead
copies the raw `.db`/`-wal`/`-shm` files OUT of the container and
queries them with a native driver on the HOST side -- Node's built-in
`node:sqlite` for the TypeScript stack, the `org.xerial:sqlite-jdbc`
Maven dependency for the Java stack.

**Q3. Describe the exact distinction `getPlaybackUserData()` surfaces between `PlayCount`/`LastPlayedDate` and `PlaybackPositionTicks`, and why a test design that ignored this distinction would be wrong.**

Confirmed via direct repeated querying across a short test-playback
window: `PlayCount` and `LastPlayedDate` in the `UserData` table write
IMMEDIATELY the moment playback starts. `PlaybackPositionTicks`, by
contrast, only advances via periodic client-side progress pings sent
during playback -- a short test window (seconds, not minutes) can
legitimately leave `PlaybackPositionTicks` at 0 even though playback
genuinely started and is being correctly tracked by the other two
fields. A test asserting `PlaybackPositionTicks > 0` after a brief test
playback would be asserting something that isn't guaranteed to be true
even when the feature works correctly -- the DB-validation test instead
asserts on `PlayCount`/`LastPlayedDate`, the fields that DO reliably
reflect a short playback session.

**Q4. What's the real, confirmed structure of a Homestead sub-profile at the database layer, and why did this matter for designing `getUserMaxParentalRatingScore`?**

A Homestead sub-profile is a genuine, separate row in the `Users` table,
named `<masterUsername>_<profileName>` -- confirmed by direct query
after creating one via the API and finding it as its own distinct row,
not a child record of the master account in some separate table.
`getUserMaxParentalRatingScore` queries `MaxParentalRatingScore` against
that row the exact same way it would for any independent user account,
with no special-casing needed for "this happens to be a sub-profile" --
a direct consequence of sub-profiles being real `Users` rows rather than
a virtual layer Homestead manages separately.

**Q5. Why does this project query `GET /plugins/homestead/ratings` rather than assuming a rating label like `"G"` maps directly to the DB column's expected value, and what concrete API failure proved this assumption wrong?**

Submitting `MaxParentalRating="G"` to Homestead's own create/update
endpoints was rejected with "That isn't an age limit." -- confirmed live
via a direct failed API call, not assumed from documentation (Homestead
has very little). Querying `/plugins/homestead/ratings` directly
revealed the endpoint (and by extension, the underlying
`MaxParentalRatingScore` column) actually expects the rating's numeric
SCORE as a string (`"0"` for G/TV-G/Approved), not the label -- the kind
of mapping that has to be confirmed against the real system rather than
inferred from a plausible-sounding field name.

**Q6. Describe the ESM resolution bug this project's own `db.ts` hit, and why it specifically required a SECOND `package.json`, not just a fix to the importing project's config.**

Node resolves `import.meta.url`/ESM semantics PER FILE, against the
NEAREST `package.json` to that specific file -- not the importing
project's `package.json`. `playwright-typescript/package.json` already
declared `"type": "module"`, but `db.ts` itself lives in a sibling
directory (`database-validation/`) with no `package.json` of its own at
the time, so Node's resolution for that FILE specifically still failed.
The fix required adding a minimal `database-validation/package.json`
(purely to declare `"type": "module"` for that directory), confirmed by
the import failing before that file existed and succeeding immediately
after.

**Q7. Why does `db-validation.spec.ts`'s playback test need the same 3-second pre-delete delay documented in doc 1/Q9, even though it's asserting on the DATABASE, not driving the UI?**

The underlying Jellyfin server crash (an unhandled
`ArgumentException: Invalid user ID` inside
`UserDataChangeNotifier`'s background timer, fatal to the whole process)
is triggered by DELETING a user shortly after that user generates a
playback event -- it has nothing to do with which test harness is
asking for the delete. Any test, UI-driven or DB-validation-only, that
plays content and then deletes that same user needs the identical
workaround, because the crash lives entirely in Jellyfin's own
background-timer code, not in anything specific to how a given test
reached that state.

**Q8. What does the `fixture content ratings match what the parental-control workflow depends on` DB-validation test actually verify, and why is it a genuinely separate test from Workflow 3's own UI-level assertion?**

It queries `getItemOfficialRating()` directly against the fixture movies
Workflow 3 relies on, confirming their `OfficialRating` values in the
database are actually what the parental-control test's DESIGN assumes
them to be (e.g. that a given fixture really is tagged above a
restricted sub-profile's rating ceiling). This is deliberately separate
from Workflow 3's own UI assertion (which only proves "the restricted
profile doesn't see this card") because a UI-only test could pass for
the WRONG reason -- e.g. if the fixture's rating tag were silently
missing or wrong, a card might not render for an unrelated reason, and
the UI test alone couldn't distinguish "correctly filtered by rating"
from "coincidentally absent for some other reason."

**Q9. Why is `database-validation` intentionally designed with NO write-capable public API beyond what's needed for test setup convenience -- what's the actual boundary?**

Every exported function (`userExists`, `getUserMaxActiveSessions`,
`getUserMaxParentalRatingScore`, `getItemOfficialRating`,
`getPlaybackUserData`) is a read-only query. All actual STATE CHANGES
(creating users, setting policy, installing plugins) go exclusively
through Jellyfin's own REST API via `JellyfinApiClient`, never through a
direct database write. This keeps the DB-validation layer honest as a
ground-truth CHECK on what the real application did via its real API,
rather than a shortcut that could silently diverge from what the
application itself would actually produce through its normal code
paths.

**Q10. If asked "how do you know your database assertions aren't just checking that your OWN test code worked, rather than that Jellyfin itself behaved correctly" -- what's this project's concrete answer?**

Every DB-validation test asserts on state produced by a REAL Jellyfin
API call or a REAL UI action (a real `/Startup/User` registration, a
real Homestead `/create` call, a real browser click on Play) -- never on
state the test itself wrote directly to the database. The DB layer only
READS; it can't produce a false-positive by having written the value
it's then confirming exists, because it never writes anything. A test
passing therefore specifically confirms Jellyfin's OWN API/UI call
produced the expected persisted state, not that the test's own setup
code did.
