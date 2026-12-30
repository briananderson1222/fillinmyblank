# Portable, low-cost first release

The Expo client talks HTTP to our own origin. Hono runs on Node or Cloudflare Workers. The game engine receives typed values and an injected random source. It has no driver or cloud imports. The Store interface owns atomicity. Tests replay the same API sequence in memory, on Node with PostgreSQL and on a bundled local Worker with Hyperdrive simulation.

## Budget

Target $0 recurring infrastructure for an idle or small private pilot. No public deployment, billing switch or vendor credentials are included. Check current limits before enabling traffic.

- [Workers Free](https://developers.cloudflare.com/workers/platform/limits/) allows 100k daily requests and 10 ms CPU per invocation. Local elapsed time cannot prove edge CPU eligibility.
- [Hyperdrive Free](https://developers.cloudflare.com/hyperdrive/platform/pricing/) allows 100k queries per day across the account. Count transaction overhead. Monitor other projects sharing the account.
- [Neon Free](https://neon.com/pricing) provides 100 CU-hours a month. At a quarter CU that means roughly 400 active hours. Watch storage, idle connections and transfer. A constantly warm database can exceed the free allowance. Test suspend with the actual pool. Keep health checks off the DB and avoid frequent scheduled reads.
- At 500 players, 20 moves and 20 inbox reads each per day, budget roughly 50k database statements before joins, retries, authentication work or jobs. This is a planning example. Measure actual traffic. Keep a hard stop on upgrades until a new budget is approved. Domain registration and store memberships are separate.

## State and queries

A single bounded versioned JSONB snapshot per circle keeps the first eight-player implementation small. Look up the guest by token digest and join its circle by indexed UUID in one SELECT. Retrieve only the snapshot and identifiers needed to compute the private view. Pin hands and prompts. A transaction locks one circle row, validates the transition, updates the snapshot and commits. Duplicates conflict and cannot double-award. Different circles can run concurrently. Private fields are removed in the server projection.

Updates serialize writers in a circle. Keep history, analytics, notification queues and media outside that hot row. If multiple circles per identity or lock contention become important, migrate to normalized memberships, rounds, entries and a per-player inbox projection. Use explicit fields, bound parameters, indexed predicates, keyset pagination and bounded joins. Require plan evidence for new hot queries. Avoid an extra fetch per participant.

## Pool and cache policy

Node shares one lazy pg pool per process, default four connections, with bounded acquisition, query and idle timeouts. Multiply DB_POOL_MAX by replicas, reserve migration capacity and remain under the upstream limit. Workers open at most one connection per invocation and close in finally. Bind HYPERDRIVE to a direct Postgres endpoint with query caching disabled for mutable and private data. Local simulation tests SQL and connection lifecycle. Verify the hosted pool, idle suspension and database-side statement timeouts before launch.

Guest credentials use SecureStore on native and sessionStorage per web tab. They are opaque bearer capabilities. The database stores digests. Guests have no account recovery or automatic expiry yet. Use an identity adapter for Better Auth before public signup. Do not forward credentials to metrics or embed service secrets in Expo.

Private API responses use Cache-Control no-store. TanStack Query coalesces same-session reads in memory with 15 seconds of freshness and two minutes of inactive cache lifetime. The rendered screen retains its last snapshot. Manual refresh bypasses freshness. A move returns the next view, cancelling pending reads before replacing cached data. Switching identities or losing a session clears the cache. Reserve CDN caching for fingerprinted public assets. No polling.

## Build and release

The Quality check exports web assets, Android and iOS JavaScript bytecode and the API Worker. Main uploads a SHA-labelled bundle with checksums, a revision, migrations and web assets. No public workflow holds production credentials. Release tooling should verify the source commit, CI status and artifact digest before consuming it. Production requires configured bindings, TLS, a tested database restore, health and guest smoke checks and a compatible rollback. Native exports do not produce signed binaries.

PRs compare budgets to their base commit, and CI enforces absolute limits. Reduce ceilings after stable improvements. Treat any new performance envelope as an explicit design decision. Use sampled timings to investigate trends. Use deterministic SQL counts, payload and bytes to block regressions.
