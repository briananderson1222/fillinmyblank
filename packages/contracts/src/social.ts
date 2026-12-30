import { z } from 'zod';

export const nickname = z
  .string()
  .trim()
  .min(1)
  .max(20)
  .regex(/^[\p{L}\p{M}\p{N} .'-]+$/u);
export const identifier = z.uuid().toLowerCase();
export const page = z.strictObject({
  cursor: identifier.optional(),
  limit: z.coerce.number().int().min(1).max(8).default(4),
});
export const avatarId = z.enum(['sprout', 'miso', 'sunny', 'pipkin']);
export type AvatarId = z.infer<typeof avatarId>;
export const profileEdit = z
  .strictObject({
    name: nickname.optional(),
    requests: z.boolean().optional(),
    avatar: avatarId.optional(),
  })
  .refine(
    (body) => body.name !== undefined || body.requests !== undefined || body.avatar !== undefined,
  );
export const groupCreate = z.strictObject({
  title: z
    .string()
    .trim()
    .min(1)
    .max(48)
    .regex(/^[\p{L}\p{M}\p{N} .'&!?-]+$/u),
});
export const groupJoin = z.strictObject({ invite: identifier, name: nickname.optional() });
export const deleteProfile = z.strictObject({ confirm: z.enum(['DELETE', 'DELETE PRACTICE']) });
export type DeleteProfile = z.infer<typeof deleteProfile>;
export const recover = z.strictObject({ code: z.string().length(72) });
export const friendEdit = z.strictObject({
  playerId: identifier,
  action: z.enum(['request', 'accept', 'remove', 'block', 'unblock']),
});

export type FriendEdit = z.infer<typeof friendEdit>;
export type Page = z.infer<typeof page>;
export type ProfileEdit = z.infer<typeof profileEdit>;
export interface Profile {
  avatar?: AvatarId;
  id: string;
  name: string;
  requests: boolean;
}
export interface Contact {
  id: string;
  name: string;
  status: 'incoming' | 'outgoing' | 'friends' | 'blocked';
}
export interface Contacts {
  contacts: Contact[];
  nextCursor?: string;
}
export interface GroupInfo {
  circleId: string;
  title: string;
  owner: boolean;
  invite: string;
  expiresAt?: number;
}

const reason = z.enum(['name', 'harassment', 'spam', 'unsafe']);
export const contactReport = z.strictObject({ playerId: identifier, reason });
export const groupSafety = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('report'), seat: identifier, reason }),
  z.strictObject({ action: z.literal('reportTitle') }),
  z.strictObject({ action: z.literal('block'), seat: identifier }),
  z.strictObject({ action: z.literal('remove'), seat: identifier }),
]);
export type ContactReport = z.infer<typeof contactReport>;
export type GroupSafety = z.infer<typeof groupSafety>;
