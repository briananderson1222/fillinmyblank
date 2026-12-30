import { originalPacks as packs } from '../evergreen.ts';
import { dailyStart, dayMs } from './competition.ts';

// Edition 1, anchored to 2027-01-01 UTC. Explicit order so new packs cannot
// reschedule the calendar. Each theme gets 26 turns and one answer in each of seven columns per pass.
const order = [
  'leftovers',
  'show',
  'camp',
  'office',
  'castle',
  'family',
  'sports',
  'home',
  'space',
  'school',
  'city',
  'paws',
  'party',
  'history',
].map((id) => {
  const pack = packs.find((p) => p.id === id);
  if (!pack) throw new Error('Missing Daily theme');
  return pack;
});

export function dailyChallenge(now: number) {
  const offset = dailyStart(now) / dayMs - 20819;
  const slot = ((offset % 365) + 365) % 365;
  const pass = Math.floor(slot / order.length);
  const id = `daily-v1-${String(slot + 1).padStart(3, '0')}`;
  if (slot === 364)
    return { id, prompt: packs[0].prompts[8], answers: packs[0].answers.slice(16, 23) };
  const theme = order[slot % order.length];
  // Every second prompt, with seven different themes in the pool. Within
  // each column take a different answer for each pass through the calendar.
  return {
    id,
    prompt: theme.prompts[pass * 2],
    answers: [0, 1, 4, 6, 9, 11, 13].map(
      (step, column) => order[(slot + step) % order.length].answers[pass * 7 + column],
    ),
  };
}
