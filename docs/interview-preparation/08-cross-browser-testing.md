# Cross-Browser Testing

Grounded in `nightly-regression.yml`'s two cross-browser matrices
(Playwright chromium/firefox/webkit, Selenium chrome/firefox) and the
concurrency constraints discovered while building them.

---

**Q1. Why does `e2e-tests.yml` run Playwright on Chromium only, while `nightly-regression.yml` runs a full `strategy.matrix` across chromium/firefox/webkit plus a separate Selenium matrix across chrome/firefox?**

Cost versus value at different cadences. Every PR needs SOME signal
fast, and Chromium alone catches the overwhelming majority of real
regressions in this project's own experience -- most of the bugs found
during development (the avatar-dialog hit-testing contradiction, the
Workflow 4 timeout masking, the stale-cache flakiness) were reproducible
in Chromium alone, not browser-specific. The full matrix is reserved for
the scheduled run specifically because it's expensive, and `fail-fast:
false` (doc 7, Q7) means one browser's failure doesn't cancel the
others, giving complete cross-browser visibility once a day without
slowing down every single push.

**Q2. Why does `playwright.config.ts` for the Jellyfin workflow suite set `workers: 1` -- a decision with real cross-browser-testing cost (it serializes what COULD run in parallel per browser) -- and why wasn't that cost worth avoiding?**

Homestead's profile-switching and avatar-dialog UI has confirmed
concurrency flakiness: multiple browser contexts hitting the same
Homestead-managed account state concurrently produced flaky, hard-to-
reproduce overlay timing issues that didn't occur when run sequentially.
Correctness under a feature this project doesn't control (a third-party
plugin's own session handling) was judged more important than the speed
gained from parallel workers -- a flaky suite that sometimes passes is
less useful than a slower suite that reliably reports the truth.

**Q3. What genuinely differs, confirmed concretely, between how Chromium, Firefox, and WebKit each handle a dialog's hit-testing in this project's experience -- or did they not actually differ?**

The avatar-dialog visibility-versus-hit-testing contradiction (`#jpf-
own-picture` reporting not-displayed while its subtree is confirmed as
the actual element intercepting pointer events) was reproduced
consistently across engines during development, not isolated to one
browser -- meaning the dismissal logic keyed off `#own-picture-sources`
(doc 1, Q2) needed to work identically regardless of which engine a
given nightly-matrix job happened to be running, with no
browser-specific branching in the overlay-dismissal fixture at all.

**Q4. Why does `nightly-regression.yml` run the Selenium cross-browser matrix (`chrome`/`firefox`) as a SEPARATE job from the Playwright cross-browser matrix, rather than one combined matrix across both stacks and all browsers?**

The two stacks have entirely independent setup requirements (Node vs.
JVM/Maven toolchains, different browser-driver resolution mechanisms --
`WebDriverManager` for Selenium versus Playwright's bundled browser
binaries) and independent test runners. Combining them into one matrix
dimension would force every combination to share a single job's setup
steps, when in practice the stacks need genuinely different
environments to even start -- two separate jobs, each with its own
matrix, is the simpler and more honest shape for what's actually two
unrelated test suites that happen to target the same application.

**Q5. `WebDriverManager.chromedriver().setup()` (and its Firefox equivalent) resolves driver binaries at runtime rather than pinning a version. Why does that specifically matter for this project's nightly cross-browser job rather than being a general nice-to-have?**

GitHub-hosted runners' pre-installed Chrome/Firefox versions update
over time, outside this project's control -- a pinned driver binary
would eventually mismatch the runner's actual browser version and start
failing for a reason that has nothing to do with this project's own
code. `WebDriverManager` resolving the matching driver version at
runtime is exactly what lets `nightly-regression.yml`'s
`selenium-cross-browser` job run correctly against whatever Chrome/
Firefox version the runner happens to ship, with zero maintenance
required on this project's side to keep up with runner updates.

**Q6. Describe a concrete design choice in how `HomePage`/`LoginPage` are written that makes them genuinely browser-engine-agnostic, versus one that would have silently broken on a different engine.**

Scoping every Homestead-overlay locator with `:visible` plus
exact-class-token XPath matching (doc 1, Q3; doc 2, Q1) relies only on
standard CSS pseudo-classes and XPath functions supported identically
across Chromium, Firefox, and WebKit -- no engine-specific API or
timing assumption. A DESIGN that would have silently broken: relying on
`isDisplayed()`/`isVisible()` alone for `#jpf-own-picture` (doc 1, Q2)
without the hit-testing-based workaround, since that false-negative was
confirmed to reproduce consistently across engines, not quirky to one --
meaning a fix that "worked" only by accident in one engine wouldn't have
generalized at all.

**Q7. Why does `DriverFactory` (Selenium stack) explicitly set a fixed `--window-size=1440,900` in headless mode rather than relying on `window().maximize()` across all browser/headless combinations?**

`maximize()` is unreliable specifically in headless mode -- it can
silently leave a small default viewport, which matters a lot for this
project's card-grid layout assertions (how many movie cards render
per row can shift with viewport width). An explicit, deterministic size
avoids that viewport ambiguity entirely, consistent regardless of
whatever a given CI runner's headless display server happens to default
to.

**Q8. What's the actual tradeoff this project accepted by choosing `fullyParallel: true` ONLY for `api-tests` and never for the Jellyfin UI-workflow suite, even in the cross-browser nightly matrix?**

The UI-workflow suite's `workers: 1` constraint (Q2) applies regardless
of which single browser a given matrix job is running -- meaning the
nightly cross-browser matrix gets BREADTH (three browsers covered) but
not speed within each browser's own run, since that run is still
serialized internally. The accepted tradeoff is a longer per-browser
run time in exchange for not reintroducing the exact Homestead
concurrency flakiness `workers: 1` was chosen to avoid in the first
place -- correctness judged more valuable than a faster, flakier nightly
run.

**Q9. If a nightly cross-browser run showed Firefox and WebKit passing but Chromium failing on a test that passes reliably in `e2e-tests.yml`'s Chromium-only PR gate, what would that specific pattern suggest, and how would you investigate?**

That pattern would suggest an environment difference between the PR-gate
run and the nightly run rather than a genuine Chromium-specific
application bug -- since the SAME browser engine behaves differently
across the two workflows, the first places to check are whether the
nightly job's Jellyfin instance was provisioned identically (same
`provision-jellyfin.mjs` run, same fixture state) and whether the
nightly matrix's concurrent jobs (even across different browsers)
somehow shared container state they shouldn't have, rather than
immediately assuming Chromium itself regressed.

**Q10. Why does this project's cross-browser strategy deliberately NOT attempt to run the DB-validation suite across multiple browsers at all?**

`db-validation.spec.ts` makes zero browser-rendering assertions -- it
drives a few real UI/API actions (to produce real state) and then
queries the SQLite snapshot directly; the actual assertions are entirely
database-layer, with no dependency on how any browser engine renders
anything. Running it under three separate browser engines in the
nightly matrix would triple its runtime for zero additional coverage,
since the thing varying across browsers (rendering, DOM timing,
hit-testing behavior) is specifically the part this suite doesn't touch.
