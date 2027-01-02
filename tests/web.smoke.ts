import './usage.smoke.ts';
import './admin.smoke.ts';
import './identity.smoke.ts';
import './pilot.smoke.ts';
import './home.smoke.ts';
import './editorial.smoke.ts';
import { test, type TestContext } from 'node:test';
import { resolve, sep } from 'node:path';
import { chromium, expect, type Page } from '@playwright/test';
import { api } from '../apps/api/src/http.ts';
import { botNames } from '@fimb/contracts/bots';
import { Memory } from '../apps/api/src/store.ts';

async function circle(t: TestContext) {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const context = await browser.newContext({
    viewport: { width: 320, height: 740 },
    reducedMotion: 'no-preference',
  });
  const app = api(new Memory());
  let pending: Promise<void> | undefined;
  function pauseMove() {
    let resume!: () => void;
    pending = new Promise<void>((resolve) => {
      resume = resolve;
    });
    return resume;
  }
  const dir = resolve('apps/game/dist');
  // The production origins are intercepted. No DNS, dev server or external services.
  await context.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === 'https://api.fillinmyblank.com') {
      // This suite exercises the original single-circle server, including its plain-text 404.
      if (url.pathname === '/v1/home' && req.method() === 'GET')
        return route.fulfill({
          status: 404,
          headers: { 'Access-Control-Allow-Origin': '*' },
          body: '404 Not Found',
        });
      if (url.pathname === '/v1/moves' && pending) {
        await pending;
        pending = undefined;
      }
      const result = await app.request(req.url(), {
        method: req.method(),
        headers: req.headers(),
        body: req.postData() ?? undefined,
      });
      return route.fulfill({
        status: result.status,
        headers: Object.fromEntries(result.headers),
        body: await result.text(),
      });
    }
    if (url.origin !== 'https://game.fillinmyblank.com') return route.abort();
    const path = resolve(dir, url.pathname.slice(1) || 'index.html');
    if (!path.startsWith(dir + sep)) return route.abort();
    return route.fulfill({ path });
  });
  async function join(name: string, invite?: string) {
    const page = await context.newPage();
    await page.goto('https://game.fillinmyblank.com/');
    await page.getByRole('button', { name: /Play with friends/ }).click();
    await page.getByPlaceholder('Your nickname').fill(name);
    await page.getByRole('checkbox', { name: 'I agree to the community rules' }).click();
    if (invite) await page.getByPlaceholder('Invite code (optional)').fill(invite);
    await page.getByRole('button', { name: invite ? /Join friends/ : /Start a game/ }).click();
    await expect(page.getByText(/^Invite code/)).toBeVisible();
    return page;
  }
  return { join, pauseMove, context };
}

test('web guest joins a private circle and resumes on reload', async (t) => {
  const { join } = await circle(t);
  const page = await join('Ari');
  await expect(page.getByText('Invite 2 friends')).toBeVisible();
  await page.reload();
  await expect(page.getByText(/Ari.*★/)).toBeVisible();
});

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name });
const choices = (page: Page) => page.locator('[aria-pressed]');
const refresh = (page: Page) => button(page, 'Refresh games').click();

test('Play now goes straight to an unranked four-card hand and never submits a pick', async (t) => {
  const { context } = await circle(t);
  const page = await context.newPage();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  let moves = 0;
  page.on('request', (r) => {
    if (r.url().endsWith('/v1/moves')) moves++;
  });
  await page.goto('https://game.fillinmyblank.com/');
  const play = button(page, 'Play now with bots');
  await expect(play).toBeInViewport();
  await play.click();
  await expect(page.getByText('PIP · BOT JUDGE')).toBeVisible();
  await expect(choices(page)).toHaveCount(4);
  await choices(page).first().click();
  await expect(button(page, 'Send my card')).toBeEnabled();
  expect(moves).toBe(0);
  await button(page, 'Send my card').click();
  await expect(page.getByText(/won!/)).toBeVisible();
  expect(moves).toBe(1);
  await button(page, 'Exit practice').click();
  await expect(play).toBeEnabled();
  await button(page, 'Practice with 4 bots').click();
  await expect(choices(page)).toHaveCount(3);
});

