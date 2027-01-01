import * as z from 'zod';

const ids = { round: z.uuid(), card: z.uuid() };
export const dailyMove = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('enter'), ...ids }),
  z.strictObject({ kind: z.literal('vote'), ...ids, ballotSize: z.int().min(2).max(6).optional() }),
]);
export type DailyMove = z.infer<typeof dailyMove>;
export type DailyCard = { id: string; text: string };
type Ranking = {
  winners: string[];
  mine?: { card: string; percentile: number };
  unplaced?: string;
};
export type DailyTurn =
  | { kind: 'enter'; cards: DailyCard[] }
  | { kind: 'vote'; cards: DailyCard[]; card: string }
  | { kind: 'entered'; card: string }
  | { kind: 'voted'; card: string; provisional?: Ranking }
  | { kind: 'full' | 'missed' | 'unranked' }
  | ({ kind: 'results' } & Ranking);

export type DailyRound = { id: string; closesAt: number } & (
  { turn: { kind: 'withdrawn' }; prompt?: never } | { prompt: string; turn: DailyTurn }
);
export interface DailyFeed {
  today: DailyRound;
  ballot?: DailyRound;
  result?: DailyRound;
}

// Keep the offline editor schema out of builds that only use player routes.
export const dailyCalendar = /* @__PURE__ */ (() => {
  const instant = z.int().min(0).max(8640000000000000);
  const line = z
    .string()
    .trim()
    .min(2)
    .max(96)
    .regex(/^[\p{L}\p{M}\p{N} .,?!'’“”–—_-]+$/u);
  const pack = z
    .strictObject({
      id: z.string().regex(/^[a-z0-9-]{2,48}$/),
      kind: z.enum(['seasonal', 'topical']),
      locale: z.string().regex(/^[a-z]{2}-[A-Z]{2}$/),
      sourceUrl: z
        .url({ protocol: /^https$/ })
        .max(512)
        .refine((value) => {
          const url = URL.parse(value);
          return !!url && !url.username && !url.password;
        }),
      eventDate: z.iso.date(),
      startsAt: instant,
      endsAt: instant,
      expiresAt: instant,
      prompts: z
        .array(
          line.refine(
            (text) => text.split('____').length === 2 && !text.replace('____', '').includes('_'),
          ),
        )
        .max(8),
      answers: z.array(line.refine((text) => !text.includes('_'))).max(24),
      release: z.discriminatedUnion('status', [
        z.strictObject({ status: z.literal('draft') }),
        z.strictObject({
          status: z.literal('scheduled'),
          reviewedBy: z.string().trim().min(1).max(64),
          reviewedAt: instant,
        }),
        z.strictObject({
          status: z.literal('withdrawn'),
          withdrawnAt: instant,
          reviewedBy: z.string().trim().min(1).max(64),
          reviewedAt: instant,
        }),
      ]),
    })
    .refine(
      (p) =>
        p.answers.length + p.prompts.length > 0 &&
        p.startsAt < p.endsAt &&
        p.startsAt < p.expiresAt &&
        (p.release.status !== 'scheduled' ||
          p.release.reviewedAt < Math.min(p.endsAt, p.expiresAt)),
    );
  return z
    .array(pack)
    .max(64)
    .refine((packs) => new Set(packs.map((p) => p.id)).size === packs.length);
})();
export type DailyPack = z.infer<typeof dailyCalendar>[number];
