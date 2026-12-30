import { readFileSync } from 'node:fs';
import { discover } from './discover.ts';
import { approve, preview, validateRelease } from './review.ts';

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const now = Date.now();
const [command, file, id, reviewer, digest, ...extra] = process.argv.slice(2);
const current = validateRelease(read('apps/api/src/daily/releases.json'), now);
const print = (value: unknown) => console.log(JSON.stringify(value, null, 2));

if (command === 'discover' && !file) {
  const { drafts, failures } = await discover(now, current);
  print(drafts);
  for (const url of failures) console.error('Unavailable or invalid feed', url);
  if (failures.length) process.exitCode = 1;
} else if (command === 'validate' && !id) {
  if (file) validateRelease(current, now, read(file));
} else if (command === 'preview' && file && id && !reviewer) {
  print(preview(read(file), id, current, now));
} else if (command === 'approve' && file && id && reviewer && digest && !extra.length) {
  print(approve(read(file), id, current, now, reviewer, digest));
} else {
  throw new Error(
    'Expected discover | validate [base.json] | preview drafts.json id | approve drafts.json id reviewer digest',
  );
}
