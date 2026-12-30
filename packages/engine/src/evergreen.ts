import type { CatalogProposal } from '@fimb/contracts';
import updates from './packs/updates.json' with { type: 'json' };
import camp from './packs/camp.json' with { type: 'json' };
import castle from './packs/castle.json' with { type: 'json' };
import city from './packs/city.json' with { type: 'json' };
import detour from './packs/detour.json' with { type: 'json' };
import family from './packs/family.json' with { type: 'json' };
import history from './packs/history.json' with { type: 'json' };
import home from './packs/home.json' with { type: 'json' };
import leftovers from './packs/leftovers.json' with { type: 'json' };
import office from './packs/office.json' with { type: 'json' };
import party from './packs/party.json' with { type: 'json' };
import paws from './packs/paws.json' with { type: 'json' };
import school from './packs/school.json' with { type: 'json' };
import show from './packs/show.json' with { type: 'json' };
import snowDay from './packs/snow-day.json' with { type: 'json' };
import space from './packs/space.json' with { type: 'json' };
import sports from './packs/sports.json' with { type: 'json' };
// The client inserts each answer verbatim, including in the middle of a sentence.
const originalPrompts: readonly string[] = [
  'We spent the entire wedding budget on ____.',
  'The museum just paid millions for ____.',
  'My five-year plan revolves around ____.',
  'The group chat went silent after someone suggested ____.',
  'My landlord now charges extra for ____.',
  'I packed ____ and forgot my pants.',
  'For our next trick, we’ll need ____ and a volunteer.',
  'I thought we agreed to stop bringing ____ to book club.',
  'How did ____ get through customs?',
  'The tooth fairy left me ____ and a bus ticket.',
  'I traded my third wish for ____.',
  'The mayor just unveiled a statue of ____.',
  'Did anyone else hear ____ over the baby monitor?',
  'The GPS says to turn left at ____.',
  'Our family crest features ____ on a field of blue.',
  'I can explain the glitter. I can’t explain ____.',
  'The job pays in ____.',
  'At this hotel, they leave ____ on your pillow.',
  'Please keep ____ off the dance floor.',
  'All rise for ____.',
  'I blame my terrible haircut on ____.',
  'The aliens took one look at ____ and locked the doors.',
  'What do you mean the warranty doesn’t cover ____?',
  'I’d like to thank ____ for making this moment possible.',
];

const originalAnswers: readonly string[] = [
  'a perfectly timed sneeze',
  'my emergency lasagna',
  'a lukewarm apology',
  'a suspiciously long receipt',
  'a haunted air fryer',
  'a tiny parade',
  'a very persuasive pigeon',
  'a secret handshake',
  'my emotional support gravy',
  'a voice note from Mom',
  'one perfect curly fry',
  'a boat with a screen door',
  'a retired racehorse',
  'free refills',
  'a second, smaller couch',
  'a legally binding pinky swear',
  'competitive ghosting',
  'a passport for the dog',
  'a jar of airport air',
  'an airtight alibi',
  'a well-timed power outage',
  'the good scissors',
  'an inflatable grand piano',
  'the wet end of a leash',
  'a raccoon in a reflective vest',
  'six feet of deli counter',
  'a strongly worded cake',
  'a marching band on tiptoe',
  'the smell of hot pennies',
  'a coupon for one sincere hug',
  'a committee of dads',
  'two racquets and no ball',
  'a very public nap',
  'my indoor sunglasses',
  'a goose with a key to the city',
  'the last inch of a parking spot',
  'a grand entrance on roller skates',
  'the fancy ice',
  'a lifetime supply of small talk',
  'three olives in a trench coat',
  'a forklift full of pillows',
  'a standing ovation from one guy',
  'my password hint',
  'a pocketful of loose ravioli',
  'the sound of a printer giving up',
  'a velvet rope guarding nothing',
  'a decoy birthday party',
  'unlimited access to the hose',
  'a full moon on a school night',
  'an egg with my name on it',
  'the confidence of a mall Santa',
  'a tiny door in a much bigger door',
  'a stunt double for my boss',
  'a ten-minute drumroll',
  'a handwritten map of the fridge',
  'the world’s slowest cartwheel',
  'my last clean sock',
  'an ice sculpture of a puddle',
  'the wrong end of a conga line',
  'the squeaky wheel on the snack cart',
  'a gold medal in eavesdropping',
  'a grass stain in the shape of Ohio',
  'two hours of eye contact',
  'a side order of poor judgment',
];

// Append-only within each pack. Original cards retain their positions and saved text.
export const originalPacks = [
  { id: 'starter', name: 'House mix', prompts: originalPrompts, answers: originalAnswers },
  camp,
  castle,
  city,
  detour,
  family,
  history,
  home,
  leftovers,
  office,
  party,
  paws,
  school,
  show,
  snowDay,
  space,
  sports,
] as const;
const restricted = ['detour', 'snow-day'];
type Slot = string | null;
type Pack = { id: string; name: string; prompts: Slot[]; answers: Slot[] };

// Copy on replay. Retiring an ID never renumbers later cards or rewrites history.
export function catalogSlots(history: readonly CatalogProposal[]) {
  const slots: Pack[] = originalPacks.map(({ id, name, prompts, answers }) => ({
    id,
    name,
    prompts: [...prompts],
    answers: [...answers],
  }));
  for (const batch of history) {
    for (const { pack, field, index, before, after } of batch.changes) {
      const lines = slots.find((p) => p.id === pack)?.[field];
      if (!lines) throw new Error('Unknown pack');
      if (index !== null) {
        if (lines[index] !== before) throw new Error('Slot is missing, retired or changed');
        lines[index] = null;
      }
      if (after !== null) lines.push(after);
    }
    for (const pack of batch.newPacks) {
      if (slots.some((p) => p.id === pack.id)) throw new Error('Duplicate pack ID');
      slots.push({ ...pack, prompts: [...pack.prompts], answers: [...pack.answers] });
    }
  }
  return slots;
}

const batches = updates as CatalogProposal[];
export const slots = catalogSlots(batches);
export function reservedCopy() {
  return [
    ...packs.flatMap((p) => [...p.prompts, ...p.answers]),
    ...batches.flatMap((batch) =>
      batch.changes.flatMap((c) => (c.before === null ? [] : [c.before])),
    ),
  ];
}
export const packs = slots.map(({ id, name, prompts, answers }) => ({
  id,
  name,
  prompts: prompts.filter((s) => s !== null),
  answers: answers.filter((s) => s !== null),
}));
export const packCatalog = Object.freeze(
  packs.map(({ id, name, prompts, answers }) => ({
    id,
    name,
    restricted: restricted.includes(id),
    prompts: prompts.length,
    answers: answers.length,
  })),
);

function selection(ids: readonly string[]) {
  const allowed = packs.filter(({ id }) => !restricted.includes(id) || ids.includes(id));
  return {
    prompts: Object.freeze(allowed.flatMap((p) => p.prompts)),
    answers: Object.freeze(allowed.flatMap((p) => p.answers)),
  };
}
// Only four possible pools. Never cache a player's selection or any caller-supplied key.
const pools = new Map<number, ReturnType<typeof selection>>();
export function selectPacks(eligible: readonly string[] = []) {
  const key = restricted.reduce(
    (mask, id, i) => (eligible.includes(id) ? mask | (1 << i) : mask),
    0,
  );
  let pool = pools.get(key);
  if (!pool) {
    pool = Object.freeze(selection(eligible));
    pools.set(key, pool);
  }
  return pool;
}
export const { prompts, answers } = selectPacks();
