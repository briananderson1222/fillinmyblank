import { diagnostic } from '@fimb/contracts';
import type { Hono } from 'hono';

// A process-local ceiling in addition to the ingress rate limit. Reports are
// approximate and untrusted. Never use them for rewards, billing or enforcement.
export function diagnostics(
  app: Hono,
  clock = Date.now,
  emit: (line: string) => void = console.log,
) {
  let minute = -1;
  let accepted = 0;
  app.post('/v1/diagnostics', async (c) => {
    if (
      c.req.header('authorization') ||
      c.req.header('cookie') ||
      new URL(c.req.url).search ||
      c.req.header('content-type') !== 'application/json'
    )
      return c.body(null, 400);
    const parsed = diagnostic.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.body(null, 400);
    const now = Math.floor(clock() / 60000);
    if (now !== minute) {
      minute = now;
      accepted = 0;
    }
    if (++accepted > 60) return c.body(null, 429);
    const { platform, build, kind } = parsed.data;
    emit(JSON.stringify({ metric: 'client_health', platform, build, kind }));
    return c.body(null, 204);
  });
}
