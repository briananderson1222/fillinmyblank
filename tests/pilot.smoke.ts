import { destination } from '../apps/game/src/home/routes.ts';
import { test, type TestContext } from 'node:test';
import { chromium, expect, type Page } from '@playwright/test';
import { resolve, sep } from 'node:path';
import type { HomeFeed, MatchingView, Session } from '@fimb/contracts';
import { randomBytes } from 'node:crypto';
import { api } from '../apps/api/src/http.ts';
import { postgres } from '../apps/api/src/postgres.ts';
import { finish } from '../apps/api/src/identity/store.ts';
import { identityRouter } from '../apps/api/src/identity/index.ts';
import { pilot } from '../apps/api/src/pilot.ts';
import { productionMatches } from '../apps/api/src/matching/production.ts';
import { pilotDatabase } from './pilot-fixture.ts';

async function pilotBrowser(t: TestContext, getApp: () => ReturnType<typeof pilot>) {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const context = await browser.newContext({
    viewport: { width: 320, height: 740 },
    reducedMotion: 'reduce',
  });
  context.setDefaultTimeout(6500);
  const dir = resolve('apps/game/dist');
  const errors: string[] = [];
  context.on('weberror', () => errors.push('page error'));
  t.after(() => expect(errors).toEqual([]));
  await context.route('**/*', async (route) => {
    const r = route.request();
    const url = new URL(r.url());
    if (url.origin === 'https://api.fillinmyblank.com') {
      const response = await getApp().request(r.url(), {
        method: r.method(),
        headers: r.headers(),
        body: r.postData() ?? undefined,
      });
      return route.fulfill({
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: await response.text(),
      });
    }
    const path = resolve(
      dir,
      url.pathname === '/join' || destination(url.pathname) ? 'index.html' : url.pathname.slice(1),
    );
    if (url.origin !== 'https://game.fillinmyblank.com' || !path.startsWith(dir + sep))
      return route.abort();
    return route.fulfill({ path });
  });
  const button = (p: Page, name: string | RegExp) =>
    p.getByRole('button', { name, exact: typeof name === 'string' });
  return { context, button };
}

test(
  'Home deals or resumes one bot hand, a direct link never deals and a ballot takes priority',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const pool = await pilotDatabase(t);
    const app = pilot(pool, { MATCHING_PLAYERS: 'guests', MATCHING_QUEUE: 'bots' });
    const { context, button } = await pilotBrowser(t, () => app);
    const page = await context.newPage();
    let starts = 0;
    page.on('request', (r) => {
      if (r.url().endsWith('/v1/matching') && r.postData()?.includes('startBots')) starts++;
    });
    await page.goto('https://game.fillinmyblank.com/');
    await button(page, /Play with friends/).click();
    await page.getByPlaceholder('Your nickname').fill('Hazel');
    await page.getByRole('checkbox', { name: 'I agree to the community rules' }).click();
    await button(page, /Start a game/).click();
    const play = button(page, 'Play now with bots →');
    await expect(play).toBeInViewport();
    await play.click();
    const cards = page.locator('[aria-pressed]');
    await expect(cards).toHaveCount(4);
    const hand = await cards.allTextContents();
    await page.reload();
    await expect(button(page, 'Resume bot table')).toBeVisible();
    expect(starts).toBe(1);
    await page.goBack();
    await play.click();
    await expect(cards).toHaveCount(4);
    expect(await cards.allTextContents()).toEqual(hand);
    await page.getByRole('tab', { name: /You,/ }).click();
    await cards.first().click();
    await button(page, 'Post my blank').click();
    await expect(button(page, 'Crown a winner')).toBeVisible();
    await page.goBack();
    await play.click();
    await expect(button(page, 'Crown a winner')).toBeVisible();
    expect(starts).toBe(3);
  },
);

test(
  'guest bot tables support both roles, resume and rematch on a narrow reduced-motion screen',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const pool = await pilotDatabase(t);
    const app = pilot(pool, { MATCHING_PLAYERS: 'guests', MATCHING_QUEUE: 'bots' });
    const { context, button } = await pilotBrowser(t, () => app);
    const page = await context.newPage();
    await page.goto('https://game.fillinmyblank.com/');
    await page.getByRole('button', { name: /Play with friends/ }).click();
    await page.getByPlaceholder('Your nickname').fill('Spruce');
    await page.getByRole('checkbox', { name: 'I agree to the community rules' }).click();
    await button(page, /Start a game/).click();
    await button(page, 'Play with bots').click();
    await button(page, 'Play with 4 bots').click();
    await expect(page.getByText(/4 bots · Unranked/)).toBeVisible();
    const cards = page.locator('[aria-pressed]');
    await cards.first().click();
    await button(page, 'Post my blank').click();
    await expect(cards).toHaveCount(4);
    await cards.last().click();
    await button(page, 'Crown a winner').click();
    await expect(cards).toHaveCount(3);
    await page.getByRole('tab', { name: /Pip · BOT/ }).click();
    await expect(cards).toHaveCount(4);
    await cards.first().click();
    await button(page, 'Send my card').click();
    await expect(page.getByText(/wins · 2 rounds/)).toBeVisible();
    await page.reload();
    await expect(page).toHaveURL(/\/play$/);
    await expect(button(page, 'Create party')).toHaveCount(0);
    await button(page, 'Resume bot table').click();
    await button(page, 'Rematch bots').click();
    await button(page, 'Deal rematch').click();
    await expect(button(page, 'End bot table')).toBeVisible();
    await expect(page.getByText(/wins · 2 rounds/)).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.body.scrollWidth)).toBe(320);
    await button(page, 'End bot table').click();
    await expect(button(page, 'Play with 4 bots')).toBeVisible();
    await expect(button(page, 'Join (humans only)')).toHaveCount(0);
  },
);

