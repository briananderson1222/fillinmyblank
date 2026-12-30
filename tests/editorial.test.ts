import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStudio } from '../scripts/editorial/studio.ts';
import { execFileSync } from 'node:child_process';
import { dayMs, cardKey, editorialDeck } from '@fimb/engine';
import { answers, prompts } from '../packages/engine/src/evergreen.ts';
import { editCalendar, releaseDeck } from '../apps/api/src/daily/calendar.ts';
import releases from '../apps/api/src/daily/releases.json' with { type: 'json' };
import { discover } from '../scripts/editorial/discover.ts';
import { approve, preview, validateRelease } from '../scripts/editorial/review.ts';
import moon from './editorial/moon.json' with { type: 'json' };
import seasons from './editorial/seasons.json' with { type: 'json' };

const now = Date.UTC(2027, 0, 2);
const fixture: typeof fetch = async (url) =>
  Response.json(String(url).includes('seasons') ? seasons : moon);
const random = { index: () => 0, id: () => crypto.randomUUID() };
const [first, second] = (await discover(now, [], fixture)).drafts;
const { digest } = preview([first], first.id, [], now);
const approved = approve([first], first.id, [], now, 'test-editor', digest);

test('checked-in calendar passes offline validation, including the Node 24 CLI', () => {
  validateRelease(releases, Date.now());
  execFileSync(process.execPath, ['scripts/editorial/cli.ts', 'validate']);
});

test('deterministic discovery uses a bounded UTC window, no feed copy and no untrusted URLs', async () => {
  const calls: string[] = [];
  const start = Date.UTC(2026, 11, 31);
  const run = await discover(start, [], async (url, options) => {
    calls.push(String(url));
    assert.equal(options?.redirect, 'error');
    assert.equal(options?.credentials, 'omit');
    assert.ok(options?.signal);
    const year = Number(new URL(String(url)).searchParams.get('year'));
    const event = moon.phasedata[0];
    return String(url).includes('seasons')
      ? Response.json({ ...seasons, year, data: seasons.data.map((row) => ({ ...row, year })) })
      : Response.json({
          year,
          phasedata: [
            ...moon.phasedata.toReversed(),
            event,
            { ...event, day: 8, phase: 'New Moon\n::warning::unsafe' },
            { ...event, day: 9, phase: '__proto__' },
            { ...event, day: 10, phase: ['Full Moon'] },
            { ...event, day: '12' },
            { ...event, month: 0, day: 39 },
            { ...event, month: 2, day: -20 },
            { ...event, day: 21, phase: 'Full Moon' },
            { ...event, day: 1, month: 12, year: 2026 },
            {
              ...event,
              url: 'http://127.0.0.1',
              title: 'unsafe',
              release: { status: 'scheduled' },
            },
          ],
        });
  });
  assert.deepEqual(
    calls,
    [2026, 2027].flatMap((year) => [
      `https://aa.usno.navy.mil/api/moon/phases/year?year=${year}`,
      `https://aa.usno.navy.mil/api/seasons?year=${year}`,
    ]),
  );
  assert.deepEqual(run.failures, []);
  assert.deepEqual(
    run.drafts.map((p) => p.id),
    ['usno-perihelion-2027-01-03', 'usno-new-moon-2027-01-07'],
  );
  assert.deepEqual(run.drafts, [first, second]);
  assert.ok(run.drafts.every((pack) => pack.release.status === 'draft'));
  assert.throws(() => releaseDeck(run.drafts));
  assert.equal((await discover(now, [], fixture)).drafts.at(-1)?.eventDate, '2027-01-22');
  assert.deepEqual((await discover(Date.UTC(2027, 1, 1), [], fixture)).drafts, []);
});

