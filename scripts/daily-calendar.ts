import { readFileSync } from 'node:fs';
import { editCalendar } from '../apps/api/src/daily/calendar.ts';

const [action, file, id, reviewer] = process.argv.slice(2);
if (!file || !id)
  throw new Error(
    'Usage: tsx scripts/daily-calendar.ts preview|schedule|withdraw calendar.json pack-id [reviewer]',
  );
const result = editCalendar(
  JSON.parse(readFileSync(file, 'utf8')),
  id,
  action,
  Date.now(),
  reviewer,
);
console.log(action === 'preview' ? result.join('\n') : JSON.stringify(result, null, 2));
