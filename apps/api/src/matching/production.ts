import { identifier, type MatchingCommand, type MatchingView } from '@fimb/contracts';
import { botTable, type BotCareer, match, RuleError } from '@fimb/engine';
import type { Pool, PoolClient } from 'pg';
import { recordActivity } from '../activity/events.ts';
import { authenticated, human, legacyBotCount, random, SocialError } from '../social/model.ts';
import { hash } from '../social/router.ts';
import { turnEvents } from './events.ts';
import { matchRoutes } from './index.ts';
import { loadRooms } from './rooms.ts';
import { exclusions, lockPlayers, privateBlocks, safety, throttle } from './safety.ts';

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

async function lobby(
  tx: PoolClient,
  actor: string,
  command: MatchingCommand | undefined,
  block: Awaited<ReturnType<typeof lockPlayers>>,
  paused: boolean,
  visiting: boolean,
  clock: () => number,
) {
  const { state, save } = await loadRooms(tx, actor, command, clock());
  const now = clock();
  const roster = [
    ...new Set([
      actor,
      ...state.quick.map((q) => q.circle.players[0].id),
      ...state.parties.filter((p) => p.expiresAt > now).flatMap((p) => Object.keys(p.refs)),
    ]),
  ];
  if (roster.length > 32) throw new RuleError('Game unavailable. Refresh your games.');
  const { invited, blocked } = await exclusions(tx, roster);
  if (!invited.includes(actor)) throw new SocialError(403, 'Matching unavailable.');
  const events = turnEvents(state, actor, command, now);
  const view = match(
    state,
    { invited, queue: paused ? 'paused' : 'available', indexed: true, blocked, visiting },
    actor,
    command?.kind === 'moreBlocks' || command?.kind === 'unblock' ? undefined : command,
    random,
    now,
  );
  await safety(tx, state, actor, block, now);
  const blocks = await privateBlocks(tx, actor, command);
  view.blocked = blocks.slice(0, 4);
  view.moreBlocks = blocks.length > 4;
  await save(tx);
  if (events.length) await recordActivity(tx, events);
  return view;
}

export function productionMatches(pool: Pool, gate: Gate, clock: () => number) {
  return matchRoutes(async (token, command) => {
    const digest = await hash(token);
    const tx = await pool.connect();
    try {
      const soloRead = gate.access === 'bots' && !command;
      const { rows } = await tx.query<{
        id: string;
        practice: boolean;
        career?: BotCareer;
        linked?: boolean;
      }>(
        soloRead
          ? `SELECT p.id,p.practice,b.career FROM sessions s JOIN players p ON p.id=s.player
          LEFT JOIN matching_bots b ON b.player=p.id WHERE s.digest=$1`
          : gate.access === 'members'
            ? `SELECT p.id,p.practice,EXISTS(SELECT FROM identities WHERE player=p.id) AS linked
              FROM sessions s JOIN players p ON p.id=s.player WHERE s.digest=$1`
            : 'SELECT p.id,p.practice FROM sessions s JOIN players p ON p.id=s.player WHERE s.digest=$1',
        [digest],
      );
      const actor = human(rows[0]).id;
      if (gate.access === 'members' && !rows[0].linked)
        throw new SocialError(
          403,
          'Connect an account in Account & privacy to use Quick play and parties.',
        );
      if (gate.owner && actor !== gate.owner) throw new SocialError(403, 'Matching unavailable.');
      if (soloRead) {
        const view: MatchingView = { access: 'bots', queue: 'closed', games: [] };
        botTable(rows[0].career ?? { rounds: 0, wins: 0 }, actor, undefined, random, view);
        return view;
      }
      if (command) await throttle(tx, actor, command, clock());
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
            : await lobby(
                tx,
                actor,
                solo ? undefined : command,
                block,
                !!gate.paused,
                !command,
                clock,
              );
        view.access = gate.access;
        const action =
          command?.kind === 'startBots'
            ? { ...command, botCount: command.botCount ?? legacyBotCount }
            : command;
        botTable(career, actor, solo ? action : undefined, random, view);
        if (solo)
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
