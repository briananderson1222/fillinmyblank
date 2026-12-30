import { dailyCalendar, type DailyPack } from '@fimb/contracts';
import { cardKey, dailyStart, dayMs } from '@fimb/engine';
import { astronomyUrl, DuplicateContent } from '../../apps/api/src/daily/calendar.ts';
import { topics, type Topic } from './topics.ts';
import { preview, validateRelease } from './review.ts';

type Feed = 'moon' | 'seasons';
const limit = 32 * 1024;

// No caller-supplied URL, redirect, cookie, retry or response body in logs.
async function read(url: string, request: typeof fetch) {
  const response = await request(url, {
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(8000),
    headers: { Accept: 'application/json' },
  });
  if (
    !response.ok ||
    !response.body ||
    response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !==
      'application/json' ||
    Number(response.headers.get('content-length')) > limit
  ) {
    await response.body?.cancel();
    throw new Error('Unexpected response');
  }
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > limit) throw new Error('Oversized feed');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

// No strings from the feeds become card text, IDs, URLs or review instructions.
function topic(feed: Feed, row: Record<string, unknown>, quarters: boolean): Topic | undefined {
  if (feed === 'moon') {
    if (quarters && row.phase === 'First Quarter') return 'first-quarter';
    if (quarters && row.phase === 'Last Quarter') return 'last-quarter';
    if (row.phase === 'New Moon') return 'new-moon';
    if (row.phase === 'Full Moon') return 'full-moon';
  } else {
    if (row.phenom === 'Equinox') return 'equinox';
    if (row.phenom === 'Solstice') return 'solstice';
    if (row.phenom === 'Perihelion') return 'perihelion';
    if (row.phenom === 'Aphelion') return 'aphelion';
  }
}
function draft(key: Topic, date: number, sourceUrl: string): DailyPack {
  const eventDate = new Date(date).toISOString().slice(0, 10);
  const { prompts, answers } = topics[key];
  // Stable across reruns and independent of response order.
  const cycle = Math.floor(date / (29.53 * dayMs)) + Object.keys(topics).indexOf(key);
  return {
    id: `usno-${key}-${eventDate}`,
    kind: 'topical',
    locale: 'en-US',
    sourceUrl,
    eventDate,
    startsAt: date - dayMs,
    endsAt: date + 2 * dayMs,
    expiresAt: date + 2 * dayMs,
    prompts: [prompts[cycle % prompts.length]],
    answers: [answers[cycle % answers.length]],
    release: { status: 'draft' },
  };
}

function candidates(
  json: unknown,
  feed: Feed,
  year: number,
  from: number,
  until: number,
  quarters: boolean,
) {
  if (!json || typeof json !== 'object') throw new Error('Missing feed');
  const data = json as Record<string, unknown>;
  const rows = feed === 'moon' ? data.phasedata : data.data;
  if (
    data.year !== year ||
    !Array.isArray(rows) ||
    !rows.length ||
    rows.length > 64 ||
    (feed === 'seasons' && (data.tz !== 0 || data.dst !== false))
  )
    throw new Error('Unexpected feed shape');
  const packs: DailyPack[] = [];
  let recognized = false;
  for (const row of rows) {
    if (
      !row ||
      typeof row !== 'object' ||
      row.year !== year ||
      !Number.isInteger(row.month) ||
      !Number.isInteger(row.day)
    )
      continue;
    const key = topic(feed, row, quarters);
    if (!key) continue;
    const date = Date.UTC(year, row.month - 1, row.day);
    const utc = new Date(date);
    if (
      utc.getUTCFullYear() !== year ||
      utc.getUTCMonth() !== row.month - 1 ||
      utc.getUTCDate() !== row.day
    )
      continue;
    recognized = true;
    if (date >= from && date < until) packs.push(draft(key, date, astronomyUrl(feed, year)));
  }
  if (!recognized) throw new Error('No recognized dated events');
  return packs;
}

export async function discover(now: number, releases: unknown, request = fetch, quarters = false) {
  const current = validateRelease(releases, now);
  const from = dailyStart(now);
  const until = from + 21 * dayMs;
  const failures: string[] = [];
  const pending: DailyPack[] = [];
  for (
    let year = new Date(from).getUTCFullYear();
    year <= new Date(until - 1).getUTCFullYear();
    year++
  ) {
    for (const feed of ['moon', 'seasons'] as const) {
      const url = astronomyUrl(feed, year);
      try {
        pending.push(...candidates(await read(url, request), feed, year, from, until, quarters));
      } catch {
        failures.push(url);
      }
    }
  }
  const drafts: DailyPack[] = [];
  for (const pack of pending.sort(
    (a, b) => a.eventDate.localeCompare(b.eventDate) || a.id.localeCompare(b.id),
  )) {
    const existing = [...current, ...drafts];
    if (drafts.length >= 8 || existing.length >= 64) break;
    if (existing.some((other) => other.id === pack.id)) continue;
    try {
      preview([pack], pack.id, existing, now);
      drafts.push(pack);
    } catch (error) {
      if (!(error instanceof DuplicateContent)) throw error;
    }
  }
  return { drafts: dailyCalendar.parse(drafts), failures };
}

// One card per alternative. A source/date can have only one release, so accepting
// a proposal (or an edited combination) rules out its siblings. Keep the event
// and line index stable even when the next weekly run sees different neighbors.
export async function weekly(now: number, releases: unknown, request = fetch) {
  const current = validateRelease(releases, now);
  const { drafts: events, failures } = await discover(now, current, request, true);
  const drafts: DailyPack[] = [];
  const queues = events.map((event) => {
    const key = (Object.keys(topics) as Topic[]).find((key) => event.id.startsWith(`usno-${key}-`));
    if (!key) throw new Error('Unknown topic');
    const { prompts, answers } = topics[key];
    const options = [...prompts, ...answers].map((text, i) => ({
      ...event,
      id: `${event.id}-${i + 1}`,
      prompts: text.includes('____') ? [text] : [],
      answers: text.includes('____') ? [] : [text],
    }));
    const shift = Math.floor(event.startsAt / dayMs) % options.length;
    return [...options.slice(shift), ...options.slice(0, shift)];
  });
  const seen = new Set<string>();
  for (let i = 0; i < Math.max(0, ...queues.map((q) => q.length)); i++) {
    for (const queue of queues) {
      const option = queue[i];
      if (!option || drafts.length >= 36) continue;
      const key = cardKey(option.prompts[0] ?? option.answers[0]);
      if (seen.has(key)) continue;
      try {
        preview([option], option.id, current, now);
        seen.add(key);
        drafts.push(option);
      } catch (error) {
        if (!(error instanceof DuplicateContent)) throw error;
      }
    }
  }
  return { drafts: dailyCalendar.parse(drafts), failures };
}
