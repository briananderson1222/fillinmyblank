import { rewardCapped, rewardPeriod } from '@fimb/engine';
import type { Pool } from 'pg';
import type { GameEvent } from '../events.ts';
import { activityKey } from './events.ts';

type Channel = 'reminder' | 'digest' | 'turn' | 'verdict';
type Recap = 'won' | 'reaction_received' | 'daily_completed';
export interface Candidate {
  key: string;
  player: string;
  circle: string | null;
  round: string;
  channel: Channel;
  items: { kind: Recap; circle: string | null }[];
}
interface Claim extends Candidate {
  happened: number;
  scheduled: number;
  lease: number;
  attempts: number;
}
type Notice =
  { channel: Exclude<Channel, 'digest'> } | { channel: 'digest'; totals: Record<Recap, number> };
function notice(job: Candidate): Notice {
  if (job.channel !== 'digest') return { channel: job.channel };
  const totals = { won: 0, reaction_received: 0, daily_completed: 0 };
  for (const item of job.items) totals[item.kind]++;
  return { channel: 'digest', totals };
}

// Intentionally no provider, address, token, player identity or message body.
export class TestSink {
  readonly received = new Map<string, Notice>();
  async send({ key, ...payload }: Notice & { key: string }) {
    if (!this.received.has(key)) this.received.set(key, payload);
  }
}

const minute = 60_000;
const noticeLifetime = 48 * 60 * minute;
const maxAttempts = 4;

// Resolve once per batch using live membership, blocks and pending turn state.
// Return only allowed job keys. Missing or stale turns fail closed.
export type CheckActivity = (jobs: readonly Candidate[]) => Promise<ReadonlySet<string>>;

interface Access {
  player: string;
  circle: string | null;
  pendingRounds: readonly string[];
}

type Target = Pick<Candidate, 'player' | 'circle'> & { needsHand: boolean };

function needsHand(channel: Channel) {
  return channel !== 'verdict' && channel !== 'digest';
}

// Resolve active, unblocked human memberships in one lookup. A null circle
// means the active player's own daily challenge. Never include a practice seat.
export function activityCheck(
  lookup: (targets: readonly Target[]) => Promise<readonly Access[]>,
): CheckActivity {
  return async (jobs) => {
    const scopes = jobs.map((job) =>
      job.channel !== 'digest' ? [job.circle] : [...new Set(job.items.map((i) => i.circle))],
    );
    const access = await lookup(
      jobs.flatMap(({ player, channel }, index) =>
        scopes[index].map((circle) => ({ player, circle, needsHand: needsHand(channel) })),
      ),
    );
    const byPlayer = new Map(
      access.map((a) => [JSON.stringify([a.player, a.circle]), a.pendingRounds]),
    );
    const allowed = new Set<string>();
    for (const [index, job] of jobs.entries()) {
      if (
        scopes[index].length &&
        scopes[index].every((circle) => {
          const rounds = byPlayer.get(JSON.stringify([job.player, circle]));
          return (
            rounds &&
            (!needsHand(job.channel) || rounds.some((id) => activityKey(id) === job.round))
          );
        })
      )
        allowed.add(job.key);
    }
    return allowed;
  };
}

interface Fact extends Omit<Claim, 'channel' | 'items'> {
  channel: 'event';
  source: string;
  earnedToday?: number | null;
  kind: GameEvent['kind'];
  mode: GameEvent['mode'];
}

// Only a scoped reward visit can skip a fresh, already capped fact.
// A receipt can still owe coins, even on a newly recreated outbox job.
// Use a scalar primary-key probe per claimed job, never a hashed anti-join.
const rewardCount = `CASE WHEN q.attempts=1 AND
         (SELECT 1 FROM progression_receipts WHERE event_id=q.source) IS NULL
       THEN (SELECT days -> $6::text FROM progression_weeks
             WHERE player_id=$4::uuid::text AND week_start=$5) -> e.kind
       END AS "earnedToday"`;

const digestItems = `CASE WHEN q.channel='digest' THEN (
         SELECT coalesce(jsonb_agg(d),'[]'::jsonb) FROM (
           SELECT kind, circle FROM activity_events
           WHERE player=e.player AND digest_day=e.digest_day AND digest_generation=q.epoch
           ORDER BY happened DESC, event_key DESC LIMIT 20
         ) d
       ) ELSE '[]'::jsonb END AS items`;

