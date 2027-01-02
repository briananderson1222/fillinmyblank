import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { chromium, expect } from '@playwright/test';
import { Hono } from 'hono';
import { shopRouter, shopService, MemoryShop } from '../apps/api/src/shop/index.ts';

// Export an isolated route so a test identity can never ship in the real Expo route tree.
test('narrow shop, earn, preview, buy, equip, reload and recover', async (t) => {
  await mkdir('.local', { recursive: true });
  const cwd = await mkdtemp(resolve('.local/shop-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await mkdir(resolve(cwd, 'app'));
  for (const path of ['app.json', 'package.json', 'assets', 'src'])
    await cp(resolve('apps/game', path), resolve(cwd, path), { recursive: true });
  await writeFile(
    resolve(cwd, 'app/index.tsx'),
    `
import { ShopScreen } from '../src/shop';
import {ScrollView} from 'react-native';
async function request(command) {
  const response = await fetch('/v1/shop',{
    method:command?'POST':'GET',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify(command)
  });
  if (!response.ok) throw new Error('Rejected');
  return response.json();
}
export default function Fixture(){
  return <ScrollView><ShopScreen playerId="fixture" request={request} onClose={()=>{}}/></ScrollView>;
}`,
  );
  await promisify(execFile)(
    resolve('node_modules/.bin/expo'),
    ['export', '--platform', 'web', '--max-workers', '1'],
    {
      cwd,
      env: { ...process.env, EXPO_NO_TELEMETRY: '1', CI: '1' },
    },
  );

  const playerId = crypto.randomUUID();
  let now = Date.now();
  let gate: Promise<void> | undefined;
  let claims = 0;
  let loseReply = false;
  const service = shopService(
    new MemoryShop(),
    {
      isPlayer: async (id) => id === playerId,
      members: async () => [],
    },
    () => now,
  );
  const app = new Hono().route(
    '/v1',
    shopRouter(service, async () => ({ playerId })),
  );
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const context = await browser.newContext({
    viewport: { width: 320, height: 740 },
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  let fail = false;
  const dist = resolve(cwd, 'dist');
  await context.route('**/*', async (route) => {
    const r = route.request(),
      url = new URL(r.url());
    if (url.origin !== 'https://local.test') return route.abort();
    if (url.pathname === '/v1/shop') {
      if (fail) return route.abort();
      const resp = await app.request(url.pathname, {
        method: r.method(),
        headers: { Authorization: 'Bearer test', 'content-type': 'application/json' },
        body: r.postData() ?? undefined,
      });
      if (r.method() === 'POST' && r.postDataJSON().kind === 'gift') {
        claims++;
        await gate;
        if (loseReply) return route.abort();
      }
      return route.fulfill({
        status: resp.status,
        headers: Object.fromEntries(resp.headers),
        body: await resp.text(),
      });
    }
    const path = resolve(dist, url.pathname.slice(1) || 'index.html');
    if (!path.startsWith(dist + sep)) return route.abort();
    return route.fulfill({ path });
  });
  await page.goto('https://local.test/');
  const btn = (name: string | RegExp) => page.getByRole('button', { name });
  const earn = btn(/0 Laugh Coins.*How to earn/);
  await earn.click({ timeout: 5000 });
  await expect(page.getByTestId('gift-week').locator('[aria-label]')).toHaveCount(7);
  await expect(page.getByText('Three answers today pay for a 5-coin pin.')).toBeVisible();
  await expect(
    page.getByText('Daily Blank +2 · Answer 3 today +5 · Judge 3 this week +20'),
  ).toBeVisible();
  await expect(page.getByText(/Coins land automatically/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await earn.click();
  await expect(page.getByText('Three answers today pay for a 5-coin pin.')).toHaveCount(0);
  await expect(btn(/Mint condition/)).toBeInViewport();
  await btn(/Win effects/).click();
  await expect(page.getByText(/All sets stay available/)).toBeVisible();
  await btn(/First bloom.*Preview/).click();
  await expect(page.getByText('Preview · Sprout')).toBeVisible();
  await expect(btn('Sprout, 5 coins')).toHaveAttribute('aria-pressed', 'true');
  await btn(/Close/).click();
  await btn('Pins').click();
  await btn(/Mint condition/).click({ timeout: 5000 });
  await expect(page.getByText('Earn 5 more coins to unlock.')).toBeVisible();
  await service.award(playerId, 5, '1');
  await btn('Refresh').click();
  await expect(btn('Buy for 5 coins')).toBeVisible();
  await expect(page.getByText('0 left after purchase')).toBeVisible();
  await btn('Buy for 5 coins').click();
  await btn('Equip badge').click();
  await expect(btn('Remove')).toBeVisible();
  await page.reload();
  await btn('Remove').click();
  await expect(page.getByText('Badge removed.')).toBeVisible();
  await btn(/Mint condition/).click();
  fail = true;
  await btn('Equip badge').click();
  await expect(page.getByText(/Couldn’t confirm/)).toBeVisible();
  fail = false;
  await btn('Refresh').click();
  await expect(btn(/Mint condition, Owned/)).toBeVisible();
  await service.award(playerId, 10, 'collection');
  await btn('Refresh').click();
  for (const [tab, name, slot] of [
    ['Sidekicks', 'Sprout', 'sidekick'],
    ['Card backs', 'Pool party', 'card back'],
  ]) {
    await btn(tab).click();
    await btn(`${name}, 5 coins`).click();
    await btn('Buy for 5 coins').click();
    await btn(`Equip ${slot}`).click();
    await expect(btn(`${name}, Equipped`)).toBeVisible();
  }
  await page.reload();
  await btn('Sidekicks').click();
  await expect(btn('Sprout, Equipped')).toBeVisible();
  await btn('Remove').click();
  await btn('Card backs').click();
  await expect(btn('Pool party, Equipped')).toBeVisible();
  const other = await context.newPage();
  await other.addInitScript(() => {
    Reflect.deleteProperty(Element.prototype, 'animate');
  });
  await other.emulateMedia({ reducedMotion: 'no-preference' });
  await other.goto('https://local.test/');
  await expect(other.getByRole('button', { name: /^Claim / })).toBeEnabled();
  await other.getByRole('button', { name: /Mint condition/ }).click();
  await expect(other.getByText('Preview · Mint condition')).toBeVisible();

  // Hold actual effects so replacement and interruption never race the frame clock.
  const effects = await page.evaluateHandle(() => {
    const started: Animation[] = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      const effect = animate.call(this, frames, options);
      effect.pause();
      started.push(effect);
      return effect;
    };
    return started;
  });
  const states = () => effects.evaluate((all) => all.map((a) => a.playState));
  await btn(/Cherry on top,/).click();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await btn(/Midnight sun,/).click();
  await btn(/Pool party,/).click();
  expect(await states()).toEqual(['idle', 'paused']);
  expect(await effects.evaluate((all) => all[1].effect?.getTiming().duration)).toBe(310);
  const claim = btn(/^Claim [1-3] Laugh Coin/);
  const coins = Number((await claim.innerText()).match(/[1-3]/)?.[0]);
  let finish!: () => void;
  gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  // Repeated clicks before React can render the disabled state.
  await claim.evaluate((element) => {
    for (let n = 0; n < 6; n++) (element as HTMLElement).click();
  });
  await expect(btn('Claiming…')).toBeDisabled();
  await expect(page.getByText('Updating shop…')).toHaveCount(0);
  const burst = page.getByTestId('gift-coin');
  await expect(burst).toHaveCount(0);
  await expect(page.getByText(/added · Next gift at/)).toHaveCount(0);
  expect(await states()).toEqual(['idle', 'paused']);
  finish();
  await expect(page.getByText(/added · Next gift at/)).toBeVisible();
  await expect(burst).toHaveCount(coins);
  expect(
    await effects.evaluate((all) => all.slice(2).map((a) => a.effect?.getTiming().duration)),
  ).toEqual(Array(coins + 1).fill(820));
  await expect(other.getByText(/Already claimed · Next gift at/)).toBeVisible();
  await expect(page.getByText(/Win confetti until reset/)).toHaveCount(1);
  await expect(page.getByTestId('gift-week').locator('[aria-label*="today, claimed"]')).toHaveCount(
    1,
  );
  await expect(other.getByRole('button', { name: /^Claim / })).toHaveCount(0);
  await expect(other.getByTestId('gift-coin')).toHaveCount(0);
  await other.close();
  expect(claims).toBe(1);
  await expect(page.getByText(/Next gift at/)).toHaveCount(1);
  await expect(btn(/^Claim /)).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(burst).toHaveCount(0);
  await expect.poll(states).toEqual(Array(coins + 3).fill('idle'));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(burst.first()).toHaveCSS('opacity', '0');
  expect(await states()).toEqual(Array(coins + 3).fill('idle'));
  await page.reload();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(page.getByText(/Already claimed · Next gift at/)).toBeVisible();
  await expect(burst).toHaveCount(0);
  await expect(btn(/^Claim /)).toHaveCount(0);
  // Another client collected first. No second celebration or second credit.
  now += 86400000;
  await btn('Refresh').click();
  await expect(claim).toBeEnabled();
  const day = new Date(now).toISOString().slice(0, 10);
  const first = await service.shop(playerId, { kind: 'gift', day });
  await claim.click();
  await expect(page.getByText(/Already claimed · Next gift at/)).toBeVisible();
  await expect(burst).toHaveCount(0);
  expect((await service.shop(playerId)).balance).toBe(first.balance);
  now += 86400000;
  await btn('Refresh').click();
  await expect(claim).toBeEnabled();
  // Stale page across midnight must load the new gift without collecting it.
  now += 86400000;
  await claim.click();
  await expect(claim).toBeEnabled();
  expect((await service.shop(playerId)).balance).toBe(first.balance);
  loseReply = true;
  await claim.click();
  await expect(page.getByText(/Already claimed · Next gift at/)).toBeVisible();
  await expect(page.getByText(/Next gift at/)).toHaveCount(1);
  await expect(burst).toHaveCount(0);
  expect(claims).toBe(4);
  const last = await service.shop(playerId);
  expect(last.balance).toBe(first.balance + (last.gift?.coins ?? 0));
  await expect(page.getByText(last.balance + ' Laugh Coins', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
