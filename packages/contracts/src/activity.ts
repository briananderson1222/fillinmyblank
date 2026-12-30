import { z } from 'zod';

const hour = z.int().min(0).max(23);
export const notificationPreferences = z.strictObject({
  revision: z.int().nonnegative(),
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
  kind: 'answered' | 'judged' | 'won' | 'reaction_received' | 'daily_completed' | 'turn_ready';
  occurredAt: number;
  circleId?: string;
}
export interface ActivityFeed {
  preferences: NotificationPreferences;
  items: ActivityItem[];
}