async function claim(
  db: Pool,
  now: number,
  limit: number,
  events: true,
  player?: string,
  period?: ReturnType<typeof rewardPeriod>,
): Promise<Fact[]>;
async function claim(
  db: Pool,
  now: number,
  limit: number,
  events: false,
  player?: string,
): Promise<Claim[]>;
async function claim(
  db: Pool,
  now: number,
  limit: number,
  events: boolean,
  player?: string,
  period?: ReturnType<typeof rewardPeriod>,
) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 32)
    throw new RangeError('Invalid batch size');
  const scope = events
    ? 'AND event_player=$4'
    : 'AND source IN (SELECT event_key FROM activity_events WHERE player=$4)';
  // Committing the claim releases row locks before any callback. A crashed
  // claimant loses its lease and cannot overwrite a newer worker's outcome.
  const { rows } = await db.query<Claim | Fact>(
    `WITH picked AS (
       SELECT job_key,due FROM activity_outbox WHERE due <= $1 AND channel ${events ? '=' : '<>'} 'event'
       ${player ? scope : ''}
       ORDER BY due, job_key
       LIMIT $2 FOR UPDATE SKIP LOCKED
     )
     UPDATE activity_outbox q SET lease=q.lease+1, attempts=q.attempts+1, due=$3
     FROM picked, activity_events e
     WHERE q.job_key=picked.job_key AND e.event_key=q.source
       ${events && player ? 'AND e.player=$4' : ''}
     RETURNING picked.due::float8 AS scheduled, q.job_key AS key, q.channel, q.lease, q.attempts, e.player, e.circle, e.round_key AS round,
       q.source, e.kind, e.mode, e.happened::float8 AS happened,
       ${period ? rewardCount : digestItems}`,
    [
      now,
      limit,
      now + minute,
      ...(player ? [player] : []),
      ...(period ? [period.week, period.day] : []),
    ],
  );
  return rows.sort((a, b) => a.scheduled - b.scheduled || a.key.localeCompare(b.key));
}

interface Outcome {
  key: string;
  lease: number;
  due: number | null;
  deferred?: boolean;
  failed?: boolean;
}

async function settle(db: Pool, outcomes: Outcome[]) {
  await db.query(
    `UPDATE activity_outbox q SET due=r.due, attempts=q.attempts-coalesce(r.deferred,false)::int, failed=coalesce(r.failed,false)
     FROM jsonb_to_recordset($1::jsonb) AS r(key text, lease integer, due bigint, deferred boolean, failed boolean)
     WHERE q.job_key=r.key AND q.lease=r.lease`,
    [JSON.stringify(outcomes)],
  );
}

// Acknowledge only when all idempotent consumers, including ledger writes,
// finish. A worker that loses its lease can replay the same opaque identifiers.
export async function dispatchEvents(
  db: Pool,
  consume: (event: GameEvent) => Promise<void>,
  clock = Date.now,
  limit = 8,
  player?: string,
) {
  const now = clock();
  const rows = await claim(db, now, limit, true, player);
  return deliverEvents(db, rows, consume, clock, now);
}

export async function dispatchPlayerRewards(
  db: Pool,
  player: string,
  consume: (event: GameEvent) => Promise<void>,
  clock: () => number,
) {
  const now = clock();
  const period = rewardPeriod(now);
  const rows = await claim(db, now, 8, true, player, period);
  return deliverEvents(db, rows, consume, clock, now, period.day);
}

async function deliverEvents(
  db: Pool,
  rows: Fact[],
  consume: (event: GameEvent) => Promise<void>,
  clock: () => number,
  now: number,
  day?: number,
) {
  if (!rows.length) return 0;
  const outcomes: Outcome[] = [];
  for (const {
    source,
    earnedToday,
    key,
    lease,
    attempts,
    kind,
    player,
    circle,
    mode,
    happened,
    round,
  } of rows) {
    if (clock() >= now + minute) break;
    const outcome: Outcome = { key, lease, due: null };
    outcomes.push(outcome);
    if (attempts <= maxAttempts) {
      try {
        if (
          typeof earnedToday === 'number' &&
          kind !== 'turn_ready' &&
          rewardCapped(kind, earnedToday) &&
          rewardPeriod(happened).day === day
        )
          continue;
        await consume({
          id: source,
          kind,
          playerId: player,
          mode,
          occurredAt: happened,
          roundId: round,
          automated: false,
          ...(circle ? { circleId: circle } : {}),
        });
        continue;
      } catch {
        // Never persist errors from other features.
      }
    }
    if (attempts < maxAttempts) outcome.due = clock() + minute * 2 ** (attempts - 1);
    else outcome.failed = true;
  }
  await settle(db, outcomes);
  return rows.length;
}

