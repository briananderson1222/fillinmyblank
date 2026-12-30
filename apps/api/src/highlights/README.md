# Integrating highlights

Apply migration 030. The history table uses stable circle UUIDs and lives outside the hot circle snapshot. Use the existing application role with table read/write access, identity generation and permission to execute the two SQL functions. No service, scheduled jobs or external sends are involved.

## Social turn and membership hooks

Around the authoritative move in the locked transaction, take the pre-turn capture and call it only on success.

```ts
const capture = beforeHighlight(row.circle, row.player, move, {
  mode: row.mode,
  identify: (playerId) => ({ playerId, automated: false }), // human friends only
});
const events = turn(row, move, now);
const verdict = capture?.(row.circle, now);
```

Bind the verdict or SQL null in the existing circle update's `RETURNING highlight_append(id, $n::jsonb)`. The strict function skips nulls and keeps eight rounds. Under the same lock, include `highlight_leave(id, $n::uuid)` on leave, before a player can rejoin. Delete the circle's highlights on group deletion. The standalone alternatives are `recordHighlight` and `revokeHighlights` on the transaction client. In memory use `record`, `leave` and `remove` at commit. Do not expose the private verdict, audience or events in responses.

## Routes and client

After social 010, mount the router at the root of the Hono app. Use the request's existing pool, social session hash and activity outbox.

```ts
const store = postgresHighlights(pool, friendsAccess(hash), async (tx, event) => {
  await appendActivity(tx, [event]);
});
app.route('/', highlightsRouter(store));
```

The two routes are `GET /v1/games/:circleId/highlights` and `POST /v1/games/:circleId/highlights/:roundId`. Use `memoryHighlights(authorize, enqueue).store` for local memory. Authorization must return current members visible to the actor after both directions of blocks. For other modes supply their own identity, roster and bot flags. Practice is excluded. Sharing stays redacted unless both capture and current authorization set `sharingAllowed` under group consent and the viewer opts in. Only an evergreen winning line can appear, without names.

Render `Highlights` from the game's `src/highlights` inside a scrolling surface on demand. Pass `playerId`, `circleId` and a stable authenticated `request(path, body?)` that prefixes `/v1/`, rejects failed responses and returns parsed JSON. Unmount on sign-out. A player can react once per round to any other eligible reply. Private favorites expire with their rounds.

Run `npx tsx --test tests/highlights.test.ts tests/highlights.smoke.ts` with Chrome and a disposable TEST_DATABASE_URL. With a one-statement authority check and outbox insert, reading history or preview costs four statements including transaction boundaries. Saving a favorite costs five and a new reaction costs six. At 80 guests opening history twice and reacting once daily, this adds 240 requests and 1,120 statements a day. No additional idle connections are required.
