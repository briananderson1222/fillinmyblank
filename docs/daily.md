# Daily Blank pilot

## Mounts

Run the existing migration runner with `060_daily.sql` present. The runtime needs SELECT, INSERT, UPDATE and DELETE on daily_rounds, SELECT, INSERT and UPDATE on daily_entries, and permission to append to the shared outbox. Entry cleanup cascades from the round. Player IDs must be stable UUIDs. The identity adapter owns eligibility and account deletion. There is no foreign key to guest sessions.

Node and Workers mount this router in the PostgreSQL pilot. These are the injection points for an isolated fixture.

```ts
import { dailyPostgres, dailyRouter } from './daily/index.ts';
import { calendarDeck } from './daily/calendar.ts';

app.route(
  '/v1/daily',
  dailyRouter({
    store: dailyPostgres(pool, append),
    authenticate,
    deck: calendarDeck(reviewedCalendar, 'en-US'),
  }),
);
```

- Reuse the host pool. Resolve the bearer to a current, authorized pilot member on each request. Return `{ playerId, automated: false, practice: false }` for an eligible human and undefined for an invalid session. The router rejects practice and automated identities. Stable IDs never come from the move.
- `append(tx, fact)` must persist the private GameEvent using the provided pg PoolClient. An exception rolls back the entry. Deliver after commit. One accepted entry earns one daily_completed fact even if the ballot later lacks enough votes. The ID is `daily_completed:<round UUID>:<player UUID>`. A recall hides the round and prevents further moves. It does not claw back earned participation. Use DailyMemory for isolated development.
- Import DailyScreen and dailyClient from the game’s `src/daily` folder. Pass `sessionId` (a non-secret identity key), a stable `client` and `onBack`. Bind `dailyClient(request)` to the home transport. It supplies a full path and an optional JSON body. The transport attaches the bearer, handles lost sessions, throws on errors and returns parsed JSON. Use `GET /v1/daily?live=1` for the DailyFeed and `POST /v1/daily/moves?live=1` for a DailyMove. Apply the returned DailyRound by ID. Both today and yesterday can have an open ballot. The screen refreshes on resume and on request. Its countdown runs locally in the foreground. The `closesAt` timestamp reflects the current action, so a voter sees the voting deadline even on entry day.
- Live votes include `ballotSize`, the number of choices displayed. While holding the existing round lock, the server checks the choice and count against the latest ballot. Distinct choices can only grow, so a new choice makes a stale ballot conflict, including across midnight. Another copy of an existing answer leaves the ballot valid. On a 409 the screen fetches the latest state once and never resubmits automatically. Clients without `?live=1` still see the entry confirmation on day one and can vote without a count on the fixed second-day ballot.
- The circle adapter exposes `deck.prompts(now, random, previous)` for three choices and `deck.forCircle(now, random, respondents, posted)` at post time. Keep the chosen prompt object server-side, including its optional pack ID. Assign the returned four-card hands to the shuffled, frozen audience once. Persist text and packIds. Expose only text. Check `deck.withdrawn(packIds, now)` on reads and moves to void affected seats without a score. Hook these into the host’s seat lifecycle during integration. Existing friend and practice behavior stays unchanged here.

## Rules and bounds

Submitting an entry earns 100 XP and 2 Laugh Coins once per UTC day. No vote or win is required. The reward uses the entry timestamp, even when a retry reaches the wallet after midnight. Progression stores the grant alongside the XP receipt. The ledger uses a distinct daily_blank key so the separate three-answer bonus can pay on the same day.

The first read each UTC day freezes a shared prompt and seven-card pool. Each player sees four stable options and can submit once until midnight. Voting opens as soon as three distinct answers arrive and stays open through the following UTC day. Only entrants vote, once, on all other distinct answers in a stable shuffled order. New answers join later ballots. The server stores the entry, a per-player spent flag and aggregate counters. It never records who voted for which answer. No author, raw count or entry order appears on a ballot.

After at least five votes and enough exposure to rank the round, only players who voted can see provisional leaders and their own standing. Final results appear on day three. Identical answers share a score. To account for changing ballot sizes, divide each answer’s votes by its expected votes under an even split. Each appearance with k choices contributes 60/k integer units to its expected total. Compare ratios by cross multiplication and show all ties. Older rounds without this field use their fixed ballot size, preserving the original ranking.

