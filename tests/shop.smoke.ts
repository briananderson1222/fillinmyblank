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
  const service = shopService(new MemoryShop(), {
    isPlayer: async (id) => id === playerId,
    members: async () => [],
  });
  const app = new Hono().route(
    '/v1',
    shopRouter(service, async () => ({ playerId })),
  );
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 320, height: 740 },
    reducedMotion: 'reduce',
  });
  let fail = false;
  const dist = resolve(cwd, 'dist');
  await page.route('**/*', async (route) => {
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
  await expect(page.getByText('+2 · Enter Daily Blank')).toBeVisible();
  await expect(page.getByText('+5 · Answer 3 blanks in a day')).toBeVisible();
  await expect(page.getByText('+20 · Crown 3 winners in a week')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await earn.click();
  await expect(page.getByText('+2 · Enter Daily Blank')).toHaveCount(0);
  await btn(/Mint condition/).click({ timeout: 5000 });
  await expect(page.getByText('Earn 5 more coins to unlock.')).toBeVisible();
  await service.award(playerId, 5, '1');
  await btn('Refresh').click();
  await expect(btn('Buy for 5 coins')).toBeVisible();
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
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const claim = btn(/^Claim [1-3] Laugh Coin/);
  const coins = Number((await claim.innerText()).match(/[1-3]/)?.[0]);
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route(
    '**/v1/shop',
    async (route) => {
      await gate;
      await route.fallback();
    },
    { times: 1 },
  );
  await claim.click();
  await expect(claim).toBeDisabled();
  const burst = page.getByTestId('gift-coin');
  await expect(burst).toHaveCount(0);
  await expect(page.getByText(/claimed · Back tomorrow/)).toHaveCount(0);
  finish();
  await expect(page.getByText(/claimed · Back tomorrow/)).toBeVisible();
  await expect(burst).toHaveCount(coins);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(burst).toHaveCount(0);
  await page.reload();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(page.getByText(/claimed · Back tomorrow/)).toBeVisible();
  await expect(burst).toHaveCount(0);
  await expect(btn(/^Claim /)).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