test('practice controls work while Slab loads and stay in place when it arrives', async (t) => {
  const { context } = await circle(t);
  const page = await context.newPage();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/*.ttf', async (route) => {
    await held;
    await route.fallback();
  });
  await page.goto('https://game.fillinmyblank.com/', { waitUntil: 'domcontentloaded' });
  const add = button(page, 'Add a bot');
  await expect(add).toBeEnabled();
  await add.click();
  const practice = button(page, 'Practice with 5 bots');
  await expect(practice).toBeVisible();
  expect(await page.evaluate(() => document.fonts.check('24px Slab'))).toBe(false);
  const before = await practice.boundingBox();
  release();
  const faces = await page.evaluate(async () => {
    const loaded = await document.fonts.load('24px Slab');
    await document.fonts.ready;
    return loaded.map((face) => face.display);
  });
  expect(faces).toEqual(['swap']);
  expect(await practice.boundingBox()).toEqual(before);
});

test('picks are reversible, sends wait for confirmation and only participants see the reveal', async (t) => {
  const { join, pauseMove } = await circle(t);
  const judge = await join('Ari');
  const invite = (await judge.getByText(/^Invite code/).innerText()).split('\n').at(-1);
  const first = await join('Bea', invite);
  await expect(first.getByText('Invite 1 more friend')).toBeVisible();
  const second = await join('Cal', invite);
  await refresh(judge);
  await expect(choices(judge)).toHaveCount(3);
  const prompt = await choices(judge).first().getAttribute('aria-label');
  if (!prompt) throw new Error('Expected a blank');
  await choices(judge).first().click();
  await button(judge, 'Post my blank').click();
  await expect(judge.getByText(/0 of 2 replies/)).toBeVisible();
  const late = await join('Dee', invite);
  await expect(button(late, 'Send my card')).toHaveCount(0);

  await refresh(first);
  await expect(choices(first)).toHaveCount(7);
  const send = button(first, 'Send my card');
  const pick = choices(first).nth(3);
  const card = await pick.getAttribute('aria-label');
  if (!card) throw new Error('Expected a card');
  const sentence = prompt.replace('____', card);
  await expect(send).toBeDisabled();
  await pick.click();
  await expect(pick).toHaveAttribute('aria-pressed', 'true');
  const preview = first.getByText(sentence, { exact: true });
  await expect(preview).toBeVisible();
  await expect(preview.locator('..')).toHaveCSS('transform', /^matrix/);
  await choices(first).nth(4).click();
  await expect(pick).toHaveAttribute('aria-pressed', 'false');
  await choices(first).nth(4).click();
  await expect(first.locator('[aria-live]').getByText(prompt, { exact: true })).toBeVisible();
  await expect(send).toBeDisabled();

  await pick.click();
  const finishSend = pauseMove();
  await send.click();
  await expect(button(first, 'Sending…')).toBeDisabled();
  await expect(button(first, 'Refresh games')).toBeDisabled();
  await expect(pick).toBeDisabled();
  await expect(first.getByText(/Still sending/)).toBeVisible();
  await expect(first.getByText(/Waiting on the judge/)).toHaveCount(0);
  await expect(button(first, 'Undo')).toBeDisabled();
  finishSend();
  await expect(first.getByText(/Waiting on the judge/)).toBeVisible();
  await expect(first.getByText(/Still sending/)).toHaveCount(0);
  await refresh(second);
  await choices(second).nth(3).click();
  await button(second, 'Send my card').click();
  await expect(second.getByText(/Waiting on the judge/)).toBeVisible();

  await refresh(judge);
  await button(judge, card).click();
  await expect(judge.getByText(sentence, { exact: true })).toBeVisible();
  await expect(judge.getByText(/won!/)).toHaveCount(0);
  const finishVerdict = pauseMove();
  await button(judge, 'Crown a winner').click();
  await expect(button(judge, 'Crowning…')).toBeDisabled();
  await expect(judge.getByText(/won!/)).toHaveCount(0);
  finishVerdict();
  const reveal = judge.locator('[aria-live="polite"]').filter({ hasText: 'Bea won!' });
  await expect(reveal).toContainText(sentence);
  await expect(choices(judge)).toHaveCount(3);
  await expect(button(judge, 'Post my blank')).toBeDisabled();
  let requests = 0;
  judge.on('request', (request) => {
    if (request.url().includes('/v1/')) requests++;
  });
  await choices(judge).first().click();
  await button(judge, /Replay reveal/).click();
  await expect(choices(judge).first()).toHaveAttribute('aria-pressed', 'true');
  const crown = reveal.locator('[aria-hidden="true"]').first();
  await expect(crown).toHaveCSS('transform', /^matrix/);
  await judge.emulateMedia({ reducedMotion: 'reduce' });
  await expect(button(judge, /Replay reveal/)).toHaveCount(0);
  await expect(reveal).toContainText(sentence);
  await expect(crown).toHaveCSS('transform', 'none');
  expect(requests).toBe(0);
  await refresh(first);
  await expect(first.getByText(/Bea ★ 1/)).toBeVisible();
  await second.emulateMedia({ reducedMotion: 'reduce' });
  await refresh(second);
  await expect(second.getByText('Bea won!')).toBeVisible();
  await expect(button(second, /Replay reveal/)).toHaveCount(0);
  await second.reload();
  await expect(second.getByText('Bea won!')).toBeVisible();
  await refresh(late);
  await expect(button(late, 'Refresh games')).toBeEnabled();
  await expect(late.getByText(/won!/)).toHaveCount(0);
  await expect(late.getByText(sentence, { exact: true })).toHaveCount(0);
});

test('long reduced-motion previews survive resume and clear on a replacement hand', async (t) => {
  const { join } = await circle(t);
  const page = await join('Ari');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const prompt = 'The group chat went silent after someone suggested ____.';
  const card = 'an unread terms of service agreement';
  let id = 'original';
  await page.route('**/v1/inbox', (route) =>
    route.fulfill({
      json: {
        name: 'Ari',
        invite: 'local',
        stars: 0,
        seats: [
          {
            id: 'mine',
            owner: 'Ari',
            mine: true,
            turn: { kind: 'collect', count: 0, total: 2 },
            prompt,
          },
          {
            id,
            owner: 'Bea',
            mine: false,
            prompt,
            turn: {
              kind: 'answer',
              cards: [card, 'a tiny parade', 'free refills', 'a second breakfast'],
            },
          },
          { id: 'waiting', owner: 'Cal', mine: false, turn: { kind: 'idle' } },
        ],
      },
    }),
  );
  await refresh(page);
  await button(page, card).click();
  const preview = page.getByText(prompt.replace('____', card), { exact: true });
  await expect(preview).toBeVisible();
  await expect(preview.locator('..')).toHaveCSS('transform', 'none');
  expect(await preview.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await page.evaluate(() => {
    for (const state of ['hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
      document.dispatchEvent(new Event('visibilitychange'));
    }
    Reflect.deleteProperty(document, 'visibilityState');
  });
  const send = button(page, 'Send my card');
  await expect(send).toBeEnabled();
  await page.route('**/v1/moves', (route) =>
    route.fulfill({ status: 409, json: { error: 'Round ended. Refresh your inbox.' } }),
  );
  await send.click();
  await expect(page.getByRole('alert')).toContainText('Round ended');
  await expect(page.getByText(/Waiting on the judge/)).toHaveCount(0);
  id = 'replacement';
  await refresh(page);
  await expect(preview).toHaveCount(0);
  await expect(send).toBeDisabled();
  await expect(button(page, card)).toHaveAttribute('aria-pressed', 'false');
});

test('players can reconsider a pass and the judge can renew an unscored blank', async (t) => {
  const { join } = await circle(t);
  const judge = await join('Ari');
  const invite = (await judge.getByText(/^Invite code/).innerText()).split('\n').at(-1);
  const first = await join('Bea', invite);
  await join('Cal', invite);
  await refresh(judge);
  await choices(judge).first().click();
  await button(judge, 'Post my blank').click();
  await expect(judge.getByText(/0 of 2 replies/)).toBeVisible();
  await refresh(first);
  const card = choices(first).nth(3);
  await card.click();
  await button(first, 'Pass this round').click();
  await button(first, 'Keep playing').click();
  await expect(card).toHaveAttribute('aria-pressed', 'true');
  await button(first, 'Pass this round').click();
  await button(first, 'Confirm pass').click();
  await expect(button(first, 'Pass this round')).toHaveCount(0);
  await refresh(judge);
  await expect(judge.getByText('Round closed')).toBeVisible();
  await button(judge, 'Deal fresh blanks').click();
  await expect(choices(judge)).toHaveCount(3);
  await expect(judge.getByText(/won!/)).toHaveCount(0);
});

test('solo tutorial plays both roles, survives reload, and returns to a real guest safely', async (t) => {
  const { join, context } = await circle(t);
  const practice = async (p: Page) => {
    await button(p, /Practice with 4 bots/).click();
    await expect(p.getByText(/SOLO PRACTICE/)).toBeVisible();
    await expect(p.getByText(/^Invite code/)).toHaveCount(0);
  };
  const solo = await context.newPage();
  await solo.goto('https://game.fillinmyblank.com/');
  await button(solo, /How to play/).click();
  await expect(solo.getByText(/While they overthink it/)).toBeVisible();
  await expect(solo.getByText('Everyone gets to judge')).toBeVisible();
  await button(solo, 'Done').click();
  await expect(solo.getByText('Everyone gets to judge')).toHaveCount(0);
  await button(solo, 'Settings').click();
  await expect(solo.getByRole('switch', { name: 'Card sounds' })).toBeVisible();
  await solo.keyboard.press('Escape');
  await expect(solo.getByRole('switch', { name: 'Card sounds' })).toHaveCount(0);
  const remove = button(solo, 'Remove a bot');
  const add = button(solo, 'Add a bot');
  await expect(button(solo, 'Practice with 4 bots')).toBeVisible();
  for (let i = 0; i < 2; i++) await remove.click();
  await expect(remove).toBeDisabled();
  await expect(button(solo, 'Practice with 2 bots')).toBeVisible();
  for (let i = 0; i < 5; i++) await add.click();
  await expect(add).toBeDisabled();
  await expect(button(solo, 'Practice with 7 bots')).toBeVisible();
  for (let i = 0; i < 3; i++) await remove.click();
  await practice(solo);
  await expect(choices(solo)).toHaveCount(3);
  const scores = button(solo, 'Practice scores');
  await expect(scores).toHaveAttribute('aria-expanded', 'false');
  const post = await button(solo, 'Post my blank').boundingBox();
  const switcher = await button(solo, /Play Pip/).boundingBox();
  expect(post && switcher && post.y + post.height < switcher.y).toBe(true);
  await scores.click();
  await expect(scores).toHaveAttribute('aria-expanded', 'true');
  await expect(solo.getByText('★ 0', { exact: true })).toHaveCount(5);
  await scores.click();
  await choices(solo).first().click();
  await button(solo, 'Post my blank').click();
  await expect(choices(solo)).toHaveCount(4);
  await solo.reload();
  await expect(choices(solo)).toHaveCount(4);
  await choices(solo).first().click();
  await button(solo, 'Crown a winner').click();
  await expect(solo.getByText(/BOT won!/)).toBeVisible();
  await button(solo, /Play Pip/).click();
  await expect(choices(solo)).toHaveCount(4);
  await choices(solo).last().click();
  await button(solo, 'Send my card').click();
  await expect(solo.getByText(/won!/)).toBeVisible();
  await button(solo, /Play Dot/).click();
  await expect(choices(solo)).toHaveCount(4);
  await button(solo, 'Exit practice').click();
  await expect(solo.getByRole('button', { name: /Play with friends/ })).toBeVisible();
  const friend = await join('Friend');
  const before = await friend.getByText(/^Invite code/).innerText();
  await practice(friend);
  await friend.reload();
  await button(friend, 'Exit practice').click();
  await expect(friend.getByText(/^Invite code/)).toHaveText(before);
  await expect(friend.getByText(/Friend ★ 0/)).toBeVisible();
});

test('practice shows the entire cast, keeps votes anonymous and lets the winner judge next', async (t) => {
  const { context } = await circle(t);
  const page = await context.newPage();
  let moves = 0;
  page.on('request', (req) => {
    if (req.url().endsWith('/v1/moves')) moves++;
  });
  await page.goto('https://game.fillinmyblank.com/');
  const portraits = page.locator('img[src*="bots."]');
  await expect(portraits).toHaveCount(4);
  for (let i = 4; i < 7; i++) await button(page, 'Add a bot').click();
  await expect(portraits).toHaveCount(7);
  await button(page, /Practice with 7 bots/).click();
  await expect(page.getByText('You judge. The bots answer right away.')).toBeVisible();
  await button(page, 'Practice scores').click();
  for (const taste of [
    'Animal antics',
    'Food disasters',
    'Space oddities',
    'Sports chaos',
    'School drama',
    'Royal nonsense',
    'Showbiz mayhem',
  ]) {
    await expect(page.getByText(taste, { exact: true })).toBeVisible();
  }
  const offsets = new Set<string>();
  for (const name of botNames) {
    const portrait = button(page, `Play ${name} · BOT`).locator('img');
    await expect
      .poll(() => portrait.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
    offsets.add(await portrait.locator('..').evaluate((el) => getComputedStyle(el).left));
  }
  expect(offsets.size).toBe(7);
  await button(page, 'Practice scores').click();
  await choices(page).first().click();
  await button(page, 'Post my blank').click();
  await expect(choices(page)).toHaveCount(7);
  await expect(choices(page).locator('img')).toHaveCount(0);
  await expect(button(page, /Answer .*blank/)).toHaveCount(0);
  await button(page, /Play Lou/).click();
  await expect(page.getByText('Make Lou laugh')).toBeVisible();
  await expect(
    page.getByText(/^“(Give me a showstopper|I need a new band name|Make it loud)/),
  ).toBeVisible();
  await button(page, /Judge my blank/).click();
  await expect(choices(page)).toHaveCount(7);
  expect(moves).toBe(1);
  await choices(page).first().click();
  await button(page, 'Crown a winner').click();
  const winner = (await page.getByText(/ · BOT won!/).innerText()).split(' ')[0];
  const quote = await page.getByText(/^“/).innerText();
  await button(page, /Replay reveal/).click();
  await expect(page.getByText(quote)).toBeVisible();
  await button(page, `Answer ${winner}’s blank`).click();
  await expect(page.getByText(`Make ${winner} laugh`)).toBeVisible();
  expect(moves).toBe(2);
  await choices(page).last().click();
  await expect(page.getByText(`Win a star if ${winner} picks your card.`)).toBeVisible();
  await button(page, 'Send my card').click();
  await expect(page.getByText(/won!/)).toBeVisible();
  expect(moves).toBe(3);
  await page.addStyleTag({
    content: '[dir="auto"] { font-size: 24px !important; line-height: 1.35 !important }',
  });
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(320);
});

test('a horizontal pull previews once, Undo clears the pick, and a failed verdict awards nothing', async (t) => {
  const { context } = await circle(t);
  const page = await context.newPage();
  await page.setViewportSize({ width: 960, height: 900 });
  await page.goto('https://game.fillinmyblank.com/');
  await button(page, /Practice with 4 bots/).click();
  const first = choices(page).first();
  await first.click();
  await button(page, 'Post my blank').click();
  await expect(page.getByText('4 anonymous replies')).toBeVisible();
  const moves: unknown[] = [];
  await page.route('**/v1/moves', async (route) => {
    moves.push(route.request().postDataJSON());
    return route.fulfill({
      status: 409,
      json: { error: 'Round unavailable. Refresh your games.' },
    });
  });
  const crown = button(page, 'Crown a winner');
  await expect(crown).toBeDisabled();
  await first.hover();
  const box = await first.boundingBox();
  if (!box) throw new Error('Expected an anonymous card');
  const drag = async (x: number) => {
    const start = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(start, y);
    await page.mouse.down();
    await page.mouse.move(start + x, y, { steps: 12 });
    await page.mouse.up();
  };
  await drag(24);
  await expect(crown).toBeDisabled();
  await drag(92);
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  const cardFrame = first.locator('..');
  await expect
    .poll(() => cardFrame.evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).m42))
    .toBeCloseTo(-3, 1);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(cardFrame).toHaveCSS('transform', 'none');
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(crown).toBeEnabled();
  await button(page, 'Undo').click();
  await expect(first).toHaveAttribute('aria-pressed', 'false');
  await expect(crown).toBeDisabled();
  await first.focus();
  await page.keyboard.press('Enter');
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  expect(moves).toHaveLength(0);
  await crown.click();
  await expect(page.getByRole('alert')).toContainText('Round unavailable');
  await expect(page.getByText(/won!/)).toHaveCount(0);
  await expect(button(page, /Replay reveal/)).toHaveCount(0);
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  expect(moves).toHaveLength(1);
});
