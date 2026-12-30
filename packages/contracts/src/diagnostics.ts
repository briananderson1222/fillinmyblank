import { z } from 'zod';

// Fixed vocabulary. Never accept exception text, URLs, navigation arguments or user labels.
export const diagnostic = z.strictObject({
  kind: z.enum(['started', 'render', 'fatal', 'unhandled', 'rejection', 'unreachable', 'server']),
  platform: z.enum(['ios', 'android', 'web']),
  build: z.int().min(0).max(99999999),
});
export type Diagnostic = z.infer<typeof diagnostic>;
