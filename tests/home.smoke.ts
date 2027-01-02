import { MemoryShop, shopService } from '../apps/api/src/shop/index.ts';
import { destination } from '../apps/game/src/home/routes.ts';
import { test, type TestContext } from 'node:test';
import { resolve, sep } from 'node:path';
import { readdirSync } from 'node:fs';
import { chromium, expect, type Page, type Route } from '@playwright/test';
import { api } from '../apps/api/src/http.ts';
import { Memory } from '../apps/api/src/store.ts';
import { homeDigest } from '@fimb/contracts';
import type { HomeFeed, HomeGame, Inbox, Move, Session } from '@fimb/contracts';

const button = (page: Page, name: RegExp | string) => page.getByRole('button', { name });
const prompt = 'Our group chat has a new rule about ____.';
const card = 'an unread terms of service agreement';
const profile = { id: 'player', name: 'Ari' };
function game(id: string, title: string, judge: boolean): HomeGame {
  return {
    circleId: id,
    title,
    mode: 'friends',
    inbox: {
      invite: `private-${id}`,
      name: 'Ari',
      stars: 0,
      seats: [
        {
          id: 'mine',
          owner: 'Ari',
          mine: true,
          prompt,
          turn: judge
            ? {
                kind: 'judge',
                answers: [
                  { id: 'choice', card: 'a marching band' },
                  { id: 'other', card: 'unlimited soup' },
                ],
              }
            : { kind: 'collect', count: 1, total: 2 },
        },
        {
          id: 'shared',
          owner: 'Bea',
          mine: false,
          prompt,
          turn: { kind: 'answer', cards: [card, 'rain', 'confetti', 'puppies'] },
        },
        { id: 'third', owner: 'Cal', mine: false, turn: { kind: 'idle' } },
      ],
    },
  };
}

async function browserFixture(
  t: TestContext,
  handle: (route: Route, url: URL) => Promise<void>,
  guestToken = 'local',
  gameOrigin = 'https://game.fillinmyblank.com',
  freezeTime = false,
) {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 320, height: 740 },
    reducedMotion: 'reduce',
  });
  if (freezeTime) await page.clock.install();
  page.setDefaultTimeout(5000);
  const root = resolve('apps/game/dist');
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  t.after(() => expect(errors).toEqual([]));
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === 'https://api.fillinmyblank.com') {
      if (route.request().method() === 'OPTIONS')
        return route.fulfill({
          status: 204,
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': 'authorization, content-type, x-home-digest',
            'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE',
          },
        });
      return handle(route, url);
    }
    const path = resolve(
      root,
      url.pathname === '/join' || destination(url.pathname) ? 'index.html' : url.pathname.slice(1),
    );
    if (url.origin !== gameOrigin || !path.startsWith(root + sep)) return route.abort();
    return route.fulfill({ path });
  });
  if (guestToken)
    await page.addInitScript((token) => sessionStorage.setItem('fimb.guest.v1', token), guestToken);
  await page.goto(gameOrigin + '/');
  return page;
}

const reply = (route: Route, json: unknown, status = 200) =>
  route.fulfill({
    json,
    status,
    headers: { 'Access-Control-Allow-Origin': '*' },
  });

const unchanged = (
  route: Route,
  nonce = route.request().headers()['x-home-digest'].split('.')[0],
) =>
  route.fulfill({
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': 'X-Home-Unchanged',
      'Cache-Control': 'no-store',
      ...(nonce && { 'X-Home-Unchanged': nonce }),
    },
  });

test('an unexpected initial 204 fails and a dropped signed check leaves subsequent reads unsigned', async (t) => {
  const games = ['Evening', 'Weekend', 'Book club'].map((title, i) =>
    game(String(i), title, false),
  );
  let reads = 0;
  const page = await browserFixture(
    t,
    async (route, url) => {
      expect(url.pathname).toBe('/v1/home');
      const digest = route.request().headers()['x-home-digest'];
      reads++;
      if (reads !== 3) expect(digest).toBeUndefined();
      else {
        const nonce = digest.split('.')[0];
        expect(digest).toBe(
          await homeDigest('local', undefined, JSON.stringify({ profile, games }), nonce),
        );
      }
      if (reads === 1) return unchanged(route, '');
      if (reads === 3) return route.abort('connectionreset');
      if (reads === 5) games[0].title = 'Updated';
      return reply(route, { profile, games });
    },
    'local',
    undefined,
    true,
  );
  await expect(page.getByRole('alert')).toContainText('Couldn’t load your games');
  await button(page, 'Refresh games').click();
  await expect(button(page, /Bea · Evening/)).toBeVisible();
  await page.clock.fastForward(5100);
  await expect(page.getByRole('alert')).toContainText('Can’t reach the game');
  await page.clock.fastForward(30000);
  expect(reads).toBe(3);
  await resumeDashboard(page);
  await expect.poll(() => reads).toBe(4);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(button(page, /Bea · Evening/)).toBeVisible();
  await button(page, 'Refresh games').click();
  await expect(button(page, /Bea · Updated/)).toBeVisible();
  expect(reads).toBe(5);
});

test('a signed Home timeout does not retry or disable the next deliberate check', async (t) => {
  const games = ['Evening', 'Weekend', 'Book club'].map((title, i) =>
    game(String(i), title, false),
  );
  let reads = 0;
  const page = await browserFixture(
    t,
    async (route, url) => {
      expect(url.pathname).toBe('/v1/home');
      if (++reads === 1) return reply(route, { profile, games });
      expect(route.request().headers()['x-home-digest']).toBeTruthy();
      if (reads === 2) return;
      return unchanged(route);
    },
    'local',
    undefined,
    true,
  );
  await expect(button(page, /Bea · Evening/)).toBeVisible();
  await page.clock.fastForward(5100);
  await expect.poll(() => reads).toBe(2);
  await page.clock.fastForward(15100);
  await expect(page.getByRole('alert')).toContainText('Can’t reach the game');
  await page.clock.fastForward(30000);
  expect(reads).toBe(2);
  await resumeDashboard(page);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(reads).toBe(3);
});

test('generic and stale 204s cannot renew Home even when the browser sent a valid digest', async (t) => {
  const games = ['Evening', 'Weekend', 'Book club'].map((title, i) =>
    game(String(i), title, false),
  );
  let reads = 0;
  let previous = '';
  const page = await browserFixture(
    t,
    async (route, url) => {
      expect(url.pathname).toBe('/v1/home');
      const digest = route.request().headers()['x-home-digest'];
      reads++;
      if (reads === 1) return reply(route, { profile, games });
      expect(digest).toBeTruthy();
      if (reads === 2) {
        previous = digest.split('.')[0];
        return unchanged(route, '');
      }
      // A server without the optimization can still replace the full page.
      if (reads === 3) {
        games[0].title = 'Updated';
        return reply(route, { profile, games });
      }
      return unchanged(route, previous);
    },
    'local',
    undefined,
    true,
  );
  const warning = page.getByRole('alert');
  await expect(button(page, /Bea · Evening/)).toBeVisible();
  await page.clock.fastForward(5100);
  await expect(warning).toContainText('Can’t reach the game');
  await resumeDashboard(page);
  await expect(button(page, /Bea · Updated/)).toBeVisible();
  await expect(warning).toHaveCount(0);
  await page.clock.fastForward(5100);
  await expect(warning).toContainText('Can’t reach the game');
  await expect(button(page, /Bea · Updated/)).toBeVisible();
  expect(reads).toBe(4);
});

test('a returning guest skips welcome on reload and can retry an offline Home', async (t) => {
  const calls: string[] = [];
  const page = await browserFixture(t, async (route, url) => {
    calls.push(url.pathname);
    if (calls.length === 2) return route.abort('internetdisconnected');
    return reply(route, { profile, games: [] });
  });
  await expect(button(page, /Profile & invites/)).toBeVisible();
  await page.addInitScript(() => {
    // A check after navigation alone would miss controls that mounted for one frame.
    new MutationObserver(() => {
      if (document.querySelector('[aria-label="Play with friends. Host a game"]'))
        performance.mark('welcome');
    }).observe(document, { childList: true, subtree: true });
  });
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('Check your connection');
  await button(page, 'Refresh games').click();
  await expect(button(page, /Profile & invites/)).toBeVisible();
  expect(await page.evaluate(() => performance.getEntriesByName('welcome').length)).toBe(0);
  expect(calls).toEqual(['/v1/home', '/v1/home', '/v1/home']);
});

test('slow or blocked account storage keeps one wordmark and returns to a usable welcome', async (t) => {
  const calls: string[] = [];
  const page = await browserFixture(
    t,
    async (route, url) => {
      calls.push(url.pathname);
      return reply(route, { providers: ['email'] });
    },
    '',
  );
  await expect(button(page, 'Sign in with email')).toBeVisible();
  calls.length = 0;
  await page.addInitScript(() => {
    localStorage.setItem('fimb.linked.v1', 'sealed.fixture');
    // Hold the browser's key store open request, then simulate access being denied.
    indexedDB.open = () => {
      const request = {} as IDBOpenDBRequest;
      window.addEventListener('deny-storage', () =>
        request.onerror?.call(request, new Event('error')),
      );
      return request;
    };
  });
  await page.reload();
  await expect(page.getByText('Checking your game session…')).toBeVisible();
  for (const width of [320, 900]) {
    await page.setViewportSize({ width, height: 740 });
    await expect(page.getByRole('heading', { name: /FILL in my BLANK/i })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Privacy policy' })).toBeVisible();
    await expect(button(page, /Play with friends|Practice with|Sign in/)).toHaveCount(0);
  }
  expect(calls).toEqual([]);
  await page.evaluate(() => window.dispatchEvent(new Event('deny-storage')));
  await expect(page.getByRole('alert')).toContainText('Enable browser storage');
  await expect(button(page, 'Sign in with email')).toBeEnabled();
  expect(calls).toEqual(['/v1/identity']);
  expect(await page.evaluate(() => localStorage.getItem('fimb.linked.v1'))).toBe('sealed.fixture');
  await button(page, /Play with friends/).press('Enter');
  await expect(page.getByPlaceholder('Your nickname')).toBeEditable();
});

test('Friends keeps the group name until creation succeeds and sends the latest edit', async (t) => {
  const writes: unknown[] = [];
  let pending!: Route;
  const page = await browserFixture(t, async (route, url) => {
    switch (url.pathname) {
      case '/v1/home':
        return reply(route, {
          profile,
          pilot: { matching: false },
          games: [game('one', 'Evening', true)],
        });
      case '/v1/profile':
        return reply(route, { ...profile, requests: true });
      case '/v1/friends':
        return reply(
          route,
          url.searchParams.has('cursor')
            ? { contacts: [{ id: 'cal', name: 'Cal', status: 'friends' }] }
            : { contacts: [{ id: 'bea', name: 'Bea', status: 'friends' }], nextCursor: 'bea' },
        );
      case '/v1/groups':
        writes.push(route.request().postDataJSON());
        pending = route;
        return;
      default:
        return reply(route, {});
    }
  });
  await button(page, 'Friends & requests').click();
  const pick = button(page, 'Play together');
  const title = page.getByLabel('New group name');
  const create = button(page, 'Create & invite 1');
  await pick.click();
  await expect(title).toHaveValue('Rematch');
  await expect(create).toBeDisabled();
  await page.getByRole('checkbox').check();
  await title.fill('   ');
  await expect(create).toBeDisabled();
  await title.fill('a'.repeat(49));
  await expect(title).toHaveValue('a'.repeat(48));
  await title.fill('  Été  ');
  await button(page, 'Report player').click();
  await button(page, /^Cancel$/).click();
  await expect(title).toHaveValue('  Été  ');
  await button(page, 'Cancel game').click();
  await pick.click();
  await expect(title).toHaveValue('  Été  ');
  await button(page, 'More friends →').click();
  await button(page, '← Back to top').waitFor();
  await pick.click();
  await button(page, 'Remove Bea ×').click();
  await expect(title).toHaveValue('  Été  ');
  await create.press('Enter');
  await expect.poll(() => writes.length).toBe(1);
  await expect(create).toBeDisabled();
  await expect(title).not.toBeEditable();
  await pending.abort('failed');
  await expect(page.getByRole('alert')).toContainText('Couldn’t confirm');
  await expect(title).toHaveValue('  Été  ');
  await title.fill('');
  await title.pressSequentially('Weekend crew');
  await create.press('Enter');
  await expect.poll(() => writes.length).toBe(2);
  expect(writes).toEqual([
    { title: 'Été', friends: ['cal'] },
    { title: 'Weekend crew', friends: ['cal'] },
  ]);
  await reply(pending, { circleId: 'new', title: 'Weekend crew', invite: 'private', owner: true });
  await expect(page.getByText('Weekend crew is ready!')).toBeVisible();
  await pick.click();
  await expect(title).toHaveValue('Rematch');
});

test('the support reference stays inside the private account panel', async (t) => {
  const supportRef = '1234567890abcdef';
  const feed: HomeFeed = { profile, supportRef, games: [game('one', 'Book club', true)] };
  const page = await browserFixture(t, async (route, url) =>
    reply(route, url.pathname === '/v1/home' ? feed : { providers: [] }),
  );
  await button(page, /Profile & invites/).click();
  const ref = page.getByText(supportRef, { exact: true });
  await expect(ref).toHaveCount(0);
  await button(page, 'Account & privacy').click();
  await expect(ref).toBeVisible();
  const note = page.getByText(/Keep sign-in and recovery codes private/);
  await expect(note).toBeVisible();
  for (const element of [ref, note]) {
    const bounds = await element.boundingBox();
    expect(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 320).toBe(true);
  }
  await button(page, 'Account & privacy').click();
  await expect(ref).toHaveCount(0);
});

test('actions fit their labels and keep a full tap target on a narrow phone', async (t) => {
  const feed: HomeFeed = { profile, games: [game('one', 'Book club', true)] };
  const page = await browserFixture(t, async (route) => reply(route, feed));
  async function compact(name: string) {
    const control = page.getByRole('button', { name, exact: true });
    await expect(control).toBeVisible();
    const bounds = await control.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return {
        left: rect.left,
        right: rect.right,
        height: rect.height,
        width: rect.width,
        overflow: el.scrollWidth - el.clientWidth,
      };
    });
    expect(bounds.height).toBeGreaterThanOrEqual(48);
    expect(bounds.width).toBeGreaterThanOrEqual(48);
    expect(bounds.width).toBeLessThan(220);
    expect(bounds.left).toBeGreaterThanOrEqual(0);
    expect(bounds.right).toBeLessThanOrEqual(320);
    expect(bounds.overflow).toBeLessThanOrEqual(1);
  }
  await expect(button(page, /Pick a winner/)).toBeVisible();
  await compact('Practice with 4 bots');
  await compact('Create or join a group');
  await button(page, 'Play next').click();
  await compact('Crown a winner');
  await compact('Next turn');
  await button(page, 'Next turn').click();
  await compact('Send my card');
  await button(page, 'Pass this round').click();
  await compact('Confirm pass');
  await compact('Keep playing');

  // Exercise wrapping independently of the host computer's text scale.
  const confirm = button(page, 'Confirm pass');
  const before = await confirm.boundingBox();
  await confirm.getByText('Confirm pass').evaluate((label) => {
    label.style.fontSize = '36px';
  });
  const resized = await confirm.evaluate((node) => ({
    height: node.clientHeight,
    clipped: node.scrollWidth > node.clientWidth || node.scrollHeight > node.clientHeight,
    overflow: node.getBoundingClientRect().right > window.innerWidth,
  }));
  expect(resized.height).toBeGreaterThan(before?.height ?? 48);
  expect(resized.clipped || resized.overflow).toBe(false);
  await button(page, 'Keep playing').click();
  await button(page, 'All games').click();
  await button(page, /Profile & invites/).click();
  await compact('Save avatar');
  await compact('Account & privacy');
});