test(
  'linked quick play starts people-only on every opt-in and keeps safety separate from answers',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const pool = await pilotDatabase(t);
    let app = pilot(pool, { MATCHING_PLAYERS: 'consenting', MATCHING_QUEUE: 'enabled' });
    const { context, button } = await pilotBrowser(t, () => app);
    async function player() {
      const session = await finish(
        pool,
        {
          provider: 'email',
          platform: 'web',
          intent: 'signIn',
          player: null,
          bearer: null,
          sealed: null,
          nonce: 'synthetic',
          expires: String(Date.now() + 60000),
        },
        crypto.randomUUID(),
        Date.now,
        { createIfMissing: true },
      );
      if (!session) throw new Error('Missing test session');
      return session.token;
    }
    const page = await context.newPage();
    await page.addInitScript(
      (token) => sessionStorage.setItem('fimb.guest.v1', token),
      await player(),
    );
    await page.goto('https://game.fillinmyblank.com/');
    const click = (label: string) => button(page, label).click();
    await click('Quick play & parties');
    await expect(page.getByText(/No invites or chat/)).toBeVisible();
    const headings = await page.getByRole('heading').allTextContents();
    expect(headings.indexOf('Quick play')).toBeGreaterThanOrEqual(0);
    expect(headings.indexOf('Bot table')).toBeGreaterThan(headings.indexOf('Quick play'));
    const fill = page.getByRole('switch', { name: 'Allow bot fill' });
    await expect(fill).not.toBeChecked();
    await fill.click();
    await click('Join (bots OK)');
    await click('Leave quick play');
    await expect(fill).not.toBeChecked();
    await click('Join (humans only)');
    await click('Pick a blank');
    await page.locator('[aria-pressed]').first().click();
    await click('Post my blank');
    await expect(page.getByText(/waiting for a match/i)).toBeVisible();
    await click('Lobby');
    await expect(page.getByText(/separate, unranked table/)).toBeVisible();
    await click('Play bots while waiting');
    await expect(page.getByRole('tab', { name: /Pip · BOT/ })).toBeVisible();
    await expect(page.getByText(/4 bots · Unranked/)).toBeVisible();
    await click('Check quick play');
    await expect(page.getByText(/waiting for a match/i)).toBeVisible();
    await click('Resume bots while waiting');
    await expect(page.getByRole('tab', { name: /Pip · BOT/ })).toBeVisible();
    const players = [await player(), await player()];
    async function match(token: string, command?: object) {
      const result = await app.request('/v1/matching', {
        method: command ? 'POST' : 'GET',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: command && JSON.stringify(command),
      });
      expect(result.status).toBe(200);
      return (await result.json()) as MatchingView;
    }
    for (const token of players) await match(token, { kind: 'optIn', botFill: false });
    await click('Check quick play');
    await expect(page.getByText(/3 human players/)).toBeVisible();
    for (const token of players) {
      const game = (await match(token)).games.find((g) => g.inbox.seats[0].turn.kind === 'answer');
      if (!game) throw new Error('Expected a private hand');
      await match(token, {
        kind: 'move',
        circleId: game.circleId,
        move: { kind: 'play', seat: game.inbox.seats[0].id, index: 0 },
      });
    }
    await click('Refresh match');
    await page.locator('[aria-pressed]').first().click();
    await click('Crown a winner');
    await expect(button(page, 'Rematch this group')).toBeVisible();
    await click('Lobby');
    await expect(page.getByText(/You 0 · Player [23] 1/)).toBeVisible();
    await click('Favorite Player 2');
    await expect(button(page, 'Unfavorite Player 2')).toBeVisible();
    await expect(page.getByText(/People only/)).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.body.scrollWidth)).toBe(320);
    await click('Rematch this group');
    await expect(button(page, 'Rematch on · Use regular queue')).toBeVisible();
    app = pilot(pool, { MATCHING_PLAYERS: 'consenting', MATCHING_QUEUE: 'paused' });
    await click('Refresh match');
    await expect(page.getByText(/isn’t available for a rematch/)).toBeVisible();
    await expect(button(page, 'Post my blank')).toHaveCount(0);
    app = pilot(pool, { MATCHING_PLAYERS: 'consenting', MATCHING_QUEUE: 'enabled' });
    await click('Refresh match');
    await page.locator('[aria-pressed]').first().click();
    const post = page.waitForRequest(
      (r) => r.url().endsWith('/v1/matching') && r.method() === 'POST',
    );
    await click('Post my blank');
    expect((await post).postDataJSON().kind).toBe('rematch');
    await expect(page.getByText(/3 human players/)).toBeVisible();
    await click('Player 2');
    await click('Report unsafe behavior');
    await expect(page.getByText('Report saved.')).toBeVisible();
    await click('Player 2');
    await click('Block Player 2');
    await expect(page.getByText('Player blocked.')).toBeVisible();
    await click('Lobby');
    await click('Leave quick play');
    await expect(button(page, 'Join (humans only)')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.body.scrollWidth)).toBe(320);
  },
);

