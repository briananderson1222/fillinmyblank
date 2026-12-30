# Fill in my Blank

Friends play at different times. Every player owns one judging seat and may answer several other blanks independently. Make the next prompt available as soon as a winner is chosen. Never manufacture live replies.

Read [the runnable guide](README.md), [the product brief](docs/product.md) and [architecture](docs/architecture.md) as relevant. The standalone prototype is a design reference. The Expo app and contract tests describe shipped behavior.

## Feature work

- Keep rule changes in `packages/engine` and API shapes in `packages/contracts`. The engine has no platform, DB or clock dependencies. Scope secrets, sessions, stores and runtime bindings to the API. The client never imports the engine.
- Keep the pilot within free allowances and below $5/month. Before adding a service estimate requests, queries, steady connections, retained data and idle behavior. Prefer standard interfaces and local tests. DNS and live credentials belong outside this public repo.
- Use current stable compatible dependencies. Check [support and licensing](docs/dependencies.md), including transitive changes. Keep changes small enough to verify in one feature thread.
- Run `npm ci` after checkout, then `npm run check`. For database or release work use a disposable PostgreSQL database, set TEST_DATABASE_URL and run `npm run ci`. CI also checks audit, SDK compatibility and budget regressions against the PR base. Report any untested paths. Protect anonymity in screenshots, telemetry and fixture data.
- Extend observable tests with the behavior. Ratchet budgets down when gains are stable. Avoid loosening gates to make a change green. Main builds release artifacts. Publishing, provisioning and changing DNS are separate operations.

## Local skills

Open the matching file when working in these areas. They are also discoverable under `.agents/skills`.

- [fimb-rounds](.agents/skills/fimb-rounds/SKILL.md) for membership, submissions, deadlines or judging.
- [fimb-performance](.agents/skills/fimb-performance/SKILL.md) for queries, pools, caching, budgets or hosts.
- [fimb-motion](.agents/skills/fimb-motion/SKILL.md) for the Expo UI, animation, gestures or feedback.
- [fimb-decks](.agents/skills/fimb-decks/SKILL.md) for editorial tools, topicality and private cards.
