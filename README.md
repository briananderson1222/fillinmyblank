# Fill in my Blank

[![CI](https://github.com/briananderson1222/fillinmyblank/actions/workflows/ci.yml/badge.svg)](https://github.com/briananderson1222/fillinmyblank/actions/workflows/ci.yml)

A party game for friends on different schedules. Post a sentence, play cards in your friends’ games and come back to judge your own. Inspired by [the original mobile game](https://briananderson.xyz/projects/fill-in-my-blank/).

This is a working development slice for 3–8 guests. One private circle per guest session, one simultaneous judging seat per player. No cloud account needed.

## Try both roles

Choose **Practice with 2 bots** from the start screen or from an existing game. No nickname or invite is needed. The top row switches between three simultaneous games.

1. On **You**, pick one of three prompts and post it. Tap either anonymous reply to preview the sentence, then crown a winner. The winner gets one star. Your next three prompts are ready immediately.
2. Choose **Pip** or **Dot**. Tap one of four cards, change your mind if you like and send. The bot judges your answer against the other bot’s. The latest winning line stays above the new hand.
3. **Exit practice** returns you to your previous game or the start screen. Practice is separate and starts fresh each time. Use **How to play** anywhere for the rules.

Pip and Dot are labeled computer players. They choose from the real deck with simple preferences and randomized tie breaks. There are no model calls, pretend online counts or bots in friend groups.

## Play locally

Use Node 24 and npm. Run the API and Expo in separate terminals.

```sh
npm ci
npm run api
# In another terminal
npm run web
```

Open http://localhost:8081 in three independently opened tabs. Start a game, then paste its invite code into the other two tabs with different nicknames. Click **Refresh games** to pick up new turns. Post a blank, answer it twice as different friends and crown a winner. Every person can also post their own blank. A refresh in the same tab restores the guest. Restarting the in-memory API clears all games.

For native development use `npm run game`. The development URL defaults to loopback. Use `EXPO_PUBLIC_API_URL` to point a device at a reachable test API. Only expose the guest preview to trusted testers. The planned production origins are https://fillinmyblank.com and https://api.fillinmyblank.com.

## Persist locally

```sh
docker compose up -d --wait
export DATABASE_URL=postgres://fimb:local@127.0.0.1:5439/fimb
npm run db:migrate
npm run api
```

Any local PostgreSQL 17 works. Use a separate disposable database for integration tests. Migration checksums protect already applied files.

```sh
docker compose exec db createdb -U fimb fimb_test  # once
export TEST_DATABASE_URL=postgres://fimb:local@127.0.0.1:5439/fimb_test
npm run ci
```

`npm run check` runs lint, architecture and dependency gates, type checks, Worker packaging and tests. Without TEST_DATABASE_URL, Postgres and workerd integration tests skip. The full pipeline also exports Expo web and both native JS bundles, runs Chrome smoke tests and checks [budgets](scripts/budgets.json). Chrome stable is required for the smoke test. CI provisions Postgres and uses the runner's Chrome.

## Continue development

- [Product, original gameplay and feature threads](docs/product.md)
- [Animated prototype](docs/design/prototype.html) — open the local HTML file for a simulated walkthrough.
- [Architecture, query and cache policy](docs/architecture.md)
- [Dependency policy](docs/dependencies.md)
- [Contributor and agent guide](AGENTS.md)

The game is a guest preview. Account recovery, data deletion, complete history, moderation, push and production delivery are future work. Avoid real personal data.
