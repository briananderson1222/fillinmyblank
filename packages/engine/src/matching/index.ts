import type { MatchingCommand, MatchingView, MatchGame, Result } from '@fimb/contracts';
import { erasePlayer } from '../leave.ts';
import {
  advance,
  type Circle,
  empty,
  favorite,
  inbox,
  join,
  type Random,
  roundDeadline,
  RuleError,
} from '../index.ts';

const day = 86_400_000;
const answerLimit = 10;
const maxResponders = 4;
type Room = { id: string; refs: Record<string, string>; circle: Circle; expiresAt: number };
type Party = Room & { code: string };
type Ticket = Room & {
  lastAssigned?: number;
  previous?: string[];
  botFill: boolean;
  bots: string[];
  pending?: { index: number; since: number };
  latest?: Result;
  // The last player is a temporary non-responding judge until this deadline.
  reliefUntil?: number;
  rivals?: {
    peer: string;
    member: string;
    name: string;
    wins: number;
    losses: number;
    favorite: boolean;
  }[];
};
type Pair = { from: string; to: string };
type Report = Pair & {
  circleId: string;
  at: number;
  reason: Extract<MatchingCommand, { kind: 'report' }>['reason'];
};
export type MatchingState = {
  quick: Ticket[];
  parties: Party[];
  blocks: Pair[];
  reports: Report[];
};
export type MatchingPolicy = {
  indexed?: boolean;
  visiting?: boolean;
  invited: readonly string[];
  queue: MatchingView['queue'];
  // Include both directions when checking the social graph.
  blocked: (a: string, b: string) => boolean;
};
export function emptyMatching(): MatchingState {
  return { quick: [], parties: [], blocks: [], reports: [] };
}
const owner = (room: Room) => room.circle.players[0].id;
const contains = (room: Room, id: string) => room.circle.players.some((p) => p.id === id);
const unavailable = () => new RuleError('Game unavailable. Refresh your games.');

const pendingDeadline = (since: number) => since + day;

// A storage hint only. Eligibility, dealing and stand-ins still depend on the
// full roster, and match() always decides which changes to make.
export function quickCleanupAt(q: Ticket) {
  if (q.pending) return pendingDeadline(q.pending.since);
  const seat = q.circle.seats[0];
  const start = seat.ballotAt ?? seat.postedAt;
  if (start === undefined) return q.reliefUntil;
  const deadline = roundDeadline(start);
  return Math.min(q.reliefUntil ?? deadline, deadline);
}

function relief(q: Ticket) {
  return q.reliefUntil ? q.circle.players.at(-1)?.id : undefined;
}
function release(q: Ticket) {
  if (q.reliefUntil) {
    const judge = q.circle.players.pop();
    if (judge) delete q.refs[judge.id];
    delete q.reliefUntil;
  }
}
function reset(q: Ticket, random: Random) {
  delete q.reliefUntil;
  q.refs = { [owner(q)]: random.id() };
  q.circle.players.length = 1;
  q.bots = [];
  delete q.pending;
}
function cancel(q: Ticket, random: Random) {
  const judge = q.circle.players[0];
  reset(q, random);
  q.circle = empty();
  join(q.circle, judge.id, judge.name, random);
}
// A leave or safety change cancels affected deals. Never swap a new player into a frozen hand.
function removeGuest(p: Party, id: string, random: Random) {
  delete p.refs[id];
  p.circle.players = p.circle.players.filter((x) => x.id !== id);
  p.circle.seats = p.circle.seats.filter((s) => s.owner !== id);
  for (const seat of p.circle.seats) {
    seat.lastAudience = seat.lastAudience?.filter((member) => member !== id);
    if (seat.lastWinner === id) delete seat.lastWinner;
    if (!seat.entries.some((e) => e.player === id)) continue;
    const replacement = empty();
    join(replacement, seat.owner, 'Judge', random);
    p.circle.seats[p.circle.seats.indexOf(seat)] = replacement.seats[0];
  }
}

export function eraseMatching(state: MatchingState, id: string, random: Random, now: number) {
  state.quick = state.quick.filter((q) => owner(q) !== id);
  for (const q of state.quick) {
    if (relief(q) === id) release(q);
    if (contains(q, id)) cancel(q, random);
    if (q.rivals) q.rivals = q.rivals.filter((r) => state.quick.some((t) => t.id === r.peer));
    // Only legacy tickets retain stable IDs in the previous audience.
    if (q.circle.seats.some((s) => s.lastWinner === id || s.lastAudience?.includes(id)))
      erasePlayer(q.circle, id, now);
  }
  state.parties = state.parties.filter((p) => owner(p) !== id);
  for (const p of state.parties) {
    if (contains(p, id)) removeGuest(p, id, random);
    erasePlayer(p.circle, id, now);
  }
  const unrelated = (pair: Pair) => pair.from !== id && pair.to !== id;
  state.blocks = state.blocks.filter(unrelated);
  state.reports = state.reports.filter(unrelated);
}

