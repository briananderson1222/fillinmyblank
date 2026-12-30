import { dailyCalendar, type DailyPack } from '@fimb/contracts';
import { cardKey, dayMs, editorialDeck, previewPack } from '@fimb/engine';

// Only the offline discovery job makes requests. Manual sources are for human verification.
export function astronomyUrl(feed: 'moon' | 'seasons', year: number) {
  const path = feed === 'moon' ? 'moon/phases/year' : 'seasons';
  return `https://aa.usno.navy.mil/api/${path}?year=${year}`;
}

export class DuplicateContent extends Error {}

export function validatePacks(packs: DailyPack[]) {
  const cards = new Set<string>();
  const events = new Set<string>();
  for (const pack of packs) {
    const event = Date.parse(pack.eventDate);
    const year = new Date(event).getUTCFullYear();
    const end = Math.min(pack.endsAt, pack.expiresAt);
    if (
      pack.locale !== 'en-US' ||
      ![
        astronomyUrl('moon', year),
        astronomyUrl('seasons', year),
        'https://www.timeanddate.com/holidays/us/new-year-day',
        'https://science.nasa.gov/eclipses/future-eclipses/',
      ].includes(pack.sourceUrl)
    )
      throw new Error('Unreviewed locale or source');
    if (event >= end || event + dayMs <= pack.startsAt || end - pack.startsAt > 7 * dayMs)
      throw new Error('Expected a short window including the event');
    const release = pack.release;
    if (
      release.status !== 'draft' &&
      (!/^[a-z0-9][a-z0-9-]{1,31}$/.test(release.reviewedBy) ||
        release.reviewedAt >= end ||
        (release.status === 'withdrawn' && release.withdrawnAt < release.reviewedAt))
    )
      throw new Error('Invalid review or withdrawal');
    const key = `${pack.sourceUrl}/${pack.eventDate}`;
    if (events.has(key)) throw new DuplicateContent('Duplicate source event');
    events.add(key);
    for (const text of [...pack.prompts, ...pack.answers]) {
      const key = cardKey(text);
      if (!key) throw new Error('Empty card');
      if (cards.has(key)) throw new DuplicateContent('Found duplicate card');
      cards.add(key);
    }
  }
  return packs;
}

// Local editorial input only. Never fetch the source or accept a player payload.
export function calendarDeck(input: unknown, locale = 'en-US') {
  return editorialDeck(dailyCalendar.parse(input), locale);
}

// Parse once on startup in each Node process or Worker isolate.
export function reviewedCalendar(input: unknown) {
  const packs = dailyCalendar.parse(input);
  if (packs.some((pack) => pack.release.status === 'draft'))
    throw new Error('Keep drafts outside the release calendar');
  return validatePacks(packs);
}

export function releaseDeck(input: unknown) {
  return editorialDeck(reviewedCalendar(input));
}

export function editCalendar(
  input: unknown,
  id: string,
  action: string,
  now: number,
  reviewer?: string,
) {
  const calendar = dailyCalendar.parse(input);
  const pack = calendar.find((p) => p.id === id);
  if (!pack) throw new Error('Unknown pack');
  if (action === 'preview') return previewPack(pack);
  if (action === 'withdraw') {
    if (pack.release.status !== 'scheduled')
      throw new Error('Only scheduled packs can be withdrawn');
    pack.release = { ...pack.release, status: 'withdrawn', withdrawnAt: now };
  } else if (action === 'schedule') {
    if (pack.release.status !== 'draft' || !reviewer?.trim())
      throw new Error('Human review required on a draft');
    pack.release = { status: 'scheduled', reviewedBy: reviewer, reviewedAt: now };
  } else throw new Error('Use preview, schedule or withdraw');
  return validatePacks(dailyCalendar.parse(calendar));
}
