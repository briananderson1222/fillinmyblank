import * as z from 'zod';
import { nickname } from './social.ts';

export const provider = z.enum(['apple', 'google', 'email']);
export type Provider = z.infer<typeof provider>;
export const emailAddress = z.string().trim().max(254).toLowerCase().pipe(z.email());
export const identityStart = z
  .strictObject({
    provider,
    email: emailAddress.optional(),
    intent: z.enum(['signIn', 'create', 'link', 'verify', 'disconnect', 'erase']),
    platform: z.enum(['ios', 'android', 'web']),
  })
  .refine(({ provider, email }) => (provider === 'email') === !!email);
export type IdentityStart = z.infer<typeof identityStart>;
const proof = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const identityFinish = z.strictObject({
  state: proof,
  verifier: proof,
  ticket: proof.optional(),
  code: z.string().min(1).max(1024).optional(),
  name: nickname.optional(),
  createIfMissing: z.literal(true).optional(),
  confirm: z.literal('DELETE').optional(),
});
export type IdentityFinish = z.infer<typeof identityFinish>;
export type Challenge = {
  state: string;
  verifier: string;
  nonce: string;
  url?: string;
};
export type IdentityOptions = { providers: Provider[] };

// The staff site issues the challenge. Only the Node API can mint a ticket.
export const adminHandoff = /* @__PURE__ */ z.strictObject({ nonce: proof });
export type AdminHandoff = z.infer<typeof adminHandoff>;
export type AdminTicket = { ticket: string };
