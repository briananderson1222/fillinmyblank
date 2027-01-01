import * as z from 'zod';
import { provider } from './identity.ts';

export const demoLogin = z.strictObject({ key: z.string().regex(/^[A-Za-z0-9_-]{32}$/) });
export const demoProof = demoLogin
  .extend({
    provider,
    intent: z.enum(['verify', 'link', 'disconnect', 'erase']),
    confirm: z.literal('DELETE').optional(),
  })
  .refine((input) => (input.intent === 'erase') === (input.confirm === 'DELETE'));
export type DemoProof = z.infer<typeof demoProof>;