test('a four-card deal keeps its stagger and stops scheduling frames once settled', async (t) => {
  const feed = { profile, games: [game('one', 'Book club', false)] };
  const page = await browserFixture(t, (route) => reply(route, feed));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2026-01-01T00:01:00Z'));
  const frames = await page.evaluateHandle(() => {
    const calls = { count: 0 };
    const request = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (fn) =>
      request((time) => {
        calls.count++;
        fn(time);
      });
    return calls;
  });
  await button(page, 'Play next').press('Enter');
  const pose = (name: string) =>
    button(page, name).evaluate((el) => {
      if (!el.parentElement) throw new Error('Missing card frame');
      const style = getComputedStyle(el.parentElement);
      return [Number(style.opacity), new DOMMatrix(style.transform).m42];
    });
  await page.clock.runFor(96);
  expect(await pose(card)).toEqual([
    expect.closeTo(96 / 156.8),
    expect.closeTo(25 - (27 * 96) / 196),
  ]);
  expect(await pose('puppies')).toEqual([0, 25]);
  await page.clock.runFor(208);
  expect(await pose(card)).toEqual([1, 0]);
  expect((await pose('puppies'))[1]).toBeLessThan(0);
  await page.clock.runFor(112);
  expect(await pose('puppies')).toEqual([1, 0]);
  const settled = await frames.evaluate((calls) => calls.count);
  expect(settled).toBeGreaterThan(0);
  await page.clock.runFor(96);
  expect(await frames.evaluate((calls) => calls.count)).toBe(settled);
});

test('new table companions bounce once and settle on collapse or reduced motion', async (t) => {
  const group = game('one', 'Book club', false);
  group.inbox.seats[0].last = { winner: 'Bea', prompt, card, look: { companion: 'sunny' } };
  group.inbox.seats[1].last = {
    winner: 'Cal',
    prompt,
    card,
    look: { companion: 'miso', frame: 'eclipse' },
  };
  const page = await browserFixture(t, (route) => reply(route, { profile, games: [group] }));
  const show = button(page, /Show all 2 wins/);
  const miso = button(page, /Cal won/);
  const sunny = button(page, /Bea won/);
  await expect(show).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  async function expand() {
    await show.click();
    return miso.evaluateHandle((row) => {
      const [entry] = row.getAnimations({ subtree: true });
      const target = (entry.effect as KeyframeEffect).target;
      if (!target) throw new Error('Missing companion');
      entry.pause();
      return { entry, target };
    });
  }
  const first = await expand();
  expect(await sunny.evaluate((row) => row.getAnimations({ subtree: true }).length)).toBe(0);
  const poses = await first.evaluate(({ entry, target }) => {
    return [0, 0.16, 0.32, 0.58, 0.84].map((offset) => {
      entry.currentTime = 480 * offset;
      const m = new DOMMatrix(getComputedStyle(target).transform);
      return [
        m.m42,
        Math.round((Math.atan2(m.b, m.a) * 180) / Math.PI),
        Math.round(Math.hypot(m.b, m.a) * 100),
      ];
    });
  });
  expect(poses).toEqual([
    [0, 0, 64],
    [-3.5, 6, 64],
    [-7, 12, 64],
    [1, -6, 64],
    [-3, 3, 64],
  ]);
  await button(page, /Show fewer wins/).click();
  expect(await first.evaluate(({ entry }) => entry.playState)).toBe('idle');
  const next = await expand();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(() => next.evaluate(({ entry }) => entry.playState)).toBe('idle');
  expect(await next.evaluate(({ target }) => getComputedStyle(target).transform)).toBe(
    'matrix(0.64, 0, 0, 0.64, 0, 0)',
  );
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(button(page, /Show fewer wins/)).toBeVisible();
  expect(await miso.evaluate((row) => row.getAnimations({ subtree: true }).length)).toBe(0);
});

test('keyboard replay replaces the whole winning line and settles on reduced motion', async (t) => {
  const group = game('one', 'Book club', false);
  const seat = group.inbox.seats[1];
  seat.last = { winner: 'Ari', prompt, card, look: { companion: 'miso', frame: 'eclipse' } };
  seat.wonLast = true;
  const feed: HomeFeed = {
    profile: { ...profile, frame: 'eclipse' },
    games: [group],
    wallet: { balance: 0, pieces: ['owl'] },
  };
  const page = await browserFixture(t, (route) => reply(route, feed));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await button(page, 'Play next').click();
  const line = page.locator('[aria-live="polite"]').filter({ hasText: 'Ari won!' });
  const replay = button(page, /Replay reveal/);
  await replay.press('Enter');
  await expect(replay).toBeFocused();
  // Pause the browser timeline so these checks don't depend on frame rate.
  const first = await line.evaluateHandle((el) => {
    const animations = el.getAnimations({ subtree: true });
    for (const a of animations) {
      a.pause();
      a.currentTime = Number(a.effect?.getTiming().duration) * 0.56;
    }
    return animations;
  });
  expect(
    await first.evaluate((animations) => animations.map((a) => a.effect?.getTiming().duration)),
  ).toEqual([480, ...Array(13).fill(1220)]); // companion, then the reveal
  const burst = line.locator('[aria-hidden="true"]').filter({ hasText: '❄' });
  await expect(burst).toHaveCount(11); // ten flying marks and the static badge
  await expect(burst.first()).toHaveCSS('opacity', '1');
  expect(
    await burst.first().evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).m41),
  ).toBeCloseTo(-72);
  await replay.press('Space');
  expect(
    await first.evaluate((animations) => animations.every((a) => a.playState === 'idle')),
  ).toBe(true);
  await expect(replay).toBeFocused();
  await expect
    .poll(() => line.evaluate((el) => el.getAnimations({ subtree: true }).length))
    .toBe(14);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(replay).toHaveCount(0);
  await expect(burst).toHaveCount(1);
  await expect(line).toContainText(prompt.replace('____', card));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(replay).toBeVisible();
  expect(await line.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
  await expect(burst.first()).toHaveCSS('opacity', '0');
});

test('independent circles accept a verdict and a delayed play in reverse order', async (t) => {
  const a = game('one', 'Book club', false);
  const b = game('two', 'Weekend', true);
  const feed: HomeFeed = { profile, games: [a, b] };
  let reads = 0;
  const moves: [string, Move][] = [];
  let finish!: () => void;
  const delayed = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const page = await browserFixture(t, async (route, url) => {
    expect(route.request().headers().authorization).toBe('Bearer local');
    if (url.pathname === '/v1/home') {
      reads++;
      return reply(route, feed);
    }
    const move = route.request().postDataJSON() as Move;
    moves.push([url.pathname, move]);
    if (url.pathname === '/v1/games/one/moves') {
      await delayed;
      a.inbox.seats[1].turn = { kind: 'sent', card };
      return reply(route, a.inbox);
    }
    b.inbox.seats[0] = {
      id: 'new',
      owner: 'Ari',
      mine: true,
      turn: { kind: 'choose', prompts: ['A ____', 'B ____', 'C ____'] },
      last: { prompt, winner: 'Cal', card: 'a marching band' },
    };
    return reply(route, b.inbox);
  });
  await expect(button(page, /Pick a winner/)).toContainText('Weekend');
  await expect(page.getByText(/private-/)).toHaveCount(0);
  await button(page, /Profile & invites/).click();
  await expect(page.getByText(/private-one/)).toHaveCount(0);
  await button(page, /^Manage Book club/).click();
  await expect(page.getByText(/private-one/)).toBeVisible();
  await button(page, /All games/).click();
  await button(page, /Bea · Book club/).click();
  await button(page, card).click();
  const line = page.getByText(prompt.replace('____', card), { exact: true });
  await expect(line).toBeVisible();
  await expect(line.locator('..')).toHaveCSS('transform', 'none');
  expect(await line.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await button(page, /All games/).click();
  await button(page, /Bea · Weekend/).click();
  await expect(button(page, card)).toHaveAttribute('aria-pressed', 'false');
  await button(page, /All games/).click();
  await button(page, /Bea · Book club/).click();
  await expect(button(page, card)).toHaveAttribute('aria-pressed', 'true');
  await button(page, /Send my card/).click();
  await expect(button(page, /Sending/)).toBeDisabled();
  await button(page, /All games/).click();
  await button(page, /Pick a winner/).click();
  await button(page, 'a marching band').click();
  await button(page, /Crown a winner/).click();
  await expect(page.getByText('Cal won!')).toBeVisible();
  await expect(page.locator('[aria-pressed]')).toHaveCount(3);
  await button(page, 'A ____').click();
  finish();
  await expect(button(page, 'Refresh games')).toBeEnabled();
  await expect(button(page, 'A ____')).toHaveAttribute('aria-pressed', 'true');
  await button(page, /All games/).click();
  await expect(button(page, /Bea · Book club/)).toHaveCount(0);
  await expect(button(page, /Bea · Weekend/)).toBeVisible();
  await expect(button(page, /Cal won · Weekend/)).toBeVisible();
  expect(moves).toEqual([
    ['/v1/games/one/moves', { kind: 'play', seat: 'shared', index: 0 }],
    ['/v1/games/two/moves', { kind: 'crown', seat: 'mine', answer: 'choice' }],
  ]);
  expect(reads).toBe(1);
  expect(page.url()).toBe('https://game.fillinmyblank.com/');
});

test('paged groups, conflict recovery and session expiry never replay on legacy routes', async (t) => {
  const first = game('one', 'First', false);
  const second = game('two', 'Second', false);
  const paths: string[] = [];
  let ended = false;
  const page = await browserFixture(t, async (route, url) => {
    paths.push(url.pathname);
    if (url.pathname === '/v1/identity') {
      expect(route.request().headers().authorization).toBeUndefined();
      return reply(route, { providers: [] });
    }
    if (url.pathname === '/v1/home') {
      if (ended) return reply(route, {}, 401);
      if (url.searchParams.get('cursor') === 'next +/=')
        return reply(route, { profile, games: [second] });
      return reply(route, { profile, games: [first], nextCursor: 'next +/=' });
    }
    second.inbox.seats[1].id = 'replacement';
    return reply(route, { error: 'Round ended. Refresh games.' }, 409);
  });
  await button(page, /More groups/).click();
  await expect(button(page, /Bea · First/)).toHaveCount(0);
  await button(page, /Bea · Second/).click();
  await button(page, card).click();
  await button(page, /Send my card/).click();
  await expect(page.getByRole('alert')).toContainText('Round ended');
  await button(page, 'Refresh games').click();
  await expect(page.getByText(/wrapped up/)).toBeVisible();
  await button(page, /All games/).click();
  await button(page, /Previous groups/).click();
  await expect(button(page, /Bea · First/)).toBeVisible();
  ended = true;
  await button(page, 'Refresh games').click();
  await expect(page.getByRole('button', { name: /Play with friends/ })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('fimb.guest.v1'))).toBeNull();
  await expect
    .poll(() => paths)
    .toEqual([
      '/v1/home',
      '/v1/home',
      '/v1/games/two/moves',
      '/v1/home',
      '/v1/home',
      '/v1/home',
      '/v1/identity',
    ]);
});

test('an invitation adds a group to the same profile, without a new session', async (t) => {
  const first = game('one', 'First', false);
  const second = game('two', 'Second', false);
  second.inbox.invite = '';
  const games = [first];
  const page = await browserFixture(t, async (route, url) => {
    expect(route.request().headers().authorization).toBe('Bearer local');
    if (url.pathname === '/v1/home') return reply(route, { profile, games });
    expect(url.pathname).toBe('/v1/groups/join');
    expect(route.request().postDataJSON()).toEqual({
      invite: '9188c2ba-79ae-4cf2-8a45-d0dede59f035',
    });
    games.push(second);
    return reply(route, { circleId: second.circleId }, 201);
  });
  await button(page, /Profile & invites/).click();
  await button(page, 'Join with code').click();
  await page
    .getByPlaceholder('Paste an invite code')
    .fill(' 9188c2ba-79ae-4cf2-8a45-d0dede59f035 ');
  await button(page, /Join group/).click();
  await expect(button(page, /Bea · Second/)).toBeVisible();
  await expect(button(page, /Bea · First/)).toBeVisible();
  await button(page, /Profile & invites/).click();
  await button(page, /^Manage First/).click();
  await expect(page.getByText(/^Invite code/)).toHaveCount(1);
  expect(await page.evaluate(() => sessionStorage.getItem('fimb.guest.v1'))).toBe('local');
});

