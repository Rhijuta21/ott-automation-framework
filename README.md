# OTT Automation Framework

[![PR Checks](https://github.com/Rhijuta21/ott-automation-framework/actions/workflows/pr-checks.yml/badge.svg)](https://github.com/Rhijuta21/ott-automation-framework/actions/workflows/pr-checks.yml)
[![E2E Tests](https://github.com/Rhijuta21/ott-automation-framework/actions/workflows/e2e-tests.yml/badge.svg)](https://github.com/Rhijuta21/ott-automation-framework/actions/workflows/e2e-tests.yml)
[![Nightly Regression](https://github.com/Rhijuta21/ott-automation-framework/actions/workflows/nightly-regression.yml/badge.svg)](https://github.com/Rhijuta21/ott-automation-framework/actions/workflows/nightly-regression.yml)
![Java](https://img.shields.io/badge/Java-17-orange)
![Selenium](https://img.shields.io/badge/Selenium-4-43B02A)
![Playwright](https://img.shields.io/badge/Playwright-1.49-2EAD33)
![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6)
![Jellyfin](https://img.shields.io/badge/Target-Jellyfin%20%2B%20Homestead-00A4DC)
![License](https://img.shields.io/badge/License-MIT-blue)

A dual-stack (Selenium Java + Playwright TypeScript) QA automation
framework built against **Jellyfin**, a real, self-hosted, open-source
media server, extended with the **Homestead** plugin for multi-profile
parental controls -- not a toy mock. It covers six full streaming-
platform workflows end-to-end, a dedicated REST API test suite, a shared
SQLite database-validation layer, a fully automated and idempotent
provisioning pipeline, CI/CD, and a small AI-assisted failure-triage
tool.

Every design decision and every bug in here is real -- found by
reading Jellyfin's and Homestead's own behavior directly, reproducing
failures live against a running container, and fixing root causes, not
by guessing. The full story of each one is in
[`docs/interview-preparation/`](docs/interview-preparation/).

## Why Jellyfin + Homestead

Jellyfin is a real, actively-maintained, GPLv2 media server with an
official, properly-building Docker image -- unlike a sibling banking-
automation project's ParaBank target, which needed a custom Dockerfile
wrapped around an incomplete upstream build. Jellyfin alone has no
multi-profile parental-control or subscription-gate concept; Homestead
(a community plugin) was added specifically to unlock a genuine
parental-controls workflow and a richer profile-switching UI to exercise.
Jellyfin's entire first-run Startup Wizard, Movies-library creation, and
Homestead plugin installation are automated over pure REST calls in
[`docker/provision-jellyfin.mjs`](docker/provision-jellyfin.mjs) --
zero browser automation anywhere in provisioning.

## The six workflows

| # | Workflow | What it proves |
|---|----------|-----------------|
| 1 | Registration to Streaming | A newly provisioned user can log in, browse, and stream real content |
| 2 | Simulated Subscription Gate | Library access is really locked until a test-side-simulated subscription activates (Jellyfin has no native paywall) |
| 3 | Multi-Profile Parental Controls | A Homestead sub-profile -- a real, independent Jellyfin user account under the hood -- only sees content within its rating limit |
| 4 | Session and Device Limits | A second device is genuinely rejected (403) while `MaxActiveSessions` is reached, and the slot is freed only by an explicit sign-out |
| 5 | Playback Failure Recovery | A broken file fails playback with a real error (not a misleading cached-metadata 200), and recovers once restored |
| 6 | Content Management | A newly added title is catalogued and playable, and removed once its file is gone -- `/Library/Refresh` verified in both directions |

Each workflow is implemented **twice**, independently, in both stacks --
not to double the code for its own sake, but because building the same
assertion in two different tools against the same live application
repeatedly caught bugs neither stack's assumptions alone would have
surfaced (see
[doc 03](docs/interview-preparation/03-test-framework-architecture.md)).

Workflow 2 includes a test-side **simulated** subscription gate,
precisely because Jellyfin has no real paywall of its own -- confirmed
live, not assumed. That boundary is explicitly commented in the code and
explained in
[doc 11](docs/interview-preparation/11-ott-domain-and-jellyfin.md),
never represented as something Jellyfin itself does.

## Architecture

```mermaid
flowchart TB
    subgraph Target["Target Application (official Docker image)"]
        Jellyfin["Jellyfin media server + Homestead plugin"]
        SQLite[("SQLite, WAL mode")]
        Jellyfin --- SQLite
    end

    Provision["provision-jellyfin.mjs\nStartup Wizard, library, plugin, API key -- all pure REST"]
    Provision --> Jellyfin

    subgraph Stacks["Two independent test stacks"]
        Selenium["selenium-java\nSelenium 4 + TestNG"]
        Playwright["playwright-typescript\nPlaywright + fixtures"]
    end

    API["api-tests\nREST only, no browser"]
    DB["database-validation\nground-truth DB assertions"]
    AI["ai-agentic-testing\nfailure triage"]

    Selenium --> Jellyfin
    Playwright --> Jellyfin
    API --> Jellyfin
    Selenium --> DB
    Playwright --> DB
    DB -. docker cp db/-wal/-shm .-> SQLite

    CI["GitHub Actions\npr-checks / e2e-tests / nightly-regression"]
    CI --> Selenium
    CI --> Playwright
    CI --> API
    CI --> AI
```

## Tech stack

| Layer | Tooling |
|---|---|
| Selenium stack | Java 17, Selenium 4, TestNG, Maven, `sqlite-jdbc`, WebDriverManager |
| Playwright stack | TypeScript, Playwright Test, custom `JellyfinApiClient` fixture |
| Target application | [Jellyfin](https://github.com/jellyfin/jellyfin) (GPLv2) + Homestead plugin, embedded SQLite |
| Database validation | Shared ground-truth layer (`database-validation/`), `node:sqlite` (TS) / `sqlite-jdbc` (Java) over a `docker cp`'d snapshot |
| API testing | Dedicated `api-tests/` suite against Jellyfin's real public REST surface (no browser) |
| AI agentic testing | `ai-agentic-testing/` -- Playwright JSON report → root-cause markdown, LLM-optional |
| CI/CD | GitHub Actions -- fast PR gate, full E2E gate, scheduled cross-browser regression |

## Repository layout

```
docker/                      docker-compose.yml + provision-jellyfin.mjs (Startup Wizard, library, Homestead, API key -- all REST)
selenium-java/                Selenium 4 + TestNG stack, Workflows 1-6
playwright-typescript/        Playwright stack, Workflows 1-6
api-tests/                    Dedicated REST test suite (no browser)
database-validation/          Shared ground-truth DB assertions (db.ts + DbHelper.java), imported by the TS projects
ai-agentic-testing/            AI-assisted Playwright failure triage
.github/workflows/            CI/CD pipelines
docs/interview-preparation/    13 docs -- the real decisions and bugs behind this project
```

## Getting started

Requires Docker Desktop, Node.js 22+, and JDK 17+.

```bash
# 1. Start Jellyfin (official image, no custom build needed)
docker compose -f docker/docker-compose.yml up -d --wait --wait-timeout 120

# 2. Provision it -- Startup Wizard, Movies library, fixture clips, Homestead, API key
node docker/provision-jellyfin.mjs

# 3. Install JS dependencies (workspaces: playwright-typescript, api-tests, database-validation)
npm ci

# 4. Run the Playwright workflow suite (chromium)
cd playwright-typescript && npx playwright test --project=chromium

# 5. Run the API suite
cd ../api-tests && npx playwright test

# 6. Run the Selenium Java workflow suite
cd ../selenium-java && mvn test
```

Jellyfin: http://localhost:8096

## CI/CD

Three workflows, each answering a different question at a different cost
(full reasoning in [doc 07](docs/interview-preparation/07-cicd-for-test-automation.md)):

- **`pr-checks.yml`** -- TypeScript type-check + Maven compile, no Docker, under a minute, on every push/PR.
- **`e2e-tests.yml`** -- all six workflows in both stacks, plus the REST API and DB-validation suites, chromium-only, on every push/PR.
- **`nightly-regression.yml`** -- the full Playwright Chromium/Firefox/WebKit matrix and both Selenium browsers, scheduled daily, plus AI-assisted failure triage over anything that failed.

## Interview preparation

[`docs/interview-preparation/`](docs/interview-preparation/) -- 13 docs,
every answer grounded in something this project actually built or
debugged (a genuine Jellyfin server SIGSEGV crash reproduced and
documented, a visibility-versus-hit-testing contradiction in a
third-party plugin's dialog, a test-timeout bug that masked its own root
cause behind a misleading error message, an idempotent provisioning
pipeline that automates an entire first-run setup wizard over pure
REST), not generic interview boilerplate.

## Copyright and attribution

This repository contains only this project's own test-automation code.
Jellyfin itself (GPLv2, © Jellyfin Contributors) and the Homestead
plugin run as external dependencies, pulled from their own official
sources and never vendored into this repo.

## License

MIT -- see [LICENSE](LICENSE).