test('bad responses, redirects, stale feeds, large streams and timeouts fail closed per feed', async () => {
  for (const bad of [
    () => Response.redirect('http://127.0.0.1'),
    () => Response.json(moon, { status: 503 }),
    () => new Response(JSON.stringify(moon)),
    () => new Response('{', { headers: { 'Content-Type': 'application/json' } }),
    () => Response.json({ ...moon, year: 2026 }),
    () => Response.json({ ...moon, phasedata: [null, { phase: 'New Moon' }] }),
    () => {
      throw new DOMException('Timeout', 'TimeoutError');
    },
    () => Response.json({ ...moon, phasedata: Array(65).fill(moon.phasedata[0]) }),
    () => Response.json(moon, { headers: { 'Content-Length': '1000000' } }),
    () => Response.json({ ...moon, comment: 'x'.repeat(32768) }),
    () => {
      throw new Error('untrusted upstream details');
    },
  ]) {
    const run = await discover(now, [], async (url) =>
      String(url).includes('moon') ? bad() : Response.json(seasons),
    );
    assert.deepEqual(run.failures, ['https://aa.usno.navy.mil/api/moon/phases/year?year=2027']);
    assert.deepEqual(run.drafts, [first]);
  }
  const run = await discover(now, [], async () => Response.json({ ...seasons, tz: 1 }));
  assert.equal(run.failures.length, 2);
  assert.deepEqual(run.drafts, []);
  assert.deepEqual(
    releaseDeck(run.drafts).forDaily(now, random),
    editorialDeck().forDaily(now, random),
  );
});

test('preview binds copy, metadata and pairings to one human decision without promoting sibling drafts', () => {
  const input = [first, second];
  const checked = preview(input, first.id, [], now);
  assert.equal(checked.sentences.length, 21);
  assert.ok(checked.sentences.every((s) => !s.includes('____')));
  assert.deepEqual(approve(input, first.id, [], now, 'test-editor', digest), approved);
  assert.deepEqual(approved[0].release, {
    status: 'scheduled',
    reviewedBy: 'test-editor',
    reviewedAt: now,
  });
  assert.equal(input[0].release.status, 'draft');
  for (const reviewer of ['', '  ', 'user@example.invalid', 'editor\nunsafe'])
    assert.throws(() => approve(input, first.id, [], now, reviewer, digest));
  assert.throws(() => approve(input, first.id, [], now, 'editor', ''));
  assert.throws(() => approve(input, first.id, [], first.expiresAt, 'editor', digest));
  assert.throws(() =>
    approve([{ ...first, answers: ['a spare umbrella'] }], first.id, [], now, 'editor', digest),
  );
  assert.throws(() =>
    approve([{ ...first, startsAt: first.startsAt - dayMs }], first.id, [], now, 'editor', digest),
  );
  const overlap = { ...second, startsAt: first.startsAt };
  const together = preview([overlap], second.id, approved, now);
  assert.equal(together.sentences.length, 23);
  assert.notEqual(together.digest, preview([overlap], second.id, [], now).digest);
  const next = approve([overlap], second.id, approved, now, 'another-editor', together.digest);
  assert.deepEqual(next[0], approved[0]);
  assert.equal(next.length, 2);
});

test('block untrusted sources, bad windows, duplicate events and normalized evergreen or reviewed copy', () => {
  for (const change of [
    { sourceUrl: 'https://aa.usno.navy.mil.invalid/api/seasons?year=2027' },
    { sourceUrl: `${first.sourceUrl}&redirect=1` },
    { sourceUrl: 'https://127.0.0.1' },
    { locale: 'fr-CA' },
    { eventDate: '2027-01-31' },
    { startsAt: now - 10 * dayMs },
    { answers: [`${answers[0].toUpperCase()}!`] },
    { prompts: [prompts[0]] },
    { prompts: ['____!'] },
    { answers: ['a hat', 'Ａ hat!'] },
  ])
    assert.throws(() => validateRelease([{ ...approved[0], ...change }], now));
  assert.throws(
    () =>
      preview(
        [
          {
            ...second,
            sourceUrl: first.sourceUrl,
            eventDate: first.eventDate,
            startsAt: first.startsAt,
          },
        ],
        second.id,
        approved,
        now,
      ),
    /Duplicate source event/,
  );
  assert.throws(
    () =>
      preview(
        [{ ...second, answers: [`${first.answers[0].toUpperCase()}!`] }],
        second.id,
        approved,
        now,
      ),
    /duplicate card/,
  );
});