At least three answers must qualify. Answers present before the first vote each need at least two appearances or the round stays unranked. Later answers need two appearances and at least one appearance per three ballots cast before their debut. A late answer with too little exposure stays unplaced without voiding the other results. The private percentile is 100 times the fraction of ranked entrants scoring lower plus half the tied fraction, rounded. A full tie yields 50. Each day allows 512 entrants and up to six choices per ballot. Voting and ranking add no XP or extra write queries.

The first read of a new round prunes older rounds and entries, retaining three days (at most 1,536 entries). Idle time creates no traffic. No service, job, polling, dependency or extra pool is required. A normal read uses one statement. The first reader needs one additional statement, and a losing creation race one more read. A move uses four statements including BEGIN and COMMIT plus the transactional outbox append for entry. At 500 daily players each reading once, entering and voting, budget about 1,500 requests and 5,000 SQL statements per day before identity, retries, outbox delivery or other features. Verify combined usage and Neon suspension before any live pilot. Writes serialize per day.

## Evergreen catalog

[Maintain evergreen prompts, answers and themed packs](catalog.md) with the offline catalog CLI.

The original 24 prompts and 64 answers stay in House mix. The [16 themed packs](../packages/engine/src/packs) add 61 prompts and 246 answers each. The complete edition contains 1,000 prompts and 4,000 answers. Fourteen themes and House mix are free, for 878 prompts and 3,508 answers. The two shop themes are Scenic detour (`detour`) and Snow day (`snow-day`).

Import `packCatalog` for metadata and `selectPacks(eligible)` for immutable server-side prompt and answer pools from `@fimb/engine`. For friend groups, pass the current authorized group pack IDs as the optional final argument to `join`, `playTurn` or `advance`. Supply the IDs returned by the shop for current members, never a raw product, a player-supplied choice or a cached entitlement. No grants are assumed. Unknown and repeated IDs add nothing. The host still needs to connect its entitlement lookup to those calls. Practice, matching and Daily use the free pool. Only free evergreen copy is eligible for public highlight sharing.

A new member gets three prompts. On post, sample four distinct cards per eligible respondent without replacement. A late joiner gets no hand. Grant changes affect the next draw. Do not rewrite pending choices, existing hands, previous results or favorites. A verdict or renewal gets a new seat ID and excludes the previous prompt. Retrying the old seat conflicts. There is no data migration, background work, new request or per-player content cache. The four possible pool combinations share references to bundled strings. A full post draws 28 answers and shuffles seven seats.

### Calendar and review

`dailyChallenge(now)` maps UTC days to a repeating 365-day edition starting January 1, 2027, including dates before the anchor and leap days. Its stable editorial IDs run from `daily-v1-001` through `daily-v1-365`. Each of the first 364 challenges mixes seven themes. The last revisits House mix. Every fallback prompt and all 2,555 pool answers are distinct within the cycle. Round and ballot IDs stay opaque. Scheduled releases can replace the prompt and at most one answer on first open. Already opened rounds retain their stored text.

Run these offline after `npm ci`.

```sh
mkdir -p .local
node scripts/editorial/cli.ts audit
node scripts/editorial/cli.ts edition > .local/daily.json
node scripts/editorial/cli.ts pairings leftovers > .local/leftovers.json
```

The audit screens for normalized duplicates, fixed articles and number agreement around the blank, formatting, flagged language and repeated words of five or more letters in a Daily pairing. It samples ten sentences per card and checks all seven combinations per calendar slot. Run `node scripts/editorial/cli.ts audit --all` to additionally screen all four million combinations with the label filter. It cannot certify humor or safety. Read each set aloud, mark awkward or repetitive copy, and check for private or unsafe references before sign-off. IDs use the pack ID, a hyphen, `p` or `a`, and a one-based slot. Append new lines and preserve existing slots. Review changes to the pinned ID and text digest in [the catalog test](../tests/catalog.test.ts) against the actual diff. Keep private house cards and identities out of all tools.

For a playtest, run `node scripts/editorial/cli.ts playtest .local/totals.json` on an array of anonymous counts such as `[{"id":"starter-a1","impressions":40,"plays":10,"wins":3,"reports":1}]`. Compare plays per impression and wins per play alongside raw counts and reports. An absent denominator produces null. The tool rejects unknown IDs and extra fields. Nothing collects or uploads these totals automatically.

