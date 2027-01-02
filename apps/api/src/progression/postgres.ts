import {
  earnReward,
  profileRewards,
  rewardPeriod,
  weeklyRace,
  type PlayRun,
  type RewardTotals,
  type RewardWeek,
} from '@fimb/engine';
import type { Pool } from 'pg';
import type { GameEvent } from '../events.ts';
import type { CoinReward, RewardsReader } from './index.ts';

interface Snapshot {
  totals: RewardTotals | null;
  days: RewardWeek | null;
  previous: PlayRun | null;
}
interface Delivery extends Snapshot {
  following: PlayRun | null;
  coins: CoinReward[] | null;
}

const snapshot = `
    (SELECT days FROM progression_weeks WHERE player_id=$1 AND week_start=$2) AS days,
    (SELECT json_build_object('start',first_day,'end',last_day,'days',days)
       FROM progression_runs WHERE player_id=$1 AND first_day <= $3
       ORDER BY first_day DESC LIMIT 1) AS previous`;

// On PostgreSQL 17, equality lets the planner drop player from ORDER BY and
// scan activity_retention past every newer event. Singleton ANY keeps the
// full activity_player_recent ordering for the limited scan.
const profile = `
  SELECT p.totals, p.featured, p.seen, ${snapshot},
  (SELECT json_build_object('wins',count(*) FILTER (WHERE kind='won'),'results',count(*))
   FROM (SELECT kind,mode FROM activity_events WHERE player=ANY(ARRAY[$1::text::uuid]) AND happened<=$4
     ORDER BY player,happened DESC,event_key DESC LIMIT 100) latest
   WHERE mode='friends' AND kind IN ('won','verdict')) AS recent
  FROM (VALUES ($1::text)) AS viewer(id)
  LEFT JOIN progression_profiles p ON p.player_id=viewer.id`;

const delivery = `
  SELECT (SELECT totals FROM progression_profiles WHERE player_id=$1) AS totals, ${snapshot},
    (SELECT json_build_object('start',first_day,'end',last_day,'days',days)
       FROM progression_runs WHERE player_id=$1 AND first_day > $3
       ORDER BY first_day LIMIT 1) AS following,
    (SELECT coins FROM progression_receipts WHERE event_id=$4 AND player_id=$1) AS coins`;

// Every write depends on the receipt. A second ID for the same round/kind
// (including another reaction on the same result) cannot advance any projection.
const persist = `
  WITH receipt AS (
    INSERT INTO progression_receipts (event_id,player_id,kind,round_id,coins)
    VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT DO NOTHING RETURNING player_id
  ), profile AS (
    INSERT INTO progression_profiles (player_id, totals) SELECT player_id,$6::jsonb FROM receipt
    ON CONFLICT (player_id) DO UPDATE SET totals=excluded.totals
  ), week AS (
    INSERT INTO progression_weeks SELECT player_id,$7::int,$8::jsonb FROM receipt
    ON CONFLICT (player_id,week_start) DO UPDATE SET days=excluded.days
  ), merge_runs AS (
    DELETE FROM progression_runs USING receipt
    WHERE progression_runs.player_id=receipt.player_id AND first_day > $9 AND first_day <= $10
  ), visit AS (
    INSERT INTO progression_runs SELECT player_id,$9::int,$10::int,$11::int FROM receipt WHERE $9 IS NOT NULL
    ON CONFLICT (player_id,first_day) DO UPDATE SET last_day=excluded.last_day,days=excluded.days
  ), board AS (
    INSERT INTO progression_scores
      SELECT $12,scope,player_id,$13::int FROM receipt CROSS JOIN unnest($14::text[]) AS scope
      WHERE $13 > 0
    ON CONFLICT (season,scope,player_id) DO UPDATE SET score=progression_scores.score+excluded.score
  )
  SELECT player_id FROM receipt`;

// Aggregate scores before looking up live names. When PostgreSQL overestimates
// accepted friendships, the inner order lets it probe players in rank order
// instead of hashing everyone. Exclude practice players before the cutoff.
function namedBoard(scores: string) {
  return `
  WITH peers(id) AS (
    SELECT $2::uuid
    UNION ALL SELECT high_id FROM friendships WHERE low_id=$2 AND status='friends'
    UNION ALL SELECT low_id FROM friendships WHERE high_id=$2 AND status='friends'
  ), ranked AS (${scores}
    GROUP BY peers.id ORDER BY score DESC,peers.id
  )
  SELECT ranked.id::text AS player_id,p.name,ranked.score
  FROM ranked JOIN players p ON p.id=ranked.id AND NOT p.practice
  ORDER BY ranked.score DESC,ranked.id LIMIT 20`;
}

const weekBoard = namedBoard(`
    SELECT peers.id,sum((d.value->>$3::text)::int)::int AS score
    FROM peers JOIN progression_weeks w ON w.player_id=peers.id::text AND w.week_start=$1
    CROSS JOIN LATERAL jsonb_each(w.days) d
    WHERE (d.value->>$3::text)::int>0`);
// Never reuse the anonymous aggregate: older seasons include Daily XP.
const friendsBoard = namedBoard(`
    SELECT peers.id,sum(s.score)::int AS score
    FROM peers JOIN progression_scores s ON s.player_id=peers.id::text AND s.season=$1 AND s.scope <> ''`);

