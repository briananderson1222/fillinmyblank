import { readFileSync } from 'node:fs';
import { editCalendar } from '../apps/api/src/daily/calendar.ts';

const [action, file, id] = process.argv.slice(2);
if (action === 'schedule')
  throw new Error('Use scripts/editorial/cli.ts preview and approve with a reviewer and digest');
if (!file || !id)
  throw new Error('Usage: tsx scripts/daily-calendar.ts preview|withdraw calendar.json pack-id');
const result = editCalendar(JSON.parse(readFileSync(file, 'utf8')), id, action, Date.now());
console.log(action === 'preview' ? result.join('\n') : JSON.stringify(result, null, 2));
