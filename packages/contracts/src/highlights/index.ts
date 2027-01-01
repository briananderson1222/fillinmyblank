import * as z from 'zod';

const reaction = z.enum(['hilarious', 'dead', 'brilliant', 'ridiculous', 'legendary']);
export type Reaction = z.infer<typeof reaction>;
export const highlightAction = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('react'), answer: z.uuid(), reaction }),
  z.strictObject({ kind: z.literal('favorite'), saved: z.boolean() }),
  z.strictObject({ kind: z.literal('preview'), includeLine: z.boolean().default(false) }),
]);
export type HighlightAction = z.infer<typeof highlightAction>;
export interface HighlightReply {
  id: string;
  author: string;
  card: string;
  automated: boolean;
  canReact: boolean;
  counts: Partial<Record<Reaction, number>>;
  mine?: Reaction;
}
export interface Highlight {
  roundId: string;
  decidedAt: number;
  prompt: string;
  winner: HighlightReply;
  others: HighlightReply[];
  favorite: boolean;
  canPreviewLine: boolean;
}
export type ShareCard = { redacted: true } | { redacted: false; prompt: string; card: string };
export type HighlightResponse =
  { rounds: Highlight[]; myConsent?: true } | { round: Highlight } | { preview: ShareCard };
