# Project Walkthrough & Behavioral Questions

How to talk about this project in an interview -- a project summary,
then STAR-structured answers to common behavioral prompts, each grounded
in something that actually happened while building it.

---

## 30-second project summary

"I built a dual-stack (Selenium Java + Playwright TypeScript) automation
framework against Jellyfin, a real, self-hosted open-source media server,
extended with the Homestead plugin for multi-profile parental controls --
not a toy mock. It covers six full streaming-platform workflows end-to-
end: registration to streaming, a simulated subscription gate, multi-
profile parental controls, session/device limits, playback-failure
recovery, and content management. Beyond the UI layer, there's a
dedicated REST API test suite, a shared SQLite database-validation layer
for ground-truth assertions the UI can't make, a fully automated and
idempotent provisioning pipeline (Jellyfin's entire first-run wizard,
library, and plugin setup, done over pure REST calls with zero browser
automation), a CI/CD pipeline with a fast PR gate and a scheduled
cross-browser regression run, and a small AI-assisted failure-triage
tool. Most of what made it interesting wasn't writing the happy-path
tests -- it was the real, confirmed bugs along the way: a genuine
Jellyfin server crash (SIGSEGV) triggered by a specific sequence of real
actions, a visibility-versus-hit-testing contradiction in a third-party
plugin's dialog, and a test-timeout bug that masked its own root cause
behind a misleading error message until I went back and re-read what
the error actually meant."

---

**Q1. "Tell me about a time a fix you applied didn't work, and what you did next."**

**Situation:** Workflow 4's sign-out flow was failing with the avatar
dialog apparently still blocking the "Sign Out" menu click, despite an
existing overlay-retry wrapper around the click.
**Task:** Make the sign-out flow reliably get past the dialog.
**Action:** I applied a fix that re-opens the User Menu on each retry
attempt rather than assuming it stayed open. I re-ran the test -- it
STILL failed, now with a confusing `page.waitForTimeout: Target page,
context or browser has been closed` error after a 1.5-minute timeout. I
didn't assume the first fix just needed tuning; I re-read the error
carefully and recognized it as a symptom of the test's OWN global
timeout firing mid-retry, not a dismissal-logic failure. That reframing
pointed at the real cause: one click inside the retry loop had no
bounded timeout, so a single blocked attempt could consume a third of
the whole test's time budget, and across several retries that exceeded
the real limit.
**Result:** Bounding that one click to 3 seconds let the retry loop
actually cycle fast enough to succeed -- confirmed by the test dropping
from a 1.5-minute timeout to a 13.9-second pass, verified again in a
full-suite re-run and in the Java mirror of the same fix.

**Q2. "Describe a situation where you found a bug that looked like one thing but turned out to be another."**

**Situation:** A Homestead avatar-picker panel's outer wrapper element
(`#jpf-own-picture`) consistently reported `isVisible() === false`, which
looked like "this isn't the thing blocking clicks."
**Task:** Figure out what was actually intercepting clicks, since
something clearly was.
**Action:** Rather than trust the visibility check and look elsewhere,
I checked hit-testing directly -- what element Playwright's own click
logic names as actually receiving pointer events at that screen
location. That revealed a genuine contradiction: an element INSIDE that
same "invisible" panel's subtree was the real target, meaning the outer
wrapper has no rendered bounding box even while its content visually
blocks the page.
**Result:** Re-targeted the dismissal logic at the INNER element
(`#own-picture-sources`, which correctly reports visible) instead of the
outer wrapper, fixing the dismissal reliably -- and documented the
contradiction directly in code comments so a future engineer wouldn't
rediscover it the hard way by trusting `isVisible()` alone.

**Q3. "Tell me about a time you had to decide whether something was a real application bug or an issue with your own test."**

**Situation:** Deleting a test user shortly after that user played
content caused the ENTIRE Jellyfin container to crash (exit code 139).
**Task:** Determine whether this was a genuine Jellyfin bug worth
documenting, or some artifact of how the test itself was driving the
browser.
**Action:** I reproduced the exact sequence via DIRECT API calls alone --
no browser, no test framework -- and confirmed the crash still happened,
with the container's own logs showing an unhandled
`ArgumentException: Invalid user ID` inside a background timer callback.
That ruled out any test-framework-specific cause; the bug is in
Jellyfin's own background processing.
**Result:** Documented it as a real, confirmed application bug (not
glossed over as "flaky"), and added a deliberate, explicitly-commented
workaround (a short delay before deleting a user that just played
something) rather than silently avoiding the sequence without
explanation.