for (const refresh of ['manual refresh', 'foreground resume']) {
  test(
    `a blocked player cannot send a cached hand after saving a profile and ${refresh} drops the group`,
    { skip: !process.env.TEST_DATABASE_URL },
    async (t) => {
      const app = pilot(await pilotDatabase(t));
      const { context, button } = await pilotBrowser(t, () => app);
      async function request<T>(path: string, token: string, body?: object): Promise<T> {
        const response = await app.request(`/v1/${path}`, {
          method: body ? 'POST' : 'GET',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
        expect(response.ok).toBe(true);
        return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
      }
      const owner = await request<Session>('sessions', '', { name: 'Ari', title: 'Weekend' });
      const [group] = (await request<HomeFeed>('home', owner.token)).games;
      const { invite, seats } = group.inbox;
      const guest = await request<Session>('sessions', '', { name: 'Bea', invite });
      await request('sessions', '', { name: 'Cal', invite });
      const moves = `games/${group.circleId}/moves`;
      await request(moves, owner.token, { kind: 'post', seat: seats[0].id, index: 0 });
      const page = await context.newPage();
      await page.addInitScript(
        (token) => sessionStorage.setItem('fimb.guest.v1', token),
        guest.token,
      );
      const calls: string[] = [];
      page.on('request', (r) => {
        const path = new URL(r.url()).pathname;
        if (r.method() !== 'OPTIONS' && ['/v1/home', '/v1/profile', `/v1/${moves}`].includes(path))
          calls.push(path);
      });
      await page.goto('https://game.fillinmyblank.com/');
      await button(page, /Profile & invites/).click();
      const [current] = (await request<HomeFeed>('home', owner.token)).games;
      await request(`groups/${group.circleId}/safety`, owner.token, {
        action: 'block',
        seat: current.inbox.seats[1].id,
      });
      await button(page, 'Sunny avatar').click();
      await button(page, 'Save avatar').click();
      await expect(page.getByText('Avatar saved!')).toBeVisible();
      await expect(button(page, 'Manage Weekend')).toBeVisible();
      await button(page, 'All games').click();
      await button(page, /Ari · Weekend/).click();
      const cards = page.locator('[aria-pressed]');
      await expect(cards).toHaveCount(4);
      await cards.first().click();
      const denied = page.waitForResponse(
        (r) => r.request().method() === 'POST' && r.url().endsWith(moves),
      );
      await button(page, 'Send my card').click();
      expect((await denied).status()).toBe(404);
      await expect(page.getByRole('alert')).toContainText('Refresh games');
      expect(calls).toEqual(['/v1/home', '/v1/profile', `/v1/${moves}`]);
      if (refresh === 'manual refresh') await button(page, 'Refresh games').click();
      else await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await expect(page.getByText(/This round wrapped up/)).toBeVisible();
      await button(page, 'All games').click();
      await expect(page.getByText('No groups yet')).toBeVisible();
      expect(calls).toEqual(['/v1/home', '/v1/profile', `/v1/${moves}`, '/v1/home']);
    },
  );
}

test(
  'Expo private pilot with independent guests, invitations, recovery, rewards and gated games',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const pool = await pilotDatabase(t);
    let app = pilot(pool);
    const { context, button } = await pilotBrowser(t, () => app);
    const open = async () => {
      const p = await context.newPage();
      await p.goto('https://game.fillinmyblank.com/');
      return p;
    };
    async function start(name: string) {
      const p = await open();
      await p.getByRole('button', { name: /Play with friends/ }).click();
      await p.getByPlaceholder('Your nickname').fill(name);
      await p.getByRole('checkbox', { name: 'I agree to the community rules' }).click();
      await button(p, /Start a game/).click();
      await expect(button(p, /Profile & invites/)).toBeVisible();
      return p;
    }
    const guest = await start('Sky');
    const peer = await start('Blue');
    const back = async (p: Page) => button(p, /All games/).click();
    await button(peer, 'Friends & requests').click();
    await button(peer, 'Create friend code').click();
    const codeText = peer.getByText(/^[A-F0-9]{4}(-[A-F0-9]{4}){4}$/);
    const previous = await codeText.innerText();
    await button(peer, 'Replace friend code').click();
    await expect(codeText).not.toHaveText(previous);
    const friendCode = await codeText.innerText();
    await button(guest, 'Friends & requests').click();
    await guest.getByPlaceholder('Friend code').fill(previous);
    await button(guest, 'Send request').click();
    await expect(guest.getByRole('alert')).toContainText('double-check the code');
    await guest.getByPlaceholder('Friend code').fill(friendCode);
    await button(guest, 'Send request').click();
    await expect(guest.getByText('Friend request sent.', { exact: true })).toBeVisible();
    await expect(guest.getByText('Request sent', { exact: true })).toBeVisible();
    await button(peer, 'Refresh friends').click();
    await button(peer, 'Report player').click();
    await button(peer, 'Spam').click();
    await expect(peer.getByText('Report sent for private review.')).toBeVisible();
    await button(peer, 'Accept').click();
    await expect(button(peer, 'Remove friend')).toBeVisible();
    await button(peer, 'Play together').click();
    await expect(
      peer.getByRole('checkbox', { name: 'I agree to the community rules' }),
    ).toHaveCount(0);
    await button(peer, 'Create & invite 1').click();
    await expect(peer.getByText('Rematch is ready!')).toBeVisible();
    await button(guest, 'Refresh friends').click();
    await expect(guest.getByText('You’re invited to Rematch')).toBeVisible();
    await button(guest, 'Join as Sky').click();
    await expect(guest.getByText(/You’re in Rematch/)).toBeVisible();
    await expect(guest.getByText('You’re invited to Rematch')).toHaveCount(0);
    await button(peer, 'Block').click();
    await button(peer, 'Confirm block').click();
    await expect(button(peer, 'Unblock')).toBeVisible();
    await button(peer, 'Unblock').click();
    await expect(peer.getByText(/No friends here yet/)).toBeVisible();
    await back(guest);
    await button(guest, /Profile & invites/).click();
    await button(guest, 'Account & privacy').click();
    await guest.getByLabel('Profile name').fill('Cloud');
    await expect(
      guest.getByRole('checkbox', { name: 'I agree to the community rules' }),
    ).toHaveCount(0);
    await button(guest, 'Save profile name').click();
    await expect(guest.getByText('Cloud', { exact: true })).toBeVisible();
    // A rename can reuse Home. Refresh to pick up the other player's block
    // before managing the one remaining group, regardless of page order.
    await button(guest, 'Refresh games').click();
    await expect(button(guest, 'Manage Rematch')).toHaveCount(0);
    await expect(button(guest, /^Manage /)).toHaveCount(1);
    await button(guest, /^Manage /).click();
    await button(guest, 'Revoke invite').click();
    await button(guest, 'Create invite').click();
    await expect(button(guest, 'Replace invite')).toBeVisible();
    await button(guest, 'New group').click();
    await guest.getByPlaceholder('Group name').fill('Weekend');
    await expect(
      guest.getByRole('checkbox', { name: 'I agree to the community rules' }),
    ).toHaveCount(0);
    await button(guest, 'Create private group').click();
    await expect(button(guest, /Weekend 1 players?/)).toBeVisible();
    await guest.reload();
    await button(guest, /Profile & invites/).click();
    await expect(button(guest, /^Manage /)).toHaveCount(2);
    await button(guest, 'Account & privacy').click();
    await button(guest, 'Create recovery code').click();
    const code = await guest.getByText(/^[a-f0-9-]{72}$/).innerText();
    const restored = await open();
    await expect(button(restored, 'Recover guest profile')).toHaveCount(0);
    await button(restored, 'Settings').click();
    await button(restored, 'Recover guest profile').click();
    await restored.getByPlaceholder('One-time recovery code').fill(code);
    await button(restored, 'Recover profile').click();
    await expect(button(restored, /Cloud Profile/)).toBeVisible();
    await button(guest, 'Refresh games').click();
    await expect(guest.getByRole('button', { name: /Play with friends/ })).toBeVisible();
    await button(restored, /Profile & invites/).click();
    await button(restored, /^Manage /)
      .first()
      .click();
    await button(restored, 'Leave group').first().click();
    await button(restored, 'Confirm leave').click();
    await expect(button(restored, /Profile & invites/)).toBeVisible();
    await button(restored, /Profile & invites/).click();
    await expect(button(restored, /^Manage /)).toHaveCount(1);
    await back(restored);
    await expect(button(restored, 'Quick play & parties')).toHaveCount(0);
    const token = await restored.evaluate(() => sessionStorage.getItem('fimb.guest.v1'));
    const auth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const feed = (await (await app.request('/v1/home', { headers: auth })).json()) as HomeFeed;
    const [group] = feed.games;
    const friends = await Promise.all(
      ['North', 'South'].map(async (name) => {
        const response = await app.request('/v1/sessions', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name, invite: group.inbox.invite }),
        });
        return ((await response.json()) as Session).token;
      }),
    );
    // All responses come from independently authenticated fixture players.
    async function move(bearer: string, body: unknown) {
      const r = await app.request(`/v1/games/${group.circleId}/moves`, {
        method: 'POST',
        headers: { ...auth, authorization: `Bearer ${bearer}` },
        body: JSON.stringify(body),
      });
      expect(r.status).toBe(200);
    }
    if (!token) throw new Error('Session missing');
    const seat = group.inbox.seats[0].id;
    await move(token, { kind: 'post', seat, index: 0 });
    for (const friend of friends) await move(friend, { kind: 'play', seat, index: 0 });
    await button(restored, 'Refresh games').click();
    await button(restored, /Pick a winner/).click();
    await restored.locator('[aria-pressed]').first().click();
    await button(restored, 'Crown a winner').click();
    await button(restored, 'Show sidekick & frame here').click();
    await button(restored, 'Hide sidekick & frame here').click();
    await expect(button(restored, 'Show sidekick & frame here')).toBeEnabled();
    await button(restored, 'See winning moments').click();
    await button(restored, /React hilarious/)
      .first()
      .click();
    await button(restored, /Save moment/).click();
    await expect(button(restored, /★ Saved/)).toBeVisible();
    await button(restored, 'Preview share card').click();
    await expect(
      restored.getByText(
        /The image leaves out names and group details. You choose where to share it/,
      ),
    ).toBeVisible();
    await expect(restored.locator('img[src^="blob:"]')).toBeVisible();
    await expect(button(restored, 'Include winning line')).toHaveCount(0);
    const [download] = await Promise.all([
      restored.waitForEvent('download'),
      button(restored, 'Download PNG').click(),
    ]);
    expect(download.suggestedFilename()).toBe('fill-in-my-blank.png');
    await button(restored, 'Close preview').click();
    await button(restored, 'Allow line sharing').click();
    await expect(button(restored, 'Stop sharing lines')).toBeEnabled();
    await button(restored, 'Stop sharing lines').click();
    await expect(button(restored, 'Allow line sharing')).toBeEnabled();
    await button(restored, 'Back to game').click();
    await expect(restored).toHaveURL(/\/turn$/);
    await back(restored);
    await button(restored, 'Daily Blank').click();
    await restored.locator('[aria-pressed]').first().click();
    await button(restored, 'Lock in my pick').click();
    await expect(restored.getByText(/You’re in!/)).toBeVisible();
    await button(restored, /All games/).click();
    await button(restored, 'Rewards & standings').click();
    await expect(restored.getByText('Level 1')).toBeVisible();
    await expect(restored.getByText(/Unlocked The Decider · Hot Off the Press/)).toBeVisible();
    await expect(restored.getByTestId('reward-ready')).toHaveCount(1);
    await button(restored, 'Nice!').click();
    await expect(restored.getByTestId('reward-ready')).toHaveCount(0);
    await expect(button(restored, 'Nice!')).toHaveCount(0);
    await button(restored, 'Stats').click();
    await expect(restored.getByText('Recent form')).toBeVisible();
    await button(restored, 'Ribbons').click();
    await button(restored, /Wear The Decider/).click();
    await expect(restored.getByText('Wearing The Decider')).toBeVisible();
    await expect(restored.getByText('Most Unhinged')).toBeVisible();
    await expect.poll(() => restored.evaluate(() => document.body.scrollWidth)).toBe(320);
    await button(restored, 'Ranks').click();
    await expect(restored.getByText(/You · 15 points/)).toBeVisible();
    await button(restored, 'Weekly cup').click();
    await expect(restored.getByText(/Week of .*Friends top 20/)).toBeVisible();
    await button(restored, 'Global top 20 (anonymous)').click();
    await expect(restored.getByText(/· Season/)).toBeVisible();
    await back(restored);
    await button(restored, 'Rewards & standings').click();
    await expect(restored.getByText('Wearing The Decider')).toBeVisible();
    await expect(button(restored, 'Nice!')).toHaveCount(0);
    await back(restored);
    await button(restored, 'Shop').click();
    await expect(button(restored, /Mint condition/)).toBeVisible();
    for (const category of ['Sidekicks', 'Card backs', 'Pins']) {
      await button(restored, category).click();
      await expect(button(restored, /^Claim /)).toHaveCount(1);
      await expect(restored.getByTestId('gift-ready')).toHaveCount(1);
    }
    await button(restored, /^Claim [1-3] Laugh Coin/).click();
    await expect(restored.getByTestId('gift-ready')).toHaveCount(0);
    await expect(restored.getByText(/added · Next gift at/)).toHaveCount(1);
    await button(restored, 'Sidekicks').click();
    await button(restored, /Sprout, 5 coins/).click();
    await expect(restored.getByText(/added · Next gift at/)).toHaveCount(1);
    await expect(restored.getByText(/Preview · Sprout/)).toBeVisible();
    await expect(restored.getByText(/A sidekick sits beside/)).toBeVisible();
    await button(restored, /How to earn/).click();
    await button(restored, 'My goals').click();
    await button(restored, 'Visit shop').click();
    await expect(restored.getByText(/Already claimed · Next gift at/)).toHaveCount(1);
    await expect(button(restored, /^Claim /)).toHaveCount(0);
    await button(restored, 'Back to rewards').click();
    await expect(restored).toHaveURL(/\/rewards$/);
    await restored.goBack();
    await expect(restored).toHaveURL(/\/shop$/);
    await back(restored);
    await button(restored, 'Activity & reminders').click();
    await expect(restored.getByText('You picked a winner')).toBeVisible();
    await button(restored, 'Notification settings').click();
    await restored.getByRole('switch', { name: 'Nudge me after 2 hours' }).click();
    await button(restored, 'Save settings').click();
    await expect(restored.getByText('Settings saved.')).toBeVisible();
    await back(restored);
    app = pilot(pool, { MATCHING_PLAYERS: feed.profile.id, MATCHING_QUEUE: 'available' });
    await button(restored, 'Refresh games').click();
    await button(restored, 'Quick play & parties').click();
    await button(restored, 'Join (humans only)').click();
    await button(restored, 'Pick a blank').click();
    await restored.locator('[aria-pressed]').first().click();
    await button(restored, 'Post my blank').click();
    await expect(restored.getByText(/waiting for a match/i)).toBeVisible();
    await button(restored, /Lobby/).click();
    await button(restored, 'Create party').click();
    await expect(restored.getByText(/^Party code /)).toBeVisible();
    await expect.poll(() => restored.evaluate(() => document.body.scrollWidth)).toBe(320);
  },
);