test('release comparisons preserve reviews, retain recalls, prevent reimport, and allow eventual cleanup', async () => {
  const recalled = validateRelease(
    editCalendar(approved, first.id, 'withdraw', now + 1),
    now + 1,
    approved,
  );
  assert.throws(() => validateRelease(approved, now - 1));
  assert.throws(() => validateRelease(recalled, now));
  assert.throws(() =>
    validateRelease(
      [{ ...recalled[0], release: { ...recalled[0].release, withdrawnAt: now - 1 } }],
      now,
    ),
  );
  assert.throws(() =>
    validateRelease([{ ...approved[0], answers: ['a different joke'] }], now, approved),
  );
  assert.throws(() => validateRelease(approved, now + 1, recalled));
  assert.throws(() => validateRelease([], now + 1, recalled));
  assert.throws(() => validateRelease(approved, first.expiresAt, []));
  assert.deepEqual(validateRelease([], first.expiresAt + 3 * dayMs, recalled), []);
  for (const existing of [approved, recalled]) {
    const { drafts } = await discover(now + 1, existing, fixture);
    assert.ok(!drafts.some((p) => p.id === first.id));
  }
  const sameCopy = [{ ...approved[0], answers: second.answers }];
  const distinct = await discover(now, sameCopy, fixture);
  assert.ok(!distinct.drafts.some((p) => p.id === second.id));
  const deck = releaseDeck(approved);
  const { hands } = deck.forCircle(now, random, 7);
  assert.equal(new Set(hands.flat().map(cardKey)).size, 28);
  assert.equal(hands.flat().filter((text) => !answers.includes(text)).length, 1);
  assert.deepEqual(
    deck.forDaily(first.expiresAt, random),
    editorialDeck().forDaily(first.expiresAt, random),
  );
  assert.ok(releaseDeck(recalled).withdrawn([first.id], now + 1));
});

test('studio limits access to local draft previews and rechecks the file, time and calendar', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'daily-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = join(dir, 'drafts.json');
  const calendar = join(dir, 'releases.json');
  writeFileSync(calendar, '[]');
  for (const bad of [[], approved, [{ ...first, sourceUrl: 'https://example.org' }]]) {
    writeFileSync(file, JSON.stringify(bad));
    await assert.rejects(openStudio(file, calendar));
  }
  writeFileSync(file, JSON.stringify([first, second]));
  let time = now;
  const { server, url } = await openStudio(file, calendar, () => time);
  t.after(() => {
    server.close();
  });
  const { origin, hash, hostname } = new URL(url);
  assert.equal(hostname, '127.0.0.1');
  const headers = { origin, 'x-studio': hash.slice(1) };
  const input = { source: first, answers: first.answers, prompts: first.prompts };
  const post = (data: unknown, overrides = {}) =>
    fetch(origin, {
      method: 'POST',
      headers: { ...headers, ...overrides },
      body: JSON.stringify(data),
    });
  assert.equal((await post(null, { origin: 'https://example.org' })).status, 403);
  assert.equal((await post(null, { 'x-studio': '' })).status, 403);
  assert.deepEqual(await (await post(null)).json(), [first, second]);
  const { draft, daily, sentences } = preview([first], first.id, [], now);
  const result = await post({ ...input, release: approved[0].release, expiresAt: 0 });
  assert.equal(result.headers.get('cache-control'), 'no-store');
  const body = await result.json();
  const joinParts = (parts: string[]) => parts.join('');
  assert.deepEqual(body.draft, draft);
  assert.deepEqual(body.daily.map(joinParts), daily);
  assert.deepEqual(body.sentences.map(joinParts), sentences);
  const repeat = await post({
    ...input,
    prompts: ['I brought a brass kazoo and found ____.'],
    answers: ['a brass kazoo'],
  });
  assert.deepEqual((await repeat.json()).sentences.at(-1), [
    'I brought a brass kazoo and found ',
    'a brass kazoo',
    '.',
  ]);
  for (const change of [
    { answers: [answers[0]] },
    { prompts: ['No blank here.'] },
    { source: { ...first, startsAt: now + 123 } },
  ])
    assert.equal((await post({ ...input, ...change })).status, 400);
  time = first.expiresAt;
  assert.equal((await post(input)).status, 400);
  time = now;
  writeFileSync(calendar, JSON.stringify(approved));
  assert.equal((await post(input)).status, 400);
  writeFileSync(calendar, '[]');
  writeFileSync(file, JSON.stringify([{ ...first, prompts: second.prompts }]));
  assert.equal((await post(input)).status, 400);
});
