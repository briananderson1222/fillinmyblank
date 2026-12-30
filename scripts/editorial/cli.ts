import { readFileSync } from 'node:fs';
import { audit, edition, reviewCards, playtest } from './quality.ts';
import { weekly } from './discover.ts';
import { approve, preview, validateRelease } from './review.ts';

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const now = Date.now();
const [command, file, id, reviewer, digest, ...extra] = process.argv.slice(2);
const calendar = 'apps/api/src/daily/releases.json';
const current = validateRelease(read(calendar), now);
const print = (value: unknown) => console.log(JSON.stringify(value, null, 2));

if (command === 'studio' && !id) {
  const { openStudio } = await import('./studio.ts');
  const { url } = await openStudio(file ?? '.local/drafts.json', calendar);
  console.log(`Open this private link locally. Press Ctrl+C to stop.\n${url}`);
} else if (command === 'audit' && !id && (!file || file === '--all')) print(audit(!!file));
else if (command === 'playtest' && file && !id) print(playtest(read(file)));
else if (command === 'pairings' && file && !id) print(reviewCards(file));
else if (command === 'edition' && !file) print(edition());
else if (command === 'discover' && !file) {
  const { drafts, failures } = await weekly(now, current);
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
    'Expected audit [--all] | playtest totals.json | pairings pack | edition | discover | studio [drafts.json] | validate [base.json] | preview drafts.json id | approve drafts.json id reviewer digest',
  );
}