## Editorial discovery

[Daily editorial](../.github/workflows/editorial.yml) checks the next 21 UTC dates every Monday at 13:17 UTC on the default branch. Maintainers can run it manually. Download the seven-day `daily-drafts` artifact and extract `drafts.json` under `.local/`, or reproduce the run from the repository root with Node 24 after `npm ci`.

```sh
mkdir -p .local
node scripts/editorial/cli.ts discover > .local/drafts.json
```

The only remote inputs are the U.S. Naval Observatory's [moon phases](https://aa.usno.navy.mil/api/moon/phases/year?year=2027) and [seasons and orbit](https://aa.usno.navy.mil/api/seasons?year=2027) JSON for each year in the window. Discovery maps exact event labels and real UTC dates to locally written prompts and answers. It never copies external prose or follows links. A proposal is a lead for verification. The event date, original URL, locale, draft status and three-day window travel with the cards. IDs are stable across runs. Repeated, previously reviewed and recalled events are skipped while retained. Keep [the manual examples](daily-calendar.json) offline. They use the same review process.

The job allows two GETs per week, four at a year boundary, with an eight-second timeout, 32 KiB decoded limit per feed, no redirects or retries, and up to eight upcoming events. The queue rotates through original proposals for all four lunar phases, both season boundaries and the nearest and farthest points in Earth’s orbit. Each event has six prompts and nineteen answers. A typical run offers 25–36 individual card drafts across the available events. No eligible events, duplicate copy or a full release calendar can reduce that count. Candidate IDs persist across overlapping weekly runs. Maintain the order of [topic lines](../scripts/editorial/topics.ts) within each type. A failed feed makes the run red and saves any partial drafts. Ignore a missing or invalid artifact. A quiet week can return `[]`. Neither case affects serving. No player data, house cards, secrets, model, DB connections, queries or idle compute are involved. Budget $0 within GitHub's included allowance, at most 25 scheduled Linux runner minutes per month at the five-minute timeout plus PR checks and manual runs. The only retained output is small public-safe draft JSON. Disable the schedule if runner or artifact allowances are exhausted.

## Local draft studio

