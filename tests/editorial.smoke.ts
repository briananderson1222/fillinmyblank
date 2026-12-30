import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { chromium, expect } from '@playwright/test';
import { discover } from '../scripts/editorial/discover.ts';
import { approve, preview } from '../scripts/editorial/review.ts';
import { openStudio } from '../scripts/editorial/studio.ts';
import moon from './editorial/moon.json' with { type: 'json' };
import seasons from './editorial/seasons.json' with { type: 'json' };

async function studio(t: TestContext) {
  const now = Date.UTC(2027, 0, 2);
  const {
    drafts: [first, second],
  } = await discover(now, [], async (url) =>
    Response.json(String(url).includes('seasons') ? seasons : moon),
  );
  const sibling = { ...first, id: 'alternative', answers: ['a pocketful of springtime'] };
  const dir = mkdtempSync(join(tmpdir(), 'studio-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = join(dir, 'drafts.json');
  const calendar = join(dir, 'calendar.json');
  writeFileSync(file, JSON.stringify([first, second, sibling]));
  writeFileSync(calendar, '[]');
  const { server, url } = await openStudio(file, calendar, () => now);
  t.after(() => {
    server.close();
  });
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 760 } });
  page.setDefaultTimeout(5000);
  const el = (id: string) => page.locator(`#${id}`);
  const versions = page.locator('#versions button');
  return { now, first, second, sibling, calendar, file, url, page, el, versions };
}

test('Daily staff compare, revise and hand off exactly one current draft', async (t) => {
  const { now, first, second, sibling, calendar, file, url, page, el, versions } = await studio(t);
  await page.goto(url);
  await expect(versions).toHaveCount(2);
  await expect(page.locator('#events option')).toHaveCount(2);
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  await expect(page.getByRole('heading', { name: '1 Compare' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '2 Preview v1' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '3 Review' })).toBeVisible();
  await el('brief').fill('Keep the joke short');
  await versions.first().click();
  await el('reason').fill('Too familiar');
  await el('pass').click();
  await versions.last().press('Enter');
  await expect(versions.last()).toBeFocused();
  await expect(el('previewVersion')).toHaveText('v2');
  await el('reason').fill('Give the sun a job');
  await el('revise').click();
  await expect(el('direction')).toHaveValue(/Keep the joke short[\s\S]*Give the sun a job/);
  const prompts = ['The sun called in sick and sent ____ instead.'];
  await el('prompts').fill(prompts[0]);
  await expect(el('previewVersion')).toBeEmpty();
  await expect(el('pairings')).toBeHidden();
  await versions.first().click();
  await expect(el('prompts')).toHaveValue(prompts[0]);
  await el('reason').fill('Use a substitute');
  await el('save').click();
  await expect(versions.last()).toContainText('From v2');
  await expect(el('log')).toContainText('Passed');
  const candidate = { ...sibling, prompts };
  const expected = preview([candidate], sibling.id, [], now);
  await expect(page.locator('#daily li')).toHaveText(expected.daily);
  await expect(page.locator('#sentences li')).toHaveText(expected.sentences);
  await expect(el('previewVersion')).toHaveText('v3');
  await expect(page.locator('#daily mark')).toHaveCount(expected.daily.length);
  await expect(page.locator('#sentences mark')).toHaveCount(expected.sentences.length);
  await expect(page.locator('#sentences mark').last()).toHaveText(sibling.answers[0]);
  await expect(el('next')).toContainText('Add a reason');
  await page.locator('#pairings summary').first().press('Tab');
  await expect(el('daily')).toBeFocused();
  await el('daily').press('End');
  await expect.poll(() => el('daily').evaluate((list) => list.scrollTop)).toBeGreaterThan(0);
  const shortlist = async () => {
    await el('reason').fill('Reads cleanly with the fallback answers');
    await page.getByRole('checkbox').first().check();
    await page.getByRole('checkbox').last().check();
    await expect(el('next')).toHaveText('Ready to shortlist v3.');
    await el('shortlist').click();
    await expect(el('next')).toContainText('v3 shortlisted · Pending human review');
    await expect(el('download')).toBeEnabled();
  };
  await expect(el('shortlist')).toBeDisabled();
  await shortlist();
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  if (process.env.DAILY_GUIDANCE_DIR) {
    await el('daily').evaluate((list) => {
      list.scrollTop = 0;
    });
    await page.screenshot({
      path: join(process.env.DAILY_GUIDANCE_DIR, 'phone.png'),
      fullPage: true,
    });
  }
  await el('events').selectOption({ index: 1 });
  await expect(el('previewVersion')).toHaveText('v1');
  await expect(el('next')).not.toContainText('shortlisted');
  await expect(versions).toHaveCount(1);
  await expect(el('download')).toBeDisabled();
  await el('events').selectOption({ index: 0 });
  await versions.last().click();
  await expect(el('brief')).toHaveValue('Keep the joke short');
  await expect(el('download')).toBeDisabled();
  await shortlist();
  await el('reason').fill('Another thought');
  await expect(el('download')).toBeDisabled();
  await shortlist();
  await el('brief').fill('Change the brief');
  await expect(el('download')).toBeDisabled();
  await shortlist();
  await el('answers').fill('an edit');
  await expect(el('download')).toBeDisabled();
  await el('reset').click();
  await expect(page.getByRole('checkbox').first()).not.toBeChecked();
  await shortlist();
  const downloading = page.waitForEvent('download');
  await el('download').click();
  const data = JSON.parse(readFileSync(await (await downloading).path(), 'utf8'));
  assert.deepEqual(data, [candidate]);
  assert.equal(preview(data, sibling.id, [], now).digest, expected.digest);
  assert.equal(readFileSync(calendar, 'utf8'), '[]');

  const other = { ...second, startsAt: first.startsAt };
  const { digest } = preview([other], other.id, [], now);
  writeFileSync(calendar, JSON.stringify(approve([other], other.id, [], now, 'staff', digest)));
  await el('download').click();
  await expect(el('status')).toContainText('Pairings changed');
  await expect(el('next')).toBeEmpty();
  await expect(el('pairings')).toBeHidden();
  await expect(el('download')).toBeDisabled();
  await versions.last().click();
  await shortlist();
  writeFileSync(file, JSON.stringify([{ ...sibling, answers: second.answers }]));
  await el('download').click();
  await expect(el('status')).toContainText('Source draft changed');
  await expect(el('download')).toBeDisabled();
});

