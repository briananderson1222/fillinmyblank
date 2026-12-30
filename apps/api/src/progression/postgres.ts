import {
  earnReward,
  profileRewards,
  rewardPeriod,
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
  following: PlayRun | null;
  coins: CoinReward[] | null;
}

const snapshot = `
  SELECT
    (SELECT totals FROM progression_profiles WHERE player_id=$1) AS totals,
    (SELECT days FROM progression_weeks WHERE player_id=$1 AND week_start=$2) AS days,
    (SELECT json_build_object('start',first_day,'end',last_day,'days',days)
       FROM progression_runs WHERE player_id=$1 AND first_day <= $3
       ORDER BY first_day DESC LIMIT 1) AS previous`;

const delivery =
  snapshot +
  `,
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
    INSERT INTO progression_profiles SELECT player_id,$6::jsonb FROM receipt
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
        } = await client.query<Snapshot>(delivery, [playerId, period.week, period.day, id]);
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
        const coins = change.completed.map(({ period: reason, resetsAt, coins: amount }) => ({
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
      } = await pool.query<Snapshot>(snapshot, [playerId, week, day]);
      return profileRewards(
        now,
        row.totals ?? undefined,
        row.days ?? undefined,
        row.previous ?? undefined,
      );
    },

    async rankings(playerId, now, group) {
      const { season, endsAt } = rewardPeriod(now);
      const names = new Map(group?.members.map((m) => [m.id, m.name]));
      const select = 'SELECT player_id, score FROM progression_scores WHERE season=$1 AND scope=$2';
      const order = ' ORDER BY score DESC, player_id LIMIT 20';
      const { rows } = await pool.query<{ player_id: string; score: number }>(
        group ? `${select} AND player_id=ANY($3::text[])${order}` : select + order,
        group ? [season, group.circleId, [...names.keys()]] : [season, ''],
      );
      let rank = 0;
      const entries = rows.map(({ player_id, score }, i) => {
        if (score !== rows[i - 1]?.score) rank = i + 1;
        return {
          rank,
          score,
          mine: player_id === playerId,
          ...(group && { name: names.get(player_id) }),
        };
      });
      return { season, endsAt, entries };
    },
  };
}
