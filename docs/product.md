# A game for different schedules

A friend should be able to contribute in a spare minute. Give them a new prompt after they judge. Show waiting games quietly and make it comfortable to leave. Keep the result readable long enough to enjoy the joke.

## Implemented

Each player chooses from three prompts. Others receive four distinct answers each. A shuffled, anonymous ballot opens after the invited players respond. A verdict adds one star and immediately replenishes the judge's choices. The latest winning sentence remains visible. Membership freezes per posted blank. New guests join the next one.

The [visual prototype](design/prototype.html) includes a demo clock, sample friends, highlights, original crown art and animated feedback. The actual Expo app uses real server turns, a small evergreen deck and simple transitions. The prototype remains an independent reference.

## Focused feature threads

1. **Prevent stalled games.** Add free passes and a clock injected into the engine. After 24 hours, let the judge choose if at least two answers arrived. Give missing players one more day if short. Archive unscored if still short or a judge goes missing for 48 hours after the ballot opens. Exercise races between a final reply and expiry. Avoid constant database wakeups.
2. **Polish the hand and reveal.** Show pending sends, undo selection before committing, announce a winning line accessibly and replay a short crown celebration locally. Honor reduced motion. Keep each result private to its original audience.
3. **Return visits.** Add recoverable identities and bounded invite lifetime, mute and quiet hours, opt-in digest and deep links. Failing to deliver a notification must never roll back a turn.
4. **Fresh content.** Let editors preview safe pairings and schedule short-lived packs. Start with a calendar. Reserve one slot at most for topical cards. Always backfill from evergreen material. Use private house cards for inside jokes with consent.
5. **Before public traffic.** Add abuse controls, expiry, delete and leave flows, privacy review, database backups, restored-state tests and real-device performance checks. Keep public matchmaking out of the pilot.

Pilot with ten small groups. Track time to two replies, completion rate, missed turns, empty inboxes and groups returning to finish three games across two days in week two. Keep analytics free of names, card content and invite codes.