**Q4. "Describe a time you had to build automation for something with almost no documentation."**

**Situation:** Homestead's parental-rating field rejected a request with
"That isn't an age limit." when submitting a rating LABEL like `"G"` --
and Homestead's own documentation doesn't specify the expected format at
all.
**Task:** Determine the actual expected value without guessing at
alternate label spellings.
**Action:** Rather than iterate blindly on plausible label variations, I
queried `GET /plugins/homestead/ratings` directly, which revealed the
endpoint actually expects the rating's numeric SCORE as a string, not
the label.
**Result:** Built the entire parental-control test data (fixture rating
tags, sub-profile rating ceilings) around the confirmed numeric scheme,
and added a dedicated DB-validation test asserting fixture ratings match
what the workflow depends on, specifically to catch a future regression
in this exact mapping.

**Q5. "Tell me about a time you improved a process or caught a gap beyond what was strictly asked."**

**Situation:** A content-management test's cleanup logic removed a
fixture file from disk but never re-ran a library scan afterward -- which
worked fine as long as the test itself never failed partway through, but
left a stale, orphaned catalog entry in Jellyfin's own database whenever
it DID fail before reaching its own cleanup assertions.
**Task:** Decide whether to just clear the one stale entry I'd
encountered, or address the underlying gap.
**Action:** I traced the failure back to its actual source (a missing
`refreshLibrary()` call in the `finally` block) rather than only fixing
the immediate symptom, and closed the gap in both the TypeScript and
Java versions of the test so a FUTURE failed run couldn't leave the same
kind of orphaned state behind for the next run to trip over.
**Result:** A cleanup path that's correct on every exit path, not just
the happy one -- the kind of gap that's easy to miss because it only
ever manifests on a LATER run, not the one where the original failure
happened.

**Q6. "Describe a time you had to distinguish genuine flakiness from a real, reproducible bug."**

**Situation:** A full-suite Java run showed a different test
(`Workflow2_SimulatedSubscriptionTest`) failing on a login timeout --
a test that had passed reliably before, in a completely different part
of the suite from the bug I'd just fixed.
**Task:** Decide whether this new failure needed its own investigation,
or was consistent with a known, already-understood flakiness pattern.
**Action:** I applied this project's standing diagnostic: re-run the
exact same test in complete isolation, with nothing else running
concurrently. It passed cleanly.
**Result:** Confirmed transient, load-related flakiness rather than a
regression, without needing to re-investigate from scratch -- while
still treating the DIFFERENT, Workflow-4-specific failure from Q1 as a
real bug, because THAT one kept failing consistently even in isolation.
Knowing which diagnostic to trust, and when, is what kept one real bug
from being dismissed as flakiness and one flaky test from being
over-investigated as a real bug.

**Q7. "Tell me about a time you had to make a call about scope -- building something a requirement implied, versus only what was literally asked."**

**Situation:** The project's six-workflow scope included a "simulated
subscription gate" -- Jellyfin itself has no subscription/paywall concept
at all.
**Task:** Honor the scope's intent without silently pretending Jellyfin
has a feature it doesn't.
**Action:** I built a thin, explicitly-labeled test-side simulation
layered in front of real Jellyfin library-access policy calls (the same
pattern a sibling banking project used for a simulated OTP step),
rather than either skipping the requirement or disguising the simulation
as if it were a native Jellyfin feature.
**Result:** Coverage that demonstrates the intended test-design scenario
(a tiered access gate) while every such boundary is clearly commented in
the code -- what's real Jellyfin behavior (library policy enforcement)
versus what this project added on top (the simulated subscription
trigger) is never left ambiguous to a future reader.

**Q8. "What would you do differently if you were starting this project over?"**

Apply the "bound every retry-loop action with its own short timeout"
lesson from the Workflow 4 investigation (Q1) the FIRST time any
retry-wrapped action was written, rather than discovering it only after
a specific test's failure forced the investigation. The underlying
retry-wrapper pattern (`retryWithOverlayDismissal`) was correct and
well-understood from its first use; what was missing from the start was
a standing convention that every action INSIDE that wrapper needs its
own bounded timeout, precisely because the wrapper's own retry budget
assumes each attempt fails fast if it's going to fail at all. A single
written convention, applied consistently from the first retry-wrapped
call onward, would have prevented this exact bug class from ever
shipping in the first place rather than needing to be rediscovered under
a specific, confusing symptom.