// Exercise the actual server mounted in this checkout. The pre-social server
// supports a single circle. The same test adds the second when /home ships.
test('a real guest judges, plays available groups and returns from practice', async (t) => {
  const app = api(new Memory());
  async function call<T>(path: string, token?: string, body?: unknown) {
    const response = await app.request(`/v1/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    expect(response.ok).toBe(true);
    return response.json() as Promise<T>;
  }
  async function create(name: string, invite?: string, title?: string) {
    return (await call<Session>('sessions', undefined, { name, invite, title })).token;
  }
  const guestToken = await create('Ari');
  const first = await call<Inbox>('inbox', guestToken);
  const others = await Promise.all(['Bea', 'Cal'].map((name) => create(name, first.invite)));
  const seat = first.seats[0].id;
  await call('moves', guestToken, { kind: 'post', seat, index: 0 });
  for (const token of others) await call('moves', token, { kind: 'play', seat, index: 0 });
  const home = await app.request('/v1/home', {
    headers: { Authorization: `Bearer ${guestToken}` },
  });
  const page = await browserFixture(
    t,
    async (route) => {
      const req = route.request();
      const response = await app.request(req.url(), {
        method: req.method(),
        headers: req.headers(),
        body: req.postData() ?? undefined,
      });
      return route.fulfill({
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: await response.text(),
      });
    },
    guestToken,
  );

  if (home.ok) {
    const secondToken = await create('Dot', undefined, 'Second');
    const second = await call<Inbox>('inbox', secondToken);
    await create('Eli', second.invite);
    await button(page, /Profile & invites/).click();
    await button(page, 'Join with code').click();
    await page.getByPlaceholder('Paste an invite code').fill(second.invite);
    await button(page, /Join group/).click();
    await expect(button(page, /Second 3 players/)).toBeVisible();
    await call('moves', secondToken, { kind: 'post', seat: second.seats[0].id, index: 0 });
    await button(page, 'Refresh games').click();
    await button(page, /Dot · Second/).click();
    await page.locator('[aria-pressed]').first().click();
    await button(page, 'Send my card').click();
    await expect(page.getByText(/Waiting on the judge/)).toBeVisible();
    await button(page, /All games/).click();
    await button(page, /Pick a winner/).click();
  } else {
    expect(home.status).toBe(404);
    await expect(page.getByText(/^Invite code/)).toBeVisible();
  }
  await page.locator('[aria-pressed]').first().click();
  await button(page, 'Crown a winner').click();
  await expect(page.getByText(/won!/)).toBeVisible();
  if (home.ok) await button(page, /All games/).click();
  await button(page, /Practice with/).click();
  await button(page, /Exit practice/).click();
  if (home.ok) {
    await expect(button(page, /won ·/)).toBeVisible();
    await expect(button(page, /Second 3 players/)).toBeVisible();
    expect((await call<HomeFeed>('home', guestToken)).games.length).toBe(2);
  } else {
    await expect(page.getByText(/won!/)).toBeVisible();
  }
});

test('feedback is opt-in, local, quiet on lost responses and silent during replay', async (t) => {
  const target = game('one', 'Weekend', true);
  let offline = false;
  let writes = 0;
  const page = await browserFixture(t, async (route, url) => {
    if (url.pathname === '/v1/home') {
      if (offline) return route.abort();
      return reply(route, { profile, games: [target] });
    }
    writes++;
    if (offline) return route.abort();
    target.inbox.seats[0] = {
      id: 'next',
      owner: profile.name,
      mine: true,
      turn: { kind: 'choose', prompts: ['A ____', 'B ____', 'C ____'] },
      last: { prompt, card: 'a marching band', winner: 'Cal' },
    };
    return reply(route, target.inbox);
  });
  const effects: string[] = [];
  await page.exposeFunction('recordEffect', (value: string) => effects.push(value));
  const observe = () => {
    const record = (globalThis as typeof globalThis & { recordEffect: (event: string) => void })
      .recordEffect;
    Object.defineProperty(navigator, 'vibrate', {
      value(n: number) {
        record(`tap ${n}`);
      },
    });
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      this.addEventListener(
        'playing',
        () => record(this.src.includes('flick.') ? 'flick' : 'stamp'),
        { once: true },
      );
      return play.call(this);
    };
  };
  await page.addInitScript(observe);
  await page.evaluate(observe);
  const setting = (name: string) => page.getByRole('switch', { name });
  await button(page, /Pick a winner/).click();
  await button(page, 'a marching band').click();
  await button(page, /All games/).click();
  await button(page, /Settings/).click();
  await expect(setting('Card sounds')).not.toBeChecked();
  await expect(setting('Haptic taps')).not.toBeChecked();
  expect(effects).toEqual([]);
  await setting('Card sounds').click();
  await expect.poll(() => effects).toEqual(['flick']);
  await setting('Haptic taps').click();
  await expect.poll(() => effects).toEqual(['flick', 'tap 10']);
  await setting('Always reduce motion').click();
  await page.reload();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await button(page, /Settings/).click();
  for (const label of ['Card sounds', 'Haptic taps', 'Always reduce motion'])
    await expect(setting(label)).toBeChecked();
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(320);
  await button(page, 'Done').click();
  await button(page, /Pick a winner/).click();
  await button(page, 'a marching band').click();
  await expect(
    page.getByText(prompt.replace('____', 'a marching band'), { exact: true }).locator('..'),
  ).toHaveCSS('transform', 'none');
  await expect.poll(() => effects.slice(2)).toEqual(['tap 10', 'flick']);
  offline = true;
  await button(page, 'Crown a winner').click();
  await expect(page.getByRole('alert')).toContainText('refresh before trying again');
  await expect(button(page, 'a marching band')).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Refresh games').click();
  await expect(page.getByRole('alert')).toContainText('Can’t reach the game');
  expect(writes).toBe(1);
  expect(effects).toHaveLength(4);
  offline = false;
  await button(page, 'Refresh games').click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await button(page, 'Crown a winner').click();
  await expect(page.getByText('Cal won!')).toBeVisible();
  await expect.poll(() => effects.slice(4)).toEqual(['tap 22', 'stamp']);
  await expect(button(page, /Replay reveal/)).toHaveCount(0);
  await button(page, /All games/).click();
  await button(page, /Settings/).click();
  await setting('Always reduce motion').click();
  await button(page, 'Done').click();
  await button(page, /Cal won/).click();
  await button(page, /Replay reveal/).click();
  await button(page, /All games/).click();
  await button(page, /Settings/).click();
  await setting('Card sounds').click();
  await setting('Haptic taps').click();
  await button(page, 'Done').click();
  await button(page, /Cal won/).click();
  await button(page, 'A ____').click();
  expect(effects).toHaveLength(6);
  expect(writes).toBe(2);
});

async function pinShop(t: TestContext) {
  const service = shopService(new MemoryShop(), {
    isPlayer: async () => true,
    members: async () => [],
  });
  await service.award(profile.id, 20, 'earned');
  await service.award('other', 1, 'earned');
  await service.shop(profile.id, { kind: 'buy', itemId: 'sunny', expectedPrice: 5 });
  const homes: (string | null)[] = [];
  let loseReply = false;
  const writes: string[] = [];
  let moves = 0;
  const page = await browserFixture(
    t,
    async (route, url) => {
      const replacement = route.request().headers().authorization === 'Bearer replacement';
      if (url.pathname === '/v1/home') {
        const cursor = url.searchParams.get('cursor');
        homes.push(cursor);
        return reply(route, {
          profile: replacement ? { id: 'other', name: 'Ren' } : profile,
          games: [game('one', cursor ? 'Second' : 'First', false)],
          nextCursor: cursor ? undefined : 'next',
          pilot: { matching: false },
          wallet: { balance: replacement ? 1 : 20, pieces: [] },
        });
      }
      if (url.pathname === '/v1/shop') {
        const command = route.request().postDataJSON();
        if (command) writes.push(command.kind);
        const view = await service.shop(replacement ? 'other' : profile.id, command ?? undefined);
        if (command && loseReply) return route.abort('internetdisconnected');
        return reply(route, view);
      }
      if (url.pathname.endsWith('/moves')) {
        moves++;
        return route.abort('internetdisconnected');
      }
      return reply(route, {});
    },
    'local',
    undefined,
    true,
  );
  const open = async () => {
    await button(page, 'Shop').click();
    await button(page, /Sunny side up/).click();
  };
  const hold = async (endpoint: string, name: string) => {
    let held!: Route;
    await page.route(
      `**/v1/${endpoint}`,
      (route) => {
        held = route;
      },
      { times: 1 },
    );
    await button(page, name).click();
    await expect.poll(() => !!held).toBe(true);
    return held;
  };
  await expect(button(page, 'Play next')).toBeEnabled();
  return {
    page,
    homes,
    hold,
    writes,
    open,
    moves: () => moves,
    drop: () => {
      loseReply = true;
    },
  };
}

test('confirmed private pins reuse the current page and wallet until Home expires', async (t) => {
  const { page, homes, open } = await pinShop(t);
  await button(page, 'More groups').click();
  await expect(button(page, /Bea · Second/)).toBeVisible();
  await open();
  await page.clock.fastForward(10000);
  await button(page, 'Equip badge').click();
  await button(page, 'Remove').click();
  await expect(page.getByText('Badge removed.')).toBeVisible();
  await button(page, /^Play$/).click();
  await expect(button(page, '15 Laugh Coins, see collectibles')).toBeVisible();
  await expect(button(page, /Bea · Second/)).toBeVisible();
  expect(homes).toEqual([null, 'next']);
  await open();
  await page.clock.fastForward(6000);
  await button(page, 'Equip badge').click();
  await expect(page.getByText('Sunny side up equipped.')).toBeVisible();
  await button(page, /^Play$/).click();
  await expect(button(page, '20 Laugh Coins, see collectibles')).toBeVisible();
  expect(homes).toEqual([null, 'next', 'next']);
  await button(page, 'Refresh games').click();
  await expect.poll(() => homes).toEqual([null, 'next', 'next', 'next']);
});

test('an invalidated Home recovers after equip and public style checks serialize', async (t) => {
  const { page, homes, open, hold } = await pinShop(t);
  await page.route('**/v1/home', (route) => route.abort('internetdisconnected'), { times: 1 });
  await page.clock.fastForward(5100);
  await expect(page.getByRole('alert')).toContainText('Can’t reach');
  await open();
  await button(page, 'Equip badge').click();
  await expect(page.getByText('Sunny side up equipped.')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(homes).toHaveLength(2);
  for (const [tab, item, label] of [
    ['Sidekicks', 'Sprout', 'sidekick'],
    ['Card backs', 'Pool party', 'card back'],
  ]) {
    await button(page, tab).click();
    await button(page, `${item}, 5 coins`).click();
    await button(page, 'Buy for 5 coins').click();
    const held = await hold('home', `Equip ${label}`);
    await expect(page.getByText(`${item} equipped.`)).toBeVisible();
    await expect(button(page, 'Remove')).toBeDisabled();
    await held.fallback();
    await button(page, 'Remove').click();
    await expect(page.getByText('Style removed.')).toBeVisible();
  }
  await expect(button(page, /^Play$/)).toBeEnabled();
  expect(homes).toHaveLength(6);
});

test('a lost send stays unconfirmed through a pin change and a lost removal', async (t) => {
  const { page, homes, writes, open, moves, drop } = await pinShop(t);
  await button(page, 'Play next').click();
  await button(page, card).click();
  await button(page, 'Send my card').click();
  const warning = page.getByRole('alert');
  await expect(warning).toContainText('refresh before trying again');
  await open();
  await button(page, 'Equip badge').click();
  await expect(page.getByText('Sunny side up equipped.')).toBeVisible();
  await expect(warning).toContainText('refresh before trying again');
  drop();
  await button(page, 'Remove').click();
  await expect(page.getByText(/Couldn’t confirm that change/)).toBeVisible();
  await button(page, /^Refresh$/).click();
  await expect(button(page, /Sunny side up, Owned/)).toBeVisible();
  expect(homes).toHaveLength(1);
  expect(writes).toEqual(['equip', 'equip']);
  expect(moves()).toBe(1);
});

test('a pending pin cannot refresh a later page or carry over to a replacement guest', async (t) => {
  const { page, homes, open, hold } = await pinShop(t);
  await open();
  const equip = await hold('shop', 'Equip badge');
  await button(page, /^Play$/).click();
  await button(page, 'More groups').click();
  await expect(button(page, /Bea · Second/)).toBeVisible();
  // Age the new page without firing the write timeout or the scheduled checks.
  const now = await page.evaluate(() => Date.now());
  await page.clock.setSystemTime(new Date(now + 16000));
  const done = page.waitForEvent('requestfinished', (request) => request.url().endsWith('/shop'));
  await equip.fallback();
  await done;
  await open();
  await page.clock.setSystemTime(new Date(now));
  expect(homes).toEqual([null, 'next']);
  const remove = await hold('shop', 'Remove');
  await page.evaluate(() => sessionStorage.setItem('fimb.guest.v1', 'replacement'));
  await remove.fallback();
  await expect(button(page, /Ren Profile/)).toBeVisible();
  await expect(button(page, 'Sunny side up, 5 coins')).toBeVisible();
  await button(page, /^Play$/).click();
  await expect(button(page, '1 Laugh Coins, see collectibles')).toBeVisible();
  expect(homes).toEqual([null, 'next', null]);
});

test('leaving Activity during Open game keeps the new destination and refreshed games', async (t) => {
  const shop = shopService(new MemoryShop(), {
    isPlayer: async () => true,
    members: async () => [],
  });
  let held!: Route;
  let reads = 0;
  const page = await browserFixture(t, async (route, url) => {
    if (url.pathname === '/v1/home') {
      if (++reads === 2) {
        held = route;
        return;
      }
      return reply(route, {
        profile,
        pilot: { matching: false },
        games: [game('one', 'Evening', reads > 1)],
      });
    }
    if (url.pathname === '/v1/activity')
      return reply(route, {
        items: [{ kind: 'turn_ready', circleId: 'one', occurredAt: Date.now() }],
        preferences: {
          revision: 0,
          turns: false,
          verdicts: false,
          reminders: false,
          digest: false,
          muted: false,
          timeZone: 'UTC',
          quietStart: 22,
          quietEnd: 8,
        },
      });
    if (url.pathname === '/v1/shop') return reply(route, await shop.shop(profile.id));
    expect(url.pathname).toBe('/v1/activity/visit');
    return reply(route, {});
  });
  await button(page, 'Activity & reminders').click();
  await button(page, /Open game/).click();
  await expect.poll(() => !!held).toBe(true);
  await button(page, 'Shop').click();
  await expect(button(page, 'Sidekicks')).toBeVisible();
  const play = page.getByRole('button', { name: 'Play', exact: true });
  await expect(play).toBeDisabled();
  await reply(held, { profile, pilot: { matching: false }, games: [game('one', 'Updated', true)] });
  await expect(play).toBeEnabled();
  await expect(page).toHaveURL(/\/shop$/);
  await play.click();
  await expect(button(page, /Pick a winner/)).toBeVisible();
  await button(page, 'Activity & reminders').click();
  await button(page, /Open game/).click();
  await expect(page).toHaveURL(/\/turn$/);
  expect(reads).toBe(3);
});

test('a late profile cannot start another friends read after leaving and returning', async (t) => {
  let held!: Route;
  let profiles = 0;
  let lists = 0;
  const page = await browserFixture(t, async (route, url) => {
    if (url.pathname === '/v1/home') return reply(route, { profile, games: [] });
    if (url.pathname === '/v1/profile') {
      if (++profiles === 1) {
        held = route;
        return;
      }
      return reply(route, { ...profile, requests: true });
    }
    expect(url.pathname).toBe('/v1/friends');
    lists++;
    return reply(route, { contacts: [] });
  });
  await button(page, 'Friends & requests').click();
  await expect.poll(() => !!held).toBe(true);
  await page.goBack();
  await button(page, 'Friends & requests').click();
  await expect(page.getByText(/No friends here yet/)).toBeVisible();
  await reply(held, { ...profile, requests: true });
  await button(page, 'Refresh friends').click();
  await expect.poll(() => profiles).toBe(3);
  await expect(button(page, 'Refresh friends')).toBeEnabled();
  expect(lists).toBe(2);
});

test('leaving Friends still reports session expiry from the pending profile read', async (t) => {
  let held!: Route;
  const page = await browserFixture(t, async (route, url) => {
    if (url.pathname === '/v1/home') return reply(route, { profile, games: [] });
    if (url.pathname === '/v1/identity') return reply(route, { providers: [] });
    expect(url.pathname).toBe('/v1/profile');
    held = route;
  });
  await button(page, 'Friends & requests').click();
  await expect.poll(() => !!held).toBe(true);
  await page.goBack();
  await expect(button(page, 'Refresh games')).toBeVisible();
  await reply(held, {}, 401);
  await expect(page.getByText(/You’ve been signed out/)).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('fimb.guest.v1'))).toBeNull();
});

test('a cached resume records a due visit without rolling back the Shop balance', async (t) => {
  const feed: HomeFeed = {
    profile,
    games: [game('one', 'Weekend', true), game('two', 'Book club', true)],
    pilot: { matching: false },
    wallet: { balance: 5, pieces: [] },
  };
  const service = shopService(new MemoryShop(), {
    isPlayer: async () => true,
    members: async () => [],
  });
  await service.award(profile.id, 8, 'earned');
  let reads = 0;
  let visits = 0;
  const page = await browserFixture(
    t,
    async (route, url) => {
      if (url.pathname === '/v1/home') {
        expect(route.request().headers()['x-home-digest']).toBeUndefined();
        reads++;
        return reply(route, feed);
      }
      if (url.pathname === '/v1/shop') return reply(route, await service.shop(profile.id));
      if (url.pathname === '/v1/activity/visit') visits++;
      return reply(route, {});
    },
    'local',
    undefined,
    true,
  );
  await expect.poll(() => visits).toBe(1);
  // Advance past the visit interval without firing the inactive cache's eviction timer.
  await page.clock.setSystemTime(new Date((await page.evaluate(() => Date.now())) + 900001));
  await button(page, 'Refresh games').click();
  await expect.poll(() => reads).toBe(2);
  await expect(button(page, 'Refresh games')).toBeEnabled();
  await button(page, 'Shop').click();
  await expect(button(page, 'Sidekicks')).toBeVisible();
  await page.goBack();
  const balance = button(page, '8 Laugh Coins, see collectibles');
  await expect(balance).toBeVisible();
  expect(visits).toBe(1);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(() => visits).toBe(2);
  await expect(balance).toBeVisible();
  expect(reads).toBe(2);

  // The server still reports the original 5 coins. Only a network read can
  // supersede Shop, even though the new response matches the cached one.
  await page.clock.fastForward(16000);
  await resumeDashboard(page);
  await expect(button(page, '5 Laugh Coins, see collectibles')).toBeVisible();
  expect(reads).toBe(3);

  feed.wallet = { balance: 9, pieces: [] };
  await button(page, 'Refresh games').click();
  await expect(button(page, '9 Laugh Coins, see collectibles')).toBeVisible();
  expect(reads).toBe(4);
});

async function rewardsWallet(t: TestContext) {
  const reads: Route[] = [];
  const page = await browserFixture(
    t,
    async (route, { pathname }) => {
      if (pathname === '/v1/home') {
        const replacement = route.request().headers().authorization === 'Bearer replacement';
        return reply(route, {
          profile: replacement ? { id: 'other', name: 'Ren' } : profile,
          games: [],
          pilot: { matching: false },
        });
      }
      if (pathname === '/v1/rewards')
        return reply(route, {
          level: 1,
          xp: 20,
          nextLevelXp: 100,
          streak: { days: 1 },
          dailyBlank: { completed: false, coins: 2, xp: 100, resetsAt: Date.UTC(2027, 4, 2) },
          challenges: [
            { period: 'daily', goal: 'Answer three blanks', coins: 2, progress: 1, target: 3 },
            { period: 'weekly', goal: 'Crown three winners', coins: 4, progress: 2, target: 3 },
          ],
          cup: { score: 2, title: 'Bench duty', criterion: 'Judge' },
          achievements: [],
        });
      if (pathname === '/v1/shop') {
        reads.push(route);
        return;
      }
      if (pathname.endsWith('/rankings/friends'))
        return reply(route, { season: 'May', entries: [] });
      return reply(route, {});
    },
    'local',
    undefined,
    true,
  );
  await page.clock.setSystemTime(new Date(Date.UTC(2027, 4, 1, 12)));
  const hold = async (name = 'Goals') => {
    const index = reads.length;
    await button(page, name).click();
    await expect.poll(() => reads.length).toBe(index + 1);
    return reads[index];
  };
  const ranks = async () => {
    await button(page, 'Ranks').click();
    await expect(page.getByText(/Friends top 20/)).toBeVisible();
  };
  const settle = async (route: Route, balance: number, claimed = true) => {
    await reply(route, {
      balance,
      badges: [],
      owned: [],
      gift: { claimed, coins: 2, resetsAt: Date.UTC(2027, 4, 2) },
    });
    await expect(page.getByText(`${balance} Laugh Coins`, { exact: true })).toBeVisible();
  };
  const loading = page.getByText('Loading balance…');
  return { page, hold, ranks, settle, loading };
}

test('Goals previews only the last balance and still checks payouts, gifts and revocation', async (t) => {
  const { page, hold, ranks, settle, loading } = await rewardsWallet(t);
  await settle(await hold('Rewards & standings'), 5, false);
  const gift = button(page, 'Open daily gift');
  await expect(gift).toBeVisible();
  await ranks();
  const refresh = await hold();
  await expect(page.getByText(/Last balance · 5 Laugh Coins/)).toBeInViewport();
  await expect(button(page, 'Open Daily Blank →')).toBeVisible();
  await expect(gift).toHaveCount(0);
  await settle(refresh, 9);
  await expect(gift).toHaveCount(0);
  await ranks();
  const drop = await hold();
  await expect(page.getByText(/Last balance · 9 Laugh Coins/)).toBeVisible();
  await drop.abort('internetdisconnected');
  await expect(page.getByText(/Couldn’t load your coin balance/)).toBeVisible();
  await ranks();
  const retry = await hold();
  await expect(loading).toBeVisible();
  await settle(retry, 0);
  await ranks();
  const revoked = await hold();
  await expect(page.getByText(/Last balance · 0 Laugh Coins/)).toBeVisible();
  await reply(revoked, {}, 401);
  await expect(page.getByText(/You’ve been signed out/)).toBeVisible();
  await expect(page.getByText(/Last balance/)).toHaveCount(0);
});

test('Goals expires a preview from request start and invalidates it on refresh and clock changes', async (t) => {
  const { page, hold, ranks, settle, loading } = await rewardsWallet(t);
  const midnight = Date.UTC(2027, 4, 2);
  const time = (offset: number) => page.clock.setSystemTime(new Date(midnight + offset));
  await time(-60_000);
  const first = await hold('Rewards & standings');
  await time(-50_000);
  await settle(first, 5);
  await ranks();
  await time(-44_000);
  const expired = await hold();
  await expect(loading).toBeVisible();
  await settle(expired, 6);
  for (const offset of [-50_000, -5_000, 1000]) {
    await ranks();
    await time(offset);
    const read = await hold();
    await expect(loading).toBeVisible();
    await settle(read, 7);
  }
  await ranks();
  await button(page, 'Refresh rewards').click();
  await expect(button(page, 'Refresh rewards')).toBeEnabled();
  const manual = await hold();
  await expect(loading).toBeVisible();
  await settle(manual, 8);
  await ranks();
  await time(12_000);
  const slow = await hold();
  await expect(page.getByText(/Last balance · 8 Laugh Coins/)).toBeVisible();
  await page.clock.fastForward(5000);
  await expect(loading).toBeVisible();
  await settle(slow, 9);
});

test('a stalled Goals read cannot block a second read or follow a replacement guest', async (t) => {
  const { page, hold, ranks, settle, loading } = await rewardsWallet(t);
  const old = await hold('Rewards & standings');
  await ranks();
  const next = await hold();
  await expect(loading).toBeVisible();
  await settle(next, 9);
  await reply(old, { balance: 3, badges: [], owned: [] });
  await ranks();
  const pending = await hold();
  await expect(page.getByText(/Last balance · 9 Laugh Coins/)).toBeVisible();
  await page.goBack();
  await page.evaluate(() => sessionStorage.setItem('fimb.guest.v1', 'replacement'));
  await button(page, 'Refresh games').click();
  await expect(button(page, /Ren Profile/)).toBeVisible();
  const current = await hold('Rewards & standings');
  await expect(loading).toBeVisible();
  await settle(current, 2);
  await reply(pending, {}, 401);
  await ranks();
  await hold();
  await expect(page.getByText(/Last balance · 2 Laugh Coins/)).toBeVisible();
});

test('an unchanged home check restores the server reward indicator without a wallet update', async (t) => {
  const feed: HomeFeed = {
    profile,
    games: [game('one', 'Weekend', false), game('two', 'Book club', false)],
    pilot: { matching: false },
    rewardsReady: true,
  };
  let reads = 0;
  const page = await browserFixture(
    t,
    async (route, url) => {
      if (url.pathname === '/v1/home') {
        expect(route.request().headers()['x-home-digest']).toBeUndefined();
        reads++;
        return reply(route, feed);
      }
      if (url.pathname === '/v1/rewards')
        return reply(route, {
          level: 1,
          xp: 20,
          nextLevelXp: 100,
          streak: { days: 1 },
          challenges: [],
          achievements: [],
        });
      if (url.pathname === '/v1/shop') return route.abort();
      if (url.pathname === '/v1/rewards/rankings') return reply(route, { entries: [] });
      return reply(route, {});
    },
    'local',
    undefined,
    true,
  );
  const indicator = page.getByTestId('reward-ready');
  await expect(indicator).toBeVisible();
  await button(page, 'Rewards & standings').click();
  await expect(page.getByText(/Couldn’t load your coin balance/)).toBeVisible();
  await button(page, /All games/).click();
  await expect(indicator).toHaveCount(0);
  await page.clock.fastForward(5100);
  await expect(indicator).toBeVisible();
  expect(reads).toBe(2);
});

test('the phone dock keeps a draft across a shop visit and wraps large text', async (t) => {
  const feed: HomeFeed = {
    profile,
    games: [game('one', 'Weekend', true)],
    pilot: { matching: false },
    wallet: { balance: 8, giftDay: '2026-12-31', pieces: [] },
  };
  const service = shopService(
    new MemoryShop(),
    { isPlayer: async () => true, members: async () => [] },
    () => Date.UTC(2026, 11, 31),
  );
  await service.award(profile.id, 8, 'earned');
  const page = await browserFixture(t, async (route, url) => {
    if (url.pathname === '/v1/home') return reply(route, feed);
    if (url.pathname === '/v1/shop') {
      expect(route.request().method()).toBe('GET');
      return reply(route, await service.shop(profile.id));
    }
    return reply(route, {});
  });
  const nav = (name: string) => page.getByRole('button', { name, exact: true });
  await nav('Play next').click();
  await nav('a marching band').click();
  await expect(nav('Crown a winner')).toBeInViewport();
  await nav('Shop').click();
  await nav('Sidekicks').click();
  await nav('Miso, 10 coins').click();
  await expect(page.getByText('Earn 2 more coins to unlock.')).toBeInViewport();
  await expect(nav('Claim 3 Laugh Coins')).toBeInViewport();
  await expect(nav('Pipkin, 20 coins')).toBeInViewport({ ratio: 0.95 });
  await page.addStyleTag({
    content: '[dir="auto"] {font-size:23px !important;line-height:1.32 !important}',
  });
  for (const label of ['Play', 'Daily Blank', 'Rewards & standings', 'Shop']) {
    await expect(nav(label)).toBeInViewport();
    const clipped = await nav(label).evaluate(
      (el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1,
    );
    expect(clipped).toBe(false);
  }
  await page.goBack();
  await expect(nav('a marching band')).toHaveAttribute('aria-pressed', 'true');
});

test('earned pins stay on the player’s own Rewards page and off anonymous ballots', async (t) => {
  const target = game('one', 'Weekend', true);
  const service = shopService(new MemoryShop(), {
    isPlayer: async (id) => id === profile.id,
    members: async () => [],
  });
  await service.award(profile.id, 5, 'earned');
  const page = await browserFixture(t, async (route, url) => {
    switch (url.pathname) {
      case '/v1/home':
        return reply(route, { profile, games: [target], pilot: { matching: false } });
      case '/v1/activity/visit':
        return reply(route, {});
      case '/v1/shop':
        return reply(
          route,
          await service.shop(profile.id, route.request().postDataJSON() ?? undefined),
        );
      case '/v1/rewards':
        return reply(route, {
          level: 1,
          xp: 20,
          nextLevelXp: 100,
          streak: { days: 1 },
          challenges: [],
          achievements: [],
        });
      case '/v1/rewards/rankings':
        return reply(route, { entries: [], season: 'This month' });
      default:
        return route.abort();
    }
  });
  await button(page, 'Shop').click();
  for (const name of ['Night owl', 'Double take', 'Sunny side up'])
    await expect(button(page, name)).toBeVisible();
  await button(page, 'Sunny side up').click();
  await button(page, 'Buy for 5 coins').click();
  await button(page, 'Equip badge').click();
  await expect(page.getByText('Sunny side up equipped.')).toBeVisible();
  await button(page, /All games/).click();
  await button(page, 'Rewards & standings').click();
  await expect(page.getByLabel('Equipped badge, Sunny side up')).toBeVisible();
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(320);
  await button(page, /All games/).click();
  await button(page, /Pick a winner/).click();
  await expect(button(page, 'a marching band')).toBeVisible();
  await expect(page.getByText('Sunny side up')).toHaveCount(0);
  await expect(page.getByLabel(/Equipped badge/)).toHaveCount(0);
});

test('diagnostics require consent and omit account data, error text and referrers', async (t) => {
  const sent: unknown[] = [];
  const page = await browserFixture(t, async (route, url) => {
    if (url.pathname === '/v1/home')
      return reply(route, { profile, games: [game('one', 'Weekend', false)] });
    expect(url.pathname).toBe('/v1/diagnostics');
    const req = route.request();
    for (const field of ['authorization', 'cookie', 'referer'])
      expect(req.headers()[field]).toBeUndefined();
    sent.push(req.postDataJSON());
    return reply(route, {});
  });
  await button(page, /Settings/).click();
  if (!process.env.EXPO_PUBLIC_GAME_GA4) {
    await expect(page.getByRole('switch', { name: 'Share web analytics' })).toHaveCount(0);
    await expect(page.locator('iframe[src="/usage.html"]')).toHaveCount(0);
  }
  const opt = page.getByRole('switch', { name: 'Share app diagnostics' });
  await expect(opt).not.toBeChecked();
  const fault = () =>
    window.dispatchEvent(
      new ErrorEvent('error', { message: 'private nickname and invite', filename: location.href }),
    );
  await page.evaluate(fault);
  await opt.click();
  await expect.poll(() => sent.length).toBe(1);
  await page.evaluate(fault);
  await page.evaluate(fault);
  await expect.poll(() => sent.length).toBe(2);
  await opt.click();
  await page.evaluate(() => window.dispatchEvent(new Event('unhandledrejection')));
  await page.reload();
  await button(page, /Settings/).click();
  await expect(opt).not.toBeChecked();
  expect(sent).toEqual([
    { kind: 'started', platform: 'web', build: 0 },
    { kind: 'unhandled', platform: 'web', build: 0 },
  ]);
});

test('restoring motion skips settled entrances but a new sample pick still animates', async (t) => {
  const page = await browserFixture(t, (route) => reply(route, { providers: [] }), '');
  const pick = button(page, 'a tiny lawyer');
  const card = pick.locator('..');
  const sentence = page.getByText(/^My plus-one is/).locator('..');
  await expect(card).toHaveCSS('transform', 'none');

  // Hold frames so we can interrupt a real entrance without racing the animation clock.
  const pending = await page.evaluateHandle(() => {
    const frames = new Set<number>();
    let id = 0;
    window.requestAnimationFrame = () => {
      frames.add(++id);
      return id;
    };
    window.cancelAnimationFrame = (id) => {
      if (id != null) frames.delete(id);
    };
    return frames;
  });
  const count = () => pending.evaluate((frames) => frames.size);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(card).not.toHaveCSS('transform', 'none');
  expect(await count()).toBe(0);

  await pick.click();
  await expect(sentence).toContainText('a tiny lawyer');
  // The sentence enters independently of the selected card's lift.
  expect(await count()).toBeGreaterThan(1);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(sentence).toHaveCSS('transform', 'none');
  await expect.poll(count).toBe(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(sentence).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)');
  expect(await count()).toBe(0);
});

test('confirmed avatar and name saves keep the original Home expiry and allow manual refresh', async (t) => {
  let reads = 0;
  const edits: unknown[] = [];
  const account = { ...profile };
  const page = await browserFixture(
    t,
    async (route, url) => {
      if (url.pathname === '/v1/profile') {
        expect(route.request().method()).toBe('PATCH');
        const change = route.request().postDataJSON();
        edits.push(change);
        Object.assign(account, change);
        return reply(route, { ...account, requests: true });
      }
      if (url.pathname === '/v1/identity') return reply(route, { providers: [] });
      return reply(route, {
        profile: account,
        games: [game('one', `Group ${++reads}`, true)],
        nextCursor: 'next',
      });
    },
    'local',
    undefined,
    true,
  );
  await button(page, /Profile & invites/).click();
  await page.clock.fastForward(9000);
  await button(page, 'Sunny avatar').click();
  await button(page, 'Save avatar').click();
  await expect(page.getByText('Avatar saved!')).toBeVisible();
  await button(page, 'Account & privacy').click();
  await page.getByLabel('Profile name', { exact: true }).fill('Ren');
  await page.getByRole('checkbox', { name: 'I agree to the community rules' }).click();
  await button(page, 'Save profile name').click();
  await expect(page.getByRole('heading', { name: 'Ren' })).toBeVisible();
  expect(edits).toEqual([{ avatar: 'sunny' }, { name: 'Ren' }]);
  await resumeDashboard(page);
  await expect(page.getByText('Avatar saved!')).toBeVisible();
  await expect(button(page, 'Manage Group 1')).toBeVisible();
  expect(reads).toBe(1);
  await page.clock.fastForward(6500);
  await resumeDashboard(page);
  await expect(button(page, 'Manage Group 2')).toBeVisible();
  await button(page, 'Refresh games').click();
  await expect(button(page, 'Manage Group 3')).toBeVisible();
  expect(reads).toBe(3);
});

test('a delayed profile save rechecks page, age, player and stored guest before publishing', async (t) => {
  const homes: (string | null)[] = [];
  let held!: Route;
  const page = await browserFixture(
    t,
    async (route, url) => {
      if (url.pathname === '/v1/profile') {
        held = route;
        return;
      }
      const replacement = route.request().headers().authorization === 'Bearer replacement';
      const cursor = url.searchParams.get('cursor');
      homes.push(cursor);
      return reply(route, {
        profile: replacement ? { id: 'other', name: 'Ren' } : profile,
        games: [game('one', `Group ${homes.length}`, true)],
        nextCursor: cursor ? undefined : 'next',
      });
    },
    'local',
    undefined,
    true,
  );
  await button(page, 'More groups').click();
  await expect(button(page, /Bea · Group 2/)).toBeVisible();
  await button(page, /Profile & invites/).click();
  await button(page, 'Sunny avatar').click();
  for (const reason of ['cursor', 'expired', 'clock rollback', 'wrong player', 'switched']) {
    const last = held;
    await button(page, 'Save avatar').click();
    await expect.poll(() => held !== last).toBe(true);
    await expect(button(page, 'Save avatar')).toBeDisabled();
    if (reason === 'expired' || reason === 'clock rollback') {
      const now = await page.evaluate(() => Date.now());
      await page.clock.setSystemTime(new Date(now + (reason === 'expired' ? 16000 : -60000)));
    }
    if (reason === 'switched')
      await page.evaluate(() => sessionStorage.setItem('fimb.guest.v1', 'replacement'));
    const read = homes.length + 1;
    await reply(held, {
      ...profile,
      avatar: 'sunny',
      id: reason === 'wrong player' ? 'other' : profile.id,
    });
    await expect(button(page, `Manage Group ${read}`)).toBeVisible();
    if (reason === 'switched') {
      await expect(page.getByRole('heading', { name: 'Ren' })).toBeVisible();
      await expect(page.getByText('Your avatar · Sprout')).toBeVisible();
    }
    await expect(page.getByText('Avatar saved!')).toHaveCount(0);
  }
  expect(homes).toEqual([null, 'next', null, null, null, null, null]);
});

test('sample is reversible and offline, avatar stays local until an explicit save', async (t) => {
  const calls: string[] = [];
  let account: { id: string; name: string; avatar?: string } = { ...profile };
  let reject = true;
  const page = await browserFixture(
    t,
    async (route, url) => {
      const req = route.request();
      calls.push(`${req.method()} ${url.pathname}`);
      if (url.pathname === '/v1/identity') {
        expect(req.headers().authorization).toBeUndefined();
        expect(req.postData()).toBeNull();
        return route.abort('internetdisconnected');
      }
      if (url.pathname === '/v1/sessions') {
        expect(req.postDataJSON()).toEqual({ name: 'Ari' });
        return reply(route, { token: 'local' }, 201);
      }
      if (url.pathname === '/v1/profile') {
        expect(req.postDataJSON()).toEqual({ avatar: 'sunny' });
        if (reject) return reply(route, { error: 'Character not supported.' }, 400);
        account.avatar = 'sunny';
        return reply(route, {});
      }
      return reply(route, { profile: account, games: [] });
    },
    '',
  );
  const sample = page.getByText(/^My plus-one is/);
  await button(page, 'a tiny lawyer').click();
  await expect(sample).toContainText('a tiny lawyer');
  await expect(page.getByText('Objection? Tap again to undo.')).toBeVisible();
  await expect(sample.locator('..')).toHaveCSS('transform', 'none');
  await button(page, 'three raccoons').click();
  await expect(sample).toContainText('three raccoons');
  await expect(page.getByText('Too many paws? Tap again to undo.')).toBeVisible();
  await button(page, 'three raccoons').click();
  await expect(sample).toContainText('____');
  await expect(page.getByPlaceholder('Your nickname')).toHaveCount(0);
  await expect(page.getByPlaceholder('One-time recovery code')).toHaveCount(0);
  await expect(button(page, 'Retry sign-in options')).toBeVisible();
  await button(page, /Play with friends/).click();
  await button(page, 'Miso avatar').click();
  await page.getByPlaceholder('Your nickname').fill('Ari');
  await expect(page.getByText(/No hate, bullying/)).toBeVisible();
  await expect(page.getByText(/Group safety to report/)).toBeVisible();
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(320);
  await expect(button(page, /Start a game/)).toBeDisabled();
  await page.getByRole('checkbox', { name: 'I agree to the community rules' }).click();
  await page.getByPlaceholder('Invite code (optional)').fill('invalid');
  await expect(button(page, /Start a game/)).toBeDisabled();
  await page.getByPlaceholder('Invite code (optional)').fill('');
  // Guest setup works independently of provider availability.
  await expect(button(page, 'Retry sign-in options')).toHaveCount(0);
  expect(calls).toEqual(['GET /v1/identity']);
  await button(page, /Start a game/).click();
  await expect(page.getByText('No groups yet')).toBeVisible();
  await page.reload();
  await button(page, /Profile & invites/).click();
  await expect(page.getByText('Your avatar · Miso')).toBeVisible();
  await button(page, 'Sunny avatar').click();
  expect(calls).toEqual(['GET /v1/identity', 'POST /v1/sessions', 'GET /v1/home', 'GET /v1/home']);
  await button(page, 'Save avatar').click();
  await expect(page.getByRole('alert')).toHaveText('Character not supported.');
  await expect(page.getByText('Your avatar · Sunny')).toBeVisible();
  reject = false;
  await button(page, 'Save avatar').click();
  await expect(page.getByText('Avatar saved!')).toBeVisible();
  await expect(button(page, 'Save avatar')).toBeDisabled();
  // A saved profile beats a stale fallback and a new account inherits neither.
  await page.evaluate(() => sessionStorage.setItem('fimb.avatar.v1.player', 'miso'));
  await page.reload();
  await expect(page.getByText('Your avatar · Sunny')).toBeVisible();
  account = { id: 'two', name: 'Bea', avatar: 'unknown' };
  await button(page, 'Refresh games').click();
  await button(page, /Bea Profile/).click();
  await expect(page.getByText('Your avatar · Sprout')).toBeVisible();
  expect(calls.filter((c) => c.startsWith('PATCH'))).toHaveLength(2);
});

test('inbox zoom preserves focus and columns follow the usable width', async (t) => {
  const feed: HomeFeed = {
    profile,
    games: [game('one', 'Book club', true)],
    pilot: { matching: false },
    wallet: { balance: 8, pieces: [] },
  };
  const calls: string[] = [];
  const page = await browserFixture(t, async (route, url) => {
    calls.push(url.pathname);
    return reply(route, url.pathname === '/v1/home' ? feed : {});
  });
  const refresh = button(page, 'Refresh games');
  const logo = page.getByRole('heading', { name: /fill in my blank/i });
  const columns = async () => {
    const hand = await button(page, /Bea · Book club/).boundingBox();
    const group = await button(page, /Book club 3 players/).boundingBox();
    return hand && group && hand.x + hand.width < group.x;
  };
  await refresh.focus();
  await expect(logo).toHaveCSS('font-size', '13px');
  await page.setViewportSize({ width: 397, height: 740 });
  await expect(logo).toHaveCSS('font-size', '18px');
  await page.setViewportSize({ width: 650, height: 740 });
  await expect.poll(columns).toBe(true);

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
  await expect.poll(() => page.evaluate(() => visualViewport?.scale)).toBe(2);
  await page.setViewportSize({ width: 650, height: 480 });
  await expect(logo).toHaveCSS('font-size', '23px');
  await expect.poll(columns).toBe(true);
  await expect(refresh).toBeFocused();
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { right: 1 } });
  await expect.poll(columns).toBe(false);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { right: 0 } });
  await expect.poll(columns).toBe(true);
  await page.setViewportSize({ width: 649, height: 740 });
  await expect.poll(columns).toBe(false);
  await page.setViewportSize({ width: 650, height: 740 });
  await expect.poll(columns).toBe(true);
  await expect(refresh).toBeFocused();
  expect(calls).toEqual(['/v1/home', '/v1/activity/visit']);
});

test('one-handed navigation preserves drafts and never submits, even across matching seat ids', async (t) => {
  const a = game('one', 'Book club', true);
  const b = game('two', 'Weekend', false);
  const calls: string[] = [];
  const page = await browserFixture(t, async (route, url) => {
    calls.push(url.pathname);
    return reply(route, { profile, games: [a, b] });
  });
  await expect(page.getByText('1 of 2 replies in')).toBeVisible();
  await expect(button(page, 'Play next')).toBeInViewport();
  await button(page, 'Play next').click();
  await button(page, 'a marching band').click();
  // Resize a live hand without navigating away, reloading it or submitting it.
  const back = button(page, 'All games');
  const pick = button(page, 'a marching band');
  const title = page.getByRole('heading', { name: 'Pick a winner' });
  for (const [width, height] of [
    [466, 678],
    [951, 669],
    [669, 951],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(pick).toHaveAttribute('aria-pressed', 'true');
    await expect(back).toHaveCount(1);
    const box = await back.boundingBox();
    expect(box && box.width >= 44 && box.width <= 60 && box.height >= 44).toBe(true);
    await expect
      .poll(async () => {
        const left = await title.boundingBox();
        const right = await pick.boundingBox();
        return left && right && left.x + left.width < right.x;
      })
      .toBe(width >= 660);
    const crown = await button(page, 'Crown a winner').boundingBox();
    expect(crown && crown.width >= 48 && crown.width < 240 && crown.height >= 48).toBe(true);
    expect(await page.evaluate(() => document.body.scrollWidth)).toBe(width);
  }
  await button(page, /Next turn/).click();
  await expect(page.getByText(/Book club · ★/)).toBeVisible();
  await button(page, card).click();
  await button(page, /Next turn/).click();
  await expect(page.getByText(/Weekend · ★/)).toBeVisible();
  await expect(button(page, card)).toHaveAttribute('aria-pressed', 'false');
  await button(page, /Next turn/).click();
  await expect(button(page, 'a marching band')).toHaveAttribute('aria-pressed', 'true');
  await button(page, /All games/).click();
  await page.setViewportSize({ width: 1100, height: 820 });
  await expect
    .poll(async () => {
      const hand = await button(page, /Bea · Book club/).boundingBox();
      const group = await button(page, /Book club 3 players/).boundingBox();
      return hand && group && hand.x + hand.width < group.x;
    })
    .toBe(true);
  expect(calls).toEqual(['/v1/home']);
});

test('a short group can create an invite and a failed device save is visible', async (t) => {
  const target = game('one', 'Book club', false);
  target.inbox.invite = '';
  target.inbox.seats = [
    { id: 'me', owner: 'Ari', mine: true, turn: { kind: 'choose', prompts: [] } },
  ];
  const page = await browserFixture(t, async (route, url) => {
    if (url.pathname === '/v1/groups/one/invite') {
      target.inbox.invite = 'new-private-invite';
      return reply(route, {});
    }
    return reply(route, { profile, games: [target] });
  });
  await expect(page.getByText(/needs two more players/)).toBeVisible();
  await button(page, /Invite friends/).click();
  await button(page, 'Create invite').click();
  await expect(page.getByText(/new-private-invite/)).toBeVisible();
  await button(page, /All games/).click();
  await expect(page.getByText(/new-private-invite/)).toHaveCount(0);
  await button(page, /Profile & invites/).click();
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('fimb.avatar.')) throw new Error('blocked');
      set.call(this, key, value);
    };
  });
  await button(page, 'Pipkin avatar').click();
  await expect(page.getByText(/Couldn’t save your avatar/)).toBeVisible();
  await expect(page.getByText('Your avatar · Pipkin')).toBeVisible();
});

test('a practice verdict offers a deliberate path into profile setup after reload', async (t) => {
  const app = api(new Memory());
  const page = await browserFixture(
    t,
    async (route) => {
      const req = route.request();
      const response = await app.request(req.url(), {
        method: req.method(),
        headers: req.headers(),
        body: req.postData() ?? undefined,
      });
      await route.fulfill({
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: await response.text(),
      });
    },
    '',
  );
  await button(page, /Practice with/).click();
  const cta = button(page, /Start a group with friends/);
  await expect(cta).toHaveCount(0);
  await page.locator('[aria-pressed]').first().click();
  await button(page, 'Post my blank').click();
  await page.locator('[aria-pressed]').first().click();
  await button(page, 'Crown a winner').click();
  await expect(cta).toBeVisible();
  await page.reload();
  await cta.click();
  await expect(page.getByPlaceholder('Your nickname')).toBeFocused();
  await expect(page.getByPlaceholder('Your nickname')).toBeInViewport();
  expect(await page.evaluate(() => sessionStorage.getItem('fimb.practice.v1'))).toBeNull();
});

test('a busy inbox opens more turns without another request', async (t) => {
  const games = Array.from({ length: 5 }, (_, i) => game(String(i), 'Club ' + i, false));
  let calls = 0;
  const page = await browserFixture(t, async (route, url) => {
    expect(url.pathname).toBe('/v1/home');
    calls++;
    return reply(route, { profile, games });
  });
  await expect(button(page, /Show all 4 turns/)).toBeVisible();
  await expect(button(page, /Bea · Club 4/)).toHaveCount(0);
  await button(page, /Show all 4 turns/).click();
  await expect(button(page, /Bea · Club 4/)).toBeVisible();
  await button(page, /Show fewer turns/).click();
  await expect(button(page, /Bea · Club 4/)).toHaveCount(0);
  expect(calls).toBe(1);
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(320);
});

test('changed home checks update row art and open the current round in the right circle', async (t) => {
  const a = game('one', 'Book club', false);
  const b = game('two', 'Weekend', false);
  const seat = b.inbox.seats[1];
  seat.last = { winner: 'Cal', prompt, card: 'rain', look: { companion: 'miso' } };
  const moves: [string, Move][] = [];
  const page = await browserFixture(
    t,
    async (route, url) => {
      if (url.pathname === '/v1/home') return reply(route, { profile, games: [a, b] });
      moves.push([url.pathname, route.request().postDataJSON()]);
      seat.turn = { kind: 'sent', card: 'confetti' };
      return reply(route, b.inbox);
    },
    'local',
    undefined,
    true,
  );
  const hand = button(page, /Bea · Weekend/);
  const win = button(page, /Cal won · Weekend/);
  await expect(hand.locator('img')).toHaveCount(1);
  await expect(win.getByLabel('miso')).toHaveCount(1);
  await hand.click();
  await button(page, card).click();
  await page.goBack();
  await expect(hand).toBeVisible();

  // Same labels, different art. An explicit empty look suppresses the default face.
  seat.look = {};
  seat.last.look = { companion: 'sunny', frame: 'eclipse' };
  await page.clock.fastForward(5100);
  await expect(win.getByLabel('sunny')).toHaveCount(1);
  await expect(win.getByLabel('Midnight sun')).toHaveCount(1);
  await expect(hand.locator('img')).toHaveCount(0);
  seat.owner = 'Bee';
  seat.look = { companion: 'pipkin' };
  seat.last.look = { companion: 'sunny', frame: 'sundae' };
  await page.clock.fastForward(10100);
  const renamed = button(page, /Bee · Weekend/);
  await expect(renamed.getByLabel('pipkin')).toHaveCount(1);
  await expect(win.getByLabel('Cherry on top')).toHaveCount(1);
  await win.click();
  await expect(button(page, card)).toHaveAttribute('aria-pressed', 'true');
  await page.goBack();
  await expect(renamed).toBeVisible();

  const old = await renamed.evaluateHandle((node) => node);
  seat.id = 'fresh';
  seat.prompt = 'The secret ingredient is ____.';
  seat.last = { winner: 'Ari', prompt, card };
  seat.turn = { kind: 'answer', cards: ['snow', 'confetti', 'clouds', 'kites'] };
  await page.clock.fastForward(5100);
  await expect(renamed).toContainText('secret ingredient');
  await old.evaluate((node) => node.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await button(page, /Ari won · Weekend/).click();
  await expect(button(page, 'snow')).toHaveAttribute('aria-pressed', 'false');
  await button(page, 'confetti').click();
  await button(page, 'Send my card').click();
  await expect(page.getByText(/Waiting on the judge/)).toBeVisible();
  expect(moves).toEqual([['/v1/games/two/moves', { kind: 'play', seat: 'fresh', index: 1 }]]);
});

test('private game shares and copies just the invite code without its host', async (t) => {
  const group = game('one', 'Book club', false);
  const code = '9188c2ba-79ae-4cf2-8a45-d0dede59f035';
  group.inbox.invite = code;
  const page = await browserFixture(
    t,
    (route) => reply(route, { profile, games: [group] }),
    'local',
    'https://pilot.example.org:1234',
  );
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      async value(data: ShareData) {
        document.body.dataset.shared = JSON.stringify(data);
      },
    });
  });
  await button(page, /Profile & invites/).click();
  await button(page, /^Manage Book club/).click();
  await button(page, 'Share invite code').click();
  await expect(page.locator('body')).toHaveAttribute('data-shared', JSON.stringify({ text: code }));
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'share', { value: undefined });
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(value: string) {
          document.body.dataset.copied = value;
        },
      },
    });
  });
  await button(page, /All games/).click();
  await button(page, /Profile & invites/).click();
  await button(page, /^Manage Book club/).click();
  await button(page, 'Copy invite code').click();
  await expect(page.locator('body')).toHaveAttribute('data-copied', code);
});

test('a judge can wait for the fourth hand or close with three anonymous replies', async (t) => {
  const table = game('one', 'Weekend', false);
  table.inbox.seats[0].turn = { kind: 'collect', count: 3, total: 4, canJudge: true };
  const feed: HomeFeed = { profile, games: [table] };
  const moves: Move[] = [];
  const page = await browserFixture(t, async (route, url) => {
    if (url.pathname === '/v1/home') return reply(route, feed);
    moves.push(route.request().postDataJSON() as Move);
    table.inbox.seats[0].turn = {
      kind: 'judge',
      answers: ['a marching band', 'unlimited soup', 'a peacock'].map((card, i) => ({
        card,
        id: String(i),
      })),
    };
    return reply(route, table.inbox);
  });
  await button(page, /Judge 3 replies/).click();
  await expect(page.getByText('3 of 4 replies in')).toBeVisible();
  await expect(button(page, 'a peacock')).toHaveCount(0);
  expect(moves).toEqual([]);
  await button(page, 'Judge now').click();
  await expect(page.getByText('3 anonymous replies')).toBeVisible();
  expect(moves).toEqual([{ kind: 'openBallot', seat: 'mine' }]);
});

test('a crown shortcut counts only actionable ballots, skips the current table and has no side effects', async (t) => {
  const table = game('one', 'Weekend', true);
  const early = game('two', 'Book club', false);
  const draft = game('three', 'Writing', false);
  draft.inbox.seats[0].turn = { kind: 'choose', prompts: ['A ____', 'B ____', 'C ____'] };
  const feed: HomeFeed = { profile, games: [table, early, draft] };
  const page = await browserFixture(t, async (route, url) => {
    expect(url.pathname).toBe('/v1/home');
    return reply(route, feed);
  });
  await expect(page.getByText('READY TO JUDGE')).toBeVisible();
  await button(page, /Pick a winner/).click();
  await expect(button(page, /ready to judge/i)).toHaveCount(0);
  await button(page, 'All games').click();
  early.inbox.seats[0].turn = { kind: 'collect', count: 3, total: 4, canJudge: true };
  await button(page, 'Refresh games').click();
  await button(page, /Show all .* turns/).click();
  await button(page, /Bea · Weekend/).click();
  await button(page, '2 blanks ready to judge').click();
  await expect(button(page, 'a marching band')).toBeVisible();
  await button(page, '1 blank ready to judge').click();
  await expect(button(page, 'Judge now')).toBeVisible();
  await expect(page.getByText('READY TO JUDGE')).toBeVisible();
  await expect(button(page, 'a marching band')).toHaveCount(0);
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(320);
});

test('join by code requires an invite and cannot accidentally host', async (t) => {
  const page = await browserFixture(
    t,
    async (route, url) => {
      expect(url.pathname).toBe('/v1/identity');
      return reply(route, { providers: [] });
    },
    '',
  );
  await button(page, 'Join with code').click();
  await page.getByPlaceholder('Your nickname').fill('Ari');
  await expect(page.getByText(/No hate, bullying/)).toBeVisible();
  await expect(page.getByText(/Group safety to report/)).toBeVisible();
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(320);
  await expect(button(page, /Join friends/)).toBeDisabled();
  const rules = page.getByRole('checkbox', { name: 'I agree to the community rules' });
  await rules.press('Space');
  await expect(rules).toBeChecked();
  await expect(button(page, /Join friends/)).toBeDisabled();
  await page.getByPlaceholder('Invite code or link').fill('00000000-0000-4000-8000-000000000000');
  await expect(button(page, /Join friends/)).toBeEnabled();
  await rules.click();
  await expect(button(page, /Join friends/)).toBeDisabled();
  await button(page, 'Back').click();
  await button(page, /Host a game/).click();
  await expect(page.getByPlaceholder('Invite code (optional)')).toHaveValue('');
});

test('a guest can save a seat after a confirmed play or continue without connecting', async (t) => {
  const table = game('one', 'Weekend', false);
  const feed: HomeFeed = { profile, games: [table], pilot: { matching: false } };
  const page = await browserFixture(t, async (route, url) => {
    if (url.pathname === '/v1/identity') return reply(route, { providers: ['email'] });
    if (url.pathname === '/v1/activity/visit') return reply(route, {});
    if (url.pathname === '/v1/home') return reply(route, feed);
    expect(url.pathname).toBe('/v1/games/one/moves');
    table.inbox.seats[1].turn = { kind: 'sent', card };
    return reply(route, table.inbox);
  });
  await button(page, /Play a card/).click();
  await button(page, card).click();
  await expect(button(page, 'Save your seat')).toHaveCount(0);
  await button(page, 'Send my card').click();
  await button(page, 'Save your seat').click();
  await expect(button(page, 'Connect with email')).toBeVisible();
  await button(page, 'Not now').click();
  await expect(button(page, 'Save your seat')).toHaveCount(0);
  await expect(page.getByText(/Waiting on the judge/)).toBeVisible();
});

for (const status of [200, 204])
  test(`a held automatic ${status} lets another game send before the old feed arrives`, async (t) => {
    const games = [
      game('one', 'Evening', false),
      game('two', 'Weekend', false),
      game('three', 'Other', false),
    ];
    const sent = structuredClone(games[1].inbox);
    sent.seats[1].turn = { kind: 'sent', card };
    let held!: Route;
    let reads = 0;
    const writes: string[] = [];
    const page = await browserFixture(
      t,
      async (route, url) => {
        if (url.pathname === '/v1/home') {
          if (++reads === 2) {
            held = route;
            return;
          }
          return reply(route, { profile, games });
        }
        writes.push(url.pathname);
        return reply(route, sent);
      },
      'local',
      undefined,
      true,
    );
    await expect(button(page, 'Play next')).toBeEnabled();
    await page.clock.fastForward(5100);
    await expect.poll(() => reads).toBe(2);
    await button(page, 'Play next').click();
    await button(page, 'Next turn').click();
    await button(page, card).click();
    await expect(button(page, card)).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Send my card').click();
    await expect(page.getByText(/Waiting on the judge/)).toBeVisible();
    expect(held.request().headers()['x-home-digest']).toBeTruthy();
    if (status === 204) await unchanged(held);
    else await reply(held, { profile, games });
    await button(page, 'All games').click();
    await expect(button(page, /Bea · Weekend/)).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(writes).toEqual(['/v1/games/two/moves']);
    expect(reads).toBe(2);
  });

for (const status of [401, 204])
  test(`manual refresh supersedes a held ${status} and restores only the new account`, async (t) => {
    let held!: Route;
    const tokens: string[] = [];
    const page = await browserFixture(
      t,
      async (route, url) => {
        expect(url.pathname).toBe('/v1/home');
        tokens.push(route.request().headers().authorization);
        if (tokens.length === 2) {
          held = route;
          return;
        }
        if (tokens.length === 3)
          return reply(route, {
            profile: { id: 'second', name: 'Bea' },
            games: [game('two', 'Weekend', false)],
          });
        return reply(route, {
          profile,
          games: [
            game('one', 'Evening', false),
            game('three', 'Older', false),
            game('four', 'Earlier', false),
          ],
        });
      },
      'local',
      undefined,
      true,
    );
    await expect(button(page, /Bea · Evening/)).toBeVisible();
    await page.clock.fastForward(5100);
    await expect.poll(() => tokens.length).toBe(2);
    await page.evaluate(() => sessionStorage.setItem('fimb.guest.v1', 'replacement'));
    await button(page, 'Refresh games').click();
    await expect(button(page, /Bea · Weekend/)).toBeVisible();
    expect(held.request().headers()['x-home-digest']).toBeTruthy();
    if (status === 204) await unchanged(held);
    else await reply(held, {}, 401);
    await button(page, 'Play next').click();
    await expect(page.getByText(/Weekend · ★/)).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(await page.evaluate(() => sessionStorage.getItem('fimb.guest.v1'))).toBe('replacement');
    expect(tokens).toEqual(['Bearer local', 'Bearer local', 'Bearer replacement']);
  });

const resumeDashboard = (page: Page) =>
  page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

for (const stale of [false, true]) {
  test(`Daily moves reuse ${stale ? 'a refreshed' : 'a fresh'} dashboard without counting a visit`, async (t) => {
    const round = { id: 'today', prompt, closesAt: Date.now() + 86400000 };
    const cards = [
      { id: 'a', text: 'rain' },
      { id: 'b', text: 'confetti' },
    ];
    const entered = { ...round, turn: { kind: 'vote', card, cards } };
    const voted = { ...round, turn: { kind: 'voted', card } };
    const shop = shopService(new MemoryShop(), {
      isPlayer: async () => true,
      members: async () => [],
    });
    await shop.award(profile.id, 4, 'settled');
    const moves: string[] = [];
    let visits = 0;
    let reads = 0;
    let loads = 0;
    const page = await browserFixture(
      t,
      async (route, url) => {
        if (url.pathname === '/v1/activity/visit') {
          visits++;
          return reply(route, {});
        }
        if (url.pathname === '/v1/shop') return reply(route, await shop.shop(profile.id));
        if (url.pathname === '/v1/home') {
          reads++;
          return reply(route, {
            profile,
            games: [],
            pilot: { matching: false },
            wallet: { balance: (reads - 1) * 2, pieces: [] },
            rewardsReady: reads > 1,
          });
        }
        if (url.pathname === '/v1/daily') {
          loads++;
          const today = [
            { ...round, turn: { kind: 'enter', cards: [{ id: 'c', text: card }] } },
            entered,
            voted,
          ][moves.length];
          return reply(route, { today });
        }
        expect(url.pathname).toBe('/v1/daily/moves');
        const { kind } = route.request().postDataJSON();
        moves.push(kind);
        return reply(route, kind === 'enter' ? entered : voted);
      },
      'local',
      undefined,
      true,
    );
    await button(page, 'Daily Blank').click();
    await button(page, card).click();
    // Age the feed past the visit interval without evicting it from memory.
    if (stale)
      await page.clock.setSystemTime(new Date((await page.evaluate(() => Date.now())) + 900001));
    await button(page, 'Lock in my pick').click();
    if (stale) {
      await expect(button(page, /^2 Laugh Coins/)).toBeVisible();
      await button(page, 'Shop').click();
      await expect(button(page, /4 Laugh Coins.*How to earn/)).toBeVisible();
      await button(page, 'Back to daily blank').click();
      await expect(button(page, /^4 Laugh Coins/)).toBeVisible();
    }
    await button(page, 'rain').click();
    await button(page, 'Vote for this one').click();
    await expect(page.getByText(/Vote’s in!/)).toBeVisible();
    await expect(button(page, /^Play$/)).toBeEnabled();
    await expect(button(page, stale ? /^4 Laugh Coins/ : /^0 Laugh Coins/)).toBeVisible();
    expect([reads, loads, visits]).toEqual(stale ? [2, 2, 1] : [1, 1, 1]);
    await page.clock.fastForward(16000);
    await resumeDashboard(page);
    await expect(page.getByTestId('reward-ready')).toBeVisible();
    await expect(button(page, stale ? /^4 Laugh Coins/ : /^2 Laugh Coins/)).toBeVisible();
    await expect.poll(() => [reads, loads, visits]).toEqual(stale ? [3, 3, 2] : [2, 2, 1]);
    expect(moves).toEqual(['enter', 'vote']);
  });
}

test('repeated sends keep other games moving without making old hands fresh', async (t) => {
  const games = ['Watch', 'Club A', 'Club B', 'Club C'].map((title, i) =>
    game(String(i), title, false),
  );
  const held: { route: Route; feed: HomeFeed }[] = [];
  let pending!: Route;
  let reads = 0;
  const writes: string[] = [];
  const page = await browserFixture(
    t,
    async (route, url) => {
      if (url.pathname === '/v1/home') {
        games[0].inbox.seats[0].turn = { kind: 'collect', count: ++reads, total: 6 };
        const feed = structuredClone({ profile, games });
        if (reads === 1 || reads === 5) return reply(route, feed);
        held.push({ route, feed });
        return;
      }
      writes.push(url.pathname);
      const { inbox } = games[writes.length];
      inbox.seats[1].turn = { kind: 'sent', card };
      if (writes.length === 2) {
        pending = route;
        return;
      }
      return reply(route, inbox);
    },
    'local',
    undefined,
    true,
  );
  await expect(page.getByText('1 of 6 replies in')).toBeVisible();
  for (let i = 1; i <= 3; i++) {
    await page.clock.fastForward(5100);
    await expect.poll(() => held.length).toBe(i);
    await button(page, `Bea · ${games[i].title}`).click();
    await button(page, card).click();
    await button(page, 'Send my card').click();
    // Exercise both response orders. The second move stays pending through the GET.
    if (i === 2) {
      await expect.poll(() => writes.length).toBe(i);
      await expect(button(page, /Sending/)).toBeDisabled();
    } else await expect(page.getByText(/Waiting on the judge/)).toBeVisible();
    const { route, feed } = held[i - 1];
    await reply(route, feed);
    await button(page, 'All games').click();
    await expect(page.getByText(`${i + 1} of 6 replies in`)).toBeVisible();
    if (i === 2) {
      await expect(button(page, 'Refresh games')).toBeDisabled();
      await reply(pending, games[i].inbox);
      await expect(button(page, 'Refresh games')).toBeEnabled();
    }
    await expect(button(page, /Bea · Club/)).toHaveCount(3 - i);
  }
  expect(reads).toBe(4);
  // Only the initial snapshot covered every game. Resume must revalidate it after 15s.
  await resumeDashboard(page);
  await expect(page.getByText('5 of 6 replies in')).toBeVisible();
  expect(reads).toBe(5);
  expect(writes).toEqual(['/v1/games/1/moves', '/v1/games/2/moves', '/v1/games/3/moves']);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

async function setOffline(page: Page, offline: boolean) {
  await page.context().setOffline(offline);
  await page.waitForFunction((value) => navigator.onLine === !value, offline);
}

test('a visible offline check recovers a judging turn without refreshing or replaying a request', async (t) => {
  let reads = 0;
  let held!: Route;
  const page = await browserFixture(
    t,
    async (route, url) => {
      expect([route.request().method(), url.pathname]).toEqual(['GET', '/v1/home']);
      if (++reads === 2) return route.abort('internetdisconnected');
      if (reads === 3) {
        held = route;
        return;
      }
      return reply(route, { profile, games: [game('one', 'Evening', false)] });
    },
    'local',
    undefined,
    true,
  );
  await expect(button(page, 'Play next')).toBeEnabled();
  await setOffline(page, true);
  await setOffline(page, false);
  await setOffline(page, true);
  await page.clock.fastForward(5100);
  await expect(page.getByRole('alert')).toContainText('Can’t reach the game');
  expect(reads).toBe(2);
  await setOffline(page, false);
  await expect.poll(() => reads).toBe(3);
  await setOffline(page, true);
  await setOffline(page, false);
  await expect(button(page, 'Play next')).toBeEnabled();
  await reply(held, { profile, games: [game('one', 'Evening', true)] });
  await expect(button(page, /Pick a winner/)).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.clock.fastForward(60000);
  expect(reads).toBe(3);
});

test('a reconnect to waiting games spends the next check and cannot renew an exhausted schedule', async (t) => {
  let reads = 0;
  const page = await browserFixture(
    t,
    async (route, url) => {
      expect(url.pathname).toBe('/v1/home');
      reads++;
      if (reads === 2 || reads === 4) return route.abort('internetdisconnected');
      return reply(route, {
        profile,
        games: [game('one', reads === 1 ? 'Evening' : 'Restored', false)],
      });
    },
    'local',
    undefined,
    true,
  );
  await expect(button(page, 'Play next')).toBeEnabled();
  await setOffline(page, true);
  await page.clock.fastForward(5100);
  const warning = page.getByRole('alert');
  await expect(warning).toContainText('Can’t reach the game');
  await page.clock.fastForward(60000);
  expect(reads).toBe(2);
  await setOffline(page, false);
  await expect(button(page, /Bea · Restored/)).toBeVisible();
  await expect(warning).toHaveCount(0);
  expect(reads).toBe(3);
  await setOffline(page, true);
  await page.clock.fastForward(5100);
  await expect(warning).toContainText('Can’t reach the game');
  await setOffline(page, false);
  await page.clock.fastForward(60000);
  await expect(warning).toBeVisible();
  expect(reads).toBe(4);
  await button(page, 'Refresh games').click();
  await expect(warning).toHaveCount(0);
  await page.clock.fastForward(60000);
  expect(reads).toBe(5);
});

test('a hidden reconnect waits for the existing foreground restore', async (t) => {
  let reads = 0;
  const page = await browserFixture(
    t,
    async (route, url) => {
      expect(url.pathname).toBe('/v1/home');
      if (++reads === 2) return route.abort('internetdisconnected');
      return reply(route, { profile, games: [game('one', 'Evening', reads > 2)] });
    },
    'local',
    undefined,
    true,
  );
  await expect(button(page, 'Play next')).toBeEnabled();
  await setOffline(page, true);
  await page.clock.fastForward(5100);
  await expect(page.getByRole('alert')).toContainText('Can’t reach the game');
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await setOffline(page, false);
  await page.clock.fastForward(60000);
  await expect(page.getByRole('alert')).toBeVisible();
  expect(reads).toBe(2);
  await page.evaluate(() => Reflect.deleteProperty(document, 'visibilityState'));
  await resumeDashboard(page);
  await expect(button(page, /Pick a winner/)).toBeVisible();
  expect(reads).toBe(3);
});

test('a successful resume clears a dropped check and restarts the schedule until expiry', async (t) => {
  let reads = 0;
  const page = await browserFixture(
    t,
    async (route, url) => {
      if (url.pathname === '/v1/identity') return reply(route, { providers: [] });
      expect(url.pathname).toBe('/v1/home');
      reads++;
      if (reads === 2) return route.abort('internetdisconnected');
      if (reads === 4) return reply(route, {}, 401);
      return reply(route, {
        profile,
        games: [game('one', reads === 1 ? 'Evening' : 'Restored', false)],
      });
    },
    'local',
    undefined,
    true,
  );
  await expect(button(page, 'Play next')).toBeEnabled();
  await page.clock.fastForward(5100);
  await expect(page.getByRole('alert')).toContainText('Can’t reach the game');
  await expect(button(page, 'Play next')).toBeEnabled();
  await page.clock.fastForward(35000);
  expect(reads).toBe(2);
  await expect(page.getByRole('alert')).toContainText('Can’t reach the game');
  await resumeDashboard(page);
  await expect(button(page, /Bea · Restored/)).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(reads).toBe(3);
  await page.clock.fastForward(5100);
  await expect(button(page, /Play with friends/)).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('fimb.guest.v1'))).toBeNull();
  expect(reads).toBe(4);
});

test('resuming cannot replace an unconfirmed play warning or replay the move', async (t) => {
  let reads = 0;
  let writes = 0;
  const page = await browserFixture(
    t,
    async (route, url) => {
      if (url.pathname === '/v1/games/one/moves') {
        writes++;
        return route.abort('internetdisconnected');
      }
      expect(url.pathname).toBe('/v1/home');
      if (++reads === 2) return route.abort('internetdisconnected');
      return reply(route, {
        profile,
        games: [game('one', reads === 1 ? 'Evening' : 'Restored', false)],
      });
    },
    'local',
    undefined,
    true,
  );
  await button(page, 'Play next').click();
  await button(page, card).click();
  await button(page, 'Send my card').click();
  const warning = page.getByRole('alert');
  await expect(warning).toContainText('refresh before trying again');
  await page.clock.fastForward(16000);
  const dropped = page.waitForEvent('requestfailed', (request) => request.url().endsWith('/home'));
  await resumeDashboard(page);
  await dropped;
  await expect(warning).toContainText('refresh before trying again');
  await resumeDashboard(page);
  await expect(page.getByText(/Restored · ★/)).toBeVisible();
  await expect(warning).toContainText('refresh before trying again');
  expect(reads).toBe(3);
  expect(writes).toBe(1);
});

test('waiting on multiple blanks shares one bounded refresh schedule', async (t) => {
  const games = [game('one', 'Evening', false), game('two', 'Weekend', false)];
  let reads = 0;
  const page = await browserFixture(
    t,
    async (route, url) => {
      expect(url.pathname).toBe('/v1/home');
      reads++;
      if (reads === 2)
        games[0].inbox.seats[0].turn = { kind: 'collect', count: 3, total: 4, canJudge: true };
      await reply(route, { profile, games });
    },
    'local',
    undefined,
    true,
  );
  await expect(page.getByText('1 of 2 replies in')).toHaveCount(2);
  expect(reads).toBe(1);
  await page.clock.fastForward(5100);
  await expect(page.getByText('READY TO JUDGE')).toBeVisible();
  await page.clock.fastForward(10000);
  await expect.poll(() => reads).toBe(3);
  await expect(button(page, 'Refresh games')).toBeEnabled();
  await page.clock.fastForward(20000);
  await expect.poll(() => reads).toBe(4);
  await expect(button(page, 'Refresh games')).toBeEnabled();
  await page.clock.fastForward(300000);
  await button(page, 'Refresh games').click();
  await expect.poll(() => reads).toBe(5);
});

test('linked photo is cropped locally, reversible, absent from ballots and removed on sign out', async (t) => {
  const feed: HomeFeed = {
    profile: { ...profile, avatar: 'sprout' },
    pilot: { matching: false },
    games: [game('one', 'Book club', true)],
  };
  const page = await browserFixture(t, async (route, url) => {
    if (url.pathname === '/v1/home') return reply(route, feed);
    if (url.pathname === '/v1/identity') return reply(route, { providers: [] });
    return reply(route, {});
  });
  const stored = () => page.evaluate(() => sessionStorage.getItem('fimb.portrait.v1'));
  const open = () => button(page, /Profile & invites/).click();
  await open();
  await expect(button(page, 'Choose photo')).toHaveCount(0);
  feed.profile.provider = 'email';
  await page.reload();
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.getByText('Photo · This device only · Current tab')).toBeVisible();
  const jpg = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Expected a canvas');
    ctx.fillStyle = 'blue';
    ctx.fillRect(0, 0, 200, 200);
    ctx.fillStyle = 'red';
    ctx.fillRect(200, 0, 200, 200);
    return canvas.toDataURL('image/jpeg').split(',')[1];
  });
  const pixels = Buffer.from(jpg, 'base64');
  const marker = Buffer.from('private-comment');
  const file = Buffer.concat([
    pixels.subarray(0, 2),
    Buffer.from([255, 254, 0, marker.length + 2]),
    marker,
    pixels.subarray(2),
  ]);
  const requests: string[] = [];
  // Chrome can defer the profile crown until the crop controls scroll into view.
  // Allow only the exact static image shipped in this export, without query or body.
  const crown = readdirSync('apps/game/dist/assets/assets').find((file) =>
    /^crown\.[a-f0-9]+\.png$/.test(file),
  );
  page.on('request', (request) => {
    if (
      crown &&
      request.method() === 'GET' &&
      request.resourceType() === 'image' &&
      request.url() === 'https://game.fillinmyblank.com/assets/assets/' + crown &&
      request.postData() === null
    )
      return;
    requests.push(request.url() + (request.postData() ?? ''));
  });
  async function choose(buffer = file) {
    const chooser = page.waitForEvent('filechooser');
    await button(page, /Choose photo|Change photo/).click();
    await (await chooser).setFiles({ name: 'private-file.jpg', mimeType: 'image/jpeg', buffer });
  }
  await choose(Buffer.from('not a photo'));
  await expect(page.getByText(/Couldn’t crop/)).toBeVisible();
  await choose();
  const crop = page.getByLabel('Photo crop preview');
  await expect(crop).toBeVisible();
  expect(await stored()).toBeNull();
  for (const width of [320, 800]) {
    await page.setViewportSize({ width, height: 740 });
    for (const label of ['Move crop left', 'Zoom in', 'Use photo', 'Cancel crop']) {
      const target = button(page, label);
      const bounds = await target.boundingBox();
      expect(bounds?.height).toBeGreaterThanOrEqual(48);
      expect(bounds?.width).toBeGreaterThanOrEqual(48);
      expect(bounds?.width).toBeLessThan(220);
    }
    expect(await page.evaluate(() => document.body.scrollWidth)).toBe(width);
  }
  await page.setViewportSize({ width: 320, height: 740 });
  const initial = await crop.locator('img').getAttribute('src');
  if (!initial) throw new Error('Expected a crop preview');
  await button(page, 'Zoom in').click();
  await button(page, 'Move crop left').click();
  await expect(crop.locator('img')).not.toHaveAttribute('src', initial);
  await button(page, 'Use photo').click();
  const saved = JSON.parse((await stored()) ?? 'null');
  expect(Object.keys(saved).sort()).toEqual(['owner', 'photo']);
  expect(saved.owner).toBe(profile.id);
  expect(saved.photo).toMatch(/^data:image\/jpeg;base64,/);
  expect(Buffer.from(saved.photo.split(',')[1], 'base64').includes(marker)).toBe(false);
  const image = page.locator('img[src^="data:image/jpeg"]');
  await expect(image).toHaveJSProperty('naturalWidth', 192);
  await expect(image).toHaveJSProperty('naturalHeight', 192);
  await choose();
  await button(page, 'Cancel crop').click();
  expect(JSON.parse((await stored()) ?? 'null')).toEqual(saved);
  await button(page, 'Remove photo').click();
  expect(await stored()).toBeNull();
  await expect(image).toHaveCount(0);
  await choose();
  await button(page, 'Use photo').click();
  expect(requests.filter((request) => !request.includes('/v1/activity/'))).toEqual([]);
  await page.goto('https://game.fillinmyblank.com/');
  await expect(button(page, /Profile & invites/).locator('img')).toHaveJSProperty(
    'naturalWidth',
    192,
  );
  await button(page, 'Play next').click();
  await expect(button(page, 'Crown a winner')).toBeVisible();
  await expect(image).toHaveCount(0);
  await button(page, 'All games').click();
  await open();
  await button(page, 'Account & privacy').click();
  await button(page, 'Sign out').click();
  await button(page, 'Confirm sign out').click();
  await expect.poll(stored).toBeNull();
  expect(requests.join(' ')).not.toMatch(/private-file|private-comment|data:image|\/9j\//);
});

test('web crops keep the rotated photo framing and release every bitmap on cancel', async (t) => {
  const feed: HomeFeed = {
    profile: { ...profile, provider: 'email' },
    pilot: { matching: false },
    games: [],
  };
  const page = await browserFixture(t, async (route, url) =>
    reply(route, url.pathname === '/v1/home' ? feed : { providers: [] }),
  );
  await button(page, /Profile & invites/).click();
  const jpg = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 3601;
    canvas.height = 1800;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Expected a canvas');
    ctx.fillStyle = 'blue';
    ctx.fillRect(0, 0, 1800, 1800);
    ctx.fillStyle = 'red';
    ctx.fillRect(1800, 0, 1801, 1800);
    return canvas.toDataURL('image/jpeg').split(',')[1];
  });
  const pixels = Buffer.from(jpg, 'base64');
  // EXIF orientation 6 turns the blue left half into the top half.
  const buffer = Buffer.concat([
    pixels.subarray(0, 2),
    Buffer.from('ffe1002245786966000049492a0008000000010012010300010000000600000000000000', 'hex'),
    pixels.subarray(2),
  ]);
  const crop = page.getByLabel('Photo crop preview').locator('img');
  const colors = () =>
    crop.evaluate(async (img: HTMLImageElement) => {
      await img.decode();
      const ctx = document.createElement('canvas').getContext('2d');
      if (!ctx) throw new Error('Expected a canvas');
      ctx.drawImage(img, 0, 0, 2, 2);
      return [0, 1].map((y) => {
        const [red, , blue] = ctx.getImageData(0, y, 1, 1).data;
        return red > blue ? 'red' : 'blue';
      });
    });
  const native = await page.evaluateHandle(() => ({ createImageBitmap, ImageDecoder }));
  for (const mode of ['resize', 'ignore', 'reject', 'unsupported']) {
    const resources = await page.evaluateHandle(
      ({ native, mode }) => {
        const images: ImageBitmap[] = [];
        const frames: VideoFrame[] = [];
        window.createImageBitmap = new Proxy(native.createImageBitmap, {
          async apply(target, receiver, args) {
            const image = await Reflect.apply(target, receiver, args);
            images.push(image);
            return image;
          },
        });
        if (mode === 'unsupported') Reflect.deleteProperty(window, 'ImageDecoder');
        else
          window.ImageDecoder = class extends native.ImageDecoder {
            constructor(options: ImageDecoderInit) {
              if (mode === 'ignore') {
                delete options.desiredWidth;
                delete options.desiredHeight;
              }
              super(options);
            }
            async decode() {
              if (mode === 'reject') throw new Error('Resize failed');
              const result = await super.decode();
              frames.push(result.image);
              return result;
            }
          };
        return { images, frames };
      },
      { native, mode },
    );
    const chooser = page.waitForEvent('filechooser');
    await button(page, 'Choose photo').click();
    await (await chooser).setFiles({ name: 'rotated.jpg', mimeType: 'image/jpeg', buffer });
    await expect(crop).toBeVisible();
    const live = () =>
      resources.evaluate(({ images }) =>
        images.filter((b) => b.width).map((b) => [b.width, b.height]),
      );
    expect(
      await resources.evaluate(({ frames }) => frames.map((frame) => frame.displayWidth)),
    ).toEqual(mode === 'resize' || mode === 'ignore' ? [0] : []);
    expect(await live()).toEqual(mode === 'resize' ? [[675, 1351]] : [[1800, 3601]]);
    expect(await colors()).toEqual(['blue', 'red']);
    const zoom = button(page, 'Zoom in');
    for (let i = 0; i < 4; i++) await zoom.click();
    await expect(zoom).toBeDisabled();
    await button(page, 'Move crop up').click();
    await expect.poll(colors).toEqual(['blue', 'blue']);
    await button(page, 'Cancel crop').click();
    expect(await live()).toEqual([]);
  }
});

test('portrait cache rejects a different owner or external URL and clears on verified deletion', async (t) => {
  const feed: HomeFeed = {
    profile: { ...profile, provider: 'email' },
    pilot: { matching: false },
    games: [],
  };
  const page = await browserFixture(t, async (route, url) => {
    if (url.pathname === '/v1/home') return reply(route, feed);
    if (url.pathname === '/v1/identity/start')
      return reply(route, { state: 'stub', verifier: 'stub' });
    if (url.pathname === '/v1/identity/finish') {
      expect(route.request().postDataJSON().confirm).toBe('DELETE');
      return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*' } });
    }
    return reply(route, {});
  });
  const stored = () => page.evaluate(() => sessionStorage.getItem('fimb.portrait.v1'));
  const url = 'https://example.invalid/never-load.jpg';
  let fetched = false;
  page.on('request', (r) => {
    if (r.url() === url) fetched = true;
  });
  await expect(button(page, /Profile & invites/)).toBeVisible();
  const photo = await page.evaluate(() => document.createElement('canvas').toDataURL('image/jpeg'));
  for (const record of [
    { owner: 'someone else', photo },
    { owner: profile.id, photo: url },
    { owner: profile.id, photo },
  ]) {
    await page.evaluate(
      (data) => sessionStorage.setItem('fimb.portrait.v1', JSON.stringify(data)),
      record,
    );
    await page.goto('https://game.fillinmyblank.com/');
    await button(page, /Profile & invites/).click();
    if (record.photo !== photo || record.owner !== profile.id) {
      await expect(button(page, 'Choose photo')).toBeVisible();
      expect(await stored()).toBeNull();
    }
  }
  expect(fetched).toBe(false);
  await expect(button(page, 'Remove photo')).toBeVisible();
  await button(page, 'Account & privacy').click();
  await button(page, 'Delete account').click();
  await page.getByLabel('Type DELETE to confirm').fill('DELETE');
  await page.getByLabel('Email address').fill('test@example.invalid');
  await button(page, 'Send code').click();
  await page.getByLabel('Email verification code').fill('12345678');
  await button(page, 'Delete account').click();
  await expect(page.getByText('Account permanently deleted.')).toBeVisible();
  expect(await stored()).toBeNull();
});

test('game links, back, forward and reload preserve the destination without exposing a seat', async (t) => {
  const table = game('private-circle', 'Private table', true);
  const page = await browserFixture(t, async (route, url) => {
    expect(route.request().method()).toBe('GET');
    if (url.pathname === '/v1/identity') return reply(route, { providers: [] });
    return reply(route, { profile, games: [table] });
  });
  const root = 'https://game.fillinmyblank.com';
  await button(page, 'Play next').click();
  await expect(page).toHaveURL(root + '/turn');
  await button(page, 'a marching band').click();
  await button(page, 'Group safety').click();
  await expect(page).toHaveURL(root + '/profile');
  await expect(button(page, 'Back to game')).toBeVisible();
  await page.goBack();
  await expect(button(page, 'a marching band')).toHaveAttribute('aria-pressed', 'true');
  await page.goForward();
  await button(page, 'Back to game').click();
  await expect(page).toHaveURL(root + '/turn');
  await expect(page.getByTestId('page-transition')).toHaveCSS('transform', 'none');
  await button(page, 'Next turn').click();
  await expect(button(page, card)).toBeVisible();
  expect(await page.evaluate(() => history.state)).toEqual({ fimb: 1, from: '/' });
  await page.goBack();
  await expect(page).toHaveURL(root + '/');
  await page.goForward();
  await expect(button(page, card)).toBeVisible();
  await page.reload();
  await expect(button(page, 'a marching band')).toBeVisible();
  await expect(page).toHaveTitle('Game · Fill in my Blank');
  await page.goto(root + '/profile');
  await expect(button(page, 'Save avatar')).toBeVisible();
  await button(page, 'All games').click();
  await expect(page).toHaveURL(root + '/');
  await page.goto(root + '/play');
  await expect(button(page, 'Play next')).toBeVisible();
  await expect(page).toHaveURL(root + '/');
});

test('feedback is deliberate, anonymous and only confirmed after a successful write', async (t) => {
  const sent: unknown[] = [];
  const page = await browserFixture(t, async (route, url) => {
    if (url.pathname === '/v1/home')
      return reply(route, { profile, games: [game('one', 'Weekend', false)] });
    expect(url.pathname + url.search).toBe('/v1/feedback');
    const req = route.request();
    for (const field of ['authorization', 'cookie', 'referer'])
      expect(req.headers()[field]).toBeUndefined();
    sent.push(req.postDataJSON());
    return route.fulfill({
      status: sent.length === 1 ? 503 : 204,
      headers: { 'Access-Control-Allow-Origin': '*' },
    });
  });
  await button(page, /Settings/).click();
  await button(page, 'Give feedback').click();
  await expect(button(page, 'Send rating')).toBeDisabled();
  await button(page, 'Cancel').click();
  await button(page, 'Give feedback').click();
  await button(page, /^Cards$/).click();
  await expect(button(page, 'Send rating')).toBeDisabled();
  await button(page, '4 of 5, Good').click();
  expect(sent).toEqual([]);
  await expect(page.getByText('4 of 5 · Good')).toBeVisible();
  if (process.env.RATING_SCREEN) await page.screenshot({ path: process.env.RATING_SCREEN });
  await button(page, 'Send rating').click();
  await expect(page.getByText(/Couldn’t confirm/)).toBeVisible();
  await page.addStyleTag({
    content: '[dir="auto"] {font-size: 22px !important; line-height: 1.4 !important;}',
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.setViewportSize({ width: 1024, height: 850 });
  if (process.env.RATING_SCREEN)
    await page.screenshot({ path: `${process.env.RATING_SCREEN}.wide.png` });
  await button(page, 'Send rating').click();
  await expect(page.getByText('Thanks for your feedback!')).toBeVisible();
  const expected = { topic: 'cards', score: 4, platform: 'web' };
  expect(sent).toEqual([expected, expected]);
});
