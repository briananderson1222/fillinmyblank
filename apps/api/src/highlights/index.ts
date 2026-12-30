import { highlightAction, type HighlightAction, type HighlightResponse } from '@fimb/contracts';
import {
  applyFeedback,
  projectHighlight,
  type Feedback,
  type HighlightViewer,
  type Verdict,
} from '@fimb/engine';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { GameEvent } from '../events.ts';

export const historyLimit = 8;
export type HighlightRow = { verdict: Verdict; feedback: Feedback };
export type Selection = { roundId: string; action: HighlightAction };
type Change = { response: HighlightResponse; feedback?: Feedback; event?: GameEvent };

// No mutable storage references escape. Persist feedback and its fact together
// before exposing the response. An invisible round behaves like a missing one.
export function resolveHighlights(
  circleId: string,
  viewer: HighlightViewer,
  rows: HighlightRow[],
  selection: Selection | undefined,
  now: number,
): Change | undefined {
  if (!selection) {
    const rounds = rows
      .slice(0, historyLimit)
      .flatMap(({ verdict, feedback }) => projectHighlight(verdict, feedback, viewer) ?? []);
    return { response: viewer.myConsent ? { rounds, myConsent: true } : { rounds } };
  }
  const { roundId, action } = selection;
  const row = rows.find((r) => r.verdict.roundId === roundId);
  if (!row) return;
  const { verdict } = row;
  const feedback = structuredClone(row.feedback);
  if (action.kind === 'preview') {
    const view = projectHighlight(verdict, feedback, viewer);
    if (!view) return;
    return {
      response: {
        preview:
          action.includeLine && view.canPreviewLine
            ? { redacted: false, prompt: view.prompt, card: view.winner.card }
            : { redacted: true },
      },
    };
  }
  const update = applyFeedback(verdict, feedback, viewer, action);
  if (!update) return;
  const round = projectHighlight(verdict, feedback, viewer);
  if (!round) return;
  const event: GameEvent | undefined = update.beneficiary
    ? {
        id: `reaction:${circleId}:${roundId}:${viewer.playerId}`,
        kind: 'reaction_received',
        mode: verdict.mode,
        circleId,
        roundId,
        playerId: update.beneficiary,
        occurredAt: now,
        automated: false,
      }
    : undefined;
  return { response: { round }, feedback: update.changed ? feedback : undefined, event };
}

export type HighlightStore = (
  token: string,
  circleId: string,
  selection?: Selection,
) => Promise<HighlightResponse | undefined>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function highlightsRouter(store: HighlightStore) {
  const app = new Hono();
  const path = '/v1/games/:circleId/highlights';
  app.use(
    `${path}/*`,
    async (c, next) => {
      c.header('Cache-Control', 'no-store');
      await next();
    },
    bodyLimit({ maxSize: 1024 }),
  );
  app.on(['GET', 'POST'], [path, `${path}/:roundId`], async (c) => {
    const auth = c.req.header('Authorization');
    if (!auth?.startsWith('Bearer ') || !auth.slice(7))
      return c.json({ error: 'Session required' }, 401);
    const { circleId, roundId } = c.req.param();
    if (
      !uuid.test(circleId) ||
      Boolean(roundId) !== (c.req.method === 'POST') ||
      (roundId && !uuid.test(roundId))
    )
      return c.notFound();
    let selection: Selection | undefined;
    if (roundId) {
      const parsed = highlightAction.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ error: 'Invalid highlight action' }, 400);
      selection = { roundId, action: parsed.data };
    }
    const response = await store(auth.slice(7), circleId, selection);
    return response ? c.json(response) : c.json({ error: 'Highlight unavailable' }, 404);
  });
  return app;
}