// Shared by the batch policy and the final reservation under the preference lock.
export const channelEnabled = `CASE q.channel
    WHEN 'turn' THEN p.turns AND p.turn_epoch=q.epoch
    WHEN 'verdict' THEN p.verdicts AND p.verdict_epoch=q.epoch
    WHEN 'reminder' THEN p.reminders AND p.reminder_epoch=q.epoch
    WHEN 'digest' THEN p.digest AND p.digest_epoch=q.epoch
    ELSE false END`;

export async function drainActivity(
  db: Pool,
  check: CheckActivity,
  sink: { send: (notice: Notice & { key: string }, job: Claim) => Promise<void> },
  clock = Date.now,
  limit = 16,
  player?: string,
) {
  const now = clock();
  const rows = await claim(db, now, limit, false, player);
  if (!rows.length) return 0;
  // activity_append can only move an event earlier. Unless the clock went
  // backwards, policy would reject every notice in an already expired batch.
  if (rows.every((job) => job.happened <= now - noticeLifetime)) {
    const at = clock();
    if (at >= now + minute) return rows.length;
    if (at >= now) {
      await settle(
        db,
        rows.map(({ key, lease }) => ({ key, lease, due: null })),
      );
      return rows.length;
    }
  }
  const allowed = await Promise.resolve()
    .then(() => check(rows))
    .catch(() => undefined);
  const at = clock();
  if (at >= now + minute) return rows.length;
  // Re-evaluate in the current zone. A local end time can be missing or
  // repeated. PostgreSQL resolves it to an instant, then the next run checks again.
  const policy = await db.query<{ key: string; resume: number | null }>(
    `WITH eligible AS (
       SELECT q.job_key, p.zone, p.quiet_start, p.quiet_end,
         to_timestamp($2::bigint / 1000.0) AT TIME ZONE p.zone AS local_now
       FROM activity_outbox q JOIN activity_events e ON e.event_key=q.source
       JOIN activity_preferences p USING(player)
       JOIN jsonb_to_recordset($1::jsonb) AS claimed(key text, lease integer)
         ON q.job_key=claimed.key AND q.lease=claimed.lease
       WHERE q.due > $2 AND NOT p.muted
         AND e.happened > $2::bigint - ${noticeLifetime}
         AND ${channelEnabled}
     ), hours AS (
       SELECT *, extract(hour FROM local_now) AS h FROM eligible
     )
     SELECT job_key AS key,
       CASE WHEN (h-quiet_start+24)%24 < (quiet_end-quiet_start+24)%24
         THEN (extract(epoch FROM (((local_now::date + (h>=quiet_end)::int)
            + make_time(quiet_end,0,0)) AT TIME ZONE zone))*1000)::float8 END AS resume
     FROM hours`,
    [JSON.stringify(rows.map(({ key, lease }) => ({ key, lease }))), at],
  );
  const decisions = new Map(policy.rows.map((p) => [p.key, p.resume]));
  const outcomes: Outcome[] = [];
  for (const job of rows) {
    const { key, lease, attempts } = job;
    const resume = decisions.get(key);
    const outcome: Outcome = { key, lease, due: null };
    outcomes.push(outcome);
    if (resume === undefined || attempts > maxAttempts || (allowed && !allowed.has(key))) continue;
    if (resume !== null) {
      outcome.due = resume;
      outcome.deferred = true;
      continue;
    }
    if (allowed && clock() < now + minute) {
      try {
        await sink.send({ key, ...notice(job) }, job);
        continue;
      } catch {
        // No error text in storage or logs. The sink deduplicates ambiguous retries.
      }
    }
    if (attempts < maxAttempts) outcome.due = at + minute * 2 ** (attempts - 1);
    else outcome.failed = true;
  }
  await settle(db, outcomes);
  return rows.length;
}
