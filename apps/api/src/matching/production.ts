import { identifier, type MatchingCommand, type MatchingView } from '@fimb/contracts';
import { botTable, type BotCareer, type MatchingState, match, RuleError } from '@fimb/engine';
import type { Pool, PoolClient } from 'pg';
import { recordActivity } from '../activity/events.ts';
import { authenticated, human, legacyBotCount, random, SocialError } from '../social/model.ts';
import { hash } from '../social/router.ts';
import { turnEvents } from './events.ts';
import { matchRoutes } from './index.ts';
import { loadRooms, roomState } from './rooms.ts';
import {
  type Exclusion,
  exclusionQuery,
  resolveExclusions,
  exclusions,
  lockPlayers,
  privateBlocks,
  safety,
  throttle,
} from './safety.ts';

type Gate = { access: 'bots' | 'members'; owner?: string; paused?: boolean };

// Require both independent settings. A typo must never widen an owner test.
export function rollout(players?: string, queue?: string): Gate | undefined {
  if (players?.startsWith('owner:') && queue === 'owner') {
    const owner = identifier.safeParse(players.slice(6));
    if (owner.success) return { access: 'bots', owner: owner.data };
  }
  if (players === 'guests' && queue === 'bots') return { access: 'bots' };
  if (players === 'consenting' && (queue === 'enabled' || queue === 'paused'))
    return { access: 'members', paused: queue === 'paused' };
}

function botView(actor: string, career?: BotCareer | null) {
  const view: MatchingView = { access: 'bots', queue: 'closed', games: [] };
  botTable(career ?? { rounds: 0, wins: 0 }, actor, undefined, random, view);
  return view;
}

const memberSession = `SELECT p.id,p.practice,EXISTS(SELECT FROM identities WHERE player=p.id) AS linked
  FROM sessions s JOIN players p ON p.id=s.player WHERE s.digest=$1`;

// An active read takes compatible share locks on the caller only. A writer
// holding any of them sends us through normal locked reauthorization. Read
// the bucket and its exclusions from the same statement snapshot.
// A due cleanup hint or ineligible ticket skips the bucket transfer.
// Old snapshots may lack the hint. The engine checks expiry either way.
// COUNT uses the matching_members GIN index where EXISTS can scan every party.
const memberVisit = `WITH viewer AS MATERIALIZED (${memberSession}),
  tickets AS MATERIALIZED (
    SELECT slot,player,expires,ticket FROM matching_queue WHERE player IS NOT NULL
      AND bucket=(SELECT bucket FROM matching_queue WHERE player=(SELECT id FROM viewer))
  ),
  access AS MATERIALIZED (${exclusionQuery('ARRAY(SELECT player FROM tickets)')})
  SELECT id,practice,linked,
    CASE WHEN linked AND NOT practice
      AND NOT EXISTS (SELECT FROM matching_exclusions WHERE player=v.id)
      AND (SELECT count(*) FROM matching_parties WHERE party->'refs' ? v.id::text)=0
      AND (NOT EXISTS (SELECT FROM tickets) OR (
        NOT EXISTS (SELECT FROM tickets WHERE expires<=$2 OR ticket->'cleanupAt'<=to_jsonb($2::bigint))
        AND (SELECT count(*) FROM tickets)=(SELECT count(*) FROM access WHERE b IS NULL)
        AND EXISTS (SELECT FROM players p JOIN sessions s ON s.player=p.id
          JOIN matching_queue q ON q.player=p.id
          WHERE p.id=v.id AND s.digest=$1 FOR SHARE SKIP LOCKED)
      ))
    THEN json_build_object(
      'career',(SELECT career FROM matching_bots WHERE player=v.id),
      'blocks',ARRAY(SELECT block_ref FROM friendships WHERE anonymous_block=v.id
        AND block_ref>'00000000-0000-0000-0000-000000000000' ORDER BY block_ref LIMIT 5),
      'quick',(SELECT json_agg(ticket - 'cleanupAt' ORDER BY slot) FROM tickets),
      'access',CASE WHEN EXISTS (SELECT FROM tickets) THEN
        (SELECT json_agg(e) FROM access e) END
    ) END AS visit
  FROM viewer v`;

type Visit = {
  career: BotCareer | null;
  blocks: string[];
  quick: MatchingState['quick'] | null;
  access: Exclusion[] | null;
};

function blockPage(view: MatchingView, blocks: string[]) {
  view.blocked = blocks.slice(0, 4);
  view.moreBlocks = blocks.length > 4;
}

function roomRoster(state: MatchingState, actor: string, now: number) {
  const ids = [
    ...new Set([
      actor,
      ...state.quick.map((q) => q.circle.players[0].id),
      ...state.parties.filter((p) => p.expiresAt > now).flatMap((p) => Object.keys(p.refs)),
    ]),
  ];
  if (ids.length > 32) throw new RuleError('Game unavailable. Refresh your games.');
  return ids;
}

function unchangedVisit(visit: Visit, actor: string, queue: 'paused' | 'available', now: number) {
  const state = roomState(visit.quick ?? [], []);
  const access = visit.quick
    ? resolveExclusions(roomRoster(state, actor, now), visit.access ?? [])
    : { invited: [actor], blocked: () => false };
  if (!access.invited.includes(actor)) return;
  const before = JSON.stringify(state);
  const view = match(
    state,
    { ...access, queue, indexed: true, visiting: true },
    actor,
    undefined,
    random,
    now,
  );
  // Visits can clean up, deal or assign a stand-in. Discard any such
  // result and repeat from scratch under the normal transaction locks.
  if (before !== JSON.stringify(state)) return;
  blockPage(view, visit.blocks);
  view.access = 'members';
  botTable(visit.career ?? { rounds: 0, wins: 0 }, actor, undefined, random, view);
  return view;
}