test(
  'web privacy link, one-time recovery and confirmed account deletion',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const pool = await pilotDatabase(t);
    const app = pilot(pool);
    const { context, button } = await pilotBrowser(t, () => app);
    const page = await context.newPage();
    await page.goto('https://game.fillinmyblank.com/');
    await page.getByRole('button', { name: /Play with friends/ }).click();
    await page.getByPlaceholder('Your nickname').fill('Spruce');
    await page.getByRole('checkbox', { name: 'I agree to the community rules' }).click();
    await button(page, /Start a game/).click();
    await button(page, /Profile & invites/).click();
    await button(page, 'Account & privacy').click();
    await button(page, 'Delete account').click();
    await expect(button(page, 'Permanently delete account')).toBeDisabled();
    await button(page, 'Keep my account').click();
    await button(page, 'Account & privacy').click();
    await button(page, 'Create recovery code').click();
    const code = await page.getByText(/^[a-f0-9-]{72}$/).innerText();
    const web = await context.newPage();
    await web.goto('https://game.fillinmyblank.com/privacy.html');
    await web.getByRole('link', { name: 'Delete my account' }).click();
    await web.getByPlaceholder('One-time recovery code').fill(code);
    await button(web, 'Recover profile').click();
    await expect(web.getByText('Delete Spruce’s account?')).toBeVisible();
    let retry = false;
    await web.route('**/v1/profile', async (route) => {
      if (retry || route.request().method() !== 'DELETE') return route.fallback();
      retry = true;
      await route.fulfill({
        status: 503,
        headers: { 'Access-Control-Allow-Origin': '*' },
        json: { error: 'Retry deletion.' },
      });
    });
    const field = web.getByLabel('Type DELETE to confirm');
    await field.fill('delete');
    const confirm = button(web, 'Permanently delete account');
    await expect(confirm).toBeDisabled();
    await field.fill('DELETE');
    await confirm.click();
    await expect(web.getByText('Retry deletion.')).toBeVisible();
    await expect.poll(() => web.evaluate(() => document.body.scrollWidth)).toBe(320);
    await confirm.click();
    await expect(web.getByText('Account permanently deleted.')).toBeVisible();
    expect(await web.evaluate(() => sessionStorage.getItem('fimb.guest.v1'))).toBeNull();
    await page.reload();
    await expect(page.getByRole('button', { name: /Play with friends/ })).toBeVisible();
    await web.reload();
    await expect(web.getByRole('button', { name: /Play with friends/ })).toBeVisible();
    await expect(web.getByText(/Spruce/)).toHaveCount(0);
    expect((await pool.query('SELECT FROM players')).rowCount).toBe(0);
  },
);

