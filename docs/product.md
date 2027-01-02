# A game for different schedules

A friend should be able to contribute in a spare minute. Give them a new prompt after they judge. Show waiting games quietly and make it comfortable to leave. Keep the result readable long enough to enjoy the joke.

## Implemented

Each player chooses from three prompts. Others receive four distinct answers each. A shuffled, anonymous ballot opens after everyone responds or passes, with at least two answers. A verdict adds one star and immediately replenishes the judge's choices. The latest winning sentence remains visible. Membership freezes per posted blank. New guests join the next one.

The [visual prototype](design/prototype.html) includes a demo clock, sample friends, highlights, original crown art and animated feedback. The actual Expo app uses real server turns, [878 free prompts and 3,508 free answers](daily.md#evergreen-catalog), reversible picks and an animated crown reveal with reduced-motion support. The prototype remains an independent reference.

## Taking turns

A free pass is final once confirmed. If fewer than two replies remain possible, the judge can deal fresh blanks without scoring. With three or more replies, the judge can close submissions early before seeing any cards. The table accepts at most seven replies. After 24 hours two replies open a ballot even if others are away. If short, the second reply can still open it before the 48-hour cutoff. Once open, the judge has 48 hours to choose. Expired blanks can be replaced by their owner. The server checks the clock on reads and validates it under the circle lock on moves. No polling or timers run while away. Older untimed blanks begin timing on the next reply.

Practice starts with four bots. Players can choose two to seven. Each bot has a portrait, a favorite theme and a few lines of its own. The judge gives a hint before players send a card. Winning a bot’s vote earns a practice star, and every three stars earns a hat trick. These are table scores only. After crowning a bot, a player can answer that bot’s blank in one tap. Both roles are available immediately. Practice time is frozen. The next deal is computed in the same transaction as the human action. The bot evaluates only anonymous answer text. No fabricated activity belongs in friend groups, matchmaking counts or retention metrics.

Rewards shows today's Daily Blank, free gift and answer goal with their actual coin values. Open a task for the matching screen or an available hand. A three-point title in the Friends’ cup lasts until the weekly reset. It decorates the personal Goals view only. The daily and weekly tasks use the existing reward ledger and a refresh cannot issue an extra payout.

## Focused feature threads

1. **Return visits.** Add recoverable identities and bounded invite lifetime, mute and quiet hours, opt-in digest and deep links. Failing to deliver a notification must never roll back a turn.
2. **Fresh content.** Let editors preview safe pairings and schedule short-lived packs. Start with a calendar. Reserve one slot at most for topical cards. Always backfill from evergreen material. Use private house cards for inside jokes with consent.
3. **Before public traffic.** Add abuse controls, expiry, delete and leave flows, privacy review, database backups, restored-state tests and real-device performance checks. Keep public matchmaking out of the pilot.

Pilot with ten small groups. Track time to two replies, completion rate, missed turns, empty inboxes and groups returning to finish three games across two days in week two. Keep analytics free of names, card content and invite codes.
