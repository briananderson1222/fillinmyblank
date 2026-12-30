# Daily Blank pilot

## Mounts

Run the existing migration runner with `060_daily.sql` present. The runtime needs SELECT, INSERT, UPDATE and DELETE on daily_rounds, SELECT, INSERT and UPDATE on daily_entries, and permission to append to the shared outbox. Entry cleanup cascades from the round. Player IDs must be stable UUIDs. The identity adapter owns eligibility and account deletion. There is no foreign key to guest sessions.

Node and Workers mount this router in the PostgreSQL pilot. These are the injection points for an isolated fixture.

```ts
import { dailyPostgres, dailyRouter } from './daily/index.ts';
import { calendarDeck } from './daily/calendar.ts';

app.route('/v1/daily', dailyRouter({
  store: dailyPostgres(pool, append),
  authenticate,
  deck: calendarDeck(reviewedCalendar, 'en-US'),
}));
```

- Reuse the host pool. Resolve the bearer to a current, authorized pilot member on each request. Return `{ playerId, automated: false, practice: false }` for an eligible human and undefined for an invalid session. The router rejects practice and automated identities. Stable IDs never come from the move.
- `append(tx, fact)` must persist the private GameEvent using the provided pg PoolClient. An exception rolls back the entry. Deliver after commit. One accepted entry earns one daily_completed fact even if the ballot later lacks enough votes. The ID is `daily_completed:<round UUID>:<player UUID>`. A recall hides the round and prevents further moves. It does not claw back earned participation. Use DailyMemory for isolated development.
- Import DailyScreen and dailyClient from the game’s `src/daily` folder. Pass `sessionId` (a non-secret identity key), a stable `client` and `onBack`. Bind `dailyClient(request)` to the home transport. It supplies a full path and an optional JSON body. The transport attaches the bearer, handles lost sessions, throws on errors and returns parsed JSON. GET /v1/daily returns DailyFeed. POST /v1/daily/moves accepts DailyMove and returns the changed DailyRound. Retry conflicts return 409. The screen refreshes on resume and on request.
- The circle adapter exposes `deck.prompts(now, random, previous)` for three choices and `deck.forCircle(now, random, respondents, posted)` at post time. Keep the chosen prompt object server-side, including its optional pack ID. Assign the returned four-card hands to the shuffled, frozen audience once. Persist text and packIds. Expose only text. Check `deck.withdrawn(packIds, now)` on reads and moves to void affected seats without a score. Hook these into the host’s seat lifecycle during integration. Existing friend and practice behavior stays unchanged here.

## Rules and bounds

One UTC day each for entry, voting, then results. The first read freezes a shared prompt and seven-card pool. Each player sees four stable options. Only entrants vote, once, on all other distinct submitted answers in a stable shuffled order. A ballot needs at least three distinct answers. No author, vote count or entry order appears in the ballot. Only aggregate votes and a per-player spent flag survive.

A card's score is the fraction of completed eligible ballots choosing it. Identical replies share a score. With fewer than two eligible ballots for any candidate the round stays unranked. Compare fractions exactly and show all tied winners. The private percentile is 100 times the fraction of entrants scoring lower plus half the tied fraction, rounded. A full tie yields 50. The pilot caps each day at 512 entrants and each ballot at six choices.

The first read of a new round prunes older rounds and entries, retaining three days (at most 1,536 entries). Idle time creates no traffic. No service, job, polling, dependency or extra pool is required. A normal read uses one statement. The first reader needs one additional statement, and a losing creation race one more read. A move uses four statements including BEGIN and COMMIT plus the transactional outbox append for entry. At 500 daily players each reading once, entering and voting, budget about 1,500 requests and 5,000 SQL statements per day before identity, retries, outbox delivery or other features. Verify combined usage and Neon suspension before any live pilot. Writes serialize per day.

## Editorial discovery

[Daily editorial](../.github/workflows/editorial.yml) checks the next 21 UTC dates every Monday at 13:17 UTC on the default branch. Maintainers can run it manually. Download the seven-day `daily-drafts` artifact and extract `drafts.json` under `.local/`, or reproduce the run from the repository root with Node 24 after `npm ci`.

```sh
mkdir -p .local
node scripts/editorial/cli.ts discover > .local/drafts.json
```

The only remote inputs are the U.S. Naval Observatory's [moon phases](https://aa.usno.navy.mil/api/moon/phases/year?year=2027) and [seasons and orbit](https://aa.usno.navy.mil/api/seasons?year=2027) JSON for each year in the window. Discovery maps exact event labels and real UTC dates to locally written prompts and answers. It never copies external prose or follows links. A proposal is a lead for verification. The event date, original URL, locale, draft status and three-day window travel with the cards. IDs are stable across runs. Repeated, previously reviewed and recalled events are skipped while retained. Keep [the manual examples](daily-calendar.json) offline. They use the same review process.

The job allows two GETs per week, four at a year boundary, with an eight-second timeout, 32 KiB decoded limit per feed, no redirects or retries, and at most eight drafts. A failed feed makes the run red and saves any partial drafts. Ignore a missing or invalid artifact. A quiet week can return `[]`. Neither case affects serving. No player data, house cards, secrets, model, DB connections, queries or idle compute are involved. Budget $0 within GitHub's included allowance, at most 25 scheduled Linux runner minutes per month at the five-minute timeout plus PR checks and manual runs. The only retained output is small public-safe draft JSON. Disable the schedule if runner or artifact allowances are exhausted.

## Human review

1. Select one draft ID. Open the public source yourself, verify the UTC event and locale, and independently corroborate anything uncertain. Reject unsafe or unverifiable references, private people, tragedy and allegations. Write any revisions in the local draft.
2. Preview it against the current calendar. Read the ten pairings per card aloud and check the extra combinations with this and overlapping packs. Check grammar, repetition, unintended meanings and humor without context. Use a public-safe editor alias of 2–32 lowercase letters, digits or hyphens, starting with a letter or digit.
3. Only after approval, pass the displayed digest and alias to `approve`. The digest binds the draft and pairings to the preview. A changed preview requires another review. The command prints the merged proposal to stdout, preserving other releases and omitting siblings. Always redirect to a separate file.

```sh
node scripts/editorial/cli.ts preview .local/drafts.json "$PACK_ID"
node scripts/editorial/cli.ts approve .local/drafts.json "$PACK_ID" "$EDITOR_ALIAS" "$DIGEST" > .local/proposed.json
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