test(
  'report then remove a member from group safety on a narrow screen',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const pool = await pilotDatabase(t);
    const app = pilot(pool);
    const { context, button } = await pilotBrowser(t, () => app);
    const start = async (name: string, invite?: string) => {
      const res = await app.request('/v1/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, invite }),
      });
      expect(res.status).toBe(201);
      return ((await res.json()) as Session).token;
    };
    const token = await start('Owner');
    const headers = { authorization: `Bearer ${token}` };
    const feed = (await (await app.request('/v1/home', { headers })).json()) as HomeFeed;
    await start('Friend', feed.games[0].inbox.invite);
    const page = await context.newPage();
    await page.addInitScript((token) => sessionStorage.setItem('fimb.guest.v1', token), token);
    await page.goto('https://game.fillinmyblank.com/');
    await button(page, /Profile & invites/).click();
    await button(page, /^Manage /)
      .first()
      .click();
    await button(page, 'Group safety').click();
    await button(page, 'Friend').click();
    await button(page, 'Report player').click();
    await button(page, 'Harassment').click();
    await expect(page.getByText('Report sent for private review.')).toBeVisible();
    await button(page, 'Remove from group').click();
    await button(page, 'Cancel').click();
    await button(page, 'Friend').click();
    await button(page, 'Remove from group').click();
    await expect.poll(() => page.evaluate(() => document.body.scrollWidth)).toBe(320);
    await button(page, 'Confirm removal').click();
    await button(page, /Profile & invites/).click();
    await button(page, /^Manage /)
      .first()
      .click();
    await expect(button(page, 'Create invite')).toBeVisible();
    expect((await pool.query('SELECT FROM safety_reports')).rowCount).toBe(1);
    expect((await pool.query('SELECT FROM safety_removals')).rowCount).toBe(1);
  },
);

