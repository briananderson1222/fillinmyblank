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

## Offline editorial calendar

The examples in [daily-calendar.json](daily-calendar.json) are original drafts. No source is fetched. The source links and dates are for human verification. Use a trusted local calendar, never player input. Timestamps are UTC Unix milliseconds. No calendar means evergreen play.

```sh
node_modules/.bin/tsx scripts/daily-calendar.ts preview docs/daily-calendar.json eclipse-2027
node_modules/.bin/tsx scripts/daily-calendar.ts schedule docs/daily-calendar.json eclipse-2027 "$REVIEWER_ID" > .local/scheduled.json
node_modules/.bin/tsx scripts/daily-calendar.ts withdraw .local/scheduled.json eclipse-2027 > .local/withdrawn.json
```

Check the source, event date, locale and all ten preview sentences per card. Look for grammar, collisions, unsafe pairings, private references and context-dependent jokes. Only a human editor should run schedule. Reviewer IDs are attestations in a trusted file. Restrict edits through repository review. Changes to approved copy need a new draft and review. Commands write to stdout only. Copy only the reviewed scheduled or withdrawn records into [the API release calendar](../apps/api/src/daily/releases.json) in a reviewed PR. Preserve other active entries and recent recalls. Use a public-safe reviewer ID. Both runtimes validate this file once at startup and reject drafts. An empty file must be an empty JSON array. Deploy the tested revision to pick up changes. The daily route never fetches headlines or publishes from an external feed. Friend groups and practice continue to use the evergreen deck.

New deals use scheduled cards starting at startsAt and ending at the earlier of endsAt and expiresAt, exclusive. Regular expiry leaves dealt text intact. For emergency withdrawal, load the withdrawn calendar in every serving instance and retain the withdrawal record for as long as any affected snapshot can appear. Daily rounds then return only the withdrawn status and timing. A client already displaying the text must refresh. The adapter never reads circle text or player names.
