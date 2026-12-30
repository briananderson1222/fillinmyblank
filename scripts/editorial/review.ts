import { checkLines } from './quality.ts';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { dailyCalendar, type DailyPack } from '@fimb/contracts';
import { cardKey, dayMs, previewPack, dailyChallenge, dailyStart, safeLabel } from '@fimb/engine';
import { packs } from '../../packages/engine/src/evergreen.ts';
import {
  DuplicateContent,
  editCalendar,
  reviewedCalendar,
  validatePacks,
} from '../../apps/api/src/daily/calendar.ts';

const evergreen = new Set(packs.flatMap((p) => [...p.prompts, ...p.answers]).map(cardKey));
const end = (pack: DailyPack) => Math.min(pack.expiresAt, pack.endsAt);

function checkCopy(pack: DailyPack) {
  if ([...pack.prompts, ...pack.answers].some((text) => evergreen.has(cardKey(text))))
    throw new DuplicateContent('Duplicate evergreen card');
  checkLines(pack);
}

// An expired entry can remain in the file. A new one must still be usable.
export function validateRelease(input: unknown, now: number, base?: unknown) {
  const next = reviewedCalendar(input);
  const previous = base === undefined ? undefined : reviewedCalendar(base);
  for (const pack of next) {
    checkCopy(pack);
    const release = pack.release;
    if (
      release.status === 'draft' ||
      release.reviewedAt > now ||
      (release.status === 'withdrawn' && release.withdrawnAt > now)
    )
      throw new Error('Review or withdrawal is in the future');
    if (
      previous &&
      !previous.some((old) => old.id === pack.id) &&
      (release.status !== 'scheduled' || end(pack) <= now)
    )
      throw new Error('New releases require a current approval');
  }
  for (const old of previous ?? []) {
    const pack = next.find((p) => p.id === old.id);
    if (!pack) {
      if (now < end(old) + 3 * dayMs) throw new Error('Keep live packs and recent recalls');
      continue;
    }
    if (isDeepStrictEqual(old, pack)) continue;
    if (
      old.release.status !== 'scheduled' ||
      pack.release.status !== 'withdrawn' ||
      !isDeepStrictEqual(
        {
          ...old,
          release: { ...old.release, status: 'withdrawn', withdrawnAt: pack.release.withdrawnAt },
        },
        pack,
      )
    )
      throw new Error('Reviewed entries are immutable except for withdrawal');
  }
  return next;
}

export function pairings(draft: DailyPack, current: DailyPack[]) {
  // Check fresh/fresh combinations too, including other packs with overlapping windows.
  const pair = (left: DailyPack, right: DailyPack) =>
    left.prompts.flatMap((prompt) => right.answers.map((card) => prompt.replace('____', card)));
  const sentences = [...previewPack(draft), ...pair(draft, draft)];
  for (const pack of current) {
    if (
      pack.release.status === 'scheduled' &&
      pack.startsAt < end(draft) &&
      draft.startsAt < end(pack)
    )
      sentences.push(...pair(pack, draft), ...pair(draft, pack));
  }
  // Preview the actual fallback pool on every UTC day the release touches.
  const daily: string[] = [];
  for (let day = dailyStart(draft.startsAt); day < end(draft); day += dayMs) {
    const challenge = dailyChallenge(day);
    for (const prompt of draft.prompts)
      for (const answer of challenge.answers) daily.push(prompt.replace('____', answer));
    for (const answer of draft.answers) daily.push(challenge.prompt.replace('____', answer));
  }
  return { sentences, daily };
}

export function preview(input: unknown, id: string, current: DailyPack[], now: number) {
  const draft = dailyCalendar.parse(input).find((pack) => pack.id === id);
  if (draft?.release.status !== 'draft' || end(draft) <= now)
    throw new Error('Choose an unexpired draft');
  validatePacks(dailyCalendar.parse([...current, draft]));
  checkCopy(draft);
  const { sentences, daily } = pairings(draft, current);
  if ([...daily, ...sentences].some((s) => !safeLabel(s)))
    throw new Error('Flagged pairing requires revision');
  const digest = createHash('sha256')
    .update(JSON.stringify({ draft, sentences, daily }))
    .digest('hex');
  return { draft, sentences, daily, digest };
}

export function approve(
  input: unknown,
  id: string,
  current: DailyPack[],
  now: number,
  editor: string,
  digest: string,
) {
  const checked = preview(input, id, current, now);
  if (digest !== checked.digest) throw new Error('Preview changed or missing');
  const next = editCalendar([...current, checked.draft], id, 'schedule', now, editor);
  return validateRelease(next, now, current);
}