test(
  'private links scrub the address bar and require a deliberate join for each account',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const pool = await pilotDatabase(t);
    const app = pilot(pool);
    const { context, button } = await pilotBrowser(t, () => app);
    const origin = 'https://game.fillinmyblank.com/';
    const create = await app.request('/v1/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Owner' }),
    });
    const owner = (await create.json()) as Session;
    const home = await app.request('/v1/home', {
      headers: { authorization: `Bearer ${owner.token}` },
    });
    const code = ((await home.json()) as HomeFeed).games[0].inbox.invite;
    expect(code).toBeTruthy();
    const link = `${origin}join#join=${code}`;
    const p = await context.newPage();
    const leaks: string[] = [];
    p.on('request', (r) => {
      if (r.url().includes(code) || JSON.stringify(r.headers()).includes(code))
        leaks.push('url or header');
      if (r.postData()?.includes(code)) leaks.push(new URL(r.url()).pathname);
    });
    await p.goto(link);
    await expect(button(p, 'Not now')).toBeVisible();
    await expect(p).toHaveURL(origin);
    await button(p, 'Not now').click();
    await p.getByRole('button', { name: /Play with friends/ }).click();
    await p.getByPlaceholder('Your nickname').fill('Buddy');
    await p.getByRole('checkbox', { name: 'I agree to the community rules' }).click();
    await button(p, /Start a game/).click();
    await expect(button(p, /Profile & invites/)).toBeVisible();
    await p.goto(link);
    await expect(button(p, 'Join as Buddy')).toBeVisible();
    expect(leaks).toEqual([]);
    await button(p, 'Join as Buddy').click();
    await expect(button(p, 'Not now')).toHaveCount(0);
    expect(leaks).toEqual(['/v1/groups/join']);
    const fresh = await context.newPage();
    await fresh.goto(link);
    await fresh.getByPlaceholder('Your nickname').fill('Guest');
    await fresh.getByRole('checkbox', { name: 'I agree to the community rules' }).click();
    await button(fresh, /Join friends/).click();
    await expect(button(fresh, /Profile & invites/)).toBeVisible();
    await expect(button(fresh, 'Not now')).toHaveCount(0);
    await fresh.goto(`${origin}?delete=1#join=${code}`);
    await expect(fresh).toHaveURL(`${origin}?delete=1`);
    await expect(button(fresh, 'Keep my account')).toBeEnabled();
    await expect(button(fresh, 'Not now')).toHaveCount(0);
  },
);

