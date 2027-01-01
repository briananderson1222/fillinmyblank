import * as z from 'zod';

const hour = z.int().min(0).max(23);
export const notificationPreferences = z.strictObject({
  revision: z.int().nonnegative(),
  turns: z.boolean().default(false),
  verdicts: z.boolean().default(false),
  reminders: z.boolean(),
  digest: z.boolean(),
  muted: z.boolean(),
  timeZone: z
    .string()
    .max(64)
    .regex(/^[A-Za-z_]+(?:\/[A-Za-z0-9_+.-]+)*$/),
  quietStart: hour,
  quietEnd: hour,
});
export type NotificationPreferences = z.infer<typeof notificationPreferences>;

export interface ActivityItem {
  kind:
    | 'answered'
    | 'judged'
    | 'won'
    | 'reaction_received'
    | 'daily_completed'
    | 'turn_ready'
    | 'verdict';
  occurredAt: number;
  circleId?: string;
}
export interface ActivityFeed {
  recap?: { wins: number; reactions: number; challenges: number };
  push?: { projectId: string; appId: string; registered: boolean };
  preferences: NotificationPreferences;
  items: ActivityItem[];
}

export const pushDevice = z
  .strictObject({
    projectId: z.uuid(),
    refresh: z.uuid().optional(),
    appId: z
      .string()
      .max(160)
      .regex(/^[A-Za-z][\w-]*(?:\.[A-Za-z][\w-]*)+$/),
    platform: z.enum(['ios', 'android']),
    permission: z.literal('granted'),
    revision: z.int().positive(),
    token: z.string().max(1024),
  })
  .refine(
    ({ platform, token }) =>
      platform === 'ios'
        ? /^(?:[0-9a-f]{2}){16,128}$/.test(token)
        : /^[\w-]{8,}:[\w-]{24,}$/.test(token),
    { path: ['token'] },
  );
export type PushDevice = z.infer<typeof pushDevice>;
export const removePushDevice = z.strictObject({ registration: z.uuid() });
export type PushRegistration = z.infer<typeof removePushDevice>;