async function lobby(
  tx: PoolClient,
  actor: string,
  command: MatchingCommand | undefined,
  block: Awaited<ReturnType<typeof lockPlayers>>,
  queue: 'paused' | 'available',
  visiting: boolean,
  clock: () => number,
) {
  const { state, save } = await loadRooms(tx, actor, command, clock());
  const now = clock();
  const roster = roomRoster(state, actor, now);
  const { invited, blocked } = await exclusions(tx, roster);
  if (!invited.includes(actor)) throw new SocialError(403, 'Matching unavailable.');
  const events = turnEvents(state, actor, command, now);
  const view = match(
    state,
    { invited, queue, indexed: true, blocked, visiting },
    actor,
    command?.kind === 'moreBlocks' || command?.kind === 'unblock' ? undefined : command,
    random,
    now,
  );
  await safety(tx, state, actor, block, now);
  blockPage(view, await privateBlocks(tx, actor, command));
  await save(tx);
  if (events.length) await recordActivity(tx, events);
  return view;
}

export function productionMatches(pool: Pool, gate: Gate, clock: () => number) {
  const queue = gate.paused ? 'paused' : 'available';
  return matchRoutes(async (token, command) => {
    const digest = await hash(token);
    const tx = await pool.connect();
    try {
      const soloRead = gate.access === 'bots' && !command;
      const soloStart = gate.access === 'bots' && command?.kind === 'startBots';
      const { rows } = await tx.query<{
        id: string;
        practice: boolean;
        career?: BotCareer | null;
        saved?: boolean | null;
        linked?: boolean;
        visit?: Visit | null;
      }>(
        soloRead || soloStart
          ? `SELECT p.id,p.practice,${soloRead ? 'b.career' : "b.career ? 'table' AS saved"}
          FROM sessions s JOIN players p ON p.id=s.player
          LEFT JOIN matching_bots b ON b.player=p.id WHERE s.digest=$1`
          : gate.access === 'members'
            ? command
              ? memberSession
              : memberVisit
            : 'SELECT p.id,p.practice FROM sessions s JOIN players p ON p.id=s.player WHERE s.digest=$1',
        gate.access === 'members' && !command ? [digest, clock()] : [digest],
      );
      const actor = human(rows[0]).id;
      if (gate.access === 'members' && !rows[0].linked)
        throw new SocialError(
          403,
          'Connect an account in Account & privacy to use Quick play and parties.',
        );
      if (gate.owner && actor !== gate.owner) throw new SocialError(403, 'Matching unavailable.');
      const { visit } = rows[0];
      if (visit) {
        const view = unchangedVisit(visit, actor, queue, clock());
        if (view) return view;
      }
      if (soloRead) return botView(actor, rows[0].career);
      if (command) await throttle(tx, actor, command, clock());
      if (soloStart && rows[0].saved) {
        // The first lookup is only a hint. Recheck the same authorized player,
        // session and deal after admission. A busy or missing row falls through.
        const { rows } = await tx.query<{ career: BotCareer }>(
          `SELECT b.career FROM sessions s JOIN players p ON p.id=s.player
           JOIN matching_bots b ON b.player=p.id
           WHERE s.digest=$1 AND p.id=$2 AND NOT p.practice FOR SHARE SKIP LOCKED`,
          [digest, actor],
        );
        if (rows[0]?.career.table) return botView(actor, rows[0].career);
      }
      await tx.query('BEGIN');
      try {
        const block = await lockPlayers(tx, actor, gate.access === 'members' ? command : undefined);
        const {
          rows: [record],
        } = await tx.query<{ career: BotCareer }>(
          `SELECT b.career FROM sessions s LEFT JOIN matching_bots b ON b.player=s.player
            WHERE s.digest=$1 AND s.player=$2 FOR SHARE OF s`,
          [digest, actor],
        );
        const career = authenticated(record).career ?? { rounds: 0, wins: 0 };
        const solo =
          command &&
          (command.kind === 'startBots' ||
            command.kind === 'rematchBots' ||
            ('circleId' in command && command.circleId === career.table?.id));
        if (gate.access === 'bots' && command && !solo)
          throw new SocialError(403, 'Only bot tables are available.');
        const view: MatchingView =
          gate.access === 'bots'
            ? { queue: 'closed', games: [] }
            : await lobby(tx, actor, solo ? undefined : command, block, queue, !command, clock);
        view.access = gate.access;
        const action =
          command?.kind === 'startBots'
            ? { ...command, botCount: command.botCount ?? legacyBotCount }
            : command;
        const resumed = soloStart && career.table;
        botTable(career, actor, solo ? action : undefined, random, view);
        if (solo && !resumed)
          await tx.query(
            `INSERT INTO matching_bots(player,career) VALUES($1,$2)
          ON CONFLICT(player) DO UPDATE SET career=excluded.career`,
            [actor, career],
          );
        await tx.query('COMMIT');
        return view;
      } catch (error) {
        await tx.query('ROLLBACK');
        throw error;
      }
    } finally {
      tx.release();
    }
  });
}
