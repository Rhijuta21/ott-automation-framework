# OTT/Streaming Domain Knowledge & Jellyfin Internals

Grounded in the six workflows this project automated (1: Registration to
Streaming, 2: Simulated Subscription Gate, 3: Multi-Profile Parental
Controls, 4: Session/Device Limits, 5: Playback Failure Recovery, 6:
Content Management) and Jellyfin + Homestead's actual confirmed
behavior, not assumptions from their documentation.

---

**Q1. Why was Jellyfin (with the Homestead plugin) chosen as the target application over alternatives, and what did that choice actually unlock test-design-wise?**

Jellyfin is a real, self-hosted, actively-maintained open-source media
server (GPLv2) with an official, properly-building Docker image --
unlike a sibling banking-automation project's target, which needed a
custom Dockerfile wrapped around an incomplete upstream build. Jellyfin
alone, though, has no built-in multi-profile parental-control or
subscription-gate concept -- Homestead (a community plugin) was added
specifically to unlock Workflow 3 (parental controls) and provide a
richer profile-switching UI to exercise, without which this project
would have had no real feature to test those scenarios against at all.

**Q2. What specific authentication header scheme does Jellyfin 12.4 actually require across EVERY endpoint, and what did confirming this unlock for provisioning?**

A `MediaBrowser Client="...", Device="...", DeviceId="...",
Version="...", Token="..."` Authorization header -- required even on the
first-run `/Startup/*` wizard routes and the login call itself.
Confirming this (after `X-Emby-Token` and `api_key` query param were
both tried and confirmed rejected) is what unlocked fully automating
Jellyfin's entire first-run setup -- Startup Wizard, Movies library,
Homestead installation, API key issuance -- via pure REST calls with
zero browser automation, correcting an earlier assumption that at least
some of this would require driving the setup UI directly.

**Q3. What did direct inspection confirm a Homestead "sub-profile" actually IS at the data layer, and why does that matter for how this project's tests are designed?**

A genuine, separate row in Jellyfin's own `Users` table, named
`<masterUsername>_<profileName>` -- not a virtual record Homestead
manages in some separate table layered on top of the master account.
This means every standard Jellyfin mechanism (policy, library access,
parental rating ceiling, session limits) applies to a sub-profile
exactly the way it would to any independent account, which is why
Workflow 3's and the DB-validation layer's queries against a sub-profile
need no special-casing at all -- they're ordinary `Users`-table queries.

**Q4. Describe Jellyfin's real `Policy.MaxActiveSessions` enforcement mechanism, confirmed concretely -- what triggers it, and what specifically does NOT free a session?**

A second device's authentication attempt while the limit is already
reached returns a genuine 403 directly from
`/Users/AuthenticateByName` -- confirmed via a raw API call, meaning
enforcement is server-side, independent of which client is asking. What
does NOT free a session: mere inactivity -- confirmed by leaving a
session idle (no further requests, browser tab closed) and finding the
limit STILL enforced against a new login attempt. Only an explicit
`/Sessions/Logout` call frees the slot, which is exactly why Workflow
4's design matters: it isn't enough to stop USING a session, the client
has to explicitly end it.

**Q5. What does `PlaybackInfo` returning a cached-metadata 200 for a file that no longer exists on disk reveal about how Jellyfin actually separates "catalog metadata" from "the real media file," and why does this matter for Workflow 5's design?**

Jellyfin's catalog (what `/Items`/`PlaybackInfo` report) is maintained
independently of the underlying file's actual current existence until a
library scan reconciles the two -- confirmed live, `PlaybackInfo` for a
renamed-away file still returns 200 with stale-but-plausible metadata.
The REAL failure only surfaces one layer deeper, at the actual stream
request (`/Videos/{id}/stream...` returning 404), or at the UI level as
a genuine "Playback Error" toast with no `<video>` element created.
Workflow 5 is designed around this confirmed separation -- it breaks the
real underlying file (not the catalog entry) and asserts on the real
downstream failure signal, not on `PlaybackInfo`'s misleadingly-successful
status code.

**Q6. What did this project confirm, in BOTH directions, about `/Library/Refresh`'s actual behavior, and why was BOTH directions tested rather than assumed from one?**

A library scan genuinely both catalogues newly-added files AND purges
catalog entries for files that have disappeared -- confirmed
independently and live in each direction: Workflow 6 adds a real
fixture, refreshes, and polls for it to appear; then removes the file,
refreshes again, and polls for the catalog entry to be purged. Both
directions were verified separately because a scanner implementing one
direction doesn't necessarily imply the other is also implemented --
assuming "it adds new files, so it probably also removes missing ones"
would have been an unverified assumption rather than a confirmed fact.

**Q7. ParaBank-style demo apps often ship a known security POSITIVE despite having gaps elsewhere. Did this project find an equivalent in Jellyfin/Homestead, or was the domain-knowledge story here different?**

The domain-knowledge story here is different in kind: rather than a
single confirmed security positive/negative pair, this project's most
notable Jellyfin-specific finding was an actual SERVER CRASH (doc 10,
Q3) -- an unhandled exception inside a background timer callback,
triggered by a realistic sequence (delete a user shortly after
playback), fatal to the whole process. That's a more severe class of
finding than a UI security quirk, and is documented as a genuine,
reproducible application bug (confirmed via container logs and exit
code), worked around in test design rather than silently avoided
without comment.

**Q8. Why does this project treat Homestead's sparse documentation the same way the sibling banking project treats ParaBank's -- i.e., why verify everything against the live system rather than trust either project's docs?**

Both Homestead's plugin documentation and Jellyfin's own API reference
are thin relative to the actual surface area this project needed to
exercise -- `MaxParentalRating`'s expected value format (doc 5, Q5) is a
direct example: the documentation didn't make clear whether a label or a
numeric score was expected, and the only way to know for certain was a
real failed API call followed by reading the real
`/plugins/homestead/ratings` response. Treating the live, running
system as the actual specification (rather than its documentation) is a
standing practice across this entire portfolio of projects, not
something invented specifically for Jellyfin.

**Q9. Describe the real distinction this project found between Homestead's "Who's Watching?" gate overlay and its "Choose avatar" picker overlay -- are they the same mechanism, or genuinely different UI subsystems?**

Genuinely different, confirmed by their distinct triggers and timing:
the profile gate (`#profiles-gate-overlay`) appears deterministically on
EVERY login and every profile-switch action -- a predictable, required
step of the flow. The avatar picker (`#own-picture-sources`, nested
inside `#jpf-own-picture`) appears on a NON-deterministic delay,
sometimes seconds after a screen has already finished loading, and isn't
triggered by the same user actions -- confirmed live by observing it
appear well after a page had already rendered fully. Both needed
independent dismissal handling in `homesteadOverlaysIfPresent`
specifically because they're not interchangeable or correlated in
timing.

**Q10. If a hiring manager asked "what's the most surprising thing you learned about how a real media server actually works, versus how you assumed it would," what's this project's concrete answer?**

That a sub-profile system (Homestead) built as an ADD-ON plugin doesn't
create a parallel, lightweight profile concept at all -- it genuinely
provisions full, independent Jellyfin user accounts under the hood, with
their own complete `Policy` object, library access rules, and parental
rating ceiling, indistinguishable at the data layer from an account a
server admin would create directly. The practical surprise this
produced: a sub-profile is exactly as capable, and exactly as subject
to the SAME server-side enforcement mechanisms (session limits, library
policy), as any other account -- there's no separate, simplified
"child profile" code path to reason about independently; it's the same
system, applied to a row that happens to be named differently.
