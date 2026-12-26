# CI/CD for Test Automation

Grounded in `.github/workflows/` -- three workflows plus a shared
`setup-jellyfin` composite action wrapping the project's own idempotent
provisioning script.

---

**Q1. Why does this project split CI into three separate workflows (`pr-checks.yml`, `e2e-tests.yml`, `nightly-regression.yml`) instead of one that does everything?**

Different feedback-speed requirements for different kinds of problems.
`pr-checks.yml` catches a TypeScript type error or a Java compile
failure in well under a minute with no Docker involved at all.
`e2e-tests.yml` is the real functional gate -- all six workflows in both
stacks, the API suite, and the DB-validation suite, Chromium-only, on
every push/PR, which is slower (a full Jellyfin container has to be
provisioned first) but still a reasonable wait for a PR.
`nightly-regression.yml` pays the full cost of cross-browser AND
cross-Selenium-browser coverage once a day, because most real
regressions aren't browser-specific, so gating every PR on the full
matrix would be mostly wasted time for marginal extra confidence.

**Q2. Describe exactly what the `setup-jellyfin` composite action does, and why it's a composite action rather than repeated steps in each workflow file.**

Two steps: `docker compose up -d --wait --wait-timeout 120` (waits for
the container's own healthcheck), then running
`docker/provision-jellyfin.mjs` and capturing the admin API key it
prints (`JELLYFIN_ADMIN_API_KEY=...`) into `$GITHUB_ENV` so later steps
can read it. Three separate workflows all need a fully-provisioned
Jellyfin instance before their test steps can run -- duplicating those
two steps (and any future change to provisioning) across three files is
exactly what a composite action exists to avoid; each workflow
references it once as `uses: ./.github/actions/setup-jellyfin`.

**Q3. Why does `setup-jellyfin` need a SECOND step beyond `docker compose up --wait`, when the sibling ParaBank project's equivalent action is a single line?**

ParaBank's Docker image is fully self-configuring once its container
healthcheck passes. Jellyfin's is NOT -- the container being healthy
only means the web server itself is up; the Startup Wizard, Movies
library, Homestead plugin, fixture clips, and admin API key all still
need to be created via `provision-jellyfin.mjs` afterward (doc 3, Q2).
The composite action's second step exists specifically because
Jellyfin's own healthcheck can't express "and also fully provisioned,"
only "the process is listening."

**Q4. What does `provision-jellyfin.mjs` being IDEMPOTENT concretely buy this project's CI specifically, versus local development alone?**

In CI, every run gets a genuinely fresh container (no prior state) --
idempotency isn't strictly REQUIRED for CI correctness on its own. It
matters because the exact same script also needs to work correctly for
a developer re-running it locally against a container they didn't tear
down, and this project deliberately maintains ONE provisioning script
for both contexts rather than a CI-specific "fresh only" variant and a
separate local "safe to rerun" variant that could drift apart from each
other over time.

**Q5. Why does `e2e-tests.yml` run three independent suites (Playwright Chromium, the API suite, Selenium Java) against the SAME provisioned Jellyfin instance rather than three separate instances?**

All three are read against a SHARED set of fixture data (the Movies
library, generated clips) that `provision-jellyfin.mjs` creates once;
standing up three separate Jellyfin containers per PR would triple the
provisioning cost for no added correctness benefit, since the three
suites create their OWN independent user accounts per test (doc 5, Q9)
and don't actually need isolated SERVERS, only isolated ACCOUNTS --
which they already get by generating random usernames per test
regardless of how many containers are running.

**Q6. Why does `nightly-regression.yml` set `continue-on-error: true` on the test step itself, then explicitly fail the job afterward via a separate step checking `steps.tests.outcome`?**

Because the AI failure-analyzer step needs to run even when tests
failed -- that's the entire point of the tool (triage failures, not
just report a red X). If the test step were allowed to fail the job
immediately, the analyzer and artifact-upload steps would be skipped by
default. `continue-on-error: true` lets the job continue through
analysis and upload regardless of the test outcome; the final explicit
check against the recorded `outcome` restores the correct overall
pass/fail signal for the job as a whole, rather than letting the
job silently report green because the failing step was marked
non-fatal.

**Q7. Why does `nightly-regression.yml`'s cross-browser matrix use `fail-fast: false`, and what would be lost if it didn't?**

`fail-fast: false` on a `strategy.matrix` means one browser combination
failing doesn't CANCEL the other in-progress matrix jobs -- without it,
a Chromium failure early in the run would abort the still-running
Firefox and WebKit jobs before they finish, meaning a single nightly run
could report "failed" with NO visibility into whether the other two
browsers were also broken or genuinely fine. The whole point of a
nightly cross-browser pass is complete visibility across all browser
combinations in one run; `fail-fast: false` is what actually delivers
that.

**Q8. What artifacts does this project's CI upload, and why is upload gated on `if: always()` rather than only on success?**

Playwright HTML reports (TypeScript suites), the AI failure-analysis
markdown, Selenium screenshots, and Surefire XML reports -- all uploaded
with `if: always()` specifically so they exist even when the run
FAILED, which is the scenario they're most useful for. Gating upload on
success only would mean the one situation where a developer actually
needs the trace/screenshot/report to debug what went wrong is exactly
the situation where that artifact never gets produced.

**Q9. How does `pr-checks.yml` type-check both `playwright-typescript` and `api-tests` -- which both import from the shared `database-validation` workspace -- with a single `npm ci`?**

The root `package.json`'s `workspaces` array covers all three
directories, so one `npm ci` at the repo root installs and links all
three, including `database-validation` as a workspace package the other
two can import by its declared name with no manual path setup. `npx tsc
--noEmit -p playwright-typescript/tsconfig.json` then type-checks that
workspace (and transitively, anything it imports, including
`database-validation/db.ts`) without a separate install step per
directory -- the same mechanism, and the same npm-workspace-hoisting
fix (doc 2, Q5), both projects in this portfolio rely on.

**Q10. Describe what was ACTUALLY verified locally, command-by-command, before trusting `pr-checks.yml`, `e2e-tests.yml`, and `setup-jellyfin` in CI, rather than just writing the YAML and hoping.**

A fresh `npm install` at the repo root (simulating `npm ci`'s clean-
install behavior) after the workspace-hoisting cleanup; the literal
`npx tsc --noEmit -p playwright-typescript/tsconfig.json` and
`-p api-tests/tsconfig.json` commands from the workflow file; the
literal `mvn test-compile` command for the Java side; and the real
`docker compose up -d --wait --wait-timeout 120` plus
`node docker/provision-jellyfin.mjs` sequence, run end-to-end against a
genuinely fresh container multiple times (including once to catch and
fix the `OfficialRating` idempotency bug from doc 3, Q4). Every command
that appears in a workflow file was run locally first, exactly as
written, rather than assumed to work because it looked plausible on
paper.