export function progression(
  pool: Pool,
): RewardsReader & { consume(event: GameEvent): Promise<CoinReward[]> } {
  return {
    async consume({ id, playerId, kind, mode, automated, roundId, occurredAt, circleId }) {
      if (automated || mode === 'practice' || kind === 'turn_ready') return [];
      if ((kind === 'daily_completed') !== (mode === 'daily')) return [];
      const period = rewardPeriod(occurredAt);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // Serialize across circles, including the first event. Read in a fresh
        // statement after taking the lock so concurrent retries see the commit.
        // A worker may already hold a lease for a now-deleted account.
        const live = await client.query(
          'SELECT FROM players WHERE id=$1 AND NOT practice FOR NO KEY UPDATE',
          [playerId],
        );
        if (!live.rowCount) {
          await client.query('COMMIT');
          return [];
        }
        const {
          rows: [row],
        } = await client.query<Delivery>(delivery, [playerId, period.week, period.day, id]);
        const change = row.coins
          ? undefined
          : earnReward(
              kind,
              period,
              row.totals ?? undefined,
              row.days ?? undefined,
              row.previous ?? undefined,
              row.following ?? undefined,
            );
        if (!change) {
          await client.query('COMMIT');
          return row.coins ?? [];
        }
        const coins = change.payouts.map(({ period: reason, resetsAt, coins: amount }) => ({
          playerId,
          reason,
          amount,
          idempotencyKey: `progression:${playerId}:${reason}:${resetsAt}`,
        }));
        const { run } = change;
        const result = await client.query(persist, [
          id,
          playerId,
          kind,
          roundId,
          JSON.stringify(coins),
          change.totals,
          period.week,
          change.days,
          run?.start,
          run?.end,
          run?.days,
          period.season,
          change.score,
          circleId && mode !== 'daily' ? ['', circleId] : [''],
        ]);
        await client.query('COMMIT');
        // On redelivery, return the original instructions even if tuning changed.
        // The shop credits by idempotencyKey before the outbox acknowledges the fact.
        return result.rowCount ? coins : [];
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },

    async profile(playerId, now) {
      const { week, day } = rewardPeriod(now);
      const {
        rows: [row],
      } = await pool.query<
        Snapshot & {
          featured: string | null;
          seen: RewardTotals | null;
          recent: { wins: number; results: number };
        }
      >(profile, [playerId, week, day, now]);
      const rewards = profileRewards(
        now,
        row.totals ?? undefined,
        row.days ?? undefined,
        row.previous ?? undefined,
        row.featured,
        row.seen,
      );
      if (row.recent.results) rewards.recent = row.recent;
      return rewards;
    },

    async display(playerId, now, change) {
      if (change.kind === 'dismiss') {
        // A stale screen must never swallow a newer unlock.
        const result = await pool.query(
          `UPDATE progression_profiles SET seen=totals
           WHERE player_id=$1 AND totals->>'xp'=$2`,
          [playerId, String(change.xp)],
        );
        return !!result.rowCount;
      }
      const {
        rows: [row],
      } = await pool.query<{ totals: RewardTotals }>(
        'SELECT totals FROM progression_profiles WHERE player_id=$1',
        [playerId],
      );
      // Unlocks are permanent. Compare the previous selection under the
      // UPDATE lock to reject a stale tab, but accept a lost-response retry.
      if (
        !row ||
        (change.id !== null &&
          !profileRewards(now, row.totals).achievements.some((r) => r.id === change.id))
      )
        return false;
      const result = await pool.query(
        `UPDATE progression_profiles SET featured=$2
         WHERE player_id=$1 AND (featured IS NOT DISTINCT FROM $3 OR featured IS NOT DISTINCT FROM $2)`,
        [playerId, change.id, change.previous],
      );
      return !!result.rowCount;
    },

    async rankings(playerId, now, group) {
      const { season, endsAt, week } = rewardPeriod(now);
      const race = group === 'weekly' ? weeklyRace(week) : undefined;
      const circle = typeof group === 'object' ? group : undefined;
      const names = new Map(circle?.members.map((m) => [m.id, m.name]));
      const select = 'SELECT player_id, score FROM progression_scores WHERE season=$1 AND scope=$2';
      const order = ' ORDER BY score DESC, player_id LIMIT 20';
      const { rows } = await pool.query<{ player_id: string; score: number; name?: string }>(
        race
          ? weekBoard
          : group === 'friends'
            ? friendsBoard
            : circle
              ? `${select} AND player_id=ANY($3::text[])${order}`
              : select + order,
        race
          ? [week, playerId, race.kind]
          : group === 'friends'
            ? [season, playerId]
            : circle
              ? [season, circle.circleId, [...names.keys()]]
              : [season, ''],
      );
      let rank = 0;
      const entries = rows.map(({ player_id, score, name }, i) => {
        if (score !== rows[i - 1]?.score) rank = i + 1;
        return {
          rank,
          score,
          mine: player_id === playerId,
          ...(group && { name: name ?? names.get(player_id) }),
        };
      });
      if (race)
        return {
          season: new Date(week * 86400000).toISOString().slice(0, 10),
          endsAt: race.endsAt,
          race: { title: race.title, criterion: race.criterion },
          entries,
        };
      return { season, endsAt, entries };
    },
  };
}