// One bounded cohort is the unit of atomicity. No partially admitted players, timers or live counts.
export function match(
  state: MatchingState,
  policy: MatchingPolicy,
  actor: string,
  command: MatchingCommand | undefined,
  random: Random,
  now: number,
): MatchingView {
  const allowed = new Set(policy.invited);
  if (
    command?.kind === 'startBots' ||
    command?.kind === 'rematchBots' ||
    command?.kind === 'moreBlocks' ||
    command?.kind === 'unblock'
  )
    throw unavailable();
  if (!allowed.has(actor) || allowed.size > 32) throw unavailable();
  const blocked = (a: string, b: string) =>
    policy.blocked(a, b) ||
    policy.blocked(b, a) ||
    state.blocks.some((p) => (p.from === a && p.to === b) || (p.from === b && p.to === a));
  const compatible = (id: string, others: string[]) =>
    others.every((other) => other !== id && !blocked(id, other));
  const ticket = (id: string) => state.quick.find((q) => owner(q) === id);
  const party = (id: string) => state.parties.find((p) => contains(p, id));
  const rooms = () => [...state.quick, ...state.parties];
  const player = (id: string, room?: Room) => {
    if (policy.indexed) {
      const names = new Set(room?.circle.players.map((x) => x.name));
      let n = 1;
      while (names.has(`Player ${n}`)) n++;
      return { id, name: `Player ${n}`, stars: 0 };
    }
    // No public profile names or stable IDs in a stranger's inbox.
    const existing = rooms()
      .flatMap((r) => r.circle.players)
      .find((p) => p.id === id);
    if (existing) return { id, name: existing.name, stars: 0 };
    const used = new Set(rooms().flatMap((r) => r.circle.players.map((p) => p.name)));
    let n = 1;
    while (used.has(`Player ${n}`)) n++;
    return { id, name: `Player ${n}`, stars: 0 };
  };
  function createRoom() {
    const circle = empty();
    join(circle, actor, player(actor).name, random);
    return { id: random.id(), refs: { [actor]: random.id() }, circle, expiresAt: now + 7 * day };
  }
  const priorCover = state.quick.find((q) => relief(q) === actor);
  function clean() {
    state.parties = state.parties.filter((p) => p.expiresAt > now && allowed.has(owner(p)));
    for (const p of state.parties) {
      const kept: string[] = [];
      for (const { id } of p.circle.players) {
        if (!allowed.has(id) || !compatible(id, kept)) removeGuest(p, id, random);
        else kept.push(id);
      }
    }
    state.quick = state.quick.filter((q) => q.expiresAt > now && allowed.has(owner(q)));
    for (const q of state.quick) {
      const helper = relief(q);
      if (
        helper &&
        ((q.reliefUntil ?? 0) <= now ||
          !ticket(helper) ||
          !compatible(
            helper,
            q.circle.players.slice(0, -1).map((p) => p.id),
          ))
      )
        release(q);
      if (q.rivals)
        q.rivals = q.rivals.filter((r) => {
          const peer = state.quick.find((t) => t.id === r.peer);
          return peer && !blocked(owner(q), owner(peer));
        });
      const humans = q.circle.players.filter((p) => !q.bots.includes(p.id)).map((p) => p.id);
      if (
        humans.some((id, i) => !ticket(id) || !compatible(id, humans.slice(0, i))) ||
        (q.pending && pendingDeadline(q.pending.since) <= now) ||
        inbox(q.circle, owner(q), '', now).seats[0].turn.kind === 'expired'
      )
        cancel(q, random);
    }
  }
  function loads() {
    const counts = new Map<string, number>();
    for (const room of policy.indexed ? state.quick : rooms()) {
      for (const s of room.circle.seats) {
        if (
          !s.prompt ||
          inbox(room.circle, s.owner, '', now).seats.find((x) => x.mine)?.turn.kind === 'expired'
        )
          continue;
        for (const e of s.entries)
          if (!e.passed) counts.set(e.player, (counts.get(e.player) ?? 0) + 1);
      }
    }
    return counts;
  }
  function previous(q: Ticket) {
    if (!q.previous || q.previous.length < 2 || q.previous.length > maxResponders) return;
    const group: string[] = [];
    for (const id of q.previous) {
      const peer = state.quick.find((x) => x.id === id);
      if (!peer || !compatible(owner(peer), [owner(q), ...group])) return;
      group.push(owner(peer));
    }
    return group;
  }
  // Search in assignment order. A greedy first pair can block an otherwise
  // compatible group of four. Stop as soon as a full group is found.
  function selectGroup(candidates: string[]) {
    const target = policy.indexed ? maxResponders : 2;
    let best: string[] = [];
    function search(group: string[], start: number) {
      if (group.length > best.length) best = group;
      for (let i = start; i < candidates.length; i++) {
        if (best.length === target || group.length + candidates.length - i <= best.length) break;
        const id = candidates[i];
        if (compatible(id, group)) search([...group, id], i + 1);
      }
    }
    search([], 0);
    return best;
  }
  // Three quick hands leave seven independent response slots for a full party.
  const limit = policy.indexed ? 3 : answerLimit;
  function fill(rematch?: Ticket) {
    if (policy.queue !== 'available' || !state.quick.some((q) => q.pending)) return;
    const counts = loads();
    const count = (id: string) => counts.get(id) ?? 0;
    const waiting = state.quick
      .filter((q) => q.pending)
      .sort((a, b) => (a.pending?.since ?? 0) - (b.pending?.since ?? 0));
    let sequence = Math.max(0, ...state.quick.map((x) => x.lastAssigned ?? 0));
    for (const q of waiting) {
      if (!q.pending) continue;
      const judge = owner(q);
      // Prefer a reunion only when both people chose it, without displacing
      // someone with fewer hands or weakening the group compatibility check.
      const prefers = (id: string) => {
        const other = ticket(id);
        return Number(
          !!other?.rivals?.some((r) => r.peer === q.id && r.favorite) &&
            !!q.rivals?.some((r) => r.peer === other.id && r.favorite),
        );
      };
      const candidates = state.quick
        .map(owner)
        .filter((id) => id !== judge && count(id) < limit && !blocked(judge, id))
        .sort(
          (a, b) =>
            count(a) - count(b) ||
            prefers(b) - prefers(a) ||
            (ticket(a)?.lastAssigned ?? 0) - (ticket(b)?.lastAssigned ?? 0),
        );
      let responders: string[];
      if (q === rematch) {
        const group = previous(q);
        if (!group?.every((id) => candidates.includes(id)))
          throw new RuleError('Rematch unavailable. Try a new match.');
        responders = group;
      } else {
        responders = selectGroup(candidates);
        if (responders.length < 2) {
          if (!q.botFill) continue;
          const solo = candidates.find((id) => ticket(id)?.botFill);
          responders = solo ? [solo] : [];
        }
      }
      for (const id of responders) {
        const recipient = ticket(id);
        if (policy.indexed && recipient) recipient.lastAssigned = ++sequence;
        q.circle.players.push(player(id, q));
        q.refs[id] = random.id();
        counts.set(id, count(id) + 1);
      }
      for (const name of ['Pip · BOT', 'Dot · BOT'].slice(responders.length)) {
        const id = random.id();
        q.bots.push(id);
        q.circle.players.push({ id, name, stars: 0 });
      }
      const seat = q.circle.seats[0].id;
      advance(q.circle, judge, { kind: 'post', seat, index: q.pending.index }, random, now);
      delete q.previous;
      delete q.pending;
      for (const [index, bot] of q.bots.entries()) {
        const hand = inbox(q.circle, bot, '', now).seats[0].turn;
        if (hand.kind === 'answer')
          advance(
            q.circle,
            bot,
            {
              kind: 'play',
              seat,
              index: favorite(hand.cards, responders.length + index, random),
            },
            random,
            now,
          );
      }
    }
  }

  clean();
  let rematch: Ticket | undefined;
  if (command) {
    if (
      policy.indexed &&
      policy.queue !== 'available' &&
      (command.kind === 'joinParty' ||
        command.kind === 'createParty' ||
        (command.kind === 'move' && command.move.kind === 'post'))
    )
      throw unavailable();
    if (command.kind === 'favorite') {
      const rival = ticket(actor)?.rivals?.find((r) => r.member === command.member);
      if (!policy.indexed || !rival) throw unavailable();
      rival.favorite = command.value;
    } else if (command.kind === 'optIn') {
      if (policy.queue !== 'available') throw new RuleError('Quick play is unavailable.');
      if (!ticket(actor)) state.quick.push({ ...createRoom(), bots: [], botFill: command.botFill });
    } else if (command.kind === 'createParty') {
      if (party(actor)) throw unavailable();
      const code = random.id().replaceAll('-', '').slice(0, 12).toUpperCase();
      if (state.parties.some((p) => p.code === code))
        throw new RuleError('Try creating the party again.');
      state.parties.push({ ...createRoom(), code, expiresAt: now + day });
    } else if (command.kind === 'joinParty') {
      const p = state.parties.find((x) => x.code === command.code);
      if (
        !p ||
        party(actor) ||
        !compatible(
          actor,
          p.circle.players.map((x) => x.id),
        ) ||
        p.circle.players.length >= 8
      )
        throw unavailable();
      join(p.circle, actor, player(actor, p).name, random);
      p.refs[actor] = random.id();
    } else {
      const room = rooms().find((r) => r.id === command.circleId && contains(r, actor));
      if (!room) throw unavailable();
      const q = state.quick.find((x) => x.id === room.id);
      const p = state.parties.find((x) => x.id === room.id);
      if (command.kind === 'leave') {
        if (q && owner(q) === actor) state.quick = state.quick.filter((x) => x !== q);
        else if (p && owner(p) === actor) state.parties = state.parties.filter((x) => x !== p);
        else if (p) removeGuest(p, actor, random);
        else throw unavailable();
      } else if (command.kind === 'block' || command.kind === 'report') {
        const target = room.circle.players.find(
          (x) => x.id !== actor && !q?.bots.includes(x.id) && room.refs[x.id] === command.member,
        );
        if (!target) throw unavailable();
        const pair = { from: actor, to: target.id };
        if (command.kind === 'block') {
          state.blocks.push(pair);
          if (p && owner(p) !== actor) removeGuest(p, actor, random);
        } else {
          state.reports = state.reports.filter((r) => r.from !== actor || r.to !== target.id);
          state.reports.push({ ...pair, circleId: room.id, at: now, reason: command.reason });
        }
      } else {
        if (command.kind === 'rematch') {
          if (!policy.indexed || !q || !previous(q)) throw unavailable();
          rematch = q;
        }
        const move =
          command.kind === 'rematch'
            ? { kind: 'post' as const, index: command.index, seat: command.seat }
            : command.move;
        if (q && (q.pending || policy.queue === 'closed')) throw unavailable();
        if (q && move.kind === 'post') {
          const seat = q.circle.seats[0];
          if (
            policy.queue !== 'available' ||
            owner(q) !== actor ||
            seat.id !== move.seat ||
            seat.prompt
          )
            throw unavailable();
          if (command.kind !== 'rematch') delete q.previous;
          q.pending = { index: move.index, since: now };
        } else {
          if (p && move.kind === 'post') {
            const counts = loads();
            if (
              p.circle.players.some((x) => x.id !== actor && (counts.get(x.id) ?? 0) >= answerLimit)
            )
              throw new RuleError(
                'Someone in this party already has 10 open rounds. Try again once one wraps up.',
              );
          }
          const helper = q && relief(q);
          if (helper && (actor !== helper || move.kind !== 'crown')) throw unavailable();
          // Only the locked delegate can finalize this one ballot. The next
          // blank still belongs to the original ticket and keeps its own score.
          advance(room.circle, helper && q ? owner(q) : actor, move, random, now);
          if (q && helper) {
            const participant = ticket(helper);
            if (participant) {
              participant.latest = q.circle.seats[0].last;
              delete participant.rivals;
            }
            release(q);
          }
          if (q && move.kind === 'crown') {
            for (const x of q.circle.players) {
              const participant = ticket(x.id);
              const result = q.circle.seats[0].last;
              if (participant && q.bots.length) delete participant.rivals;
              if (participant && result)
                participant.latest =
                  policy.indexed && x.id === q.circle.seats[0].lastWinner
                    ? { ...result, winner: 'You' }
                    : result;
            }
            if (policy.indexed) {
              if (!q.bots.length)
                q.previous = q.circle.players.slice(1).map((x) => ticket(x.id)?.id ?? '');
              // A previous opponent may leave or erase their profile. Keep only
              // the anonymous verdict and expiring ticket references.
              const next = q.circle.seats[0];
              if (!q.bots.length) {
                for (const person of q.circle.players) {
                  const me = ticket(person.id);
                  if (!me) continue;
                  // Never retain a profile ID or expose a peer's ticket. Only
                  // confirmed all-human verdicts can start a rivalry.
                  me.rivals = q.circle.players
                    .filter((p) => p.id !== person.id)
                    .map((p) => {
                      const peer = ticket(p.id)?.id ?? '';
                      const prev = me.rivals?.find((r) => r.peer === peer);
                      return {
                        peer,
                        member: random.id(),
                        name: p.name,
                        wins: (prev?.wins ?? 0) + Number(next.lastWinner === person.id),
                        losses: (prev?.losses ?? 0) + Number(next.lastWinner === p.id),
                        favorite: prev?.favorite ?? false,
                      };
                    });
                }
              }
              next.lastAudience = [owner(q)];
              delete next.lastWinner;
            }
            reset(q, random);
          }
        }
      }
    }
    clean();
  }
  fill(rematch);

  const quick = ticket(actor);
  // Offer one overdue human ballot to a present outsider. Never backfill
  // hands, replace a respondent, or extend the original ballot's expiry.
  if (
    policy.visiting &&
    !command &&
    quick &&
    policy.indexed &&
    policy.queue === 'available' &&
    !priorCover
  ) {
    const room = state.quick.find((q) => {
      const at = q.circle.seats[0].ballotAt;
      return (
        at !== undefined &&
        at + 900000 <= now &&
        !q.reliefUntil &&
        !q.bots.length &&
        compatible(
          actor,
          q.circle.players.map((p) => p.id),
        )
      );
    });
    if (room) {
      room.circle.players.push(player(actor, room));
      room.refs[actor] = random.id();
      room.reliefUntil = now + 300000;
    }
  }
  const prior = quick && policy.queue === 'available' && previous(quick);
  const counts = prior && loads();
  const eligible = counts && prior.every((id) => (counts.get(id) ?? 0) < limit);
  const privateRoom = party(actor);
  function game(room: Room, mode: MatchGame['mode']): MatchGame {
    const q = state.quick.find((x) => x === room);
    const helper = q && relief(q);
    const covering = helper === actor;
    const view = inbox(room.circle, covering ? owner(room) : actor, '', now);
    if (covering) {
      view.name = room.circle.players.at(-1)?.name ?? 'Judge';
      view.stars = 0;
      view.seats[0].mine = false;
      const turn = view.seats[0].turn;
      if (turn.kind === 'judge' && q?.reliefUntil)
        turn.closesAt = Math.min(turn.closesAt ?? Infinity, q.reliefUntil);
      delete view.seats[0].last;
    } else if (helper && owner(room) === actor) view.seats[0].turn = { kind: 'idle' };
    if (q?.pending) {
      view.seats[0].prompt = room.circle.seats[0].prompts[q.pending.index];
      view.seats[0].turn = { kind: 'idle' };
    }
    const others = room.circle.players
      .filter((x) => x.id !== actor && !q?.bots.includes(x.id))
      .map((x) => ({ member: room.refs[x.id], name: x.name }));
    return {
      circleId: room.id,
      mode,
      title: mode === 'party' ? 'Private party' : 'Quick play',
      people: others.length + 1,
      others,
      bots: room.circle.players.filter((x) => q?.bots.includes(x.id)).map((x) => x.name),
      inbox: view,
      rematch: q === quick && eligible ? true : undefined,
      waiting: q?.pending ? true : undefined,
      relief: covering ? 'covering' : helper ? 'waiting' : undefined,
    };
  }
  const games: MatchGame[] = [];
  if (quick && policy.queue !== 'closed') {
    games.push(game(quick, 'quick'));
    for (const q of state.quick)
      if (q !== quick && contains(q, actor)) games.push(game(q, 'quick'));
  }
  if (privateRoom) games.push(game(privateRoom, 'party'));
  return {
    queue: policy.queue,
    quick: quick && {
      circleId: quick.id,
      expiresAt: quick.expiresAt,
      botFill: quick.botFill,
      latest: quick.latest,
      rivals: quick.rivals?.map(({ member, name, wins, losses, favorite }) => ({
        member,
        name,
        wins,
        losses,
        favorite,
      })),
    },
    party: privateRoom && {
      circleId: privateRoom.id,
      expiresAt: privateRoom.expiresAt,
      code: owner(privateRoom) === actor ? privateRoom.code : undefined,
    },
    games,
  };
}
export { botTable, type BotCareer } from './solo.ts';
