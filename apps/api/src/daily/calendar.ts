import { dailyCalendar } from '@fimb/contracts';
import { cardKey, editorialDeck, previewPack } from '@fimb/engine';

// Local editorial input only. Never fetch the source or accept a player payload.
export function calendarDeck(input: unknown, locale = 'en-US') {
  return editorialDeck(dailyCalendar.parse(input), locale);
}

// Parse once on startup in each Node process or Worker isolate.
export function releaseDeck(input: unknown) {
  const packs = dailyCalendar.parse(input);
  if (packs.some((pack) => pack.release.status === 'draft'))
    throw new Error('Keep drafts outside the release calendar');
  return editorialDeck(packs);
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
    for (const cards of [pack.prompts, pack.answers]) {
      const keys = cards.map(cardKey);
      if (keys.includes('') || new Set(keys).size !== keys.length)
        throw new Error('Empty or duplicate card');
    }
    pack.release = { status: 'scheduled', reviewedBy: reviewer, reviewedAt: now };
  } else throw new Error('Use preview, schedule or withdraw');
  return dailyCalendar.parse(calendar);
}
