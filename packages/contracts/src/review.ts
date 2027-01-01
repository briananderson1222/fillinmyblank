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

// Separate from the legacy disposable demo keys. Only the isolated review service accepts these.
const password = z.string().regex(/^[A-Za-z0-9_-]{32}$/);
export const reviewerLogin = z.strictObject({
  username: z.enum(['apple-review', 'play-review']),
  password,
});
export const reviewerErase = z.strictObject({ password, confirm: z.literal('DELETE') });
export type ReviewerLogin = z.infer<typeof reviewerLogin>;
export type ReviewerErase = z.infer<typeof reviewerErase>;
