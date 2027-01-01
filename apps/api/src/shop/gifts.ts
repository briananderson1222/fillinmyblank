import type { ShopView } from '@fimb/contracts';
import calendar from './gift-calendar.json' with { type: 'json' };

const dayMs = 86_400_000;
const holidays: Record<string, string> = {
  '01-01': 'Confetti in the carpet',
  '02-14': 'Love at first blank',
  '03-14': 'A very irrational slice of pie',
  '04-01': 'A suspiciously real gift',
  '04-22': 'Compost your worst joke',
  '10-31': 'Trick or treat yourself',
  '12-24': 'One present before bed',
  '12-25': 'Straight off the naughty list',
  '12-31': 'One last bad idea',
};
const weekdays = [
  'Sunday leftovers',
  'A bribe from Monday',
  'Two cents from the judge',
  'Halfway to the weekend',
  'A little hush money',
  'Friday pocket money',
  'The weekend stash',
];

// The ledger key is a UTC date, never a headline or a campaign ID. A mid-day
// editorial change cannot create a second award. Never send draft copy to clients.
export function giftAt(
  now: number,
  events: readonly (typeof calendar)[number][] = calendar,
  reviewedBy = now,
): Omit<NonNullable<ShopView['gift']>, 'claimed'> {
  const date = new Date(now);
  const day = date.toISOString().slice(0, 10);
  const resetsAt = (Math.floor(now / dayMs) + 1) * dayMs;
  const event = events.find(
    (p) =>
      p.locale === 'en-US' &&
      p.status === 'scheduled' &&
      Date.parse(p.reviewedAt) <= reviewedBy &&
      now < Date.parse(p.expiresAt) &&
      p.eventDate === day,
  );
  if (event && (event.theme === 'holiday' || event.theme === 'event'))
    return { day, resetsAt, coins: 3, theme: event.theme, title: event.title };
  const holiday = holidays[day.slice(5)];
  if (holiday) return { day, resetsAt, coins: 3, theme: 'holiday', title: holiday };
  const weekend = date.getUTCDay() === 0 || date.getUTCDay() === 6;
  return {
    day,
    resetsAt,
    coins: weekend ? 2 : 1,
    theme: weekend ? 'weekend' : 'daily',
    title: weekdays[date.getUTCDay()],
  };
}

export const giftSource = (day: string) => `gift/${day}`;
