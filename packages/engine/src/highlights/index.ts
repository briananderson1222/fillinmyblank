import type {
  GameMode,
  Highlight,
  HighlightAction,
  HighlightReply,
  Move,
  Reaction,
} from '@fimb/contracts';
import { prompts, answers } from '../evergreen.ts';
import type { Circle } from '../index.ts';

type Reply = { id: string; card: string; player: string; automated: boolean };
export interface Verdict {
  roundId: string;
  mode: GameMode;
  decidedAt: number;
  judge: string;
  audience: string[];
  prompt: string;
  winner: Reply;
  others: Reply[];
  shareable: boolean;
}
export interface Feedback {
  reactions: { player: string; answer: string; reaction: Reaction }[];
  favorites: string[];
}
export interface HighlightViewer {
  myConsent?: boolean;
  playerId: string;
  // Current members, excluding either direction of a block with the viewer.
  visible: ReadonlyMap<string, { name: string; automated: boolean }>;
  sharingAllowed?: boolean;
}
export interface HighlightSource {
  mode: GameMode;
  // Resolve engine seat occupants to stable identities, never session or invitation IDs.
  identify: (player: string) => { playerId: string; automated: boolean } | undefined;
  sharingAllowed?: boolean;
}

// Take only submitted cards before playTurn replaces the seat. Invoke the returned
// function on the transaction-local circle immediately after a successful move.
export function beforeHighlight(state: Circle, actor: string, move: Move, source: HighlightSource) {
  if (state.bots || move.kind !== 'crown') return;
  const seat = state.seats.find((s) => s.id === move.seat && s.owner === actor);
  const judge = source.identify(actor);
  if (!seat?.prompt || !judge) return;
  const prompt = seat.prompt;
  const participants = new Map([[actor, judge.playerId]]);
  const replies: Reply[] = [];
  for (const entry of seat.entries) {
    const identity = source.identify(entry.player);
    if (!identity) continue;
    participants.set(entry.player, identity.playerId);
    if (entry.answer)
      replies.push({
        id: entry.answer.id,
        card: entry.answer.card,
        player: identity.playerId,
        automated: identity.automated,
      });
  }
  const winner = replies.find((reply) => reply.id === move.answer);
  if (!winner) return;
  const winningPlayer = seat.entries.find((e) => e.answer?.id === move.answer)?.player;
  const expectedName = state.players.find((p) => p.id === winningPlayer)?.name;
  const shareable =
    source.sharingAllowed === true && prompts.includes(prompt) && answers.includes(winner.card);
  return function afterHighlight(next: Circle, decidedAt: number): Verdict | undefined {
    const fresh = next.seats.find((s) => s.owner === actor);
    if (
      !fresh?.last ||
      !fresh.lastAudience ||
      fresh.id === move.seat ||
      fresh.last.prompt !== prompt ||
      fresh.last.winner !== expectedName ||
      fresh.last.card !== winner.card
    )
      return;
    // The engine can remove an original entry on departure. Intersect
    // the confirmed audience with the pre-turn identities, never new seats.
    const audience = fresh.lastAudience.flatMap((id) => participants.get(id) ?? []);
    if (!audience.includes(winner.player) || !audience.includes(judge.playerId)) return;
    return {
      roundId: move.seat,
      mode: source.mode,
      decidedAt,
      judge: judge.playerId,
      audience,
      prompt,
      winner,
      others: replies.filter((reply) => reply !== winner && audience.includes(reply.player)),
      shareable,
    };
  };
}

export function projectHighlight(
  result: Verdict,
  feedback: Feedback,
  viewer: HighlightViewer,
): Highlight | undefined {
  const { playerId, visible } = viewer;
  const member = (id: string) => (result.audience.includes(id) ? visible.get(id) : undefined);
  const me = member(playerId);
  if (!me || me.automated || !member(result.judge)) return;
  const sent = feedback.reactions.find((r) => r.player === playerId);
  function reveal(reply: Reply): HighlightReply[] {
    const author = member(reply.player);
    if (!author) return [];
    const counts: HighlightReply['counts'] = {};
    for (const { player, reaction, answer } of feedback.reactions) {
      if (answer === reply.id && member(player)?.automated === false)
        counts[reaction] = (counts[reaction] ?? 0) + 1;
    }
    const automated = reply.automated || author.automated;
    return [
      {
        id: reply.id,
        card: reply.card,
        author: author.name,
        automated,
        counts,
        canReact: !automated && !sent && reply.player !== playerId,
        mine: sent?.answer === reply.id ? sent.reaction : undefined,
      },
    ];
  }
  const [winner] = reveal(result.winner);
  if (!winner) return;
  return {
    roundId: result.roundId,
    decidedAt: result.decidedAt,
    prompt: result.prompt,
    winner,
    others: result.others.flatMap(reveal),
    favorite: feedback.favorites.includes(playerId),
    canPreviewLine: result.shareable && viewer.sharingAllowed === true,
  };
}

// One reaction across the whole ballot. Even a second choice after a retry
// cannot award another player. Only a new reaction returns a beneficiary.
export function applyFeedback(
  result: Verdict,
  feedback: Feedback,
  viewer: HighlightViewer,
  action: Exclude<HighlightAction, { kind: 'preview' }>,
) {
  const view = projectHighlight(result, feedback, viewer);
  if (!view) return;
  const player = viewer.playerId;
  if (action.kind === 'favorite') {
    if (action.saved === view.favorite) return { changed: false };
    if (action.saved) feedback.favorites.push(player);
    else feedback.favorites = feedback.favorites.filter((id) => id !== player);
    return { changed: true };
  }
  const reply = [view.winner, ...view.others].find((r) => r.id === action.answer);
  if (reply?.mine === action.reaction) return { changed: false };
  if (!reply?.canReact) return;
  const target = [result.winner, ...result.others].find((r) => r.id === action.answer);
  if (!target) return;
  feedback.reactions.push({ player, answer: action.answer, reaction: action.reaction });
  return { changed: true, beneficiary: target.player };
}

// A missing judge or winner makes the whole highlight invisible. Keep other
// viewers' spent reactions, even on a removed reply, to prevent a second award.
export function eraseHighlight(verdict: Verdict, feedback: Feedback, id: string) {
  if (verdict.judge === id || verdict.winner.player === id) return false;
  verdict.audience = verdict.audience.filter((p) => p !== id);
  verdict.others = verdict.others.filter((r) => r.player !== id);
  feedback.favorites = feedback.favorites.filter((p) => p !== id);
  feedback.reactions = feedback.reactions.filter((r) => r.player !== id);
  return true;
}