test(
  'a solo player can earn a first ribbon through Daily and recover from a failed save',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const pool = await pilotDatabase(t);
    const app = pilot(pool);
    const { context, button } = await pilotBrowser(t, () => app);
    const page = await context.newPage();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('https://game.fillinmyblank.com/');
    await page.getByRole('button', { name: /Play with friends/ }).click();
    await page.getByPlaceholder('Your nickname').fill('Sky');
    await page.getByRole('checkbox', { name: 'I agree to the community rules' }).click();
    await button(page, /Start a game/).click();
    await button(page, 'Rewards & standings').click();
    await expect(page.getByText(/Ready for your first ribbon/)).toBeVisible();
    await expect(page.getByText(/Today · 0 of 3 done/i)).toBeVisible();
    await expect(button(page, 'Open daily gift')).toBeVisible();
    await expect(page.getByText('Answer three blanks')).toBeVisible();
    await expect(page.getByText('Crown three winners')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.body.scrollWidth)).toBe(320);
    await expect(page.getByText(/for the week at 3 points/)).toBeVisible();
    await button(page, /View weekly cup/).click();
    await expect(page.getByText(/Week of .*Friends top 20/)).toBeVisible();
    await expect(page.getByText(/No scores this week yet/)).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.body.scrollWidth)).toBe(320);
    await button(page, 'Goals').click();
    await button(page, 'Open Daily Blank →').click();
    await page.locator('[aria-pressed]').first().click();
    await button(page, 'Lock in my pick').click();
    await expect(page.getByText(/You’re in!/)).toBeVisible();
    await button(page, 'Back to rewards').click();
    await expect(page.getByText(/Unlocked Hot Off the Press/)).toBeVisible();
    await expect(page.getByText(/Today · 1 of 3 done/i)).toBeVisible();
    await expect(button(page, 'Open Daily Blank →')).toHaveCount(0);
    await expect(button(page, '2 Laugh Coins, see collectibles')).toBeVisible();
    await button(page, 'Open daily gift').click();
    await button(page, /^Claim [1-3] Laugh Coin/).click();
    await expect(page.getByText(/added · Next gift at/)).toHaveCount(1);
    await button(page, 'Back to rewards').click();
    await expect(page.getByText(/Today · 2 of 3 done/i)).toBeVisible();
    await expect(button(page, 'Open daily gift')).toHaveCount(0);
    await expect(button(page, 'Visit shop')).toBeVisible();
    await button(page, 'Ribbons').click();
    await page.route('**/v1/rewards/display', async (route) => {
      if (route.request().method() === 'POST') return route.abort();
      return route.fallback();
    });
    await button(page, /Wear Hot Off the Press/).click();
    await expect(page.getByText(/Couldn’t save that change/)).toBeVisible();
    await expect(page.getByText('Wearing Hot Off the Press')).toHaveCount(0);
    await page.unroute('**/v1/rewards/display');
    await button(page, 'Refresh rewards').click();
    await button(page, /Wear Hot Off the Press/).click();
    await expect(page.getByText('Wearing Hot Off the Press')).toBeVisible();
    await expect(page.getByText(/100 XP · 150 to level 2/)).toBeVisible();
    await button(page, /Remove Hot Off the Press/).click();
    await expect(page.getByText('Wearing Hot Off the Press')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.body.scrollWidth)).toBe(320);
  },
);

async function emailFixture(t: TestContext, matching = false) {
  const pool = await pilotDatabase(t);
  let now = Date.now();
  const clock = () => now;
  const app = api(postgres(pool), false, clock, matching ? ['*'] : []);
  if (matching) app.route('/v1/matching', productionMatches(pool, { access: 'members' }, clock));
  const settings = {
    IDENTITY_API_ORIGIN: 'https://api.fillinmyblank.com',
    IDENTITY_WEB_ORIGIN: 'https://game.fillinmyblank.com',
    IDENTITY_EMAIL_KEY: randomBytes(32).toString('base64url'),
    IDENTITY_EMAIL_FROM: 'game@example.invalid',
    RESEND_API_KEY: 're_synthetic_delivery_fixture',
    GOOGLE_CLIENT_ID: 'game.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'synthetic',
    APPLE_SERVICE_ID: 'com.example.game',
    APPLE_KEY_ID: 'fixture',
    APPLE_TEAM_ID: 'fixture',
    APPLE_PRIVATE_KEY: 'fixture',
  };
  let delivered = '';
  app.route(
    '/v1/identity',
    identityRouter(pool, settings, clock, async (url, init) => {
      expect(url).toBe('https://api.resend.com/emails');
      const message = JSON.parse(String(init.body));
      expect(message.to).toEqual(['player@example.invalid']);
      delivered = message.text.match(/\b\d{8}\b/)?.[0] ?? '';
      return Response.json({ id: 'test' });
    }),
  );
  return {
    app,
    settings,
    code: () => delivered,
    advance: () => {
      now += 61000;
    },
  };
}

