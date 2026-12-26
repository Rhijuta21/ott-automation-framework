# Test Framework Architecture

Grounded in the repo's overall shape -- two independent UI stacks, a
shared database-validation layer, a dedicated API suite, and a fully
automated, idempotent Docker provisioning pipeline tying them together.

---

**Q1. Why does this project implement every one of the six workflows TWICE, independently, in Selenium Java AND Playwright TypeScript, rather than once?**

Building the same assertion in two different tools against the same
live Jellyfin instance repeatedly surfaced bugs in one stack's
assumptions the other stack's different approach didn't share -- the
avatar-dialog hit-testing contradiction (doc 1, Q2) was first noticed in
one stack and then confirmed as a genuine cross-tool phenomenon by
reproducing it in the other, and the Workflow 4 unbounded-click/masked-
timeout bug (doc 2, Q2) had to be independently diagnosed and fixed in
BOTH stacks, which is a meaningfully different experience each time
(Selenium's `elementToBeClickable` wait versus Playwright's own
actionability-timeout default) even though the underlying application
bug is identical.

**Q2. Describe the full, real chain of what happens when a CI job (or a developer locally) runs `docker compose up -d --wait`, through to a test actually being able to log in -- not just "Jellyfin starts."**

`docker compose up -d --wait --wait-timeout 120` only waits for the
container's own `HEALTHCHECK` (a curl against `/health`) to report
healthy -- it does NOT run Jellyfin's first-run Startup Wizard, create
the Movies library, install the Homestead plugin, generate fixture
clips, or issue an API key. `docker/provision-jellyfin.mjs` does all of
that afterward, purely over Jellyfin's own REST API with zero browser
automation involved: completing `/Startup/*`, creating the library via
`/Library/VirtualFolders`, generating real playable fixture clips with
the container's bundled ffmpeg, installing Homestead via the
`/Repositories` + `/Packages/Installed` endpoints, restarting, and
finally issuing an admin API key via `/Auth/Keys`. Only once that
script completes does a test actually have a working account, library,
and plugin to run against.

**Q3. Why is `provision-jellyfin.mjs` written to be IDEMPOTENT (safe to run against an already-provisioned instance) rather than assuming it only ever runs once against a fresh container?**

CI and local development both need to run the SAME script reliably --
in CI, against a genuinely fresh container every run; locally, often
against a container a developer re-used from a previous session. The
script checks `StartupWizardCompleted` before attempting the wizard
again, checks for the Movies library before creating a duplicate, and
checks container logs for `"Loaded plugin: Homestead"` before
reinstalling it -- each check confirmed, via an actual rerun against an
already-provisioned instance, to correctly skip work rather than
erroring or duplicating state.

**Q4. Describe a concrete bug this idempotency logic itself had, and how it was found and fixed.**

The fixture-tagging idempotency check queried Jellyfin's `/Items`
endpoint WITHOUT requesting the `OfficialRating` field
(`&Fields=OfficialRating`), so on a re-run the script couldn't actually
see whether a fixture had already been tagged with its intended rating
-- it looked untagged even when it wasn't, and got needlessly re-tagged.
Harmless in outcome (re-tagging with the same value is a no-op
functionally) but logically wrong -- the idempotency check wasn't
actually checking the thing it claimed to check. Fixed by adding the
missing `Fields` parameter to the query.

**Q5. Why does `database-validation/` exist as its own standalone directory imported by BOTH `playwright-typescript` and `api-tests`, rather than each project having its own copy of the DB-query logic?**

A single `db.ts` (plus the Java mirror, `DbHelper.java`, used
independently by the Selenium stack since Java modules don't share code
with TypeScript the way two TS workspaces can) means a schema fact
learned once -- e.g. that `UserData.PlaybackPositionTicks` only advances
via periodic client progress pings, while `PlayCount`/`LastPlayedDate`
write immediately on play-start -- is encoded in exactly one place per
language, not duplicated (and potentially drifting) across every
TypeScript project that needs ground-truth DB assertions.

**Q6. What's the actual difference in SCOPE between what `api-tests/` asserts versus what the UI-stack workflow tests assert, given both ultimately call the same Jellyfin server?**

`api-tests/` asserts directly against Jellyfin's REST surface with no
browser involved at all -- status codes, response bodies, and header
requirements (e.g. that a wrong-password login returns 401 while a
missing Authorization header returns 400, confirmed as two genuinely
different status codes via direct calls before writing either
assertion). The UI-stack workflow tests assert on what a real USER
experiences through the rendered web client -- whether a card is
visible, whether a dialog blocks a click, whether a toast appears. Both
layers can be correct independently: a correct API response doesn't
guarantee the web client renders it correctly, and a correctly-rendered
UI doesn't by itself prove the underlying API contract is right.

**Q7. Why does the Homestead plugin's sub-profile model matter architecturally, not just as a UI detail -- what did direct DB inspection confirm about what a "sub-profile" actually IS?**

Confirmed via direct `Users` table inspection: a Homestead sub-profile
is a REAL, separate Jellyfin `Users` row, named
`<masterUsername>_<profileName>`, not a virtual record layered on top
of the master account. This matters for how Workflow 3's parental-
control test is designed: `MaxParentalRatingScore` is set and queried
against that sub-profile's OWN row, the same way it would be for any
independent Jellyfin user account, which is also why the DB-validation
layer's `getUserMaxParentalRatingScore` query needed no special-casing
for sub-profiles versus regular accounts.

**Q8. How does the root `package.json`'s `workspaces` array (`playwright-typescript`, `database-validation`, `api-tests`) actually get used by CI, and why does `selenium-java` intentionally sit OUTSIDE that array?**

A single `npm ci` at the repo root installs and links all three
JavaScript/TypeScript projects, including letting
`playwright-typescript` and `api-tests` import `database-validation` by
its declared package name with no manual path wiring. `selenium-java`
is a completely separate build system (Maven) with its own dependency
resolution (`sqlite-jdbc` via `pom.xml`) -- there's no meaningful way
for npm workspaces to manage a Java project, so CI runs `npm ci` for the
JS side and `mvn` separately for the Java side, as two parallel but
independent install/build steps.

**Q9. Why does this project's Docker setup need no custom multi-stage build (unlike a sibling banking-automation project targeting ParaBank), and what did that difference actually simplify?**

Jellyfin publishes an official, actively-maintained Docker image
directly (`jellyfin/jellyfin:latest`) -- there's no equivalent to
ParaBank's incomplete, deploy-only Dockerfile needing a wrapped build
stage. `docker/docker-compose.yml` references the upstream image
directly; all of this project's OWN value-add work happens at the
provisioning-script layer (`provision-jellyfin.mjs`) instead of at the
image-build layer, which is architecturally simpler but shifts the
"make this actually usable" complexity from Docker-build-time to
first-run-API-automation instead.

**Q10. What's the actual flow of data from a failing Playwright or Selenium test run to the markdown report `ai-agentic-testing` produces, architecturally?**

Both the Playwright suites' `--reporter=json` output and (for Selenium)
a translation of Surefire's XML results feed into the SAME
`failureAnalyzer.ts` entry point, which classifies each failure (via an
offline heuristic, or an LLM call if `ANTHROPIC_API_KEY` is set) and
writes a single markdown report. The analyzer itself has zero
dependency on which stack produced the failure -- it was carried over
nearly verbatim from a sibling banking-automation project with only the
prompt's framing string changed from "banking QA framework" to "OTT
streaming-platform QA framework," confirming the tool's design is
genuinely stack- and domain-agnostic, not accidentally coupled to one
project's specifics.
