---
name: fimb-performance
description: Measure or change FIMB query plans, pool lifetime, player caches, cloud spend or performance ratchets.
---
Read docs/architecture.md and scripts/budgets.json. Capture before and after on the same fixture and runtime. For SQL, run tests/performance.test.ts against disposable Postgres. Count BEGIN and COMMIT, measure the response and inspect EXPLAIN (ANALYZE, BUFFERS) on realistic synthetic data. Never run write plans against live data.

A Node process shares one bounded pool. A Worker invocation owns its client and closes it in finally. Hyperdrive handles origin pooling with query caching disabled. Include background jobs and migrations when budgeting connections. Keep requests and joins bounded as circle size grows.

Check session changes, late responses, mutation feedback, stale reads and manual refresh. Keep private state out of disk caches, shared CDN responses, logs and query keys. Reuse the move response. Check idle database hours as well as query counts before adding a timer.

Run npm run ci with TEST_DATABASE_URL. Compare limits and actual values, including mobile bytecode. Separate noisy timing observations from deterministic gates. Explain the cause of regressions and the smallest fix.