test(
  'Quick play links a guest in place before loading the lobby and waits for consent',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const { app, settings, code } = await emailFixture(t, true);
    const { context, button } = await pilotBrowser(t, () => app);
    const page = await context.newPage();
    const calls: string[] = [];
    page.on('request', (r) => {
      const path = new URL(r.url()).pathname;
      if (path.startsWith('/v1/') && r.method() !== 'OPTIONS') calls.push(r.method() + ' ' + path);
    });
    const click = (name: string | RegExp) => button(page, name).click();
    await page.goto(settings.IDENTITY_WEB_ORIGIN);
    await expect(button(page, 'Sign in with email')).toBeVisible();
    await click(/Play with friends/);
    await page.getByPlaceholder('Your nickname').fill('Laurel');
    await page.getByRole('checkbox', { name: 'I agree to the community rules' }).click();
    calls.length = 0;
    const initial = page.waitForResponse('**/v1/home');
    await click(/Start a game/);
    const guest = (await (await initial).json()) as HomeFeed;
    await expect(button(page, 'Quick play & parties')).toBeVisible();
    expect(calls.filter((c) => c !== 'POST /v1/activity/visit')).toEqual([
      'POST /v1/sessions',
      'GET /v1/home',
    ]);
    await click('Quick play & parties');
    await expect(page.getByText(/choose when to join/)).toBeVisible();
    for (const name of [
      'Sign in with Apple',
      'Sign in with Google',
      'Connect with email',
      'All games',
    ]) {
      const control = button(page, name);
      await expect(control).toBeVisible();
      const box = await control.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(48);
      expect(box?.width).toBeLessThan(120);
    }
    await click('All games');
    await click('Quick play & parties');
    await click('Connect with email');
    await page.getByLabel('Email address').fill('player@example.invalid');
    const start = page.waitForRequest('**/v1/identity/start');
    await click('Send code');
    expect((await start).postDataJSON().intent).toBe('link');
    const input = page.getByLabel('Email verification code');
    await expect(input).toBeVisible();
    await input.fill(code());
    expect(calls.filter((c) => c.endsWith('/matching'))).toEqual([]);
    const restored = page.waitForResponse('**/v1/home');
    await click('Connect email');
    const feed = (await (await restored).json()) as HomeFeed;
    expect(feed.profile.id).toBe(guest.profile.id);
    expect(feed.profile.provider).toBe('email');
    expect(feed.games[0].circleId).toBe(guest.games[0].circleId);
    await expect(button(page, 'Join (humans only)')).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Allow bot fill' })).not.toBeChecked();
    expect(calls.filter((c) => c.endsWith('/matching'))).toEqual(['GET /v1/matching']);
    expect(await page.evaluate(() => document.body.scrollWidth)).toBe(320);
    await click('All games');
    await expect(button(page, 'Laurel Profile & invites')).toBeVisible();
    await page.reload();
    await expect(button(page, 'Quick play & parties')).toBeVisible();
    expect(calls.filter((c) => c.endsWith('/matching'))).toHaveLength(1);
    await page.close();
    const returned = await context.newPage();
    await returned.goto(settings.IDENTITY_WEB_ORIGIN);
    await expect(button(returned, 'Laurel Profile & invites')).toBeVisible();
    expect(await returned.evaluate(() => sessionStorage.getItem('fimb.guest.v1'))).toBeNull();
  },
);

test(
  'email codes restore the same player and require fresh verification for deletion',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const { app, settings, code: delivered, advance } = await emailFixture(t);
    const { context, button } = await pilotBrowser(t, () => app);
    const page = await context.newPage();
    await page.goto(settings.IDENTITY_WEB_ORIGIN);
    const click = (name: string | RegExp) => button(page, name).click();
    const code = page.getByLabel('Email verification code');
    async function send() {
      advance();
      await page.getByLabel('Email address').fill('Player@example.invalid');
      await click('Send code');
      await expect(code).toBeVisible();
      expect(delivered()).toHaveLength(8);
      await code.fill(delivered());
    }
    const email = button(page, 'Sign in with email');
    await expect(email).toBeVisible();
    const box = await email.boundingBox();
    expect(box?.width).toBeLessThan(120);
    expect(box?.y).toEqual((await button(page, 'Sign in with Google').boundingBox())?.y);
    await email.click();
    await send();
    await code.fill(delivered() === '00000000' ? '11111111' : '00000000');
    await click('Sign in');
    await expect(page.getByRole('alert')).toContainText('Check your code');
    await code.fill(delivered());
    await click('Sign in');
    const profile = button(page, /Profile & invites/);
    await expect(profile).toBeVisible();
    const name = await profile.getAttribute('aria-label');
    await profile.click();
    await click('Account & privacy');
    await expect(button(page, 'Disconnect email')).toBeVisible();
    await click('Sign out');
    await click('Confirm sign out');
    await email.click();
    await send();
    await click('Sign in');
    await expect(profile).toHaveAttribute('aria-label', name ?? '');
    await profile.click();
    await click('Account & privacy');
    await click('Delete account');
    await expect(button(page, 'Send code')).toHaveCount(0);
    await page.getByLabel('Type DELETE to confirm').fill('DELETE');
    await send();
    await click('Delete account');
    await expect(page.getByText('Account permanently deleted.')).toBeVisible();
    expect(await page.evaluate(() => document.body.scrollWidth)).toBe(320);
  },
);