Start with the draft file from [discovery](#editorial-discovery), or pass a path to your own draft-only Daily calendar. Use a trusted local checkout and public-safe copy throughout. Never paste player information, private house cards or credentials.

```sh
node scripts/editorial/cli.ts studio .local/drafts.json
```

Open the private link printed in the terminal. The default file is `.local/drafts.json`. The studio runs on a random loopback port and checks the browser origin and a per-launch key. Keep the link private. Press Ctrl+C to stop. There is no hosted service, database, telemetry or idle traffic. The studio makes no model calls by default. Opening a source link visits that site in a new tab.

1. Choose an event. Compare alternatives for the same source and UTC date. Check the source yourself, note the tone you want and list any open questions in the brief.
2. Select a version and give a reason. **Pass** records why you dropped it. You can pass on every option. **Request revision** prepares a brief with the current wording and feedback for a writer. Treat suggestions as untrusted, even if generated from that brief.
3. Write or paste a complete alternative, including any AI suggestions, one card per line. Keep one `____` per prompt, up to 8 prompts and 24 answers, each 2–96 characters. Use **Save version** with a reason to branch from the selected version. Return to its parent to try another direction. Each branch keeps the original pack ID, evidence and release window.
4. Check that **Preview** shows the version you selected. Read both sets of pairings aloud. The highlight marks the answer inserted into each blank. Resolve any warnings, check the source and confirm both items under **Review**. Give a reason and **Shortlist** one version. Changing the brief, wording, selection, reason or checks cancels the handoff. Shortlisting and downloading each recheck the source file, clock and CLI preview against the current local calendar. If the source changed, reload and review it again.
5. **Download pending draft** saves a single draft. Move it into `.local/` and use the preview command shown. Continue with [human review](#human-review) using that file and ID. The studio never writes either input file. The brief, example, branch history and decision log stay in the tab and disappear on reload. Delete unneeded downloads separately.

The reusable parts are the brief, versions linked to a parent with a reason, decisions and the requirement to review changes again. Daily owns local access, the source and time window, validation, pairings and the pending draft format. Only the existing review process can schedule cards.

### Optional on-device alternatives

**Save selected version as example** keeps one previewed set of cards in this tab. To use it later, choose another version or event and check **Include in this revision brief**. Changing the direction or selection clears the check. Shortlisting never saves or includes an example. **Remove example** clears it.

Enter feedback and click **Request revision**. Read the brief before clicking **Generate on device**. Each click asks [Chrome’s built-in Prompt API](https://developer.chrome.com/docs/ai/prompt-api) for one alternative in a fresh session, only when its on-device model is already available. The studio skips downloads and has no remote fallback. Without a compatible installation, or if generation fails, use the same brief and **Save version** by hand.

Only the writing instructions, date, locale, direction (600 characters), feedback (240 characters), current cards and optional example go to the model. Each set is limited to 8 prompts and 24 answers. The studio discards responses over 8,192 characters, times out after 45 seconds and ignores late replies after edits or selection changes. The local CLI preview checks proposed wording against the original evidence, window and current calendar before it can appear under **Versions**. Select the labeled alternative yourself to review its pairings. All approval and release steps stay manual.

## Human review

1. Select one draft ID. Alternatives for a source and event date compete for one release. To consider several cards together, copy the chosen lines into one local draft for that same event before previewing. Open the public source yourself, verify the UTC event and locale, and independently corroborate anything uncertain. Reject unsafe or unverifiable references, private people, tragedy and allegations. Write any revisions in the local draft.
2. Preview it against the current calendar. Read the ten pairings per card aloud and check the extra combinations with this and overlapping packs, including the actual fallback pairings in `daily` for each affected UTC day. Check grammar, repetition, unintended meanings and humor without context. Use a public-safe editor alias of 2–32 lowercase letters, digits or hyphens, starting with a letter or digit.
3. Only after approval, pass the displayed digest and alias to `approve`. The digest binds the draft and pairings to the preview. A changed preview requires another review. The command prints the merged proposal to stdout, preserving other releases and omitting siblings. Always redirect to a separate file.

```sh
DRAFTS=.local/drafts.json  # or the downloaded .local/<pack-id>-pending.json
node scripts/editorial/cli.ts preview "$DRAFTS" "$PACK_ID"
node scripts/editorial/cli.ts approve "$DRAFTS" "$PACK_ID" "$EDITOR_ALIAS" "$DIGEST" > .local/proposed.json
```

4. Inspect the proposed file. Copy it to [the release calendar](../apps/api/src/daily/releases.json) in a reviewed change and run `node scripts/editorial/cli.ts validate` and `npm run check`. Re-preview each additional pack against the updated calendar. Reject a proposal by leaving it out. Keep the checked-in file at `[]` to use only evergreen material when there are no live releases or recalls.

The reviewer field is a human attestation. The digest cannot authenticate the editor. Require trusted review of the final diff and the Daily editorial calendar check before merging release changes. The PR check compares the merge result to its base, rejects new expired entries and future approvals, and prevents rewriting approvals or removing recent recalls. The job uses only `contents: read` and the built-in artifact service. It cannot commit, merge, deploy or activate a draft. Deployment of the tested revision is a separate operation.

## Expiry and withdrawal

Both API runtimes validate the bundled calendar at startup. Only reviewed en-US entries with known sources and effective windows up to seven days overlapping the event date are accepted. A new deal may use a scheduled pack from `startsAt` until the earlier of `endsAt` and `expiresAt`, exclusive. Times are UTC Unix milliseconds. Normal expiry preserves dealt text. The engine fills from evergreen material and reserves at most one fresh answer per hand. Friend groups and practice continue using evergreen material.

To recall an approved pack, produce a proposed change and use the same review and deployment process on every serving instance.

```sh
node scripts/daily-calendar.ts withdraw apps/api/src/daily/releases.json "$PACK_ID" > .local/withdrawn.json
```

A recall voids the round and hides its text on refresh. Keep released and withdrawn records for at least three days past the effective end and longer if affected snapshots can still appear. Prune older entries before the 64-pack limit. Never reuse a pack ID. Corrections need a new draft and review. See [the fixture tests](../tests/editorial.test.ts) for offline validation of feed failures, approval, duplicates, expiry and recalls.
