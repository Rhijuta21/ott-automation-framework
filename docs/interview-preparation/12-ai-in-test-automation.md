# AI in Test Automation

Grounded in `ai-agentic-testing/` -- a standalone, Playwright-JSON-report
failure-triage tool, carried over from a sibling banking-automation
project and adapted here, plus the broader question of where AI
genuinely helps versus where it was deliberately kept out of this
project.

---

**Q1. What does this project's AI tool actually do, in one sentence, and what does it explicitly NOT do?**

It reads a Playwright JSON test report and writes a markdown root-cause
analysis (category, plain-language explanation, suggested fix) for
every failed or flaky-but-passed test. It does NOT modify any test
file, does NOT retry or re-run anything itself, and does NOT make a
pass/fail decision -- it produces a report a human reviewer still has to
act on.

**Q2. Why does the tool work both with AND without `ANTHROPIC_API_KEY` set, and why does that matter specifically for a QA framework rather than being an arbitrary nice-to-have?**

Without the key, a rule-based heuristic classifies failures from the
error text alone (pattern-matching for timeout language, assertion
mismatches, connection errors) -- no network call, no secret required.
This matters because a CI job without the key configured, or a reviewer
cloning the repo without one, should still get a usable (if less
detailed) report rather than the tool silently doing nothing or erroring
out. A QA tool that stops being useful the moment a paid API key isn't
present isn't a tool a team can actually depend on.

**Q3. This tool was adapted nearly verbatim from a sibling banking-automation project. What EXACTLY changed, and what does that near-zero-change confirm about the tool's design?**

Only the LLM prompt's framing string changed, from "banking QA
framework" to "OTT streaming-platform QA framework" -- the
classification heuristic, the report format, the CI wiring pattern, and
the fallback logic are all identical. This confirms the tool's design is
genuinely domain-agnostic: it operates purely on the STRUCTURE of a
Playwright JSON report (which is identical regardless of what
application the suite tests), not on anything specific to banking or
streaming workflows.

**Q4. Describe the actual heuristic classification logic -- what specific error-text patterns map to which category, and why those categories specifically for THIS project's own failure history?**

Four categories, each matched by a distinct regex against the
error/stack text: "Locator / timing" (timeout/waiting-for-selector
language -- this project's single most common real failure class, given
Homestead's confirmed non-deterministic overlay timing), "Assertion /
data mismatch", "Environment / connectivity"
(`ECONNREFUSED`/`net::ERR`/socket errors -- relevant given the
provisioning script's own container-dependency surface), and a
"Flaky (passed on retry)" category checked FIRST, since a test that
eventually passed needs different handling (the shown error is from its
first attempt, not its last). These categories map directly to the real
failure types this project's own development actually produced --
including, concretely, the exact masked-timeout symptom from Workflow 4
(doc 10, Q1), which this tool's "Locator / timing" category would
correctly flag even though the test's own error text doesn't obviously
say "Homestead overlay."

**Q5. When the LLM path IS used (API key present), what specific instruction does the prompt give Claude, and why constrain the response format so tightly (three fixed-label sections)?**

The prompt asks for exactly three labeled sections -- `CATEGORY:`,
`EXPLANATION:`, `SUGGESTED_FIX:` -- each on its own line, no markdown
headers. Constraining the format this tightly means the tool can
reliably parse the response with a simple regex regardless of how
verbose or creatively-formatted the model's natural response style
might otherwise be, keeping the markdown report's structure consistent
whether a given failure was analyzed by the heuristic or the LLM.

**Q6. What happens if the LLM call itself fails (network error, rate limit, malformed response) when `ANTHROPIC_API_KEY` IS set?**

It catches the failure and falls back to the offline heuristic for that
specific failure, logging the error to stderr rather than crashing the
whole analysis run or silently producing an empty/broken report entry.
This means a transient API issue degrades the QUALITY of one failure's
explanation, not the tool's ability to produce a complete report across
all failures in that run.

**Q7. Why is this tool wired into `nightly-regression.yml` as a non-blocking step (`continue-on-error: true`) that runs with `if: always()`, rather than as a gate that fails the job if the analysis itself fails?**

Because the analyzer's job is to help a human understand failures that
ALREADY happened -- it should never be the reason a CI run reports a
DIFFERENT outcome than the tests themselves produced. `if: always()`
ensures it runs even when the test step failed (exactly when it's most
useful); `continue-on-error: true` on the analysis step itself means a
bug in the analyzer doesn't mask or override the real pass/fail signal
from the actual test run.

**Q8. This project deliberately did NOT build a "self-healing" test runner that automatically patches broken locators or auto-retries past failures. What's the actual reasoning, and is there a concrete example from THIS project where auto-"fixing" would have been actively wrong?**

Stated directly in the tool's own README: whether to act on a suggested
fix is always a reviewer's call, which matters most for the "Assertion /
data mismatch" category -- sometimes the TEST is wrong, sometimes the
APPLICATION regressed, and only a human can reliably tell which. The
Workflow 6 stale-catalog-entry failure (doc 10, Q9) is a concrete case
where a naive "self-healing" retry would have been actively wrong:
blindly retrying the test wouldn't have fixed anything, since the stale
state was a REAL, persistent database inconsistency left by a prior
run's cleanup bug, not a transient timing issue a retry would paper
over -- the only correct response was a human (or in this case, a
deliberate investigation) tracing it back to the missing
`refreshLibrary()` call and fixing the actual cleanup logic.

**Q9. Where else in this project's actual development process (not the shipped tool) was an AI agent used, and what's the key distinction between that use and what the shipped `ai-agentic-testing` tool does?**

Extensive interactive investigation was used DURING development to
verify real Jellyfin/Homestead behavior before writing assertions
against it -- calling the live API directly, reading container logs to
confirm the SIGSEGV crash's exact exception and exit code, inspecting
DOM state to diagnose the `#jpf-own-picture` hit-testing contradiction.
That's a development-time research activity, fundamentally different
from the SHIPPED `ai-agentic-testing` module, which is a standalone,
deterministic-input (a JSON report), narrowly-scoped (failure triage
only) tool meant to run unattended in CI -- the distinction between "AI
helped build this" and "AI is a runtime component of this."

**Q10. If a hiring manager asked "why should I trust that this AI-assisted project doesn't have fabricated or hallucinated test results," what's the concrete, verifiable answer this project's own history provides?**

Every specific claim in this project's code comments and documentation
("confirmed live," "confirmed via container logs," "confirmed via
direct API call") corresponds to an actual verification step taken
during development -- a real HTTP call, a real SQLite query, a real
container-log read -- not an assumption dressed up as a fact. This
project's own debugging history (doc 10) includes multiple instances of
a plausible-looking hypothesis being directly disproven by verification
before being reported as a finding (the Workflow 4 masked-timeout
investigation, doc 10 Q1-Q2, is the clearest example: the FIRST fix
attempt looked plausible and still didn't work, and only re-examining
the actual error output -- rather than assuming the first fix just
needed more retries -- found the real cause) -- a concrete demonstration
of verify-before-report discipline, not just a claim of it.
