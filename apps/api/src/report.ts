import { createInterface } from 'node:readline';
import { diagnostic } from '@fimb/contracts';
import { retentionReport } from './activity/metrics.ts';
import { connect } from './pool.ts';

// Operator only. Discard unrelated logs and never echo a malformed line.
if (process.argv[2] === 'health') {
  const totals = new Map<string, number>();
  for await (const line of createInterface({ input: process.stdin })) {
    if (line.length > 256) continue;
    try {
      const { metric, ...fields } = JSON.parse(line);
      const result = diagnostic.safeParse(fields);
      if (metric !== 'client_health' || !result.success) continue;
      const { platform, build, kind } = result.data;
      const key = [platform, build, kind].join('/');
      if (totals.size < 512 || totals.has(key)) totals.set(key, (totals.get(key) ?? 0) + 1);
    } catch {
      // Normal application logs may contain plain text.
    }
  }
  console.log(JSON.stringify(Object.fromEntries(totals)));
} else if (process.argv[2] === 'activity' && process.env.DATABASE_URL) {
  const day = 86400000;
  const end = Math.floor(Date.now() / day) * day;
  const start = end - 14 * day;
  const db = connect(process.env.DATABASE_URL, 1);
  try {
    const metrics = await retentionReport(db, start);
    console.log(
      JSON.stringify({ startUtc: new Date(start), endExclusiveUtc: new Date(end), ...metrics }),
    );
  } catch {
    console.error('Activity report unavailable');
    process.exitCode = 1;
  } finally {
    await db.end();
  }
} else {
  console.error('Use health with log input or activity with DATABASE_URL');
  process.exitCode = 1;
}
