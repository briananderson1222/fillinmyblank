# Fill in my Blank

[![CI](https://github.com/briananderson1222/fillinmyblank/actions/workflows/ci.yml/badge.svg)](https://github.com/briananderson1222/fillinmyblank/actions/workflows/ci.yml)

A party game for friends on different schedules. Post a sentence, play cards in your friends’ games and come back to judge your own. Inspired by [the original mobile game](https://briananderson.xyz/projects/fill-in-my-blank/).

Play in several private groups under one guest profile. Each group has 3–8 players and each player judges one blank at a time in that group. You can answer a friend while your own replies are still coming in. No cloud account is needed to develop locally.

## Try both roles

Choose **Play now** on the welcome screen for a four-card hand with Pip as the bot judge. Choose **Practice judging** to deal the first prompt yourself. From Home, **Play now with bots** opens the saved unranked table when bot tables are enabled. Any waiting ballot there takes priority. In people mode, **Find players** goes to the lobby for explicit opt-in. Opening a link never enrolls anyone.

Choose **Practice** from an existing game to use a separate score. Adjust the number of bots from 2 to 7 with the minus and plus controls. The default is 4. No nickname or invite is needed.

1. On **You**, pick one of three prompts and post it. Tap any anonymous reply to preview the sentence, then crown a winner. The winner gets one star. Your next three prompts are ready immediately.
2. Choose **Pip** or **Dot**. Tap one of four cards, change your mind if you like and send. The bot judges your answer alongside the other bots’ cards. The latest winning line stays above the new hand.
3. **Exit practice** returns you to your previous game or the start screen. Practice is separate and starts fresh each time. Use **How to play** anywhere for the rules.

Pip, Dot, Kit, Ace, Bea, Max and Lou are labeled computer players. They choose from the real deck with simple preferences and randomized tie breaks. There are no model calls, pretend online counts or bots in friend groups.

## Play locally

Use Node 24 and npm. Run the API and Expo in separate terminals.

```sh
npm ci
npm run api
# In another terminal
npm run web
```

Open http://localhost:8081 in three independently opened tabs. Start a game, tap your avatar and open the group, then paste its invite code into the other two tabs with different nicknames. Click **Refresh games** to pick up new turns. Post a blank, answer it twice as different friends and crown a winner. Every person can also post their own blank. A refresh in the same tab restores the guest. Use the same profile to create or join another group. Switching groups preserves the current hands. Only the owner can share, replace or revoke the seven-day invite. Tap your avatar and use **Account & privacy → Create recovery code** and store the code privately before closing a web tab. Recovery replaces the old session and consumes the code. Restarting the in-memory API clears all games and recovery codes.

## Try the private pilot

Start the API with PostgreSQL as described below. The in-memory server supports practice, social profiles and group play. The database adds these features.

- Play a round with friends, then look back at the winning line, save a favorite or react. Joining later does not grant access to the earlier result.
- Open Rewards after a verdict to collect earned XP. Check group rankings, challenges and the cosmetic shop. Replaying a processed event cannot mint another reward. Practice has its own score.
- Open Daily to enter today's challenge. Return to vote on yesterday's entries and see earlier results. Activity and preferences stay inside the pilot.
- Matching is off by default. Only an explicit server-side tester list can enable it. Push delivery, live payments and public queues stay off. See the [pilot guide](docs/social-pilot.md).

For native development use `npm run game`. The development URL defaults to loopback. Use `EXPO_PUBLIC_API_URL` to point a device at a reachable test API. Only expose the guest preview to trusted testers. The [public site](site/README.md) at https://fillinmyblank.com links to the game at https://game.fillinmyblank.com. The game uses https://api.fillinmyblank.com.

## Persist locally

```sh
docker compose up -d --wait
export DATABASE_URL=postgres://fimb:local@127.0.0.1:5439/fimb
npm run db:migrate
npm run api
```

Any local PostgreSQL 17 works. Use a separate disposable database for integration tests. Migration checksums protect already applied files. **Upgrading from schema 001 requires a maintenance window.** Follow the [migration notes](docs/architecture.md#database-upgrades) before touching an existing database.

```sh
docker compose exec db createdb -U fimb fimb_test  # once
export TEST_DATABASE_URL=postgres://fimb:local@127.0.0.1:5439/fimb_test
npm run ci
```

`npm run check` runs lint, architecture and dependency gates, type checks, Worker packaging and tests. Without TEST_DATABASE_URL, Postgres and workerd integration tests skip. The full pipeline also exports Expo web and both native JS bundles, runs Chrome smoke tests and checks [budgets](scripts/budgets.json). Chrome stable is required for the smoke test. CI provisions Postgres and uses the runner's Chrome.

## Continue development

- [Optional Apple, Google and email sign-in, configuration and verification](docs/identity.md)
- [Opt-in native Play Games and Game Center connections](docs/game-services.md)
- [Product, original gameplay and feature threads](docs/product.md)
- [Compare and revise Daily drafts locally](docs/daily.md#local-draft-studio)
- [Animated prototype](docs/design/prototype.html) — open the local HTML file for a simulated walkthrough.
- [Architecture, query and cache policy](docs/architecture.md)
- [Dependency policy](docs/dependencies.md)
- [Contributor and agent guide](AGENTS.md)

This is a private preview. Account deletion, abuse controls, retention, production identity, delivery providers and signed store builds still need release review. Avoid real personal data.

For unsigned Android and iOS builds, see the [native build guide](docs/store/build.md) and [store review kit](docs/store/README.md).