test('only explicit local rewrites add validated, unselected alternatives', async (t) => {
  const { now, first, sibling, second, page, el, versions, url, file } = await studio(t);
  await page.setViewportSize({ width: 1260, height: 1100 });
  const copy = {
    prompts: ['The moon called in sick and sent ____ instead.'],
    answers: ['a part-time firefly'],
  };
  const calls: string[] = [];
  let finish!: (text: string) => void;
  let reply: string | Promise<string> = JSON.stringify(copy);
  let available = 'downloadable';
  let sessions = 0;
  let closed = 0;
  await page.exposeFunction('availability', () => available);
  await page.exposeFunction('started', () => sessions++);
  await page.exposeFunction('destroyed', () => closed++);
  await page.exposeFunction('rewrite', (prompt: string) => {
    calls.push(prompt);
    return reply;
  });
  const origins = new Set<string>();
  page.on('request', (request) => origins.add(new URL(request.url()).origin));
  await page.goto(url);
  await page.evaluate(() => {
    Object.defineProperty(window, 'LanguageModel', {
      value: {
        availability: Reflect.get(window, 'availability'),
        async create() {
          await Reflect.get(window, 'started')();
          return {
            prompt(text: string) {
              return Reflect.get(window, 'rewrite')(text);
            },
            destroy: Reflect.get(window, 'destroyed'),
          };
        },
      },
    });
  });
  await versions.last().click();
  await el('reason').fill('A small, concrete surprise');
  for (const check of await page.locator('#pairings input').all()) await check.check();
  await el('shortlist').click();
  await expect(el('download')).toBeEnabled();
  await expect(el('example')).toBeHidden();
  await el('keep').click();
  await expect(el('include')).not.toBeChecked();
  await expect(el('download')).toBeEnabled();
  await el('events').selectOption({ index: 1 });
  await el('brief').fill('Make it playful and short.');
  await el('reason').fill('Give the moon a day off');
  await el('revise').click();
  await expect(el('direction')).not.toHaveValue(/springtime/);
  assert.equal(sessions, 0);
  await el('generate').click();
  await expect(el('result')).toContainText('No installed');
  assert.equal(sessions, 0);
  available = 'available';
  await el('include').check();
  await expect(el('direction')).toHaveValue(/pocketful of springtime/);
  await el('generate').click();
  await expect(el('result')).toContainText('Added v2');
  await expect(versions.last()).toContainText('On-device AI · From v1');
  await expect(versions.first()).toHaveAttribute('aria-pressed', 'true');
  await expect(el('prompts')).toHaveValue(second.prompts[0]);
  await expect(el('shortlist')).toBeDisabled();
  await expect(el('download')).toBeDisabled();
  assert.equal(calls.length, 1);
  assert.ok(calls[0].includes(await el('direction').inputValue()));
  assert.match(calls[0], /playful and short[\s\S]*day off[\s\S]*pocketful of springtime/);
  for (const omitted of [
    first.sourceUrl,
    second.id,
    second.sourceUrl,
    new URL(url).hash.slice(1),
    'concrete surprise',
  ])
    assert.ok(!calls[0].includes(omitted));
  await page.evaluate(() => scrollTo(0, 0));
  if (process.env.DAILY_SCREENSHOT)
    await page.screenshot({ path: process.env.DAILY_SCREENSHOT, fullPage: true });
  await versions.last().click();
  const draft = { ...second, ...copy };
  const expected = preview([draft], draft.id, [], now);
  await expect(page.locator('#daily li')).toHaveText(expected.daily);
  await expect(page.locator('#sentences li')).toHaveText(expected.sentences);
  await expect(el('include')).not.toBeChecked();
  await el('reason').fill('The joke works with every fallback answer.');
  for (const check of await page.locator('#pairings input').all()) await check.check();
  await expect(el('next')).toHaveText('Ready to shortlist v2.');
  if (process.env.DAILY_GUIDANCE_DIR)
    await page.screenshot({
      path: join(process.env.DAILY_GUIDANCE_DIR, 'desktop.png'),
      fullPage: true,
    });
  await el('shortlist').click();
  const downloading = page.waitForEvent('download');
  await el('download').click();
  assert.deepEqual(JSON.parse(readFileSync(await (await downloading).path(), 'utf8')), [draft]);
  await el('forget').click();
  await expect(el('example')).toBeHidden();
  await el('reason').fill('Try a new angle');
  await el('revise').click();
  for (const invalid of [
    'bad JSON',
    JSON.stringify({ ...copy, release: { status: 'scheduled' } }),
    JSON.stringify({ ...copy, answers: ['the tragedy'] }),
  ]) {
    reply = invalid;
    await el('generate').click();
    await expect(el('result')).toContainText('Could not generate');
    await expect(versions).toHaveCount(2);
  }
  reply = new Promise<string>((resolve) => {
    finish = resolve;
  });
  await el('generate').click();
  await expect.poll(() => calls.length).toBe(5);
  await expect(el('generate')).toBeDisabled();
  await el('answers').fill('a retired sunbeam');
  finish(JSON.stringify({ ...copy, answers: ['a frozen sundial'] }));
  await expect.poll(() => closed).toBe(5);
  assert.ok(calls.slice(1).every((call) => !call.includes('springtime')));
  await expect(el('answers')).toHaveValue('a retired sunbeam');
  await expect(versions).toHaveCount(2);
  await el('save').click();
  await expect(versions.last()).toContainText('From v2');
  await expect(el('keep')).toBeEnabled();
  await el('keep').click();
  await page.reload();
  await expect(versions).toHaveCount(2);
  await expect(el('example')).toBeHidden();
  assert.deepEqual(origins, new Set([new URL(url).origin]));
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), [first, second, sibling]);
});
