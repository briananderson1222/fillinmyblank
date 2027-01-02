# Portable, low-cost first release

The Expo client talks HTTP to our own origin. Hono runs on Node or Cloudflare Workers. The game engine receives typed values and an injected random source. It has no driver or cloud imports. The Store interface owns atomicity. Tests replay the same API sequence in memory, on Node with PostgreSQL and on a bundled local Worker with Hyperdrive simulation.

## Budget

Target $0 recurring infrastructure for an idle or small private pilot. No public deployment, billing switch or vendor credentials are included. Check current limits before enabling traffic.

- [Workers Free](https://developers.cloudflare.com/workers/platform/limits/) allows 100k daily requests and 10 ms CPU per invocation. Local elapsed time cannot prove edge CPU eligibility.
- [Hyperdrive Free](https://developers.cloudflare.com/hyperdrive/platform/pricing/) allows 100k queries per day across the account. Count transaction overhead. Monitor other projects sharing the account.
- [Neon Free](https://neon.com/pricing) provides 100 CU-hours a month. At a quarter CU that means roughly 400 active hours. Watch storage, idle connections and transfer. A constantly warm database can exceed the free allowance. Test suspend with the actual pool. Keep health checks off the DB and avoid frequent scheduled reads.
- At 500 players, 20 moves and 20 inbox reads each per day, budget roughly 50k database statements before joins, retries, authentication work or jobs. That excludes features such as rewards. At five statements per newly processed reward event, even ten such events per player add 25k statements before claims, retries, ledger credits, settlement and reads. Do not size a free pilot from inbox traffic alone. Measure actual traffic. Keep a hard stop on upgrades until a new budget is approved. Domain registration and store memberships are separate.

## State and queries

A player can belong to several circles. Sessions resolve to a player by token digest. Invitations are separate, expiring capabilities. A stable circle UUID selects a game but grants no access. The home query joins the profile and a keyset page of memberships in one statement, four by default and eight at most. Each circle has a bounded JSONB snapshot with pinned hands and prompts. The server projects a separate private view per viewer.

A successful scoped move uses four statements. Begin a transaction, lock the authorized circle, update its snapshot with any new activity and verdict in the same statement, then commit. Revalidate the seat and actor under the lock. A duplicate verdict conflicts. A failed outbox write rolls back the turn. History, friendships, daily entries, progression and shop ledgers live outside the snapshot. Use explicit fields, bound parameters, indexed predicates, keyset pagination and bounded joins. Require plan evidence for new hot queries. Avoid an extra fetch per participant.

The PostgreSQL pilot mounts the same services on Node and Workers. Opening Rewards or Shop claims up to eight of that player's committed events per request. A trusted operator can run `npm run pilot:drain` with DATABASE_URL for one reward batch across players. Separate [Activity jobs](push.md) handle simulation, pruning and opt-in native delivery. Delivery defaults off. There is no scheduler. Consumers must accept retries, including a crash between XP and wallet writes. Use server-issued event IDs throughout.

## Database upgrades

Migration 010 replaces the invite-based foreign key and changes circle primary keys. The old binary cannot use the upgraded schema. Stop old writers, verify an encrypted backup and restore it to a separate database. Apply migrations in order as the schema owner. Check migration digests, restricted runtime grants, prior sessions, memberships, in-flight hands and a synthetic game before routing traffic. Preserve the original database. Before admitting writes you can revert to the old code and original database together. Once new writes are possible, fix forward or reconcile them explicitly before any rollback.

## Pool and cache policy

Node shares one lazy pg pool per process, default four connections, with bounded acquisition, query and idle timeouts. Multiply DB_POOL_MAX by replicas, reserve migration capacity and remain under the upstream limit. Workers open at most one connection per invocation and close in finally. Bind HYPERDRIVE to a direct Postgres endpoint with query caching disabled for mutable and private data. Local simulation tests SQL and connection lifecycle. Verify the hosted pool, idle suspension and database-side statement timeouts before launch.

Guest credentials use SecureStore on native and sessionStorage per web tab. They are opaque bearer capabilities. The database stores digests. Users can generate a single-use recovery code. Only its digest is stored. Recovery rotates the bearer and invalidates the previous session. Group invitations expire after seven days. [Apple, Google and email](identity.md) replace guest recovery with up to three verified sign-ins, one 30-day session and fresh verification for changes and erasure. Linked web sessions use persistent browser ciphertext and an origin-bound, non-exportable key. Verify signed builds and live provider configuration before public signup. Do not forward credentials to metrics or embed service secrets in Expo.

Private API responses use Cache-Control no-store. TanStack Query coalesces same-session reads in memory with 15 seconds of freshness and two minutes of inactive cache lifetime. The rendered screen retains its last snapshot. Manual refresh bypasses freshness. A move returns the next view. A dashboard check already in flight can still update other games. Circles played during that check keep their local view until their moves resolve, then retain the confirmed result. A partial update keeps the original freshness timestamp. Manual refresh and account changes cancel pending checks. Switching identities or losing a session clears the cache. Reserve CDN caching for fingerprinted public assets. A visible friend table waiting on replies or a verdict, or the inbox while your blank needs more replies, checks at 5, 15 and 35 seconds, then stops. A failed check pauses the schedule. If the browser was offline, a visible waiting page can use its next check when connectivity returns. After recovery, a still-waiting page schedules only the remaining checks, starting at five seconds. Failed attempts and reconnects count toward the same three additional Home reads per visit. Navigating away cancels the timers. Background checks are skipped. No new pool or persistent connection is needed.

## Build and release

The Quality check exports web assets, Android and iOS JavaScript bytecode and the API Worker. Main uploads a SHA-labelled bundle with checksums, a revision, migrations and web assets. No public workflow holds production credentials. Release tooling should verify the source commit, CI status and artifact digest before consuming it. Production requires configured bindings, TLS, a tested database restore, health and guest smoke checks and a compatible rollback. Native exports do not produce signed binaries.

PRs compare budgets to their base commit, and CI enforces absolute limits. Reduce ceilings after stable improvements. Treat any new performance envelope as an explicit design decision. Use sampled timings to investigate trends. Use deterministic SQL counts, payload and bytes to block regressions.


The rewards projection reads totals, this week and the most recent play run in one SQL statement. CI checks both a new player and a decade of weekly records against the same byte and query limits. The route also authenticates and may settle up to eight pending events, which have separate costs. Home reads the viewer’s coin balance, daily claim, collection pieces and unseen XP with indexed lookups in the existing statement. It never settles events. Each friends group can project up to eight explicitly shared sidekicks and frames via wallet primary keys. These decorations are added to the response after audience checks, never to saved results or ballot entries. No ranking, inventory list or reward processing runs on a turn read.

## Game links and history

The game host serves the Expo shell at `/`, `/profile`, `/friends`, `/daily`, `/rewards`, `/shop`, `/activity`, `/moments`, `/play` and `/turn`. Keep the Android manifest and iOS site association in sync with these destinations. The root stays in the browser. Invites use the separate `/join` fragment handler. A same-tab identity return can restore a public destination after authentication.

A fresh `/turn` opens the viewer’s next available turn, with judging first. If no turn is ready or a feature is unavailable, open the inbox. Never act on a hand, join a queue or claim a gift on navigation. Browser history stores a depth and a public return path. Exact seats, group filters and private actions stay in the current dashboard’s memory. Next turn replaces the table entry so Back can leave the table in one step. Back and Forward use directional motion unless the player prefers reduced motion.
